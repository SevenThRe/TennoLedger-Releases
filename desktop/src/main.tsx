import {marketLoginEvent} from './marketLoginNavigation';
import {OPEN_TRADE_FINISH_EVENT,nextTradeFinishFocus,type TradeFinishFocus} from './marketEvents';
import {marketPrices,startMarketPrices} from './useMarketPrices';
import {installClientDiagnostics,reportClientFault} from './clientDiagnostics';
import {MarketAutoRuntime} from './MarketPresence';
import {MarketAutoRepriceRuntime} from './MarketAutoRepriceRuntime';
import {TradeAutoSettleRuntime} from './TradeAutoSettleRuntime';
import {useAppPreferences} from './useAppPreferences';
import {useMotionPreferences} from './useMotionPreferences';
import {showInfoToast,showSuccessToast,showWarningToast,showErrorToast} from './appToast';
import type {DetailItem} from './ItemDetails';
import type {PaletteRouteTarget} from './commandPaletteModel';
import WorldRail,{WorldRailSidebar} from './WorldRail';
import {emit,listen} from '@tauri-apps/api/event';
import {StatsShareProvider} from './StatsSharing';
import {RivenMonitorRuntime} from './RivenMonitor';
import {ThemeRuntime} from './useTheme';
import {escapeHandlerCount,hasEscapeHandlers,topEscapeTag} from './escapeStack';
import {inventoryTradeEvent,openInventoryTrade,inventoryTradeTarget,type InventoryTradeTarget} from './inventoryTrade';
import InventoryChanges from './InventoryChanges';
import type {ArbitrationView} from './arbitrationRunModel';
import AccountProvider,{useAccounts} from './AccountProvider';
import {snapshotScope} from './accountScopeModel';
import type {LoadoutDraft} from './assistant/loadoutModel';
import type {AssistantActivityPhase,OrdisDirectorMood} from './ordisDirectorModel';
import type {ShardFocus} from './shardFocus';
import {builtinLanguages,readLanguagePacks,parseLanguagePack,packsKey} from './settingsModel';
import React,{useEffect,useRef,useState,useCallback,useSyncExternalStore} from 'react';
import Navigation from './Navigation';
import AppErrorBoundary from './AppErrorBoundary';
import ShortcutsModal from './ShortcutsModal';
const LOADOUT_OPEN_BUILDER_EVENT='tennoledger-open-loadout-builder';
const NATIVE_LOADOUT_OPEN_BUILDER_EVENT='ordis-float-open-loadout';
const APP_OPEN_ITEM_DETAIL_EVENT='tennoledger-open-item-detail';
const RelicCapture=React.lazy(()=>import('./Collector').then(mod=>({default:mod.RelicCapture})));
const EventSidebar=React.lazy(()=>import('./EventSidebar'));
const AgentNativeRuntimeHost=React.lazy(()=>import('./AgentNativeRuntimeHost'));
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
const OrdisUiSpotlight=React.lazy(()=>import('./OrdisUiSpotlight').then(mod=>({default:mod.OrdisUiSpotlight})));
const TradeInbox=React.lazy(()=>import('./TradeInbox'));
const TradeRankings=React.lazy(()=>import('./TradeRankings'));
const AssetHistory=React.lazy(()=>import('./AssetHistory'));
const WorldPanel=React.lazy(()=>import('./WorldPanel'));
const RoutinePanel=React.lazy(()=>import('./RoutinePanel'));
const Market=React.lazy(()=>import('./Market'));
const RivenMarket=React.lazy(()=>import('./RivenMarket'));
const RelicPlanner=React.lazy(()=>import('./RelicPlanner'));
const DucatsKioskHud=React.lazy(()=>import('./DucatsKioskHud'));
import {isPerfMonitorEnabled,onPerfProfilerRender,subscribePerfMonitor} from './perfMonitor';
import TodoRuntimeHost from './TodoRuntimeHost';
import type {AssistantStaticData} from './assistantRuntime';
import {useTodos,type TodoSummaryCounts} from './useTodos';
import {ORDIS_OPEN_WITH_PROMPT_EVENT,ORDIS_STATE_SYNC_EVENT,ORDIS_STORAGE_KEY,parseOrdisState,serializeOrdisState,type OrdisOpenPromptDetail,type OrdisStoredState} from './ordisModel';
import type {LiveUiSelectionSurface} from './desktopEnvironmentModel';
import {publishLiveUiSelection} from './useDesktopEnvironmentPrefs';
import type {AssistantAppPage,AssistantLedgerSnapshot,AssistantNavigateTarget} from './assistantModel';
import {navigationLabels,type NavigationDetail} from './navigationModel';
import {openTodoHud} from './todoRuntime';
import './brand.css';
import StartupUpdate from './StartupUpdate';
import {useLedger} from './useLedger';
import {publishSharedCollectionSnapshot,useCollectionSnapshot,type LiveCollection} from './useCollectionSnapshot';
import WorldProvider,{useWorld} from './WorldProvider';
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
import './theme.css';

class OrdisWorkspaceBoundary extends React.Component<{en:boolean;children:React.ReactNode},{error:Error|null}>{
 constructor(props:{en:boolean;children:React.ReactNode}){super(props);this.state={error:null};}
 static getDerivedStateFromError(error:Error){return {error};}
 componentDidCatch(error:Error){reportClientFault('handled_error',error);}
 render(){
  if(this.state.error){
   return <div className="ordisErrorFallback" role="alert"><strong>{this.props.en?'Ordis workspace encountered a rendering error':'Ordis 工作台渲染异常'}</strong><p>{this.state.error.message}</p><button type="button" onClick={()=>this.setState({error:null})}>{this.props.en?'Retry':'重试'}</button></div>;
  }
  return this.props.children;
 }
}

function OrdisLoadingShell({en}:{en:boolean}){
 return <div className="ordisLoadingShell" role="status" aria-live="polite" aria-busy="true">
  <span className="ordisLoadingSpinner" aria-hidden="true"/>
  <strong>{en?'Connecting to Cephalon Ordis…':'正在连接中枢 Ordis…'}</strong>
  <small>{en?'Preparing assistant workspace and session history':'正在加载助手工作区与会话记录'}</small>
 </div>;
}

function isEditableElement(target:EventTarget|null):boolean{
 if(!(target instanceof HTMLElement))return false;
 if(target.isContentEditable)return true;
 const tag=target.tagName;
 return tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT';
}

const VALID_APP_PAGES=new Set<string>(['foundry','mastery','inventory','relic','resources','rivens','market','analytics','routine','arbitrations','bounties','overview','planner','help','world','ordis']);

type HistoryEntry={page:string;view?:string};

const GO_CHORD_MAP:Readonly<Record<string,PaletteRouteTarget>>={
 f:{page:'foundry'},
 m:{page:'mastery'},
 i:{page:'inventory'},
 r:{page:'relic'},
 s:{page:'resources',view:'plan'},
 t:{page:'market',view:'orders'},
 v:{page:'rivens',view:'unveiled'},
 a:{page:'arbitrations',view:'schedule'},
 b:{page:'bounties',view:'active'},
 d:{page:'routine'},
 p:{page:'planner',view:'mods'},
 o:{page:'ordis'},
 w:{page:'world'},
 h:{page:'help'},
};

