import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {useEscapeHandler} from './escapeStack';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {computeTooltipPosition,type RelicRarity} from './filterModel';
import {formatCraftCountdownClock,type CraftBadgeInfo} from './pendingFoundryModel';
import type {RelicSource} from './ownedRelicRewards';
import {relicImage} from './relicImage';
import {refinementLabel} from './relicLabels';
import './foundryPartTooltip.css';

export type FoundryPartRelicRow=RelicSource&{
 vaulted:boolean|null;
 rarity:RelicRarity;
};

export type FoundryPartTooltipTarget={
 anchor:HTMLElement;
 parentId:string;
 partId:string;
 partName:string;
 owned:number|null;
 required:number;
 craft?:CraftBadgeInfo|null;
 relics:FoundryPartRelicRow[];
};

const CLOSE_GRACE_MS=160;

export function useFoundryPartTooltip(){
 const [target,setTarget]=useState<FoundryPartTooltipTarget|null>(null);
 const closeTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);

 const cancelClose=useCallback(()=>{
  if(closeTimerRef.current!==null){
   clearTimeout(closeTimerRef.current);
   closeTimerRef.current=null;
  }
 },[]);

 const show=useCallback((next:FoundryPartTooltipTarget)=>{
  cancelClose();
  setTarget(next);
 },[cancelClose]);

 const scheduleClose=useCallback((delay=CLOSE_GRACE_MS)=>{
  cancelClose();
  closeTimerRef.current=setTimeout(()=>{
   closeTimerRef.current=null;
   setTarget(null);
  },delay);
 },[cancelClose]);

 const dismiss=useCallback(()=>{
  cancelClose();
  setTarget(null);
 },[cancelClose]);

 useEffect(()=>()=>{
  if(closeTimerRef.current!==null)clearTimeout(closeTimerRef.current);
 },[]);

 return {target,show,keepOpen:cancelClose,scheduleClose,dismiss};
}

function rarityText(rarity:RelicRarity,en:boolean):string|null{
 if(rarity==='common')return en?'Common':'常见';
 if(rarity==='uncommon')return en?'Uncommon':'罕见';
 if(rarity==='rare')return en?'Rare':'稀有';
 return null;
}

type FoundryPartTooltipProps={
 target:FoundryPartTooltipTarget|null;
 en:boolean;
 onKeepOpen:()=>void;
 onScheduleClose:()=>void;
 onDismiss:()=>void;
 onViewDetails:(parentId:string,partId:string)=>void;
};

