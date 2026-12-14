import {useMarketPreferences} from './MarketPreferences';
import ThemeSelect from './ThemeSelect';
import {useEscapeHandler} from './escapeStack';
import {marketAutoKey,restoreMarketAuto,formatAutoPresenceCommand} from './marketPreferencesModel';
import {useMarketSession} from './MarketAccount';
import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import type {MarketSession} from './MarketAccount';
import {useAppPreferences} from './useAppPreferences';
import {parseMarketPresence,presenceErrorText,presenceStorageKey,readRememberedPresence,validPresenceStatus,type MarketPresenceStatus,type MarketPresenceView} from './marketPresenceModel';
export default function MarketPresence({session}:{session:MarketSession}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const labels={online:L('在线','Online'),ingame:L('游戏中','In game'),invisible:L('隐身','Invisible'),offline:L('离线','Offline')};
 const {preferences:marketPrefs,update:updateMarketPrefs}=useMarketPreferences();
 const [autoWarning,setAutoWarning]=useState(false),[skipWarning,setSkipWarning]=useState(false);
 const [preferences,,,preferencesReady]=useAppPreferences(),[view,setView]=useState<MarketPresenceView|null>(null),[error,setError]=useState(''),[connecting,setConnecting]=useState(false),[sessionRevision,setSessionRevision]=useState(0),[intent,setIntent]=useState<{status:MarketPresenceStatus;at:number;remember:boolean}|null>(null);
 const generation=useRef(0),intentRef=useRef(intent),rememberRef=useRef(preferences.rememberMarketStatus),restored=useRef(false),pending=useRef(false);intentRef.current=intent;rememberRef.current=preferences.rememberMarketStatus;
 const account=session.accountId??'',platform=session.platform??'pc',key=presenceStorageKey(account,platform),scope=JSON.stringify([account,platform,session.sessionGeneration,session.connected]);
 const request=async(action:string,status?:MarketPresenceStatus)=>parseMarketPresence(await invoke('market_presence',{action,status:status??null,expectedAccount:account,expectedPlatform:platform}),account,platform);
 useEscapeHandler(autoWarning&&session.connected,()=>setAutoWarning(false));
 async function change(status:MarketPresenceStatus,remember=true){
  if(pending.current||!view?.ready||!view.authenticated||view.pending||!validPresenceStatus(status))return;
  pending.current=true;const run=generation.current;setError('');setIntent({status,at:Date.now(),remember});
  try{
   await request('set',status);
   try{localStorage.setItem(marketAutoKey(account,platform),'false');}catch{}
  }catch(e){if(run===generation.current){setError(String(e));setIntent(null);}}finally{pending.current=false;}
 }
 async function connect(force=false){if(!native||!account||!session.connected)return;const run=generation.current;setConnecting(true);setError('');try{await request(force?'reconnect':'connect');}catch(e){if(run===generation.current)setError(String(e));}finally{if(run===generation.current)setConnecting(false);}}
 useEffect(()=>{
  let live=true,reading=false;generation.current++;setView(null);setIntent(null);restored.current=false;pending.current=false;setAutoWarning(false);
  if(!native||!session.connected||!account)return;
  const run=generation.current;void connect();
  const poll=async()=>{if(reading)return;reading=true;try{const next=await request('state');if(!live||run!==generation.current)return;setView(next);if(next.ready&&!next.error&&!intentRef.current)setError('');const waiting=intentRef.current;if(waiting){if(next.ready&&!next.pending&&next.status===waiting.status){setIntent(null);setError('');if(waiting.remember&&rememberRef.current)try{localStorage.setItem(key,JSON.stringify({version:1,status:waiting.status}));}catch{setError(L('市场状态已更新，偏好保存失败','Market status updated, but the preference could not be saved'));}}else if(next.error||Date.now()-waiting.at>20000){setIntent(null);setError(next.error??L('状态回执超时，请重连核对','Status acknowledgement timed out; reconnect to verify'));}}}catch(e){if(live&&run===generation.current)setError(String(e));}finally{reading=false;}};
  void poll();const timer=setInterval(()=>void poll(),1000);
  const invalidate=()=>{generation.current++;setView(null);setIntent(null);setSessionRevision(n=>n+1);};window.addEventListener('market-session-changed',invalidate);
  return()=>{live=false;generation.current++;clearInterval(timer);window.removeEventListener('market-session-changed',invalidate);};
 },[scope,sessionRevision]);
 useEffect(()=>{
  if(!preferencesReady)return;
  if(!preferences.rememberMarketStatus){try{localStorage.removeItem(key);}catch{}restored.current=true;return;}
  if(!view?.ready||!view.authenticated||restored.current||!account)return;
  restored.current=true;let saved:MarketPresenceStatus|null=null;try{saved=readRememberedPresence(localStorage.getItem(key));}catch{}
  let savedAuto=false;try{savedAuto=restoreMarketAuto(marketPrefs,localStorage.getItem(marketAutoKey(account,platform)));}catch{}
  if(!view.autoMode&&!savedAuto&&saved&&saved!==view.status)void change(saved,false);
 },[view,preferences.rememberMarketStatus,key,preferencesReady,marketPrefs.autoKeepEnabled]);
 async function toggleAuto(enabled:boolean,remember=true){
  if(!native||pending.current||!view?.ready||!view.authenticated||session.verified!==true)return;
  pending.current=true;setError('');const run=generation.current,previousAuto=view.autoMode;
  setView(prev=>prev?{...prev,autoMode:enabled}:prev);
  try{await invoke('market_presence',{action:'auto',status:formatAutoPresenceCommand(enabled,marketPrefs.autoOfflineStatus),expectedAccount:account,expectedPlatform:platform});if(run!==generation.current)return;
   if(remember)try{localStorage.setItem(marketAutoKey(account,platform),String(enabled));}catch{setError(L('自动状态已更新，偏好保存失败','Auto mode updated, but the preference could not be saved'));}
   if(enabled&&remember&&!marketPrefs.skipWarningAutoKeep){setSkipWarning(false);setAutoWarning(true);}
   else if(!enabled)setAutoWarning(false);
  }catch(e){if(run===generation.current){setView(prev=>prev?{...prev,autoMode:previousAuto}:prev);setError(String(e));}}finally{pending.current=false;}
 }

 useEffect(()=>{
  if(!native||pending.current||!view?.ready||!view.authenticated||session.verified!==true||!view.autoMode)return;
  void invoke('market_presence',{action:'auto',status:formatAutoPresenceCommand(true,marketPrefs.autoOfflineStatus),expectedAccount:account,expectedPlatform:platform}).catch(()=>{});
 },[marketPrefs.autoOfflineStatus]);

 if(!session.connected)return null;
 const status=view?.ready?view.status:null;
 const autoActive=view?.autoMode===true;
 const autoDisabled=!native||!view?.ready||session.verified!==true||!!intent||view.pending;
 const autoTitle=marketPrefs.autoOfflineStatus==='online'
  ?L('开启后：检测到游戏进程时设为「游戏中」，关闭游戏后设为「在线」','When enabled: In game while Warframe runs; Online when closed')
  :L('开启后：检测到游戏进程时设为「游戏中」，关闭游戏后设为「隐身」','When enabled: In game while Warframe runs; Invisible when closed');
 return <div className="marketPresence">
  <label className="marketPresenceField"><span className="marketPresenceLabel">{L('市场状态','Market status')}</span><span className={'marketPresenceDot is-'+(status??'pending')} aria-hidden="true"/><ThemeSelect label={L('市场在线状态','Market online status')} value={status??''} disabled={!native||!view?.ready||!view.authenticated||!!intent||view.pending||autoActive||session.verified!==true} onChange={value=>{if(validPresenceStatus(value))void change(value);}} options={!status?[['',L('待同步','Waiting for status')]]:[...(status==='offline'?[['offline',L('离线','Offline')]]:[]),...Object.entries(labels).filter(([s])=>s!=='offline')]}/></label>
  <label className={'marketAutoToggle'+(autoActive?' is-active':'')+(autoDisabled?' is-disabled':'')} title={autoTitle}><input type="checkbox" role="switch" aria-label={L('市场自动状态','Market Auto mode')} checked={autoActive} disabled={autoDisabled} onChange={e=>void toggleAuto(e.target.checked)}/><span className="marketAutoToggleText">{L('自动同步','Auto')}</span>{autoActive&&<span className="marketAutoRuleTag">{marketPrefs.autoOfflineStatus==='online'?L('关游戏→在线','Exit→Online'):L('关游戏→隐身','Exit→Invisible')}</span>}</label>
  {intent&&<small className="marketPresenceNote" role="status">{L('等待市场回执…','Waiting for market acknowledgement…')}</small>}
  {(!view?.connected||!!view.error||!!error)&&<button type="button" className="marketPresenceReconnect" disabled={connecting||!native} onClick={()=>void connect(true)}>{connecting?L('连接中…','Connecting…'):L('重连状态','Reconnect status')}</button>}
  {autoWarning&&<section className="marketAutoWarning" role="dialog" aria-label={L('记住自动状态','Remember Auto mode')}><p className="marketAutoWarningText">{marketPrefs.autoOfflineStatus==='online'?L('下次启动时自动恢复此市场账号的自动同步？（游戏运行时设为「游戏中」，关闭后保持「在线」）','Restore Auto mode for this market account after restarting? Status switches to In game while Warframe runs and Online when closed.'):L('下次启动时自动恢复此市场账号的自动同步？（游戏运行时设为「游戏中」，关闭后设为「隐身」）','Restore Auto mode for this market account after restarting? Status switches to In game while Warframe runs and Invisible when closed.')}</p><div className="marketAutoWarningFooter"><label className="marketAutoSkipCheck"><input type="checkbox" checked={skipWarning} onChange={e=>setSkipWarning(e.target.checked)}/><span>{L('不再询问','Do not ask again')}</span></label><div className="marketAutoWarningActions"><button type="button" className="marketAutoBtn" onClick={()=>{updateMarketPrefs({autoKeepEnabled:false,...(skipWarning?{skipWarningAutoKeep:true}:{})});setAutoWarning(false);}}>{L('仅本次','This session only')}</button><button type="button" className="marketAutoBtn is-primary" onClick={()=>{updateMarketPrefs({autoKeepEnabled:true,...(skipWarning?{skipWarningAutoKeep:true}:{})});setAutoWarning(false);}}>{L('记住自动状态','Remember Auto')}</button></div></div></section>}
  {(error||view?.error)&&<small className="marketPresenceError" role="status">{presenceErrorText(error||view?.error||'',en)}</small>}
 </div>;
}

