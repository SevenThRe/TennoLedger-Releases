import {visibleBounds} from './viewportBounds';
import {currentLanguagePreference} from './i18n';
import {useArbitrationRuns} from './useArbitrationRuns';
import {createPortal} from 'react-dom';
import MarketPreferences from './MarketPreferences';
import OrdisReactionSettings from './OrdisReactionSettings';
import OverlaySettings from './OverlaySettings';
import StatsSharing from './StatsSharing';
import ThemeSettings from './ThemeSettings';
import NotificationPreferences from './NotificationPreferences';
import WorldRewardPreferences from './WorldRewardPreferences';
import {useAppPreferences} from './useAppPreferences';
import type {CloseAction} from './appPreferencesModel';
import {replayWelcome} from './Help';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useZoom,useAppearance,useFoundryCraftProgress} from './useUiPreferences';
import type {FoundryCraftProgressStyle} from './settingsModel';
import {useMasteryPreferences} from './masteryPreferences';
import {useCollector} from './Collector';
import AccountProfiles from './AccountProfiles';
import ThemeSelect from './ThemeSelect';
import {useEscapeHandler} from './escapeStack';
import {showErrorToast,showSuccessToast} from './appToast';
import {AnimatePresence,m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,TabPill,useMotion} from './MotionProvider';
import './settings.css';

