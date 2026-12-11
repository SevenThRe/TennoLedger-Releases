import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {
 circuitIncarnonProgress,
 circuitWarframeProgress,
 normalizeCircuitKey,
 resolveCircuitCatalogItem,
 type CircuitCatalogItem,
 type CircuitIncarnonProgress,
 type CircuitPartState,
 type CircuitWarframeProgress,
} from './circuitStatus';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {buildFoundryCraftIndex} from './pendingFoundryModel';
import {evaluateCircuitTrackProgress,evaluateRoutineUnlocks} from './routineModel';
import {fetchJsonCached} from './staticDataCache';
import {computeTooltipPosition} from './filterModel';
import {popoverMotionProps,useMotion} from './MotionProvider';
import Artwork from './Artwork';
import type {CircuitSchedule} from './worldModel';
import {countdown} from './worldModel';
import './circuitPanel.css';

type HoverEntry={
 anchor:HTMLElement;
 kind:'warframe'|'incarnon';
 rawName:string;
 displayName:string;
 subtitle:string|null;
 item?:CircuitCatalogItem;
 warframe?:CircuitWarframeProgress;
 incarnon?:CircuitIncarnonProgress;
};

function partStateLabel(state:CircuitPartState,builtCount:number,blueprintCount:number,remainingText:string|null,en:boolean):string{
 switch(state){
  case 'built':return en?`Built ×${builtCount}`:`已制成 ×${builtCount}`;
  case 'claimable':return en?'Ready to claim':'待领取';
  case 'crafting':return remainingText?(en?`Crafting · ${remainingText}`:`锻造中 · ${remainingText}`):(en?'Crafting':'锻造中');
  case 'blueprint':return en?`Blueprint ×${blueprintCount}`:`蓝图 ×${blueprintCount}`;
  case 'missing':return en?'Missing':'未拥有';
 }
}

function warframeSummaryBadge(p:CircuitWarframeProgress,en:boolean):{label:string;tone:string}{
 if(p.mastered&&p.subsumed)return {label:en?'Mastered · Subsumed':'已精通 · 已吞噬',tone:'complete'};
 if(p.mastered)return {label:en?'Mastered':'已精通',tone:'complete'};
 if(p.subsumed)return {label:en?'Subsumed':'已吞噬',tone:'complete'};
 if(p.owned)return {label:en?'Owned':'已拥有',tone:'owned'};
 if(p.craftPhase==='claimable')return {label:en?'Ready to claim':'本体待领取',tone:'claimable'};
 if(p.craftPhase==='crafting'||p.craftPhase==='unknown'){
  return {label:p.craftRemainingText?(en?`Crafting · ${p.craftRemainingText}`:`锻造中 · ${p.craftRemainingText}`):(en?'Crafting':'锻造中'),tone:'crafting'};
 }
 if(p.partClaimable&&p.partActivelyCrafting)return {label:en?`Parts ready / crafting (${p.ownedPartsCount}/${p.totalPartsCount})`:`部件待领 / 锻造中 (${p.ownedPartsCount}/${p.totalPartsCount})`,tone:'claimable'};
 if(p.partClaimable)return {label:en?`Part ready to claim (${p.ownedPartsCount}/${p.totalPartsCount})`:`部件待领取 (${p.ownedPartsCount}/${p.totalPartsCount})`,tone:'claimable'};
 if(p.partActivelyCrafting)return {label:en?`Parts crafting (${p.ownedPartsCount}/${p.totalPartsCount})`:`部件锻造中 (${p.ownedPartsCount}/${p.totalPartsCount})`,tone:'crafting'};
 if(p.totalPartsCount>0&&p.ownedPartsCount===p.totalPartsCount)return {label:en?`All parts ready (${p.totalPartsCount}/${p.totalPartsCount})`:`部件齐全 (${p.totalPartsCount}/${p.totalPartsCount})`,tone:'ready'};
 if(p.ownedPartsCount>0)return {label:en?`Parts ${p.ownedPartsCount}/${p.totalPartsCount}`:`已有部件 ${p.ownedPartsCount}/${p.totalPartsCount}`,tone:'partial'};
 return {label:en?'Not collected':'未收集',tone:'none'};
}