export default function FoundryPartTooltip({
 target,
 en,
 onKeepOpen,
 onScheduleClose,
 onDismiss,
 onViewDetails,
}:FoundryPartTooltipProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();
 const cardRef=useRef<HTMLDivElement>(null);
 const [position,setPosition]=useState<{left:number;top:number;placement:'top'|'bottom'}>({left:8,top:8,placement:'top'});
 const [tickNow,setTickNow]=useState(()=>Date.now());

 useEffect(()=>{
  const completionMs=target?.craft?.phase==='crafting'?target.craft.completionMs:null;
  if(!target||typeof completionMs!=='number')return;
  setTickNow(Date.now());
  if(completionMs<=Date.now())return;
  const timer=window.setInterval(()=>{
   const now=Date.now();
   setTickNow(now);
   if(completionMs<=now)window.clearInterval(timer);
  },1000);
  return()=>window.clearInterval(timer);
 },[target]);

 useLayoutEffect(()=>{
  if(!target||!target.anchor.isConnected)return;
  const place=()=>{
   if(!target.anchor.isConnected){onDismiss();return;}
   const rect=target.anchor.getBoundingClientRect();
   const el=cardRef.current;
   const width=el?.offsetWidth||304;
   const height=el?.offsetHeight||170;
   setPosition(computeTooltipPosition(
    {left:rect.left,top:rect.top,width:rect.width,height:rect.height,bottom:rect.bottom},
    {width,height},
    {width:window.innerWidth,height:window.innerHeight},
    10,
    8
   ));
  };
  place();
 },[target,onDismiss]);

 useEscapeHandler(!!target,onDismiss);

 useEffect(()=>{
  if(!target)return;
  const onScroll=(event:Event)=>{
   if(cardRef.current?.contains(event.target as Node))return;
   onDismiss();
  };
  const onResize=()=>onDismiss();
  const onPointerDown=(event:PointerEvent)=>{
   const node=event.target as Node;
   if(!cardRef.current?.contains(node)&&!target.anchor.contains(node))onDismiss();
  };
  window.addEventListener('scroll',onScroll,true);
  window.addEventListener('resize',onResize);
  document.addEventListener('pointerdown',onPointerDown);
  return()=>{
   window.removeEventListener('scroll',onScroll,true);
   window.removeEventListener('resize',onResize);
   document.removeEventListener('pointerdown',onPointerDown);
  };
 },[target,onDismiss]);

 const visible=Boolean(target&&target.anchor.isConnected);

 return createPortal(
  <AnimatePresence>
   {visible&&target&&(()=>{
    const sufficient=target.owned!==null&&target.owned>=target.required;
    const stockText=target.owned===null
     ?`${L('未知','Unknown')} / ${target.required}`
     :`${target.owned} / ${target.required}`;
    return (
     <m.div
      key="foundry-part-tooltip"
      ref={cardRef}
      className="foundryPartTooltip"
      role="dialog"
      aria-label={target.partName}
      data-placement={position.placement}
      style={{left:position.left,top:position.top}}
      {...popoverMotionProps(reduced,position.placement)}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onScheduleClose}
      onFocus={onKeepOpen}
      onBlur={event=>{
       const next=event.relatedTarget as Node|null;
       if(!cardRef.current?.contains(next)&&!target.anchor.contains(next))onScheduleClose();
      }}
     >
      <div className="foundryPartTooltipHeader">
       <strong title={target.partName}>{target.partName}</strong>
       <span className={'foundryPartStock'+(sufficient?' sufficient':target.owned===null?' unknown':'')}>
        {L('拥有','Owned')} {stockText}
       </span>
      </div>
      {target.craft&&(()=>{
       const completionMs=target.craft.completionMs;
       const effectivePhase=target.craft.phase==='crafting'&&typeof completionMs==='number'&&completionMs<=tickNow?'claimable':target.craft.phase;
       const liveClock=effectivePhase==='crafting'&&typeof completionMs==='number'?formatCraftCountdownClock(completionMs,tickNow,en):null;
       const displayRemaining=liveClock??target.craft.remainingText;
       return (
       <div className={'foundryPartCraftBanner '+effectivePhase}>
        <span>
         {effectivePhase==='claimable'
          ?L('铸造台：已锻造完毕，待领取','Foundry: Ready to claim')
          :effectivePhase==='crafting'&&displayRemaining
           ?L(`铸造台：锻造中 · 剩余 ${displayRemaining}`,`Foundry: Crafting · ${displayRemaining} left`)
           :L('铸造台：锻造中','Foundry: In progress')}
        </span>
        {target.craft.count>1&&<b>×{target.craft.count}</b>}
       </div>
       );
      })()}
      {target.relics.length>0?(
       <div className="foundryPartRelicSection">
        <div className="foundryPartRelicCaption">
         {L(`库存遗物来源 (${target.relics.length})`,`Owned relic sources (${target.relics.length})`)}
        </div>
        <div className="foundryPartRelicList">
         {target.relics.map(relic=>{
          const rarity=rarityText(relic.rarity,en);
          return (
           <div className="foundryPartRelicRow" key={relic.id}>
            <img className="foundryPartRelicImg" src={relicImage(relic.era,relic.refinement)} alt=""/>
            <div className="foundryPartRelicMeta">
             <div className="foundryPartRelicTitle">
              <span>{relic.name}</span>
              {relic.vaulted===true&&<span className="foundryPartVault vaulted">{L('已入库','Vaulted')}</span>}
              {relic.vaulted===false&&<span className="foundryPartVault unvaulted">{L('未入库','Unvaulted')}</span>}
             </div>
             <small>
              {refinementLabel(relic.refinement,en)}
              {rarity?` · ${rarity}`:''}
             </small>
            </div>
            <span
             className="foundryPartRelicOwned"
             title={relic.countComplete===false?L('至少拥有此数量，其他别名库存尚未采集','At least this many owned; other aliases have not been collected'):undefined}
            >
             {relic.countComplete===false?'≥':'×'}{relic.count}
            </span>
            <span className={'foundryPartRelicChance'+(relic.rarity?' '+relic.rarity:'')}>
             {Number(relic.chance.toFixed(2))}%
            </span>
           </div>
          );
         })}
        </div>
       </div>
      ):(
       <p className="foundryPartEmpty">{L('库存中暂无可开出此配件的遗物','No owned relics drop this part')}</p>
      )}
      <div className="foundryPartTooltipFooter">
       <button
        type="button"
        className="foundryPartDetailsBtn"
        onClick={()=>{
         onDismiss();
         onViewDetails(target.parentId,target.partId);
        }}
       >
        {L('查看详情','View details')}
       </button>
      </div>
     </m.div>
    );
   })()}
  </AnimatePresence>,
  document.body
 );
}
