import {
 bulkVariant,
 type BulkOrder,
 type BulkQuote,
} from './marketBulkModel.ts';

export type RepriceReference=
 |'lowest-credible'
 |'second-credible'
 |'top5-average'
 |'top5-median';

export type RepriceSideScope='sell'|'all'|'buy';

export type RepriceDataSource='live'|'aleca-public'|'local-cache';

export type MarketRepriceStrategy={
 autoRepriceOnStartup:boolean;
 sideScope:RepriceSideScope;
 reference:RepriceReference;
 offsetPlatinum:number;
 mirrorBuyOffset:boolean;
 antiSpoofProtection:boolean;
 maxDropPercent:number;
 minPlatinumFloor:number;
 skipHiddenOrders:boolean;
};

export type RepricePresetId=
 |'lowest-minus-1'
 |'lowest-match'
 |'avg-match'
 |'avg-minus-1'
 |'median-match';

export type RepricePreset={
 id:RepricePresetId;
 labelZh:string;
 labelEn:string;
 reference:RepriceReference;
 offsetPlatinum:number;
};

export const REPRICE_PRESETS:readonly RepricePreset[]=[
 {
  id:'lowest-minus-1',
  labelZh:'合理最低 -1P',
  labelEn:'Credible low -1p',
  reference:'lowest-credible',
  offsetPlatinum:-1,
 },
 {
  id:'lowest-match',
  labelZh:'与最低价持平',
  labelEn:'Match credible low',
  reference:'lowest-credible',
  offsetPlatinum:0,
 },
 {
  id:'avg-match',
  labelZh:'前5均价一致',
  labelEn:'Match top-5 avg',
  reference:'top5-average',
  offsetPlatinum:0,
 },
 {
  id:'avg-minus-1',
  labelZh:'前5均价 -1P',
  labelEn:'Top-5 avg -1p',
  reference:'top5-average',
  offsetPlatinum:-1,
 },
 {
  id:'median-match',
  labelZh:'前5中位价',
  labelEn:'Top-5 median',
  reference:'top5-median',
  offsetPlatinum:0,
 },
];

export const REPRICE_OFFSET_QUICK_VALUES=[-2,-1,0,1,2] as const;
export const REPRICE_MAX_DROP_OPTIONS=[15,25,35,50,0] as const;

export const DEFAULT_MARKET_REPRICE_STRATEGY:MarketRepriceStrategy={
 autoRepriceOnStartup:false,
 sideScope:'sell',
 reference:'top5-average',
 offsetPlatinum:-1,
 mirrorBuyOffset:true,
 antiSpoofProtection:true,
 maxDropPercent:25,
 minPlatinumFloor:1,
 skipHiddenOrders:true,
};

export function clampRepriceOffset(value:unknown,fallback=DEFAULT_MARKET_REPRICE_STRATEGY.offsetPlatinum):number{
 const parsed=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(parsed))return fallback;
 return Math.max(-50,Math.min(50,Math.round(parsed)));
}

export function clampRepriceMaxDropPercent(value:unknown,fallback=DEFAULT_MARKET_REPRICE_STRATEGY.maxDropPercent):number{
 const parsed=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(parsed))return fallback;
 const rounded=Math.round(parsed);
 if(rounded<=0)return 0;
 return Math.max(5,Math.min(90,rounded));
}

export function clampRepriceMinFloor(value:unknown,fallback=DEFAULT_MARKET_REPRICE_STRATEGY.minPlatinumFloor):number{
 const parsed=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(parsed))return fallback;
 return Math.max(1,Math.min(10000,Math.round(parsed)));
}

