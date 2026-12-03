import {marketLoginEvent} from './marketLoginNavigation';
import {OPEN_TRADE_FINISH_EVENT,nextTradeFinishFocus,type TradeFinishFocus} from './marketEvents';
import {startMarketPrices} from './useMarketPrices';
import {installClientDiagnostics,reportClientFault} from './clientDiagnostics';
import {RelicCapture} from './Collector';
import {MarketAutoRuntime} from './MarketPresence';
import {useAppPreferences} from './useAppPreferences';
import {useAppearance} from './useUiPreferences';
import {showInfoToast,showSuccessToast,showWarningToast,showErrorToast} from './appToast';
import type {DetailItem} from './ItemDetails';
import type {PaletteRouteTarget} from './commandPaletteModel';
import WorldRail,{WorldRailSidebar} from './WorldRail';
import {emit,listen} from '@tauri-apps/api/event';
import {StatsShareProvider} from './StatsSharing';
import {RivenMonitorRuntime} from './RivenMonitor';
import {ThemeRuntime} from './useTheme';
import {openInventoryTrade,inventoryTradeTarget,type InventoryTradeTarget} from './inventoryTrade';
import InventoryChanges from './InventoryChanges';
import type {ArbitrationView} from './arbitrationRunModel';
import AccountProvider,{useAccounts} from './AccountProvider';
import EventSidebar from './EventSidebar';
import type {LoadoutDraft} from './assistant/loadoutModel';
import {LOADOUT_OPEN_BUILDER_EVENT} from './assistant/loadoutRuntime';
import type {ShardFocus} from './shardFocus';
import {builtinLanguages,readLanguagePacks,parseLanguagePack,packsKey} from './settingsModel';
import React,{useEffect,useRef,useState,useCallback,useSyncExternalStore} from 'react';
import Navigation from './Navigation';
const AssistantDrawer=React.lazy(()=>import('./AssistantDrawer'));
const TodoHud=React.lazy(()=>import('./TodoHud'));
const OrdisFloatWindow=React.lazy(()=>import('./OrdisFloatWindow'));
const PerfMonitorHud=React.lazy(()=>import('./PerfMonitorHud'));
const CommandPalette=React.lazy(()=>import('./CommandPalette'));
const ItemDetails=React.lazy(()=>import('./ItemDetails'));
const GameOverlay=React.lazy(()=>import('./GameOverlay'));
const Help=React.lazy(()=>import('./Help'));
const WelcomeTour=React.lazy(()=>import('./Help').then(mod=>({default:mod.WelcomeTour})));
const ArbitrationRuns=React.lazy(()=>import('./ArbitrationRuns'));
const ArbitrationLive=React.lazy(()=>import('./ArbitrationRuns').then(mod=>({default:mod.ArbitrationLive})));
const ArbitrationDataTools=React.lazy(()=>import('./ArbitrationDataTools'));
const Arbitrations=React.lazy(()=>import('./Arbitrations'));
const Bounties=React.lazy(()=>import('./Bounties'));
const ModPlanner=React.lazy(()=>import('./ModPlanner'));
const Settings=React.lazy(()=>import('./Settings'));
const Resources=React.lazy(()=>import('./Resources'));
const OrdisCompanion=React.lazy(()=>import('./OrdisCompanion'));
const TradeInbox=React.lazy(()=>import('./TradeInbox'));
const TradeRankings=React.lazy(()=>import('./TradeRankings'));
const AssetHistory=React.lazy(()=>import('./AssetHistory'));
const WorldPanel=React.lazy(()=>import('./WorldPanel'));
const RoutinePanel=React.lazy(()=>import('./RoutinePanel'));
const Market=React.lazy(()=>import('./Market'));
const RivenMarket=React.lazy(()=>import('./RivenMarket'));
const RelicPlanner=React.lazy(()=>import('./RelicPlanner'));
import {isPerfMonitorEnabled,onPerfProfilerRender,subscribePerfMonitor} from './perfMonitor';
import TodoRuntimeHost from './TodoRuntimeHost';
import {ORDIS_OPEN_WITH_PROMPT_EVENT,ORDIS_STATE_SYNC_EVENT,ORDIS_STORAGE_KEY,parseOrdisState,serializeOrdisState,type OrdisOpenPromptDetail,type OrdisStoredState} from './ordisModel';
import type {TodoSummaryCounts} from './useTodos';
import type {AssistantAppPage,AssistantNavigateTarget} from './assistantModel';
import {navigationLabels,type NavigationDetail} from './navigationModel';
import {openTodoHud} from './todoRuntime';
import './brand.css';
import StartupUpdate from './StartupUpdate';
import {useLedger} from './useLedger';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import WorldProvider from './WorldProvider';
import CollectionWorldLayout from './CollectionWorldLayout';
import WindowShell from './WindowShell';
import {AnimatePresence,m} from 'motion/react';
import {MotionProvider,useMotion} from './MotionProvider';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {invoke} from '@tauri-apps/api/core';
import {createRoot} from 'react-dom/client';
import {useTranslation} from 'react-i18next';
import i18n,{i18nReady,changeUiLanguage} from './i18n';
import {save,native} from './api';
import './style.css';
import './foundry-visual.css';
import './workshop.css';
import './strictParity.css';
import Collection from './Collection';
import './collector.css';
import './tradingParity.css';
function OrdisLoadingShell({en}:{en:boolean}){
 return <div className="ordisLoadingShell" role="status" aria-live="polite" aria-busy="true">
  <span className="ordisLoadingSpinner" aria-hidden="true"/>
  <strong>{en?'Connecting to Cephalon Ordis…':'正在连接中枢 Ordis…'}</strong>
  <small>{en?'Preparing assistant workspace and session history':'正在加载助手工作区与会话记录'}</small>
 </div>;
}
class OrdisWorkspaceBoundary extends React.Component<{en:boolean;onReturnBack?:()=>void;children:React.ReactNode},{error:Error|null;retryKey:number}>{
 state:{error:Error|null;retryKey:number}={error:null,retryKey:0};
 static getDerivedStateFromError(error:Error){return {error};}
 componentDidCatch(error:Error){reportClientFault('handled_error',error);}
 render(){
  if(this.state.error){
   const {en,onReturnBack}=this.props;
   return <div className="ordisErrorFallback" role="alert">
    <strong>{en?'Ordis workspace could not be loaded':'Ordis 工作区加载失败'}</strong>
    <p>{this.state.error.message||(en?'An unexpected error occurred while initializing Ordis.':'初始化 Ordis 界面时出现异常。')}</p>
    <div className="ordisErrorActions">
     <button type="button" className="primary" onClick={()=>this.setState(s=>({error:null,retryKey:s.retryKey+1}))}>{en?'Retry':'重试'}</button>
     {onReturnBack&&<button type="button" onClick={onReturnBack}>{en?'Return':'返回上一页'}</button>}
    </div>
   </div>;
  }
  return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
 }
}
function App(){useEffect(startMarketPrices,[]);const perfMonitorEnabled=useSyncExternalStore(subscribePerfMonitor,isPerfMonitorEnabled,isPerfMonitorEnabled);const [appPreferences]=useAppPreferences();const [appearance,setAppearance]=useAppearance();const {reduced}=useMotion();const {scope:accountScope}=useAccounts();const [paletteOpen,setPaletteOpen]=useState(false);const [paletteMounted,setPaletteMounted]=useState(false);const [paletteDetail,setPaletteDetail]=useState<{item:DetailItem;catalog:Map<string,DetailItem>}|null>(null);const [marketRequest,setMarketRequest]=useState<InventoryTradeTarget|null>(null);const [navigationRequest,setNavigationRequest]=useState<NavigationDetail>();const [pendingLoadoutDraft,setPendingLoadoutDraft]=useState<LoadoutDraft|null>(null);const [resourceView,setResourceView]=useState<'inventory'|'plan'|'mining'|'shards'>('plan'),[plannerView,setPlannerView]=useState<'mods'|'endo'|'loadout'>('mods'),[rivenView,setRivenView]=useState<'veiled'|'unveiled'|'finder'|'mine'|'sniper'>('unveiled');const resourceChanged=useCallback((view:'inventory'|'plan'|'mining'|'shards')=>setResourceView(view),[]),plannerChanged=useCallback((view:'mods'|'endo'|'loadout')=>setPlannerView(view),[]),rivenChanged=useCallback((view:'veiled'|'unveiled'|'finder'|'mine'|'sniper')=>setRivenView(view),[]);const [arbitrationView,setArbitrationView]=useState<ArbitrationView>(new URLSearchParams(location.search).get('view')==='history'?'history':'schedule');const [bountyView,setBountyView]=useState<'active'|'subscriptions'>(new URLSearchParams(location.search).get('view')==='subscriptions'?'subscriptions':'active');const [shardFocus,setShardFocus]=useState<ShardFocus>();const openShards=(target:ShardFocus)=>{setShardFocus(target);setNavigationRequest({page:'resources',view:'shards'});setResourceView('shards');setPage('resources');};const collection=useCollectionSnapshot();const {t}=useTranslation();const [analyticsView,setAnalyticsView]=useState<'personal'|'market'>('personal');const [marketView,setMarketView]=useState<'orders'|'contracts'>('orders');const [pendingTradeFinish,setPendingTradeFinish]=useState<TradeFinishFocus|null>(null);const [settingsOpen,setSettingsOpen]=useState(new URLSearchParams(location.search).get('page')==='settings');const [settingsMounted,setSettingsMounted]=useState(new URLSearchParams(location.search).get('page')==='settings');const [settingsTab,setSettingsTab]=useState<string>('general');
useEffect(()=>{if(paletteOpen)setPaletteMounted(true);},[paletteOpen]);
useEffect(()=>{if(settingsOpen)setSettingsMounted(true);},[settingsOpen]);const [assistantMounted,setAssistantMounted]=useState(new URLSearchParams(location.search).get('page')==='ordis'),[assistantQueuedPrompt,setAssistantQueuedPrompt]=useState<{id:number;prompt:string;autoSend?:boolean;images?:OrdisOpenPromptDetail['images'];focusedItem?:OrdisOpenPromptDetail['focusedItem']}|null>(null),[assistantRequestedSession,setAssistantRequestedSession]=useState<{key:number;sessionId:string}|null>(null),[todoSummary,setTodoSummary]=useState<TodoSummaryCounts>({totalCount:0,readyNowCount:0,triggeredNowCount:0,anytimeCount:0,waitingCount:0,completedCount:0}),[assistantActivity,setAssistantActivity]=useState<{busy:boolean;lastCompletedAt:number}>({busy:false,lastCompletedAt:0}),[ordisHidden,setOrdisHidden]=useState<boolean>(()=>{try{return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).hidden;}catch{return false;}});const [page,setCurrentPage]=useState(()=>{const p=new URLSearchParams(location.search).get('page');return ['world','routine','overview','arbitrations','bounties','help','resources','rivens','market','analytics','ordis'].includes(p??'')?p!:'foundry';}),[lastContentPage,setLastContentPage]=useState<string>('foundry'),[busy,setBusy]=useState(false),[languages,setLanguages]=useState(()=>{try{return [...builtinLanguages,...readLanguagePacks(localStorage.getItem(packsKey)).map(({id,name})=>({id,name}))];}catch{return builtinLanguages;}});
const assistantOpen=page==='ordis';
const openSettingsAt=useCallback((tab='general')=>{setSettingsTab(tab);setSettingsOpen(true);},[]);
const openOrdisWorkspace=useCallback((prompt?:string,autoSend=true,sessionId?:string)=>{setSettingsOpen(false);setAssistantMounted(true);setCurrentPage(curr=>{if(curr!=='ordis')setLastContentPage(curr);return 'ordis';});if(sessionId&&sessionId.trim()){setAssistantRequestedSession({key:Date.now()+Math.random(),sessionId:sessionId.trim()});}if(prompt&&prompt.trim()){setAssistantQueuedPrompt({id:Date.now()+Math.random(),prompt:prompt.trim(),autoSend});}},[]);
const toggleAssistant=useCallback(()=>{setSettingsOpen(false);setAssistantMounted(true);setCurrentPage(curr=>{if(curr==='ordis')return lastContentPage||'foundry';setLastContentPage(curr);return 'ordis';});},[lastContentPage]);
const openAssistantFromOrdis=useCallback((tab?:'copilot'|'todo'|'routine',prompt?:string,autoSend=true,sessionId?:string)=>{if(tab==='routine'){setSettingsOpen(false);setCurrentPage('routine');setLastContentPage('routine');return;}if(tab==='todo'){if(native){void openTodoHud().catch(()=>{});}else{setSettingsOpen(false);setCurrentPage('routine');setLastContentPage('routine');}return;}openOrdisWorkspace(prompt,autoSend,sessionId);},[openOrdisWorkspace]);
const showOrdis=useCallback(()=>{setOrdisHidden(false);try{const next={...parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)),hidden:false};localStorage.setItem(ORDIS_STORAGE_KEY,serializeOrdisState(next));}catch{}},[]);
const mainRef=useRef<HTMLElement>(null);
const setPage=useCallback((target:string)=>{
 if(target==='settings'){openSettingsAt('general');return;}
 setSettingsOpen(false);
 if(target==='ordis'){
  setAssistantMounted(true);
  setCurrentPage(curr=>{if(curr!=='ordis')setLastContentPage(curr);return 'ordis';});
 }else{
  setLastContentPage(target);
  setCurrentPage(target);
 }
},[openSettingsAt]);
const handleAssistantNavigate=useCallback((target:AssistantNavigateTarget)=>{
 if(target.view){
  if(target.page==='resources'&&['inventory','plan','mining','shards'].includes(target.view)){const v=target.view as 'inventory'|'plan'|'mining'|'shards';setResourceView(v);setNavigationRequest({page:'resources',view:v});}
  else if(target.page==='planner'&&['mods','endo','loadout'].includes(target.view)){const v=target.view as 'mods'|'endo'|'loadout';setPlannerView(v);setNavigationRequest({page:'planner',view:v});}
  else if(target.page==='rivens'&&['veiled','unveiled','finder','mine','sniper'].includes(target.view)){const v=target.view as 'veiled'|'unveiled'|'finder'|'mine'|'sniper';setRivenView(v);setNavigationRequest({page:'rivens',view:v});}
  else if(target.page==='market'&&['orders','contracts'].includes(target.view)){const v=target.view as 'orders'|'contracts';setMarketView(v);setNavigationRequest({page:'market',view:v});}
  else if(target.page==='analytics'&&['personal','market'].includes(target.view)){const v=target.view as 'personal'|'market';setAnalyticsView(v);setNavigationRequest({page:'analytics',view:v});}
  else if(target.page==='bounties'&&['active','subscriptions'].includes(target.view)){const v=target.view as 'active'|'subscriptions';setBountyView(v);setNavigationRequest({page:'bounties',view:v});}
  else if(target.page==='arbitrations'&&['schedule','history'].includes(target.view)){setArbitrationView(target.view as ArbitrationView);}
 }
 setPage(target.page);
},[setPage]);
useEffect(()=>{if(page==='ordis')setAssistantMounted(true);},[page]);
useEffect(()=>{if(!appPreferences.statsTabEnabled&&page==='overview')setCurrentPage('foundry');},[appPreferences.statsTabEnabled,page]);
useEffect(()=>{if(!native)return;const off=listen<{eventId?:string}>(OPEN_TRADE_FINISH_EVENT,e=>{setMarketView('orders');setNavigationRequest({page:'market',view:'orders'});setPage('market');setPendingTradeFinish(prev=>nextTradeFinishFocus(prev,e.payload));});return()=>{void off.then(f=>f()).catch(()=>{});};},[]);
useEffect(()=>{if(page!=='resources')setShardFocus(undefined);},[page]);
useEffect(()=>{if(page!=='market'||marketView!=='orders')setPendingTradeFinish(null);},[page,marketView]);
useEffect(()=>{const login=()=>{setMarketView('orders');setNavigationRequest({page:'market',view:'orders'});setPage('market');};window.addEventListener(marketLoginEvent,login);return()=>window.removeEventListener(marketLoginEvent,login);},[]);
useEffect(()=>{const market=(e:Event)=>{const target=inventoryTradeTarget((e as CustomEvent).detail);if(target){setMarketRequest(target);setPage('inventory');}};window.addEventListener('myframe-open-market',market);return()=>window.removeEventListener('myframe-open-market',market);},[]);
useEffect(()=>{if(page==='inventory'&&marketRequest){openInventoryTrade(marketRequest);setMarketRequest(null);}},[page,marketRequest]);
useEffect(()=>{setShardFocus(undefined);setMarketRequest(null);setPendingTradeFinish(null);},[accountScope]);
const {data,stats,error:ledgerError,loading:ledgerLoading,refresh:refreshLedger}=useLedger(page,accountScope);
useEffect(()=>{if(mainRef.current)mainRef.current.scrollTop=0;},[page]);
useEffect(()=>{document.documentElement.dataset.assistantOpen=assistantOpen?'true':'false';return()=>{document.documentElement.dataset.assistantOpen='false';};},[assistantOpen]);
useEffect(()=>{const onWorldNoticeOpen=(e:Event)=>{const kind=(e as CustomEvent<{kind?:string}>).detail?.kind;if(kind==='bounty'){setBountyView('active');setNavigationRequest({page:'bounties',view:'active'});setPage('bounties');}else if(kind==='arbitration'){setArbitrationView('schedule');setPage('arbitrations');}else if(kind==='riven-monitor'){setPage('rivens');}else if(kind==='conversation'){setPage('market');}else if(kind==='foundry'){setPage('foundry');}else{setPage('world');}};window.addEventListener('tennoledger-world-notice-open',onWorldNoticeOpen);return()=>window.removeEventListener('tennoledger-world-notice-open',onWorldNoticeOpen);},[]);
useEffect(()=>{document.documentElement.lang=i18n.language;},[i18n.language]);
const handlePaletteNavigate=useCallback((target:PaletteRouteTarget)=>{
 if(target.page==='settings'){openSettingsAt('general');return;}
 if(target.view){
  if(target.page==='resources'&&['inventory','plan','mining','shards'].includes(target.view)){const v=target.view as 'inventory'|'plan'|'mining'|'shards';setResourceView(v);setNavigationRequest({page:'resources',view:v});}
  else if(target.page==='planner'&&['mods','endo','loadout'].includes(target.view)){const v=target.view as 'mods'|'endo'|'loadout';setPlannerView(v);setNavigationRequest({page:'planner',view:v});}
  else if(target.page==='rivens'&&['veiled','unveiled','finder','mine','sniper'].includes(target.view)){const v=target.view as 'veiled'|'unveiled'|'finder'|'mine'|'sniper';setRivenView(v);setNavigationRequest({page:'rivens',view:v});}
  else if(target.page==='market'&&['orders','contracts'].includes(target.view)){const v=target.view as 'orders'|'contracts';setMarketView(v);setNavigationRequest({page:'market',view:v});}
  else if(target.page==='analytics'&&['personal','market'].includes(target.view)){const v=target.view as 'personal'|'market';setAnalyticsView(v);setNavigationRequest({page:'analytics',view:v});}
  else if(target.page==='bounties'&&['active','subscriptions'].includes(target.view)){const v=target.view as 'active'|'subscriptions';setBountyView(v);setNavigationRequest({page:'bounties',view:v});}
  else if(target.page==='arbitrations'&&['schedule','history'].includes(target.view)){setArbitrationView(target.view as ArbitrationView);}
 }
 setPage(target.page);
},[openSettingsAt,setPage]);
const handleToggleReducedMotion=useCallback(()=>{
 const next=!appearance.reducedMotion;
 setAppearance({...appearance,reducedMotion:next});
 showInfoToast(i18n.language.startsWith('en')?(next?'Reduce Motion enabled (subtle fades only)':'Full motion restored'):(next?'已开启「减少动效」（保留轻量淡入反馈）':'已恢复全动效模式'));
},[appearance,setAppearance]);
const handleSyncGame=useCallback(()=>{
 if(!native){showWarningToast(i18n.language.startsWith('en')?'Sync is available in the desktop app':'请在桌面端触发游戏同步');return;}
 void invoke<boolean>('collector_request_refresh').then(ok=>{
  if(ok)showSuccessToast(i18n.language.startsWith('en')?'Game sync requested':'已请求同步游戏数据');
  else showWarningToast(
   i18n.language.startsWith('en')?'Enable automatic sync in Settings first':'请先在设置中启用自动同步',
   undefined,
   undefined,
   {action:{label:i18n.language.startsWith('en')?'Open Settings':'前往设置',onClick:()=>openSettingsAt('general')}},
  );
 }).catch(e=>showErrorToast(String(e)));
},[]);
const handleOpenNotifications=useCallback(()=>{
 window.dispatchEvent(new Event('tennoledger-open-notifications'));
},[]);
const handleOpenArbLive=useCallback(()=>{
 if(!native){showWarningToast(i18n.language.startsWith('en')?'Floating monitor requires desktop app':'置顶实时仲裁小窗仅桌面版可用');return;}
 void invoke('arbitration_open_live').catch(e=>showErrorToast(String(e)));
},[]);
const handleAskPaletteItem=useCallback((item:DetailItem)=>{
 const en=i18n.language.startsWith('en');
 const label=en?(item.name||item.zh):(item.zh||item.name);
 window.dispatchEvent(new CustomEvent(ORDIS_OPEN_WITH_PROMPT_EVENT,{detail:{
  prompt:en?`Analyze ${label}: acquisition, value, and build advice.`:`帮我分析一下「${label}」的获取途径、当前行情与配卡建议。`,
  autoSend:true,
  focusedItem:{id:item.id,name:item.name,zh:item.zh,category:item.category},
 }}));
},[]);
useEffect(()=>{const onKeyDown=(event:KeyboardEvent)=>{if(event.repeat)return;if(!event.altKey&&!event.shiftKey&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setPaletteOpen(v=>!v);return;}if(!event.altKey&&(event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='a'){event.preventDefault();toggleAssistant();return;}};const onOpenPalette=()=>setPaletteOpen(true);window.addEventListener('keydown',onKeyDown);window.addEventListener('tennoledger-open-command-palette',onOpenPalette);return()=>{window.removeEventListener('keydown',onKeyDown);window.removeEventListener('tennoledger-open-command-palette',onOpenPalette);};},[toggleAssistant]);
useEffect(()=>{const onOpenPrompt=(e:Event)=>{const detail=(e as CustomEvent<OrdisOpenPromptDetail>).detail;if(!detail?.prompt&&!detail?.images?.length)return;setSettingsOpen(false);setAssistantMounted(true);setCurrentPage(curr=>{if(curr!=='ordis')setLastContentPage(curr);return 'ordis';});setAssistantQueuedPrompt({id:Date.now()+Math.random(),prompt:detail.prompt,autoSend:detail.autoSend,images:detail.images,focusedItem:detail.focusedItem});};window.addEventListener(ORDIS_OPEN_WITH_PROMPT_EVENT,onOpenPrompt);return()=>window.removeEventListener(ORDIS_OPEN_WITH_PROMPT_EVENT,onOpenPrompt);},[]);
useEffect(()=>{const syncFromStorage=()=>{try{setOrdisHidden(parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).hidden);}catch{}};const onStateSync=(e:Event)=>{const detail=(e as CustomEvent<OrdisStoredState|undefined>).detail;if(detail&&typeof detail.hidden==='boolean'){setOrdisHidden(detail.hidden);return;}syncFromStorage();};const onStorage=(e:StorageEvent)=>{if(e.key===ORDIS_STORAGE_KEY||e.key===null)syncFromStorage();};window.addEventListener(ORDIS_STATE_SYNC_EVENT,onStateSync);window.addEventListener('storage',onStorage);return()=>{window.removeEventListener(ORDIS_STATE_SYNC_EVENT,onStateSync);window.removeEventListener('storage',onStorage);};},[]);
useEffect(()=>{const onOpenLoadout=(e:Event)=>{const draft=(e as CustomEvent<LoadoutDraft>).detail;if(!draft?.equipmentId)return;setPendingLoadoutDraft(draft);setPlannerView('loadout');setNavigationRequest({page:'planner',view:'loadout'});setSettingsOpen(false);setCurrentPage('planner');};window.addEventListener(LOADOUT_OPEN_BUILDER_EVENT,onOpenLoadout);return()=>window.removeEventListener(LOADOUT_OPEN_BUILDER_EVENT,onOpenLoadout);},[]);
useEffect(()=>{if(!native)return;const off=listen<{tab?:'copilot'|'todo'|'routine';page?:string}>('todo-hud-open-main',e=>{if(e.payload?.page==='routine'||e.payload?.tab==='routine'){setSettingsOpen(false);setCurrentPage('routine');setLastContentPage('routine');return;}if(e.payload?.tab==='copilot'||e.payload?.tab==='todo'){openOrdisWorkspace();}});return()=>{void off.then(f=>f()).catch(()=>{});};},[openOrdisWorkspace]);
const ordisFloatReadyRef=useRef(false);
useEffect(()=>{
 if(!native)return;
 if(ordisHidden){
  ordisFloatReadyRef.current=true;
  void invoke('ordis_float_hide').catch(()=>{});
  return;
 }
 if(!ordisFloatReadyRef.current){
  const timer=window.setTimeout(()=>{
   ordisFloatReadyRef.current=true;
   void invoke('ordis_float_show').catch(()=>{});
  },1200);
  return()=>window.clearTimeout(timer);
 }
 void invoke('ordis_float_show').catch(()=>{});
},[ordisHidden]);
useEffect(()=>{if(!native)return;const offFloatState=listen<{hidden?:boolean}>('ordis-float-state',e=>{if(typeof e.payload?.hidden==='boolean')setOrdisHidden(e.payload.hidden);});const offOpenAssistant=listen<{tab?:'copilot'|'todo'|'routine';prompt?:string|null;autoSend?:boolean;sessionId?:string|null}>('ordis-open-assistant',e=>{const t=e.payload?.tab==='todo'?'todo':e.payload?.tab==='routine'?'routine':'copilot';openAssistantFromOrdis(t,typeof e.payload?.prompt==='string'?e.payload.prompt:undefined,e.payload?.autoSend!==false,typeof e.payload?.sessionId==='string'?e.payload.sessionId:undefined);});const offFloatNavigate=listen<AssistantNavigateTarget>('ordis-float-navigate',e=>{if(e.payload&&typeof e.payload.page==='string'){handleAssistantNavigate(e.payload);}});const offFloatOpenMarket=listen<unknown>('ordis-float-open-market',e=>{const target=inventoryTradeTarget(e.payload);if(target){setMarketRequest(target);setPage('inventory');}});const offOpenNotice=listen<{kind?:string}>('ordis-open-notice',e=>{setSettingsOpen(false);window.dispatchEvent(new CustomEvent('tennoledger-world-notice-open',{detail:{kind:e.payload?.kind??''}}));});return()=>{void offFloatState.then(f=>f()).catch(()=>{});void offOpenAssistant.then(f=>f()).catch(()=>{});void offFloatNavigate.then(f=>f()).catch(()=>{});void offFloatOpenMarket.then(f=>f()).catch(()=>{});void offOpenNotice.then(f=>f()).catch(()=>{});};},[openAssistantFromOrdis,handleAssistantNavigate,setPage]);
useEffect(()=>{if(!native)return;const activePage=(page==='ordis'?(lastContentPage||'foundry'):page) as AssistantAppPage;const payload={drawerOpen:assistantOpen,assistantBusy:assistantActivity.busy,lastAssistantCompletedAt:assistantActivity.lastCompletedAt,todoSummary,activePage};const push=()=>void emit('ordis-companion-sync',payload).catch(()=>{});push();const offReq=listen('ordis-companion-request-sync',push);return()=>{void offReq.then(f=>f()).catch(()=>{});};},[assistantOpen,assistantActivity.busy,assistantActivity.lastCompletedAt,todoSummary,page,lastContentPage]);
const download=(value:unknown,name:string)=>{const u=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
async function onExport(){setBusy(true);try{if(native){const path=await invoke<string|null>('export_data',{kind:'backup',expectedScope:accountScope});if(path)showSuccessToast(path,t('export'));return false;}else{download(data,'myframe-backup.json');showSuccessToast('myframe-backup.json',t('export'));return false;}}catch(e){showErrorToast(String(e),t('error'));return false;}finally{setBusy(false);}}
async function exportCsv(kind:'stats-csv'|'trades-csv'){setBusy(true);try{const path=await invoke<string|null>('export_data',{kind,expectedScope:accountScope});if(path)showSuccessToast(path,t('export'));}catch(e){showErrorToast(String(e),t('error'));}finally{setBusy(false);}}
async function onImport(file?:File){if(!file)return;setBusy(true);try{if(file.size>20*1024*1024)throw new Error('20 MiB limit');const d=await save(await file.text(),accountScope);await refreshLedger();showSuccessToast(`${t('records')}: ${d.trades.length+(d.exchanges?.length??0)+d.generalDataPoints.length}`);}catch(e){showErrorToast(String(e),t('error'));}finally{setBusy(false);}}
async function onImportRivens(file?:File){if(!file)return;setBusy(true);try{if(!native)throw Error('请在桌面版导入');if(file.size>10*1024*1024)throw Error('文件超过10MiB');const input=JSON.parse(await file.text()),rivens=Array.isArray(input)?input:input.rivens;if(!Array.isArray(rivens))throw Error('需要紫卡数组或含rivens字段的快照');const base=await invoke<Record<string,unknown>|null>('load_collection')??{schemaVersion:1,capturedAt:new Date().toISOString(),source:'manual',complete:false,masteryRank:null,credits:null,counts:{},ranks:{},favorites:[]};await invoke('import_collection',{expectedScope:accountScope,input:JSON.stringify({...base,rivens})});window.dispatchEvent(new Event('myframe-collection-updated'));showSuccessToast(i18n.language.startsWith('en')?'Rivens imported':'紫卡已导入');}catch(e){showErrorToast(String(e));}finally{setBusy(false);}}
async function changeLanguage(id:string){await changeUiLanguage(id);}
async function onLanguage(file?:File){if(!file)return;try{if(file.size>1024*1024)throw new Error('1 MiB limit');const p=parseLanguagePack(JSON.parse(await file.text()));if(languages.some(x=>x.id.toLowerCase()===p.id.toLowerCase()))throw Error('Language already exists');const packs=readLanguagePacks(localStorage.getItem(packsKey));localStorage.setItem(packsKey,JSON.stringify([...packs,p]));i18n.addResourceBundle(p.id,'translation',p.messages);setLanguages([...languages,{id:p.id,name:p.name}]);await changeLanguage(p.id);showSuccessToast(p.name,i18n.language.startsWith('en')?'Language added':'语言包已导入');}catch(e){showErrorToast(String(e));}}
const pageSuspenseFallback=<div className="motionSkeleton motionSkeletonBanner" role="status" aria-busy="true"/>;
const pageNode=page!=='ordis'&&<m.div key={['foundry','mastery','inventory'].includes(page)?'collection-shell':page} className="motionPageFrame" initial={reduced?false:{opacity:0,y:6}} animate={{opacity:1,y:0}} transition={reduced?{duration:0}:{duration:MOTION_DURATIONS.t2Page,ease:MOTION_EASE.outExpo}}>{page==='world'&&<header><h1>{t(page)}</h1></header>}
{['foundry','mastery','inventory'].includes(page)&&<CollectionWorldLayout foundry={page==='foundry'}><div className="collectionWorldMain"><header className="pageSectionHeading"><h1>{t(page)}</h1></header><Collection page={page} onOpenShards={openShards}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}
<React.Suspense fallback={pageSuspenseFallback}>
{page==='overview'&&<>{ledgerLoading&&<div className="motionSkeleton motionSkeletonBanner" role="status" aria-label={i18n.language.startsWith('en')?'Refreshing ledger…':'正在刷新账目…'}/>}{ledgerError&&<p role="alert">{i18n.language.startsWith('en')?'Could not refresh ledger: ':'账目刷新失败：'}{ledgerError} <button onClick={()=>void refreshLedger()}>{i18n.language.startsWith('en')?'Retry':'重试'}</button></p>}</>}{page==='world'&&<WorldPanel/>}{page==='routine'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RoutinePanel key={accountScope} onNavigate={setPage}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}{page==='arbitrations'&&<div className="arbitrationPageLayout">{arbitrationView==='history'?<ArbitrationRuns key={accountScope} onView={setArbitrationView} onSettings={()=>setPage('settings')}/>:<Arbitrations view={arbitrationView} onView={setArbitrationView} onSettings={()=>setPage('settings')}/>}<EventSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></div>}{page==='bounties'&&<div className="bountyPageLayout"><Bounties view={bountyView} onView={setBountyView} onSettings={()=>setPage('settings')}/><EventSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></div>}
{page==='overview'&&<div className="statsWorkspace"><AssetHistory key={accountScope} points={data.generalDataPoints} trades={data.trades} exchanges={data.exchanges}/><EventSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></div>}
{page==='analytics'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><TradeRankings error={ledgerError} loading={ledgerLoading} onRefresh={()=>void refreshLedger()} key={accountScope} requestedView={analyticsView} onViewChange={setAnalyticsView} trades={data.trades} exchanges={data.exchanges} stats={stats}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}
{page==='help'&&<Help onNavigate={setPage}/>}
{page==='market'&&marketView==='contracts'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RivenMarket key={'contracts:'+accountScope} contractsOnly onOrders={()=>{setMarketView('orders');setNavigationRequest({page:'market',view:'orders'});}}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}{page==='market'&&marketView==='orders'&&<Market focusTradeFinish={pendingTradeFinish} onContracts={()=>{setMarketView('contracts');setNavigationRequest({page:'market',view:'contracts'});}} key={accountScope} rail={<WorldRail view="timers" onNavigate={setPage}/>} fissures={<WorldRail view="fissures" onNavigate={setPage}/>}/>}{page==='rivens'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RivenMarket key={accountScope} requestedView={navigationRequest?.page==='rivens'?navigationRequest:undefined} onViewChange={rivenChanged}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}
{page==='relic'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RelicPlanner key={accountScope}/></div><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}
{page==='planner'&&<ModPlanner key={accountScope} requestedView={navigationRequest?.page==='planner'?navigationRequest:undefined} onViewChange={plannerChanged} initialLoadoutDraft={pendingLoadoutDraft} onConsumeLoadoutDraft={()=>setPendingLoadoutDraft(null)}/>}
{page==='resources'&&<CollectionWorldLayout foundry={false}><Resources key={accountScope} shardFocus={shardFocus} requestedView={navigationRequest?.page==='resources'?navigationRequest:undefined} onViewChange={resourceChanged}/><WorldRailSidebar onNavigate={target=>{if(target==='arbitrations')setArbitrationView('schedule');setPage(target);}}/></CollectionWorldLayout>}
</React.Suspense>
</m.div>;
return <div className="app"><TodoRuntimeHost onSummaryChange={setTodoSummary}/><RivenMonitorRuntime/><MarketAutoRuntime/><React.Suspense fallback={null}><WelcomeTour onNavigate={setPage}/></React.Suspense><InventoryChanges key={"changes:"+accountScope}/>{!native&&<React.Suspense fallback={null}><OrdisCompanion hidden={ordisHidden} onHiddenChange={setOrdisHidden} drawerOpen={assistantOpen} assistantBusy={assistantActivity.busy} lastAssistantCompletedAt={assistantActivity.lastCompletedAt} todoSummary={todoSummary} activePage={(page==='ordis'?(lastContentPage||'foundry'):page) as AssistantAppPage} onNavigate={handleAssistantNavigate} collection={collection} accountScope={accountScope} onOpenAssistant={openAssistantFromOrdis}/></React.Suspense>}<Navigation page={page} activeDetail={page==='analytics'?{page:'analytics',view:analyticsView}:page==='market'?{page:'market',view:marketView}:page==='resources'?{page:'resources',view:resourceView}:page==='planner'?{page:'planner',view:plannerView}:page==='rivens'?{page:'rivens',view:rivenView}:page==='bounties'?{page:'bounties',view:bountyView}:undefined} onNavigateDetail={detail=>{setNavigationRequest({...detail});if(detail.page==='market')setMarketView(detail.view);if(detail.page==='analytics')setAnalyticsView(detail.view);if(detail.page==='bounties')setBountyView(detail.view);}} onNavigate={setPage} arbitrationView={arbitrationView} onArbitrationView={setArbitrationView} assistantOpen={assistantOpen} onToggleAssistant={toggleAssistant} todoTriggeredCount={todoSummary.triggeredNowCount} todoReadyCount={todoSummary.readyNowCount} ordisHidden={ordisHidden} onShowOrdis={showOrdis}/><main ref={mainRef} className={page==='ordis'?'ordisWorkspaceMain':['foundry','mastery','inventory'].includes(page)?'collectionPage'+(page==='mastery'?' masteryPage':''):['resources','planner'].includes(page)?'resourcesPage'+(page==='planner'?' plannerPage':''):page==='relic'?'relicPage':page==='market'?'marketPage tradingPage':page==='analytics'?'analyticsPage tradingPage':page==='rivens'?'rivenWorkspace tradingPage':page==='arbitrations'?'arbitrationsPage':page==='bounties'?'bountiesPage':page==='overview'?'statsPage':page==='world'?'worldPage':page==='routine'?'routinePageMain':''}>
{(assistantMounted||page==='ordis')&&<div className="ordisPageHost" hidden={page!=='ordis'}><OrdisWorkspaceBoundary en={i18n.language.startsWith('en')} onReturnBack={lastContentPage&&lastContentPage!=='ordis'?()=>setPage(lastContentPage):undefined}><React.Suspense fallback={<OrdisLoadingShell en={i18n.language.startsWith('en')}/>}><AssistantDrawer open={page==='ordis'} activePage={(lastContentPage||'foundry') as AssistantAppPage} activeSubView={lastContentPage==='analytics'?analyticsView:lastContentPage==='market'?marketView:lastContentPage==='resources'?resourceView:lastContentPage==='planner'?plannerView:lastContentPage==='rivens'?rivenView:lastContentPage==='bounties'?bountyView:lastContentPage==='arbitrations'?arbitrationView:undefined} focusedItem={assistantQueuedPrompt?.focusedItem??(paletteDetail?{id:paletteDetail.item.id,name:paletteDetail.item.name,zh:paletteDetail.item.zh,category:paletteDetail.item.category}:undefined)} queuedPrompt={assistantQueuedPrompt} requestedSession={assistantRequestedSession} returnPageLabel={lastContentPage&&lastContentPage!=='ordis'?(i18n.language.startsWith('en')?navigationLabels[lastContentPage]?.en:navigationLabels[lastContentPage]?.zh):undefined} onReturnBack={lastContentPage&&lastContentPage!=='ordis'?()=>setPage(lastContentPage):undefined} onOpenSettings={()=>openSettingsAt('ordis')} onConsumeQueuedPrompt={()=>setAssistantQueuedPrompt(null)} onConsumeRequestedSession={()=>setAssistantRequestedSession(null)} onClose={()=>setPage(lastContentPage||'foundry')} onNavigate={handleAssistantNavigate} onActivityChange={setAssistantActivity}/></React.Suspense></OrdisWorkspaceBoundary></div>}
{perfMonitorEnabled?<React.Profiler id={`page:${page}`} onRender={onPerfProfilerRender}>{pageNode}</React.Profiler>:pageNode}
<div hidden={page!=='analytics'}><React.Suspense fallback={null}><TradeInbox key={accountScope}/></React.Suspense></div>
{paletteMounted&&<React.Suspense fallback={null}><CommandPalette open={paletteOpen} statsTabEnabled={appPreferences.statsTabEnabled} reducedMotionEnabled={appearance.reducedMotion} onClose={()=>setPaletteOpen(false)} onNavigate={handlePaletteNavigate} onOpenItem={(item,catalog)=>setPaletteDetail({item,catalog})} onAskItem={handleAskPaletteItem} onToggleAssistant={toggleAssistant} onToggleReducedMotion={handleToggleReducedMotion} onSyncGame={handleSyncGame} onOpenNotifications={handleOpenNotifications} onOpenArbLive={handleOpenArbLive}/></React.Suspense>}
<AnimatePresence>{paletteDetail&&<React.Suspense fallback={null}><ItemDetails key={'palette-detail:'+paletteDetail.item.id} item={paletteDetail.item} items={paletteDetail.catalog} en={i18n.language.startsWith('en')} counts={collection?.counts??{}} complete={Boolean(collection?.complete)} favorites={collection?.favorites??[]} snapshot={collection} canFavorite={false} onFavorite={()=>{}} onOpenRelated={id=>{const related=paletteDetail.catalog.get(id);if(related)setPaletteDetail({item:related,catalog:paletteDetail.catalog});}} onClose={()=>setPaletteDetail(null)}/></React.Suspense>}</AnimatePresence>
{settingsMounted&&<React.Suspense fallback={null}><AnimatePresence>{settingsOpen&&<Settings key="settings-modal" initialTab={settingsTab} onExport={onExport} exportBusy={busy} onClose={()=>setSettingsOpen(false)} languages={languages} onLanguageChange={changeLanguage} onNavigate={setPage}><div className="settingsDataTools"><ArbitrationDataTools key={accountScope}/><RelicCapture/><details className="settingsBackup" open><summary>{i18n.language.startsWith('en')?'Statistics & trades':'统计与交易'}</summary><div className="settingsBackupActions"><button disabled={busy} onClick={()=>void onExport()}>{t('export')}</button><button disabled={!native||busy} onClick={()=>void exportCsv('stats-csv')}>{i18n.language.startsWith('en')?'Statistics CSV':'统计 CSV'}</button><button disabled={!native||busy} onClick={()=>void exportCsv('trades-csv')}>{i18n.language.startsWith('en')?'Trades CSV':'交易 CSV'}</button><label className={'settingsImport settingsFile '+(busy?'disabled':'')}>{t('import')}<input type="file" accept=".json" disabled={busy} onChange={e=>{void onImport(e.target.files?.[0]);e.target.value='';}}/></label></div></details><div className="settingsTransfers"><label className="primary settingsFile">{i18n.language.startsWith('en')?'Import rivens':'导入紫卡'}<input type="file" accept=".json" disabled={busy||!native} onChange={e=>{void onImportRivens(e.target.files?.[0]);e.target.value='';}}/></label><button disabled={!native||busy} onClick={()=>void invoke<string|null>('export_data',{kind:'inventory',expectedScope:accountScope}).then(path=>{if(path)showSuccessToast(path,i18n.language.startsWith('en')?'Inventory exported':'库存已导出');}).catch(e=>showErrorToast(String(e)))}>{i18n.language.startsWith('en')?'Export inventory':'导出库存'}</button><label className="primary settingsFile">{i18n.language.startsWith('en')?'Import inventory snapshot':'导入库存快照'}<input type="file" accept=".json" disabled={busy||!native} onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;setBusy(true);try{if(f.size>20*1024*1024)throw Error('文件过大');await invoke('import_collection',{expectedScope:accountScope,input:await f.text()});window.dispatchEvent(new Event('myframe-collection-updated'));showSuccessToast(i18n.language.startsWith('en')?'Inventory imported':'库存已导入');}catch(err){showErrorToast(String(err));}finally{setBusy(false);}}}/></label></div><p>{t('replace')}</p><p>{t('itemNote')}</p><label className="primary settingsFile">{t('addLanguage')}<input type="file" accept=".json" onChange={e=>{void onLanguage(e.target.files?.[0]);e.target.value='';}}/></label><button onClick={()=>download({generalDataPoints:[],trades:[{id:'example-1',ts:'2026-10-23T00:00:00Z',itemId:'example-item',name:'示例物品 / Example item',side:'sale',quantity:1,platinum:20,partner:'',category:'other'}]},'myframe-trade-example.json')}>{t('sample')}</button></div></Settings>}</AnimatePresence></React.Suspense>}
{perfMonitorEnabled&&<React.Suspense fallback={null}><PerfMonitorHud/></React.Suspense>}
</main></div>;}
installClientDiagnostics();
void i18nReady.then(()=>createRoot(document.getElementById('root')!).render(<React.StrictMode><MotionProvider>{new URLSearchParams(location.search).has('overlay')?<AccountProvider><React.Suspense fallback={null}><GameOverlay/></React.Suspense></AccountProvider>:new URLSearchParams(location.search).get('todoHud')==='1'?<><ThemeRuntime overlay/><AccountProvider><WorldProvider><React.Suspense fallback={null}><TodoHud/></React.Suspense></WorldProvider></AccountProvider></>:new URLSearchParams(location.search).get('ordisFloat')==='1'?<><ThemeRuntime overlay/><AccountProvider><WorldProvider><React.Suspense fallback={null}><OrdisFloatWindow/></React.Suspense></WorldProvider></AccountProvider></>:<WindowShell><StartupUpdate><AccountProvider><WorldProvider>{new URLSearchParams(location.search).get('arbitrationLive')==='1'?<React.Suspense fallback={null}><ArbitrationLive/></React.Suspense>:<StatsShareProvider><App/></StatsShareProvider>}</WorldProvider></AccountProvider></StartupUpdate></WindowShell>}</MotionProvider></React.StrictMode>));