function CircuitGlyph({kind,isPart=false}:{kind:'check'|'claimable'|'crafting'|'incarnon';isPart?:boolean}){
 if(kind==='check'){
  return (
   <svg className="circuitGlyphSvg" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.6 8.3 6.6 11.3 12.4 5.1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
   </svg>
  );
 }
 if(kind==='claimable'){
  return (
   <svg className="circuitGlyphSvg" viewBox="0 0 22 22" aria-hidden="true">
    {isPart?(
     <circle cx="11" cy="11" r="9.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3.2 2.2" opacity="0.82"/>
    ):(
     <polygon points="11,1.6 19.4,6.4 19.4,15.6 11,20.4 2.6,15.6 2.6,6.4" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
    )}
    <path d="M6.8 11.2 9.7 14.1 15.5 8.1" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"/>
   </svg>
  );
 }
 if(kind==='crafting'){
  return (
   <svg className="circuitGlyphSvg" viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="11" cy="11" r="8.6" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.55" strokeDasharray={isPart?'2.8 2':undefined}/>
    <path d="M8.1 6.7h5.8M8.1 15.3h5.8M9 6.7v1.7c0 1.1 2 1.8 2 2.6s-2 1.5-2 2.6v1.7M13 6.7v1.7c0 1.1-2 1.8-2 2.6s2 1.5 2 2.6v1.7" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round"/>
   </svg>
  );
 }
 return (
  <svg className="circuitGlyphSvg" viewBox="0 0 18 18" aria-hidden="true">
   <polygon points="9,1.8 15.2,9 9,16.2 2.8,9" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
   <circle cx="9" cy="9" r="2.2" fill="currentColor"/>
  </svg>
 );
}

function incarnonSummaryBadge(p:CircuitIncarnonProgress,en:boolean):{label:string;tone:string}{
 if(p.installed)return {label:en?'Incarnon installed':'已安装灵化',tone:'complete'};
 if(p.adapterOwned)return {label:en?`Adapter owned ×${p.adapterCount}`:`拥有灵化之源 ×${p.adapterCount}`,tone:'owned'};
 if(p.weaponCrafting)return {label:en?'Host weapon crafting':'适用武器锻造中',tone:'crafting'};
 if(p.weaponOwned)return {label:en?'Host weapon owned':'已拥有适用武器',tone:'partial'};
 return {label:en?'Not owned':'未拥有',tone:'none'};
}

