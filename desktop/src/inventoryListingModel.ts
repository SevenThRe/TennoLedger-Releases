export type ListingPart={id:string;quantity:number};
export type ListingCategory='prime'|'nonprime'|'mod'|'arcane'|'relic';
export type ListingCandidate={
 id:string;
 itemId:string;
 quoteKey?:string;
 slug:string;
 name:string;
 kind:'set'|'part';
 listingCategory?:ListingCategory;
 rank?:number|null;
 subtype?:string|null;
 imageItemId?:string;
 imageOverride?:string;
 guardCountIds?:string[];
 guardUnrankedIds?:string[];
 parts:ListingPart[];
 favorite:boolean;
 reserveSet:boolean;
 blockedReason?:string;
 maxAdditional?:number;
};
export type ListingOptions={preferSets:boolean;keepNear:number;keepFavorites:boolean;mode:'median'|'lowest';offset:number;percent:boolean;minimum:number;maximum:number;deviationPlat:number;deviationPercent:number;maxOrders:number;maxQuantity:number};
export const defaultListingOptions:ListingOptions={preferSets:true,keepNear:2,keepFavorites:true,mode:'median',offset:-1,percent:false,minimum:1,maximum:800000,deviationPlat:5,deviationPercent:20,maxOrders:20,maxQuantity:10};
export type ListingOffer={price:number;quantity:number};
export type ListingQuote={at:number;prices:number[];offers?:ListingOffer[];fallbackOnline?:boolean};
export type ListingInventoryGuard={
 kind:'listing_parts_v1';
 accountScope:string;
 counts:Record<string,number>;
 pendingRecipes:Record<string,number>;
 favorites:string[];
 watchIds:string[];
 keepFavorites:boolean;
 upgradeRanks?:Record<string,Record<string,number>>;
 unrankedEquipmentCounts?:Record<string,number>;
 looseUnrankedMods?:Record<string,number>;
};
export type ListingRow={candidate:ListingCandidate;available:number;quantity:number;price:number|null;reference:number|null;quoteAt:number;warnings:string[];reason:string;parts:ListingPart[]};
export const validQuantity=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
export function validateListingOptions(o:ListingOptions){
 if(!['median','lowest'].includes(o.mode)||!Number.isFinite(o.offset)||Math.abs(o.offset)>800000||![o.preferSets,o.keepFavorites,o.percent].every(v=>typeof v==='boolean')||!Number.isInteger(o.keepNear)||o.keepNear<0||o.keepNear>2||![o.minimum,o.maximum,o.maxOrders,o.maxQuantity].every(v=>Number.isSafeInteger(v)&&v>0)||o.minimum>o.maximum||o.maximum>800000||o.maxOrders>100||o.maxQuantity>9998||![o.deviationPlat,o.deviationPercent].every(v=>Number.isFinite(v)&&v>=0&&v<=800000))throw Error('配置数值无效 / Invalid configuration');
}
export function listingParts(parts:readonly ListingPart[]):ListingPart[]{
 const counts=new Map<string,number>();
 if(!parts.length)throw Error('套装组成未知 / Unknown composition');
 for(const p of parts){const n=(counts.get(p.id)??0)+p.quantity;if(!p.id||!validQuantity(p.quantity)||!p.quantity||!validQuantity(n))throw Error('部件数量无效 / Invalid component quantity');counts.set(p.id,n);}
 return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([id,quantity])=>({id,quantity}));
}
const SUPPLY_WALL_MIN_QUANTITY=3;
const AUTO_DEVIATION_WARNING='售价偏离参考价 / Price deviates from reference';
function trimUpperListingOutliers(offers:ListingOffer[]):ListingOffer[]{
 const out=[...offers];
 if(out.length<=1)return out;
 for(let i=2;i<out.length;i++){
  const prev=out[i-1].price,curr=out[i].price;
  if(curr>=prev*2&&curr-prev>=8){out.length=i;return out;}
 }
 if(out.length===2&&out[1].price>=out[0].price*2&&out[1].price-out[0].price>=8)out.length=1;
 return out;
}
function isSingleSellerLowballBait(p0:number,p1:number):boolean{
 return (p0<=p1*0.65&&p1-p0>=4)||(p0<=p1*0.5&&p1-p0>=3);
}
export function listingPrice(quote:ListingQuote|undefined,o:ListingOptions,now:number){
 const warnings:string[]=[];
 if(!quote||!Number.isFinite(quote.at)||quote.at>now+5000||now-quote.at>120000)return {price:null,reference:null,warnings,reason:'报价缺失或超过 2 分钟 / Missing or stale quote'};
 const rawOffers:ListingOffer[]=Array.isArray(quote.offers)&&quote.offers.length
  ?quote.offers.filter(row=>row&&Number.isSafeInteger(row.price)&&row.price>=1&&row.price<=800000&&Number.isSafeInteger(row.quantity)&&row.quantity>=1).map(row=>({price:row.price,quantity:row.quantity}))
  :quote.prices.filter(p=>Number.isSafeInteger(p)&&p>=1&&p<=800000).map(price=>({price,quantity:1}));
 rawOffers.sort((a,b)=>a.price-b.price||b.quantity-a.quantity);
 if(!rawOffers.length)return {price:null,reference:null,warnings,reason:'没有有效报价 / No eligible offers'};
 const top=trimUpperListingOutliers(rawOffers.slice(0,5));
 const effective=top.length>=3&&isSingleSellerLowballBait(top[0].price,top[1].price)?top.slice(1):top;
 const reference=effective.length===1
  ?effective[0].price
  :effective.length===2
   ?(effective[0].quantity>=SUPPLY_WALL_MIN_QUANTITY?effective[0].price:(effective[0].price+effective[1].price)/2)
   :(effective[0].quantity>=SUPPLY_WALL_MIN_QUANTITY?effective[0].price:effective[1].price);
 const base=o.mode==='lowest'?effective[0].price:reference;
 const price=Math.max(o.minimum,Math.min(o.maximum,Math.round(o.percent?base*(1+o.offset/100):base+o.offset)));
 if(quote.fallbackOnline)warnings.push('暂无游戏中卖家，已参考在线卖家报价 / No in-game sellers; referenced online sellers');
 if(rawOffers.length<3)warnings.push('报价少于 3 名卖家 / Fewer than 3 sellers');
 if(Math.abs(price-reference)>o.deviationPlat||Math.abs(price-reference)/reference*100>o.deviationPercent)warnings.push(AUTO_DEVIATION_WARNING);
 return {price,reference,warnings,reason:''};
}
export const candidateQuoteKey=(c:Pick<ListingCandidate,'itemId'|'quoteKey'|'rank'|'subtype'>):string=>
 c.quoteKey??(c.rank!=null||c.subtype!=null?`${c.itemId}:r=${c.rank??''}:s=${c.subtype??''}`:c.itemId);

