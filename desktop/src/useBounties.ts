import {useEffect,useMemo,useState} from 'react';
import {native} from './api';
import type {MarketRankingRow} from './marketRankingModel';
import {useMarketPrices} from './useMarketPrices';
import {useWorld,worldQA} from './WorldProvider';
import {
 BOUNTY_EQUIPMENT_CATEGORIES,
 BOUNTY_ITEM_ID_ALIASES,
 EMPTY_BOUNTY_RECIPE_GRAPH,
 GENERIC_BLUEPRINT_ARTWORK,
 buildBountyRecipeGraph,
 createBountySubscription,
 decodeBountyShareCode,
 defaultBountyPreferences,
 findActiveBountyMatches,
 mergeBountySubscriptions,
 nextBountyBoundaryMs,
 resolveJobMissionType,
 toggleBountyChallengeExclusion,
 toggleBountySubscriptionList,
 upsertBountySubscription,
 type BountyCatalog,
 type BountyJob,
 type BountyPreferences,
 type BountyRecipeGraph,
 type BountySubscriptionDraft,
 type BountySubscriptionTarget,
 type CatalogGraphItem,
} from './bountyModel';
import {playNotificationChime,unlockNotificationAudio} from './notificationSound';

export type BountyCatalogMeta={
 icons:Record<string,string>;
 recipeGraph:BountyRecipeGraph;
};

let catalogRequest:Promise<BountyCatalog|null>|undefined;
let catalogMetaRequest:Promise<BountyCatalogMeta>|undefined;
let previewMarketRowsRequest:Promise<MarketRankingRow[]>|undefined;

const QA_BOUNTY_PREVIEW_QUOTES:Record<string,{unitPrice:number|null;sampleCount:number|null;noOrders?:boolean}>={
 augur_secrets:{unitPrice:18,sampleCount:5},
 gladiator_finesse:{unitPrice:14,sampleCount:5},
 amars_anguish:{unitPrice:22,sampleCount:5},
 boreals_hatred:{unitPrice:15,sampleCount:5},
 niras_contempt:{unitPrice:16,sampleCount:5},
 vigilante_armaments:{unitPrice:9,sampleCount:5},
 vigilante_supplies:{unitPrice:8,sampleCount:5},
 augur_reach:{unitPrice:7,sampleCount:5},
 gladiator_might:{unitPrice:6,sampleCount:5},
 gladiator_resolve:{unitPrice:5,sampleCount:5},
 blood_rush:{unitPrice:12,sampleCount:5},
 argon_scope:{unitPrice:25,sampleCount:5},
 damaged_necramech_weapon_barrel:{unitPrice:20,sampleCount:4},
 charged_chamber:{unitPrice:4,sampleCount:5},
 ayatan_amber_star:{unitPrice:2,sampleCount:5},
 madurai_lens:{unitPrice:6,sampleCount:5},
 stretch:{unitPrice:null,sampleCount:null,noOrders:true},
};

interface CatalogIconItem extends CatalogGraphItem{
 image?:string;
}

export function loadBountyCatalog():Promise<BountyCatalog|null>{
 if(!catalogRequest){
  const req=fetch('/bounty-catalog.json')
   .then(response=>{
    if(!response.ok)throw Error('赏金目录加载失败');
    return response.json() as Promise<BountyCatalog>;
   })
   .catch(()=>{
    if(catalogRequest===req)catalogRequest=undefined;
    return null;
   });
  catalogRequest=req;
 }
 return catalogRequest;
}

