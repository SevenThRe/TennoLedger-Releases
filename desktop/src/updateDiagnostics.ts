import {BACKEND_ERROR_CATALOG,localizeBackendError,parseBackendError} from './backendErrorModel.ts';
export const manualUpdateUrl='https://github.com/SevenThRe/TennoLedger-Releases/releases/latest';
export const gitlabUpdateUrl='https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases';
const mirrors=['github','gitlab'] as const;
const transports=['proxy','direct'] as const;
export type MirrorId=typeof mirrors[number];
export type RouteTransport=typeof transports[number];
export type MirrorProbe={id:MirrorId;reachable:boolean;latencyMs:number|null;status:number|null;errorKind:string|null;releaseUrl:string;transport?:RouteTransport|null};
export type NetworkCheckReport={checkedAt:string;recommended:MirrorId|null;mirrors:MirrorProbe[]};
export function mirrorLabel(id:MirrorId,en=false):string{
 return id==='gitlab'?(en?'GitLab (CN Mirror)':'GitLab（国内镜像）'):(en?'GitHub (Primary)':'GitHub（主源）');
}
export function transportLabel(transport:RouteTransport,en=false):string{
 return transport==='direct'?(en?'Direct':'直连'):(en?'Proxy':'代理');
}
export function mirrorProbeSummary(probe:MirrorProbe,en=false):string{
 const ms=typeof probe.latencyMs==='number'&&Number.isFinite(probe.latencyMs)?` (${Math.max(0,Math.round(probe.latencyMs))} ms)`:'';
 const routeTag=probe.transport==='proxy'||probe.transport==='direct'?` · ${transportLabel(probe.transport,en)}`:'';
 if(probe.reachable)return (en?'Reachable':'可用')+routeTag+ms;
 const reason=probe.errorKind==='http'&&probe.status!==null
  ?`HTTP ${probe.status}`
  :({timeout:[en?'Timed out':'超时'],connect:[en?'Connection failed':'连接失败'],tls:[en?'TLS error':'TLS 失败'],redirect:[en?'Redirect failed':'重定向失败'],body:[en?'Read failed':'读取失败'],transport_unknown:[en?'Network error':'网络异常']}[probe.errorKind??'']?.[0]??(en?'Unreachable':'不可用'));
 return reason+routeTag+ms;
}
export function networkCheckSummary(report:NetworkCheckReport,en=false):string{
 if(report.recommended)return (en?'Recommended mirror: ':'推荐更新源：')+mirrorLabel(report.recommended,en);
 return en?'No update mirror is currently reachable':'当前无可用更新源，请检查网络或代理设置';
}
const stages=['check','download','install','prepare','client','manifest','signature','archive'] as const;
const kinds=['timeout','connect','tls','redirect','body','transport_unknown','http','parse','signature','validation','range','size','hash','rollback','backend','unknown'] as const;
const causes=['tls','timeout','connection_refused','connection_reset','io','unknown'] as const;
export type UpdateRouteAttempt={
 mirror:MirrorId;
 transport:RouteTransport;
 kind:typeof kinds[number];
 elapsedMs:number|null;
 status:number|null;
};
export type UpdateDiagnostic={
 type:'update-diagnostic';
 schema:1;
 stage:typeof stages[number];
 kind:typeof kinds[number];
 elapsedMs:number|null;
 status:number|null;
 causes:string[];
 code?:string;
 recoveryFailed?:boolean;
 mirror?:MirrorId;
 transport?:RouteTransport;
 attempts?:UpdateRouteAttempt[];
};
function safeBackendCode(error:unknown):string|undefined{
 const parsed=parseBackendError(error);
 return parsed&&Object.hasOwn(BACKEND_ERROR_CATALOG,parsed.code)?parsed.code:undefined;
}
function sanitizeAttempts(raw:unknown):UpdateRouteAttempt[]|undefined{
 if(!Array.isArray(raw))return undefined;
 const out:UpdateRouteAttempt[]=[];
 for(const item of raw.slice(0,8)){
  if(!item||typeof item!=='object')continue;
  const a=item as Record<string,unknown>;
  if(!mirrors.includes(a.mirror as MirrorId)||!transports.includes(a.transport as RouteTransport))continue;
  out.push({
   mirror:a.mirror as MirrorId,
   transport:a.transport as RouteTransport,
   kind:kinds.includes(a.kind as UpdateDiagnostic['kind'])?a.kind as UpdateDiagnostic['kind']:'unknown',
   elapsedMs:typeof a.elapsedMs==='number'&&Number.isSafeInteger(a.elapsedMs)&&a.elapsedMs>=0?a.elapsedMs:null,
   status:typeof a.status==='number'&&Number.isInteger(a.status)&&a.status>=100&&a.status<=599?a.status:null,
  });
 }
 return out.length>0?out:undefined;
}
export function updateDiagnostic(error:unknown,stage:string='check'):UpdateDiagnostic{
 let value:any;try{value=JSON.parse(error instanceof Error?error.message:typeof error==='string'?error:'');}catch{}
 const valid=value?.type==='update-diagnostic'&&value?.schema===1;
 const code=valid
  ?(typeof value.code==='string'&&Object.hasOwn(BACKEND_ERROR_CATALOG,value.code)?value.code:undefined)
  :safeBackendCode(error);
 const kind:UpdateDiagnostic['kind']=valid&&kinds.includes(value.kind)
  ?value.kind
  :code==='INC_UPDATE_ROLLED_BACK'
   ?'rollback'
   :code
    ?'backend'
    :'unknown';
 const mirror=valid&&mirrors.includes(value.mirror)?value.mirror as MirrorId:undefined;
 const transport=valid&&transports.includes(value.transport)?value.transport as RouteTransport:undefined;
 const attempts=valid?sanitizeAttempts(value.attempts):undefined;
 return {
  type:'update-diagnostic',
  schema:1,
  stage:valid&&stages.includes(value.stage)?value.stage:stages.includes(stage as any)?stage as UpdateDiagnostic['stage']:'check',
  kind,
  elapsedMs:valid&&Number.isSafeInteger(value.elapsedMs)&&value.elapsedMs>=0?value.elapsedMs:null,
  status:valid&&Number.isInteger(value.status)&&value.status>=100&&value.status<=599?value.status:null,
  causes:valid&&Array.isArray(value.causes)?value.causes.slice(0,8).map((v:unknown)=>causes.includes(v as any)?v:'unknown'):[],
  ...(code?{code}:{}),
  ...(valid&&value.recoveryFailed===true?{recoveryFailed:true}:{}),
  ...(mirror?{mirror}:{}),
  ...(transport?{transport}:{}),
  ...(attempts?{attempts}:{}),
 };
}
export function isUpdateRollbackError(error:unknown):boolean{
 const d=updateDiagnostic(error);
 return d.code==='INC_UPDATE_ROLLED_BACK'||d.kind==='rollback';
}
export function startupUpdateFailureHeading(error:unknown,en=false):string{
 if(isUpdateRollbackError(error))return en?'Previous update rolled back':'上次更新已回滚';
 const d=updateDiagnostic(error);
 if(d.stage==='archive'||d.stage==='download')return en?'Update download failed':'更新下载失败';
 if(d.stage==='install'||d.stage==='prepare')return en?'Update install failed':'更新安装失败';
 return en?'Could not check for updates':'暂时无法检查更新';
}
export function safeUpdateError(error:unknown,stage='check',recoveryFailed=false):string{return JSON.stringify({...updateDiagnostic(error,stage),...(recoveryFailed?{recoveryFailed:true}:{})});}
function shortAttemptKind(attempt:UpdateRouteAttempt,en:boolean):string{
 if(attempt.kind==='http'&&attempt.status!==null)return `HTTP ${attempt.status}`;
 return ({
  timeout:[en?'Timeout':'超时'],
  connect:[en?'Connect':'连接失败'],
  tls:['TLS'],
  redirect:[en?'Redirect':'重定向'],
  body:[en?'Read':'读取失败'],
  transport_unknown:[en?'Network':'网络异常'],
  http:['HTTP'],
  parse:[en?'Parse':'解析失败'],
  signature:[en?'Signature':'签名失败'],
  validation:[en?'Invalid':'校验失败'],
  range:['Range'],
  size:[en?'Size':'大小异常'],
  hash:[en?'Hash':'哈希失败'],
  rollback:[en?'Rollback':'已回滚'],
  backend:[en?'Error':'异常'],
  unknown:[en?'Unknown':'未知'],
 })[attempt.kind][0];
}
export function formatRouteAttemptsSummary(attempts:UpdateRouteAttempt[]|undefined,en=false):string{
 if(!attempts||attempts.length===0)return '';
 return attempts
  .map(a=>`${a.mirror==='gitlab'?'GitLab':'GitHub'}/${transportLabel(a.transport,en)} ${shortAttemptKind(a,en)}`)
  .join(', ');
}
export function updateErrorSummary(error:unknown,en=false):string{
 const d=updateDiagnostic(error),stage={check:['检查更新','Checking updates'],download:['下载更新','Downloading update'],install:['安装更新','Installing update'],prepare:['准备安装','Preparing installation'],client:['创建连接','Creating connection'],manifest:['获取清单','Fetching manifest'],signature:['获取或校验签名','Fetching or verifying signature'],archive:['下载或校验文件','Downloading or verifying files']}[d.stage][en?1:0];
 const kind={timeout:['请求超时','Request timed out'],connect:['连接失败','Connection failed'],tls:['TLS 握手或证书校验失败','TLS handshake or certificate validation failed'],redirect:['重定向失败','Redirect failed'],body:['响应读取失败','Response read failed'],transport_unknown:['传输失败，具体原因未知','Transport failed; cause unknown'],http:d.status!==null?['服务器返回 HTTP '+d.status,'Server returned HTTP '+d.status]:['服务器返回异常 HTTP 状态','Server returned an unexpected HTTP error'],parse:['更新数据格式无效','Invalid update data'],signature:['签名校验失败，更新已停止','Signature verification failed; update stopped'],validation:['更新清单校验失败','Manifest validation failed'],range:['文件范围响应无效','Invalid file range response'],size:['更新响应大小无效','Invalid update response size'],hash:['文件哈希校验失败','File hash verification failed'],rollback:['上次更新失败，已恢复旧版。可以继续使用并导出诊断信息。','The previous update failed and was rolled back to the prior version. You may continue using the app and export diagnostics.'],backend:['更新操作失败','Update operation failed'],unknown:['更新失败，具体原因未知','Update failed; cause unknown']}[d.kind][en?1:0];
 const detail=d.code&&Object.hasOwn(BACKEND_ERROR_CATALOG,d.code)?localizeBackendError(`ERR::${d.code}`,en?'en':'zh'):kind;
 const sep=en?': ':'：';
 const attemptsText=formatRouteAttemptsSummary(d.attempts,en);
 return `${stage}${sep}${detail}${d.elapsedMs===null?'':` (${d.elapsedMs} ms)`}${attemptsText?` · ${attemptsText}`:''}${d.recoveryFailed?(en?' · Collector resume failed':' · 恢复采集失败'):''}`;
}
