import { unwrapMarketTraceError } from './backendErrorModel.ts';
import { marketWriteDefinitelyRejected } from './marketActions.ts';
import { clampPriceToOrderRule, type OrderPriceRule } from './marketOrderLockModel.ts';
export type BulkAction='prices'|'show'|'hide'|'fix'|'delete';
export type BulkContext={accountId:string;platform:string};
export type BulkOrder={id:string;itemId:string;type:'sell'|'buy';platinum:number;quantity:number;visible?:boolean;rank?:number|null;subtype?:string|null;charges?:number|null;amberStars?:number|null;cyanStars?:number|null;perTrade?:number|null};
export type BulkQuote=BulkOrder&{user?:{id?:string;status?:string;locale?:string}};
export type BulkItem={order:BulkOrder;label:string;action:'update'|'delete'|'close'|null;body:Record<string,number|boolean>;reason:string;source:string;detail?:string;protectedPrice?:number|null;inventoryOwned?:number};
export type BulkScope='all'|'filtered';
export type BulkPlan={id:string;context:BulkContext;createdAt:string;action:BulkAction;items:BulkItem[];scope?:BulkScope;totalOrders?:number};
export const sameBulkContext=(a:BulkContext,b:BulkContext)=>!!a.accountId&&a.accountId===b.accountId&&a.platform===b.platform;
export const bulkVariant=(o:BulkOrder)=>JSON.stringify([o.itemId,o.type,o.rank??null,o.subtype??'',o.charges??null,o.amberStars??null,o.cyanStars??null,Math.max(1,o.perTrade??1)]);
export const bulkStockKey=(o:BulkOrder)=>JSON.stringify([o.itemId,o.rank??null,o.subtype??'',o.charges??null,o.amberStars??null,o.cyanStars??null]);
export const bulkOrderFingerprint=(o:BulkOrder)=>JSON.stringify([o.id,bulkVariant(o),o.platinum,o.quantity,o.visible!==false]);
export function resolveFixOrderQuantity(target:BulkOrder,owned:number,allOrders:readonly BulkOrder[]):number{
 if(target.type!=='sell')return target.quantity;
 const key=bulkStockKey(target);
 const used=allOrders.reduce((sum,o)=>o.id!==target.id&&o.type==='sell'&&bulkStockKey(o)===key?sum+o.quantity:sum,0);
 const available=Math.min(target.quantity,Math.max(0,owned-used));
 return available<Math.max(1,target.perTrade??1)?0:available;
}
const BULK_SUPPLY_WALL_MIN_QUANTITY=3;
type BulkOffer={price:number;quantity:number};
function trimUpperBulkOutliers(offers:BulkOffer[]):BulkOffer[]{
 const out=[...offers];
 if(out.length<=1)return out;
 for(let i=2;i<out.length;i++){
  const prev=out[i-1].price,curr=out[i].price;
  if(curr>=prev*2&&curr-prev>=8){out.length=i;return out;}
 }
 if(out.length===2&&out[1].price>=out[0].price*2&&out[1].price-out[0].price>=8)out.length=1;
 return out;
}
function isBulkLowballBait(p0:number,t0:number,p1:number,p2?:number):boolean{
 if((p0<=p1*0.65&&p1-p0>=4)||(p0<=p1*0.5&&p1-p0>=3))return true;
 if(p2!==undefined&&t0<BULK_SUPPLY_WALL_MIN_QUANTITY&&p2<=p1*1.08+2){
  if((p1>=45&&p1-p0>=10&&p0<=p1*0.84)||(p1>=140&&p1-p0>=22&&p0<=p1*0.88))return true;
 }
 return false;
}
const SHA256_K=[
 0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
 0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
 0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
 0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
 0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
 0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
 0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
 0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];

function encodeUtf8Bytes(text:string):number[]{
 const bytes:number[]=[];
 for(let i=0;i<text.length;i++){
  let code=text.charCodeAt(i);
  if(code<0x80){
   bytes.push(code);
  }else if(code<0x800){
   bytes.push(0xc0|(code>>6),0x80|(code&0x3f));
  }else if(code>=0xd800&&code<=0xdbff&&i+1<text.length){
   const next=text.charCodeAt(i+1);
   if(next>=0xdc00&&next<=0xdfff){
    code=0x10000+((code-0xd800)<<10)+(next-0xdc00);
    i++;
    bytes.push(0xf0|(code>>18),0x80|((code>>12)&0x3f),0x80|((code>>6)&0x3f),0x80|(code&0x3f));
   }else{
    bytes.push(0xef,0xbf,0xbd);
   }
  }else if(code>=0xd800&&code<=0xdfff){
   bytes.push(0xef,0xbf,0xbd);
  }else{
   bytes.push(0xe0|(code>>12),0x80|((code>>6)&0x3f),0x80|(code&0x3f));
  }
 }
 return bytes;
}