function CircuitHoverTooltip({entry,hasSnapshot,en}:{entry:HoverEntry|null;hasSnapshot:boolean;en:boolean}){
 const motion = useMotion(); const {reduced} = motion;
 const tipRef=useRef<HTMLDivElement>(null);
 const [pos,setPos]=useState<{left:number;top:number;placement:'top'|'bottom'}>({left:8,top:8,placement:'top'});

 useLayoutEffect(()=>{
  if(!entry||!entry.anchor.isConnected)return;
  const rect=entry.anchor.getBoundingClientRect();
  const el=tipRef.current;
  const width=el?.offsetWidth||264;
  const height=el?.offsetHeight||180;
  setPos(computeTooltipPosition(
   {left:rect.left,top:rect.top,width:rect.width,height:rect.height,bottom:rect.bottom},
   {width,height},
   {width:window.innerWidth,height:window.innerHeight},
   10,
   8,
  ));
 },[entry]);

 if(typeof document==='undefined')return null;

 return createPortal(
  <AnimatePresence>
   {entry&&entry.anchor.isConnected&&(()=>{
    const badge=entry.kind==='warframe'&&entry.warframe
     ?warframeSummaryBadge(entry.warframe,en)
     :entry.incarnon
      ?incarnonSummaryBadge(entry.incarnon,en)
      :{label:en?'Unknown':'未知',tone:'none'};

    return (
     <m.div
      key="circuit-hover-tooltip"
      ref={tipRef}
      className="circuitTooltip"
      role="tooltip"
      data-placement={pos.placement}
      style={{left:pos.left,top:pos.top}}
      {...popoverMotionProps(motion,pos.placement)}
     >
      <div className="circuitTooltipHead">
       <div className="circuitTooltipArt">
        <Artwork item={entry.item}/>
       </div>
       <div className="circuitTooltipTitle">
        <strong>{entry.displayName}</strong>
        {entry.subtitle&&<small>{entry.subtitle}</small>}
       </div>
       <span className={'circuitTooltipPill is-'+badge.tone}>{badge.label}</span>
      </div>

      {!hasSnapshot?(
       <p className="circuitTooltipHint">{en?'Sync game inventory to track owned parts and crafting status':'同步游戏库存后显示拥有与部件进度'}</p>
      ):entry.kind==='warframe'&&entry.warframe?(
       <div className="circuitTooltipBody">
        {(entry.warframe.owned||entry.warframe.mastered||entry.warframe.subsumed)&&(
         <div className="circuitTooltipFlags">
          {entry.warframe.owned&&<span className="circuitFlag is-owned"><img src="/reference/ui/tick.png" alt="" className="circuitUiIcon"/>{en?`In Arsenal ×${entry.warframe.ownedCount}`:`仓库拥有 ×${entry.warframe.ownedCount}`}</span>}
          {entry.warframe.mastered&&<span className="circuitFlag is-complete">{en?'Mastered':'已精通'}</span>}
          {entry.warframe.subsumed&&<span className="circuitFlag is-helminth">{en?'Subsumed':'已吞噬'}</span>}
         </div>
        )}

        {entry.warframe.craftPhase&&(
         <div className={'circuitTooltipCraft is-'+entry.warframe.craftPhase}>
          <img src={entry.warframe.craftPhase==='claimable'?'/reference/ui/tick.png':'/reference/ui/time.png'} alt="" className="circuitUiIcon is-md"/>
          <span>
           {entry.warframe.craftPhase==='claimable'
            ?(en?'Warframe ready to claim in Foundry':'战甲已在铸造台制作完成，待领取')
            :entry.warframe.craftRemainingText
             ?(en?`Warframe crafting · ${entry.warframe.craftRemainingText} left`:`战甲本体锻造中 · 剩余 ${entry.warframe.craftRemainingText}`)
             :(en?'Warframe crafting in Foundry':'战甲本体锻造中')}
          </span>
         </div>
        )}

        {entry.warframe.parts.length>0&&(
         <div className="circuitTooltipSection">
          <div className="circuitTooltipSectionHead">
           <span>{en?'Components & blueprints':'部件与蓝图'}</span>
           <b>{entry.warframe.ownedPartsCount} / {entry.warframe.totalPartsCount} ({Math.round(entry.warframe.ownedPartsCount/entry.warframe.totalPartsCount*100)}%)</b>
          </div>
          <div className="circuitPartRows">
           {entry.warframe.parts.map(part=>(
            <div key={part.id} className={'circuitPartRow is-'+part.state}>
             <i className="circuitPartDot" aria-hidden="true"/>
             <span className="circuitPartName">{en?part.name:part.zh}</span>
             <span className="circuitPartState">{partStateLabel(part.state,part.builtCount,part.blueprintCount,part.remainingText,en)}</span>
            </div>
           ))}
          </div>
          <div className="circuitTooltipBar" aria-hidden="true">
           <span className={'circuitTooltipBarFill is-'+entry.warframe.tone} style={{transform:`scaleX(${Math.max(0,Math.min(1,entry.warframe.fillPercent/100))})`}}/>
          </div>
         </div>
        )}
       </div>
      ):entry.incarnon?(
       <div className="circuitTooltipBody">
        <div className="circuitTooltipSection">
         <div className="circuitTooltipSectionHead">
          <span>{en?'Incarnon Genesis':'灵化之源'}</span>
          <b>
           {entry.incarnon.installed
            ?(en?'Installed':'已安装')
            :entry.incarnon.adapterOwned
             ?(en?`Owned ×${entry.incarnon.adapterCount}`:`库存 ×${entry.incarnon.adapterCount}`)
             :(en?'Not owned':'未拥有')}
          </b>
         </div>
         {entry.incarnon.variants.length>0&&(
          <div className="circuitPartRows">
           {entry.incarnon.variants.map(v=>{
            const stateClass=v.installed?'built':v.craftPhase==='claimable'?'claimable':v.craftPhase?'crafting':v.owned?'blueprint':'missing';
            const stateText=v.installed
             ?(en?'Incarnon installed':'已安装灵化')
             :v.craftPhase==='claimable'
              ?(en?'Ready to claim':'待领取')
              :v.craftPhase
               ?(v.craftRemainingText?(en?`Crafting · ${v.craftRemainingText}`:`锻造中 · ${v.craftRemainingText}`):(en?'Crafting':'锻造中'))
               :v.owned
                ?(v.mastered?(en?'Owned · Mastered':'已拥有 · 已精通'):(en?'Owned':'已拥有'))
                :v.mastered
                 ?(en?'Mastered (sold)':'已精通（已售出）')
                 :(en?'Not owned':'未拥有');
            return (
             <div key={v.id} className={'circuitPartRow is-'+stateClass}>
              <i className="circuitPartDot" aria-hidden="true"/>
              <span className="circuitPartName">{en?v.name:v.zh}</span>
              <span className="circuitPartState">{stateText}</span>
             </div>
            );
           })}
          </div>
         )}
        </div>
       </div>
      ):null}
     </m.div>
    );
   })()}
  </AnimatePresence>,
  document.body,
 );
}

