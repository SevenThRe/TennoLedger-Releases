//! Pre-release preview (`--features pre-build`) runtime identity and isolation helpers.
//! Every policy helper accepts `is_pre: bool` so unit tests verify both Release and Pre
//! behaviors deterministically regardless of active Cargo feature flags.

use std::path::{Path, PathBuf};

pub const BASE_IDENTIFIER: &str = "org.myframe.desktop";
pub const PRE_IDENTIFIER_SUFFIX: &str = ".pre";

pub const WINDOW_TITLE_BASE: &str = "TennoLedger · 天诺手账";
/// Distinct Pre main window title that intentionally does NOT match legacy v0.1.20
/// Release's `MAIN_WINDOW_TITLES` (`"TennoLedger · 天诺手账"`,
/// `"TennoLedger · 天诺手账 [Pre]"`, `"TennoLedger · 天诺手账 [验收]"`), so running Pre
/// first and then launching an already-installed v0.1.20 Release never triggers conflict.
pub const PRE_MAIN_WINDOW_TITLE: &str = "TennoLedger Preview · 天诺手账";
pub const WINDOW_TITLE_PRE_SUFFIX: &str = " [Pre]";
pub const WINDOW_TITLE_ACCEPTANCE_SUFFIX: &str = " [验收]";

pub const LEGACY_V0120_MAIN_WINDOW_TITLES: &[&str] = &[
    "TennoLedger · 天诺手账",
    "TennoLedger · 天诺手账 [Pre]",
    "TennoLedger · 天诺手账 [验收]",
];

pub const RELEASE_MUTEX_NAME: &str = "Local\\TennoLedger.Desktop.Singleton.v1";
pub const PRE_MUTEX_NAME: &str = "Local\\TennoLedger.Desktop.Pre.Singleton.v1";

pub const RELEASE_MAIN_WINDOW_TITLES: &[&str] = &[
    "TennoLedger · 天诺手账",
    "TennoLedger · 天诺手账 [验收]",
];
pub const PRE_MAIN_WINDOW_TITLES: &[&str] = &[PRE_MAIN_WINDOW_TITLE];

pub const RELEASE_TOAST_AUMID: &str = "org.myframe.desktop";
pub const PRE_TOAST_AUMID: &str = "org.myframe.desktop.pre";

pub const RELEASE_TOAST_APP_NAME: &str = "TennoLedger";
pub const PRE_TOAST_APP_NAME: &str = "TennoLedger [Pre]";

pub const RELEASE_NOTIFICATION_HOST_EXE: &str = "TennoLedger.Notifications.exe";
pub const PRE_NOTIFICATION_HOST_EXE: &str = "TennoLedger.Pre.Notifications.exe";

pub const RELEASE_NOTIFICATIONS_USER_SUBPATH: &str = ".myframe/notifications";
pub const PRE_NOTIFICATIONS_USER_SUBPATH: &str = ".myframe/notifications-pre";

pub const RELEASE_AUTOSTART_VALUE_NAME: &str = "TennoLedger";
pub const PRE_AUTOSTART_VALUE_NAME: &str = "TennoLedgerPre";

/// Returns `true` when compiled with `--features pre-build`.
#[inline]
pub const fn is_pre_build() -> bool {
    cfg!(feature = "pre-build")
}

/// Returns the Windows singleton mutex name for Release or Pre.
pub const fn singleton_mutex_name(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_MUTEX_NAME
    } else {
        RELEASE_MUTEX_NAME
    }
}

pub const fn current_singleton_mutex_name() -> &'static str {
    singleton_mutex_name(is_pre_build())
}

/// Returns the main window titles matched by `single_instance` for Release or Pre.
/// Release and Pre title lists are strictly disjoint so the two channels never steal
/// focus or trigger the instance-conflict dialog against each other.
pub const fn main_window_titles(is_pre: bool) -> &'static [&'static str] {
    if is_pre {
        PRE_MAIN_WINDOW_TITLES
    } else {
        RELEASE_MAIN_WINDOW_TITLES
    }
}

pub const fn current_main_window_titles() -> &'static [&'static str] {
    main_window_titles(is_pre_build())
}

/// Resolves the Tauri application identifier (`org.myframe.desktop` vs `org.myframe.desktop.pre`).
/// Isolates `%APPDATA%`, `%LOCALAPPDATA%`, WebView2 `EBWebView`, SQLite DBs, and DPAPI vaults.
pub fn resolved_identifier(base: &str, is_pre: bool) -> String {
    if !is_pre || base.ends_with(PRE_IDENTIFIER_SUFFIX) {
        base.to_owned()
    } else {
        format!("{base}{PRE_IDENTIFIER_SUFFIX}")
    }
}

pub fn is_pre_identifier(identifier: &str) -> bool {
    identifier.ends_with(PRE_IDENTIFIER_SUFFIX)
}

