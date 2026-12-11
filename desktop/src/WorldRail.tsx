import './layoutCorrections.css';
import {useState,useEffect,useMemo,useRef} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import PanelIcon from './PanelIcon';
import {
 WORLD_RAIL_COLLAPSED_KEY,
 WORLD_RAIL_PAGE_COLLAPSED_KEY,
 groupRailFissures,
 railTime,
 readWorldRailCollapsed,
 worldResetTimes,
 writeWorldRailCollapsed,
} from './worldRailModel';
import {useTranslation} from 'react-i18next';
import {ArrowRightIcon,ChevronLeftIcon,ChevronRightIcon,OpenInNewWindowIcon} from '@radix-ui/react-icons';
import {useArbitrations,useWorldNodes} from './useArbitrations';
import {useArbitrationLiveWindow} from './useArbitrationLiveWindow';
import {useWorld,worldQA} from './WorldProvider';
import {native} from './api';
import {
 FISSURE_RULE_MODES,
 active,
 countdown,
 fissureTierLabel,
 fissureTiers,
 loadFissureMode,
 loadFissureTier,
 matchesFissure,
 missionZh,
 saveFissureMode,
 saveFissureTier,
 type FissureRule,
 type WorldEvent,
} from './worldModel';
import {defaultBountyPreferences,findActiveBountyMatches} from './bountyModel';
import {matchesFissureMode,fissureModes,fissureModeLabel,type FissureMode} from './fissureModes';
import ThemeSelect from './ThemeSelect';
import {useEscapeHandler} from './escapeStack';
import TradeSidebar from './TradeSidebar';
import {hasPendingInventoryTrade,inventoryTradeEvent,inventoryTradeTarget} from './inventoryTrade';
import BaroPanel from './BaroPanel';
import ResurgencePanel from './ResurgencePanel';
import CircuitPanel from './CircuitPanel';
import WorldCycles from './WorldCycles';
import WorldRewardSummary from './WorldRewardSummary';
import './worldRail.css';
const WORLD_RAIL_COLLAPSE_EVENT='tennoledger-world-rail-toggle';
function safeStorage():Storage|null{
 try{return typeof localStorage==='undefined'?null:localStorage;}catch{return null;}
}
export type WorldRailProps={view?:'timers'|'fissures';onNavigate?:(page:string)=>void};
const WORLD_RAIL_NARROW_QUERY='(max-width: 850px)';
function readIsNarrow():boolean{
 if(typeof window==='undefined'||typeof window.matchMedia!=='function')return false;
 return window.matchMedia(WORLD_RAIL_NARROW_QUERY).matches;
}
export function WorldRailSidebar({page,onNavigate}:{page?:string;onNavigate?:(page:string)=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const [collapsed,setCollapsed]=useState<boolean>(()=>readWorldRailCollapsed(safeStorage(),page));
 const [isNarrow,setIsNarrow]=useState<boolean>(readIsNarrow);
 const [narrowOpen,setNarrowOpen]=useState<boolean>(()=>readIsNarrow()&&hasPendingInventoryTrade());
 const railRef=useRef<HTMLElement>(null);
 const pageRef=useRef(page);
 pageRef.current=page;
 useEffect(()=>{
  setCollapsed(readWorldRailCollapsed(safeStorage(),page));
 },[page]);
 const closeNarrow=()=>{
  setNarrowOpen(false);
  const layout=railRef.current?.closest('.collectionWorldLayout');
  if(layout instanceof HTMLElement){layout.scrollTop=0;layout.scrollLeft=0;}
 };
 const toggleCollapsed=()=>{
  if(isNarrow){
   if(narrowOpen)closeNarrow();
   else{setCollapsed(false);setNarrowOpen(true);}
   return;
  }
  setCollapsed(prev=>{
   const next=!prev;
   writeWorldRailCollapsed(safeStorage(),pageRef.current,next);
   window.dispatchEvent(new CustomEvent(WORLD_RAIL_COLLAPSE_EVENT,{detail:{collapsed:next,page:pageRef.current}}));
   return next;
  });
 };
 useEffect(()=>{
  if(typeof window==='undefined'||typeof window.matchMedia!=='function')return;
  const mq=window.matchMedia(WORLD_RAIL_NARROW_QUERY);
  const sync=()=>{
   const narrow=mq.matches;
   setIsNarrow(narrow);
   if(!narrow){
    setNarrowOpen(false);
    const layout=railRef.current?.closest('.collectionWorldLayout');
    if(layout instanceof HTMLElement){layout.scrollTop=0;layout.scrollLeft=0;}
   }
  };
  sync();
  mq.addEventListener?.('change',sync);
  return()=>mq.removeEventListener?.('change',sync);
 },[]);
 useEffect(()=>{
  const onSync=(e:Event)=>{
   const detail=(e as CustomEvent<{collapsed?:boolean;page?:string}>).detail;
   if(detail?.page&&detail.page!==pageRef.current)return;
   if(readIsNarrow()){
    if(typeof detail?.collapsed==='boolean')setNarrowOpen(!detail.collapsed);
    else setNarrowOpen(prev=>!prev);
    return;
   }
   if(typeof detail?.collapsed==='boolean')setCollapsed(detail.collapsed);
   else setCollapsed(prev=>{
    const next=!prev;
    writeWorldRailCollapsed(safeStorage(),pageRef.current,next);
    return next;
   });
  };
  const onStorage=(e:StorageEvent)=>{
   if(e.key===WORLD_RAIL_PAGE_COLLAPSED_KEY||e.key===WORLD_RAIL_COLLAPSED_KEY||e.key===null){
    setCollapsed(readWorldRailCollapsed(safeStorage(),pageRef.current));
   }
  };
  const onTrade=(e:Event)=>{
   if(!inventoryTradeTarget((e as CustomEvent).detail))return;
   e.preventDefault();
   if(readIsNarrow()){
    setNarrowOpen(true);
    setCollapsed(false);
    return;
   }
   setCollapsed(prev=>{
    if(!prev)return prev;
    writeWorldRailCollapsed(safeStorage(),pageRef.current,false);
    window.dispatchEvent(new CustomEvent(WORLD_RAIL_COLLAPSE_EVENT,{detail:{collapsed:false,page:pageRef.current}}));
    return false;
   });
  };
  window.addEventListener(WORLD_RAIL_COLLAPSE_EVENT,onSync);
  window.addEventListener('storage',onStorage);
  window.addEventListener(inventoryTradeEvent,onTrade);
  return()=>{
   window.removeEventListener(WORLD_RAIL_COLLAPSE_EVENT,onSync);
   window.removeEventListener('storage',onStorage);
   window.removeEventListener(inventoryTradeEvent,onTrade);
  };
 },[]);
 const narrowOverlay=isNarrow&&narrowOpen;
 const narrowHidden=isNarrow&&!narrowOpen;
 const effectiveCollapsed=!isNarrow&&collapsed;
 const railClass='unifiedWorldRail'+(effectiveCollapsed?' is-collapsed':'')+(narrowOverlay?' is-narrow-open':'')+(narrowHidden?' is-narrow-hidden':'');
 return <section ref={railRef} className={railClass} aria-label={L('事件侧栏','Events sidebar')}>
  {!narrowOverlay&&<button
   type="button"
   className="worldRailCollapseToggle"
   aria-label={effectiveCollapsed?L('展开世界事件栏 (Ctrl+Shift+B)','Expand World Rail (Ctrl+Shift+B)'):L('收起世界事件栏 (Ctrl+Shift+B)','Collapse World Rail (Ctrl+Shift+B)')}
   aria-expanded={!effectiveCollapsed}
   title={effectiveCollapsed?L('展开世界事件栏 (Ctrl+Shift+B)','Expand World Rail (Ctrl+Shift+B)'):L('收起世界事件栏 (Ctrl+Shift+B)','Collapse World Rail (Ctrl+Shift+B)')}
   onClick={toggleCollapsed}
  >
   {effectiveCollapsed?<ChevronLeftIcon/>:<ChevronRightIcon/>}
   {effectiveCollapsed&&<span className="worldRailCollapseLabel">{L('世界','World')}</span>}
  </button>}
  {(!effectiveCollapsed&&!narrowHidden)&&<TradeSidebar onBack={narrowOverlay?closeNarrow:undefined} fissures={<WorldRail view="fissures" onNavigate={onNavigate}/>}><WorldRail view="timers" onNavigate={onNavigate}/></TradeSidebar>}
 </section>;
}
export default function WorldRail({view='timers',onNavigate}:WorldRailProps){return view==='fissures'?<FissureRail/>:<TimersRail onNavigate={onNavigate}/>;}
function TimersRail({onNavigate}:{onNavigate?:WorldRailProps['onNavigate']}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh,a=useArbitrations(),live=useArbitrationLiveWindow(),nodes=useWorldNodes(); const motion = useMotion(), { reduced } = motion,[popup,setPopup]=useState<'resets'|'circuit'|null>(null);
 const popupRoot=useRef<HTMLDivElement>(null),popupPinned=useRef<'resets'|'circuit'|null>(null);
 const togglePopup=(next:'resets'|'circuit')=>{popupPinned.current=popupPinned.current===next?null:next;setPopup(popupPinned.current);};
 useEscapeHandler(popup!==null,()=>{popupPinned.current=null;setPopup(null);});
 useEffect(()=>{const close=(event:PointerEvent)=>{if(event.target instanceof Node&&!popupRoot.current?.contains(event.target)){popupPinned.current=null;setPopup(null);}};document.addEventListener('pointerdown',close);return()=>{document.removeEventListener('pointerdown',close);};},[]);
 const resets=worldResetTimes(a.now),upcoming=a.nextMatch&&a.nextMatch.id!==a.next?.id?a.nextMatch:a.next,matched=upcoming===a.nextMatch&&upcoming!==a.next;
 const location=(event:WorldEvent)=>`${en?nodes[event.nodeId]?.name||event.node:nodes[event.nodeId]?.zh||event.node}, ${en?event.planet:nodes[event.nodeId]?.planetZh||event.planet}`;
 const mission=(event:WorldEvent)=>en?event.missionType:missionZh[event.missionType]??event.missionType;
 const pair=(event:WorldEvent|undefined,current:boolean)=><div className="railForecastSlot"><span><PanelIcon name={current?'arbitration':'clock'}/>{current?L('当前','Current'):matched?L('下次匹配','Next match'):L('下一场','Next')}</span>{event?<><strong>{mission(event)}</strong><small>{location(event)}</small><b>{countdown(current?event.expiry:event.activation,a.now,en)}</b><small>{current?L('剩余入场时间','left to enter'):L('距离开始','until it starts')}</small></>:<small>{L('排期暂不可用','Forecast unavailable')}</small>}</div>;
 const bounties=a.status.bounties??[],bountyPrefs=a.status.subscriptions.bountyPreferences??defaultBountyPreferences(),bountyHits=bountyPrefs.enabled?findActiveBountyMatches(bounties,bountyPrefs,a.now):[],openBounty=bounties.find(s=>s.rotatesRewards&&s.jobs.length>0);
 return <section className="worldRailContent" aria-label={L('计时与事件','Timers & Events')}>
  <header className="railPanelHeader">
   <span className="railPanelTitle">{L('世界事件','World events')}</span>
   <div className="railPanelHeaderActions">
    {onNavigate&&<button
     type="button"
     className="railRoutineBtn"
     title={L('查看今日日常/周常与智能裂缝推荐','Open Daily & Weekly Routine advisor')}
     onClick={()=>onNavigate('routine')}
    >
     {L('今日推荐','Routine')}
    </button>}
   </div>
  </header>
  {a.error&&<p className="railNotice" role="alert">{a.error}</p>}
  <div className="railVendors"><ResurgencePanel traders={a.status.primeVaultTraders??[]} now={a.now} en={en} stale={a.status.stale}/><BaroPanel traders={a.status.voidTraders??[]} now={a.now} en={en} stale={a.status.stale}/></div>
  <div ref={popupRoot} className="railCircuitGroup" onMouseLeave={()=>{if(!popupPinned.current)setPopup(null);}}><div className="railResets"><button onMouseEnter={()=>{if(!popupPinned.current)setPopup('resets');}} onFocus={()=>setPopup('resets')} onClick={()=>togglePopup('resets')} aria-expanded={popup==='resets'}><PanelIcon name="clock"/>{L('重置','Resets')}</button><button onMouseEnter={()=>{if(!popupPinned.current)setPopup('circuit');}} onFocus={()=>setPopup('circuit')} onClick={()=>togglePopup('circuit')} aria-expanded={popup==='circuit'}>{L('回廊','The Circuit')}</button></div><AnimatePresence mode="wait">{popup==='circuit'&&<m.div key="rail-circuit-popup" className="railCircuitPopupWrap" {...popoverMotionProps(motion,'bottom')}><CircuitPanel schedules={a.status.circuit??[]} now={a.now} en={en}/></m.div>}{popup==='resets'&&<m.div key="rail-resets-popup" className="railResetPopup" role="region" aria-label={L('重置与突击','Resets & Sortie')} {...popoverMotionProps(motion,'bottom')}><strong>{L('重置与突击','Resets & Sortie')}</strong>{([['daily',L('每日重置','Daily reset')],['sortie',L('突击','Sortie')],['weekly',L('每周重置','Weekly reset')]] as const).map(([key,name])=><div key={key}><span>{name}</span><strong>{railTime(resets[key],a.now)}</strong></div>)}</m.div>}</AnimatePresence></div><WorldCycles now={a.now}/>{a.preferences.showInEvents&&<section className="railForecast" role="button" tabIndex={0} aria-label={L('打开仲裁排期','Open Arbitration schedule')} onClick={()=>onNavigate?.('arbitrations')} onKeyDown={e=>{if(e.target===e.currentTarget&&['Enter',' '].includes(e.key)){e.preventDefault();onNavigate?.('arbitrations');}}}><header><PanelIcon name="arbitration"/><strong>{L('仲裁','Arbitrations')}</strong><small>{L('预测','Forecast')}</small><span className={'railIconButton'+(a.status.subscriptions.arbitrationEnabled?' enabled':'')} title={L('在仲裁排期设置提醒','Configure alerts in Arbitration schedule')}><PanelIcon name={a.status.subscriptions.arbitrationEnabled?'bellActive':'bell'}/></span><button type="button" className={'railIconButton railArbLiveBtn'+(live.liveWindowVisible?' active':live.recording?' recording':'')} disabled={!native||live.busy} aria-label={live.liveWindowVisible?L('聚焦仲裁小窗','Focus Arbitration monitor'):L('唤醒置顶小窗','Open floating monitor')} title={live.liveWindowVisible?L('小窗已开，点击聚焦','Monitor open — click to focus'):live.recording?L('仲裁录制中，唤醒小窗','Arbitration live — wake monitor'):L('唤醒置顶小窗','Open floating monitor')} onClick={e=>{e.stopPropagation();void live.openLive();}} onKeyDown={e=>e.stopPropagation()}><OpenInNewWindowIcon/>{(live.liveWindowVisible||live.recording)&&<i className="railLiveDot" aria-hidden="true"/>}</button></header><div className="railForecastPair">{pair(a.current,true)}<ArrowRightIcon/>{pair(upcoming,false)}</div></section>}
  {bountyPrefs.showInEvents!==false&&<section className="railForecast railBountyCard" role="button" tabIndex={0} aria-label={L('打开赏金面板','Open Bounties panel')} onClick={()=>onNavigate?.('bounties')} onKeyDown={e=>{if(e.target===e.currentTarget&&['Enter',' '].includes(e.key)){e.preventDefault();onNavigate?.('bounties');}}}><header><PanelIcon name="gift"/><strong>{L('赏金','Bounties')}</strong><span className={'railIconButton'+(bountyPrefs.enabled&&bountyPrefs.subscriptions.length>0?' enabled':'')} title={L('管理追踪','Manage tracked bounties')}><PanelIcon name={bountyHits.length>0||(bountyPrefs.enabled&&bountyPrefs.subscriptions.length>0)?'bellActive':'bell'}/></span></header><div className="railBountySummary">{openBounty?<><strong>{bountyHits.length>0?L(`● 命中 ${bountyHits.length}`,`● ${bountyHits.length} active`):bountyPrefs.subscriptions.length>0?L(`● 追踪 ${bountyPrefs.subscriptions.length}`,`● ${bountyPrefs.subscriptions.length} tracked`):L('○ 无追踪','○ None')}</strong><small>{en?`${openBounty.hubEn} · ${railTime(openBounty.expiry,a.now)}`:`${openBounty.hubZh} · ${railTime(openBounty.expiry,a.now)}`}</small></>:<small>{L('○ 同步中','○ Syncing')}</small>}</div></section>}
  <WorldRewardSummary now={a.now}/>{a.status.stale&&a.status.updatedAt&&<p className="railNotice">{L('世界事件：上次保存的数据','World events: last saved data')}</p>}{a.status.error&&<details className="railSourceError"><summary>{L('数据源状态','Source status')}</summary><p>{a.status.error}</p></details>}
 </section>;
}
function FissureRail(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh,nodes=useWorldNodes(),world=useWorld(); const motion = useMotion(), { reduced } = motion,p=world.status.subscriptions;
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{
  const refresh=()=>{if(!document.hidden)setNow(Date.now());};
  const tick=setInterval(refresh,1000);
  const onVis=()=>{if(!document.hidden)setNow(Date.now());};
  document.addEventListener('visibilitychange',onVis);
  return()=>{clearInterval(tick);document.removeEventListener('visibilitychange',onVis);};
 },[]);
 const canEdit=world.loaded&&!world.busy&&(native||worldQA);
 const [tier,setTier]=useState<string>(()=>loadFissureTier()),[mode,setMode]=useState<FissureMode>(()=>loadFissureMode()),[preferencesOpen,setPreferencesOpen]=useState(false),[error,setError]=useState('');
 useEscapeHandler(preferencesOpen,()=>setPreferencesOpen(false));
 useEffect(()=>{if(!preferencesOpen)return;const close=(event:PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('.railFissurePreferences,.railFissureHeading>.railIconButton,.themeSelectMenu'))setPreferencesOpen(false);};document.addEventListener('pointerdown',close);return()=>{document.removeEventListener('pointerdown',close);};},[preferencesOpen]);
 const updateMode=(next:string)=>{const value=next as FissureMode;setMode(value);saveFissureMode(value);};
 const updateTier=(next:string)=>{setTier(next);saveFissureTier(next);};
 const rows=world.status.fissures.filter(event=>active(event,now)&&(tier==='all'||event.tier?.toLowerCase()===tier)&&matchesFissureMode(event,mode));
 async function save(patch:Partial<typeof p>){try{await world.save({...p,...patch});setError('');}catch(e){setError(String(e));}}
 const change=(id:string,patch:Partial<FissureRule>)=>void save({fissureRules:p.fissureRules.map(rule=>rule.id===id?{...rule,...patch}:rule)});
 const planets=useMemo(()=>[...new Set(Object.values(nodes).map(node=>node.planet).filter(Boolean))].sort(),[nodes]);
 const modeOptions=useMemo(()=>fissureModes.map(value=>[value,fissureModeLabel(value,en)] as const),[en]);
 const tierOptions=useMemo(()=>[['all',L('所有遗物','All relics')],...fissureTiers.map(value=>[value,fissureTierLabel(value,en)] as const)] as const,[en]);
 const ruleTierOptions=useMemo(()=>[['all',L('任意遗物','Any tier')],...fissureTiers.map(value=>[value,fissureTierLabel(value,en)] as const)] as const,[en]);
 const ruleMissionOptions=useMemo(()=>[['all',L('任意任务','Any mission')],...FISSURE_RULE_MODES.map(id=>[id,en?id:missionZh[id]??id] as const)] as const,[en]);
 const rulePlanetOptions=useMemo(()=>[['all',L('任意星球','Any planet')],...planets.map(planet=>[planet,en?planet:Object.values(nodes).find(node=>node.planet===planet)?.planetZh||planet] as const)] as const,[planets,nodes,en]);
 const ruleDifficultyOptions=useMemo(()=>[['all',L('任意难度','Any difficulty')],['normal',L('普通','Normal')],['steelPath',L('钢铁','Steel Path')]] as const,[en]);
 const isAlertMatch=(event:WorldEvent)=>p.fissureEnabled&&(Boolean(p.fissureAll)||p.fissureRules.some(rule=>matchesFissure(event,rule)));
 const activeRuleCount=p.fissureAll?1:p.fissureRules.length;
 return <section className="worldRailContent railFissureRail" aria-label={L('裂缝','Fissures')}><div className="railFissureHeading"><h3>{L('裂缝','Fissures')}<span className="railCount">{rows.length}</span></h3><ThemeSelect label={L('裂缝难度筛选','Fissure difficulty filter')} value={mode} options={modeOptions} onChange={updateMode}/><ThemeSelect label={L('裂缝等级筛选','Fissure tier filter')} value={tier} options={tierOptions} onChange={updateTier}/><button type="button" className={'railIconButton'+(p.fissureEnabled?' enabled':'')+(preferencesOpen?' selected':'')} title={p.fissureEnabled?L(`裂缝提醒已开启（${p.fissureAll?'全部裂缝':`${p.fissureRules.length} 条规则`}）`,`Fissure alerts on (${p.fissureAll?'all fissures':`${p.fissureRules.length} rules`})`):L('裂缝提醒：未开启','Fissure alerts: Off')} aria-label={L('裂缝提醒偏好','Fissure reminder preferences')} aria-expanded={preferencesOpen} onClick={()=>setPreferencesOpen(v=>!v)}><PanelIcon name={p.fissureEnabled?'bellActive':'bell'}/></button></div>{error&&<p role="alert" className="railNotice">{error}</p>}
  <AnimatePresence>
   {preferencesOpen&&<m.section key="rail-fissure-prefs" className="railFissurePreferences" aria-label={L('裂缝订阅设置','Fissure alert settings')} {...popoverMotionProps(motion,'bottom')}>
    <div className="railAlertHeader"><strong>{L('裂缝提醒','New fissure alerts')}{p.fissureEnabled&&activeRuleCount>0&&<span className="railAlertBadge">{p.fissureAll?L('全部','All'):activeRuleCount}</span>}</strong><button type="button" className="railIconButton" aria-label={L('关闭提醒设置','Close alert settings')} onClick={()=>setPreferencesOpen(false)}><PanelIcon name="close"/></button></div>
    <div className="railAlertToggles">
     <label className={'railAlertSwitch'+(p.fissureEnabled?' active':'')}><input type="checkbox" disabled={!canEdit} checked={p.fissureEnabled} onChange={()=>void save({fissureEnabled:!p.fissureEnabled})}/><span>{p.fissureEnabled?L('提醒已开启','Notifications on'):L('提醒已关闭','Notifications off')}</span></label>
     <label className={'railAlertSwitch'+(p.fissureAll?' active':'')}><input type="checkbox" disabled={!canEdit} checked={p.fissureAll??false} onChange={()=>void save({fissureAll:!p.fissureAll})}/><span>{L('订阅全部裂缝','All fissures')}</span></label>
    </div>
    <p className="railAlertHint">{L('当新裂缝命中下方任意规则时触发提醒，独立于上方筛选。','Notify when a new fissure matches any rule below. Separate from view filters.')}</p>
    {!p.fissureAll&&<div className="railAlertRuleList">
     <AnimatePresence initial={false}>
      {p.fissureRules.map(rule=><m.fieldset className="railAlertRule" key={rule.id} initial={reduced?{opacity:0}:{opacity:0,y:-4}} animate={{opacity:1,y:0}} exit={reduced?{opacity:0}:{opacity:0,y:-4}} transition={reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut'}:{duration:0.15,ease:MOTION_EASE.outExpo}}>
       <label><span>{L('遗物','Relic')}</span><ThemeSelect label={L('订阅遗物等级','Subscribed relic tier')} disabled={!canEdit} value={rule.type} options={ruleTierOptions} onChange={value=>change(rule.id,{type:value})}/></label>
       <label><span>{L('任务','Mission')}</span><ThemeSelect label={L('订阅任务类型','Subscribed mission type')} disabled={!canEdit} value={rule.mode} options={ruleMissionOptions} onChange={value=>change(rule.id,{mode:value})}/></label>
       <label><span>{L('星球','Location')}</span><ThemeSelect label={L('订阅星球','Subscribed planet')} disabled={!canEdit} value={rule.location} options={rulePlanetOptions} onChange={value=>change(rule.id,{location:value})}/></label>
       <label><span>{L('难度','Mode')}</span><ThemeSelect label={L('订阅难度','Subscribed difficulty')} disabled={!canEdit} value={rule.steelPath} options={ruleDifficultyOptions} onChange={value=>change(rule.id,{steelPath:value})}/></label>
       <button type="button" className="railIconButton railRuleDelete" disabled={!canEdit} title={L('删除此条规则','Remove this alert rule')} aria-label={L('删除此条规则','Remove this alert rule')} onClick={()=>{const rules=p.fissureRules.filter(item=>item.id!==rule.id);void save({fissureRules:rules,fissureEnabled:rules.length?p.fissureEnabled:false});}}><PanelIcon name="close"/></button>
      </m.fieldset>)}
     </AnimatePresence>
     <button type="button" className="railAddRuleBtn" disabled={!canEdit||p.fissureRules.length>=20} onClick={()=>void save({fissureRules:[...p.fissureRules,{id:crypto.randomUUID(),type:'all',mode:'all',location:'all',steelPath:'all'}],fissureEnabled:true})}><PanelIcon name="plus"/>{L('添加规则','Add rule')}</button>
    </div>}
   </m.section>}
  </AnimatePresence>
  <div className="railFissureGroups">{groupRailFissures(rows).map(group=><section className="railFissureGroup" key={group.tier}><div className="railTierHeading"><img src={group.tier==='omnia'?'/reference/ui/multiRelic2.png':'/reference/ui/fissure-tier-'+group.tier+'.png'} alt=""/><strong>{en&&group.tier==='requiem'?'Req.':fissureTierLabel(group.tier,en)}</strong></div><div className="railFissureRows">{group.missions.map(event=>{const matched=isAlertMatch(event);return <article className={'railFissure'+(matched?' alertMatch':'')} key={event.id}><div className="railFissureIdentity"><strong>{event.steelPath&&<img className="railSteelPath" src="/reference/ui/expert.png" alt={L('钢铁之路','Steel Path')}/>} {en?event.missionType:missionZh[event.missionType]??event.missionType}{event.voidStorm&&<span className="railStormBadge">{L('九重天','Railjack')}</span>}{matched&&<span className="railMatchBell" title={L('命中裂缝订阅规则','Matches a fissure alert rule')}><PanelIcon name="bellActive"/></span>}</strong><span title={`${en?nodes[event.nodeId]?.name||event.node:nodes[event.nodeId]?.zh||event.node}, ${en?event.planet:nodes[event.nodeId]?.planetZh||event.planet}`}>{en?event.planet:nodes[event.nodeId]?.planetZh||event.planet}</span></div><time className={Date.parse(event.expiry)-now<300000?'soon':''}>{Date.parse(event.expiry)-now<300000&&<PanelIcon name="clock"/>}{railTime(event.expiry,now)}</time></article>;})}</div></section>)}{!rows.length&&<p className="railNotice">{world.status.updatedAt?L('暂无符合条件的裂缝','No matching fissures'):!native&&!worldQA?L('请在桌面程序查看实时世界状态','Open the desktop app for live world state'):world.status.error?L('裂缝数据暂不可用','Fissure data unavailable'):L('正在读取裂缝…','Loading fissures…')}</p>}</div>{world.status.stale&&world.status.updatedAt&&<p className="railNotice">{L('世界事件：上次保存的数据','World events: last saved data')}</p>}{world.status.error&&<details className="railSourceError"><summary>{L('数据源状态','Source status')}</summary><p>{world.status.error}</p></details>}
 </section>;
}
