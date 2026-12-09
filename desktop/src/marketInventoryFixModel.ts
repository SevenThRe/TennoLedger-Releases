import {saleSnapshot} from './saleSnapshot.ts';
import type {SaleRecipe} from './saleCrafting.ts';
import type {DemandSnapshot} from './resourceDemand.ts';
import type {InventorySet} from './inventorySetsModel.ts';
import type {CraftingReserveMode} from './marketPreferencesModel.ts';

export type FixCatalogItem={id?:string;name?:string;category?:string;maxRank?:number};
export type FixSources={marketSlugs?:Record<string,string>};
export type FixMarketItem={id?:string;gameRef?:string;slug?:string;maxRank?:number|null};

export type ReserveEntry={
 owned:number;
 keepForCrafting:number;
 safeToSell:number|null;
};

export type ReserveMap=ReadonlyMap<string,ReserveEntry>&{readonly verified?:boolean};

export function buildCraftingReserveMap(
 catalog:readonly FixCatalogItem[],
 recipes:readonly SaleRecipe[]|null,
 sources:FixSources|null,
 snapshot:DemandSnapshot|null,
 reserveMode:CraftingReserveMode,
):ReserveMap{
 if(!snapshot?.complete||!recipes?.length||!catalog.length||!sources?.marketSlugs){
  return Object.assign(new Map<string,ReserveEntry>(),{verified:false as const});
 }
 const validCatalog=catalog.filter((i):i is {id:string;name:string;category?:string;maxRank?:number}=>typeof i.id==='string'&&!!i.id&&typeof i.name==='string');
 const items=new Map(validCatalog.map(i=>[i.id,i]));
 const rows=validCatalog
  .filter(i=>i.category==='component'&&!!sources.marketSlugs?.[i.id])
  .map(i=>({id:i.id,owned:snapshot.counts[i.id]??0}));
 const computed=saleSnapshot(rows,recipes,items,snapshot,reserveMode==='favorites');
 return Object.assign(
  new Map(
   computed.map(r=>[
    r.id,
    {
     owned:r.owned,
     keepForCrafting:r.keepForCrafting,
     safeToSell:r.safeToSell,
    },
   ]),
  ),
  {verified:true as const},
 );
}

export type FixOrderResolution={
 available:number|null;
 rawOwned:number|null;
 keepForCrafting:number;
 detailZh:string;
 detailEn:string;
};