function LocalMcpRuntimeHost({accountScope,collection,ledger,en,onNavigate}:{accountScope:string;collection:LiveCollection|null|undefined;ledger:AssistantLedgerSnapshot|null|undefined;en:boolean;onNavigate:(target:AssistantNavigateTarget)=>void}){
 const {status:worldStatus}=useWorld();
 const {todos}=useTodos();
 const latestRef=useRef({accountScope,collection,worldStatus,ledger,todos,en,onNavigate});
 latestRef.current={accountScope,collection,worldStatus,ledger,todos,en,onNavigate};
 const staticRef=useRef<AssistantStaticData|null>(null);
 useEffect(()=>{
  if(!native)return;
  let disposed=false;
  let syncGen=0;
  let detach:(()=>void)|undefined;
  let detachCustomTools:(()=>void)|undefined;
  void Promise.all([
   import('./assistant/capabilities/index'),
   import('./assistant/mcpRuntime'),
   import('./assistant/agentNative/contractsModel'),
   import('./assistant/agentNative/agentNativeBridgeRuntime'),
  ]).then(([{DEFAULT_CAPABILITY_REGISTRY},{executeLocalMcpReadOnlyTool,installLocalMcpFrontendToolBridge,syncLocalMcpManifest},{ORDIS_AGENT_NATIVE_EVENTS},{augmentRegistryWithVerifiedCustomTools,createTurnSandboxExecutor}])=>{
   if(disposed)return;
   const resolveLiveContext=async()=>{
    const {buildLiveAssistantContext,createTauriAssistantHooks,loadAssistantStaticData}=await import('./assistantRuntime');
    const staticData=staticRef.current??(await loadAssistantStaticData().catch(()=>null));
    if(!staticData)return null;
    staticRef.current=staticData;
    const cur=latestRef.current;
    const lang:'en'|'zh'=cur.en?'en':'zh';
    const liveMarketRows=marketPrices.getSnapshot().snapshot?.rows??null;
    const assistantCtx=buildLiveAssistantContext(staticData,cur.collection??null,cur.worldStatus??null,lang,liveMarketRows,cur.todos,cur.ledger);
    const hooks=createTauriAssistantHooks({accountScope:cur.accountScope,onNavigate:cur.onNavigate});
    return {assistantCtx,hooks,lang,en:cur.en,accountScope:cur.accountScope};
   };
   const sandboxExecutor:import('./assistant/agentNative/toolForgeModel').SandboxExecutorFn=async(params)=>{
    const live=params.assistantCtx?null:await resolveLiveContext();
    const ctx=params.assistantCtx??live?.assistantCtx;
    if(!ctx){
     return {
      ok:false,
      error:{name:'ContextUnavailableError',message:'Assistant live context unavailable'},
      trace:{executedCode:params.code,cpuDurationMs:0,totalDurationMs:0,datasetsRead:[],domainHelpersUsed:[],rpcCalls:[],logs:[],emittedWidgets:[],stagedActions:[]},
     };
    }
    const hooks=live?.hooks??(await import('./assistantRuntime')).createTauriAssistantHooks({accountScope:latestRef.current.accountScope,onNavigate:latestRef.current.onNavigate});
    return createTurnSandboxExecutor(ctx,hooks)(params);
   };
   const refreshRegistryAndBridge=async()=>{
    const gen=++syncGen;
    const activeRegistry=await augmentRegistryWithVerifiedCustomTools({
     baseRegistry:DEFAULT_CAPABILITY_REGISTRY,
     accountScope:latestRef.current.accountScope,
     sandboxExecutor,
    }).catch(()=>DEFAULT_CAPABILITY_REGISTRY);
    if(disposed||gen!==syncGen)return;
    detach?.();
    detach=installLocalMcpFrontendToolBridge(
     (toolName,args)=>executeLocalMcpReadOnlyTool({
      toolName,
      args,
      registry:activeRegistry,
      resolveContext:resolveLiveContext,
     }),
     {registry:activeRegistry},
    );
    await syncLocalMcpManifest(activeRegistry).catch(()=>{});
   };
   void refreshRegistryAndBridge();
   const eventName=ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated;
   const onCustomToolsUpdated=()=>{void refreshRegistryAndBridge();};
   window.addEventListener(eventName,onCustomToolsUpdated);
   let unlistenCustomTools:(()=>void)|null=null;
   void listen(eventName,onCustomToolsUpdated).then(fn=>{
    if(disposed)fn();
    else unlistenCustomTools=fn;
   }).catch(()=>{});
   detachCustomTools=()=>{
    window.removeEventListener(eventName,onCustomToolsUpdated);
    if(unlistenCustomTools){unlistenCustomTools();unlistenCustomTools=null;}
   };
  }).catch(()=>{});
  return()=>{
   disposed=true;
   syncGen++;
   detachCustomTools?.();
   detach?.();
  };
 },[accountScope]);
 return null;
}

