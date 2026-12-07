import {useAppPreferences} from './useAppPreferences';
import {ThemeRuntime} from './useTheme';
import {useTranslation} from 'react-i18next';
import {useZoom,useAppearance} from './useUiPreferences';
import {CollectorControl} from './Collector';
import {useEffect,useState,useRef,type ReactNode,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {Search} from 'lucide-react';
import {invoke} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {native} from './api';
import {resolveWindowCloseDecision} from './appPreferencesModel';
import {showErrorToast,showInfoToast} from './appToast';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import NotificationCenter from './NotificationCenter';
import {modalBackdropProps,modalPanelProps,MotionNumber,useMotion} from './MotionProvider';
import './windowShell.css';
const clamp=(n:number)=>Math.max(70,Math.min(150,Math.round(n/10)*10));
export default function WindowShell({children}:{children:ReactNode}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const [preferences,setPreferences]=useAppPreferences(),preferencesRef=useRef(preferences);
 preferencesRef.current=preferences;
 const [confirmClose,setConfirmClose]=useState(false),[rememberClose,setRememberClose]=useState(false),[closingBusy,setClosingBusy]=useState(false),allowClose=useRef(false);
 const [notifOpen,setNotifOpen]=useState(false);
 const closeDialogRef=useRef<HTMLElement>(null);
 const [zoom,setZoom]=useZoom(),[appearance]=useAppearance(); const motion = useMotion(), { reduced } = motion,[maximized,setMaximized]=useState(false);
 const reportError=(err:unknown)=>showErrorToast(String(err));
 const run=(action:()=>Promise<unknown>)=>{void action().catch(reportError);};
 const applyZoom=(next:number,announce=false)=>{
  const clamped=clamp(next);
  setZoom(clamped);
  if(announce){
   showInfoToast(
    en?`Interface scale ${clamped}%`:`界面缩放 ${clamped}%`,
    undefined,
    1400,
    {dedupeKey:'ui-zoom',silentHistory:true},
   );
  }
 };
 const handleCloseChoice=async(choice:'minimize'|'close')=>{
  if(closingBusy)return;
  setClosingBusy(true);
  try{
   if(rememberClose){
    await setPreferences({...preferencesRef.current,closeAction:choice,warnOnClose:false});
   }
   setConfirmClose(false);
   if(choice==='minimize'){
    await getCurrentWindow().minimize();
   }else{
    allowClose.current=true;
    await getCurrentWindow().destroy();
   }
  }catch(e){
   reportError(e);
  }finally{
   setClosingBusy(false);
  }
 };
 useEffect(()=>{document.documentElement.dataset.accent=appearance.accent;},[appearance.accent]);
 useEffect(()=>{
  const syncActivity=()=>{
   const inactive=document.hidden||!document.hasFocus();
   document.documentElement.dataset.windowInactive=inactive?'true':'false';
  };
  syncActivity();
  document.addEventListener('visibilitychange',syncActivity);
  window.addEventListener('focus',syncActivity);
  window.addEventListener('blur',syncActivity);
  return()=>{
   document.removeEventListener('visibilitychange',syncActivity);
   window.removeEventListener('focus',syncActivity);
   window.removeEventListener('blur',syncActivity);
  };
 },[]);
 useEffect(()=>{
  const openNotif=()=>setNotifOpen(true);
  window.addEventListener('tennoledger-open-notifications',openNotif);
  return()=>window.removeEventListener('tennoledger-open-notifications',openNotif);
 },[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(!(e.ctrlKey||e.metaKey))return;if(['+','=','-','0'].includes(e.key)){e.preventDefault();applyZoom(e.key==='0'?100:zoom+(e.key==='-'?-10:10),true);}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[zoom,en]);
 useEffect(()=>{if(!native)return;let live=true;const w=getCurrentWindow();const update=()=>{void w.isMaximized().then(v=>{if(live)setMaximized(v);}).catch(e=>{if(live)reportError(e);});};update();const off=w.onResized(update);return()=>{live=false;void off.then(f=>f()).catch(()=>{});};},[]);
 useEffect(()=>{
  if(!native||getCurrentWindow().label!=='main')return;
  const w=getCurrentWindow();
  const off=w.onCloseRequested(async event=>{
   if(allowClose.current)return;
   const minimized=await w.isMinimized().catch(()=>false);
   const decision=resolveWindowCloseDecision(preferencesRef.current.closeAction,minimized);
   if(decision==='close')return;
   event.preventDefault();
   if(decision==='minimize'){
    await w.minimize().catch(reportError);
    return;
   }
   setRememberClose(false);
   setConfirmClose(true);
   void invoke('app_focus_main_window').catch(()=>Promise.all([w.unminimize().catch(()=>{}),w.show().catch(()=>{}),w.setFocus().catch(()=>{})]));
  });
  return()=>{void off.then(f=>f());};
 },[]);
 useEscapeHandler(confirmClose&&!closingBusy,()=>setConfirmClose(false));
 useFocusTrap(confirmClose,closeDialogRef,{autoFocus:false,restoreFocus:true});
 const isAuxWindow=new URLSearchParams(location.search).has('arbitrationLive')||new URLSearchParams(location.search).has('overlay')||new URLSearchParams(location.search).has('todoHud');
 const confirmCloseModal=<AnimatePresence>{confirmClose&&<m.div key="window-close-confirm" className="windowCloseConfirm" {...modalBackdropProps(motion)} onMouseDown={e=>{if(e.target===e.currentTarget&&!closingBusy)setConfirmClose(false);}}><m.section ref={closeDialogRef} {...modalPanelProps(motion)} role="dialog" aria-modal="true" aria-label={L('关闭窗口','Close TennoLedger')}><header className="windowCloseHeader"><h2>{L('关闭窗口','Close TennoLedger')}</h2><button type="button" className="windowCloseDismiss" disabled={closingBusy} aria-label={L('取消','Cancel')} title={L('取消','Cancel')} onClick={()=>setConfirmClose(false)}>×</button></header><p>{L('最小化可在后台继续同步与提醒。','Minimize keeps sync and notifications running.')}</p><label className="windowCloseRemember" title={L('后续关闭窗口将直接执行，可在「设置 → 通用」修改','Apply automatically next time. Change in Settings → General.')}><input type="checkbox" checked={rememberClose} disabled={closingBusy} onChange={e=>setRememberClose(e.target.checked)}/><span>{L('记住我的选择','Remember my choice')}</span></label><div className="windowCloseActions"><button type="button" className="windowCloseMinimize" autoFocus disabled={closingBusy} onClick={()=>void handleCloseChoice('minimize')}>{L('最小化','Minimize')}</button><button type="button" className="windowCloseQuit" disabled={closingBusy} onClick={()=>void handleCloseChoice('close')}>{L('关闭应用','Close app')}</button></div></m.section></m.div>}</AnimatePresence>;
 return <div className={'windowShell'+(maximized?' maximized':'')} style={{'--ui-scale':zoom/100} as CSSProperties}><ThemeRuntime overlay={isAuxWindow}/>{typeof document!=='undefined'?createPortal(confirmCloseModal,document.body):confirmCloseModal}<div className="windowTitlebar"><div className="windowTitlebarSide windowTitlebarLeft"><div className="windowDrag" onMouseDown={e=>{if(native&&e.button===0&&e.detail===1)run(()=>getCurrentWindow().startDragging());}} onDoubleClick={()=>{if(native)run(()=>getCurrentWindow().toggleMaximize());}}><img className="brandMark" src="/tenno-ledger.svg" alt=""/><span>TennoLedger</span></div>{new URLSearchParams(location.search).get('arbitrationLive')==='1'&&<span className="windowLiveTitle">{L('实时仲裁','Live Arbitration')}</span>}<CollectorControl backgroundOnly/><div className="windowDragSpace" onMouseDown={e=>{if(native&&e.button===0&&e.detail===1)run(()=>getCurrentWindow().startDragging());}} onDoubleClick={()=>{if(native)run(()=>getCurrentWindow().toggleMaximize());}}/></div>{!isAuxWindow&&<button type="button" className="titlebarQuickSearch" aria-label={L('快捷搜索与跳转 (Ctrl+K)','Quick jump & search (Ctrl+K)')} title={L('快捷搜索与跳转 (Ctrl+K)','Quick jump & search (Ctrl+K)')} onMouseDown={e=>e.stopPropagation()} onClick={()=>window.dispatchEvent(new Event('tennoledger-open-command-palette'))}><Search className="titlebarQuickSearchIcon" size={14} strokeWidth={1.85} aria-hidden="true"/><span className="titlebarQuickSearchLabel">{L('快捷搜索…','Quick jump…')}</span><kbd className="titlebarQuickSearchKey">Ctrl K</kbd></button>}<div className="windowTitlebarSide windowTitlebarRight"><div className="windowDragSpace" onMouseDown={e=>{if(native&&e.button===0&&e.detail===1)run(()=>getCurrentWindow().startDragging());}} onDoubleClick={()=>{if(native)run(()=>getCurrentWindow().toggleMaximize());}}/><div className="windowTools">{!isAuxWindow&&<NotificationCenter open={notifOpen} onOpenChange={setNotifOpen}/>}<div className="windowZoom"><button title={L("缩小 (Ctrl −)","Zoom out (Ctrl −)")} aria-label={L("缩小界面","Zoom out")} disabled={zoom<=70} onClick={()=>applyZoom(zoom-10)}><span className="windowZoomIcon zoomOut"/></button><button className="zoomValue" title={L("恢复 100% (Ctrl 0)","Reset 100% (Ctrl 0)")} onClick={()=>applyZoom(100)}><MotionNumber value={zoom} suffix="%" duration={220}/></button><button title={L("放大 (Ctrl +)","Zoom in (Ctrl +)")} aria-label={L("放大界面","Zoom in")} disabled={zoom>=150} onClick={()=>applyZoom(zoom+10)}><span className="windowZoomIcon zoomIn"/></button></div><div className="windowControls"><button disabled={!native} aria-label={L('最小化','Minimize')} title={L('最小化','Minimize')} onClick={()=>run(()=>getCurrentWindow().minimize())}><WindowIcon name="minimize"/></button><button disabled={!native} aria-label={maximized?L('还原窗口','Restore'):L('最大化','Maximize')} title={maximized?L('还原窗口','Restore'):L('最大化','Maximize')} onClick={()=>run(()=>getCurrentWindow().toggleMaximize())}><WindowIcon name={maximized?'restore':'maximize'}/></button><button disabled={!native} className="windowClose" aria-label={L('关闭窗口','Close')} title={L('关闭窗口','Close')} onClick={()=>run(()=>getCurrentWindow().close())}><WindowIcon name="close"/></button></div></div></div></div><div className="windowContent">{children}</div></div>;
}
function WindowIcon({name}:{name:'minimize'|'maximize'|'restore'|'close'}){return <svg width="30" height="30" fill="currentColor" aria-hidden="true"><use href={`/reference/shell/svg/sprite.svg#window-control_${name}`}/></svg>;}
