export type CollectorScanDiagnostic={
 code:string;
 status:string;
 hint:string;
};

type LocalizedPair=[string,string];

const SCAN_CODE_TABLE:Record<string,{status:LocalizedPair;hint:LocalizedPair}>={
 'helper-fetching':{
  status:['正在读取游戏数据…','Loading game data…'],
  hint:['正在从运行中的 Warframe 同步最新库存，当前保留上次确认的数据。','Syncing latest inventory from running Warframe; last confirmed data remains visible.'],
 },
 'game-not-running':{
  status:['等待启动 Warframe','Waiting for Warframe'],
  hint:['请启动 Warframe 并登录账号，应用会自动检测并同步。','Start Warframe and sign in; the app will detect and sync automatically.'],
 },
 'helper-session-unavailable':{
  status:['等待游戏登录','Waiting for game login'],
  hint:['请确认已在游戏内完成登录并进入飞船，随后可点击立即同步。','Sign in to Warframe and enter your Orbiter, then click Sync now.'],
 },
 'helper-network-failed':{
  status:['连接失败，保留上次数据','Connection failed; last data retained'],
  hint:['无法连接 Warframe 数据接口，请检查网络或系统代理设置后重试。','Could not reach Warframe data endpoint; check network or system proxy and retry.'],
 },
 'helper-auth-failed':{
  status:['游戏会话已失效，请重新登录','Game session expired; sign in again'],
  hint:['当前游戏登录凭证已过期或失效，请在游戏内重新打开仓库或重新登录。','In-game session expired; open your inventory in Warframe or sign in again.'],
 },
 'helper-missing':{
  status:['采集组件缺失','Collector component missing'],
  hint:['未找到内置采集辅助组件，将尝试兼容模式读取或检查安装包完整性。','Bundled helper executable is missing; using compatibility mode or check installation integrity.'],
 },
 'helper-invalid-inventory':{
  status:['数据校验失败','Data validation failed'],
  hint:['返回的游戏库存结构未通过校验，当前保留上次确认数据，可重试同步。','Returned inventory data failed validation; last confirmed data is retained, retry sync.'],
 },
 'helper-current':{
  status:['游戏数据已同步','Game data synced'],
  hint:['最近一次游戏数据读取成功。','The latest game data was read successfully.'],
 },
 'access-denied':{
  status:['权限不足，无法读取游戏进程','Access denied reading game process'],
  hint:['系统拒绝访问 Warframe 进程，请确认游戏与本应用运行在同一用户权限下。','OS denied access to the Warframe process; ensure the game and app run under the same user privilege.'],
 },
 'helper-timeout':{
  status:['读取游戏数据超时','Game data read timed out'],
  hint:['采集等待超时，保留上次数据；请确认游戏响应正常并点击立即同步重试。','Data collection timed out; last data retained. Ensure the game is responsive and click Sync now.'],
 },
 'helper-start-failed':{
  status:['采集组件启动失败','Collector component failed to start'],
  hint:['无法启动本地采集辅助进程，请检查安全软件拦截或点击立即同步重试。','Could not start the local collector helper; check security software or click Sync now to retry.'],
 },
 'helper-integrity-error':{
  status:['采集组件完整性校验未通过','Collector component integrity check failed'],
  hint:['采集辅助文件损坏或哈希不匹配，请重新安装或更新应用，或点击立即同步尝试兼容读取。','Collector helper failed SHA-256 verification; reinstall or update the app, or click Sync now.'],
 },
 'helper-account-mismatch':{
  status:['游戏账号身份不匹配','Game account identity mismatch'],
  hint:['返回的库存账号与当前会话不一致，已拦截跨账号写入；请确认游戏登录状态后重试。','Returned inventory account did not match the active session; verify in-game login and retry.'],
 },
 'helper-failed':{
  status:['游戏数据采集异常退出','Game data collection failed'],
  hint:['采集进程返回未预期错误，当前保留上次数据，可点击立即同步重试。','Collector helper exited unexpectedly; last data retained, click Sync now to retry.'],
 },
 'helper-cancelled':{
  status:['同步已取消','Sync cancelled'],
  hint:['上一轮同步因账号切换或停止采集被中断，可点击立即同步重新读取。','Previous sync was interrupted by account switch or stop; click Sync now to read again.'],
 },
 'history-save-failed':{
  status:['本地库存保存失败','Failed to save inventory locally'],
  hint:['采集成功但写入本地数据库失败，请检查磁盘空间与目录权限后重试。','Data was read but could not be saved to local storage; check disk space and permissions.'],
 },
 'stopped':{
  status:['自动同步已暂停','Automatic sync paused'],
  hint:['自动采集已关闭，可点击立即同步或开启自动同步以更新数据。','Automatic collection is stopped; click Sync now or enable automatic sync.'],
 },
 'safe-mode-ocr-only':{
  status:['安全模式（仅画面识别）','Safe mode (OCR only)'],
  hint:['当前已启用库存安全模式，已暂停自动读取游戏内存库存；仅保留画面识别功能。','Inventory safe mode is active; live memory inventory reads are paused and only OCR screen recognition is enabled.'],
 },
 'memory-scan-consent-required':{
  status:['需要允许只读内存扫描回退','Read-only memory scan fallback required'],
  hint:['外部采集助手未匹配到新版本游戏会话；请在设置中开启「允许会话失效时回退只读内存扫描」后重试。','External helper could not match the updated game session; enable "Allow read-only memory-scan fallback" in Settings and retry.'],
 },
 'waiting-data':{
  status:['等待游戏数据','Waiting for game data'],
  hint:['等待读取 Warframe 账户数据，请启动游戏或点击立即同步。','Waiting to read Warframe account data; start the game or click Sync now.'],
 },
};

