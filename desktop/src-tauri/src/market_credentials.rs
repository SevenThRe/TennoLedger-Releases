//! Only current-user DPAPI ciphertext is persisted; passwords never enter this store.
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);
static CRED_LOCK: Mutex<()> = Mutex::new(());

fn zeroize_bytes(bytes: &mut [u8]) {
    for byte in bytes.iter_mut() {
        unsafe {
            std::ptr::write_volatile(byte, 0);
        }
    }
    std::sync::atomic::compiler_fence(Ordering::SeqCst);
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedSession { pub token: String, pub platform: String }

pub fn path(directory: &Path) -> PathBuf { directory.join("wm-session.dpapi") }
fn valid(value: &SavedSession) -> bool {
    !value.token.is_empty() && value.token.len() <= 8192
        && value.token.bytes().all(|b| b.is_ascii_graphic())
        && ["pc", "ps4", "xbox", "switch", "mobile"].contains(&value.platform.as_str())
}
pub fn save(path: &Path, value: &SavedSession) -> Result<(), String> {
    if !valid(value) { return Err(crate::i18n_error::code("MARKET_CRED_INVALID")); }
    let _guard = CRED_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut plain = serde_json::to_vec(value).map_err(|_| crate::i18n_error::code("MARKET_CRED_SAVE_FAILED"))?;
    let cipher_result = protect(&plain, false);
    zeroize_bytes(&mut plain);
    let cipher = cipher_result?;
    let mut bytes = b"TLWM1".to_vec(); bytes.extend(cipher);
    let parent = path.parent().ok_or_else(|| crate::i18n_error::code("MARKET_CRED_PATH_UNAVAILABLE"))?;
    std::fs::create_dir_all(parent).map_err(|_| crate::i18n_error::code("MARKET_CRED_SAVE_FAILED"))?;
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temporary = parent.join(format!("wm-session.{}.{seq}.tmp", std::process::id()));
    {
        let mut file = std::fs::File::create(&temporary).map_err(|_| crate::i18n_error::code("MARKET_CRED_SAVE_FAILED"))?;
        if file.write_all(&bytes).is_err() || file.sync_all().is_err() {
            drop(file);
            let _ = std::fs::remove_file(&temporary);
            return Err(crate::i18n_error::code("MARKET_CRED_SAVE_FAILED"));
        }
    }
    for attempt in 0..6 {
        if std::fs::rename(&temporary, path).is_ok() {
            return Ok(());
        }
        if attempt < 5 {
            std::thread::sleep(Duration::from_millis(40));
        }
    }
    let _ = std::fs::remove_file(&temporary);
    Err(crate::i18n_error::code("MARKET_CRED_SAVE_FAILED"))
}
pub fn load(path: &Path) -> Result<Option<SavedSession>, String> {
    let _guard = CRED_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(crate::i18n_error::code("MARKET_CRED_READ_FAILED")),
    };
    if bytes.len() > 65536 || !bytes.starts_with(b"TLWM1") {
        return Err(crate::i18n_error::code("MARKET_CRED_CORRUPTED"));
    }
    let mut plain = protect(&bytes[5..], true)?;
    let parsed: Result<SavedSession, _> = serde_json::from_slice(&plain);
    zeroize_bytes(&mut plain);
    let value = parsed.map_err(|_| crate::i18n_error::code("MARKET_CRED_CORRUPTED"))?;
    if !valid(&value) { return Err(crate::i18n_error::code("MARKET_CRED_CORRUPTED")); }
    Ok(Some(value))
}
pub fn clear(path: &Path) -> Result<(), String> {
    let _guard = CRED_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(crate::i18n_error::code("MARKET_CRED_CLEAR_FAILED")),
    }
}

