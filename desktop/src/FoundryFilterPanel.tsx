import {type CSSProperties,type RefObject} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {useEscapeHandler} from './escapeStack';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {useMotion} from './MotionProvider';
import {
 activeFilterEntries,
 clearFilters,
 countActiveFilters,
 FOUNDRY_FILTER_DEFINITIONS,
 foundryFilterChipLabel,
 toggle,
 type Filters,
 type Tri,
} from './filterModel';
import './foundryFilterPanel.css';

export type FoundryFilterTriggerProps={
 filters:Filters;
 open:boolean;
 onToggle:()=>void;
 panelId:string;
 en:boolean;
 showLabel?:boolean;
 hidden?:boolean;
 triggerRef?:RefObject<HTMLButtonElement|null>;
};

export function FoundryFilterTrigger({
 filters,
 open,
 onToggle,
 panelId,
 en,
 showLabel=true,
 hidden=false,
 triggerRef,
}:FoundryFilterTriggerProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const activeCount=countActiveFilters(filters);
 if(hidden)return null;

 return (
  <button
   ref={triggerRef}
   type="button"
   className={'foundryFilterTrigger'+(activeCount>0?' active':'')+(open?' open':'')}
   title={L('筛选','Filters')}
   aria-label={L('筛选','Filters')}
   aria-expanded={open}
   aria-controls={open?panelId:undefined}
   onClick={onToggle}
  >
   <span className="foundryFilterTriggerIcon" aria-hidden="true"/>
   {showLabel&&<span>{L('筛选','Filters')}</span>}
   {activeCount>0&&(
    <b
     className="foundryFilterCount"
     aria-label={L(`已启用 ${activeCount} 项筛选`,`${activeCount} active filters`)}
    >
     {activeCount}
    </b>
   )}
  </button>
 );
}

export type FoundryFilterPanelProps={
 filters:Filters;
 onChange:(next:Filters)=>void;
 open:boolean;
 onClose:()=>void;
 panelId:string;
 en:boolean;
 hidden?:boolean;
 allowedKeys?:readonly (keyof Filters)[];
};

export default function FoundryFilterPanel({
 filters,
 onChange,
 open,
 onClose,
 panelId,
 en,
 hidden=false,
 allowedKeys,
}:FoundryFilterPanelProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const {reduced,durations}=useMotion();
 const activeCount=countActiveFilters(filters);
 const definitions=allowedKeys
  ?FOUNDRY_FILTER_DEFINITIONS.filter(def=>allowedKeys.includes(def.key))
  :FOUNDRY_FILTER_DEFINITIONS;

 useEscapeHandler(open&&!hidden,onClose);

 const panelTransition=reduced
  ?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}
  :{duration:durations.t2Enter||0.18,ease:MOTION_EASE.outExpo};

 return (
  <AnimatePresence initial={false}>
   {open&&!hidden&&(
    <m.section
     key="foundry-filter-panel"
     id={panelId}
     className="foundryFilterPanel"
     aria-label={L('筛选铸造厂','Filter foundry')}
     initial={reduced?{opacity:0}:{opacity:0,y:-6,clipPath:'inset(0 0 100% 0 round 10px)'}}
     animate={reduced?{opacity:1}:{opacity:1,y:0,clipPath:'inset(0 0 0% 0 round 10px)'}}
     exit={reduced?{opacity:0}:{opacity:0,y:-4,clipPath:'inset(0 0 100% 0 round 10px)'}}
     transition={panelTransition}
    >
     <div className="foundryFilterHeader">
      <strong>
       {L('筛选铸造厂','Filter foundry')}
       {activeCount>0&&<span className="foundryFilterHeaderCount">{activeCount}</span>}
      </strong>
      <div className="foundryFilterHeaderActions">
       {activeCount>0&&(
        <button
         type="button"
         className="foundryFilterHeaderClear"
         onClick={()=>onChange(clearFilters())}
        >
         {L('重置全部','Reset all')}
        </button>
       )}
       <button
        type="button"
        className="foundryFilterClose"
        onClick={onClose}
       >
        <span className="foundryFilterCloseGlyph" aria-hidden="true">×</span>
        <span>{L('关闭筛选','Close filters')}</span>
       </button>
      </div>
     </div>
     <div className="foundryFilterGroups">
      {definitions.map((def,idx)=>{
       const groupLabel=L(def.zh,def.en);
       const yesLabel=en?(def.yesEn??'Yes'):(def.yesZh??'是');
       const noLabel=en?(def.noEn??'No'):(def.noZh??'否');
       return (
        <fieldset key={def.key} className="foundryFilterGroup motionStaggerItem" style={{'--stagger-i':idx} as CSSProperties}>
         <legend>
          <span className="foundryFilterGroupHeading">
           <span className={`foundryFilterSymbol foundryFilterSymbol-${def.key}`} aria-hidden="true"/>
           <span>{groupLabel}</span>
          </span>
         </legend>
         <div className="foundryFilterGroupOptions">
          {(['yes','no'] as Tri[]).map((val,idx)=>{
           const optionLabel=idx===0?yesLabel:noLabel;
           const chosen=filters[def.key]===val;
           return (
            <button
             key={val}
             type="button"
             className={chosen?'chosen':undefined}
             aria-label={`${groupLabel} · ${optionLabel}`}
             aria-pressed={chosen}
             onClick={()=>onChange({...filters,[def.key]:toggle(filters[def.key],val)})}
            >
             {optionLabel}
            </button>
           );
          })}
         </div>
        </fieldset>
       );
      })}
     </div>
    </m.section>
   )}
  </AnimatePresence>
 );
}

