import {useCallback,useState,useEffect,useRef,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import PanelIcon from './PanelIcon';
import {railTime} from './worldRailModel';
import {useWorld,worldQA} from './WorldProvider';
import {native} from './api';
import {duviriCycle} from './arbitrationModel';
import {stateZh,toggleValue} from './worldModel';
import {useEscapeHandler} from './escapeStack';
import './worldCycles.css';
const CYCLE_POPOVER_WIDTH=196;
const CYCLE_POPOVER_EST_HEIGHT=132;
export function computeCyclePopoverStyle(rect:Pick<DOMRect,'left'|'right'|'top'|'bottom'>,viewportWidth:number,viewportHeight:number):CSSProperties{
 const margin=8;
 const maxLeft=Math.max(margin,viewportWidth-CYCLE_POPOVER_WIDTH-margin);
 const preferredLeft=rect.left+CYCLE_POPOVER_WIDTH<=viewportWidth-margin?rect.left:rect.right-CYCLE_POPOVER_WIDTH;
 const left=Math.max(margin,Math.min(preferredLeft,maxLeft));
 const openAbove=rect.bottom+4+CYCLE_POPOVER_EST_HEIGHT>viewportHeight-margin&&rect.top-4-CYCLE_POPOVER_EST_HEIGHT>=margin;
 return {
  position:'fixed',
  left,
  right:'auto',
  ...(openAbove?{top:'auto',bottom:Math.max(margin,viewportHeight-rect.top+4)}:{top:Math.max(margin,rect.bottom+4),bottom:'auto'}),
  width:CYCLE_POPOVER_WIDTH,
  zIndex:'var(--z-popover, 1100)',
 };
}
export default function WorldCycles({now}:{now:number}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh,world=useWorld(),[open,setOpen]=useState<string|null>(null),[error,setError]=useState(''),[popoverStyle,setPopoverStyle]=useState<CSSProperties|undefined>(undefined);
 const root=useRef<HTMLElement>(null),popoverRef=useRef<HTMLDivElement>(null),triggerRefs=useRef<Map<string,HTMLButtonElement>>(new Map());
 useEscapeHandler(open!==null,()=>setOpen(null));
 const updatePopoverPosition=useCallback((cycleId:string|null)=>{
  if(!cycleId||typeof window==='undefined'){setPopoverStyle(undefined);return;}
  const trigger=triggerRefs.current.get(cycleId);
  if(!trigger){setPopoverStyle(undefined);return;}
  setPopoverStyle(computeCyclePopoverStyle(trigger.getBoundingClientRect(),window.innerWidth,window.innerHeight));
 },[]);
 useEffect(()=>{
  if(!open){setPopoverStyle(undefined);return;}
  updatePopoverPosition(open);
  const reposition=()=>updatePopoverPosition(open);
  window.addEventListener('resize',reposition);
  window.addEventListener('scroll',reposition,true);
  return()=>{window.removeEventListener('resize',reposition);window.removeEventListener('scroll',reposition,true);};
 },[open,updatePopoverPosition]);
 useEffect(()=>{const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!root.current?.contains(event.target)&&!popoverRef.current?.contains(event.target))setOpen(null);};window.addEventListener('pointerdown',outside);return()=>{window.removeEventListener('pointerdown',outside);};},[]);
 const p=world.status.subscriptions,order=['earth','cetus','vallis','cambion','zariman'],names:Record<string,string>=en?{earth:'Earth',cetus:'Cetus',vallis:'Orb Vallis',cambion:'Cambion Drift',zariman:'Zariman'}:{earth:'地球',cetus:'希图斯',vallis:'奥布山谷',cambion:'魔胎之境',zariman:'扎里曼'},locations:Record<string,string>=en?{earth:'Earth',cetus:'Plains of Eidolon',vallis:'Venus',cambion:'Deimos',zariman:'Faction control'}:{earth:'地球',cetus:'夜灵平野',vallis:'金星',cambion:'火卫二',zariman:'阵营控制'},cycleIcons:Record<string,string>={earth:'/reference/ui/earth.png',cetus:'/reference/ui/earth.png',vallis:'/reference/ui/venus.png',cambion:'/reference/ui/deimos.png',zariman:'/syndicates/ZarimanSyndicate.png'},duviri=duviriCycle(now);
 const label=(state:string)=>en?state.charAt(0).toUpperCase()+state.slice(1):stateZh[state]??state;
 const time=(end:string)=>railTime(end,now);
 const soon=(end:string)=>{const left=Date.parse(end)-now;return Number.isFinite(left)&&left>0&&left<300000;};
 const toggle=async(id:string)=>{try{await world.save({...p,cycleStates:toggleValue(p.cycleStates,id)});setError('');}catch(e){setError(String(e));}};
 const sortedCycles=world.status.cycles.filter(c=>c.id!=='duviri').slice().sort((a,b)=>(order.indexOf(a.id)<0?order.length:order.indexOf(a.id))-(order.indexOf(b.id)<0?order.length:order.indexOf(b.id)));
 const openCycle=open?sortedCycles.find(c=>c.id===open)??null:null;
 const openTitle=openCycle?(names[openCycle.id]??openCycle.name):'';
 const popoverNode=openCycle?(
  <div ref={popoverRef} className="sharedCycleOptions" style={popoverStyle} role="region" aria-label={openTitle+L(' 提醒',' alerts')}>
   <div className="sharedCyclePopupHeader">
    <strong>{openTitle}{L(' 提醒',' alerts')}</strong>
    <button type="button" className="sharedCycleClose" aria-label={L('关闭','Close')} onClick={()=>setOpen(null)}><PanelIcon name="close"/></button>
   </div>
   <p className="sharedCyclePopupHint">{openCycle.id==='zariman'?L('当以下阵营接管时提醒我','Notify me when these factions take control'):L('在以下阶段开始前提醒我','Notify me before these phases begin')}</p>
   <div className="sharedCycleChecks">
    {[openCycle.state,openCycle.nextState].filter((s,i,a)=>a.indexOf(s)===i).map(state=>{
     const checked=p.cycleStates.includes(`${openCycle.id}:${state}`);
     return <label key={state} className={checked?'checked':''}><input type="checkbox" disabled={world.busy} checked={checked} onChange={()=>void toggle(`${openCycle.id}:${state}`)}/><span>{label(state)}</span></label>;
    })}
   </div>
  </div>
 ):null;
 return <section ref={root} className="sharedWorldCycles"><h3>{L('世界周期','World cycles')}</h3>{error&&<p role="alert">{error}</p>}<div className="sharedCycleGrid">{sortedCycles.map(c=>{const activeStates=p.cycleStates.filter(s=>s.startsWith(c.id+':')).map(s=>label(s.slice(c.id.length+1)));const alertOn=activeStates.length>0;const isSoon=soon(c.expiry);const title=names[c.id]??c.name;return <article className={'sharedCycle '+c.state+(alertOn?' alertEnabled':'')} key={c.id}><img src={cycleIcons[c.id]??'/reference/ui/world.png'} className={c.id==='zariman'?'sharedCycleZarimanIcon':undefined} alt=""/><div className="sharedCycleIdentity"><strong>{title}</strong><small>{locations[c.id]??c.name}</small></div><button ref={el=>{if(el)triggerRefs.current.set(c.id,el);else triggerRefs.current.delete(c.id);}} type="button" aria-label={L('周期提醒 ','Cycle reminders ')+title} aria-expanded={open===c.id} title={alertOn?`${title}${L('提醒：',' alerts: ')}${activeStates.join(en?', ':'、')}`:`${title}${L('提醒：未开启',' alerts: Off')}`} className={'sharedCycleBell'+(alertOn?' enabled':'')+(open===c.id?' selected':'')} disabled={!world.loaded||world.busy||!native&&!worldQA} onClick={()=>setOpen(open===c.id?null:c.id)}><PanelIcon name={alertOn?'bellActive':'bell'}/></button><span className={c.state}>{label(c.state)}</span><time className={isSoon?'soon':''}>{isSoon&&<PanelIcon name="clock"/>}{time(c.expiry)}</time></article>;})}<article className="sharedDuviri"><img src="/reference/ui/duviriExperience.png" alt=""/><div><strong>{L('双衍王境','Duviri')}</strong><time className={soon(duviri.expiry)?'soon':''}>{soon(duviri.expiry)&&<PanelIcon name="clock"/>}{time(duviri.expiry)}</time><span><b data-spiral={duviri.state}>{label(duviri.state)}</b>, {L('下个','next')} <b data-spiral={duviri.nextState}>{label(duviri.nextState)}</b></span></div></article></div>{!world.status.cycles.length&&<small>{!native&&!worldQA?L('在桌面程序中查看实时周期','Open the desktop app for live cycles'):world.status.error?L('世界周期暂不可用','World cycles unavailable'):L('正在读取世界周期…','Loading world cycles…')}</small>}{popoverNode&&(typeof document!=='undefined'?createPortal(popoverNode,document.body):popoverNode)}</section>;
}
