import {AnimatePresence,m} from 'motion/react';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {useMotion} from './MotionProvider';
import './plannerFilters.css';
export type PlannerFilterGroup={id:string;label:string;value:string;options:{value:string;label:string}[];change:(value:string)=>void};
export function PlannerFilterChoices({group,all}:{group:PlannerFilterGroup;all:string}){
 return <div className="plannerFilterChoices">{[{value:'',label:all},...group.options].map(option=><button type="button" key={option.value} aria-pressed={group.value===option.value} onClick={()=>group.change(option.value)}>{option.label}</button>)}</div>;
}
export function PlannerFilterSummary({groups,clear}:{groups:PlannerFilterGroup[];clear:string}){
 const {reduced}=useMotion();
 const active=groups.filter(g=>g.value);
 const chipTransition=reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}:{duration:0.15,ease:MOTION_EASE.outExpo};
 return (
  <AnimatePresence initial={false}>
   {active.length>0&&(
    <m.div
     key="planner-filter-summary"
     className="plannerFilterSummary"
     initial={reduced?{opacity:0}:{opacity:0,y:-4}}
     animate={{opacity:1,y:0}}
     exit={reduced?{opacity:0}:{opacity:0,y:-4}}
     transition={chipTransition}
    >
     <AnimatePresence initial={false}>
      {active.map(g=>(
       <m.button
        type="button"
        key={g.id}
        aria-label={clear+' '+g.label}
        initial={reduced?{opacity:0}:{opacity:0,scale:0.94}}
        animate={{opacity:1,scale:1}}
        exit={reduced?{opacity:0}:{opacity:0,scale:0.94}}
        transition={chipTransition}
        onClick={()=>g.change('')}
       >
        <small>{g.label}</small>
        <span>{g.options.find(o=>o.value===g.value)?.label}</span>
        <i aria-hidden="true">×</i>
       </m.button>
      ))}
     </AnimatePresence>
     <button type="button" className="clear" onClick={()=>groups.forEach(g=>g.change(''))}>{clear}</button>
    </m.div>
   )}
  </AnimatePresence>
 );
}
export function PlannerFilterPanel({groups,en,onClose,title}:{groups:PlannerFilterGroup[];en:boolean;onClose:()=>void;title?:string}){
 const activeCount=groups.filter(g=>!!g.value).length;
 const heading=title??(en?'Filters':'筛选条件');
 return (
  <section className="plannerFilterPanel" aria-label={heading}>
   <header className="plannerFilterHeader">
    <strong>
     {heading}
     {activeCount>0&&<span className="plannerFilterBadge">{activeCount}</span>}
    </strong>
    <div className="plannerFilterHeaderActions">
     {activeCount>0&&(
      <button
       type="button"
       className="plannerFilterReset"
       onClick={()=>groups.forEach(g=>{if(g.value)g.change('');})}
      >
       {en?'Reset all':'重置全部'}
      </button>
     )}
     <button
      type="button"
      className="plannerFilterClose"
      aria-label={en?'Close filters':'关闭筛选'}
      title={en?'Close filters':'关闭筛选'}
      onClick={onClose}
     >
      ×
     </button>
    </div>
   </header>
   <div className="plannerFilterGroups">
    {groups.map(group=>(
     <div key={group.id}>
      <span>{group.label}</span>
      <PlannerFilterChoices group={group} all={en?'All':'全部'}/>
     </div>
    ))}
   </div>
  </section>
 );
}
