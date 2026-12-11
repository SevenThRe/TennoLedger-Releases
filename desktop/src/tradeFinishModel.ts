import type {BulkContext,BulkItem,BulkOrder} from './marketBulkModel.ts';
import type {InventorySet} from './inventorySetsModel.ts';
export type FinishItem={itemId:string;quantity:number;rank?:number|null;subtype?:string|null;charges?:number|null;amberStars?:number|null;cyanStars?:number|null};
export type FinishCandidate={id:string;accountScope:string;occurredAt:string;confirmed:boolean;side:'sale'|'purchase'|'exchange';partner:string;platinum:number|null;items:FinishItem[];identitiesComplete?:boolean};
export type GameTradeFinished={id:string;accountScope:string;capturedAt:string;partner:string;sent:(FinishItem&{rawDisplayName?:string})[];received:(FinishItem&{rawDisplayName?:string})[];kind:'sale'|'purchase'|'exchange';complete:boolean;platinum:number|null};
export function parseGameTradeFinished(value:unknown,scope:string):GameTradeFinished|null{
 if(!value||typeof value!=='object')return null;const v=value as GameTradeFinished;
 if(v.accountScope!==scope||typeof v.id!=='string'||!v.id||v.id.length>512||!Number.isFinite(Date.parse(v.capturedAt))||!['sale','purchase','exchange'].includes(v.kind)||typeof v.complete!=='boolean'||typeof v.partner!=='string')return null;
 for(const list of [v.sent,v.received])if(!Array.isArray(list)||list.length>100||list.some(i=>!i||typeof i.itemId!=='string'&&i.itemId!=null||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.rank!=null&&(!Number.isSafeInteger(i.rank)||i.rank<0||i.rank>20)))return null;
 if(v.platinum!=null&&(!Number.isSafeInteger(v.platinum)||v.platinum<0))return null;
 const normalize=(list:GameTradeFinished['sent'])=>list.map(i=>({...i,itemId:i.itemId??'unresolved:'+(i.rawDisplayName??'unknown')}));
 return {...v,sent:normalize(v.sent),received:normalize(v.received),platinum:v.platinum??null};
}
export function gameTradeCandidate(event:GameTradeFinished):FinishCandidate{return {id:event.id,accountScope:event.accountScope,occurredAt:event.capturedAt,confirmed:true,side:event.kind,partner:event.partner,platinum:event.platinum,items:event.kind==='sale'?event.sent:event.received,identitiesComplete:event.complete};}
export type FinishMarketItem={id:string;gameRef?:string;slug:string;maxRank?:number;tags?:string[]};
export type FinishMatch={status:'matched'|'ambiguous'|'unmatched'|'expired'|'unconfirmed';reason:string;matches:{order:BulkOrder;quantity:number;market:FinishMarketItem}[]};
function variantsMatch(item:FinishItem,market:FinishMarketItem,order:BulkOrder){
 if(market.maxRank!=null&&(item.rank==null||!Number.isSafeInteger(item.rank)||item.rank<0||item.rank>market.maxRank))return false;
 return ['rank','subtype','charges','amberStars','cyanStars'].every(key=>(item[key as keyof FinishItem]??null)===(order[key as keyof BulkOrder]??null));
}
export function matchTradeFinish(candidate:FinishCandidate,orders:readonly BulkOrder[],market:readonly FinishMarketItem[],sets:readonly InventorySet[],now:number,activeScope:string,en=false):FinishMatch{
 const L=(zh:string,english:string)=>en?english:zh;
 const fail=(status:FinishMatch['status'],reason:string):FinishMatch=>({status,reason,matches:[]});
 if(!candidate.confirmed||candidate.accountScope!==activeScope)return fail('unconfirmed',L('成交尚未确认或账号资料已变化','Trade is not confirmed or the active account changed'));
 if(candidate.side==='exchange')return fail('unmatched',L('物品交换不自动匹配买卖订单，请在我的订单手动核对','Item exchanges are not matched automatically; review in My Orders'));
 const time=Date.parse(candidate.occurredAt);if(!Number.isFinite(time)||time>now+60000||now-time>15*60000)return fail('expired',L('成交超出 15 分钟匹配窗口，请核对后手动处理','Trade is outside the 15-minute matching window; handle manually'));
 if(candidate.identitiesComplete===false||!candidate.id||!candidate.items.length||candidate.items.some(i=>!i.itemId||i.itemId.startsWith('unresolved:')||!Number.isSafeInteger(i.quantity)||i.quantity<1))return fail('unmatched',L('物品或数量待核实','Items or quantities need verification'));
 const byId=new Map(market.map(i=>[i.id,i])),type=candidate.side==='sale'?'sell':'buy';
 const aggregate=new Map<string,number>();for(const i of candidate.items)aggregate.set(i.itemId,(aggregate.get(i.itemId)??0)+i.quantity);
 const setChoices:{order:BulkOrder;quantity:number;market:FinishMarketItem}[]=[];
 for(const order of orders){
  if(order.type!==type)continue;const m=byId.get(order.itemId);if(!m?.gameRef)continue;
  const contract=sets.find(s=>s.parentId===m.gameRef&&s.slug===m.slug&&s.parts?.length);
  if(!contract?.parts||contract.parts.length!==aggregate.size)continue;
  const counts=contract.parts.map(p=>(aggregate.get(p.itemId)??0)/p.quantity),quantity=counts[0];
  if(counts.every(n=>Number.isSafeInteger(n)&&n>0&&n===quantity)&&quantity<=order.quantity)setChoices.push({order,quantity,market:m});
 }
 if(setChoices.length>1)return fail('ambiguous',L('存在多个对应套装订单，请手动指定','Multiple matching set orders found; select one manually'));
 if(setChoices.length===1)return {status:'matched',reason:L('精确套装部件与数量匹配','Exact set parts & quantity match'),matches:setChoices};
 const matches:FinishMatch['matches']=[];
 for(const item of candidate.items){
  const found=orders.flatMap(order=>{
   const m=byId.get(order.itemId);
   const step=typeof order.perTrade==='number'&&Number.isSafeInteger(order.perTrade)&&order.perTrade>1?order.perTrade:1;
   return order.type===type&&m?.gameRef===item.itemId&&variantsMatch(item,m,order)&&item.quantity<=order.quantity&&item.quantity%step===0?[{order,quantity:item.quantity,market:m}]:[];
  });
  if(found.length>1)return fail('ambiguous',L('相同物品或规格有多个订单，请手动指定','Multiple orders match this item and variant; select one manually'));
  if(!found.length)return fail('unmatched',L('没有可确证的同物品、方向、等级与数量订单','No verified order matches the item, side, rank, and quantity'));
  matches.push(found[0]);
 }
 const totals=new Map<string,number>();for(const match of matches)totals.set(match.order.id,(totals.get(match.order.id)??0)+match.quantity);
 if(matches.some(m=>{
  const step=typeof m.order.perTrade==='number'&&Number.isSafeInteger(m.order.perTrade)&&m.order.perTrade>1?m.order.perTrade:1;
  const total=totals.get(m.order.id)!;
  return total>m.order.quantity||total%step!==0;
 }))return fail('unmatched',L('成交数量超过或不符合市场订单单组数量','Traded quantity exceeds or does not match order pack size'));
 return {status:'matched',reason:L('精确物品与规格匹配','Exact item & variant match'),matches:[...new Set(matches.map(m=>m.order.id))].map(id=>({...matches.find(m=>m.order.id===id)!,quantity:totals.get(id)!}))};
}
export function buildTradeFinishPlan(candidate:FinishCandidate,match:FinishMatch,context:BulkContext,id:string,en=false){
 if(match.status!=='matched'||!context.accountId||!candidate.confirmed||candidate.side==='exchange')throw Error(en?'Trade or order match is not verified':'成交或订单未确证');
 const items:BulkItem[]=match.matches.map(m=>({order:structuredClone(m.order),label:m.market.slug,action:'close',body:{quantity:m.quantity},reason:'',source:en?'User-confirmed in-game trade':'用户已确认的游戏成交'}));
 return {id,context:{...context},candidateId:candidate.id,accountScope:candidate.accountScope,completeEvent:true,items};
}

