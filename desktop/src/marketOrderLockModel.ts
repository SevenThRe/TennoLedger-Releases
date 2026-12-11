export type OrderPriceRuleTarget={
 id?:string|null;
 itemId?:string|null;
 type?:string|null;
 rank?:number|null;
 subtype?:string|null;
 charges?:number|null;
 amberStars?:number|null;
 cyanStars?:number|null;
 perTrade?:number|null;
};

export type OrderPriceRule={
 locked:boolean;
 minPlatinum:number|null;
 maxPlatinum:number|null;
 updatedAt?:string;
};

export type OrderPriceRuleMap=Record<string,OrderPriceRule>;

const MAX_RULE_PLATINUM=800_000;
const MAX_STORED_RULES=2000;

export function orderPriceRuleKey(order:OrderPriceRuleTarget):string{
 const itemId=typeof order.itemId==='string'?order.itemId.trim():'';
 const side=order.type==='buy'?'buy':'sell';
 const rank=typeof order.rank==='number'&&Number.isSafeInteger(order.rank)&&order.rank>=0?order.rank:0;
 const subtype=typeof order.subtype==='string'?order.subtype.trim():'';
 const charges=typeof order.charges==='number'&&Number.isSafeInteger(order.charges)&&order.charges>=0?order.charges:null;
 const amber=typeof order.amberStars==='number'&&Number.isSafeInteger(order.amberStars)&&order.amberStars>=0?order.amberStars:0;
 const cyan=typeof order.cyanStars==='number'&&Number.isSafeInteger(order.cyanStars)&&order.cyanStars>=0?order.cyanStars:0;
 const perTrade=typeof order.perTrade==='number'&&Number.isSafeInteger(order.perTrade)&&order.perTrade>=1?order.perTrade:1;
 return JSON.stringify([itemId,side,rank,subtype,charges,amber,cyan,perTrade]);
}

export function orderPriceRuleStorageKey(accountId:string,platform:string):string{
 return 'myframe.marketOrderLocks.v1:'+JSON.stringify([accountId.trim(),platform.trim()||'pc']);
}

export function sanitizeOrderPriceBound(value:unknown):number|null{
 if(value===null||value===undefined||value==='')return null;
 const num=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(num))return null;
 const rounded=Math.round(num);
 if(rounded<=0)return null;
 return Math.max(1,Math.min(MAX_RULE_PLATINUM,rounded));
}

export function normalizeOrderPriceRule(raw:unknown):OrderPriceRule|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const rec=raw as Record<string,unknown>;
 const locked=rec.locked===true;
 let minPlatinum=sanitizeOrderPriceBound(rec.minPlatinum);
 let maxPlatinum=sanitizeOrderPriceBound(rec.maxPlatinum);
 if(minPlatinum!==null&&maxPlatinum!==null&&minPlatinum>maxPlatinum){
  maxPlatinum=minPlatinum;
 }
 if(!locked&&minPlatinum===null&&maxPlatinum===null)return null;
 const updatedAt=typeof rec.updatedAt==='string'&&rec.updatedAt.trim()?rec.updatedAt.trim():undefined;
 return {
  locked,
  minPlatinum,
  maxPlatinum,
  ...(updatedAt?{updatedAt}:{}),
 };
}

export function parseOrderPriceRuleMap(raw:string|null):OrderPriceRuleMap{
 if(!raw)return {};
 try{
  const parsed:unknown=JSON.parse(raw);
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {};
  const entries=Object.entries(parsed as Record<string,unknown>);
  const out:OrderPriceRuleMap={};
  let count=0;
  for(const [key,val] of entries){
   if(!key||typeof key!=='string'||key.length>320)continue;
   const norm=normalizeOrderPriceRule(val);
   if(!norm)continue;
   out[key]=norm;
   count++;
   if(count>=MAX_STORED_RULES)break;
  }
  return out;
 }catch{
  return {};
 }
}

