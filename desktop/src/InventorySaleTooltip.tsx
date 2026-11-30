import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useEscapeHandler} from './escapeStack';
import {computeTooltipPosition} from './filterModel';
import type {CraftReservation} from './saleCrafting';
import type {ListingReservation} from './saleListings';
import './inventorySaleTooltip.css';

export type SaleSafetyData=CraftReservation&ListingReservation&{owned?:number;onlyFavorites?:boolean};
export type SaleTooltipTone='spare'|'balanced'|'conflict'|'unknown';
export type SaleTooltipIcon='owned'|'crafting'|'listed'|'available'|'warning'|'unknown';

export type SaleEquationTerm={
 key:'owned'|'crafting'|'listed'|'result';
 operator:''|'−'|'=';
 icon:SaleTooltipIcon;
 label:string;
 value:string;
 tone?:SaleTooltipTone;
};

export type SaleTooltipModel={
 heading:string;
 statusNote:string;
 tone:SaleTooltipTone;
 equation:SaleEquationTerm[];
 neededChips:string[];
 moreNeededCount:number;
 totalNeededCount:number;
 favoritesOnly:boolean;
};

export const SALE_TOOLTIP_CLOSE_GRACE_MS=160;
export const SALE_TOOLTIP_MAX_CHIPS=6;

const ICON_PATHS:Record<SaleTooltipIcon,string>={
 owned:'/reference/ui/treasure.png',
 crafting:'/reference/ui/wrench.png',
 listed:'/reference/ui/trade.png',
 available:'/reference/ui/plus.png',
 warning:'/reference/ui/warning.png',
 unknown:'/reference/ui/question.png',
};

const isKnownInt=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function buildSaleTooltipModel(row:SaleSafetyData,en:boolean):SaleTooltipModel{
 const locale=en?'en':'zh-CN';
 const fmt=(n:number)=>n.toLocaleString(locale);
 const ownedKnown=isKnownInt(row.owned);
 const craftingKnown=isKnownInt(row.safeToSell)&&isKnownInt(row.keepForCrafting);
 const listedKnown=isKnownInt(row.listedForSale);
 const safeToListKnown=isKnownInt(row.safeToList);
 const ready=ownedKnown&&craftingKnown&&listedKnown&&safeToListKnown;
 const conflict=craftingKnown&&listedKnown?Math.max(0,row.listedForSale!-row.safeToSell!):0;

 const tone:SaleTooltipTone=conflict>0
  ?'conflict'
  :ready
   ?(row.safeToList!>0?'spare':'balanced')
   :'unknown';

 const resultTerm:SaleEquationTerm=conflict>0
  ?{
    key:'result',
    operator:'=',
    icon:'warning',
    label:en?'Over-listed':'超额挂单',
    value:`−${fmt(conflict)}`,
    tone:'conflict',
   }
  :ready
   ?{
     key:'result',
     operator:'=',
     icon:'available',
     label:en?'To list':'可再挂单',
     value:fmt(row.safeToList!),
     tone:row.safeToList!>0?'spare':'balanced',
    }
   :{
     key:'result',
     operator:'=',
     icon:'unknown',
     label:en?'Unverified':'未核实',
     value:'—',
     tone:'unknown',
    };

 const equation:SaleEquationTerm[]=[
  {
   key:'owned',
   operator:'',
   icon:'owned',
   label:en?'Owned':'拥有',
   value:ownedKnown?fmt(row.owned!):'—',
  },
  {
   key:'crafting',
   operator:'−',
   icon:'crafting',
   label:en?'Keep':'制造预留',
   value:craftingKnown?fmt(row.keepForCrafting):'—',
  },
  {
   key:'listed',
   operator:'−',
   icon:'listed',
   label:en?'Listed':'已挂单',
   value:listedKnown?fmt(row.listedForSale!):'—',
  },
  resultTerm,
 ];

 const uniqueNeeded:string[]=[];
 const seen=new Set<string>();
 for(const raw of row.neededForItems??[]){
  const name=typeof raw==='string'?raw.trim():'';
  if(!name||seen.has(name))continue;
  seen.add(name);
  uniqueNeeded.push(name);
 }
 const neededChips=uniqueNeeded.slice(0,SALE_TOOLTIP_MAX_CHIPS);
 const moreNeededCount=Math.max(0,uniqueNeeded.length-SALE_TOOLTIP_MAX_CHIPS);

 const heading=conflict>0
  ?(en?'Over-listed warning':'超额挂单提醒')
  :ready
   ?(en?'Safe-to-list breakdown':'可安全挂单计算')
   :(en?'Listing safety unverified':'挂单安全状态未核实');

 const statusNote=!craftingKnown
  ?(en?'Crafting requirements could not be verified':'制造需求尚未核实')
  :!listedKnown
   ?(en?'Sign in to warframe.market and sync orders':'请登录 warframe.market 并同步订单')
   :conflict>0
    ?(en?'Reduce sell orders to protect crafting reserves':'请减少卖单数量，以保留制造所需部件')
    :ready&&row.safeToList!>0
     ?(en?'Crafting reserves and existing sell orders have been subtracted':'已扣除制造预留与已有卖单')
     :ready
      ?(en?'All spare copies are already listed or reserved':'可安全出售的数量已全部挂单或预留')
      :(en?'Waiting for inventory and order verification':'等待库存与卖单核实');

 return {
  heading,
  statusNote,
  tone,
  equation,
  neededChips,
  moreNeededCount,
  totalNeededCount:uniqueNeeded.length,
  favoritesOnly:Boolean(row.onlyFavorites),
 };
}