export function loadBountyCatalogMeta():Promise<BountyCatalogMeta>{
 if(!catalogMetaRequest){
  const req=Promise.all([
   fetch('/catalog.json').then(response=>{
    if(!response.ok)throw Error('catalog');
    return response.json() as Promise<{items?:CatalogIconItem[]}>;
   }),
   fetch('/resource-index.json')
    .then(response=>response.ok?(response.json() as Promise<{items?:CatalogIconItem[]}>):{items:[]})
    .catch(()=>({items:[] as CatalogIconItem[]})),
  ])
   .then(([catalogData,resourceData])=>{
    const items=catalogData.items??[];
    const resourceItems=resourceData.items??[];
    const map:Record<string,string>={};
    const setPreferred=(id:string|undefined,img:string|undefined,overwriteGeneric=true)=>{
     if(!id||!img)return;
     const prev=map[id];
     if(!prev||(overwriteGeneric&&prev===GENERIC_BLUEPRINT_ARTWORK&&img!==GENERIC_BLUEPRINT_ARTWORK)){
      map[id]=img;
     }
    };

    for(const item of items){
     setPreferred(item.id,item.image);
    }
    for(const item of resourceItems){
     setPreferred(item.id,item.image);
    }
    for(const item of items){
     if(!item.id||!item.image||item.image===GENERIC_BLUEPRINT_ARTWORK)continue;
     if(!item.category||!BOUNTY_EQUIPMENT_CATEGORIES.has(item.category))continue;
     for(const part of item.displayParts??[]){
      if(part.itemId&&/Blueprint$|\/Recipes\/|\/WeaponParts\/|\/Mechs\//i.test(part.itemId)){
       setPreferred(part.itemId,item.image,true);
      }
     }
     for(const part of item.recipe?.parts??[]){
      if(part.itemId&&/Blueprint$|\/Recipes\/|\/WeaponParts\/|\/Mechs\//i.test(part.itemId)){
       setPreferred(part.itemId,item.image,true);
      }
     }
    }
    for(const item of items){
     if(!item.id||!item.image)continue;
     for(const part of item.displayParts??[]){
      setPreferred(part.itemId,item.image,false);
     }
     for(const part of item.recipe?.parts??[]){
      setPreferred(part.itemId,item.image,false);
     }
    }
    for(const [aliasId,canonicalId] of Object.entries(BOUNTY_ITEM_ID_ALIASES)){
     if(!map[aliasId]&&map[canonicalId]){
      map[aliasId]=map[canonicalId];
     }
    }

    return {
     icons:map,
     recipeGraph:buildBountyRecipeGraph(items),
    };
   })
   .catch(()=>{
    if(catalogMetaRequest===req)catalogMetaRequest=undefined;
    return {icons:{} as Record<string,string>,recipeGraph:EMPTY_BOUNTY_RECIPE_GRAPH};
   });
  catalogMetaRequest=req;
 }
 return catalogMetaRequest;
}

export function loadBountyItemIcons():Promise<Record<string,string>>{
 return loadBountyCatalogMeta().then(meta=>meta.icons);
}

export function loadPreviewMarketRows():Promise<MarketRankingRow[]>{
 if(!previewMarketRowsRequest){
  const req=fetch('/wm-prices.json')
   .then(response=>{
    if(!response.ok)throw Error(String(response.status));
    return response.json() as Promise<{rows?:MarketRankingRow[]}>;
   })
   .then(data=>Array.isArray(data.rows)?data.rows:[])
   .catch(()=>{
    if(previewMarketRowsRequest===req)previewMarketRowsRequest=undefined;
    return [] as MarketRankingRow[];
   });
  previewMarketRowsRequest=req;
 }
 return previewMarketRowsRequest;
}

export function clearBountyStaticCaches():void{
 catalogRequest=undefined;
 catalogMetaRequest=undefined;
 previewMarketRowsRequest=undefined;
}

export function useBountyCatalog(){
 const [catalog,setCatalog]=useState<BountyCatalog|null>(null);
 useEffect(()=>{
  let live=true;
  void loadBountyCatalog().then(value=>{
   if(live&&value)setCatalog(value);
  });
  return()=>{live=false;};
 },[]);
 return catalog;
}

export function useBountyCatalogMeta():BountyCatalogMeta{
 const [meta,setMeta]=useState<BountyCatalogMeta>({
  icons:{},
  recipeGraph:EMPTY_BOUNTY_RECIPE_GRAPH,
 });
 useEffect(()=>{
  let live=true;
  void loadBountyCatalogMeta().then(value=>{
   if(live)setMeta(value);
  });
  return()=>{live=false;};
 },[]);
 return meta;
}

