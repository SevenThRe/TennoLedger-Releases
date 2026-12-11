import {
 bulkStockKey,
 bulkVariant,
 type BulkOrder,
 type BulkQuote,
} from './marketBulkModel.ts';
import {
 sanitizeOrderPriceBound,
 type OrderPriceRule,
} from './marketOrderLockModel.ts';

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

export type RepriceReference=
 |'lowest-credible'
 |'second-credible'
 |'top5-average'
 |'top5-median';

export type RepriceSideScope='sell'|'all'|'buy';

export type RepriceDataSource='snapshot-hybrid'|'live'|'aleca-public'|'local-cache';

export type MarketRepriceStrategy={
 autoRepriceOnStartup:boolean;
 autoRepriceIntervalMinutes?:number;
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
export const REPRICE_INTERVAL_OPTIONS=[0,15,30,60,120] as const;

export const DEFAULT_MARKET_REPRICE_STRATEGY:MarketRepriceStrategy={
 autoRepriceOnStartup:false,
 autoRepriceIntervalMinutes:0,
 sideScope:'sell',
 reference:'top5-average',
 offsetPlatinum:-1,
 mirrorBuyOffset:true,
 antiSpoofProtection:true,
 maxDropPercent:25,
 minPlatinumFloor:1,
 skipHiddenOrders:true,
};

export function clampRepriceIntervalMinutes(value:unknown,fallback=0):number{
 const parsed=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(parsed))return fallback;
 const rounded=Math.round(parsed);
 if(rounded<=0)return 0;
 return Math.max(5,Math.min(720,rounded));
}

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
  autoRepriceIntervalMinutes:clampRepriceIntervalMinutes(v.autoRepriceIntervalMinutes,0),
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
 |'price-locked'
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

