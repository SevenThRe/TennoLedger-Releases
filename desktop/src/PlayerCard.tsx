import {requestGameSync} from './collectorSync';
import {collectorScanStatus,collectorWorkerStatus} from './collectorStatusModel';
import {createPortal} from 'react-dom';
import {ChevronRightIcon,InfoCircledIcon,ArrowRightIcon} from '@radix-ui/react-icons';
import {useCollector} from './Collector';
import {freshAccount} from './dataFreshness';
import {playerPopoverPosition,type PlayerPopoverPosition} from './playerPopover';
import './playerCard.css';
import {memo,useEffect,useMemo,useState,useRef} from 'react';
import {listen} from '@tauri-apps/api/event';
import {invoke} from '@tauri-apps/api/core';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import {fetchJsonCached} from './staticDataCache';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {summary,type MasterySnapshot,type MasteryItem} from './masteryModel';
import './mastery.css';
import {useMasteryPreferences} from './masteryPreferences';
import MasteryBadge from './MasteryBadge';
import {useEscapeHandler} from './escapeStack';
import {AnimatePresence,m} from 'motion/react';
import {MOTION_EASE} from './motionModel';
import {MotionNumber,popoverMotionProps,useMotion} from './MotionProvider';
export const masteryQA=import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='mastery';
function StatusIcon({state}:{state:'current'|'cached'|'unavailable'}){
 return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{state==='cached'?<><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5"/><circle cx="12" cy="17.5" r="1" fill="currentColor" stroke="none"/></>:<><circle cx="12" cy="12" r="9"/>{state==='current'?<path d="m8 12 3 3 5-6"/>:<path d="M12 7v6m0 4v.5"/>}</>}</svg>;
}
const PlayerCard=memo(function PlayerCard({onHelp}:{onHelp?:()=>void}){const {i18n}=useTranslation(),en=i18n.language.startsWith('en'); const motion = useMotion(), { reduced } = motion;const liveSnapshot=useCollectionSnapshot();const s=liveSnapshot as MasterySnapshot|null;const [items,setItems]=useState<MasteryItem[]>([]);useEffect(()=>{
 let live=true;
 void fetchJsonCached<{items:MasteryItem[]}>('/catalog.json','Catalog unavailable').then(x=>{if(live)setItems(x.items);}).catch(()=>{});
 return()=>{live=false;};
},[]);const [preferences]=useMasteryPreferences();const prime=useMemo(()=>summary(items,s,preferences.hideFounders).prime,[items,s,preferences.hideFounders]),p=s?.playerProfile;const fmt=(n:number|null|undefined)=>n==null?'—':n>=1e6?`${Math.round(n/1e4)/100}M`:n>=1e3?`${Math.round(n/10)/100}K`:String(n);
const anchor=useRef<HTMLDivElement>(null),popover=useRef<HTMLDivElement>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
const [position,setPosition]=useState<PlayerPopoverPosition|null>(null),[pinned,setPinned]=useState(false),[now,setNow]=useState(Date.now());
const {status,hydrated}=useCollector();
const [syncing,setSyncing]=useState(false),[syncError,setSyncError]=useState('');
const syncTimestamp=status.lastReadAt??status.lastInventoryAt;
const [syncPulsing,setSyncPulsing]=useState(false);
const lastSyncMs=useRef<number|null>(null),syncPulseTimer=useRef<ReturnType<typeof setTimeout>|null>(null),syncPulseRaf=useRef<number|null>(null),syncPulsingRef=useRef(false);
const clearSyncPulseTimers=()=>{if(syncPulseTimer.current){clearTimeout(syncPulseTimer.current);syncPulseTimer.current=null;}if(syncPulseRaf.current!==null){cancelAnimationFrame(syncPulseRaf.current);syncPulseRaf.current=null;}};
useEffect(()=>{
 if(!hydrated)return;
 const parsed=syncTimestamp?Date.parse(syncTimestamp):NaN;
 const nextMs=Number.isFinite(parsed)?parsed:0;
 if(lastSyncMs.current===null){lastSyncMs.current=nextMs;return;}
 if(nextMs>lastSyncMs.current){
  lastSyncMs.current=nextMs;
  if(reduced)return;
  clearSyncPulseTimers();
  const start=()=>{syncPulsingRef.current=true;setSyncPulsing(true);syncPulseTimer.current=setTimeout(()=>{syncPulseTimer.current=null;syncPulsingRef.current=false;setSyncPulsing(false);},850);};
  if(!syncPulsingRef.current){start();return;}
  syncPulsingRef.current=false;setSyncPulsing(false);
  syncPulseRaf.current=requestAnimationFrame(()=>{syncPulseRaf.current=requestAnimationFrame(()=>{syncPulseRaf.current=null;start();});});
 }
},[hydrated,syncTimestamp,reduced]);
useEffect(()=>{if(reduced){clearSyncPulseTimers();syncPulsingRef.current=false;setSyncPulsing(false);}},[reduced]);
useEffect(()=>{
 if(reduced)return;
 const onBorrow=()=>{
  clearSyncPulseTimers();
  syncPulsingRef.current=true;setSyncPulsing(true);
  syncPulseTimer.current=setTimeout(()=>{syncPulseTimer.current=null;syncPulsingRef.current=false;setSyncPulsing(false);},900);
 };
 window.addEventListener('tennoledger-ordis-borrow-currency',onBorrow);
 let disposed=false;
 const offNative=native?listen('ordis-borrow-currency',()=>{if(!disposed)onBorrow();}):null;
 return()=>{
  disposed=true;
  window.removeEventListener('tennoledger-ordis-borrow-currency',onBorrow);
  void offNative?.then(fn=>fn()).catch(()=>{});
 };
},[reduced]);
useEffect(()=>()=>clearSyncPulseTimers(),[]);
const paused=native&&!status.enabled&&status.code!=='preview';
async function enableSync(){if(syncing)return;setSyncing(true);setSyncError('');try{await requestGameSync(invoke);}catch(e){setSyncError(String(e));}finally{setSyncing(false);}}
const fresh=freshAccount(status,now,Date.now()),demo=masteryQA&&!native,fetching=status.scanCode==='helper-fetching';
const scanDiag=collectorScanStatus(status.scanCode,en,fresh);
const workerDiag=collectorWorkerStatus(status.code,status.ocrGate,status.enabled,en),workerWarning=status.enabled&&workerDiag.degraded;
const hasData=!!s,state=fresh||demo?'current':hasData?'cached':'unavailable';
const label=paused?(en?'Sync paused':'同步已暂停'):fresh||demo?(en?'Data up to date':'数据已更新'):hasData?(en?'Using old data':'使用旧数据'):(en?'No game data':'无游戏数据');
const lastUpdated=status.lastReadAt??status.lastInventoryAt??(s as (MasterySnapshot&{capturedAt?:string})|null)?.capturedAt;
const date=lastUpdated&&Number.isFinite(Date.parse(lastUpdated))?new Date(lastUpdated).toLocaleString(i18n.language,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
const baseDetail=demo?(en?'Browser QA fixture; this is not a live account.':'浏览器 QA 资料，并非实时账户数据。'):fresh?(en?'The latest game data was read successfully.':'最近一次游戏数据读取成功。'):fetching?(en?'Reading game data. Last confirmed values remain visible.':'正在读取游戏数据，当前保留上次确认的数值。'):`${scanDiag.status} · ${scanDiag.hint}`;
const detail=workerWarning?`${baseDetail} · ⚠ ${workerDiag.label}`:baseDetail;
const name=p?.name?.trim()||(en?'Name unavailable':'昵称未读取');
const cancel=()=>{if(timer.current){clearTimeout(timer.current);timer.current=null;}};
const hide=()=>{cancel();setPosition(null);setPinned(false);};
const open=()=>{cancel();window.dispatchEvent(new Event('myframe-player-menu-open'));const element=anchor.current;if(element)setPosition(playerPopoverPosition(element.getBoundingClientRect(),element.offsetWidth,{width:innerWidth,height:innerHeight}));};
const close=()=>{cancel();timer.current=setTimeout(hide,180);};
useEscapeHandler(position!==null,()=>{const restoreFocus=popover.current?.contains(document.activeElement);hide();if(restoreFocus)anchor.current?.querySelector<HTMLButtonElement>('.playerDisclosure')?.focus();});
useEffect(()=>{const refreshNow=()=>{if(!document.hidden)setNow(Date.now());};const tick=setInterval(refreshNow,15_000);const onVis=()=>{if(!document.hidden)setNow(Date.now());};const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!anchor.current?.contains(e.target)&&!popover.current?.contains(e.target))hide();};const scroll=(e:Event)=>{if(e.target instanceof Node&&popover.current?.contains(e.target))return;hide();};document.addEventListener('visibilitychange',onVis);window.addEventListener('myframe-navigation-menu-open',hide);window.addEventListener('pointerdown',outside);window.addEventListener('resize',hide);window.addEventListener('scroll',scroll,true);return()=>{cancel();clearInterval(tick);document.removeEventListener('visibilitychange',onVis);window.removeEventListener('myframe-navigation-menu-open',hide);window.removeEventListener('pointerdown',outside);window.removeEventListener('resize',hide);window.removeEventListener('scroll',scroll,true);};},[]);
return <div ref={anchor} className={'playerCard accountCard '+state+(hasData?' hasData':'')+(position?' accountOpen':'')+(syncPulsing&&!reduced?' motionSyncPulse':'')} onMouseEnter={open} onMouseLeave={()=>{if(!pinned)close();}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)&&!popover.current?.contains(e.relatedTarget)&&!popover.current?.matches(':hover'))close();}}>
 <button type="button" className="playerDisclosure" onFocus={e=>{cancel();if(e.currentTarget.matches(':focus-visible'))open();}} onClick={()=>{if(pinned)hide();else{open();setPinned(true);}}} aria-expanded={!!position} aria-controls={position?'player-summary':undefined} aria-label={en?'Player summary':'玩家摘要'}>
  <span className="accountIdentity">{hasData&&<><span className="accountEmblem"><MasteryBadge rank={s?.masteryRank}/><b>{s?.masteryRank??'—'}</b></span><strong className="accountName">{name}</strong></>}<span className={'accountCompactStatus '+state} title={detail}><StatusIcon state={state}/><span className="accountStatusCopy"><span>{label}</span>{!hasData&&<small>{paused?(en?'Open account summary':'打开账户摘要'):(en?'Start playing Warframe':'开始游玩 Warframe')}</small>}</span></span><ChevronRightIcon className="accountChevron" aria-hidden="true"/></span>
 </button>
 {createPortal(<AnimatePresence>{position&&<div key="player-summary-shell" ref={popover} className="accountPopoverShell" onMouseEnter={cancel} onMouseLeave={()=>{if(!pinned)close();}} style={{left:position.left,top:position.top,width:position.width,maxHeight:position.maxHeight,transform:`scale(${position.scale})`}}><m.div id="player-summary" className="accountPopover" role="region" aria-label={en?'Account summary':'账户摘要'} {...popoverMotionProps(motion,'right')}>
  <strong className="accountPopoverName">{name}</strong>
  {hasData&&<><div className="accountPrime"><div><span>{en?'Prime collection':'Prime 收藏进度'}</span><b>{prime==null?'—':<MotionNumber value={prime} suffix="%"/>}</b></div><div className="accountPrimeTrack" role="progressbar" aria-label={en?'Prime collection':'Prime 收藏进度'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={prime??undefined}><m.span initial={reduced?false:{scaleX:0}} animate={{scaleX:Math.max(0,Math.min(100,prime??0))/100}} transition={{duration:reduced?0.09:0.32,ease:MOTION_EASE.outExpo}}/></div></div>
  <div className="accountAssets">{([['platinum.png',p?.platinum,en?'Platinum':'白金',true],['credits.png',s?.credits,en?'Credits':'现金',false],['ducats.png',p?.ducats,en?'Ducats':'杜卡德',true],['endo.png',p?.endo,en?'Endo':'内融核心',false]] as const).map(([img,n,currency,exact])=>{const compactValue=n==null?null:n>=1e6?Math.round(n/1e4)/100:n>=1e3?Math.round(n/10)/100:n;const compactSuffix=n==null?undefined:n>=1e6?'M':n>=1e3?'K':undefined;return <div className="accountAsset" key={img}><img src={'/reference/ui/'+img} alt=""/><div><span>{currency}</span><strong>{n==null?'—':exact?<MotionNumber value={n}/>:<MotionNumber value={compactValue!} suffix={compactSuffix} format={{maximumFractionDigits:2}}/>}</strong></div></div>;})}</div>
  </>}
  <div className={'accountSync '+state}><div className="accountSyncHeading"><StatusIcon state={state}/><strong>{label}</strong></div>{state!=='current'&&<p>{paused?(en?'Automatic sync is disabled.':'自动同步尚未启用。'):`${scanDiag.status} — ${scanDiag.hint}`}</p>}{workerWarning&&<p role="alert">⚠ {workerDiag.label} — {workerDiag.hint}</p>}<div className="accountSyncTime">{en?'Last update:':'最后更新：'} <time dateTime={lastUpdated??undefined}>{date}</time></div>{state==='current'?<button type="button" className="accountSyncInfo" title={detail} aria-label={en?'Data details':'数据详情'} onClick={()=>{hide();onHelp?.();}}><InfoCircledIcon/></button>:paused?<button type="button" disabled={syncing} className="accountTroubleshoot" onClick={()=>void enableSync()}>{syncing?(en?'Starting…':'正在启动…'):(en?'Enable sync':'启用同步')}<ArrowRightIcon/></button>:<>
   <button type="button" disabled={!native||syncing||fetching} className="accountTroubleshoot" onClick={()=>void enableSync()}>{syncing||fetching?(en?'Syncing…':'正在同步…'):(en?'Sync now':'立即同步')}<ArrowRightIcon/></button>
   <button type="button" className="accountTroubleshoot" onClick={()=>{hide();onHelp?.();}}>{en?'Troubleshoot data':'排查数据问题'}<ArrowRightIcon/></button>
  </>}</div>{syncError&&<p role="alert">{syncError}</p>}
 </m.div></div>}</AnimatePresence>,document.body)}
</div>;
});
export default PlayerCard;