export function useBountyItemIcons():Readonly<Record<string,string>>{
 return useBountyCatalogMeta().icons;
}

export function useBountyPriceRows():{
 rows:readonly MarketRankingRow[];
 loading:boolean;
 error:string;
 live:boolean;
}{
 const market=useMarketPrices();
 const [previewRows,setPreviewRows]=useState<readonly MarketRankingRow[]>([]);
 const [previewLoading,setPreviewLoading]=useState(false);

 useEffect(()=>{
  if(native)return;
  let live=true;
  setPreviewLoading(true);
  void loadPreviewMarketRows().then(rawRows=>{
   if(!live)return;
   const qaQuotes=worldQA&&new URLSearchParams(location.search).get('bountyPricePreview')==='1';
   const nowIso=new Date().toISOString();
   const normalized=rawRows.map(row=>{
    const qa=qaQuotes?QA_BOUNTY_PREVIEW_QUOTES[row.slug]:undefined;
    if(qa){
     return {
      ...row,
      unitPrice:qa.unitPrice,
      priceFetchedAt:qa.noOrders||qa.unitPrice!==null?nowIso:null,
      sampleCount:qa.sampleCount??undefined,
      stale:false,
      lastError:null,
     };
    }
    return {
     ...row,
     unitPrice:null,
     priceFetchedAt:null,
     sampleCount:undefined,
     stale:true,
     lastError:null,
    };
   });
   setPreviewRows(normalized);
   setPreviewLoading(false);
  });

  return()=>{live=false;};
 },[]);

 if(native){
  return {
   rows:market.snapshot?.rows??[],
   loading:market.loading,
   error:market.error,
   live:true,
  };
 }
 return {
  rows:previewRows,
  loading:previewLoading,
  error:'',
  live:worldQA&&new URLSearchParams(location.search).get('bountyPricePreview')==='1',
 };
}