function sha256Hex(text:string):string{
 const bytes=encodeUtf8Bytes(text);
 const bitLen=bytes.length*8;
 bytes.push(0x80);
 while(bytes.length%64!==56)bytes.push(0);
 const highBits=Math.floor(bitLen/0x100000000);
 const lowBits=bitLen>>>0;
 bytes.push((highBits>>>24)&0xff,(highBits>>>16)&0xff,(highBits>>>8)&0xff,highBits&0xff);
 bytes.push((lowBits>>>24)&0xff,(lowBits>>>16)&0xff,(lowBits>>>8)&0xff,lowBits&0xff);

 const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
 const w=new Array<number>(64);
 const rotr=(v:number,n:number)=>(v>>>n)|(v<<(32-n));

 for(let offset=0;offset<bytes.length;offset+=64){
  for(let i=0;i<16;i++){
   const j=offset+i*4;
   w[i]=(bytes[j]<<24)|(bytes[j+1]<<16)|(bytes[j+2]<<8)|bytes[j+3];
  }
  for(let i=16;i<64;i++){
   const s0=rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3);
   const s1=rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10);
   w[i]=(w[i-16]+s0+w[i-7]+s1)|0;
  }
  let[a,b,c,d,e,f,g,hh]=h;
  for(let i=0;i<64;i++){
   const S1=rotr(e,6)^rotr(e,11)^rotr(e,25);
   const ch=(e&f)^((~e)&g);
   const temp1=(hh+S1+ch+SHA256_K[i]+w[i])|0;
   const S0=rotr(a,2)^rotr(a,13)^rotr(a,22);
   const maj=(a&b)^(a&c)^(b&c);
   const temp2=(S0+maj)|0;
   hh=g;g=f;f=e;e=(d+temp1)|0;d=c;c=b;b=a;a=(temp1+temp2)|0;
  }
  h[0]=(h[0]+a)|0;h[1]=(h[1]+b)|0;h[2]=(h[2]+c)|0;h[3]=(h[3]+d)|0;
  h[4]=(h[4]+e)|0;h[5]=(h[5]+f)|0;h[6]=(h[6]+g)|0;h[7]=(h[7]+hh)|0;
 }
 return h.map(v=>(v>>>0).toString(16).padStart(8,'0')).join('');
}

export function anonymizeMarketSellerId(accountId:string):string{
 const clean=String(accountId??'').trim();
 if(!clean)return '';
 if(/^s_[0-9a-f]{10}$/.test(clean))return clean;
 return `s_${sha256Hex(clean).slice(0,10)}`;
}