export function InventorySaleTooltipContent({model,en}:{model:SaleTooltipModel;en:boolean}){
 const dense=model.equation.some(term=>term.value.length>5);
 return <>
  <div className="inventorySaleTipHeader">
   <strong>{model.heading}</strong>
   {model.favoritesOnly&&<span className="inventorySaleTipFavBadge"><img src="/reference/ui/star2.png" alt=""/>{en?'Favorites only':'仅收藏'}</span>}
  </div>
  <div className={'inventorySaleTipEquation'+(dense?' dense':'')} role="group" aria-label={en?'Safe to list equation':'可挂单公式'}>
   {model.equation.map(term=><div key={term.key} className="inventorySaleTipEquationGroup">
    {term.operator&&<span className="inventorySaleTipOperator" aria-hidden="true">{term.operator}</span>}
    <div className={'inventorySaleTipTerm'+(term.key==='result'?' isResult':'')+(term.tone?' tone-'+term.tone:'')}>
     <strong>{term.value}</strong>
     <span className="inventorySaleTipLabel"><img src={ICON_PATHS[term.icon]} alt=""/><span>{term.label}</span></span>
    </div>
   </div>)}
  </div>
  <p className={'inventorySaleTipNote tone-'+model.tone}>{model.statusNote}</p>
  {model.totalNeededCount>0&&<div className="inventorySaleTipNeeded">
   <div className="inventorySaleTipNeededLabel">
    {en?`Reserved for crafting (${model.totalNeededCount})`:`制造预留目标（${model.totalNeededCount}）`}
   </div>
   <div className="inventorySaleTipChips">
    {model.neededChips.map(name=><span className="inventorySaleTipChip" key={name} title={name}>{name}</span>)}
    {model.moreNeededCount>0&&<span className="inventorySaleTipChip isMore">+{model.moreNeededCount} {en?'more':'项'}</span>}
   </div>
  </div>}
 </>;
}

export type InventorySaleTooltipProps={
 id:string;
 anchor:HTMLElement|null;
 row:SaleSafetyData;
 en:boolean;
 onKeepOpen:()=>void;
 onScheduleClose:()=>void;
 onDismiss:()=>void;
};

export default function InventorySaleTooltip({
 id,
 anchor,
 row,
 en,
 onKeepOpen,
 onScheduleClose,
 onDismiss,
}:InventorySaleTooltipProps){
 const cardRef=useRef<HTMLDivElement>(null);
 const [position,setPosition]=useState<{left:number;top:number;placement:'top'|'bottom'}>({left:8,top:8,placement:'top'});
 const active=Boolean(anchor&&anchor.isConnected);
 const model=buildSaleTooltipModel(row,en);

 useLayoutEffect(()=>{
  if(!anchor||!anchor.isConnected)return;
  const place=()=>{
   if(!anchor.isConnected){onDismiss();return;}
   const rect=anchor.getBoundingClientRect();
   const el=cardRef.current;
   const width=el?.offsetWidth||352;
   const height=el?.offsetHeight||150;
   setPosition(computeTooltipPosition(
    {left:rect.left,top:rect.top,width:rect.width,height:rect.height,bottom:rect.bottom},
    {width,height},
    {width:window.innerWidth,height:window.innerHeight},
    10,
    8
   ));
  };
  place();
 },[anchor,row.owned,row.keepForCrafting,row.listedForSale,row.safeToList,row.safeToSell,row.neededForItems.length,row.onlyFavorites,en,onDismiss]);

 useEscapeHandler(active,onDismiss);

 useEffect(()=>{
  if(!active||!anchor)return;
  const onScroll=(event:Event)=>{
   if(cardRef.current?.contains(event.target as Node))return;
   onDismiss();
  };
  const onResize=()=>onDismiss();
  const onPointerDown=(event:PointerEvent)=>{
   const node=event.target as Node;
   if(!cardRef.current?.contains(node)&&!anchor.contains(node))onDismiss();
  };
  window.addEventListener('scroll',onScroll,true);
  window.addEventListener('resize',onResize);
  document.addEventListener('pointerdown',onPointerDown);
  return()=>{
   window.removeEventListener('scroll',onScroll,true);
   window.removeEventListener('resize',onResize);
   document.removeEventListener('pointerdown',onPointerDown);
  };
 },[active,anchor,onDismiss]);

 if(!active)return null;

 return createPortal(
  <div
   ref={cardRef}
   id={id}
   className={'inventorySaleTooltip tone-'+model.tone}
   role="tooltip"
   data-placement={position.placement}
   style={{left:position.left,top:position.top}}
   onMouseEnter={onKeepOpen}
   onMouseLeave={onScheduleClose}
  >
   <InventorySaleTooltipContent model={model} en={en}/>
  </div>,
  document.body
 );
}
