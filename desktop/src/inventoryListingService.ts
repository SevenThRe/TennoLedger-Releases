import {invoke} from '@tauri-apps/api/core';
import {saleSnapshot} from './saleSnapshot';
import {saleOrderParts} from './saleOrderParts';
import {saleAccountResponse} from './saleAccountResponse';
import type {SaleRecipe} from './saleCrafting';
import type {InventorySet} from './inventorySetsModel';
import type {LiveCollection} from './useCollectionSnapshot';
import type {MarketSession} from './MarketAccount';
import {cleanItemLabel,craftingNames,itemName,qualifyPartWithParent} from './itemNames';
import {listingParts,listingOrdersFingerprint,validQuantity,type ListingCandidate,type ListingInventoryGuard,type ListingQuote,type ListingOrder} from './inventoryListingModel';

export type ListingCatalogItem={
 id:string;
 name:string;
 zh?:string;
 category:string;
 prime:boolean;
 maxRank:number;
 image?:string;
 imageUrl?:string;
 recipe?:{parts:{itemId:string}[]};
 displayParts?:{itemId:string}[];
};

type MarketItem={
 id:string;
 slug:string;
 gameRef?:string;
 maxRank?:number|null;
 subtypes?:string[];
 maxCharges?:number|null;
 maxAmberStars?:number|null;
 maxCyanStars?:number|null;
 bulkTradable?:boolean;
 tags?:string[];
 i18n?:Record<string,{name?:string}>;
};

export const listingContext=(s:MarketSession)=>JSON.stringify([s.accountId,s.platform,s.sessionGeneration,s.connected,s.verified]);
export function assertListingSession(s:MarketSession){if(!s.connected||s.verified!==true||!s.accountId||!s.platform||!Number.isSafeInteger(s.sessionGeneration))throw Error('请登录并验证市场账号 / Sign in with a verified market account');}
export const listingRequest=(s:MarketSession,action:string,key='',body:Record<string,unknown>={},guards?:{inventory:LiveCollection|ListingInventoryGuard;orders:ListingOrder[]})=>invoke<{data:unknown;fetchedAt:string}>('market_request_scoped',{action,key,body,platform:s.platform,expectedAccount:s.accountId,expectedPlatform:s.platform,expectedGeneration:s.sessionGeneration,expectedInventory:guards?.inventory,expectedOrders:guards?.orders,forceRefresh:action==='book'});
export function decodeListingOrders(data:unknown){const orders=saleAccountResponse([],data).orders as ListingOrder[];listingOrdersFingerprint(orders);return orders;}
export function assertListingSnapshot(s:LiveCollection|null,scope:string,now=Date.now()):asserts s is LiveCollection{
 if(!s?.complete||s.accountScope!==scope||!s.accountScope||!Array.isArray(s.favorites)||!s.pendingRecipes||!s.masteryAccount?.ranksComplete||!Number.isFinite(Date.parse(s.capturedAt))||Date.parse(s.capturedAt)>now+5000||now-Date.parse(s.capturedAt)>600000)throw Error('请同步当前账号完整库存（10 分钟内），包括精通与制造队列 / Sync complete, recent inventory');
}

export const qualifyListingPartName=qualifyPartWithParent;

const json=async(path:string)=>{const r=await fetch(path);if(!r.ok)throw Error('目录读取失败 / Catalog unavailable');return r.json();};

