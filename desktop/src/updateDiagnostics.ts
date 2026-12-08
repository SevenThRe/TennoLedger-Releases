import {BACKEND_ERROR_CATALOG,localizeBackendError,parseBackendError} from './backendErrorModel.ts';
export const manualUpdateUrl='https://github.com/SevenThRe/TennoLedger-Releases/releases/latest';
export const gitlabUpdateUrl='https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases';
export type MirrorId='github'|'gitlab';
export type MirrorProbe={id:MirrorId;reachable:boolean;latencyMs:number|null;status:number|null;errorKind:string|null;releaseUrl:string};
export type NetworkCheckReport={checkedAt:string;recommended:MirrorId|null;mirrors:MirrorProbe[]};
export function mirrorLabel(id:MirrorId,en=false):string{
 return id==='gitlab'?(en?'GitLab (CN Mirror)':'GitLab（国内镜像）'):(en?'GitHub (Primary)':'GitHub（主源）');
}
export function mirrorProbeSummary(probe:MirrorProbe,en=false):string{
 const ms=typeof probe.latencyMs==='number'&&Number.isFinite(probe.latencyMs)?` (${Math.max(0,Math.round(probe.latencyMs))} ms)`:'';
 if(probe.reachable)return (en?'Reachable':'可用')+ms;
 const reason=probe.errorKind==='http'&&probe.status!==null
  ?(en?`HTTP ${probe.status}`:`HTTP ${probe.status}`)
  :({timeout:[en?'Timed out':'超时'],connect:[en?'Connection failed':'连接失败'],tls:[en?'TLS error':'TLS 失败'],redirect:[en?'Redirect failed':'重定向失败'],body:[en?'Read failed':'读取失败'],transport_unknown:[en?'Network error':'网络异常']}[probe.errorKind??'']?.[0]??(en?'Unreachable':'不可用'));
 return reason+ms;
}
export function networkCheckSummary(report:NetworkCheckReport,en=false):string{
 if(report.recommended)return (en?'Recommended mirror: ':'推荐更新源：')+mirrorLabel(report.recommended,en);
 return en?'No update mirror is currently reachable':'当前无可用更新源，请检查网络或代理设置';
}
const stages=['check','download','install','prepare','client','manifest','signature','archive'] as const;
const kinds=['timeout','connect','tls','redirect','body','transport_unknown','http','parse','signature','validation','range','size','hash','rollback','backend','unknown'] as const;
const causes=['tls','timeout','connection_refused','connection_reset','io','unknown'] as const;
export type UpdateDiagnostic={type:'update-diagnostic';schema:1;stage:typeof stages[number];kind:typeof kinds[number];elapsedMs:number|null;status:number|null;causes:string[];code?:string;recoveryFailed?:boolean};
function safeBackendCode(error:unknown):string|undefined{
 const parsed=parseBackendError(error);
 return parsed&&Object.hasOwn(BACKEND_ERROR_CATALOG,parsed.code)?parsed.code:undefined;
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
 };
}
export function isUpdateRollbackError(error:unknown):boolean{
 const d=updateDiagnostic(error);
 return d.code==='INC_UPDATE_ROLLED_BACK'||d.kind==='rollback';
}
export function safeUpdateError(error:unknown,stage='check',recoveryFailed=false):string{return JSON.stringify({...updateDiagnostic(error,stage),...(recoveryFailed?{recoveryFailed:true}:{})});}
export function updateErrorSummary(error:unknown,en=false):string{
 const d=updateDiagnostic(error),stage={check:['检查更新','Checking updates'],download:['下载更新','Downloading update'],install:['安装更新','Installing update'],prepare:['准备安装','Preparing installation'],client:['创建连接','Creating connection'],manifest:['获取清单','Fetching manifest'],signature:['获取或校验签名','Fetching or verifying signature'],archive:['下载或校验文件','Downloading or verifying files']}[d.stage][en?1:0];
 const kind={timeout:['请求超时','Request timed out'],connect:['连接失败','Connection failed'],tls:['TLS 握手或证书校验失败','TLS handshake or certificate validation failed'],redirect:['重定向失败','Redirect failed'],body:['响应读取失败','Response read failed'],transport_unknown:['传输失败，具体原因未知','Transport failed; cause unknown'],http:d.status!==null?['服务器返回 HTTP '+d.status,'Server returned HTTP '+d.status]:['服务器返回异常 HTTP 状态','Server returned an unexpected HTTP error'],parse:['更新数据格式无效','Invalid update data'],signature:['签名校验失败，更新已停止','Signature verification failed; update stopped'],validation:['更新清单校验失败','Manifest validation failed'],range:['文件范围响应无效','Invalid file range response'],size:['更新响应大小无效','Invalid update response size'],hash:['文件哈希校验失败','File hash verification failed'],rollback:['上次更新失败，已恢复旧版。可以继续使用并导出诊断信息。','The previous update failed and was rolled back to the prior version. You may continue using the app and export diagnostics.'],backend:['更新操作失败','Update operation failed'],unknown:['更新失败，具体原因未知','Update failed; cause unknown']}[d.kind][en?1:0];
 const detail=d.code&&Object.hasOwn(BACKEND_ERROR_CATALOG,d.code)?localizeBackendError(`ERR::${d.code}`,en?'en':'zh'):kind;
 const sep=en?': ':'：';
 return `${stage}${sep}${detail}${d.elapsedMs===null?'':` (${d.elapsedMs} ms)`}${d.recoveryFailed?(en?' · Collector resume failed':' · 恢复采集失败'):''}`;
}
