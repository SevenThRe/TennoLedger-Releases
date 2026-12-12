import {visibleBounds} from './viewportBounds';
import {currentLanguagePreference} from './i18n';
import {useArbitrationRuns} from './useArbitrationRuns';
import {createPortal} from 'react-dom';
import MarketPreferences from './MarketPreferences';
import OrdisReactionSettings,{type OrdisSettingsSubTab} from './OrdisReactionSettings';
import OverlaySettings from './OverlaySettings';
import StatsSharing from './StatsSharing';
import ThemeSettings from './ThemeSettings';
import NotificationPreferences from './NotificationPreferences';
import WorldRewardPreferences from './WorldRewardPreferences';
import {useAppPreferences} from './useAppPreferences';
import type {CloseAction} from './appPreferencesModel';
import {replayWelcome} from './Help';
import {Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useZoom,useFoundryCraftProgress} from './useUiPreferences';
import {useMotionPreferences} from './useMotionPreferences';
import type {MotionAuthorityMode} from './motionModel';
import type {FoundryCraftProgressStyle} from './settingsModel';
import {useMasteryPreferences} from './masteryPreferences';
import {useCollector} from './Collector';
import AccountProfiles from './AccountProfiles';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import {showErrorToast,showSuccessToast} from './appToast';
import {AnimatePresence,m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,panelSwitchMotionProps,TabPill,useMotion} from './MotionProvider';
import './settings.css';

type SettingsSearchItem={
 id:string;
 tab:'general'|'overlays'|'notifications'|'ordis'|'themes'|'premium';
 ordisSubTab?:OrdisSettingsSubTab;
 zh:string;
 en:string;
 keywords:readonly string[];
};