export type SiblingOrderTrim={
 order:BulkOrder;
 label:string;
 action:'update'|'delete';
 newQuantity:number;
};

const SIBLING_TRIM_MAX_SNAPSHOT_AGE_MS=20*60*1000;

/**
 * After a confirmed Prime component/set sale settles, compute any remaining active sell orders
 * that share at least one sold component and now exceed post-trade inventory stock.
 * Uses `update` (PATCH quantity) or `delete` (DELETE when 0 left) rather than `close`
 * so WFM public trade statistics are never polluted by unsold sibling adjustments.
 */
export function planSharedPartSiblingTrims(params:{
 candidate:FinishCandidate;
 match:FinishMatch;
 remainingOrders:readonly BulkOrder[];
 market:readonly FinishMarketItem[];
 sets:readonly InventorySet[];
 snapshot:{complete?:boolean;accountScope?:string|null;capturedAt:string;counts:Readonly<Record<string,number>>;unrankedEquipmentCounts?:Readonly<Record<string,number|null>>|null}|null;
 activeScope:string;
}):SiblingOrderTrim[]{
 const {candidate,match,remainingOrders,market,sets,snapshot,activeScope}=params;
 if(
  candidate.side!=='sale'
  ||match.status!=='matched'
  ||!snapshot?.complete
  ||snapshot.accountScope!==activeScope
 )return [];
 const snapMs=Date.parse(snapshot.capturedAt);
 const tradeMs=Date.parse(candidate.occurredAt);
 if(!Number.isFinite(snapMs)||!Number.isFinite(tradeMs)||Math.abs(tradeMs-snapMs)>SIBLING_TRIM_MAX_SNAPSHOT_AGE_MS)return [];

 const marketById=new Map(market.map(m=>[m.id,m]));
 const partsForOrder=(order:BulkOrder):{itemId:string;quantity:number;unranked?:boolean}[]|null=>{
  if(order.type!=='sell')return null;
  const m=marketById.get(order.itemId);
  if(!m?.gameRef)return null;
  if(m.tags?.includes('set')||m.slug.endsWith('_set')){
   const contract=sets.find(s=>s.parentId===m.gameRef&&s.slug===m.slug&&s.parts?.length);
   if(!contract?.parts?.length)return null;
   return contract.parts.map(p=>({itemId:p.itemId,quantity:Math.max(1,p.quantity),...(p.countPolicy==='unranked-instance'?{unranked:true}:{})}));
  }
  if(m.maxRank!=null)return null;
  return [{itemId:m.gameRef,quantity:1}];
 };

 const soldByPart=new Map<string,number>();
 for(const m of match.matches){
  const parts=partsForOrder(m.order);
  if(!parts)continue;
  for(const p of parts){
   soldByPart.set(p.itemId,(soldByPart.get(p.itemId)??0)+p.quantity*m.quantity);
  }
 }
 if(soldByPart.size===0)return [];

 // If snapshot was captured at or before the trade finished, subtract sold quantities;
 // if captured strictly after the trade, snapshot.counts already reflects post-trade stock.
 const snapshotPredatesTrade=snapMs<=tradeMs;
 const postTradeStock=(part:{itemId:string;unranked?:boolean}):number|null=>{
  let base:number|undefined|null;
  if(part.unranked){
   if(!snapshot.unrankedEquipmentCounts)return null;
   base=snapshot.unrankedEquipmentCounts[part.itemId]??0;
  }else{
   base=snapshot.counts[part.itemId]??0;
  }
  const safeBase=typeof base==='number'&&Number.isSafeInteger(base)&&base>=0?base:null;
  if(safeBase===null)return null;
  if(!snapshotPredatesTrade)return safeBase;
  return Math.max(0,safeBase-(soldByPart.get(part.itemId)??0));
 };

 const matchedOrderIds=new Set(match.matches.map(m=>m.order.id));
 // Sort sibling orders so sets keep priority first or lower-quantity orders trim deterministically,
 // and deduct shared stock across surviving siblings so combined set + part orders never oversell.
 const runningStock=new Map<string,number|null>();
 const readStock=(part:{itemId:string;unranked?:boolean})=>{
  const key=`${part.unranked?'u:':'c:'}${part.itemId}`;
  if(!runningStock.has(key))runningStock.set(key,postTradeStock(part));
  return {key,value:runningStock.get(key)!};
 };
 // First deduct any surviving quantity remaining on the settled order itself (if partially closed).
 for(const m of match.matches){
  const survivor=remainingOrders.find(o=>o.id===m.order.id&&o.type==='sell');
  if(!survivor||survivor.quantity<=0)continue;
  const parts=partsForOrder(survivor);
  if(!parts)continue;
  for(const p of parts){
   const cur=readStock(p);
   if(cur.value!==null)runningStock.set(cur.key,Math.max(0,cur.value-p.quantity*survivor.quantity));
  }
 }

 const trims:SiblingOrderTrim[]=[];
 for(const order of remainingOrders){
  if(order.type!=='sell'||matchedOrderIds.has(order.id)||order.quantity<=0)continue;
  const parts=partsForOrder(order);
  if(!parts||!parts.some(p=>soldByPart.has(p.itemId)))continue;
  const stocks=parts.map(p=>({part:p,stock:readStock(p)}));
  if(stocks.some(s=>s.stock.value===null))continue;
  const maxSupported=Math.min(...stocks.map(s=>Math.floor(s.stock.value!/s.part.quantity)));
  const step=typeof order.perTrade==='number'&&Number.isSafeInteger(order.perTrade)&&order.perTrade>1?order.perTrade:1;
  const clamped=Math.max(0,Math.min(order.quantity,step>1?Math.floor(maxSupported/step)*step:maxSupported));
  for(const s of stocks){
   runningStock.set(s.stock.key,Math.max(0,s.stock.value!-s.part.quantity*clamped));
  }
  if(clamped<order.quantity){
   const label=marketById.get(order.itemId)?.slug??order.itemId;
   trims.push({
    order:structuredClone(order),
    label,
    action:clamped<=0?'delete':'update',
    newQuantity:clamped,
   });
  }
 }
 return trims;
}
