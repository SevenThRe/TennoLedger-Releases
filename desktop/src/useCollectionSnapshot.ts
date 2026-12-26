import type {ShardFrame} from './archonModel';
import type {MasteryAccount} from './masteryModel';
import {useEffect,useSyncExternalStore} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {legacyScope} from './accountScopeModel';
import {useAccounts} from './AccountProvider';
import type {StandingSnapshot} from './standingModel';
import type {ActivityProgressSnapshot} from './routineModel';
import type {VendorSnapshot} from './vendorCatalogModel';
import type {PendingRecipeEntry} from './pendingFoundryModel';
import type {Riven} from './rivenModel';

export type ProgenitorBonus={element:string;percent:number};

export type LiveCollection={
 schemaVersion?:number;
 source?:string;
 missingOwnedGroups?:string[]|null;
 masteryRank?:number|null;
 unrankedEquipmentCounts?:Record<string,number|null>|null;
 upgradeCountsByRank?:Record<string,Record<string,number>|null>|null;
 looseUnrankedMods?:Record<string,number|null>|null;
 rivens?:Riven[]|null;
 accountScope?:string|null;
 archonShards?:string[]|null;
 archonShardFrames?:ShardFrame[]|null;
 pendingRecipes?:Record<string,number>|null;
 pendingRecipeEntries?:PendingRecipeEntry[]|null;
 masteryAccount?:MasteryAccount|null;
 standing?:StandingSnapshot|null;
 activity?:ActivityProgressSnapshot|null;
 vendors?:VendorSnapshot[]|null;
 favorites?:string[];
 ranks?:Record<string,number>;
 primeResurgence?:string[]|null;
 helminth?:string[]|null;
 capturedAt:string;
 complete:boolean;
 counts:Record<string,number>;
 incarnon?:string[]|null;
 credits?:number|null;
 playerProfile?:{name?:string|null;platinum?:number|null;endo?:number|null;ducats?:number|null}|null;
 progenitorBonuses?:Record<string,ProgenitorBonus[]>|null;
 modUsedBy?:Record<string,string[]>|null;
};

type SharedCollectionState={
 loaded:boolean;
 loading:boolean;
 error:string;
 loadedScope:string|null;
 snapshot:LiveCollection|null;
 version:number;
};

type QueuedForceLoad={
 promise:Promise<LiveCollection|null>;
 resolve:(value:LiveCollection|null)=>void;
 reject:(err:unknown)=>void;
 scope:string;
 cancelled:boolean;
};

let sharedState:SharedCollectionState={loaded:false,loading:false,error:'',loadedScope:null,snapshot:null,version:0};
let sharedGeneration=0;
let inFlight:Promise<LiveCollection|null>|null=null;
let inFlightScope:string|null=null;
let inFlightSameTick=false;
let queuedForce:QueuedForceLoad|null=null;
let activeScope=legacyScope;
let lastScopeMismatchRetryRun=0;
const subscribers=new Set<()=>void>();
let detachEvents:(()=>void)|null=null;

function emitShared(){
 for(const listener of subscribers)listener();
}

function qaFixtureUrl():string|null{
 if(native||!import.meta.env.DEV||typeof location==='undefined')return null;
 const qa=new URLSearchParams(location.search).get('qa');
 if(qa==='shards')return '/qa/shards-snapshot.json';
 if(qa==='delta')return '/qa/workshop-snapshot.json';
 if(qa==='mastery')return '/qa/mastery-snapshot.json';
 if(qa==='modules')return '/qa/modules-snapshot.json';
 return null;
}

export function publishSharedCollectionSnapshot(snapshot:LiveCollection|null,scope=activeScope){
 sharedGeneration++;
 if(queuedForce){
  const pending=queuedForce;
  queuedForce=null;
  pending.cancelled=true;
  pending.resolve(snapshot);
 }
 sharedState={
  loaded:true,
  loading:false,
  error:'',
  loadedScope:snapshot?.accountScope??scope,
  snapshot,
  version:sharedState.version+1,
 };
 emitShared();
}