export default function Settings({languages,onLanguageChange,onNavigate,onClose,onExport,exportBusy=false,initialTab='general',children}:{onExport?:()=>unknown;exportBusy?:boolean;onClose:()=>void;languages:{id:string;name:string}[];onLanguageChange:(id:string)=>Promise<unknown>;onNavigate:(page:string)=>void;initialTab?:string;children:ReactNode}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const panel=useRef<HTMLElement>(null),[bounds,setBounds]=useState({left:0,top:48,width:innerWidth,height:innerHeight-48});
 useLayoutEffect(()=>{const before=document.activeElement as HTMLElement|null;const main=document.querySelector<HTMLElement>('.app>main');const root=main?.querySelector<HTMLElement>('.collectionWorldMain,.arbitrationWorkspace,.bountyWorkspace,.statsContent,.marketBoard')??main;const wasInert=root?.inert;if(root)root.inert=true;const place=()=>{if(root){const r=root.getBoundingClientRect();setBounds(visibleBounds(r,{width:innerWidth,height:innerHeight},document.querySelector('.windowContent')?.getBoundingClientRect()));}};place();const observer=new ResizeObserver(place);if(root)observer.observe(root);window.addEventListener('resize',place);document.addEventListener('scroll',place,true);panel.current?.focus();return()=>{observer.disconnect();window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);if(root)root.inert=wasInert??false;before?.focus();};},[]);
 const [tab,setTab]=useState(initialTab),[error,setError]=useState(''),[notice,setNotice]=useState(''),[working,setWorking]=useState(false);
 useEffect(()=>{setTab(initialTab);},[initialTab]);
 const [appPreferences,setAppPreferences,preferenceError,preferenceReady]=useAppPreferences();
 const [zoom,setZoom]=useZoom(),[appearance,setAppearance]=useAppearance(),[craftProgressStyle,setCraftProgressStyle]=useFoundryCraftProgress(),[mastery,setMastery]=useMasteryPreferences();
 const {reduced}=useMotion();
 const collector=useCollector();
 const arbitration=useArbitrationRuns();
 useEscapeHandler(true,onClose);
 async function run(action:()=>unknown|Promise<unknown>){setError('');setNotice('');setWorking(true);try{await action();}catch(e){const text=String(e);showErrorToast(text);}finally{setWorking(false);}}
 const row=(label:string,control:ReactNode,hint?:string)=><div className="settingRow"><div><span>{label}</span>{hint&&<small>{hint}</small>}</div>{control}</div>;
 const toggle=(label:string,checked:boolean,onChange:()=>unknown,disabled=false,hint?:string,badge?:ReactNode)=><label className="settingRow"><div>{badge?<span className="settingRowHeading"><span>{label}</span>{badge}</span>:<span>{label}</span>}{hint&&<small>{hint}</small>}</div><input type="checkbox" role="switch" checked={checked} disabled={disabled||working} onChange={()=>void run(onChange)}/></label>;
 const group=(title:string,body:ReactNode)=><section className="settingGroup"><h2>{title}</h2>{body}</section>;
 return createPortal(<m.div className="settingsBackdrop" style={bounds} {...modalBackdropProps(reduced)} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><m.section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="settings-title" className="settingsPage" {...modalPanelProps(reduced)} onKeyDown={e=>{if(e.key==='Tab'){const nodes=[...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]')].filter(n=>n.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(!first){e.preventDefault();return;}if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===panel.current)){e.preventDefault();first.focus();}}}}><div className="settingsDialogHeader"><h2 id="settings-title">{L('设置','Settings')}</h2><button autoFocus aria-label={L('关闭设置','Close settings')} onClick={onClose}><img src="/reference/ui/close.png" alt=""/></button></div>
  <div className="settingsTabs" role="tablist" aria-label={L('设置分类','Settings categories')}>{[['general',L('通用','General')],['overlays',L('覆盖层','Overlays')],['notifications',L('通知','Notifications')],['ordis',L('Ordis','Ordis')],['themes',L('主题','Themes')],['premium',L('数据','Data')]].map(([id,label])=><button key={id} id={'settings-tab-'+id} type="button" role="tab" className="motionTabBtn" tabIndex={tab===id?0:-1} onKeyDown={e=>{const ids=['general','overlays','notifications','ordis','themes','premium'];const index=ids.indexOf(id);const next=e.key==='ArrowRight'?ids[(index+1)%ids.length]:e.key==='ArrowLeft'?ids[(index+ids.length-1)%ids.length]:e.key==='Home'?ids[0]:e.key==='End'?ids.at(-1):null;if(next){e.preventDefault();setTab(next);document.getElementById('settings-tab-'+next)?.focus();}}} aria-selected={tab===id} aria-controls={'settings-panel-'+id} onClick={()=>{setTab(id);setError('');setNotice('');}}><span className="motionTabLabel">{label}</span>{tab===id&&<TabPill layoutId="settings-tab-line" className="motionTabUnderline"/>}</button>)}</div>
  {error&&<p className="settingsError" role="alert">{error}</p>}{notice&&<p className="settingsNotice" role="status">{notice}</p>}
  <m.div key={tab} className="settingsBody" role="tabpanel" id={'settings-panel-'+tab} aria-labelledby={'settings-tab-'+tab} initial={{opacity:0}} animate={{opacity:1}} transition={{duration:reduced?0.08:0.14,ease:'easeOut'}}>
  {tab==='general'&&<>
   {group(L('应用与启动','App & startup'),<>
   {row(L('了解天诺手账','Get to know TennoLedger'),<button onClick={()=>{onClose();replayWelcome();}}>{L('重播欢迎引导','Replay welcome tour')}</button>)}
   {row(L('关闭窗口行为','When closing window'),<span title={L('选择最小化时，右键已最小化的任务栏图标关闭窗口仍会退出应用','When minimized, closing from the already-minimized taskbar button exits the app.')}><ThemeSelect label={L('关闭窗口行为','When closing window')} disabled={!preferenceReady||working} value={appPreferences.closeAction} options={[['ask',L('每次询问','Ask every time')],['minimize',L('最小化','Minimize')],['close',L('直接关闭','Close app')]]} onChange={v=>{const closeAction=v as CloseAction;void run(()=>setAppPreferences({...appPreferences,closeAction,warnOnClose:closeAction==='ask'}));}}/></span>)}
   {toggle(L('启动时移到副屏','Open on secondary monitor'),appPreferences.launchOnSecondary,()=>setAppPreferences({...appPreferences,launchOnSecondary:!appPreferences.launchOnSecondary}))}
   {toggle(L('仲裁开始时自动打开实时窗口','Open live Arbitration window when a run starts'),arbitration.status.autoOpen,async()=>{await invoke('arbitration_set_auto_live',{enabled:!arbitration.status.autoOpen});arbitration.refresh();},!arbitration.canEdit||arbitration.loading)}
   {toggle(L('显示资产总览','Show Stats page'),appPreferences.statsTabEnabled,()=>setAppPreferences({...appPreferences,statsTabEnabled:!appPreferences.statsTabEnabled}),!preferenceReady)}
   {preferenceError&&<p role="alert">{preferenceError}</p>}
   </>)}
   {group(L('显示与动效','Display & motion'),<>
    {row(L('界面缩放','Interface scale'),<ThemeSelect label={L('界面缩放','Interface scale')} value={String(zoom)} options={Array.from({length:9},(_,i)=>70+i*10).map(n=>[String(n),`${n}%`] as const)} onChange={v=>void run(()=>setZoom(Number(v)))}/>)}
    {toggle(L('减少动效','Reduce motion'),appearance.reducedMotion,()=>setAppearance({...appearance,reducedMotion:!appearance.reducedMotion}),false,L('关闭页面滑动、数字滚动、列表交错与光效等表现型动效；保留悬停变色、开关切换与轻量淡入等基础反馈。','Disables expressive transitions, rolling digits, staggers, and glow effects while keeping crisp hover, switch, and fade feedback.'),<span className={'motionTierPreview'+(reduced?' is-reduced':'')} data-tier={reduced?'reduced':'full'} aria-live="polite"><span className="motionTierPreviewTrack" aria-hidden="true"><span className="motionTierPreviewDot"/></span><AnimatePresence mode="wait" initial={false}><m.span key={reduced?'reduced':'full'} className="motionTierPreviewLabel" initial={reduced?{opacity:0}:{opacity:0,y:4}} animate={{opacity:1,y:0}} exit={reduced?{opacity:0}:{opacity:0,y:-4}} transition={reduced?{duration:0.09,ease:'easeOut'}:{duration:0.16,ease:[0.16,1,0.3,1]}}>{reduced?L('轻量淡入','Subtle fades'):L('全动效','Full motion')}</m.span></AnimatePresence></span>)}
   </>)}
   {group(L('库存与精通','Inventory & mastery'),<>
    {toggle(L('铸造厂、库存和遗物默认显示全部物品','Show all items by default in the Foundry, Inventory and Relic tabs'),appPreferences.fullInventoryExperienceEnabled,()=>setAppPreferences({...appPreferences,fullInventoryExperienceEnabled:!appPreferences.fullInventoryExperienceEnabled}),!preferenceReady)}
    {toggle(L('铸造厂正在制造项目显示进度','Show build progress on crafting Foundry cards'),craftProgressStyle!=='off',()=>setCraftProgressStyle(craftProgressStyle==='off'?'bar':'off'),false,L('开启后，铸造厂中正在锻造或待领取的装备将按实时制造进度展示，支持进度条或整卡百分比填充两种样式。','When enabled, actively crafting or claimable Foundry cards visualize real-time build progress as either a progress bar or a full-card percentage fill.'))}
    {craftProgressStyle!=='off'&&row(L('制造进度渲染样式','Build progress display style'),<ThemeSelect label={L('制造进度渲染样式','Build progress display style')} value={craftProgressStyle} options={[['bar',L('进度条','Progress bar')],['card_fill',L('整卡百分比填充','Full-card percentage fill')]]} onChange={v=>setCraftProgressStyle(v as FoundryCraftProgressStyle)}/>)}
    {toggle(L('隐藏创始人装备','Hide Founders items'),mastery.hideFounders,()=>setMastery({...mastery,hideFounders:!mastery.hideFounders}))}
    {toggle(L('计入需要 Forma 的等级经验','Include levels requiring Forma'),mastery.includeForma,()=>setMastery({...mastery,includeForma:!mastery.includeForma}))}
    {toggle(L('精通助手启用多重预段位进度条','Show multi-layer projected Mastery Rank bar'),mastery.showProjectedRank,()=>setMastery({...mastery,showProjectedRank:!mastery.showProjectedRank}))}
   </>)}
   <MarketPreferences/>
   {group(L('语言','Language'),row(L('界面语言','Interface language'),<ThemeSelect label={L('界面语言','Interface language')} value={currentLanguagePreference()} disabled={working} options={[['auto',L('跟随 Warframe','Follow Warframe')],...languages.map(l=>[l.id,l.name] as const)]} onChange={v=>void run(()=>onLanguageChange(v))}/>))}
  </>}
  {tab==='overlays'&&<OverlaySettings/>}
  {tab==='notifications'&&<NotificationPreferences/>}
  {tab==='ordis'&&<OrdisReactionSettings/>}
  {tab==='themes'&&<ThemeSettings/>}
  {tab==='premium'&&<>
   {group(L('数据导出','Data export'),<div className="settingsPremiumFeature"><div><strong>{L('导出所有数据','Export all my data')}</strong><p className="settingsHint">{L('保存一份已记录的数据到桌面','Save a copy of your recorded data to your desktop')}</p></div><button disabled={!onExport||exportBusy} onClick={()=>void run(async()=>{const result=await onExport?.();if(result!==false&&result!==undefined){const text=L('数据导出已完成','Data export completed');showSuccessToast(text);}})}>{L('导出到桌面','Export to desktop')}</button></div>)}
   <details className="settingsMaintenance"><summary>{L('数据与连接','Data & connections')}</summary><div className="settingsDataTools">{children}</div><AccountProfiles/><StatsSharing/>
    {group(L('数据采集','Data collection'),<>
     {toggle(L('记录资产统计','Record asset statistics'),appPreferences.recordStats,()=>setAppPreferences({...appPreferences,recordStats:!appPreferences.recordStats}))}
     {toggle(L('自动同步游戏数据','Automatically sync game data'),collector.status.enabled,async()=>{collector.setStatus(await invoke('collector_set_enabled',{enabled:!collector.status.enabled}));},!native||collector.status.code==='preview')}
     {row(L('账户同步','Account sync'),<button disabled={!native||working||!collector.status.enabled||collector.status.scanCode==='helper-fetching'} onClick={()=>void run(async()=>{if(!await invoke<boolean>('collector_request_refresh'))throw Error(L('请先开启自动同步','Enable automatic sync first'));showSuccessToast(L('已请求同步','Sync requested'));})}>{L('立即同步','Sync now')}</button>)}
    </>)}
    <WorldRewardPreferences/>
   </details>
  </>}
  </m.div>
 </m.section></m.div>,document.body);
}
