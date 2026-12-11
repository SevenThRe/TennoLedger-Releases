import UpdateFailureNotice from './UpdateFailureNotice';
import {isUpdateRollbackError,safeUpdateError,startupUpdateFailureHeading} from './updateDiagnostics';
import {reportClientFault} from './clientDiagnostics';
import {useTranslation} from 'react-i18next';
import {useEffect,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {checkApplicationUpdate,type UpdateConfiguration} from './applicationUpdate';
import {native} from './api';
import {runUpdate,type PackageUpdate,type UpdateState} from './updateFlow';
import './startupUpdate.css';

// One startup task even under React StrictMode's development effect replay.
let startup:Promise<void>|undefined;
let activeRun:Promise<UpdateState>|undefined;
let activeRunSeq=0;
let queuedRunSeq=0;
let queuedInstall=false;
let queuedRun:Promise<UpdateState>|undefined;
let readyAcknowledged=false;
let latest:UpdateState={phase:'checking'};
const listeners=new Set<(s:UpdateState)=>void>();
const report=(s:UpdateState)=>{if(s.phase==='error')reportClientFault('updater',s.error);latest=s;listeners.forEach(f=>f(s));};
function executeUpdate(existingUpdate?:PackageUpdate|null,options?:{portable?:boolean}):Promise<UpdateState>{
 if(latest.phase==='downloading'||latest.phase==='installing'){
  if(existingUpdate)void existingUpdate.close().catch(()=>{});
  return activeRun??Promise.resolve(latest);
 }
 if(activeRun){
  if(!existingUpdate)return activeRun;
  if(latest.phase!=='checking'||queuedInstall){
   void existingUpdate.close().catch(()=>{});
   return queuedRun??activeRun;
  }
  const prior=activeRun;
  const qSeq=++queuedRunSeq;
  queuedInstall=true;
  const runQueued=(async():Promise<UpdateState>=>{
   let handedOff=false;
   let priorInstalled=false;
   const track=(s:UpdateState)=>{if(s.phase==='downloading'||s.phase==='installing')priorInstalled=true;};
   listeners.add(track);
   try{
    await prior.catch(()=>{});
   }finally{
    listeners.delete(track);
   }
   try{
    if(priorInstalled||latest.phase==='downloading'||latest.phase==='installing'){
     return await (activeRun??Promise.resolve(latest));
    }
    handedOff=true;
    return await executeUpdate(existingUpdate,options);
   }finally{
    queuedInstall=false;
    if(queuedRunSeq===qSeq)queuedRun=undefined;
    if(!handedOff)void existingUpdate.close().catch(()=>{});
    if(latest.phase==='error'&&!activeRun)startup=undefined;
   }
  })();
  queuedRun=runQueued;
  return runQueued;
 }
 const seq=++activeRunSeq;
 let pending:PackageUpdate|null=existingUpdate??null;
 const task=(async():Promise<UpdateState>=>{
  let stage='check';
  let handedOff=false;
  let outcome:UpdateState=latest;
  const track=(s:UpdateState)=>{outcome=s;};
  listeners.add(track);
  report({phase:'checking'});
  try{
   if(!readyAcknowledged){stage='install';await invoke('incremental_ready');readyAcknowledged=true;}
   stage='check';
   let portable=options?.portable;
   if(!pending){
    const config=await invoke<UpdateConfiguration>('update_configuration');
    if(!config.configured){report({phase:'ready'});return outcome;}
    portable=Boolean(config.portable);
   }
   handedOff=true;
   const captured=pending;
   pending=null;
   await runUpdate({
    check:async()=>captured??checkApplicationUpdate({portable:Boolean(portable)}),
    prepare:()=>invoke('update_prepare'),
    resume:()=>invoke('update_resume'),
   },report);
   return outcome;
  }catch(error){
   report({phase:'error',error:safeUpdateError(error,stage)});
   return outcome;
  }finally{
   listeners.delete(track);
   if(!handedOff&&pending){
    try{await pending.close();}catch{}
   }
   if(activeRunSeq===seq){
    activeRun=undefined;
    if(outcome.phase==='error'&&!queuedInstall)startup=undefined;
   }
  }
 })();
 activeRun=task;
 return task;
}
function start(){return startup??=(executeUpdate().then(()=>undefined));}
export function installApplicationUpdate(existingUpdate?:PackageUpdate|null,options?:{portable?:boolean}):Promise<void>{
 if(!native){
  if(existingUpdate)void existingUpdate.close().catch(()=>{});
  return Promise.resolve();
 }
 const run=executeUpdate(existingUpdate,options);
 startup=run.then(()=>undefined);
 return (async()=>{
  const outcome=await run;
  if(outcome.phase==='error'){
   throw new Error(outcome.error);
  }
 })();
}
export default function StartupUpdate({children}:{children:ReactNode}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a;
 const auxiliary=new URLSearchParams(location.search).has('arbitrationLive');
 const [state,setState]=useState(latest),[skip,setSkip]=useState(false);
 useEffect(()=>{
  if(!native||auxiliary)return;
  const onUpdate=(next:UpdateState)=>{
   if(next.phase==='checking'||next.phase==='downloading'||next.phase==='installing')setSkip(false);
   setState(next);
  };
  listeners.add(onUpdate);
  setState(latest);
  void start();
  return()=>{listeners.delete(onUpdate);};
 },[]);
 if(auxiliary||!native||skip||state.phase==='ready'||state.phase==='checking')return children;
 if(state.phase==='error'){
  const rolledBack=isUpdateRollbackError(state.error);
  const heading=startupUpdateFailureHeading(state.error,en);
  const acknowledgeRollback=()=>{readyAcknowledged=true;report({phase:'ready'});setSkip(true);};
  return <>{children}<aside className="startupUpdateNotice" role="status"><div><strong>{heading}</strong><p>{rolledBack?L('已恢复到旧版本，可以继续使用。','Restored to the previous version. You can continue using this version.'):L('可以继续使用当前版本。','You can continue using this version.')}</p><UpdateFailureNotice error={state.error} en={en}/></div>{rolledBack?<button onClick={acknowledgeRollback}>{L('继续使用','Continue')}</button>:<button onClick={()=>{report({phase:'checking'});startup=undefined;void start();}}>{L('重试','Retry')}</button>}<button aria-label={L('关闭更新提示','Dismiss update notice')} onClick={rolledBack?acknowledgeRollback:()=>setSkip(true)}>×</button></aside></>;
 }
 const progress=state.total?Math.min(100,Math.round((state.downloaded??0)/state.total*100)):undefined;
 return <section className="startupUpdate" aria-live="polite"><img src="/tenno-ledger.svg" alt=""/><h1>{L('天诺手账','TennoLedger')}</h1>
 <p>{state.phase==='downloading'?L(`正在下载 ${state.version}…`,`Downloading ${state.version}…`):state.phase==='installing'?L('正在安装，完成后自动重新打开…','Installing; the app will reopen when ready…'):L('更新未完成','Update incomplete')}</p>
 {state.phase==='downloading'&&<><progress max={100} value={progress}/><small>{progress===undefined?`${((state.downloaded??0)/1048576).toFixed(1)} MB`:`${progress}%`}</small></>}

 </section>;
}