export function parseMarketRepriceStrategy(raw:unknown):MarketRepriceStrategy{
 const v=raw&&typeof raw==='object'&&!Array.isArray(raw)?(raw as Record<string,unknown>):{};
 const reference:RepriceReference=
  v.reference==='lowest-credible'||
  v.reference==='second-credible'||
  v.reference==='top5-average'||
  v.reference==='top5-median'
   ?v.reference
   :DEFAULT_MARKET_REPRICE_STRATEGY.reference;
 const sideScope:RepriceSideScope=
  v.sideScope==='sell'||v.sideScope==='buy'||v.sideScope==='all'
   ?v.sideScope
   :DEFAULT_MARKET_REPRICE_STRATEGY.sideScope;
 return {
  autoRepriceOnStartup:v.autoRepriceOnStartup===true,
  sideScope,
  reference,
  offsetPlatinum:clampRepriceOffset(v.offsetPlatinum),
  mirrorBuyOffset:typeof v.mirrorBuyOffset==='boolean'?v.mirrorBuyOffset:DEFAULT_MARKET_REPRICE_STRATEGY.mirrorBuyOffset,
  antiSpoofProtection:typeof v.antiSpoofProtection==='boolean'?v.antiSpoofProtection:DEFAULT_MARKET_REPRICE_STRATEGY.antiSpoofProtection,
  maxDropPercent:clampRepriceMaxDropPercent(v.maxDropPercent),
  minPlatinumFloor:clampRepriceMinFloor(v.minPlatinumFloor),
  skipHiddenOrders:typeof v.skipHiddenOrders==='boolean'?v.skipHiddenOrders:DEFAULT_MARKET_REPRICE_STRATEGY.skipHiddenOrders,
 };
}

export function matchingRepricePreset(strategy:Pick<MarketRepriceStrategy,'reference'|'offsetPlatinum'>):RepricePresetId|null{
 const found=REPRICE_PRESETS.find(p=>p.reference===strategy.reference&&p.offsetPlatinum===strategy.offsetPlatinum);
 return found?.id??null;
}

export function formatRepriceStrategySummary(strategy:MarketRepriceStrategy,en:boolean):string{
 const refLabel=en
  ?({
    'lowest-credible':'Credible low',
    'second-credible':'2nd credible',
    'top5-average':'Top-5 avg',
    'top5-median':'Top-5 median',
   })[strategy.reference]
  :({
    'lowest-credible':'合理最低价',
    'second-credible':'合理次低价',
    'top5-average':'前5均价',
    'top5-median':'前5中位价',
   })[strategy.reference];
 const offset=strategy.offsetPlatinum===0
  ?(en?'±0p':'持平')
  :`${strategy.offsetPlatinum>0?'+':''}${strategy.offsetPlatinum}${en?'p':'P'}`;
 const parts=[`${refLabel} ${offset}`];
 if(strategy.antiSpoofProtection){
  parts.push(en?'Anti-spoof':'防特殊单');
 }
 if(strategy.maxDropPercent>0){
  parts.push(en?`Max drop ${strategy.maxDropPercent}%`:`最大变动 ${strategy.maxDropPercent}%`);
 }
 if(strategy.minPlatinumFloor>1){
  parts.push(en?`Floor ${strategy.minPlatinumFloor}p`:`底价 ${strategy.minPlatinumFloor}P`);
 }
 return parts.join(' · ');
}

export type RepriceGuardrail=
 |'no-quotes'
 |'thin-market'
 |'max-drop-exceeded'
 |'buy-spike-exceeded'
 |'cross-side-inversion'
 |'hidden-skipped'
 |'side-excluded';

export type RepriceEvaluation={
 targetPrice:number|null;
 rawTargetPrice:number|null;
 referencePrice:number|null;
 lowestCredible:number|null;
 averageCredible:number|null;
 medianCredible:number|null;
 credibleCount:number;
 filteredOutliers:number;
 oppositeAnchor:number|null;
 guardrail:RepriceGuardrail|null;
 reasonZh:string;
 reasonEn:string;
 detailZh:string;
 detailEn:string;
};

type Offer={
 price:number;
 quantity:number;
 reputation:number|null;
};