const SETTINGS_SEARCH_INDEX:readonly SettingsSearchItem[]=[
 {id:'welcome',tab:'general',zh:'重播欢迎引导',en:'Replay welcome tour',keywords:['tour','onboarding','guide','huanying']},
 {id:'close-action',tab:'general',zh:'关闭窗口行为（最小化 / 询问 / 关闭）',en:'When closing window (minimize / ask / close)',keywords:['close','minimize','tray','guanbi']},
 {id:'secondary-monitor',tab:'general',zh:'启动时移到副屏',en:'Open on secondary monitor',keywords:['monitor','screen','display','fuping']},
 {id:'arb-auto-live',tab:'general',zh:'仲裁开始时自动打开实时窗口',en:'Open live Arbitration window when a run starts',keywords:['arbitration','live','zhongcai']},
 {id:'stats-tab',tab:'general',zh:'显示资产总览页面',en:'Show Stats page',keywords:['stats','overview','zichan']},
 {id:'zoom',tab:'general',zh:'界面缩放（70% - 150%）',en:'Interface scale / zoom (70% - 150%)',keywords:['zoom','scale','dpi','suofang']},
 {id:'reduced-motion',tab:'general',zh:'动效管理模式（跟随主题 / 全局自定义 / 减少动效）',en:'Motion mode (Follow theme / Custom lock / Reduce motion)',keywords:['motion','animation','dongxiao','reduced','speed','custom']},
 {id:'full-inventory',tab:'general',zh:'铸造厂、库存和遗物默认显示全部物品',en:'Show all items by default in Foundry, Inventory and Relics',keywords:['foundry','inventory','relic','limit','quanbu']},
 {id:'craft-progress',tab:'general',zh:'铸造厂正在制造项目显示进度与样式',en:'Show build progress on crafting Foundry cards',keywords:['foundry','craft','progress','jindu']},
 {id:'mastery-prefs',tab:'general',zh:'精通助手（隐藏创始人 / Forma / 预段位条）',en:'Mastery preferences (Founders / Forma / projected rank)',keywords:['mastery','forma','founders','jingtong']},
 {id:'market-prefs',tab:'general',zh:'市场交易偏好 / 自动结算 WM / 买入自动好评',en:'Market trading / Auto-settle WFM / Purchase auto-review',keywords:['market','wfm','ingame','online','shichang','auto','settle','review','countdown','自动结算','好评','倒计时']},
 {id:'language',tab:'general',zh:'界面语言（跟随 Warframe / 中文 / English）',en:'Interface language (Follow Warframe / Chinese / English)',keywords:['language','i18n','locale','yuyan']},
 {id:'overlay-master',tab:'overlays',zh:'启用游戏覆盖层 / 鼠标穿透 / 覆盖层缩放',en:'Enable game overlays / Click-through / Overlay scale',keywords:['overlay','hud','clickthrough','scale','fugai']},
 {id:'overlay-relic',tab:'overlays',zh:'遗物奖励与遗物推荐覆盖层',en:'Relic rewards & recommendations overlays',keywords:['relic','reward','ocr','yiwu']},
 {id:'overlay-trade-riven',tab:'overlays',zh:'交易完成、聊天紫卡与洗练对比覆盖层',en:'Trade finished, chat Riven & reroll comparison overlays',keywords:['trade','riven','reroll','zika']},
 {id:'overlay-menu-scale',tab:'overlays',zh:'Warframe 菜单缩放校准',en:'Warframe menu scale calibration',keywords:['menu','scale','ocr','jiaozhun']},
 {id:'notif-delivery',tab:'notifications',zh:'系统通知、声音提示与 Webhook 推送',en:'Desktop notifications, sound chimes & Webhook delivery',keywords:['notification','sound','chime','webhook','discord','tongzhi']},
 {id:'ordis-companion',tab:'ordis',ordisSubTab:'companion',zh:'Ordis 悬浮伴侣、外观形态与待机播报',en:'Ordis floating companion, form & idle broadcasts',keywords:['ordis','avatar','rive','aodisi','size']},
 {id:'ordis-env',tab:'ordis',ordisSubTab:'companion',zh:'Ordis 桌面环境感知（窗口停靠 / 音乐律动 / 看屏 / 剪贴板）',en:'Ordis desktop environment perception (perch / beat / vision / clipboard)',keywords:['ordis','perch','music','beat','vision','screen','clipboard','huanjing']},
 {id:'ordis-foundry-alert',tab:'ordis',ordisSubTab:'alerts',zh:'铸造厂完工播报提醒与交易动态反应',en:'Foundry completion alerts & economy reactions',keywords:['foundry','alert','whitelist','zhucao','economy','platinum']},
 {id:'ordis-ai',tab:'ordis',ordisSubTab:'ai',zh:'Ordis AI 服务商、模型、密钥与联网搜索',en:'Ordis AI provider, model, API key & web search',keywords:['ai','llm','openai','gemini','anthropic','deepseek','ollama','key']},
 {id:'ordis-voice',tab:'ordis',ordisSubTab:'advanced',zh:'Ordis 语音播报（TTS）与语音输入（STT）',en:'Ordis voice TTS & speech-to-text STT',keywords:['voice','tts','stt','whisper','mic','yuyin']},
 {id:'ordis-memory',tab:'ordis',ordisSubTab:'advanced',zh:'Ordis 长期记忆、多语言语义包与追踪目标',en:'Ordis long-term memory, multilingual pack & goals',keywords:['memory','goal','multilingual','embedding','jiyi']},
 {id:'ordis-mcp',tab:'ordis',ordisSubTab:'advanced',zh:'Ordis 动作编排与双向 MCP 服务',en:'Ordis choreography & bidirectional MCP servers',keywords:['mcp','choreography','tool']},
 {id:'themes-catalog',tab:'themes',zh:'主题预设库、实时预览、多色系深浅预设与 22 色槽',en:'Theme presets, live preview, dark/light palettes & 22-slot colors',keywords:['theme','color','light','dark','discord','gruvbox','everforest','crimson','oled','wcag','contrast','preview','preset','zhuti','yulan']},
 {id:'theme-motion',tab:'themes',zh:'主题动效行为（标准/柔和/极速/轻量、倍率、微浮与数字滚动）',en:'Theme motion behavior (Standard/Fluid/Snappy/Reduced, speed, hover lift & rolling digits)',keywords:['motion','animation','spring','speed','lift','rolling','dongxiao','preview']},
 {id:'auto-sync',tab:'premium',zh:'自动同步游戏数据、安全模式与立即同步',en:'Automatically sync game data, safe mode & Sync now',keywords:['sync','collector','auto','game','safe','memory','tongbu','anquan']},
 {id:'account-profiles',tab:'premium',zh:'游戏账户档案切换与管理',en:'Account profiles & scope management',keywords:['account','profile','zhanghu']},
 {id:'data-export-import',tab:'premium',zh:'导出所有数据 / 备份 / 导入库存与紫卡 / 语言包',en:'Export backup / Import inventory, rivens & language packs',keywords:['export','import','backup','csv','json','beifen']},
 {id:'stats-sharing',tab:'premium',zh:'统计数据分享与同步',en:'Statistics sharing',keywords:['share','stats','fenxiang']},
 {id:'world-rewards',tab:'premium',zh:'世界奖励提醒数据源偏好',en:'World reward alert preferences',keywords:['world','reward','shijie']},
];