export function loadSharedCollectionSnapshot(options?:{force?:boolean;scope?:string}):Promise<LiveCollection|null>{
 const hasExplicitScope=typeof options?.scope==='string'&&options.scope.length>0;
 const targetScope=hasExplicitScope?options!.scope!:activeScope;
 if(hasExplicitScope){
  activeScope=targetScope;
 }
 const force=options?.force===true;

 if(!native){
  const qaUrl=qaFixtureUrl();
  if(!qaUrl)return Promise.resolve(sharedState.snapshot);
  if(inFlight&&!force)return inFlight;
  if(sharedState.loaded&&!force)return Promise.resolve(sharedState.snapshot);
  const run=++sharedGeneration;
  sharedState={...sharedState,loading:true,error:''};
  emitShared();
  const req=fetch(qaUrl)
   .then(r=>{if(!r.ok)throw Error('QA snapshot unavailable');return r.json() as Promise<LiveCollection|null>;})
   .then(value=>{
    if(run===sharedGeneration){
     sharedState={loaded:true,loading:false,error:'',loadedScope:value?.accountScope??targetScope,snapshot:value,version:sharedState.version+1};
     emitShared();
    }
    return value;
   })
   .catch(err=>{
    if(run===sharedGeneration){
     sharedState={...sharedState,loading:false,error:String(err)};
     emitShared();
    }
    return sharedState.snapshot;
   })
   .finally(()=>{if(inFlight===req)inFlight=null;});
  inFlight=req;
  return req;
 }

 let supersededQueued:QueuedForceLoad|null=null;
 if(inFlight){
  if(inFlightScope===targetScope){
   if(!force||inFlightSameTick){
    return inFlight;
   }
   if(queuedForce){
    return queuedForce.promise;
   }
   let resolveQueued!:(value:LiveCollection|null)=>void;
   let rejectQueued!:(err:unknown)=>void;
   const queuedPromise=new Promise<LiveCollection|null>((res,rej)=>{
    resolveQueued=res;
    rejectQueued=rej;
   });
   queuedForce={
    promise:queuedPromise,
    resolve:resolveQueued,
    reject:rejectQueued,
    scope:targetScope,
    cancelled:false,
   };
   return queuedPromise;
  }
  if(queuedForce){
   supersededQueued=queuedForce;
   queuedForce=null;
   supersededQueued.cancelled=true;
  }
 }

 if(!force&&sharedState.loaded&&(sharedState.loadedScope===targetScope||sharedState.snapshot?.accountScope===targetScope)){
  if(inFlight&&inFlightScope!==targetScope){
   sharedGeneration++;
   inFlight=null;
   inFlightScope=null;
   inFlightSameTick=false;
   sharedState={...sharedState,loading:false,loadedScope:targetScope};
   emitShared();
  }else if(sharedState.loadedScope!==targetScope){
   sharedState={...sharedState,loadedScope:targetScope};
   emitShared();
  }
  if(supersededQueued){
   supersededQueued.resolve(sharedState.snapshot);
  }
  return Promise.resolve(sharedState.snapshot);
 }

 const run=++sharedGeneration;
 inFlightScope=targetScope;
 inFlightSameTick=true;
 sharedState={...sharedState,loading:true,error:''};
 emitShared();
 let needsScopeRetry=false;
 const req=invoke<LiveCollection|null>('load_collection')
  .then(value=>{
   if(run!==sharedGeneration){
    return value;
   }
   const resolvedScope=value?(value.accountScope??legacyScope):targetScope;
   if(value&&resolvedScope!==activeScope){
    if(lastScopeMismatchRetryRun!==run){
     lastScopeMismatchRetryRun=run;
     needsScopeRetry=true;
    }
    sharedState={...sharedState,loading:false};
    emitShared();
    return null;
   }
   sharedState={
    loaded:true,
    loading:false,
    error:'',
    loadedScope:resolvedScope,
    snapshot:value,
    version:sharedState.version+1,
   };
   emitShared();
   return value;
  })
  .catch(err=>{
   if(run===sharedGeneration){
    sharedState={...sharedState,loading:false,error:String(err)};
    emitShared();
   }
   throw err;
  })
  .finally(()=>{
   if(inFlight===req){
    inFlight=null;
    inFlightScope=null;
    inFlightSameTick=false;
    const next=queuedForce;
    queuedForce=null;
    if(next&&!next.cancelled){
     const drainScope=activeScope;
     loadSharedCollectionSnapshot({force:true,scope:drainScope}).then(next.resolve,next.reject);
    }else if(needsScopeRetry&&run===sharedGeneration){
     void loadSharedCollectionSnapshot({force:true,scope:activeScope}).catch(()=>{});
    }
   }
  });
 inFlight=req;
 if(supersededQueued){
  const pending=supersededQueued;
  req.then(pending.resolve,pending.reject);
 }
 queueMicrotask(()=>{if(inFlight===req)inFlightSameTick=false;});
 return req;
}