type BookQuote=BulkQuote&{
 user?:{
  id?:string;
  status?:string;
  locale?:string;
  reputation?:number;
 };
};

const MAX_PLATINUM=800000;
const SUPPLY_WALL_MIN_QUANTITY=3;

function sameSpecOtherSideVariant(order:BulkOrder,side:'sell'|'buy'):string{
 return bulkVariant({...order,type:side});
}

function readReputation(q:BookQuote):number|null{
 const rep=q.user?.reputation;
 return typeof rep==='number'&&Number.isFinite(rep)?rep:null;
}

function medianOf(sortedNumbers:readonly number[]):number{
 if(!sortedNumbers.length)return 0;
 const mid=Math.floor(sortedNumbers.length/2);
 if(sortedNumbers.length%2===1)return sortedNumbers[mid];
 return Math.round((sortedNumbers[mid-1]+sortedNumbers[mid])/2);
}

function meanOf(numbers:readonly number[]):number{
 if(!numbers.length)return 0;
 const sum=numbers.reduce((acc,n)=>acc+n,0);
 return Math.round(sum/numbers.length);
}

function isLowballCliff(low:number,high:number):boolean{
 return (low<=high*0.70&&high-low>=4)||(low<=high*0.55&&high-low>=3);
}

function isHighballCliff(high:number,low:number):boolean{
 return (high>=low*1.40&&high-low>=4)||(high>=low*1.75&&high-low>=3);
}

function trimUpperSellOutliers(offers:Offer[]):{kept:Offer[];trimmed:number}{
 const out=[...offers];
 if(out.length<=1)return {kept:out,trimmed:0};
 for(let i=2;i<out.length;i++){
  const prev=out[i-1].price,curr=out[i].price;
  if(curr>=prev*2&&curr-prev>=8){
   return {kept:out.slice(0,i),trimmed:out.length-i};
  }
 }
 if(out.length===2&&out[1].price>=out[0].price*2&&out[1].price-out[0].price>=8){
  return {kept:out.slice(0,1),trimmed:1};
 }
 return {kept:out,trimmed:0};
}

function trimLowerBuyOutliers(offers:Offer[]):{kept:Offer[];trimmed:number}{
 const out=[...offers];
 if(out.length<=1)return {kept:out,trimmed:0};
 for(let i=2;i<out.length;i++){
  const prev=out[i-1].price,curr=out[i].price;
  if(curr<=prev*0.5&&prev-curr>=8){
   return {kept:out.slice(0,i),trimmed:out.length-i};
  }
 }
 if(out.length===2&&out[1].price<=out[0].price*0.5&&out[0].price-out[1].price>=8){
  return {kept:out.slice(0,1),trimmed:1};
 }
 return {kept:out,trimmed:0};
}

function deduplicateSideOffers(
 quotes:readonly BookQuote[],
 targetVariant:string,
 side:'sell'|'buy',
 ownIds:ReadonlySet<string>,
 accountId:string,
 antiSpoof:boolean,
):{offers:Offer[];excludedNegativeRep:number}{
 let excludedNegativeRep=0;
 const byUser=new Map<string,Offer>();
 for(const q of quotes){
  if(!q.user?.id||q.user.id===accountId||ownIds.has(q.id))continue;
  if(q.user.status!=='ingame'||q.visible===false)continue;
  if(!Number.isSafeInteger(q.quantity)||q.quantity<=0)continue;
  if(!Number.isSafeInteger(q.platinum)||q.platinum<=0||q.platinum>MAX_PLATINUM)continue;
  if(bulkVariant(q)!==targetVariant)continue;
  const rep=readReputation(q);
  if(antiSpoof&&rep!==null&&rep<0){
   excludedNegativeRep++;
   continue;
  }
  const existing=byUser.get(q.user.id);
  if(!existing){
   byUser.set(q.user.id,{price:q.platinum,quantity:q.quantity,reputation:rep});
  }else if(side==='sell'){
   if(q.platinum<existing.price)byUser.set(q.user.id,{price:q.platinum,quantity:q.quantity,reputation:rep});
   else if(q.platinum===existing.price)existing.quantity+=q.quantity;
  }else{
   if(q.platinum>existing.price)byUser.set(q.user.id,{price:q.platinum,quantity:q.quantity,reputation:rep});
   else if(q.platinum===existing.price)existing.quantity+=q.quantity;
  }
 }
 const offers=[...byUser.values()].sort((a,b)=>
  side==='sell'
   ?a.price-b.price||b.quantity-a.quantity
   :b.price-a.price||b.quantity-a.quantity,
 );
 return {offers,excludedNegativeRep};
}