/// Formats a window title for Pre builds. The main window uses `PRE_MAIN_WINDOW_TITLE`
/// (`TennoLedger Preview · 天诺手账`) so it never collides with legacy v0.1.20's window search;
/// other titles/tooltips append ` [Pre]` idempotently.
pub fn window_title(base: &str, is_pre: bool) -> String {
    if !is_pre {
        return base.to_owned();
    }
    if base == WINDOW_TITLE_BASE || base == PRE_MAIN_WINDOW_TITLE {
        return PRE_MAIN_WINDOW_TITLE.to_owned();
    }
    if base.ends_with(WINDOW_TITLE_PRE_SUFFIX) {
        base.to_owned()
    } else {
        format!("{base}{WINDOW_TITLE_PRE_SUFFIX}")
    }
}

/// Windows primary language ID `0x04` (`LANG_CHINESE`) covers zh-CN, zh-TW, zh-HK, zh-SG, zh-MO.
pub const fn is_chinese_lang_id(lang_id: u16) -> bool {
    (lang_id & 0x03ff) == 0x04
}

/// Returns `true` when the current OS UI language is Chinese; delegates to `i18n_error::is_os_zh()`.
pub fn is_chinese_os_ui_language() -> bool {
    crate::i18n_error::is_os_zh()
}

/// Formats a system tray tooltip with the `[Pre]` suffix idempotently when running as a Pre build.
#[allow(dead_code)]
pub fn tray_tooltip(base: &str, is_pre: bool) -> String {
    window_title(base, is_pre)
}

/// Returns the disabled updater plugin JSON payload used in Pre and acceptance profiles.
pub fn disabled_updater_config() -> serde_json::Value {
    serde_json::json!({ "pubkey": "", "endpoints": [] })
}

/// Returns `true` when production self-update endpoints must be disabled.
pub fn should_disable_updater(identifier: &str, is_pre: bool) -> bool {
    is_pre || is_pre_identifier(identifier)
}

/// Pre builds never touch incremental update recovery state belonging to Release installs.
pub const fn should_skip_incremental_recovery(is_pre: bool) -> bool {
    is_pre
}

/// Returns the isolated catalog cache directory under the local app data root.
pub fn catalog_cache_dir(
    base_local_data_dir: &Path,
    base_identifier: &str,
    is_pre: bool,
) -> PathBuf {
    base_local_data_dir
        .join(resolved_identifier(base_identifier, is_pre))
        .join("catalog-cache")
}

/// Returns the isolated notifications asset/host directory under the local app data root.
#[allow(dead_code)]
pub fn notifications_dir(
    base_local_data_dir: &Path,
    base_identifier: &str,
    is_pre: bool,
) -> PathBuf {
    base_local_data_dir
        .join(resolved_identifier(base_identifier, is_pre))
        .join("notifications")
}

/// Resolves the OS local app data root (`%LOCALAPPDATA%` on Windows, XDG cache on Unix).
pub fn default_local_data_root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("APPDATA"))
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("XDG_CACHE_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(|home| PathBuf::from(home).join(".cache"))
            })
    }
}

/// Fallback notifications directory relative to `%USERPROFILE%` when no custom dir is set.
#[allow(dead_code)]
pub const fn notifications_user_subpath(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_NOTIFICATIONS_USER_SUBPATH
    } else {
        RELEASE_NOTIFICATIONS_USER_SUBPATH
    }
}

/// Distinct Windows AppUserModelID for taskbar grouping and toast identity.
pub const fn toast_aumid(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_TOAST_AUMID
    } else {
        RELEASE_TOAST_AUMID
    }
}

#[allow(dead_code)]
pub const fn current_toast_aumid() -> &'static str {
    toast_aumid(is_pre_build())
}

/// Distinct application display name for toast/dialog identity.
pub const fn toast_app_name(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_TOAST_APP_NAME
    } else {
        RELEASE_TOAST_APP_NAME
    }
}

#[allow(dead_code)]
pub const fn current_toast_app_name() -> &'static str {
    toast_app_name(is_pre_build())
}

/// Distinct notification host executable name inside the notifications directory.
#[allow(dead_code)]
pub const fn notification_host_exe_name(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_NOTIFICATION_HOST_EXE
    } else {
        RELEASE_NOTIFICATION_HOST_EXE
    }
}

#[allow(dead_code)]
pub const fn current_notification_host_exe_name() -> &'static str {
    notification_host_exe_name(is_pre_build())
}

/// Distinct Windows `CurrentVersion\Run` registry value name so Pre never overwrites Release.
pub const fn autostart_registry_value_name(is_pre: bool) -> &'static str {
    if is_pre {
        PRE_AUTOSTART_VALUE_NAME
    } else {
        RELEASE_AUTOSTART_VALUE_NAME
    }
}

