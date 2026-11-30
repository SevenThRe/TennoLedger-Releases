import {useEffect,useId,useRef,useState} from 'react';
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

type FoundryFilterPanelProps={
 filters:Filters;
 onChange:(next:Filters)=>void;
 en:boolean;
 showLabel?:boolean;
 hidden?:boolean;
 allowedKeys?:readonly (keyof Filters)[];
};

export default function FoundryFilterPanel({
 filters,
 onChange,
 en,
 showLabel=true,
 hidden=false,
 allowedKeys,
}:FoundryFilterPanelProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const [open,setOpen]=useState(false);
 const rootRef=useRef<HTMLDivElement>(null);
 const triggerRef=useRef<HTMLButtonElement>(null);
 const panelId=useId();

 const activeCount=countActiveFilters(filters);
 const definitions=allowedKeys
  ?FOUNDRY_FILTER_DEFINITIONS.filter(def=>allowedKeys.includes(def.key))
  :FOUNDRY_FILTER_DEFINITIONS;

 useEffect(()=>{
  if(hidden)setOpen(false);
 },[hidden]);

 useEffect(()=>{
  if(!open)return;
  const onPointerDown=(event:PointerEvent)=>{
   if(!rootRef.current?.contains(event.target as Node))setOpen(false);
  };
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.key!=='Escape')return;
   event.preventDefault();
   event.stopPropagation();
   setOpen(false);
   triggerRef.current?.focus();
  };
  document.addEventListener('pointerdown',onPointerDown);
  document.addEventListener('keydown',onKeyDown,true);
  return()=>{
   document.removeEventListener('pointerdown',onPointerDown);
   document.removeEventListener('keydown',onKeyDown,true);
  };
 },[open]);

 return (
  <div className="foundryFilterPopover" ref={rootRef} hidden={hidden}>
   <button
    ref={triggerRef}
    type="button"
    className={'foundryFilterTrigger'+(open||activeCount>0?' active':'')}
    title={L('筛选','Filters')}
    aria-label={L('筛选','Filters')}
    aria-expanded={open}
    aria-controls={open?panelId:undefined}
    onClick={()=>setOpen(v=>!v)}
   >
    <img src="/reference/ui/filter.png" alt=""/>
    {showLabel&&<span>{L('筛选','Filters')}</span>}
    {activeCount>0&&<b className="foundryFilterCount" aria-label={L(`已启用 ${activeCount} 项筛选`,`${activeCount} active filters`)}>{activeCount}</b>}
   </button>
   {open&&!hidden&&(
    <div id={panelId} className="foundryFilterBody" role="group" aria-label={L('铸造厂筛选','Foundry filters')}>
     <div className="foundryFilterHeader">
      <strong>{L('筛选条件','Filters')}</strong>
      <div className="foundryFilterHeaderActions">
       {activeCount>0&&(
        <button type="button" className="foundryFilterHeaderClear" onClick={()=>onChange(clearFilters())}>
         {L('清空','Clear')}
        </button>
       )}
       <button
        type="button"
        className="foundryFilterClose"
        aria-label={L('关闭筛选','Close filters')}
        title={L('关闭筛选','Close filters')}
        onClick={()=>{
         setOpen(false);
         triggerRef.current?.focus();
        }}
       >
        ×
       </button>
      </div>
     </div>
     <div className="foundryFilterGroups">
      {definitions.map(def=>{
       const groupLabel=L(def.zh,def.en);
       const yesLabel=en?(def.yesEn??'Yes'):(def.yesZh??'是');
       const noLabel=en?(def.noEn??'No'):(def.noZh??'否');
       return (
        <fieldset key={def.key}>
         <legend>{groupLabel}</legend>
         <div>
          {(['yes','no'] as Tri[]).map((val,idx)=>{
           const optionLabel=idx===0?yesLabel:noLabel;
           const chosen=filters[def.key]===val;
           return (
            <button
             key={val}
             type="button"
             className={chosen?'chosen':''}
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
    </div>
   )}
  </div>
 );
}

type FoundryFilterSummaryProps={
 filters:Filters;
 onChange:(next:Filters)=>void;
 en:boolean;
};

export function FoundryFilterSummary({filters,onChange,en}:FoundryFilterSummaryProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const entries=activeFilterEntries(filters);
 if(!entries.length)return null;

 return (
  <div className="foundryFilterSummary" role="region" aria-label={L('已启用筛选','Active filters')}>
   {entries.map(entry=>{
    const chipLabel=foundryFilterChipLabel(entry.key,entry.value,en);
    return (
     <button
      key={entry.key}
      type="button"
      className="foundryFilterChip"
      title={L('移除筛选：','Remove filter: ')+chipLabel}
      onClick={()=>onChange({...filters,[entry.key]:'all'})}
     >
      <span>{chipLabel}</span>
      <span className="foundryFilterChipClose" aria-hidden="true">×</span>
     </button>
    );
   })}
   <button
    type="button"
    className="foundryFilterClear"
    onClick={()=>onChange(clearFilters())}
   >
    {L('清空全部','Clear all')}
   </button>
  </div>
 );
}
