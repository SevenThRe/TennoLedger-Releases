import type {CraftReservation} from './saleCrafting.ts';
import type {ListingReservation} from './saleListings.ts';
import type {SaleMarketItem,SaleMarketOrder} from './saleOrderParts.ts';

export type SaleFilterMode='all'|'safe'|'overlisted';
export type SaleFilterRow=Pick<ListingReservation,'safeToList'|'listedForSale'>&Pick<CraftReservation,'safeToSell'>;

const cap=2147483647;
const validCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=cap;
const normalizeSlug=(slug?:string|null)=>slug?.trim().toLowerCase()||'';

export function isOverlistedRow(row:Partial<Pick<SaleFilterRow,'safeToSell'|'listedForSale'>>|undefined):boolean{
 if(!row)return false;
 return validCount(row.safeToSell)&&validCount(row.listedForSale)&&row.listedForSale>row.safeToSell;
}

export function countOverlisted(rows:ReadonlyMap<string,Partial<SaleFilterRow>&{owned?:number}>):number{
 let count=0;
 for(const row of rows.values()){
  if((row.owned===undefined||row.owned>0)&&isOverlistedRow(row))count++;
 }
 return count;
}

export function matchesSaleFilterMode(id:string,mode:SaleFilterMode,rows:ReadonlyMap<string,Partial<SaleFilterRow>>):boolean{
 if(mode==='all')return true;
 const row=rows.get(id);
 if(mode==='safe'){
  const n=row?.safeToList;
  return typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
 }
 if(mode==='overlisted')return isOverlistedRow(row);
 return false;
}

export function matchesSaleFilter(id:string,active:boolean,rows:ReadonlyMap<string,Pick<ListingReservation,'safeToList'>>):boolean{
 return matchesSaleFilterMode(id,active?'safe':'all',rows);
}

export type ListedSlugMap=ReadonlyMap<string,number>&{
 readonly bySubtype?:ReadonlyMap<string,number>;
 readonly untypedBySlug?:ReadonlyMap<string,number>;
 readonly byRank?:ReadonlyMap<string,number>;
 readonly unrankedFieldBySlug?:ReadonlyMap<string,number>;
};

const addSaturated=(map:Map<string,number>,key:string,qty:number)=>{
 const sum=BigInt(map.get(key)??0)+BigInt(qty);
 map.set(key,Number(sum>BigInt(cap)?BigInt(cap):sum));
};

/** Map every WFM item slug to its active account sell-order quantity (with non-enumerable subtype/rank breakdown); null when account orders are unverified. */
export function buildListedBySlug(market:readonly SaleMarketItem[]|null,orders:readonly SaleMarketOrder[]|null):ListedSlugMap|null{
 if(market===null||orders===null)return null;
 const byMarketId=new Map<string,SaleMarketItem[]>();
 for(const item of market){
  if(!item?.id)continue;
  const bucket=byMarketId.get(item.id)??[];
  bucket.push(item);
  byMarketId.set(item.id,bucket);
 }
 const totals=new Map<string,number>(),bySubtype=new Map<string,number>(),untypedBySlug=new Map<string,number>(),byRank=new Map<string,number>(),unrankedFieldBySlug=new Map<string,number>(),seen=new Set<string>();
 for(const order of orders){
  if(!order||order.type!=='sell'||!validCount(order.quantity)||order.quantity<=0)continue;
  if(order.id){
   if(seen.has(order.id))continue;
   seen.add(order.id);
  }
  const candidates=order.itemId?byMarketId.get(order.itemId):undefined;
  const item=(candidates&&candidates.length===1?candidates[0]:undefined)??order.item;
  const slug=normalizeSlug(item?.slug);
  if(!slug)continue;
  addSaturated(totals,slug,order.quantity);
  const sub=typeof order.subtype==='string'?order.subtype.trim().toLowerCase():'';
  if(sub)addSaturated(bySubtype,`${slug}::${sub}`,order.quantity);
  else addSaturated(untypedBySlug,slug,order.quantity);
  if(typeof order.rank==='number'&&Number.isInteger(order.rank)&&order.rank>=0)addSaturated(byRank,`${slug}::${order.rank}`,order.quantity);
  else addSaturated(unrankedFieldBySlug,slug,order.quantity);
 }
 Object.defineProperties(totals,{
  bySubtype:{value:bySubtype,enumerable:false},
  untypedBySlug:{value:untypedBySlug,enumerable:false},
  byRank:{value:byRank,enumerable:false},
  unrankedFieldBySlug:{value:unrankedFieldBySlug,enumerable:false},
 });
 return totals as ListedSlugMap;
}

export function resolveListedForItem(
 id:string,
 safety:ReadonlyMap<string,Pick<ListingReservation,'listedForSale'>>,
 listedBySlug:ListedSlugMap|null,
 tradeSlugs:Readonly<Record<string,string>>,
 explicitSlug?:string,
 rank?:number|null,
):number|null{
 const fromSafety=safety.get(id)?.listedForSale;
 if(fromSafety!==undefined&&fromSafety!==null)return fromSafety;
 if(listedBySlug===null)return null;
 const slug=normalizeSlug(explicitSlug??tradeSlugs[id]);
 if(!slug)return 0;
 if(typeof rank==='number'&&Number.isInteger(rank)&&rank>=0&&listedBySlug.byRank){
  const byRankQty=listedBySlug.byRank.get(`${slug}::${rank}`)??0;
  if(rank===0&&listedBySlug.unrankedFieldBySlug){
   const untypedQty=listedBySlug.unrankedFieldBySlug.get(slug)??0;
   return Math.min(cap,byRankQty+untypedQty);
  }
  return byRankQty;
 }
 return listedBySlug.get(slug)??0;
}

export function relicListedCount(marketSlug:string|null|undefined,listedBySlug:ListedSlugMap|null|undefined,refinement?:string|null):number|null{
 if(listedBySlug==null)return null;
 const slug=normalizeSlug(marketSlug);
 if(!slug)return 0;
 const sub=typeof refinement==='string'?refinement.trim().toLowerCase():'';
 if(sub&&listedBySlug.bySubtype){
  const exact=listedBySlug.bySubtype.get(`${slug}::${sub}`)??0;
  const untyped=listedBySlug.untypedBySlug?.get(slug)??0;
  return Math.min(cap,exact+untyped);
 }
 return listedBySlug.get(slug)??0;
}