export function useBounties(){
 const world=useWorld();
 const catalog=useBountyCatalog();
 const {icons:itemIcons,recipeGraph}=useBountyCatalogMeta();
 const [boundaryNow,setBoundaryNow]=useState(()=>Date.now());
 const [error,setError]=useState('');

 const bounties=world.status.bounties??[];
 const activeNow=useMemo(()=>{
  const current=Date.now();
  return current>boundaryNow?current:boundaryNow;
 },[bounties,boundaryNow]);

 useEffect(()=>{
  const nextBoundary=nextBountyBoundaryMs(bounties,activeNow);
  if(nextBoundary===null)return;
  const syncIfCrossed=()=>{
   const nowMs=Date.now();
   if(nowMs>=nextBoundary)setBoundaryNow(nowMs);
  };
  const remaining=nextBoundary-Date.now()+50;
  const maxDelay=2_147_483_000;
  const delay=Math.min(Math.max(50,remaining),maxDelay);
  const timer=setTimeout(()=>{
   if(remaining>maxDelay)setBoundaryNow(Date.now());
   else syncIfCrossed();
  },delay);
  const onVisible=()=>{
   if(typeof document!=='undefined'&&document.visibilityState==='visible'){
    syncIfCrossed();
   }
  };
  if(typeof document!=='undefined'){
   document.addEventListener('visibilitychange',onVisible);
  }
  return()=>{
   clearTimeout(timer);
   if(typeof document!=='undefined'){
    document.removeEventListener('visibilitychange',onVisible);
   }
  };
 },[bounties,activeNow]);

 const preferences=useMemo(
  ()=>({...defaultBountyPreferences(),...world.status.subscriptions.bountyPreferences}),
  [world.status.subscriptions.bountyPreferences],
 );
 const activeMatches=useMemo(
  ()=>findActiveBountyMatches(bounties,preferences,activeNow),
  [bounties,preferences,activeNow],
 );
 const canEdit=world.loaded&&!world.busy&&(native||worldQA);

 async function save(patch:Partial<BountyPreferences>){
  try{
   await world.save({
    ...world.status.subscriptions,
    bountyPreferences:{...preferences,...patch},
   });
   setError('');
   return true;
  }catch(e){
   setError(String(e));
   return false;
  }
 }

 async function toggleEnabled(){
  return save({enabled:!preferences.enabled});
 }

 async function toggleSound(){
  return save({soundEnabled:!preferences.soundEnabled});
 }

 async function toggleSubscription(target:BountySubscriptionTarget){
  const next=toggleBountySubscriptionList(preferences.subscriptions,target);
  return save({subscriptions:next.subscriptions});
 }

 async function upsertSubscription(draft:BountySubscriptionDraft){
  const next=upsertBountySubscription(preferences.subscriptions,draft);
  return save({subscriptions:next});
 }

 async function addSubscriptions(
  targets:readonly BountySubscriptionTarget[],
 ):Promise<{ok:boolean;addedCount:number;skippedCount:number}>{
  if(targets.length===0){
   return {ok:true,addedCount:0,skippedCount:0};
  }
  const nowIso=new Date().toISOString();
  const incoming=targets.map(target=>createBountySubscription(target,nowIso));
  const merged=mergeBountySubscriptions(preferences.subscriptions,incoming);
  if(merged.addedCount===0){
   return {ok:true,addedCount:0,skippedCount:merged.skippedCount};
  }
  const ok=await save({subscriptions:merged.subscriptions});
  return {
   ok,
   addedCount:ok?merged.addedCount:0,
   skippedCount:merged.skippedCount,
  };
 }

 async function importShareCode(raw:string):Promise<{ok:boolean;addedCount:number;skippedCount:number}>{
  const decoded=decodeBountyShareCode(raw);
  if(!decoded||decoded.length===0){
   return {ok:false,addedCount:0,skippedCount:0};
  }
  const merged=mergeBountySubscriptions(preferences.subscriptions,decoded);
  if(merged.addedCount===0){
   return {ok:true,addedCount:0,skippedCount:merged.skippedCount};
  }
  const ok=await save({subscriptions:merged.subscriptions});
  return {
   ok,
   addedCount:ok?merged.addedCount:0,
   skippedCount:merged.skippedCount,
  };
 }

 async function toggleChallengeExclusion(
  job:Pick<BountyJob,'syndicate'|'tierKey'|'missionType'|'challengeId'|'challengeZh'|'challengeEn'|'nodeId'>,
 ):Promise<{ok:boolean;excluded:boolean;challengeTitleZh:string;challengeTitleEn:string}>{
  const res=toggleBountyChallengeExclusion(
   preferences.subscriptions,
   {...job,missionType:resolveJobMissionType(job)},
   catalog,
  );
  if(!res.challengeIds.length){
   return {ok:false,excluded:false,challengeTitleZh:'',challengeTitleEn:''};
  }
  const ok=await save({subscriptions:res.subscriptions});
  return {
   ok,
   excluded:res.excluded,
   challengeTitleZh:res.challengeTitleZh,
   challengeTitleEn:res.challengeTitleEn,
  };
 }

 async function toggleSubscriptionEnabled(id:string){
  return save({
   subscriptions:preferences.subscriptions.map(sub=>
    sub.id===id?{...sub,enabled:!sub.enabled}:sub,
   ),
  });
 }

 async function removeSubscription(id:string){
  return save({
   subscriptions:preferences.subscriptions.filter(sub=>sub.id!==id),
  });
 }

 async function testBountyAlert(){
  try{
   unlockNotificationAudio();
   const notice=await world.testBountyNotice();
   setError('');
   return notice;
  }catch(e){
   setError(String(e));
   return null;
  }
 }

 async function previewSound(){
  unlockNotificationAudio();
  return playNotificationChime('bounty');
 }

 return {
  status:world.status,
  bounties,
  catalog,
  itemIcons,
  recipeGraph,
  preferences,
  activeMatches,
  loaded:world.loaded,
  busy:world.busy,
  testing:world.testing,
  canEdit,
  error,
  now:activeNow,
  save,
  toggleEnabled,
  toggleSound,
  toggleSubscription,
  upsertSubscription,
  addSubscriptions,
  importShareCode,
  toggleChallengeExclusion,
  toggleSubscriptionEnabled,
  removeSubscription,
  testBountyAlert,
  previewSound,
 };
}