function attachSharedEvents(){
 if(detachEvents||typeof window==='undefined')return;
 let alive=true;
 let accountSwitchPending=false;
 const onAccountChanged=()=>{
  if(!alive)return;
  accountSwitchPending=true;
  queueMicrotask(()=>{accountSwitchPending=false;});
 };
 const onNativeUpdate=()=>{if(alive)void loadSharedCollectionSnapshot({force:true}).catch(()=>{});};
 const onLocalUpdate=(event:Event)=>{
  if(!alive)return;
  if(!native&&event instanceof CustomEvent&&event.detail&&typeof event.detail==='object'&&Array.isArray((event.detail as LiveCollection).favorites)){
   publishSharedCollectionSnapshot(event.detail as LiveCollection,activeScope);
   return;
  }
  if(accountSwitchPending)return;
  void loadSharedCollectionSnapshot({force:true}).catch(()=>{});
 };
 window.addEventListener('myframe-account-changed',onAccountChanged);
 window.addEventListener('myframe-collection-updated',onLocalUpdate);
 const off=native?listen('collection-updated',onNativeUpdate):null;
 detachEvents=()=>{
  alive=false;
  window.removeEventListener('myframe-account-changed',onAccountChanged);
  window.removeEventListener('myframe-collection-updated',onLocalUpdate);
  void off?.then(f=>f()).catch(()=>{});
  detachEvents=null;
 };
}

function subscribeShared(listener:()=>void){
 subscribers.add(listener);
 attachSharedEvents();
 return()=>{
  subscribers.delete(listener);
  if(subscribers.size===0)detachEvents?.();
 };
}

function getSharedSnapshot(){
 return sharedState;
}

export function useCollectionSnapshotState(){
 const {scope}=useAccounts();
 const current=useSyncExternalStore(subscribeShared,getSharedSnapshot,getSharedSnapshot);
 useEffect(()=>{
  activeScope=scope;
  void loadSharedCollectionSnapshot({scope}).catch(()=>{});
 },[scope]);
 const matchesScope=
  current.snapshot!==null&&
  (current.loadedScope===scope||(Boolean(current.snapshot.accountScope)&&current.snapshot.accountScope===scope));
 return {
  snapshot:matchesScope?current.snapshot:null,
  loaded:current.loaded&&(current.loadedScope===scope||matchesScope),
  loading:current.loading,
  error:current.error,
  version:current.version,
 };
}

export function useCollectionSnapshot(){
 return useCollectionSnapshotState().snapshot;
}

export function ownsCircuitReward(snapshot:LiveCollection|null,name:string,id:string|undefined,steel:boolean):boolean{
 if(!snapshot)return false;
 if(!steel)return !!id&&(snapshot.counts[id]??0)>0;
 const key=name.replace(/&/g,'and').replace(/[^a-z0-9]/gi,'').toLowerCase()+'incarnonunlocker';
 return Object.entries(snapshot.counts).some(([id,n])=>n>0&&id.includes('/IncarnonAdapters/')&&id.split('/').at(-1)?.toLowerCase()===key)||!!id&&!!snapshot.incarnon?.includes(id);
}
