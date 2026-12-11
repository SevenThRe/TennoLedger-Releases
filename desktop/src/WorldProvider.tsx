import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import {appToastStore,dismissAppToast,isWindowForeground,markAppToastHistoryItemRead,markAppToastHistoryItemsRead,pauseAllAppToasts,resumeAllAppToasts,type AppToastTone} from './appToast';
import {computeAppToastStackLayout,orderToastsNewestFirst} from './appToastStackModel';
import {useEscapeHandler} from './escapeStack';
import {useCopyFeedback} from './useCopyFeedback';
import {MOTION_DURATIONS,MOTION_SPRINGS} from './motionModel';
import {useMotion} from './MotionProvider';
import './appToast.css';
import {
 DEFAULT_NOTICE_DISPLAY_MS,
 createNoticeTimer,
 defaultDelivery,
 dismissAllNotices,
 dismissHeadNotice,
 dismissNoticeById,
 emptyWorld,
 enqueueNotice,
 canAutoDismissNotice,
 notificationStateHint,
 noticeForScope,
 pauseNoticeTimer,
 previewWorldStatus,
 resumeNoticeTimer,
 startNoticeTimer,
 syncNoticeTimerHead,
 worldPreviewEnabled,
 type NoticeTimerState,
 type Subscriptions,
 type WorldNotice,
 type WorldStatus,
} from './worldModel';
import {installNotificationAudioUnlock,playNotificationChime,shouldPlayInAppSound} from './notificationSound';
import {WORLD_FALLBACK_POLL_MS,WORLD_UPDATED_EVENT,mergeWorldStatusUpdate} from './marketEvents';
import {useOrdisNotificationTakeover} from './useOrdisIdlePrefs';
export const worldQA=worldPreviewEnabled(import.meta.env.DEV,location.search);
const Context=createContext<{status:WorldStatus;loaded:boolean;busy:boolean;testing:boolean;testNotice:()=>Promise<WorldNotice>;testBountyNotice:()=>Promise<WorldNotice>;save:(settings:Subscriptions)=>Promise<void>}>({status:emptyWorld(),loaded:false,busy:false,testing:false,testNotice:async()=>{throw Error('通知尚未就绪');},testBountyNotice:async()=>{throw Error('赏金通知尚未就绪');},save:async()=>{}});
export function useWorld(){return useContext(Context);}

function toastIcon(tone:AppToastTone){
 if(tone==='success')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>;
 if(tone==='warning')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4m0 3.5v.1M10.3 4.6 2.8 17.5a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0Z"/></svg>;
 if(tone==='error')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5m0 3v.1"/><circle cx="12" cy="12" r="9"/></svg>;
 return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v6m0-10v.1"/><circle cx="12" cy="12" r="9"/></svg>;
}