/** Mount once globally so explicitly remembered Auto does not wait for opening the Market page. */
export function MarketAutoRuntime(){
 const session=useMarketSession(),{preferences}=useMarketPreferences(),[,,,preferencesReady]=useAppPreferences();
 useEffect(()=>{
  if(!native||!preferencesReady||!session.connected||!session.accountId||session.verified!==true)return;
  const account=session.accountId,platform=session.platform??'pc';let saved=false;
  try{saved=restoreMarketAuto(preferences,localStorage.getItem(marketAutoKey(account,platform)));}catch{}
  if(!saved)return;let live=true,reading=false,applied=false,lastConnectAt=0;
  const request=(action:string,status:string|null=null)=>invoke('market_presence',{action,status,expectedAccount:account,expectedPlatform:platform});
  const tryConnect=async()=>{lastConnectAt=Date.now();try{await request('connect');}catch{}};
  let timer:ReturnType<typeof setInterval>|null=null;
  const finish=()=>{applied=true;if(timer!==null){clearInterval(timer);timer=null;}};
  void tryConnect();
  const poll=async()=>{
   if(!live||reading||applied)return;reading=true;
   try{
    const view=parseMarketPresence(await request('state'),account,platform);
    if(!live||applied)return;
    if(!view.connected&&!view.error&&Date.now()-lastConnectAt>=5000){
     await tryConnect();
     return;
    }
    if(view.ready&&view.authenticated){
     let stillEnabled=false;
     try{stillEnabled=restoreMarketAuto(preferences,localStorage.getItem(marketAutoKey(account,platform)));}catch{}
     if(!stillEnabled||view.autoMode){
      finish();
      return;
     }
     await request('auto',formatAutoPresenceCommand(true,preferences.autoOfflineStatus));
     if(live)finish();
    }
   }catch{}finally{reading=false;}
  };
  void poll();timer=setInterval(()=>void poll(),1000);return()=>{live=false;if(timer!==null)clearInterval(timer);};
 },[session.connected,session.accountId,session.platform,session.sessionGeneration,session.verified,preferences.autoKeepEnabled,preferences.autoOfflineStatus,preferencesReady]);
 return null;
}
