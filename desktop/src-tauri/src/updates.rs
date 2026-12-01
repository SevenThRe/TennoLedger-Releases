use tauri::Manager;

fn is_updater_configured(
    identifier: &str,
    updater_config: Option<&serde_json::Value>,
    fixture: bool,
) -> bool {
    (!identifier.starts_with("org.myframe.acceptance.") || fixture)
        && updater_config.is_some_and(|v| {
            v["pubkey"].as_str().is_some_and(|s| !s.trim().is_empty())
                && v["endpoints"].as_array().is_some_and(|a| !a.is_empty())
        })
}

#[tauri::command]
pub fn update_configuration(app: tauri::AppHandle) -> serde_json::Value {
    #[cfg(feature="diagnostics")] let fixture=crate::update_fixture::enabled(app.config());
    #[cfg(not(feature="diagnostics"))] let fixture=false;
    let configured = is_updater_configured(
        &app.config().identifier,
        app.config().plugins.0.get("updater"),
        fixture,
    );
    serde_json::json!({
        "configured": configured,
        "version": app.package_info().version.to_string(),
        "portable": crate::portable::is_portable(),
        "mirrors": crate::update_mirrors::MirrorId::ALL
            .iter()
            .map(|id| serde_json::json!({"id": id.as_str(), "releaseUrl": id.release_page_url()}))
            .collect::<Vec<_>>()
    })
}

#[tauri::command]
pub async fn update_network_check() -> Result<crate::update_mirrors::NetworkCheckReport, String> {
    tauri::async_runtime::spawn_blocking(crate::update_mirrors::probe_all)
        .await
        .map_err(|e| e.to_string())?
}

// Called only after download and signature verification. Keep settings unchanged.
#[tauri::command]
pub async fn update_prepare(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data_dir=app.path().app_data_dir().map_err(|e|e.to_string())?;
        crate::market::prepare_update(&crate::market_credentials::path(&data_dir))?;
        app.state::<crate::collector::Collector>().stop();
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("update-backups");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let name = format!("before-{}-{}.sqlite3", app.package_info().version,
            chrono::Utc::now().format("%Y%m%dT%H%M%S%fZ"));
        app.state::<crate::AppState>().0.lock().map_err(|_| "数据库繁忙".to_string())?
            .backup_to(&dir.join(name))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn update_resume(app: tauri::AppHandle) -> Result<(), String> {
    let enabled = app.state::<crate::AppState>().0.lock()
        .map_err(|_| "数据库繁忙".to_string())?.auto_collect()?;
    if enabled { app.state::<crate::collector::Collector>().start(&app)?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::is_updater_configured;
    use base64::Engine;

    #[test]
    fn updater_configuration_gates_acceptance_profiles_and_requires_pubkey_and_endpoints() {
        let valid = serde_json::json!({
            "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ=",
            "endpoints": ["https://github.com/SevenThRe/TennoLedger-Releases/releases/latest/download/latest.json"]
        });
        assert!(is_updater_configured("org.myframe.desktop", Some(&valid), false));
        assert!(!is_updater_configured("org.myframe.acceptance.e2e", Some(&valid), false));
        assert!(is_updater_configured("org.myframe.acceptance.e2e", Some(&valid), true));
        assert!(!is_updater_configured("org.myframe.desktop", None, false));

        let blank_key = serde_json::json!({"pubkey": "   ", "endpoints": ["https://example.com/latest.json"]});
        assert!(!is_updater_configured("org.myframe.desktop", Some(&blank_key), false));

        let no_endpoints = serde_json::json!({"pubkey": "abc", "endpoints": []});
        assert!(!is_updater_configured("org.myframe.desktop", Some(&no_endpoints), false));
    }

    #[test]
    fn bundled_tauri_conf_has_valid_minisign_pubkey_and_https_endpoints() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &config["plugins"]["updater"];
        let identifier = config["identifier"].as_str().unwrap_or("");
        assert!(is_updater_configured(identifier, Some(updater), false));

        let raw_key = updater["pubkey"].as_str().unwrap().trim();
        let decoded = String::from_utf8(base64::engine::general_purpose::STANDARD.decode(raw_key).unwrap()).unwrap();
        minisign_verify::PublicKey::decode(&decoded).expect("bundled updater pubkey must be valid minisign key");

        let endpoints = updater["endpoints"].as_array().unwrap();
        assert!(endpoints.len() >= 2);
        let mut hosts = Vec::new();
        for ep in endpoints {
            let url = reqwest::Url::parse(ep.as_str().unwrap()).unwrap();
            assert_eq!(url.scheme(), "https");
            if let Some(host) = url.host_str() {
                hosts.push(host.to_string());
            }
        }
        assert!(hosts.iter().any(|h| h == "github.com"));
        assert!(hosts.iter().any(|h| h == "gitlab.com"));
    }

    #[test]
    #[ignore = "requires MYFRAME_UPDATE_MANIFEST pointing to a signed local build"]
    fn actual_signed_installer_accepts_original_and_rejects_tampering() {
        let manifest = std::path::PathBuf::from(std::env::var("MYFRAME_UPDATE_MANIFEST").unwrap());
        let value: serde_json::Value=serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap();
        let config:serde_json::Value=serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let decode=|s:&str|String::from_utf8(base64::engine::general_purpose::STANDARD.decode(s.trim()).unwrap()).unwrap();
        let key=minisign_verify::PublicKey::decode(&decode(config["plugins"]["updater"]["pubkey"].as_str().unwrap())).unwrap();
        let entry=&value["platforms"]["windows-x86_64"];
        let sig=minisign_verify::Signature::decode(&decode(entry["signature"].as_str().unwrap())).unwrap();
        let url=reqwest::Url::parse(entry["url"].as_str().unwrap()).unwrap();
        let filename=url.path_segments().unwrap().next_back().unwrap();
        let mut bytes=std::fs::read(manifest.parent().unwrap().join(filename)).unwrap();
        key.verify(&bytes,&sig,false).unwrap();
        bytes[0]^=1;
        assert!(key.verify(&bytes,&sig,false).is_err());
        assert!(!value["version"].as_str().unwrap().is_empty());
    }
}