function App(){
 useEffect(startMarketPrices,[]);
 const perfMonitorEnabled=useSyncExternalStore(subscribePerfMonitor,isPerfMonitorEnabled,isPerfMonitorEnabled);
 const [appPreferences]=useAppPreferences();
 const {preferences:motionPreferences,setMode:setMotionMode}=useMotionPreferences();
 const motion=useMotion();
 const {reduced,config:motionConfig,durations:motionDurations}=motion;
 const {scope:accountScope}=useAccounts();
 const [paletteOpen,setPaletteOpen]=useState(false);
 const [paletteMounted,setPaletteMounted]=useState(false);
 const [shortcutsOpen,setShortcutsOpen]=useState(false);
 const [paletteDetail,setPaletteDetail]=useState<{item:DetailItem;catalog:Map<string,DetailItem>}|null>(null);
 const [paletteFavBusy,setPaletteFavBusy]=useState(false);
 const [marketRequest,setMarketRequest]=useState<InventoryTradeTarget|null>(null);
 const [navigationRequest,setNavigationRequest]=useState<NavigationDetail>();
 const [pendingLoadoutDraft,setPendingLoadoutDraft]=useState<LoadoutDraft|null>(null);
 const [resourceView,setResourceView]=useState<'inventory'|'plan'|'mining'|'shards'>('plan'),[plannerView,setPlannerView]=useState<'mods'|'endo'|'loadout'|'farm-routes'>('mods'),[rivenView,setRivenView]=useState<'veiled'|'unveiled'|'finder'|'mine'|'sniper'>('unveiled');
 const clearNavigationRequest=useCallback((targetPage:NavigationDetail['page'])=>{setNavigationRequest(prev=>prev?.page===targetPage?undefined:prev);},[]);
 const resourceChanged=useCallback((view:'inventory'|'plan'|'mining'|'shards')=>{setResourceView(view);clearNavigationRequest('resources');},[clearNavigationRequest]),plannerChanged=useCallback((view:'mods'|'endo'|'loadout'|'farm-routes')=>{setPlannerView(view);clearNavigationRequest('planner');},[clearNavigationRequest]),rivenChanged=useCallback((view:'veiled'|'unveiled'|'finder'|'mine'|'sniper')=>{setRivenView(view);clearNavigationRequest('rivens');},[clearNavigationRequest]);
 const [arbitrationView,setArbitrationView]=useState<ArbitrationView>(new URLSearchParams(location.search).get('view')==='history'?'history':'schedule');
 const [bountyView,setBountyView]=useState<'active'|'subscriptions'>(new URLSearchParams(location.search).get('view')==='subscriptions'?'subscriptions':'active');
 const [shardFocus,setShardFocus]=useState<ShardFocus>();
 const collection=useCollectionSnapshot();
 const {t}=useTranslation();
 const en=i18n.language.startsWith('en');
 const L=(zh:string,english:string)=>en?english:zh;
 const [analyticsView,setAnalyticsView]=useState<'personal'|'market'>('personal');
 const [marketView,setMarketView]=useState<'orders'|'contracts'>('orders');
 const [pendingTradeFinish,setPendingTradeFinish]=useState<TradeFinishFocus|null>(null);
 const [settingsOpen,setSettingsOpen]=useState(new URLSearchParams(location.search).get('page')==='settings');
 const [settingsMounted,setSettingsMounted]=useState(new URLSearchParams(location.search).get('page')==='settings');
 const [settingsTab,setSettingsTab]=useState<string>('general');
 useEffect(()=>{if(paletteOpen)setPaletteMounted(true);},[paletteOpen]);
 useEffect(()=>{if(settingsOpen)setSettingsMounted(true);},[settingsOpen]);
 const [assistantMounted,setAssistantMounted]=useState(new URLSearchParams(location.search).get('page')==='ordis'),[assistantQueuedPrompt,setAssistantQueuedPrompt]=useState<{id:number;prompt:string;autoSend?:boolean;images?:OrdisOpenPromptDetail['images'];focusedItem?:OrdisOpenPromptDetail['focusedItem']}|null>(null),[assistantRequestedSession,setAssistantRequestedSession]=useState<{key:number;sessionId:string}|null>(null),[todoSummary,setTodoSummary]=useState<TodoSummaryCounts>({totalCount:0,readyNowCount:0,triggeredNowCount:0,anytimeCount:0,waitingCount:0,completedCount:0}),[assistantActivity,setAssistantActivity]=useState<{busy:boolean;phase:AssistantActivityPhase;mood:OrdisDirectorMood|null;lastCompletedAt:number}>({busy:false,phase:'idle',mood:null,lastCompletedAt:0}),[ordisHidden,setOrdisHidden]=useState<boolean>(()=>{try{return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).hidden;}catch{return false;}});
 const [page,setCurrentPage]=useState(()=>{const p=new URLSearchParams(location.search).get('page');return p&&VALID_APP_PAGES.has(p)?p:'foundry';}),[lastContentPage,setLastContentPage]=useState<string>('foundry'),[busy,setBusy]=useState(false),[languages,setLanguages]=useState(()=>{try{return [...builtinLanguages,...readLanguagePacks(localStorage.getItem(packsKey)).map(({id,name})=>({id,name}))];}catch{return builtinLanguages;}});

 const pageRef=useRef(page);
 pageRef.current=page;
 const lastContentPageRef=useRef(lastContentPage);
 lastContentPageRef.current=lastContentPage;
 const viewsRef=useRef({resourceView,plannerView,rivenView,marketView,analyticsView,bountyView,arbitrationView});
 viewsRef.current={resourceView,plannerView,rivenView,marketView,analyticsView,bountyView,arbitrationView};
 const resolveEffectiveView=(targetPage:string,explicitView?:string):string|undefined=>{
  if(explicitView)return explicitView;
  const v=viewsRef.current;
  if(targetPage==='resources')return v.resourceView;
  if(targetPage==='planner')return v.plannerView;
  if(targetPage==='rivens')return v.rivenView;
  if(targetPage==='market')return v.marketView;
  if(targetPage==='analytics')return v.analyticsView;
  if(targetPage==='bounties')return v.bountyView;
  if(targetPage==='arbitrations')return v.arbitrationView;
  return undefined;
 };

 const historyRef=useRef<HistoryEntry[]>([(()=>{const v=resolveEffectiveView(page);return v?{page,view:v}:{page};})()]);
 const historyIndexRef=useRef(0);
 const navigatingHistoryRef=useRef(false);
 const chordTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const chordActiveRef=useRef(false);

 const assistantOpen=page==='ordis';
 const assistantFocusedItem=assistantQueuedPrompt?.focusedItem??(paletteDetail?{id:paletteDetail.item.id,name:paletteDetail.item.name,zh:paletteDetail.item.zh,category:paletteDetail.item.category}:undefined);
 useEffect(()=>{
  if(!assistantFocusedItem){publishLiveUiSelection(null);return;}
  const activeSurfacePage=page==='ordis'?(lastContentPage||'foundry'):page;
  const surface:LiveUiSelectionSurface=activeSurfacePage==='rivens'?'riven':activeSurfacePage==='planner'?'loadout':activeSurfacePage==='relic'?'relic':activeSurfacePage==='foundry'?'foundry':activeSurfacePage==='market'?'market':activeSurfacePage==='analytics'?'trade':'item';
  const title=assistantFocusedItem.zh?`${assistantFocusedItem.zh} / ${assistantFocusedItem.name}`:assistantFocusedItem.name;
  publishLiveUiSelection({surface,title,subtitle:assistantFocusedItem.category,itemId:assistantFocusedItem.id,updatedAtMs:Date.now()});
 },[assistantFocusedItem?.id,assistantFocusedItem?.name,assistantFocusedItem?.zh,assistantFocusedItem?.category,page,lastContentPage]);
 const openSettingsAt=useCallback((tab='general')=>{setPaletteOpen(false);setShortcutsOpen(false);setSettingsTab(tab);setSettingsOpen(true);},[]);

 const pushHistoryEntry=useCallback((entry:HistoryEntry)=>{
  if(navigatingHistoryRef.current)return;
  const list=historyRef.current;
  const current=list[historyIndexRef.current];
  if(current&&current.page===entry.page&&current.view===entry.view)return;
  const trimmed=list.slice(0,historyIndexRef.current+1);
  trimmed.push(entry);
  if(trimmed.length>50)trimmed.shift();
  historyRef.current=trimmed;
  historyIndexRef.current=trimmed.length-1;
 },[]);

 const showOrdis=useCallback(()=>{setOrdisHidden(false);try{const next={...parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)),hidden:false};localStorage.setItem(ORDIS_STORAGE_KEY,serializeOrdisState(next));}catch{}},[]);
 const mainRef=useRef<HTMLElement>(null);
 const navigateTo=useCallback((target:PaletteRouteTarget)=>{
  if(target.page==='settings'){
   const tab=['general','overlays','notifications','ordis','themes','premium'].includes(target.view??'')?target.view!:'general';
   openSettingsAt(tab);
   return;
  }
  const nextPage=VALID_APP_PAGES.has(target.page)?target.page:'foundry';
  let resolvedView:string|undefined=target.view;
  if(target.view){
   if(nextPage==='resources'&&['inventory','plan','mining','shards'].includes(target.view)){const v=target.view as 'inventory'|'plan'|'mining'|'shards';setResourceView(v);setNavigationRequest({page:'resources',view:v});resolvedView=v;}
   else if(nextPage==='planner'&&['mods','endo','loadout','farm-routes'].includes(target.view)){const v=target.view as 'mods'|'endo'|'loadout'|'farm-routes';setPlannerView(v);setNavigationRequest({page:'planner',view:v});resolvedView=v;}
   else if(nextPage==='rivens'&&['veiled','unveiled','finder','mine','sniper'].includes(target.view)){const v=target.view as 'veiled'|'unveiled'|'finder'|'mine'|'sniper';setRivenView(v);setNavigationRequest({page:'rivens',view:v});resolvedView=v;}
   else if(nextPage==='market'&&['orders','contracts'].includes(target.view)){const v=target.view as 'orders'|'contracts';setMarketView(v);setNavigationRequest({page:'market',view:v});resolvedView=v;}
   else if(nextPage==='analytics'&&['personal','market'].includes(target.view)){const v=target.view as 'personal'|'market';setAnalyticsView(v);setNavigationRequest({page:'analytics',view:v});resolvedView=v;}
   else if(nextPage==='bounties'&&['active','subscriptions'].includes(target.view)){const v=target.view as 'active'|'subscriptions';setBountyView(v);setNavigationRequest({page:'bounties',view:v});resolvedView=v;}
   else if(nextPage==='arbitrations'&&['schedule','history','preferences'].includes(target.view)){setArbitrationView(target.view as ArbitrationView);setNavigationRequest(undefined);resolvedView=target.view;}
   else{setNavigationRequest(undefined);resolvedView=undefined;}
  }else{
   setNavigationRequest(undefined);
  }
  const effectiveView=resolveEffectiveView(nextPage,resolvedView);
  setSettingsOpen(false);
  pushHistoryEntry(effectiveView?{page:nextPage,view:effectiveView}:{page:nextPage});
  if(nextPage==='ordis'){
   setAssistantMounted(true);
   if(pageRef.current!=='ordis')setLastContentPage(pageRef.current);
   setCurrentPage('ordis');
  }else{
   setLastContentPage(nextPage);
   setCurrentPage(nextPage);
  }
 },[openSettingsAt,pushHistoryEntry]);

 const openOrdisWorkspace=useCallback((prompt?:string,autoSend=true,sessionId?:string)=>{
  navigateTo({page:'ordis'});
  if(sessionId&&sessionId.trim()){setAssistantRequestedSession({key:Date.now()+Math.random(),sessionId:sessionId.trim()});}
  if(prompt&&prompt.trim()){setAssistantQueuedPrompt({id:Date.now()+Math.random(),prompt:prompt.trim(),autoSend});}
 },[navigateTo]);
 const toggleAssistant=useCallback(()=>{
  if(pageRef.current==='ordis'){
   const next=lastContentPageRef.current||'foundry';
   const view=resolveEffectiveView(next);
   navigateTo(view?{page:next,view}:{page:next});
   return;
  }
  navigateTo({page:'ordis'});
 },[navigateTo]);
 const openAssistantFromOrdis=useCallback((tab?:'copilot'|'todo'|'routine'|'settings',prompt?:string,autoSend=true,sessionId?:string)=>{if(tab==='settings'){openSettingsAt('ordis');return;}if(tab==='routine'){navigateTo({page:'routine'});return;}if(tab==='todo'){if(native){void openTodoHud().catch(()=>{});}else{navigateTo({page:'routine'});}return;}openOrdisWorkspace(prompt,autoSend,sessionId);},[navigateTo,openOrdisWorkspace,openSettingsAt]);
 const handleRailNavigate=useCallback((target:string)=>{navigateTo(target==='arbitrations'?{page:'arbitrations',view:'schedule'}:{page:target});},[navigateTo]);

 const setPage=useCallback((target:string)=>{
  navigateTo({page:target});
 },[navigateTo]);

 const openShards=(target:ShardFocus)=>{setShardFocus(target);navigateTo({page:'resources',view:'shards'});};

 const applyRouteTarget=navigateTo;

 const navigateHistory=useCallback((delta:-1|1)=>{
  const nextIndex=historyIndexRef.current+delta;
  if(nextIndex<0||nextIndex>=historyRef.current.length)return;
  historyIndexRef.current=nextIndex;
  const entry=historyRef.current[nextIndex];
  navigatingHistoryRef.current=true;
  try{
   navigateTo(entry);
  }finally{
   navigatingHistoryRef.current=false;
  }
 },[navigateTo]);

 const handleAssistantNavigate=useCallback((target:AssistantNavigateTarget)=>{
  navigateTo(target);
 },[navigateTo]);

 useEffect(()=>{if(page==='ordis')setAssistantMounted(true);},[page]);
 useEffect(()=>{if(!appPreferences.statsTabEnabled&&page==='overview')navigateTo({page:'foundry'});},[appPreferences.statsTabEnabled,page,navigateTo]);
 useEffect(()=>{if(!native)return;const off=listen<{eventId?:string}>(OPEN_TRADE_FINISH_EVENT,e=>{navigateTo({page:'market',view:'orders'});setPendingTradeFinish(prev=>nextTradeFinishFocus(prev,e.payload));});return()=>{void off.then(f=>f()).catch(()=>{});};},[navigateTo]);
 useEffect(()=>{if(page!=='resources')setShardFocus(undefined);},[page]);
 useEffect(()=>{if(page!=='market'||marketView!=='orders')setPendingTradeFinish(null);},[page,marketView]);
 useEffect(()=>{const login=()=>{navigateTo({page:'market',view:'orders'});};window.addEventListener(marketLoginEvent,login);return()=>window.removeEventListener(marketLoginEvent,login);},[navigateTo]);
 useEffect(()=>{const market=(e:Event)=>{const target=inventoryTradeTarget((e as CustomEvent).detail);if(target){setMarketRequest(target);setPage('inventory');}};window.addEventListener('myframe-open-market',market);return()=>window.removeEventListener('myframe-open-market',market);},[setPage]);
 useEffect(()=>{
  const onTradeFallback=(e:Event)=>{
   const target=inventoryTradeTarget((e as CustomEvent).detail);
   if(!target)return;
   void Promise.resolve().then(()=>{
    if(!e.defaultPrevented){
     try{localStorage.setItem('tennoledger.ui.worldRailCollapsed.v1','false');}catch{}
     setPage('inventory');
    }
   });
  };
  window.addEventListener(inventoryTradeEvent,onTradeFallback);
  return()=>window.removeEventListener(inventoryTradeEvent,onTradeFallback);
 },[setPage]);
 useEffect(()=>{if(page==='inventory'&&marketRequest){openInventoryTrade(marketRequest);setMarketRequest(null);}},[page,marketRequest]);
 useEffect(()=>{setShardFocus(undefined);setMarketRequest(null);setPendingTradeFinish(null);},[accountScope]);
 const {data,stats,error:ledgerError,loading:ledgerLoading,refresh:refreshLedger}=useLedger(page,accountScope);
 useEffect(()=>{if(mainRef.current)mainRef.current.scrollTop=0;},[page]);
 useEffect(()=>{document.documentElement.dataset.assistantOpen=assistantOpen?'true':'false';return()=>{document.documentElement.dataset.assistantOpen='false';};},[assistantOpen]);
 useEffect(()=>{const onWorldNoticeOpen=(e:Event)=>{const kind=(e as CustomEvent<{kind?:string}>).detail?.kind;if(kind==='bounty'){navigateTo({page:'bounties',view:'active'});}else if(kind==='arbitration'){navigateTo({page:'arbitrations',view:'schedule'});}else if(kind==='riven-monitor'){setPage('rivens');}else if(kind==='conversation'||kind==='wfm-message'){setPage('market');}else if(kind==='foundry'){setPage('foundry');}else{setPage('world');}};window.addEventListener('tennoledger-world-notice-open',onWorldNoticeOpen);return()=>window.removeEventListener('tennoledger-world-notice-open',onWorldNoticeOpen);},[navigateTo,setPage]);
 useEffect(()=>{document.documentElement.lang=i18n.language;},[i18n.language]);
 useEffect(()=>{
  let cachedCatalog:DetailItem[]|null=null;
  const resolveAndOpen=(catalog:DetailItem[],id:string,query:string):boolean=>{
   if(!catalog.length)return false;
   const matched=
    (id?catalog.find(it=>it.id===id):undefined)
    ??(id?catalog.find(it=>it.name.trim().toLowerCase()===id.toLowerCase()||it.zh.trim().toLowerCase()===id.toLowerCase()):undefined)
    ??(query?catalog.find(it=>it.name.trim().toLowerCase()===query||it.zh.trim().toLowerCase()===query):undefined)
    ??(query?catalog.find(it=>it.name.toLowerCase().includes(query)||it.zh.toLowerCase().includes(query)):undefined);
   if(!matched)return false;
   setPaletteDetail({item:matched,catalog:new Map(catalog.map(it=>[it.id,it]))});
   return true;
  };
  const openDetail=(payload?:{itemId?:string;query?:string;page?:string}):boolean=>{
   const id=typeof payload?.itemId==='string'?payload.itemId.trim():'';
   const query=typeof payload?.query==='string'?payload.query.trim().toLowerCase():'';
   if(!id&&!query)return false;
   const targetPage=typeof payload?.page==='string'&&payload.page.trim()?payload.page.trim():'';
   if(cachedCatalog){
    const opened=resolveAndOpen(cachedCatalog,id,query);
    if(opened&&targetPage)applyRouteTarget({page:targetPage as AssistantAppPage});
    return opened;
   }
   void fetch('/catalog.json').then(r=>r.ok?r.json():null).then((raw:unknown)=>{
    const catalog:DetailItem[]=Array.isArray(raw)?raw:Array.isArray((raw as {items?:DetailItem[]})?.items)?(raw as {items:DetailItem[]}).items:[];
    if(!catalog.length)return;
    cachedCatalog=catalog;
    if(resolveAndOpen(catalog,id,query)&&targetPage)applyRouteTarget({page:targetPage as AssistantAppPage});
   }).catch(()=>{});
   return Boolean(id||query);
  };
  const onWindowOpenDetail=(e:Event)=>{
   const detail=(e as CustomEvent<{itemId?:string;query?:string;page?:string}>).detail;
   if(openDetail(detail))e.preventDefault();
  };
  window.addEventListener(APP_OPEN_ITEM_DETAIL_EVENT,onWindowOpenDetail);
  const offDetail=native?listen<{itemId?:string;query?:string;page?:string}>(APP_OPEN_ITEM_DETAIL_EVENT,e=>{
   if(openDetail(e.payload)){
    void invoke('app_focus_main_window').catch(()=>{});
   }
  }):null;
  return()=>{
   window.removeEventListener(APP_OPEN_ITEM_DETAIL_EVENT,onWindowOpenDetail);
   if(offDetail)void offDetail.then(f=>f()).catch(()=>{});
  };
 },[applyRouteTarget]);

 const handlePaletteNavigate=useCallback((target:PaletteRouteTarget)=>{
  applyRouteTarget(target);
 },[applyRouteTarget]);

 const handleToggleReducedMotion=useCallback(()=>{
  const nextReduced=motionPreferences.mode!=='reduced';
  setMotionMode(nextReduced?'reduced':'follow-theme');
  showInfoToast(i18n.language.startsWith('en')?(nextReduced?'Reduce Motion enabled (subtle fades only)':'Theme motion restored'):(nextReduced?'已开启「减少动效」（保留轻量淡入反馈）':'已恢复跟随主题动效'));
 },[motionPreferences.mode,setMotionMode]);

 const handleSyncGame=useCallback(()=>{
  if(!native){showWarningToast(i18n.language.startsWith('en')?'Sync is available in the desktop app':'请在桌面端触发游戏同步');return;}
  void invoke<boolean>('collector_request_refresh').then(ok=>{
   if(ok)showSuccessToast(i18n.language.startsWith('en')?'Game sync requested':'已请求同步游戏数据');
   else showWarningToast(
    i18n.language.startsWith('en')?'Enable automatic sync in Settings first':'请先在设置中启用自动同步',
    undefined,
    undefined,
    {action:{label:i18n.language.startsWith('en')?'Open Settings':'前往设置',onClick:()=>openSettingsAt('premium')}},
   );
  }).catch(e=>showErrorToast(String(e)));
 },[openSettingsAt]);

 const handleOpenNotifications=useCallback(()=>{
  window.dispatchEvent(new Event('tennoledger-open-notifications'));
 },[]);
 const handleOpenArbLive=useCallback(()=>{
  if(!native){showWarningToast(i18n.language.startsWith('en')?'Floating monitor requires desktop app':'置顶实时仲裁小窗仅桌面版可用');return;}
  void invoke('arbitration_open_live').catch(e=>showErrorToast(String(e)));
 },[]);
 const handleToggleNavRail=useCallback(()=>{
  window.dispatchEvent(new Event('tennoledger-nav-rail-toggle'));
 },[]);
 const handleToggleWorldRail=useCallback(()=>{
  window.dispatchEvent(new Event('tennoledger-world-rail-toggle'));
 },[]);

 const handlePaletteFavorite=useCallback(async(id:string)=>{
  if(!native||!collection||paletteFavBusy)return;
  const enabling=!(collection.favorites?.includes(id)??false);
  setPaletteFavBusy(true);
  try{
   const updated=await invoke<LiveCollection>('set_collection_favorite',{id,enabled:enabling,expectedScope:snapshotScope(collection)});
   publishSharedCollectionSnapshot(updated,accountScope);
   window.dispatchEvent(new CustomEvent('myframe-collection-updated'));
  }catch(err){
   showErrorToast(String(err));
  }finally{
   setPaletteFavBusy(false);
  }
 },[collection,paletteFavBusy,accountScope]);

 const handleAskPaletteItem=useCallback((item:DetailItem)=>{
  const isEn=i18n.language.startsWith('en');
  const label=isEn?(item.name||item.zh):(item.zh||item.name);
  window.dispatchEvent(new CustomEvent(ORDIS_OPEN_WITH_PROMPT_EVENT,{detail:{
   prompt:isEn?`Analyze ${label}: acquisition, value, and build advice.`:`帮我分析一下「${label}」的获取途径、当前行情与配卡建议。`,
   autoSend:true,
   focusedItem:{id:item.id,name:item.name,zh:item.zh,category:item.category},
  }}));
 },[]);

 // Global keyboard shortcuts: Ctrl+K, Ctrl+Shift+A, Ctrl+,, Ctrl+B, Ctrl+Shift+B, Alt+Left/Right, /, ?, G chords
 useEffect(()=>{
  const clearChord=()=>{
   chordActiveRef.current=false;
   if(chordTimerRef.current!==null){clearTimeout(chordTimerRef.current);chordTimerRef.current=null;}
  };
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.repeat||event.isComposing)return;
   const mod=event.ctrlKey||event.metaKey;
   const lower=event.key.toLowerCase();

   const modalActive=paletteOpen||settingsOpen||shortcutsOpen||Boolean(paletteDetail)||hasEscapeHandlers();

   if(!event.altKey&&!event.shiftKey&&mod&&lower==='k'){
    if(paletteOpen){
     if(topEscapeTag()==='command-palette'){
      event.preventDefault();
      clearChord();
      setPaletteOpen(false);
     }
     return;
    }
    if(modalActive)return;
    event.preventDefault();
    clearChord();
    setPaletteOpen(true);
    return;
   }
   if(!event.altKey&&!event.shiftKey&&mod&&event.key===','){
    if(settingsOpen){
     if(!paletteOpen&&!shortcutsOpen&&!paletteDetail&&escapeHandlerCount()<=1){
      event.preventDefault();
      clearChord();
      setSettingsOpen(false);
     }
     return;
    }
    if(modalActive)return;
    event.preventDefault();
    clearChord();
    openSettingsAt('general');
    return;
   }

   if(modalActive)return;

   if(!event.altKey&&mod&&event.shiftKey&&lower==='a'){
    event.preventDefault();
    clearChord();
    toggleAssistant();
    return;
   }
   if(!event.altKey&&mod&&!event.shiftKey&&lower==='b'){
    event.preventDefault();
    clearChord();
    handleToggleNavRail();
    return;
   }
   if(!event.altKey&&mod&&event.shiftKey&&lower==='b'){
    event.preventDefault();
    clearChord();
    handleToggleWorldRail();
    return;
   }
   if(event.altKey&&!mod&&!event.shiftKey&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){
    event.preventDefault();
    clearChord();
    navigateHistory(event.key==='ArrowLeft'?-1:1);
    return;
   }

   if(mod||event.altKey||isEditableElement(event.target))return;

   if(chordActiveRef.current){
    const target=GO_CHORD_MAP[lower];
    clearChord();
    if(target){
     event.preventDefault();
     applyRouteTarget(target);
    }
    return;
   }

   if(!event.shiftKey&&lower==='g'){
    chordActiveRef.current=true;
    if(chordTimerRef.current!==null)clearTimeout(chordTimerRef.current);
    chordTimerRef.current=setTimeout(()=>{chordActiveRef.current=false;chordTimerRef.current=null;},900);
    return;
   }

   if(!event.shiftKey&&event.key==='/'){
    const searchInput=mainRef.current?.querySelector<HTMLInputElement>(
     '.searchInput input:not(:disabled), input[type="search"]:not(:disabled), .catalogSearch input:not(:disabled), .relicSearch input:not(:disabled), .rivenInventorySearch input:not(:disabled), .marketOrderSearch input:not(:disabled), .arbSearch input:not(:disabled)',
    );
    if(searchInput){
     event.preventDefault();
     searchInput.focus();
     searchInput.select();
    }
    return;
   }

   if(event.key==='?'){
    event.preventDefault();
    setShortcutsOpen(v=>!v);
   }
  };
  const onMouseUp=(event:MouseEvent)=>{
   if(paletteOpen||settingsOpen||shortcutsOpen||paletteDetail||hasEscapeHandlers())return;
   if(event.button===3){event.preventDefault();navigateHistory(-1);}
   else if(event.button===4){event.preventDefault();navigateHistory(1);}
  };
  const onOpenPalette=()=>setPaletteOpen(true);
  window.addEventListener('keydown',onKeyDown);
  window.addEventListener('mouseup',onMouseUp);
  window.addEventListener('tennoledger-open-command-palette',onOpenPalette);
  return()=>{
   clearChord();
   window.removeEventListener('keydown',onKeyDown);
   window.removeEventListener('mouseup',onMouseUp);
   window.removeEventListener('tennoledger-open-command-palette',onOpenPalette);
  };
 },[toggleAssistant,openSettingsAt,handleToggleNavRail,handleToggleWorldRail,navigateHistory,applyRouteTarget,paletteOpen,settingsOpen,shortcutsOpen,paletteDetail]);

 useEffect(()=>{const onOpenPrompt=(e:Event)=>{const detail=(e as CustomEvent<OrdisOpenPromptDetail>).detail;if(!detail?.prompt&&!detail?.images?.length)return;navigateTo({page:'ordis'});setAssistantQueuedPrompt({id:Date.now()+Math.random(),prompt:detail.prompt,autoSend:detail.autoSend,images:detail.images,focusedItem:detail.focusedItem});};window.addEventListener(ORDIS_OPEN_WITH_PROMPT_EVENT,onOpenPrompt);return()=>window.removeEventListener(ORDIS_OPEN_WITH_PROMPT_EVENT,onOpenPrompt);},[navigateTo]);
 useEffect(()=>{const syncFromStorage=()=>{try{setOrdisHidden(parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).hidden);}catch{}};const onStateSync=(e:Event)=>{const detail=(e as CustomEvent<OrdisStoredState|undefined>).detail;if(detail&&typeof detail.hidden==='boolean'){setOrdisHidden(detail.hidden);return;}syncFromStorage();};const onStorage=(e:StorageEvent)=>{if(e.key===ORDIS_STORAGE_KEY||e.key===null)syncFromStorage();};window.addEventListener(ORDIS_STATE_SYNC_EVENT,onStateSync);window.addEventListener('storage',onStorage);return()=>{window.removeEventListener(ORDIS_STATE_SYNC_EVENT,onStateSync);window.removeEventListener('storage',onStorage);};},[]);
 useEffect(()=>{const onOpenLoadout=(e:Event)=>{const draft=(e as CustomEvent<LoadoutDraft>).detail;if(!draft?.equipmentId)return;setPendingLoadoutDraft(draft);navigateTo({page:'planner',view:'loadout'});};const onOpenOrdisSettings=()=>openSettingsAt('ordis');window.addEventListener(LOADOUT_OPEN_BUILDER_EVENT,onOpenLoadout);window.addEventListener('ordis-open-settings',onOpenOrdisSettings);return()=>{window.removeEventListener(LOADOUT_OPEN_BUILDER_EVENT,onOpenLoadout);window.removeEventListener('ordis-open-settings',onOpenOrdisSettings);};},[navigateTo,openSettingsAt]);
 useEffect(()=>{if(!native)return;const off=listen<{tab?:'copilot'|'todo'|'routine';page?:string}>('todo-hud-open-main',e=>{if(e.payload?.page==='routine'||e.payload?.tab==='routine'){navigateTo({page:'routine'});return;}if(e.payload?.tab==='copilot'||e.payload?.tab==='todo'){openOrdisWorkspace();}});return()=>{void off.then(f=>f()).catch(()=>{});};},[navigateTo,openOrdisWorkspace]);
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
 useEffect(()=>{if(!native)return;const offFloatState=listen<{hidden?:boolean}>('ordis-float-state',e=>{if(typeof e.payload?.hidden==='boolean')setOrdisHidden(e.payload.hidden);});const offOpenAssistant=listen<{tab?:'copilot'|'todo'|'routine'|'settings';prompt?:string|null;autoSend?:boolean;sessionId?:string|null}>('ordis-open-assistant',e=>{const t=e.payload?.tab==='todo'?'todo':e.payload?.tab==='routine'?'routine':e.payload?.tab==='settings'?'settings':'copilot';openAssistantFromOrdis(t,typeof e.payload?.prompt==='string'?e.payload.prompt:undefined,e.payload?.autoSend!==false,typeof e.payload?.sessionId==='string'?e.payload.sessionId:undefined);});const offFloatNavigate=listen<AssistantNavigateTarget>('ordis-float-navigate',e=>{if(e.payload&&typeof e.payload.page==='string'){handleAssistantNavigate(e.payload);}});const offFloatOpenMarket=listen<unknown>('ordis-float-open-market',e=>{const target=inventoryTradeTarget(e.payload);if(target){setMarketRequest(target);setPage('inventory');}});const offFloatOpenLoadout=listen<LoadoutDraft>(NATIVE_LOADOUT_OPEN_BUILDER_EVENT,e=>{const draft=e.payload;if(!draft?.equipmentId)return;setPendingLoadoutDraft(draft);navigateTo({page:'planner',view:'loadout'});});const offOpenNotice=listen<{kind?:string}>('ordis-open-notice',e=>{setSettingsOpen(false);window.dispatchEvent(new CustomEvent('tennoledger-world-notice-open',{detail:{kind:e.payload?.kind??''}}));});return()=>{void offFloatState.then(f=>f()).catch(()=>{});void offOpenAssistant.then(f=>f()).catch(()=>{});void offFloatNavigate.then(f=>f()).catch(()=>{});void offFloatOpenMarket.then(f=>f()).catch(()=>{});void offFloatOpenLoadout.then(f=>f()).catch(()=>{});void offOpenNotice.then(f=>f()).catch(()=>{});};},[openAssistantFromOrdis,handleAssistantNavigate,setPage]);
 const companionSyncPayload={drawerOpen:assistantOpen,assistantBusy:assistantActivity.busy,assistantPhase:assistantActivity.phase,assistantMood:assistantActivity.mood,lastAssistantCompletedAt:assistantActivity.lastCompletedAt,todoSummary,activePage:(page==='ordis'?(lastContentPage||'foundry'):page) as AssistantAppPage};
 const companionSyncPayloadRef=useRef(companionSyncPayload);
 companionSyncPayloadRef.current=companionSyncPayload;
 useEffect(()=>{
  if(!native)return;
  void emit('ordis-companion-sync',companionSyncPayloadRef.current).catch(()=>{});
 },[assistantOpen,assistantActivity.busy,assistantActivity.phase,assistantActivity.mood,assistantActivity.lastCompletedAt,todoSummary,page,lastContentPage]);
 useEffect(()=>{
  if(!native)return;
  let alive=true;
  let unlisten:(()=>void)|undefined;
  void listen('ordis-companion-request-sync',()=>{
   void emit('ordis-companion-sync',companionSyncPayloadRef.current).catch(()=>{});
  }).then(fn=>{
   if(!alive)fn();
   else unlisten=fn;
  }).catch(()=>{});
  return()=>{
   alive=false;
   unlisten?.();
  };
 },[]);
 const download=(value:unknown,name:string)=>{const u=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 async function onExport(){setBusy(true);try{if(native){const path=await invoke<string|null>('export_data',{kind:'backup',expectedScope:accountScope});if(path)showSuccessToast(path,t('export'));return false;}else{download(data,'myframe-backup.json');showSuccessToast('myframe-backup.json',t('export'));return false;}}catch(e){showErrorToast(String(e),t('error'));return false;}finally{setBusy(false);}}
 async function exportCsv(kind:'stats-csv'|'trades-csv'){setBusy(true);try{const path=await invoke<string|null>('export_data',{kind,expectedScope:accountScope});if(path)showSuccessToast(path,t('export'));}catch(e){showErrorToast(String(e),t('error'));}finally{setBusy(false);}}
 async function onImport(file?:File){if(!file)return;setBusy(true);try{if(file.size>20*1024*1024)throw new Error(L('文件不能超过 20 MiB','20 MiB limit exceeded'));const d=await save(await file.text(),accountScope);await refreshLedger();showSuccessToast(`${t('records')}: ${d.trades.length+(d.exchanges?.length??0)+d.generalDataPoints.length}`);}catch(e){showErrorToast(String(e),t('error'));}finally{setBusy(false);}}
 async function onImportRivens(file?:File){if(!file)return;setBusy(true);try{if(!native)throw Error(L('请在桌面版导入','Import is available in the desktop app'));if(file.size>10*1024*1024)throw Error(L('文件超过 10 MiB','File exceeds 10 MiB limit'));const input=JSON.parse(await file.text()),rivens=Array.isArray(input)?input:input.rivens;if(!Array.isArray(rivens))throw Error(L('需要紫卡数组或含 rivens 字段的快照','Expected an array of rivens or a snapshot with a rivens field'));const base=await invoke<Record<string,unknown>|null>('load_collection')??{schemaVersion:1,capturedAt:new Date().toISOString(),source:'manual',complete:false,masteryRank:null,credits:null,counts:{},ranks:{},favorites:[]};await invoke('import_collection',{expectedScope:accountScope,input:JSON.stringify({...base,rivens})});window.dispatchEvent(new Event('myframe-collection-updated'));showSuccessToast(L('紫卡已导入','Rivens imported'));}catch(e){showErrorToast(String(e));}finally{setBusy(false);}}
 async function changeLanguage(id:string){await changeUiLanguage(id);}
 async function onLanguage(file?:File){if(!file)return;try{if(file.size>1024*1024)throw new Error(L('语言包不能超过 1 MiB','1 MiB limit exceeded'));const p=parseLanguagePack(JSON.parse(await file.text()));if(languages.some(x=>x.id.toLowerCase()===p.id.toLowerCase()))throw Error(L('该语言已存在','Language already exists'));const packs=readLanguagePacks(localStorage.getItem(packsKey));localStorage.setItem(packsKey,JSON.stringify([...packs,p]));i18n.addResourceBundle(p.id,'translation',p.messages);setLanguages([...languages,{id:p.id,name:p.name}]);await changeLanguage(p.id);showSuccessToast(p.name,L('语言包已导入','Language added'));}catch(e){showErrorToast(String(e));}}
 const pageSuspenseFallback=<div className="motionSkeleton motionSkeletonBanner" role="status" aria-busy="true"/>;
 const pageTransitionOff=reduced||!motionConfig.pageTransitions;
 const pageNode=page!=='ordis'&&<m.div key={['foundry','mastery','inventory'].includes(page)?'collection-shell':page} className="motionPageFrame" initial={pageTransitionOff?false:{opacity:0,y:6}} animate={{opacity:1,y:0}} transition={pageTransitionOff?{duration:0}:{duration:motionDurations.t2Page||MOTION_DURATIONS.t2Page,ease:MOTION_EASE.outExpo}}>{page==='world'&&<header><h1>{t(page)}</h1></header>}
 <AppErrorBoundary scope={`page:${page}`} variant="page" en={en} resetKey={`${page}:${accountScope}`} onReturnBack={page!=='foundry'?()=>setPage('foundry'):undefined}>
 {['foundry','mastery','inventory'].includes(page)&&<CollectionWorldLayout foundry={page==='foundry'}><div className="collectionWorldMain"><header className="pageSectionHeading"><h1>{t(page)}</h1></header><Collection page={page} onOpenShards={openShards}/></div><WorldRailSidebar page={page} onNavigate={handleRailNavigate}/></CollectionWorldLayout>}
 <React.Suspense fallback={pageSuspenseFallback}>
 {page==='overview'&&<>{ledgerLoading&&<div className="motionSkeleton motionSkeletonBanner" role="status" aria-label={L('正在刷新账目…','Refreshing ledger…')}/>}{ledgerError&&<p role="alert">{L('账目刷新失败：','Could not refresh ledger: ')}{ledgerError} <button onClick={()=>void refreshLedger()}>{L('重试','Retry')}</button></p>}</>}{page==='world'&&<WorldPanel/>}{page==='routine'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RoutinePanel key={accountScope} onNavigate={setPage}/></div><WorldRailSidebar page="routine" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}{page==='arbitrations'&&<div className="arbitrationPageLayout">{arbitrationView==='history'?<ArbitrationRuns key={accountScope} onView={setArbitrationView} onSettings={()=>openSettingsAt('notifications')}/>:<Arbitrations view={arbitrationView} onView={setArbitrationView} onSettings={()=>openSettingsAt('notifications')}/>}</div>}{page==='bounties'&&<div className="bountyPageLayout"><Bounties view={bountyView} onView={setBountyView} onSettings={()=>openSettingsAt('notifications')}/></div>}
 {page==='overview'&&<div className="statsWorkspace"><AssetHistory key={accountScope} points={data.generalDataPoints} trades={data.trades} exchanges={data.exchanges}/><EventSidebar page="overview" onNavigate={handleRailNavigate}/></div>}
 {page==='analytics'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><TradeRankings error={ledgerError} loading={ledgerLoading} onRefresh={()=>void refreshLedger()} key={accountScope} requestedView={analyticsView} onViewChange={setAnalyticsView} trades={data.trades} exchanges={data.exchanges} stats={stats}/></div><WorldRailSidebar page="analytics" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}
 {page==='help'&&<Help onNavigate={setPage}/>}
 {page==='market'&&marketView==='contracts'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RivenMarket key={'contracts:'+accountScope} contractsOnly onOrders={()=>{setMarketView('orders');setNavigationRequest({page:'market',view:'orders'});}}/></div><WorldRailSidebar page="market" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}{page==='market'&&marketView==='orders'&&<Market focusTradeFinish={pendingTradeFinish} onContracts={()=>{setMarketView('contracts');setNavigationRequest({page:'market',view:'contracts'});}} key={accountScope} rail={<WorldRail view="timers" onNavigate={setPage}/>} fissures={<WorldRail view="fissures" onNavigate={setPage}/>}/>}{page==='rivens'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RivenMarket key={accountScope} requestedView={navigationRequest?.page==='rivens'?navigationRequest:undefined} onViewChange={rivenChanged}/></div><WorldRailSidebar page="rivens" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}
 {page==='relic'&&<CollectionWorldLayout foundry={false}><div className="collectionWorldMain"><RelicPlanner key={accountScope}/></div><WorldRailSidebar page="relic" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}
 {page==='planner'&&<ModPlanner key={accountScope} requestedView={navigationRequest?.page==='planner'?navigationRequest:undefined} onViewChange={plannerChanged} initialLoadoutDraft={pendingLoadoutDraft} onConsumeLoadoutDraft={()=>setPendingLoadoutDraft(null)}/>}
 {page==='resources'&&<CollectionWorldLayout foundry={false}><Resources key={accountScope} shardFocus={shardFocus} requestedView={navigationRequest?.page==='resources'?navigationRequest:undefined} onViewChange={resourceChanged}/><WorldRailSidebar page="resources" onNavigate={handleRailNavigate}/></CollectionWorldLayout>}
 </React.Suspense>
 </AppErrorBoundary>
 </m.div>;
 return <div className="app"><TodoRuntimeHost onSummaryChange={setTodoSummary}/><LocalMcpRuntimeHost accountScope={accountScope} collection={collection} ledger={{data,stats}} en={en} onNavigate={handleAssistantNavigate}/><React.Suspense fallback={null}><AgentNativeRuntimeHost accountScope={accountScope} activePage={page} activeSubView={page==='analytics'?analyticsView:page==='market'?marketView:page==='resources'?resourceView:page==='planner'?plannerView:page==='rivens'?rivenView:page==='bounties'?bountyView:page==='arbitrations'?arbitrationView:undefined} collection={collection} ledger={{data,stats}} onNavigate={handleAssistantNavigate} onOpenOrdisPrompt={prompt=>openOrdisWorkspace(prompt,true)}/></React.Suspense><React.Suspense fallback={null}><OrdisUiSpotlight/></React.Suspense><RivenMonitorRuntime/><MarketAutoRuntime/><MarketAutoRepriceRuntime/><TradeAutoSettleRuntime/><React.Suspense fallback={null}><WelcomeTour onNavigate={setPage}/></React.Suspense><InventoryChanges key={"changes:"+accountScope}/>{!native&&<React.Suspense fallback={null}><OrdisCompanion hidden={ordisHidden} onHiddenChange={setOrdisHidden} drawerOpen={assistantOpen} assistantBusy={assistantActivity.busy} assistantPhase={assistantActivity.phase} assistantMood={assistantActivity.mood} lastAssistantCompletedAt={assistantActivity.lastCompletedAt} todoSummary={todoSummary} activePage={(page==='ordis'?(lastContentPage||'foundry'):page) as AssistantAppPage} onNavigate={handleAssistantNavigate} collection={collection} accountScope={accountScope} onOpenAssistant={openAssistantFromOrdis}/></React.Suspense>}<Navigation page={page} activeDetail={page==='analytics'?{page:'analytics',view:analyticsView}:page==='market'?{page:'market',view:marketView}:page==='resources'?{page:'resources',view:resourceView}:page==='planner'?{page:'planner',view:plannerView}:page==='rivens'?{page:'rivens',view:rivenView}:page==='bounties'?{page:'bounties',view:bountyView}:undefined} onNavigateDetail={navigateTo} onNavigate={setPage} arbitrationView={arbitrationView} onArbitrationView={view=>navigateTo({page:'arbitrations',view})} assistantOpen={assistantOpen} onToggleAssistant={toggleAssistant} todoTriggeredCount={todoSummary.triggeredNowCount} todoReadyCount={todoSummary.readyNowCount} ordisHidden={ordisHidden} onShowOrdis={showOrdis}/><main ref={mainRef} className={page==='ordis'?'ordisWorkspaceMain':['foundry','mastery','inventory'].includes(page)?'collectionPage'+(page==='mastery'?' masteryPage':''):['resources','planner'].includes(page)?'resourcesPage'+(page==='planner'?' plannerPage':''):page==='relic'?'relicPage':page==='market'?'marketPage tradingPage':page==='analytics'?'analyticsPage tradingPage':page==='rivens'?'rivenWorkspace tradingPage':page==='arbitrations'?'arbitrationsPage':page==='bounties'?'bountiesPage':page==='overview'?'statsPage':page==='world'?'worldPage':page==='routine'?'routinePageMain':''}>
 {(assistantMounted||page==='ordis')&&<div className="ordisPageHost" hidden={page!=='ordis'}><OrdisWorkspaceBoundary en={en}><AppErrorBoundary scope="ordis-workspace" variant="page" en={en} resetKey={accountScope} onReturnBack={lastContentPage&&lastContentPage!=='ordis'?()=>setPage(lastContentPage):undefined}><React.Suspense fallback={<OrdisLoadingShell en={en}/>}><AssistantDrawer open={page==='ordis'} activePage={(lastContentPage||'foundry') as AssistantAppPage} activeSubView={lastContentPage==='analytics'?analyticsView:lastContentPage==='market'?marketView:lastContentPage==='resources'?resourceView:lastContentPage==='planner'?plannerView:lastContentPage==='rivens'?rivenView:lastContentPage==='bounties'?bountyView:lastContentPage==='arbitrations'?arbitrationView:undefined} focusedItem={assistantFocusedItem} queuedPrompt={assistantQueuedPrompt} requestedSession={assistantRequestedSession} returnPageLabel={lastContentPage&&lastContentPage!=='ordis'?(en?navigationLabels[lastContentPage]?.en:navigationLabels[lastContentPage]?.zh):undefined} onReturnBack={lastContentPage&&lastContentPage!=='ordis'?()=>setPage(lastContentPage):undefined} onOpenSettings={()=>openSettingsAt('ordis:ai')} onConsumeQueuedPrompt={()=>setAssistantQueuedPrompt(null)} onConsumeRequestedSession={()=>setAssistantRequestedSession(null)} onClose={()=>setPage(lastContentPage||'foundry')} onNavigate={handleAssistantNavigate} onActivityChange={setAssistantActivity}/></React.Suspense></AppErrorBoundary></OrdisWorkspaceBoundary></div>}
 {perfMonitorEnabled?<React.Profiler id={`page:${page}`} onRender={onPerfProfilerRender}>{pageNode}</React.Profiler>:pageNode}
 <div hidden={page!=='analytics'}><React.Suspense fallback={null}><TradeInbox key={accountScope}/></React.Suspense></div>
 {paletteMounted&&<React.Suspense fallback={null}><CommandPalette open={paletteOpen} statsTabEnabled={appPreferences.statsTabEnabled} reducedMotionEnabled={motion.reduced} onClose={()=>setPaletteOpen(false)} onNavigate={handlePaletteNavigate} onOpenItem={(item,catalog)=>setPaletteDetail({item,catalog})} onAskItem={handleAskPaletteItem} onToggleAssistant={toggleAssistant} onToggleReducedMotion={handleToggleReducedMotion} onSyncGame={handleSyncGame} onOpenNotifications={handleOpenNotifications} onOpenArbLive={handleOpenArbLive} onOpenShortcuts={()=>setShortcutsOpen(true)} onToggleNavRail={handleToggleNavRail} onToggleWorldRail={handleToggleWorldRail} accountScope={accountScope} onOpenOrdisPrompt={prompt=>openOrdisWorkspace(prompt,true)}/></React.Suspense>}
 <ShortcutsModal open={shortcutsOpen} onClose={()=>setShortcutsOpen(false)}/>
 <React.Suspense fallback={null}><AnimatePresence>{paletteDetail&&<ItemDetails key={'palette-detail:'+paletteDetail.item.id} item={paletteDetail.item} items={paletteDetail.catalog} en={en} counts={collection?.counts??{}} complete={Boolean(collection?.complete)} favorites={collection?.favorites??[]} snapshot={collection} canFavorite={!paletteFavBusy&&Boolean(collection)&&native} onFavorite={id=>void handlePaletteFavorite(id)} onOpenRelated={id=>{const related=paletteDetail.catalog.get(id);if(related)setPaletteDetail({item:related,catalog:paletteDetail.catalog});}} onClose={()=>setPaletteDetail(null)}/>}</AnimatePresence></React.Suspense>
 {settingsMounted&&<React.Suspense fallback={null}><AnimatePresence>{settingsOpen&&<Settings key="settings-modal" initialTab={settingsTab} onExport={onExport} exportBusy={busy} onClose={()=>setSettingsOpen(false)} languages={languages} onLanguageChange={changeLanguage} onNavigate={setPage}><div className="settingsDataTools"><ArbitrationDataTools key={accountScope}/><RelicCapture/><details className="settingsBackup" open><summary>{L('统计与交易','Statistics & trades')}</summary><div className="settingsBackupActions"><button disabled={busy} onClick={()=>void onExport()}>{t('export')}</button><button disabled={!native||busy} onClick={()=>void exportCsv('stats-csv')}>{L('统计 CSV','Statistics CSV')}</button><button disabled={!native||busy} onClick={()=>void exportCsv('trades-csv')}>{L('交易 CSV','Trades CSV')}</button><label className={'settingsImport settingsFile '+(busy?'disabled':'')}>{t('import')}<input type="file" accept=".json" disabled={busy} onChange={e=>{void onImport(e.target.files?.[0]);e.target.value='';}}/></label></div></details><div className="settingsTransfers"><label className="primary settingsFile">{L('导入紫卡','Import rivens')}<input type="file" accept=".json" disabled={busy||!native} onChange={e=>{void onImportRivens(e.target.files?.[0]);e.target.value='';}}/></label><button disabled={!native||busy} onClick={()=>void invoke<string|null>('export_data',{kind:'inventory',expectedScope:accountScope}).then(path=>{if(path)showSuccessToast(path,L('库存已导出','Inventory exported'));}).catch(e=>showErrorToast(String(e)))}>{L('导出库存','Export inventory')}</button><label className="primary settingsFile">{L('导入库存快照','Import inventory snapshot')}<input type="file" accept=".json" disabled={busy||!native} onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;setBusy(true);try{if(f.size>20*1024*1024)throw Error(L('文件过大','File exceeds 20 MiB limit'));await invoke('import_collection',{expectedScope:accountScope,input:await f.text()});window.dispatchEvent(new Event('myframe-collection-updated'));showSuccessToast(L('库存已导入','Inventory imported'));}catch(err){showErrorToast(String(err));}finally{setBusy(false);}}}/></label></div><p>{t('replace')}</p><p>{t('itemNote')}</p><label className="primary settingsFile">{t('addLanguage')}<input type="file" accept=".json" onChange={e=>{void onLanguage(e.target.files?.[0]);e.target.value='';}}/></label><button onClick={()=>download({generalDataPoints:[],trades:[{id:'example-1',ts:'2026-10-23T00:00:00Z',itemId:'example-item',name:'示例物品 / Example item',side:'sale',quantity:1,platinum:20,partner:'',category:'other'}]},'myframe-trade-example.json')}>{t('sample')}</button></div></Settings>}</AnimatePresence></React.Suspense>}
 {perfMonitorEnabled&&<React.Suspense fallback={null}><PerfMonitorHud/></React.Suspense>}
 </main></div>;
}