function cleanSellOffers(raw:Offer[],antiSpoof:boolean):{credible:Offer[];filtered:number}{
 if(!raw.length)return {credible:[],filtered:0};
 let pool=raw.slice(0,10);
 let filtered=0;
 if(!antiSpoof){
  return {credible:trimUpperSellOutliers(pool).kept.slice(0,5),filtered:0};
 }

 // Only strip a leading lowball prefix when the surviving non-outlier cluster strictly outnumbers it.
 if(pool.length>=3){
  const maxCheck=Math.min(3,pool.length-2);
  let cutIndex=-1;
  for(let i=0;i<maxCheck;i++){
   if(isLowballCliff(pool[i].price,pool[i+1].price)){
    const cut=i+1;
    const tail=trimUpperSellOutliers(pool.slice(cut)).kept;
    if(tail.length>=2&&tail.length>cut){
     cutIndex=cut;
    }
   }
  }
  if(cutIndex>0){
   filtered+=cutIndex;
   pool=pool.slice(cutIndex);
  }
 }

 // 2. Trim absurd upper outliers (e.g. 999p troll listings) after leading lowball bait is removed.
 pool=trimUpperSellOutliers(pool).kept;

 // 3. Cluster median outlier check: strip leading lowballs well below the core cluster median.
 let medianTrims=0;
 while(pool.length>=3&&medianTrims<3){
  const prices=pool.map(o=>o.price);
  const med=medianOf(prices);
  const head=pool[0];
  const isBelowCluster=head.price<med*0.70&&med-head.price>=4;
  const isZeroRepBait=
   head.reputation===0&&
   head.quantity<=1&&
   head.price<=pool[1].price*0.82&&
   pool[1].price-head.price>=3;
  if(isBelowCluster||isZeroRepBait){
   pool=pool.slice(1);
   filtered++;
   medianTrims++;
  }else{
   break;
  }
 }

 return {credible:pool.slice(0,5),filtered};
}

function cleanBuyOffers(raw:Offer[],antiSpoof:boolean):{credible:Offer[];filtered:number}{
 if(!raw.length)return {credible:[],filtered:0};
 let pool=raw.slice(0,10);
 let filtered=0;
 if(!antiSpoof){
  return {credible:trimLowerBuyOutliers(pool).kept.slice(0,5),filtered:0};
 }

 // Only strip a leading highball prefix when the surviving non-outlier cluster strictly outnumbers it.
 if(pool.length>=3){
  const maxCheck=Math.min(3,pool.length-2);
  let cutIndex=-1;
  for(let i=0;i<maxCheck;i++){
   if(isHighballCliff(pool[i].price,pool[i+1].price)){
    const cut=i+1;
    const tail=trimLowerBuyOutliers(pool.slice(cut)).kept;
    if(tail.length>=2&&tail.length>cut){
     cutIndex=cut;
    }
   }
  }
  if(cutIndex>0){
   filtered+=cutIndex;
   pool=pool.slice(cutIndex);
  }
 }

 // 2. Trim absurd lower buy outliers after leading highball bait is removed.
 pool=trimLowerBuyOutliers(pool).kept;

 // 3. Cluster median outlier check for leading inflated buy orders.
 let medianTrims=0;
 while(pool.length>=3&&medianTrims<3){
  const prices=[...pool.map(o=>o.price)].sort((a,b)=>a-b);
  const med=medianOf(prices);
  const head=pool[0];
  const isAboveCluster=head.price>med*1.38&&head.price-med>=4;
  const isZeroRepBait=
   head.reputation===0&&
   head.quantity<=1&&
   head.price>=pool[1].price*1.20&&
   head.price-pool[1].price>=3;
  if(isAboveCluster||isZeroRepBait){
   pool=pool.slice(1);
   filtered++;
   medianTrims++;
  }else{
   break;
  }
 }

 return {credible:pool.slice(0,5),filtered};
}