export function revealAndScrollSettingSection(
 container:HTMLElement|null,
 sectionId:string,
):boolean{
 if(!container)return false;
 const target=container.querySelector<HTMLElement>(`[data-setting-section="${sectionId}"]`);
 if(!target){
  container.scrollTo?.({top:0});
  return false;
 }
 let ancestor:HTMLElement|null=target;
 while(ancestor&&ancestor!==container){
  if(ancestor.tagName==='DETAILS'){
   (ancestor as HTMLDetailsElement).open=true;
  }
  ancestor=ancestor.parentElement;
 }
 target.scrollIntoView({block:'start'});
 return true;
}

export default function Settings({languages,onLanguageChange,onNavigate,onClose,onExport,exportBusy=false,initialTab='general',children}:{onExport?:()=>unknown;exportBusy?:boolean;onClose:()=>void;languages:{id:string;name:string}[];onLanguageChange:(id:string)=>Promise<unknown>;onNavigate:(page:string)=>void;initialTab?:string;children:ReactNode}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const panel=useRef<HTMLElement>(null),bodyRef=useRef<HTMLDivElement>(null),[bounds,setBounds]=useState({left:0,top:48,width:innerWidth,height:innerHeight-48});
 useLayoutEffect(()=>{const before=document.activeElement as HTMLElement|null;const main=document.querySelector<HTMLElement>('.app>main');const root=main?.querySelector<HTMLElement>('.collectionWorldMain,.arbitrationWorkspace,.bountyWorkspace,.statsContent,.marketBoard')??main;const wasInert=root?.inert;if(root)root.inert=true;const place=()=>{if(root){const r=root.getBoundingClientRect();setBounds(visibleBounds(r,{width:innerWidth,height:innerHeight},document.querySelector('.windowContent')?.getBoundingClientRect()));}};place();const observer=new ResizeObserver(place);if(root)observer.observe(root);window.addEventListener('resize',place);document.addEventListener('scroll',place,true);panel.current?.focus();return()=>{observer.disconnect();window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);if(root)root.inert=wasInert??false;before?.focus();};},[]);
 const parseInitialTab=(raw:string):{main:string;sub:OrdisSettingsSubTab}=>{
  if(raw.startsWith('ordis:')){
   const sub=raw.slice(6);
   if(sub==='companion'||sub==='alerts'||sub==='ai'||sub==='advanced')return {main:'ordis',sub};
  }
  return {main:raw,sub:'companion'};
 };
 const initParsed=parseInitialTab(initialTab);
 const [tab,setTab]=useState(initParsed.main),[ordisSubTab,setOrdisSubTab]=useState<OrdisSettingsSubTab>(initParsed.sub),[ordisSubTabSeq,setOrdisSubTabSeq]=useState(0),[searchQuery,setSearchQuery]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[working,setWorking]=useState(false);
 const [syncSafety,setSyncSafety]=useState<{inventorySafeMode:boolean;allowMemoryScanFallback:boolean}>({inventorySafeMode:false,allowMemoryScanFallback:true});
 useEffect(()=>{
  if(!native)return;
  let alive=true;
  void invoke<{inventorySafeMode?:boolean;allowMemoryScanFallback?:boolean}>('inventory_sync_safety_get')
   .then(res=>{if(alive&&res)setSyncSafety({inventorySafeMode:Boolean(res.inventorySafeMode),allowMemoryScanFallback:Boolean(res.allowMemoryScanFallback)});})
   .catch(()=>{});
  return()=>{alive=false;};
 },[]);
 const updateSyncSafety=async(patch:Partial<{inventorySafeMode:boolean;allowMemoryScanFallback:boolean}>)=>{
  const prev=syncSafety;
  const next={...prev,...patch};
  setSyncSafety(next);
  if(!native)return;
  try{
   const saved=await invoke<{inventorySafeMode?:boolean;allowMemoryScanFallback?:boolean}>('inventory_sync_safety_set',{safety:next});
   if(saved)setSyncSafety({inventorySafeMode:Boolean(saved.inventorySafeMode),allowMemoryScanFallback:Boolean(saved.allowMemoryScanFallback)});
  }catch(e){
   setSyncSafety(prev);
   throw e;
  }
 };
 useEffect(()=>{const next=parseInitialTab(initialTab);setTab(next.main);setOrdisSubTab(next.sub);},[initialTab]);
 const [appPreferences,setAppPreferences,preferenceError,preferenceReady,retryAppPreferences]=useAppPreferences();
 const [zoom,setZoom]=useZoom(),{preferences:motionPreferences,setMode:setMotionMode}=useMotionPreferences(),[craftProgressStyle,setCraftProgressStyle]=useFoundryCraftProgress(),[mastery,setMastery]=useMasteryPreferences();
 const motion=useMotion();
 const {reduced}=motion;
 const collector=useCollector();
 const arbitration=useArbitrationRuns(undefined,{enabled:tab==='general'});
 useEscapeHandler(true,()=>{
  if(searchQuery.trim()){
   setSearchQuery('');
   return true;
  }
  onClose();
  return true;
 });
 useFocusTrap(true,panel,{autoFocus:false,restoreFocus:false});
 const tabLabels=useMemo<Record<string,string>>(()=>({
  general:L('通用','General'),
  overlays:L('覆盖层','Overlays'),
  notifications:L('通知','Notifications'),
  ordis:L('Ordis','Ordis'),
  themes:L('主题','Themes'),
  premium:L('数据','Data'),
 }),[en]);
 const searchResults=useMemo(()=>{
  const q=searchQuery.trim().toLowerCase();
  if(!q)return [];
  const terms=q.split(/\s+/).filter(Boolean);
  return SETTINGS_SEARCH_INDEX.filter(item=>{
   const hay=[item.zh,item.en,tabLabels[item.tab]??item.tab,...item.keywords].join(' ').toLowerCase();
   return terms.every(term=>hay.includes(term));
  });
 },[searchQuery,tabLabels]);
 const jumpToSearchResult=(item:SettingsSearchItem)=>{
  setTab(item.tab);
  if(item.ordisSubTab){
   setOrdisSubTab(item.ordisSubTab);
   setOrdisSubTabSeq(seq=>seq+1);
  }
  setSearchQuery('');
  setError('');
  setNotice('');
  requestAnimationFrame(()=>{
   requestAnimationFrame(()=>{
    revealAndScrollSettingSection(bodyRef.current,item.id);
   });
  });
 };
 async function run(action:()=>unknown|Promise<unknown>){setError('');setNotice('');setWorking(true);try{await action();}catch(e){const text=String(e);showErrorToast(text);}finally{setWorking(false);}}
 const row=(label:string,control:ReactNode,hint?:string,sectionId?:string)=><div className="settingRow" data-setting-section={sectionId}><div><span>{label}</span>{hint&&<small>{hint}</small>}</div>{control}</div>;
 const toggle=(label:string,checked:boolean,onChange:()=>unknown,disabled=false,hint?:string,badge?:ReactNode,denylist=false,sectionId?:string)=><label className="settingRow" data-setting-section={sectionId} data-ordis-denylist={denylist?'true':undefined}><div>{badge?<span className="settingRowHeading"><span>{label}</span>{badge}</span>:<span>{label}</span>}{hint&&<small>{hint}</small>}</div><input type="checkbox" role="switch" data-ordis-denylist={denylist?'true':undefined} checked={checked} disabled={disabled||working} onChange={()=>void run(onChange)}/></label>;
 const group=(title:string,body:ReactNode,sectionId?:string)=><section className="settingGroup" data-setting-section={sectionId}><h2>{title}</h2>{body}</section>;
 return createPortal(<m.div className="settingsBackdrop" style={bounds} {...modalBackdropProps(motion)} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><m.section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="settings-title" className="settingsPage" {...modalPanelProps(motion)}><div className="settingsDialogHeader"><h2 id="settings-title">{L('设置','Settings')}</h2><SearchInput className="settingsHeaderSearch" debounceMs={0} value={searchQuery} onChange={setSearchQuery} placeholder={L('搜索所有设置项…','Search all settings…')} ariaLabel={L('搜索设置','Search settings')} clearLabel={L('清空搜索','Clear search')}/><button autoFocus aria-label={L('关闭设置','Close settings')} onClick={onClose}><img src="/reference/ui/close.png" alt=""/></button></div>
  <div className="settingsTabs" role="tablist" aria-label={L('设置分类','Settings categories')}>{(['general','overlays','notifications','ordis','themes','premium'] as const).map(id=><button key={id} id={'settings-tab-'+id} type="button" role="tab" className="motionTabBtn" tabIndex={tab===id?0:-1} onKeyDown={e=>{const ids=['general','overlays','notifications','ordis','themes','premium'];const index=ids.indexOf(id);const next=e.key==='ArrowRight'?ids[(index+1)%ids.length]:e.key==='ArrowLeft'?ids[(index+ids.length-1)%ids.length]:e.key==='Home'?ids[0]:e.key==='End'?ids.at(-1):null;if(next){e.preventDefault();setTab(next);setSearchQuery('');document.getElementById('settings-tab-'+next)?.focus();}}} aria-selected={tab===id} aria-controls={'settings-panel-'+id} onClick={()=>{setTab(id);setSearchQuery('');setError('');setNotice('');}}><span className="motionTabLabel">{tabLabels[id]}</span>{tab===id&&<TabPill layoutId="settings-tab-line" className="motionTabUnderline"/>}</button>)}</div>
  {error&&<p className="settingsError" role="alert">{error}</p>}{notice&&<p className="settingsNotice" role="status">{notice}</p>}
  {searchQuery.trim()?(
   <div className="settingsBody settingsSearchResults" role="region" aria-label={L('设置搜索结果','Settings search results')}>
    {searchResults.length===0?(
     <p className="settingsSearchEmpty">{L('未找到匹配的设置项，请尝试其他关键词','No matching settings found. Try another keyword.')}</p>
    ):(
     <div className="settingsSearchList">
      {searchResults.map(item=>(
       <button key={item.id} type="button" className="settingsSearchResultItem" onClick={()=>jumpToSearchResult(item)}>
        <span className="settingsSearchResultTitle">{en?item.en:item.zh}</span>
        <span className="settingsSearchResultTab">{tabLabels[item.tab]}</span>
       </button>
      ))}
     </div>
    )}
   </div>
  ):(
  <m.div ref={bodyRef} key={tab} className="settingsBody" role="tabpanel" id={'settings-panel-'+tab} aria-labelledby={'settings-tab-'+tab} {...panelSwitchMotionProps(motion)}>
  {tab==='general'&&<>
   {group(L('应用与启动','App & startup'),<>
   {row(L('了解天诺手账','Get to know TennoLedger'),<button onClick={()=>{onClose();replayWelcome();}}>{L('重播欢迎引导','Replay welcome tour')}</button>)}
   <div data-setting-section="close-action">{row(L('关闭窗口行为','When closing window'),<span title={L('选择最小化时，右键已最小化的任务栏图标关闭窗口仍会退出应用','When minimized, closing from the already-minimized taskbar button exits the app.')}><ThemeSelect label={L('关闭窗口行为','When closing window')} disabled={!preferenceReady||working} value={appPreferences.closeAction} options={[['ask',L('每次询问','Ask every time')],['minimize',L('最小化','Minimize')],['close',L('直接关闭','Close app')]]} onChange={v=>{const closeAction=v as CloseAction;void run(()=>setAppPreferences({...appPreferences,closeAction,warnOnClose:closeAction==='ask'}));}}/></span>)}</div>
   <div data-setting-section="secondary-monitor">{toggle(L('启动时移到副屏','Open on secondary monitor'),appPreferences.launchOnSecondary,()=>setAppPreferences({...appPreferences,launchOnSecondary:!appPreferences.launchOnSecondary}),!preferenceReady)}</div>
   <div data-setting-section="arb-auto-live">{toggle(L('仲裁开始时自动打开实时窗口','Open live Arbitration window when a run starts'),arbitration.status.autoOpen,async()=>{await invoke('arbitration_set_auto_live',{enabled:!arbitration.status.autoOpen});arbitration.refresh();},!arbitration.canEdit||arbitration.loading)}</div>
   <div data-setting-section="stats-tab">{toggle(L('显示资产总览','Show Stats page'),appPreferences.statsTabEnabled,()=>setAppPreferences({...appPreferences,statsTabEnabled:!appPreferences.statsTabEnabled}),!preferenceReady)}</div>
   {preferenceError&&<p role="alert" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10}}><span>{preferenceError}</span><button type="button" disabled={working} onClick={()=>void run(()=>retryAppPreferences?.())}>{L('重试','Retry')}</button></p>}
   </>,'welcome')}
   {group(L('显示与动效','Display & motion'),<>
    {row(L('界面缩放','Interface scale'),<ThemeSelect label={L('界面缩放','Interface scale')} value={String(zoom)} options={Array.from({length:9},(_,i)=>70+i*10).map(n=>[String(n),`${n}%`] as const)} onChange={v=>void run(()=>setZoom(Number(v)))}/>)}
    <div className="settingRow" data-setting-section="reduced-motion">
     <div>
      <span className="settingRowHeading">
       <span>{L('动效管理模式','Motion mode')}</span>
       <span className={'motionTierPreview'+(reduced?' is-reduced':'')} data-tier={reduced?'reduced':'full'} aria-live="polite">
        <span className="motionTierPreviewTrack" aria-hidden="true"><span className="motionTierPreviewDot"/></span>
        <AnimatePresence mode="wait" initial={false}>
         <m.span key={reduced?'reduced':motion.profile} className="motionTierPreviewLabel" initial={reduced?{opacity:0}:{opacity:0,y:4}} animate={{opacity:1,y:0}} exit={reduced?{opacity:0}:{opacity:0,y:-4}} transition={reduced?{duration:0.09,ease:'easeOut'}:{duration:0.16,ease:[0.16,1,0.3,1]}}>{reduced?L('轻量淡入','Subtle fades'):`${motion.config.speed.toFixed(2)}× · ${motion.profile}`}</m.span>
        </AnimatePresence>
       </span>
      </span>
      <small>{L('按主题自动切换动效、锁定全局自定义配置，或启用「减少动效」仅保留基础微反馈。','Follow each theme’s motion profile, lock a custom setup globally, or enable Reduce motion for Tier 1 subtle fades only.')}</small>
     </div>
     <ThemeSelect label={L('动效管理模式','Motion mode')} value={motionPreferences.mode} options={[['follow-theme',L('跟随主题预设','Follow theme')],['custom',L('全局锁定自定义','Custom lock')],['reduced',L('减少动效（轻量淡入）','Reduce motion')]]} onChange={v=>void run(()=>setMotionMode(v as MotionAuthorityMode))}/>
    </div>
    {row(L('主题动效工作室','Theme motion studio'),<button type="button" onClick={()=>{setTab('themes');requestAnimationFrame(()=>{requestAnimationFrame(()=>{revealAndScrollSettingSection(bodyRef.current,'theme-motion');});});}}>{L('精调动效与预览','Customize motion')}</button>,L('独立管理弹簧风格、节奏倍率、卡片微浮、数字滚动、毛玻璃光晕与图表动效，支持实时试播。','Tune spring profiles, speed scale, hover lift, rolling digits, ambient blur & chart animations with live preview.'))}
   </>,'zoom')}
   {group(L('库存与精通','Inventory & mastery'),<>
    {toggle(L('铸造厂、库存和遗物默认显示全部物品','Show all items by default in the Foundry, Inventory and Relic tabs'),appPreferences.fullInventoryExperienceEnabled,()=>setAppPreferences({...appPreferences,fullInventoryExperienceEnabled:!appPreferences.fullInventoryExperienceEnabled}),!preferenceReady)}
    <div data-setting-section="craft-progress">{toggle(L('铸造厂正在制造项目显示进度','Show build progress on crafting Foundry cards'),craftProgressStyle!=='off',()=>setCraftProgressStyle(craftProgressStyle==='off'?'bar':'off'),false,L('开启后，铸造厂中正在锻造或待领取的装备将按实时制造进度展示，支持进度条或整卡百分比填充两种样式。','When enabled, actively crafting or claimable Foundry cards visualize real-time build progress as either a progress bar or a full-card percentage fill.'))}</div>
    {craftProgressStyle!=='off'&&row(L('制造进度渲染样式','Build progress display style'),<ThemeSelect label={L('制造进度渲染样式','Build progress display style')} value={craftProgressStyle} options={[['bar',L('进度条','Progress bar')],['card_fill',L('整卡百分比填充','Full-card percentage fill')]]} onChange={v=>setCraftProgressStyle(v as FoundryCraftProgressStyle)}/>)}
    <div data-setting-section="mastery-prefs">{toggle(L('隐藏创始人装备','Hide Founders items'),mastery.hideFounders,()=>setMastery({...mastery,hideFounders:!mastery.hideFounders}))}</div>
    {toggle(L('计入需要 Forma 的等级经验','Include levels requiring Forma'),mastery.includeForma,()=>setMastery({...mastery,includeForma:!mastery.includeForma}))}
    {toggle(L('精通助手启用多重预段位进度条','Show multi-layer projected Mastery Rank bar'),mastery.showProjectedRank,()=>setMastery({...mastery,showProjectedRank:!mastery.showProjectedRank}))}
   </>,'full-inventory')}
   <div data-setting-section="market-prefs"><MarketPreferences/></div>
   {group(L('语言','Language'),row(L('界面语言','Interface language'),<ThemeSelect label={L('界面语言','Interface language')} value={currentLanguagePreference()} disabled={working} options={[['auto',L('跟随 Warframe','Follow Warframe')],...languages.map(l=>[l.id,l.name] as const)]} onChange={v=>void run(()=>onLanguageChange(v))}/>),'language')}
  </>}
  {tab==='overlays'&&<OverlaySettings/>}
  {tab==='notifications'&&<div data-setting-section="notif-delivery" data-ordis-denylist="true"><NotificationPreferences/></div>}
  {tab==='ordis'&&<OrdisReactionSettings initialSubTab={ordisSubTab} subTabSeq={ordisSubTabSeq}/>}
  {tab==='themes'&&<ThemeSettings/>}
  {tab==='premium'&&<>
   {group(L('数据采集与同步','Data collection & sync'),<>
    {toggle(L('自动同步游戏数据','Automatically sync game data'),collector.status.enabled,async()=>{collector.setStatus(await invoke('collector_set_enabled',{enabled:!collector.status.enabled}));},!native||collector.status.code==='preview',L('游玩 Warframe 时自动同步库存、铸造厂队列与段位进度。','Automatically sync inventory, Foundry queue, and Mastery progress while playing Warframe.'))}
    {row(L('账户同步','Account sync'),<button className="motionOrokinSheen" disabled={!native||working||!collector.status.enabled||collector.status.scanCode==='helper-fetching'} onClick={()=>void run(async()=>{if(!await invoke<boolean>('collector_request_refresh'))throw Error(L('请先开启自动同步','Enable automatic sync first'));showSuccessToast(L('已请求同步','Sync requested'));})}>{L('立即同步','Sync now')}</button>)}
    {toggle(L('记录资产统计','Record asset statistics'),appPreferences.recordStats,()=>setAppPreferences({...appPreferences,recordStats:!appPreferences.recordStats}),!preferenceReady)}
    {toggle(L('纯日志 + OCR 安全模式（禁止内存读取）','Pure EE.log + OCR safe mode (no memory read)'),syncSafety.inventorySafeMode,()=>updateSyncSafety({inventorySafeMode:!syncSafety.inventorySafeMode,allowMemoryScanFallback:!syncSafety.inventorySafeMode?false:syncSafety.allowMemoryScanFallback}),!native,L('仅通过官方日志文件与屏幕 OCR 识别，完全禁用对 Warframe 进程内存的读取。','Uses only game logs and screen OCR; completely disables reading Warframe process memory.'),undefined,true)}
    {toggle(L('允许会话失效时回退只读内存扫描','Allow read-only memory-scan fallback'),syncSafety.allowMemoryScanFallback,()=>updateSyncSafety({allowMemoryScanFallback:!syncSafety.allowMemoryScanFallback}),!native||syncSafety.inventorySafeMode,L('默认开启（安全模式下禁用）。当外部采集助手未识别到游戏会话时，以只读方式扫描会话令牌。','Enabled by default outside Safe Mode. Scans session tokens read-only when the helper cannot match a session.'),undefined,true)}
   </>,'auto-sync')}
   <div data-setting-section="account-profiles" data-ordis-denylist="true"><AccountProfiles/></div>
   {group(L('数据导出','Data export'),<div className="settingsPremiumFeature"><div><strong>{L('导出所有数据','Export all my data')}</strong><p className="settingsHint">{L('保存一份已记录的数据到桌面','Save a copy of your recorded data to your desktop')}</p></div><button disabled={!onExport||exportBusy} onClick={()=>void run(async()=>{const result=await onExport?.();if(result!==false&&result!==undefined){const text=L('数据导出已完成','Data export completed');showSuccessToast(text);}})}>{L('导出到桌面','Export to desktop')}</button></div>,'data-export-import')}
   <details className="settingsMaintenance"><summary>{L('高级导入、分享与世界奖励数据源','Advanced import, sharing & world reward sources')}</summary><div className="settingsDataTools" data-ordis-denylist="true"><Suspense fallback={null}>{children}</Suspense></div><div data-setting-section="stats-sharing" data-ordis-denylist="true"><StatsSharing/></div><div data-setting-section="world-rewards"><WorldRewardPreferences/></div></details>
  </>}
  </m.div>
  )}
 </m.section></m.div>,document.body);
}