export function matchingBulkPrice(order:BulkOrder,quotes:readonly BulkQuote[],ownIds:ReadonlySet<string>,accountId:string):number|null{
 const targetVariant=bulkVariant(order);
 const cleanAccountId=accountId.trim();
 const anonAccountId=anonymizeMarketSellerId(accountId);
 const eligible=quotes.filter(q=>q.user&&q.user.id&&q.user.id!==accountId&&(!cleanAccountId||q.user.id!==cleanAccountId)&&(!anonAccountId||q.user.id!==anonAccountId)&&!ownIds.has(q.id)&&q.user.status==='ingame'&&q.visible!==false&&Number.isSafeInteger(q.quantity)&&q.quantity>0&&bulkVariant(q)===targetVariant&&Number.isSafeInteger(q.platinum)&&q.platinum>0&&q.platinum<=800000);
 if(!eligible.length)return null;
 if(order.type==='buy'){
  return Math.max(...eligible.map(q=>q.platinum));
 }
 const sellers=new Map<string,BulkOffer>();
 for(const q of eligible){
  const sellerId=q.user!.id!;
  const current=sellers.get(sellerId);
  if(!current||q.platinum<current.price)sellers.set(sellerId,{price:q.platinum,quantity:q.quantity});
  else if(q.platinum===current.price)current.quantity+=q.quantity;
 }
 const sorted=[...sellers.values()].sort((a,b)=>a.price-b.price||b.quantity-a.quantity).slice(0,5);
 if(!sorted.length)return null;
 const top=trimUpperBulkOutliers(sorted);
 const effective=top.length>=3&&isBulkLowballBait(top[0].price,top[0].quantity,top[1].price,top[2].price)?top.slice(1):top;
 if(effective.length===1)return effective[0].price;
 if(effective.length===2)return effective[0].quantity>=BULK_SUPPLY_WALL_MIN_QUANTITY?effective[0].price:Math.round((effective[0].price+effective[1].price)/2);
 return effective[0].quantity>=BULK_SUPPLY_WALL_MIN_QUANTITY?effective[0].price:effective[1].price;
}
export type BulkStockPart={key:string;perUnit:number;available:number|null};
export function parseInlinePriceDraft(rawValue:string):number|null{
 if(!rawValue.trim())return null;
 const parsed=Number(rawValue);
 if(!Number.isFinite(parsed)||parsed<=0)return null;
 return Math.max(1,Math.min(800000,Math.round(parsed)));
}
export function resolveEffectiveBulkPriceItems(
 planItems:readonly BulkItem[],
 allOrders:readonly BulkOrder[],
 priceOverrides:Readonly<Record<string,number>>,
 checkedIds:ReadonlySet<string>,
 en=false,
 getRule?:(order:BulkOrder)=>OrderPriceRule|null|undefined,
):BulkItem[]{
 const L=(zh:string,english:string)=>en?english:zh;
 const effectiveTargetFor=(item:BulkItem)=>{
  const rule=getRule?.(item.order);
  if(rule?.locked)return {locked:true as const,target:null,clampedUnchanged:false};
  const override=priceOverrides[item.order.id];
  if(override!==undefined){
   return {locked:false as const,target:override,clampedUnchanged:false};
  }
  if(typeof item.body.platinum!=='number'){
   return {locked:false as const,target:null,clampedUnchanged:false};
  }
  const clamped=clampPriceToOrderRule(item.body.platinum,rule);
  return {
   locked:false as const,
   target:clamped,
   clampedUnchanged:clamped!==item.body.platinum&&clamped===item.order.platinum,
  };
 };
 const usedVariantPrices=new Set<string>();
 const plannedIds=new Set(planItems.map(i=>i.order.id));
 for(const o of allOrders){
  if(!plannedIds.has(o.id)){
   usedVariantPrices.add(bulkVariant(o)+':'+o.platinum);
  }
 }
 for(const item of planItems){
  const resolved=effectiveTargetFor(item);
  const basePrice=resolved.target;
  const isSelectable=!resolved.locked&&basePrice!==null&&Number.isSafeInteger(basePrice)&&basePrice>=1&&basePrice<=800000&&basePrice!==item.order.platinum;
  if(!isSelectable||!checkedIds.has(item.order.id)){
   usedVariantPrices.add(bulkVariant(item.order)+':'+item.order.platinum);
  }
 }
 return planItems.map(item=>{
  const resolved=effectiveTargetFor(item);
  if(resolved.locked){
   return {...item,action:null,body:{},reason:L('已启用价格锁，保持当前价格','Price locked; keeping current price')};
  }
  const basePrice=resolved.target;
  const isSelectable=basePrice!==null&&Number.isSafeInteger(basePrice)&&basePrice>=1&&basePrice<=800000&&basePrice!==item.order.platinum;
  if(!isSelectable){
   if((priceOverrides[item.order.id]!==undefined&&priceOverrides[item.order.id]===item.order.platinum)||resolved.clampedUnchanged){
    return {...item,action:null,body:{},reason:L('价格未变','Price unchanged')};
   }
   return item;
  }
  if(!checkedIds.has(item.order.id)){
   return {...item,action:null,body:{},reason:L('已手动取消勾选','Unchecked manually')};
  }
  const variant=bulkVariant(item.order);
  if(allOrders.some(o=>o.id!==item.order.id&&bulkVariant(o)===variant&&o.platinum===basePrice)){
   return {...item,action:null,body:{},reason:L('相同规格已有同价订单','Another order for the same variant already uses this price')};
  }
  const variantKey=variant+':'+basePrice;
  if(usedVariantPrices.has(variantKey)){
   return {...item,action:null,body:{},reason:L('本任务已有相同规格同价变更','Duplicate price for same variant in this batch')};
  }
  usedVariantPrices.add(variantKey);
  return {...item,action:'update' as const,body:{platinum:basePrice},reason:''};
 });
}
export function buildBulkPlan(action:BulkAction,selected:readonly BulkOrder[],all:readonly BulkOrder[],context:BulkContext,options:{id:string;createdAt:string;label:(o:BulkOrder)=>string;prices?:ReadonlyMap<string,number|null>;priceErrors?:ReadonlySet<string>;priceReasons?:ReadonlyMap<string,string>;priceDetails?:ReadonlyMap<string,string>;protectedPrices?:ReadonlyMap<string,number|null>;owned?:ReadonlyMap<string,number|null>;ownedDetails?:ReadonlyMap<string,string>;stockParts?:ReadonlyMap<string,readonly BulkStockPart[]>;scope?:BulkScope}):BulkPlan{
 if(!context.accountId||!['pc','ps4','xbox','switch','mobile'].includes(context.platform))throw Error('请重新登录并读取当前市场账号');
 const ids=new Set<string>();
 const chosen=selected.filter(o=>{if(!o.id||ids.has(o.id))return false;ids.add(o.id);return true;});
 const reserved=new Map<string,number>();
 const partReserved=new Map<string,number>();
 if(action==='fix')for(const o of all)if(!ids.has(o.id)&&o.type==='sell'){
  reserved.set(bulkStockKey(o),(reserved.get(bulkStockKey(o))??0)+o.quantity);
  const parts=options.stockParts?.get(o.id);
  if(parts)for(const p of parts)partReserved.set(p.key,(partReserved.get(p.key)??0)+o.quantity*Math.max(1,p.perUnit));
 }
 const plannedPrices=new Set<string>();
 const items=chosen.map(original=>{
  const order=structuredClone(original),item:BulkItem={order,label:options.label(order),action:null,body:{},reason:'',source:action==='prices'?'WFM · 游戏中 · 相同规格（深度参考价）':action==='fix'?'本次完整库存':'当前订单'};
  if(!order.itemId||!['sell','buy'].includes(order.type)||!Number.isSafeInteger(order.quantity)||order.quantity<1){item.reason='订单数据不完整';return item;}
  if(action==='delete'){item.action='delete';return item;}
  if(action==='show'||action==='hide'){const visible=action==='show';if((order.visible!==false)===visible)item.reason='无需变更';else {item.action='update';item.body={visible};}return item;}
  if(action==='fix'){
   if(order.type!=='sell'){item.reason='收购订单无需库存修正';return item;}
   if(options.ownedDetails?.has(order.id))item.detail=options.ownedDetails.get(order.id);
   const owned=options.owned?.get(order.id),key=bulkStockKey(order),used=reserved.get(key)??0;
   if(owned==null||!Number.isSafeInteger(owned)||owned<0){item.reason='库存或物品规格待核实';return item;}
   const parts=options.stockParts?.get(order.id);
   let quantity=Math.min(order.quantity,Math.max(0,owned-used));
   if(parts?.length){
    for(const part of parts){
     if(part.available==null||!Number.isSafeInteger(part.available)||part.available<0||!Number.isSafeInteger(part.perUnit)||part.perUnit<1){item.reason='库存或物品规格待核实';return item;}
     const partUsed=partReserved.get(part.key)??0;
     const maxByPart=Math.floor(Math.max(0,part.available-partUsed)/part.perUnit);
     quantity=Math.min(quantity,maxByPart);
    }
   }
   item.inventoryOwned=owned;
   if(quantity<Math.max(1,order.perTrade??1))quantity=0;
   reserved.set(key,used+quantity);
   if(parts?.length&&quantity>0){
    for(const part of parts)partReserved.set(part.key,(partReserved.get(part.key)??0)+quantity*part.perUnit);
   }
   if(quantity===order.quantity)item.reason='无需变更';else if(quantity===0)item.action='delete';else {item.action='update';item.body={quantity};}
   return item;
  }
  if(options.priceDetails?.has(order.id))item.detail=options.priceDetails.get(order.id);
  if(options.protectedPrices?.has(order.id))item.protectedPrice=options.protectedPrices.get(order.id)??null;
  if(options.priceErrors?.has(order.id)){item.reason='报价读取失败，未生成改价';return item;}
  const price=options.prices?.get(order.id);
  if(price==null||!Number.isSafeInteger(price)||price<1||price>800000){item.reason=options.priceReasons?.get(order.id)||'没有可用的相同规格报价';return item;}
  if(price===order.platinum){item.reason='价格未变';return item;}
  if(all.some(o=>o.id!==order.id&&bulkVariant(o)===bulkVariant(order)&&o.platinum===price)){item.reason='相同规格已有同价订单';return item;}
  const priceKey=bulkVariant(order)+':'+price;
  if(plannedPrices.has(priceKey)){item.reason='本任务已有相同规格同价变更';return item;}
  plannedPrices.add(priceKey);
  item.action='update';item.body={platinum:price};return item;
 });
 return {id:options.id,createdAt:options.createdAt,context:{...context},action,items,scope:options.scope,totalOrders:all.length};
}
export type BulkStatus='pending'|'running'|'succeeded'|'unchanged'|'skipped'|'failed'|'uncertain'|'cancelled';
export type BulkResult={id:string;status:BulkStatus;message:string};
export function isGroupEndpointUnsupported(error:unknown):boolean{
 const { parsed, detail } = unwrapMarketTraceError(error);
 if (parsed) {
  if (parsed.code.startsWith('MARKET_HTTP_')) {
   const rawStatus = parsed.params?.status;
   const status =
    typeof rawStatus === 'number'
     ? rawStatus
     : typeof rawStatus === 'string' && rawStatus.trim()
      ? Number(rawStatus)
      : NaN;
   return status === 404 || status === 405;
  }
  return false;
 }
 const raw = detail ?? (error instanceof Error ? error.message : String(error ?? ''));
 const message = raw.trim().replace(/^(?:Error:\s*)+/i, '');
 return /^(?:市场|Market) HTTP (404|405)(?:[：:(\s]|$)/i.test(message);
}
export function canUseGroupVisibility(plan:Pick<BulkPlan,'action'|'items'|'scope'|'totalOrders'>):boolean{
 return (plan.action==='show'||plan.action==='hide')
  &&plan.scope==='all'
  &&typeof plan.totalOrders==='number'
  &&plan.totalOrders>0
  &&plan.items.length===plan.totalOrders
  &&plan.items.filter(i=>i.action==='update').length>=2;
}
export function groupVisibilityResults(
 plan:Pick<BulkPlan,'items'>,
 status:'running'|'succeeded'|'failed'|'uncertain'|'cancelled',
 message:string,
):BulkResult[]{
 return plan.items.map(i=>i.action==='update'
  ?{id:i.order.id,status,message}
  :{id:i.order.id,status:i.reason==='无需变更'||i.reason==='价格未变'?'unchanged':'skipped',message:i.reason});
}
const BULK_ORDER_SNAPSHOT_TTL_MS=25000;
function applyLocalBulkMutation(orders:readonly BulkOrder[],item:BulkItem):BulkOrder[]{
 if(item.action==='delete')return orders.filter(o=>o.id!==item.order.id);
 if(item.action==='close'){
  const dec=typeof item.body.quantity==='number'&&item.body.quantity>0?item.body.quantity:1;
  const out:BulkOrder[]=[];
  for(const o of orders){
   if(o.id!==item.order.id){out.push(o);continue;}
   const rem=o.quantity-dec;
   if(rem>0)out.push({...o,quantity:rem});
  }
  return out;
 }
 if(item.action==='update'){
  return orders.map(o=>{
   if(o.id!==item.order.id)return o;
   return {
    ...o,
    ...(typeof item.body.platinum==='number'?{platinum:item.body.platinum}:{}),
    ...(typeof item.body.quantity==='number'?{quantity:item.body.quantity}:{}),
    ...(typeof item.body.visible==='boolean'?{visible:item.body.visible}:{}),
   };
  });
 }
 return [...orders];
}
export type BookVariantQuery={
 rank?:number;
 subtype?:string;
 charges?:number;
 amberStars?:number;
 cyanStars?:number;
};

/** Backfill variant fields onto `/v2/orders/item/{slug}/top` rows when omitted by WFM. */
export function backfillTopBookVariantFields<T extends Record<string,unknown>>(
 rows:readonly T[],
 query:BookVariantQuery|null|undefined,
):T[]{
 if(!query)return [...rows];
 const hasAny=
  query.rank!==undefined
  ||query.subtype!==undefined
  ||query.charges!==undefined
  ||query.amberStars!==undefined
  ||query.cyanStars!==undefined;
 if(!hasAny)return [...rows];
 return rows.map(o=>({
  ...o,
  ...(query.rank!==undefined&&o.rank==null?{rank:query.rank}:{}),
  ...(query.subtype!==undefined&&o.subtype==null?{subtype:query.subtype}:{}),
  ...(query.charges!==undefined&&o.charges==null?{charges:query.charges}:{}),
  ...(query.amberStars!==undefined&&o.amberStars==null?{amberStars:query.amberStars}:{}),
  ...(query.cyanStars!==undefined&&o.cyanStars==null?{cyanStars:query.cyanStars}:{}),
 }));
}

export class MarketBulkRunner{
 private cancelled=false;private used=false;private started=false;
 cancel(){this.cancelled=true;}
 isCancelled(){return this.cancelled;}
 async run(plan:Pick<BulkPlan,'id'|'context'|'items'>,io:{context:()=>BulkContext;read:()=>Promise<BulkOrder[]>;validate?:(item:BulkItem)=>Promise<string|null>;reserve?:(item:BulkItem)=>Promise<string|null>;unreserve?:(item:BulkItem)=>Promise<void>;write:(item:BulkItem)=>Promise<unknown>;wait:()=>Promise<void>;publish:(rows:BulkResult[])=>void}){
  if(this.used||this.started)throw Error('此任务已执行，请刷新订单后重新预览');this.used=true;this.started=true;
  const result=plan.items.map(i=>({id:i.order.id,status:(i.action?'pending':i.reason==='无需变更'||i.reason==='价格未变'||i.reason==='Price unchanged'?'unchanged':'skipped') as BulkStatus,message:i.reason}));
  const publish=()=>io.publish(result.map(r=>({...r})));publish();
  let cachedOrders:BulkOrder[]|null=null;
  let cachedOrdersAt=0;
  try{for(let index=0;index<plan.items.length;index++){
   const item=plan.items[index],row=result[index];if(row.status!=='pending')continue;
   if(this.cancelled||!sameBulkContext(plan.context,io.context()))break;
   row.status='running';publish();
   let sent=false;
   try{
    await io.wait();if(this.cancelled||!sameBulkContext(plan.context,io.context())){row.status='pending';break;}
    const invalid=await io.validate?.(item);if(invalid){row.status='skipped';row.message=invalid;publish();continue;}
    if(this.cancelled||!sameBulkContext(plan.context,io.context())){row.status='pending';break;}
    if(!cachedOrders||Date.now()-cachedOrdersAt>BULK_ORDER_SNAPSHOT_TTL_MS){
     // Preflight order snapshot once per batch window (with 1 bounded retry); avoids N redundant GET /v2/orders/my calls.
     try{cachedOrders=await io.read();}catch{await io.wait();if(this.cancelled||!sameBulkContext(plan.context,io.context())){row.status='pending';break;}cachedOrders=await io.read();}
     cachedOrdersAt=Date.now();
    }
    const matches=cachedOrders.filter(o=>o.id===item.order.id);
    if(matches.length!==1||bulkOrderFingerprint(matches[0])!==bulkOrderFingerprint(item.order)){row.status='skipped';row.message='订单已变化，请重新预览';publish();continue;}
    await io.wait();if(this.cancelled||!sameBulkContext(plan.context,io.context())){row.status='pending';break;}
    const reserved=await io.reserve?.(item);if(reserved){row.status='skipped';row.message=reserved;publish();continue;}
    if(this.cancelled||!sameBulkContext(plan.context,io.context())){
     try{await io.unreserve?.(item);}catch{}
     row.status='cancelled';row.message='发送前已取消；已释放预留';break;
    }
    sent=true;await io.write(item);
    cachedOrders=applyLocalBulkMutation(cachedOrders,item);
    row.status='succeeded';row.message='市场已返回成功回执';
   }catch(error){cachedOrders=null;const uncertain=sent&&!marketWriteDefinitelyRejected(error);row.status=uncertain?'uncertain':'failed';row.message=String(error)+(uncertain?'；请刷新核对，未自动重试':sent?'；市场已明确拒绝，未变更订单':'；读取失败，未发送变更');publish();break;}
   publish();
  }}finally{for(const row of result)if(row.status==='pending'||row.status==='running'){row.status='cancelled';row.message='未执行；已完成变更保留';}this.started=false;publish();}
  return result;
 }
}
