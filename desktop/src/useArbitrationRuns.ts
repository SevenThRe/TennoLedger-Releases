import {useCallback,useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import {emptyCapture,isLiveRecording,type ArbitrationRun,type CaptureStatus,type RunFilter,type RunPage} from './arbitrationRunModel';

export const ARBITRATION_ACTIVE_SAFETY_TICK_MS=15_000;

export type UseArbitrationRunsOptions={
 enabled?:boolean;
};

function isDocumentVisible():boolean{
 return typeof document==='undefined'||document.visibilityState!=='hidden';
}

export function useArbitrationRuns(filter?:RunFilter,options?:UseArbitrationRunsOptions){
 const enabled=options?.enabled??true;
 const {scope,ready,switching}=useAccounts(),[status,setStatus]=useState<CaptureStatus>(emptyCapture),[page,setPage]=useState<RunPage>({runs:[],total:0}),[error,setError]=useState(''),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0);
 const refresh=useCallback(()=>setRevision(n=>n+1),[]),generation=useRef(0),previousScope=useRef(scope);
 const readRef=useRef<(()=>Promise<void>)|null>(null);
 const filterKey=JSON.stringify(filter);
 const capturing=isLiveRecording(status.current)||status.code==='recording';

 useEffect(()=>{
  if(!native||!ready||switching){previousScope.current=scope;setStatus(emptyCapture);setPage({runs:[],total:0});setLoading(false);return;}
  if(previousScope.current!==scope){previousScope.current=scope;setStatus(emptyCapture);setPage({runs:[],total:0});}
  if(!enabled){readRef.current=null;setLoading(false);return;}
  let alive=true,pending=false,again=false;const request=++generation.current;
  setLoading(true);
  const read=async()=>{
   if(pending){again=true;return;}
   pending=true;
   try{
    const [s,p]=await Promise.all([
     invoke<CaptureStatus>('arbitration_capture_status',{expectedScope:scope}),
     filter?invoke<RunPage>('arbitration_history',{expectedScope:scope,filter}):Promise.resolve(null),
    ]);
    if(alive&&request===generation.current){setStatus(s);if(p)setPage(p);setError('');}
   }catch(e){
    if(alive)setError(String(e));
   }finally{
    pending=false;
    if(alive&&request===generation.current){
     setLoading(false);
     if(again){again=false;void read();}
    }
   }
  };
  readRef.current=read;
  void read();
  const onVisibilityChange=()=>{if(alive&&isDocumentVisible())void read();};
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',onVisibilityChange);
  let unlisten:(()=>void)|null=null;
  const off=listen('arbitration-updated',()=>{if(alive)void read();});
  void off.then(fn=>{if(alive)unlisten=fn;else fn();}).catch(()=>{});
  return()=>{
   alive=false;
   generation.current++;
   if(readRef.current===read)readRef.current=null;
   if(typeof document!=='undefined')document.removeEventListener('visibilitychange',onVisibilityChange);
   if(unlisten){unlisten();unlisten=null;}
  };
 },[scope,ready,switching,filterKey,revision,enabled]);

 useEffect(()=>{
  if(!enabled||!native||!ready||switching||!capturing)return;
  let timer:ReturnType<typeof setInterval>|null=null;
  const stop=()=>{if(timer!==null){clearInterval(timer);timer=null;}};
  const sync=()=>{
   if(isDocumentVisible()){
    if(timer===null){
     timer=setInterval(()=>{if(isDocumentVisible())void readRef.current?.();},ARBITRATION_ACTIVE_SAFETY_TICK_MS);
    }
   }else{
    stop();
   }
  };
  sync();
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',sync);
  return()=>{
   stop();
   if(typeof document!=='undefined')document.removeEventListener('visibilitychange',sync);
  };
 },[enabled,ready,switching,capturing]);

 return {scope,status,page,error,loading,refresh,canEdit:native&&ready&&!switching};
}
export async function loadRun(scope:string,id:string){return invoke<ArbitrationRun>('arbitration_run',{expectedScope:scope,id});}