const CIRCUIT_WEEK_MS=7*86_400_000;
const CIRCUIT_MONDAY_EPOCH_MS=4*86_400_000;
const CIRCUIT_DEFAULT_EPOCH_MS=1794787200000; // 2026-11-16T00:00:00Z (Normal wk10 idx 9, Steel Path wk3 idx 2)

const NORMAL_CIRCUIT_ROTATIONS:readonly (readonly string[])[]=[
 ['Excalibur','Trinity','Ember'],
 ['Loki','Mag','Rhino'],
 ['Ash','Frost','Nyx'],
 ['Saryn','Vauban','Nova'],
 ['Nekros','Valkyr','Oberon'],
 ['Hydroid','Mirage','Limbo'],
 ['Mesa','Chroma','Atlas'],
 ['Ivara','Inaros','Titania'],
 ['Nidus','Octavia','Harrow'],
 ['Gara','Khora','Revenant'],
 ['Garuda','Baruuk','Hildryn'],
];

const STEEL_PATH_CIRCUIT_ROTATIONS:readonly (readonly string[])[]=[
 ['Braton','Lato','Skana','Paris','Kunai'],
 ['Boar','Gammacor','Angstrum','Gorgon','Anku'],
 ['Bo','Latron','Furis','Furax','Strun'],
 ['Lex','Magistar','Boltor','Bronco','CeramicDagger'],
 ['Torid','DualToxocyst','DualIchor','Miter','Atomos'],
 ['AckAndBrunt','Soma','Vasto','NamiSolo','Burston'],
 ['Zylok','Sibear','Dread','Despair','Hate'],
 ['Dera','Cestra','Okina','Sybaris','Sicarus'],
];

function circuitMondayWeekStartMs(ms:number):number{
 return CIRCUIT_MONDAY_EPOCH_MS+Math.floor((ms-CIRCUIT_MONDAY_EPOCH_MS)/CIRCUIT_WEEK_MS)*CIRCUIT_WEEK_MS;
}

function findRotationWeekIndex(
 table:readonly (readonly string[])[],
 choices:readonly string[]|undefined,
):number{
 if(!choices?.length)return -1;
 const normChoices=new Set(choices.map(normalizeCircuitKey));
 return table.findIndex(week=>week.every(item=>normChoices.has(normalizeCircuitKey(item))));
}

