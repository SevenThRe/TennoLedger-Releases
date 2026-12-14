use crate::{AppState,domain::Dataset};
use serde_json::{json,Value};
use rusqlite::OptionalExtension;
use std::collections::{BTreeMap,BTreeSet};
use std::io::Write;
use std::net::{IpAddr,SocketAddr,ToSocketAddrs};
use std::path::{Path,PathBuf};
use std::sync::{Arc,Mutex,OnceLock};
use std::sync::atomic::{AtomicU64,Ordering};
use sha2::{Digest,Sha256};
use tauri::Manager;
type ShareClientSlot=Arc<Mutex<Option<(String,reqwest::blocking::Client)>>>;
static SHARE_CLIENT_CACHE:OnceLock<Mutex<BTreeMap<String,ShareClientSlot>>>=OnceLock::new();
static TOKEN_STORE_LOCK:Mutex<()>=Mutex::new(());
static TOKEN_TMP_SEQ:AtomicU64=AtomicU64::new(1);
const TOKEN_MAGIC:&[u8;5]=b"TLSS1";

fn zeroize_bytes(bytes: &mut [u8]) {
    for b in bytes.iter_mut() {
        unsafe { std::ptr::write_volatile(b, 0); }
    }
    std::sync::atomic::compiler_fence(Ordering::SeqCst);
}

#[cfg(windows)]
fn dpapi_transform(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)]
    struct Blob { len: u32, bytes: *mut u8 }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(input: *const Blob, description: *const u16, entropy: *const Blob, reserved: *mut std::ffi::c_void, prompt: *mut std::ffi::c_void, flags: u32, output: *mut Blob) -> i32;
        fn CryptUnprotectData(input: *const Blob, description: *mut *mut u16, entropy: *const Blob, reserved: *mut std::ffi::c_void, prompt: *mut std::ffi::c_void, flags: u32, output: *mut Blob) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" { fn LocalFree(value: *mut std::ffi::c_void) -> *mut std::ffi::c_void; }
    let input = Blob { len: bytes.len() as u32, bytes: bytes.as_ptr() as *mut u8 };
    let mut output = Blob { len: 0, bytes: std::ptr::null_mut() };
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), 1, &mut output)
        } else {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), 1, &mut output)
        }
    };
    if ok == 0 {
        return Err(crate::i18n_error::code("STATS_SHARE_DPAPI_FAILED"));
    }
    let result = if output.bytes.is_null() || output.len == 0 {
        Vec::new()
    } else {
        unsafe { std::slice::from_raw_parts(output.bytes, output.len as usize).to_vec() }
    };
    if !output.bytes.is_null() {
        unsafe {
            if output.len > 0 {
                zeroize_bytes(std::slice::from_raw_parts_mut(output.bytes, output.len as usize));
            }
            LocalFree(output.bytes.cast());
        }
    }
    Ok(result)
}

#[cfg(not(windows))]
fn dpapi_transform(_bytes: &[u8], _decrypt: bool) -> Result<Vec<u8>, String> {
    Err(crate::i18n_error::code("STATS_SHARE_DPAPI_UNSUPPORTED"))
}

fn token_store_path(dir: &Path) -> PathBuf {
    dir.join("stats-share-tokens.dpapi")
}

fn validate_admin_token(token: &str) -> Result<(), String> {
    if token.len() < 32 || token.len() > 512 || !token.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(crate::i18n_error::code("STATS_SHARE_TOKEN_INVALID"));
    }
    Ok(())
}

fn load_token_map(path: &Path) -> Result<BTreeMap<String, String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(_) => return Err(crate::i18n_error::code("STATS_SHARE_TOKEN_READ_FAILED")),
    };
    if bytes.len() > 65536 || !bytes.starts_with(TOKEN_MAGIC) {
        return Err(crate::i18n_error::code("STATS_SHARE_TOKEN_CORRUPTED"));
    }
    let mut plain = dpapi_transform(&bytes[TOKEN_MAGIC.len()..], true)?;
    let parsed: Result<BTreeMap<String, String>, _> = serde_json::from_slice(&plain);
    zeroize_bytes(&mut plain);
    parsed.map_err(|_| crate::i18n_error::code("STATS_SHARE_TOKEN_CORRUPTED"))
}

