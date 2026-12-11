import {useEffect,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {isMarketSessionResetError,native} from './api';
import {useMarketSession} from './MarketAccount';
import {useMarketPreferences} from './MarketPreferences';
import {marketPreferenceKey,parseMarketPreferences,saveMarketBook} from './marketPreferencesModel';
import {readStoredOrderPriceRules} from './useMarketOrderLocks';
import {resolveOrderPriceRule,sanitizeOrderPriceBound} from './marketOrderLockModel';
import {marketDisplayName} from './marketModel';
import {isManualMarketBusy,notifyMarketOrdersChanged} from './marketEvents';
import {showInfoToast,showSuccessToast} from './appToast';
import {
 MarketBulkRunner,
 backfillTopBookVariantFields,
 buildBulkPlan,
 sameBulkContext,
 type BulkContext,
 type BulkOrder,
 type BulkQuote,
} from './marketBulkModel';
import {
 evaluateBulkReprice,
 formatRepriceStrategySummary,
 selectHybridLiveVerifyTargets,
 type RepriceGuardrail,
 type SnapshotRowQuote,
} from './marketPricingStrategyModel';
import {getMarketPriceStore} from './useMarketPrices';

type Row=Record<string,any>;

const STARTUP_SETTLE_DELAY_MS=2500;
const WRITE_SPACING_MS=40;
const BOOK_CONCURRENCY=2;

const PROTECTED_GUARDRAILS=new Set<RepriceGuardrail>([
 'price-locked',
 'max-drop-exceeded',
 'buy-spike-exceeded',
 'cross-side-inversion',
 'thin-market',
]);

// Run at most once per (accountId, platform) per app launch.
const startupRepriceAttempted=new Set<string>();

function decodeOrders(value:unknown,fallbackItemId?:string):BulkOrder[]{
 if(Array.isArray(value)){
  return fallbackItemId?value.map((o:Row)=>({...o,itemId:o?.itemId??fallbackItemId} as BulkOrder)):value as BulkOrder[];
 }
 if(value&&typeof value==='object'&&Array.isArray((value as Row).sell)&&Array.isArray((value as Row).buy)){
  const mapSide=(rows:Row[],side:'sell'|'buy')=>rows.map(o=>({
   ...o,
   type:o?.type??side,
   visible:o?.visible??true,
   ...(fallbackItemId&&!o?.itemId?{itemId:fallbackItemId}:{}),
  })) as BulkOrder[];
  return [...mapSide((value as Row).sell,'sell'),...mapSide((value as Row).buy,'buy')];
 }
 throw Error('Order response format changed');
}

export function MarketAutoRepriceRuntime(){
 const {i18n}=useTranslation();
 const en=i18n.language.startsWith('en');
 const session=useMarketSession();
 const {preferences}=useMarketPreferences();

 const platform=session.platform??'pc';
 const ctx:BulkContext={accountId:session.connected?session.accountId??'':'',platform};
 const ctxRef=useRef(ctx);
 ctxRef.current=ctx;
 const enRef=useRef(en);
 enRef.current=en;

 const runnerRef=useRef<MarketBulkRunner|null>(null);
 const runningRef=useRef(false);
 const intervalMinutes=preferences.reprice.autoRepriceIntervalMinutes??0;

 useEffect(()=>{
  const wantStartup=preferences.reprice.autoRepriceOnStartup;
  const wantPeriodic=intervalMinutes>0;
  if(!native||(!wantStartup&&!wantPeriodic))return;
  if(!session.connected||session.verified!==true||!ctx.accountId)return;

  const sessionKey=`${ctx.accountId}:${ctx.platform}`;
  if(wantStartup&&!wantPeriodic&&startupRepriceAttempted.has(sessionKey))return;

  let cancelled=false;
  let committedAttempt=false;
  let startedStartupPass=false;
  const activeCtx={...ctx};
  const activeGeneration=session.sessionGeneration;

  const cancel=()=>{
   cancelled=true;
   runnerRef.current?.cancel();
  };
  window.addEventListener('market-session-changed',cancel);
  window.addEventListener('myframe-account-changed',cancel);

  const isCurrent=()=>!cancelled&&sameBulkContext(activeCtx,ctxRef.current);

  const runAutoRepricePass=async(mode:'startup'|'periodic')=>{
   if(!isCurrent()||runningRef.current||isManualMarketBusy())return;
   if(mode==='startup'){
    if(!isCurrent()||startupRepriceAttempted.has(sessionKey))return;
    startedStartupPass=true;
    startupRepriceAttempted.add(sessionKey);
   }
   runningRef.current=true;
   try{
    const livePrefs=parseMarketPreferences(localStorage.getItem(marketPreferenceKey));
    const strategy=livePrefs.reprice;
    const crossplay=livePrefs.crossplay;
    if(mode==='startup'&&!strategy.autoRepriceOnStartup){
     startupRepriceAttempted.delete(sessionKey);
     return;
    }
    if(mode==='periodic'&&(strategy.autoRepriceIntervalMinutes??0)<=0){
     return;
    }

    const request=(action:string,key='',body:Row={},forceRefresh=false,priority?:'interactive'|'bulk')=>
     invoke<{data:unknown;fetchedAt?:string}>('market_request_scoped',{
      action,
      key,
      platform:activeCtx.platform,
      body,
      expectedAccount:activeCtx.accountId,
      expectedPlatform:activeCtx.platform,
      expectedGeneration:activeGeneration??null,
      forceRefresh,
      crossplay,
      ...(priority?{priority}:{}),
     }).catch(err=>{
      if(isMarketSessionResetError(err))window.dispatchEvent(new Event('market-session-changed'));
      throw err;
     });

    const [itemsRes,mineRes]=await Promise.all([
     invoke<{data:unknown}>('market_request',{action:'items',key:'',platform:activeCtx.platform,token:'',body:{},priority:'bulk',crossplay}),
     request('mine','',{},false,'bulk'),
    ]);
    if(!isCurrent()){
     if(mode==='startup')startupRepriceAttempted.delete(sessionKey);
     return;
    }
    if(!Array.isArray(itemsRes.data)){
     if(mode==='startup')startupRepriceAttempted.delete(sessionKey);
     return;
    }

    const itemsById=new Map<string,Row>();
    for(const item of itemsRes.data as Row[]){
     if(typeof item?.id==='string')itemsById.set(item.id,item);
    }
    const allOrders=decodeOrders(mineRes.data);
    if(!allOrders.length){
     if(mode==='startup')committedAttempt=true;
     return;
    }

    const orderRules=readStoredOrderPriceRules(activeCtx.accountId,activeCtx.platform);
    const ruleFor=(order:BulkOrder)=>resolveOrderPriceRule(orderRules,order);

    const candidateOrders=allOrders.filter(order=>{
     if(ruleFor(order)?.locked)return false;
     if(strategy.sideScope==='sell'&&order.type!=='sell')return false;
     if(strategy.sideScope==='buy'&&order.type!=='buy')return false;
     if(strategy.skipHiddenOrders&&order.visible===false)return false;
     return true;
    });
    if(!candidateOrders.length){
     if(mode==='startup')committedAttempt=true;
     return;
    }

    const ownIds=new Set(allOrders.map(o=>o.id));
    const snapshotBySlug=new Map<string,SnapshotRowQuote>();
    const snapRows=getMarketPriceStore(activeCtx.platform).getSnapshot().snapshot?.rows??[];
    for(const row of snapRows){
     if(row&&typeof row.slug==='string')snapshotBySlug.set(row.slug,row as unknown as SnapshotRowQuote);
    }
    const slugToItemId=new Map<string,string>();
    for(const order of candidateOrders){
     const s=itemsById.get(order.itemId)?.slug;
     if(typeof s==='string'&&s)slugToItemId.set(s,order.itemId);
    }
    const hybridPlan=selectHybridLiveVerifyTargets({
     orders:candidateOrders,
     slugForOrder:order=>{
      const s=itemsById.get(order.itemId)?.slug;
      return typeof s==='string'&&s?s:null;
     },
     snapshotBySlug,
     ownIds,
     accountId:activeCtx.accountId,
     strategy,
     ruleForOrder:ruleFor,
    });
    if(!hybridPlan.fetchSpecs.length&&!hybridPlan.preEvaluated.size){
     if(mode==='startup')committedAttempt=true;
     return;
    }

    const books=new Map<string,BulkQuote[]>();
    const bookTimes=new Map<string,string>();
    const orderBookTimes=new Map<string,string>();
    const bookErrors=new Set<string>();
    const specs=hybridPlan.fetchSpecs;
    let nextIndex=0;
    const worker=async()=>{
     while(isCurrent()){
      const idx=nextIndex++;
      if(idx>=specs.length)return;
      const spec=specs[idx];
      try{
       const reply=await request(spec.action,spec.slug,spec.query as Row,true,'bulk');
       if(!isCurrent())return;
       const rows=backfillTopBookVariantFields(
        decodeOrders(reply.data,slugToItemId.get(spec.slug)),
        spec.action==='book_top'?spec.query:null,
       ) as BulkQuote[];
       const fetchedAt=reply.fetchedAt||new Date().toISOString();
       books.set(spec.cacheKey,rows);
       bookTimes.set(spec.cacheKey,fetchedAt);
       if(spec.action==='book'){
        saveMarketBook(localStorage,spec.slug,activeCtx.platform,rows,fetchedAt);
       }
      }catch{
       books.set(spec.cacheKey,[]);
       bookErrors.add(spec.cacheKey);
      }
     }
    };
    await Promise.all(Array.from({length:Math.min(BOOK_CONCURRENCY,specs.length)},worker));
    if(!isCurrent()){
     if(mode==='startup')startupRepriceAttempted.delete(sessionKey);
     return;
    }

    const prices=new Map<string,number|null>();
    const priceErrors=new Set<string>();
    const priceReasons=new Map<string,string>();
    const priceDetails=new Map<string,string>();
    const protectedPrices=new Map<string,number|null>();
    let protectedCount=0;
    let filteredOutliers=0;

    const curEn=enRef.current;
    for(const order of candidateOrders){
     const slug=itemsById.get(order.itemId)?.slug as string|undefined;
     const pre=hybridPlan.preEvaluated.get(order.id);
     if(pre){
      filteredOutliers+=pre.evaluation.filteredOutliers;
      if(pre.evaluation.guardrail&&PROTECTED_GUARDRAILS.has(pre.evaluation.guardrail))protectedCount++;
      prices.set(order.id,pre.evaluation.targetPrice);
      priceReasons.set(order.id,curEn?pre.evaluation.reasonEn:pre.evaluation.reasonZh);
      priceDetails.set(order.id,curEn?pre.evaluation.detailEn:pre.evaluation.detailZh);
      if(pre.fetchedAt)orderBookTimes.set(order.id,pre.fetchedAt);
      continue;
     }
     const lookupKey=hybridPlan.orderFetchKey.get(order.id)??slug??'';
     if(!slug||bookErrors.has(lookupKey)){
      priceErrors.add(order.id);
      prices.set(order.id,null);
      continue;
     }
     const ev=evaluateBulkReprice(order,books.get(lookupKey)??[],ownIds,activeCtx.accountId,strategy,ruleFor(order));
     filteredOutliers+=ev.filteredOutliers;
     if(ev.guardrail&&PROTECTED_GUARDRAILS.has(ev.guardrail))protectedCount++;
     prices.set(order.id,ev.targetPrice);
     priceReasons.set(order.id,curEn?ev.reasonEn:ev.reasonZh);
     priceDetails.set(order.id,curEn?ev.detailEn:ev.detailZh);
     if(ev.guardrail&&ev.rawTargetPrice!=null)protectedPrices.set(order.id,ev.rawTargetPrice);
     if(bookTimes.has(lookupKey))orderBookTimes.set(order.id,bookTimes.get(lookupKey)!);
    }

    const plan=buildBulkPlan('prices',candidateOrders,allOrders,activeCtx,{
     id:crypto.randomUUID(),
     createdAt:new Date().toISOString(),
     label:order=>{
      const item=itemsById.get(order.itemId);
      return item?marketDisplayName(item,undefined,curEn?'en':'zh-CN'):order.itemId;
     },
     prices,
     priceErrors,
     priceReasons,
     priceDetails,
     protectedPrices,
     scope:'all',
    });
    const strategyTag=formatRepriceStrategySummary(strategy,curEn);
    const modeLabel=mode==='startup'
     ?(curEn?'Startup auto-reprice':'启动自动调价')
     :(curEn?'Periodic auto-reprice':'定时巡检调价');
    for(const item of plan.items){
     item.source=`${modeLabel} · ${strategyTag} · ${orderBookTimes.get(item.order.id)??''}`;
    }

    const actionable=plan.items.filter(item=>item.action==='update');
    if(!actionable.length){
     if(mode==='startup'){
      committedAttempt=true;
      if(protectedCount>0){
       showInfoToast(
        curEn
         ?`WFM startup price check: all listings kept (${protectedCount} protected from abnormal swings)`
         :`WM 启动自动调价：挂单保持不变（${protectedCount} 条触发防异常单保护）`,
        undefined,
        undefined,
        {dedupeKey:`startup-reprice:${sessionKey}`},
       );
      }
     }
     return;
    }

    if(mode==='startup')committedAttempt=true;
    const runner=new MarketBulkRunner();
    runnerRef.current=runner;
    const historyKey='myframe.marketAutoReprice.history.v1:'+JSON.stringify([activeCtx.accountId,activeCtx.platform]);
    try{
     const results=await runner.run(plan,{
      context:()=>isCurrent()?activeCtx:{accountId:'',platform:''},
      wait:()=>new Promise(resolve=>setTimeout(resolve,WRITE_SPACING_MS)),
      read:async()=>decodeOrders((await request('mine','',{},false,'bulk')).data),
      validate:async item=>{
       if(!isCurrent()||isManualMarketBusy()){
        return curEn?'Yielded to manual market operation':'已让位给手动市场操作';
       }
       const liveRule=resolveOrderPriceRule(readStoredOrderPriceRules(activeCtx.accountId,activeCtx.platform),item.order);
       if(liveRule?.locked)return curEn?'Price locked':'已启用价格锁';
       if(item.action==='update'&&typeof item.body.platinum==='number'){
        const minB=sanitizeOrderPriceBound(liveRule?.minPlatinum);
        const maxB=sanitizeOrderPriceBound(liveRule?.maxPlatinum);
        if((minB!==null&&item.body.platinum<minB)||(maxB!==null&&item.body.platinum>maxB)){
         return curEn?'Order price rule updated':'订单价格边界已更新';
        }
       }
       return null;
      },
      write:item=>request(item.action!,item.order.id,item.body),
      publish:()=>{},
     });
     try{localStorage.setItem(historyKey,JSON.stringify({plan,results}));}catch{}
     const succeeded=results.filter(r=>r.status==='succeeded').length;
     if(succeeded>0){
      await notifyMarketOrdersChanged({kind:'mutated',source:mode==='startup'?'startup-auto-reprice':'periodic-auto-reprice'});
      const protectSuffix=protectedCount>0
       ?(curEn?`, ${protectedCount} protected`:`，保护跳过 ${protectedCount} 条`)
       :'';
      const baitSuffix=filteredOutliers>0
       ?(curEn?`, ${filteredOutliers} bait filtered`:`，过滤 ${filteredOutliers} 条异常单`)
       :'';
      showSuccessToast(
       curEn
        ?`WFM ${mode==='startup'?'startup':'periodic'} auto-reprice: updated ${succeeded} order${succeeded>1?'s':''}${protectSuffix}${baitSuffix}`
        :`WM ${mode==='startup'?'启动自动调价':'定时巡检调价'}完成：已同步 ${succeeded} 条订单${protectSuffix}${baitSuffix}`,
       undefined,
       undefined,
       {dedupeKey:`${mode}-reprice:${sessionKey}:${Math.floor(Date.now()/60000)}`},
      );
     }
    }finally{
     if(runnerRef.current===runner)runnerRef.current=null;
    }
   }catch{
    if(mode==='startup'&&!committedAttempt)startupRepriceAttempted.delete(sessionKey);
   }finally{
    runningRef.current=false;
   }
  };

  const startupTimer=wantStartup&&!startupRepriceAttempted.has(sessionKey)
   ?window.setTimeout(()=>{void runAutoRepricePass('startup');},STARTUP_SETTLE_DELAY_MS)
   :null;
  const periodicTimer=wantPeriodic
   ?window.setInterval(()=>{void runAutoRepricePass('periodic');},Math.max(5,intervalMinutes)*60*1000)
   :null;

  return()=>{
   if(startupTimer!==null)window.clearTimeout(startupTimer);
   if(periodicTimer!==null)window.clearInterval(periodicTimer);
   cancel();
   if(startedStartupPass){
    if(!committedAttempt)startupRepriceAttempted.delete(sessionKey);
   }
   window.removeEventListener('market-session-changed',cancel);
   window.removeEventListener('myframe-account-changed',cancel);
  };
 },[preferences.reprice.autoRepriceOnStartup,intervalMinutes,session.connected,session.verified,session.sessionGeneration,ctx.accountId,ctx.platform]);

 return null;
}
