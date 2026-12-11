import {useTranslation} from 'react-i18next';
import ThemeSelect from './ThemeSelect';
import {useEscapeHandler} from './escapeStack';
import {useMotion} from './MotionProvider';
import {parseMarketPreferences,marketPreferenceKey} from './marketPreferencesModel';
import {TradeAutoCountdown,autoTradeIdentity,autoTradeExact,autoOverlayMatches,autoCandidateFingerprint,autoPurchaseReviewEligible,resolveTradeOverlayAutoCloseMs,type AutoTradePhase,type AutoTradeView} from './tradeAutoModel';
import {useMarketPreferences} from './MarketPreferences';
import {parseAccountProfiles} from './accountScopeModel';
import {parseCompletionStatus,completionReceiptState} from './tradeCompletionReceipt';
import {useMarketBulkDialog} from './marketBulkDialog';
import TradeFinishAuction from './TradeFinishAuction';
import TradeReputation from './TradeReputation';
import {emit,listen} from '@tauri-apps/api/event';
import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {isMarketSessionResetError,native,type Trade} from './api';
import {fetchJsonCached} from './staticDataCache';
import {useAccounts} from './AccountProvider';
import type {MarketSession} from './MarketAccount';
import {MarketBulkRunner,bulkOrderFingerprint,sameBulkContext,type BulkOrder,type BulkContext,type BulkResult} from './marketBulkModel';
import {marketWriteDefinitelyRejected} from './marketActions';
import {parseGameTradeFinished,gameTradeCandidate,matchTradeFinish,buildTradeFinishPlan,type GameTradeFinished,type FinishCandidate,type FinishMatch,type FinishMarketItem} from './tradeFinishModel';
import {resolveFocusedTradeEvent,type TradeFinishFocus} from './marketEvents';
import type {InventorySet} from './inventorySetsModel';
type Plan=ReturnType<typeof buildTradeFinishPlan>;
const decode=(data:any):BulkOrder[]=>{
 if(Array.isArray(data))return data;
 if(data&&typeof data==='object'&&Array.isArray(data.sell)&&Array.isArray(data.buy)){
  const mapSide=(rows:any[],side:'sell'|'buy')=>rows.map(o=>({...o,type:o?.type??side,visible:o?.visible??true}));
  return [...mapSide(data.sell,'sell'),...mapSide(data.buy,'buy')];
 }
 throw Error('市场订单格式变化');
};
type Receipt={status:'inflight'|'done'|'review'|'partial'|'dismissed';at:string;results?:BulkResult[];orderIds?:string[]};
const RECEIPT_TTL_MS=24*60*60*1000;
const RECEIPT_MAX_ENTRIES=100;
function pruneReceipts(map:Record<string,Receipt>,now=Date.now()):Record<string,Receipt>{
 const entries=Object.entries(map)
  .map(([id,r])=>({id,r,ts:r&&typeof r==='object'&&typeof r.at==='string'?Date.parse(r.at):NaN}))
  .filter(e=>Number.isFinite(e.ts)&&now-e.ts<=RECEIPT_TTL_MS)
  .sort((a,b)=>b.ts-a.ts)
  .slice(0,RECEIPT_MAX_ENTRIES);
 return Object.fromEntries(entries.map(e=>[e.id,e.r]));
}
function receipts(key:string):Record<string,Receipt>{try{const v=JSON.parse(localStorage.getItem(key)??'{}');return v&&typeof v==='object'&&!Array.isArray(v)?pruneReceipts(v as Record<string,Receipt>):{};}catch{return {};}}
export default function TradeFinishPanel({session,platform,market,onRefresh,onRunning,disabled,initialEvent,focusEvent=null,autoTrusted=false,compact=false,readOnly=false,externalLoading=false,onAutoCloseDelayChange}:{autoTrusted?:boolean;initialEvent?:unknown;focusEvent?:TradeFinishFocus|null;compact?:boolean;readOnly?:boolean;externalLoading?:boolean;onAutoCloseDelayChange?:(delayMs:number|null)=>void;session:MarketSession;platform:string;market:FinishMarketItem[];onRefresh:()=>Promise<void>;onRunning:(v:boolean)=>void;disabled:boolean}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();

 const {preferences:marketPrefs}=useMarketPreferences();
 const accounts=useAccounts(),ctx:BulkContext={accountId:session.connected?session.accountId??'':'',platform},key='myframe.tradeFinish.v1:'+JSON.stringify([accounts.scope,ctx.accountId,platform]);
 const current=useRef({ctx,scope:accounts.scope,key,sessionGeneration:session.sessionGeneration});current.current={ctx,scope:accounts.scope,key,sessionGeneration:session.sessionGeneration};
 const [open,setOpen]=useState(compact),[gameEvents,setGameEvents]=useState<GameTradeFinished[]>([]),[source,setSource]=useState<'game'|'chat'>('game'),[trades,setTrades]=useState<Trade[]>([]),[sets,setSets]=useState<InventorySet[]>([]),[setsReady,setSetsReady]=useState(false),[error,setError]=useState(''),[panelBusy,setPanelBusy]=useState(false),[auctionBusy,setAuctionBusy]=useState(false),[reviewBusy,setReviewBusy]=useState(false),[candidate,setCandidate]=useState<FinishCandidate|null>(null),[match,setMatch]=useState<FinishMatch|null>(null),[orders,setOrders]=useState<BulkOrder[]>([]),[plan,setPlan]=useState<Plan|null>(null),[results,setResults]=useState<BulkResult[]>([]),[manualId,setManualId]=useState(''),[manualConfirmed,setManualConfirmed]=useState(false),[manualQuantity,setManualQuantity]=useState(1),[rank,setRank]=useState(''),[done,setDone]=useState<Record<string,Receipt>>(()=>receipts(key));
 const busy=panelBusy||auctionBusy||reviewBusy;
 const onRunningRef=useRef(onRunning);onRunningRef.current=onRunning;
 useEffect(()=>{onRunningRef.current(busy);},[busy]);
 const [autoView,setAutoView]=useState<AutoTradeView>({phase:'idle',seconds:marketPrefs.autoTradeDelaySeconds}),autoPhaseRef=useRef<AutoTradePhase>('idle'),autoTimer=useRef<TradeAutoCountdown|null>(null),autoPlanId=useRef<string|null>(null),autoPaused=useRef(false),autoPreviewed=useRef(new Set<string>()),autoAllowed=useRef(false);
 const [docVisible,setDocVisible]=useState(()=>typeof document==='undefined'||document.visibilityState==='visible');
 const [userCancelled,setUserCancelled]=useState(false);
 const [reviewOverlayState,setReviewOverlayState]=useState<{open:boolean;autoPhase:AutoTradePhase;userCancelled:boolean}>({open:false,autoPhase:'idle',userCancelled:false});
 const onAutoCloseRef=useRef(onAutoCloseDelayChange);onAutoCloseRef.current=onAutoCloseDelayChange;
 const [focusedEventId,setFocusedEventId]=useState<string|null>(null);
 const [dialogSuccessPulse,setDialogSuccessPulse]=useState(false),[panelSuccessPulse,setPanelSuccessPulse]=useState(false);
 const dialogPulseTimer=useRef<ReturnType<typeof setTimeout>|null>(null),panelPulseTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const clearSuccessPulses=()=>{if(dialogPulseTimer.current){clearTimeout(dialogPulseTimer.current);dialogPulseTimer.current=null;}if(panelPulseTimer.current){clearTimeout(panelPulseTimer.current);panelPulseTimer.current=null;}setDialogSuccessPulse(false);setPanelSuccessPulse(false);};
 const triggerSuccessRipple=(target:'dialog'|'panel')=>{
  if(reduced)return;
  if(target==='dialog'){
   if(dialogPulseTimer.current){clearTimeout(dialogPulseTimer.current);dialogPulseTimer.current=null;}
   setDialogSuccessPulse(true);
   dialogPulseTimer.current=setTimeout(()=>{dialogPulseTimer.current=null;if(alive.current)setDialogSuccessPulse(false);},720);
  }else{
   if(panelPulseTimer.current){clearTimeout(panelPulseTimer.current);panelPulseTimer.current=null;}
   setPanelSuccessPulse(true);
   panelPulseTimer.current=setTimeout(()=>{panelPulseTimer.current=null;if(alive.current)setPanelSuccessPulse(false);},720);
  }
 };
 useEffect(()=>{if(reduced)clearSuccessPulses();},[reduced]);
 const handledFocusSeq=useRef(0),handledPreviewSeq=useRef(0);
 const generation=useRef(0),alive=useRef(true),lock=useRef(false),runner=useRef<MarketBulkRunner|null>(null);
 const dialog=useMarketBulkDialog(!compact&&!!candidate,busy,()=>{setCandidate(null);setPlan(null);});
 useEffect(()=>{generation.current++;runner.current?.cancel();setTrades([]);setCandidate(null);setPlan(null);setResults([]);setDone(receipts(key));setFocusedEventId(null);clearSuccessPulses();},[key]);
 useEffect(()=>{
  const onStorage=(event:StorageEvent)=>{
   if(event.storageArea===localStorage&&(event.key===null||event.key===key)){
    const next=receipts(key);
    setDone(next);
    if(candidate&&next[candidate.id]?.status==='done'){
     autoTimer.current?.cancel();
    }
   }
  };
  window.addEventListener('storage',onStorage);
  return()=>window.removeEventListener('storage',onStorage);
 },[key,candidate?.id]);
 useEffect(()=>{if(!initialEvent)return;const value=parseGameTradeFinished(initialEvent,accounts.scope);setGameEvents(value?[value]:[]);setSource('game');setOpen(true);},[initialEvent,accounts.scope,key]);
 useEffect(()=>{let live=true;void fetchJsonCached<{sets?:InventorySet[]}>('/inventory-sets.json').then(d=>{if(live&&Array.isArray(d.sets))setSets(d.sets);}).catch(()=>{}).finally(()=>{if(live)setSetsReady(true);});return()=>{live=false;};},[]);
 useEffect(()=>{alive.current=true;const cancel=()=>{autoTimer.current?.cancel();generation.current++;runner.current?.cancel();setCandidate(null);setPlan(null);};window.addEventListener('market-session-changed',cancel);window.addEventListener('myframe-account-changed',cancel);return()=>{alive.current=false;if(dialogPulseTimer.current)clearTimeout(dialogPulseTimer.current);if(panelPulseTimer.current)clearTimeout(panelPulseTimer.current);cancel();onRunningRef.current(false);window.removeEventListener('market-session-changed',cancel);window.removeEventListener('myframe-account-changed',cancel);};},[]);
 useEffect(()=>{
  if(!native||compact)return;let live=true;const scope=accounts.scope;setGameEvents([]);
  const accept=(value:unknown)=>{const event=parseGameTradeFinished(value,scope);if(!live||!event||Date.now()-Date.parse(event.capturedAt)>15*60000)return;setGameEvents(old=>old.some(e=>e.id===event.id)?old:[...old.slice(-99),event]);setSource('game');setOpen(true);};
  const off=listen('game-trade-finished',e=>accept(e.payload));
  void invoke<unknown[]>('game_recent_trade_finishes',{expectedScope:scope}).then(events=>events.forEach(accept)).catch(()=>{});
  return()=>{live=false;void off.then(stop=>stop()).catch(()=>{});};
 },[accounts.scope,compact]);
 async function load(){
  if(!native||lock.current)return;const run=++generation.current,scope=accounts.scope;setError('');
  try{const ledger=await invoke<{data:{trades:Trade[]}}>('load_ledger');if(alive.current&&run===generation.current&&scope===current.current.scope)setTrades(ledger.data.trades.filter(t=>t.category==='chat-confirmed'&&Date.now()-Date.parse(t.ts)<=15*60000&&Date.parse(t.ts)<=Date.now()+60000));}catch(e){if(alive.current&&run===generation.current)setError(String(e));}
 }
 useEffect(()=>{const refresh=()=>{if(open)void load();};window.addEventListener('trades-updated',refresh);return()=>window.removeEventListener('trades-updated',refresh);},[open,key]);
 const request=(context:BulkContext,action:string,id='',body:any={},expectedGeneration:number|null=current.current.sessionGeneration??null)=>invoke<{data:any}>('market_request_scoped',{action,key:id,platform:context.platform,body,expectedAccount:context.accountId,expectedPlatform:context.platform,expectedGeneration}).catch(error=>{if(isMarketSessionResetError(error))window.dispatchEvent(new Event('market-session-changed'));throw error;});
 async function preview(trade:Trade|GameTradeFinished,automatic=false){
  if(!automatic){autoPlanId.current=null;autoTimer.current?.cancel();}
  if(lock.current||!ctx.accountId)return;lock.current=true;setPanelBusy(true);setError('');setResults([]);setPlan(null);setManualId('');setManualConfirmed(false);setManualQuantity('capturedAt' in trade?(trade.kind==='sale'?trade.sent[0]?.quantity:trade.received[0]?.quantity)??1:trade.quantity);setRank('');
  const run=++generation.current,context={...ctx},scope=accounts.scope,expectedGeneration=session.sessionGeneration??null;
  try{const profile=accounts.profiles.find(p=>p.accountScope===scope)?.name;if(profile&&session.ingameName&&profile.toLowerCase()!==session.ingameName.toLowerCase())throw Error(L("游戏资料与市场账号不同，请先切换为同一账号","The game profile and market account differ. Switch to the same account first."));const live=decode((await request(context,'mine','',{},expectedGeneration)).data);if(!alive.current||run!==generation.current||!sameBulkContext(context,current.current.ctx)||scope!==current.current.scope)return;
   const next:FinishCandidate='capturedAt' in trade?gameTradeCandidate(trade):{id:trade.id,accountScope:scope,occurredAt:trade.ts,confirmed:true,side:trade.side,partner:trade.partner,platinum:trade.platinum,items:[{itemId:trade.itemId,quantity:trade.quantity}]};
   const found=matchTradeFinish(next,live,market,sets,Date.now(),scope,en);setOrders(live);setCandidate(next);setMatch(found);if(found.status==='matched'){const nextPlan=buildTradeFinishPlan(next,found,context,crypto.randomUUID(),en);const excluded=new Set(found.matches.map(m=>m.order.id)),alternative=automatic?matchTradeFinish(next,live.filter(o=>!excluded.has(o.id)),market,sets,Date.now(),scope,en):null;autoPlanId.current=automatic&&autoTradeExact(next,found)&&alternative?.status!=='matched'&&alternative?.status!=='ambiguous'?nextPlan.id:null;setPlan(nextPlan);}
  }catch(e){if(run===generation.current)setError(String(e));}finally{lock.current=false;if(alive.current)setPanelBusy(false);}
 }
 const previewRef=useRef(preview);previewRef.current=preview;
 async function loadRecentGameEvents(){
  if(!native||compact)return;
  const scope=accounts.scope;
  try{
   const events=await invoke<unknown[]>('game_recent_trade_finishes',{expectedScope:scope});
   if(!alive.current||scope!==current.current.scope)return;
   const parsed=events.map(v=>parseGameTradeFinished(v,scope)).filter((e):e is GameTradeFinished=>!!e&&Date.now()-Date.parse(e.capturedAt)<=15*60000);
   if(!parsed.length)return;
   setGameEvents(old=>{
    const known=new Set(old.map(e=>e.id));
    const added=parsed.filter(e=>!known.has(e.id));
    return added.length?[...old,...added].slice(-100):old;
   });
  }catch{}
 }
 useEffect(()=>{
  if(compact||!focusEvent||handledFocusSeq.current===focusEvent.seq)return;
  handledFocusSeq.current=focusEvent.seq;
  setOpen(true);
  setSource('game');
  setFocusedEventId(focusEvent.eventId||null);
  void loadRecentGameEvents();
 },[compact,focusEvent?.seq,focusEvent?.eventId,accounts.scope]);
 useEffect(()=>{
  if(compact||!focusEvent||!focusEvent.eventId||handledPreviewSeq.current===focusEvent.seq)return;
  const resolved=resolveFocusedTradeEvent(gameEvents,focusEvent.eventId,done);
  if(resolved.status==='missing')return;
  if(resolved.status==='ignored'||resolved.status==='expired'){
   handledPreviewSeq.current=focusEvent.seq;
   setFocusedEventId(prev=>prev===focusEvent.eventId?null:prev);
   return;
  }
  setFocusedEventId(resolved.event.id);
  if(resolved.status==='highlight-only'){
   handledPreviewSeq.current=focusEvent.seq;
   return;
  }
  if(disabled||busy||!ctx.accountId||!market.length||!setsReady)return;
  handledPreviewSeq.current=focusEvent.seq;
  void previewRef.current(resolved.event,false);
 },[compact,focusEvent?.seq,focusEvent?.eventId,gameEvents,done,disabled,busy,ctx.accountId,market.length,setsReady]);
 function rematch(){if(!candidate)return;const next={...candidate,items:candidate.items.map(i=>({...i,...(rank!==''?{rank:Number(rank)}:{})}))};const found=matchTradeFinish(next,orders,market,sets,Date.now(),accounts.scope,en);setCandidate(next);setMatch(found);setPlan(found.status==='matched'?buildTradeFinishPlan(next,found,ctx,crypto.randomUUID(),en):null);}
 function manual(){
  if(!candidate||candidate.side==='exchange'||!manualConfirmed)return;const order=orders.find(o=>o.id===manualId),item=market.find(m=>m.id===order?.itemId);
  if(!order||!item||!Number.isSafeInteger(manualQuantity)||manualQuantity<1||manualQuantity>order.quantity)return;
  const found:FinishMatch={status:'matched',reason:L("用户核对后指定的确切订单","Exact order selected after user review"),matches:[{order,market:item,quantity:manualQuantity}]};setMatch(found);setPlan({...buildTradeFinishPlan(candidate,found,ctx,crypto.randomUUID(),en),completeEvent:candidate.items.length===1&&candidate.items[0].quantity===manualQuantity});
 }
 async function execute(auto?:{current:()=>boolean;guard:(pending:readonly BulkOrder[])=>Promise<boolean>}){
  if(!auto){autoTimer.current?.cancel();autoPlanId.current=null;}
  if(readOnly||!candidate||!plan||session.verified!==true||lock.current||done[candidate.id]&&done[candidate.id].status!=='partial'||!sameBulkContext(plan.context,current.current.ctx)||plan.accountScope!==current.current.scope)return;
  lock.current=true;setPanelBusy(true);setError('');const run=++generation.current,storageKey=key,recordId=candidate.id,expectedGeneration=current.current.sessionGeneration??null,pendingAuto=new Map(plan.items.map(i=>[i.order.id,i.order]));
  const guardAuto=async()=>!auto||auto.current()&&await auto.guard([...pendingAuto.values()])&&auto.current();
  const persist=(receipt:Receipt)=>{const next=pruneReceipts({...receipts(storageKey),[recordId]:{...receipt,orderIds:plan.items.map(item=>item.order.id)}});try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{if(alive.current&&key===current.current.key)setError(L('本地显示缓存无法保存；执行去重仍使用数据库回执','Unable to save local display cache; deduplication still uses database receipts'));}if(alive.current&&key===current.current.key)setDone(next);};
  try{
   if(!await guardAuto()){setError(L("自动登记已停止，请手动核对","Automatic completion stopped. Review manually."));return;}
   // SQLite intent below is authoritative across windows/restarts; browser cache only drives this display.
   persist({status:'inflight',at:new Date().toISOString()});
   const task=new MarketBulkRunner(),reservedIds=new Set<string>(),acceptedIds=new Set<string>();runner.current=task;
    const result=await task.run(plan,{context:()=>current.current.scope===plan.accountScope&&(!auto||auto.current())?current.current.ctx:{accountId:'',platform:''},wait:()=>new Promise(r=>setTimeout(r,40)),read:async()=>decode((await request(plan.context,'mine','',{},expectedGeneration)).data),validate:async()=>{if(!await guardAuto()){autoTimer.current?.cancel();return L("自动登记条件已变化，请手动核对","Automatic completion conditions changed. Review manually.");}return Date.now()-Date.parse(candidate.occurredAt)>15*60000?L("成交已过期，请手动核对","This trade expired. Review manually."):null;},reserve:async item=>{if(!await guardAuto()){autoTimer.current?.cancel();return L('自动登记已停止，未申请执行意图','Automatic completion stopped; no receipt was reserved');}const receipt=await invoke<{acquired:boolean;status:string}>('trade_completion_intent',{eventId:recordId,orderId:item.order.id,marketAccount:plan.context.accountId,platform:plan.context.platform,expectedScope:plan.accountScope});if(receipt.acquired){reservedIds.add(item.order.id);return null;}if(receipt.status==='accepted')acceptedIds.add(item.order.id);return receipt.status==='accepted'?L("该成交已登记完成，不重复提交","This trade was already marked complete; it will not be resubmitted"):L("此成交已有执行意图或结果待核对，不重复提交","This trade has an existing submission or uncertain result; it will not be resubmitted");},unreserve:async item=>{if(!reservedIds.has(item.order.id))return;try{await invoke('trade_completion_result',{eventId:recordId,orderId:item.order.id,marketAccount:plan.context.accountId,platform:plan.context.platform,expectedScope:plan.accountScope,outcome:'rejected',error:'Cancelled before market write'});reservedIds.delete(item.order.id);}catch{}},write:async item=>{const fields={eventId:recordId,orderId:item.order.id,marketAccount:plan.context.accountId,platform:plan.context.platform,expectedScope:plan.accountScope};if(!await guardAuto()){try{await invoke('trade_completion_result',{...fields,outcome:'rejected',error:'ERR::MARKET_LOCAL_PRE_SEND_ABORT'});reservedIds.delete(item.order.id);}catch{}throw Error('ERR::MARKET_LOCAL_PRE_SEND_ABORT');}let response;try{response=await request(plan.context,'close',item.order.id,item.body,expectedGeneration);}catch(e){const rejected=marketWriteDefinitelyRejected(e);try{await invoke('trade_completion_result',{...fields,outcome:rejected?'rejected':'uncertain',error:String(e)});if(rejected)reservedIds.delete(item.order.id);}catch{}throw e;}try{await invoke('trade_completion_result',{...fields,outcome:'accepted',error:null});}catch{throw Error(L('市场已返回完成回执，但本地回执保存失败，请勿重复','Market confirmed completion, but saving the local receipt failed; do not retry'));}pendingAuto.delete(item.order.id);return response;},publish:rows=>{if(alive.current&&run===generation.current)setResults(rows);}});
   if(!reservedIds.size&&!acceptedIds.size&&!result.some(r=>r.status==='succeeded'||r.status==='uncertain')){const next=pruneReceipts(receipts(storageKey));delete next[recordId];try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{}if(alive.current&&key===current.current.key)setDone(next);}else{const allDone=result.every(r=>r.status==='succeeded'||acceptedIds.has(r.id));const hasUncertain=result.some(r=>r.status==='uncertain')||[...reservedIds].some(id=>!result.some(r=>r.id===id&&r.status==='succeeded'));const nextStatus:Receipt['status']=allDone?(plan.completeEvent&&result.every(r=>r.status==='succeeded')?'done':'partial'):(!hasUncertain&&(result.some(r=>r.status==='succeeded')||acceptedIds.size>0)?'partial':'review');persist({status:nextStatus,at:new Date().toISOString(),results:result});if(alive.current&&run===generation.current&&(nextStatus==='done'||(nextStatus==='partial'&&result.some(r=>r.status==='succeeded'))))triggerSuccessRipple('dialog');}
   if(alive.current&&run===generation.current)await onRefresh();
  }catch(e){if(alive.current&&run===generation.current)setError(L('市场完成结果需核对：','Market completion needs review: ')+String(e));}finally{lock.current=false;if(alive.current)setPanelBusy(false);}
 }
 async function refreshReceipt(id:string){
  const original=done[id],ids=[...new Set(original?.orderIds??original?.results?.map(r=>r.id)??[])].filter(value=>typeof value==='string').slice(0,100),storageKey=key,scope=accounts.scope,actor={...ctx};
  if(!ids.length){setError(L('没有保存对应订单标识，请在我的订单核对','No matching order IDs saved; check My Orders'));return;}
  try{const statuses=await Promise.all(ids.map(orderId=>invoke('trade_completion_status',{eventId:id,orderId,marketAccount:actor.accountId,platform:actor.platform,expectedScope:scope}).then(parseCompletionStatus)));if(storageKey!==current.current.key)return;const state=completionReceiptState(statuses),next=pruneReceipts({...receipts(storageKey),[id]:{...original,status:state==='none'?'review' as const:state,at:new Date().toISOString(),orderIds:ids}});try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{}setDone(next);if(state==='partial'&&original?.status!=='partial')triggerSuccessRipple(candidate?.id===id?'dialog':'panel');setError(state==='none'?L('未找到数据库执行回执，请先手动核对','No database execution receipt found; review manually first'):state==='partial'?L('已有市场完成回执，请核对其他订单后选择已全部核对','Partial completion receipt found; review remaining orders then mark all reviewed'):L('存在执行中或结果不明的请求，请先核对市场','Pending or uncertain completion requests exist; check the market first'));}catch(e){if(storageKey===current.current.key)setError(String(e));}
 }
 async function unlockReceipt(id:string){
  const original=done[id],ids=[...new Set(original?.orderIds??original?.results?.map(r=>r.id)??[])].filter(value=>typeof value==='string').slice(0,100),storageKey=key,scope=accounts.scope,actor={...ctx};
  try{
   if(ids.length){
    await Promise.all(ids.map(orderId=>invoke<boolean>('trade_completion_reset',{eventId:id,orderId,marketAccount:actor.accountId,platform:actor.platform,expectedScope:scope}).catch(()=>false)));
   }
   if(storageKey!==current.current.key)return;
   const statuses=ids.length?await Promise.all(ids.map(orderId=>invoke('trade_completion_status',{eventId:id,orderId,marketAccount:actor.accountId,platform:actor.platform,expectedScope:scope}).then(parseCompletionStatus))):[];
   const state=completionReceiptState(statuses);
   const next=pruneReceipts(receipts(storageKey));
   if(state==='none')delete next[id];
   else next[id]={...original,status:state,at:new Date().toISOString(),orderIds:ids};
   try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{}
   setDone(next);
   setError('');
  }catch(e){
   if(storageKey===current.current.key)setError(String(e));
  }
 }
 function dismiss(id:string){const wasPartial=done[id]?.status==='partial';const next=pruneReceipts({...receipts(key),[id]:{status:'dismissed' as const,at:new Date().toISOString()}});try{localStorage.setItem(key,JSON.stringify(next));}catch{}setDone(next);if(wasPartial)triggerSuccessRipple('panel');}
 function markPartial(id:string){const next=pruneReceipts({...receipts(key),[id]:{status:'partial' as const,at:new Date().toISOString()}});try{localStorage.setItem(key,JSON.stringify(next));}catch{}setDone(next);triggerSuccessRipple('dialog');}
 const profileName=accounts.profiles.find(p=>p.accountScope===accounts.scope&&!p.unassigned)?.name;
 const identity=autoTradeIdentity({ready:accounts.ready&&!accounts.switching,scope:accounts.scope,profileName,marketName:session.ingameName,verified:session.connected&&session.verified===true,accountId:ctx.accountId,platform,sessionPlatform:session.platform});
 autoAllowed.current=!!(native&&compact&&!readOnly&&autoTrusted&&marketPrefs.autoCompleteTrades&&identity&&session.sessionGeneration!==undefined&&autoTradeExact(candidate,match)&&plan?.completeEvent&&autoPlanId.current===plan.id);
 useEscapeHandler(compact&&['counting','paused','executing'].includes(autoView.phase),()=>{setUserCancelled(true);autoPaused.current=true;autoTimer.current?.cancel();if(native)void emit('trade-auto-cancel').catch(()=>{});});
 useEffect(()=>{if(!compact)return;autoPaused.current=false;autoPhaseRef.current='idle';setUserCancelled(false);setReviewOverlayState({open:false,autoPhase:'idle',userCancelled:false});setAutoView({phase:'idle',seconds:marketPrefs.autoTradeDelaySeconds});setDocVisible(typeof document==='undefined'||document.visibilityState==='visible');const onVis=()=>{const vis=document.visibilityState==='visible';setDocVisible(vis);if(!vis&&autoTimer.current!==null){autoPaused.current=true;autoTimer.current.cancel();runner.current?.cancel();}};document.addEventListener('visibilitychange',onVis);return()=>{autoTimer.current?.cancel();document.removeEventListener('visibilitychange',onVis);};},[compact,key,(initialEvent as any)?.id,marketPrefs.autoTradeDelaySeconds]);
 useEffect(()=>{if(!native||!compact||readOnly||!autoTrusted||!marketPrefs.autoCompleteTrades||!identity||!setsReady||!market.length||disabled||busy||!initialEvent)return;const event=parseGameTradeFinished(initialEvent,accounts.scope);if(!event?.complete||event.kind==='exchange'||done[event.id]||Date.now()-Date.parse(event.capturedAt)>15*60000)return;const attempt=key+':'+session.sessionGeneration+':'+event.id;if(autoPreviewed.current.has(attempt))return;autoPreviewed.current.add(attempt);void preview(event,true);},[compact,readOnly,autoTrusted,marketPrefs.autoCompleteTrades,identity,setsReady,market.length,disabled,busy,initialEvent,key,session.sessionGeneration]);
 useEffect(()=>{if(!docVisible||!plan||autoPlanId.current!==plan.id||!autoAllowed.current||done[plan.candidateId])return;const captured={ctx:{...ctx},scope:accounts.scope,sessionGeneration:session.sessionGeneration,eventId:plan.candidateId};
  const valid=()=>{let enabled=false;try{enabled=parseMarketPreferences(localStorage.getItem(marketPreferenceKey)).autoCompleteTrades;}catch{}return enabled&&autoAllowed.current&&alive.current&&document.visibilityState==='visible'&&current.current.scope===captured.scope&&current.current.sessionGeneration===captured.sessionGeneration&&sameBulkContext(current.current.ctx,captured.ctx)&&Date.now()-Date.parse(candidate!.occurredAt)<=15*60000&&Date.parse(candidate!.occurredAt)<=Date.now()+60000;};
  let cachedMine:{at:number;orders:BulkOrder[]}|null=null;
  let inFlightMine:Promise<BulkOrder[]>|null=null;
  const fetchMine=()=>{
   const now=Date.now();
   if(cachedMine&&now-cachedMine.at<1500)return Promise.resolve(cachedMine.orders);
   if(!inFlightMine){
    inFlightMine=request(captured.ctx,'mine','',{},captured.sessionGeneration??null)
     .then(v=>{const orders=decode(v.data);cachedMine={at:Date.now(),orders};return orders;})
     .finally(()=>{inFlightMine=null;});
   }
   return inFlightMine;
  };
  const guard=async(pending:readonly BulkOrder[])=>{if(!valid())return false;try{const [content,liveSession,profiles,latest]=await Promise.all([invoke<any>('overlay_content'),invoke<MarketSession>('market_session'),invoke('account_profiles'),fetchMine()]);if(!valid()||!autoOverlayMatches(content,captured.eventId,captured.scope))return false;const event=parseGameTradeFinished(content.payload,captured.scope);if(!event||autoCandidateFingerprint(gameTradeCandidate(event))!==autoCandidateFingerprint(candidate!))return false;const active=parseAccountProfiles(profiles).find(p=>p.active&&!p.unassigned);if(!autoTradeIdentity({ready:true,scope:active?.accountScope??'',profileName:active?.name,marketName:liveSession.ingameName,verified:liveSession.connected&&liveSession.verified===true,accountId:liveSession.accountId??'',platform:captured.ctx.platform,sessionPlatform:liveSession.platform})||active?.accountScope!==captured.scope||liveSession.accountId!==captured.ctx.accountId||liveSession.sessionGeneration!==captured.sessionGeneration)return false;return pending.every(order=>{const matches=latest.filter(o=>o.id===order.id);return matches.length===1&&bulkOrderFingerprint(matches[0])===bulkOrderFingerprint(order);});}catch{return false;}};
  const delayMs=Math.max(1,marketPrefs.autoTradeDelaySeconds)*1000;
  const timer=new TradeAutoCountdown({delayMs,clock:{now:Date.now,set:(callback,ms)=>setTimeout(callback,ms),clear:value=>clearTimeout(value as ReturnType<typeof setTimeout>)},eligible:valid,execute:async current=>{await execute({current:()=>current()&&valid(),guard});},update:view=>{autoPhaseRef.current=view.phase;if(alive.current)setAutoView(view);}});autoTimer.current=timer;timer.start();if(autoPaused.current)timer.pause();return()=>{timer.cancel();if(autoTimer.current===timer)autoTimer.current=null;};
 },[docVisible,plan?.id,marketPrefs.autoTradeDelaySeconds]);
 useEffect(()=>{if(!native||!compact)return;const stop=()=>{autoPaused.current=true;autoTimer.current?.cancel();autoPlanId.current=null;generation.current++;runner.current?.cancel();};const off=listen('trade-auto-cancel',stop);return()=>{stop();void off.then(f=>f()).catch(()=>{});};},[compact,key]);
 useEffect(()=>{if(!marketPrefs.autoCompleteTrades||!identity||!autoTrusted){autoTimer.current?.cancel();}},[marketPrefs.autoCompleteTrades,identity,autoTrusted]);
 const nativeVisible=gameEvents.filter(e=>Date.now()-Date.parse(e.capturedAt)<=15*60000&&!['done','dismissed'].includes(done[e.id]?.status??''));
 const visible=trades.filter(t=>!['done','dismissed'].includes(done[t.id]?.status??''));
 const compactReviewTarget=compact
  ?(candidate
   ?{id:candidate.id,scope:candidate.accountScope,partner:candidate.partner,side:candidate.side,complete:candidate.identitiesComplete===true}
   :nativeVisible[0]
    ?{id:nativeVisible[0].id,scope:accounts.scope,partner:nativeVisible[0].partner,side:nativeVisible[0].kind,complete:nativeVisible[0].complete}
    :null)
  :null;
 const compactPurchaseReviewEnabled=compactReviewTarget?autoPurchaseReviewEligible({enabled:marketPrefs.autoPositiveReviewOnPurchase,compact,autoTrusted,readOnly,side:compactReviewTarget.side,complete:compactReviewTarget.complete,canWrite:!readOnly&&session.verified===true,partner:compactReviewTarget.partner}):false;
 const compactActiveEvent=compact?(nativeVisible[0]??gameEvents[0]??null):null;
 const compactActiveId=compact?(candidate?.id??compactActiveEvent?.id??''):'';
 const compactReceiptStatus=compact&&compactActiveId?done[compactActiveId]?.status:undefined;
 const compactOrderSettled=compact&&(compactReceiptStatus==='done'||results.some(r=>r.status==='succeeded'));
 const parsedCompactInitial=compact&&initialEvent?parseGameTradeFinished(initialEvent,accounts.scope):null;
 const compactAttemptKey=parsedCompactInitial?`${key}:${session.sessionGeneration}:${parsedCompactInitial.id}`:'';
 const compactWaitingAutoPreview=Boolean(native&&compact&&!readOnly&&autoTrusted&&marketPrefs.autoCompleteTrades&&identity&&parsedCompactInitial?.complete&&parsedCompactInitial.kind!=='exchange'&&!done[parsedCompactInitial.id]&&Date.now()-Date.parse(parsedCompactInitial.capturedAt)<=15*60000&&!autoPreviewed.current.has(compactAttemptKey));
 const compactWaitingCountdownArm=Boolean(compact&&!docVisible&&plan&&autoPlanId.current===plan.id&&autoAllowed.current&&!done[plan.candidateId]);
 const compactAutoCloseDelayMs=compact?resolveTradeOverlayAutoCloseMs({
  preview:readOnly,
  hovered:false,
  loading:externalLoading||!setsReady||compactWaitingAutoPreview||compactWaitingCountdownArm,
  busy,
  reviewFormOpen:reviewOverlayState.open,
  hasError:Boolean(error),
  settlePhase:autoView.phase,
  reviewAutoPhase:compactPurchaseReviewEnabled?reviewOverlayState.autoPhase:'idle',
  orderSettled:compactOrderSettled,
  userCancelled:userCancelled||reviewOverlayState.userCancelled,
  delaySeconds:marketPrefs.autoTradeDelaySeconds,
 }):null;
 useEffect(()=>{
  if(!compact)return;
  onAutoCloseRef.current?.(compactAutoCloseDelayMs);
 },[compact,compactAutoCloseDelayMs]);
 if(compact){
  const orderSettled=compactOrderSettled;
  const settledSummary=plan?.items.map(i=>`${i.label} ×${i.body.quantity}`).join(', ')??'';
  return (
   <div className="tradeFinishPanel tradeFinishCompact">
    {autoView.phase!=='idle'&&!orderSettled&&(
     <div className={'tradeCompactStatusBar'+(autoView.phase==='cancelled'?' is-muted':'')} role="status">
      <strong>
       {autoView.phase==='counting'
        ?L(`${autoView.seconds} 秒后自动结算 WM 挂单`,`Auto-settling WFM order in ${autoView.seconds}s`)
        :autoView.phase==='paused'
         ?L('自动结算已暂停','Auto-settlement paused')
         :autoView.phase==='executing'
          ?L('正在自动结算 WM 挂单…','Settling WFM order…')
          :autoView.phase==='done'
           ?L('WM 自动结算已完成','WFM auto-settlement finished')
           :L('已取消自动结算','Auto-settlement cancelled')}
      </strong>
      {autoView.phase==='paused'&&<button type="button" disabled={busy} onClick={()=>autoTimer.current?.resume()}>{L('继续','Resume')}</button>}
      {['counting','paused','executing'].includes(autoView.phase)&&(
       <button type="button" className="tradeAutoCancelBtn" onClick={()=>{setUserCancelled(true);autoPaused.current=true;autoTimer.current?.cancel();runner.current?.cancel();if(native)void emit('trade-auto-cancel').catch(()=>{});}}>
        {L('取消','Cancel')}
       </button>
      )}
     </div>
    )}
    {orderSettled&&(
     <div className="tradeCompactStatusBar is-done" role="status">
      <strong>✓ {settledSummary?L(`WM 订单已结算 · ${settledSummary}`,`WFM order settled · ${settledSummary}`):L('WM 订单已自动结算','WFM order settled')}</strong>
     </div>
    )}
    {!orderSettled&&autoView.phase==='idle'&&plan&&!results.length&&(
     <div className="tradeCompactStatusBar" role="status">
      <strong>{L(`匹配到 WM 订单：${settledSummary}`,`Matched WFM order: ${settledSummary}`)}</strong>
      <button type="button" disabled={readOnly||busy||disabled||session.verified!==true} onClick={()=>void execute()}>
       {L('结算挂单','Settle')}
      </button>
     </div>
    )}
    {error&&<p className="tradeCompactHint" role="alert">{error}</p>}
    {compactReviewTarget&&(
     <TradeReputation
      key={compactReviewTarget.id}
      canWrite={!readOnly&&session.verified===true}
      eventId={compactReviewTarget.id}
      scope={compactReviewTarget.scope}
      partner={compactReviewTarget.partner}
      context={ctx}
      disabled={panelBusy||auctionBusy||disabled}
      onBusy={setReviewBusy}
      autoReviewEnabled={compactPurchaseReviewEnabled}
      autoDelaySeconds={marketPrefs.autoTradeDelaySeconds}
      onOverlayStateChange={setReviewOverlayState}
     />
    )}
   </div>
  );
 }
 return <div className="tradeFinishPanel">{<button disabled={!native||disabled||busy||!ctx.accountId} onClick={()=>{setOpen(!open);if(!open)void load();}}>{L("同步已确认成交到市场","Sync confirmed trades to the market")}</button>}{open&&<section className={panelSuccessPulse&&!reduced?'motionSuccessRipple':undefined}><header><strong>{L("已在本地确认的成交 · 最近 15 分钟","Locally confirmed trades · Last 15 minutes")}</strong><button disabled={busy} onClick={()=>{void load();if(source==='game')void loadRecentGameEvents();}}>{L("刷新","Refresh")}</button></header>{<div className="tradeFinishSources"><button aria-pressed={source==='game'} onClick={()=>setSource('game')}>{L('游戏成交 · ','In-game trades · ')}{nativeVisible.length}</button><button aria-pressed={source==='chat'} onClick={()=>{setSource('chat');void load();}}>{L("手动确认记录","Manually confirmed record")}</button></div>}<p>{L("先核对游戏成交，再匹配并审阅市场订单。这里只在点击确认后登记市场成交。","Check the game trade and matching orders. Orders are marked complete after confirmation.")}</p>{source==='game'&&nativeVisible.map(event=><div className={'tradeFinishCandidate'+(focusedEventId===event.id?' motionFocusPulse':'')} data-focused={focusedEventId===event.id?'true':undefined} style={focusedEventId===event.id?{background:'rgba(146, 116, 205, 0.16)',borderLeft:'3px solid #9274cd',paddingLeft:8}:undefined} key={event.id}><span>{event.kind==='sale'?L("卖出","Sell"):event.kind==='purchase'?L("买入","Buy"):L("物品交换","Item exchange")} · {event.partner||L("交易对象未记录","Trading partner unavailable")}<small>{[...event.sent,...event.received].map(i=>(i.rawDisplayName??market.find(m=>m.gameRef===i.itemId)?.slug??i.itemId)+' ×'+i.quantity+(i.rank!=null?L(" · 等级 "," · Rank ")+i.rank:'')).join(' / ')} · {L(`实付 ${event.platinum??'—'} 白金`,`Paid ${event.platinum??'—'} Platinum`)} · {event.complete?L('已确认游戏成交','Confirmed in-game trade'):L("部分物品待核实","Some items need review")}</small></span>{done[event.id]&&done[event.id].status!=='partial'?<span>{L("上次市场同步结果需手动核对","The previous market sync needs review")}</span>:<button disabled={busy||disabled||!ctx.accountId} onClick={()=>void preview(event)}>{done[event.id]?.status==='partial'?L("继续核对其他订单","Continue reviewing other orders"):L("核对订单","Review order")}</button>}{done[event.id]&&<button disabled={busy||!ctx.accountId} onClick={()=>void refreshReceipt(event.id)}>{L("刷新回执","Refresh receipts")}</button>}{(done[event.id]?.status==='inflight'||done[event.id]?.status==='review')&&<button disabled={busy||!ctx.accountId} onClick={()=>void unlockReceipt(event.id)}>{L("解除待定锁","Unlock retry")}</button>}<button disabled={busy} onClick={()=>dismiss(event.id)}>{done[event.id]?.status==='partial'?L("已全部核对","All reviewed"):L('忽略市场同步','Ignore market sync')}</button></div>)}{source==='game'&&!nativeVisible.length&&<p>{L("暂无近期游戏成交。","No recent game trades.")}</p>}{error&&<p role="alert">{error}</p>}{source==='chat'&&visible.map(t=><div className={'tradeFinishCandidate'+(focusedEventId===t.id?' motionFocusPulse':'')} key={t.id}><span>{t.name} ×{t.quantity}<small>{t.side==='sale'?L("卖出","Sell"):L("买入","Buy")} · {t.partner||L("交易对象未记录","Trading partner unavailable")} · {L(`实付 ${t.platinum} 白金`,`Paid ${t.platinum} Platinum`)} · {new Date(t.ts).toLocaleTimeString()}</small></span>{done[t.id]&&done[t.id].status!=='partial'?<span role="status">{done[t.id].status==='inflight'?L("上次结果待核对","Previous result needs review"):L('存在未完成或待核实结果，请在我的订单手动核对','Incomplete or uncertain results exist; check My Orders manually')}</span>:<button disabled={busy||disabled||!ctx.accountId} onClick={()=>void preview(t)}>{done[t.id]?.status==='partial'?L("继续核对其他订单","Continue reviewing other orders"):L("匹配订单","Matching order")}</button>}{done[t.id]&&<button disabled={busy||!ctx.accountId} onClick={()=>void refreshReceipt(t.id)}>{L("刷新回执","Refresh receipts")}</button>}{(done[t.id]?.status==='inflight'||done[t.id]?.status==='review')&&<button disabled={busy||!ctx.accountId} onClick={()=>void unlockReceipt(t.id)}>{L("解除待定锁","Unlock retry")}</button>}{done[t.id]?.status==='partial'&&<button disabled={busy} onClick={()=>dismiss(t.id)}>{L("已全部核对","All reviewed")}</button>}</div>)}{source==='chat'&&!visible.length&&<p>{L("没有待同步的近期已确认成交。","No recent confirmed trades to sync.")}</p>}</section>}{candidate&&<div className="marketBulkShade"><section ref={dialog} className={'marketBulkDialog'+(dialogSuccessPulse&&!reduced?' motionSuccessRipple':'')} role="dialog" aria-modal={true} aria-label={L("成交订单完成计划","Trade completion plan")}><header><h2>{L("核对市场成交","Review market completion")}</h2><span>{session.ingameName} · {platform.toUpperCase()}</span><button disabled={busy} aria-label={L("关闭完成计划","Close completion plan")} onClick={()=>{setCandidate(null);setPlan(null);}}>×</button></header><p>{candidate.partner||L("交易对象未记录","Trading partner unavailable")} · {L(`实付 ${candidate.platinum??'—'} 白金`,`Paid ${candidate.platinum??'—'} Platinum`)} · {new Date(candidate.occurredAt).toLocaleString()}</p><p>{match?.reason}</p>{!plan&&candidate.side!=='exchange'&&<><div className="tradeFinishManual"><label>{L("成交等级","Traded rank")}<input type="number" min="0" max="20" value={rank} placeholder={L("未知","Unknown")} onChange={e=>setRank(e.target.value)}/></label><button onClick={rematch}>{L("按等级重新匹配","Match this rank")}</button></div><div className="tradeFinishManual"><label>{L("手动指定确切订单","Choose the exact order manually")}<ThemeSelect label={L("手动指定确切订单","Choose the exact order manually")} value={manualId} onChange={value=>{setManualId(value);setManualConfirmed(false);}} options={[['',L("请选择","Choose an order")],...orders.filter(o=>o.type===(candidate.side==='sale'?'sell':'buy')).map(o=>[o.id,`${market.find(m=>m.id===o.itemId)?.slug??o.itemId} · ${L('等级','Rank')} ${o.rank??'—'} · ×${o.quantity} · ${o.platinum} ${L('白金','Platinum')}`])]}/></label><label>{L("市场完成数量","Quantity to complete")}<input type="number" min="1" value={manualQuantity} onChange={e=>setManualQuantity(Number(e.target.value))}/></label><label><input type="checkbox" checked={manualConfirmed} onChange={e=>setManualConfirmed(e.target.checked)}/>{L("已核对物品、等级、方向及数量与游戏成交一致","I verified the item, rank, direction and quantity against the game trade")}</label><button disabled={!manualId||!manualConfirmed} onClick={manual}>{L("使用此订单","Use this order")}</button></div></>}{plan&&<div className="marketBulkRows"><table><thead><tr><th>{L("市场订单","Market order")}</th><th>{L("已完成数量","Completed quantity")}</th><th>{L("规格","Variant")}</th></tr></thead><tbody>{plan.items.map(item=><tr key={item.order.id}><td>{item.label}<small>{item.order.id}</small></td><td>{item.body.quantity}</td><td>{item.order.type==='sell'?L("出售","Sell"):L("收购","Buy")} · {L('等级','Rank')} {item.order.rank??'—'} · {L('原订单','Original')} ×{item.order.quantity}</td></tr>)}</tbody></table></div>}{results.map(r=><p key={r.id}>{r.id} · {r.status==='succeeded'?L("市场已确认","Confirmed by market"):r.status==='uncertain'?L("结果待核对","Result needs review"):r.status==='skipped'?L("已跳过","Skipped"):L("未完成","Incomplete")} · {r.message}</p>)}{error&&<p role="alert">{error}</p>}<TradeFinishAuction canWrite={!readOnly&&session.verified===true} candidate={candidate} context={ctx} disabled={panelBusy||reviewBusy||disabled} onBusy={setAuctionBusy} onRefresh={onRefresh} onAccepted={()=>markPartial(candidate.id)}/><TradeReputation canWrite={!readOnly&&session.verified===true} eventId={candidate.id} scope={candidate.accountScope} partner={candidate.partner} context={ctx} disabled={panelBusy||auctionBusy||disabled} onBusy={setReviewBusy}/><footer><span>{L("登记市场成交与提交好评都需要明确点击确认。","Market completion and reviews require confirmation.")}</span><button disabled={busy} onClick={()=>{setCandidate(null);setPlan(null);}}>{L("关闭","Close")}</button>{plan&&!results.length&&<button disabled={readOnly||busy||disabled||session.verified!==true||!!done[candidate.id]&&done[candidate.id].status!=='partial'||!sameBulkContext(plan.context,ctx)} onClick={()=>void execute()}>{L("确认游戏已成交，登记市场完成","Confirm the in-game trade and mark orders complete")}</button>}{!busy&&done[candidate.id]?.status==='partial'&&<button onClick={()=>{dismiss(candidate.id);setCandidate(null);setPlan(null);}}>{L("本次市场订单已全部核对","All market orders for this trade were reviewed")}</button>}{busy&&<button onClick={()=>{autoTimer.current?.cancel();runner.current?.cancel();if(native)void emit('trade-auto-cancel').catch(()=>{});}}>{L("取消剩余任务","Cancel remaining tasks")}</button>}</footer></section></div>}</div>;
}
