import {useMarketPrices} from './useMarketPrices';
import {freshAccount} from './dataFreshness';
import {collectorScanStatus,collectorWorkerStatus} from './collectorStatusModel';
import {rewardQuote,type Quote} from './priceService';
import {useEffect,useMemo,useState,useRef} from 'react';
import {createPortal} from 'react-dom';
import './collector.css';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import {craftingNames,exactItemName} from './itemNames';
import {fetchJsonCached} from './staticDataCache';
import {useMotion} from './MotionProvider';
type Card={itemId:string|null;text:string;matchStatus:string;quantity?:number};
type Status={enabled:boolean;running:boolean;code:string;ocrGate?:string;accountCode:string;inventorySource:string|null;scanCode:string;lastReadAt:string|null;scan:Record<string,unknown>;lastInventoryAt:string|null;observedItems:number;lastRelic:{capturedAt:string;cards:Card[]}|null};
const syncQA=!native&&import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='sync-loading';
const idle:Status={enabled:false,running:false,code:'preview',accountCode:'waiting-data',inventorySource:null,scanCode:'waiting-data',lastReadAt:null,scan:{},lastInventoryAt:null,observedItems:0,lastRelic:null};
let autoStart:Promise<unknown>|undefined;
export function useCollector(){const [status,setStatus]=useState<Status>(()=>syncQA?{...idle,enabled:true,scanCode:'helper-fetching'}:idle);const [hydrated,setHydrated]=useState(!native);useEffect(()=>{if(!native)return;let live=true;const off=listen<Status>('collector-updated',e=>{if(live){setStatus(e.payload);setHydrated(true);}});void invoke<Status>('collector_status').then(s=>{if(live){setStatus(s);setHydrated(true);}}).catch(()=>{if(live){setStatus({...idle,code:'worker-start-failed'});setHydrated(true);}});return()=>{live=false;void off.then(f=>f());};},[]);return {status,setStatus,hydrated};}
export function CollectorControl({backgroundOnly=false}:{backgroundOnly?:boolean}={}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();
 const {status,setStatus,hydrated}=useCollector();const [now,setNow]=useState(Date.now()),[requested,setRequested]=useState<number|null>(null),[error,setError]=useState(''),[dismissed,setDismissed]=useState(false);const pending=useRef(false),attemptStarted=useRef(false);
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
   if(reduced||backgroundOnly)return;
   clearSyncPulseTimers();
   const start=()=>{syncPulsingRef.current=true;setSyncPulsing(true);syncPulseTimer.current=setTimeout(()=>{syncPulseTimer.current=null;syncPulsingRef.current=false;setSyncPulsing(false);},850);};
   if(!syncPulsingRef.current){start();return;}
   syncPulsingRef.current=false;setSyncPulsing(false);
   syncPulseRaf.current=requestAnimationFrame(()=>{syncPulseRaf.current=requestAnimationFrame(()=>{syncPulseRaf.current=null;start();});});
  }
 },[hydrated,syncTimestamp,reduced,backgroundOnly]);
 useEffect(()=>{if(reduced){clearSyncPulseTimers();syncPulsingRef.current=false;setSyncPulsing(false);}},[reduced]);
 useEffect(()=>()=>clearSyncPulseTimers(),[]);
 useEffect(()=>{
  if(backgroundOnly&&requested==null)return;
  const intervalMs=requested!=null?1000:15_000;
  const refresh=()=>{if(requested!=null||!document.hidden)setNow(Date.now());};
  const timer=setInterval(refresh,intervalMs);
  const onVis=()=>{if(!document.hidden)setNow(Date.now());};
  document.addEventListener('visibilitychange',onVis);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',onVis);};
 },[backgroundOnly,requested]);
 useEffect(()=>{if(!native)return;let live=true;autoStart??=invoke<Status>('collector_status').then(s=>s.enabled&&!s.lastInventoryAt&&s.scanCode!=='helper-fetching'&&s.scanCode!=='safe-mode-ocr-only'?invoke('collector_request_refresh'):false).catch(e=>{autoStart=undefined;throw e;});void autoStart.catch(e=>{if(live)setError(String(e));});return()=>{live=false;};},[]);
 useEffect(()=>{if(requested==null)return;if(status.scanCode==='helper-fetching')attemptStarted.current=true;if(!attemptStarted.current&&(status.scanCode==='safe-mode-ocr-only'||status.scanCode==='game-not-running')){setRequested(null);pending.current=false;setError(collectorScanStatus(status.scanCode,en,false).hint);return;}if(attemptStarted.current&&status.scanCode!=='helper-fetching'&&status.accountCode!=='synced'){setRequested(null);pending.current=false;setError(L('同步失败，保留上次数据。可重新尝试同步。','Sync failed. Last data retained; retry is available.'));return;}if(Date.parse(status.lastReadAt??'')>=requested){setRequested(null);pending.current=false;}else if(now-requested>60000){setRequested(null);pending.current=false;setError(L('同步尚未完成，请查看连接状态后重试。','Sync did not finish. Check connection status and retry.'));}},[requested,status.lastReadAt,status.scanCode,status.accountCode,now,en]);
 const fetching=status.scanCode==='helper-fetching',busy=requested!=null||fetching,fresh=freshAccount(status,now,Date.now());
 const scanInfo=collectorScanStatus(status.scanCode,en,fresh),detail=scanInfo.status;
 const workerDiag=collectorWorkerStatus(status.code,status.ocrGate,status.enabled,en),workerWarning=status.enabled&&workerDiag.degraded;
 async function sync(){if(pending.current||fetching||!native)return;if(status.enabled&&(status.scanCode==='safe-mode-ocr-only'||status.scanCode==='game-not-running')){setError(collectorScanStatus(status.scanCode,en,false).hint);return;}pending.current=true;attemptStarted.current=false;setError('');setDismissed(false);setRequested(Date.now());try{if(!status.enabled)setStatus(await invoke<Status>('collector_set_enabled',{enabled:true}));const accepted=await invoke<boolean>('collector_request_refresh');if(!accepted)throw Error(status.scanCode==='safe-mode-ocr-only'?collectorScanStatus('safe-mode-ocr-only',en,false).hint:L('采集尚未启动','Collector is not started'));}catch(e){pending.current=false;setRequested(null);setError(String(e));}}
 const loading=!dismissed&&(requested!=null||(!status.lastInventoryAt&&fetching));
 return <div className="collectorControl titlebarCollector" style={backgroundOnly?{display:'none'}:undefined}><button className={'collectorBadge '+(busy?'syncing':fresh&&!workerWarning?'fresh':'stale')+(syncPulsing&&!reduced?' motionSyncPulse':'')} aria-label={L('同步游戏数据','Sync game data')} aria-busy={busy} disabled={!native||busy} onClick={()=>void sync()}>{busy?<><span className="syncSpinner"/>{L('同步中','Syncing')}</>:fresh&&!workerWarning?'✓ WF DATA OK':workerWarning?L('⚠ 识别异常','⚠ OCR ISSUE'):status.lastInventoryAt?L('⚠ 旧数据','⚠ OLD DATA'):L('等待游戏数据','WF data not ready')}</button><div className="syncPopover"><b>{detail}</b>{!fresh&&<small>{scanInfo.hint}</small>}{workerWarning&&<small role="alert">⚠ {workerDiag.label} · {workerDiag.hint}</small>}{status.lastReadAt&&<small>{L('最后同步：','Last sync: ')}{new Date(status.lastReadAt).toLocaleString(i18n.language)}</small>}{status.lastInventoryAt&&<small>{L('数据时间：','Data time: ')}{new Date(status.lastInventoryAt).toLocaleString(i18n.language)}</small>}{error&&<small role="alert">{error}</small>}<button disabled={!native||busy} onClick={()=>void sync()}>{busy?L('正在同步…','Syncing…'):L('立即同步','Sync now')}</button></div>{loading&&createPortal(<div className="gameLoadingShade"><section className="gameLoading" role="status" aria-live="polite"><span className="syncSpinner"/><b>{fetching?L('正在加载游戏数据…','Loading game data…'):L('等待同步游戏数据…','Waiting to sync game data…')}</b><small>{detail}</small><button onClick={()=>setDismissed(true)}>{L('继续浏览','Continue browsing')}</button></section></div>,document.body)}</div>;
}
export function RelicCapture(){
 const priceState=useMarketPrices();
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en');
 const {status}=useCollector();
 type CatalogEntry={id:string;name:string;zh:string;image:string;category?:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]};
 const [items,setItems]=useState<Map<string,CatalogEntry>>(()=>new Map());
 useEffect(()=>{let live=true;void fetchJsonCached<{items:CatalogEntry[]}>('/catalog.json').then(c=>{if(live)setItems(new Map(c.items.map(i=>[i.id,i])));}).catch(()=>{});return()=>{live=false;};},[]);
 const describe=useMemo(()=>craftingNames(items,en),[items,en]);
 const result=status.lastRelic;
 const [quotes,setQuotes]=useState<Record<string,Quote>>({});
 useEffect(()=>{if(!priceState.snapshot)return;const rows=priceState.snapshot.rows;setQuotes(old=>{const next={...old};for(const card of result?.cards??[]){if(!card.itemId)continue;const row=rows.find(r=>r.gameRef===card.itemId);if(row)next[card.itemId]={price:row.unitPrice,fetchedAt:row.priceFetchedAt??'',stale:!!row.stale};}return next;});},[priceState.snapshot,result?.capturedAt]);
 useEffect(()=>{if(!native||!result)return;let alive=true;void fetchJsonCached<{items:{rewards:{id:string;marketSlug?:string}[]}[]}>('/relic-catalog.json').then(async catalog=>{const slugs=new Map<string,string>();for(const relic of catalog.items)for(const reward of relic.rewards)if(reward.marketSlug)slugs.set(reward.id,reward.marketSlug);for(const id of new Set(result.cards.map(c=>c.itemId).filter((id):id is string=>!!id))){const slug=slugs.get(id);if(!slug)continue;try{const quote=await rewardQuote(slug);if(alive)setQuotes(old=>({...old,[id]:quote}));}catch{}}}).catch(()=>{});return()=>{alive=false;};},[result?.capturedAt]);
 return <section className="panel"><h2>{en?'Relic rewards':'遗物奖励'}</h2>{result?<><p className="muted">{new Date(result.capturedAt).toLocaleString(i18n.language)}</p><div className="rewardCards">{result.cards.map((c,n)=>{const i=c.itemId?items.get(c.itemId):null;const label=c.itemId?(exactItemName(c.itemId,en)??(i?describe(c.itemId):(c.text||(en?'Unresolved':'未识别')))):(c.text||(en?'Unresolved':'未识别'));return <article key={n}>{i?.image&&<img src={i.image} alt=""/>}<h3>{label}</h3>{c.itemId&&<p title={quotes[c.itemId]?.fetchedAt}>PC · {en?'Platinum':'白金'} {quotes[c.itemId]?.price??'—'}{quotes[c.itemId]?.stale?(en?' · Stale':' · 旧行情'):''}</p>}{!c.itemId&&<p className="muted">{en?'Unresolved':'未识别'}</p>}</article>;})}</div>{!result.cards.length&&<p>{en?'Reward names could not be resolved.':'本次奖励名称未能识别。'}</p>}</>:<p className="muted">{en?'Waiting for a fissure reward screen.':'等待裂缝奖励界面。'}</p>}</section>;
}
