import {useAppPreferences} from './useAppPreferences';
import type {ArbitrationView} from './arbitrationRunModel';
import {invoke} from '@tauri-apps/api/core';
import {createPortal} from 'react-dom';
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {OpenInNewWindowIcon,ChevronLeftIcon,ChevronRightIcon} from '@radix-ui/react-icons';
import {CalendarIcon,CounterClockwiseClockIcon,BellIcon} from './arbitrationIcons';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import PlayerCard from './PlayerCard';
import {navigationChild,navigationChildren,navigationDetailEqual,navigationGroups,navigationIcons,navigationLabels,type NavigationDetail} from './navigationModel';
import {useEscapeHandler} from './escapeStack';
import OrdisAvatar from './OrdisAvatar';
import {useOrdisAppearance} from './useOrdisAppearance';
import {AnimatePresence,m} from 'motion/react';
import {MOTION_SPRINGS} from './motionModel';
import {popoverMotionProps,TabPill,useMotion} from './MotionProvider';
import './navigation.css';

type Props={page:string;onNavigate:(page:string)=>void;arbitrationView?:ArbitrationView;onArbitrationView?:(view:ArbitrationView)=>void;activeDetail?:NavigationDetail;onNavigateDetail?:(detail:NavigationDetail)=>void;assistantOpen?:boolean;onToggleAssistant?:()=>void;todoTriggeredCount?:number;todoReadyCount?:number;ordisHidden?:boolean;onShowOrdis?:()=>void};
const childIcons:Record<string,string>={personal:'analytics.png',market:'wfMarketIconBW.png',orders:'market.png',contracts:'icon-contract.png',inventory:'resourceInventory.svg',plan:'craftingPlan.svg',mining:'/reference/ui/farmRoutes.svg',shards:'archonShards.svg',mods:'modPlanner.svg',endo:'endo.png',unveiled:'eye.png',veiled:'eyeLine.png',finder:'search.png',sniper:'sniper.png'};
function MaskIcon({file,size,arbitration=false,bounty=false,routine=false}:{file?:string;size?:string;arbitration?:boolean;bounty?:boolean;routine?:boolean}){
 if(arbitration)return <svg className="navIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 4v12M7 9l5-3 5 3M7 15l5 3 5-3"/></svg>;
 if(bounty)return <svg className="navIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>;
 if(routine)return <svg className="navIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5V6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3H4Z" fill="currentColor" stroke="none"/><rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M8 2.5v2.5M16 2.5v2.5M8.5 14.8l2.2 2.2 4.8-4.8"/></svg>;
 const path=file?.startsWith('/')?file:`/reference/shell/${file}`;
 return <span aria-hidden="true" className="navIcon navMask" style={{maskImage:`url(${path})`,WebkitMaskImage:`url(${path})`,maskSize:size??'contain',WebkitMaskSize:size??'contain'} as CSSProperties}/>;
}
const NAV_COLLAPSED_KEY='tennoledger.ui.navCollapsed.v1';
const NAV_COLLAPSE_EVENT='tennoledger-nav-rail-toggle';
function readNavCollapsed():boolean{
 try{return localStorage.getItem(NAV_COLLAPSED_KEY)==='true';}catch{return false;}
}
export default function Navigation({page,onNavigate,arbitrationView='schedule',onArbitrationView,activeDetail,onNavigateDetail,assistantOpen=false,onToggleAssistant,todoTriggeredCount=0,todoReadyCount=0,ordisHidden=false,onShowOrdis}:Props){
 const [preferences]=useAppPreferences(),{i18n}=useTranslation(),en=i18n.language.startsWith('en'),{reduced}=useMotion(),[ordisAppearance]=useOrdisAppearance();
 const [collapsed,setCollapsed]=useState<boolean>(readNavCollapsed);
 const [menu,setMenu]=useState<string|null>(null),[position,setPosition]=useState<CSSProperties>({left:224,top:100});
 const toggleCollapsed=()=>{
  setCollapsed(prev=>{
   const next=!prev;
   try{localStorage.setItem(NAV_COLLAPSED_KEY,String(next));}catch{}
   return next;
  });
 };
 useEffect(()=>{
  const onToggle=()=>toggleCollapsed();
  const onStorage=(e:StorageEvent)=>{if(e.key===NAV_COLLAPSED_KEY||e.key===null)setCollapsed(readNavCollapsed());};
  window.addEventListener(NAV_COLLAPSE_EVENT,onToggle);
  window.addEventListener('storage',onStorage);
  return()=>{window.removeEventListener(NAV_COLLAPSE_EVENT,onToggle);window.removeEventListener('storage',onStorage);};
 },[]);
 const rail=useRef<HTMLElement>(null),flyout=useRef<HTMLDivElement>(null),anchor=useRef<HTMLElement|null>(null),openTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),closeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const pointerRef=useRef<{prevX:number;prevY:number;x:number;y:number}>({prevX:0,prevY:0,x:0,y:0});
 const clearTimers=()=>{clearTimeout(openTimer.current);clearTimeout(closeTimer.current);};
 const dismiss=()=>{clearTimers();setMenu(null);};
 const movingTowardFlyout=()=>{
  if(!menu||!flyout.current)return false;
  const {prevX,prevY,x,y}=pointerRef.current;
  const dx=x-prevX;
  if(dx<=1)return false;
  const rect=flyout.current.getBoundingClientRect();
  if(x>=rect.left)return false;
  const dy=y-prevY;
  const projectedY=y+(dy/dx)*(rect.left-x);
  return projectedY>=rect.top-28&&projectedY<=rect.bottom+28;
 };
 const positionMenu=()=>{if(!flyout.current||!anchor.current)return;const box=anchor.current.getBoundingClientRect(),scale=anchor.current.offsetWidth>0?box.width/anchor.current.offsetWidth:1,width=flyout.current.offsetWidth*scale,height=Math.min(flyout.current.scrollHeight*scale,innerHeight-16);const top=Math.max(8,Math.min(box.top,innerHeight-height-8));setPosition({left:Math.max(8,Math.min(box.right-scale,innerWidth-width-8)),top,maxHeight:(innerHeight-16)/scale,transform:`scale(${scale})`,transformOrigin:'top left','--sidebar-anchor-top':`${(box.top-top)/scale}px`,'--sidebar-anchor-height':`${box.height/scale}px`} as CSSProperties);};
 const show=(key:string,node:HTMLElement,delay=100)=>{clearTimers();const effectiveDelay=delay>0&&menu&&menu!==key&&movingTowardFlyout()?280:delay;openTimer.current=setTimeout(()=>{anchor.current=node;window.dispatchEvent(new Event('myframe-navigation-menu-open'));setMenu(key);},effectiveDelay);};
 const closeSoon=(delay=200)=>{clearTimers();const effectiveDelay=movingTowardFlyout()?Math.max(delay,280):delay;closeTimer.current=setTimeout(()=>{if(!flyout.current?.matches(':hover')&&!flyout.current?.contains(document.activeElement))dismiss();},effectiveDelay);};
 useEscapeHandler(menu!==null,()=>{const restoreFocus=flyout.current?.contains(document.activeElement);dismiss();if(restoreFocus)anchor.current?.querySelector<HTMLElement>('button')?.focus();});
 useLayoutEffect(()=>{if(!menu)return;positionMenu();const observer=new ResizeObserver(positionMenu);if(anchor.current)observer.observe(anchor.current);return()=>observer.disconnect();},[menu]);
 useEffect(()=>{if(!menu)return;const onMove=(e:MouseEvent)=>{pointerRef.current={prevX:pointerRef.current.x||e.clientX,prevY:pointerRef.current.y||e.clientY,x:e.clientX,y:e.clientY};};window.addEventListener('mousemove',onMove,{passive:true});return()=>window.removeEventListener('mousemove',onMove);},[menu]);
 useEffect(()=>{const close=()=>dismiss();const scroll=(event:Event)=>{if(event.target instanceof Node&&flyout.current?.contains(event.target))return;dismiss();};window.addEventListener('resize',close);window.addEventListener('blur',close);window.addEventListener('myframe-player-menu-open',close);window.addEventListener('scroll',scroll,true);return()=>{clearTimers();window.removeEventListener('resize',close);window.removeEventListener('blur',close);window.removeEventListener('myframe-player-menu-open',close);window.removeEventListener('scroll',scroll,true);};},[]);
 useEffect(()=>{dismiss();},[page,activeDetail?.page,activeDetail?.view,arbitrationView]);
 function item(key:string){
  const children=onNavigateDetail?navigationChildren[key]:undefined,hasChildren=key==='arbitrations'||!!children?.length,expanded=menu===key;
  const current=page===key?navigationChild(activeDetail):undefined,label=en?navigationLabels[key]?.en:navigationLabels[key]?.zh;
  const subtitle=key==='arbitrations'?(arbitrationView==='history'?(en?'Run history':'运行历史'):arbitrationView==='schedule'?(en?'Schedule':'排期'):(en?'Alerts & favorites':'提醒与收藏')):current?.detail.page===key?(en?current.en:current.zh):undefined;
  const icon=navigationIcons[key];
  const select=()=>{if(key==='arbitrations')onArbitrationView?.('schedule');else if(children?.[0])onNavigateDetail?.(children[0].detail);onNavigate(key);dismiss();};
  const button=<button type="button" className={'navItem motionTabBtn'+(page===key?' active':'')+(hasChildren?' hasChildren':'')} title={label} aria-current={page===key?'page':undefined} aria-haspopup={hasChildren?'menu':undefined} aria-expanded={hasChildren?expanded:undefined} aria-controls={hasChildren?`nav-children-${key}`:undefined} onMouseEnter={()=>{if(!hasChildren){if(movingTowardFlyout())closeSoon(280);else dismiss();}}} onClick={select}>{page===key&&<TabPill layoutId="nav-active-pill" className="motionTabPill navActivePill"/>}<MaskIcon file={icon?.file} size={icon?.size} arbitration={key==='arbitrations'} bounty={key==='bounties'} routine={key==='routine'}/><span className="navigationLabel">{label}{hasChildren&&subtitle&&<small>{subtitle}</small>}</span></button>;
  if(!hasChildren)return <div className="navLeaf" key={key}>{button}</div>;
  return <div className={'navBranch'+(expanded?' is-open':'')} key={key} onMouseEnter={e=>show(key,e.currentTarget)} onMouseLeave={()=>closeSoon()} onFocus={e=>{if(e.target instanceof HTMLElement&&e.target.matches(':focus-visible'))show(key,e.currentTarget,0);}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)&&!flyout.current?.contains(e.relatedTarget))closeSoon();}} onKeyDown={e=>{if(e.key==='ArrowRight'){e.preventDefault();show(key,e.currentTarget,0);setTimeout(()=>flyout.current?.querySelector<HTMLElement>('button')?.focus(),20);}}}>{button}{createPortal(<AnimatePresence>{expanded&&<div key={`nav-flyout-${key}`} ref={flyout} className="navFlyoutShell" style={position} onMouseEnter={clearTimers} onMouseLeave={()=>closeSoon()} onFocus={clearTimers} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))closeSoon();}}><m.div id={`nav-children-${key}`} className="navFlyout" role="menu" aria-label={label} {...popoverMotionProps(reduced,'right')} onKeyDown={e=>{if(e.key==='ArrowLeft'){e.preventDefault();dismiss();anchor.current?.querySelector<HTMLElement>('button')?.focus();}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const nodes=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];const index=nodes.indexOf(document.activeElement as HTMLButtonElement);nodes[(index+(e.key==='ArrowDown'?1:-1)+nodes.length)%nodes.length]?.focus();}}}>{key==='arbitrations'?<>{(['schedule','history','preferences'] as const).map(view=><button type="button" role="menuitem" key={view} aria-current={page===key&&arbitrationView===view?'page':undefined} onClick={()=>{onArbitrationView?.(view);onNavigate(key);dismiss();}}>{view==='history'?<CounterClockwiseClockIcon/>:view==='schedule'?<CalendarIcon/>:<BellIcon/>}{view==='history'?(en?'Run history':'运行历史'):view==='schedule'?(en?'Schedule':'排期'):(en?'Alerts & favorites':'提醒与收藏')}</button>)}<div className="navFlyoutDivider" role="separator"/><button type="button" role="menuitem" className="navFlyoutAction" disabled={!native} title={native?(en?'Open or wake floating monitor':'唤醒置顶监控小窗'):(en?'Requires desktop app':'仅桌面版可用')} onClick={()=>{if(native)void invoke('arbitration_open_live').catch(()=>{});dismiss();}}><OpenInNewWindowIcon/><span>{en?'Floating monitor':'置顶小窗'}</span></button></>:children?.map(child=><button type="button" role="menuitem" key={child.detail.view} aria-current={page===key&&navigationDetailEqual(activeDetail,child.detail)?'page':undefined} onClick={()=>{onNavigateDetail?.(child.detail);onNavigate(key);dismiss();}}>{child.detail.page==='bounties'?(child.detail.view==='active'?<CalendarIcon/>:<BellIcon/>):<MaskIcon file={childIcons[child.detail.view]} size={child.detail.view==='finder'?'78%':undefined}/>}<span>{en?child.en:child.zh}</span></button>)}</m.div></div>}</AnimatePresence>,document.body)}</div>;
 }
 const badgeCount=todoTriggeredCount>0?todoTriggeredCount:todoReadyCount;
 return <aside ref={rail} className={'navigationV3'+(menu?' navigationMenuOpen':'')+(collapsed?' is-collapsed':'')}><div className="navHeaderBar"><PlayerCard onHelp={()=>onNavigate('help')}/><button type="button" className="navCollapseBtn" aria-label={collapsed?(en?'Expand navigation (Ctrl+B)':'展开导航栏 (Ctrl+B)'):(en?'Collapse navigation (Ctrl+B)':'折叠导航栏 (Ctrl+B)')} aria-expanded={!collapsed} title={collapsed?(en?'Expand navigation (Ctrl+B)':'展开导航栏 (Ctrl+B)'):(en?'Collapse navigation (Ctrl+B)':'折叠导航栏 (Ctrl+B)')} onClick={toggleCollapsed}>{collapsed?<ChevronRightIcon/>:<ChevronLeftIcon/>}</button></div><nav aria-label={en?'Main navigation':'主导航'}>{navigationGroups.map(group=><section className="navigationGroup" key={group.en} aria-label={en?group.en:group.zh}><h2>{en?group.en:group.zh}</h2>{group.pages.filter(key=>key!=='overview'||preferences.statsTabEnabled).map(item)}</section>)}</nav><div className="navigationFooter">{onToggleAssistant&&<div className="navLeaf navAssistantRow"><button type="button" className={'navItem motionTabBtn navAssistantItem'+(page==='ordis'||assistantOpen?' active':'')+(todoTriggeredCount>0?' hasLiveTodo':'')} title={ordisHidden&&onShowOrdis?(en?'Ordis · Cephalon Workspace (Ctrl+Shift+A · Right-click to summon floating Ordis)':'Ordis · 中枢工作台 (Ctrl+Shift+A · 右键呼出悬浮 Ordis)'):(en?'Ordis · Cephalon Workspace (Ctrl+Shift+A)':'Ordis · 中枢工作台 (Ctrl+Shift+A)')} aria-current={page==='ordis'?'page':undefined} onClick={()=>{dismiss();onNavigate('ordis');}} onContextMenu={e=>{if(ordisHidden&&onShowOrdis){e.preventDefault();dismiss();onShowOrdis();}}}>{page==='ordis'&&<TabPill layoutId="nav-active-pill" className="motionTabPill navActivePill"/>}<OrdisAvatar size={20} mood={todoTriggeredCount>0?'ready':'idle'} appearance={ordisAppearance} reduced={true} className="navOrdisIcon"/><span className="navigationLabel">Ordis</span>{badgeCount>0&&<m.span key={badgeCount} initial={reduced?false:{scale:0.82}} animate={{scale:1}} transition={MOTION_SPRINGS.tactile} className={'navCmdBadge'+(todoTriggeredCount>0?' is-mint':' is-gold')} aria-label={en?`${badgeCount} actionable goals`:`${badgeCount} 项可执行目标`}>{badgeCount}</m.span>}</button>{ordisHidden&&onShowOrdis&&<button type="button" className="navOrdisRestoreBtn" title={en?'Summon Floating Ordis':'呼出悬浮 Ordis'} aria-label={en?'Summon Floating Ordis':'呼出悬浮 Ordis'} onClick={()=>{dismiss();onShowOrdis();}}><OrdisAvatar size={22} mood={todoTriggeredCount>0?'ready':'idle'} appearance={ordisAppearance} reduced={true}/></button>}</div>}{item('settings')}</div></aside>;
}