export function resolveFixOrderAvailability(params:{
 rawOwned:number|null;
 market:FixMarketItem|undefined;
 setContracts:readonly InventorySet[];
 reserveMap:ReserveMap;
 respectCraftingReserve:boolean;
}):FixOrderResolution{
 const {rawOwned,market,setContracts,reserveMap,respectCraftingReserve}=params;
 if(rawOwned==null||!Number.isSafeInteger(rawOwned)||rawOwned<0){
  return {available:null,rawOwned:null,keepForCrafting:0,detailZh:'',detailEn:''};
 }
 if(!respectCraftingReserve){
  return {
   available:rawOwned,
   rawOwned,
   keepForCrafting:0,
   detailZh:`总库存 ${rawOwned}`,
   detailEn:`Total stock ${rawOwned}`,
  };
 }

 const reserveVerified=reserveMap.verified??reserveMap.size>0;
 if(!reserveVerified){
  return {
   available:null,
   rawOwned,
   keepForCrafting:0,
   detailZh:'制造预留待核实',
   detailEn:'Crafting reserve unverified',
  };
 }

 const slug=String(market?.slug??'');
 const gameRef=typeof market?.gameRef==='string'?market.gameRef:'';

 if(slug.endsWith('_set')&&gameRef){
  const matches=setContracts.filter(s=>s.slug===slug&&s.parentId===gameRef);
  if(matches.length===1&&matches[0].parts?.length){
   const partLimits:number[]=[];
   let anyReserved=false;
   for(const part of matches[0].parts){
    const entry=reserveMap.get(part.itemId);
    if(!entry)continue;
    if(entry.safeToSell===null){
     return {
      available:null,
      rawOwned,
      keepForCrafting:entry.keepForCrafting,
      detailZh:'制造预留待核实',
      detailEn:'Crafting reserve unverified',
     };
    }
    if(entry.keepForCrafting>0)anyReserved=true;
    partLimits.push(Math.floor(entry.safeToSell/Math.max(1,part.quantity)));
   }
   if(partLimits.length>0){
    const sellable=Math.min(rawOwned,...partLimits);
    const keep=Math.max(0,rawOwned-sellable);
    return {
     available:sellable,
     rawOwned,
     keepForCrafting:keep,
     detailZh:anyReserved||keep>0
      ?`完整套 ${rawOwned} · 扣除制造预留后可售 ${sellable}`
      :`完整套 ${rawOwned} · 无需预留`,
     detailEn:anyReserved||keep>0
      ?`Full sets ${rawOwned} · Sellable after reserve ${sellable}`
      :`Full sets ${rawOwned} · No reserve`,
    };
   }
  }
 }

 if(gameRef){
  const entry=reserveMap.get(gameRef);
  if(entry){
   if(entry.safeToSell===null){
    return {
     available:null,
     rawOwned,
     keepForCrafting:entry.keepForCrafting,
     detailZh:'制造预留待核实',
     detailEn:'Crafting reserve unverified',
    };
   }
   const sellable=Math.max(0,Math.min(rawOwned,entry.safeToSell));
   return {
    available:sellable,
    rawOwned,
    keepForCrafting:entry.keepForCrafting,
    detailZh:entry.keepForCrafting>0
     ?`库存 ${rawOwned} · 制造预留 ${entry.keepForCrafting} · 可售 ${sellable}`
     :`库存 ${rawOwned} · 无需预留`,
    detailEn:entry.keepForCrafting>0
     ?`Stock ${rawOwned} · Reserved ${entry.keepForCrafting} · Sellable ${sellable}`
     :`Stock ${rawOwned} · No reserve`,
   };
  }
 }

 return {
  available:rawOwned,
  rawOwned,
  keepForCrafting:0,
  detailZh:`库存 ${rawOwned}`,
  detailEn:`Stock ${rawOwned}`,
 };
}

export type FixStockPart={
 key:string;
 perUnit:number;
 available:number|null;
};

export function buildFixStockParts(
 orders:readonly {id:string;type:'sell'|'buy'}[],
 params:{
  marketFor:(order:any)=>FixMarketItem|undefined;
  setContracts:readonly InventorySet[];
  reserveMap:ReserveMap;
  counts?:Readonly<Record<string,number>>|null;
  complete?:boolean;
  respectCraftingReserve:boolean;
 },
):Map<string,FixStockPart[]>{
 const out=new Map<string,FixStockPart[]>();
 const {marketFor,setContracts,reserveMap,counts,complete,respectCraftingReserve}=params;
 const reserveVerified=reserveMap.verified??reserveMap.size>0;
 const partAvailable=(partId:string):number|null=>{
  if(respectCraftingReserve){
   if(!reserveVerified)return null;
   const entry=reserveMap.get(partId);
   if(entry)return entry.safeToSell;
  }
  if(!counts)return null;
  if(Object.hasOwn(counts,partId)){
   const n=counts[partId];
   return typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:null;
  }
  return complete?0:null;
 };
 for(const order of orders){
  if(order.type!=='sell')continue;
  const market=marketFor(order);
  const slug=String(market?.slug??'');
  const gameRef=typeof market?.gameRef==='string'?market.gameRef:'';
  if(slug.endsWith('_set')&&gameRef){
   const matches=setContracts.filter(s=>s.slug===slug&&s.parentId===gameRef);
   if(matches.length===1&&matches[0].parts?.length){
    out.set(
     order.id,
     matches[0].parts.map(p=>({
      key:p.itemId,
      perUnit:Math.max(1,p.quantity),
      available:partAvailable(p.itemId),
     })),
    );
    continue;
   }
  }
  if(gameRef&&(reserveMap.has(gameRef)||setContracts.some(s=>s.parts?.some(p=>p.itemId===gameRef)))){
   out.set(order.id,[{key:gameRef,perUnit:1,available:partAvailable(gameRef)}]);
  }
 }
 return out;
}