function pickReferencePrice(
 credible:readonly Offer[],
 side:'sell'|'buy',
 reference:RepriceReference,
):{referencePrice:number;lowestCredible:number;averageCredible:number;medianCredible:number}{
 const prices=credible.map(o=>o.price);
 const sortedAsc=[...prices].sort((a,b)=>a-b);
 const lowestCredible=credible[0].price;
 const averageCredible=meanOf(prices);
 const medianCredible=medianOf(sortedAsc);

 let referencePrice:number;
 if(reference==='top5-average'){
  referencePrice=averageCredible;
 }else if(reference==='top5-median'){
  referencePrice=medianCredible;
 }else if(reference==='second-credible'){
  if(credible.length>=2){
   referencePrice=credible[0].quantity>=SUPPLY_WALL_MIN_QUANTITY&&side==='sell'
    ?credible[0].price
    :credible[1].price;
  }else{
   referencePrice=lowestCredible;
  }
 }else{
  referencePrice=lowestCredible;
 }
 return {referencePrice,lowestCredible,averageCredible,medianCredible};
}

function effectiveOffsetForOrder(order:BulkOrder,strategy:MarketRepriceStrategy):number{
 const base=clampRepriceOffset(strategy.offsetPlatinum,0);
 if(order.type==='buy'&&strategy.mirrorBuyOffset)return -base;
 return base;
}

function emptyEvaluation(guardrail:RepriceGuardrail,reasonZh:string,reasonEn:string):RepriceEvaluation{
 return {
  targetPrice:null,
  rawTargetPrice:null,
  referencePrice:null,
  lowestCredible:null,
  averageCredible:null,
  medianCredible:null,
  credibleCount:0,
  filteredOutliers:0,
  oppositeAnchor:null,
  guardrail,
  reasonZh,
  reasonEn,
  detailZh:reasonZh,
  detailEn:reasonEn,
 };
}

