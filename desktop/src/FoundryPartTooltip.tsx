import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import Artwork from './Artwork';
import type {ImageItem} from './artworkModel';
import {useEscapeHandler} from './escapeStack';
import {computeTooltipPosition,type RelicRarity} from './filterModel';
import {
 buildFoundryPartAcquisition,
 formatRecipeDuration,
 type DropSourceKind,
 type PartRelicPreviewRow,
 type RawPartDrop,
} from './foundryPartAcquisitionModel';
import {openInventoryTrade} from './inventoryTrade';
import {isBarePartName,itemName,qualifyPartWithParent} from './itemNames';
import type {Sources} from './masteryModel';
import type {OpenWorldZone} from './miningCatalogModel';
import {popoverMotionProps,useMotion} from './MotionProvider';
import type {RelicSource} from './ownedRelicRewards';
import {formatCraftCountdownClock,type CraftBadgeInfo} from './pendingFoundryModel';
import {relicImage} from './relicImage';
import {refinementLabel} from './relicLabels';
import type {Inventory,Relic} from './relicModel';
import {fetchJsonCached} from './staticDataCache';
import {useDropLocation} from './useDropLocation';
import {resolveWikiLinks} from './wiki';
import './foundryPartTooltip.css';

export type FoundryPartRelicRow=RelicSource&{
 vaulted:boolean|null;
 rarity:RelicRarity;
};

export type FoundryPartRecipeInfo={
 output:number;
 credits?:number;
 seconds?:number;
 parts:{itemId:string;quantity:number}[];
};

export type FoundryPartItemInfo=ImageItem&{
 name:string;
 zh?:string;
 category?:string;
 recipe?:FoundryPartRecipeInfo;
};

export type FoundryPartParentInfo={
 id:string;
 name:string;
 zh?:string;
 category?:string;
 prime?:boolean;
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
 partItem?:FoundryPartItemInfo;
 parentItem?:FoundryPartParentInfo;
 tradeSlug?:string;
 marketPrice?:number|null;
};

type HoverAcquisitionData={
 itemDetails:Record<string,{drops?:RawPartDrop[];wiki?:string;description?:string}>;
 itemDetailsZh:Record<string,{description?:string}>;
 resourceDrops:Record<string,RawPartDrop[]>;
 descriptionsZh:Record<string,string>;
 descriptionsEn:Record<string,string>;
};

let cachedHoverData:HoverAcquisitionData|null=null;
let hoverDataPromise:Promise<HoverAcquisitionData>|null=null;

function loadHoverAcquisitionData():Promise<HoverAcquisitionData>{
 if(cachedHoverData)return Promise.resolve(cachedHoverData);
 if(!hoverDataPromise){
  hoverDataPromise=Promise.all([
   fetchJsonCached<{items?:Record<string,{drops?:RawPartDrop[];wiki?:string;description?:string}>}>('/item-details.json').catch(()=>null),
   fetchJsonCached<{items?:Record<string,{description?:string}>}>('/item-details-zh.json').catch(()=>null),
   fetchJsonCached<{dropSources?:Record<string,RawPartDrop[]>;descriptionsZh?:Record<string,string>;descriptions?:Record<string,string>}>('/resource-index.json').catch(()=>null),
  ]).then(([details,detailsZh,resources])=>{
   const data:HoverAcquisitionData={
    itemDetails:details?.items??{},
    itemDetailsZh:detailsZh?.items??{},
    resourceDrops:resources?.dropSources??{},
    descriptionsZh:resources?.descriptionsZh??{},
    descriptionsEn:resources?.descriptions??{},
   };
   cachedHoverData=data;
   return data;
  });
 }
 return hoverDataPromise;
}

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

function dropIconSrc(kind:DropSourceKind):string{
 if(kind==='bounty')return '/reference/bounties/bounty.png';
 if(kind==='enemy')return '/reference/ui/Sortie_b.webp';
 return '/reference/ui/galaxy.png';
}

function zoneIconSrc(zone:OpenWorldZone):string{
 if(zone==='eidolon')return '/reference/ui/earth.png';
 if(zone==='solaris')return '/reference/ui/venus.png';
 return '/reference/ui/deimos.png';
}

function compactStock(n:number):string{
 if(n>=1_000_000)return `${+(n/1_000_000).toFixed(1)}M`;
 if(n>=10_000)return `${+(n/1_000).toFixed(1)}K`;
 return n.toLocaleString();
}

