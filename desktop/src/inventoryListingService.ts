import {invoke} from '@tauri-apps/api/core';
import {saleSnapshot} from './saleSnapshot';
import {saleOrderParts} from './saleOrderParts';
import {saleAccountResponse} from './saleAccountResponse';
import type {SaleRecipe} from './saleCrafting';
import type {InventorySet} from './inventorySetsModel';
import type {LiveCollection} from './useCollectionSnapshot';
import type {MarketSession} from './MarketAccount';
import {cleanItemLabel,craftingNames,itemName,qualifyPartWithParent} from './itemNames';
import {candidateQuoteKey,listingParts,listingOrdersFingerprint,validQuantity,type ListingCandidate,type ListingCategory,type ListingInventoryGuard,type ListingQuote,type ListingOrder} from './inventoryListingModel';
import {mergeRelicAliases,relicOwned} from './relicAliases';
import {refinementLabel} from './relicLabels';
import {relicImage} from './relicImage';
import type {Relic} from './relicModel';
import {isRelicFavorite} from './relicFavorites';
import {parseFavorites} from './relicExtrasModel';
import {estimateSimultaneousEquippedModCopies} from './modEquippedCountModel';
import {anonymizeMarketSellerId,backfillTopBookVariantFields} from './marketBulkModel';

