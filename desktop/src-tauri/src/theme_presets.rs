//! App-owned theme files only. No caller-provided directory or external path.
use serde::{Serialize,Deserialize};
use sha2::{Digest,Sha256};
use std::{fs::{self,OpenOptions},io::{Read,Write},path::{Path,PathBuf}};
use tauri::Manager;
const MAX_FILES:usize=50;
const MAX_BYTES:u64=65536;
const SLOTS:&[&str]=&["color-bg-1","color-bg-2","color-bg-3","color-card","color-card-hover","color-card-active","color-tab","color-tab-hover","color-tab-active","color-buy","color-buy-hover","color-buy-active","color-sell","color-sell-hover","color-sell-active","color-navigation","color-navigation-hover","color-navigation-active","color-text","color-text-bg","color-icons","color-icons-bg"];
#[derive(Clone,Debug,PartialEq,Serialize)]#[serde(rename_all="camelCase")]
pub struct ThemeMotionPreset{
 pub profile:String,
 pub speed:f64,
 pub hover_lift:bool,
 pub rolling_numbers:bool,
 pub page_transitions:bool,
 pub ambient_effects:bool,
 pub chart_animations:bool,
}
#[derive(Deserialize)]#[serde(rename_all="camelCase")]
struct RawThemeMotionPreset{
 profile:String,
 #[serde(default)]speed:Option<f64>,
 #[serde(default)]hover_lift:Option<bool>,
 #[serde(default)]rolling_numbers:Option<bool>,
 #[serde(default)]page_transitions:Option<bool>,
 #[serde(default)]ambient_effects:Option<bool>,
 #[serde(default)]chart_animations:Option<bool>,
}
fn motion_profile_defaults(profile:&str)->(f64,bool,bool,bool,bool,bool){
 match profile{
  "fluid"=>(1.15,true,true,true,true,true),
  "snappy"=>(0.75,true,false,true,false,true),
  "reduced"=>(0.8,false,false,false,false,false),
  _=>(1.0,true,true,true,true,true),
 }
}
impl<'de> Deserialize<'de> for ThemeMotionPreset{
 fn deserialize<D:serde::Deserializer<'de>>(deserializer:D)->Result<Self,D::Error>{
  let raw=RawThemeMotionPreset::deserialize(deserializer)?;
  let (def_speed,def_hover,def_rolling,def_page,def_ambient,def_chart)=motion_profile_defaults(&raw.profile);
  Ok(Self{
   profile:raw.profile,
   speed:raw.speed.unwrap_or(def_speed),
   hover_lift:raw.hover_lift.unwrap_or(def_hover),
   rolling_numbers:raw.rolling_numbers.unwrap_or(def_rolling),
   page_transitions:raw.page_transitions.unwrap_or(def_page),
   ambient_effects:raw.ambient_effects.unwrap_or(def_ambient),
   chart_animations:raw.chart_animations.unwrap_or(def_chart),
  })
 }
}
#[derive(Clone,Debug,Serialize,Deserialize)]#[serde(rename_all="camelCase")]
pub struct ThemePreset{pub name:String,pub author:String,#[serde(default)]pub icon_base64:String,pub color_data:String,#[serde(default)]pub creation_date:Option<String>,#[serde(default,skip_serializing_if="Option::is_none")]pub apply_to_overlays:Option<bool>,#[serde(default,skip_serializing_if="Option::is_none")]pub motion:Option<ThemeMotionPreset>}
#[derive(Clone,Debug,Serialize)]#[serde(rename_all="camelCase")]pub struct ThemeFile{pub file_name:String,pub content:String}
#[derive(Debug,Serialize)]#[serde(rename_all="camelCase")]pub struct ThemeError{pub file_name:String,pub error:String}
#[derive(Debug,Serialize)]#[serde(rename_all="camelCase")]pub struct ThemeLibrary{pub files:Vec<ThemeFile>,pub errors:Vec<ThemeError>}
fn is_link(metadata:&fs::Metadata)->bool{
 #[cfg(windows)]{use std::os::windows::fs::MetadataExt;metadata.file_type().is_symlink()||metadata.file_attributes()&0x400!=0}
 #[cfg(not(windows))]{metadata.file_type().is_symlink()}
}
fn directory(base:&Path)->Result<PathBuf,String>{
 fs::create_dir_all(base).map_err(|_|crate::i18n_error::code("APP_DATA_DIR_CREATE_FAILED"))?;let base_meta=fs::symlink_metadata(base).map_err(|_|crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;if is_link(&base_meta)||!base_meta.is_dir(){return Err(crate::i18n_error::code("APP_DATA_DIR_IS_LINK"));}let base=base.canonicalize().map_err(|_|crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))?;let path=base.join("themes");
 match fs::symlink_metadata(&path){Ok(meta)=>{if is_link(&meta)||!meta.is_dir(){return Err(crate::i18n_error::code("THEME_DIR_INVALID"));}},Err(e)if e.kind()==std::io::ErrorKind::NotFound=>fs::create_dir(&path).map_err(|_|crate::i18n_error::code("THEME_DIR_CREATE_FAILED"))?,Err(_)=>return Err(crate::i18n_error::code("THEME_DIR_INVALID"))}
 let canonical=path.canonicalize().map_err(|_|crate::i18n_error::code("THEME_DIR_INVALID"))?;if canonical.parent()!=Some(base.as_path()){return Err(crate::i18n_error::code("THEME_DIR_INVALID"));}Ok(canonical)
}
fn icon_bytes(value:&str)->Result<Vec<u8>,String>{
 if value.is_empty(){return Ok(vec![]);}if value.len()>22000||value.len()%4!=0{return Err(crate::i18n_error::code("THEME_ICON_INVALID"));}
 let digit=|c:u8|->Option<u32>{match c{b'A'..=b'Z'=>Some(u32::from(c-b'A')),b'a'..=b'z'=>Some(u32::from(c-b'a')+26),b'0'..=b'9'=>Some(u32::from(c-b'0')+52),b'+'=>Some(62),b'/'=>Some(63),_=>None}};
 let mut bytes=vec![];for (index,chunk)in value.as_bytes().chunks_exact(4).enumerate(){let a=digit(chunk[0]).ok_or_else(|| crate::i18n_error::code("THEME_ICON_INVALID"))?;let b=digit(chunk[1]).ok_or_else(|| crate::i18n_error::code("THEME_ICON_INVALID"))?;let last=(index+1)*4==value.len();if chunk[2]==b'='&&!last||chunk[3]==b'='&&!last||chunk[2]==b'='&&chunk[3]!=b'='{return Err(crate::i18n_error::code("THEME_ICON_INVALID"));}let c=if chunk[2]==b'='{0}else{digit(chunk[2]).ok_or_else(|| crate::i18n_error::code("THEME_ICON_INVALID"))?};let d=if chunk[3]==b'='{0}else{digit(chunk[3]).ok_or_else(|| crate::i18n_error::code("THEME_ICON_INVALID"))?};let n=a<<18|b<<12|c<<6|d;bytes.push((n>>16)as u8);if chunk[2]!=b'='{bytes.push((n>>8)as u8);}if chunk[3]!=b'='{bytes.push(n as u8);}}
 if bytes.len()>15000||bytes.len()<24||&bytes[..8]!=b"\x89PNG\r\n\x1a\n"||&bytes[12..16]!=b"IHDR"{return Err(crate::i18n_error::code("THEME_ICON_INVALID"));}let w=u32::from_be_bytes(bytes[16..20].try_into().unwrap());let h=u32::from_be_bytes(bytes[20..24].try_into().unwrap());if !(1..=1024).contains(&w)||!(1..=1024).contains(&h){return Err(crate::i18n_error::code("THEME_ICON_INVALID"));}Ok(bytes)
}
pub(crate) fn validated(mut preset:ThemePreset)->Result<ThemePreset,String>{
 if preset.name.trim().is_empty()||preset.name.encode_utf16().count()>64||preset.author.encode_utf16().count()>64||preset.name.chars().any(char::is_control)||preset.author.chars().any(char::is_control){return Err(crate::i18n_error::code("THEME_META_INVALID"));}preset.name=preset.name.trim().into();preset.author=preset.author.trim().into();
 if preset.color_data.len()>16384{return Err(crate::i18n_error::code("THEME_COLORS_TOO_LARGE"));}let mut seen=std::collections::BTreeSet::new();let mut colors=vec![];
 for line in preset.color_data.lines().map(str::trim).filter(|s|!s.is_empty()){let(key,value)=line.split_once(':').ok_or_else(|| crate::i18n_error::code("THEME_COLORS_INVALID"))?;let key=key.trim().strip_prefix("--").ok_or_else(|| crate::i18n_error::code("THEME_COLORS_INVALID"))?;if !SLOTS.contains(&key)||!seen.insert(key.to_owned()){return Err(crate::i18n_error::code("THEME_COLORS_INVALID"));}let value=value.trim().strip_suffix(';').unwrap_or(value.trim()).trim();if !matches!(value.len(),7|9)||!value.starts_with('#')||!value[1..].bytes().all(|b|b.is_ascii_hexdigit()){return Err(crate::i18n_error::code("THEME_COLORS_INVALID"));}colors.push(format!("--{key}: {};",value.to_ascii_lowercase()));}
 if colors.is_empty(){return Err(crate::i18n_error::code("THEME_COLORS_EMPTY"));}preset.color_data=colors.join("\r\n");icon_bytes(&preset.icon_base64)?;
 if let Some(date)=&preset.creation_date{if date.len()>64||chrono::DateTime::parse_from_rfc3339(date).is_err(){return Err(crate::i18n_error::code("THEME_DATE_INVALID"));}}else{preset.creation_date=Some(chrono::Utc::now().to_rfc3339());}
 if let Some(motion)=&mut preset.motion{
  if !matches!(motion.profile.as_str(),"orokin"|"fluid"|"snappy"|"reduced"){return Err(crate::i18n_error::code("THEME_MOTION_INVALID"));}
  if !motion.speed.is_finite(){return Err(crate::i18n_error::code("THEME_MOTION_INVALID"));}
  motion.speed=(motion.speed.clamp(0.6,1.5)*20.0).round()/20.0;
 }
 Ok(preset)
}
fn safe_name(value:&str)->bool{!value.is_empty()&&value.len()<=240&&value.ends_with(".alecatheme")&&!value.starts_with('.')&&value.chars().all(|c|!c.is_control()&&!"/\\:<>|?*".contains(c))}
fn read_file(dir:&Path,name:&str)->Result<ThemeFile,String>{
 if !safe_name(name){return Err(crate::i18n_error::code("THEME_FILENAME_INVALID"));}let path=dir.join(name);let meta=fs::symlink_metadata(&path).map_err(|_|crate::i18n_error::code("THEME_FILE_READ_FAILED"))?;if is_link(&meta)||!meta.is_file()||meta.len()>MAX_BYTES{return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}
 let mut options=OpenOptions::new();options.read(true);#[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.custom_flags(0x00200000);}let file=options.open(path).map_err(|_|crate::i18n_error::code("THEME_FILE_READ_FAILED"))?;let opened=file.metadata().map_err(|_|crate::i18n_error::code("THEME_FILE_READ_FAILED"))?;if is_link(&opened)||!opened.is_file(){return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}
 let mut content=String::new();file.take(MAX_BYTES+1).read_to_string(&mut content).map_err(|_|crate::i18n_error::code("THEME_FILE_UTF8_INVALID"))?;if content.len()>MAX_BYTES as usize{return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}let preset:ThemePreset=serde_json::from_str(content.trim_start_matches('\u{feff}')).map_err(|_|crate::i18n_error::code("THEME_FILE_JSON_INVALID"))?;let preset=validated(preset)?;
 Ok(ThemeFile{file_name:name.into(),content:serde_json::to_string(&preset).map_err(|_|crate::i18n_error::code("THEME_SERIALIZE_FAILED"))?})
}
pub(crate) fn list_at(base:&Path)->Result<ThemeLibrary,String>{let dir=directory(base)?;let mut names=vec![];for (index,entry)in fs::read_dir(&dir).map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?.enumerate(){if index>=500{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}let entry=entry.map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?;let Some(name)=entry.file_name().to_str().map(str::to_owned)else{continue;};if name.ends_with(".alecatheme"){names.push(name);}}if names.len()>MAX_FILES{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}names.sort();let mut files=vec![];let mut errors=vec![];for name in names{match read_file(&dir,&name){Ok(file)=>files.push(file),Err(error)=>errors.push(ThemeError{file_name:name,error})}}Ok(ThemeLibrary{files,errors})}
pub(crate) fn save_at(base:&Path,preset:ThemePreset)->Result<ThemeFile,String>{let preset=validated(preset)?;let dir=directory(base)?;let name=format!("{:x}.alecatheme",Sha256::digest(format!("{}\0{}",preset.name,preset.author).as_bytes()));let target=dir.join(&name);if let Ok(meta)=fs::symlink_metadata(&target){if is_link(&meta)||!meta.is_file(){return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}}else{let entries=fs::read_dir(&dir).map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?.take(501).collect::<Result<Vec<_>,_>>().map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?;if entries.len()>500{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}let count=entries.iter().filter(|entry|entry.file_name().to_string_lossy().ends_with(".alecatheme")).count();if count>=MAX_FILES{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}}
 let content=serde_json::to_string_pretty(&preset).map_err(|_|crate::i18n_error::code("THEME_SERIALIZE_FAILED"))?;if content.len()>MAX_BYTES as usize{return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}let temp=dir.join(format!(".theme-{}-{}.tmp",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()));
 let result:Result<(),String>=(||{let mut file=OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|_|crate::i18n_error::code("THEME_WRITE_FAILED"))?;file.write_all(content.as_bytes()).map_err(|_|crate::i18n_error::code("THEME_WRITE_FAILED"))?;file.sync_all().map_err(|_|crate::i18n_error::code("THEME_WRITE_FAILED"))?;drop(file);fs::rename(&temp,&target).map_err(|_|crate::i18n_error::code("THEME_WRITE_FAILED"))?;Ok(())})();if result.is_err(){let _=fs::remove_file(temp);}result?;Ok(ThemeFile{file_name:name,content})
}
pub(crate) fn check_save_capacity(base:&Path,presets:&[ThemePreset])->Result<(),String>{
 if presets.is_empty(){return Ok(());}
 let dir=directory(base)?;
 let entries=fs::read_dir(&dir).map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?.take(501).collect::<Result<Vec<_>,_>>().map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?;
 if entries.len()>500{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}
 let mut existing:std::collections::BTreeSet<String>=entries.iter().filter_map(|e|e.file_name().to_str().map(str::to_owned)).filter(|n|n.ends_with(".alecatheme")).collect();
 for preset in presets{
  let valid=validated(preset.clone())?;
  let content=serde_json::to_string_pretty(&valid).map_err(|_|crate::i18n_error::code("THEME_SERIALIZE_FAILED"))?;
  if content.len()>MAX_BYTES as usize{return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}
  let name=format!("{:x}.alecatheme",Sha256::digest(format!("{}\0{}",valid.name,valid.author).as_bytes()));
  let target=dir.join(&name);
  if let Ok(meta)=fs::symlink_metadata(&target){
   if is_link(&meta)||!meta.is_file(){return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}
  }
  existing.insert(name);
  if existing.len()>MAX_FILES{return Err(crate::i18n_error::code("THEME_DIR_LIMIT_EXCEEDED"));}
 }
 Ok(())
}
fn delete_at(base:&Path,name:&str)->Result<(),String>{
 if !safe_name(name){return Err(crate::i18n_error::code("THEME_FILENAME_INVALID"));}
 let dir=directory(base)?;
 let path=dir.join(name);
 let meta=fs::symlink_metadata(&path).map_err(|_|crate::i18n_error::code("THEME_DELETE_FAILED"))?;
 if is_link(&meta)||!meta.is_file(){return Err(crate::i18n_error::code("THEME_FILE_LINK_OR_LARGE"));}
 fs::remove_file(path).map_err(|_|crate::i18n_error::code("THEME_DELETE_FAILED"))
}
fn app_base(app:&tauri::AppHandle)->Result<PathBuf,String>{app.path().app_data_dir().map_err(|_|crate::i18n_error::code("APP_DATA_DIR_UNAVAILABLE"))}
#[tauri::command]
pub async fn theme_presets_list(app:tauri::AppHandle)->Result<ThemeLibrary,String>{
 tauri::async_runtime::spawn_blocking(move||list_at(&app_base(&app)?))
  .await
  .map_err(|_|crate::i18n_error::code("THEME_DIR_READ_FAILED"))?
}
#[tauri::command]
pub async fn theme_presets_save(preset:ThemePreset,app:tauri::AppHandle)->Result<ThemeFile,String>{
 tauri::async_runtime::spawn_blocking(move||save_at(&app_base(&app)?,preset))
  .await
  .map_err(|_|crate::i18n_error::code("THEME_WRITE_FAILED"))?
}
#[tauri::command]
pub async fn theme_presets_delete(file_name:String,app:tauri::AppHandle)->Result<(),String>{
 tauri::async_runtime::spawn_blocking(move||delete_at(&app_base(&app)?,&file_name))
  .await
  .map_err(|_|crate::i18n_error::code("THEME_DELETE_FAILED"))?
}
#[tauri::command]
pub async fn theme_presets_open(app:tauri::AppHandle)->Result<(),String>{
 tauri::async_runtime::spawn_blocking(move||{let dir=directory(&app_base(&app)?)?;open_directory(&dir)})
  .await
  .map_err(|_|crate::i18n_error::code("THEME_OPEN_DIR_FAILED"))?
}
#[cfg(windows)]fn open_directory(dir:&Path)->Result<(),String>{use std::os::windows::ffi::OsStrExt;let operation:Vec<u16>="open".encode_utf16().chain(Some(0)).collect();let path:Vec<u16>=dir.as_os_str().encode_wide().chain(Some(0)).collect();#[link(name="shell32")]extern "system"{fn ShellExecuteW(window:*mut std::ffi::c_void,verb:*const u16,file:*const u16,params:*const u16,directory:*const u16,show:i32)->isize;}let result=unsafe{ShellExecuteW(std::ptr::null_mut(),operation.as_ptr(),path.as_ptr(),std::ptr::null(),std::ptr::null(),1)};if result<=32{Err(crate::i18n_error::code("THEME_OPEN_DIR_FAILED"))}else{Ok(())}}
#[cfg(not(windows))]fn open_directory(_: &Path)->Result<(),String>{Err(crate::i18n_error::code("THEME_OPEN_DIR_UNSUPPORTED"))}
#[cfg(test)]mod tests{use super::*;
 #[test]fn reference_community_presets_validate_and_keep_alpha(){
  let presets:Vec<ThemePreset>=serde_json::from_str(include_str!("../../src/communityThemes.json")).unwrap();
  assert_eq!(presets.len(),17);
  for preset in presets{let name=preset.name.clone();validated(preset).unwrap_or_else(|e|panic!("{name}: {e}"));}
  let mut alpha_preset=preset();
  alpha_preset.color_data="--color-buy: #EFD948BD;".into();
  assert!(validated(alpha_preset).unwrap().color_data.contains("#efd948bd"));
 }
 fn root()->PathBuf{let dir=std::env::temp_dir().join(format!("myframe-theme-test-{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));fs::create_dir_all(&dir).unwrap();dir}
 fn preset()->ThemePreset{ThemePreset{name:"Synthetic theme".into(),author:"Fixture".into(),icon_base64:String::new(),color_data:SLOTS.iter().map(|key|format!("--{key}: #123456;")).collect::<Vec<_>>().join("\n"),creation_date:None,apply_to_overlays:None,motion:None}}
 #[test]fn motion_preset_roundtrips_and_rejects_invalid_profile(){
  let base=root();
  let mut p=preset();
  p.motion=Some(ThemeMotionPreset{profile:"fluid".into(),speed:1.24,hover_lift:true,rolling_numbers:false,page_transitions:true,ambient_effects:false,chart_animations:true});
  let saved=save_at(&base,p).unwrap();
  let reloaded:ThemePreset=serde_json::from_str(&saved.content).unwrap();
  let m=reloaded.motion.expect("motion should persist across save/reload");
  assert_eq!(m.profile,"fluid");
  assert_eq!(m.speed,1.25);
  assert!(!m.rolling_numbers);
  assert!(!m.ambient_effects);
  assert!(m.chart_animations);
  let mut bad=preset();
  bad.motion=Some(ThemeMotionPreset{profile:"hyperdrive".into(),speed:1.0,hover_lift:true,rolling_numbers:true,page_transitions:true,ambient_effects:true,chart_animations:true});
  assert!(save_at(&base,bad).is_err());
  fs::remove_dir_all(base).unwrap();
 }
 #[test]fn own_directory_stable_hash_roundtrip_replace_and_remove(){let base=root();let a=save_at(&base,preset()).unwrap();assert_eq!(a.file_name.len(),75);assert!(base.join("themes").join(&a.file_name).is_file());assert_eq!(list_at(&base).unwrap().files.len(),1);let mut edited=preset();edited.color_data="--color-buy: #abcdef;".into();let b=save_at(&base,edited).unwrap();assert_eq!(a.file_name,b.file_name);assert_eq!(list_at(&base).unwrap().files.len(),1);assert!(b.content.contains("#abcdef"));delete_at(&base,&b.file_name).unwrap();assert!(list_at(&base).unwrap().files.is_empty());fs::remove_dir_all(base).unwrap();}
 #[test]fn hand_placed_files_are_read_and_invalid_files_reported_without_raw_content(){let base=root();let dir=directory(&base).unwrap();let mut value=serde_json::to_value(preset()).unwrap();value["secret"]=serde_json::json!("DO_NOT_RETURN");fs::write(dir.join("manual.alecatheme"),value.to_string()).unwrap();fs::write(dir.join("broken.alecatheme"),"PRIVATE_INPUT_BAD_JSON").unwrap();let list=list_at(&base).unwrap();assert_eq!(list.files.len(),1);assert_eq!(list.errors.len(),1);assert!(!list.files[0].content.contains("DO_NOT_RETURN"));assert!(!list.errors[0].error.contains("PRIVATE_INPUT"));for name in ["../outside.alecatheme","C:\\outside.alecatheme",".hidden.alecatheme","x.json"]{assert!(read_file(&dir,name).is_err());assert!(delete_at(&base,name).is_err());}fs::remove_dir_all(base).unwrap();}
 #[test]fn bounds_and_css_rejection_preserve_prior_theme(){let base=root();let a=save_at(&base,preset()).unwrap();for color in ["--color-buy: url(https://example.com);","--unknown: #abcdef;","--color-buy: #abcdef;\n--color-buy: #123456;"]{let mut p=preset();p.color_data=color.into();assert!(save_at(&base,p).is_err());}let mut p=preset();p.icon_base64="x".repeat(22001);assert!(save_at(&base,p).is_err());assert_eq!(list_at(&base).unwrap().files.len(),1);assert_eq!(read_file(&directory(&base).unwrap(),&a.file_name).unwrap().file_name,a.file_name);let dir=directory(&base).unwrap();fs::write(dir.join("huge.alecatheme"),vec![b' ';MAX_BYTES as usize+1]).unwrap();assert_eq!(list_at(&base).unwrap().errors.len(),1);fs::remove_dir_all(base).unwrap();}
 #[test]fn file_count_is_bounded(){let base=root();let dir=directory(&base).unwrap();for i in 0..51{fs::write(dir.join(format!("{i}.alecatheme")),"{}").unwrap();}assert!(list_at(&base).is_err());assert!(save_at(&base,preset()).is_err());fs::remove_dir_all(base).unwrap();}
 #[test]fn linked_theme_files_never_read_or_modify_external_target(){let base=root();let dir=directory(&base).unwrap();let outside=base.join("outside.json");fs::write(&outside,serde_json::to_string(&preset()).unwrap()).unwrap();let link=dir.join("linked.alecatheme");#[cfg(windows)]let result=std::os::windows::fs::symlink_file(&outside,&link);#[cfg(unix)]let result=std::os::unix::fs::symlink(&outside,&link);if result.is_err(){eprintln!("symlink creation unavailable; link-specific OS case NOT_RUN");}if result.is_ok(){assert!(read_file(&dir,"linked.alecatheme").is_err());assert!(delete_at(&base,"linked.alecatheme").is_err());assert!(outside.is_file());fs::remove_file(link).unwrap();}fs::remove_dir_all(base).unwrap();}
 #[test]fn reduced_motion_omitted_flags_default_false_and_apply_to_overlays_roundtrips(){
  let base=root();
  let json=serde_json::json!({
   "name":"Reduced Theme",
   "author":"Tenno",
   "colorData":"--color-bg-1: #112233;",
   "applyToOverlays":false,
   "motion":{"profile":"reduced"}
  });
  let parsed:ThemePreset=serde_json::from_value(json).unwrap();
  let m=parsed.motion.as_ref().unwrap();
  assert_eq!(m.speed,0.8);
  assert!(!m.hover_lift&&!m.rolling_numbers&&!m.page_transitions&&!m.ambient_effects&&!m.chart_animations);
  let saved=save_at(&base,parsed).unwrap();
  let reloaded:ThemePreset=serde_json::from_str(&saved.content).unwrap();
  assert_eq!(reloaded.apply_to_overlays,Some(false));
  assert!(!reloaded.motion.unwrap().hover_lift);
  fs::remove_dir_all(base).unwrap();
 }
 #[test]fn delete_at_removes_corrupted_theme_files_without_requiring_valid_json(){
  let base=root();
  let dir=directory(&base).unwrap();
  fs::write(dir.join("corrupted.alecatheme"),b"{bad json").unwrap();
  assert!(delete_at(&base,"corrupted.alecatheme").is_ok());
  assert!(!dir.join("corrupted.alecatheme").exists());
  fs::remove_dir_all(base).unwrap();
 }
}