pub const fn current_autostart_registry_value_name() -> &'static str {
    autostart_registry_value_name(is_pre_build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn mutex_names_are_exact_and_distinct() {
        let release = singleton_mutex_name(false);
        let pre = singleton_mutex_name(true);
        assert_eq!(release, "Local\\TennoLedger.Desktop.Singleton.v1");
        assert_eq!(pre, "Local\\TennoLedger.Desktop.Pre.Singleton.v1");
        assert_ne!(release, pre);
    }

    #[test]
    fn window_title_lists_for_release_and_pre_are_disjoint() {
        let release: HashSet<&str> = main_window_titles(false).iter().copied().collect();
        let pre: HashSet<&str> = main_window_titles(true).iter().copied().collect();
        let legacy_v0120: HashSet<&str> = LEGACY_V0120_MAIN_WINDOW_TITLES.iter().copied().collect();
        assert!(release.contains(WINDOW_TITLE_BASE));
        assert!(release.contains("TennoLedger · 天诺手账 [验收]"));
        assert!(!release.contains(PRE_MAIN_WINDOW_TITLE));
        assert_eq!(pre.len(), 1);
        assert!(pre.contains(PRE_MAIN_WINDOW_TITLE));
        assert!(release.is_disjoint(&pre));
        assert!(
            legacy_v0120.is_disjoint(&pre),
            "Pre title must never match any legacy v0.1.20 Release window title"
        );
    }

    #[test]
    fn identifier_suffixing_is_idempotent_and_isolated() {
        assert_eq!(resolved_identifier(BASE_IDENTIFIER, false), "org.myframe.desktop");
        assert_eq!(resolved_identifier(BASE_IDENTIFIER, true), "org.myframe.desktop.pre");
        assert_eq!(
            resolved_identifier("org.myframe.desktop.pre", true),
            "org.myframe.desktop.pre"
        );
        assert!(!is_pre_identifier("org.myframe.desktop"));
        assert!(is_pre_identifier("org.myframe.desktop.pre"));
    }

    #[test]
    fn window_titles_and_tray_tooltips_suffix_pre_idempotently() {
        assert_eq!(window_title(WINDOW_TITLE_BASE, false), WINDOW_TITLE_BASE);
        assert_eq!(
            window_title(WINDOW_TITLE_BASE, true),
            "TennoLedger Preview · 天诺手账"
        );
        assert_eq!(
            window_title("TennoLedger Preview · 天诺手账", true),
            "TennoLedger Preview · 天诺手账"
        );
        assert!(!LEGACY_V0120_MAIN_WINDOW_TITLES.contains(&window_title(WINDOW_TITLE_BASE, true).as_str()));
        assert_eq!(tray_tooltip("TennoLedger", false), "TennoLedger");
        assert_eq!(tray_tooltip("TennoLedger", true), "TennoLedger [Pre]");
        assert_eq!(tray_tooltip("TennoLedger [Pre]", true), "TennoLedger [Pre]");

        assert!(is_chinese_lang_id(0x0804)); // zh-CN
        assert!(is_chinese_lang_id(0x0404)); // zh-TW
        assert!(is_chinese_lang_id(0x0C04)); // zh-HK
        assert!(!is_chinese_lang_id(0x0409)); // en-US
        assert!(!is_chinese_lang_id(0x0411)); // ja-JP
    }

    #[test]
    fn updater_and_incremental_recovery_disabled_in_pre() {
        let cfg = disabled_updater_config();
        assert_eq!(cfg["pubkey"], "");
        assert_eq!(cfg["endpoints"].as_array().unwrap().len(), 0);

        assert!(!should_disable_updater("org.myframe.desktop", false));
        assert!(should_disable_updater("org.myframe.desktop", true));
        assert!(should_disable_updater("org.myframe.desktop.pre", false));
        assert!(should_disable_updater("org.myframe.desktop.pre", true));

        assert!(!should_skip_incremental_recovery(false));
        assert!(should_skip_incremental_recovery(true));
    }

    #[test]
    fn cache_notifications_aumid_and_autostart_keys_are_separated() {
        let root = Path::new("C:\\Users\\Test\\AppData\\Local");
        let rel_cache = catalog_cache_dir(root, BASE_IDENTIFIER, false);
        let pre_cache = catalog_cache_dir(root, BASE_IDENTIFIER, true);
        assert_ne!(rel_cache, pre_cache);
        assert!(pre_cache.ends_with(Path::new("org.myframe.desktop.pre").join("catalog-cache")));

        let rel_notify = notifications_dir(root, BASE_IDENTIFIER, false);
        let pre_notify = notifications_dir(root, BASE_IDENTIFIER, true);
        assert_ne!(rel_notify, pre_notify);
        assert!(pre_notify.ends_with(Path::new("org.myframe.desktop.pre").join("notifications")));

        assert_ne!(notifications_user_subpath(false), notifications_user_subpath(true));
        assert_ne!(toast_aumid(false), toast_aumid(true));
        assert_eq!(toast_aumid(false), "org.myframe.desktop");
        assert_eq!(toast_aumid(true), "org.myframe.desktop.pre");

        assert_ne!(toast_app_name(false), toast_app_name(true));
        assert_ne!(notification_host_exe_name(false), notification_host_exe_name(true));

        assert_ne!(
            autostart_registry_value_name(false),
            autostart_registry_value_name(true)
        );
        assert_eq!(autostart_registry_value_name(false), "TennoLedger");
        assert_eq!(autostart_registry_value_name(true), "TennoLedgerPre");
    }
}
