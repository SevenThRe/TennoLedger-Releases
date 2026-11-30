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

/** Map every WFM item slug to its active account sell-order quantity; null when account orders are unverified. */
export function buildListedBySlug(market:readonly SaleMarketItem[]|null,orders:readonly SaleMarketOrder[]|null):ReadonlyMap<string,number>|null{
 if(market===null||orders===null)return null;
 const byMarketId=new Map<string,SaleMarketItem[]>();
 for(const item of market){
  if(!item?.id)continue;
  const bucket=byMarketId.get(item.id)??[];
  bucket.push(item);
  byMarketId.set(item.id,bucket);
 }
 const totals=new Map<string,number>(),seen=new Set<string>();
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
  const sum=BigInt(totals.get(slug)??0)+BigInt(order.quantity);
  totals.set(slug,Number(sum>BigInt(cap)?BigInt(cap):sum));
 }
 return totals;
}

export function resolveListedForItem(
 id:string,
 safety:ReadonlyMap<string,Pick<ListingReservation,'listedForSale'>>,
 listedBySlug:ReadonlyMap<string,number>|null,
 tradeSlugs:Readonly<Record<string,string>>,
 explicitSlug?:string,
):number|null{
 const fromSafety=safety.get(id)?.listedForSale;
 if(fromSafety!==undefined&&fromSafety!==null)return fromSafety;
 if(listedBySlug===null)return null;
 const slug=normalizeSlug(explicitSlug??tradeSlugs[id]);
 return slug?(listedBySlug.get(slug)??0):0;
}

export function relicListedCount(marketSlug:string|null|undefined,listedBySlug:ReadonlyMap<string,number>|null|undefined):number|null{
 if(listedBySlug==null)return null;
 const slug=normalizeSlug(marketSlug);
 return slug?(listedBySlug.get(slug)??0):0;
}