export type BookQuote=BulkQuote&{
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

function isLowballCliff(low:number,high:number,lowQty=1,nextHigh?:number):boolean{
 if((low<=high*0.70&&high-low>=4)||(low<=high*0.55&&high-low>=3))return true;
 if(nextHigh!==undefined&&lowQty<SUPPLY_WALL_MIN_QUANTITY&&nextHigh<=high*1.08+2){
  if((high>=45&&high-low>=10&&low<=high*0.84)||(high>=140&&high-low>=22&&low<=high*0.88))return true;
 }
 return false;
}

function isHighballCliff(high:number,low:number,highQty=1,nextLow?:number):boolean{
 if((high>=low*1.40&&high-low>=4)||(high>=low*1.75&&high-low>=3))return true;
 if(nextLow!==undefined&&highQty<SUPPLY_WALL_MIN_QUANTITY&&nextLow>=low*0.92-2){
  if((low>=45&&high-low>=10&&high>=low*1.18)||(low>=140&&high-low>=22&&high>=low*1.14))return true;
 }
 return false;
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
 const cleanAccountId=accountId.trim();
 const anonAccountId=anonymizeMarketSellerId(accountId);
 for(const q of quotes){
  if(!q.user?.id||q.user.id===accountId||(cleanAccountId&&q.user.id===cleanAccountId)||(anonAccountId&&q.user.id===anonAccountId)||ownIds.has(q.id))continue;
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

function deduplicateCrossPackOffers(
 quotes:readonly BookQuote[],
 targetOrder:BulkOrder,
 side:'sell'|'buy',
 ownIds:ReadonlySet<string>,
 accountId:string,
 antiSpoof:boolean,
):{offers:Offer[];excludedNegativeRep:number}{
 let excludedNegativeRep=0;
 const targetSpec=bulkStockKey(targetOrder);
 const targetPack=Math.max(1,targetOrder.perTrade??1);
 const byUser=new Map<string,Offer>();
 const cleanAccountId=accountId.trim();
 const anonAccountId=anonymizeMarketSellerId(accountId);
 for(const q of quotes){
  if(!q.user?.id||q.user.id===accountId||(cleanAccountId&&q.user.id===cleanAccountId)||(anonAccountId&&q.user.id===anonAccountId)||ownIds.has(q.id))continue;
  if(q.type!==side||q.user.status!=='ingame'||q.visible===false)continue;
  if(!Number.isSafeInteger(q.quantity)||q.quantity<=0)continue;
  const qPack=q.perTrade==null?1:q.perTrade;
  if(!Number.isSafeInteger(qPack)||qPack<1||qPack>6||qPack>q.quantity)continue;
  if(!Number.isSafeInteger(q.platinum)||q.platinum<=0||q.platinum>MAX_PLATINUM)continue;
  if(bulkStockKey(q)!==targetSpec)continue;
  const rep=readReputation(q);
  if(antiSpoof&&rep!==null&&rep<0){
   excludedNegativeRep++;
   continue;
  }
  const scaledPrice=Math.max(1,Math.min(MAX_PLATINUM,Math.round((q.platinum/qPack)*targetPack)));
  const trades=Math.max(1,Math.floor(q.quantity/qPack));
  const existing=byUser.get(q.user.id);
  if(!existing){
   byUser.set(q.user.id,{price:scaledPrice,quantity:trades,reputation:rep});
  }else if(side==='sell'){
   if(scaledPrice<existing.price)byUser.set(q.user.id,{price:scaledPrice,quantity:trades,reputation:rep});
   else if(scaledPrice===existing.price)existing.quantity+=trades;
  }else{
   if(scaledPrice>existing.price)byUser.set(q.user.id,{price:scaledPrice,quantity:trades,reputation:rep});
   else if(scaledPrice===existing.price)existing.quantity+=trades;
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
   if(isLowballCliff(pool[i].price,pool[i+1].price,pool[i].quantity,pool[i+2]?.price)){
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
   if(isHighballCliff(pool[i].price,pool[i+1].price,pool[i].quantity,pool[i+2]?.price)){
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

function resolveOrderPriceBounds(
 order:BulkOrder,
 strategy:MarketRepriceStrategy,
 orderRule:OrderPriceRule|null|undefined,
):{floor:number;ceiling:number;customMin:number|null;customMax:number|null}{
 const baseFloor=order.type==='sell'?clampRepriceMinFloor(strategy.minPlatinumFloor,1):1;
 const customMin=orderRule?sanitizeOrderPriceBound(orderRule.minPlatinum):null;
 const customMax=orderRule?sanitizeOrderPriceBound(orderRule.maxPlatinum):null;
 const floor=customMin!==null
  ?customMin
  :customMax!==null
   ?Math.min(baseFloor,customMax)
   :baseFloor;
 const ceiling=customMax!==null?Math.max(floor,customMax):MAX_PLATINUM;
 return {floor,ceiling,customMin,customMax};
}

export function evaluateBulkReprice(
 order:BulkOrder,
 quotes:readonly BookQuote[],
 ownIds:ReadonlySet<string>,
 accountId:string,
 strategy:MarketRepriceStrategy,
 orderRule?:OrderPriceRule|null,
):RepriceEvaluation{
 if(orderRule?.locked){
  return emptyEvaluation('price-locked','已启用价格锁，保持当前价格','Price locked; keeping current price');
 }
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
 const exactSameSide=deduplicateSideOffers(quotes,targetVariant,order.type,ownIds,accountId,strategy.antiSpoofProtection);
 const targetPack=Math.max(1,order.perTrade??1);
 const sameSide=(targetPack>1&&exactSameSide.offers.length<2)
  ?(()=>{
    const cross=deduplicateCrossPackOffers(quotes,order,order.type,ownIds,accountId,strategy.antiSpoofProtection);
    return cross.offers.length>exactSameSide.offers.length?cross:exactSameSide;
   })()
  :exactSameSide;
 const oppositeSideName:('sell'|'buy')=order.type==='sell'?'buy':'sell';
 const exactOppositeSide=deduplicateSideOffers(
  quotes,
  sameSpecOtherSideVariant(order,oppositeSideName),
  oppositeSideName,
  ownIds,
  accountId,
  strategy.antiSpoofProtection,
 );
 const oppositeSide=(targetPack>1&&exactOppositeSide.offers.length<2)
  ?(()=>{
    const crossOpp=deduplicateCrossPackOffers(quotes,order,oppositeSideName,ownIds,accountId,strategy.antiSpoofProtection);
    return crossOpp.offers.length>exactOppositeSide.offers.length?crossOpp:exactOppositeSide;
   })()
  :exactOppositeSide;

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
 const bounds=resolveOrderPriceBounds(order,strategy,orderRule);
 const unclampedTarget=Math.round(stats.referencePrice+offset);
 let rawTarget=Math.max(bounds.floor,Math.min(bounds.ceiling,unclampedTarget));

 if(strategy.antiSpoofProtection&&oppositeAnchor!==null){
  if(order.type==='sell'&&rawTarget<=oppositeAnchor){
   const adjusted=Math.max(bounds.floor,Math.min(bounds.ceiling,oppositeAnchor+1));
   if(adjusted<=oppositeAnchor){
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     ...stats,
     credibleCount:cleaned.credible.length,
     filteredOutliers,
     oppositeAnchor,
     guardrail:'cross-side-inversion',
     reasonZh:`盘口异常：最高买价 ${oppositeAnchor}P 高于价格上限 ${bounds.ceiling}P，无法避免倒挂，已跳过`,
     reasonEn:`Inverted book: credible buy is ${oppositeAnchor}p above max bound ${bounds.ceiling}p; skipped`,
     detailZh:`对向锚点 ${oppositeAnchor}P / 上限 ${bounds.ceiling}P`,
     detailEn:`Opposite anchor ${oppositeAnchor}p / max ${bounds.ceiling}p`,
    };
   }
   rawTarget=adjusted;
  }else if(order.type==='buy'&&rawTarget>=oppositeAnchor){
   const adjusted=Math.max(bounds.floor,Math.min(bounds.ceiling,Math.max(1,oppositeAnchor-1)));
   if(oppositeAnchor<=1||adjusted>=oppositeAnchor){
    return {
     targetPrice:null,
     rawTargetPrice:rawTarget,
     ...stats,
     credibleCount:cleaned.credible.length,
     filteredOutliers,
     oppositeAnchor,
     guardrail:'cross-side-inversion',
     reasonZh:oppositeAnchor<=1
      ?`盘口异常：即时卖价仅 ${oppositeAnchor}P，无法设置更低买价，已跳过`
      :`盘口异常：即时卖价 ${oppositeAnchor}P 低于价格下限 ${bounds.floor}P，无法设置更低买价，已跳过`,
     reasonEn:oppositeAnchor<=1
      ?`Inverted book: credible sell is ${oppositeAnchor}p; cannot bid lower, skipped`
      :`Inverted book: credible sell is ${oppositeAnchor}p vs min bound ${bounds.floor}p; cannot bid lower, skipped`,
     detailZh:`对向锚点 ${oppositeAnchor}P`,
     detailEn:`Opposite anchor ${oppositeAnchor}p`,
    };
   }
   rawTarget=adjusted;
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
 const boundTagZh=bounds.customMin!==null&&unclampedTarget<bounds.floor
  ?` · 保底 ${bounds.floor}P`
  :bounds.customMax!==null&&unclampedTarget>bounds.ceiling
   ?` · 上限 ${bounds.ceiling}P`
   :'';
 const boundTagEn=bounds.customMin!==null&&unclampedTarget<bounds.floor
  ?` · Floor ${bounds.floor}p`
  :bounds.customMax!==null&&unclampedTarget>bounds.ceiling
   ?` · Cap ${bounds.ceiling}p`
   :'';
 const detailZh=`${refTagZh} ${stats.referencePrice}P（${cleaned.credible.length} 人${filteredTagZh}）${boundTagZh}`;
 const detailEn=`${refTagEn} ${stats.referencePrice}p (${cleaned.credible.length} traders${filteredTagEn})${boundTagEn}`;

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

/** Apply offset, floor, per-order price lock/bounds, and max-drop guardrails when pricing from scalar AlecaFrame cache. */
export function evaluateScalarReprice(
 order:BulkOrder,
 basePrice:number|null,
 strategy:MarketRepriceStrategy,
 orderRuleOrLabel?:OrderPriceRule|string|null,
 explicitOrderRule?:OrderPriceRule|null,
):RepriceEvaluation{
 const orderRule:OrderPriceRule|null=
  explicitOrderRule!==undefined
   ?explicitOrderRule
   :orderRuleOrLabel&&typeof orderRuleOrLabel==='object'
    ?orderRuleOrLabel
    :null;
 if(orderRule?.locked){
  return emptyEvaluation('price-locked','已启用价格锁，保持当前价格','Price locked; keeping current price');
 }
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
 const bounds=resolveOrderPriceBounds(order,strategy,orderRule);
 const unclampedTarget=Math.round(basePrice+offset);
 const rawTarget=Math.max(bounds.floor,Math.min(bounds.ceiling,unclampedTarget));
 const boundTagZh=bounds.customMin!==null&&unclampedTarget<bounds.floor
  ?` · 保底 ${bounds.floor}P`
  :bounds.customMax!==null&&unclampedTarget>bounds.ceiling
   ?` · 上限 ${bounds.ceiling}P`
   :'';
 const boundTagEn=bounds.customMin!==null&&unclampedTarget<bounds.floor
  ?` · Floor ${bounds.floor}p`
  :bounds.customMax!==null&&unclampedTarget>bounds.ceiling
   ?` · Cap ${bounds.ceiling}p`
   :'';
 const detailZh=`缓存基准 ${basePrice}P${boundTagZh}`;
 const detailEn=`Cached ref ${basePrice}p${boundTagEn}`;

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

export type SnapshotSampleEvidence={
 sellerId?:string;
 orderId?:string;
 unitPrice?:number;
 platinum?:number;
 perTrade?:number;
 quantity?:number;
 trades?:number;
 status?:string;
};

export type SnapshotRowQuote={
 slug:string;
 unitPrice?:number|null;
 priceFetchedAt?:string|null;
 sampleCount?:number|null;
 minimumSell?:number|null;
 maximumBuy?:number|null;
 samples?:readonly SnapshotSampleEvidence[]|null;
};

export type BookTopQuery={
 rank?:number;
 charges?:number;
 amberStars?:number;
 cyanStars?:number;
 subtype?:string;
};

export type LiveBookFetchSpec={
 slug:string;
 action:'book'|'book_top';
 query:BookTopQuery;
 cacheKey:string;
};

const SNAPSHOT_PREFILTER_MAX_AGE_MS=20*60*1000;

function isBaseUnrankedOrder(order:BulkOrder):boolean{
 if((order.rank??0)!==0)return false;
 if(order.subtype!=null&&order.subtype!=='')return false;
 if(order.charges!=null&&order.charges!==3)return false;
 if((order.amberStars??0)!==0||(order.cyanStars??0)!==0)return false;
 if(Math.max(1,order.perTrade??1)!==1)return false;
 return true;
}

export function buildBookTopQuery(order:BulkOrder):BookTopQuery{
 const q:BookTopQuery={};
 if(typeof order.rank==='number'&&Number.isSafeInteger(order.rank)&&order.rank>=0)q.rank=order.rank;
 if(typeof order.charges==='number'&&Number.isSafeInteger(order.charges)&&order.charges>=0)q.charges=order.charges;
 if(typeof order.amberStars==='number'&&Number.isSafeInteger(order.amberStars)&&order.amberStars>=0)q.amberStars=order.amberStars;
 if(typeof order.cyanStars==='number'&&Number.isSafeInteger(order.cyanStars)&&order.cyanStars>=0)q.cyanStars=order.cyanStars;
 if(typeof order.subtype==='string'&&order.subtype.trim())q.subtype=order.subtype.trim();
 return q;
}

export function bookTopCacheKey(slug:string,action:'book'|'book_top',query:BookTopQuery):string{
 if(action==='book')return slug;
 return `${slug}?${JSON.stringify([query.rank??null,query.subtype??'',query.charges??null,query.amberStars??null,query.cyanStars??null])}`;
}

function snapshotRowToSyntheticQuotes(order:BulkOrder,row:SnapshotRowQuote):BookQuote[]{
 const out:BookQuote[]=[];
 const samples=Array.isArray(row.samples)?row.samples:[];
 for(let i=0;i<samples.length;i++){
  const s=samples[i];
  if(!s||s.status!=='ingame')continue;
  const perTrade=typeof s.perTrade==='number'&&Number.isSafeInteger(s.perTrade)&&s.perTrade>=1?s.perTrade:1;
  const plat=typeof s.platinum==='number'&&Number.isFinite(s.platinum)?Math.round(s.platinum):typeof s.unitPrice==='number'&&Number.isFinite(s.unitPrice)?Math.round(s.unitPrice*perTrade):0;
  const qty=typeof s.quantity==='number'&&Number.isSafeInteger(s.quantity)&&s.quantity>=perTrade?s.quantity:perTrade;
  if(perTrade!==1||plat<=0)continue;
  out.push({
   id:typeof s.orderId==='string'&&s.orderId?s.orderId:`snap-s-${i}`,
   itemId:order.itemId,
   type:'sell',
   platinum:plat,
   quantity:qty,
   perTrade:1,
   visible:true,
   rank:order.rank??null,
   subtype:order.subtype??null,
   charges:order.charges??null,
   amberStars:order.amberStars??null,
   cyanStars:order.cyanStars??null,
   user:{
    id:typeof s.sellerId==='string'&&s.sellerId?s.sellerId:`snap-u-${i}`,
    status:'ingame',
   },
  });
 }
 if(typeof row.maximumBuy==='number'&&Number.isFinite(row.maximumBuy)&&row.maximumBuy>=1){
  const buyPlat=Math.round(row.maximumBuy);
  out.push(
   {id:'snap-b-0',itemId:order.itemId,type:'buy',platinum:buyPlat,quantity:1,visible:true,rank:order.rank??null,subtype:order.subtype??null,charges:order.charges??null,amberStars:order.amberStars??null,cyanStars:order.cyanStars??null,user:{id:'snap-buyer-0',status:'ingame'}},
   {id:'snap-b-1',itemId:order.itemId,type:'buy',platinum:buyPlat,quantity:1,visible:true,rank:order.rank??null,subtype:order.subtype??null,charges:order.charges??null,amberStars:order.amberStars??null,cyanStars:order.cyanStars??null,user:{id:'snap-buyer-1',status:'ingame'}},
  );
 }
 return out;
}

/**
 * Two-stage hybrid bulk planner:
 * 1. Evaluates base-variant sell orders against fresh synced snapshot evidence in 0ms;
 *    orders already at their optimal target price on a liquid (>=3 ingame traders) fresh snapshot skip live HTTP calls.
 * 2. Queues only candidate price-changes, non-base variants (max-rank mods, subtypes), buy orders, or thin/stale items
 *    for live WFM verification, choosing lightweight `/top` per single-variant slug or 1 `/book` per multi-variant slug.
 */
export function selectHybridLiveVerifyTargets(params:{
 orders:readonly BulkOrder[];
 slugForOrder:(order:BulkOrder)=>string|null;
 snapshotBySlug:ReadonlyMap<string,SnapshotRowQuote>;
 ownIds:ReadonlySet<string>;
 accountId:string;
 strategy:MarketRepriceStrategy;
 ruleForOrder?:(order:BulkOrder)=>OrderPriceRule|null;
 nowMs?:number;
}):{
 preEvaluated:Map<string,{evaluation:RepriceEvaluation;fetchedAt:string}>;
 fetchSpecs:LiveBookFetchSpec[];
 orderFetchKey:Map<string,string>;
}{
 const {orders,slugForOrder,snapshotBySlug,ownIds,accountId,strategy,ruleForOrder,nowMs=Date.now()}=params;
 const preEvaluated=new Map<string,{evaluation:RepriceEvaluation;fetchedAt:string}>();
 const pendingBySlug=new Map<string,{queries:Map<string,BookTopQuery>;orders:BulkOrder[]}>();

 for(const order of orders){
  const rule=ruleForOrder?.(order)??null;
  if(rule?.locked){
   preEvaluated.set(order.id,{
    evaluation:evaluateBulkReprice(order,[],ownIds,accountId,strategy,rule),
    fetchedAt:'',
   });
   continue;
  }
  const slug=slugForOrder(order);
  if(!slug)continue;
  if(order.type==='sell'&&isBaseUnrankedOrder(order)){
   const snap=snapshotBySlug.get(slug);
   const fetchedMs=snap?.priceFetchedAt?Date.parse(snap.priceFetchedAt):NaN;
   const ageMs=nowMs-fetchedMs;
   if(snap&&Number.isFinite(ageMs)&&ageMs>=0&&ageMs<=SNAPSHOT_PREFILTER_MAX_AGE_MS){
    const synthetic=snapshotRowToSyntheticQuotes(order,snap);
    const ingameSellers=synthetic.filter(q=>q.type==='sell').length;
    if(ingameSellers>=3){
     const ev=evaluateBulkReprice(order,synthetic,ownIds,accountId,strategy,rule);
     if(ev.guardrail===null&&ev.targetPrice===order.platinum){
      preEvaluated.set(order.id,{evaluation:ev,fetchedAt:snap.priceFetchedAt!});
      continue;
     }
    }
   }
  }
  let group=pendingBySlug.get(slug);
  if(!group){
   group={queries:new Map(),orders:[]};
   pendingBySlug.set(slug,group);
  }
  const q=buildBookTopQuery(order);
  const qSig=JSON.stringify([q.rank??null,q.subtype??'',q.charges??null,q.amberStars??null,q.cyanStars??null]);
  group.queries.set(qSig,q);
  group.orders.push(order);
 }

 const fetchSpecs:LiveBookFetchSpec[]=[];
 const orderFetchKey=new Map<string,string>();
 for(const [slug,group] of pendingBySlug){
  const singleVariant=group.queries.size===1&&group.orders.every(o=>Math.max(1,o.perTrade??1)===1);
  if(singleVariant){
   const query=[...group.queries.values()][0];
   const cacheKey=bookTopCacheKey(slug,'book_top',query);
   fetchSpecs.push({slug,action:'book_top',query,cacheKey});
   for(const o of group.orders)orderFetchKey.set(o.id,cacheKey);
  }else{
   fetchSpecs.push({slug,action:'book',query:{},cacheKey:slug});
   for(const o of group.orders)orderFetchKey.set(o.id,slug);
  }
 }

 return {preEvaluated,fetchSpecs,orderFetchKey};
}