export type ListingCatalogItem={
 id:string;
 name:string;
 zh?:string;
 category:string;
 prime:boolean;
 maxRank:number;
 image?:string;
 imageUrl?:string;
 mod?:{fusionLimit?:number;rarity?:string;wikiaThumbnail?:string};
 arcane?:{maximumRank:number};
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
export const listingRequest=(
 s:MarketSession,
 action:string,
 key='',
 body:Record<string,unknown>={},
 guards?:{inventory:LiveCollection|ListingInventoryGuard;orders:ListingOrder[]},
 options?:{priority?:'interactive'|'bulk';crossplay?:boolean},
)=>invoke<{data:unknown;fetchedAt:string}>('market_request_scoped',{
 action,
 key,
 body,
 platform:s.platform,
 expectedAccount:s.accountId,
 expectedPlatform:s.platform,
 expectedGeneration:s.sessionGeneration,
 expectedInventory:guards?.inventory,
 expectedOrders:guards?.orders,
 forceRefresh:action==='book'||action==='book_top',
 ...(options?.priority?{priority:options.priority}:{}),
 ...(typeof options?.crossplay==='boolean'?{crossplay:options.crossplay}:{}),
});
export function decodeListingOrders(data:unknown){const orders=saleAccountResponse([],data).orders as ListingOrder[];listingOrdersFingerprint(orders);return orders;}
export const LISTING_LIVE_MAX_AGE_MS=20*60*1000;
export const LISTING_OFFLINE_MAX_AGE_MS=7*24*60*60*1000;
export function assertListingSnapshot(s:LiveCollection|null,scope:string,now=Date.now(),allowOfflineSnapshot=false):asserts s is LiveCollection{
 const maxAge=allowOfflineSnapshot?LISTING_OFFLINE_MAX_AGE_MS:LISTING_LIVE_MAX_AGE_MS;
 if(!s?.complete||s.accountScope!==scope||!s.accountScope||!Array.isArray(s.favorites)||!s.pendingRecipes||!s.masteryAccount?.ranksComplete||!Number.isFinite(Date.parse(s.capturedAt))||Date.parse(s.capturedAt)>now+5000||now-Date.parse(s.capturedAt)>maxAge)throw Error('请同步当前账号完整库存（游戏运行时需 20 分钟内；未开游戏需 7 天内），包括精通与制造队列 / Sync complete, recent inventory');
}

export const qualifyListingPartName=qualifyPartWithParent;

const json=async(path:string)=>{const r=await fetch(path);if(!r.ok)throw Error('目录读取失败 / Catalog unavailable');return r.json();};

export async function loadListingInputs(items:ListingCatalogItem[],en:boolean,session:MarketSession,scope:string,keepUnmastered:boolean){
 assertListingSession(session);
 let snapshot=await invoke<LiveCollection|null>('load_collection');
 let offlineSnapshotAllowed=false;
 let offlineNotice='';
 const ageMs=snapshot&&Number.isFinite(Date.parse(snapshot.capturedAt))?Date.now()-Date.parse(snapshot.capturedAt):Infinity;
 if(ageMs>600000){
  let scanCode='';
  let collectorEnabled=false;
  try{
   const st=await invoke<{enabled?:boolean;scanCode?:string}>('collector_status');
   scanCode=typeof st?.scanCode==='string'?st.scanCode:'';
   collectorEnabled=st?.enabled===true;
  }catch{}
  if(scanCode==='game-not-running'||!collectorEnabled){
   offlineSnapshotAllowed=true;
   if(snapshot&&Number.isFinite(Date.parse(snapshot.capturedAt))){
    const mins=Math.max(1,Math.round((Date.now()-Date.parse(snapshot.capturedAt))/60000));
    offlineNotice=en?`Warframe is closed; using last synced inventory (${mins}m ago)`:`游戏未运行，正在使用上次同步快照（${mins} 分钟前）`;
   }
  }else if(collectorEnabled){
   try{
    const triggered=await invoke<boolean>('collector_request_refresh');
    if(triggered){
     const startCapturedAt=snapshot?.capturedAt??'';
     for(let attempt=0;attempt<12;attempt++){
      await new Promise(res=>setTimeout(res,500));
      const latest=await invoke<LiveCollection|null>('load_collection');
      if(latest?.complete&&latest.accountScope===scope&&latest.capturedAt!==startCapturedAt){
       snapshot=latest;
       break;
      }
     }
    }
   }catch{}
  }
 }
 assertListingSnapshot(snapshot,scope,Date.now(),offlineSnapshotAllowed);
 const [setData,craftData,sourceData,tradablesData,relicCatalogData,marketData,orderData]=await Promise.all([
  json('/inventory-sets.json'),
  json('/sale-crafting-index.json'),
  json('/mastery-sources.json'),
  json('/inventory-tradables.json').catch(()=>({})),
  json('/relic-catalog.json').catch(()=>({items:[]})),
  listingRequest(session,'items'),
  listingRequest(session,'mine'),
 ]);
 const market=marketData.data as MarketItem[],orders=decodeListingOrders(orderData.data);saleAccountResponse(market,orders);
 const plain=(m:MarketItem)=>m.maxRank==null&&!m.subtypes?.length&&m.maxCharges==null&&m.maxAmberStars==null&&m.maxCyanStars==null&&!m.bulkTradable;
 const byId=new Map(items.map(i=>[i.id,i]));const sources=sourceData as {marketSlugs:Record<string,string>};
 const tradableSlugs=(tradablesData&&typeof tradablesData==='object'?tradablesData:{}) as Record<string,string>;
 const marketBySlug=new Map<string,MarketItem>();
 for(const m of market){
  if(m?.slug&&!marketBySlug.has(m.slug))marketBySlug.set(m.slug,m);
 }
 const resolve=(slug:string|undefined)=>{if(!slug)return null;const found=market.filter(i=>i.slug===slug);return found.length===1&&plain(found[0])?found[0]:null;};
 const sets=setData.sets as InventorySet[];if(!Array.isArray(sets)||!Array.isArray(craftData.recipes))throw Error('目录格式错误 / Invalid catalog');
 const recipes=craftData.recipes as SaleRecipe[];
 const pendingBlueprintIds=new Set(Object.keys(snapshot.pendingRecipes??{}));
 const pendingParentIds=new Set<string>();
 for(const recipe of recipes){
  if(recipe.components?.some(c=>c&&c.kind!=='other'&&pendingBlueprintIds.has(c.id)))pendingParentIds.add(recipe.id);
 }
 const describePart=craftingNames(byId,en);
 const candidates:ListingCandidate[]=[],partIds=new Set<string>(),unrankedInstancePartIds=new Set<string>();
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

 const seenCandidateIds=new Set<string>();
 const seenMarketVariants=new Set<string>();
 const pushCandidate=(c:ListingCandidate)=>{
  const vk=JSON.stringify([c.itemId,c.rank??null,c.subtype??null]);
  if(seenCandidateIds.has(c.id)||seenMarketVariants.has(vk))return;
  seenCandidateIds.add(c.id);
  seenMarketVariants.add(vk);
  candidates.push(c);
 };

 for(const s of sets){
  const parent=s.parentId?byId.get(s.parentId):null;
  if(!s.parts?.length||s.unverifiedReason||s.parts.some(p=>p.countPolicy&&!['count','unranked-instance'].includes(p.countPolicy)))continue;
  const isPrime=Boolean(parent?.prime||/(?:^|_)prime(?:_|$)/i.test(s.slug));
  const categoryTag:ListingCategory=isPrime?'prime':'nonprime';
  let parts;try{parts=listingParts(s.parts.map(p=>({id:p.itemId,quantity:p.quantity})));}catch{continue;}
  const setUnrankedIds:string[]=[];
  for(const rawPart of s.parts){
   partIds.add(rawPart.itemId);
   if(rawPart.countPolicy==='unranked-instance'){
    unrankedInstancePartIds.add(rawPart.itemId);
    setUnrankedIds.push(rawPart.itemId);
   }
   if(parent){
    const list=partParents.get(rawPart.itemId)??[];
    if(!list.some(existing=>existing.id===parent.id))list.push(parent);
    partParents.set(rawPart.itemId,list);
   }
  }
  const m=resolve(s.slug);if(!m)continue;
  if(parent)parentByCandidateId[s.id]=parent.id;
  const setLabel=parent?(en?cleanItemLabel(s.name):`${itemName(parent,false)} 套装`):cleanItemLabel(m.i18n?.[en?'en':'zh-hans']?.name||s.name);
  marketNamesByItemId[m.id]=setLabel;
  const reserveSet=parent?!(snapshot.counts[parent.id]>0||pendingParentIds.has(parent.id)||parent.maxRank>0&&(snapshot.ranks?.[parent.id]??0)>=parent.maxRank):false;
  pushCandidate({id:s.id,itemId:m.id,slug:m.slug,name:setLabel,kind:'set',listingCategory:categoryTag,imageItemId:parent?.id,...(setUnrankedIds.length?{guardUnrankedIds:[...new Set(setUnrankedIds)]}:{}),parts,favorite:Boolean((parent&&snapshot.favorites!.includes(parent.id))||snapshot.favorites!.includes(s.id)),reserveSet});
 }

 // Also include standalone plain tradable parts in sources.marketSlugs (e.g. Wraith/Vandal/Shedu/Archwing weapon parts)
 for(const [id,slug] of Object.entries(sources.marketSlugs)){
  const item=byId.get(id);
  if(item?.category==='component'&&resolve(slug))partIds.add(id);
 }

 for(const id of [...partIds].sort()){
  const item=byId.get(id),m=resolve(sources.marketSlugs[id]??tradableSlugs[id]);
  const owners=partParents.get(id)??[];
  const uniqueParent=owners.length===1?owners[0]:undefined;
  const marketLabel=m?.i18n?.[en?'en':'zh-hans']?.name;
  const qualifiedName=qualifyListingPartName(id,item,uniqueParent,describePart,marketLabel,en);
  partLabels[id]=qualifiedName;
  if(!item||!m||(item.category!=='component'&&!unrankedInstancePartIds.has(id)))continue;
  if(uniqueParent)parentByCandidateId[id]=uniqueParent.id;
  marketNamesByItemId[m.id]=qualifiedName;
  const isPrime=Boolean(item.prime||uniqueParent?.prime||owners.some(o=>o.prime)||/(?:^|_)prime(?:_|$)/i.test(m.slug));
  pushCandidate({id,itemId:m.id,slug:m.slug,name:qualifiedName,kind:'part',listingCategory:isPrime?'prime':'nonprime',imageItemId:uniqueParent?.id??item.id,...(unrankedInstancePartIds.has(id)?{guardUnrankedIds:[id]}:{}),parts:[{id,quantity:1}],favorite:snapshot.favorites!.includes(id)||Boolean(uniqueParent&&snapshot.favorites!.includes(uniqueParent.id)),reserveSet:false});
 }

 const stock:Record<string,number|null>={},reserved:Record<string,number|null>={},listed:Record<string,number>={};
 for(const id of partIds){
  if(unrankedInstancePartIds.has(id)){
   const unranked=snapshot.unrankedEquipmentCounts?.[id];
   stock[id]=unranked!=null&&validQuantity(unranked)?unranked:null;
   reserved[id]=stock[id]===null?null:(keepUnmastered&&(byId.get(id)?.maxRank??0)>0&&((snapshot.ranks?.[id]??0)<(byId.get(id)?.maxRank??30))?Math.min(1,stock[id]!):0);
  }else{
   const n=snapshot.counts[id]??0;
   stock[id]=validQuantity(n)?n:null;
   reserved[id]=null;
  }
 }
 const craftPartIds=[...partIds].filter(id=>!unrankedInstancePartIds.has(id));
 const safe=saleSnapshot(craftPartIds.map(id=>({id,owned:stock[id]??-1})),recipes,byId,snapshot,!keepUnmastered);
 for(const row of safe)reserved[row.id]=row.safeToSell===null?null:stock[row.id]!-row.safeToSell;

 // Summarize active sell orders by market itemId + rank before evaluating mod/arcane cross-rank pools.
 const sellOrdersByMarketRank=new Map<string,{totalQty:number;byRank:Map<number,number>;totalArcaneEquiv:number;r0Qty:number}>();
 for(const o of orders){
  if(o.type!=='sell'||!validQuantity(o.quantity)||o.quantity<=0)continue;
  let rec=sellOrdersByMarketRank.get(o.itemId);
  if(!rec){
   rec={totalQty:0,byRank:new Map(),totalArcaneEquiv:0,r0Qty:0};
   sellOrdersByMarketRank.set(o.itemId,rec);
  }
  rec.totalQty+=o.quantity;
  const ordRank=typeof o.rank==='number'&&Number.isInteger(o.rank)&&o.rank>=0?o.rank:0;
  rec.byRank.set(ordRank,(rec.byRank.get(ordRank)??0)+o.quantity);
  if(ordRank===0)rec.r0Qty+=o.quantity;
  rec.totalArcaneEquiv+=o.quantity*((ordRank+1)*(ordRank+2)/2);
 }

 // Tradable Mods (excess unranked loose stacks + excess unequipped max-rank copies) & Arcanes (excess beyond 1 max rank)
 if(snapshot.upgradeCountsByRank){
  for(const item of items){
   if(item.category!=='mod'&&item.category!=='arcane')continue;
   const slug=sources.marketSlugs[item.id]??tradableSlugs[item.id];
   if(!slug)continue;
   const m=marketBySlug.get(slug);
   if(!m||typeof m.maxRank!=='number'||m.maxRank<=0||m.subtypes?.length||m.maxCharges!=null||m.maxAmberStars!=null||m.maxCyanStars!=null)continue;
   const rankMap=snapshot.upgradeCountsByRank[item.id];
   if(rankMap===null)continue;
   const entries=rankMap??{};
   const baseLabel=itemName(item,en)||m.i18n?.[en?'en':'zh-hans']?.name||item.name;
   const fav=snapshot.favorites!.includes(item.id);
   const listedRec=sellOrdersByMarketRank.get(m.id);
   if(item.category==='mod'){
    if((item.mod?.rarity??'').toLowerCase()==='riven')continue;
    let totalOwned=0;
    for(const qty of Object.values(entries))if(validQuantity(qty))totalOwned+=qty;
    const equippedCopies=estimateSimultaneousEquippedModCopies(snapshot.modUsedBy?.[item.id]);
    const looseZero=snapshot.looseUnrankedMods?.[item.id];
    const nonZeroListed=(listedRec?.totalQty??0)-(listedRec?.r0Qty??0);
    if(looseZero!=null&&validQuantity(looseZero)&&looseZero>0){
     const keepCopies=Math.max(1,equippedCopies);
     const nonLoose=Math.max(0,totalOwned-looseZero-nonZeroListed);
     const reserveLoose=Math.min(looseZero,Math.max(0,keepCopies-nonLoose));
     const partKey=`${item.id}#rank=0`;
     stock[partKey]=looseZero;
     reserved[partKey]=reserveLoose;
     partLabels[partKey]=`${baseLabel} (R0)`;
     const qk=`${m.id}:r=0`;
     pushCandidate({
      id:`mod:${item.id}:0`,
      itemId:m.id,
      quoteKey:qk,
      slug:m.slug,
      name:en?`${baseLabel} (Rank 0)`:`${baseLabel}（0 级）`,
      kind:'part',
      listingCategory:'mod',
      rank:0,
      imageItemId:item.id,
      imageOverride:item.mod?.wikiaThumbnail,
      parts:[{id:partKey,quantity:1}],
      favorite:fav,
      reserveSet:false,
     });
    }
    const maxR=m.maxRank;
    const maxOwned=entries[String(maxR)]??0;
    if(validQuantity(maxOwned)&&maxOwned>0){
     const keepMax=Math.min(maxOwned,Math.max(1,equippedCopies));
     const partKey=`${item.id}#rank=${maxR}`;
     stock[partKey]=maxOwned;
     reserved[partKey]=keepMax;
     partLabels[partKey]=`${baseLabel} (R${maxR})`;
     const qk=`${m.id}:r=${maxR}`;
     pushCandidate({
      id:`mod:${item.id}:${maxR}`,
      itemId:m.id,
      quoteKey:qk,
      slug:m.slug,
      name:en?`${baseLabel} (Max R${maxR})`:`${baseLabel}（满级 R${maxR}）`,
      kind:'part',
      listingCategory:'mod',
      rank:maxR,
      imageItemId:item.id,
      imageOverride:item.mod?.wikiaThumbnail,
      parts:[{id:partKey,quantity:1}],
      favorite:fav,
      reserveSet:false,
     });
    }
   }else{
    const maxR=m.maxRank;
    const reqForMax=(maxR+1)*(maxR+2)/2;
    let equivTotal=0;
    for(const [rStr,qty] of Object.entries(entries)){
     const rNum=Number(rStr);
     if(Number.isInteger(rNum)&&rNum>=0&&validQuantity(qty)){
      equivTotal+=qty*((rNum+1)*(rNum+2)/2);
     }
    }
    const r0Owned=entries['0']??0;
    const otherRanksListedEquiv=(listedRec?.totalArcaneEquiv??0)-(listedRec?.r0Qty??0);
    if(validQuantity(r0Owned)&&r0Owned>0){
     const excessEquiv=Math.max(0,equivTotal-otherRanksListedEquiv-(keepUnmastered?reqForMax:0));
     const sellableR0=Math.min(r0Owned,excessEquiv);
     const partKey=`${item.id}#rank=0`;
     stock[partKey]=r0Owned;
     reserved[partKey]=Math.max(0,r0Owned-sellableR0);
     partLabels[partKey]=`${baseLabel} (R0)`;
     pushCandidate({
      id:`arcane:${item.id}:0`,
      itemId:m.id,
      quoteKey:`${m.id}:r=0`,
      slug:m.slug,
      name:en?`${baseLabel} (Rank 0)`:`${baseLabel}（0 级）`,
      kind:'part',
      listingCategory:'arcane',
      rank:0,
      imageItemId:item.id,
      parts:[{id:partKey,quantity:1}],
      favorite:fav,
      reserveSet:false,
     });
    }
    const rMaxOwned=entries[String(maxR)]??0;
    if(validQuantity(rMaxOwned)&&rMaxOwned>0){
     const keepMax=keepUnmastered?Math.min(rMaxOwned,1):0;
     const partKey=`${item.id}#rank=${maxR}`;
     stock[partKey]=rMaxOwned;
     reserved[partKey]=keepMax;
     partLabels[partKey]=`${baseLabel} (R${maxR})`;
     pushCandidate({
      id:`arcane:${item.id}:${maxR}`,
      itemId:m.id,
      quoteKey:`${m.id}:r=${maxR}`,
      slug:m.slug,
      name:en?`${baseLabel} (Max R${maxR})`:`${baseLabel}（满级 R${maxR}）`,
      kind:'part',
      listingCategory:'arcane',
      rank:maxR,
      imageItemId:item.id,
      parts:[{id:partKey,quantity:1}],
      favorite:fav,
      reserveSet:false,
     });
    }
   }
  }
 }

 // Void Relics (Intact / Exceptional / Flawless / Radiant)
 const rawRelics=Array.isArray((relicCatalogData as {items?:unknown})?.items)?((relicCatalogData as {items:Relic[]}).items):[];
 if(rawRelics.length>0){
  let relicFavList:string[]=[];
  try{
   if(typeof localStorage!=='undefined'){
    relicFavList=parseFavorites(localStorage.getItem('myframe.relic.favorites'));
   }
  }catch{}
  const mergedRelics=mergeRelicAliases(rawRelics);
  for(const relic of mergedRelics){
   if(!relic.marketSlug)continue;
   const sub=relic.refinement.trim().toLowerCase();
   if(!['intact','exceptional','flawless','radiant'].includes(sub))continue;
   const m=marketBySlug.get(relic.marketSlug);
   if(!m||!m.subtypes?.includes(sub)||m.maxRank!=null)continue;
   const owned=relicOwned(snapshot,relic);
   if(owned===null||!validQuantity(owned)||owned<=0)continue;
   const aliasIds=[...new Set([relic.id,...(relic.aliases??[])])];
   const partKey=`relic:${relic.id}:${sub}`;
   stock[partKey]=owned;
   reserved[partKey]=0;
   const label=`${relic.base} ${refinementLabel(relic.refinement,en)}`;
   partLabels[partKey]=label;
   const fav=isRelicFavorite(relicFavList,relic,mergedRelics)||aliasIds.some(id=>snapshot.favorites!.includes(id));
   pushCandidate({
    id:`relic:${relic.id}:${sub}`,
    itemId:m.id,
    quoteKey:`${m.id}:s=${sub}`,
    slug:m.slug,
    name:label,
    kind:'part',
    listingCategory:'relic',
    subtype:sub,
    imageOverride:relicImage(relic.era,relic.refinement),
    guardCountIds:aliasIds,
    parts:[{id:partKey,quantity:1}],
    favorite:fav,
    reserveSet:false,
   });
  }
 }

 const resolver=saleOrderParts(items.map(i=>({id:i.id,slug:sources.marketSlugs[i.id]})),market,sets);
 const unresolvedOrderItemIds=new Set<string>();
 const orderWarnings:string[]=offlineNotice?[offlineNotice]:[];
 const candidateByVariant=new Map<string,ListingCandidate>();
 for(const c of candidates){
  if(c.rank!=null||c.subtype!=null){
   candidateByVariant.set(JSON.stringify([c.itemId,c.rank??null,c.subtype??null]),c);
  }
 }
 for(const order of orders.filter(o=>o.type==='sell')){
  const variantCand=candidateByVariant.get(JSON.stringify([order.itemId,order.rank??null,order.subtype??null]));
  if(variantCand){
   for(const p of variantCand.parts){
    const n=(listed[p.id]??0)+p.quantity*order.quantity;
    if(!validQuantity(n))throw Error('卖单数量异常 / Invalid sell quantity');
    listed[p.id]=n;
   }
   continue;
  }
  const marketItem=marketById.get(order.itemId);
  if(marketItem&&(marketItem.maxRank!=null||marketItem.subtypes?.length))continue;
  const parts=resolver(order);
  if(parts===null){
   unresolvedOrderItemIds.add(order.itemId);
   const label=marketNamesByItemId[order.itemId]??order.itemId;
   orderWarnings.push(en?`Could not verify stock allocation for existing sell order (${label}); skipped matching item`:`已有卖单「${label}」的库存占用无法确认，已跳过对应项`);
   continue;
  }
  for(const [id,q] of parts){const n=(listed[id]??0)+q*order.quantity;if(!validQuantity(n))throw Error('卖单数量异常 / Invalid sell quantity');listed[id]=n;}
 }
 for(const c of candidates){
  const own=orders.filter(o=>o.type==='sell'&&o.itemId===c.itemId&&(o.rank??null)===(c.rank??null)&&(o.subtype??null)===(c.subtype??null));
  c.maxAdditional=own.length===1?Math.max(0,9998-own[0].quantity):9998;
  if(unresolvedOrderItemIds.has(c.itemId))c.blockedReason='已有卖单的库存占用无法确认 / Existing sell order allocation unknown';
  else if(own.length>1||own.some(o=>(o.perTrade??1)!==1||o.charges!=null||o.amberStars!=null||o.cyanStars!=null||o.quantity>=9998))c.blockedReason='已有订单规格或数量冲突 / Existing order conflict';
 }
 return {snapshot,candidates,stock,reserved,listed,orders,session:{...session},scope,parentByCandidateId,partLabels,marketNamesByItemId,orderWarnings,offlineSnapshotAllowed};
}

export type ListingInputs=Awaited<ReturnType<typeof loadListingInputs>>;

export async function loadListingQuote(c:ListingCandidate,s:MarketSession,crossplay?:boolean):Promise<ListingQuote>{
 const topParams:Record<string,unknown>={
  ...(c.rank!=null?{rank:c.rank}:{}),
  ...(c.subtype?{subtype:c.subtype}:{}),
 };
 const response=await listingRequest(s,'book_top',c.slug,topParams,undefined,{priority:'bulk',crossplay});
 const raw=response.data;
 let sellRows:(ListingOrder&{user?:{id?:string;status?:string}})[];
 if(Array.isArray(raw)){
  sellRows=raw as (ListingOrder&{user?:{id?:string;status?:string}})[];
 }else if(raw&&typeof raw==='object'&&Array.isArray((raw as {sell?:unknown}).sell)){
  sellRows=((raw as {sell:Record<string,unknown>[]}).sell).map(o=>({
   ...o,
   itemId:typeof o?.itemId==='string'&&o.itemId?o.itemId:c.itemId,
   type:typeof o?.type==='string'?o.type:'sell',
   visible:typeof o?.visible==='boolean'?o.visible:true,
  })) as (ListingOrder&{user?:{id?:string;status?:string}})[];
 }else{
  throw Error('报价格式错误 / Invalid quote response');
 }
 const backfilledRows=backfillTopBookVariantFields(
  sellRows as unknown as Record<string,unknown>[],
  {
   ...(c.rank!=null?{rank:c.rank}:{}),
   ...(c.subtype?{subtype:c.subtype}:{}),
  },
 ) as unknown as (ListingOrder&{user?:{id?:string;status?:string}})[];
 const wantRank=c.rank??null;
 const wantSubtype=c.subtype??null;
 const rawSelfId=s.accountId??'';
 const cleanSelfId=rawSelfId.trim();
 const anonSelfId=anonymizeMarketSellerId(rawSelfId);
 const collect=(status:'ingame'|'online')=>{
  const sellers=new Map<string,{price:number;quantity:number}>();
  for(const q of backfilledRows){
   if((q.itemId&&q.itemId!==c.itemId)||q.type!=='sell'||q.visible===false||!validQuantity(q.quantity)||!q.quantity||!Number.isSafeInteger(q.platinum)||q.platinum<1||q.platinum>800000||!q.user?.id||q.user.id===rawSelfId||(cleanSelfId&&q.user.id===cleanSelfId)||(anonSelfId&&q.user.id===anonSelfId)||q.user.status!==status||(q.rank??null)!==wantRank||(q.subtype??null)!==wantSubtype||q.charges!=null||q.amberStars!=null||q.cyanStars!=null||(q.perTrade??1)!==1)continue;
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
