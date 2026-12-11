use crate::domain::{self, Dataset};
use crate::account_scope::LEGACY;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::sync::Mutex;
pub struct Store {
    pub(crate) db: Connection,
    collection_cache: Mutex<HashMap<String, Option<crate::collection::Snapshot>>>,
}
fn checked_scope(scope:&str)->Result<(),String>{if scope==LEGACY||crate::account_scope::valid(scope){Ok(())}else{Err(crate::i18n_error::code("ACCOUNT_SCOPE_INVALID"))}}
fn set_active(db:&Connection,scope:&str)->Result<(),String>{checked_scope(scope)?;db.execute("INSERT INTO settings(key,value) VALUES('active_account_scope',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[scope]).map_err(|e|e.to_string())?;Ok(())}
fn bak_path_for(path: &std::path::Path) -> std::path::PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".bak");
    std::path::PathBuf::from(os)
}

const DEFAULT_BUSY_TIMEOUT_MS: u64 = 5000;

enum IntegrityFailure {
    Corrupt(String),
    TransientLock(String),
    Other(String),
}

impl IntegrityFailure {
    fn into_string(self) -> String {
        match self {
            Self::Corrupt(msg) | Self::TransientLock(msg) | Self::Other(msg) => msg,
        }
    }
}

fn classify_sqlite_error(err: rusqlite::Error) -> IntegrityFailure {
    match &err {
        rusqlite::Error::SqliteFailure(e, _)
            if matches!(
                e.code,
                rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
            ) =>
        {
            IntegrityFailure::TransientLock(err.to_string())
        }
        rusqlite::Error::SqliteFailure(e, _)
            if matches!(
                e.code,
                rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase
            ) =>
        {
            IntegrityFailure::Corrupt(err.to_string())
        }
        _ => IntegrityFailure::Other(err.to_string()),
    }
}

fn verify_sqlite_integrity(db: &Connection) -> Result<(), IntegrityFailure> {
    let result: String = db
        .query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))
        .map_err(classify_sqlite_error)?;
    if result.eq_ignore_ascii_case("ok") {
        Ok(())
    } else {
        Err(IntegrityFailure::Corrupt(format!(
            "sqlite integrity_check failed: {result}"
        )))
    }
}

fn open_and_verify(path: &std::path::Path, busy_timeout_ms: u64) -> Result<Connection, IntegrityFailure> {
    let conn = Connection::open(path).map_err(classify_sqlite_error)?;
    conn.execute_batch(&format!("PRAGMA busy_timeout={busy_timeout_ms};"))
        .map_err(classify_sqlite_error)?;
    verify_sqlite_integrity(&conn)?;
    Ok(conn)
}

fn open_with_integrity_fallback(path: &std::path::Path) -> Result<Connection, String> {
    let ts = chrono::Utc::now().format("%Y%m%dT%H%M%S").to_string();
    let mut corrupt_os = path.as_os_str().to_os_string();
    corrupt_os.push(format!(".corrupt.{ts}"));
    let corrupt_dest = std::path::PathBuf::from(corrupt_os);
    open_with_integrity_fallback_inner(path, DEFAULT_BUSY_TIMEOUT_MS, &corrupt_dest)
}

fn open_with_integrity_fallback_inner(
    path: &std::path::Path,
    busy_timeout_ms: u64,
    corrupt_dest: &std::path::Path,
) -> Result<Connection, String> {
    if path == std::path::Path::new(":memory:") {
        return Connection::open(path).map_err(|e| e.to_string());
    }
    match open_and_verify(path, busy_timeout_ms) {
        Ok(conn) => Ok(conn),
        Err(IntegrityFailure::TransientLock(err)) | Err(IntegrityFailure::Other(err)) => Err(err),
        Err(IntegrityFailure::Corrupt(primary_err)) => {
            let bak = bak_path_for(path);
            if bak.is_file() && open_and_verify(&bak, busy_timeout_ms).is_ok() {
                std::fs::rename(path, corrupt_dest)
                    .map_err(|e| format!("{primary_err}; failed to rename corrupt db: {e}"))?;
                let mut wal_os = path.as_os_str().to_os_string();
                wal_os.push("-wal");
                let _ = std::fs::remove_file(std::path::PathBuf::from(wal_os));
                let mut shm_os = path.as_os_str().to_os_string();
                shm_os.push("-shm");
                let _ = std::fs::remove_file(std::path::PathBuf::from(shm_os));
                std::fs::copy(&bak, path).map_err(|e| e.to_string())?;
                return open_and_verify(path, busy_timeout_ms)
                    .map_err(IntegrityFailure::into_string);
            }
            Err(primary_err)
        }
    }
}

