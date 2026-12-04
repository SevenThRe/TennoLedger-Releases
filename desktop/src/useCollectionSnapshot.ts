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
import type {VendorSnapshot} from './vendorModel';
import type {PendingRecipeEntry} from './pendingFoundryModel';

export type LiveCollection={
 missingOwnedGroups?:string[]|null;
 masteryRank?:number|null;
 unrankedEquipmentCounts?:Record<string,number|null>|null;
 accountScope?:string|null;
 archonShardFrames?:ShardFrame[]|null;
 pendingRecipes?:Record<string,number>|null;
 pendingRecipeEntries?:PendingRecipeEntry[]|null;
 masteryAccount?:MasteryAccount|null;
 standing?:StandingSnapshot|null;
 activity?:ActivityProgressSnapshot|null;
 vendors?:VendorSnapshot[]|null;
 favorites?:string[];
 ranks?:Record<string,number>;
 helminth?:string[]|null;
 capturedAt:string;
 complete:boolean;
 counts:Record<string,number>;
 incarnon?:string[]|null;
 credits?:number|null;
 playerProfile?:{name?:string|null;platinum?:number|null;endo?:number|null;ducats?:number|null};
};

type SharedCollectionState={
 loaded:boolean;
 loadedScope:string|null;
 snapshot:LiveCollection|null;
};

let sharedState:SharedCollectionState={loaded:false,loadedScope:null,snapshot:null};
let sharedGeneration=0;
let inFlight:Promise<LiveCollection|null>|null=null;
let inFlightScope:string|null=null;
let activeScope=legacyScope;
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
 sharedState={
  loaded:true,
  loadedScope:snapshot?.accountScope??scope,
  snapshot,
 };
 emitShared();
}

export function loadSharedCollectionSnapshot(options?:{force?:boolean;scope?:string}):Promise<LiveCollection|null>{
 const targetScope=options?.scope??activeScope;
 activeScope=targetScope;
 const force=options?.force===true;

 if(!native){
  const qaUrl=qaFixtureUrl();
  if(!qaUrl)return Promise.resolve(sharedState.snapshot);
  if(inFlight&&!force)return inFlight;
  if(sharedState.loaded&&!force)return Promise.resolve(sharedState.snapshot);
  const run=++sharedGeneration;
  const req=fetch(qaUrl)
   .then(r=>{if(!r.ok)throw Error('QA snapshot unavailable');return r.json() as Promise<LiveCollection|null>;})
   .then(value=>{
    if(run===sharedGeneration){
     sharedState={loaded:true,loadedScope:value?.accountScope??targetScope,snapshot:value};
     emitShared();
    }
    return value;
   })
   .catch(()=>sharedState.snapshot)
   .finally(()=>{if(inFlight===req)inFlight=null;});
  inFlight=req;
  return req;
 }

 if(inFlight&&!force&&inFlightScope===targetScope){
  return inFlight;
 }

 if(!force&&sharedState.loaded&&(sharedState.loadedScope===targetScope||sharedState.snapshot?.accountScope===targetScope)){
  if(sharedState.loadedScope!==targetScope){
   sharedState={...sharedState,loadedScope:targetScope};
   emitShared();
  }
  return Promise.resolve(sharedState.snapshot);
 }

 const run=++sharedGeneration;
 inFlightScope=targetScope;
 const req=invoke<LiveCollection|null>('load_collection')
  .then(value=>{
   if(run===sharedGeneration){
    sharedState={
     loaded:true,
     loadedScope:value?(value.accountScope??legacyScope):targetScope,
     snapshot:value,
    };
    emitShared();
   }
   return value;
  })
  .finally(()=>{if(inFlight===req){inFlight=null;inFlightScope=null;}});
 inFlight=req;
 return req;
}

function attachSharedEvents(){
 if(detachEvents||typeof window==='undefined')return;
 let alive=true;
 const onNativeUpdate=()=>{if(alive)void loadSharedCollectionSnapshot({force:true}).catch(()=>{});};
 const onLocalUpdate=(event:Event)=>{
  if(!alive)return;
  if(!native&&event instanceof CustomEvent&&event.detail&&typeof event.detail==='object'&&Array.isArray((event.detail as LiveCollection).favorites)){
   publishSharedCollectionSnapshot(event.detail as LiveCollection,activeScope);
   return;
  }
  void loadSharedCollectionSnapshot({force:true}).catch(()=>{});
 };
 window.addEventListener('myframe-collection-updated',onLocalUpdate);
 const off=native?listen('collection-updated',onNativeUpdate):null;
 detachEvents=()=>{
  alive=false;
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

export function useCollectionSnapshot(){
 const {scope}=useAccounts();
 const current=useSyncExternalStore(subscribeShared,getSharedSnapshot,getSharedSnapshot);
 useEffect(()=>{
  activeScope=scope;
  void loadSharedCollectionSnapshot({scope}).catch(()=>{});
 },[scope]);
 if(!current.snapshot)return null;
 if(current.loadedScope===scope)return current.snapshot;
 if(current.snapshot.accountScope&&current.snapshot.accountScope===scope)return current.snapshot;
 return null;
}

export function ownsCircuitReward(snapshot:LiveCollection|null,name:string,id:string|undefined,steel:boolean):boolean{
 if(!snapshot)return false;
 if(!steel)return !!id&&(snapshot.counts[id]??0)>0;
 const key=name.replace(/[^a-z0-9]/gi,'').toLowerCase()+'incarnonunlocker';
 return Object.entries(snapshot.counts).some(([id,n])=>n>0&&id.includes('/IncarnonAdapters/')&&id.split('/').at(-1)?.toLowerCase()===key)||!!id&&!!snapshot.incarnon?.includes(id);
}
