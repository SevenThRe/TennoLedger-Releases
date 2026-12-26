//! Signed, per-file updates. Unchanged local files never enter the download plan.
use base64::Engine;
#[path="update_diagnostics.rs"] mod diagnostics;
use std::time::{Duration,Instant};
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{collections::{BTreeSet,HashSet},fs,io::{BufReader,Read},path::{Path,PathBuf},sync::{atomic::{AtomicBool,AtomicU64,AtomicUsize,Ordering},mpsc,Arc,Mutex}};
use tauri::{Emitter,Manager};
use crate::update_mirrors::{build_archive_routes,ordered_routes,MirrorId,RouteTransport,UpdateRoute};
const MAX_FILE:u64=512*1024*1024;
const PARALLEL_CHUNK_SIZE:u64=4*1024*1024;
const PARALLEL_WORKERS:usize=4;
const CHUNK_MAX_ATTEMPTS:usize=5;
const MANIFEST_CONNECT_TIMEOUT:Duration=Duration::from_secs(8);
const MANIFEST_REQUEST_TIMEOUT:Duration=Duration::from_secs(15);
const MANIFEST_HEDGE_DELAY:Duration=Duration::from_millis(2500);
const CHUNK_CONNECT_TIMEOUT:Duration=Duration::from_secs(10);
const CHUNK_REQUEST_TIMEOUT:Duration=Duration::from_secs(90);
const PROGRESS_EMIT_INTERVAL:Duration=Duration::from_millis(100);
static ATOMIC_TMP_SEQ:AtomicU64=AtomicU64::new(1);
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileEntry {pub path:String,pub sha256:String,pub size:u64,pub compressed_size:u64,pub offset:u64}
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {pub schema:u32,pub version:String,pub archive_size:u64,pub files:Vec<FileEntry>}
#[derive(Clone,Serialize)]pub struct Offer {pub version:String,pub files:usize,pub bytes:u64,pub mirror:String,pub transport:String}
#[derive(Clone,Serialize)]struct Change {path:String,sha256:String,size:u64,before:Option<String>}
struct Pending {manifest:Manifest,changed:Vec<FileEntry>,removed:Vec<String>,root:PathBuf,stage:PathBuf,token:String,mirror:MirrorId,transport:RouteTransport,downloaded:bool}
#[derive(Default)]pub struct Service(Mutex<Option<Pending>>);
fn version(value:&str)->Result<(u32,u32,u32),String>{let p=value.split('.').map(str::parse::<u32>).collect::<Result<Vec<_>,_>>().map_err(|_|crate::i18n_error::code("INC_UPDATE_VERSION_INVALID"))?;if p.len()!=3{return Err(crate::i18n_error::code("INC_UPDATE_VERSION_INVALID"));}Ok((p[0],p[1],p[2]))}
fn valid_path(value:&str)->bool{
 (value=="myframe-desktop.exe"||value.starts_with("collector/")||value.starts_with("helper/"))&&value.len()<400&&value.split('/').all(|part|{
  let stem=part.split('.').next().unwrap_or("").to_ascii_uppercase();
  !part.is_empty()&&!matches!(part,"."|"..")&&!part.ends_with(['.',' '])&&!part.chars().any(|c|c.is_control()||"\\:<>\"|?*".contains(c))&&!matches!(stem.as_str(),"CON"|"PRN"|"AUX"|"NUL")&&!(stem.len()==4&&(stem.starts_with("COM")||stem.starts_with("LPT"))&&stem.ends_with(|c:char|c.is_ascii_digit()))
 })
}
fn no_links(path:&Path)->Result<(),String>{
 for p in path.ancestors(){if let Ok(m)=fs::symlink_metadata(p){
  #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return Err(crate::i18n_error::code("INC_UPDATE_PATH_SYMLINK"));}}
  if m.file_type().is_symlink(){return Err(crate::i18n_error::code("INC_UPDATE_PATH_SYMLINK"));}
 }}Ok(())
}
fn target(root:&Path,relative:&str)->Result<PathBuf,String>{if !valid_path(relative){return Err(crate::i18n_error::code("INC_UPDATE_PATH_INVALID"));}let path=root.join(relative);no_links(&path)?;Ok(path)}
fn hash(path:&Path)->Result<Option<String>,String>{if !path.exists(){return Ok(None);}no_links(path)?;let mut f=fs::File::open(path).map_err(|e|e.to_string())?;let mut h=Sha256::new();let mut buf=[0;65536];loop{let n=f.read(&mut buf).map_err(|e|e.to_string())?;if n==0{break;}h.update(&buf[..n]);}Ok(Some(format!("{:x}",h.finalize())))}
fn validate(m:&Manifest)->Result<(),String>{
 version(&m.version)?;if m.schema!=1||m.archive_size>2*1024*1024*1024||m.files.is_empty()||m.files.len()>10000{return Err(crate::i18n_error::code("INC_UPDATE_MANIFEST_INVALID"));}
 let mut seen=BTreeSet::new();let mut total=0u64;
 for f in &m.files{if !valid_path(&f.path)||!seen.insert(f.path.to_ascii_lowercase())||f.sha256.len()!=64||!f.sha256.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase())||f.offset.checked_add(f.compressed_size).is_none_or(|end|end>m.archive_size)||f.size>MAX_FILE||f.compressed_size>MAX_FILE||f.compressed_size==0{return Err(crate::i18n_error::code("INC_UPDATE_FILE_ENTRY_INVALID"));}total=total.checked_add(f.size).ok_or_else(|| crate::i18n_error::code("INC_UPDATE_SIZE_INVALID"))?;}
 if total>2*1024*1024*1024||!seen.contains("myframe-desktop.exe"){return Err(crate::i18n_error::code("INC_UPDATE_MANIFEST_INCOMPLETE"));}Ok(())
}
fn changed_files(manifest:&Manifest,root:&Path)->Result<Vec<FileEntry>,String>{
 let mut changed=vec![];for file in &manifest.files{if hash(&target(root,&file.path)?)?.as_deref()!=Some(file.sha256.as_str()){changed.push(file.clone());}}Ok(changed)
}
fn manifest_clients()->Result<(reqwest::blocking::Client,Option<reqwest::blocking::Client>,bool),String>{
 let start=Instant::now();
 let (sys,has_proxy)=crate::assistant_proxy::build_system_blocking_client_with_proxy_flag(|b|b.connect_timeout(MANIFEST_CONNECT_TIMEOUT).timeout(MANIFEST_REQUEST_TIMEOUT))
  .map_err(|_|diagnostics::failure("client","transport",start,None,vec![]))?;
 let direct=if has_proxy{
  Some(crate::assistant_proxy::build_direct_blocking_client(|b|b.connect_timeout(MANIFEST_CONNECT_TIMEOUT).timeout(MANIFEST_REQUEST_TIMEOUT))
   .map_err(|_|diagnostics::failure("client","transport",start,None,vec![]))?)
 }else{None};
 Ok((sys,direct,has_proxy))
}
fn chunk_clients()->Result<(reqwest::blocking::Client,Option<reqwest::blocking::Client>,bool),String>{
 let start=Instant::now();
 let (sys,has_proxy)=crate::assistant_proxy::build_system_blocking_client_with_proxy_flag(|b|b.connect_timeout(CHUNK_CONNECT_TIMEOUT).timeout(CHUNK_REQUEST_TIMEOUT).pool_max_idle_per_host(PARALLEL_WORKERS+2))
  .map_err(|_|diagnostics::failure("client","transport",start,None,vec![]))?;
 let direct=if has_proxy{
  Some(crate::assistant_proxy::build_direct_blocking_client(|b|b.connect_timeout(CHUNK_CONNECT_TIMEOUT).timeout(CHUNK_REQUEST_TIMEOUT).pool_max_idle_per_host(PARALLEL_WORKERS+2))
   .map_err(|_|diagnostics::failure("client","transport",start,None,vec![]))?)
 }else{None};
 Ok((sys,direct,has_proxy))
}
fn client_for_transport<'a>(transport:RouteTransport,sys:&'a reqwest::blocking::Client,direct:Option<&'a reqwest::blocking::Client>)->&'a reqwest::blocking::Client{
 match transport{
  RouteTransport::Direct=>direct.unwrap_or(sys),
  RouteTransport::Proxy=>sys,
 }
}
fn bounded_classified(mut response:reqwest::blocking::Response,max:u64,stage:&'static str,start:Instant,mirror:Option<MirrorId>,transport:Option<RouteTransport>)->Result<Vec<u8>,diagnostics::ClassifiedFailure>{
 if !response.status().is_success(){return Err(diagnostics::classify_failure(stage,"http",start,Some(response.status().as_u16()),vec![],mirror,transport));}
 if response.content_length().is_some_and(|n|n>max){return Err(diagnostics::classify_failure(stage,"size",start,None,vec![],mirror,transport));}
 let mut data=vec![];response.by_ref().take(max+1).read_to_end(&mut data).map_err(|e|diagnostics::classify_io(stage,&e,start,mirror,transport))?;
 if data.len()as u64>max{return Err(diagnostics::classify_failure(stage,"size",start,None,vec![],mirror,transport));}Ok(data)
}
fn manifest_body_classified(response:reqwest::blocking::Response,start:Instant,mirror:Option<MirrorId>,transport:Option<RouteTransport>)->Result<Option<Vec<u8>>,diagnostics::ClassifiedFailure>{
 if response.status()==reqwest::StatusCode::NOT_FOUND{return Ok(None);}
 bounded_classified(response,2*1024*1024,"manifest",start,mirror,transport).map(Some)
}
#[cfg(test)]
fn manifest_body(response:reqwest::blocking::Response,start:Instant)->Result<Option<Vec<u8>>,String>{
 manifest_body_classified(response,start,None,None).map_err(|e|e.to_diagnostic_json(&[]))
}
fn decode(value:&str)->Result<String,String>{String::from_utf8(base64::engine::general_purpose::STANDARD.decode(value.trim()).map_err(|e|e.to_string())?).map_err(|e|e.to_string())}
fn verify_classified(raw:&[u8],sig:&str,key:&str,mirror:Option<MirrorId>,transport:Option<RouteTransport>)->Result<Manifest,diagnostics::ClassifiedFailure>{
 let start=Instant::now();let rejected=||diagnostics::classify_failure("signature","signature",start,None,vec![],mirror,transport);
 let key=minisign_verify::PublicKey::decode(&decode(key).map_err(|_|rejected())?).map_err(|_|rejected())?;
 let signature=minisign_verify::Signature::decode(&decode(sig).map_err(|_|rejected())?).map_err(|_|rejected())?;
 key.verify(raw,&signature,false).map_err(|_|rejected())?;
 let manifest:Manifest=serde_json::from_slice(raw).map_err(|_|diagnostics::classify_failure("manifest","parse",start,None,vec![],mirror,transport))?;
 validate(&manifest).map_err(|_|diagnostics::classify_failure("manifest","validation",start,None,vec![],mirror,transport))?;Ok(manifest)
}
#[cfg(test)]
fn verify(raw:&[u8],sig:&str,key:&str)->Result<Manifest,String>{
 verify_classified(raw,sig,key,None,None).map_err(|e|e.to_diagnostic_json(&[]))
}
fn write_atomic(path:&Path,data:&[u8])->Result<(),String>{
 use std::io::Write as _;
 no_links(path)?;
 let parent=path.parent().ok_or_else(|| crate::i18n_error::code("INC_UPDATE_PATH_INVALID"))?;
 fs::create_dir_all(parent).map_err(|e|e.to_string())?;
 let name=path.file_name().and_then(|n|n.to_str()).unwrap_or("file");
 let seq=ATOMIC_TMP_SEQ.fetch_add(1,Ordering::Relaxed);
 let tmp=parent.join(format!(".{name}.{}.{seq}.tmp",std::process::id()));
 let write_res=(||->std::io::Result<()>{
  let mut file=fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
  file.write_all(data)?;
  file.sync_all()?;
  Ok(())
 })();
 if let Err(err)=write_res{
  let _=fs::remove_file(&tmp);
  return Err(err.to_string());
 }
 let mut last_err=None;
 for attempt in 0..6{
  match fs::rename(&tmp,path){
   Ok(())=>return Ok(()),
   Err(err)=>{
    last_err=Some(err);
    if attempt<5{std::thread::sleep(std::time::Duration::from_millis(30));}
   }
  }
 }
 let _=fs::remove_file(&tmp);
 Err(last_err.map(|e|e.to_string()).unwrap_or_else(||crate::i18n_error::code("INC_UPDATE_STATE_WRITE_FAILED")))
}
struct ManifestRouteEndpoint<T>{
 tag:T,
 http:reqwest::blocking::Client,
 manifest_url:String,
 signature_url:String,
 mirror:Option<MirrorId>,
 transport:Option<RouteTransport>,
}
enum ManifestRouteOutcome<T>{
 Verified(T,Manifest),
 UpToDate(Option<MirrorId>),
 Absent(Option<MirrorId>),
 Retriable(diagnostics::ClassifiedFailure),
 FailClosed(diagnostics::ClassifiedFailure),
}
fn record_attempt_dedup(attempts:&mut Vec<diagnostics::RouteAttempt>,failure:&diagnostics::ClassifiedFailure){
 let Some(attempt)=failure.to_attempt() else{return;};
 if let Some(slot)=attempts.iter_mut().find(|a|a.mirror==attempt.mirror&&a.transport==attempt.transport){
  *slot=attempt;
 }else if attempts.len()<8{
  attempts.push(attempt);
 }
}
fn fetch_manifest_pair<T:Copy>(endpoint:&ManifestRouteEndpoint<T>,key:&str,request_timeout:Duration,cancelled:&AtomicBool,no_cache:bool)->Option<Result<Manifest,ManifestRouteOutcome<T>>>{
 if cancelled.load(Ordering::Acquire){return None;}
 let started=Instant::now();
 let mut manifest_req=endpoint.http.get(&endpoint.manifest_url).timeout(request_timeout);
 if no_cache{
  manifest_req=manifest_req.header(reqwest::header::CACHE_CONTROL,"no-cache");
 }
 let response=match manifest_req.send(){
  Ok(r)=>r,
  Err(e)=>return Some(Err(ManifestRouteOutcome::Retriable(diagnostics::classify_transport("manifest",&e,started,endpoint.mirror,endpoint.transport)))),
 };
 let raw=match manifest_body_classified(response,started,endpoint.mirror,endpoint.transport){
  Ok(Some(bytes))=>bytes,
  Ok(None)=>return Some(Err(ManifestRouteOutcome::Absent(endpoint.mirror))),
  Err(e)=>return Some(Err(ManifestRouteOutcome::Retriable(e))),
 };
 if cancelled.load(Ordering::Acquire){return None;}
 let started=Instant::now();
 let mut sig_req=endpoint.http.get(&endpoint.signature_url).timeout(request_timeout);
 if no_cache{
  sig_req=sig_req.header(reqwest::header::CACHE_CONTROL,"no-cache");
 }
 let sig_response=match sig_req.send(){
  Ok(r)=>r,
  Err(e)=>return Some(Err(ManifestRouteOutcome::Retriable(diagnostics::classify_transport("signature",&e,started,endpoint.mirror,endpoint.transport)))),
 };
 let sig=match bounded_classified(sig_response,4096,"signature",started,endpoint.mirror,endpoint.transport){
  Ok(bytes)=>bytes,
  Err(e)=>return Some(Err(ManifestRouteOutcome::Retriable(e))),
 };
 // Signature or manifest validation failures always fail closed without mirror or transport fallback.
 let sig_text=match std::str::from_utf8(&sig){
  Ok(text)=>text,
  Err(_)=>return Some(Err(ManifestRouteOutcome::FailClosed(diagnostics::classify_failure("signature","parse",started,None,vec![],endpoint.mirror,endpoint.transport)))),
 };
 match verify_classified(&raw,sig_text,key,endpoint.mirror,endpoint.transport){
  Ok(manifest)=>Some(Ok(manifest)),
  Err(err)=>Some(Err(ManifestRouteOutcome::FailClosed(err))),
 }
}
fn fetch_single_manifest_route<T:Copy>(endpoint:&ManifestRouteEndpoint<T>,key:&str,current_version:(u32,u32,u32),request_timeout:Duration,cancelled:&AtomicBool)->Option<ManifestRouteOutcome<T>>{
 let outcome_from_manifest=|manifest:Manifest|->ManifestRouteOutcome<T>{
  match version(&manifest.version){
   Ok(v) if v<=current_version=>ManifestRouteOutcome::UpToDate(endpoint.mirror),
   _=>ManifestRouteOutcome::Verified(endpoint.tag,manifest),
  }
 };
 match fetch_manifest_pair(endpoint,key,request_timeout,cancelled,false)?{
  Ok(manifest)=>Some(outcome_from_manifest(manifest)),
  Err(ManifestRouteOutcome::FailClosed(orig_err)) if orig_err.stage=="signature"&&orig_err.kind=="signature"=>{
   // Re-fetch once with Cache-Control: no-cache on the same endpoint to resolve CDN manifest/sig cutover skew.
   match fetch_manifest_pair(endpoint,key,request_timeout,cancelled,true)?{
    Ok(manifest)=>Some(outcome_from_manifest(manifest)),
    Err(_)=>Some(ManifestRouteOutcome::FailClosed(orig_err)),
   }
  }
  Err(other)=>Some(other),
 }
}
fn fetch_verified_manifest_hedged<T:Copy+Send+'static>(
 endpoints:Vec<ManifestRouteEndpoint<T>>,
 key:&str,
 current_version:(u32,u32,u32),
 hedge_delay:Duration,
 request_timeout:Duration,
)->Result<Option<(T,Manifest)>,String>{
 if endpoints.is_empty(){return Ok(None);}
 let total=endpoints.len();
 let expected_mirrors:HashSet<MirrorId>=endpoints.iter().filter_map(|e|e.mirror).collect();
 let mut iter=endpoints.into_iter();
 let key_arc=Arc::new(key.to_owned());
 let cancelled=Arc::new(AtomicBool::new(false));
 let (tx,rx)=mpsc::channel::<ManifestRouteOutcome<T>>();
 let mut in_flight=0usize;
 let mut launched=0usize;
 let mut last_launch=Instant::now();
 let mut resolved_mirrors:HashSet<MirrorId>=HashSet::new();
 let mut saw_absent_untagged=false;
 let mut saw_up_to_date_untagged=false;
 let mut attempts:Vec<diagnostics::RouteAttempt>=Vec::new();
 let mut last_failure:Option<diagnostics::ClassifiedFailure>=None;

 let launch_next=|iter:&mut std::vec::IntoIter<ManifestRouteEndpoint<T>>,launched:&mut usize,in_flight:&mut usize,last_launch:&mut Instant|{
  let Some(endpoint)=iter.next() else{return false;};
  *launched+=1;
  *in_flight+=1;
  *last_launch=Instant::now();
  let tx_worker=tx.clone();
  let key_worker=Arc::clone(&key_arc);
  let cancel_worker=Arc::clone(&cancelled);
  std::thread::spawn(move||{
   if let Some(outcome)=fetch_single_manifest_route(&endpoint,&key_worker,current_version,request_timeout,&cancel_worker){
    let _=tx_worker.send(outcome);
   }
  });
  true
 };

 launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
 while in_flight>0||launched<total{
  if in_flight==0&&launched<total{
   launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
  }
  let recv_res=if launched<total{
   let elapsed=last_launch.elapsed();
   if elapsed>=hedge_delay{
    launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
    continue;
   }
   rx.recv_timeout(hedge_delay-elapsed)
  }else{
   rx.recv().map_err(|_|mpsc::RecvTimeoutError::Disconnected)
  };
  match recv_res{
   Ok(outcome)=>{
    in_flight=in_flight.saturating_sub(1);
    match outcome{
     ManifestRouteOutcome::Verified(tag,manifest)=>{
      cancelled.store(true,Ordering::Release);
      return Ok(Some((tag,manifest)));
     }
     ManifestRouteOutcome::FailClosed(failure)=>{
      cancelled.store(true,Ordering::Release);
      return Err(failure.to_diagnostic_json(&attempts));
     }
     ManifestRouteOutcome::UpToDate(mirror)=>{
      if let Some(m)=mirror{resolved_mirrors.insert(m);}else{saw_up_to_date_untagged=true;}
      if launched<total{
       launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
      }
     }
     ManifestRouteOutcome::Absent(mirror)=>{
      if let Some(m)=mirror{resolved_mirrors.insert(m);}else{saw_absent_untagged=true;}
      if launched<total{
       launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
      }
     }
     ManifestRouteOutcome::Retriable(failure)=>{
      record_attempt_dedup(&mut attempts,&failure);
      last_failure=Some(failure);
      if launched<total{
       launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
      }
     }
    }
   }
   Err(mpsc::RecvTimeoutError::Timeout)=>{
    if launched<total{
     launch_next(&mut iter,&mut launched,&mut in_flight,&mut last_launch);
    }
   }
   Err(mpsc::RecvTimeoutError::Disconnected)=>break,
  }
 }
 let all_expected_resolved=if expected_mirrors.is_empty(){
  saw_absent_untagged||saw_up_to_date_untagged
 }else{
  expected_mirrors.iter().all(|m|resolved_mirrors.contains(m))
 };
 if all_expected_resolved{return Ok(None);}
 match last_failure{Some(err)=>Err(err.to_diagnostic_json(&attempts)),None=>Ok(None)}
}
#[cfg(test)]
fn fetch_verified_manifest_from_endpoints<T:Copy+Send+'static>(http:&reqwest::blocking::Client,endpoints:&[(T,&str,&str)],key:&str)->Result<Option<(T,Manifest)>,String>{
 let built:Vec<_>=endpoints.iter().map(|&(tag,manifest_url,signature_url)|ManifestRouteEndpoint{
  tag,
  http:http.clone(),
  manifest_url:manifest_url.to_owned(),
  signature_url:signature_url.to_owned(),
  mirror:None,
  transport:None,
 }).collect();
 fetch_verified_manifest_hedged(built,key,(0,0,0),MANIFEST_HEDGE_DELAY,MANIFEST_REQUEST_TIMEOUT)
}
fn fetch_verified_manifest_routes(
 routes:&[UpdateRoute],
 sys_http:&reqwest::blocking::Client,
 direct_http:Option<&reqwest::blocking::Client>,
 key:&str,
 current_version:(u32,u32,u32),
)->Result<Option<(UpdateRoute,Manifest)>,String>{
 let endpoints:Vec<_>=routes.iter().map(|&route|ManifestRouteEndpoint{
  tag:route,
  http:client_for_transport(route.transport,sys_http,direct_http).clone(),
  manifest_url:route.mirror.manifest_url(),
  signature_url:route.mirror.signature_url(),
  mirror:Some(route.mirror),
  transport:Some(route.transport),
 }).collect();
 fetch_verified_manifest_hedged(endpoints,key,current_version,MANIFEST_HEDGE_DELAY,MANIFEST_REQUEST_TIMEOUT)
}
#[cfg(windows)]
fn write_all_at(file:&fs::File,mut offset:u64,mut data:&[u8])->std::io::Result<()>{
 use std::os::windows::fs::FileExt;
 while !data.is_empty(){
  let n=file.seek_write(data,offset)?;
  if n==0{return Err(std::io::Error::new(std::io::ErrorKind::WriteZero,"short positional write"));}
  offset+=n as u64;
  data=&data[n..];
 }
 Ok(())
}
#[cfg(unix)]
fn write_all_at(file:&fs::File,mut offset:u64,mut data:&[u8])->std::io::Result<()>{
 use std::os::unix::fs::FileExt;
 while !data.is_empty(){
  let n=file.write_at(data,offset)?;
  if n==0{return Err(std::io::Error::new(std::io::ErrorKind::WriteZero,"short positional write"));}
  offset+=n as u64;
  data=&data[n..];
 }
 Ok(())
}
struct ArchiveRoute<'a>{
 route:UpdateRoute,
 client:&'a reqwest::blocking::Client,
 url:String,
}
fn download_span_bytes_classified(
 http:&reqwest::blocking::Client,
 url:&str,
 abs_start:u64,
 len:u64,
 archive_size:u64,
 mirror:Option<MirrorId>,
 transport:Option<RouteTransport>,
 mut on_chunk:impl FnMut(u64),
)->Result<Vec<u8>,diagnostics::ClassifiedFailure>{
 let end=abs_start+len-1;
 let started=Instant::now();
 let response=http.get(url).header(reqwest::header::RANGE,format!("bytes={abs_start}-{end}")).send().map_err(|e|diagnostics::classify_transport("archive",&e,started,mirror,transport))?;
 if !response.status().is_success(){return Err(diagnostics::classify_failure("archive","http",started,Some(response.status().as_u16()),vec![],mirror,transport));}
 let range=format!("bytes {abs_start}-{end}/{archive_size}");
 if response.status()!=reqwest::StatusCode::PARTIAL_CONTENT||response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|v|v.to_str().ok())!=Some(range.as_str()){return Err(diagnostics::classify_failure("archive","range",started,None,vec![],mirror,transport));}
 let mut response=response;
 let mut out=Vec::with_capacity(len.min(PARALLEL_CHUNK_SIZE) as usize);
 let mut buffer=[0u8;65536];
 loop{
  let n=response.read(&mut buffer).map_err(|e|diagnostics::classify_io("archive",&e,started,mirror,transport))?;
  if n==0{break;}
  out.extend_from_slice(&buffer[..n]);
  if out.len() as u64>len{return Err(diagnostics::classify_failure("archive","size",started,None,vec![],mirror,transport));}
  on_chunk(n as u64);
 }
 if out.len() as u64!=len{return Err(diagnostics::classify_failure("archive","body",started,None,vec![],mirror,transport));}
 Ok(out)
}
#[cfg(test)]
fn download_range_bytes_with_progress(http:&reqwest::blocking::Client,url:&str,f:&FileEntry,archive_size:u64,downloaded:u64,total:u64,mut on_progress:impl FnMut(u64,u64))->Result<Vec<u8>,String>{
 let mut acc=0u64;
 download_span_bytes_classified(http,url,f.offset,f.compressed_size,archive_size,None,None,|n|{
  acc+=n;
  on_progress(downloaded+acc,total);
 }).map_err(|e|e.to_diagnostic_json(&[]))
}
fn download_entry_parallel_routes_to_file(
 routes:&[ArchiveRoute<'_>],
 f:&FileEntry,
 archive_size:u64,
 chunk_size:u64,
 gz_path:&Path,
 downloaded_before:u64,
 total:u64,
 on_progress:&(impl Fn(u64,u64)+Sync),
)->Result<UpdateRoute,String>{
 if routes.is_empty(){return Err(crate::i18n_error::code("INC_UPDATE_CHUNK_DOWNLOAD_FAILED"));}
 let chunk_len=chunk_size.max(1);
 let chunk_count=f.compressed_size.div_ceil(chunk_len) as usize;
 let out_file=fs::OpenOptions::new().create(true).truncate(true).write(true).read(true).open(gz_path).map_err(|e|e.to_string())?;
 out_file.set_len(f.compressed_size).map_err(|e|e.to_string())?;

 let next_chunk=AtomicUsize::new(0);
 let active_route_idx=AtomicUsize::new(0);
 let dead_routes:Vec<AtomicBool>=(0..routes.len()).map(|_|AtomicBool::new(false)).collect();
 let bytes_done=AtomicU64::new(0);
 let failed=AtomicBool::new(false);
 let attempts_log:Mutex<Vec<diagnostics::RouteAttempt>>=Mutex::new(Vec::new());
 let last_failure:Mutex<Option<diagnostics::ClassifiedFailure>>=Mutex::new(None);
 let io_error:Mutex<Option<String>>=Mutex::new(None);
 let last_emit:Mutex<Instant>=Mutex::new(Instant::now()-PROGRESS_EMIT_INTERVAL);
 let workers=chunk_count.min(PARALLEL_WORKERS).max(1);

 std::thread::scope(|scope|{
  for _ in 0..workers{
   scope.spawn(||{
    loop{
     if failed.load(Ordering::Acquire){break;}
     let idx=next_chunk.fetch_add(1,Ordering::Relaxed);
     if idx>=chunk_count{break;}
     let rel_start=(idx as u64)*chunk_len;
     let len=(f.compressed_size-rel_start).min(chunk_len);
     let abs_start=f.offset+rel_start;

     let mut chunk_failure:Option<diagnostics::ClassifiedFailure>=None;
     let mut downloaded_chunk:Option<Vec<u8>>=None;
     for attempt in 0..CHUNK_MAX_ATTEMPTS{
      if failed.load(Ordering::Acquire){return;}
      let start_idx=active_route_idx.load(Ordering::Relaxed)%routes.len();
      let mut succeeded=false;
      let mut tried_any=false;
      for offset in 0..routes.len(){
       if failed.load(Ordering::Acquire){return;}
       let route_idx=(start_idx+offset)%routes.len();
       if dead_routes[route_idx].load(Ordering::Acquire){continue;}
       tried_any=true;
       let target_route=&routes[route_idx];
       let mut attempt_added=0u64;
       match download_span_bytes_classified(
        target_route.client,
        &target_route.url,
        abs_start,
        len,
        archive_size,
        Some(target_route.route.mirror),
        Some(target_route.route.transport),
        |delta|{
         attempt_added+=delta;
         let done_now=bytes_done.fetch_add(delta,Ordering::Relaxed)+delta;
         if let Ok(mut last)=last_emit.try_lock(){
          if last.elapsed()>=PROGRESS_EMIT_INTERVAL{
           *last=Instant::now();
           on_progress((downloaded_before+done_now).min(total),total);
          }
         }
        },
       ){
        Ok(bytes)=>{
         if offset>0{active_route_idx.store(route_idx,Ordering::Relaxed);}
         downloaded_chunk=Some(bytes);
         succeeded=true;
         break;
        }
        Err(err)=>{
         if attempt_added>0{bytes_done.fetch_sub(attempt_added,Ordering::Relaxed);}
         if matches!(err.status,Some(404|410)){
          dead_routes[route_idx].store(true,Ordering::Release);
         }
         if let Ok(mut log)=attempts_log.lock(){record_attempt_dedup(&mut log,&err);}
         chunk_failure=Some(err);
        }
       }
      }
      if succeeded||!tried_any{break;}
      if dead_routes.iter().all(|d|d.load(Ordering::Acquire)){break;}
      if attempt+1<CHUNK_MAX_ATTEMPTS{
       let backoff_ms=(500u64<<(attempt.min(3))).min(4000);
       std::thread::sleep(Duration::from_millis(backoff_ms));
      }
     }

     let Some(bytes)=downloaded_chunk else{
      failed.store(true,Ordering::Release);
      if let Ok(mut guard)=last_failure.lock(){
       if guard.is_none(){*guard=chunk_failure;}
      }
      break;
     };
     if let Err(err)=write_all_at(&out_file,rel_start,&bytes){
      failed.store(true,Ordering::Release);
      if let Ok(mut guard)=io_error.lock(){
       if guard.is_none(){*guard=Some(err.to_string());}
      }
      break;
     }
    }
   });
  }
 });

 if let Some(err)=io_error.into_inner().ok().flatten(){
  return Err(err);
 }
 if failed.load(Ordering::Acquire){
  let attempts=attempts_log.into_inner().unwrap_or_default();
  if let Some(failure)=last_failure.into_inner().ok().flatten(){
   return Err(failure.to_diagnostic_json(&attempts));
  }
  return Err(crate::i18n_error::code("INC_UPDATE_CHUNK_DOWNLOAD_FAILED"));
 }
 out_file.sync_all().map_err(|e|e.to_string())?;
 on_progress((downloaded_before+f.compressed_size).min(total),total);
 Ok(routes[active_route_idx.load(Ordering::Relaxed)%routes.len()].route)
}
#[cfg(test)]
fn download_entry_parallel_to_file(
 http:&reqwest::blocking::Client,
 primary_url:&str,
 fallback_url:&str,
 f:&FileEntry,
 archive_size:u64,
 chunk_size:u64,
 gz_path:&Path,
 downloaded_before:u64,
 total:u64,
 on_progress:&(impl Fn(u64,u64)+Sync),
)->Result<bool,String>{
 let primary=UpdateRoute{mirror:MirrorId::Github,transport:RouteTransport::Direct};
 let fallback=UpdateRoute{mirror:MirrorId::Gitlab,transport:RouteTransport::Direct};
 let routes=[
  ArchiveRoute{route:primary,client:http,url:primary_url.to_owned()},
  ArchiveRoute{route:fallback,client:http,url:fallback_url.to_owned()},
 ];
 let chosen=download_entry_parallel_routes_to_file(&routes,f,archive_size,chunk_size,gz_path,downloaded_before,total,on_progress)?;
 Ok(chosen==fallback)
}
fn peek_status_for(service: &Service, disabled: bool, current_version: &str) -> serde_json::Value {
 if disabled {
  return serde_json::json!({
   "disabled": true,
   "busy": false,
   "hasPending": false,
   "downloaded": false,
   "version": serde_json::Value::Null,
   "currentVersion": current_version,
  });
 }
 match service.0.try_lock() {
  Err(_) => serde_json::json!({
   "disabled": false,
   "busy": true,
   "hasPending": false,
   "downloaded": false,
   "version": serde_json::Value::Null,
   "currentVersion": current_version,
  }),
  Ok(guard) => match guard.as_ref() {
   Some(p) => serde_json::json!({
    "disabled": false,
    "busy": false,
    "hasPending": true,
    "downloaded": p.downloaded,
    "version": p.manifest.version,
    "files": p.changed.len() + p.removed.len(),
    "bytes": p.changed.iter().map(|f| f.compressed_size).sum::<u64>(),
    "mirror": p.mirror.as_str(),
    "transport": p.transport.as_str(),
    "currentVersion": current_version,
   }),
   None => serde_json::json!({
    "disabled": false,
    "busy": false,
    "hasPending": false,
    "downloaded": false,
    "version": serde_json::Value::Null,
    "currentVersion": current_version,
   }),
  },
 }
}

/// Side-effect-free inspection of the current incremental update state.
/// Never clears an already-prepared/downloaded update offer and never hits the network.
#[tauri::command]
pub async fn incremental_peek_status(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
 let identifier = app.config().identifier.clone();
 let disabled = crate::pre_build::should_disable_updater(&identifier, crate::pre_build::is_pre_build())
  || identifier.starts_with("org.myframe.acceptance.");
 let current_version = app.package_info().version.to_string();
 let service = app.state::<Service>();
 Ok(peek_status_for(&service, disabled, &current_version))
}

#[tauri::command]pub async fn incremental_check(app:tauri::AppHandle)->Result<Option<Offer>,String>{tauri::async_runtime::spawn_blocking(move||{
 if crate::pre_build::should_disable_updater(&app.config().identifier, crate::pre_build::is_pre_build()) || app.config().identifier.starts_with("org.myframe.acceptance."){return Ok(None);}
 let (sys_http,direct_http,_has_proxy)=manifest_clients()?;
 let key=app.config().plugins.0.get("updater").and_then(|v|v["pubkey"].as_str()).ok_or_else(|| crate::i18n_error::code("INC_UPDATE_PUBKEY_MISSING"))?.to_owned();
 let routes=ordered_routes();
 let current_ver=version(&app.package_info().version.to_string())?;
 let Some((route,manifest))=fetch_verified_manifest_routes(&routes,&sys_http,direct_http.as_ref(),&key,current_ver)? else{return Ok(None);};
 let service=app.state::<Service>();let mut guard=service.0.try_lock().map_err(|_|crate::i18n_error::code("INC_UPDATE_IN_PROGRESS"))?;
 *guard=None;
 if version(&manifest.version)?<=current_ver{return Ok(None);}
 let exe=std::env::current_exe().map_err(|e|e.to_string())?;let root=exe.parent().ok_or_else(|| crate::i18n_error::code("INC_UPDATE_INSTALL_DIR_INVALID"))?.to_path_buf();no_links(&root)?;
 let changed=changed_files(&manifest,&root)?;
 let baseline:Vec<String>=serde_json::from_str(include_str!(concat!(env!("OUT_DIR"),"/installed-file-list.json"))).map_err(|e|e.to_string())?;
 let latest:BTreeSet<_>=manifest.files.iter().map(|f|f.path.to_ascii_lowercase()).collect();
 let removed:Vec<_>=baseline.into_iter().filter(|p|!latest.contains(&p.to_ascii_lowercase())).collect();
 let token=format!("{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default());let stage=root.join(".tennoledger-update").join(&token);no_links(&stage)?;
 let offer=Offer{version:manifest.version.clone(),files:changed.len()+removed.len(),bytes:changed.iter().map(|f|f.compressed_size).sum(),mirror:route.mirror.as_str().to_owned(),transport:route.transport.as_str().to_owned()};
 *guard=Some(Pending{manifest,changed,removed,root,stage,token,mirror:route.mirror,transport:route.transport,downloaded:false});Ok(Some(offer))
}).await.map_err(|e|e.to_string())?}
#[tauri::command]pub async fn incremental_download(app:tauri::AppHandle)->Result<(),String>{tauri::async_runtime::spawn_blocking(move||{
 let service=app.state::<Service>();let mut guard=service.0.try_lock().map_err(|_|crate::i18n_error::code("INC_UPDATE_IN_PROGRESS"))?;let p=guard.as_mut().ok_or_else(|| crate::i18n_error::code("INC_UPDATE_CHECK_FIRST"))?;
 p.downloaded=false;no_links(&p.stage)?;fs::create_dir_all(&p.stage).map_err(|e|e.to_string())?;
 let mut active_route=UpdateRoute{mirror:p.mirror,transport:p.transport};
 let download_res:Result<(),String>=(||{
  let (sys_http,direct_http,has_proxy)=chunk_clients()?;
  if !has_proxy{active_route.transport=RouteTransport::Direct;}
  let total:u64=p.changed.iter().map(|f|f.compressed_size).sum();let mut downloaded=0;let mut changes=vec![];
  let emit_progress=|done:u64,all:u64|{
   let _=app.emit("incremental-progress",serde_json::json!({"downloaded":done,"total":all}));
  };
  for f in &p.changed{
   let before=hash(&target(&p.root,&f.path)?)?;
   let candidate_routes=build_archive_routes(active_route,has_proxy);
   let archive_routes:Vec<ArchiveRoute<'_>>=candidate_routes.into_iter().map(|route|ArchiveRoute{
    route,
    client:client_for_transport(route.transport,&sys_http,direct_http.as_ref()),
    url:route.mirror.archive_url(&p.manifest.version),
   }).collect();
   let gz_tmp=p.stage.join(".download.gz");
   let winning_route=match download_entry_parallel_routes_to_file(
    &archive_routes,
    f,
    p.manifest.archive_size,
    PARALLEL_CHUNK_SIZE,
    &gz_tmp,
    downloaded,
    total,
    &emit_progress,
   ){
    Ok(route)=>route,
    Err(err)=>{let _=fs::remove_file(&gz_tmp);return Err(err);}
   };
   active_route=winning_route;

   let started=Instant::now();
   let dest=target(&p.stage.join("files"),&f.path)?;fs::create_dir_all(dest.parent().unwrap()).map_err(|e|e.to_string())?;
   let decompress_res=(||->Result<u64,String>{
    let gz_file=fs::File::open(&gz_tmp).map_err(|e|e.to_string())?;
    let mut output=fs::File::create(&dest).map_err(|e|e.to_string())?;
    let mut decoder=flate2::read::GzDecoder::new(BufReader::with_capacity(256*1024,gz_file));
    let written=std::io::copy(&mut decoder.by_ref().take(f.size+1),&mut output).map_err(|e|e.to_string())?;
    output.sync_all().map_err(|e|e.to_string())?;
    Ok(written)
   })();
   let _=fs::remove_file(&gz_tmp);
   let written=decompress_res?;
   if written!=f.size||hash(&dest)?.as_deref()!=Some(f.sha256.as_str()){return Err(diagnostics::classify_failure("archive","hash",started,None,vec![],Some(active_route.mirror),Some(active_route.transport)).to_diagnostic_json(&[]));}
   changes.push(Change{path:f.path.clone(),sha256:f.sha256.clone(),size:f.size,before});downloaded+=f.compressed_size;
   emit_progress(downloaded,total);
  }
  let mut remove=vec![];for path in &p.removed{if let Some(before)=hash(&target(&p.root,path)?)?{remove.push(serde_json::json!({"path":path,"before":before}));}}
  let plan=serde_json::json!({"parent":std::process::id(),"root":p.root,"token":p.token,"version":p.manifest.version,"portable":crate::portable::is_portable(),"files":changes,"remove":remove});
  fs::write(p.stage.join("plan.json"),serde_json::to_vec(&plan).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
  Ok(())
 })();
 p.mirror=active_route.mirror;
 p.transport=active_route.transport;
 if let Err(err)=download_res{
  if no_links(&p.stage).is_ok(){let _=fs::remove_dir_all(&p.stage);}
  return Err(err);
 }
 p.downloaded=true;Ok(())
}).await.map_err(|e|e.to_string())?}
#[tauri::command]pub fn incremental_install(app:tauri::AppHandle)->Result<(),String>{
 #[cfg(windows)] {
  use std::os::windows::process::CommandExt;
  let data_dir=app.path().app_data_dir().map_err(|e|e.to_string())?;
  crate::market::prepare_update(&crate::market_credentials::path(&data_dir))?;
  let service=app.state::<Service>();let guard=service.0.try_lock().map_err(|_|crate::i18n_error::code("INC_UPDATE_IN_PROGRESS"))?;let p=guard.as_ref().filter(|p|p.downloaded).ok_or_else(|| crate::i18n_error::code("INC_UPDATE_NOT_VERIFIED"))?;no_links(&p.stage)?;
  let runner=p.stage.join("TennoLedger.Update.exe");fs::write(&runner,include_bytes!(concat!(env!("OUT_DIR"),"/TennoLedger.Update.exe"))).map_err(|e|e.to_string())?;
  let state_path=p.stage.join("state");
  let pending_path=p.root.join(".tennoledger-update").join("pending");
  write_atomic(&state_path,b"prepared")?;
  write_atomic(&pending_path,p.token.as_bytes())?;
  if let Err(err)=std::process::Command::new(&runner).arg(&p.stage).creation_flags(0x08000000).spawn(){
   let _=fs::remove_file(&pending_path);
   let _=write_atomic(&state_path,b"rolled-back");
   return Err(err.to_string());
  }
  app.exit(0);Ok(())
 }
 #[cfg(not(windows))] {let _=app;Err(crate::i18n_error::code("INC_UPDATE_UNSUPPORTED_PLATFORM"))}
}
#[cfg(windows)]
fn acquire_ack_lock(dir:&Path)->Result<fs::File,String>{
 use std::os::windows::fs::OpenOptionsExt;
 let path=dir.join("ack.lock");no_links(&path)?;
 let deadline=Instant::now()+std::time::Duration::from_secs(5);
 loop{
  match fs::OpenOptions::new().read(true).write(true).create(true).share_mode(0).open(&path){
   Ok(file)=>return Ok(file),
   Err(_)=>if Instant::now()>=deadline{return Err(crate::i18n_error::code("INC_UPDATE_ACK_LOCK_BUSY"));}else{std::thread::sleep(std::time::Duration::from_millis(50));}
  }
 }
}
#[cfg(not(windows))]
fn acquire_ack_lock(dir:&Path)->Result<fs::File,String>{
 let path=dir.join("ack.lock");no_links(&path)?;
 fs::OpenOptions::new().read(true).write(true).create(true).open(&path).map_err(|e|e.to_string())
}
#[cfg(windows)]
fn try_acquire_stage_lock(stage:&Path)->Option<fs::File>{
 use std::os::windows::fs::OpenOptionsExt;
 let path=stage.join("lock");
 if no_links(&path).is_err(){return None;}
 fs::OpenOptions::new().read(true).write(true).create(true).share_mode(0).open(&path).ok()
}
#[cfg(not(windows))]
fn try_acquire_stage_lock(stage:&Path)->Option<fs::File>{
 let path=stage.join("lock");
 if no_links(&path).is_err(){return None;}
 fs::OpenOptions::new().read(true).write(true).create(true).open(&path).ok()
}
fn read_trimmed_state(state_path:&Path)->Result<Option<String>,String>{
 match fs::read_to_string(state_path){
  Ok(text)=>Ok(Some(text.trim().to_string())),
  Err(e) if e.kind()==std::io::ErrorKind::NotFound=>Ok(None),
  Err(e)=>Err(e.to_string()),
 }
}
fn recover_from_base(
 base:&Path,
 is_single_instance_running:impl Fn()->bool,
 spawn_recovery:impl FnOnce(&Path)->Result<(),String>,
)->Result<bool,String>{
 no_links(base)?;
 let pending=base.join("pending");
 let token_raw=match fs::read_to_string(&pending){
  Ok(text)=>text,
  Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(false),
  Err(e)=>return Err(e.to_string()),
 };
 let token=token_raw.trim();
 if token.len()<8||token.len()>80||!token.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){
  let _=fs::remove_file(&pending);
  return Ok(false);
 }
 let stage=base.join(token);
 no_links(&stage)?;
 let state_path=stage.join("state");
 let ready_path=stage.join("ready");
 let state=read_trimmed_state(&state_path)?;
 if matches!(state.as_deref(),Some("committed")|Some("rolled-back")){
  let _=fs::remove_file(&pending);
  return Ok(false);
 }
 if ready_path.exists()&&!matches!(state.as_deref(),Some("rolling-back")|Some("rolled-back")){
  let _ack=acquire_ack_lock(&stage)?;
  let current=read_trimmed_state(&state_path)?;
  if matches!(current.as_deref(),Some("committed")|Some("rolled-back")){
   let _=fs::remove_file(&pending);
   return Ok(false);
  }
  if ready_path.exists()&&!matches!(current.as_deref(),Some("rolling-back")|Some("rolled-back")){
   write_atomic(&state_path,b"committed")?;
   let _=fs::remove_file(&pending);
   return Ok(false);
  }
 }
 if state.is_none(){
  let _=fs::remove_file(&pending);
  return Ok(false);
 }
 if state.as_deref()==Some("prepared"){
  if let Some(_stage_lock)=try_acquire_stage_lock(&stage){
   let current=read_trimmed_state(&state_path)?;
   if current.as_deref()==Some("prepared"){
    let _=write_atomic(&state_path,b"rolled-back");
    let _=fs::remove_file(&pending);
    return Ok(false);
   }
  }
 }
 if state.as_deref()==Some("starting")&&is_single_instance_running(){return Ok(false);}
 spawn_recovery(&stage)?;
 Ok(true)
}
// Recover an interrupted file transaction before opening the database or single-instance lock.
pub fn recover_if_needed()->Result<bool,String>{
 #[cfg(windows)] {
  use std::os::windows::process::CommandExt;
  if std::env::var_os("TENNOLEDGER_UPDATE_ACK").is_some(){return Ok(false);}
  let exe=std::env::current_exe().map_err(|e|e.to_string())?;
  let base=exe.parent().ok_or_else(|| crate::i18n_error::code("INC_UPDATE_INSTALL_DIR_INVALID"))?.join(".tennoledger-update");
  recover_from_base(&base,crate::single_instance::is_running,|stage|{
   let runner=stage.join("TennoLedger.Recovery.exe");
   let embedded=include_bytes!(concat!(env!("OUT_DIR"),"/TennoLedger.Update.exe"));
   let needs_write=fs::read(&runner).map(|existing|existing!=embedded).unwrap_or(true);
   if needs_write{
    fs::write(&runner,embedded).map_err(|e|e.to_string())?;
   }
   std::process::Command::new(runner).arg(stage).arg("--recover").arg("--caller").arg(std::process::id().to_string()).creation_flags(0x08000000).spawn().map_err(|e|e.to_string())?;
   Ok(())
  })
 }
 #[cfg(not(windows))] {Ok(false)}
}
#[tauri::command]pub async fn incremental_ready(app:tauri::AppHandle)->Result<(),String>{
 if std::env::var_os("TENNOLEDGER_UPDATE_ROLLBACK").is_some(){return Err(crate::i18n_error::code("INC_UPDATE_ROLLED_BACK"));}
 let Ok(token)=std::env::var("TENNOLEDGER_UPDATE_ACK")else{return Ok(());};
 if token.len()<8||token.len()>80||!token.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){return Err(crate::i18n_error::code("INC_UPDATE_TOKEN_INVALID"));}
 let confirmed=tauri::async_runtime::spawn_blocking(move||->Result<bool,String>{
  let exe=std::env::current_exe().map_err(|e|e.to_string())?;
  let dir=exe.parent().ok_or_else(|| crate::i18n_error::code("INC_UPDATE_INSTALL_DIR_INVALID"))?.join(".tennoledger-update").join(token);
  no_links(&dir)?;
  let _ack=acquire_ack_lock(&dir)?;
  match read_trimmed_state(&dir.join("state"))?.as_deref(){
   Some("starting")=>{write_atomic(&dir.join("ready"),b"ready")?;Ok(true)}
   Some("committed")=>Ok(false),
   Some("rolling-back")|Some("rolled-back")=>Err(crate::i18n_error::code("INC_UPDATE_STARTUP_TIMEOUT")),
   _=>Ok(false),
  }
 }).await.map_err(|e|e.to_string())??;
 if confirmed{
  app.state::<crate::collector::Collector>().watch_account(&app);
  let _=crate::updates::update_resume(app).await;
 }
 Ok(())
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn manifest_404_is_absent_but_other_http_errors_are_diagnostic(){
  use std::{net::TcpListener,io::Write,time::Duration};
  for status in [404,403,500,200]{
   let listener=TcpListener::bind("127.0.0.1:0").unwrap();let addr=listener.local_addr().unwrap();
   let server=std::thread::spawn(move||{let (mut stream,_)=listener.accept().unwrap();let mut buf=[0;2048];let _=stream.read(&mut buf);write!(stream,"HTTP/1.1 {status} Test\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}").unwrap();});
   let start=Instant::now();let response=reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap().get(format!("http://{addr}/?credential=hidden")).send().unwrap();
   let result=manifest_body(response,start);match status {404=>assert!(result.unwrap().is_none()),200=>assert_eq!(result.unwrap().unwrap(),b"{}"),_=>{let diagnostic=result.unwrap_err();let value:serde_json::Value=serde_json::from_str(&diagnostic).unwrap();assert_eq!(value["kind"],"http");assert_eq!(value["status"],status);assert!(!diagnostic.contains("hidden"));}}server.join().unwrap();
  }
 }
 #[test]fn paths_reject_escape_duplicates_and_unknown_roots(){for p in ["../x","collector/../x","helper/C:/x","collector/con.dll","collector/COM1.txt","collector/a.","collector/a ","collector//x","settings.json","collector/a\\b"]{assert!(!valid_path(p),"{p}");}for p in ["myframe-desktop.exe","collector/_internal/x.dll","helper/warframe-api-helper.exe"]{assert!(valid_path(p));}}
 #[test]fn versions_are_numeric_and_reject_invalid(){assert!(version("0.1.10").unwrap()>version("0.1.9").unwrap());for v in ["v1.2.3","1.2","1.2.3/../","1.2.3.4"]{assert!(version(v).is_err());}}
 #[test]fn only_changed_or_missing_files_are_selected(){
  let root=std::env::temp_dir().join(format!("tennoledger-diff-{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));fs::create_dir_all(root.join("helper")).unwrap();fs::write(root.join("myframe-desktop.exe"),b"same").unwrap();
  let entry=|path:&str,data:&[u8]|FileEntry{path:path.into(),sha256:format!("{:x}",Sha256::digest(data)),size:data.len()as u64,compressed_size:1,offset:0};
  let m=Manifest{schema:1,version:"0.1.6".into(),archive_size:1,files:vec![entry("myframe-desktop.exe",b"same"),entry("helper/new.dll",b"new")]};
  assert_eq!(changed_files(&m,&root).unwrap().iter().map(|f|f.path.as_str()).collect::<Vec<_>>(),vec!["helper/new.dll"]);
  fs::write(root.join("myframe-desktop.exe"),b"changed").unwrap();assert_eq!(changed_files(&m,&root).unwrap().len(),2);
  fs::remove_dir_all(root).unwrap();
 }
 #[test]#[ignore="requires signed incremental release artifacts"]fn actual_signed_incremental_manifest_and_archive(){
  use std::io::{Seek,SeekFrom};
  let folder=PathBuf::from(std::env::var("MYFRAME_UPDATE_MANIFEST").unwrap()).parent().unwrap().to_path_buf();
  let raw=fs::read(folder.join("incremental.json")).unwrap();let sig=fs::read_to_string(folder.join("incremental.json.sig")).unwrap();let config:serde_json::Value=serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
  let key=config["plugins"]["updater"]["pubkey"].as_str().unwrap();let m=verify(&raw,&sig,key).unwrap();
  let mut corrupted=raw.clone();corrupted[0]^=1;assert!(verify(&corrupted,&sig,key).is_err());
  let mut archive=fs::File::open(folder.join("incremental.bin")).unwrap();assert_eq!(archive.metadata().unwrap().len(),m.archive_size);
  for file in m.files{archive.seek(SeekFrom::Start(file.offset)).unwrap();let mut packed=vec![];archive.by_ref().take(file.compressed_size).read_to_end(&mut packed).unwrap();let decoder=flate2::read::GzDecoder::new(packed.as_slice());let mut out=vec![];decoder.take(file.size+1).read_to_end(&mut out).unwrap();assert_eq!(out.len()as u64,file.size);assert_eq!(format!("{:x}",Sha256::digest(&out)),file.sha256);}
 }
 #[test]fn tampered_or_unsigned_manifest_is_rejected(){assert!(verify(b"{}","bad","bad").is_err());}
 #[test]fn recover_from_base_handles_corrupt_pending_missing_state_unstarted_prepared_and_ready_commit(){
  let root=std::env::temp_dir().join(format!("tennoledger-recover-{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
  let base=root.join(".tennoledger-update");
  fs::create_dir_all(&base).unwrap();

  // 1. Empty or invalid pending is cleaned without bricking startup.
  let pending=base.join("pending");
  fs::write(&pending,b"   ").unwrap();
  let mut spawned=false;
  assert!(!recover_from_base(&base,||false,|_|{spawned=true;Ok(())}).unwrap());
  assert!(!spawned);
  assert!(!pending.exists());

  // 2. Missing stage/state (without ready) cleans pending and returns Ok(false).
  let token="recover-case-1234";
  let stage=base.join(token);
  fs::create_dir_all(&stage).unwrap();
  write_atomic(&pending,token.as_bytes()).unwrap();
  assert!(!recover_from_base(&base,||false,|_|{spawned=true;Ok(())}).unwrap());
  assert!(!spawned);
  assert!(!pending.exists());

  // 3. Unstarted "prepared" stage with unheld stage/lock cleans pending and marks rolled-back.
  write_atomic(&stage.join("state"),b"prepared").unwrap();
  write_atomic(&pending,token.as_bytes()).unwrap();
  assert!(!recover_from_base(&base,||false,|_|{spawned=true;Ok(())}).unwrap());
  assert!(!spawned);
  assert!(!pending.exists());
  assert_eq!(fs::read_to_string(stage.join("state")).unwrap(),"rolled-back");

  // 4. FV-01: ready present + truncated empty state self-commits instead of rolling back.
  write_atomic(&stage.join("state"),b"").unwrap();
  write_atomic(&stage.join("ready"),b"ready").unwrap();
  write_atomic(&pending,token.as_bytes()).unwrap();
  assert!(!recover_from_base(&base,||false,|_|{spawned=true;Ok(())}).unwrap());
  assert!(!spawned);
  assert!(!pending.exists());
  assert_eq!(fs::read_to_string(stage.join("state")).unwrap(),"committed");

  // 5. ready present + rolling-back must NOT commit; invokes recovery.
  write_atomic(&stage.join("state"),b"rolling-back").unwrap();
  write_atomic(&pending,token.as_bytes()).unwrap();
  assert!(recover_from_base(&base,||false,|_|{spawned=true;Ok(())}).unwrap());
  assert!(spawned);
  assert!(pending.exists());

  let _=fs::remove_dir_all(&root);
 }
 #[test]fn manifest_fail_closed_on_bad_signature_and_range_validation(){
  use std::{io::Write as _,net::TcpListener,sync::{Arc,atomic::{AtomicUsize,Ordering}},time::Duration};
  // Mirror 1 serves 200 manifest + tampered signature; mirror 2 must NEVER be hit.
  let m1=TcpListener::bind("127.0.0.1:0").unwrap();let a1=m1.local_addr().unwrap();
  let m2=TcpListener::bind("127.0.0.1:0").unwrap();let a2=m2.local_addr().unwrap();
  let m2_hits=Arc::new(AtomicUsize::new(0));
  let m2_hits_clone=Arc::clone(&m2_hits);
  let t1=std::thread::spawn(move||{
   for _ in 0..2{
    let (mut s,_)=m1.accept().unwrap();let mut buf=[0;1024];let _=s.read(&mut buf);
    let req=String::from_utf8_lossy(&buf);
    let body=if req.contains(".sig"){"invalid-sig"}else{"{}"};
    let _=write!(s,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body);
   }
  });
  m2.set_nonblocking(true).unwrap();
  let http=reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let m1_manifest=format!("http://{a1}/incremental.json");
  let m1_sig=format!("http://{a1}/incremental.json.sig");
  let m2_manifest=format!("http://{a2}/incremental.json");
  let m2_sig=format!("http://{a2}/incremental.json.sig");
  let endpoints=[(1u8,m1_manifest.as_str(),m1_sig.as_str()),(2u8,m2_manifest.as_str(),m2_sig.as_str())];
  let err=fetch_verified_manifest_from_endpoints(&http,&endpoints,"not-a-valid-pubkey").err().unwrap();
  assert!(err.contains("signature"));
  if m2.accept().is_ok(){m2_hits_clone.fetch_add(1,Ordering::SeqCst);}
  assert_eq!(m2_hits.load(Ordering::SeqCst),0);
  t1.join().unwrap();

  // Mirror 1 returns 404 + Mirror 2 returns 500 -> Ok(None) (manifest absent on primary).
  let l404=TcpListener::bind("127.0.0.1:0").unwrap();let a404=l404.local_addr().unwrap();
  let l500=TcpListener::bind("127.0.0.1:0").unwrap();let a500=l500.local_addr().unwrap();
  let s404=std::thread::spawn(move||{let (mut s,_)=l404.accept().unwrap();let mut b=[0;512];let _=s.read(&mut b);let _=write!(s,"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");});
  let s500=std::thread::spawn(move||{let (mut s,_)=l500.accept().unwrap();let mut b=[0;512];let _=s.read(&mut b);let _=write!(s,"HTTP/1.1 500 Err\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");});
  let u404=format!("http://{a404}/m");let u500=format!("http://{a500}/m");
  assert!(fetch_verified_manifest_from_endpoints(&http,&[(1u8,u404.as_str(),u404.as_str()),(2u8,u500.as_str(),u500.as_str())],"bad").unwrap().is_none());
  s404.join().unwrap();s500.join().unwrap();

  // download_range_bytes_with_progress validates 206 Partial Content & Content-Range.
  let entry=FileEntry{path:"myframe-desktop.exe".into(),sha256:"0".repeat(64),size:4,compressed_size:4,offset:10};
  let lr=TcpListener::bind("127.0.0.1:0").unwrap();let ar=lr.local_addr().unwrap();
  let sr=std::thread::spawn(move||{
   // First response: exact 206 + matching Content-Range
   let (mut s,_)=lr.accept().unwrap();let mut b=[0;1024];let _=s.read(&mut b);
   let _=write!(s,"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 10-13/100\r\nContent-Length: 4\r\nConnection: close\r\n\r\nABCD");
   // Second response: mismatched Content-Range must fail
   let (mut s2,_)=lr.accept().unwrap();let mut b2=[0;1024];let _=s2.read(&mut b2);
   let _=write!(s2,"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-3/100\r\nContent-Length: 4\r\nConnection: close\r\n\r\nABCD");
  });
  let range_url=format!("http://{ar}/archive.bin");
  let mut progress=vec![];
  let got=download_range_bytes_with_progress(&http,&range_url,&entry,100,0,4,|d,t|progress.push((d,t))).unwrap();
  assert_eq!(got,b"ABCD");
  assert_eq!(progress.last(),Some(&(4,4)));
  let bad_range=download_range_bytes_with_progress(&http,&range_url,&entry,100,0,4,|_,_|{}).unwrap_err();
  assert!(bad_range.contains("\"range\""));
  sr.join().unwrap();
 }
 #[test]fn parallel_chunked_download_reassembles_chunks_and_fails_over_to_fallback(){
  use std::{io::Write as _,net::TcpListener,sync::{Arc,atomic::{AtomicBool,Ordering}},time::Duration};
  let payload:Vec<u8>=(0..10_000usize).map(|i|((i*31+7)&0xff) as u8).collect();
  let prefix_len=128u64;
  let archive_size=prefix_len+payload.len() as u64+64;
  let payload_for_fb=payload.clone();

  fn read_http_headers(stream: &mut std::net::TcpStream) -> String {
   let _ = stream.set_nonblocking(false);
   let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
   let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
   let mut req_bytes = Vec::with_capacity(512);
   let mut buf = [0u8; 512];
   while req_bytes.len() < 8192 {
    match stream.read(&mut buf) {
     Ok(0) => break,
     Ok(n) => {
      req_bytes.extend_from_slice(&buf[..n]);
      if req_bytes.windows(4).any(|w| w == b"\r\n\r\n") {
       break;
      }
     }
     Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
     Err(_) => break,
    }
   }
   String::from_utf8_lossy(&req_bytes).into_owned()
  }

  // Primary listener returns 503 on every request -> workers must fail over to fallback cleanly.
  let lp=TcpListener::bind("127.0.0.1:0").unwrap();let ap=lp.local_addr().unwrap();
  lp.set_nonblocking(true).unwrap();
  let stop_p=Arc::new(AtomicBool::new(false));
  let stop_p_ref=Arc::clone(&stop_p);
  let tp=std::thread::spawn(move||{
   while !stop_p_ref.load(Ordering::Relaxed){
    if let Ok((mut s,_))=lp.accept(){
     let _=read_http_headers(&mut s);
     let _=write!(s,"HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
     let _=s.flush();
    }else{
     std::thread::sleep(Duration::from_millis(5));
    }
   }
  });

  // Fallback listener serves exact Range slices.
  let lf=TcpListener::bind("127.0.0.1:0").unwrap();let af=lf.local_addr().unwrap();
  lf.set_nonblocking(true).unwrap();
  let stop_f=Arc::new(AtomicBool::new(false));
  let stop_f_ref=Arc::clone(&stop_f);
  let tf=std::thread::spawn(move||{
   while !stop_f_ref.load(Ordering::Relaxed){
    if let Ok((mut s,_))=lf.accept(){
     let req=read_http_headers(&mut s);
     if let Some(line)=req.lines().find(|l|l.to_ascii_lowercase().starts_with("range: bytes=")){
      let spec=line.split("bytes=").nth(1).unwrap_or("").trim();
      let mut parts=spec.split('-');
      let start:u64=parts.next().unwrap().parse().unwrap();
      let end:u64=parts.next().unwrap().parse().unwrap();
      let rel_s=(start-prefix_len) as usize;
      let rel_e=(end-prefix_len) as usize;
      let slice=&payload_for_fb[rel_s..=rel_e];
      let header=format!("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{archive_size}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",slice.len());
      let _=s.write_all(header.as_bytes());
      let _=s.write_all(slice);
      let _=s.flush();
     }
    }else{
     std::thread::sleep(Duration::from_millis(5));
    }
   }
  });

  let dir=std::env::temp_dir().join(format!("tennoledger-parallel-{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
  fs::create_dir_all(&dir).unwrap();
  let gz_path=dir.join("out.gz");
  let entry=FileEntry{path:"myframe-desktop.exe".into(),sha256:"0".repeat(64),size:payload.len() as u64,compressed_size:payload.len() as u64,offset:prefix_len};
  let http=reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(5)).build().unwrap();
  let last_done=AtomicU64::new(0);
  let used_fb=download_entry_parallel_to_file(
   &http,
   &format!("http://{ap}/archive.bin"),
   &format!("http://{af}/archive.bin"),
   &entry,
   archive_size,
   1024,
   &gz_path,
   0,
   payload.len() as u64,
   &|done,_|{last_done.store(done,Ordering::Relaxed);},
  ).unwrap();
  stop_p.store(true,Ordering::Relaxed);
  stop_f.store(true,Ordering::Relaxed);
  tp.join().unwrap();
  tf.join().unwrap();
  assert!(used_fb);
  assert_eq!(last_done.load(Ordering::Relaxed),payload.len() as u64);
  assert_eq!(fs::read(&gz_path).unwrap(),payload);
  let _=fs::remove_dir_all(&dir);
 }

 #[test]
 fn incremental_peek_status_is_side_effect_free_and_reports_busy_disabled_and_pending() {
  let service = Service::default();
  let empty = peek_status_for(&service, false, "0.1.20");
  assert_eq!(empty["disabled"], false);
  assert_eq!(empty["busy"], false);
  assert_eq!(empty["hasPending"], false);
  assert_eq!(empty["downloaded"], false);
  assert!(empty["version"].is_null());

  let disabled = peek_status_for(&service, true, "0.1.20");
  assert_eq!(disabled["disabled"], true);
  assert_eq!(disabled["hasPending"], false);

  {
   let mut guard = service.0.lock().unwrap();
   *guard = Some(Pending {
    manifest: Manifest {
     schema: 1,
     version: "0.1.21".into(),
     archive_size: 1024,
     files: vec![],
    },
    changed: vec![FileEntry {
     path: "myframe-desktop.exe".into(),
     sha256: "0".repeat(64),
     size: 2048,
     compressed_size: 512,
     offset: 0,
    }],
    removed: vec![],
    root: PathBuf::from("."),
    stage: PathBuf::from("."),
    token: "tok-12345678".into(),
    mirror: MirrorId::Github,
    transport: RouteTransport::Direct,
    downloaded: true,
   });
   // Holding lock simulates active check/download -> peek must report busy without blocking.
   let busy = peek_status_for(&service, false, "0.1.20");
   assert_eq!(busy["busy"], true);
   assert_eq!(busy["hasPending"], false);
  }

  let pending = peek_status_for(&service, false, "0.1.20");
  assert_eq!(pending["busy"], false);
  assert_eq!(pending["hasPending"], true);
  assert_eq!(pending["downloaded"], true);
  assert_eq!(pending["version"], "0.1.21");
  assert_eq!(pending["files"], 1);
  assert_eq!(pending["bytes"], 512);

  // Peeking again must still see the exact same downloaded offer untouched.
  let pending_again = peek_status_for(&service, false, "0.1.20");
  assert_eq!(pending_again["hasPending"], true);
  assert_eq!(pending_again["downloaded"], true);
  assert_eq!(pending_again["version"], "0.1.21");
  assert_eq!(pending_again["transport"], "direct");
 }

 const TEST_MINISIGN_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3QgcHVia2V5ClJXUVJJak5FVldaM2lCR3p5ZGtsRnBrMk4zbWpnVXVCRFVVV3AvZndwZ2lsVTEyeTlCeitiVkRrCg==";
 const TEST_SIGNED_MANIFEST: &str = r#"{"schema":1,"version":"9.9.9","archive_size":16,"files":[{"path":"myframe-desktop.exe","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":16,"compressed_size":16,"offset":0}]}"#;
 const TEST_MANIFEST_SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Qgc2lnClJVUVJJak5FVldaM2lDMXc2VDZBMGJSQmIrVytpLzl1RlFwaDFaenlFVmhucDJyRCtBd1I4OVd3emtZZHh3cEVQcDJWSkdlUGhwdlpzem15M3p0K2hOc1cyRlVVR2x1T29RQT0KdHJ1c3RlZCBjb21tZW50OiB0ZXN0LWZpeHR1cmUKSm1WRkxUb3NrdGVsNXA5YndrcGdkNjV5OUJMQ3lENytqakpreTNPNDVUK2RwZ0VZa1JDemw2WWNna0UzbVdUbmRRaHl4djY1VFNUUVo4cXZ1Z3RTQWc9PQo=";

 #[test]
 fn hedged_manifest_fetch_falls_back_from_stalled_primary_and_proxy_to_direct() {
  use std::{io::Write as _, net::TcpListener};
  let stalled = TcpListener::bind("127.0.0.1:0").unwrap();
  let stalled_addr = stalled.local_addr().unwrap();
  let release_stalled = Arc::new(AtomicBool::new(false));
  let release_clone = Arc::clone(&release_stalled);
  let t_stalled = std::thread::spawn(move || {
   if let Ok((_s, _)) = stalled.accept() {
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline && !release_clone.load(Ordering::Acquire) {
     std::thread::sleep(Duration::from_millis(20));
    }
   }
  });

  let failing_503 = TcpListener::bind("127.0.0.1:0").unwrap();
  let failing_addr = failing_503.local_addr().unwrap();
  let t_503 = std::thread::spawn(move || {
   if let Ok((mut s, _)) = failing_503.accept() {
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let _ = write!(
     s,
     "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
   }
  });

  let healthy = TcpListener::bind("127.0.0.1:0").unwrap();
  let healthy_addr = healthy.local_addr().unwrap();
  let t_healthy = std::thread::spawn(move || {
   for _ in 0..2 {
    let (mut s, _) = healthy.accept().unwrap();
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let req = String::from_utf8_lossy(&buf);
    let body = if req.contains(".sig") {
     TEST_MANIFEST_SIG
    } else {
     TEST_SIGNED_MANIFEST
    };
    let _ = write!(
     s,
     "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
     body.len(),
     body
    );
   }
  });

  let direct = reqwest::blocking::Client::builder()
   .no_proxy()
   .timeout(Duration::from_secs(4))
   .build()
   .unwrap();

  let r1 = UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Proxy };
  let r2 = UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Proxy };
  let r3 = UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct };

  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: r1,
    http: direct.clone(),
    manifest_url: format!("http://{stalled_addr}/incremental.json"),
    signature_url: format!("http://{stalled_addr}/incremental.json.sig"),
    mirror: Some(r1.mirror),
    transport: Some(r1.transport),
   },
   ManifestRouteEndpoint {
    tag: r2,
    http: direct.clone(),
    manifest_url: format!("http://{failing_addr}/incremental.json"),
    signature_url: format!("http://{failing_addr}/incremental.json.sig"),
    mirror: Some(r2.mirror),
    transport: Some(r2.transport),
   },
   ManifestRouteEndpoint {
    tag: r3,
    http: direct,
    manifest_url: format!("http://{healthy_addr}/incremental.json"),
    signature_url: format!("http://{healthy_addr}/incremental.json.sig"),
    mirror: Some(r3.mirror),
    transport: Some(r3.transport),
   },
  ];

  let started = Instant::now();
  let (winning_route, manifest) = fetch_verified_manifest_hedged(
   endpoints,
   TEST_MINISIGN_PUBKEY,
   (0, 1, 0),
   Duration::from_millis(120),
   Duration::from_secs(4),
  )
  .unwrap()
  .unwrap();
  let elapsed = started.elapsed();
  release_stalled.store(true, Ordering::Release);

  assert_eq!(winning_route, r3);
  assert_eq!(manifest.version, "9.9.9");
  assert!(elapsed < Duration::from_millis(1800), "hedged fetch waited too long: {elapsed:?}");

  t_healthy.join().unwrap();
  t_503.join().unwrap();
  t_stalled.join().unwrap();
 }

 #[test]
 fn hedged_manifest_tampered_signature_fails_closed_without_transport_fallback() {
  use std::{io::Write as _, net::TcpListener};
  let m1 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a1 = m1.local_addr().unwrap();
  let m2 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a2 = m2.local_addr().unwrap();
  m2.set_nonblocking(true).unwrap();

  let tampered_manifest = TEST_SIGNED_MANIFEST.replace("9.9.9", "9.9.8");
  let t1 = std::thread::spawn(move || {
   for _ in 0..2 {
    let (mut s, _) = m1.accept().unwrap();
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let req = String::from_utf8_lossy(&buf);
    let body = if req.contains(".sig") {
     TEST_MANIFEST_SIG
    } else {
     tampered_manifest.as_str()
    };
    let _ = write!(
     s,
     "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
     body.len(),
     body
    );
   }
  });

  let direct = reqwest::blocking::Client::builder()
   .no_proxy()
   .timeout(Duration::from_secs(2))
   .build()
   .unwrap();

  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Proxy },
    http: direct.clone(),
    manifest_url: format!("http://{a1}/incremental.json"),
    signature_url: format!("http://{a1}/incremental.json.sig"),
    mirror: Some(MirrorId::Github),
    transport: Some(RouteTransport::Proxy),
   },
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    http: direct,
    manifest_url: format!("http://{a2}/incremental.json"),
    signature_url: format!("http://{a2}/incremental.json.sig"),
    mirror: Some(MirrorId::Gitlab),
    transport: Some(RouteTransport::Direct),
   },
  ];

  let err = fetch_verified_manifest_hedged(
   endpoints,
   TEST_MINISIGN_PUBKEY,
   (0, 1, 0),
   Duration::from_millis(1500),
   Duration::from_secs(2),
  )
  .err()
  .unwrap();
  let parsed: serde_json::Value = serde_json::from_str(&err).unwrap();
  assert_eq!(parsed["stage"], "signature");
  assert_eq!(parsed["kind"], "signature");
  assert!(m2.accept().is_err(), "fallback route must never be contacted after bad signature");
  t1.join().unwrap();
 }

 #[test]
 fn hedged_manifest_records_all_route_attempts_when_all_routes_fail() {
  use std::{io::Write as _, net::TcpListener};
  let dead_proxy = TcpListener::bind("127.0.0.1:0").unwrap();
  let dead_proxy_addr = dead_proxy.local_addr().unwrap();
  drop(dead_proxy);

  let l503 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a503 = l503.local_addr().unwrap();
  let t503 = std::thread::spawn(move || {
   if let Ok((mut s, _)) = l503.accept() {
    let mut buf = [0u8; 512];
    let _ = s.read(&mut buf);
    let _ = write!(s, "HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
   }
  });

  let ltls = TcpListener::bind("127.0.0.1:0").unwrap();
  let atls = ltls.local_addr().unwrap();
  let ttls = std::thread::spawn(move || {
   if let Ok((mut s, _)) = ltls.accept() {
    let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
    std::thread::sleep(Duration::from_millis(40));
   }
  });

  let proxy_client = reqwest::blocking::Client::builder()
   .proxy(reqwest::Proxy::all(format!("http://{dead_proxy_addr}")).unwrap())
   .timeout(Duration::from_secs(2))
   .build()
   .unwrap();
  let direct_client = reqwest::blocking::Client::builder()
   .no_proxy()
   .timeout(Duration::from_secs(2))
   .build()
   .unwrap();

  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Proxy },
    http: proxy_client,
    manifest_url: "http://example.invalid/incremental.json?token=secret".into(),
    signature_url: "http://example.invalid/incremental.json.sig".into(),
    mirror: Some(MirrorId::Github),
    transport: Some(RouteTransport::Proxy),
   },
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Proxy },
    http: direct_client.clone(),
    manifest_url: format!("http://{a503}/incremental.json"),
    signature_url: format!("http://{a503}/incremental.json.sig"),
    mirror: Some(MirrorId::Gitlab),
    transport: Some(RouteTransport::Proxy),
   },
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    http: direct_client,
    manifest_url: format!("https://{atls}/incremental.json?token=secret2"),
    signature_url: format!("https://{atls}/incremental.json.sig"),
    mirror: Some(MirrorId::Gitlab),
    transport: Some(RouteTransport::Direct),
   },
  ];

  let err = fetch_verified_manifest_hedged(
   endpoints,
   TEST_MINISIGN_PUBKEY,
   (0, 1, 0),
   Duration::from_millis(150),
   Duration::from_secs(2),
  )
  .err()
  .unwrap();
  t503.join().unwrap();
  ttls.join().unwrap();

  assert!(!err.contains("secret"));
  assert!(!err.contains("example.invalid"));
  let parsed: serde_json::Value = serde_json::from_str(&err).unwrap();
  let attempts = parsed["attempts"].as_array().unwrap();
  assert_eq!(attempts.len(), 3, "{err}");
  assert!(attempts.iter().any(|a| a["mirror"] == "github" && a["transport"] == "proxy"));
  assert!(attempts.iter().any(|a| a["mirror"] == "gitlab" && a["transport"] == "proxy" && a["status"] == 503));
  assert!(attempts.iter().any(|a| a["mirror"] == "gitlab" && a["transport"] == "direct" && a["kind"] == "tls"));
 }

 #[test]
 fn parallel_chunk_download_fails_over_proxy_to_direct_and_promotes_sticky_route() {
  use std::{io::Write as _, net::TcpListener};
  let payload: Vec<u8> = (0..8_192usize).map(|i| ((i * 17 + 3) & 0xff) as u8).collect();
  let prefix_len = 64u64;
  let archive_size = prefix_len + payload.len() as u64 + 32;
  let payload_clone = payload.clone();

  let dead_proxy = TcpListener::bind("127.0.0.1:0").unwrap();
  let dead_proxy_addr = dead_proxy.local_addr().unwrap();
  drop(dead_proxy);

  let direct_server = TcpListener::bind("127.0.0.1:0").unwrap();
  let direct_addr = direct_server.local_addr().unwrap();
  direct_server.set_nonblocking(true).unwrap();
  let stop = Arc::new(AtomicBool::new(false));
  let stop_ref = Arc::clone(&stop);
  let direct_hits = Arc::new(AtomicUsize::new(0));
  let direct_hits_ref = Arc::clone(&direct_hits);
  let server_thread = std::thread::spawn(move || {
   while !stop_ref.load(Ordering::Relaxed) {
    if let Ok((mut s, _)) = direct_server.accept() {
     let _ = s.set_nonblocking(false);
     let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
     let mut req = Vec::new();
     let mut buf = [0u8; 512];
     while req.len() < 4096 {
      match s.read(&mut buf) {
       Ok(0) | Err(_) => break,
       Ok(n) => {
        req.extend_from_slice(&buf[..n]);
        if req.windows(4).any(|w| w == b"\r\n\r\n") {
         break;
        }
       }
      }
     }
     let text = String::from_utf8_lossy(&req);
     if let Some(line) = text.lines().find(|l| l.to_ascii_lowercase().starts_with("range: bytes=")) {
      direct_hits_ref.fetch_add(1, Ordering::Relaxed);
      let spec = line.split("bytes=").nth(1).unwrap_or("").trim();
      let mut parts = spec.split('-');
      let start: u64 = parts.next().unwrap().parse().unwrap();
      let end: u64 = parts.next().unwrap().parse().unwrap();
      let slice = &payload_clone[(start - prefix_len) as usize..=(end - prefix_len) as usize];
      let header = format!(
       "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{archive_size}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
       slice.len()
      );
      let _ = s.write_all(header.as_bytes());
      let _ = s.write_all(slice);
      let _ = s.flush();
     }
    } else {
     std::thread::sleep(Duration::from_millis(5));
    }
   }
  });

  let proxy_client = reqwest::blocking::Client::builder()
   .proxy(reqwest::Proxy::all(format!("http://{dead_proxy_addr}")).unwrap())
   .connect_timeout(Duration::from_secs(2))
   .timeout(Duration::from_secs(2))
   .build()
   .unwrap();
  let direct_client = reqwest::blocking::Client::builder()
   .no_proxy()
   .connect_timeout(Duration::from_secs(2))
   .timeout(Duration::from_secs(5))
   .build()
   .unwrap();

  let dir = std::env::temp_dir().join(format!(
   "tennoledger-proxy-direct-{}-{}",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap()
  ));
  fs::create_dir_all(&dir).unwrap();
  let gz_path = dir.join("out.gz");
  let entry = FileEntry {
   path: "myframe-desktop.exe".into(),
   sha256: "0".repeat(64),
   size: payload.len() as u64,
   compressed_size: payload.len() as u64,
   offset: prefix_len,
  };

  let routes = vec![
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Proxy },
    client: &proxy_client,
    url: format!("http://{direct_addr}/archive.bin"),
   },
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Proxy },
    client: &proxy_client,
    url: format!("http://{direct_addr}/archive.bin"),
   },
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    client: &direct_client,
    url: format!("http://{direct_addr}/archive.bin"),
   },
  ];

  let winning = download_entry_parallel_routes_to_file(
   &routes,
   &entry,
   archive_size,
   1024,
   &gz_path,
   0,
   payload.len() as u64,
   &|_, _| {},
  )
  .unwrap();

  stop.store(true, Ordering::Relaxed);
  server_thread.join().unwrap();

  assert_eq!(
   winning,
   UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct }
  );
  assert_eq!(fs::read(&gz_path).unwrap(), payload);
  assert_eq!(direct_hits.load(Ordering::Relaxed), 8);
  let _ = fs::remove_dir_all(&dir);
 }

 #[test]
 fn parallel_chunk_download_reports_all_attempted_routes_when_all_fail() {
  use std::{io::Write as _, net::TcpListener};
  let spawn_status = |code: u16| {
   let listener = TcpListener::bind("127.0.0.1:0").unwrap();
   let addr = listener.local_addr().unwrap();
   listener.set_nonblocking(true).unwrap();
   let stop = Arc::new(AtomicBool::new(false));
   let stop_ref = Arc::clone(&stop);
   let handle = std::thread::spawn(move || {
    while !stop_ref.load(Ordering::Relaxed) {
     if let Ok((mut s, _)) = listener.accept() {
      let _ = s.set_nonblocking(false);
      let mut buf = [0u8; 512];
      let _ = s.read(&mut buf);
      let _ = write!(
       s,
       "HTTP/1.1 {code} Err\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
      );
     } else {
      std::thread::sleep(Duration::from_millis(5));
     }
    }
   });
   (addr, stop, handle)
  };

  let (a1, s1, h1) = spawn_status(503);
  let (a2, s2, h2) = spawn_status(502);
  let (a3, s3, h3) = spawn_status(500);

  let client = reqwest::blocking::Client::builder()
   .no_proxy()
   .timeout(Duration::from_secs(2))
   .build()
   .unwrap();
  let dir = std::env::temp_dir().join(format!(
   "tennoledger-all-fail-{}-{}",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap()
  ));
  fs::create_dir_all(&dir).unwrap();
  let gz_path = dir.join("out.gz");
  let entry = FileEntry {
   path: "myframe-desktop.exe".into(),
   sha256: "0".repeat(64),
   size: 16,
   compressed_size: 16,
   offset: 0,
  };
  let routes = vec![
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Proxy },
    client: &client,
    url: format!("http://{a1}/archive.bin?secret=topsecret"),
   },
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Proxy },
    client: &client,
    url: format!("http://{a2}/archive.bin"),
   },
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    client: &client,
    url: format!("http://{a3}/archive.bin"),
   },
  ];

  let err = download_entry_parallel_routes_to_file(
   &routes,
   &entry,
   16,
   16,
   &gz_path,
   0,
   16,
   &|_, _| {},
  )
  .unwrap_err();

  s1.store(true, Ordering::Relaxed);
  s2.store(true, Ordering::Relaxed);
  s3.store(true, Ordering::Relaxed);
  h1.join().unwrap();
  h2.join().unwrap();
  h3.join().unwrap();
  let _ = fs::remove_dir_all(&dir);

  assert!(!err.contains("topsecret"));
  let parsed: serde_json::Value = serde_json::from_str(&err).unwrap();
  let attempts = parsed["attempts"].as_array().unwrap();
  assert_eq!(attempts.len(), 3, "{err}");
  assert!(attempts.iter().any(|a| a["mirror"] == "github" && a["transport"] == "proxy" && a["status"] == 503));
  assert!(attempts.iter().any(|a| a["mirror"] == "gitlab" && a["transport"] == "proxy" && a["status"] == 502));
  assert!(attempts.iter().any(|a| a["mirror"] == "gitlab" && a["transport"] == "direct" && a["status"] == 500));
 }

 #[test]
 fn parallel_chunk_download_skips_404_mirror_on_subsequent_chunks() {
  use std::{io::Write as _, net::TcpListener};
  let payload: Vec<u8> = (0u8..=255).cycle().take(4096).collect();
  let archive_size = payload.len() as u64;

  let dead_listener = TcpListener::bind("127.0.0.1:0").unwrap();
  let dead_addr = dead_listener.local_addr().unwrap();
  dead_listener.set_nonblocking(true).unwrap();
  let dead_hits = Arc::new(AtomicUsize::new(0));
  let dead_hits_ref = Arc::clone(&dead_hits);
  let stop = Arc::new(AtomicBool::new(false));
  let stop_dead = Arc::clone(&stop);
  let dead_thread = std::thread::spawn(move || {
   while !stop_dead.load(Ordering::Relaxed) {
    if let Ok((mut s, _)) = dead_listener.accept() {
     let _ = s.set_nonblocking(false);
     let mut buf = [0u8; 512];
     let _ = s.read(&mut buf);
     dead_hits_ref.fetch_add(1, Ordering::Relaxed);
     let _ = write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    } else {
     std::thread::sleep(Duration::from_millis(5));
    }
   }
  });

  let ok_listener = TcpListener::bind("127.0.0.1:0").unwrap();
  let ok_addr = ok_listener.local_addr().unwrap();
  ok_listener.set_nonblocking(true).unwrap();
  let ok_payload = payload.clone();
  let stop_ok = Arc::clone(&stop);
  let ok_thread = std::thread::spawn(move || {
   while !stop_ok.load(Ordering::Relaxed) {
    if let Ok((mut s, _)) = ok_listener.accept() {
     let _ = s.set_nonblocking(false);
     let mut buf = [0u8; 1024];
     let n = s.read(&mut buf).unwrap_or(0);
     let req = String::from_utf8_lossy(&buf[..n]);
     let range = req
      .lines()
      .find_map(|l| l.to_ascii_lowercase().strip_prefix("range: bytes=").map(str::to_owned))
      .unwrap_or_else(|| format!("0-{}", ok_payload.len() - 1));
     let (a, b) = range.split_once('-').unwrap();
     let start: usize = a.trim().parse().unwrap();
     let end: usize = b.trim().parse().unwrap();
     let slice = &ok_payload[start..=end];
     let _ = write!(
      s,
      "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
      ok_payload.len(),
      slice.len()
     );
     let _ = s.write_all(slice);
    } else {
     std::thread::sleep(Duration::from_millis(5));
    }
   }
  });

  let client = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let dir = std::env::temp_dir().join(format!(
   "tennoledger-404-skip-{}-{}",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap()
  ));
  fs::create_dir_all(&dir).unwrap();
  let gz_path = dir.join("out.gz");
  let entry = FileEntry {
   path: "myframe-desktop.exe".into(),
   sha256: "0".repeat(64),
   size: archive_size,
   compressed_size: archive_size,
   offset: 0,
  };
  let routes = vec![
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    client: &client,
    url: format!("http://{dead_addr}/archive.bin"),
   },
   ArchiveRoute {
    route: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct },
    client: &client,
    url: format!("http://{ok_addr}/archive.bin"),
   },
  ];

  let winning = download_entry_parallel_routes_to_file(
   &routes,
   &entry,
   archive_size,
   512,
   &gz_path,
   0,
   archive_size,
   &|_, _| {},
  )
  .unwrap();

  stop.store(true, Ordering::Relaxed);
  dead_thread.join().unwrap();
  ok_thread.join().unwrap();

  assert_eq!(winning, UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct });
  assert_eq!(fs::read(&gz_path).unwrap(), payload);
  // 8 chunks total with up to 4 parallel workers; dead 404 route should be hit at most once per initial worker, never on later chunks.
  assert!(dead_hits.load(Ordering::Relaxed) <= 4, "dead route hit {} times", dead_hits.load(Ordering::Relaxed));
  let _ = fs::remove_dir_all(&dir);
 }

 const TEST_SKEW_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Qgc2tldyBwdWJrZXkKUldRQkFnTUVCUVlIQ0hXM2s4NVZEbm52MDhKUlV0UHZtQ1kvd05KUmR5R3FwNW16TDArZ3RVNkgK";
 const TEST_SKEW_MANIFEST_V1: &str = r#"{"schema":1,"version":"1.0.0","archive_size":16,"files":[{"path":"myframe-desktop.exe","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":16,"compressed_size":16,"offset":0}]}"#;
 const TEST_SKEW_SIG_V1: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Qgc2tldyBzaWcKUlVRQkFnTUVCUVlIQ0FYcGg4NnAzdi92U0lnU1lzQjR5bUdMYXFTakpleWorMS81RGhzLzFMZ3lwZXRqdXZlYUVJSnVqWGpnbzZCZlFQSmlDVzVqeFpxbE94WVpwdEh3TlFRPQp0cnVzdGVkIGNvbW1lbnQ6IHRlc3Qtc2tldy1maXh0dXJlCjdzM1hmL091elJxWlV3T1NzUk04M3liaHFmOWhxN3c1c0ZjTzFPWFBLOWloUGk5VHM2cGN5WlB2c0dLdTJOVXVwY1Rub0RJSC9ZWUtNTFVUQTZxSEFBPT0K";
 const TEST_SKEW_MANIFEST_V2: &str = r#"{"schema":1,"version":"2.0.0","archive_size":16,"files":[{"path":"myframe-desktop.exe","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":16,"compressed_size":16,"offset":0}]}"#;
 const TEST_SKEW_SIG_V2: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Qgc2tldyBzaWcKUlVRQkFnTUVCUVlIQ0w2akpkYW44QzVTRlhEclBsZlc3NCtRYjhrZnBmUkwrVkI2Nk1WUGJ3NWY5cW1qSE80dlVpT0tyRTk0Q1BJa3B3MVhMQnNvZUpiTE0zdUtFVlg0c0FBPQp0cnVzdGVkIGNvbW1lbnQ6IHRlc3Qtc2tldy1maXh0dXJlCmRPS2cvT0t2RTkwK2llckgvaWV0M01vdFJmRFlHYVlMOTI3b2NGaDBHS2lqU2R5dUc0NVJrVlFTRGx5bi91TkVFVFFpYXVSbXQ2VWw4ektOZHdKRUJ3PT0K";

 #[test]
 fn hedged_manifest_mirror_version_skew_discovers_newer_alternate_mirror() {
  use std::{io::Write as _, net::TcpListener};
  let m1 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a1 = m1.local_addr().unwrap();
  let m2 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a2 = m2.local_addr().unwrap();

  let t1 = std::thread::spawn(move || {
   for _ in 0..2 {
    let (mut s, _) = m1.accept().unwrap();
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let req = String::from_utf8_lossy(&buf);
    let body = if req.contains(".sig") { TEST_SKEW_SIG_V1 } else { TEST_SKEW_MANIFEST_V1 };
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
   }
  });
  let t2 = std::thread::spawn(move || {
   for _ in 0..2 {
    let (mut s, _) = m2.accept().unwrap();
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let req = String::from_utf8_lossy(&buf);
    let body = if req.contains(".sig") { TEST_SKEW_SIG_V2 } else { TEST_SKEW_MANIFEST_V2 };
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
   }
  });

  let direct = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let r1 = UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct };
  let r2 = UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct };
  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: r1,
    http: direct.clone(),
    manifest_url: format!("http://{a1}/incremental.json"),
    signature_url: format!("http://{a1}/incremental.json.sig"),
    mirror: Some(r1.mirror),
    transport: Some(r1.transport),
   },
   ManifestRouteEndpoint {
    tag: r2,
    http: direct,
    manifest_url: format!("http://{a2}/incremental.json"),
    signature_url: format!("http://{a2}/incremental.json.sig"),
    mirror: Some(r2.mirror),
    transport: Some(r2.transport),
   },
  ];

  let (winning_route, manifest) = fetch_verified_manifest_hedged(
   endpoints,
   TEST_SKEW_PUBKEY,
   (1, 0, 0),
   Duration::from_millis(120),
   Duration::from_secs(2),
  )
  .unwrap()
  .unwrap();
  t1.join().unwrap();
  t2.join().unwrap();
  assert_eq!(winning_route, r2);
  assert_eq!(manifest.version, "2.0.0");
 }

 #[test]
 fn hedged_manifest_404_on_one_mirror_fails_when_alternate_mirror_fails_retriable() {
  use std::{io::Write as _, net::TcpListener};
  let m1 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a1 = m1.local_addr().unwrap();
  let m2 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a2 = m2.local_addr().unwrap();

  let t1 = std::thread::spawn(move || {
   let (mut s, _) = m1.accept().unwrap();
   let mut buf = [0u8; 512];
   let _ = s.read(&mut buf);
   let _ = write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
  });
  let t2 = std::thread::spawn(move || {
   let (mut s, _) = m2.accept().unwrap();
   let mut buf = [0u8; 512];
   let _ = s.read(&mut buf);
   let _ = write!(s, "HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
  });

  let direct = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct },
    http: direct.clone(),
    manifest_url: format!("http://{a1}/incremental.json"),
    signature_url: format!("http://{a1}/incremental.json.sig"),
    mirror: Some(MirrorId::Github),
    transport: Some(RouteTransport::Direct),
   },
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    http: direct,
    manifest_url: format!("http://{a2}/incremental.json"),
    signature_url: format!("http://{a2}/incremental.json.sig"),
    mirror: Some(MirrorId::Gitlab),
    transport: Some(RouteTransport::Direct),
   },
  ];

  let err = fetch_verified_manifest_hedged(
   endpoints,
   TEST_SKEW_PUBKEY,
   (1, 0, 0),
   Duration::from_millis(120),
   Duration::from_secs(2),
  )
  .err()
  .unwrap();
  t1.join().unwrap();
  t2.join().unwrap();
  let parsed: serde_json::Value = serde_json::from_str(&err).unwrap();
  assert_eq!(parsed["mirror"], "gitlab");
  assert_eq!(parsed["status"], 503);
 }

 #[test]
 fn hedged_manifest_returns_none_when_all_mirrors_are_absent_or_up_to_date() {
  use std::{io::Write as _, net::TcpListener};
  let m1 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a1 = m1.local_addr().unwrap();
  let m2 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a2 = m2.local_addr().unwrap();

  let t1 = std::thread::spawn(move || {
   let (mut s, _) = m1.accept().unwrap();
   let mut buf = [0u8; 512];
   let _ = s.read(&mut buf);
   let _ = write!(s, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
  });
  let t2 = std::thread::spawn(move || {
   for _ in 0..2 {
    let (mut s, _) = m2.accept().unwrap();
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let req = String::from_utf8_lossy(&buf);
    let body = if req.contains(".sig") { TEST_SKEW_SIG_V1 } else { TEST_SKEW_MANIFEST_V1 };
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
   }
  });

  let direct = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let endpoints = vec![
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct },
    http: direct.clone(),
    manifest_url: format!("http://{a1}/incremental.json"),
    signature_url: format!("http://{a1}/incremental.json.sig"),
    mirror: Some(MirrorId::Github),
    transport: Some(RouteTransport::Direct),
   },
   ManifestRouteEndpoint {
    tag: UpdateRoute { mirror: MirrorId::Gitlab, transport: RouteTransport::Direct },
    http: direct,
    manifest_url: format!("http://{a2}/incremental.json"),
    signature_url: format!("http://{a2}/incremental.json.sig"),
    mirror: Some(MirrorId::Gitlab),
    transport: Some(RouteTransport::Direct),
   },
  ];

  let res = fetch_verified_manifest_hedged(
   endpoints,
   TEST_SKEW_PUBKEY,
   (1, 0, 0),
   Duration::from_millis(120),
   Duration::from_secs(2),
  )
  .unwrap();
  t1.join().unwrap();
  t2.join().unwrap();
  assert!(res.is_none());
 }

 #[test]
 fn hedged_manifest_signature_rollover_skew_recovers_on_no_cache_refetch() {
  use std::{io::Write as _, net::TcpListener};
  let m1 = TcpListener::bind("127.0.0.1:0").unwrap();
  let a1 = m1.local_addr().unwrap();

  let seen_no_cache = Arc::new(AtomicUsize::new(0));
  let seen_clone = Arc::clone(&seen_no_cache);
  let t1 = std::thread::spawn(move || {
   for idx in 0..4 {
    let (mut s, _) = m1.accept().unwrap();
    let mut buf = [0u8; 2048];
    let n = s.read(&mut buf).unwrap_or(0);
    let req = String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase();
    if req.contains("cache-control: no-cache") {
     seen_clone.fetch_add(1, Ordering::SeqCst);
    }
    let body = match (idx < 2, req.contains(".sig")) {
     (true, false) => TEST_SKEW_MANIFEST_V1,
     (true, true) => TEST_SKEW_SIG_V2,
     (false, false) => TEST_SKEW_MANIFEST_V2,
     (false, true) => TEST_SKEW_SIG_V2,
    };
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
   }
  });

  let direct = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(2)).build().unwrap();
  let r1 = UpdateRoute { mirror: MirrorId::Github, transport: RouteTransport::Direct };
  let endpoints = vec![ManifestRouteEndpoint {
   tag: r1,
   http: direct,
   manifest_url: format!("http://{a1}/incremental.json"),
   signature_url: format!("http://{a1}/incremental.json.sig"),
   mirror: Some(r1.mirror),
   transport: Some(r1.transport),
  }];

  let (winning_route, manifest) = fetch_verified_manifest_hedged(
   endpoints,
   TEST_SKEW_PUBKEY,
   (1, 0, 0),
   Duration::from_millis(120),
   Duration::from_secs(2),
  )
  .unwrap()
  .unwrap();
  t1.join().unwrap();
  assert_eq!(winning_route, r1);
  assert_eq!(manifest.version, "2.0.0");
  assert_eq!(seen_no_cache.load(Ordering::SeqCst), 2);
 }
}