export function AppToastHost(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),{reduced,springs,durations}=useMotion();
 const [focusedId,setFocusedId]=useState<string|null>(null);
 const [hovered,setHovered]=useState(false);
 const [focusWithin,setFocusWithin]=useState(false);
 const [heightsById,setHeightsById]=useState<Record<string,number>>({});
 const stackRef=useRef<HTMLDivElement|null>(null);
 const pointerSelectingRef=useRef(false);
 const cardNodesRef=useRef<Map<string,HTMLDivElement>>(new Map());
 const observerRef=useRef<ResizeObserver|null>(null);
 const leaveTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const {isCopied,markCopied}=useCopyFeedback(1400);
 const items=useSyncExternalStore(appToastStore.subscribe,appToastStore.getSnapshot,appToastStore.getSnapshot);
 const orderedItems=useMemo(()=>orderToastsNewestFirst(items),[items]);

 useEffect(()=>{
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(entries=>{
   setHeightsById(prev=>{
    let next:Record<string,number>|null=null;
    for(const entry of entries){
     const el=entry.target as HTMLElement;
     const id=el.dataset.toastId;
     if(!id)continue;
     const measured=Math.round(el.offsetHeight);
     if(measured>0&&prev[id]!==measured){
      if(!next)next={...prev};
      next[id]=measured;
     }
    }
    return next??prev;
   });
  });
  observerRef.current=observer;
  for(const node of cardNodesRef.current.values())observer.observe(node);
  return()=>{
   observer.disconnect();
   observerRef.current=null;
  };
 },[]);

 const bindCardRef=useCallback((id:string,node:HTMLDivElement|null)=>{
  const prevNode=cardNodesRef.current.get(id);
  if(prevNode&&prevNode!==node){
   observerRef.current?.unobserve(prevNode);
   cardNodesRef.current.delete(id);
  }
  if(node){
   cardNodesRef.current.set(id,node);
   observerRef.current?.observe(node);
   const measured=Math.round(node.offsetHeight);
   if(measured>0){
    setHeightsById(prev=>(prev[id]===measured?prev:{...prev,[id]:measured}));
   }
  }
 },[]);

 useEffect(()=>{
  if(items.length===0){
   if(leaveTimerRef.current!==null){
    clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current=null;
   }
   setHovered(false);
   setFocusWithin(false);
   setFocusedId(null);
  }else if(
   typeof document!=='undefined'&&
   (!stackRef.current||!stackRef.current.contains(document.activeElement))
  ){
   setFocusWithin(false);
  }
  const activeIds=new Set(items.map(item=>item.id));
  setHeightsById(prev=>{
   const keys=Object.keys(prev);
   if(keys.every(k=>activeIds.has(k)))return prev;
   const next:Record<string,number>={};
   for(const k of keys){
    if(activeIds.has(k))next[k]=prev[k];
   }
   return next;
  });
 },[items]);

 const shouldPauseAll=orderedItems.length>0&&(hovered||focusWithin);
 useEffect(()=>{
  if(shouldPauseAll)pauseAllAppToasts();
  else resumeAllAppToasts();
 },[shouldPauseAll]);

 useEffect(()=>()=>{
  if(leaveTimerRef.current!==null)clearTimeout(leaveTimerRef.current);
  resumeAllAppToasts();
 },[]);

  useEffect(()=>{
   const clearPointerSelecting=()=>{pointerSelectingRef.current=false;};
   window.addEventListener('pointerup',clearPointerSelecting);
   window.addEventListener('pointercancel',clearPointerSelecting);
   return()=>{
    window.removeEventListener('pointerup',clearPointerSelecting);
    window.removeEventListener('pointercancel',clearPointerSelecting);
   };
  },[]);

  useEffect(()=>{
   if(!hovered)return;
   const onPointerDown=(event:PointerEvent)=>{
    const target=event.target as Node|null;
    if(target&&stackRef.current?.contains(target))return;
    setHovered(false);
   };
   document.addEventListener('pointerdown',onPointerDown);
   return()=>document.removeEventListener('pointerdown',onPointerDown);
  },[hovered]);

 const handleStackEnter=()=>{
  if(leaveTimerRef.current!==null){
   clearTimeout(leaveTimerRef.current);
   leaveTimerRef.current=null;
  }
  setHovered(true);
 };

 const handleStackLeave=()=>{
  if(leaveTimerRef.current!==null)clearTimeout(leaveTimerRef.current);
  leaveTimerRef.current=setTimeout(()=>{
   leaveTimerRef.current=null;
   setHovered(false);
  },130);
 };

 const isExpanded=orderedItems.length>1&&(hovered||focusWithin);
 const layout=useMemo(
  ()=>
   computeAppToastStackLayout({
    heights:orderedItems.map(item=>heightsById[item.id]??0),
    expanded:isExpanded,
   }),
  [orderedItems,heightsById,isExpanded],
 );

 useEscapeHandler(focusedId!==null&&items.some(i=>i.id===focusedId),()=>{
  if(!focusedId)return false;
  dismissAppToast(focusedId);
  setFocusedId(null);
  return true;
 });

 return createPortal(
  <div
   className={
    'appToastHost'+
    (layout.isCollapsible?' is-multi':'')+
    (layout.isCollapsed?' is-collapsed':'')+
    (isExpanded?' is-expanded':'')
   }
   aria-live="polite"
   aria-atomic="false"
  >
   <div
    ref={stackRef}
    className={'appToastStack'+(orderedItems.length>0?' is-active':'')}
    style={layout.containerHeight>0?{height:`${layout.containerHeight}px`}:undefined}
    onMouseEnter={handleStackEnter}
    onMouseLeave={handleStackLeave}
    onPointerDownCapture={()=>{pointerSelectingRef.current=true;}}
    onPointerUpCapture={()=>{pointerSelectingRef.current=false;}}
    onPointerCancelCapture={()=>{pointerSelectingRef.current=false;}}
    onFocusCapture={e=>{
     if(pointerSelectingRef.current)return;
     const target=e.target as HTMLElement|null;
     const keyboardFocus=typeof target?.matches==='function'?target.matches(':focus-visible'):true;
     if(keyboardFocus)setFocusWithin(true);
    }}
    onBlurCapture={e=>{
     if(!e.currentTarget.contains(e.relatedTarget as Node|null)){
      setFocusWithin(false);
     }
    }}
   >
    <AnimatePresence initial={false}>
     {orderedItems.map((item,idx)=>{
      const pose=layout.cards[idx]??{
       stackIndex:idx,
       depth:0,
       y:0,
       scale:1,
       opacity:1,
       contentOpacity:1,
       clipTopPx:0,
       zIndex:1,
       isFront:idx===0,
      };
      const stackedBehind=layout.isCollapsed&&!pose.isFront;
      const copied=isCopied(item.id);
      const cardStyle:CSSProperties={
       zIndex:pose.zIndex,
       '--stack-depth':String(pose.depth),
       ...(pose.clipTopPx>0?{clipPath:`inset(${pose.clipTopPx}px -24px -36px -24px)`}:{}),
      } as CSSProperties;
      return (
      <m.div
       key={item.id}
       ref={node=>bindCardRef(item.id,node)}
       data-toast-id={item.id}
       data-stack-index={pose.stackIndex}
       initial={
        reduced
         ?{opacity:0,x:0,y:pose.y,scale:pose.scale}
         :{opacity:0,x:18,y:pose.y,scale:Number((pose.scale*0.97).toFixed(4))}
       }
       animate={{opacity:pose.opacity,x:0,y:pose.y,scale:pose.scale}}
       exit={
        reduced
         ?{opacity:0}
         :{
           opacity:0,
           x:18,
           scale:Number((pose.scale*0.97).toFixed(4)),
           transition:{duration:durations.t2Exit||0.14,ease:'easeOut'},
          }
       }
       transition={
        reduced
         ?{
           opacity:{duration:durations.t1Fade||MOTION_DURATIONS.t1Fade,ease:'easeOut'},
           default:{duration:0},
          }
         :springs.panel??MOTION_SPRINGS.panel
       }
       style={cardStyle}
       className={`appToast appToast-${item.tone}${stackedBehind?' is-stacked-behind':''}`}
       role={item.tone==='error'?'alert':'status'}
       tabIndex={stackedBehind?-1:0}
       aria-hidden={stackedBehind?true:undefined}
       onClick={()=>{
        if(stackedBehind)handleStackEnter();
       }}
       onFocus={()=>setFocusedId(item.id)}
       onBlur={e=>{
        if(!e.currentTarget.contains(e.relatedTarget as Node|null)){
         setFocusedId(cur=>(cur===item.id?null:cur));
        }
       }}
      >
       <span className="appToastIcon">{toastIcon(item.tone)}</span>
       <span className="appToastBody">
        {item.title&&(
         <span className="appToastHeaderRow">
          <b className="appToastTitle">{item.title}</b>
          {item.count>1&&(reduced?<span className="appToastCount">×{item.count}</span>:<m.span key={item.count} initial={{scale:0.8}} animate={{scale:1}} transition={springs.tactile??MOTION_SPRINGS.tactile} className="appToastCount">×{item.count}</m.span>)}
         </span>
        )}
        <span className="appToastMessageRow">
         <span className="appToastMessage">{item.message}</span>
         {!item.title&&item.count>1&&(reduced?<span className="appToastCount">×{item.count}</span>:<m.span key={item.count} initial={{scale:0.8}} animate={{scale:1}} transition={springs.tactile??MOTION_SPRINGS.tactile} className="appToastCount">×{item.count}</m.span>)}
        </span>
        {(item.action||item.tone==='error')&&(
         <span className="appToastActions">
          {item.action&&(
           <button
            type="button"
            className="appToastActionBtn"
            tabIndex={stackedBehind?-1:0}
            onClick={e=>{
             e.stopPropagation();
             item.action?.onClick();
             if(item.action?.dismissOnClick!==false)dismissAppToast(item.id);
            }}
           >{item.action.label}</button>
          )}
          {item.tone==='error'&&typeof navigator!=='undefined'&&navigator.clipboard?.writeText&&(
           <button
            type="button"
            className={'appToastActionBtn is-subtle motionCopyBtn'+(copied?' is-copied':'')}
            tabIndex={stackedBehind?-1:0}
            onClick={e=>{
             e.stopPropagation();
             const payload=item.title?`${item.title}: ${item.message}`:item.message;
             void navigator.clipboard.writeText(payload).then(()=>markCopied(item.id)).catch(()=>{});
            }}
           >{copied?(en?'Copied':'已复制'):(en?'Copy error':'复制错误')}</button>
          )}
         </span>
        )}
       </span>
       <span className="appToastControls">
        <button
         type="button"
         className="appToastDismiss"
         tabIndex={stackedBehind?-1:0}
         aria-label={en?'Dismiss notification':'关闭提示'}
         title={en?'Dismiss notification':'关闭提示'}
         onClick={e=>{e.stopPropagation();dismissAppToast(item.id);}}
        >×</button>
       </span>
       {item.durationMs>0&&<span key={item.revision} className="appToastProgress" aria-hidden="true" style={{'--toast-duration':`${item.durationMs}ms`,animationPlayState:item.paused?'paused':'running'} as CSSProperties}/>}
      </m.div>
     );})}
    </AnimatePresence>
   </div>
  </div>,
  document.body,
 );
}