const INVALID_INVENTORY_HINTS:Record<string,LocalizedPair>={
 'login-changed-during-read':['采集期间登录信息发生变化，请点击立即同步重新读取。','Login information changed during collection; click Sync now to retry.'],
 'identity-selection-blocked':['采集结果无法确认归属当前账号，请切换到对应账号或登录游戏。','Collected data could not be bound to the selected account; switch account or sign in to Warframe.'],
 'identity-invalid':['采集结果的账号身份校验未通过，请重新登录游戏后重试。','Collected account identity failed validation; sign in to Warframe again and retry.'],
 'acquisition-incomplete':['采集结果缺少必要库存分类，已保留上次完整快照。','Collected inventory is missing required categories; previous complete snapshot was retained.'],
 'acquisition-older':['采集结果早于已保存数据，已保留较新的本地快照。','Collected inventory is older than saved data; newer local snapshot was retained.'],
};

export const KNOWN_SCAN_CODES=Object.freeze(Object.keys(SCAN_CODE_TABLE));

export function collectorScanStatus(scanCode:string,en:boolean,fresh=false):CollectorScanDiagnostic{
 const idx=en?1:0;
 const [prefix,reason]=scanCode.split(':',2);
 if((scanCode==='waiting-data'||!SCAN_CODE_TABLE[prefix])&&fresh){
  const entry=SCAN_CODE_TABLE['helper-current'];
  return {code:scanCode,status:entry.status[idx],hint:entry.hint[idx]};
 }
 const entry=SCAN_CODE_TABLE[scanCode]??SCAN_CODE_TABLE[prefix]??SCAN_CODE_TABLE['waiting-data'];
 const specificHint=prefix==='helper-invalid-inventory'&&reason?INVALID_INVENTORY_HINTS[reason]?.[idx]:undefined;
 return {
  code:scanCode,
  status:entry.status[idx],
  hint:specificHint??entry.hint[idx],
 };
}

export type CollectorWorkerDiagnostic={
 healthy:boolean;
 degraded:boolean;
 label:string;
 hint:string;
};