fn sync_relational_indexes(db: &Connection, scope: &str, data: &Dataset) -> Result<(), String> {
    db.execute("DELETE FROM trade_entries WHERE scope=?1", [scope])
        .map_err(|e| e.to_string())?;
    {
        let mut stmt = db
            .prepare_cached(
                "INSERT OR REPLACE INTO trade_entries(scope,id,ts,item_id,name,side,quantity,platinum,partner,category) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            )
            .map_err(|e| e.to_string())?;
        for t in &data.trades {
            stmt.execute(params![
                scope,
                &t.id,
                &t.ts,
                &t.item_id,
                &t.name,
                &t.side,
                i64::from(t.quantity),
                t.platinum as i64,
                &t.partner,
                &t.category,
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    db.execute("DELETE FROM asset_points WHERE scope=?1", [scope])
        .map_err(|e| e.to_string())?;
    {
        let mut stmt = db
            .prepare_cached(
                "INSERT OR REPLACE INTO asset_points(scope,ts,plat,credits,endo,ducats,aya,vitus,relic_opened,trades,mr,percentage_completion) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            )
            .map_err(|e| e.to_string())?;
        for row in &data.general_data_points {
            let Some(ts) = row.get("ts").and_then(|v| v.as_str()) else {
                continue;
            };
            let opt_i64 = |k: &str| row.get(k).and_then(|v| v.as_u64()).map(|n| n as i64);
            let opt_f64 = |k: &str| row.get(k).and_then(|v| v.as_f64());
            stmt.execute(params![
                scope,
                ts,
                opt_i64("plat"),
                opt_i64("credits"),
                opt_i64("endo"),
                opt_i64("ducats"),
                opt_i64("aya"),
                opt_i64("vitus"),
                opt_i64("relicOpened"),
                opt_i64("trades"),
                opt_f64("mr"),
                opt_f64("percentageCompletion"),
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub(crate) fn write_data(db:&Connection,scope:&str,data:&Dataset)->Result<(),String>{
 let json=serde_json::to_string(data).map_err(|e|e.to_string())?;
 if scope==LEGACY{db.execute("INSERT INTO documents(id,payload) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",[json])}else{db.execute("INSERT INTO account_documents(scope,payload) VALUES(?1,?2) ON CONFLICT(scope) DO UPDATE SET payload=excluded.payload",params![scope,json])}.map_err(|e|e.to_string())?;
 sync_relational_indexes(db, scope, data)?;
 Ok(())
}
fn write_collection(db:&Connection,scope:&str,snapshot:Option<&crate::collection::Snapshot>)->Result<(),String>{
 if let Some(snapshot)=snapshot{
  if snapshot.account_scope.as_deref().unwrap_or(LEGACY)!=scope{return Err(crate::i18n_error::code("ACCOUNT_SCOPE_MISMATCH"));}
  let json=serde_json::to_string(snapshot).map_err(|e|e.to_string())?;
  if scope==LEGACY{db.execute("INSERT INTO collection(id,payload) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",[json])}else{db.execute("INSERT INTO account_collections(scope,payload) VALUES(?1,?2) ON CONFLICT(scope) DO UPDATE SET payload=excluded.payload",params![scope,json])}.map_err(|e|e.to_string())?;
 }else if scope==LEGACY{db.execute("DELETE FROM collection WHERE id=1",[]).map_err(|e|e.to_string())?;}else{db.execute("DELETE FROM account_collections WHERE scope=?1",[scope]).map_err(|e|e.to_string())?;}
 Ok(())
}
fn write_changes(db:&Connection,scope:&str,changes:&crate::inventory_changes::Changes)->Result<(),String>{changes.validate()?;let json=serde_json::to_string(changes).map_err(|e|e.to_string())?;db.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![format!("inventory_changes:{scope}"),json]).map_err(|e|e.to_string())?;Ok(())}
impl Store {
 pub fn inventory_changes_for(&self,scope:&str)->Result<crate::inventory_changes::Changes,String>{checked_scope(scope)?;let json:Option<String>=self.db.query_row("SELECT value FROM settings WHERE key=?1",[format!("inventory_changes:{scope}")],|r|r.get(0)).optional().map_err(|e|e.to_string())?;json.map(|v|serde_json::from_str(&v).map_err(|e|e.to_string())).unwrap_or_else(||Ok(Default::default()))}
 pub fn acknowledge_inventory_changes(&self,revision:u64,expected:&str)->Result<(),String>{self.require_expected_scope(Some(expected))?;let mut changes=self.inventory_changes_for(expected)?;changes.acknowledge(revision)?;write_changes(&self.db,expected,&changes)}
 // Caller keeps AppState's database lock through the following operation.
 pub fn require_expected_scope(&self,expected:Option<&str>)->Result<(),String>{
  if let Some(expected)=expected{checked_scope(expected)?;if self.active_scope()?!=expected{return Err(crate::i18n_error::code("ACCOUNT_SWITCHED"));}}Ok(())
 }
 pub fn with_expected_scope<T>(&self,expected:Option<&str>,action:impl FnOnce(&Self)->Result<T,String>)->Result<T,String>{self.require_expected_scope(expected)?;action(self)}
 pub fn backup_to(&self,path:&std::path::Path)->Result<(),String>{self.db.execute("VACUUM INTO ?1",[path.to_string_lossy().as_ref()]).map_err(|e|e.to_string())?;Ok(())}
 pub fn refresh_bak(&self, db_path: &std::path::Path) -> Result<(), String> {
  if db_path == std::path::Path::new(":memory:") {
   return Ok(());
  }
  let bak = bak_path_for(db_path);
  let tmp = db_path.with_extension(format!(
   "bak.{}.{}.tmp",
   std::process::id(),
   chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
  ));
  let _ = std::fs::remove_file(&tmp);
  let res = self.backup_to(&tmp).and_then(|()| {
   std::fs::rename(&tmp, &bak).map_err(|e| e.to_string())
  });
  if res.is_err() {
   let _ = std::fs::remove_file(&tmp);
  }
  res
 }
 #[allow(dead_code)]
 pub fn query_trades_indexed(
  &self,
  scope: &str,
  item_id: Option<&str>,
  limit: usize,
 ) -> Result<Vec<domain::Trade>, String> {
  checked_scope(scope)?;
  let cap = limit.clamp(1, 50_000) as i64;
  let mut out = Vec::new();
  if let Some(item) = item_id {
   let mut stmt = self.db.prepare(
    "SELECT id,ts,item_id,name,side,quantity,platinum,partner,category FROM trade_entries WHERE scope=?1 AND item_id=?2 ORDER BY ts DESC LIMIT ?3",
   ).map_err(|e| e.to_string())?;
   let rows = stmt.query_map(params![scope, item, cap], |r| {
    Ok(domain::Trade {
     id: r.get(0)?,
     ts: r.get(1)?,
     item_id: r.get(2)?,
     name: r.get(3)?,
     side: r.get(4)?,
     quantity: r.get::<_, i64>(5)? as u32,
     platinum: r.get::<_, i64>(6)? as u64,
     partner: r.get(7)?,
     category: r.get(8)?,
    })
   }).map_err(|e| e.to_string())?;
   for row in rows {
    out.push(row.map_err(|e| e.to_string())?);
   }
  } else {
   let mut stmt = self.db.prepare(
    "SELECT id,ts,item_id,name,side,quantity,platinum,partner,category FROM trade_entries WHERE scope=?1 ORDER BY ts DESC LIMIT ?2",
   ).map_err(|e| e.to_string())?;
   let rows = stmt.query_map(params![scope, cap], |r| {
    Ok(domain::Trade {
     id: r.get(0)?,
     ts: r.get(1)?,
     item_id: r.get(2)?,
     name: r.get(3)?,
     side: r.get(4)?,
     quantity: r.get::<_, i64>(5)? as u32,
     platinum: r.get::<_, i64>(6)? as u64,
     partner: r.get(7)?,
     category: r.get(8)?,
    })
   }).map_err(|e| e.to_string())?;
   for row in rows {
    out.push(row.map_err(|e| e.to_string())?);
   }
  }
  Ok(out)
 }
 #[allow(dead_code)]
 pub fn indexed_trade_summary(&self, scope: &str) -> Result<(u64, u64, usize), String> {
  checked_scope(scope)?;
  self.db.query_row(
   "SELECT COALESCE(SUM(CASE WHEN side='sale' THEN platinum ELSE 0 END),0), COALESCE(SUM(CASE WHEN side='purchase' THEN platinum ELSE 0 END),0), COUNT(*) FROM trade_entries WHERE scope=?1",
   [scope],
   |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64, r.get::<_, i64>(2)? as usize)),
  ).map_err(|e| e.to_string())
 }
 #[allow(dead_code)]
 pub fn query_asset_points_indexed(
  &self,
  scope: &str,
  since_ts: Option<&str>,
  limit: usize,
 ) -> Result<Vec<serde_json::Value>, String> {
  checked_scope(scope)?;
  let normalized_since = since_ts.map(|raw| {
   chrono::DateTime::parse_from_rfc3339(raw)
    .map(|dt| {
     dt.with_timezone(&chrono::Utc)
      .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
    })
    .unwrap_or_else(|_| raw.to_string())
  });
  let cap = limit.clamp(1, 50_000) as i64;
  let mut stmt = self.db.prepare(
   "SELECT ts,plat,credits,endo,ducats,aya,vitus,relic_opened,trades,mr,percentage_completion FROM asset_points WHERE scope=?1 AND (?2 IS NULL OR ts>=?2) ORDER BY ts ASC LIMIT ?3",
  ).map_err(|e| e.to_string())?;
  let rows = stmt.query_map(params![scope, normalized_since.as_deref(), cap], |r| {
   Ok(serde_json::json!({
    "ts": r.get::<_, String>(0)?,
    "plat": r.get::<_, Option<i64>>(1)?,
    "credits": r.get::<_, Option<i64>>(2)?,
    "endo": r.get::<_, Option<i64>>(3)?,
    "ducats": r.get::<_, Option<i64>>(4)?,
    "aya": r.get::<_, Option<i64>>(5)?,
    "vitus": r.get::<_, Option<i64>>(6)?,
    "relicOpened": r.get::<_, Option<i64>>(7)?,
    "trades": r.get::<_, Option<i64>>(8)?,
    "mr": r.get::<_, Option<f64>>(9)?,
    "percentageCompletion": r.get::<_, Option<f64>>(10)?,
   }))
  }).map_err(|e| e.to_string())?;
  let mut out = Vec::new();
  for row in rows {
   out.push(row.map_err(|e| e.to_string())?);
  }
  Ok(out)
 }
 pub fn active_scope(&self)->Result<String,String>{let scope:Option<String>=self.db.query_row("SELECT value FROM settings WHERE key='active_account_scope'",[],|r|r.get(0)).optional().map_err(|e|e.to_string())?;let scope=scope.unwrap_or_else(||LEGACY.into());checked_scope(&scope)?;Ok(scope)}
 fn snapshot_target(&self,snapshot:&crate::collection::Snapshot)->Result<String,String>{
  let target=snapshot.account_scope.as_deref().unwrap_or(LEGACY);checked_scope(target)?;
  if target==LEGACY&&self.active_scope()?!=LEGACY{return Err(crate::i18n_error::code("ACCOUNT_LEGACY_OVERWRITE_DENIED"));}Ok(target.into())
 }
 fn invalidate_collection_cache(&self, scope: Option<&str>) {
  if let Ok(mut cache) = self.collection_cache.lock() {
   if let Some(scope) = scope {
    cache.remove(scope);
   } else {
    cache.clear();
   }
  }
 }
 fn collection_profile_meta(&self, scope: &str) -> Result<(Option<String>, Option<String>), String> {
  checked_scope(scope)?;
  let row: Option<(Option<String>, Option<String>)> = if scope == LEGACY {
   self.db.query_row(
    "SELECT CASE WHEN json_type(payload, '$.playerProfile.name') = 'text' THEN json_extract(payload, '$.playerProfile.name') ELSE NULL END, CASE WHEN json_type(payload, '$.capturedAt') = 'text' THEN json_extract(payload, '$.capturedAt') ELSE NULL END FROM collection WHERE id=1",
    [],
    |r| Ok((r.get(0)?, r.get(1)?)),
   ).optional()
  } else {
   self.db.query_row(
    "SELECT CASE WHEN json_type(payload, '$.playerProfile.name') = 'text' THEN json_extract(payload, '$.playerProfile.name') ELSE NULL END, CASE WHEN json_type(payload, '$.capturedAt') = 'text' THEN json_extract(payload, '$.capturedAt') ELSE NULL END FROM account_collections WHERE scope=?1",
    [scope],
    |r| Ok((r.get(0)?, r.get(1)?)),
   ).optional()
  }.map_err(|e| e.to_string())?;
  Ok(row.unwrap_or((None, None)))
 }
 pub fn load_collection_for_scope(&self,scope:Option<&str>)->Result<Option<crate::collection::Snapshot>,String>{
  let scope=scope.unwrap_or(LEGACY);checked_scope(scope)?;
  if let Ok(cache) = self.collection_cache.lock() {
   if let Some(cached) = cache.get(scope) {
    return Ok(cached.clone());
   }
  }
  let json:Option<String>=if scope==LEGACY{self.db.query_row("SELECT payload FROM collection WHERE id=1",[],|r|r.get(0)).optional()}else{self.db.query_row("SELECT payload FROM account_collections WHERE scope=?1",[scope],|r|r.get(0)).optional()}.map_err(|e|e.to_string())?;
  let parsed = json.map(|json|crate::collection::parse(&json)).transpose()?;
  if let Ok(mut cache) = self.collection_cache.lock() {
   cache.insert(scope.to_owned(), parsed.clone());
  }
  Ok(parsed)
 }
 pub fn account_profiles(&self)->Result<Vec<crate::account_scope::Profile>,String>{
  let active=self.active_scope()?;let mut scopes=std::collections::BTreeSet::from([LEGACY.to_owned(),active.clone()]);
  let mut q=self.db.prepare("SELECT scope FROM account_documents UNION SELECT scope FROM account_collections UNION SELECT scope FROM arbitration_runs UNION SELECT scope FROM arbitration_node_notes UNION SELECT scope FROM trade_completion_receipts UNION SELECT scope FROM confirmed_game_events").map_err(|e|e.to_string())?;
  for scope in q.query_map([],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?{scopes.insert(scope.map_err(|e|e.to_string())?);}
  scopes.into_iter().map(|scope|{
   let (name, captured_at) = self.collection_profile_meta(&scope)?;
   Ok(crate::account_scope::Profile{active:scope==active,unassigned:scope==LEGACY,name,captured_at,account_scope:scope})
  }).collect()
 }
 pub fn select_account(&self,scope:&str)->Result<(),String>{
  checked_scope(scope)?;
  if !self.account_profiles()?.iter().any(|profile|profile.account_scope==scope){return Err(crate::i18n_error::code("ACCOUNT_PROFILE_NOT_FOUND"));}set_active(&self.db,scope)
 }
 pub fn load_collection(&self)->Result<Option<crate::collection::Snapshot>,String>{self.load_collection_for_scope(Some(&self.active_scope()?))}
 fn load_scope(&self,scope:&str)->Result<Dataset,String>{
  checked_scope(scope)?;
  let json:Option<String>=if scope==LEGACY{self.db.query_row("SELECT payload FROM documents WHERE id=1",[],|r|r.get(0)).optional()}else{self.db.query_row("SELECT payload FROM account_documents WHERE scope=?1",[scope],|r|r.get(0)).optional()}.map_err(|e|e.to_string())?;
  json.map(|json|domain::parse(&json)).transpose().map(|d|d.unwrap_or_default())
 }
 pub fn save_live_collection(&self,snapshot:&crate::collection::Snapshot)->Result<bool,String>{
  let scope=self.snapshot_target(snapshot)?;let mut data=self.load_scope(&scope)?;
  let appended=crate::app_preferences::read(&self.db)?.record_stats&&crate::asset_history::append(&mut data,snapshot)?;
  let tx=self.db.unchecked_transaction().map_err(|e|e.to_string())?;
  let mut changes=self.inventory_changes_for(&scope)?;let catalog=crate::collection::catalog_arc()?;changes.record(snapshot,&catalog)?;write_changes(&tx,&scope,&changes)?;
  write_collection(&tx,&scope,Some(snapshot))?;if appended{write_data(&tx,&scope,&data)?;}set_active(&tx,&scope)?;tx.commit().map_err(|e|e.to_string())?;self.invalidate_collection_cache(Some(&scope));Ok(appended)
 }
 pub fn save_collection(&self,snapshot:&crate::collection::Snapshot)->Result<(),String>{let scope=self.snapshot_target(snapshot)?;let tx=self.db.unchecked_transaction().map_err(|e|e.to_string())?;if self.load_collection_for_scope(Some(&scope))?.as_ref().is_none_or(|old|old.captured_at!=snapshot.captured_at||old.counts!=snapshot.counts||old.upgrade_counts_by_rank!=snapshot.upgrade_counts_by_rank){let mut changes=self.inventory_changes_for(&scope)?;changes.reset_baseline();write_changes(&tx,&scope,&changes)?;}write_collection(&tx,&scope,Some(snapshot))?;set_active(&tx,&scope)?;tx.commit().map_err(|e|e.to_string())?;self.invalidate_collection_cache(Some(&scope));Ok(())}
 pub fn auto_collect(&self)->Result<bool,String>{let value:Option<String>=self.db.query_row("SELECT value FROM settings WHERE key='auto_collect'",[],|r|r.get(0)).optional().map_err(|e|e.to_string())?;Ok(value.as_deref()!=Some("false"))}
 pub fn set_auto_collect(&self,enabled:bool)->Result<(),String>{self.db.execute("INSERT INTO settings(key,value) VALUES('auto_collect',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[if enabled{"true"}else{"false"}]).map_err(|e|e.to_string())?;Ok(())}
 pub fn open(path:&std::path::Path)->Result<Self,String>{
  let mut db=open_with_integrity_fallback(path)?;db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;").map_err(|e|e.to_string())?;
  let tx=db.transaction().map_err(|e|e.to_string())?;
  tx.execute_batch("CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS collection(id INTEGER PRIMARY KEY CHECK(id=1),payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS account_documents(scope TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS account_collections(scope TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS trade_entries(scope TEXT NOT NULL,id TEXT NOT NULL,ts TEXT NOT NULL,item_id TEXT NOT NULL,name TEXT NOT NULL,side TEXT NOT NULL,quantity INTEGER NOT NULL,platinum INTEGER NOT NULL,partner TEXT NOT NULL,category TEXT NOT NULL,PRIMARY KEY(scope,id)); CREATE INDEX IF NOT EXISTS idx_trade_entries_scope_ts ON trade_entries(scope,ts); CREATE INDEX IF NOT EXISTS idx_trade_entries_scope_item ON trade_entries(scope,item_id); CREATE TABLE IF NOT EXISTS asset_points(scope TEXT NOT NULL,ts TEXT NOT NULL,plat INTEGER,credits INTEGER,endo INTEGER,ducats INTEGER,aya INTEGER,vitus INTEGER,relic_opened INTEGER,trades INTEGER,mr REAL,percentage_completion REAL,PRIMARY KEY(scope,ts)); CREATE INDEX IF NOT EXISTS idx_asset_points_scope_ts ON asset_points(scope,ts);").map_err(|e|e.to_string())?;
  for table in ["documents","collection","settings","account_documents","account_collections","trade_entries","asset_points"]{
   let count:u32=tx.query_row("SELECT count(*) FROM sqlite_master WHERE name=?1 AND type='table'",[table],|r|r.get(0)).map_err(|e|e.to_string())?;
   if count!=1{return Err(crate::i18n_error::code("STORE_SCHEMA_INCOMPATIBLE"));}
  }
  for sql in ["SELECT id,payload FROM documents LIMIT 0","SELECT id,payload FROM collection LIMIT 0","SELECT key,value FROM settings LIMIT 0","SELECT scope,payload FROM account_documents LIMIT 0","SELECT scope,payload FROM account_collections LIMIT 0","SELECT scope,id,ts,item_id,name,side,quantity,platinum,partner,category FROM trade_entries LIMIT 0","SELECT scope,ts,plat,credits,endo,ducats,aya,vitus,relic_opened,trades,mr,percentage_completion FROM asset_points LIMIT 0"]{tx.prepare(sql).map_err(|_|crate::i18n_error::code("STORE_COLUMNS_INCOMPATIBLE"))?;}
  crate::arbitration_history::initialize(&tx)?;
  crate::trade_receipts::initialize(&tx)?;
  crate::game_events::initialize(&tx)?;
  let version:u32=tx.query_row("PRAGMA user_version",[],|r|r.get(0)).map_err(|e|e.to_string())?;
  if version<6{
   // Backfill relational index tables from existing JSON document payloads.
   if let Some(legacy_json)=tx.query_row("SELECT payload FROM documents WHERE id=1",[],|r|r.get::<_,String>(0)).optional().map_err(|e|e.to_string())?{
    if let Ok(parsed)=domain::parse(&legacy_json){
     sync_relational_indexes(&tx,LEGACY,&parsed)?;
    }
   }
   let scoped_rows:Vec<(String,String)>={
    let mut stmt=tx.prepare("SELECT scope,payload FROM account_documents").map_err(|e|e.to_string())?;
    let iter=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
    let mut list=Vec::new();
    for item in iter{list.push(item.map_err(|e|e.to_string())?);}
    list
   };
   for (scope,payload) in scoped_rows{
    if let Ok(parsed)=domain::parse(&payload){
     sync_relational_indexes(&tx,&scope,&parsed)?;
    }
   }
   tx.execute_batch("PRAGMA user_version=6;").map_err(|e|e.to_string())?;
  }
  tx.commit().map_err(|e|e.to_string())?;Ok(Self{db,collection_cache:Mutex::new(HashMap::new())})
 }
 pub fn load(&self)->Result<Dataset,String>{self.load_scope(&self.active_scope()?)}
 pub fn save(&self,data:&Dataset)->Result<(),String>{
  let scope=self.active_scope()?;
  let tx=self.db.unchecked_transaction().map_err(|e|e.to_string())?;
  write_data(&tx,&scope,data)?;
  tx.commit().map_err(|e|e.to_string())
 }
 pub fn export_backup(&self)->Result<String,String>{
  let (active, accounts) = self.collect_account_backups()?;
  let active_account = accounts
   .iter()
   .find(|account| account.account_scope == active)
   .ok_or_else(|| crate::i18n_error::code("BACKUP_ACTIVE_ACCOUNT_MISSING"))?;
  crate::backup::encode_accounts(
   active_account.data.clone(),
   active_account.collection.clone(),
   active,
   accounts,
  )
 }
 pub fn export_unified_backup(&self, app_data_dir: &std::path::Path) -> Result<String, String> {
  let (active, accounts) = self.collect_account_backups()?;
  let active_account = accounts
   .iter()
   .find(|account| account.account_scope == active)
   .ok_or_else(|| crate::i18n_error::code("BACKUP_ACTIVE_ACCOUNT_MISSING"))?;
  crate::backup::encode_unified(
   active_account.data.clone(),
   active_account.collection.clone(),
   active,
   accounts,
   app_data_dir,
  )
 }
 fn collect_account_backups(&self) -> Result<(String, Vec<crate::backup::AccountBackup>), String> {
  let active=self.active_scope()?;let mut scopes=std::collections::BTreeSet::from([LEGACY.to_owned(),active.clone()]);
  let mut q=self.db.prepare("SELECT scope FROM account_documents UNION SELECT scope FROM account_collections UNION SELECT scope FROM arbitration_runs UNION SELECT scope FROM arbitration_node_notes UNION SELECT scope FROM trade_completion_receipts UNION SELECT scope FROM confirmed_game_events").map_err(|e|e.to_string())?;
  for scope in q.query_map([],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?{scopes.insert(scope.map_err(|e|e.to_string())?);}
  let mut receipt_q=self.db.prepare("SELECT event,order_id,account,platform,status,error,updated_at FROM trade_completion_receipts WHERE scope=?1 ORDER BY updated_at ASC,event ASC,order_id ASC").map_err(|e|e.to_string())?;
  let mut event_q=self.db.prepare("SELECT id,kind,payload,captured_at FROM confirmed_game_events WHERE scope=?1 ORDER BY captured_at ASC,id ASC").map_err(|e|e.to_string())?;
  let mut accounts=vec![];
  for scope in scopes{
   let mut trade_receipts=vec![];
   for row in receipt_q.query_map([&scope],|r|Ok(crate::backup::TradeReceiptBackup{
    event:r.get(0)?,
    order_id:r.get(1)?,
    account:r.get(2)?,
    platform:r.get(3)?,
    status:r.get(4)?,
    error:r.get(5)?,
    updated_at:r.get(6)?,
   })).map_err(|e|e.to_string())?{
    trade_receipts.push(row.map_err(|e|e.to_string())?);
   }
   let mut confirmed_game_events=vec![];
   for row in event_q.query_map([&scope],|r|Ok(crate::backup::ConfirmedGameEventBackup{
    id:r.get(0)?,
    kind:r.get(1)?,
    payload:r.get(2)?,
    captured_at:r.get(3)?,
   })).map_err(|e|e.to_string())?{
    confirmed_game_events.push(row.map_err(|e|e.to_string())?);
   }
   accounts.push(crate::backup::AccountBackup{
    data:self.load_scope(&scope)?,
    collection:self.load_collection_for_scope(Some(&scope))?,
    inventory_changes:Some(self.inventory_changes_for(&scope)?),
    arbitration_runs:crate::arbitration_history::all(self,&scope)?,
    arbitration_node_notes:crate::arbitration_history::node_notes(self,&scope)?,
    trade_receipts,
    confirmed_game_events,
    account_scope:scope,
   });
  }
  Ok((active, accounts))
 }
 pub fn restore_backup(&mut self,b:&crate::backup::Backup)->Result<(),String>{
  let tx=self.db.transaction().map_err(|e|e.to_string())?;
  if let Some(accounts)=&b.accounts{
   tx.execute_batch(
    r#"DELETE FROM documents;
DELETE FROM collection;
DELETE FROM account_documents;
DELETE FROM account_collections;
DELETE FROM trade_entries;
DELETE FROM asset_points;
DELETE FROM arbitration_runs;
DELETE FROM arbitration_node_notes;
DELETE FROM corrupt_arbitration_runs;
DELETE FROM trade_completion_receipts;
DELETE FROM confirmed_game_events;
DELETE FROM settings WHERE key LIKE 'inventory\_changes:%' ESCAPE '\' OR key LIKE 'stats\_share\_tag:%' ESCAPE '\';"#
   ).map_err(|e|e.to_string())?;
   for account in accounts{
    checked_scope(&account.account_scope)?;
    write_data(&tx,&account.account_scope,&account.data)?;
    write_collection(&tx,&account.account_scope,account.collection.as_ref())?;
    for input in &account.arbitration_runs{let mut run=input.clone();if run.status=="recording"{run.status="interrupted".into();run.gap("从备份恢复的未完成记录");}crate::arbitration_history::validate(&run)?;tx.execute("INSERT INTO arbitration_runs(scope,id,started,status,node,payload) VALUES(?1,?2,?3,?4,?5,?6)",params![account.account_scope,run.id,run.start_utc.as_deref().unwrap_or(""),run.status,run.node_id,serde_json::to_string(&run).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;}
    for (node,note) in &account.arbitration_node_notes{tx.execute("INSERT INTO arbitration_node_notes(scope,node,note) VALUES(?1,?2,?3)",params![account.account_scope,node,note]).map_err(|e|e.to_string())?;}
    for receipt in &account.trade_receipts{
     tx.execute("INSERT OR REPLACE INTO trade_completion_receipts(scope,event,order_id,account,platform,status,error,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![account.account_scope,receipt.event,receipt.order_id,receipt.account,receipt.platform,receipt.status,receipt.error,receipt.updated_at]).map_err(|e|e.to_string())?;
    }
    for ev in &account.confirmed_game_events{
     tx.execute("INSERT OR REPLACE INTO confirmed_game_events(scope,id,kind,payload,captured_at) VALUES(?1,?2,?3,?4,?5)",params![account.account_scope,ev.id,ev.kind,ev.payload,ev.captured_at]).map_err(|e|e.to_string())?;
    }
    write_changes(&tx,&account.account_scope,&account.inventory_changes.clone().unwrap_or_default())?;
   }
   set_active(&tx,b.active_account_scope.as_deref().ok_or_else(|| crate::i18n_error::code("BACKUP_ACTIVE_ACCOUNT_MISSING"))?)?;
  }else{
   // A v1 export has no reliable ownership proof; keep it in the preserved legacy area.
   write_data(&tx,LEGACY,&b.data)?;let mut collection=b.collection.clone();if let Some(s)=&mut collection{s.account_scope=None;}write_collection(&tx,LEGACY,collection.as_ref())?;set_active(&tx,LEGACY)?;
  }
  tx.commit().map_err(|e|e.to_string())?;
  self.invalidate_collection_cache(None);
  Ok(())
 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upgrade_backup_preserves_collection_settings_and_stats() {
        let s=Store::open(std::path::Path::new(":memory:")).unwrap();
        s.set_auto_collect(false).unwrap();
        let snapshot=crate::collection::Snapshot{schema_version:1,captured_at:chrono::Utc::now().to_rfc3339(),source:"test".into(),complete:true,..Default::default()};
        s.save_collection(&snapshot).unwrap();
        let data=Dataset::default();s.save(&data).unwrap();
        let path=std::env::temp_dir().join(format!("myframe-update-backup-{}-{}.sqlite3",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        s.backup_to(&path).unwrap();
        let restored=Store::open(&path).unwrap();
        assert!(!restored.auto_collect().unwrap());
        assert_eq!(restored.load_collection().unwrap().unwrap().source,"test");
        assert!(restored.load().unwrap().trades.is_empty());
        assert!(s.backup_to(&path).is_err(),"must not overwrite an existing rollback backup");
        drop(restored);std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn automatic_collection_preference_persists() {
        let s=Store::open(std::path::Path::new(":memory:")).unwrap();
        assert!(s.auto_collect().unwrap());
        s.set_auto_collect(false).unwrap();assert!(!s.auto_collect().unwrap());
        s.set_auto_collect(true).unwrap();assert!(s.auto_collect().unwrap());
    }
    #[test]
    fn collection_does_not_replace_stats() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        let d = domain::parse(r#"{"generalDataPoints":[{"ts":"2026-01-01T00:00:00Z","plat":12}]}"#)
            .unwrap();
        s.save(&d).unwrap();
        let inventory = crate::collection::Snapshot {
            schema_version: 1,
            captured_at: "2026-10-23T00:00:00Z".into(),
            source: "test".into(),
            ..Default::default()
        };
        s.save_collection(&inventory).unwrap();
        assert_eq!(s.load().unwrap().general_data_points.len(), 1);
        assert_eq!(s.load_collection().unwrap().unwrap().source, "test");
        s.save(&domain::Dataset::default()).unwrap();
        assert!(s.load_collection().unwrap().is_some());
    }
    #[test]
    fn reopens_disk_database() {
        let path = std::env::temp_dir().join(format!(
            "myframe-storage-test-{}-{}.sqlite3",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        let d = domain::parse(r#"{"generalDataPoints":[],"trades":[{"id":"test","ts":"2026-01-01T00:00:00Z","itemId":"item","name":"test","side":"sale","quantity":1,"platinum":23}]}"#).unwrap();
        {
            let s = Store::open(&path).unwrap();
            s.save(&d).unwrap();
        }
        {
            let s = Store::open(&path).unwrap();
            let saved = s.load().unwrap();
            assert_eq!(domain::analyze(&saved).revenue, 23);
        }
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn persists() {
        let s = Store::open(std::path::Path::new(":memory:")).unwrap();
        let d = domain::parse(r#"{"generalDataPoints":[{"ts":"2026-01-01T00:00:00Z","plat":12}]}"#)
            .unwrap();
        s.save(&d).unwrap();
        assert_eq!(s.load().unwrap().general_data_points.len(), 1);
        assert!(s.load().unwrap().trades.is_empty());
    }
    fn scoped(name:&str,time:&str)->crate::collection::Snapshot{
        let mut snapshot=crate::collection::Snapshot{schema_version:1,captured_at:time.into(),source:"test".into(),complete:true,account_scope:crate::account_scope::from_value(&serde_json::json!({"AccountId":format!("synthetic-private-{name}")})).unwrap(),..Default::default()};
        snapshot.counts.insert("/Lotus/Test/Item".into(),if name=="A"{7}else{2});snapshot.favorites.insert(format!("/Lotus/Test/{name}"));snapshot
    }
    fn ledger(value:u32)->Dataset{domain::parse(&format!(r#"{{"generalDataPoints":[{{"ts":"2026-01-01T00:00:00Z","plat":{value}}}]}}"#)).unwrap()}
    fn balance(store:&Store)->u64{store.load().unwrap().general_data_points[0]["plat"].as_u64().unwrap()}
    #[test]
    fn account_snapshots_favorites_ledgers_and_unknown_are_isolated(){
        let store=Store::open(std::path::Path::new(":memory:")).unwrap();store.save(&ledger(1)).unwrap();
        let a=scoped("A","2026-01-02T00:00:00Z");let b=scoped("B","2026-01-01T00:00:00Z");
        store.save_collection(&a).unwrap();assert!(store.load().unwrap().general_data_points.is_empty());store.save(&ledger(10)).unwrap();
        store.save_collection(&b).unwrap();assert!(store.load().unwrap().general_data_points.is_empty());store.save(&ledger(20)).unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().favorites,b.favorites);
        let mut unknown=a.clone();unknown.account_scope=None;assert!(store.save_collection(&unknown).is_err());assert!(store.save_live_collection(&unknown).is_err());assert_eq!(balance(&store),20);
        store.select_account(a.account_scope.as_deref().unwrap()).unwrap();assert_eq!(balance(&store),10);assert_eq!(store.load_collection().unwrap().unwrap().favorites,a.favorites);
        store.select_account(LEGACY).unwrap();assert_eq!(balance(&store),1);assert!(store.load_collection().unwrap().is_none());
        assert!(store.select_account(&"acct-v1-".to_owned()).is_err());assert_eq!(store.active_scope().unwrap(),LEGACY);
    }
    #[test]
    fn all_accounts_backup_round_trip_keeps_legacy_and_selected_scope(){
        let source=Store::open(std::path::Path::new(":memory:")).unwrap();source.save(&ledger(1)).unwrap();
        let a=scoped("A","2026-01-02T00:00:00Z");let b=scoped("B","2026-01-01T00:00:00Z");
        source.save_collection(&a).unwrap();source.save(&ledger(10)).unwrap();source.save_collection(&b).unwrap();source.save(&ledger(20)).unwrap();
        let json=source.export_backup().unwrap();assert!(!json.contains("synthetic-private"));
        let backup=crate::backup::decode(&json).unwrap();assert_eq!(backup.schema_version,2);assert_eq!(backup.accounts.as_ref().unwrap().len(),3);
        let mut restored=Store::open(std::path::Path::new(":memory:")).unwrap();restored.restore_backup(&backup).unwrap();assert_eq!(restored.active_scope().unwrap(),b.account_scope.clone().unwrap());assert_eq!(balance(&restored),20);
        restored.select_account(a.account_scope.as_deref().unwrap()).unwrap();assert_eq!(balance(&restored),10);
        restored.select_account(LEGACY).unwrap();assert_eq!(balance(&restored),1);
        // Old backups go to legacy only and do not erase identified account archives.
        let old=crate::backup::decode(&crate::backup::encode(ledger(3),None).unwrap()).unwrap();restored.restore_backup(&old).unwrap();assert_eq!(balance(&restored),3);
        restored.select_account(a.account_scope.as_deref().unwrap()).unwrap();assert_eq!(balance(&restored),10);
    }
    #[test]
    fn failed_restore_is_atomic_and_keeps_active_account(){
        let mut store=Store::open(std::path::Path::new(":memory:")).unwrap();let a=scoped("A","2026-01-02T00:00:00Z");let b=scoped("B","2026-01-01T00:00:00Z");store.save_collection(&a).unwrap();store.save(&ledger(10)).unwrap();
        let mut backup=crate::backup::decode(&store.export_backup().unwrap()).unwrap();
        backup.accounts=Some(vec![crate::backup::AccountBackup{account_scope:a.account_scope.clone().unwrap(),data:ledger(999),inventory_changes:None,collection:Some(a.clone()),arbitration_runs:vec![],arbitration_node_notes:Default::default(),trade_receipts:vec![],confirmed_game_events:vec![]},crate::backup::AccountBackup{account_scope:b.account_scope.clone().unwrap(),data:ledger(888),inventory_changes:None,collection:Some(a.clone()),arbitration_runs:vec![],arbitration_node_notes:Default::default(),trade_receipts:vec![],confirmed_game_events:vec![]}]);
        assert!(store.restore_backup(&backup).is_err());assert_eq!(balance(&store),10);assert_eq!(store.active_scope().unwrap(),a.account_scope.unwrap());assert!(store.load_collection_for_scope(b.account_scope.as_deref()).unwrap().is_none());
    }
    #[test]
    fn v3_migration_and_restart_preserve_original_bytes_without_claiming_legacy(){
        let path=std::env::temp_dir().join(format!("myframe-account-migrate-{}-{}.sqlite3",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        let old=serde_json::to_string(&ledger(5)).unwrap();
        {let db=Connection::open(&path).unwrap();db.execute_batch("CREATE TABLE documents(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);PRAGMA user_version=3;").unwrap();db.execute("INSERT INTO documents VALUES(1,?1)",[&old]).unwrap();}
        let a=scoped("A","2026-01-02T00:00:00Z");
        {let store=Store::open(&path).unwrap();assert_eq!(store.active_scope().unwrap(),LEGACY);assert_eq!(balance(&store),5);let original:String=store.db.query_row("SELECT payload FROM documents WHERE id=1",[],|r|r.get(0)).unwrap();assert_eq!(original,old);store.save_collection(&a).unwrap();store.save(&ledger(10)).unwrap();}
        {let store=Store::open(&path).unwrap();assert_eq!(store.active_scope().unwrap(),a.account_scope.unwrap());assert_eq!(balance(&store),10);store.select_account(LEGACY).unwrap();assert_eq!(balance(&store),5);}
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn migration_failure_rolls_back_schema_and_preserves_legacy(){
        let path=std::env::temp_dir().join(format!("myframe-account-failure-{}-{}.sqlite3",std::process::id(),chrono::Utc::now().timestamp_nanos_opt().unwrap()));
        {let db=Connection::open(&path).unwrap();db.execute_batch("CREATE TABLE documents(id INTEGER PRIMARY KEY,payload TEXT NOT NULL);INSERT INTO documents VALUES(1,'original');CREATE VIEW account_documents AS SELECT 1 AS scope;PRAGMA user_version=3;").unwrap();}
        assert!(Store::open(&path).is_err());
        {let db=Connection::open(&path).unwrap();assert_eq!(db.query_row("SELECT payload FROM documents WHERE id=1",[],|r|r.get::<_,String>(0)).unwrap(),"original");assert_eq!(db.query_row("PRAGMA user_version",[],|r|r.get::<_,u32>(0)).unwrap(),3);assert_eq!(db.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='collection'",[],|r|r.get::<_,u32>(0)).unwrap(),0);}
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn failed_account_switch_rolls_back_snapshot_history_and_selection(){
        let store=Store::open(std::path::Path::new(":memory:")).unwrap();let a=scoped("A","2026-01-02T00:00:00Z");let mut b=scoped("B","2026-01-01T00:00:00Z");store.save_collection(&a).unwrap();store.save(&ledger(10)).unwrap();
        b.source="warframe-api-helper".into();b.player_profile=Some(crate::collection::PlayerProfile{platinum:Some(55),..Default::default()});
        store.db.execute_batch("CREATE TRIGGER reject_scope BEFORE INSERT ON settings WHEN NEW.key='active_account_scope' BEGIN SELECT RAISE(ABORT,'synthetic switch failure');END;").unwrap();
        assert!(store.save_live_collection(&b).is_err());assert_eq!(store.active_scope().unwrap(),a.account_scope.unwrap());assert_eq!(balance(&store),10);assert!(store.load_collection_for_scope(b.account_scope.as_deref()).unwrap().is_none());assert!(store.load_scope(b.account_scope.as_deref().unwrap()).unwrap().general_data_points.is_empty());
    }

    #[test]
    fn expected_scope_rejects_old_forms_before_any_read_modify_write_or_export(){
        let store=Store::open(std::path::Path::new(":memory:")).unwrap();let a=scoped("A","2026-01-02T00:00:00Z");let b=scoped("B","2026-01-01T00:00:00Z");store.save_collection(&a).unwrap();store.save(&ledger(10)).unwrap();store.save_collection(&b).unwrap();store.save(&ledger(20)).unwrap();
        let expected=a.account_scope.as_deref();let ran=std::cell::Cell::new(false);
        assert!(store.with_expected_scope(expected,|db|{ran.set(true);db.save(&ledger(999))}).is_err());assert!(!ran.get());
        assert!(store.with_expected_scope(expected,|db|crate::favorites::set(db,"/Lotus/Test/Favorite",true)).is_err());
        assert!(store.with_expected_scope(expected,|db|db.save_collection(&a)).is_err());
        assert!(store.with_expected_scope(expected,|db|db.export_backup()).is_err());
        assert_eq!(store.active_scope().unwrap(),b.account_scope.clone().unwrap());assert_eq!(balance(&store),20);assert_eq!(store.load_collection().unwrap().unwrap().favorites,b.favorites);
        assert!(store.require_expected_scope(Some(crate::account_scope::LEGACY)).is_err());assert!(store.require_expected_scope(None).is_ok());assert!(store.require_expected_scope(b.account_scope.as_deref()).is_ok());
        store.select_account(a.account_scope.as_deref().unwrap()).unwrap();assert_eq!(balance(&store),10);
    }

    #[test]fn inventory_changes_are_account_scoped_persisted_and_backed_up(){
        let store=Store::open(std::path::Path::new(":memory:")).unwrap();
        let make=|scope:&str,day:u32,count:u64|crate::collection::Snapshot{schema_version:1,account_scope:Some(scope.into()),captured_at:format!("2026-10-{day:02}T00:00:00Z"),source:"warframe-api-helper".into(),complete:true,counts:std::collections::BTreeMap::from([("/Lotus/Weapons/Syndicates/PerrinSequence/Pistols/PSDualCestra".into(),count)]),..Default::default()};
        let a="acct-v1-".to_owned()+&"a".repeat(64);let b="acct-v1-".to_owned()+&"b".repeat(64);
        store.save_live_collection(&make(&a,1,1)).unwrap();store.save_live_collection(&make(&a,2,4)).unwrap();let c=store.inventory_changes_for(&a).unwrap();assert_eq!(c.pending["/Lotus/Weapons/Syndicates/PerrinSequence/Pistols/PSDualCestra"].quantity,3);
        store.save_live_collection(&make(&b,1,100)).unwrap();assert!(store.inventory_changes_for(&b).unwrap().pending.is_empty());assert!(store.acknowledge_inventory_changes(c.revision,&a).is_err());
        let backup=crate::backup::decode(&store.export_backup().unwrap()).unwrap();let mut target=Store::open(std::path::Path::new(":memory:")).unwrap();target.restore_backup(&backup).unwrap();assert_eq!(target.inventory_changes_for(&a).unwrap().pending["/Lotus/Weapons/Syndicates/PerrinSequence/Pistols/PSDualCestra"].quantity,3);target.select_account(&a).unwrap();target.acknowledge_inventory_changes(c.revision,&a).unwrap();assert!(target.inventory_changes_for(&a).unwrap().pending.is_empty());
        // Explicit import establishes a fresh baseline and does not count its contents as acquisitions.
        store.save_collection(&make(&b,3,1000)).unwrap();store.save_live_collection(&make(&b,4,1001)).unwrap();assert!(store.inventory_changes_for(&b).unwrap().pending.is_empty());
    }

    #[test]
    fn account_profiles_uses_sqlite_json_extract_for_name_and_captured_at() {
        let store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let legacy = crate::collection::Snapshot {
            schema_version: 1,
            captured_at: "2026-01-01T00:00:00Z".into(),
            source: "test".into(),
            complete: true,
            ..Default::default()
        };
        store.save_collection(&legacy).unwrap();

        let mut a = scoped("A", "2026-01-02T00:00:00Z");
        a.player_profile = Some(crate::collection::PlayerProfile {
            name: Some("TennoAlpha".into()),
            ..Default::default()
        });
        store.save_collection(&a).unwrap();

        let b = scoped("B", "2026-01-03T00:00:00Z");
        store.save_collection(&b).unwrap();

        store.invalidate_collection_cache(None);
        let profiles = store.account_profiles().unwrap();
        assert!(
            store.collection_cache.lock().unwrap().is_empty(),
            "account_profiles should read metadata via SQLite json_extract without deserializing snapshots"
        );

        let p_legacy = profiles
            .iter()
            .find(|p| p.account_scope == LEGACY)
            .unwrap();
        assert!(p_legacy.unassigned);
        assert!(!p_legacy.active);
        assert_eq!(p_legacy.name, None);
        assert_eq!(
            p_legacy.captured_at.as_deref(),
            Some("2026-01-01T00:00:00Z")
        );

        let p_a = profiles
            .iter()
            .find(|p| p.account_scope == a.account_scope.as_deref().unwrap())
            .unwrap();
        assert!(!p_a.unassigned);
        assert!(!p_a.active);
        assert_eq!(p_a.name.as_deref(), Some("TennoAlpha"));
        assert_eq!(p_a.captured_at.as_deref(), Some("2026-01-02T00:00:00Z"));

        let p_b = profiles
            .iter()
            .find(|p| p.account_scope == b.account_scope.as_deref().unwrap())
            .unwrap();
        assert!(!p_b.unassigned);
        assert!(p_b.active);
        assert_eq!(p_b.name, None);
        assert_eq!(p_b.captured_at.as_deref(), Some("2026-01-03T00:00:00Z"));
    }

    #[test]
    fn load_collection_cache_hits_and_invalidates_on_save_and_restore() {
        let mut store = Store::open(std::path::Path::new(":memory:")).unwrap();
        let mut v1 = scoped("A", "2026-01-02T00:00:00Z");
        v1.credits = Some(100);
        let scope = v1.account_scope.clone().unwrap();
        store.save_collection(&v1).unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().credits, Some(100));

        // Direct out-of-band DB change must not be seen while cache entry is warm.
        let mut tampered = v1.clone();
        tampered.credits = Some(999);
        store
            .db
            .execute(
                "UPDATE account_collections SET payload=?1 WHERE scope=?2",
                params![serde_json::to_string(&tampered).unwrap(), &scope],
            )
            .unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().credits, Some(100));

        // save_collection must invalidate the cached entry.
        let mut v2 = v1.clone();
        v2.credits = Some(200);
        v2.captured_at = "2026-01-03T00:00:00Z".into();
        store.save_collection(&v2).unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().credits, Some(200));

        // restore_backup must clear the cache so restored snapshots are returned immediately.
        let backup = crate::backup::decode(&store.export_backup().unwrap()).unwrap();
        let mut v3 = v2.clone();
        v3.credits = Some(300);
        v3.captured_at = "2026-01-04T00:00:00Z".into();
        store.save_collection(&v3).unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().credits, Some(300));

        store.restore_backup(&backup).unwrap();
        assert_eq!(store.load_collection().unwrap().unwrap().credits, Some(200));
    }

    #[test]
    fn corrupt_database_automatically_falls_back_to_bak_and_relational_indexes_stay_synced() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-integrity-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("myframe.sqlite3");

        // Create healthy DB with trades + asset points and write .bak
        {
            let store = Store::open(&db_path).unwrap();
            let d = domain::parse(r#"{"generalDataPoints":[{"ts":"2026-01-01T00:00:00Z","plat":120,"credits":5000},{"ts":"2026-01-02T00:00:00Z","plat":240}],"trades":[{"id":"t1","ts":"2026-01-01T12:00:00Z","itemId":"item-a","name":"Item A","side":"sale","quantity":1,"platinum":50},{"id":"t2","ts":"2026-01-02T12:00:00Z","itemId":"item-b","name":"Item B","side":"purchase","quantity":2,"platinum":30}]}"#).unwrap();
            store.save(&d).unwrap();
            assert_eq!(store.indexed_trade_summary(LEGACY).unwrap(), (50, 30, 2));
            assert_eq!(store.query_trades_indexed(LEGACY, Some("item-a"), 10).unwrap().len(), 1);
            assert_eq!(store.query_asset_points_indexed(LEGACY, Some("2026-01-02T00:00:00Z"), 10).unwrap().len(), 1);
            store.refresh_bak(&db_path).unwrap();
            assert!(bak_path_for(&db_path).is_file());
        }

        // Corrupt the primary DB file on disk
        std::fs::write(&db_path, b"THIS IS CORRUPTED GARBAGE NOT A SQLITE DATABASE").unwrap();

        // Store::open must automatically recover from .bak and preserve relational indexes
        {
            let recovered = Store::open(&db_path).unwrap();
            assert_eq!(recovered.indexed_trade_summary(LEGACY).unwrap(), (50, 30, 2));
            assert_eq!(recovered.load().unwrap().general_data_points.len(), 2);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn busy_lock_returns_error_without_clobbering_wal_or_restoring_bak() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-busy-lock-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("myframe.sqlite3");

        {
            let store = Store::open(&db_path).unwrap();
            store.save(&ledger(10)).unwrap();
            store.refresh_bak(&db_path).unwrap();
            store.save(&ledger(99)).unwrap();
        }

        let locker = Connection::open(&db_path).unwrap();
        locker
            .execute_batch(
                "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO settings(key,value) VALUES('lock_probe','1') ON CONFLICT(key) DO UPDATE SET value='1';",
            )
            .unwrap();
        let mut wal_os = db_path.as_os_str().to_os_string();
        wal_os.push("-wal");
        let wal_path = std::path::PathBuf::from(wal_os);
        let wal_existed = wal_path.exists();

        let corrupt_dest = dir.join("myframe.sqlite3.corrupt.should-not-exist");
        let err = open_with_integrity_fallback_inner(&db_path, 50, &corrupt_dest).unwrap_err();
        assert!(
            err.to_lowercase().contains("locked") || err.to_lowercase().contains("busy"),
            "expected busy/locked error, got: {err}"
        );
        assert!(!corrupt_dest.exists());
        assert_eq!(wal_path.exists(), wal_existed);

        locker.execute_batch("ROLLBACK;").unwrap();
        drop(locker);

        let reopened = Store::open(&db_path).unwrap();
        assert_eq!(balance(&reopened), 99);
        drop(reopened);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn brief_exclusive_lock_succeeds_under_busy_timeout_without_bak_fallback() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-busy-wait-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("myframe.sqlite3");

        {
            let store = Store::open(&db_path).unwrap();
            store.save(&ledger(10)).unwrap();
            store.refresh_bak(&db_path).unwrap();
            store.save(&ledger(77)).unwrap();
        }

        let locker = Connection::open(&db_path).unwrap();
        locker
            .execute_batch(
                "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO settings(key,value) VALUES('lock_probe','1') ON CONFLICT(key) DO UPDATE SET value='1';",
            )
            .unwrap();
        let holder = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(120));
            let _ = locker.execute_batch("ROLLBACK;");
            drop(locker);
        });

        let reopened = Store::open(&db_path).unwrap();
        holder.join().unwrap();
        assert_eq!(balance(&reopened), 77);
        drop(reopened);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_recovery_aborts_if_rename_fails() {
        let dir = std::env::temp_dir().join(format!(
            "myframe-rename-fail-test-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("myframe.sqlite3");

        {
            let store = Store::open(&db_path).unwrap();
            store.save(&ledger(42)).unwrap();
            store.refresh_bak(&db_path).unwrap();
        }

        let corrupt_bytes = b"CORRUPT_PAYLOAD_MUST_REMAIN_INTACT";
        std::fs::write(&db_path, corrupt_bytes).unwrap();
        let blocking_dir = dir.join("blocking-corrupt-dest");
        std::fs::create_dir_all(&blocking_dir).unwrap();

        let err = open_with_integrity_fallback_inner(&db_path, 50, &blocking_dir).unwrap_err();
        assert!(err.contains("failed to rename corrupt db"), "unexpected err: {err}");
        assert_eq!(std::fs::read(&db_path).unwrap(), corrupt_bytes);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_backup_roundtrips_receipts_and_events_and_purges_stale_accounts() {
        let source = Store::open(std::path::Path::new(":memory:")).unwrap();
        let a = scoped("A", "2026-01-02T00:00:00Z");
        let b = scoped("B", "2026-01-03T00:00:00Z");
        let stale = scoped("STALE", "2026-01-01T00:00:00Z");
        let scope_a = a.account_scope.clone().unwrap();
        let scope_b = b.account_scope.clone().unwrap();
        let scope_stale = stale.account_scope.clone().unwrap();

        source.save_collection(&a).unwrap();
        source.save(&ledger(100)).unwrap();
        source
            .db
            .execute(
                "INSERT INTO trade_completion_receipts(scope,event,order_id,account,platform,status,error,updated_at) VALUES(?1,'ev-1','ord-1','tennoA','pc','accepted',NULL,'2026-01-02T01:00:00Z')",
                params![scope_a],
            )
            .unwrap();
        source
            .db
            .execute(
                "INSERT INTO confirmed_game_events(scope,id,kind,payload,captured_at) VALUES(?1,'ce-1','trade','{\"plat\":25}','2026-01-02T02:00:00Z')",
                params![scope_a],
            )
            .unwrap();
        // Scope with ONLY a receipt / event row (no document/collection row yet) must still be discovered.
        source
            .db
            .execute(
                "INSERT INTO trade_completion_receipts(scope,event,order_id,account,platform,status,error,updated_at) VALUES(?1,'ev-b','ord-b','tennoB','pc','uncertain','timeout','2026-01-03T01:00:00Z')",
                params![scope_b],
            )
            .unwrap();
        source
            .db
            .execute(
                "INSERT INTO confirmed_game_events(scope,id,kind,payload,captured_at) VALUES(?1,'ce-b','relic','{\"era\":\"Lith\"}','2026-01-03T02:00:00Z')",
                params![scope_b],
            )
            .unwrap();

        let profiles = source.account_profiles().unwrap();
        assert!(profiles.iter().any(|p| p.account_scope == scope_a));
        assert!(profiles.iter().any(|p| p.account_scope == scope_b));

        let encoded = source.export_backup().unwrap();
        let decoded = crate::backup::decode(&encoded).unwrap();

        let mut target = Store::open(std::path::Path::new(":memory:")).unwrap();
        // Pre-populate stale data across LEGACY and another scope across all account-scoped tables.
        target.save(&ledger(555)).unwrap();
        target
            .save_collection(&crate::collection::Snapshot {
                schema_version: 1,
                captured_at: "2026-01-01T00:00:00Z".into(),
                source: "legacy".into(),
                complete: true,
                ..Default::default()
            })
            .unwrap();
        target.save_collection(&stale).unwrap();
        target.save(&ledger(777)).unwrap();
        target
            .db
            .execute(
                "INSERT INTO arbitration_runs(scope,id,started,status,node,payload) VALUES(?1,'run-stale','2026-01-01T00:00:00Z','stopped','SolNode1','{}')",
                params![scope_stale],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT INTO arbitration_node_notes(scope,node,note) VALUES(?1,'SolNode1','stale note')",
                params![scope_stale],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT INTO trade_completion_receipts(scope,event,order_id,account,platform,status,error,updated_at) VALUES(?1,'ev-stale','ord-stale','tennoS','pc','rejected',NULL,'2026-01-01T00:00:00Z')",
                params![scope_stale],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT INTO confirmed_game_events(scope,id,kind,payload,captured_at) VALUES(?1,'ce-stale','trade','{}','2026-01-01T00:00:00Z')",
                params![scope_stale],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT INTO corrupt_arbitration_runs(scope,id,quarantined_at,payload) VALUES(?1,'corrupt-stale','2026-01-01T00:00:00Z','{}')",
                params![scope_stale],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES(?1,'{}')",
                params![format!("inventory_changes:{scope_stale}")],
            )
            .unwrap();
        target
            .db
            .execute(
                "INSERT OR REPLACE INTO settings(key,value) VALUES(?1,'stale-tag')",
                params![format!("stats_share_tag:{scope_stale}")],
            )
            .unwrap();
        target.set_auto_collect(false).unwrap();

        target.restore_backup(&decoded).unwrap();

        // Unrelated non-account setting survives, while stale scope is wiped from every table.
        assert!(!target.auto_collect().unwrap());
        let stale_profiles = target.account_profiles().unwrap();
        assert!(!stale_profiles.iter().any(|p| p.account_scope == scope_stale));
        for sql in [
            "SELECT COUNT(*) FROM account_documents WHERE scope=?1",
            "SELECT COUNT(*) FROM account_collections WHERE scope=?1",
            "SELECT COUNT(*) FROM trade_entries WHERE scope=?1",
            "SELECT COUNT(*) FROM asset_points WHERE scope=?1",
            "SELECT COUNT(*) FROM arbitration_runs WHERE scope=?1",
            "SELECT COUNT(*) FROM arbitration_node_notes WHERE scope=?1",
            "SELECT COUNT(*) FROM trade_completion_receipts WHERE scope=?1",
            "SELECT COUNT(*) FROM confirmed_game_events WHERE scope=?1",
        ] {
            let count: i64 = target.db.query_row(sql, params![scope_stale], |r| r.get(0)).unwrap();
            assert_eq!(count, 0, "stale rows survived query {sql}");
        }
        let stale_changes_count: i64 = target
            .db
            .query_row(
                "SELECT COUNT(*) FROM settings WHERE key=?1",
                params![format!("inventory_changes:{scope_stale}")],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stale_changes_count, 0);

        // Restored receipts and confirmed events match source across both scopes.
        let status_a: String = target
            .db
            .query_row(
                "SELECT status FROM trade_completion_receipts WHERE scope=?1 AND event='ev-1'",
                params![scope_a],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status_a, "accepted");
        let kind_b: String = target
            .db
            .query_row(
                "SELECT kind FROM confirmed_game_events WHERE scope=?1 AND id='ce-b'",
                params![scope_b],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kind_b, "relic");
        let corrupt_stale: i64 = target
            .db
            .query_row("SELECT COUNT(*) FROM corrupt_arbitration_runs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(corrupt_stale, 0);
        let share_stale: i64 = target
            .db
            .query_row(
                "SELECT COUNT(*) FROM settings WHERE key LIKE 'stats\\_%' ESCAPE '\\'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(share_stale, 0);
    }

}
