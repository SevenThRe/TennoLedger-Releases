import {useTranslation} from 'react-i18next';
import {parseCompletionStatus} from './tradeCompletionReceipt';
import {marketWriteDefinitelyRejected} from './marketActions';
import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import type {BulkContext} from './marketBulkModel';
import {reputationRequest} from './tradeReputationModel';
import {
 TradeAutoCountdown,
 type AutoTradePhase,
 type AutoTradeView,
} from './tradeAutoModel';
import {
 DEFAULT_AUTO_TRADE_DELAY_SECONDS,
 marketPreferenceKey,
 parseMarketPreferences,
} from './marketPreferencesModel';
import {useEscapeHandler} from './escapeStack';

const DEFAULT_AUTO_REVIEW_TEXT='Thanks for the trade! +1';

export default function TradeReputation({
 eventId,
 scope,
 partner,
 context,
 disabled,
 onBusy,
 canWrite,
 autoReviewEnabled=false,
 autoDelaySeconds=DEFAULT_AUTO_TRADE_DELAY_SECONDS,
 onOverlayStateChange,
}:{
 eventId:string;
 scope:string;
 partner:string;
 context:BulkContext;
 disabled:boolean;
 canWrite:boolean;
 onBusy:(v:boolean)=>void;
 autoReviewEnabled?:boolean;
 autoDelaySeconds?:number;
 onOverlayStateChange?:(state:{open:boolean;autoPhase:AutoTradePhase;userCancelled:boolean})=>void;
}){
 const {i18n}=useTranslation(),L=(zh:string,en:string)=>i18n.language.startsWith('en')?en:zh;

 const [open,setOpen]=useState(false);
 const [text,setText]=useState('');
 const [checked,setChecked]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [finished,setFinished]=useState(false);
 const [autoView,setAutoView]=useState<AutoTradeView>({phase:'idle',seconds:autoDelaySeconds});
 const [autoOutcome,setAutoOutcome]=useState<'idle'|'submitted'|'failed'|'cancelled'>('idle');
 const [autoCancelled,setAutoCancelled]=useState(false);
 const [docVisible,setDocVisible]=useState(()=>typeof document==='undefined'||document.visibilityState==='visible');
 const onOverlayStateRef=useRef(onOverlayStateChange);
 onOverlayStateRef.current=onOverlayStateChange;

 useEffect(()=>{
  if(typeof document==='undefined')return;
  const onVis=()=>setDocVisible(document.visibilityState==='visible');
  document.addEventListener('visibilitychange',onVis);
  return()=>document.removeEventListener('visibilitychange',onVis);
 },[]);

 useEffect(()=>{
  onOverlayStateRef.current?.({open,autoPhase:autoView.phase,userCancelled:autoCancelled});
 },[open,autoView.phase,autoCancelled]);

 const lock=useRef(false),generation=useRef(0),alive=useRef(true);
 const autoTimer=useRef<TradeAutoCountdown|null>(null);
 const autoCancelledRef=useRef(false);
 const autoStartedForRef=useRef<string>('');
 const finishedRef=useRef(false);
 finishedRef.current=finished;
 const disabledRef=useRef(disabled);
 disabledRef.current=disabled;
 const canWriteRef=useRef(canWrite);
 canWriteRef.current=canWrite;
 const onBusyRef=useRef(onBusy);
 onBusyRef.current=onBusy;

 const cancelAutoReview=()=>{
  autoCancelledRef.current=true;
  setAutoCancelled(true);
  setAutoOutcome(prev=>prev==='submitted'?'submitted':'cancelled');
  autoTimer.current?.cancel();
 };

 useEscapeHandler(autoReviewEnabled&&['counting','paused','executing'].includes(autoView.phase),cancelAutoReview);

 useEffect(()=>{
  generation.current++;
  autoTimer.current?.cancel();
  autoTimer.current=null;
  autoCancelledRef.current=false;
  autoStartedForRef.current='';
  setOpen(false);
  setText('');
  setChecked(false);
  setMessage('');
  setFinished(false);
  setAutoCancelled(false);
  setAutoOutcome('idle');
  setAutoView({phase:'idle',seconds:autoDelaySeconds});
 },[eventId,scope,partner,context.accountId,context.platform]);

 useEffect(()=>{
  alive.current=true;
  return()=>{
   alive.current=false;
   generation.current++;
   autoTimer.current?.cancel();
   autoTimer.current=null;
   onBusyRef.current(false);
  };
 },[]);

 async function submit(automatic=false):Promise<boolean>{
  if(lock.current||!canWriteRef.current||disabledRef.current||!native||finishedRef.current)return false;
  if(!automatic&&!checked)return false;
  if(automatic&&autoCancelledRef.current)return false;
  lock.current=true;setBusy(true);onBusyRef.current(true);setMessage('');const run=generation.current;
  try{
   const reviewText=automatic?DEFAULT_AUTO_REVIEW_TEXT:text;
   const request=reputationRequest(partner,reviewText);
   const fields={eventId,orderId:request.receiptOrderId,marketAccount:context.accountId,platform:context.platform,expectedScope:scope};
   const receipt=await invoke<{acquired:boolean;status:string}>('trade_completion_intent',fields);
   if(!receipt.acquired){
    if(alive.current&&run===generation.current){
     setFinished(true);
     if(automatic&&receipt.status==='accepted')setAutoOutcome('submitted');
     setMessage(receipt.status==='accepted'?L("此成交的好评已提交","A positive review was already submitted for this trade"):L("已有提交意图或结果待核对，未重复发送","An existing submission or uncertain result was found; it was not resent"));
    }
    return receipt.status==='accepted';
   }
   if(!alive.current||run!==generation.current||(automatic&&autoCancelledRef.current)){
    try{await invoke('trade_completion_result',{...fields,outcome:'uncertain',error:L("已取消或会话变化，未发送评价请求","Cancelled or session changed; no review was sent")});}catch{}
    if(automatic&&alive.current&&run===generation.current)setAutoOutcome('cancelled');
    return false;
   }
   try{
    await invoke('market_request_scoped',{action:'review',key:request.key,platform:context.platform,body:request.body,expectedAccount:context.accountId,expectedPlatform:context.platform});
   }catch(e){
    const rejected=marketWriteDefinitelyRejected(e);
    let released=false;
    try{await invoke('trade_completion_result',{...fields,outcome:rejected?'rejected':'uncertain',error:String(e)});released=rejected;}catch{}
    if(!released&&alive.current&&run===generation.current)setFinished(true);
    throw e;
   }
   await invoke('trade_completion_result',{...fields,outcome:'accepted',error:null});
   if(alive.current&&run===generation.current){
    setFinished(true);
    if(automatic)setAutoOutcome('submitted');
    setMessage(automatic?L(`已自动给 ${partner} 提交 WM 好评`,`Automatically submitted positive review for ${partner}`):L("市场已确认收到好评","The market confirmed the positive review"));
   }
   return true;
  }catch(e){
   if(alive.current&&run===generation.current){
    if(automatic)setAutoOutcome('failed');
    setMessage(String(e)+L("；未自动重试，请在 WM 核对","; no automatic retry was made. Check the market response"));
   }
   return false;
  }finally{
   lock.current=false;
   if(alive.current){setBusy(false);onBusyRef.current(false);}
  }
 }

 const submitRef=useRef(submit);submitRef.current=submit;

 useEffect(()=>{
  if(!native||(!open&&!autoReviewEnabled))return;
  if(!open&&autoReviewEnabled&&!docVisible)return;
  let live=true;
  let orderId:string;
  try{orderId=reputationRequest(partner,'').receiptOrderId;}catch{return;}
  void invoke('trade_completion_status',{eventId,orderId,marketAccount:context.accountId,platform:context.platform,expectedScope:scope})
   .then(parseCompletionStatus)
   .then(status=>{
    if(!live)return;
    if(status&&status!=='rejected'){
     setFinished(true);
     autoTimer.current?.cancel();
     setMessage(status==='accepted'?L("此成交已有好评成功回执","A positive review was already recorded for this trade"):L("此评价已有执行意图或结果待核对，未重复发送","This review has an existing submission or uncertain result; it was not resent"));
     return;
    }
    if(!autoReviewEnabled||!canWriteRef.current||disabledRef.current||autoCancelledRef.current||finishedRef.current)return;
    const armKey=`${eventId}:${scope}:${partner}:${context.accountId}:${context.platform}`;
    if(autoStartedForRef.current===armKey)return;
    autoStartedForRef.current=armKey;

    const eligibleNow=()=>{
     let prefEnabled=false;
     try{prefEnabled=parseMarketPreferences(localStorage.getItem(marketPreferenceKey)).autoPositiveReviewOnPurchase;}catch{}
     return prefEnabled&&!autoCancelledRef.current&&!finishedRef.current&&alive.current&&document.visibilityState==='visible'&&canWriteRef.current&&!disabledRef.current;
    };

    const timer=new TradeAutoCountdown({
     delayMs:Math.max(1,autoDelaySeconds)*1000,
     clock:{
      now:Date.now,
      set:(cb,ms)=>setTimeout(cb,ms),
      clear:id=>clearTimeout(id as ReturnType<typeof setTimeout>),
     },
     eligible:eligibleNow,
     update:view=>{if(alive.current)setAutoView(view);},
     execute:async current=>{
      if(!current()||!eligibleNow()){
       if(alive.current)setAutoOutcome('cancelled');
       throw Error('Automatic positive review cancelled');
      }
      const submitted=await submitRef.current(true);
      if(!submitted){
       if(alive.current)setAutoOutcome(prev=>prev==='failed'?'failed':'cancelled');
       throw Error('Automatic positive review not submitted');
      }
     },
    });
    autoTimer.current=timer;
    timer.start();
   })
   .catch(()=>{});
  return()=>{live=false;};
 },[open,autoReviewEnabled,autoDelaySeconds,canWrite,disabled,docVisible,eventId,scope,partner,context.accountId,context.platform]);

 useEffect(()=>{
  if(lock.current)return;
  if(!autoReviewEnabled||!canWrite){
   autoTimer.current?.cancel();
   autoTimer.current=null;
   return;
  }
  if(disabled){
   autoTimer.current?.cancel();
   autoTimer.current=null;
   if(!autoCancelledRef.current&&!finishedRef.current){
    autoStartedForRef.current='';
    setAutoView({phase:'idle',seconds:autoDelaySeconds});
   }
  }
 },[autoReviewEnabled,canWrite,disabled,autoDelaySeconds]);

 return (
  <div className="tradeReputation">
   {autoReviewEnabled&&!finished&&autoView.phase!=='idle'&&autoOutcome!=='failed'&&(
    <div
     className={'tradeAutoCountdown tradeReviewAutoCountdown'+(autoCancelled||autoView.phase==='cancelled'?' is-cancelled':'')}
     role="status"
    >
     <strong>
      {autoView.phase==='counting'
       ?L(`${autoView.seconds} 秒后自动给 ${partner} 提交 WM 好评`,`${autoView.seconds}s until automatic positive review for ${partner}`)
       :autoView.phase==='executing'
        ?L(`正在给 ${partner} 提交 WM 好评…`,`Submitting positive review for ${partner}…`)
        :autoView.phase==='done'&&autoOutcome==='submitted'
         ?L(`已自动给 ${partner} 提交 WM 好评`,`Positive review submitted for ${partner}`)
         :L('已取消自动好评','Automatic positive review cancelled')}
     </strong>
     {['counting','paused','executing'].includes(autoView.phase)&&(
      <button type="button" className="tradeAutoCancelBtn" onClick={cancelAutoReview}>
       {L('取消好评','Cancel review')}
      </button>
     )}
    </div>
   )}
   <button
    type="button"
    disabled={disabled||busy||!partner}
    onClick={()=>{
     if(!open)cancelAutoReview();
     setOpen(!open);
    }}
   >
    {L("评价交易对象","Leave a positive review")}
   </button>
   {open&&(
    <div>
     <label>{L("交易对象 ","Trading partner ")}<strong>{partner||L("未核实","Unverified")}</strong></label>
     <textarea aria-label={L("给交易对象的好评","Positive review for the trading partner")} placeholder={L("可填写评价内容","Add a message (optional)")} maxLength={500} value={text} disabled={busy||finished} onChange={e=>setText(e.target.value)}/>
     <label><input type="checkbox" checked={checked} disabled={busy||finished} onChange={e=>setChecked(e.target.checked)}/>{L("已核对交易对象，向其提交好评","I checked the trading partner and want to submit a positive review")}</label>
     <button type="button" disabled={disabled||!canWrite||busy||!native||!checked||finished} onClick={()=>void submit(false)}>{busy?L("提交中…","Submitting…"):L("提交 WM 好评","Submit positive review")}</button>
    </div>
   )}
   {message&&<p role="status">{message}</p>}
  </div>
 );
}