type WorldToastChannel={
 subscribe:(listener:()=>void)=> () => void;
 getSnapshot:()=>WorldNotice[];
 enqueue:(notice:WorldNotice)=>void;
 update:(notice:WorldNotice)=>void;
 clear:()=>void;
 dismissHead:()=>void;
 dismissAll:()=>void;
 dismissById:(id:string)=>void;
};

function createWorldToastChannel():WorldToastChannel{
 let queue:WorldNotice[]=[];
 const listeners=new Set<()=>void>();
 const emit=()=>{for(const l of listeners)l();};
 return {
  subscribe(listener){listeners.add(listener);return()=>{listeners.delete(listener);};},
  getSnapshot(){return queue;},
  enqueue(notice){queue=enqueueNotice(queue,notice);emit();},
  update(notice){queue=queue.map(n=>n.id===notice.id?notice:n);emit();},
  clear(){if(!queue.length)return;queue=[];emit();},
  dismissHead(){queue=dismissHeadNotice(queue);emit();},
  dismissAll(){queue=dismissAllNotices();emit();},
  dismissById(id){queue=dismissNoticeById(queue,id);emit();},
 };
}

const worldToastChannel=createWorldToastChannel();

function traceWorldNotice(isOrdisFloatHost:boolean,stage:string,id?:string){
 if(!native||isOrdisFloatHost)return;
 const node=document.querySelector('.worldToast'),rect=node?.getBoundingClientRect();
 const x=rect?Math.min(innerWidth-1,Math.max(0,rect.left+rect.width/2)):0;
 const y=rect?Math.min(innerHeight-1,Math.max(0,rect.top+rect.height/2)):0;
 void invoke('world_notification_trace',{trace:{stage,id:id??null,visible:!document.hidden,focused:document.hasFocus(),width:rect?.width??null,height:rect?.height??null,x:rect?.x??null,y:rect?.y??null,viewportWidth:innerWidth,viewportHeight:innerHeight,hitVisible:!!node&&!!rect&&rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&node.contains(document.elementFromPoint(x,y))}}).catch(()=>{});
}