#[cfg(windows)]
fn protect(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)] struct Blob { len: u32, bytes: *mut u8 }
    #[link(name="crypt32")] extern "system" {
        fn CryptProtectData(input:*const Blob,description:*const u16,entropy:*const Blob,reserved:*mut std::ffi::c_void,prompt:*mut std::ffi::c_void,flags:u32,output:*mut Blob)->i32;
        fn CryptUnprotectData(input:*const Blob,description:*mut *mut u16,entropy:*const Blob,reserved:*mut std::ffi::c_void,prompt:*mut std::ffi::c_void,flags:u32,output:*mut Blob)->i32;
    }
    #[link(name="kernel32")] extern "system" { fn LocalFree(value:*mut std::ffi::c_void)->*mut std::ffi::c_void; }
    let input=Blob{len:bytes.len() as u32,bytes:bytes.as_ptr() as *mut u8};
    let mut output=Blob{len:0,bytes:std::ptr::null_mut()};
    let success=unsafe{if decrypt {CryptUnprotectData(&input,std::ptr::null_mut(),std::ptr::null(),std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)} else {CryptProtectData(&input,std::ptr::null(),std::ptr::null(),std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)}};
    if success==0 { return Err(crate::i18n_error::code("MARKET_CRED_DPAPI_FAILED")); }
    let result=if output.bytes.is_null()||output.len==0 { Vec::new() } else { unsafe{std::slice::from_raw_parts(output.bytes,output.len as usize).to_vec()} };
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
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>, String> { Err(crate::i18n_error::code("MARKET_CRED_PLATFORM_UNSUPPORTED")) }

#[cfg(test)] mod tests {
    use super::*;
    #[cfg(windows)] #[test]
    fn encrypted_login_survives_a_fresh_process_and_logout_removes_it() {
        const TOKEN:&str="synthetic-session-token-for-dpapi-test";
        if let Some(path)=std::env::var_os("TENNOLEDGER_CREDENTIAL_TEST_CHILD") {
            let record=load(Path::new(&path)).unwrap().unwrap();
            assert_eq!(record.token,TOKEN);assert_eq!(record.platform,"pc");return;
        }
        let directory=std::env::temp_dir().join(format!("tennoledger-credentials-{}-{}",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        let file=path(&directory);
        save(&file,&SavedSession{token:"old-token".into(),platform:"ps4".into()}).unwrap();
        save(&file,&SavedSession{token:TOKEN.into(),platform:"pc".into()}).unwrap();
        save(&file,&SavedSession{token:TOKEN.into(),platform:"pc".into()}).unwrap();
        let leftovers: Vec<_> = std::fs::read_dir(&directory).unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "leftover tmp files remained after save");
        assert!(!std::fs::read(&file).unwrap().windows(TOKEN.len()).any(|v|v==TOKEN.as_bytes()));
        let child=std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact","market_credentials::tests::encrypted_login_survives_a_fresh_process_and_logout_removes_it"])
            .env("TENNOLEDGER_CREDENTIAL_TEST_CHILD",&file).status().unwrap();
        assert!(child.success());clear(&file).unwrap();assert!(load(&file).unwrap().is_none());
        std::fs::remove_dir(directory).unwrap();
    }
    #[cfg(windows)] #[test]
    fn dpapi_empty_slice_roundtrip_is_safe() {
        let cipher = protect(&[], false).unwrap();
        let plain = protect(&cipher, true).unwrap();
        assert!(plain.is_empty());
    }
    #[test]
    fn valid_accepts_mobile_and_rejects_unknown_platforms() {
        for platform in ["pc", "ps4", "xbox", "switch", "mobile"] {
            assert!(
                valid(&SavedSession {
                    token: "tok".into(),
                    platform: platform.into(),
                }),
                "expected valid platform {platform}"
            );
        }
        for bad in ["", "steam", "PC"] {
            assert!(
                !valid(&SavedSession {
                    token: "tok".into(),
                    platform: bad.into(),
                }),
                "expected invalid platform {bad}"
            );
        }
    }
}