function resolveCircuitScheduleWithRollover(
 schedules:readonly CircuitSchedule[],
 now:number,
):CircuitSchedule|undefined{
 const live=schedules.find(s=>Number(s.Activation?.$date?.$numberLong)<=now&&Number(s.Expiry?.$date?.$numberLong)>now);
 if(live)return live;
 const expired=[...schedules]
  .map(s=>({
   schedule:s,
   activationMs:Number(s.Activation?.$date?.$numberLong),
   expiryMs:Number(s.Expiry?.$date?.$numberLong),
  }))
  .filter(entry=>Number.isFinite(entry.expiryMs)&&entry.expiryMs<=now)
  .sort((a,b)=>b.expiryMs-a.expiryMs);
 if(expired.length===0)return undefined;

 const latest=expired[0];
 const weekStartMs=circuitMondayWeekStartMs(now);
 const weekEndMs=weekStartMs+CIRCUIT_WEEK_MS;
 const refStartMs=circuitMondayWeekStartMs(
  Number.isFinite(latest.activationMs)?latest.activationMs:latest.expiryMs-CIRCUIT_WEEK_MS,
 );
 const weeksElapsed=Math.max(1,Math.round((weekStartMs-refStartMs)/CIRCUIT_WEEK_MS));
 const defaultWeeks=Math.round((weekStartMs-CIRCUIT_DEFAULT_EPOCH_MS)/CIRCUIT_WEEK_MS);

 const normalRaw=latest.schedule.CategoryChoices.find(c=>c.Category==='EXC_NORMAL')?.Choices;
 const steelRaw=latest.schedule.CategoryChoices.find(c=>c.Category==='EXC_HARD')?.Choices;
 const normalBaseIdx=findRotationWeekIndex(NORMAL_CIRCUIT_ROTATIONS,normalRaw);
 const steelBaseIdx=findRotationWeekIndex(STEEL_PATH_CIRCUIT_ROTATIONS,steelRaw);

 const normalIdx=normalBaseIdx>=0
  ?((normalBaseIdx+weeksElapsed)%NORMAL_CIRCUIT_ROTATIONS.length+NORMAL_CIRCUIT_ROTATIONS.length)%NORMAL_CIRCUIT_ROTATIONS.length
  :((9+defaultWeeks)%NORMAL_CIRCUIT_ROTATIONS.length+NORMAL_CIRCUIT_ROTATIONS.length)%NORMAL_CIRCUIT_ROTATIONS.length;
 const steelIdx=steelBaseIdx>=0
  ?((steelBaseIdx+weeksElapsed)%STEEL_PATH_CIRCUIT_ROTATIONS.length+STEEL_PATH_CIRCUIT_ROTATIONS.length)%STEEL_PATH_CIRCUIT_ROTATIONS.length
  :((2+defaultWeeks)%STEEL_PATH_CIRCUIT_ROTATIONS.length+STEEL_PATH_CIRCUIT_ROTATIONS.length)%STEEL_PATH_CIRCUIT_ROTATIONS.length;

 return {
  Activation:{$date:{$numberLong:String(weekStartMs)}},
  Expiry:{$date:{$numberLong:String(weekEndMs)}},
  CategoryChoices:[
   {Category:'EXC_NORMAL',Choices:[...NORMAL_CIRCUIT_ROTATIONS[normalIdx]]},
   {Category:'EXC_HARD',Choices:[...STEEL_PATH_CIRCUIT_ROTATIONS[steelIdx]]},
  ],
 };
}