type FoundryPartTooltipProps={
 target:FoundryPartTooltipTarget|null;
 en:boolean;
 mergedRelics?:readonly Relic[];
 relicMappings?:Sources|null;
 snapshot?:Pick<Inventory,'counts'|'complete'>|null;
 resolveItemName?:(id:string)=>string;
 countOf?:(id:string)=>number|null;
 onKeepOpen:()=>void;
 onScheduleClose:()=>void;
 onDismiss:()=>void;
 onViewDetails:(parentId:string,partId:string)=>void;
};

export default function FoundryPartTooltip({
 target,
 en,
 mergedRelics=[],
 relicMappings=null,
 snapshot=null,
 resolveItemName,
 countOf,
 onKeepOpen,
 onScheduleClose,
 onDismiss,
 onViewDetails,
}:FoundryPartTooltipProps){
 const L=(zh:string,english:string)=>en?english:zh;
 const motion = useMotion(); const {reduced} = motion;
 const translateLocation=useDropLocation(en);
 const cardRef=useRef<HTMLDivElement>(null);
 const [position,setPosition]=useState<{left:number;top:number;placement:'top'|'bottom'}>({left:8,top:8,placement:'top'});
 const [tickNow,setTickNow]=useState(()=>Date.now());
 const [hoverData,setHoverData]=useState<HoverAcquisitionData|null>(()=>cachedHoverData);
 const [loadingData,setLoadingData]=useState(false);

 useEffect(()=>{
  if(!target||hoverData)return;
  let active=true;
  setLoadingData(true);
  void loadHoverAcquisitionData().then(data=>{
   if(!active)return;
   setHoverData(data);
   setLoadingData(false);
  });
  return()=>{active=false;};
 },[target,hoverData]);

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

 const acquisition=useMemo(()=>{
  if(!target)return null;
  const ownedRelicRows:PartRelicPreviewRow[]=target.relics.map(r=>({
   id:r.id,
   base:r.name,
   name:r.name,
   era:r.era,
   refinement:r.refinement,
   chance:r.chance,
   radiantChance:null,
   count:r.count,
   countComplete:r.countComplete,
   vaulted:r.vaulted,
   rarity:r.rarity,
  }));
  const detailEntry=hoverData?.itemDetails[target.partId];
  return buildFoundryPartAcquisition({
   partId:target.partId,
   partNameEn:target.partItem?.name??target.partName,
   partCategory:target.partItem?.category,
   isPrimeParent:target.parentItem?.prime,
   mergedRelics,
   relicMappings,
   snapshot,
   ownedRelicRows,
   itemDrops:detailEntry?.drops,
   resourceDrops:hoverData?.resourceDrops[target.partId],
   descriptionZh:hoverData?.descriptionsZh[target.partId]??hoverData?.itemDetailsZh[target.partId]?.description,
   descriptionEn:hoverData?.descriptionsEn[target.partId]??detailEntry?.description,
   recipe:target.partItem?.recipe??null,
   resolveItemName,
   countOf,
   translateLocation,
   en,
  });
 },[target,hoverData,mergedRelics,relicMappings,snapshot,resolveItemName,countOf,translateLocation,en]);

 const primaryWiki=useMemo(()=>{
  if(!target)return null;
  const partDetail=hoverData?.itemDetails[target.partId];
  const parentDetail=hoverData?.itemDetails[target.parentId];
  const links=resolveWikiLinks({
   id:target.partId,
   name:target.partItem?.name??target.partName,
   zh:target.partItem?.zh||target.partName,
   category:target.partItem?.category,
   officialWiki:partDetail?.wiki,
   parent:target.parentItem?{
    id:target.parentItem.id,
    name:target.parentItem.name,
    zh:target.parentItem.zh,
    category:target.parentItem.category,
    officialWiki:parentDetail?.wiki,
   }:undefined,
  },en?'en':'zh');
  return links[0]??null;
 },[target,hoverData,en]);

 useLayoutEffect(()=>{
  if(!target||!target.anchor.isConnected)return;
  const place=()=>{
   if(!target.anchor.isConnected){onDismiss();return;}
   const rect=target.anchor.getBoundingClientRect();
   const el=cardRef.current;
   const width=el?.offsetWidth||340;
   const height=el?.offsetHeight||210;
   setPosition(computeTooltipPosition(
    {left:rect.left,top:rect.top,width:rect.width,height:rect.height,bottom:rect.bottom},
    {width,height},
    {width:window.innerWidth,height:window.innerHeight},
    10,
    8
   ));
  };
  place();
 },[target,hoverData,loadingData,onDismiss]);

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

 const visible=Boolean(target&&target.anchor.isConnected&&acquisition);

 return createPortal(
  <AnimatePresence>
   {visible&&target&&acquisition&&(()=>{
    const sufficient=target.owned!==null&&target.owned>=target.required;
    const stockText=target.owned===null
     ?`${L('未知','Unknown')} / ${compactStock(target.required)}`
     :`${compactStock(target.owned)} / ${compactStock(target.required)}`;
    const exactStockTitle=target.owned!==null&&target.owned>=10_000
     ?`${target.owned.toLocaleString()} / ${target.required.toLocaleString()}`
     :undefined;
    const showWaitingSkeleton=loadingData
     &&acquisition.ownedRelics.length===0
     &&acquisition.otherRelics.length===0
     &&!acquisition.mining
     &&!acquisition.recipe;
    const showOtherRelics=acquisition.otherRelics.length>0
     &&(acquisition.ownedRelics.length===0||(!sufficient&&acquisition.ownedRelics.length<3));
    const visibleOtherRelics=acquisition.ownedRelics.length===0
     ?acquisition.otherRelics
     :acquisition.otherRelics.slice(0,2);
    const visibleDrops=acquisition.locationHint
     ?acquisition.drops.slice(0,3)
     :acquisition.drops;

    return (
     <m.div
      key="foundry-part-tooltip"
      ref={cardRef}
      className="foundryPartTooltip"
      role="dialog"
      aria-label={target.partName}
      data-placement={position.placement}
      style={{left:position.left,top:position.top}}
      {...popoverMotionProps(motion,position.placement)}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onScheduleClose}
      onFocus={onKeepOpen}
      onBlur={event=>{
       const next=event.relatedTarget as Node|null;
       if(!cardRef.current?.contains(next)&&!target.anchor.contains(next))onScheduleClose();
      }}
     >
      <div className="foundryPartTooltipHeader">
       {target.partItem&&(
        <div className="foundryPartThumb">
         <Artwork item={target.partItem}/>
        </div>
       )}
       <div className="foundryPartTitleGroup">
        <strong title={target.partName}>{target.partName}</strong>
        <div className="foundryPartMetaRow">
         <span className={'foundryPartKindTag is-'+acquisition.kind}>
          {en?acquisition.kindBadgeEn:acquisition.kindBadgeZh}
         </span>
         {target.tradeSlug&&(
          <span className="foundryPartPricePill">
           <img src="/reference/ui/platinum.png" alt=""/>
           {target.marketPrice!=null?`${target.marketPrice}p`:L('可交易','Tradable')}
          </span>
         )}
        </div>
       </div>
       <span
        className={'foundryPartStock'+(sufficient?' sufficient':target.owned===null?' unknown':'')}
        title={exactStockTitle}
       >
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
         <span className="foundryPartCraftLabel">
          <img className="foundryPartInlineIcon" src="/reference/ui/build.png" alt=""/>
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

      <div className="foundryPartBody">
       {showWaitingSkeleton?(
        <div className="foundryPartSkeleton" role="status" aria-label={L('正在读取获取途径…','Loading acquisition sources…')}>
         <div className="motionSkeleton foundryPartSkelBar wide"/>
         <div className="motionSkeleton foundryPartSkelBar"/>
        </div>
       ):(
        <>
         {acquisition.ownedRelics.length>0&&(
          <div className="foundryPartSection">
           <div className="foundryPartSectionCaption">
            <img className="foundryPartInlineIcon" src="/reference/ui/fissure.webp" alt=""/>
            <span>{L(`库存已有遗物 (${acquisition.totalOwnedRelics})`,`Owned relics (${acquisition.totalOwnedRelics})`)}</span>
           </div>
           <div className="foundryPartList">
            {acquisition.ownedRelics.map(relic=>{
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
         )}

         {showOtherRelics&&(
          <div className="foundryPartSection">
           <div className="foundryPartSectionCaption">
            <img className="foundryPartInlineIcon" src="/reference/ui/fissure.webp" alt=""/>
            <span>
             {acquisition.ownedRelics.length===0
              ?L(`库存暂无遗物 · 可开出遗物 (${acquisition.totalOtherRelics})`,`No owned relics · Drops from (${acquisition.totalOtherRelics})`)
              :L(`其他可开出遗物 (${acquisition.totalOtherRelics})`,`Other drop relics (${acquisition.totalOtherRelics})`)}
            </span>
           </div>
           <div className="foundryPartList">
            {visibleOtherRelics.map(relic=>{
             const rarity=rarityText(relic.rarity,en);
             return (
              <div className="foundryPartRelicRow is-unowned" key={relic.id}>
               <img className="foundryPartRelicImg" src={relicImage(relic.era,relic.refinement)} alt=""/>
               <div className="foundryPartRelicMeta">
                <div className="foundryPartRelicTitle">
                 <span>{relic.base}</span>
                 {relic.vaulted===true&&<span className="foundryPartVault vaulted">{L('已入库','Vaulted')}</span>}
                 {relic.vaulted===false&&<span className="foundryPartVault unvaulted">{L('未入库','Unvaulted')}</span>}
                </div>
                <small>
                 {rarity??refinementLabel(relic.refinement,en)}
                 {relic.radiantChance!=null&&relic.radiantChance!==relic.chance
                  ?` · ${L('光辉','Rad')} ${Number(relic.radiantChance.toFixed(2))}%`
                  :''}
                </small>
               </div>
               <span className={'foundryPartRelicChance'+(relic.rarity?' '+relic.rarity:'')}>
                {Number(relic.chance.toFixed(2))}%
               </span>
              </div>
             );
            })}
            {acquisition.totalOtherRelics>visibleOtherRelics.length&&(
             <div className="foundryPartMoreHint">
              {L(`另有 ${acquisition.totalOtherRelics-visibleOtherRelics.length} 种遗物，点查看详情浏览全部`,`+${acquisition.totalOtherRelics-visibleOtherRelics.length} more relics in Details`)}
             </div>
            )}
           </div>
          </div>
         )}

         {acquisition.mining&&(
          <div className="foundryPartSection">
           <div className="foundryPartSectionCaption">
            <img className="foundryPartInlineIcon" src={zoneIconSrc(acquisition.mining.zone)} alt=""/>
            <span>{L('开放世界采矿来源','Open-world mining source')}</span>
           </div>
           <div className="foundryPartMiningCard">
            <div className="foundryPartMiningTop">
             <strong>{acquisition.mining.zoneLabel}</strong>
             <span className={'foundryPartVeinPill is-'+(acquisition.mining.vein==='gem'?'gem':acquisition.mining.oreColor)}>
              {acquisition.mining.veinLabel}
             </span>
            </div>
            <div className="foundryPartMiningMeta">
             <span>{L('矿商','Vendor')}: {acquisition.mining.vendorLabel}</span>
             {acquisition.mining.drillTier==='sunpoint'&&(
              <span className="foundryPartMiningWarn">{L('需阳点等离子钻头','Requires Sunpoint Plasma Drill')}</span>
             )}
             {acquisition.mining.altSourceLabels.length>0&&(
              <span>{L('其他途径','Also from')}: {acquisition.mining.altSourceLabels.join(en?', ':'、')}</span>
             )}
            </div>
           </div>
          </div>
         )}

         {!acquisition.mining&&acquisition.locationHint&&(
          <div className="foundryPartLocationBox">
           <img className="foundryPartInlineIcon" src="/reference/ui/galaxy.png" alt=""/>
           <div>
            <span className="foundryPartLocationLabel">{L('主要获取地点','Primary locations')}</span>
            <p>{acquisition.locationHint}</p>
           </div>
          </div>
         )}

         {visibleDrops.length>0&&(
          <div className="foundryPartSection">
           <div className="foundryPartSectionCaption">
            <img className="foundryPartInlineIcon" src={dropIconSrc(visibleDrops[0].sourceKind)} alt=""/>
            <span>
             {acquisition.locationHint
              ?L(`任务 / 赏金补充掉落 (${acquisition.totalDrops})`,`Mission & bounty drops (${acquisition.totalDrops})`)
              :L(`掉落来源 (${acquisition.totalDrops})`,`Drop sources (${acquisition.totalDrops})`)}
            </span>
           </div>
           <div className="foundryPartList">
            {visibleDrops.map(drop=>(
             <div className="foundryPartDropRow" key={drop.key}>
              <img className="foundryPartDropIcon" src={dropIconSrc(drop.sourceKind)} alt=""/>
              <div className="foundryPartDropMeta">
               <span className="foundryPartDropLoc" title={drop.locationLabel}>{drop.locationLabel}</span>
               {(drop.rotation||drop.reward)&&(
                <small>
                 {drop.rotation?L(`轮次 ${drop.rotation}`,`Rot ${drop.rotation}`):''}
                 {drop.rotation&&drop.reward?' · ':''}
                 {drop.reward??''}
                </small>
               )}
              </div>
              {drop.chance!==null&&(
               <span className="foundryPartDropChance">{drop.chance}%</span>
              )}
             </div>
            ))}
            {acquisition.totalDrops>visibleDrops.length&&(
             <div className="foundryPartMoreHint">
              {L(`另有 ${acquisition.totalDrops-visibleDrops.length} 处掉落点，点查看详情浏览全部`,`+${acquisition.totalDrops-visibleDrops.length} more drop sources in Details`)}
             </div>
            )}
           </div>
          </div>
         )}

         {acquisition.recipe&&(
          <div className="foundryPartSection">
           <div className="foundryPartSectionCaption">
            <img className="foundryPartInlineIcon" src="/reference/ui/build.png" alt=""/>
            <span>
             {L('铸造配方','Crafting recipe')}
             {acquisition.recipe.seconds>0?` · ${formatRecipeDuration(acquisition.recipe.seconds,en)}`:''}
             {acquisition.recipe.credits>0?` · ${acquisition.recipe.credits.toLocaleString()} ${L('星币','Cr')}`:''}
            </span>
           </div>
           <div className="foundryPartRecipeGrid">
            {acquisition.recipe.ingredients.map(ing=>(
             <div className={'foundryPartRecipeChip'+(ing.sufficient?' is-ok':'')} key={ing.itemId}>
              <span title={ing.name}>{ing.name}</span>
              <b>
               {ing.owned!==null?compactStock(ing.owned):'—'}/{compactStock(ing.required)}
              </b>
             </div>
            ))}
           </div>
          </div>
         )}

         {(acquisition.fallbackHintZh||acquisition.fallbackHintEn)&&(
          <div className="foundryPartHintBox">
           <img className="foundryPartInlineIcon" src="/reference/ui/book.png" alt=""/>
           <p>{en?acquisition.fallbackHintEn:acquisition.fallbackHintZh}</p>
          </div>
         )}
        </>
       )}
      </div>

      <div className="foundryPartTooltipFooter">
       <div className="foundryPartQuickActions">
        {target.tradeSlug&&(
         <button
          type="button"
          className="foundryPartSecondaryBtn is-wfm"
          onClick={()=>{
           onDismiss();
           const partWithId=target.partItem?{...target.partItem,id:target.partId}:undefined;
           const rawEnglishName=partWithId?itemName(partWithId,true):target.partName;
           const englishName=partWithId&&isBarePartName(rawEnglishName)&&target.parentItem
            ?qualifyPartWithParent(target.partId,partWithId,target.parentItem,()=>rawEnglishName,undefined,true)
            :rawEnglishName;
           openInventoryTrade({
            id:target.partId,
            slug:target.tradeSlug!,
            name:target.partName,
            englishName,
           });
          }}
         >
          <img src="/reference/ui/wfMarketIcon.png" alt=""/>
          <span>{target.marketPrice!=null?`${target.marketPrice}p`:'WFM'}</span>
         </button>
        )}
        {primaryWiki&&(
         <button
          type="button"
          className="foundryPartSecondaryBtn"
          title={en?primaryWiki.labelEn:primaryWiki.labelZh}
          onClick={()=>{
           onDismiss();
           if(native){
            void invoke('open_wiki',{url:primaryWiki.url}).catch(()=>{});
           }else{
            window.open(primaryWiki.url,'_blank','noopener,noreferrer');
           }
          }}
         >
          <img src="/reference/ui/book.png" alt=""/>
          <span>Wiki</span>
         </button>
        )}
       </div>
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