const WORKER_STATUS_TABLE:Record<string,{degraded:boolean;label:LocalizedPair;hint:LocalizedPair}>={
 'worker-missing':{
  degraded:true,
  label:['画面识别组件缺失','Screen recognition component missing'],
  hint:['未找到内置画面识别程序，请保留完整安装包中的 collector 目录并重新安装。','Bundled screen recognition worker is missing; retain the full collector directory from the package.'],
 },
 'worker-start-failed':{
  degraded:true,
  label:['画面识别启动失败','Screen recognition failed to start'],
  hint:['无法启动画面识别进程，请检查安全软件拦截或重启应用。','Could not start the screen recognition worker; check security software or restart the app.'],
 },
 'worker-exited':{
  degraded:true,
  label:['画面识别进程已意外退出','Screen recognition worker exited'],
  hint:['画面识别工作进程已停止，覆盖层将暂停触发；请重新启用自动同步或重启应用。','The screen recognition worker stopped unexpectedly; re-enable automatic sync or restart the app.'],
 },
 'worker-protocol-error':{
  degraded:true,
  label:['画面识别通信异常','Screen recognition protocol error'],
  hint:['画面识别输出校验失败并已停止，请重启应用或检查安装包完整性。','Screen recognition worker output failed validation and stopped; restart the app or verify the installation.'],
 },
 'ocr-error':{
  degraded:true,
  label:['画面识别运行异常','Screen recognition error'],
  hint:['画面识别引擎返回错误，请确认游戏使用无边框窗口模式且与本应用同权限运行。','OCR engine reported an error; ensure Warframe uses borderless windowed mode under matching privileges.'],
 },
 'catalog-error':{
  degraded:true,
  label:['识别目录加载失败','Recognition catalog failed to load'],
  hint:['无法加载画面识别物品目录，请重新安装或更新应用。','Could not load the item catalog for screen recognition; reinstall or update the app.'],
 },
 'waiting-live-sync':{
  degraded:false,
  label:['等待实时同步绑定账号','Waiting for live account sync'],
  hint:['画面识别组件已就绪，将在完成一次实时游戏同步后启用覆盖层。','Screen recognition is ready; overlays activate once live game sync binds your active account.'],
 },
 'watching':{
  degraded:false,
  label:['正在监测游戏画面','Watching game screen'],
  hint:['画面识别组件运行正常，检测到遗物或紫卡界面时将自动显示覆盖层。','Screen recognition is running normally and will show overlays for relic and Riven screens.'],
 },
 'waiting-game':{
  degraded:false,
  label:['等待启动 Warframe','Waiting for Warframe'],
  hint:['画面识别组件已待命，启动游戏并登录后将自动开始监测。','Screen recognition is standing by and will begin watching once Warframe is running.'],
 },
 'waiting-log':{
  degraded:false,
  label:['等待游戏日志就绪','Waiting for game log'],
  hint:['正在等待 Warframe 写入 EE.log，进入游戏后将自动开始监测。','Waiting for Warframe to initialize EE.log; monitoring will begin once in game.'],
 },
 'relic-detected':{
  degraded:false,
  label:['已识别遗物奖励界面','Relic reward screen detected'],
  hint:['画面识别组件已捕获当前遗物奖励界面并更新覆盖层。','Screen recognition captured the current relic reward screen and updated the overlay.'],
 },
 'stopped':{
  degraded:false,
  label:['画面识别已暂停','Screen recognition paused'],
  hint:['启用自动同步后将自动启动画面识别与游戏内覆盖层。','Enable automatic sync to start screen recognition and in-game overlays.'],
 },
 'starting':{
  degraded:false,
  label:['正在启动画面识别…','Starting screen recognition…'],
  hint:['正在初始化本地画面识别工作进程，请稍候。','Initializing the local screen recognition worker.'],
 },
};

export const KNOWN_WORKER_CODES=Object.freeze(Object.keys(WORKER_STATUS_TABLE));

export function collectorWorkerStatus(
 code:string,
 ocrGate:string|undefined,
 enabled:boolean,
 en:boolean,
):CollectorWorkerDiagnostic{
 const idx=en?1:0;
 const direct=WORKER_STATUS_TABLE[code];
 if(direct?.degraded){
  return {healthy:false,degraded:true,label:direct.label[idx],hint:direct.hint[idx]};
 }
 if(!enabled||code==='stopped'){
  const entry=WORKER_STATUS_TABLE['stopped'];
  return {healthy:true,degraded:false,label:entry.label[idx],hint:entry.hint[idx]};
 }
 if(code==='starting'||code==='waiting-game'||code==='waiting-log'){
  const entry=WORKER_STATUS_TABLE[code];
  return {healthy:true,degraded:false,label:entry.label[idx],hint:entry.hint[idx]};
 }
 if(code==='waiting-live-sync'||ocrGate==='waiting-live-sync'){
  const entry=WORKER_STATUS_TABLE['waiting-live-sync'];
  return {healthy:true,degraded:false,label:entry.label[idx],hint:entry.hint[idx]};
 }
 const entry=direct??WORKER_STATUS_TABLE['watching'];
 return {healthy:!entry.degraded,degraded:entry.degraded,label:entry.label[idx],hint:entry.hint[idx]};
}