fn save_token_map(path: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    let mut plain = serde_json::to_vec(map).map_err(|_| crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"))?;
    let cipher_res = dpapi_transform(&plain, false);
    zeroize_bytes(&mut plain);
    let cipher = cipher_res?;
    let mut out = Vec::with_capacity(TOKEN_MAGIC.len() + cipher.len());
    out.extend_from_slice(TOKEN_MAGIC);
    out.extend_from_slice(&cipher);
    let parent = path.parent().ok_or_else(|| crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"))?;
    std::fs::create_dir_all(parent).map_err(|_| crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"))?;
    let seq = TOKEN_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!("stats-share-tokens.{}.{seq}.tmp", std::process::id()));
    {
        let mut file = std::fs::File::create(&tmp).map_err(|_| crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"))?;
        if file.write_all(&out).is_err() || file.sync_all().is_err() {
            drop(file);
            let _ = std::fs::remove_file(&tmp);
            return Err(crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"));
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&tmp, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
    }
    let _ = std::fs::remove_file(&tmp);
    Err(crate::i18n_error::code("STATS_SHARE_TOKEN_SAVE_FAILED"))
}

fn store_saved_token(dir: &Path, normalized_url: &str, token: &str) -> Result<(), String> {
    validate_admin_token(token)?;
    let _guard = TOKEN_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = token_store_path(dir);
    let mut map = load_token_map(&path)?;
    if map.len() >= 32 && !map.contains_key(normalized_url) {
        if let Some(first_key) = map.keys().next().cloned() {
            map.remove(&first_key);
        }
    }
    map.insert(normalized_url.to_string(), token.to_string());
    save_token_map(&path, &map)
}

fn read_saved_token(dir: &Path, normalized_url: &str) -> Result<Option<String>, String> {
    let _guard = TOKEN_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = token_store_path(dir);
    let map = load_token_map(&path)?;
    Ok(map.get(normalized_url).cloned())
}

fn clear_saved_token(dir: &Path, normalized_url: Option<&str>) -> Result<(), String> {
    let _guard = TOKEN_STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = token_store_path(dir);
    let Some(url) = normalized_url else {
        match std::fs::remove_file(&path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(crate::i18n_error::code("STATS_SHARE_TOKEN_CLEAR_FAILED")),
        }
    };
    let mut map = load_token_map(&path)?;
    if map.remove(url).is_some() {
        if map.is_empty() {
            let _ = std::fs::remove_file(&path);
        } else {
            save_token_map(&path, &map)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn stats_share_save_token(
    url: String,
    admin_token: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let base = service_url(&url)?;
    validate_admin_token(&admin_token)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        store_saved_token(&dir, base.as_str(), &admin_token)
    })
    .await
    .map_err(|_| crate::i18n_error::code("STATS_SHARE_TASK_FAILED"))?
}

#[tauri::command]
pub async fn stats_share_has_token(
    url: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    let base = service_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        Ok(read_saved_token(&dir, base.as_str())
            .ok()
            .flatten()
            .is_some())
    })
    .await
    .map_err(|_| crate::i18n_error::code("STATS_SHARE_TASK_FAILED"))?
}

#[tauri::command]
pub async fn stats_share_clear_token(
    url: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let normalized = match url {
        Some(u) if !u.trim().is_empty() => Some(service_url(&u)?.to_string()),
        _ => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        clear_saved_token(&dir, normalized.as_deref())
    })
    .await
    .map_err(|_| crate::i18n_error::code("STATS_SHARE_TASK_FAILED"))?
}
fn is_loopback_host(host:&str)->bool{
 matches!(host,"localhost"|"127.0.0.1"|"[::1]"|"::1")
}
fn ensure_safe_remote_dns_with<F>(url:&reqwest::Url,lookup:F)->Result<Vec<SocketAddr>,String>
where
 F:FnOnce(&str,u16)->std::io::Result<Vec<SocketAddr>>,
{
 let Some(host)=url.host_str() else{
  return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
 };
 if is_loopback_host(host){
  return Ok(Vec::new());
 }
 let clean_host=host.trim_matches(&['[',']'][..]);
 if crate::assistant_proxy::net_guard::is_always_blocked_hostname(clean_host)
  ||crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(clean_host)
  ||crate::assistant_proxy::net_guard::is_private_lan_hostname(clean_host)
 {
  return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
 }
 if let Ok(literal_ip)=clean_host.parse::<IpAddr>(){
  if crate::assistant_proxy::net_guard::is_disallowed_remote_ip(literal_ip,false)
   ||crate::assistant_proxy::net_guard::is_tun_fake_ipv4(literal_ip)
  {
   return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
  }
  return Ok(Vec::new());
 }
 let port=url.port_or_known_default().unwrap_or(443);
 let raw_addrs=lookup(clean_host,port)
  .map_err(|_|crate::i18n_error::code("STATS_SHARE_CONNECT_FAILED"))?;
 let filtered=crate::assistant_proxy::net_guard::filter_tun_dual_stack_addrs(raw_addrs);
 if filtered.is_empty(){
  return Err(crate::i18n_error::code("STATS_SHARE_CONNECT_FAILED"));
 }
 for addr in &filtered{
  if crate::assistant_proxy::net_guard::is_disallowed_remote_ip(addr.ip(),false){
   return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
  }
 }
 Ok(filtered)
}
fn ensure_safe_remote_dns(url:&reqwest::Url)->Result<Vec<SocketAddr>,String>{
 ensure_safe_remote_dns_with(url,|h,p|(h,p).to_socket_addrs().map(|iter|iter.collect()))
}
fn shared_client_for(url:&reqwest::Url,resolved_addrs:&[SocketAddr])->Result<reqwest::blocking::Client,String>{
 let clean_host_owned=url
  .host_str()
  .map(|h|h.trim_matches(&['[',']'][..]).to_ascii_lowercase())
  .unwrap_or_default();
 let addrs_tag=resolved_addrs
  .iter()
  .map(|a|a.to_string())
  .collect::<Vec<_>>()
  .join(",");
 let cache_key=format!("{clean_host_owned}|{addrs_tag}");
 let slot={
  let mut map=SHARE_CLIENT_CACHE
   .get_or_init(||Mutex::new(BTreeMap::new()))
   .lock()
   .unwrap_or_else(|e|e.into_inner());
  if map.len()>=32&&!map.contains_key(&cache_key){
   if let Some(first)=map.keys().next().cloned(){
    map.remove(&first);
   }
  }
  Arc::clone(map.entry(cache_key).or_insert_with(||Arc::new(Mutex::new(None))))
 };
 let resolved_addrs_owned=resolved_addrs.to_vec();
 crate::assistant_proxy::cached_system_blocking_client(&slot,move|builder|{
  let mut b=builder
   .timeout(std::time::Duration::from_secs(20))
   .redirect(reqwest::redirect::Policy::none())
   .user_agent("TennoLedger/0.1.0");
  if !resolved_addrs_owned.is_empty()&&!clean_host_owned.is_empty(){
   b=b.resolve_to_addrs(&clean_host_owned,&resolved_addrs_owned);
  }
  b
 })
 .map_err(|_|crate::i18n_error::code("STATS_SHARE_CLIENT_FAILED"))
}
const FIELDS:&[&str]=&["played","relicOpened","trades","plat","ducats","endo","credits","aya","vitus"];
fn selected(fields:&[String])->Result<(),String>{let unique:BTreeSet<_>=fields.iter().collect();if fields.is_empty()||fields.len()>FIELDS.len()||unique.len()!=fields.len()||fields.iter().any(|f|!FIELDS.contains(&f.as_str())){return Err(crate::i18n_error::code("STATS_SHARE_FIELDS_INVALID"));}Ok(())}
fn snapshot(data:&Dataset,fields:&[String])->Result<Value,String>{
 selected(fields)?;
 let mut groups:BTreeMap<String,Vec<&BTreeMap<String,Value>>>=BTreeMap::new();
 for row in &data.general_data_points {if let Some(at)=row.get("ts").and_then(Value::as_str).and_then(|s|chrono::DateTime::parse_from_rfc3339(s).ok()){groups.entry(at.with_timezone(&chrono::Utc).format("%Y-%m-%d").to_string()).or_default().push(row);}}
 let mut confirmed=BTreeMap::new();for(id,ts)in data.trades.iter().map(|t|(&t.id,&t.ts)).chain(data.exchanges.iter().map(|t|(&t.id,&t.ts))){if !id.is_empty(){if let Ok(at)=chrono::DateTime::parse_from_rfc3339(ts){confirmed.insert(id,at);}}}
 let mut trades:BTreeMap<String,BTreeSet<String>>=BTreeMap::new();for(id,at)in confirmed{let day=at.with_timezone(&chrono::Utc).format("%Y-%m-%d").to_string();trades.entry(day.clone()).or_default().insert(id.clone());groups.entry(day).or_default();}
 let mut rows=vec![];
 for(day,mut points)in groups{points.sort_by_key(|p|p.get("ts").and_then(Value::as_str).and_then(|s|chrono::DateTime::parse_from_rfc3339(s).ok()));let mut row=serde_json::Map::new();row.insert("ts".into(),json!(day.clone()+"T23:59:59Z"));for f in fields{
  let numeric=|p:&&BTreeMap<String,Value>|p.get(f).and_then(Value::as_u64).filter(|n|*n<=9_007_199_254_740_991);
  let values:Vec<u64>=points.iter().filter_map(numeric).collect();
  let historical=if values.is_empty(){None}else{values.iter().try_fold(0u64,|a,b|a.checked_add(*b)).filter(|n|*n<=9_007_199_254_740_991)};
  if f=="relicOpened"||f=="trades"{row.insert(format!("{f}Partial"),json!(values.len()<points.len()||(!values.is_empty()&&historical.is_none())||(f=="trades"&&historical.is_none())));}
  let value=match f.as_str(){"played"=>json!(1),"trades"=>{let events=trades.get(&day).map_or(0,|ids|ids.len() as u64);historical.map(|n|n.max(events)).or_else(||(events>0).then_some(events)).map(Value::from).unwrap_or(Value::Null)},"relicOpened"=>historical.map(Value::from).unwrap_or(Value::Null),_=>points.iter().rev().find(|p|p.contains_key(f)).and_then(numeric).map(Value::from).unwrap_or(Value::Null)};
  row.insert(f.clone(),value);
 }if fields.iter().any(|f|!matches!(f.as_str(),"played"|"trades"|"relicOpened")){row.insert("balanceSample".into(),json!(!points.is_empty()));}rows.push(Value::Object(row));}
 Ok(json!({"generalDataPoints":rows}))
}
fn service_url(url:&str)->Result<reqwest::Url,String>{
 let mut u=reqwest::Url::parse(url).map_err(|_|crate::i18n_error::code("STATS_SHARE_URL_INVALID"))?;
 let Some(host)=u.host_str() else{
  return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
 };
 let loopback=is_loopback_host(host);
 if !(u.scheme()=="https"||u.scheme()=="http"&&loopback)||!u.username().is_empty()||u.password().is_some()||u.query().is_some()||u.fragment().is_some()||!matches!(u.path(),""|"/"){
  return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
 }
 if !loopback{
  let clean_host=host.trim_matches(&['[',']'][..]);
  if crate::assistant_proxy::net_guard::is_always_blocked_hostname(clean_host)
   ||crate::assistant_proxy::net_guard::is_wildcard_ip_rebind_hostname(clean_host)
   ||crate::assistant_proxy::net_guard::is_private_lan_hostname(clean_host)
  {
   return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
  }
  if let Ok(ip)=clean_host.parse::<IpAddr>(){
   if crate::assistant_proxy::net_guard::is_disallowed_remote_ip(ip,false)||crate::assistant_proxy::net_guard::is_tun_fake_ipv4(ip){
    return Err(crate::i18n_error::code("STATS_SHARE_URL_INVALID"));
   }
  }
 }
 u.set_path("/");
 Ok(u)
}
fn client_tag(db:&rusqlite::Connection,scope:&str)->Result<String,String>{let key=format!("stats_share_tag:{scope}");let current:Option<String>=db.query_row("SELECT value FROM settings WHERE key=?1",[&key],|r|r.get(0)).optional().map_err(|e|e.to_string())?;if let Some(tag)=current{return Ok(tag);}let seed=format!("{}:{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e|e.to_string())?.as_nanos());let tag=format!("{:x}",Sha256::digest(seed.as_bytes()));db.execute("INSERT INTO settings(key,value) VALUES(?1,?2)",rusqlite::params![key,tag]).map_err(|e|e.to_string())?;Ok(tag)}
type Consents=BTreeMap<String,Vec<String>>;
fn consents(db:&rusqlite::Connection,key:&str)->Result<Consents,String>{let value:Option<String>=db.query_row("SELECT value FROM settings WHERE key=?1",[key],|r|r.get(0)).optional().map_err(|e|e.to_string())?;let grants:Consents=match value{Some(v)=>serde_json::from_str(&v).map_err(|_|crate::i18n_error::code("STATS_SHARE_CONSENT_INVALID"))?,None=>BTreeMap::new()};if grants.len()>1000{return Err(crate::i18n_error::code("STATS_SHARE_CONSENT_LIMIT"));}for fields in grants.values(){selected(fields)?;}Ok(grants)}
fn granted_snapshot(data:&Dataset,id:&str,permissions:&Consents)->Result<Option<Value>,String>{permissions.get(id).map(|fields|snapshot(data,fields)).transpose()}
fn bounded_json(reader:impl std::io::Read)->Result<Value,String>{use std::io::Read;let mut bytes=vec![];reader.take(2*1024*1024+1).read_to_end(&mut bytes).map_err(|_|crate::i18n_error::code("STATS_SHARE_RESPONSE_READ_FAILED"))?;if bytes.len()>2*1024*1024{return Err(crate::i18n_error::code("STATS_SHARE_RESPONSE_TOO_LARGE"));}serde_json::from_slice(&bytes).map_err(|_|crate::i18n_error::code("STATS_SHARE_RESPONSE_INVALID"))}
fn prune_revoked_consent(db:&rusqlite::Connection,consent_key:&str,id:&str)->Result<(),String>{
 let mut permissions=consents(db,consent_key)?;
 if permissions.remove(id).is_some(){
  db.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",rusqlite::params![consent_key,serde_json::to_string(&permissions).map_err(|_|crate::i18n_error::code("STATS_SHARE_CONSENT_SAVE_FAILED"))?]).map_err(|_|crate::i18n_error::code("STATS_SHARE_CONSENT_SAVE_FAILED"))?;
 }
 Ok(())
}
#[tauri::command]
pub async fn stats_share(action:String,url:String,admin_token:Option<String>,expected_scope:String,id:Option<String>,fields:Option<Vec<String>>,expires_days:Option<u32>,title:Option<String>,app:tauri::AppHandle)->Result<Value,String>{
 let base=service_url(&url)?;
 let explicit_token = admin_token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
 if let Some(ref tok) = explicit_token {
  validate_admin_token(tok)?;
 }
 tauri::async_runtime::spawn_blocking(move||{
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
  let resolved_token = match explicit_token.as_ref() {
   Some(tok) => tok.clone(),
   None => read_saved_token(&dir, base.as_str())?
    .ok_or_else(|| crate::i18n_error::code("STATS_SHARE_TOKEN_INVALID"))?,
  };
  let admin_token = resolved_token;
  let state=app.state::<AppState>();
  let (data,tag,consent_key,permissions)={let db=state.0.lock().map_err(|_|crate::i18n_error::code("DB_LOCK_FAILED"))?;db.require_expected_scope(Some(&expected_scope))?;let tag=client_tag(&db.db,&expected_scope)?;let key=format!("stats_share_consent:{tag}:{:x}",Sha256::digest(base.as_str().as_bytes()));let permissions=consents(&db.db,&key)?;(db.load()?,tag,key,permissions)};
  let resolved_addrs=ensure_safe_remote_dns(&base)?;
  let client=shared_client_for(&base,&resolved_addrs)?;
  let send=|method:reqwest::Method,path:&str,body:Option<Value>|->Result<Value,String>{let endpoint=base.join(path).map_err(|_|crate::i18n_error::code("STATS_SHARE_PATH_INVALID"))?;let mut request=client.request(method,endpoint).bearer_auth(&admin_token);if let Some(body)=body{request=request.json(&body);}let response=request.send().map_err(|_|crate::i18n_error::code("STATS_SHARE_CONNECT_FAILED"))?;if !response.status().is_success(){return Err(crate::i18n_error::with_params("STATS_SHARE_HTTP_ERROR", json!({"status": response.status().as_u16()})));}if response.content_length().is_some_and(|n|n>2*1024*1024){return Err(crate::i18n_error::code("STATS_SHARE_RESPONSE_TOO_LARGE"));}bounded_json(response)};
  let save_explicit = || {
   if let Some(ref tok) = explicit_token {
    let _ = store_saved_token(&dir, base.as_str(), tok);
   }
  };
  if action=="create"{
   let fields=fields.ok_or_else(|| crate::i18n_error::code("STATS_SHARE_FIELDS_INVALID"))?;selected(&fields)?;
   if permissions.len()>=1000{return Err(crate::i18n_error::code("STATS_SHARE_CONSENT_LIMIT"));}
   let days=expires_days.unwrap_or(30);if !(1..=365).contains(&days){return Err(crate::i18n_error::code("STATS_SHARE_EXPIRY_INVALID"));}
   let title=title.unwrap_or_else(||"TennoLedger".into());if title.len()>256||title.chars().count()>64||title.chars().any(char::is_control){return Err(crate::i18n_error::code("STATS_SHARE_TITLE_INVALID"));}
   let mut result=send(reqwest::Method::POST,"api/admin/shares",Some(json!({"clientTag":tag,"fields":fields,"title":title,"expiresAt":(chrono::Utc::now()+chrono::Duration::days(i64::from(days))).to_rfc3339(),"snapshot":snapshot(&data,&fields)?})))?;
   let persist_result:Result<(),String>=(||{
    let id=result["id"].as_str().filter(|id|id.len()==36&&id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')).ok_or_else(|| crate::i18n_error::code("STATS_SHARE_ID_INVALID"))?.to_owned();
    let db=state.0.lock().map_err(|_|crate::i18n_error::code("DB_LOCK_FAILED"))?;
    db.require_expected_scope(Some(&expected_scope))?;
    let mut permissions=consents(&db.db,&consent_key)?;
    if permissions.len()>=1000&&!permissions.contains_key(&id){return Err(crate::i18n_error::code("STATS_SHARE_CONSENT_LIMIT"));}
    permissions.insert(id,fields.clone());
    db.db.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",rusqlite::params![consent_key,serde_json::to_string(&permissions).map_err(|_|crate::i18n_error::code("STATS_SHARE_CONSENT_SAVE_FAILED"))?]).map_err(|_|crate::i18n_error::code("STATS_SHARE_CONSENT_SAVE_FAILED"))?;
    Ok(())
   })();
   if let Err(err)=persist_result{
    if let Some(created_id)=result["id"].as_str().filter(|id|!id.is_empty()&&id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')){
     let _=send(reqwest::Method::DELETE,&format!("api/admin/shares/{created_id}"),None);
    }
    return Err(err);
   }
   save_explicit();
   result["fields"]=json!(fields);result["syncAuthorized"]=json!(true);
   return Ok(result);
  }
  let list=send(reqwest::Method::GET,"api/admin/shares",None)?;let remote=list["shares"].as_array().filter(|g|g.len()<=1000).ok_or_else(|| crate::i18n_error::code("STATS_SHARE_LIST_INVALID"))?;let shares:Vec<Value>=remote.iter().filter(|g|g.is_object()&&g["clientTag"].as_str()==Some(tag.as_str())).cloned().map(|mut g|{let fields=g["id"].as_str().and_then(|id|permissions.get(id));g["syncAuthorized"]=json!(fields.is_some());if let Some(fields)=fields{g["fields"]=json!(fields);}g}).collect();
  if action=="list"{save_explicit();return Ok(json!({"shares":shares}));}
  if action=="revoke"{
   let id=id.ok_or_else(|| crate::i18n_error::code("STATS_SHARE_ID_INVALID"))?;
   if !id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')||!shares.iter().any(|g|g["id"].as_str()==Some(&id)){return Err(crate::i18n_error::code("STATS_SHARE_NOT_OWNED"));}
   let deleted=send(reqwest::Method::DELETE,&format!("api/admin/shares/{id}"),None)?;
   save_explicit();
   if let Ok(db)=state.0.lock(){
    if db.require_expected_scope(Some(&expected_scope)).is_ok(){
     let _=prune_revoked_consent(&db.db,&consent_key,&id);
    }
   }
   return Ok(deleted);
  }
  if action=="update"{let mut updated=0;let mut skipped=0;for share in shares {if share["revoked"].as_bool()==Some(true)||share["expiresAt"].as_str().and_then(|s|chrono::DateTime::parse_from_rfc3339(s).ok()).is_none_or(|s|s<=chrono::Utc::now()){continue;}let id=share["id"].as_str().filter(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')).ok_or_else(|| crate::i18n_error::code("STATS_SHARE_ID_INVALID"))?;let Some(snapshot)=granted_snapshot(&data,id,&permissions)?else{skipped+=1;continue;};send(reqwest::Method::PUT,&format!("api/admin/shares/{id}"),Some(json!({"snapshot":snapshot})))?;updated+=1;}save_explicit();return Ok(json!({"updated":updated,"skippedWithoutLocalConsent":skipped}));}
  Err(crate::i18n_error::code("STATS_SHARE_ACTION_UNKNOWN"))
 }).await.map_err(|_|crate::i18n_error::code("STATS_SHARE_TASK_FAILED"))?
}
#[cfg(test)]mod tests{use super::*;#[test]fn fields_never_include_private_data(){let data=crate::domain::parse(r#"{"generalDataPoints":[{"ts":"2026-10-25T00:00:00Z","plat":100,"credits":400,"secret":"hidden"}]}"#).unwrap();let v=snapshot(&data,&vec!["plat".into()]).unwrap();let row=&v["generalDataPoints"][0];assert_eq!(row["plat"],100);assert!(row.get("credits").is_none());assert!(row.get("secret").is_none());assert!(v.get("trades").is_none());assert!(snapshot(&data,&vec!["partner".into()]).is_err());assert!(snapshot(&data,&vec!["plat".into(),"plat".into()]).is_err());}
 #[test]fn loopback_and_https_only(){assert!(service_url("http://127.0.0.1:4389").is_ok());assert!(service_url("https://stats.example.com").is_ok());for url in ["http://public.example.com","https://user:pass@example.com","https://example.com?token=x","https://example.com/private","file:///C:/a"]{assert!(service_url(url).is_err());}}
 #[test]fn utc_days_partial_counts_and_latest_field_observation(){
 let data=crate::domain::parse(r#"{"generalDataPoints":[{"ts":"2026-10-25T01:00:00+08:00","plat":12,"relicOpened":3,"trades":2},{"ts":"2026-10-24T18:00:00Z","plat":15},{"ts":"2026-10-24T19:00:00Z","credits":50},{"ts":"2026-10-25T19:00:00Z","plat":null}]}"#).unwrap();
 let v=snapshot(&data,&vec!["plat".into(),"relicOpened".into(),"trades".into(),"played".into()]).unwrap();let rows=v["generalDataPoints"].as_array().unwrap();assert_eq!(rows.len(),2);assert_eq!(rows[0]["plat"],15);assert_eq!(rows[0]["relicOpened"],3);assert_eq!(rows[0]["relicOpenedPartial"],true);assert_eq!(rows[0]["trades"],2);assert_eq!(rows[0]["tradesPartial"],true);assert!(rows[1]["plat"].is_null());assert!(rows[1]["relicOpened"].is_null());assert_eq!(rows[0]["balanceSample"],true);
 }
 #[test]fn confirmed_trade_day_counts_without_exposing_partner_and_no_double_count(){
 let mut data=Dataset::default();let exchange=crate::domain::Exchange{id:"same".into(),ts:"2026-10-25T01:00:00Z".into(),partner:"PRIVATE".into(),kind:"trade".into(),sent:vec![],received:vec![],reference_item:None};data.exchanges=vec![exchange.clone(),exchange];
 let v=snapshot(&data,&vec!["played".into(),"trades".into(),"plat".into()]).unwrap();assert_eq!(v["generalDataPoints"][0]["played"],1);assert_eq!(v["generalDataPoints"][0]["trades"],1);assert_eq!(v["generalDataPoints"][0]["balanceSample"],false);assert!(v["generalDataPoints"][0]["plat"].is_null());assert!(!v.to_string().contains("PRIVATE"));
 }
 #[test]fn local_consents_are_scoped_durable_and_fail_closed(){
 let db=rusqlite::Connection::open_in_memory().unwrap();db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)").unwrap();let a=client_tag(&db,"A").unwrap();let b=client_tag(&db,"B").unwrap();assert_ne!(a,b);assert_eq!(client_tag(&db,"A").unwrap(),a);
 db.execute("INSERT INTO settings VALUES('consent-A',?1)",[r#"{"grant":["plat"]}"#]).unwrap();assert_eq!(consents(&db,"consent-A").unwrap()["grant"],vec!["plat"]);assert!(consents(&db,"consent-B").unwrap().is_empty());db.execute("UPDATE settings SET value=?1 WHERE key='consent-A'",[r#"{"grant":["partner"]}"#]).unwrap();assert!(consents(&db,"consent-A").is_err());
 }

 #[test]fn remote_fields_cannot_expand_local_grants_or_select_another_account(){let data=crate::domain::parse(r#"{"generalDataPoints":[{"ts":"2026-10-25T00:00:00Z","plat":10,"credits":123456}]}"#).unwrap();let mut grants=Consents::new();grants.insert("A-grant".into(),vec!["plat".into()]);let remote=json!({"id":"A-grant","fields":["plat","credits"]});let snapshot=granted_snapshot(&data,remote["id"].as_str().unwrap(),&grants).unwrap().unwrap();assert_eq!(snapshot["generalDataPoints"][0]["plat"],10);assert!(snapshot["generalDataPoints"][0].get("credits").is_none());assert!(granted_snapshot(&data,"B-grant",&grants).unwrap().is_none());}
 #[test]fn chunked_responses_are_bounded_and_invalid_json_never_echoes_input(){assert_eq!(bounded_json(&b"{\"ok\":true}"[..]).unwrap()["ok"],true);let large=vec![b' ';2*1024*1024+1];assert_eq!(bounded_json(&large[..]).unwrap_err(),"ERR::STATS_SHARE_RESPONSE_TOO_LARGE");let error=bounded_json(&b"PRIVATE_REMOTE_TOKEN"[..]).unwrap_err();assert!(!error.contains("PRIVATE"));}
 #[cfg(windows)]
 #[test]
 fn admin_token_dpapi_store_roundtrips_without_plaintext_on_disk() {
  let dir = std::env::temp_dir().join(format!(
   "tennoledger-stats-dpapi-{}-{}",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  let url = service_url("https://stats.example.com").unwrap();
  let token = "synthetic_admin_token_at_least_32_characters_long_1234";
  store_saved_token(&dir, url.as_str(), token).unwrap();
  let disk = std::fs::read(token_store_path(&dir)).unwrap();
  assert!(disk.starts_with(TOKEN_MAGIC));
  assert!(!disk.windows(token.len()).any(|w| w == token.as_bytes()));
  assert_eq!(read_saved_token(&dir, url.as_str()).unwrap().as_deref(), Some(token));
  clear_saved_token(&dir, Some(url.as_str())).unwrap();
  assert_eq!(read_saved_token(&dir, url.as_str()).unwrap(), None);
  let _ = std::fs::remove_dir_all(&dir);
 }

 #[test]
 fn store_and_clear_token_propagate_corrupted_file_errors_and_revoke_prunes_consent() {
  let dir = std::env::temp_dir().join(format!(
   "tennoledger-stats-err-{}-{}",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  let path = token_store_path(&dir);
  std::fs::write(&path, b"corrupted-not-dpapi").unwrap();
  let url = service_url("https://stats.example.com").unwrap();
  let token = "synthetic_admin_token_at_least_32_characters_long_5678";
  assert!(store_saved_token(&dir, url.as_str(), token).is_err());
  assert!(clear_saved_token(&dir, Some(url.as_str())).is_err());
  assert_eq!(std::fs::read(&path).unwrap(), b"corrupted-not-dpapi");
  let _ = std::fs::remove_dir_all(&dir);

  let db = rusqlite::Connection::open_in_memory().unwrap();
  db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)").unwrap();
  db.execute("INSERT INTO settings VALUES('consent-k',?1)", [r#"{"share-1":["plat"],"share-2":["ducats"]}"#]).unwrap();
  prune_revoked_consent(&db, "consent-k", "share-1").unwrap();
  let remaining = consents(&db, "consent-k").unwrap();
  assert!(!remaining.contains_key("share-1"));
  assert!(remaining.contains_key("share-2"));
 }

 #[test]
 fn service_url_and_dns_guard_block_ssrf_vectors() {
  for blocked in [
   "https://169.254.169.254",
   "https://10.0.0.1",
   "https://192.168.1.50",
   "https://127.0.0.2",
   "https://198.18.0.1",
   "https://[::ffff:198.18.0.1]",
   "https://[64:ff9b::169.254.169.254]",
   "https://[::ffff:0:127.0.0.1]",
   "https://[2002:7f00:0001::1]",
   "https://[fec0::1]",
   "https://metadata.google.internal",
   "https://metadata.goog",
   "https://evil.localhost",
   "https://169.254.169.254.nip.io",
   "https://nas.local",
  ] {
   assert!(service_url(blocked).is_err(), "must reject SSRF URL {blocked}");
  }

  let public_url = service_url("https://stats.example.com").unwrap();
  assert!(ensure_safe_remote_dns_with(&public_url, |_, _| {
   Ok(vec![SocketAddr::new("93.184.216.34".parse().unwrap(), 443)])
  })
  .is_ok());
  for rebind_ip in ["169.254.169.254", "10.0.0.5", "127.0.0.1", "64:ff9b::169.254.169.254"] {
   assert!(
    ensure_safe_remote_dns_with(&public_url, |_, _| {
     Ok(vec![SocketAddr::new(rebind_ip.parse().unwrap(), 443)])
    })
    .is_err(),
    "must reject DNS rebinding to {rebind_ip}"
   );
  }
 }
}