export function evaluateBulkReprice(
 order:BulkOrder,
 quotes:readonly BookQuote[],
 ownIds:ReadonlySet<string>,
 accountId:string,
 strategy:MarketRepriceStrategy,
):RepriceEvaluation{
 if(strategy.sideScope==='sell'&&order.type!=='sell'){
  return emptyEvaluation('side-excluded','策略仅调整卖单，已跳过买单','Sell-only strategy; buy order skipped');
 }
 if(strategy.sideScope==='buy'&&order.type!=='buy'){
  return emptyEvaluation('side-excluded','策略仅调整买单，已跳过卖单','Buy-only strategy; sell order skipped');
 }
 if(strategy.skipHiddenOrders&&order.visible===false){
  return emptyEvaluation('hidden-skipped','已隐藏订单，按策略跳过','Hidden order skipped by strategy');
 }

 const targetVariant=bulkVariant(order);
 const sameSide=deduplicateSideOffers(quotes,targetVariant,order.type,ownIds,accountId,strategy.antiSpoofProtection);
 const oppositeSideName:('sell'|'buy')=order.type==='sell'?'buy':'sell';
 const oppositeSide=deduplicateSideOffers(
  quotes,
  sameSpecOtherSideVariant(order,oppositeSideName),
  oppositeSideName,
  ownIds,
  accountId,
  strategy.antiSpoofProtection,
 );

 const cleanedOpposite=oppositeSideName==='buy'
  ?cleanBuyOffers(oppositeSide.offers,strategy.antiSpoofProtection)
  :cleanSellOffers(oppositeSide.offers,strategy.antiSpoofProtection);
 const oppositeAnchor=cleanedOpposite.credible.length>=2?cleanedOpposite.credible[0].price:null;

 let filteredOutliers=sameSide.excludedNegativeRep;
 let rawOffers=sameSide.offers;

 // Cross-side inversion filter: remove sell offers at/below credible instant-buy price, or buy offers at/above credible sell price.
 if(strategy.antiSpoofProtection&&oppositeAnchor!==null&&rawOffers.length>0){
  const before=rawOffers.length;
  const nonInverted=order.type==='sell'
   ?rawOffers.filter(o=>o.price>oppositeAnchor)
   :rawOffers.filter(o=>o.price<oppositeAnchor);
  if(nonInverted.length>0){
   filteredOutliers+=before-nonInverted.length;
   rawOffers=nonInverted;
  }else{
   return {
    targetPrice:null,
    rawTargetPrice:null,
    referencePrice:null,
    lowestCredible:null,
    averageCredible:null,
    medianCredible:null,
    credibleCount:0,
    filteredOutliers:filteredOutliers+before,
    oppositeAnchor,
    guardrail:'cross-side-inversion',
    reasonZh:order.type==='sell'
     ?`盘口异常：当前卖单均低于即时买价 ${oppositeAnchor}P，已跳过防欺骗`
     :`盘口异常：当前买单均高于即时卖价 ${oppositeAnchor}P，已跳过防欺骗`,
    reasonEn:order.type==='sell'
     ?`Inverted book: all sell offers <= credible buy ${oppositeAnchor}p; skipped`
     :`Inverted book: all buy offers >= credible sell ${oppositeAnchor}p; skipped`,
    detailZh:`对向锚点 ${oppositeAnchor}P · 已拦截 ${filteredOutliers+before} 条异常单`,
    detailEn:`Opposite anchor ${oppositeAnchor}p · ${filteredOutliers+before} anomalous orders filtered`,
   };
  }
 }

 const cleaned=order.type==='sell'
  ?cleanSellOffers(rawOffers,strategy.antiSpoofProtection)
  :cleanBuyOffers(rawOffers,strategy.antiSpoofProtection);
 filteredOutliers+=cleaned.filtered;

 if(!cleaned.credible.length){
  return emptyEvaluation('no-quotes','没有可用的相同规格游戏中报价','No matching in-game quotes available');
 }

 const stats=pickReferencePrice(cleaned.credible,order.type,strategy.reference);
 const offset=effectiveOffsetForOrder(order,strategy);
 const floor=order.type==='sell'?clampRepriceMinFloor(strategy.minPlatinumFloor,1):1;
 let rawTarget=Math.max(floor,Math.min(MAX_PLATINUM,Math.round(stats.referencePrice+offset)));

 if(strategy.antiSpoofProtection&&oppositeAnchor!==null){
  if(order.type==='sell'&&rawTarget<=oppositeAnchor){
   rawTarget=Math.max(floor,oppositeAnchor+1);
  }else if(order.type==='buy'&&rawTarget>=oppositeAnchor){
   if(oppositeAnchor<=1){
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     ...stats,
     credibleCount:cleaned.credible.length,
     filteredOutliers,
     oppositeAnchor,
     guardrail:'cross-side-inversion',
     reasonZh:`盘口异常：即时卖价仅 ${oppositeAnchor}P，无法设置更低买价，已跳过`,
     reasonEn:`Inverted book: credible sell is ${oppositeAnchor}p; cannot bid lower, skipped`,
     detailZh:`对向锚点 ${oppositeAnchor}P`,
     detailEn:`Opposite anchor ${oppositeAnchor}p`,
    };
   }
   rawTarget=Math.max(1,oppositeAnchor-1);
  }
 }

 const refTagZh=({
  'lowest-credible':'合理最低',
  'second-credible':'合理次低',
  'top5-average':'前5均价',
  'top5-median':'前5中位',
 })[strategy.reference];
 const refTagEn=({
  'lowest-credible':'Credible low',
  'second-credible':'2nd credible',
  'top5-average':'Top-5 avg',
  'top5-median':'Top-5 median',
 })[strategy.reference];
 const filteredTagZh=filteredOutliers>0?` · 过滤 ${filteredOutliers} 条异常单`:'';
 const filteredTagEn=filteredOutliers>0?` · ${filteredOutliers} bait filtered`:'';
 const detailZh=`${refTagZh} ${stats.referencePrice}P（${cleaned.credible.length} 人${filteredTagZh}）`;
 const detailEn=`${refTagEn} ${stats.referencePrice}p (${cleaned.credible.length} traders${filteredTagEn})`;

 // Thin-market guard: only 1 competitor order on the market and it deviates sharply from current listing.
 if(strategy.antiSpoofProtection&&cleaned.credible.length===1&&order.platinum>0){
  const delta=order.type==='sell'?order.platinum-rawTarget:rawTarget-order.platinum;
  const ratio=delta/order.platinum;
  if(delta>=3&&ratio>0.15){
   const pct=Math.round(ratio*100);
   return {
    targetPrice:null,
    rawTargetPrice:rawTarget,
    ...stats,
    credibleCount:cleaned.credible.length,
    filteredOutliers,
    oppositeAnchor,
    guardrail:'thin-market',
    reasonZh:`仅 1 条有效挂单且变动达 ${pct}%（${rawTarget}P），已跳过防误调`,
    reasonEn:`Only 1 valid listing with ${pct}% swing (${rawTarget}p); skipped for safety`,
    detailZh,
    detailEn,
   };
  }
 }

 // Max drop / buy-spike safety valve.
 const maxDrop=clampRepriceMaxDropPercent(strategy.maxDropPercent,0);
 if(maxDrop>0&&order.platinum>0){
  if(order.type==='sell'&&rawTarget<order.platinum){
   const drop=order.platinum-rawTarget;
   const dropPct=(drop/order.platinum)*100;
   if(drop>=3&&dropPct>maxDrop){
    const roundedPct=Math.round(dropPct);
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     ...stats,
     credibleCount:cleaned.credible.length,
     filteredOutliers,
     oppositeAnchor,
     guardrail:'max-drop-exceeded',
     reasonZh:`建议价 ${rawTarget}P 跌幅 ${roundedPct}% 超过上限 ${maxDrop}%，已跳过保护`,
     reasonEn:`Suggested ${rawTarget}p drops ${roundedPct}% (> ${maxDrop}% limit); protected`,
     detailZh,
     detailEn,
    };
   }
  }else if(order.type==='buy'&&rawTarget>order.platinum){
   const spike=rawTarget-order.platinum;
   const spikePct=(spike/order.platinum)*100;
   if(spike>=3&&spikePct>maxDrop){
    const roundedPct=Math.round(spikePct);
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     ...stats,
     credibleCount:cleaned.credible.length,
     filteredOutliers,
     oppositeAnchor,
     guardrail:'buy-spike-exceeded',
     reasonZh:`建议价 ${rawTarget}P 涨幅 ${roundedPct}% 超过上限 ${maxDrop}%，已跳过保护`,
     reasonEn:`Suggested ${rawTarget}p rises ${roundedPct}% (> ${maxDrop}% limit); protected`,
     detailZh,
     detailEn,
    };
   }
  }
 }

 return {
  targetPrice:rawTarget,
  rawTargetPrice:rawTarget,
  ...stats,
  credibleCount:cleaned.credible.length,
  filteredOutliers,
  oppositeAnchor,
  guardrail:null,
  reasonZh:'',
  reasonEn:'',
  detailZh,
  detailEn,
 };
}

