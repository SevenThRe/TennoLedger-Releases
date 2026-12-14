import {createPortal} from 'react-dom';
import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {MotionNumber,modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import {useMarketSession,type MarketSession} from './MarketAccount';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import {allocateListings,buildListingInventoryGuard,candidateQuoteKey,defaultListingOptions,InventoryListingRunner,listingOrdersFingerprint,listingPrice,matchesListingInventoryGuard,validateListingOptions,type ListingCandidate,type ListingOptions,type ListingQuote,type ListingResult,type ListingRow,type ListingOrder} from './inventoryListingModel';
import {assertListingSession,assertListingSnapshot,decodeListingOrders,listingContext,listingRequest,loadListingInputs,loadListingQuote,type ListingCatalogItem,type ListingInputs} from './inventoryListingService';
import {InventoryPriceContext} from './InventorySale';
import type {LiveCollection} from './useCollectionSnapshot';
import {notifyMarketOrdersChanged} from './marketEvents';
import {craftingNames} from './itemNames';
import Artwork from './Artwork';
import ThemeSelect from './ThemeSelect';
import './inventoryListing.css';

const QUOTE_PREPARE_CONCURRENCY=3;
const noopWait=async()=>{};

type PreviewFilter='active'|'warn'|'skipped';
type RowDraft={quantity?:string;price?:string};
type JournalSummary={rowName?:string;quantity?:number;price?:number|null;itemNames?:Record<string,string>};

function isDefaultConfig(o:ListingOptions,protect:boolean){
 return protect
  &&o.preferSets===defaultListingOptions.preferSets
  &&o.keepNear===defaultListingOptions.keepNear
  &&o.keepFavorites===defaultListingOptions.keepFavorites
  &&o.mode===defaultListingOptions.mode
  &&o.offset===defaultListingOptions.offset
  &&o.percent===defaultListingOptions.percent
  &&o.minimum===defaultListingOptions.minimum
  &&o.maximum===defaultListingOptions.maximum
  &&o.deviationPlat===defaultListingOptions.deviationPlat
  &&o.deviationPercent===defaultListingOptions.deviationPercent
  &&o.maxOrders===defaultListingOptions.maxOrders
  &&o.maxQuantity===defaultListingOptions.maxQuantity;
}

function estimateCandidateValue(candidate:ListingCandidate,cachedPrices:Readonly<Record<string,number>>):number{
 const lookupId=candidate.imageItemId??candidate.id;
 const direct=cachedPrices[candidate.id]??cachedPrices[lookupId];
 if(typeof direct==='number'&&Number.isFinite(direct)&&direct>0)return direct*(candidate.rank!=null&&candidate.rank>0?3:1);
 let sum=0;
 for(const p of candidate.parts){
  const rawId=p.id.includes('#rank=')?p.id.slice(0,p.id.indexOf('#rank=')):p.id;
  const unit=cachedPrices[rawId];
  if(typeof unit==='number'&&Number.isFinite(unit)&&unit>0)sum+=unit*p.quantity;
 }
 return sum;
}

function parseJournalSummary(raw:string):JournalSummary|null{
 if(!raw||raw==='Storage unavailable')return null;
 try{
  const parsed=JSON.parse(raw) as {rowName?:string;row?:{candidate?:{name?:string};quantity?:number;price?:number|null};itemNames?:Record<string,string>};
  return {
   rowName:parsed.rowName??parsed.row?.candidate?.name,
   quantity:parsed.row?.quantity,
   price:parsed.row?.price,
   itemNames:parsed.itemNames,
  };
 }catch{
  return null;
 }
}

function validateOptionsMessage(o:ListingOptions,en:boolean):string{
 try{
  validateListingOptions(o);
  return '';
 }catch{
  if(!Number.isSafeInteger(o.minimum)||o.minimum<1)return en?'Minimum price must be an integer >= 1':'最低售价需为 ≥ 1 的整数';
  if(!Number.isSafeInteger(o.maximum)||o.maximum<1||o.maximum>800000)return en?'Maximum price must be between 1 and 800,000':'最高售价需在 1–800000 之间';
  if(o.minimum>o.maximum)return en?'Minimum price cannot exceed maximum price':'最低售价不能高于最高售价';
  if(!Number.isSafeInteger(o.maxOrders)||o.maxOrders<1||o.maxOrders>100)return en?'Order limit must be between 1 and 100':'最多订单数需在 1–100 之间';
  if(!Number.isSafeInteger(o.maxQuantity)||o.maxQuantity<1||o.maxQuantity>9998)return en?'Max added quantity must be between 1 and 9,998':'每项最多追加数量需在 1–9998 之间';
  return en?'Invalid configuration values':'配置数值无效';
 }
}

function defaultScopeForTab(tab?:string):string{
 if(tab==='mod')return 'mod';
 if(tab==='arcane')return 'arcane';
 if(tab==='relics')return 'relic';
 return 'all';
}

function matchesScopeMode(c:ListingCandidate,mode:string,filteredIdSet:ReadonlySet<string>|null):boolean{
 const cat=c.listingCategory??'prime';
 if(mode==='filtered')return cat==='prime'&&c.parts.every(p=>filteredIdSet?.has(p.id));
 if(mode==='all')return cat==='prime';
 if(mode==='nonprime')return cat==='nonprime';
 if(mode==='mod')return cat==='mod';
 if(mode==='arcane')return cat==='arcane';
 if(mode==='relic')return cat==='relic';
 if(mode==='everything')return true;
 return cat==='prime';
}

export default function InventoryListing({items,filteredIds,defaultCategory,en}:{items:ListingCatalogItem[];filteredIds?:string[];defaultCategory?:string;en:boolean}){
 const L=(zh:string,english:string)=>en?english:zh,session=useMarketSession(),accounts=useAccounts(); const motion = useMotion(), { reduced } = motion,cachedPrices=useContext(InventoryPriceContext);
 const [open,setOpen]=useState(false),[options,setOptions]=useState<ListingOptions>({...defaultListingOptions}),[protect,setProtect]=useState(true),[scopeMode,setScopeMode]=useState(()=>defaultScopeForTab(defaultCategory)),[inputs,setInputs]=useState<ListingInputs|null>(null),[quotes,setQuotes]=useState<Record<string,ListingQuote>>({}),[previewAt,setPreviewAt]=useState(0),[actionableIds,setActionableIds]=useState<Set<string>>(()=>new Set()),[activeOrder,setActiveOrder]=useState<string[]>([]),[selection,setSelection]=useState<Set<string>|undefined>(),[overrides,setOverrides]=useState<Record<string,{quantity:number;price:number}>>({}),[drafts,setDrafts]=useState<Record<string,RowDraft>>({}),[postedByCandidate,setPostedByCandidate]=useState<Record<string,{quantity:number;price:number;parts:{id:string;quantity:number}[]}>>({}),[busy,setBusy]=useState(false),[running,setRunning]=useState(false),[progress,setProgress]=useState(''),[progressRatio,setProgressRatio]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState(''),[ack,setAck]=useState(false),[accountAck,setAccountAck]=useState(false),[results,setResults]=useState<ListingResult[]>([]),[journal,setJournal]=useState(''),[checkedOrders,setCheckedOrders]=useState<ListingOrder[]|null>(null),[presetName,setPresetName]=useState('Default'),[presets,setPresets]=useState<Record<string,{options:ListingOptions;protect:boolean}>>({}),[presetSaved,setPresetSaved]=useState(false),[rulesCollapsed,setRulesCollapsed]=useState(false),[rowFilter,setRowFilter]=useState<PreviewFilter>('active'),[nowTick,setNowTick]=useState(()=>Date.now());
 const latch=useRef(false),runner=useRef<InventoryListingRunner|null>(null),generation=useRef(0),alive=useRef(true),context=useRef({session,scope:accounts.scope}),dialogRef=useRef<HTMLElement|null>(null),tableRef=useRef<HTMLDivElement|null>(null),presetSavedTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 context.current={session,scope:accounts.scope};
 const key='tennoledger.inventory-listing.v1.'+JSON.stringify([session.accountId,session.platform,accounts.scope]);
 const journalKey='tennoledger.inventory-listing.v1.'+JSON.stringify([session.accountId,session.platform])+'.journal';
 const effectiveScopeMode=!filteredIds&&scopeMode==='filtered'?'all':scopeMode;
 const invalidate=()=>{generation.current++;runner.current?.cancel();setInputs(null);setQuotes({});setPreviewAt(0);setActionableIds(new Set());setActiveOrder([]);setDrafts({});setOverrides({});setPostedByCandidate({});setSelection(undefined);setResults([]);setNotice('');setAck(false);setAccountAck(false);setRulesCollapsed(false);setRowFilter('active');};
 useEffect(()=>{
  if(!filteredIds&&scopeMode==='filtered')setScopeMode('all');
 },[filteredIds,scopeMode]);
 useEffect(()=>{
  if(!open)setScopeMode(defaultScopeForTab(defaultCategory));
 },[defaultCategory,open]);
 useEffect(()=>{
  invalidate();setCheckedOrders(null);setError('');
  try{
   setJournal(localStorage.getItem(journalKey)??'');
  }catch{
   setJournal('Storage unavailable');
   setError(L('无法读取上次任务记录','Cannot read previous task'));
  }
  try{
   const stored=JSON.parse(localStorage.getItem(key+'.presets')??'{}');
   if(!stored||typeof stored!=='object'||Array.isArray(stored))setPresets({});
   else setPresets(stored);
  }catch{
   setPresets({});
  }
 },[key,session.sessionGeneration]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;runner.current?.cancel();if(presetSavedTimer.current)clearTimeout(presetSavedTimer.current);};},[]);
 useEffect(()=>{
  if(!open||!previewAt||running)return;
  setNowTick(Date.now());
  const timer=setInterval(()=>{if(alive.current)setNowTick(Date.now());},5000);
  return()=>clearInterval(timer);
 },[open,previewAt,running]);

 const itemById=useMemo(()=>new Map(items.map(i=>[i.id,i])),[items]);
 const fallbackDescribe=useMemo(()=>craftingNames(itemById,en),[itemById,en]);
 const filteredIdKey=filteredIds?filteredIds.join('\0'):'';
 const filteredIdSet=useMemo(()=>filteredIds?new Set(filteredIds):null,[filteredIdKey]);

 const candidates=useMemo(()=>inputs?.candidates.filter(c=>matchesScopeMode(c,effectiveScopeMode,filteredIdSet))??[],[inputs,effectiveScopeMode,filteredIdSet]);
 const candidateIdSet=useMemo(()=>new Set(candidates.map(c=>c.id)),[candidates]);
 const optionError=useMemo(()=>validateOptionsMessage(options,en),[options,en]);
 const preview=useMemo(()=>{if(!inputs||optionError)return null;try{return allocateListings(inputs.candidates,inputs.stock,inputs.reserved,inputs.listed,quotes,options,previewAt||Date.now(),selection??candidateIdSet,overrides);}catch{return null;}},[inputs,optionError,candidateIdSet,quotes,options,previewAt,selection,overrides]);

 const changes=preview?.rows.filter(r=>r.quantity>0)??[],warningRows=changes.filter(r=>r.warnings.length>0),warnings=warningRows.length>0;
 const oldestActiveQuoteAt=useMemo(()=>{
  let oldest=Infinity;
  for(const r of changes){
   if(r.quoteAt>0&&r.quoteAt<oldest)oldest=r.quoteAt;
  }
  return Number.isFinite(oldest)?oldest:previewAt;
 },[changes,previewAt]);
 const quotesStale=Boolean(preview&&oldestActiveQuoteAt>0&&nowTick-oldestActiveQuoteAt>120000);

 const activeOrderIndex=useMemo(()=>new Map(activeOrder.map((id,idx)=>[id,idx])),[activeOrder]);
 const activeRows=useMemo(()=>{
  if(!preview)return [];
  const rows=preview.rows.filter(r=>r.quantity>0||actionableIds.has(r.candidate.id));
  return rows.sort((a,b)=>{
   const idxA=activeOrderIndex.get(a.candidate.id);
   const idxB=activeOrderIndex.get(b.candidate.id);
   if(idxA!==undefined&&idxB!==undefined)return idxA-idxB;
   if(idxA!==undefined)return -1;
   if(idxB!==undefined)return 1;
   return Number(b.quantity>0)-Number(a.quantity>0)||Number(b.available>0)-Number(a.available>0);
  });
 },[preview,actionableIds,activeOrderIndex]);

 const skippedRows=useMemo(()=>{
  if(!preview||!inputs)return [];
  const activeSet=new Set(activeRows.map(r=>r.candidate.id));
  const rows=preview.rows.filter(r=>{
   if(activeSet.has(r.candidate.id))return false;
   if(!candidateIdSet.has(r.candidate.id))return false;
   const hasStock=r.parts.some(p=>(inputs.stock[p.id]??0)>0);
   const hasListed=r.parts.some(p=>(inputs.listed[p.id]??0)>0);
   return hasStock||hasListed||Boolean(r.candidate.blockedReason);
  });
  return rows.sort((a,b)=>Number(b.available>0)-Number(a.available>0)||Number(b.candidate.kind==='part')-Number(a.candidate.kind==='part'));
 },[preview,inputs,activeRows,effectiveScopeMode,candidateIdSet]);

 const effectiveFilter:PreviewFilter=rowFilter==='warn'&&warningRows.length===0?'active':rowFilter;
 const visibleRows=useMemo(()=>{
  if(effectiveFilter==='warn')return warningRows;
  if(effectiveFilter==='skipped')return skippedRows;
  return activeRows;
 },[effectiveFilter,activeRows,warningRows,skippedRows]);

 const switchTab=(next:PreviewFilter)=>{
  setRowFilter(next);
  if(tableRef.current)tableRef.current.scrollTop=0;
 };

 const editOptions=(next:ListingOptions)=>{
  setOptions(next);
  setAck(false);
  setAccountAck(false);
  setResults([]);
  setDrafts({});
  setError('');
 };

 async function prepare(){if(latch.current)return;latch.current=true;setBusy(true);setError('');setNotice('');setInputs(null);setQuotes({});setPreviewAt(0);setActionableIds(new Set());setActiveOrder([]);setPostedByCandidate({});setResults([]);setAck(false);setAccountAck(false);setOverrides({});setDrafts({});setSelection(undefined);setProgress('');setProgressRatio(0);const run=++generation.current,ctx={session:{...session},scope:accounts.scope};
  try{if(!native)throw Error('Desktop app required');validateListingOptions(options);assertListingSession(ctx.session);const data=await loadListingInputs(items,en,ctx.session,ctx.scope,protect);const loaded:Record<string,ListingQuote>={};
   const eligible=data.candidates.filter(c=>matchesScopeMode(c,effectiveScopeMode,filteredIdSet)&&!c.blockedReason&&c.parts.every(p=>data.stock[p.id]!=null&&data.reserved[p.id]!=null&&data.stock[p.id]!-data.reserved[p.id]!-(data.listed[p.id]??0)>=p.quantity));
   const estimatedValue=new Map(eligible.map(c=>[c.id,estimateCandidateValue(c,cachedPrices)]));
   eligible.sort((a,b)=>{
    const kindOrder=options.preferSets?Number(b.kind==='set')-Number(a.kind==='set'):Number(a.kind==='set')-Number(b.kind==='set');
    if(kindOrder!==0)return kindOrder;
    const valDiff=(estimatedValue.get(b.id)??0)-(estimatedValue.get(a.id)??0);
    if(valDiff!==0)return valDiff;
    return a.id.localeCompare(b.id);
   });
   const limited=eligible.length>100;
   eligible.splice(100);
   const notices:string[]=[...data.orderWarnings];
   if(limited)notices.push(L('已按估价优先核价前 100 项，其余项不会发布；可用当前部件筛选缩小范围','Quoted the top 100 candidates by estimated value; remaining items will not post. Narrow the part filter if needed'));
   let nextIndex=0,doneCount=0,failedQuotes=0,firstQuoteError='';
   const worker=async()=>{
    while(run===generation.current&&alive.current){
     const idx=nextIndex++;
     if(idx>=eligible.length)return;
     const candidate=eligible[idx];
     try{
      const quote=await loadListingQuote(candidate,ctx.session);
      if(run===generation.current&&alive.current)loaded[candidateQuoteKey(candidate)]=quote;
     }catch(err){
      failedQuotes++;
      if(!firstQuoteError)firstQuoteError=err instanceof Error?err.message:String(err);
     }
     if(run===generation.current&&alive.current){
      doneCount++;
      setProgress(`${doneCount} / ${eligible.length}`);
      setProgressRatio(eligible.length?doneCount/eligible.length:1);
     }
    }
   };
   await Promise.all(Array.from({length:Math.min(QUOTE_PREPARE_CONCURRENCY,eligible.length)},worker));
   if(run!==generation.current||!alive.current)return;
   if(run!==generation.current||listingContext(ctx.session)!==listingContext(context.current.session)||ctx.scope!==context.current.scope)throw Error('Account changed');
   if(failedQuotes>0)notices.push(L(`有 ${failedQuotes} 项报价拉取失败（已跳过）：${firstQuoteError}`,`${failedQuotes} quote lookups failed (skipped): ${firstQuoteError}`));
   const builtAt=Date.now();
   const scopedCandidates=data.candidates.filter(c=>matchesScopeMode(c,effectiveScopeMode,filteredIdSet));
   const initialPlan=allocateListings(data.candidates,data.stock,data.reserved,data.listed,loaded,options,builtAt,new Set(scopedCandidates.map(c=>c.id)),{});
   const initialActiveRows=initialPlan.rows.filter(r=>r.quantity>0);
   const initialActive=new Set(initialActiveRows.map(r=>r.candidate.id));
   setInputs(data);setQuotes(loaded);setPreviewAt(builtAt);setNowTick(builtAt);setActionableIds(initialActive);setActiveOrder(initialActiveRows.map(r=>r.candidate.id));setNotice(notices.join(' · '));setProgress('');setProgressRatio(0);setRowFilter(initialActive.size>0?'active':'skipped');setRulesCollapsed(true);
   if(tableRef.current)tableRef.current.scrollTop=0;
  }catch(e){setError(String(e));}finally{latch.current=false;if(alive.current)setBusy(false);}
 }

 async function execute(){if(latch.current||!inputs||!preview||!changes.length||(needsAccountConfirm&&!accountAck)||(warnings&&!ack)||journal)return;latch.current=true;setRunning(true);setError('');setResults([]);setPostedByCandidate({});
  let anyMutated=false;
  try{
   const frozen=structuredClone(inputs),rows=structuredClone(changes),ctx=frozen.session;let expected=structuredClone(frozen.orders);const task=new InventoryListingRunner();runner.current=task;
   const activeQuotes:Record<string,ListingQuote>={...quotes};
   const activeOverrides=structuredClone(overrides);
   const inventoryGuard=buildListingInventoryGuard(frozen.snapshot,rows,frozen.parentByCandidateId,options.keepFavorites);
   const writeJournal=(row:ListingRow|null)=>{if(row){const value=JSON.stringify({at:new Date().toISOString(),account:ctx.accountId,platform:ctx.platform,scope:frozen.scope,rowName:row.candidate.name,row,orders:expected,itemNames:frozen.marketNamesByItemId});localStorage.setItem(journalKey,value);setJournal(value);}else{localStorage.removeItem(journalKey);setJournal('');}};
   const read=async()=>decodeListingOrders((await listingRequest(ctx,'mine')).data);
   const recordPosted=(row:ListingRow)=>{if(alive.current)setPostedByCandidate(prev=>({...prev,[row.candidate.id]:{quantity:row.quantity,price:row.price??0,parts:row.parts}}));};
   let firstValidation=true;
   const validate=async(_currentRow:ListingRow)=>{
    if(listingContext(ctx)!==listingContext(context.current.session)||frozen.scope!==context.current.scope)throw Error('账号已变化 / Account changed');
    const live=await invoke<MarketSession>('market_session');
    if(listingContext(live)!==listingContext(ctx))throw Error('会话已变化 / Session changed');
    const snap=await invoke<LiveCollection|null>('load_collection');
    assertListingSnapshot(snap,frozen.scope,Date.now(),Boolean(frozen.offlineSnapshotAllowed));
    if(!matchesListingInventoryGuard(snap,inventoryGuard))throw Error('待上架物品库存或保留状态已变化，请重新预览 / Listed item inventory changed');
    if(firstValidation){
     if(listingOrdersFingerprint(await read())!==listingOrdersFingerprint(expected))throw Error('订单已变化，请重新预览 / Orders changed');
     const now=Date.now();
     for(const r of rows){
      const qKey=candidateQuoteKey(r.candidate);
      const old=activeQuotes[qKey];
      if(old&&Number.isFinite(old.at)&&old.at<=now+5000&&now-old.at<=120000)continue;
      const q=await loadListingQuote(r.candidate,ctx);
      const refreshed=listingPrice(q,options,Date.now());
      if(!Number.isFinite(q.at)||Date.now()-q.at>120000||refreshed.reference===null)throw Error(L(`「${r.candidate.name}」报价已过期且当前无可用报价，请重新预览`,`Quote expired with no eligible offers for ${r.candidate.name}; rebuild preview`));
      if(!activeOverrides[r.candidate.id]&&refreshed.price!==r.price)throw Error(L(`「${r.candidate.name}」参考定价已变化（${r.price}P → ${refreshed.price}P），请重新预览`,`Price changed for ${r.candidate.name} (${r.price}P → ${refreshed.price}P); rebuild preview`));
      activeQuotes[qKey]=q;
     }
     firstValidation=false;
    }
   };
   await task.run(rows,{wait:noopWait,validate,journal:writeJournal,publish:r=>{if(alive.current)setResults(r);},reconcile:async(row)=>{
    const observed=await read();
    setCheckedOrders(observed);
    const wantRank=row.candidate.rank??null,wantSub=row.candidate.subtype??null;
    const existing=expected.filter(o=>o.type==='sell'&&o.itemId===row.candidate.itemId&&(o.rank??null)===wantRank&&(o.subtype??null)===wantSub);
    if(existing.length===1){
     const wantQty=existing[0].quantity+row.quantity;
     const matched=observed.find(o=>o.id===existing[0].id&&o.itemId===row.candidate.itemId&&o.type==='sell'&&o.quantity===wantQty&&o.platinum===row.price&&(o.rank??null)===wantRank&&(o.subtype??null)===wantSub&&o.visible!==false);
     if(matched){expected=observed;recordPosted(row);return {id:matched.id};}
     return null;
    }
    const expectedIds=new Set(expected.map(o=>o.id));
    const created=observed.filter(o=>!expectedIds.has(o.id)&&o.itemId===row.candidate.itemId&&o.type==='sell'&&o.quantity===row.quantity&&o.platinum===row.price&&(o.rank??null)===wantRank&&(o.subtype??null)===wantSub&&o.visible!==false);
    if(created.length===1){expected=observed;recordPosted(row);return {id:created[0].id};}
    return null;
   },write:async(row)=>{
    const wantRank=row.candidate.rank??null,wantSub=row.candidate.subtype??null;
    const existing=expected.filter(o=>o.type==='sell'&&o.itemId===row.candidate.itemId&&(o.rank??null)===wantRank&&(o.subtype??null)===wantSub);
    if(existing.length>1||existing.some(o=>(o.perTrade??1)!==1||o.charges!=null||o.amberStars!=null||o.cyanStars!=null))throw Error('已有订单规格不明确 / Ambiguous existing order');
    const quantity=(existing[0]?.quantity??0)+row.quantity;if(quantity>9998)throw Error('订单总数量超过上限 / Quantity exceeds limit');
    const wasHidden=existing[0]?.visible===false;
    const body=existing.length
     ?{quantity,platinum:row.price,...(wasHidden?{visible:true}:{})}
     :{itemId:row.candidate.itemId,type:'sell',quantity,platinum:row.price,visible:true,...(wantRank!=null?{rank:wantRank}:{}),...(wantSub!=null?{subtype:wantSub}:{})};
    const response=await listingRequest(ctx,existing.length?'update':'create',existing[0]?.id??'',body,{inventory:inventoryGuard,orders:expected});anyMutated=true;
    const value=response.data as Partial<ListingOrder>&{id?:string}|null;
    if(!value?.id||(existing[0]&&value.id!==existing[0].id))throw Error('订单回执无效 / Invalid receipt');
    const baseline=expected.filter(o=>o.id!==value.id);if(!existing.length&&baseline.length!==expected.length)throw Error('重复回执 / Duplicate receipt');
    const directConfirmed=value.itemId===row.candidate.itemId&&value.type==='sell'&&value.quantity===quantity&&value.platinum===row.price&&(value.rank??null)===wantRank&&(value.subtype??null)===wantSub&&value.visible!==false;
    if(directConfirmed){
     const nextOrder:ListingOrder={
      id:value.id,
      itemId:row.candidate.itemId,
      type:'sell',
      quantity,
      platinum:row.price!,
      visible:true,
      rank:value.rank??wantRank,
      subtype:value.subtype??wantSub,
      perTrade:value.perTrade??1,
      charges:value.charges??null,
      amberStars:value.amberStars??null,
      cyanStars:value.cyanStars??null,
     };
     expected=existing.length?expected.map(o=>o.id===value.id?nextOrder:o):[...expected,nextOrder];
    }else{
     const observed=await read();
     const confirmed=observed.find(o=>o.id===value.id&&o.itemId===row.candidate.itemId&&o.type==='sell'&&o.quantity===quantity&&o.platinum===row.price&&(o.rank??null)===wantRank&&(o.subtype??null)===wantSub&&o.visible!==false);
     if(!confirmed)throw Error('回执后订单核对不一致 / Post-write mismatch');
     expected=observed;
    }
    recordPosted(row);
    return {id:value.id};
   }});
  }catch(e){setError(String(e));}finally{if(anyMutated)void notifyMarketOrdersChanged({kind:'mutated',source:'inventory-listing'});runner.current=null;latch.current=false;if(alive.current)setRunning(false);}
 }

 const close=()=>{if(!running&&!busy){setOpen(false);setScopeMode('all');invalidate();}};
 useEscapeHandler(open&&!running&&!busy,close);
 useFocusTrap(open,dialogRef,{autoFocus:false});

 const activeProfile=accounts.profiles.find(p=>p.accountScope===accounts.scope);
 const accountMismatch=Boolean(activeProfile?.name&&session.ingameName&&activeProfile.name.trim().toLowerCase()!==session.ingameName.trim().toLowerCase());
 const needsAccountConfirm=accountMismatch;
 const postedByPart=useMemo(()=>{
  const counts:Record<string,number>={};
  for(const entry of Object.values(postedByCandidate)){
   for(const p of entry.parts)counts[p.id]=(counts[p.id]??0)+p.quantity*entry.quantity;
  }
  return counts;
 },[postedByCandidate]);
 const postedCount=results.filter(r=>r.state==='success').length;
 const failedCount=results.filter(r=>r.state==='failed').length;
 const uncertainCount=results.filter(r=>r.state==='uncertain').length;
 const cancelledCount=results.filter(r=>r.state==='cancelled').length;
 const postedTotalPlat=useMemo(()=>Object.values(postedByCandidate).reduce((sum,e)=>sum+e.quantity*e.price,0),[postedByCandidate]);
 const anyResultMutated=results.some(r=>r.state==='success'||r.state==='uncertain'||r.state==='sending');
 const runFinished=!running&&results.length>0&&anyResultMutated;
 const scopeOptions:readonly (readonly string[])[]=[
  ['all',L('Prime 套装与部件','Prime sets & parts')],
  ...(filteredIds?[['filtered',L('当前部件筛选','Current part filter')] as const]:[]),
  ['nonprime',L('非 Prime 套装与部件','Non-Prime sets & parts')],
  ['mod',L('多余 MOD（零级散装 / 多余满级）','Excess Mods (loose R0 / extra max)')],
  ['arcane',L('多余赋能（满级后富余）','Excess Arcanes (beyond 1 max)')],
  ['relic',L('虚空遗物（按精炼度）','Void Relics (by refinement)')],
  ['everything',L('全品类多余可售库存','All excess tradable inventory')],
 ];
 const presetNames=Object.keys(presets);
 const marketReady=Boolean(session.connected&&session.verified);
 const modifiedConfig=!isDefaultConfig(options,protect);
 const offsetPreview=`${options.offset>=0?'+':''}${options.offset}${options.percent?'%':'P'}`;
 const modeShort=options.mode==='median'?L('深度参考价','Depth reference'):L('有效最低价','Lowest ask');
 const journalSummary=useMemo(()=>parseJournalSummary(journal),[journal]);
 const savePreset=()=>{
  try{
   validateListingOptions(options);
   if(!presetName.trim())throw Error(L('请输入方案名称','Preset name required'));
   const next={...presets,[presetName]:{options,protect}};
   localStorage.setItem(key+'.presets',JSON.stringify(next));
   setPresets(next);
   setError('');
   setPresetSaved(true);
   if(presetSavedTimer.current)clearTimeout(presetSavedTimer.current);
   presetSavedTimer.current=setTimeout(()=>{if(alive.current)setPresetSaved(false);},1800);
  }catch(e){setError(String(e));}
 };
 const resetDefaults=()=>{
  setOptions({...defaultListingOptions});
  setProtect(true);
  invalidate();
 };

 const resultLabel=(state:ListingResult['state'])=>{
  switch(state){
   case 'pending':return L('等待中','Pending');
   case 'sending':return L('发布中','Posting');
   case 'success':return L('已完成','Posted');
   case 'failed':return L('失败','Failed');
   case 'uncertain':return L('待核对','Uncertain');
   case 'cancelled':return L('已取消','Cancelled');
  }
 };

 const canSubmit=!busy&&!optionError&&changes.length>0&&(!needsAccountConfirm||accountAck)&&(!warnings||ack)&&!journal&&!anyResultMutated;

 return <>
  <button type="button" className="inventoryBatchTrigger" disabled={!native} onClick={()=>setOpen(true)}>
   <img src="/reference/ui/wfMarketIcon.png" alt="" className="ibWmIcon"/>
   <span>{L('批量上架','Bulk list')}</span>
  </button>
  {createPortal(
   <AnimatePresence>
    {open&&(
     <m.div
      key="inventory-batch-modal"
      className="inventoryBatchShade"
      onClick={e=>{if(e.target===e.currentTarget)close();}}
      {...modalBackdropProps(motion)}
     >
      <m.section
       ref={dialogRef}
       tabIndex={-1}
       className="inventoryBatch"
       role="dialog"
       aria-modal="true"
       aria-label={L('批量上架库存','Bulk inventory listing')}
       {...modalPanelProps(motion)}
      >
       <header className="ibHeader">
        <div className="ibHeaderMain">
         <div className="ibHeaderIcon" aria-hidden="true">
          <img src="/reference/ui/wfMarketIcon.png" alt="" className="ibHeaderWmIcon"/>
         </div>
         <div className="ibHeaderTitleGroup">
          <div className="ibHeaderTitleRow">
           <h2>{L('批量上架','Bulk listing')}</h2>
           <span className="ibStepBadge">{runFinished?L(`已完成 · 已上架 ${postedCount} 单`,`Done · ${postedCount} posted`):running?L(`上架中 · ${postedCount} / ${results.length}`,`Posting · ${postedCount} / ${results.length}`):preview?L('2 / 2 · 预览与确认','2 / 2 · Review & post'):L('1 / 2 · 规则配置','1 / 2 · Configure')}</span>
          </div>
          <div className="ibIdentityBar">
           <span className="ibIdentityChip">
            <span className="ibIdentityKey">{L('库存账号','Inventory')}</span>
            <strong>{activeProfile?.name??'—'}</strong>
           </span>
           <span className={'ibIdentityChip '+(marketReady?'is-connected':'is-warn')}>
            <i className="ibStatusDot" aria-hidden="true"/>
            <img src="/reference/ui/wfMarketIconBW.png" alt="" className="ibChipWmIcon"/>
            <span className="ibIdentityKey">Market</span>
            <strong>{session.ingameName??'—'}</strong>
            <span className="ibPlatformTag">{(session.platform??'—').toUpperCase()}</span>
           </span>
          </div>
         </div>
        </div>
        <button type="button" className="ibCloseBtn" disabled={running||busy} onClick={close} aria-label={L('关闭','Close')}>
         <img src="/reference/ui/close.png" alt="" className="ibUiIcon is-sm"/>
        </button>
       </header>

       <div className="inventoryBatchBody">
        <div className="ibSectionHeader">
         <div className="ibSectionTitle">
          <h3>{L('出售与保留规则','Listing and reserves')}</h3>
          <div className="ibSummaryChips">
           <span>{modeShort} {offsetPreview}</span>
           <span>{L(`最多 ${options.maxOrders} 单`,`Up to ${options.maxOrders} orders`)}</span>
           <span>{L(`每项 ≤ ${options.maxQuantity}`,`≤ ${options.maxQuantity} / item`)}</span>
          </div>
         </div>
         <div className="ibSectionActions">
          {modifiedConfig&&(
           <button type="button" className="ibGhostBtn" disabled={busy||running} onClick={resetDefaults}>
            <img src="/reference/ui/repeat.png" alt="" className="ibUiIcon is-xs"/>
            <span>{L('恢复默认','Reset')}</span>
           </button>
          )}
          {preview&&(
           <button type="button" className="ibGhostBtn" onClick={()=>setRulesCollapsed(v=>!v)}>
            <span className={'ibCaret'+(rulesCollapsed?'':' is-up')} aria-hidden="true"/>
            <span>{rulesCollapsed?L('展开规则','Show rules'):L('收起规则','Hide rules')}</span>
           </button>
          )}
         </div>
        </div>

        <fieldset disabled={busy||running} className={'inventoryBatchConfig'+(rulesCollapsed?' is-collapsed':'')}>
         <legend className="ibSrOnly">{L('出售与保留规则','Listing and reserves')}</legend>

         <div className="ibTopBar">
          <div className="ibScopeField">
           <span className="ibFieldLabel">{L('范围','Scope')}</span>
           <ThemeSelect
            label={L('范围','Scope')}
            disabled={busy||running}
            value={effectiveScopeMode}
            onChange={v=>{setScopeMode(v);invalidate();}}
            options={scopeOptions}
           />
          </div>

          <div className="ibPresetGroup">
           <span className="ibPresetLabel">
            <img src="/reference/ui/book.png" alt="" className="ibUiIcon is-xs"/>
            <span>{L('配置方案','Presets')}</span>
           </span>
           <div className="ibPresetControls">
            <div className="ibPresetSavePair">
             <input
              type="text"
              className="ibTextInput"
              aria-label={L('方案名称','Preset name')}
              placeholder={L('输入方案名','Preset name')}
              value={presetName}
              onChange={e=>setPresetName(e.target.value.slice(0,40))}
             />
             <button type="button" className={'ibSubtleBtn'+(presetSaved?' is-saved':'')} onClick={savePreset}>
              {presetSaved&&<img src="/reference/ui/tick.png" alt="" className="ibUiIcon is-xs"/>}
              <span>{presetSaved?L('已保存','Saved'):L('保存方案','Save preset')}</span>
             </button>
            </div>
            <ThemeSelect
             label={L('读取方案','Load preset')}
             disabled={busy||running||!presetNames.length}
             value=""
             onChange={value=>{
              if(!value)return;
              try{
               const p=presets[value];
               validateListingOptions(p.options);
               setOptions(p.options);
               setProtect(p.protect);
               setPresetName(value);
               invalidate();
              }catch(e){setError(String(e));}
             }}
             options={[['',L('读取方案…','Load preset…')],...presetNames.map(name=>[name,name] as const)]}
            />
           </div>
          </div>
         </div>

         <div className="ibCardGrid">
          <section className="ibCard">
           <div className="ibCardHead">
            <span className="ibCardIcon is-protect" aria-hidden="true">
             <img src="/reference/ui/set.png" alt="" className="ibCardImgIcon"/>
            </span>
            <div>
             <h4>{L('保留与安全','Reserves & safety')}</h4>
             <p>{L('优先保护自用装备与未完成套装','Protect personal crafting and near sets')}</p>
            </div>
           </div>

           <div className="ibSwitchList">
            <label className="ibSwitchRow">
             <span>{L('优先整套出售','Prefer complete sets')}</span>
             <input type="checkbox" role="switch" checked={options.preferSets} onChange={e=>editOptions({...options,preferSets:e.target.checked})}/>
            </label>
            <label className="ibSwitchRow">
             <span>{L('保留收藏物品','Keep favorites')}</span>
             <input type="checkbox" role="switch" checked={options.keepFavorites} onChange={e=>editOptions({...options,keepFavorites:e.target.checked})}/>
            </label>
            <label className="ibSwitchRow">
             <span>{L('保留未拥有且未精通装备的制造需求','Keep unowned, unmastered crafting needs')}</span>
             <input type="checkbox" role="switch" checked={protect} onChange={e=>{setProtect(e.target.checked);invalidate();}}/>
            </label>
           </div>

           <div className="ibField">
            <span className="ibFieldLabel">{L('接近完整套装保留','Near-complete set reserve')}</span>
            <ThemeSelect
             label={L('接近完整套装保留','Near-complete set reserve')}
             disabled={busy||running}
             value={String(options.keepNear)}
             onChange={v=>editOptions({...options,keepNear:Number(v)})}
             options={[0,1,2].map(n=>[String(n),n===0?L('关闭','Off'):L(`缺少不超过 ${n} 种部件`,`At most ${n} missing part types`)] as const)}
            />
           </div>

           <div className="ibInlineNote">
            <img src="/reference/ui/star2.png" alt="" className="ibNoteIcon"/>
            <span>{L('收藏制造目标与制造队列始终保留','Favorite crafting goals and crafting queue always protected')}</span>
           </div>
          </section>

          <section className="ibCard">
           <div className="ibCardHead">
            <span className="ibCardIcon is-pricing" aria-hidden="true">
             <img src="/reference/ui/platinum.png" alt="" className="ibCardImgIcon"/>
            </span>
            <div>
             <h4>{L('定价策略','Pricing strategy')}</h4>
             <p>{L('基于在线卖家实时报价计算标价','Calculate asking prices from live offers')}</p>
            </div>
           </div>

           <div className="ibField">
            <span className="ibFieldLabel">{L('定价基准','Price basis')}</span>
            <ThemeSelect
             label={L('定价基准','Price basis')}
             disabled={busy||running}
             value={options.mode}
             onChange={v=>editOptions({...options,mode:v as ListingOptions['mode']})}
             options={[['median',L('深度参考价（计入卖单数量）','Depth-aware sell reference')],['lowest',L('有效最低卖价','Lowest eligible ask')]]}
            />
           </div>

           <div className="ibField">
            <span className="ibFieldLabel">{L('价格偏移','Price offset')}</span>
            <div className="ibOffsetRow">
             <div className="ibNumBox">
              <input
               type="number"
               aria-label={L('价格偏移','Price offset')}
               value={options.offset}
               onChange={e=>editOptions({...options,offset:Number(e.target.value)})}
              />
             </div>
             <ThemeSelect
              label={L('价格偏移单位','Price offset unit')}
              disabled={busy||running}
              value={String(options.percent)}
              onChange={v=>editOptions({...options,percent:v==='true'})}
              options={[['false',L('白金','Platinum')],['true','%']]}
             />
            </div>
           </div>

           <div className="ibPairGrid">
            <label className="ibField">
             <span className="ibFieldLabel">{L('最低售价','Minimum price')}</span>
             <div className="ibNumBox">
              <input type="number" min={1} max={800000} value={options.minimum} onChange={e=>editOptions({...options,minimum:Number(e.target.value)})}/>
              <span className="ibUnit">P</span>
             </div>
            </label>
            <label className="ibField">
             <span className="ibFieldLabel">{L('最高售价','Maximum price')}</span>
             <div className="ibNumBox">
              <input type="number" min={1} max={800000} value={options.maximum} onChange={e=>editOptions({...options,maximum:Number(e.target.value)})}/>
              <span className="ibUnit">P</span>
             </div>
            </label>
           </div>

           <div className="ibInlineNote is-subtle">
            <span>{L(`按 ${modeShort} ${offsetPreview} 计算，区间 ${options.minimum}–${options.maximum}P`,`${modeShort} ${offsetPreview}, clamped to ${options.minimum}–${options.maximum}P`)}</span>
           </div>
          </section>

          <section className="ibCard">
           <div className="ibCardHead">
            <span className="ibCardIcon is-guard" aria-hidden="true">
             <img src="/reference/ui/settings.png" alt="" className="ibCardImgIcon is-sm"/>
            </span>
            <div>
             <h4>{L('偏差警戒与限额','Guardrails & limits')}</h4>
             <p>{L('限制单次批量规模并标记异常报价','Cap batch size and flag abnormal prices')}</p>
            </div>
           </div>

           <div className="ibPairGrid">
            <label className="ibField">
             <span className="ibFieldLabel">{L('偏差警戒：白金','Deviation limit: plat')}</span>
             <div className="ibNumBox">
              <input type="number" min={0} value={options.deviationPlat} onChange={e=>editOptions({...options,deviationPlat:Number(e.target.value)})}/>
              <span className="ibUnit">P</span>
             </div>
            </label>
            <label className="ibField">
             <span className="ibFieldLabel">{L('偏差警戒：百分比','Deviation limit: %')}</span>
             <div className="ibNumBox">
              <input type="number" min={0} value={options.deviationPercent} onChange={e=>editOptions({...options,deviationPercent:Number(e.target.value)})}/>
              <span className="ibUnit">%</span>
             </div>
            </label>
           </div>

           <div className="ibPairGrid">
            <label className="ibField">
             <span className="ibFieldLabel">{L('最多订单数','Order limit')}</span>
             <div className="ibNumBox">
              <input type="number" min={1} max={100} value={options.maxOrders} onChange={e=>editOptions({...options,maxOrders:Number(e.target.value)})}/>
              <span className="ibUnit">{L('单','ord')}</span>
             </div>
            </label>
            <label className="ibField">
             <span className="ibFieldLabel">{L('每项最多追加数量','Max added qty')}</span>
             <div className="ibNumBox">
              <input type="number" min={1} max={9998} value={options.maxQuantity} onChange={e=>editOptions({...options,maxQuantity:Number(e.target.value)})}/>
              <span className="ibUnit">{L('件','qty')}</span>
             </div>
            </label>
           </div>

           <div className="ibInlineNote is-subtle">
            <span>{L(`偏离参考价超过 ±${options.deviationPlat}P 或 ±${options.deviationPercent}% 时将在预览中高亮提醒`,`Flags rows deviating more than ±${options.deviationPlat}P or ±${options.deviationPercent}% from reference`)}</span>
           </div>
          </section>
         </div>
        </fieldset>

        {!running&&journal&&(
         <div role="alert" className="ibAlertCard is-warn">
          <div className="ibAlertHead">
           <img src="/reference/ui/warning.png" alt="" className="ibWarnImg"/>
           <strong>
            {journalSummary?.rowName
             ?L(`上次请求「${journalSummary.rowName}」结果待核对，已阻止再次上架`,`Previous request for "${journalSummary.rowName}" is unresolved; posting blocked`)
             :L('上次请求结果待核对，已阻止再次上架','Previous request unresolved; posting blocked')}
           </strong>
          </div>
          <div className="ibAlertActions">
           <button type="button" className="ibSubtleBtn" disabled={busy||running} onClick={()=>void listingRequest(session,'mine').then(r=>setCheckedOrders(decodeListingOrders(r.data))).catch(e=>setError(String(e)))}>
            {L('读取当前订单核对','Read current orders')}
           </button>
           {checkedOrders&&(
            <button type="button" className="ibPrimaryBtn" disabled={running} onClick={()=>{try{localStorage.removeItem(journalKey);setJournal('');setCheckedOrders(null);invalidate();}catch(e){setError(String(e));}}}>
             {L('我已核对，重新生成预览','I have verified; rebuild preview')}
            </button>
           )}
          </div>
          {checkedOrders&&(
           <details open className="ibJournalOrders">
            <summary>{L('市场当前订单','Current market orders')} ({checkedOrders.length})</summary>
            <div className="ibJournalList">
             {checkedOrders.map(o=>{
              const orderName=inputs?.marketNamesByItemId?.[o.itemId]??journalSummary?.itemNames?.[o.itemId]??o.itemId;
              return <p key={o.id} title={o.id}><strong>{orderName}</strong><span>{o.type==='sell'?L('卖出','Sell'):L('买入','Buy')} · {o.quantity} × {o.platinum}P{o.visible===false?L('（隐藏）',' (hidden)'):''}</span></p>;
             })}
            </div>
           </details>
          )}
         </div>
        )}

        <div className="ibPreviewBar">
         <div className="ibPreviewBarInfo">
          {busy?(
           <div className="ibProgressWrap">
            <div className="ibProgressText">
             <span className="ibSpinnerRing" aria-hidden="true"/>
             <strong>{L('正在拉取在线卖家报价','Fetching live seller quotes')}</strong>
             {progress&&<span className="ibProgressCount">{progress}</span>}
            </div>
            <div className="ibProgressTrack" aria-hidden="true">
             <span className="ibProgressFill" style={{transform:`scaleX(${Math.max(0.06,Math.min(1,progressRatio))})`}}/>
            </div>
           </div>
          ):preview?(
           <div className="ibMetaLine">
            <img src="/reference/ui/wfMarketIcon.png" alt="" className="ibMetaWmIcon"/>
            <span>{L('同平台 · 优先游戏中（无则回退在线）· 排除自己 · 每名卖家一条报价 · 2 分钟有效','Same platform · in-game first (online fallback) · excludes self · one quote per seller · valid for 2 minutes')}</span>
           </div>
          ):(
           <div className="ibMetaLine">
            <img src="/reference/ui/wfMarketIcon.png" alt="" className="ibMetaWmIcon"/>
            <span>{L('生成预览仅在本地计算保留库存与市场核价，不会向 warframe.market 发送任何订单','Building a preview runs local reserve checks and live quote lookups without posting orders')}</span>
           </div>
          )}
         </div>
          <button type="button" className="ibPreviewBtn" disabled={busy||running||!!journal||!!optionError} onClick={()=>void prepare()}>
          {busy?<span className="ibSpinnerRing is-light" aria-hidden="true"/>:<img src={preview?'/reference/ui/repeat.png':'/reference/ui/search.png'} alt="" className="ibUiIcon is-sm"/>}
          <span>{busy?L('核价中 ','Loading ')+progress:preview?L('重新生成预览','Rebuild preview'):L('生成预览（不发布）','Build preview (no posting)')}</span>
         </button>
        </div>

        {(error||optionError)&&(
         <div role="alert" className="ibAlertCard is-error">
          <div className="ibAlertHead">
           <img src="/reference/ui/warning.png" alt="" className="ibWarnImg"/>
           <span>{error||optionError}</span>
          </div>
         </div>
        )}

        {runFinished&&(
         <div role="status" className={'ibAlertCard '+(failedCount===0&&uncertainCount===0&&cancelledCount===0?'is-success':'is-warn')}>
          <div className="ibAlertHead">
           <img src={failedCount===0&&uncertainCount===0&&cancelledCount===0?'/reference/ui/tick.png':'/reference/ui/warning.png'} alt="" className="ibWarnImg"/>
           <strong>
            {failedCount===0&&uncertainCount===0&&cancelledCount===0
             ?L(`已完成本次上架：成功发布 ${postedCount} 单（合计 ${postedTotalPlat} 白金），市场订单已同步更新`,`Batch complete: posted ${postedCount} orders (${postedTotalPlat}P total); market orders refreshed`)
             :L(`本轮结束：成功 ${postedCount} 单 · 失败/待核对 ${failedCount+uncertainCount} 单 · 未发送 ${cancelledCount} 单`,`Batch ended: ${postedCount} posted · ${failedCount+uncertainCount} failed/uncertain · ${cancelledCount} skipped`)}
           </strong>
          </div>
         </div>
        )}

        {(notice||(quotesStale&&!runFinished&&!running))&&(
         <div role="status" className="ibAlertCard is-warn">
          <div className="ibAlertHead">
           <img src="/reference/ui/warning.png" alt="" className="ibWarnImg"/>
           <span>
            {[notice,quotesStale&&!runFinished&&!running?L('部分预览报价已超过 2 分钟；确认上架时会自动复核最新参考价，若价格有变动将提示重新预览','Some preview quotes are over 2 minutes old; confirmation will re-verify live reference prices automatically'):''].filter(Boolean).join(' · ')}
           </span>
          </div>
         </div>
        )}

        {preview&&(
         <div className="ibPreviewStage">
          <div className="ibTableBar">
           <div className="ibFilterTabs" role="tablist" aria-label={L('预览筛选','Preview filter')}>
            <button type="button" role="tab" aria-selected={effectiveFilter==='active'} onClick={()=>switchTab('active')}>
             <span>{runFinished?L('本次已处理','Processed'):L('待上架','To post')}</span>
             <small>{runFinished?postedCount:changes.length}</small>
            </button>
            {warningRows.length>0&&(
             <button type="button" role="tab" className="is-warn" aria-selected={effectiveFilter==='warn'} onClick={()=>switchTab('warn')}>
              <span>{L('含警告','Warnings')}</span>
              <small>{warningRows.length}</small>
             </button>
            )}
            {skippedRows.length>0&&(
             <button type="button" role="tab" aria-selected={effectiveFilter==='skipped'} onClick={()=>switchTab('skipped')}>
              <span>{L('已保留 / 未上架','Kept / skipped')}</span>
              <small>{skippedRows.length}</small>
             </button>
            )}
           </div>
           <span className="ibTableMeta">
            {runFinished
             ?L(`已成功上架 ${postedCount} / ${results.length} 单 · 另有 ${skippedRows.length} 项库存按规则保留`,`Posted ${postedCount} / ${results.length} orders · ${skippedRows.length} owned items kept`)
             :effectiveFilter==='skipped'
              ?L(`仅显示你当前拥有库存或已有挂单但按规则跳过的 ${skippedRows.length} 项`,`Showing ${skippedRows.length} owned or listed items skipped by rules`)
              :L(`本次待上架 ${changes.length} 单 · 另有 ${skippedRows.length} 项库存已按规则保留`,`${changes.length} orders ready · ${skippedRows.length} owned items kept by rules`)}
           </span>
          </div>

          <div ref={tableRef} className="inventoryBatchTable">
           {visibleRows.length===0?(
            <div className="ibEmptyTable">
             <strong>{effectiveFilter==='active'?L('当前规则下暂无可上架物品','No items eligible to post under current rules'):L('当前分类暂无条目','No items in this view')}</strong>
             <p>{effectiveFilter==='active'&&skippedRows.length>0?L('可切换到「已保留 / 未上架」查看跳过原因，或展开规则放宽保留条件','Switch to "Kept / skipped" to see why owned items were excluded, or adjust rules above'):L('可调整上方规则后重新生成预览','Adjust rules above and rebuild preview')}</p>
            </div>
           ):(
            <table>
             <thead>
              <tr>
               <th className="col-check">{L('选择','Sel')}</th>
               <th className="col-item">{L('物品','Item')}</th>
               <th className="col-num">{L('可追加','Avail')}</th>
               <th className="col-num">{L('保留','Keep')}</th>
               <th className="col-num">{L('已占用','Listed')}</th>
               <th className="col-input">{L('追加数量','Add')}</th>
               <th className="col-num">{L('参考价','Ref')}</th>
               <th className="col-input">{L('单价','Price')}</th>
               <th className="col-action">{L('操作与原因','Action')}</th>
              </tr>
             </thead>
             <tbody>
              {visibleRows.map(r=>{
               const existing=inputs!.orders.filter(o=>o.itemId===r.candidate.itemId&&o.type==='sell'&&(o.rank??null)===(r.candidate.rank??null)&&(o.subtype??null)===(r.candidate.subtype??null));
               const result=results.find(v=>v.id===r.candidate.id);
               const isSelected=selection?selection.has(r.candidate.id):candidateIdSet.has(r.candidate.id);
               const isActive=r.quantity>0;
               const maxQty=Math.min(r.available,options.maxQuantity,r.candidate.maxAdditional??9998);
               const hasQuote=r.reference!==null||r.price!==null;
               const canEditRow=!running&&!anyResultMutated&&maxQty>0&&hasQuote&&!r.candidate.blockedReason;
               const rowDraft=drafts[r.candidate.id];
               const committedQty=overrides[r.candidate.id]?.quantity??(r.quantity>0?r.quantity:maxQty);
               const committedPrice=overrides[r.candidate.id]?.price??r.price;
               const qtyValue=rowDraft?.quantity!==undefined?rowDraft.quantity:(overrides[r.candidate.id]?.quantity??r.quantity);
               const priceValue=rowDraft?.price!==undefined?rowDraft.price:(overrides[r.candidate.id]?.price??r.price??'');
               const parentId=inputs?.parentByCandidateId?.[r.candidate.id];
               const baseThumb=(parentId?itemById.get(parentId):undefined)??(r.candidate.imageItemId?itemById.get(r.candidate.imageItemId):undefined)??itemById.get(r.candidate.id)??itemById.get(r.parts[0]?.id??'');
               const thumbItem=r.candidate.imageOverride
                ?(baseThumb?{...baseThumb,image:r.candidate.imageOverride}:({id:r.candidate.id,category:r.candidate.listingCategory??'component',image:r.candidate.imageOverride,imageUrl:r.candidate.imageOverride} as any))
                :baseThumb;
               const kindLabel=r.candidate.kind==='set'
                ?L('套装','Set')
                :r.candidate.listingCategory==='mod'
                 ?'MOD'
                 :r.candidate.listingCategory==='arcane'
                  ?L('赋能','Arcane')
                  :r.candidate.listingCategory==='relic'
                   ?L('遗物','Relic')
                   :L('部件','Part');
               const displayTitle=r.candidate.name||(r.candidate.kind==='part'?(inputs?.partLabels?.[r.candidate.id]??fallbackDescribe(r.candidate.id)):r.candidate.slug);
               return (
                <tr key={r.candidate.id} className={(isActive?'is-active ':'is-skipped ')+(r.warnings.length?'has-warn':'')}>
                 <td className="col-check">
                  <input
                   type="checkbox"
                   className="ibCheckbox"
                   aria-label={L('选择 ','Select ')+displayTitle}
                   disabled={running||anyResultMutated}
                   checked={isSelected}
                   onChange={e=>{
                    const next=new Set(selection??candidates.map(c=>c.id));
                    if(e.target.checked)next.add(r.candidate.id);else next.delete(r.candidate.id);
                    setSelection(next);setAck(false);setAccountAck(false);setResults([]);
                   }}
                  />
                 </td>
                 <td className="col-item">
                  <div className="ibItemRow">
                   <div className="ibItemThumb" aria-hidden="true">
                    <Artwork item={thumbItem}/>
                   </div>
                   <div className="ibItemCell">
                    <div className="ibItemTitle">
                     <strong>{displayTitle}</strong>
                     <span className={'ibKindTag '+(r.candidate.kind==='set'?'is-set':'is-part')}>
                      {kindLabel}
                     </span>
                    </div>
                    {r.parts.length>1&&(
                     <details className="ibPartsDisclosure">
                      <summary>{L('部件分配','Components')} ({r.parts.length})</summary>
                      <div className="ibPartsList">
                       {r.parts.map(p=><p key={p.id}><span>{inputs?.partLabels?.[p.id]??fallbackDescribe(p.id)}</span><b>× {p.quantity}</b></p>)}
                      </div>
                     </details>
                    )}
                   </div>
                  </div>
                 </td>
                 <td className="col-num">{Math.max(0,r.available-(postedByCandidate[r.candidate.id]?.quantity??0))}</td>
                 <td className="col-num is-muted">{r.parts.map(p=>`${preview.keep[p.id]??'?'}`).join(' / ')}</td>
                 <td className="col-num is-muted">{r.parts.map(p=>(inputs!.listed[p.id]??0)+(postedByPart[p.id]??0)).join(' / ')}</td>
                 <td className="col-input">
                  <input
                   className="ibCellInput"
                   aria-label={L('追加数量 ','Added quantity ')+displayTitle}
                   type="number"
                   min={1}
                   max={Math.max(1,maxQty)}
                   disabled={!canEditRow}
                   value={qtyValue}
                   onChange={e=>{
                    const raw=e.target.value;
                    setDrafts(prev=>({...prev,[r.candidate.id]:{...prev[r.candidate.id],quantity:raw}}));
                    if(raw===''||committedPrice===null)return;
                    const parsed=Number(raw);
                    if(!Number.isFinite(parsed))return;
                    setOverrides(prev=>({...prev,[r.candidate.id]:{quantity:parsed,price:prev[r.candidate.id]?.price??committedPrice}}));
                    setAck(false);setAccountAck(false);setResults([]);
                   }}
                   onBlur={()=>{
                    setDrafts(prev=>{
                     if(!prev[r.candidate.id])return prev;
                     const next={...prev};
                     const entry={...next[r.candidate.id]};
                     delete entry.quantity;
                     if(entry.price===undefined)delete next[r.candidate.id];else next[r.candidate.id]=entry;
                     return next;
                    });
                   }}
                  />
                 </td>
                 <td className="col-num">
                  <span className="ibRefPrice">{r.reference??'—'}</span>
                  {r.quoteAt?<small className="ibQuoteTime">{new Date(r.quoteAt).toLocaleTimeString()}</small>:null}
                 </td>
                 <td className="col-input">
                  <input
                   className="ibCellInput"
                   aria-label={L('单价 ','Price ')+displayTitle}
                   type="number"
                   disabled={!canEditRow}
                   min={options.minimum}
                   max={options.maximum}
                   value={priceValue}
                   onChange={e=>{
                    const raw=e.target.value;
                    setDrafts(prev=>({...prev,[r.candidate.id]:{...prev[r.candidate.id],price:raw}}));
                    if(raw==='')return;
                    const parsed=Number(raw);
                    if(!Number.isFinite(parsed))return;
                    setOverrides(prev=>({...prev,[r.candidate.id]:{quantity:prev[r.candidate.id]?.quantity??Math.max(1,committedQty),price:parsed}}));
                    setAck(false);setAccountAck(false);setResults([]);
                   }}
                   onBlur={()=>{
                    setDrafts(prev=>{
                     if(!prev[r.candidate.id])return prev;
                     const next={...prev};
                     const entry={...next[r.candidate.id]};
                     delete entry.price;
                     if(entry.quantity===undefined)delete next[r.candidate.id];else next[r.candidate.id]=entry;
                     return next;
                    });
                   }}
                  />
                 </td>
                 <td className="col-action">
                  <div className="ibActionCell">
                   {result?(
                    <span className={'ibResultBadge is-'+result.state}>
                     {resultLabel(result.state)}
                     {result.state!=='success'&&result.message?` · ${result.message}`:''}
                    </span>
                   ):r.reason?(
                    <span className="ibSkipReason">{r.reason}</span>
                   ):existing.length?(
                    <span className="ibActionPill is-update">
                     {existing[0].visible===false
                      ?L(`更新并公开：${existing[0].quantity}×${existing[0].platinum}P（原隐藏）→ ${existing[0].quantity+r.quantity}×${r.price}P（整单改价）`,`Update & show: ${existing[0].quantity}×${existing[0].platinum}P (hidden) → ${existing[0].quantity+r.quantity}×${r.price}P (reprice)`)
                      :L(`更新：${existing[0].quantity}×${existing[0].platinum}P → ${existing[0].quantity+r.quantity}×${r.price}P（整单改价）`,`Update: ${existing[0].quantity}×${existing[0].platinum}P → ${existing[0].quantity+r.quantity}×${r.price}P (reprice)`)}
                    </span>
                   ):(
                    <span className="ibActionPill is-create">{L('新建卖单','Create sell order')}</span>
                   )}
                   {!result&&r.warnings.map(w=><small className="inventoryBatchWarning" key={w}>{w}</small>)}
                  </div>
                 </td>
                </tr>
               );
              })}
             </tbody>
            </table>
           )}
          </div>

          {!runFinished&&!running&&(needsAccountConfirm||warnings)&&(
           <div className="ibConfirmPanel">
            {needsAccountConfirm&&(
             <label className={'ibConfirmCard is-warn'+(accountAck?' is-checked':'')}>
              <input type="checkbox" className="ibCheckbox" disabled={running} checked={accountAck} onChange={e=>setAccountAck(e.target.checked)}/>
              <span>{L(`检测到库存账号（${activeProfile?.name}）与市场账号（${session.ingameName}）不一致，确认仍要继续上架`,`Inventory account (${activeProfile?.name}) differs from Market account (${session.ingameName}); confirm to proceed`)}</span>
             </label>
            )}
            {warnings&&(
             <label className={'ibConfirmCard is-warn'+(ack?' is-checked':'')}>
              <input type="checkbox" className="ibCheckbox" disabled={running} checked={ack} onChange={e=>setAck(e.target.checked)}/>
              <span>{L('已逐项确认低样本和价格偏差警告','I reviewed low-sample and price-deviation warnings')}</span>
             </label>
            )}
           </div>
          )}
         </div>
        )}
       </div>

       <footer className="ibFooter">
        <div className="ibFooterSummary">
         <div className="ibFooterStat">
          <span className="ibFooterStatValue">
           <MotionNumber value={runFinished?postedCount:changes.length} format={{maximumFractionDigits:0}} locales={en?'en':'zh-CN'}/>
          </span>
          <span className="ibFooterStatLabel">{runFinished?L('单已上架','posted'):L('单','orders')}</span>
         </div>
         <span className="ibFooterDot" aria-hidden="true"/>
         <div className="ibFooterStat is-plat">
          <img src="/reference/ui/platinum.png" alt="" className="ibPlatIcon"/>
          <span className="ibFooterStatValue">
           <MotionNumber value={runFinished?postedTotalPlat:(preview?.total??0)} format={{maximumFractionDigits:0}} locales={en?'en':'zh-CN'}/>
          </span>
          <span className="ibFooterStatLabel">{L('白金','P')}</span>
         </div>
         <span className="ibFooterNote">{runFinished?L('本轮已提交标价合计','Total asking value posted'):L('新增数量按标价合计（非预计收益）','Added quantity at asking prices (not expected earnings)')}</span>
        </div>
        <div className="ibFooterActions">
         {runFinished?(
          <>
           <button type="button" className="ibCancelBtn" disabled={busy||!!journal} onClick={()=>void prepare()}>
            {L('重新核价下一批','Scan next batch')}
           </button>
           <button type="button" className="ibSubmitBtn" onClick={close}>
            <img src="/reference/ui/tick.png" alt="" className="ibUiIcon is-sm"/>
            <span>{L('完成','Done')}</span>
           </button>
          </>
         ):(
          <>
           <button type="button" className="ibCancelBtn" disabled={running||busy} onClick={close}>
            {L('取消','Cancel')}
           </button>
           {running?(
            <button type="button" className="ibStopBtn" onClick={()=>runner.current?.cancel()}>
             <span className="ibStopSquare" aria-hidden="true"/>
             <span>{L('停止剩余任务','Stop remaining')}</span>
            </button>
           ):(
            <button type="button" className="ibSubmitBtn" disabled={!canSubmit} onClick={()=>void execute()}>
             <img src="/reference/ui/wfMarketIconBW.png" alt="" className="ibSubmitWmIcon"/>
             <span>{L(`确认上架 ${changes.length} 单`,`Confirm ${changes.length} orders`)}</span>
            </button>
           )}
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
 </>;
}
