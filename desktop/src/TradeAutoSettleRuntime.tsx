import {useEffect,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import {listen} from '@tauri-apps/api/event';
import {invoke} from '@tauri-apps/api/core';
import {isMarketSessionResetError,native} from './api';
import {useAccounts} from './AccountProvider';
import {useMarketSession,type MarketSession} from './MarketAccount';
import {useMarketPreferences} from './MarketPreferences';
import {marketPreferenceKey,parseMarketPreferences} from './marketPreferencesModel';
import {parseAccountProfiles} from './accountScopeModel';
import {fetchJsonCached} from './staticDataCache';
import {showSuccessToast} from './appToast';
import {notifyMarketOrdersChanged} from './marketEvents';
import {marketWriteDefinitelyRejected} from './marketActions';
import {
 MarketBulkRunner,
 bulkOrderFingerprint,
 sameBulkContext,
 type BulkContext,
 type BulkOrder,
 type BulkResult,
} from './marketBulkModel';
import {
 buildTradeFinishPlan,
 gameTradeCandidate,
 matchTradeFinish,
 parseGameTradeFinished,
 planSharedPartSiblingTrims,
 type FinishMarketItem,
 type GameTradeFinished,
} from './tradeFinishModel';
import type {LiveCollection} from './useCollectionSnapshot';
import {
 TradeAutoCountdown,
 autoOverlayMatches,
 autoTradeExact,
 autoTradeIdentity,
} from './tradeAutoModel';
import type {InventorySet} from './inventorySetsModel';

type Receipt={status:'inflight'|'done'|'review'|'partial'|'dismissed';at:string;results?:BulkResult[];orderIds?:string[]};
const RECEIPT_TTL_MS=24*60*60*1000;
const RECEIPT_MAX_ENTRIES=100;

function decodeOrders(data:any):BulkOrder[]{
 if(Array.isArray(data))return data;
 if(data&&typeof data==='object'&&Array.isArray(data.sell)&&Array.isArray(data.buy)){
  const mapSide=(rows:any[],side:'sell'|'buy')=>rows.map(o=>({...o,type:o?.type??side,visible:o?.visible??true}));
  return [...mapSide(data.sell,'sell'),...mapSide(data.buy,'buy')];
 }
 throw Error('市场订单格式变化');
}

function pruneReceipts(map:Record<string,Receipt>,now=Date.now()):Record<string,Receipt>{
 const entries=Object.entries(map)
  .map(([id,r])=>({id,r,ts:r&&typeof r==='object'&&typeof r.at==='string'?Date.parse(r.at):NaN}))
  .filter(e=>Number.isFinite(e.ts)&&now-e.ts<=RECEIPT_TTL_MS)
  .sort((a,b)=>b.ts-a.ts)
  .slice(0,RECEIPT_MAX_ENTRIES);
 return Object.fromEntries(entries.map(e=>[e.id,e.r]));
}

function readReceipts(key:string):Record<string,Receipt>{
 try{
  const parsed=JSON.parse(localStorage.getItem(key)??'{}');
  return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?pruneReceipts(parsed as Record<string,Receipt>):{};
 }catch{
  return {};
 }
}

/** Global background WM order auto-settlement runtime (does not require game overlay). */
export function TradeAutoSettleRuntime(){
 const {i18n}=useTranslation();
 const en=i18n.language.startsWith('en');
 const accounts=useAccounts();
 const session=useMarketSession();
 const {preferences}=useMarketPreferences();

 const platform=session.platform??'pc';
 const ctx:BulkContext={accountId:session.connected?session.accountId??'':'',platform};
 const storageKey='myframe.tradeFinish.v1:'+JSON.stringify([accounts.scope,ctx.accountId,platform]);

 const stateRef=useRef({
  en,
  accounts,
  session,
  preferences,
  ctx,
  storageKey,
 });
 stateRef.current={en,accounts,session,preferences,ctx,storageKey};

 const setsRef=useRef<InventorySet[]|null>(null);
 const marketCacheRef=useRef<{platform:string;items:FinishMarketItem[];at:number}|null>(null);
 const handledRef=useRef<Set<string>>(new Set());
 const inFlightLookupRef=useRef<Set<string>>(new Set());
 const cancelledRef=useRef<Set<string>>(new Set());
 const timersRef=useRef<Map<string,TradeAutoCountdown>>(new Map());
 const runnersRef=useRef<Map<string,MarketBulkRunner>>(new Map());
 const aliveRef=useRef(true);

 useEffect(()=>{
  aliveRef.current=true;
  const cancelAll=()=>{
   for(const timer of timersRef.current.values())timer.cancel();
   timersRef.current.clear();
   for(const runner of runnersRef.current.values())runner.cancel();
   runnersRef.current.clear();
  };
  const onExternalCancel=()=>{
   for(const eventId of timersRef.current.keys())cancelledRef.current.add(eventId);
   cancelAll();
  };
  window.addEventListener('market-session-changed',cancelAll);
  window.addEventListener('myframe-account-changed',cancelAll);
  const offCancel=native?listen('trade-auto-cancel',onExternalCancel):Promise.resolve(()=>{});
  return()=>{
   aliveRef.current=false;
   cancelAll();
   window.removeEventListener('market-session-changed',cancelAll);
   window.removeEventListener('myframe-account-changed',cancelAll);
   void offCancel.then(stop=>stop()).catch(()=>{});
  };
 },[]);

 useEffect(()=>{
  if(!native||!accounts.ready||accounts.switching||!session.connected||session.verified!==true||!ctx.accountId)return;
  const activeScope=accounts.scope;
  const activeSessionGeneration=session.sessionGeneration;
  const activeCtx={...ctx};
  const activeStorageKey=storageKey;

  const request=(action:string,key='',body:any={})=>{
   let crossplay=true;
   try{crossplay=parseMarketPreferences(localStorage.getItem(marketPreferenceKey)).crossplay;}catch{}
   return invoke<{data:any}>('market_request_scoped',{
    action,
    key,
    platform:activeCtx.platform,
    body,
    expectedAccount:activeCtx.accountId,
    expectedPlatform:activeCtx.platform,
    expectedGeneration:activeSessionGeneration??null,
    crossplay,
   }).catch(err=>{
    if(isMarketSessionResetError(err))window.dispatchEvent(new Event('market-session-changed'));
    throw err;
   });
  };

  const loadStaticData=async():Promise<{sets:InventorySet[];market:FinishMarketItem[]}>=>{
   if(!setsRef.current){
    const doc=await fetchJsonCached<{sets?:InventorySet[]}>('/inventory-sets.json');
    setsRef.current=Array.isArray(doc?.sets)?doc.sets:[];
   }
   const cached=marketCacheRef.current;
   let marketItems:FinishMarketItem[];
   if(!cached||cached.platform!==activeCtx.platform||Date.now()-cached.at>10*60*1000){
    const res=await invoke<{data:unknown}>('market_request',{action:'items',key:'',platform:activeCtx.platform,token:'',body:{}});
    if(!Array.isArray(res.data))throw Error('Unexpected market catalog format');
    marketItems=res.data as FinishMarketItem[];
    marketCacheRef.current={platform:activeCtx.platform,items:marketItems,at:Date.now()};
   }else{
    marketItems=cached.items;
   }
   return {sets:setsRef.current,market:marketItems};
  };

  const isContextEligible=(event:GameTradeFinished):boolean=>{
   if(!aliveRef.current)return false;
   if(cancelledRef.current.has(event.id))return false;
   let enabled=false;
   try{enabled=parseMarketPreferences(localStorage.getItem(marketPreferenceKey)).autoCompleteTrades;}catch{}
   if(!enabled)return false;
   const cur=stateRef.current;
   const profileName=cur.accounts.profiles.find(p=>p.accountScope===cur.accounts.scope&&!p.unassigned)?.name;
   const identity=autoTradeIdentity({
    ready:cur.accounts.ready&&!cur.accounts.switching,
    scope:cur.accounts.scope,
    profileName,
    marketName:cur.session.ingameName,
    verified:cur.session.connected&&cur.session.verified===true,
    accountId:cur.ctx.accountId,
    platform:cur.ctx.platform,
    sessionPlatform:cur.session.platform,
   });
   if(!identity)return false;
   if(cur.accounts.scope!==activeScope||cur.session.sessionGeneration!==activeSessionGeneration||!sameBulkContext(cur.ctx,activeCtx))return false;
   const age=Date.now()-Date.parse(event.capturedAt);
   if(!Number.isFinite(age)||age>15*60000||age<-60000)return false;
   return true;
  };

  const canStartAutoSettle=(event:GameTradeFinished):boolean=>{
   if(!isContextEligible(event))return false;
   const receipts=readReceipts(activeStorageKey);
   if(receipts[event.id]&&receipts[event.id].status!=='partial')return false;
   return true;
  };

  const canContinueAutoSettle=(event:GameTradeFinished):boolean=>{
   if(!isContextEligible(event))return false;
   const receipts=readReceipts(activeStorageKey);
   if(receipts[event.id]&&receipts[event.id].status!=='partial'&&receipts[event.id].status!=='inflight')return false;
   return true;
  };

  const handleTrade=async(raw:unknown)=>{
   const event=parseGameTradeFinished(raw,activeScope);
   if(!event||!event.complete||event.kind==='exchange')return;
   const attemptKey=`${activeStorageKey}:${activeSessionGeneration}:${event.id}`;
   if(handledRef.current.has(attemptKey)||inFlightLookupRef.current.has(attemptKey)||timersRef.current.has(event.id))return;
   if(!canStartAutoSettle(event))return;
   inFlightLookupRef.current.add(attemptKey);

   try{
    const [{sets,market},mineRes]=await Promise.all([
     loadStaticData(),
     request('mine'),
    ]);
    if(!canStartAutoSettle(event))return;
    const liveOrders=decodeOrders(mineRes.data);
    const candidate=gameTradeCandidate(event);
    const found=matchTradeFinish(candidate,liveOrders,market,sets,Date.now(),activeScope);
    if(found.status!=='matched'){handledRef.current.add(attemptKey);return;}
    if(!autoTradeExact(candidate,found)){handledRef.current.add(attemptKey);return;}
    const excluded=new Set(found.matches.map(m=>m.order.id));
    const alternative=matchTradeFinish(candidate,liveOrders.filter(o=>!excluded.has(o.id)),market,sets,Date.now(),activeScope);
    if(alternative.status==='matched'||alternative.status==='ambiguous'){handledRef.current.add(attemptKey);return;}

    const plan=buildTradeFinishPlan(candidate,found,activeCtx,crypto.randomUUID());
    if(!plan.completeEvent){handledRef.current.add(attemptKey);return;}

    let delayMs=3000;
    try{delayMs=parseMarketPreferences(localStorage.getItem(marketPreferenceKey)).autoTradeDelaySeconds*1000;}catch{}

    let executingOwnReceipt=false;
    const timer=new TradeAutoCountdown({
     delayMs,
     clock:{
      now:Date.now,
      set:(cb,ms)=>setTimeout(cb,ms),
      clear:id=>clearTimeout(id as ReturnType<typeof setTimeout>),
     },
     eligible:()=>executingOwnReceipt?canContinueAutoSettle(event):canStartAutoSettle(event),
     update:()=>{},
     execute:async current=>{
      timersRef.current.delete(event.id);
      if(!current()||!canStartAutoSettle(event))return;

      try{
       const overlay=await invoke<unknown>('overlay_content');
       if(autoOverlayMatches(overlay,event.id,activeScope))return;
      }catch{}

      if(!current()||!canStartAutoSettle(event))return;
      const [liveSession,profiles,latestRes]=await Promise.all([
       invoke<MarketSession>('market_session'),
       invoke('account_profiles'),
       request('mine'),
      ]);
      if(!current()||!canStartAutoSettle(event))return;

      const activeProfile=parseAccountProfiles(profiles).find(p=>p.active&&!p.unassigned);
      const validIdentity=autoTradeIdentity({
       ready:true,
       scope:activeProfile?.accountScope??'',
       profileName:activeProfile?.name,
       marketName:liveSession.ingameName,
       verified:liveSession.connected&&liveSession.verified===true,
       accountId:liveSession.accountId??'',
       platform:activeCtx.platform,
       sessionPlatform:liveSession.platform,
      });
      if(!validIdentity||activeProfile?.accountScope!==activeScope||liveSession.accountId!==activeCtx.accountId||liveSession.sessionGeneration!==activeSessionGeneration)return;

      const latestOrders=decodeOrders(latestRes.data);
      const ordersUnchanged=plan.items.every(item=>{
       const matches=latestOrders.filter(o=>o.id===item.order.id);
       return matches.length===1&&bulkOrderFingerprint(matches[0])===bulkOrderFingerprint(item.order);
      });
      if(!ordersUnchanged)return;

      const persist=(receipt:Receipt)=>{
       const next=pruneReceipts({
        ...readReceipts(activeStorageKey),
        [event.id]:{...receipt,orderIds:plan.items.map(i=>i.order.id)},
       });
       try{localStorage.setItem(activeStorageKey,JSON.stringify(next));}catch{}
      };

      const reservedIds=new Set<string>();
      const acceptedIds=new Set<string>();
      const runner=new MarketBulkRunner();
      runnersRef.current.set(event.id,runner);
      try{
       executingOwnReceipt=true;
       persist({status:'inflight',at:new Date().toISOString()});
       const result=await runner.run(plan,{
        context:()=>current()&&canContinueAutoSettle(event)?activeCtx:{accountId:'',platform:''},
        wait:()=>new Promise(r=>setTimeout(r,40)),
        read:async()=>decodeOrders((await request('mine')).data),
        validate:async()=>current()&&canContinueAutoSettle(event)?null:'Automatic completion stopped',
        reserve:async item=>{
         if(!current()||!canContinueAutoSettle(event))return 'Automatic completion stopped';
         const receipt=await invoke<{acquired:boolean;status:string}>('trade_completion_intent',{
          eventId:event.id,
          orderId:item.order.id,
          marketAccount:activeCtx.accountId,
          platform:activeCtx.platform,
          expectedScope:activeScope,
         });
         if(receipt.acquired){reservedIds.add(item.order.id);return null;}
         if(receipt.status==='accepted')acceptedIds.add(item.order.id);
         return receipt.status==='accepted'?'Already marked complete':'Existing submission pending';
        },
        unreserve:async item=>{
         if(!reservedIds.has(item.order.id))return;
         try{
          await invoke('trade_completion_result',{
           eventId:event.id,
           orderId:item.order.id,
           marketAccount:activeCtx.accountId,
           platform:activeCtx.platform,
           expectedScope:activeScope,
           outcome:'rejected',
           error:'ERR::MARKET_LOCAL_PRE_SEND_ABORT',
          });
          reservedIds.delete(item.order.id);
         }catch{}
        },
        write:async item=>{
         const fields={
          eventId:event.id,
          orderId:item.order.id,
          marketAccount:activeCtx.accountId,
          platform:activeCtx.platform,
          expectedScope:activeScope,
         };
         if(!current()||!canContinueAutoSettle(event)){
          try{
           await invoke('trade_completion_result',{...fields,outcome:'rejected',error:'ERR::MARKET_LOCAL_PRE_SEND_ABORT'});
           reservedIds.delete(item.order.id);
          }catch{}
          throw Error('ERR::MARKET_LOCAL_PRE_SEND_ABORT');
         }
         let response;
         try{
          response=await request('close',item.order.id,item.body);
         }catch(err){
          const rejected=marketWriteDefinitelyRejected(err);
          try{
           await invoke('trade_completion_result',{...fields,outcome:rejected?'rejected':'uncertain',error:String(err)});
           if(rejected)reservedIds.delete(item.order.id);
          }catch{}
          throw err;
         }
         await invoke('trade_completion_result',{...fields,outcome:'accepted',error:null});
         return response;
        },
        publish:()=>{},
       });

       const succeeded=result.filter(r=>r.status==='succeeded');
       if(!reservedIds.size&&!acceptedIds.size&&!succeeded.length){
        const next=pruneReceipts(readReceipts(activeStorageKey));
        delete next[event.id];
        try{localStorage.setItem(activeStorageKey,JSON.stringify(next));}catch{}
       }else{
        const allDone=result.every(r=>r.status==='succeeded'||acceptedIds.has(r.id));
        const nextStatus:Receipt['status']=allDone?'done':'review';
        persist({status:nextStatus,at:new Date().toISOString(),results:result});
        if(succeeded.length>0){
         let trimmedCount=0;
         if(candidate.side==='sale'){
          try{
           const [postMine,snap]=await Promise.all([
            request('mine'),
            invoke<LiveCollection|null>('load_collection'),
           ]);
           if(current()&&aliveRef.current&&snap?.complete&&snap.accountScope===activeScope){
            const postOrders=decodeOrders(postMine.data);
            const trims=planSharedPartSiblingTrims({
             candidate,
             match:found,
             remainingOrders:postOrders,
             market,
             sets,
             snapshot:snap,
             activeScope,
            });
            for(const trim of trims){
             if(!current()||!aliveRef.current)break;
             try{
              if(trim.action==='delete')await request('delete',trim.order.id,{});
              else await request('update',trim.order.id,{quantity:trim.newQuantity});
              trimmedCount++;
             }catch{}
            }
           }
          }catch{}
         }
         await notifyMarketOrdersChanged({kind:'mutated',source:'background-auto-trade'});
         const curEn=stateRef.current.en;
         const succeededIds=new Set(succeeded.map(r=>r.id));
         const summary=plan.items
          .filter(i=>succeededIds.has(i.order.id))
          .map(i=>`${i.label} ×${i.body.quantity}`)
          .join(', ');
         const trimSuffix=trimmedCount>0
          ?(curEn?` (synced ${trimmedCount} shared-part sibling order${trimmedCount===1?'':'s'})`:`（已联动修剪 ${trimmedCount} 条共用部件挂单）`)
          :'';
         showSuccessToast(
          curEn
           ?`Auto-settled WFM order: ${summary}${trimSuffix}`
           :`已自动结算 WM 订单：${summary}${trimSuffix}`,
          undefined,
          undefined,
          {dedupeKey:`bg-auto-settle:${event.id}`},
         );
        }
       }
      }finally{
       executingOwnReceipt=false;
       runnersRef.current.delete(event.id);
      }
     },
    });
    handledRef.current.add(attemptKey);
    timersRef.current.set(event.id,timer);
    timer.start();
   }catch{
   }finally{
    inFlightLookupRef.current.delete(attemptKey);
   }
  };

  const offTrade=listen('game-trade-finished',e=>{void handleTrade(e.payload);});
  void invoke<unknown[]>('game_recent_trade_finishes',{expectedScope:activeScope})
   .then(rows=>{for(const row of rows)void handleTrade(row);})
   .catch(()=>{});

  return()=>{
   void offTrade.then(stop=>stop()).catch(()=>{});
  };
 },[accounts.ready,accounts.switching,accounts.scope,session.connected,session.verified,session.sessionGeneration,ctx.accountId,ctx.platform,storageKey,preferences.autoCompleteTrades]);

 return null;
}