export async function loadListingInputs(items:ListingCatalogItem[],en:boolean,session:MarketSession,scope:string,keepUnmastered:boolean){
 assertListingSession(session);
 const snapshot=await invoke<LiveCollection|null>('load_collection');assertListingSnapshot(snapshot,scope);
 const [setData,craftData,sourceData,marketData,orderData]=await Promise.all([json('/inventory-sets.json'),json('/sale-crafting-index.json'),json('/mastery-sources.json'),listingRequest(session,'items'),listingRequest(session,'mine')]);
 const market=marketData.data as MarketItem[],orders=decodeListingOrders(orderData.data);saleAccountResponse(market,orders);
 const plain=(m:MarketItem)=>m.maxRank==null&&!m.subtypes?.length&&m.maxCharges==null&&m.maxAmberStars==null&&m.maxCyanStars==null&&!m.bulkTradable;
 const byId=new Map(items.map(i=>[i.id,i]));const sources=sourceData as {marketSlugs:Record<string,string>};
 const resolve=(slug:string)=>{const found=market.filter(i=>i.slug===slug);return found.length===1&&plain(found[0])?found[0]:null;};
 const sets=setData.sets as InventorySet[];if(!Array.isArray(sets)||!Array.isArray(craftData.recipes))throw Error('目录格式错误 / Invalid catalog');
 const recipes=craftData.recipes as SaleRecipe[];
 const pendingBlueprintIds=new Set(Object.keys(snapshot.pendingRecipes??{}));
 const pendingParentIds=new Set<string>();
 for(const recipe of recipes){
  if(recipe.components?.some(c=>c&&c.kind!=='other'&&pendingBlueprintIds.has(c.id)))pendingParentIds.add(recipe.id);
 }
 const describePart=craftingNames(byId,en);
 const candidates:ListingCandidate[]=[],partIds=new Set<string>();
 const partParents=new Map<string,ListingCatalogItem[]>();
 const parentByCandidateId:Record<string,string>={};
 const partLabels:Record<string,string>={};
 const marketNamesByItemId:Record<string,string>={};
 const marketById=new Map<string,MarketItem>();
 for(const m of market){
  marketById.set(m.id,m);
  const label=m.i18n?.[en?'en':'zh-hans']?.name||m.i18n?.en?.name||m.slug;
  if(label)marketNamesByItemId[m.id]=label;
 }

 for(const s of sets){
  const parent=s.parentId?byId.get(s.parentId):null;
  if(!parent?.prime||!s.parts?.length||s.unverifiedReason||s.parts.some(p=>p.countPolicy&&p.countPolicy!=='count'))continue;
  let parts;try{parts=listingParts(s.parts.map(p=>({id:p.itemId,quantity:p.quantity})));}catch{continue;}
  for(const p of parts){
   partIds.add(p.id);
   const list=partParents.get(p.id)??[];
   if(!list.some(existing=>existing.id===parent.id))list.push(parent);
   partParents.set(p.id,list);
  }
  const m=resolve(s.slug);if(!m)continue;
  parentByCandidateId[s.id]=parent.id;
  const setLabel=en?cleanItemLabel(s.name):`${itemName(parent,false)} 套装`;
  marketNamesByItemId[m.id]=setLabel;
  candidates.push({id:s.id,itemId:m.id,slug:m.slug,name:setLabel,kind:'set',parts,favorite:snapshot.favorites!.includes(parent.id)||snapshot.favorites!.includes(s.id),reserveSet:!(snapshot.counts[parent.id]>0||pendingParentIds.has(parent.id)||parent.maxRank>0&&(snapshot.ranks?.[parent.id]??0)>=parent.maxRank)});
 }

 for(const id of [...partIds].sort()){
  const item=byId.get(id),m=resolve(sources.marketSlugs[id]);
  const owners=partParents.get(id)??[];
  const uniqueParent=owners.length===1?owners[0]:undefined;
  const marketLabel=m?.i18n?.[en?'en':'zh-hans']?.name;
  const qualifiedName=qualifyListingPartName(id,item,uniqueParent,describePart,marketLabel,en);
  partLabels[id]=qualifiedName;
  if(!item||!m||item.category!=='component')continue;
  if(uniqueParent)parentByCandidateId[id]=uniqueParent.id;
  marketNamesByItemId[m.id]=qualifiedName;
  candidates.push({id,itemId:m.id,slug:m.slug,name:qualifiedName,kind:'part',parts:[{id,quantity:1}],favorite:snapshot.favorites!.includes(id),reserveSet:false});
 }

 const stock:Record<string,number|null>={},reserved:Record<string,number|null>={},listed:Record<string,number>={};
 for(const id of partIds){const n=snapshot.counts[id]??0;stock[id]=validQuantity(n)?n:null;reserved[id]=null;}
 const safe=saleSnapshot([...partIds].map(id=>({id,owned:stock[id]??-1})),recipes,byId,snapshot,!keepUnmastered);
 for(const row of safe)reserved[row.id]=row.safeToSell===null?null:stock[row.id]!-row.safeToSell;
 const resolver=saleOrderParts(items.map(i=>({id:i.id,slug:sources.marketSlugs[i.id]})),market,sets);
 const unresolvedOrderItemIds=new Set<string>();
 const orderWarnings:string[]=[];
 for(const order of orders.filter(o=>o.type==='sell')){
  const parts=resolver(order);
  if(parts===null){
   const marketItem=marketById.get(order.itemId);
   const maybePrime=!marketItem||Boolean(marketItem.tags?.includes('prime'))||/(?:^|_)prime(?:_|$)/i.test(marketItem.slug??'');
   if(!maybePrime)continue;
   unresolvedOrderItemIds.add(order.itemId);
   const label=marketNamesByItemId[order.itemId]??order.itemId;
   orderWarnings.push(en?`Could not verify stock allocation for existing sell order (${label}); skipped matching item`:`已有卖单「${label}」的库存占用无法确认，已跳过对应项`);
   continue;
  }
  for(const [id,q] of parts){const n=(listed[id]??0)+q*order.quantity;if(!validQuantity(n))throw Error('卖单数量异常 / Invalid sell quantity');listed[id]=n;}
 }
 for(const c of candidates){
  const own=orders.filter(o=>o.type==='sell'&&o.itemId===c.itemId);
  c.maxAdditional=own.length===1?Math.max(0,9998-own[0].quantity):9998;
  if(unresolvedOrderItemIds.has(c.itemId))c.blockedReason='已有卖单的库存占用无法确认 / Existing sell order allocation unknown';
  else if(own.length>1||own.some(o=>o.rank!=null||o.subtype!=null||(o.perTrade??1)!==1||o.charges!=null||o.amberStars!=null||o.cyanStars!=null||o.quantity>=9998))c.blockedReason='已有订单规格或数量冲突 / Existing order conflict';
 }
 return {snapshot,candidates,stock,reserved,listed,orders,session:{...session},scope,parentByCandidateId,partLabels,marketNamesByItemId,orderWarnings};
}