export {FoundryFilterPanel as FoundryFilterDrawer};

type FoundryFilterSummaryProps={
 filters:Filters;
 onChange:(next:Filters)=>void;
 en:boolean;
};

export function FoundryFilterSummary({filters,onChange,en}:FoundryFilterSummaryProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();
 const entries=activeFilterEntries(filters);
 const chipTransition=reduced
  ?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}
  :{duration:0.15,ease:MOTION_EASE.outExpo};

 return (
  <AnimatePresence initial={false}>
   {entries.length>0&&(
    <m.div
     key="foundry-filter-summary"
     className="foundryFilterSummary"
     role="region"
     aria-label={L('已启用筛选','Active filters')}
     initial={reduced?{opacity:0}:{opacity:0,y:-4}}
     animate={{opacity:1,y:0}}
     exit={reduced?{opacity:0}:{opacity:0,y:-4}}
     transition={chipTransition}
    >
     <AnimatePresence initial={false}>
      {entries.map(entry=>{
       const def=FOUNDRY_FILTER_DEFINITIONS.find(item=>item.key===entry.key);
       const chipLabel=foundryFilterChipLabel(entry.key,entry.value,en);
       const groupPrefix=def?L(def.zh,def.en):'';
       const valueLabel=def
        ?(entry.value==='yes'?(en?(def.yesEn??'Yes'):(def.yesZh??'是')):(en?(def.noEn??'No'):(def.noZh??'否')))
        :chipLabel;
       return (
        <m.button
         key={entry.key}
         type="button"
         className="foundryFilterChip"
         title={L('移除筛选：','Remove filter: ')+chipLabel}
         initial={reduced?{opacity:0}:{opacity:0,scale:0.94}}
         animate={{opacity:1,scale:1}}
         exit={reduced?{opacity:0}:{opacity:0,scale:0.94}}
         transition={chipTransition}
         onClick={()=>onChange({...filters,[entry.key]:'all'})}
        >
         {groupPrefix&&<small>{groupPrefix}</small>}
         <span>{valueLabel}</span>
         <span className="foundryFilterChipClose" aria-hidden="true">×</span>
        </m.button>
       );
      })}
     </AnimatePresence>
     <button
      type="button"
      className="foundryFilterClear"
      onClick={()=>onChange(clearFilters())}
     >
      {L('清空筛选','Clear filters')}
     </button>
    </m.div>
   )}
  </AnimatePresence>
 );
}
