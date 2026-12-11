import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,popoverMotionProps,useMotion} from './MotionProvider';
import {useEscapeHandler} from './escapeStack';
import {alecaBulkPrice,alecaCacheableSlug,type AlecaPublicPrice} from './marketAlecaModel';
import {useMarketPreferences} from './MarketPreferences';
import {readStoredOrderPriceRules,useMarketOrderLocks} from './useMarketOrderLocks';
import {clampPriceToOrderRule,formatOrderPriceRuleBadge,resolveOrderPriceRule} from './marketOrderLockModel';
import {setManualMarketBusy} from './marketEvents';
import {readMarketBook,saveMarketBook,type CraftingReserveMode} from './marketPreferencesModel';
import {
 buildCraftingReserveMap,
 buildFixStockParts,
 resolveFixOrderAvailability,
 type FixCatalogItem,
 type FixSources,
 type ReserveMap,
} from './marketInventoryFixModel';
import {fetchJsonCached} from './staticDataCache';
import type {SaleRecipe} from './saleCrafting';
import type {DemandSnapshot} from './resourceDemand';
import type {InventorySet} from './inventorySetsModel';
import {
 REPRICE_MAX_DROP_OPTIONS,
 REPRICE_OFFSET_QUICK_VALUES,
 REPRICE_PRESETS,
 clampRepriceMaxDropPercent,
 clampRepriceMinFloor,
 clampRepriceOffset,
 evaluateBulkReprice,
 evaluateScalarReprice,
 formatRepriceStrategySummary,
 matchingRepricePreset,
 selectHybridLiveVerifyTargets,
 type MarketRepriceStrategy,
 type RepriceDataSource,
 type RepriceReference,
 type RepriceSideScope,
 type SnapshotRowQuote,
} from './marketPricingStrategyModel';
import {getMarketPriceStore} from './useMarketPrices';
import {useMarketBulkDialog} from './marketBulkDialog';
import {useEffect,useMemo,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import Artwork from './Artwork';
import type {ImageItem} from './artworkModel';
import MarketIcon from './MarketIcon';
import ThemeSelect from './ThemeSelect';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {isMarketSessionResetError,native} from './api';
import {marketWriteDefinitelyRejected} from './marketActions';
import type {MarketSession} from './MarketAccount';
import {
 MarketBulkRunner,
 backfillTopBookVariantFields,
 buildBulkPlan,
 canUseGroupVisibility,
 groupVisibilityResults,
 isGroupEndpointUnsupported,
 parseInlinePriceDraft,
 resolveEffectiveBulkPriceItems,
 sameBulkContext,
 type BulkItem,
 type BulkAction,
 type BulkContext,
 type BulkOrder,
 type BulkPlan,
 type BulkResult,
 type BulkQuote,
} from './marketBulkModel';
import {marketSubtypeLabel} from './marketSpecial';
import './marketBulk.css';

type Row=Record<string,any>;
const BULK_OPTION_ICONS:Record<BulkAction,string>={
 prices:'/reference/ui/platinum.png',
 show:'/reference/ui/wfMarketIcon.png',
 hide:'/reference/ui/wfMarketIconBW.png',
 fix:'/reference/ui/warning.png',
 delete:'/reference/ui/close.png',
};

const decodeOrders=(value:unknown,en=false,fallbackItemId?:string):BulkOrder[]=>{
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
 throw Error(en?'Order response format changed; refresh and retry':'订单响应格式变化');
};

function defaultRepriceSource(
 prefSource:RepriceDataSource,
 strategy:MarketRepriceStrategy,
 platform:string,
):RepriceDataSource{
 if(prefSource==='snapshot-hybrid')return 'snapshot-hybrid';
 if(platform!=='pc')return prefSource==='local-cache'?'local-cache':'snapshot-hybrid';
 if(prefSource==='local-cache')return 'local-cache';
 if(prefSource==='live')return 'live';
 if(strategy.reference!=='lowest-credible'||strategy.antiSpoofProtection)return 'snapshot-hybrid';
 return 'aleca-public';
}

export default function MarketBulk({
 session,
 platform,
 rows,
 filtered,
 marketFor,
 artworkFor,
 label,
 owned,
 catalog,
 sources,
 setContracts,
 disabled,
 disabledReason,
 onRunning,
 onRefresh,
}:{
 session:MarketSession;
 platform:string;
 rows:Row[];
 filtered:Row[];
 marketFor:(order:Row)=>Row|undefined;
 artworkFor?:(order:Row)=>Row|undefined;
 label:(order:Row)=>string;
 owned:(order:Row,fresh?:Row)=>number|null;
 catalog?:readonly FixCatalogItem[];
 sources?:FixSources|null;
 setContracts?:readonly InventorySet[];
 disabled:boolean;
 disabledReason?:string;
 onRunning:(running:boolean)=>void;
 onRefresh:()=>Promise<void>;
}){
 const {preferences,update:updatePreferences}=useMarketPreferences();
 const motion=useMotion();
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const hasFilteredSubset=filtered.length!==rows.length;
 const [menuOpen,setMenuOpen]=useState(false),[menuAction,setMenuAction]=useState<BulkAction|null>(null);
 const menuRoot=useRef<HTMLDivElement>(null),menuToggle=useRef<HTMLButtonElement>(null);
 useEscapeHandler(menuOpen,()=>{setMenuOpen(false);menuToggle.current?.focus();});
 useEffect(()=>{
  if(!menuOpen)return;
  const outside=(e:PointerEvent)=>{
   const target=e.target as HTMLElement|null;
   if(!target)return;
   if(menuRoot.current?.contains(target))return;
   if(target.closest('.themeSelectList,.themeSelectMenu'))return;
   setMenuOpen(false);
  };
  document.addEventListener('pointerdown',outside);
  return()=>{document.removeEventListener('pointerdown',outside);};
 },[menuOpen]);

 // Per-run customizable reprice draft (pre-filled from Settings preferences).
 const [draftStrategy,setDraftStrategy]=useState<MarketRepriceStrategy>(()=>({...preferences.reprice}));
 const [draftSource,setDraftSource]=useState<RepriceDataSource>(()=>defaultRepriceSource(preferences.bulkOrderPriceSource,preferences.reprice,platform));
 const [saveStrategyAsDefault,setSaveStrategyAsDefault]=useState(false);

 // Per-run inventory fix options (synced with Inventory page crafting reserve setting).
 const [draftRespectReserve,setDraftRespectReserve]=useState<boolean>(()=>preferences.bulkFixRespectReserve);
 const [draftReserveMode,setDraftReserveMode]=useState<CraftingReserveMode>(()=>preferences.craftingReserveMode);
 const [appliedFixOptions,setAppliedFixOptions]=useState<{respectReserve:boolean;reserveMode:CraftingReserveMode}|null>(null);
 const fixRecipesRef=useRef<SaleRecipe[]|null>(null);

 const [priceSource,setPriceSource]=useState<RepriceDataSource>('live');
 const [appliedStrategy,setAppliedStrategy]=useState<MarketRepriceStrategy|null>(null);
 const [action,setAction]=useState<BulkAction>('prices');
 const [scope,setScope]=useState<'all'|'filtered'>('all');
 const [plan,setPlan]=useState<BulkPlan|null>(null);
 const [results,setResults]=useState<BulkResult[]>([]);
 const [preparing,setPreparing]=useState(false);
 const [cancellingPrepare,setCancellingPrepare]=useState(false);
 const [running,setRunning]=useState(false);
 const [cancelling,setCancelling]=useState(false);
 const [historyView,setHistoryView]=useState(false);
 const [error,setError]=useState('');
 const [prepared,setPrepared]=useState(0);
 const [totalToPrepare,setTotalToPrepare]=useState(0);

 // Interactive per-row selections & manual platinum overrides in the preview modal.
 const [checkedIds,setCheckedIds]=useState<Set<string>>(()=>new Set());
 const [priceOverrides,setPriceOverrides]=useState<Record<string,number>>({});
 const [priceDrafts,setPriceDrafts]=useState<Record<string,string>>({});
 const [planAllOrders,setPlanAllOrders]=useState<BulkOrder[]>([]);

 const activeScope:'all'|'filtered'=hasFilteredSubset?scope:'all',targetRows=activeScope==='filtered'?filtered:rows;
 const labels:Record<BulkAction,string>={
  prices:L('更新为最新价格','Update prices to latest'),
  show:activeScope==='filtered'?L('显示筛选订单','Show filtered orders'):L('显示全部订单','Show all orders'),
  hide:activeScope==='filtered'?L('隐藏筛选订单','Hide filtered orders'):L('隐藏全部订单','Hide all orders'),
  fix:L('按库存匹配数量','Match quantities to inventory'),
  delete:activeScope==='filtered'?L('移除筛选订单','Remove filtered orders'):L('移除全部订单','Remove all orders'),
 };
 const statuses:Record<string,string>={
  pending:L('待执行','Pending'),
  running:L('执行中','Running'),
  succeeded:L('成功','Succeeded'),
  unchanged:L('未变','Unchanged'),
  skipped:L('跳过','Skipped'),
  failed:L('失败','Failed'),
  uncertain:L('结果待核实','Uncertain'),
  cancelled:L('未执行','Cancelled'),
 };

 const context:BulkContext={accountId:session.connected?session.accountId??'':'',platform};
 const orderLocks=useMarketOrderLocks(context.accountId,platform);
 const contextRef=useRef(context);
 contextRef.current=context;
 const runner=useRef<MarketBulkRunner|null>(null),generation=useRef(0),alive=useRef(true),lock=useRef(false);
 const scopeKey=JSON.stringify(context);
 const dialog=useMarketBulkDialog(!!plan,running,()=>{setPlan(null);setResults([]);});

 useEffect(()=>{
  generation.current++;
  runner.current?.cancel();
  setPlan(null);
  setResults([]);
  setPreparing(false);
  setError('');
 },[scopeKey]);

 useEffect(()=>{
  alive.current=true;
  const cancel=()=>{
   generation.current++;
   runner.current?.cancel();
   setPlan(null);
   setResults([]);
  };
  window.addEventListener('market-session-changed',cancel);
  window.addEventListener('myframe-account-changed',cancel);
  return()=>{
   alive.current=false;
   cancel();
   window.removeEventListener('market-session-changed',cancel);
   window.removeEventListener('myframe-account-changed',cancel);
   onRunning(false);
  };
 },[]);

 const hasSavedHistory=useMemo(()=>{
  if(!context.accountId)return false;
  try{
   const saved=JSON.parse(localStorage.getItem('myframe.marketBulk.history.v1:'+JSON.stringify([context.accountId,context.platform]))??'null');
   return !!saved?.plan&&sameBulkContext(saved.plan.context,context)&&Array.isArray(saved.plan.items)&&Array.isArray(saved.results);
  }catch{
   return false;
  }
 },[context.accountId,context.platform,menuOpen,results.length]);

 const openMenuAction=(key:BulkAction)=>{
  if(key==='prices'){
   setDraftStrategy({...preferences.reprice});
   setDraftSource(defaultRepriceSource(preferences.bulkOrderPriceSource,preferences.reprice,platform));
   setSaveStrategyAsDefault(false);
  }else if(key==='fix'){
   setDraftRespectReserve(preferences.bulkFixRespectReserve);
   setDraftReserveMode(preferences.craftingReserveMode);
  }
  setMenuAction(key);
 };

 const wait=async()=>{};
 const request=(ctx:BulkContext,action:string,key='',body:Row={},forceRefresh=false,priority?:'interactive'|'bulk')=>
  invoke<{data:unknown;fetchedAt:string}>('market_request_scoped',{
   action,
   key,
   platform:ctx.platform,
   body,
   expectedAccount:ctx.accountId,
   expectedPlatform:ctx.platform,
   forceRefresh,
   crossplay:preferences.crossplay,
   ...(priority?{priority}:{}),
  }).catch(error=>{
   if(isMarketSessionResetError(error))window.dispatchEvent(new Event('market-session-changed'));
   throw error;
  });

 async function prepare(
  selectedAction:BulkAction=action,
  selectedScope=scope,
  repriceOverride?:{strategy:MarketRepriceStrategy;source:RepriceDataSource;saveDefault:boolean},
  fixOverride?:{respectReserve:boolean;reserveMode:CraftingReserveMode},
 ){
  const action=selectedAction,scope=selectedScope;
  if(lock.current||disabled||!native||!context.accountId)return;
  const activeStrategy=repriceOverride?.strategy??preferences.reprice;
  const activeSource:RepriceDataSource=repriceOverride?.source??preferences.bulkOrderPriceSource;
  const activeFix=fixOverride??{
   respectReserve:preferences.bulkFixRespectReserve,
   reserveMode:preferences.craftingReserveMode,
  };
  if(action==='prices'&&repriceOverride?.saveDefault){
   updatePreferences({
    reprice:{...activeStrategy},
    bulkOrderPriceSource:activeSource,
   });
  }else if(action==='fix'&&fixOverride){
   updatePreferences({
    bulkFixRespectReserve:fixOverride.respectReserve,
    craftingReserveMode:fixOverride.reserveMode,
   });
  }
  lock.current=true;
  setPreparing(true);
  setCancellingPrepare(false);
  setError('');
  setPrepared(0);
  setTotalToPrepare(0);
  setPriceSource(activeSource);
  setAppliedStrategy(action==='prices'?{...activeStrategy}:null);
  setAppliedFixOptions(action==='fix'?{...activeFix}:null);
  setPlan(null);
  setResults([]);
  setCheckedIds(new Set());
  setPriceOverrides({});
  setPriceDrafts({});
  setPlanAllOrders([]);
  setHistoryView(false);
  onRunning(true);
  setManualMarketBusy('market-bulk',true);

  const run=++generation.current,ctx={...context},current=()=>alive.current&&run===generation.current&&sameBulkContext(ctx,contextRef.current);
  try{
   const latest=decodeOrders((await request(ctx,'mine')).data,en);
   if(!current())return;
   const requested=new Set((scope==='all'?rows:filtered).map(o=>o.id));
   const inventory=action==='fix'?await invoke<Row|null>('load_collection'):null;
   let fixRecipes:SaleRecipe[]|null=null;
   if(action==='fix'&&activeFix.respectReserve){
    const idx=await fetchJsonCached<{recipes:SaleRecipe[]}>(
     '/sale-crafting-index.json',
     en?'Crafting catalog unavailable':'制造预留目录不可用',
    );
    fixRecipes=Array.isArray(idx?.recipes)?idx.recipes:null;
    fixRecipesRef.current=fixRecipes;
   }
   if(!current())return;
   const fixReserveMap:ReserveMap=action==='fix'&&activeFix.respectReserve
    ?buildCraftingReserveMap(catalog??[],fixRecipes,sources??null,(inventory as DemandSnapshot|null),activeFix.reserveMode)
    :Object.assign(new Map(),{verified:false as const});
   const selected=scope==='all'?latest:latest.filter(o=>requested.has(o.id));
   const prices=new Map<string,number|null>();
   const priceReasons=new Map<string,string>();
   const priceDetails=new Map<string,string>();
   const protectedPrices=new Map<string,number|null>();
   const counts=new Map<string,number|null>();
   const ownedDetails=new Map<string,string>();
   const books=new Map<string,BulkQuote[]>();
   const bookTimes=new Map<string,string>();
   const orderBookTimes=new Map<string,string>();
   const bookErrors=new Set<string>();
   const priceErrors=new Set<string>();
   const ownIds=new Set(latest.map(o=>o.id));
   const alecaPrices=new Map<string,AlecaPublicPrice>();
   const liveRules=readStoredOrderPriceRules(ctx.accountId,ctx.platform);
   const ruleFor=(order:BulkOrder)=>resolveOrderPriceRule(liveRules,order);

   const eligibleForQuote=(order:BulkOrder)=>{
    if(ruleFor(order)?.locked)return false;
    if(activeStrategy.sideScope==='sell'&&order.type!=='sell')return false;
    if(activeStrategy.sideScope==='buy'&&order.type!=='buy')return false;
    if(activeStrategy.skipHiddenOrders&&order.visible===false)return false;
    return true;
   };

   const hybridPreEvaluated=new Map<string,{evaluation:ReturnType<typeof evaluateBulkReprice>;fetchedAt:string}>();
   let hybridOrderFetchKey=new Map<string,string>();

   if(action==='prices'&&activeSource==='aleca-public'){
    if(ctx.platform!=='pc')throw Error(L('Aleca公开缓存源仅支持PC，请切换 WFM 实时盘口','Aleca public cache only supports PC; switch to live WFM book'));
    const slugs=[...new Set(selected.filter(eligibleForQuote).map(order=>marketFor(order)?.slug).filter((s):s is string=>typeof s==='string'&&!!s&&alecaCacheableSlug(s)))];
    setTotalToPrepare(selected.length);
    for(let i=0;i<slugs.length;i+=200){
     if(!current())return;
     const reply=await invoke<AlecaPublicPrice[]>('market_aleca_prices',{slugs:slugs.slice(i,i+200),platform:ctx.platform});
     if(!current())return;
     for(const price of reply)alecaPrices.set(price.slug,price);
    }
   }else if(action==='prices'&&(activeSource==='live'||activeSource==='snapshot-hybrid')){
    const eligibleOrders=selected.filter(eligibleForQuote);
    const snapshotBySlug=new Map<string,SnapshotRowQuote>();
    if(activeSource==='snapshot-hybrid'){
     const snapRows=getMarketPriceStore(ctx.platform).getSnapshot().snapshot?.rows??[];
     for(const row of snapRows){
      if(row&&typeof row.slug==='string')snapshotBySlug.set(row.slug,row as unknown as SnapshotRowQuote);
     }
    }
    const slugToItemId=new Map<string,string>();
    for(const order of eligibleOrders){
     const s=marketFor(order)?.slug;
     if(typeof s==='string'&&s)slugToItemId.set(s,order.itemId);
    }
    const hybridPlan=selectHybridLiveVerifyTargets({
     orders:eligibleOrders,
     slugForOrder:order=>{
      const s=marketFor(order)?.slug;
      return typeof s==='string'&&s?s:null;
     },
     snapshotBySlug,
     ownIds,
     accountId:ctx.accountId,
     strategy:activeStrategy,
     ruleForOrder:ruleFor,
    });
    for(const [orderId,entry] of hybridPlan.preEvaluated)hybridPreEvaluated.set(orderId,entry);
    hybridOrderFetchKey=hybridPlan.orderFetchKey;

    const specs=hybridPlan.fetchSpecs;
    setTotalToPrepare(specs.length);
    let nextIndex=0;
    const worker=async()=>{
     while(current()){
      const idx=nextIndex++;
      if(idx>=specs.length)return;
      const spec=specs[idx];
      try{
       const reply=await request(ctx,spec.action,spec.slug,spec.query as Row,true,'bulk');
       const rows=backfillTopBookVariantFields(
        decodeOrders(reply.data,en,slugToItemId.get(spec.slug)),
        spec.action==='book_top'?spec.query:null,
       ) as BulkQuote[];
       if(!current())return;
       books.set(spec.cacheKey,rows);
       bookTimes.set(spec.cacheKey,reply.fetchedAt||new Date().toISOString());
       if(spec.action==='book'){
        saveMarketBook(localStorage,spec.slug,ctx.platform,rows,reply.fetchedAt);
       }
      }catch{
       books.set(spec.cacheKey,[]);
       bookErrors.add(spec.cacheKey);
      }
      if(current())setPrepared(n=>n+1);
     }
    };
    await Promise.all(Array.from({length:Math.min(3,specs.length)},worker));
    if(!current())return;
   }else{
    setTotalToPrepare(selected.length);
   }

   for(const order of selected){
    if(!current())return;
    if(action==='prices'&&activeSource==='aleca-public'){
     const rule=ruleFor(order);
     const item=marketFor(order),price=alecaPrices.get(item?.slug??''),maxRank=item?.maxRank==null?null:Number(item.maxRank);
     const scalar=alecaBulkPrice(order,price,maxRank);
     const ev=evaluateScalarReprice(order,scalar,activeStrategy,rule);
     prices.set(order.id,ev.targetPrice);
     if(ev.reasonZh||ev.reasonEn)priceReasons.set(order.id,en?ev.reasonEn:ev.reasonZh);
     if(ev.detailZh||ev.detailEn)priceDetails.set(order.id,en?ev.detailEn:ev.detailZh);
     if(ev.guardrail&&ev.rawTargetPrice!=null)protectedPrices.set(order.id,ev.rawTargetPrice);
     if(price)orderBookTimes.set(order.id,price.fetchedAt);
    }else if(action==='prices'){
     const rule=ruleFor(order);
     const slug=marketFor(order)?.slug;
     if(!eligibleForQuote(order)){
      const ev=evaluateBulkReprice(order,[],ownIds,ctx.accountId,activeStrategy,rule);
      prices.set(order.id,null);
      priceReasons.set(order.id,en?ev.reasonEn:ev.reasonZh);
     }else{
      const pre=hybridPreEvaluated.get(order.id);
      if(pre){
       prices.set(order.id,pre.evaluation.targetPrice);
       if(pre.evaluation.reasonZh||pre.evaluation.reasonEn)priceReasons.set(order.id,en?pre.evaluation.reasonEn:pre.evaluation.reasonZh);
       if(pre.evaluation.detailZh||pre.evaluation.detailEn)priceDetails.set(order.id,en?pre.evaluation.detailEn:pre.evaluation.detailZh);
       if(pre.fetchedAt)orderBookTimes.set(order.id,pre.fetchedAt);
      }else{
       const lookupKey=hybridOrderFetchKey.get(order.id)??slug??'';
       if(slug&&!books.has(lookupKey)&&activeSource==='local-cache'){
        try{
         const cached=readMarketBook<BulkQuote>(localStorage,slug,ctx.platform);
         if(!cached)throw Error(L('没有新鲜本地缓存','No fresh local cache'));
         books.set(lookupKey,cached.rows);
         bookTimes.set(lookupKey,cached.fetchedAt);
        }catch{
         books.set(lookupKey,[]);
         bookErrors.add(lookupKey);
        }
       }
       if(slug&&bookErrors.has(lookupKey)){
        priceErrors.add(order.id);
        prices.set(order.id,null);
       }else{
        const ev=evaluateBulkReprice(order,lookupKey?(books.get(lookupKey)??[]):[],ownIds,ctx.accountId,activeStrategy,rule);
        prices.set(order.id,ev.targetPrice);
        if(ev.reasonZh||ev.reasonEn)priceReasons.set(order.id,en?ev.reasonEn:ev.reasonZh);
        if(ev.detailZh||ev.detailEn)priceDetails.set(order.id,en?ev.detailEn:ev.detailZh);
        if(ev.guardrail&&ev.rawTargetPrice!=null)protectedPrices.set(order.id,ev.rawTargetPrice);
        if(bookTimes.has(lookupKey))orderBookTimes.set(order.id,bookTimes.get(lookupKey)!);
       }
      }
     }
    }else if(action==='fix'){
     const rawOwned=inventory?owned(order,inventory):null;
     const resolved=resolveFixOrderAvailability({
      rawOwned,
      market:marketFor(order),
      setContracts:setContracts??[],
      reserveMap:fixReserveMap,
      respectCraftingReserve:activeFix.respectReserve,
     });
     counts.set(order.id,resolved.available);
     const detailText=en?resolved.detailEn:resolved.detailZh;
     if(detailText)ownedDetails.set(order.id,detailText);
    }
    if(current()&&activeSource!=='live'&&activeSource!=='snapshot-hybrid')setPrepared(n=>n+1);
   }
   if(!current())return;

   const stockParts=action==='fix'
    ?buildFixStockParts(latest,{
      marketFor,
      setContracts:setContracts??[],
      reserveMap:fixReserveMap,
      counts:inventory?.counts??null,
      complete:Boolean(inventory?.complete),
      respectCraftingReserve:activeFix.respectReserve,
     })
    :undefined;

   const next=buildBulkPlan(action,selected,latest,ctx,{
    id:crypto.randomUUID(),
    createdAt:new Date().toISOString(),
    label,
    prices,
    priceErrors,
    priceReasons,
    priceDetails,
    protectedPrices,
    owned:counts,
    ownedDetails,
    stockParts,
    scope,
   });
   if(action==='prices'){
    const stratLabel=formatRepriceStrategySummary(activeStrategy,en);
    for(const item of next.items){
     const srcTag=activeSource==='aleca-public'
      ?L('Aleca公开缓存','Aleca cache')
      :activeSource==='local-cache'
       ?L('本地缓存盘口','Local cached book')
       :activeSource==='snapshot-hybrid'
        ?L('混合极速（快照 + /top）','Hybrid (snapshot + /top)')
        :L('WFM 实时盘口','WFM live book');
     const bookStamp=orderBookTimes.get(item.order.id)??'';
     item.source=srcTag+' · '+stratLabel+(bookStamp?' · '+bookStamp:'');
     if(activeSource==='local-cache'&&priceErrors.has(item.order.id)){
      item.reason=L('本地缓存缺失或已过期，未生成改价','Local cache missing or expired; price unchanged');
     }
    }
   }
   const initialChecked=new Set<string>();
   for(const item of next.items){
    if(item.action)initialChecked.add(item.order.id);
   }
   setCheckedIds(initialChecked);
   setPlanAllOrders(latest);
   setPlan(next);
  }catch(e){
   if(current())setError(String(e));
  }finally{
   setManualMarketBusy('market-bulk',false);
   lock.current=false;
   if(alive.current){
    setPreparing(false);
    setCancellingPrepare(false);
    onRunning(false);
   }
  }
 }

 const effectiveItems=useMemo(()=>{
  if(!plan)return [];
  if(plan.action!=='prices'||historyView||results.length>0)return plan.items;
  const allOrders=planAllOrders.length?planAllOrders:(rows as BulkOrder[]);
  return resolveEffectiveBulkPriceItems(plan.items,allOrders,priceOverrides,checkedIds,en,orderLocks.getRule);
 },[plan,planAllOrders,rows,historyView,results.length,priceOverrides,checkedIds,en,orderLocks.getRule]);

 async function execute(){
  if(!plan||session.verified!==true||historyView||lock.current||!sameBulkContext(plan.context,contextRef.current))return;
  const executionPlan:BulkPlan=plan.action==='prices'?{...plan,items:effectiveItems}:plan;
  if(!executionPlan.items.some(i=>i.action))return;
  lock.current=true;
  setPlan(executionPlan);
  setRunning(true);
  setCancelling(false);
  setError('');
  onRunning(true);
  setManualMarketBusy('market-bulk',true);
  const task=new MarketBulkRunner();
  runner.current=task;
  const run=generation.current;
  const historyKey='myframe.marketBulk.history.v1:'+JSON.stringify([executionPlan.context.accountId,executionPlan.context.platform]);
  let lastPersistedAt=0,lastResults:BulkResult[]|null=null,persistedLatest=false;
  const persistResults=(value:BulkResult[])=>{
   try{
    localStorage.setItem(historyKey,JSON.stringify({plan:executionPlan,results:value}));
    lastPersistedAt=Date.now();
    persistedLatest=true;
   }catch{
    if(alive.current&&run===generation.current)setError(L('任务结果无法保存在本地，请保留当前页面核对','Could not save task results locally; keep this page open to review'));
   }
  };
  const publish=(value:BulkResult[])=>{
   lastResults=value;
   persistedLatest=false;
   const isTerminal=value.every(r=>r.status!=='pending'&&r.status!=='running');
   if(isTerminal||Date.now()-lastPersistedAt>=1500)persistResults(value);
   if(alive.current&&run===generation.current)setResults(value);
  };
  let cachedInventory:Row|null=null,inventoryDirty=false,stopCollectionListener:(()=>void)|null=null;
  let cachedReserveMap:ReserveMap=Object.assign(new Map(),{verified:false as const});
  const fixOpts=appliedFixOptions??{respectReserve:preferences.bulkFixRespectReserve,reserveMode:preferences.craftingReserveMode};
  try{
   if(executionPlan.action==='fix'){
    if(native)stopCollectionListener=await listen('collection-updated',()=>{inventoryDirty=true;}).catch(()=>null);
    inventoryDirty=false;
    cachedInventory=await invoke<Row|null>('load_collection');
    if(fixOpts.respectReserve){
     if(!fixRecipesRef.current){
      const idx=await fetchJsonCached<{recipes:SaleRecipe[]}>('/sale-crafting-index.json');
      fixRecipesRef.current=Array.isArray(idx?.recipes)?idx.recipes:null;
     }
     cachedReserveMap=buildCraftingReserveMap(catalog??[],fixRecipesRef.current,sources??null,(cachedInventory as DemandSnapshot|null),fixOpts.reserveMode);
    }
   }
   let fallbackToPerOrder=false;
   if(canUseGroupVisibility(executionPlan)){
    publish(groupVisibilityResults(executionPlan,'running',''));
    try{
     await request(executionPlan.context,'update_group','all',{visible:executionPlan.action==='show'});
     if(alive.current&&run===generation.current){
      publish(groupVisibilityResults(executionPlan,'succeeded',L('市场已返回成功回执（整组）','Market confirmed (group)')));
     }
    }catch(err){
     if(isGroupEndpointUnsupported(err)){
      if(task.isCancelled()||!alive.current||run!==generation.current||!sameBulkContext(executionPlan.context,contextRef.current)){
       if(alive.current&&run===generation.current){
        publish(groupVisibilityResults(executionPlan,'cancelled',L('未执行；已完成变更保留','Not run; completed changes kept')));
       }
      }else{
       fallbackToPerOrder=true;
      }
     }else if(alive.current&&run===generation.current){
      publish(groupVisibilityResults(executionPlan,marketWriteDefinitelyRejected(err)?'failed':'uncertain',String(err)));
      setError(String(err));
     }
    }
   }
   if(!canUseGroupVisibility(executionPlan)||fallbackToPerOrder){
    await task.run(executionPlan,{
     context:()=>contextRef.current,
     wait,
     read:async()=>decodeOrders((await request(executionPlan.context,'mine')).data,en),
     validate:async item=>{
      if(executionPlan.action!=='fix')return null;
       if(inventoryDirty){
        inventoryDirty=false;
        cachedInventory=await invoke<Row|null>('load_collection');
        if(fixOpts.respectReserve){
         cachedReserveMap=buildCraftingReserveMap(catalog??[],fixRecipesRef.current,sources??null,(cachedInventory as DemandSnapshot|null),fixOpts.reserveMode);
        }
       }
      const rawOwned=cachedInventory?owned(item.order,cachedInventory):null;
      const available=resolveFixOrderAvailability({
       rawOwned,
       market:marketFor(item.order),
       setContracts:setContracts??[],
       reserveMap:cachedReserveMap,
       respectCraftingReserve:fixOpts.respectReserve,
      }).available;
      return available!==item.inventoryOwned?L('库存或账号已变化，请重新预览','Inventory or account changed; preview again'):null;
     },
     write:item=>request(executionPlan.context,item.action!,item.order.id,item.body),
     publish,
    });
   }
   if(alive.current&&run===generation.current){
    try{await onRefresh();}catch(e){setError(L('任务已停止；刷新订单失败：','Task stopped; failed to refresh orders: ')+String(e));}
   }
  }catch(e){
   if(alive.current&&run===generation.current)setError(String(e));
  }finally{
   setManualMarketBusy('market-bulk',false);
   stopCollectionListener?.();
   if(lastResults&&!persistedLatest)persistResults(lastResults);
   lock.current=false;
   if(alive.current){
    setRunning(false);
    setCancelling(false);
    onRunning(false);
   }
  }
 }

 function showHistory(){
  try{
   const saved=JSON.parse(localStorage.getItem('myframe.marketBulk.history.v1:'+JSON.stringify([context.accountId,context.platform]))??'null');
   if(!saved?.plan||!sameBulkContext(saved.plan.context,context)||!Array.isArray(saved.plan.items)||saved.plan.items.length>5000||!Array.isArray(saved.results)||!Object.hasOwn(labels,saved.plan.action)){
    throw Error(L('没有可显示的本账号任务结果','No saved task results for this account'));
   }
   setMenuOpen(false);
   setHistoryView(true);
   setAppliedStrategy(null);
   setPriceSource(
    saved.plan.items.some((i:BulkItem)=>i.source?.startsWith('Aleca'))
     ?'aleca-public'
     :saved.plan.items.some((i:BulkItem)=>i.source?.includes('混合')||i.source?.includes('Hybrid'))
      ?'snapshot-hybrid'
      :saved.plan.items.some((i:BulkItem)=>i.source?.includes('本地')||i.source?.includes('Local'))
       ?'local-cache'
       :'live',
   );
   setPlan(saved.plan);
   setResults(saved.results);
  }catch(e){
   setError(String(e));
  }
 }

 const displayItems=plan?.action==='prices'?effectiveItems:(plan?.items??[]);
 const changed=displayItems.filter(i=>i.action).length;
 const editableRepricePreview=!!plan&&plan.action==='prices'&&!historyView&&!running&&results.length===0;
 const selectableIds=useMemo(()=>{
  if(!plan||plan.action!=='prices')return [] as string[];
  return plan.items
   .filter(item=>{
    const rule=orderLocks.getRule(item.order);
    if(rule?.locked)return false;
    const override=priceOverrides[item.order.id];
    const value=override!==undefined?override:(typeof item.body.platinum==='number'?clampPriceToOrderRule(item.body.platinum,rule):null);
    return value!==null&&Number.isSafeInteger(value)&&value>=1&&value<=800000&&value!==item.order.platinum;
   })
   .map(item=>item.order.id);
 },[plan,priceOverrides,orderLocks.getRule]);
 const allSelectableChecked=selectableIds.length>0&&selectableIds.every(id=>checkedIds.has(id));
 const finished=historyView||(results.length>0&&!running);

 const priceHint=plan?.action==='prices'
  ?priceSource==='aleca-public'
   ?L('Aleca 公开缓存 · 仅 0 级/满级及支持规格（已叠加偏移与降幅保护）','AlecaFrame cache · supported ranks/variants with offset & drop guard')
   :priceSource==='local-cache'
    ?L('本地缓存盘口 · 15 分钟内相同规格游戏中盘口分析','Local cached book · matching in-game quotes under 15 minutes old')
    :priceSource==='snapshot-hybrid'
     ?L('混合极速 · 快照秒筛已最优挂单，仅对需调价项直连 WFM /top 实时复核','Hybrid fast · skips optimal snapshot items, verifies changes via live WFM /top')
     :L('WFM 实时盘口 · 相同规格游戏中卖家深度分析（已启用防特殊单过滤）','Live WFM book · matching in-game depth with anti-spoof filtering')
  :plan?.action==='fix'
   ?appliedFixOptions?.respectReserve
    ?L(
      `已扣除制造预留（${appliedFixOptions.reserveMode==='favorites'?'仅收藏':'未拥有且未精通'}），只减少超出可售数量的卖单；可售为零时下架`,
      `Crafting reserves deducted (${appliedFixOptions.reserveMode==='favorites'?'favorites only':'unowned & unmastered'}); reduces sell quantities to safe sellable stock`,
     )
    :L('仅按总库存匹配（未扣除制造预留），只减少超出本次库存的卖单数量','Matching raw total stock only (crafting reserves not deducted)')
   :L('核对下列变更后执行','Review these changes before applying');

 const activeDraftPreset=matchingRepricePreset(draftStrategy);
 const referenceOptions:[RepriceReference,string][]=[
  ['lowest-credible',L('合理最低价（防压价单）','Credible lowest (anti-bait)')],
  ['second-credible',L('合理次低价（更稳健）','Second credible')],
  ['top5-average',L('前 5 有效均价','Top-5 credible average')],
  ['top5-median',L('前 5 有效中位价','Top-5 credible median')],
 ];
 const maxDropOptions=REPRICE_MAX_DROP_OPTIONS.map(pct=>[
  String(pct),
  pct===0?L('不限制','No limit'):`${pct}%`,
 ] as [string,string]);

 const toggleRowCheck=(id:string)=>{
  setCheckedIds(prev=>{
   const next=new Set(prev);
   if(next.has(id))next.delete(id);
   else next.add(id);
   return next;
  });
 };

 const toggleAllChecks=()=>{
  if(allSelectableChecked){
   setCheckedIds(new Set());
  }else{
   setCheckedIds(new Set(selectableIds));
  }
 };

 const setRowPriceOverride=(order:BulkOrder,rawValue:string)=>{
  setPriceDrafts(prev=>({...prev,[order.id]:rawValue}));
  const clamped=parseInlinePriceDraft(rawValue);
  if(clamped===null)return;
  setPriceOverrides(prev=>({...prev,[order.id]:clamped}));
  setCheckedIds(prev=>{
   const next=new Set(prev);
   if(clamped!==order.platinum)next.add(order.id);
   else next.delete(order.id);
   return next;
  });
 };

 const clearRowPriceDraft=(orderId:string)=>{
  setPriceDrafts(prev=>{
   if(!Object.hasOwn(prev,orderId))return prev;
   const next={...prev};
   delete next[orderId];
   return next;
  });
 };

 return (
  <div className="marketBulk marketBulkToolbar" ref={menuRoot}>
   <button
    ref={menuToggle}
    type="button"
    className="itemDetailsButton marketToolbarButton"
    title={disabled?disabledReason:undefined}
    aria-expanded={menuOpen}
    disabled={disabled||preparing||running}
    onClick={()=>{setMenuOpen(!menuOpen);setMenuAction(null);}}
   >
    <img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>
    {L('批量操作','Bulk actions')}
   </button>

   <AnimatePresence>
    {menuOpen&&(
      <m.div
      key="market-bulk-menu"
      className={'marketBulkMenu'+(menuAction==='prices'||menuAction==='fix'?' is-reprice':'')}
      {...popoverMotionProps(motion,'bottom')}
     >
      <div className="marketBulkHeading">
       <strong className="marketBulkHeadingTitle">
        <img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>
        {activeScope==='filtered'?L('当前筛选订单','Filtered orders'):L('全部订单','All orders')}
       </strong>
       <button className="marketIconButton" aria-label={L('关闭批量操作','Close bulk actions')} onClick={()=>{setMenuOpen(false);menuToggle.current?.focus();}}>
        <MarketIcon name="close"/>
       </button>
      </div>
      {hasFilteredSubset&&(
       <div className="marketBulkScope" role="group" aria-label={L('作用范围','Scope')}>
        <button type="button" aria-pressed={activeScope==='all'} onClick={()=>{setScope('all');setMenuAction(null);}}>{L('全部','All')} ({rows.length})</button>
        <button type="button" aria-pressed={activeScope==='filtered'} onClick={()=>{setScope('filtered');setMenuAction(null);}}>{L('当前筛选','Filtered')} ({filtered.length})</button>
       </div>
      )}
      <p>{activeScope==='filtered'?L('仅作用于当前筛选匹配的订单','Only includes listings matching current filters'):L('包含当前筛选之外的订单','Includes listings outside your current filters')}</p>

      {menuAction===null?(
       <>
        {(Object.keys(labels) as BulkAction[]).map(key=>(
         <button
          className={'marketBulkOption'+(key==='delete'?' danger':'')}
          key={key}
          disabled={!native||!context.accountId||!targetRows.length}
          onClick={()=>openMenuAction(key)}
         >
          <img className="marketBulkOptionImg" src={BULK_OPTION_ICONS[key]} alt=""/>
          <span>{labels[key]}</span>
          <MarketIcon name="arrow"/>
         </button>
        ))}
        {hasSavedHistory&&(
         <button type="button" className="marketBulkOption marketBulkHistoryBtn" onClick={showHistory}>
          <img className="marketBulkOptionImg" src="/reference/ui/wfMarketIcon.png" alt=""/>
          <span>{L('查看上次批量记录','View last bulk task result')}</span>
          <MarketIcon name="arrow"/>
         </button>
        )}
       </>
      ):menuAction==='prices'?(
       <div className="marketBulkConfirmation marketBulkRepriceForm">
        <div className="marketBulkRepriceTitle">
         <strong>{L('自定义调价策略','Custom reprice strategy')}</strong>
         <span className="marketBulkRepriceSummaryTag">{formatRepriceStrategySummary(draftStrategy,en)}</span>
        </div>

        <div className="marketBulkRepricePresets" role="group" aria-label={L('快捷策略','Quick presets')}>
         {REPRICE_PRESETS.map(preset=>(
          <button
           key={preset.id}
           type="button"
           className={'marketRepriceChip'+(activeDraftPreset===preset.id?' is-active':'')}
           aria-pressed={activeDraftPreset===preset.id}
           onClick={()=>setDraftStrategy(s=>({...s,reference:preset.reference,offsetPlatinum:preset.offsetPlatinum}))}
          >
           {en?preset.labelEn:preset.labelZh}
          </button>
         ))}
        </div>

        <div className="marketBulkRepriceField">
         <span>{L('报价来源','Quote source')}</span>
         <div className="marketBulkSegmented" role="group" aria-label={L('报价来源','Quote source')}>
          <button
           type="button"
           aria-pressed={draftSource==='snapshot-hybrid'}
           onClick={()=>setDraftSource('snapshot-hybrid')}
          >
           {L('智能混合','Hybrid /top')}
          </button>
          <button
           type="button"
           aria-pressed={draftSource==='live'}
           onClick={()=>setDraftSource('live')}
          >
           {L('WFM 全量','Live WFM')}
          </button>
          <button
           type="button"
           disabled={platform!=='pc'}
           aria-pressed={draftSource==='aleca-public'}
           onClick={()=>setDraftSource('aleca-public')}
          >
           {L('Aleca 缓存','Aleca cache')}
          </button>
         </div>
        </div>

        {draftSource==='live'||draftSource==='snapshot-hybrid'?(
         <div className="marketBulkRepriceField">
          <span>{L('基准算法','Reference')}</span>
          <ThemeSelect
           label={L('基准算法','Reference')}
           value={draftStrategy.reference}
           onChange={v=>setDraftStrategy(s=>({...s,reference:v as RepriceReference}))}
           options={referenceOptions}
          />
         </div>
        ):(
         <p className="marketBulkRepriceNote">{L('Aleca 缓存仅提供单值参考价，无法计算前 5 均价/中位价或盘口防钓鱼，仍会应用偏移与最大降幅保护。','Aleca cache only provides a single baseline; switch to Live WFM book for top-5 avg/median and full anti-spoof depth filtering.')}</p>
        )}

        <div className="marketBulkRepriceField">
         <span>{L('价格偏移','Offset')}</span>
         <div className="marketRepriceOffsetControls">
          <div className="marketRepriceQuickOffsets">
           {REPRICE_OFFSET_QUICK_VALUES.map(val=>(
            <button
             key={val}
             type="button"
             className={'marketRepriceMiniBtn'+(draftStrategy.offsetPlatinum===val?' is-active':'')}
             aria-pressed={draftStrategy.offsetPlatinum===val}
             onClick={()=>setDraftStrategy(s=>({...s,offsetPlatinum:val}))}
            >
             {val===0?(en?'0p':'持平'):`${val>0?'+':''}${val}${en?'p':'P'}`}
            </button>
           ))}
          </div>
          <div className="marketRepriceNumField is-compact">
           <input
            type="number"
            min={-50}
            max={50}
            step={1}
            aria-label={L('白金偏移','Platinum offset')}
            value={draftStrategy.offsetPlatinum}
            onChange={e=>setDraftStrategy(s=>({...s,offsetPlatinum:clampRepriceOffset(e.target.value,s.offsetPlatinum)}))}
           />
           <span>P</span>
          </div>
         </div>
        </div>

        <div className="marketBulkRepriceField">
         <span>{L('订单类型','Order sides')}</span>
         <div className="marketBulkSegmented" role="group" aria-label={L('订单类型','Order sides')}>
          {([
           ['sell',L('仅卖单','Sell')],
           ['all',L('全部','Both')],
           ['buy',L('仅买单','Buy')],
          ] as [RepriceSideScope,string][]).map(([val,text])=>(
           <button
            key={val}
            type="button"
            aria-pressed={draftStrategy.sideScope===val}
            onClick={()=>setDraftStrategy(s=>({...s,sideScope:val}))}
           >
            {text}
           </button>
          ))}
         </div>
        </div>

        <div className="marketBulkRepriceGuards">
         <label className="marketBulkSwitchRow">
          <span>{L('防特殊单 / 压价单欺骗','Anti-spoof protection')}</span>
          <input
           type="checkbox"
           role="switch"
           checked={draftStrategy.antiSpoofProtection}
           onChange={e=>setDraftStrategy(s=>({...s,antiSpoofProtection:e.target.checked}))}
          />
         </label>
         <label className="marketBulkSwitchRow">
          <span>{L('跳过已隐藏订单','Skip hidden orders')}</span>
          <input
           type="checkbox"
           role="switch"
           checked={draftStrategy.skipHiddenOrders}
           onChange={e=>setDraftStrategy(s=>({...s,skipHiddenOrders:e.target.checked}))}
          />
         </label>
         <div className="marketBulkRepriceDualRow">
          <div className="marketBulkRepriceMiniField">
           <span>{L('最大变动上限','Max swing')}</span>
           <ThemeSelect
            label={L('最大变动上限','Max swing')}
            value={String(draftStrategy.maxDropPercent)}
            onChange={v=>setDraftStrategy(s=>({...s,maxDropPercent:clampRepriceMaxDropPercent(v,s.maxDropPercent)}))}
            options={maxDropOptions}
           />
          </div>
          <div className="marketBulkRepriceMiniField">
           <span>{L('保护底价','Min floor')}</span>
           <div className="marketRepriceNumField is-compact">
            <input
             type="number"
             min={1}
             max={10000}
             step={1}
             aria-label={L('最低保护底价','Minimum platinum floor')}
             value={draftStrategy.minPlatinumFloor}
             onChange={e=>setDraftStrategy(s=>({...s,minPlatinumFloor:clampRepriceMinFloor(e.target.value,s.minPlatinumFloor)}))}
            />
            <span>P</span>
           </div>
          </div>
         </div>
         <label className="marketBulkSwitchRow is-subtle">
          <span>{L('同时保存为默认策略（同步至设置页）','Save as default strategy in Settings')}</span>
          <input
           type="checkbox"
           role="switch"
           checked={saveStrategyAsDefault}
           onChange={e=>setSaveStrategyAsDefault(e.target.checked)}
          />
         </label>
        </div>

        <div className="marketBulkConfirmActions">
         <button type="button" className="itemDetailsButton" onClick={()=>setMenuAction(null)}>{L('返回','Back')}</button>
         <button
          type="button"
          className="itemDetailsButton marketPrimary"
          onClick={()=>{
           setAction('prices');
           setScope(activeScope);
           setMenuOpen(false);
           void prepare('prices',activeScope,{
            strategy:{...draftStrategy},
            source:draftSource,
            saveDefault:saveStrategyAsDefault,
           });
          }}
         >
          {L('预览变更','Preview changes')}
         </button>
        </div>
       </div>
      ):menuAction==='fix'?(
       <div className="marketBulkConfirmation marketBulkRepriceForm">
        <div className="marketBulkRepriceTitle">
         <strong>{labels.fix}</strong>
         <span className="marketBulkRepriceSummaryTag">
          {draftRespectReserve
           ?L(`扣除制造预留 · ${draftReserveMode==='favorites'?'仅收藏':'未拥有且未精通'}`,`Deduct crafting reserves · ${draftReserveMode==='favorites'?'Favorites only':'Unowned & unmastered'}`)
           :L('按总库存匹配 · 不扣除制造预留','Raw total stock · Ignore crafting reserves')}
         </span>
        </div>
        <p className="marketBulkRepriceNote">
         {draftRespectReserve
          ?L('与「库存 → 超额挂单」口径一致：先扣除制造预留，再将卖单数量减至可安全出售数量；可售为零时自动下架。','Matches Inventory "Overlisted": subtracts crafting reserves before trimming sell orders; removes orders with 0 sellable copies.')
          :L('仅按仓库总库存数量减少卖单，不扣除未精通/未拥有装备所需的制造预留。','Reduces sell quantities against total owned stock without subtracting crafting reserves.')}
        </p>
        <div className="marketBulkRepriceGuards">
         <label className="marketBulkSwitchRow">
          <span>{L('扣除制造预留（修复超额挂单）','Deduct crafting reserves (fix overlisted)')}</span>
          <input
           type="checkbox"
           role="switch"
           checked={draftRespectReserve}
           onChange={e=>setDraftRespectReserve(e.target.checked)}
          />
         </label>
         {draftRespectReserve&&(
          <div className="marketBulkRepriceField">
           <span>{L('制造预留规则（与库存页同步）','Reserve rule (synced with Inventory)')}</span>
           <div className="marketBulkSegmented" role="group" aria-label={L('制造预留规则','Crafting reserve rule')}>
            <button
             type="button"
             aria-pressed={draftReserveMode==='unowned'}
             onClick={()=>setDraftReserveMode('unowned')}
            >
             {L('未拥有且未精通','Unowned & unmastered')}
            </button>
            <button
             type="button"
             aria-pressed={draftReserveMode==='favorites'}
             onClick={()=>setDraftReserveMode('favorites')}
            >
             {L('仅收藏','Favorites only')}
            </button>
           </div>
          </div>
         )}
        </div>
        <div className="marketBulkConfirmActions">
         <button type="button" className="itemDetailsButton" onClick={()=>setMenuAction(null)}>{L('返回','Back')}</button>
         <button
          type="button"
          className="itemDetailsButton marketPrimary"
          onClick={()=>{
           setAction('fix');
           setScope(activeScope);
           setMenuOpen(false);
           void prepare('fix',activeScope,undefined,{
            respectReserve:draftRespectReserve,
            reserveMode:draftReserveMode,
           });
          }}
         >
          {L('预览变更','Preview changes')}
         </button>
        </div>
       </div>
      ):(
       <div className="marketBulkConfirmation">
        <strong>{labels[menuAction]}?</strong>
        <p>{L(({
         show:activeScope==='filtered'?'让当前筛选的订单在 warframe.market 上可见。':'让全部订单在 warframe.market 上可见。',
         hide:activeScope==='filtered'?'保留当前筛选的订单，对其他玩家隐藏。':'保留订单，对其他玩家隐藏。',
         fix:'将卖单数量减少到最新库存数量；库存为零时移除卖单。',
         delete:activeScope==='filtered'?'从 warframe.market 删除当前筛选的订单。':'从 warframe.market 删除全部订单。',
        })[menuAction],({
         show:activeScope==='filtered'?'Make filtered orders visible on warframe.market.':'Make every order visible on warframe.market.',
         hide:activeScope==='filtered'?'Keep filtered listings, but hide them from other players.':'Keep your listings, but hide them from other players.',
         fix:'Reduce sell quantities to the copies in your latest inventory. Remove sell orders with no copies left.',
         delete:activeScope==='filtered'?'Delete the filtered orders from warframe.market.':'Delete every order from warframe.market.',
        })[menuAction])}</p>
        <div>
         <button className="itemDetailsButton" onClick={()=>setMenuAction(null)}>{L('返回','Back')}</button>
         <button
          className={'itemDetailsButton '+(menuAction==='delete'?'marketDanger':'marketPrimary')}
          onClick={()=>{
           setAction(menuAction);
           setScope(activeScope);
           setMenuOpen(false);
           void prepare(menuAction,activeScope);
          }}
         >
          {L('预览变更','Preview changes')}
         </button>
        </div>
       </div>
      )}
     </m.div>
    )}
   </AnimatePresence>

   {preparing&&(
    <span className="marketBulkPrep" role="status">
     <img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>
     <span>{cancellingPrepare?L('取消中，等待当前读取结束','Cancelling…'):L('正在读取最新订单 / 盘口','Reading orders / live books')} · {prepared}{totalToPrepare>0?`/${totalToPrepare}`:''}</span>
     <button disabled={cancellingPrepare} onClick={()=>{generation.current++;setCancellingPrepare(true);}}>{L('取消','Cancel')}</button>
    </span>
   )}
   {error&&!plan&&<span role="alert">{error}</span>}

   {createPortal(
    <AnimatePresence>
     {plan&&(
      <m.div key="market-bulk-modal" className="marketBulkShade" {...modalBackdropProps(motion)}>
       <m.section ref={dialog} role="dialog" aria-modal="true" aria-label={L('批量订单预览','Bulk order preview')} className="marketBulkDialog" {...modalPanelProps(motion)}>
        <header className="marketBulkDialogHeader">
         <div className="marketBulkBrand"><img src={BULK_OPTION_ICONS[plan.action]} alt=""/></div>
         <div className="marketBulkTitleGroup">
          <h2>{labels[plan.action]}</h2>
          <div className="marketBulkMetaPills">
           <span className="marketBulkMetaPill is-account"><img src="/reference/ui/wfMarketIcon.png" alt=""/>{session.ingameName??plan.context.accountId} · {plan.context.platform.toUpperCase()}</span>
           <span className="marketBulkMetaPill">{L(plan.items.length+' 条订单',plan.items.length+' orders')}</span>
           <span className="marketBulkMetaPill is-accent">{L(changed+' 项变更',changed+' changes')}</span>
           {plan.action==='prices'&&appliedStrategy&&(
            <span className="marketBulkMetaPill is-strategy">{formatRepriceStrategySummary(appliedStrategy,en)}</span>
           )}
           {historyView&&<span className="marketBulkMetaPill">{L('历史核对','History')}</span>}
          </div>
         </div>
         <button className="marketBulkCloseBtn" disabled={running} aria-label={L('关闭批量任务','Close bulk task')} onClick={()=>{setPlan(null);setResults([]);}}>×</button>
        </header>

        <div className="marketBulkSubBar">
         <p className="marketBulkSubtitle">{priceHint}</p>
         {editableRepricePreview&&selectableIds.length>0&&(
          <button type="button" className="marketBulkSelectAllBtn" onClick={toggleAllChecks}>
           {allSelectableChecked?L('取消全选','Uncheck all'):L('全选可变更项','Select all changes')} ({checkedIds.size}/{selectableIds.length})
          </button>
         )}
        </div>

        {plan.action==='delete'&&(
         <div className="marketBulkWarningBanner" role="alert">
          <img src="/reference/ui/warning.png" alt=""/>
          <span>{L('下列订单将从 Warframe.market 下架。','These orders will be removed from Warframe.market.')}</span>
         </div>
        )}

        <div className="marketBulkRows">
         <table>
          <thead>
           <tr>
            {editableRepricePreview&&<th className="marketBulkCheckCol">{L('选','Sel')}</th>}
            <th>{L('订单','Order')}</th>
            <th>{L('当前','Current')}</th>
            <th>{L('计划','Planned')}</th>
            <th>{L('状态 / 分析','Status / Analysis')}</th>
           </tr>
          </thead>
          <tbody>
           {displayItems.map((item,index)=>{
            const originalItem=plan.items[index];
            const result=results[index];
            const rawArt=artworkFor?.(item.order);
            const art:ImageItem|undefined=rawArt&&typeof rawArt.id==='string'?(rawArt as ImageItem):undefined;
            const statusKey=result?.status??(item.action?'pending':'skipped');
            const overrideVal=priceOverrides[item.order.id];
            const rowRule=orderLocks.getRule(item.order);
            const rowPriceLocked=rowRule?.locked===true;
            const rowRuleBadge=formatOrderPriceRuleBadge(rowRule,en);
            const effectivePlatinum=rowPriceLocked?null:(overrideVal!==undefined?overrideVal:(typeof originalItem?.body.platinum==='number'?originalItem.body.platinum:null));
            const canToggleRow=editableRepricePreview&&!rowPriceLocked&&effectivePlatinum!==null&&effectivePlatinum!==item.order.platinum;
            const delta=typeof item.body.platinum==='number'?item.body.platinum-item.order.platinum:null;
            return (
             <tr key={item.order.id} className={editableRepricePreview&&!item.action?'is-dim-row':undefined}>
              {editableRepricePreview&&(
               <td className="marketBulkCheckCol">
                <button
                 type="button"
                 role="checkbox"
                 aria-checked={canToggleRow&&checkedIds.has(item.order.id)}
                 aria-label={L('选择此订单变更','Toggle order update')}
                 disabled={!canToggleRow}
                 className={'marketBulkCheckBox'+(canToggleRow&&checkedIds.has(item.order.id)?' is-checked':'')}
                 onClick={()=>canToggleRow&&toggleRowCheck(item.order.id)}
                >
                 {canToggleRow&&checkedIds.has(item.order.id)?'✓':''}
                </button>
               </td>
              )}
              <td>
               <div className="marketBulkItemCell">
                {art?<div className="marketBulkThumb"><Artwork item={art}/></div>:null}
                <div className="marketBulkItemInfo">
                 <strong>{item.label}</strong>
                 <small>
                  <span className={'marketBulkTypeTag '+(item.order.type==='sell'?'is-sell':'is-buy')}>
                   {item.order.type==='sell'?L('卖出','Sell'):L('买入','Buy')}
                  </span>
                  {item.order.rank!=null&&<span className="marketBulkSpecTag">R{item.order.rank}</span>}
                  {item.order.subtype&&<span className="marketBulkSpecTag">{en?item.order.subtype:marketSubtypeLabel(item.order.subtype)}</span>}
                  {rowRuleBadge&&<span className="marketBulkLockTag">{rowRuleBadge}</span>}
                  {item.detail?<span className="marketBulkDetailNote">{item.detail}</span>:<span>{item.order.id}</span>}
                 </small>
                </div>
                {editableRepricePreview&&(
                 <button
                  type="button"
                  className={'marketBulkRowLockBtn'+(rowPriceLocked?' is-locked':'')}
                  aria-pressed={rowPriceLocked}
                  title={rowPriceLocked?L('解除价格锁','Unlock price'):L('永久锁定此订单价格','Lock price permanently')}
                  onClick={()=>{
                   const nextLocked=orderLocks.toggleLock(item.order);
                   if(nextLocked){
                    setCheckedIds(prev=>{const next=new Set(prev);next.delete(item.order.id);return next;});
                   }
                  }}
                 >
                  <MarketIcon name={rowPriceLocked?'lock':'unlock'}/>
                 </button>
                )}
               </div>
              </td>
              <td className="marketBulkNumCell">
               <span className="marketBulkPtVal">{item.order.platinum}<img className="marketBulkPtIcon" src="/reference/ui/platinum.png" alt=""/></span> · ×{item.order.quantity} · {item.order.visible===false?L('隐藏','Hidden'):L('显示','Visible')}
              </td>
              <td className="marketBulkNumCell" title={item.source}>
               {item.action==='delete'?(
                <span className="marketBulkPlanRemove">{L('下架','Remove')}</span>
               ):editableRepricePreview&&effectivePlatinum!==null?(
                <div className="marketBulkInlinePriceEdit">
                 <input
                  type="number"
                  min={1}
                  max={800000}
                  step={1}
                  aria-label={L('自定义目标白金','Custom target platinum')}
                  value={Object.hasOwn(priceDrafts,item.order.id)?priceDrafts[item.order.id]:String(effectivePlatinum)}
                  onChange={e=>setRowPriceOverride(item.order,e.target.value)}
                  onBlur={()=>clearRowPriceDraft(item.order.id)}
                 />
                 <img className="marketBulkPtIcon" src="/reference/ui/platinum.png" alt=""/>
                 {delta!==null&&delta!==0&&(
                  <span className={'marketBulkDelta '+(delta<0?'is-down':'is-up')}>
                   {delta>0?`+${delta}`:delta}
                  </span>
                 )}
                </div>
               ):item.body.platinum!=null?(
                <span className="marketBulkPtVal is-planned">
                 {item.body.platinum}
                 <img className="marketBulkPtIcon" src="/reference/ui/platinum.png" alt=""/>
                 {delta!==null&&delta!==0&&(
                  <span className={'marketBulkDelta '+(delta<0?'is-down':'is-up')}>
                   {delta>0?`+${delta}`:delta}
                  </span>
                 )}
                </span>
               ):item.body.quantity!=null?(
                '×'+item.body.quantity
               ):item.body.visible!==undefined?(
                item.body.visible?L('显示','Show'):L('隐藏','Hide')
               ):(
                <div className="marketBulkSkippedWrap">
                 <span className="marketBulkMuted">{item.reason}</span>
                 {editableRepricePreview&&item.protectedPrice!=null&&item.protectedPrice!==item.order.platinum&&(
                  <button
                   type="button"
                   className="marketBulkOverrideBtn"
                   onClick={()=>setRowPriceOverride(item.order,String(item.protectedPrice))}
                  >
                   {L(`仍改为 ${item.protectedPrice}P`,`Use ${item.protectedPrice}p`)}
                  </button>
                 )}
                </div>
               )}
              </td>
              <td className={'bulkStatus '+statusKey} title={result?.message??item.source}>
               <span className={'marketBulkStatusPill is-'+statusKey}>
                {result?statuses[result.status]:item.action?L('待执行','Pending'):L('跳过','Skipped')}
               </span>
               {result?.message&&<small>{result.message}</small>}
              </td>
             </tr>
            );
           })}
          </tbody>
         </table>
        </div>

        {error&&<p className="marketBulkError" role="alert">{error}</p>}
        {results.length>0&&(
         <div role="status" className="marketBulkSummary">
          {['succeeded','unchanged','skipped','failed','uncertain','cancelled'].map(status=>{
           const count=results.filter(r=>r.status===status).length;
           return <span key={status} className={'marketBulkSummaryChip is-'+status+(count===0?' is-zero':'')}>{statuses[status]} {count}</span>;
          })}
         </div>
        )}

        <footer className="marketBulkDialogFooter">
         <span>{L('取消会保留已完成变更；写请求结果不明时停止，不自动重试。','Completed changes are kept if cancelled. Uncertain writes stop the task without retrying.')}</span>
         <div className="marketBulkFooterActions">
          {running?(
           <button className="marketBulkBtn is-danger" disabled={cancelling} onClick={()=>{setCancelling(true);runner.current?.cancel();}}>
            {cancelling?L('取消中，等待当前请求结束','Cancelling…'):L('取消剩余任务','Cancel remaining')}
           </button>
          ):finished?(
           <button className="marketBulkBtn is-primary" onClick={()=>{setPlan(null);setResults([]);}}>
            {L('完成','Done')}
           </button>
          ):(
           <>
            <button className="marketBulkBtn" onClick={()=>setPlan(null)}>{L('返回','Back')}</button>
            <button
             className={'marketBulkBtn '+(plan.action==='delete'?'is-danger':'is-primary')}
             disabled={!changed||session.verified!==true||disabled||!sameBulkContext(plan.context,contextRef.current)}
             onClick={()=>void execute()}
            >
             <img className="marketBulkBtnIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>
             {L('执行 '+changed+' 项变更','Apply '+changed+' changes')}
            </button>
           </>
          )}
         </div>
        </footer>
       </m.section>
      </m.div>
     )}
    </AnimatePresence>,
    document.body,
   )}
  </div>
 );
}