installClientDiagnostics();
void i18nReady.then(()=>{
 const params=new URLSearchParams(location.search);
 const rootNode=params.has('overlay')
  ?<AppErrorBoundary scope="subwindow:game-overlay" variant="subwindow"><AccountProvider><React.Suspense fallback={null}><GameOverlay/></React.Suspense></AccountProvider></AppErrorBoundary>
  :params.get('todoHud')==='1'
   ?<AppErrorBoundary scope="subwindow:todo-hud" variant="subwindow"><ThemeRuntime overlay/><AccountProvider><WorldProvider><React.Suspense fallback={null}><TodoHud/></React.Suspense></WorldProvider></AccountProvider></AppErrorBoundary>
   :params.get('ducatsHud')==='1'
    ?<AppErrorBoundary scope="subwindow:ducats-hud" variant="subwindow"><ThemeRuntime overlay/><AccountProvider><React.Suspense fallback={null}><DucatsKioskHud/></React.Suspense></AccountProvider></AppErrorBoundary>
   :params.get('ordisFloat')==='1'
    ?<AppErrorBoundary scope="subwindow:ordis-float" variant="subwindow"><ThemeRuntime overlay/><AccountProvider><WorldProvider><React.Suspense fallback={null}><OrdisFloatWindow/></React.Suspense></WorldProvider></AccountProvider></AppErrorBoundary>
    :<AccountProvider><WorldProvider><WindowShell><StartupUpdate>{params.get('arbitrationLive')==='1'?<AppErrorBoundary scope="subwindow:arbitration-live" variant="subwindow"><React.Suspense fallback={null}><ArbitrationLive/></React.Suspense></AppErrorBoundary>:<StatsShareProvider><App/></StatsShareProvider>}</StartupUpdate></WindowShell></WorldProvider></AccountProvider>;
 createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
   <AppErrorBoundary scope="root" variant="root">
    <MotionProvider>{rootNode}</MotionProvider>
   </AppErrorBoundary>
  </React.StrictMode>,
 );
});