export type ListingInputs=Awaited<ReturnType<typeof loadListingInputs>>;

export async function loadListingQuote(c:ListingCandidate,s:MarketSession):Promise<ListingQuote>{
 const response=await listingRequest(s,'book',c.slug);if(!Array.isArray(response.data))throw Error('报价格式错误 / Invalid quote response');
 const collect=(status:'ingame'|'online')=>{
  const sellers=new Map<string,{price:number;quantity:number}>();
  for(const q of response.data as (ListingOrder&{user?:{id?:string;status?:string}})[]){
   if(q.itemId!==c.itemId||q.type!=='sell'||q.visible===false||!validQuantity(q.quantity)||!q.quantity||!Number.isSafeInteger(q.platinum)||q.platinum<1||q.platinum>800000||!q.user?.id||q.user.id===s.accountId||q.user.status!==status||q.rank!=null||q.subtype!=null||q.charges!=null||q.amberStars!=null||q.cyanStars!=null||(q.perTrade??1)!==1)continue;
   const current=sellers.get(q.user.id);
   if(!current||q.platinum<current.price)sellers.set(q.user.id,{price:q.platinum,quantity:q.quantity});
   else if(q.platinum===current.price)current.quantity+=q.quantity;
  }
  return [...sellers.values()].sort((a,b)=>a.price-b.price||b.quantity-a.quantity).slice(0,5);
 };
 const ingameOffers=collect('ingame');
 const fallbackOnline=ingameOffers.length===0;
 const offers=fallbackOnline?collect('online'):ingameOffers;
 return {at:Date.parse(response.fetchedAt),prices:offers.map(o=>o.price),offers,fallbackOnline:fallbackOnline&&offers.length>0};
}