export default function CircuitPanel({schedules,now,en}:{schedules:CircuitSchedule[];now:number;en:boolean}){
 const snapshot=useCollectionSnapshot();
 const [items,setItems]=useState<CircuitCatalogItem[]>([]);
 const [hover,setHover]=useState<HoverEntry|null>(null);

 useEffect(()=>{
  let active=true;
  fetchJsonCached<{items:CircuitCatalogItem[]}>('/catalog.json')
   .then(d=>{if(active&&Array.isArray(d?.items))setItems(d.items);})
   .catch(()=>{});
  return()=>{active=false;};
 },[]);

 const byId=useMemo(()=>new Map(items.map(i=>[i.id,i])),[items]);
 const craftIndex=useMemo(()=>buildFoundryCraftIndex(items,snapshot,now),[items,snapshot,now]);
 const trackProgress=useMemo(()=>{
  if(!snapshot?.activity)return null;
  const unlocks=evaluateRoutineUnlocks(snapshot);
  return evaluateCircuitTrackProgress(snapshot.activity,unlocks,now);
 },[snapshot,now]);

 const clearHover=useCallback(()=>setHover(null),[]);
 useEffect(()=>{
  if(!hover)return;
  const dismiss=()=>setHover(null);
  window.addEventListener('scroll',dismiss,true);
  window.addEventListener('resize',dismiss);
  return()=>{
   window.removeEventListener('scroll',dismiss,true);
   window.removeEventListener('resize',dismiss);
  };
 },[hover]);

 const active=useMemo(()=>resolveCircuitScheduleWithRollover(schedules,now),[schedules,now]);

 return (
  <section className="circuitPanel">
   <header>
    <div className="circuitHeaderTitle">
     <img src="/reference/ui/duviriCircuit.png" alt="" className="circuitHeaderIcon"/>
     <b>{en?'The Circuit':'回廊轮换'}</b>
    </div>
    {active&&<time>{countdown(new Date(Number(active.Expiry.$date.$numberLong)).toISOString(),now,en)}</time>}
   </header>

   {active?active.CategoryChoices.filter(c=>['EXC_NORMAL','EXC_HARD'].includes(c.Category)).map(c=>{
    const isSteel=c.Category==='EXC_HARD';
    const track=trackProgress?(isSteel?trackProgress.steelPath:trackProgress.normal):null;
    return (
     <div key={c.Category} className="circuitGroup">
      <div className="circuitGroupHead">
       <h4>
        <img src={isSteel?'/reference/ui/expert.png':'/reference/ui/warframe.png'} alt="" className="circuitGroupIcon"/>
        <span>{isSteel?(en?'Steel Path · Incarnon':'钢铁之路 · 灵化武器'):(en?'Normal · Warframes':'普通 · 战甲')}</span>
       </h4>
       {track?.known&&(
        <span className={'circuitTrackPill'+(track.completed?' is-done':'')}>
         {track.completedTiers}/{track.tierCount}
        </span>
       )}
      </div>
      <div className={'circuitChoices '+(isSteel?'is-steel':'is-normal')}>
       {c.Choices.map(rawName=>{
        const item=resolveCircuitCatalogItem(items,rawName,isSteel);
        const displayName=!en&&item?.zh&&!item.zh.includes('\uFFFD')?item.zh:item?.name??rawName;
        const subtitle=!en&&item?.name&&item.name!==displayName?item.name:null;

        const wf=!isSteel?circuitWarframeProgress(snapshot,item,byId,craftIndex,now,en):undefined;
        const inc=isSteel?circuitIncarnonProgress(snapshot,rawName,items,craftIndex,now,en):undefined;

        const fillPercent=wf?wf.fillPercent:inc?.fillPercent??0;
        const tone=wf?wf.tone:inc?.tone??'none';
        const isOwned=wf?(wf.owned||wf.complete):Boolean(inc&&(inc.installed||inc.adapterOwned));
        const fillStyle={'--circuit-fill':String(Math.max(0,Math.min(1,fillPercent/100)))} as CSSProperties;
        const showPartBar=Boolean(wf&&!wf.complete&&!wf.owned&&!wf.craftPhase&&wf.parts.length>0);
        const showCraftBar=Boolean(wf&&!wf.complete&&!wf.owned&&wf.craftPhase==='crafting'&&wf.craftPercent!==null);

        const progressTag=wf&&!wf.complete&&!wf.owned&&!wf.craftPhase&&wf.totalPartsCount>0&&wf.ownedPartsCount>0
         ?`${wf.ownedPartsCount}/${wf.totalPartsCount}`
         :wf&&wf.craftPhase==='crafting'&&wf.craftPercent!==null
          ?`${wf.craftPercent}%`
          :null;

        const openHover=(el:HTMLElement)=>setHover({
         anchor:el,
         kind:isSteel?'incarnon':'warframe',
         rawName,
         displayName,
         subtitle,
         item,
         warframe:wf,
         incarnon:inc,
        });

        const ariaParts=[displayName];
        if(wf){
         ariaParts.push(warframeSummaryBadge(wf,en).label);
        }else if(inc){
         ariaParts.push(incarnonSummaryBadge(inc,en).label);
        }

        return (
         <div
          key={rawName}
          tabIndex={0}
          className={'circuitCard tone-'+tone+(isOwned?' owned':'')+(isSteel?' is-incarnon':' is-warframe')}
          style={fillStyle}
          aria-label={ariaParts.join(' · ')}
          onMouseEnter={e=>openHover(e.currentTarget)}
          onMouseLeave={clearHover}
          onFocus={e=>openHover(e.currentTarget)}
          onBlur={clearHover}
         >
          {progressTag&&<span className="circuitProgressPill">{progressTag}</span>}

          <div className="circuitBadges">
           {wf?.mastered&&<img src="/reference/ui/mastered_laurel.png" alt={en?'Mastered':'已精通'}/>}
           {wf?.subsumed&&<img src="/reference/ui/helminth.png" alt={en?'Subsumed':'已吞噬'}/>}
           {wf&&!wf.complete&&wf.owned&&(
            <span className="circuitStatusBadge is-owned" aria-label={en?'Owned':'已拥有'}><CircuitGlyph kind="check"/></span>
           )}
           {wf&&!wf.complete&&!wf.owned&&wf.craftPhase==='claimable'&&(
            <span className="circuitStatusBadge is-claimable" aria-label={en?'Ready to claim':'本体待领取'}><CircuitGlyph kind="claimable"/></span>
           )}
           {wf&&!wf.complete&&!wf.owned&&(wf.craftPhase==='crafting'||wf.craftPhase==='unknown')&&(
            <span className="circuitStatusBadge is-crafting" aria-label={en?'Crafting':'本体锻造中'}><CircuitGlyph kind="crafting"/></span>
           )}
           {wf&&!wf.complete&&!wf.owned&&!wf.craftPhase&&wf.partClaimable&&(
            <span className="circuitStatusBadge is-part-claimable" aria-label={en?'Part ready to claim':'部件待领取'}><CircuitGlyph kind="claimable" isPart/></span>
           )}
           {wf&&!wf.complete&&!wf.owned&&!wf.craftPhase&&!wf.partClaimable&&wf.partActivelyCrafting&&(
            <span className="circuitStatusBadge is-part-crafting" aria-label={en?'Parts crafting':'部件锻造中'}><CircuitGlyph kind="crafting" isPart/></span>
           )}
           {inc?.installed&&(
            <span className="circuitStatusBadge is-complete" aria-label={en?'Incarnon installed':'已安装灵化'}><CircuitGlyph kind="check"/></span>
           )}
           {inc&&!inc.installed&&inc.adapterOwned&&(
            <span className="circuitStatusBadge is-incarnon-owned" aria-label={en?'Adapter owned':'拥有灵化之源'}>
             {inc.adapterCount>1?`×${inc.adapterCount}`:<CircuitGlyph kind="incarnon"/>}
            </span>
           )}
           {inc&&!inc.installed&&!inc.adapterOwned&&inc.weaponCrafting&&(
            <span className="circuitStatusBadge is-part-crafting" aria-label={en?'Host weapon crafting':'适用武器锻造中'}><CircuitGlyph kind="crafting" isPart/></span>
           )}
          </div>

          <div className="circuitThumb">
           <Artwork item={item}/>
          </div>
          <span className="circuitLabel">{displayName}</span>

          {showPartBar&&wf&&(
           <div className="circuitPartBar" aria-hidden="true">
            {wf.parts.map(part=>(
             <i key={part.id} className={'circuitPartSeg is-'+part.state}/>
            ))}
           </div>
          )}

          {showCraftBar&&wf&&wf.craftPercent!==null&&(
           <div className="circuitCraftBar" aria-hidden="true">
            <span className="circuitCraftBarFill" style={{transform:`scaleX(${Math.max(0.05,Math.min(1,wf.craftPercent/100))})`}}/>
           </div>
          )}
         </div>
        );
       })}
      </div>
     </div>
    );
   }):<p className="circuitEmpty">{en?'Current rotation unavailable':'当前轮换数据暂不可用'}</p>}

   <CircuitHoverTooltip entry={hover} hasSnapshot={snapshot!==null} en={en}/>
  </section>
 );
}