function WorldToastHost({isOrdisFloatHost}:{isOrdisFloatHost:boolean}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh,{reduced}=useMotion();
 const queue=useSyncExternalStore(worldToastChannel.subscribe,worldToastChannel.getSnapshot,worldToastChannel.getSnapshot);
 const [visible,setVisible]=useState(!document.hidden),[focused,setFocused]=useState(document.hasFocus());
 const [toastHovered,setToastHovered]=useState(false),[toastFocused,setToastFocused]=useState(false);
 const toastTimerRef=useRef<NoticeTimerState>(createNoticeTimer(null));
 const toast=isOrdisFloatHost?undefined:queue[0];
 const toastPaused=toastHovered||toastFocused;
 const autoDismiss=Boolean(toast&&canAutoDismissNotice(toast,visible,focused));

 useEffect(()=>{if(toast)traceWorldNotice(isOrdisFloatHost,'rendered',toast.id);setToastHovered(false);setToastFocused(false);},[toast?.id,isOrdisFloatHost]);
 useEffect(()=>{const change=()=>{setVisible(!document.hidden);setFocused(document.hasFocus());};document.addEventListener('visibilitychange',change);window.addEventListener('focus',change);window.addEventListener('blur',change);return()=>{document.removeEventListener('visibilitychange',change);window.removeEventListener('focus',change);window.removeEventListener('blur',change);};},[]);
 useEffect(()=>{
  toastTimerRef.current=syncNoticeTimerHead(toastTimerRef.current,toast?.id??null,DEFAULT_NOTICE_DISPLAY_MS);
  if(!toast||!autoDismiss){
   if(toastTimerRef.current.startedAt!==null)toastTimerRef.current=pauseNoticeTimer(toastTimerRef.current,Date.now());
   return;
  }
  if(toastPaused){
   toastTimerRef.current=pauseNoticeTimer(toastTimerRef.current,Date.now());
   return;
  }
  const now=Date.now();
  toastTimerRef.current=toastTimerRef.current.paused?resumeNoticeTimer(toastTimerRef.current,now):startNoticeTimer(toastTimerRef.current,now);
  const id=toast.id;
  const elapsedMs=toastTimerRef.current.startedAt!==null?Math.max(0,now-toastTimerRef.current.startedAt):0;
  const remainingMs=Math.max(0,toastTimerRef.current.remainingMs-elapsedMs);
  const timer=setTimeout(()=>{if(isWindowForeground())markAppToastHistoryItemRead(`world:${id}`);worldToastChannel.dismissById(id);},remainingMs);
  return()=>{clearTimeout(timer);};
 },[toast?.id,autoDismiss,toastPaused]);

 const dismissCurrent=()=>{if(!toast)return;traceWorldNotice(isOrdisFloatHost,'dismissed',toast.id);markAppToastHistoryItemRead(`world:${toast.id}`);worldToastChannel.dismissHead();};
 const dismissAll=()=>{if(!toast)return;traceWorldNotice(isOrdisFloatHost,'dismissed-all',toast.id);markAppToastHistoryItemsRead(queue.map(n=>`world:${n.id}`));worldToastChannel.dismissAll();if(native)void invoke('overlay_dismiss_notifications').catch(()=>{});};
 useEscapeHandler(toastFocused&&!!toast,()=>{dismissCurrent();return true;});
 const openNoticeTarget=(kind:string)=>{
  if(typeof window!=='undefined'){
   window.dispatchEvent(new CustomEvent('tennoledger-world-notice-open',{detail:{kind}}));
  }
  dismissCurrent();
 };
 if(isOrdisFloatHost)return null;
 return createPortal(<AnimatePresence mode="wait">{toast&&<m.div key={toast.id} className="worldToast" role="status" tabIndex={0} initial={reduced?{opacity:0}:{opacity:0,x:10}} animate={{opacity:1,x:0}} exit={reduced?{opacity:0}:{opacity:0,x:10}} transition={reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut'}:MOTION_SPRINGS.panel} onMouseEnter={()=>setToastHovered(true)} onMouseLeave={()=>setToastHovered(false)} onFocus={()=>setToastFocused(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setToastFocused(false);}}><img src="/reference/ui/notification.png" alt=""/><div className="worldToastBody"><b>{toast.title}</b><p>{toast.body}</p>{toast.deliveryError&&<small>{toast.deliveryError}</small>}{notificationStateHint(toast.systemState,en)&&<small>{notificationStateHint(toast.systemState,en)}</small>}<div className="worldToastFooter">{toast.kind!=='test'&&<button type="button" className="worldToastJump" onClick={()=>openNoticeTarget(toast.kind)}>{L('查看详情','View details')}</button>}{queue.length>1&&<small className="worldToastPending">{L(`另有 ${queue.length-1} 条提醒`,`${queue.length-1} more pending`)}</small>}{queue.length>1&&<button type="button" className="worldToastDismissAll" onClick={dismissAll}>{L('全部关闭','Dismiss all')}</button>}</div></div><button type="button" className="worldToastClose" aria-label={L('关闭此提醒','Dismiss notification')} title={L('关闭此提醒','Dismiss notification')} onClick={dismissCurrent}>×</button>{canAutoDismissNotice(toast,visible,focused)&&<span className="worldToastProgress" aria-hidden="true" style={{'--toast-duration':`${DEFAULT_NOTICE_DISPLAY_MS}ms`,animationPlayState:toastPaused?'paused':'running'} as CSSProperties}/>}</m.div>}</AnimatePresence>,document.body);
}

function detectSubWindowHost():boolean{
 if(typeof location==='undefined')return false;
 const params=new URLSearchParams(location.search);
 return params.get('ordisFloat')==='1'||params.get('todoHud')==='1'||params.get('arbitrationLive')==='1'||params.has('overlay');
}

export default function WorldProvider({children}:{children:ReactNode}){
 const {scope}=useAccounts(),scopeRef=useRef(scope);scopeRef.current=scope;
 const isOrdisFloatHost=detectSubWindowHost();
 const ordisTakeover=useOrdisNotificationTakeover();
 const ordisTakeoverRef=useRef(ordisTakeover);ordisTakeoverRef.current=ordisTakeover;
 const scoped=useCallback((next:WorldStatus)=>({...next,notifications:next.notifications.filter(notice=>noticeForScope(notice,scopeRef.current))}),[]);
 const [loaded,setLoaded]=useState(false),[status,setStatus]=useState(emptyWorld),[busy,setBusy]=useState(false),[testing,setTesting]=useState(false);
 const settingsRevision=useRef(0),savingRef=useRef(false),lastSaveAtRef=useRef(0);
 const subscriptionsRef=useRef(status.subscriptions);subscriptionsRef.current=status.subscriptions;
 const seen=useRef(new Set<string>()),testPending=useRef(false);
 useEffect(()=>installNotificationAudioUnlock(),[]);
 useEffect(()=>{if(isOrdisFloatHost)worldToastChannel.clear();},[isOrdisFloatHost]);
 const receive=useCallback((notice:WorldNotice)=>{
  if(!noticeForScope(notice,scopeRef.current)||seen.current.has(notice.id))return;
  traceWorldNotice(isOrdisFloatHost,'received',notice.id);
  seen.current.add(notice.id);
  if(seen.current.size>1000)seen.current.delete(seen.current.values().next().value!);
  const delivery=subscriptionsRef.current.delivery??defaultDelivery();
  const bountySound=subscriptionsRef.current.bountyPreferences?.soundEnabled??true;
  if(!isOrdisFloatHost&&!ordisTakeoverRef.current&&shouldPlayInAppSound(notice,delivery,bountySound,native)){
   void playNotificationChime(notice.kind==='bounty'?'bounty':'world');
  }
  if(!isOrdisFloatHost){
   const displayedByOrdis=ordisTakeoverRef.current||notice.systemState==='ordis-takeover';
   appToastStore.recordHistory({
    id:`world:${notice.id}`,
    tone:notice.deliveryError?'warning':'info',
    title:notice.title,
    message:notice.body,
    source:'world',
    meta:notice.kind,
    createdAt:Date.parse(notice.createdAt)||Date.now(),
    read:displayedByOrdis,
   });
  }
  if(!isOrdisFloatHost&&!ordisTakeoverRef.current){
   worldToastChannel.enqueue(notice);
  }
 },[isOrdisFloatHost]);
 useEffect(()=>{let live=true,pending=false;const filterNotices=(notifications:readonly WorldNotice[])=>notifications.filter(notice=>noticeForScope(notice,scopeRef.current));const refresh=async()=>{if(pending)return;pending=true;const revision=settingsRevision.current,requestScope=scopeRef.current;try{const next=native?await invoke<WorldStatus>('world_status'):worldQA?await fetch(new URLSearchParams(location.search).get('worldRewardsFixture')==='1'?'/qa/world-with-rewards-synthetic.json':'/qa/world-snapshot.json').then(r=>{if(!r.ok)throw Error('公共接口快照尚未生成');return r.json();}).then(previewWorldStatus):null;if(live&&next&&requestScope===scopeRef.current){const qaMode=new URLSearchParams(location.search).get('qa');if(!native&&(qaMode==='arbitrations'||qaMode==='bounties')){try{const storageKey=qaMode==='bounties'?'myframe.qa.bountySubscriptions':'myframe.qa.arbitrationSubscriptions';const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved)next.subscriptions=saved;}catch{}}setStatus(current=>mergeWorldStatusUpdate(current,next,filterNotices,revision!==settingsRevision.current));setLoaded(true);}}catch(e){if(live)setStatus(s=>({...s,error:String(e),stale:true}));}finally{pending=false;}};
 const off=native?listen<WorldNotice>('world-notification',e=>{if(live){receive(e.payload);void refresh();}}):null;
 const updates=native?listen<WorldNotice>('world-notification-update',e=>{if(live){if(!noticeForScope(e.payload,scopeRef.current))return;if(!isOrdisFloatHost){worldToastChannel.update(e.payload);appToastStore.recordHistory({id:`world:${e.payload.id}`,tone:e.payload.deliveryError?'warning':'info',title:e.payload.title,message:e.payload.body,source:'world',meta:e.payload.kind,createdAt:Date.parse(e.payload.createdAt)||Date.now(),read:ordisTakeoverRef.current||e.payload.systemState==='ordis-takeover'});}void refresh();}}):null;if(updates)void updates.catch(()=>{});
 const worldUpdated=native?listen<WorldStatus>(WORLD_UPDATED_EVENT,e=>{if(!live||!e.payload||typeof e.payload!=='object'||!Array.isArray(e.payload.notifications))return;const revision=settingsRevision.current,preserve=savingRef.current||Date.now()-lastSaveAtRef.current<1500;setStatus(current=>mergeWorldStatusUpdate(current,e.payload,filterNotices,preserve||revision!==settingsRevision.current));setLoaded(true);}):null;if(worldUpdated)void worldUpdated.catch(()=>{});
 if(off)void off.then(()=>{if(live)traceWorldNotice(isOrdisFloatHost,'ready');}).catch(()=>{if(live)setStatus(s=>({...s,error:'应用内通知监听失败'}));});
 void refresh();const timer=native&&!isOrdisFloatHost?setInterval(()=>void refresh(),Math.max(WORLD_FALLBACK_POLL_MS,60_000)):null;
 return()=>{live=false;if(timer)clearInterval(timer);if(off)void off.then(f=>f()).catch(()=>{});if(updates)void updates.then(f=>f()).catch(()=>{});if(worldUpdated)void worldUpdated.then(f=>f()).catch(()=>{});};},[isOrdisFloatHost,receive]);
 useEffect(()=>{worldToastChannel.clear();seen.current.clear();setStatus(current=>scoped(current));},[scope,scoped]);
 const save=useCallback(async(settings:Subscriptions)=>{if(!native&&(settings.delivery?.webhookUrl||settings.delivery?.clearWebhook))throw Error('请在桌面程序安全保存或移除 Webhook');savingRef.current=true;settingsRevision.current++;setBusy(true);try{if(native){const next=await invoke<WorldStatus>('world_set_subscriptions',{settings});lastSaveAtRef.current=Date.now();settingsRevision.current++;setStatus(scoped(next));}else if(worldQA){const qaMode=new URLSearchParams(location.search).get('qa');if(qaMode==='arbitrations')localStorage.setItem('myframe.qa.arbitrationSubscriptions',JSON.stringify(settings));if(qaMode==='bounties')localStorage.setItem('myframe.qa.bountySubscriptions',JSON.stringify(settings));setStatus(s=>({...s,subscriptions:settings}));}else throw Error('请在桌面程序中设置提醒');}finally{savingRef.current=false;settingsRevision.current++;setBusy(false);}},[scoped]);
 const testNotice=useCallback(async()=>{if(testPending.current)throw Error('测试提醒正在等待发送');testPending.current=true;setTesting(true);try{
 let notice:WorldNotice;
 if(native){notice=await invoke<WorldNotice>('world_test_notification');receive(notice);setStatus(scoped(await invoke<WorldStatus>('world_status')));}
 else if(worldQA){await new Promise(resolve=>setTimeout(resolve,5000));notice={id:crypto.randomUUID(),kind:'test',title:'TennoLedger 测试提醒',body:'这是一条应用内测试消息。',createdAt:new Date().toISOString(),deliveryError:'浏览器预览不发送 Windows 系统通知'};receive(notice);setStatus(s=>({...s,notifications:[notice,...s.notifications].slice(0,100)}));}
 else throw Error('请在桌面程序中测试提醒');
 return notice;
 }finally{testPending.current=false;setTesting(false);}},[receive,scoped]);
 const testBountyNotice=useCallback(async()=>{if(testPending.current)throw Error('测试提醒正在等待发送');testPending.current=true;setTesting(true);try{
 let notice:WorldNotice;
 if(native){notice=await invoke<WorldNotice>('world_test_bounty_notification');receive(notice);setStatus(scoped(await invoke<WorldStatus>('world_status')));}
 else if(worldQA){notice={id:`bounty-test-${crypto.randomUUID()}`,kind:'bounty',title:'赏金提醒测试 · 夜灵平野 2级赏金',body:'命中【银奖励】蓄力装填 · 表 A · 间谍捕手（Lv 10-30）',createdAt:new Date().toISOString(),deliveryError:'浏览器预览不发送 Windows 系统通知'};receive(notice);setStatus(s=>({...s,notifications:[notice,...s.notifications].slice(0,100)}));}
 else throw Error('请在桌面程序中测试赏金提醒');
 return notice;
 }finally{testPending.current=false;setTesting(false);}},[receive,scoped]);
 const value=useMemo(()=>({status,loaded,busy,testing,testNotice,testBountyNotice,save}),[status,loaded,busy,testing,testNotice,testBountyNotice,save]);
 return <Context.Provider value={value}>{children}{!isOrdisFloatHost&&<AppToastHost/>}<WorldToastHost isOrdisFloatHost={isOrdisFloatHost}/></Context.Provider>;
}