/** Apply offset, floor, and max-drop guardrails when pricing from scalar AlecaFrame cache. */
export function evaluateScalarReprice(
 order:BulkOrder,
 basePrice:number|null,
 strategy:MarketRepriceStrategy,
):RepriceEvaluation{
 if(strategy.sideScope==='sell'&&order.type!=='sell'){
  return emptyEvaluation('side-excluded','策略仅调整卖单，已跳过买单','Sell-only strategy; buy order skipped');
 }
 if(strategy.sideScope==='buy'&&order.type!=='buy'){
  return emptyEvaluation('side-excluded','策略仅调整买单，已跳过卖单','Buy-only strategy; sell order skipped');
 }
 if(strategy.skipHiddenOrders&&order.visible===false){
  return emptyEvaluation('hidden-skipped','已隐藏订单，按策略跳过','Hidden order skipped by strategy');
 }
 if(basePrice==null||!Number.isSafeInteger(basePrice)||basePrice<1||basePrice>MAX_PLATINUM){
  return emptyEvaluation('no-quotes','没有可用的相同规格报价','No matching quote available');
 }
 const offset=effectiveOffsetForOrder(order,strategy);
 const floor=order.type==='sell'?clampRepriceMinFloor(strategy.minPlatinumFloor,1):1;
 const rawTarget=Math.max(floor,Math.min(MAX_PLATINUM,Math.round(basePrice+offset)));
 const detailZh=`缓存基准 ${basePrice}P`;
 const detailEn=`Cached ref ${basePrice}p`;

 const maxDrop=clampRepriceMaxDropPercent(strategy.maxDropPercent,0);
 if(maxDrop>0&&order.platinum>0){
  if(order.type==='sell'&&rawTarget<order.platinum){
   const drop=order.platinum-rawTarget;
   const dropPct=(drop/order.platinum)*100;
   if(drop>=3&&dropPct>maxDrop){
    const roundedPct=Math.round(dropPct);
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     referencePrice:basePrice,
     lowestCredible:basePrice,
     averageCredible:null,
     medianCredible:null,
     credibleCount:1,
     filteredOutliers:0,
     oppositeAnchor:null,
     guardrail:'max-drop-exceeded',
     reasonZh:`建议价 ${rawTarget}P 跌幅 ${roundedPct}% 超过上限 ${maxDrop}%，已跳过保护`,
     reasonEn:`Suggested ${rawTarget}p drops ${roundedPct}% (> ${maxDrop}% limit); protected`,
     detailZh,
     detailEn,
    };
   }
  }else if(order.type==='buy'&&rawTarget>order.platinum){
   const spike=rawTarget-order.platinum;
   const spikePct=(spike/order.platinum)*100;
   if(spike>=3&&spikePct>maxDrop){
    const roundedPct=Math.round(spikePct);
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     referencePrice:basePrice,
     lowestCredible:basePrice,
     averageCredible:null,
     medianCredible:null,
     credibleCount:1,
     filteredOutliers:0,
     oppositeAnchor:null,
     guardrail:'buy-spike-exceeded',
     reasonZh:`建议价 ${rawTarget}P 涨幅 ${roundedPct}% 超过上限 ${maxDrop}%，已跳过保护`,
     reasonEn:`Suggested ${rawTarget}p rises ${roundedPct}% (> ${maxDrop}% limit); protected`,
     detailZh,
     detailEn,
    };
   }
  }
 }

 return {
  targetPrice:rawTarget,
  rawTargetPrice:rawTarget,
  referencePrice:basePrice,
  lowestCredible:basePrice,
  averageCredible:null,
  medianCredible:null,
  credibleCount:1,
  filteredOutliers:0,
  oppositeAnchor:null,
  guardrail:null,
  reasonZh:'',
  reasonEn:'',
  detailZh,
  detailEn,
 };
}