/** All set and part rows draw from one ledger. Unknown stock never means zero. */
export function allocateListings(candidates:readonly ListingCandidate[],stock:Readonly<Record<string,number|null>>,reserved:Readonly<Record<string,number|null>>,listed:Readonly<Record<string,number>>,quotes:Readonly<Record<string,ListingQuote>>,options:ListingOptions,now:number,selection?:ReadonlySet<string>,overrides:Readonly<Record<string,{quantity:number;price:number}>>={}){
 validateListingOptions(options);
 const ids=new Set<string>(),marketVariantKeys=new Set<string>();
 const parsed=candidates.map(c=>{
  const variantKey=JSON.stringify([c.itemId,c.rank??null,c.subtype??null]);
  if(!c.id||ids.has(c.id)||!c.itemId||marketVariantKeys.has(variantKey))throw Error('重复物品映射 / Duplicate item mapping');
  ids.add(c.id);marketVariantKeys.add(variantKey);
  return {...c,parts:listingParts(c.parts)};
 });
 const keep:Record<string,number|null>={...reserved},near=new Set<string>();
 for(const c of parsed){
  if(options.keepFavorites&&c.favorite)for(const p of c.parts)keep[p.id]=stock[p.id]??null;
  if(c.kind==='set'&&c.reserveSet&&options.keepNear>0){
   const known=c.parts.every(p=>validQuantity(stock[p.id])),missing=c.parts.filter(p=>known&&stock[p.id]!<p.quantity).length;
   if(known&&missing>0&&missing<=options.keepNear&&c.parts.some(p=>stock[p.id]!>0))for(const p of c.parts){if(keep[p.id]!==null){keep[p.id]=Math.max(keep[p.id]??0,Math.min(stock[p.id]!,p.quantity));near.add(p.id);}}
  }
 }
 const left:Record<string,number|null>={};
 for(const c of parsed)for(const p of c.parts){const owned=stock[p.id],r=keep[p.id],l=listed[p.id]??0;left[p.id]=validQuantity(owned)&&validQuantity(r)&&validQuantity(l)?Math.max(0,owned-r-l):null;}
 const quoteByCandidateId=new Map(parsed.map(c=>[c.id,listingPrice(quotes[candidateQuoteKey(c)],options,now)]));
 let accepted=0;
 const rows:ListingRow[]=[];
 for(const c of [...parsed].sort((a,b)=>{
  const kindOrder=options.preferSets?Number(b.kind==='set')-Number(a.kind==='set'):Number(a.kind==='set')-Number(b.kind==='set');
  if(kindOrder!==0)return kindOrder;
  const priceA=quoteByCandidateId.get(a.id)?.reference??-1;
  const priceB=quoteByCandidateId.get(b.id)?.reference??-1;
  if(priceB!==priceA)return priceB-priceA;
  return a.id.localeCompare(b.id);
 })){
  const q=quoteByCandidateId.get(c.id)!,available=c.parts.every(p=>left[p.id]!=null)?Math.min(...c.parts.map(p=>Math.floor(left[p.id]!/p.quantity))):0;
  const edit=overrides[c.id];let quantity=Math.min(available,options.maxQuantity,c.maxAdditional??9998),price=q.price,reason=q.reason,warnings=[...q.warnings];
  if(c.parts.some(p=>left[p.id]==null))reason='库存或保留需求待核实 / Inventory or reserves unknown';
  else if(!available)reason=c.parts.some(p=>near.has(p.id))?'保留：接近完整套装 / Reserved for near-complete set':'已保留或已挂单 / Reserved or already listed';
  if(c.maxAdditional!=null&&(!validQuantity(c.maxAdditional)||c.maxAdditional===0))reason='已有订单达到数量上限 / Existing order at quantity limit';
  if(c.blockedReason)reason=c.blockedReason;
  if(selection&&!selection.has(c.id))reason='未选择 / Not selected';
  if(edit){if(!Number.isSafeInteger(edit.quantity)||edit.quantity<1||edit.quantity>quantity||!Number.isSafeInteger(edit.price)||edit.price<options.minimum||edit.price>options.maximum)reason='手动数量或价格超出范围 / Invalid override';else {quantity=edit.quantity;price=edit.price;warnings=warnings.filter(w=>w!==AUTO_DEVIATION_WARNING);if(q.reference!==null&&(Math.abs(price-q.reference)>options.deviationPlat||Math.abs(price-q.reference)/q.reference*100>options.deviationPercent))warnings.push('手动售价偏离参考价 / Manual price deviation');}}
  if(accepted>=options.maxOrders&&!reason)reason='已达本次数量限制 / Order limit reached';
  if(reason||price===null)quantity=0;
  if(quantity){accepted++;for(const p of c.parts)left[p.id]!-=p.quantity*quantity;}
  rows.push({candidate:c,available,quantity,price,reference:q.reference,quoteAt:quotes[candidateQuoteKey(c)]?.at??0,warnings:[...new Set(warnings)],reason,parts:c.parts});
 }
 return {rows,keep,left,total:rows.reduce((n,r)=>n+r.quantity*(r.price??0),0)};
}
export type ListingOrder={id:string;itemId:string;type:string;quantity:number;platinum:number;visible?:boolean;rank?:number|null;subtype?:string|null;perTrade?:number|null;charges?:number|null;amberStars?:number|null;cyanStars?:number|null};
export function listingOrdersFingerprint(orders:readonly ListingOrder[]){
 const ids=new Set<string>();for(const o of orders)if(!o.id||ids.has(o.id)||!o.itemId||!['buy','sell'].includes(o.type)||!validQuantity(o.quantity)||o.quantity<1||!Number.isSafeInteger(o.platinum)||o.platinum<1)throw Error('订单数据无效 / Invalid orders');else ids.add(o.id);
 return JSON.stringify([...orders].sort((a,b)=>a.id.localeCompare(b.id)).map(o=>[o.id,o.itemId,o.type,o.quantity,o.platinum,o.visible!==false,o.rank??null,o.subtype??null,o.perTrade??1,o.charges??null,o.amberStars??null,o.cyanStars??null]));
}
export function buildListingInventoryGuard(
 snapshot:{accountScope?:string|null;counts:Record<string,number>;pendingRecipes?:Record<string,number>|null;favorites?:string[]|null;upgradeCountsByRank?:Record<string,Record<string,number>|null>|null;unrankedEquipmentCounts?:Record<string,number|null>|null;looseUnrankedMods?:Record<string,number|null>|null},
 rows:readonly ListingRow[],
 parentByCandidateId:Readonly<Record<string,string>>,
 keepFavorites:boolean,
):ListingInventoryGuard{
 const partIds=new Set<string>();
 const watchIds=new Set<string>();
 const upgradeRanks:Record<string,Record<string,number>>={};
 const unrankedEquipmentCounts:Record<string,number>={};
 const looseUnrankedMods:Record<string,number>={};
 let hasUpgradeRanks=false;
 let hasUnrankedEquipment=false;
 let hasLooseMods=false;
 for(const row of rows){
  watchIds.add(row.candidate.id);
  if(row.candidate.imageItemId)watchIds.add(row.candidate.imageItemId);
  const parentId=parentByCandidateId[row.candidate.id];
  if(parentId)watchIds.add(parentId);
  if(row.candidate.guardCountIds?.length){
   for(const gid of row.candidate.guardCountIds){
    partIds.add(gid);
    watchIds.add(gid);
   }
  }
  if(row.candidate.guardUnrankedIds?.length&&snapshot.unrankedEquipmentCounts){
   for(const uid of row.candidate.guardUnrankedIds){
    const rawVal=snapshot.unrankedEquipmentCounts[uid];
    unrankedEquipmentCounts[uid]=validQuantity(rawVal)?rawVal:0;
    watchIds.add(uid);
    hasUnrankedEquipment=true;
   }
  }
  for(const part of row.parts){
   const rankIdx=part.id.indexOf('#rank=');
   if(rankIdx>0){
    const lotusId=part.id.slice(0,rankIdx);
    const rankStr=part.id.slice(rankIdx+6);
    watchIds.add(lotusId);
    const rankMap=upgradeRanks[lotusId]??(upgradeRanks[lotusId]={});
    rankMap[rankStr]=snapshot.upgradeCountsByRank?.[lotusId]?.[rankStr]??0;
    hasUpgradeRanks=true;
    if(row.candidate.listingCategory==='mod'&&rankStr==='0'&&snapshot.looseUnrankedMods&&Object.hasOwn(snapshot.looseUnrankedMods,lotusId)){
     const looseVal=snapshot.looseUnrankedMods[lotusId];
     if(validQuantity(looseVal)){
      looseUnrankedMods[lotusId]=looseVal;
      hasLooseMods=true;
     }
    }
   }else if(!part.id.startsWith('relic:')){
    partIds.add(part.id);
    watchIds.add(part.id);
   }
  }
 }
 const counts:Record<string,number>={};
 const pendingRecipes:Record<string,number>={};
 for(const id of [...partIds].sort()){
  counts[id]=snapshot.counts[id]??0;
  pendingRecipes[id]=snapshot.pendingRecipes?.[id]??0;
 }
 const watchedIds=[...watchIds].sort();
 const favorites=[...new Set((snapshot.favorites??[]).filter(id=>watchIds.has(id)))].sort();
 return {
  kind:'listing_parts_v1',
  accountScope:snapshot.accountScope??'',
  counts,
  pendingRecipes,
  favorites,
  watchIds:watchedIds,
  keepFavorites,
  ...(hasUpgradeRanks?{upgradeRanks}:{}),
  ...(hasUnrankedEquipment?{unrankedEquipmentCounts}:{}),
  ...(hasLooseMods?{looseUnrankedMods}:{}),
 };
}
export function matchesListingInventoryGuard(
 current:{complete?:boolean;accountScope?:string|null;counts:Record<string,number>;pendingRecipes?:Record<string,number>|null;favorites?:string[]|null;upgradeCountsByRank?:Record<string,Record<string,number>|null>|null;unrankedEquipmentCounts?:Record<string,number|null>|null;looseUnrankedMods?:Record<string,number|null>|null}|null,
 guard:ListingInventoryGuard,
):boolean{
 if(!current?.complete||!guard.accountScope||current.accountScope!==guard.accountScope||!current.pendingRecipes||!Array.isArray(current.favorites))return false;
 for(const [id,expectedCount] of Object.entries(guard.counts)){
  const liveCount=current.counts[id]??0;
  if(!validQuantity(liveCount)||liveCount<expectedCount)return false;
 }
 for(const [id,expectedPending] of Object.entries(guard.pendingRecipes)){
  const livePending=current.pendingRecipes[id]??0;
  if(!validQuantity(livePending)||livePending>expectedPending)return false;
 }
 if(guard.upgradeRanks){
  if(!current.upgradeCountsByRank)return false;
  for(const [lotusId,rankMap] of Object.entries(guard.upgradeRanks)){
   const liveMap=current.upgradeCountsByRank[lotusId];
   if(!liveMap)return false;
   for(const [rankStr,expectedQty] of Object.entries(rankMap)){
    const liveQty=liveMap[rankStr]??0;
    if(!validQuantity(liveQty)||liveQty<expectedQty)return false;
   }
  }
 }
 if(guard.unrankedEquipmentCounts){
  if(!current.unrankedEquipmentCounts)return false;
  for(const [id,expectedQty] of Object.entries(guard.unrankedEquipmentCounts)){
   const liveQty=current.unrankedEquipmentCounts[id];
   if(!validQuantity(liveQty)||liveQty<expectedQty)return false;
  }
 }
 if(guard.looseUnrankedMods){
  if(!current.looseUnrankedMods)return false;
  for(const [id,expectedQty] of Object.entries(guard.looseUnrankedMods)){
   const liveQty=current.looseUnrankedMods[id];
   if(!validQuantity(liveQty)||liveQty<expectedQty)return false;
  }
 }
 if(guard.keepFavorites){
  const expectedFavs=new Set(guard.favorites);
  const watched=new Set(guard.watchIds);
  for(const fav of current.favorites){
   if(watched.has(fav)&&!expectedFavs.has(fav))return false;
  }
 }
 return true;
}
export type ListingResult={id:string;state:'pending'|'sending'|'success'|'failed'|'uncertain'|'cancelled';message:string};
/** Used once. The journal is durably saved BEFORE every mutation. No write retries. */
export class InventoryListingRunner{
 private used=false;private stop=false;cancel(){this.stop=true;}
 async run(rows:readonly ListingRow[],io:{validate:(row:ListingRow)=>Promise<void>;write:(r:ListingRow)=>Promise<{id:string}>;journal:(r:ListingRow|null)=>void;reconcile:(r:ListingRow)=>Promise<{id:string}|null>;publish:(r:ListingResult[])=>void;wait:()=>Promise<void>}){
  if(this.used)throw Error('请重新生成预览 / Preview already used');this.used=true;
  const result:ListingResult[]=rows.filter(r=>r.quantity>0).map(r=>({id:r.candidate.id,state:'pending',message:''}));
  const publish=()=>io.publish(result.map(r=>({...r})));publish();
  for(const out of result){if(this.stop)break;const row=rows.find(r=>r.candidate.id===out.id)!;let sent=false;
   try{await io.wait();await io.validate(row);if(this.stop)break;io.journal(row);out.state='sending';publish();sent=true;const receipt=await io.write(row);if(!receipt?.id)throw Error('缺少订单回执 / Missing receipt');io.journal(null);out.state='success';out.message=receipt.id;}
   catch(error){out.state=sent?'uncertain':'failed';out.message=String(error);if(sent){try{const receipt=await io.reconcile(row);if(receipt?.id){io.journal(null);out.state='success';out.message=receipt.id;}}catch{} }publish();break;}
   publish();
  }
  for(const row of result)if(row.state==='pending'){row.state='cancelled';row.message='未发送 / Not sent';}publish();return result;
 }
}
