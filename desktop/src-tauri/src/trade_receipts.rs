use crate::AppState;
use rusqlite::OptionalExtension;
use serde::Serialize;
use tauri::Manager;
#[derive(Serialize)]
pub struct Receipt {
    pub acquired: bool,
    pub status: String,
}
fn key(event: &str, order: &str, account: &str, platform: &str) -> Result<(), String> {
    if event.is_empty()
        || event.len() > 180
        || order.is_empty()
        || order.len() > 100
        || account.is_empty()
        || account.len() > 150
        || [event, order, account]
            .iter()
            .any(|s| s.chars().any(char::is_control))
        || !matches!(platform, "pc" | "ps4" | "xbox" | "switch" | "mobile")
    {
        return Err(crate::i18n_error::code("TRADE_RECEIPT_ID_INVALID"));
    }
    Ok(())
}
pub(crate) fn initialize(db: &rusqlite::Connection) -> Result<(), String> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS trade_completion_receipts(scope TEXT NOT NULL,event TEXT NOT NULL,order_id TEXT NOT NULL,account TEXT NOT NULL,platform TEXT NOT NULL,status TEXT NOT NULL,error TEXT,updated_at TEXT NOT NULL,PRIMARY KEY(scope,event,order_id,account,platform));").map_err(|e|e.to_string())
}
fn reserve(
    db: &rusqlite::Connection,
    scope: &str,
    event: &str,
    order: &str,
    account: &str,
    platform: &str,
) -> Result<Receipt, String> {
    key(event, order, account, platform)?;
    let now = chrono::Utc::now().to_rfc3339();
    let added = db
        .execute(
            "INSERT OR IGNORE INTO trade_completion_receipts(scope,event,order_id,account,platform,status,updated_at)VALUES(?1,?2,?3,?4,?5,'inflight',?6)",
            rusqlite::params![scope, event, order, account, platform, now],
        )
        .map_err(|e| e.to_string())?;
    let reclaimed = if added == 0 {
        db.execute(
            "UPDATE trade_completion_receipts SET status='inflight',error=NULL,updated_at=?6 WHERE scope=?1 AND event=?2 AND order_id=?3 AND account=?4 AND platform=?5 AND status='rejected'",
            rusqlite::params![scope, event, order, account, platform, now],
        )
        .map_err(|e| e.to_string())?
    } else {
        0
    };
    let status: String = db
        .query_row(
            "SELECT status FROM trade_completion_receipts WHERE scope=?1 AND event=?2 AND order_id=?3 AND account=?4 AND platform=?5",
            rusqlite::params![scope, event, order, account, platform],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(Receipt {
        acquired: added == 1 || reclaimed == 1,
        status,
    })
}
fn record_result(
    db: &rusqlite::Connection,
    scope: &str,
    event: &str,
    order: &str,
    account: &str,
    platform: &str,
    outcome: &str,
    error: Option<String>,
) -> Result<(), String> {
    key(event, order, account, platform)?;
    if !matches!(outcome, "accepted" | "uncertain" | "rejected") {
        return Err(crate::i18n_error::code("TRADE_RECEIPT_STATUS_INVALID"));
    }
    let sanitized_error = error.map(|s| {
        s.chars()
            .filter(|c| !c.is_control())
            .take(500)
            .collect::<String>()
    });
    let updated = db
        .execute(
            "UPDATE trade_completion_receipts SET status=?6,error=?7,updated_at=?8 WHERE scope=?1 AND event=?2 AND order_id=?3 AND account=?4 AND platform=?5 AND status='inflight'",
            rusqlite::params![
                scope,
                event,
                order,
                account,
                platform,
                outcome,
                sanitized_error,
                chrono::Utc::now().to_rfc3339()
            ],
        )
        .map_err(|e| e.to_string())?;
    if updated != 1 {
        return Err(crate::i18n_error::code("TRADE_RECEIPT_INTENT_MISSING"));
    }
    Ok(())
}
fn status(
    db: &rusqlite::Connection,
    scope: &str,
    event: &str,
    order: &str,
    account: &str,
    platform: &str,
) -> Result<Option<String>, String> {
    key(event, order, account, platform)?;
    db.query_row("SELECT status FROM trade_completion_receipts WHERE scope=?1 AND event=?2 AND order_id=?3 AND account=?4 AND platform=?5",rusqlite::params![scope,event,order,account,platform],|r|r.get(0)).optional().map_err(|e|e.to_string())
}
#[tauri::command]
pub async fn trade_completion_status(
    event_id: String,
    order_id: String,
    market_account: String,
    platform: String,
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        status(
            &db.db,
            &expected_scope,
            &event_id,
            &order_id,
            &market_account,
            &platform,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("TRADE_RECEIPT_TASK_FAILED"))?
}
#[tauri::command]
pub async fn trade_completion_intent(
    event_id: String,
    order_id: String,
    market_account: String,
    platform: String,
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<Receipt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        reserve(
            &db.db,
            &expected_scope,
            &event_id,
            &order_id,
            &market_account,
            &platform,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("TRADE_RECEIPT_TASK_FAILED"))?
}
#[tauri::command]
pub async fn trade_completion_result(
    event_id: String,
    order_id: String,
    market_account: String,
    platform: String,
    expected_scope: String,
    outcome: String,
    error: Option<String>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    key(&event_id, &order_id, &market_account, &platform)?;
    if !matches!(outcome.as_str(), "accepted" | "uncertain" | "rejected") {
        return Err(crate::i18n_error::code("TRADE_RECEIPT_STATUS_INVALID"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        record_result(
            &db.db,
            &expected_scope,
            &event_id,
            &order_id,
            &market_account,
            &platform,
            &outcome,
            error,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("TRADE_RECEIPT_TASK_FAILED"))?
}
fn reset_uncertain(
    db: &rusqlite::Connection,
    scope: &str,
    event: &str,
    order: &str,
    account: &str,
    platform: &str,
) -> Result<bool, String> {
    key(event, order, account, platform)?;
    let deleted = db
        .execute(
            "DELETE FROM trade_completion_receipts WHERE scope=?1 AND event=?2 AND order_id=?3 AND account=?4 AND platform=?5 AND status IN ('inflight','uncertain')",
            rusqlite::params![scope, event, order, account, platform],
        )
        .map_err(|e| e.to_string())?;
    Ok(deleted > 0)
}
#[tauri::command]
pub async fn trade_completion_reset(
    event_id: String,
    order_id: String,
    market_account: String,
    platform: String,
    expected_scope: String,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let db = state.0.lock().map_err(|_| crate::i18n_error::code("DB_LOCK_FAILED"))?;
        db.require_expected_scope(Some(&expected_scope))?;
        reset_uncertain(
            &db.db,
            &expected_scope,
            &event_id,
            &order_id,
            &market_account,
            &platform,
        )
    })
    .await
    .map_err(|_| crate::i18n_error::code("TRADE_RECEIPT_TASK_FAILED"))?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn an_intent_is_reserved_once_and_each_scope_is_separate() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        initialize(&db).unwrap();
        assert!(status(&db, "a", "game-1", "order", "account", "pc")
            .unwrap()
            .is_none());
        assert!(
            reserve(&db, "a", "game-1", "order", "account", "pc")
                .unwrap()
                .acquired
        );
        assert_eq!(
            status(&db, "a", "game-1", "order", "account", "pc")
                .unwrap()
                .as_deref(),
            Some("inflight")
        );
        let duplicate = reserve(&db, "a", "game-1", "order", "account", "pc").unwrap();
        assert!(!duplicate.acquired);
        assert_eq!(duplicate.status, "inflight");
        assert!(
            reserve(&db, "b", "game-1", "order", "account", "pc")
                .unwrap()
                .acquired
        );
        assert!(
            reserve(&db, "a", "game-1", "order", "other", "pc")
                .unwrap()
                .acquired
        );
        assert!(key("", "order", "account", "pc").is_err());
    }
    #[test]
    fn pending_receipt_survives_connection_restart_without_retry() {
        let path = std::env::temp_dir().join(format!(
            "myframe-trade-receipt-{}-{}.sqlite3",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        {
            let db = rusqlite::Connection::open(&path).unwrap();
            initialize(&db).unwrap();
            assert!(
                reserve(&db, "scope", "game-1", "order", "account", "pc")
                    .unwrap()
                    .acquired
            );
        }
        let db = rusqlite::Connection::open(&path).unwrap();
        initialize(&db).unwrap();
        let restored = reserve(&db, "scope", "game-1", "order", "account", "pc").unwrap();
        assert!(!restored.acquired);
        assert_eq!(restored.status, "inflight");
        drop(db);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejected_receipt_can_be_reclaimed_while_uncertain_and_accepted_stay_locked() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        initialize(&db).unwrap();

        assert!(
            reserve(&db, "a", "game-1", "order-1", "account", "pc")
                .unwrap()
                .acquired
        );
        record_result(
            &db,
            "a",
            "game-1",
            "order-1",
            "account",
            "pc",
            "rejected",
            Some("HTTP 422 invalid field".into()),
        )
        .unwrap();
        assert_eq!(
            status(&db, "a", "game-1", "order-1", "account", "pc")
                .unwrap()
                .as_deref(),
            Some("rejected")
        );
        // Second result transition while not inflight fails.
        assert_eq!(
            record_result(&db, "a", "game-1", "order-1", "account", "pc", "accepted", None)
                .unwrap_err(),
            "ERR::TRADE_RECEIPT_INTENT_MISSING"
        );
        assert_eq!(
            record_result(&db, "a", "game-1", "order-1", "account", "pc", "bogus", None)
                .unwrap_err(),
            "ERR::TRADE_RECEIPT_STATUS_INVALID"
        );

        // Reclaiming a rejected receipt succeeds and clears prior error.
        let reclaimed = reserve(&db, "a", "game-1", "order-1", "account", "pc").unwrap();
        assert!(reclaimed.acquired);
        assert_eq!(reclaimed.status, "inflight");
        let cleared_err: Option<String> = db
            .query_row(
                "SELECT error FROM trade_completion_receipts WHERE scope='a' AND event='game-1' AND order_id='order-1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(cleared_err.is_none());

        // Accepted receipt stays locked permanently.
        record_result(&db, "a", "game-1", "order-1", "account", "pc", "accepted", None).unwrap();
        let after_accept = reserve(&db, "a", "game-1", "order-1", "account", "pc").unwrap();
        assert!(!after_accept.acquired);
        assert_eq!(after_accept.status, "accepted");

        // Uncertain receipt also stays locked until explicitly reset after manual review.
        assert!(
            reserve(&db, "a", "game-1", "order-2", "account", "pc")
                .unwrap()
                .acquired
        );
        record_result(
            &db,
            "a",
            "game-1",
            "order-2",
            "account",
            "pc",
            "uncertain",
            Some("timeout".into()),
        )
        .unwrap();
        let after_uncertain = reserve(&db, "a", "game-1", "order-2", "account", "pc").unwrap();
        assert!(!after_uncertain.acquired);
        assert_eq!(after_uncertain.status, "uncertain");

        // Explicit reset unlocks uncertain/inflight receipts without ever unlocking accepted receipts.
        assert!(!reset_uncertain(&db, "a", "game-1", "order-1", "account", "pc").unwrap());
        assert!(reset_uncertain(&db, "a", "game-1", "order-2", "account", "pc").unwrap());
        assert!(
            reserve(&db, "a", "game-1", "order-2", "account", "pc")
                .unwrap()
                .acquired
        );
    }
}