export function resolveOrderPriceRule(
 map:OrderPriceRuleMap|null|undefined,
 order:OrderPriceRuleTarget,
):OrderPriceRule|null{
 if(!map)return null;
 const key=orderPriceRuleKey(order);
 if(Object.hasOwn(map,key))return map[key]??null;
 if(typeof order.id==='string'&&order.id&&Object.hasOwn(map,`id:${order.id}`)){
  return map[`id:${order.id}`]??null;
 }
 return null;
}

export function hasActiveOrderPriceRule(rule:OrderPriceRule|null|undefined):boolean{
 return Boolean(rule&&(rule.locked||rule.minPlatinum!==null||rule.maxPlatinum!==null));
}

export function upsertOrderPriceRule(
 map:OrderPriceRuleMap,
 order:OrderPriceRuleTarget,
 patch:Partial<OrderPriceRule>,
 nowIso=new Date().toISOString(),
):OrderPriceRuleMap{
 const key=orderPriceRuleKey(order);
 if(!order.itemId)return map;
 const prev=resolveOrderPriceRule(map,order)??{locked:false,minPlatinum:null,maxPlatinum:null};
 const rawMerged:Record<string,unknown>={
  ...prev,
  ...patch,
  updatedAt:nowIso,
 };
 const hasMin=Object.hasOwn(patch,'minPlatinum');
 const hasMax=Object.hasOwn(patch,'maxPlatinum');
 const nextMin=sanitizeOrderPriceBound(rawMerged.minPlatinum);
 const nextMax=sanitizeOrderPriceBound(rawMerged.maxPlatinum);
 if(nextMin!==null&&nextMax!==null&&nextMin>nextMax){
  if(hasMax&&!hasMin)rawMerged.minPlatinum=nextMax;
  else if(hasMin&&!hasMax)rawMerged.maxPlatinum=nextMin;
 }
 const merged=normalizeOrderPriceRule(rawMerged);
 const next:OrderPriceRuleMap={...map};
 if(typeof order.id==='string'&&order.id)delete next[`id:${order.id}`];
 if(!merged){
  delete next[key];
  return next;
 }
 next[key]=merged;
 const keys=Object.keys(next);
 if(keys.length>MAX_STORED_RULES){
  delete next[keys[0]];
 }
 return next;
}

export function clampPriceToOrderRule(
 price:number,
 rule:OrderPriceRule|null|undefined,
):number{
 if(!Number.isFinite(price))return 1;
 let value=Math.max(1,Math.min(MAX_RULE_PLATINUM,Math.round(price)));
 const minBound=rule?sanitizeOrderPriceBound(rule.minPlatinum):null;
 const maxBound=rule?sanitizeOrderPriceBound(rule.maxPlatinum):null;
 const floor=minBound??1;
 const ceiling=maxBound!==null?Math.max(floor,maxBound):MAX_RULE_PLATINUM;
 value=Math.max(floor,Math.min(ceiling,value));
 return value;
}

export function setBatchOrderPriceLocked(
 map:OrderPriceRuleMap,
 orders:readonly OrderPriceRuleTarget[],
 locked:boolean,
 nowIso=new Date().toISOString(),
):OrderPriceRuleMap{
 let next={...map};
 for(const order of orders){
  next=upsertOrderPriceRule(next,order,{locked},nowIso);
 }
 return next;
}

export function formatOrderPriceRuleBadge(
 rule:OrderPriceRule|null|undefined,
 en:boolean,
):string{
 if(!rule)return '';
 const unit=en?'p':'P';
 const parts:string[]=[];
 if(rule.locked)parts.push(en?'Locked':'锁价');
 if(rule.minPlatinum!==null&&rule.maxPlatinum!==null){
  parts.push(
   rule.minPlatinum===rule.maxPlatinum
    ?`${rule.minPlatinum}${unit}`
    :`${rule.minPlatinum}–${rule.maxPlatinum}${unit}`,
  );
 }else if(rule.minPlatinum!==null){
  parts.push(`≥${rule.minPlatinum}${unit}`);
 }else if(rule.maxPlatinum!==null){
  parts.push(`≤${rule.maxPlatinum}${unit}`);
 }
 return parts.join(' · ');
}
