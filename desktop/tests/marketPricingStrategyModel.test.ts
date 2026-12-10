import test from 'node:test';
import assert from 'node:assert/strict';
import {
 DEFAULT_MARKET_REPRICE_STRATEGY,
 evaluateBulkReprice,
 evaluateScalarReprice,
 formatRepriceStrategySummary,
 parseMarketRepriceStrategy,
 selectHybridLiveVerifyTargets,
 type MarketRepriceStrategy,
 type SnapshotRowQuote,
} from '../src/marketPricingStrategyModel.ts';
import {parseMarketPreferences} from '../src/marketPreferencesModel.ts';
import type {BulkOrder,BulkQuote} from '../src/marketBulkModel.ts';

type ExtendedQuote=BulkQuote&{user?:{id?:string;status?:string;locale?:string;reputation?:number}};

const baseSell=(overrides:Partial<BulkOrder>={}):BulkOrder=>({
 id:'my-order',
 itemId:'item-1',
 type:'sell',
 platinum:50,
 quantity:2,
 visible:true,
 rank:0,
 ...overrides,
});

const quote=(
 id:string,
 platinum:number,
 extra:Partial<ExtendedQuote>={},
):ExtendedQuote=>({
 id,
 itemId:'item-1',
 type:'sell',
 platinum,
 quantity:2,
 visible:true,
 rank:0,
 user:{id:`u-${id}`,status:'ingame',locale:'en',reputation:12},
 ...extra,
});

const strategy=(overrides:Partial<MarketRepriceStrategy>={}):MarketRepriceStrategy=>({
 ...DEFAULT_MARKET_REPRICE_STRATEGY,
 ...overrides,
});

test('reprice strategy defaults safely and clamps corrupted inputs',()=>{
 const prefs=parseMarketPreferences(null);
 assert.equal(prefs.reprice.autoRepriceOnStartup,false);
 assert.equal(prefs.reprice.antiSpoofProtection,true);
 assert.equal(prefs.reprice.sideScope,'sell');
 assert.equal(prefs.reprice.reference,'top5-average');
 assert.equal(prefs.reprice.offsetPlatinum,-1);
 assert.equal(prefs.reprice.maxDropPercent,25);
 assert.equal(prefs.reprice.minPlatinumFloor,1);
 assert.equal(prefs.reprice.skipHiddenOrders,true);

 const parsed=parseMarketRepriceStrategy({
  autoRepriceOnStartup:true,
  sideScope:'all',
  reference:'top5-median',
  offsetPlatinum:-999,
  maxDropPercent:200,
  minPlatinumFloor:-5,
  antiSpoofProtection:false,
 });
 assert.equal(parsed.autoRepriceOnStartup,true);
 assert.equal(parsed.sideScope,'all');
 assert.equal(parsed.reference,'top5-median');
 assert.equal(parsed.offsetPlatinum,-50);
 assert.equal(parsed.maxDropPercent,90);
 assert.equal(parsed.minPlatinumFloor,1);
 assert.equal(parsed.antiSpoofProtection,false);
 assert.match(formatRepriceStrategySummary(parsed,false),/前5中位价/);
});

test('rejects coordinated multi-account lowball bait and negative-reputation spoofers',()=>{
 const order=baseSell({platinum:52});
 const book:ExtendedQuote[]=[
  quote('neg',10,{user:{id:'u-neg',status:'ingame',reputation:-2}}),
  quote('bait1',15,{quantity:1}),
  quote('bait2',16,{quantity:1}),
  quote('s1',45),
  quote('s2',46),
  quote('s3',48),
  quote('s4',50),
  quote('s5',52),
  quote('crazy-high',999),
 ];

 const lowestMinus1=evaluateBulkReprice(order,book,new Set(['my-order']),'me',strategy({
  reference:'lowest-credible',
  offsetPlatinum:-1,
 }));
 assert.equal(lowestMinus1.guardrail,null);
 assert.equal(lowestMinus1.lowestCredible,45);
 assert.equal(lowestMinus1.targetPrice,44);
 assert.equal(lowestMinus1.filteredOutliers,3);

 const avgMatch=evaluateBulkReprice(order,book,new Set(['my-order']),'me',strategy({
  reference:'top5-average',
  offsetPlatinum:0,
 }));
 assert.equal(avgMatch.referencePrice,48);
 assert.equal(avgMatch.targetPrice,48);

 const medianMatch=evaluateBulkReprice(order,book,new Set(['my-order']),'me',strategy({
  reference:'top5-median',
  offsetPlatinum:0,
 }));
 assert.equal(medianMatch.referencePrice,48);
 assert.equal(medianMatch.targetPrice,48);
});

test('filters cross-side inverted sell bait below credible instant buy orders',()=>{
 const order=baseSell({platinum:50});
 const book:ExtendedQuote[]=[
  // Credible buyers willing to pay 38-36p right now
  quote('b1',38,{type:'buy'}),
  quote('b2',37,{type:'buy'}),
  quote('b3',36,{type:'buy'}),
  // Fake sell orders below instant-buy price
  quote('fake1',30),
  quote('fake2',35),
  // Real sellers
  quote('s1',45),
  quote('s2',46),
  quote('s3',48),
 ];

 const res=evaluateBulkReprice(order,book,new Set(['my-order']),'me',strategy({
  reference:'lowest-credible',
  offsetPlatinum:-1,
 }));
 assert.equal(res.guardrail,null);
 assert.equal(res.oppositeAnchor,38);
 assert.equal(res.lowestCredible,45);
 assert.equal(res.targetPrice,44);
 assert.equal(res.filteredOutliers,2);
});

test('protects buy orders from fake highball bait and mirrors offset direction',()=>{
 const buyOrder=baseSell({type:'buy',platinum:28});
 const book:ExtendedQuote[]=[
  quote('fake-buy',500,{type:'buy'}),
  quote('b1',32,{type:'buy'}),
  quote('b2',30,{type:'buy'}),
  quote('b3',29,{type:'buy'}),
  quote('b4',28,{type:'buy'}),
  quote('s1',40,{type:'sell'}),
  quote('s2',42,{type:'sell'}),
 ];

 const res=evaluateBulkReprice(buyOrder,book,new Set(['my-order']),'me',strategy({
  sideScope:'all',
  reference:'lowest-credible',
  offsetPlatinum:-1,
  mirrorBuyOffset:true,
 }));
 assert.equal(res.guardrail,null);
 assert.equal(res.lowestCredible,32);
 // Sell -1p mirrored to Buy +1p -> 33p (and below credible sell anchor 40p)
 assert.equal(res.targetPrice,33);
 assert.equal(res.filteredOutliers,1);
});

test('does not false-positive filter genuine cheap Prime junk items',()=>{
 const cheapOrder=baseSell({platinum:4});
 const book:ExtendedQuote[]=[
  quote('s1',2),
  quote('s2',2),
  quote('s3',3),
  quote('s4',3),
  quote('s5',4),
 ];
 const res=evaluateBulkReprice(cheapOrder,book,new Set(['my-order']),'me',strategy({
  reference:'lowest-credible',
  offsetPlatinum:0,
  maxDropPercent:25,
 }));
 assert.equal(res.guardrail,null);
 assert.equal(res.filteredOutliers,0);
 assert.equal(res.targetPrice,2);
});

test('enforces thin-market guard, max-drop safety valve, floor, hidden skip, and side scope',()=>{
 // Thin market: lone seller way below current price
 const thin=evaluateBulkReprice(
  baseSell({platinum:150}),
  [quote('lone',80)],
  new Set(['my-order']),
  'me',
  strategy({reference:'lowest-credible',offsetPlatinum:0}),
 );
 assert.equal(thin.guardrail,'thin-market');
 assert.equal(thin.targetPrice,null);
 assert.equal(thin.rawTargetPrice,80);

 // Max drop safety valve (100p -> 50p is 50% > 25%)
 const drop=evaluateBulkReprice(
  baseSell({platinum:100}),
  [quote('s1',50),quote('s2',52),quote('s3',55)],
  new Set(['my-order']),
  'me',
  strategy({reference:'lowest-credible',offsetPlatinum:0,maxDropPercent:25}),
 );
 assert.equal(drop.guardrail,'max-drop-exceeded');
 assert.equal(drop.targetPrice,null);
 assert.equal(drop.rawTargetPrice,50);

 // Floor clamp
 const floored=evaluateBulkReprice(
  baseSell({platinum:6}),
  [quote('s1',3),quote('s2',3),quote('s3',4)],
  new Set(['my-order']),
  'me',
  strategy({reference:'lowest-credible',offsetPlatinum:-1,minPlatinumFloor:5,maxDropPercent:0}),
 );
 assert.equal(floored.guardrail,null);
 assert.equal(floored.targetPrice,5);

 // Hidden order skip
 const hidden=evaluateBulkReprice(
  baseSell({visible:false}),
  [quote('s1',40),quote('s2',42)],
  new Set(['my-order']),
  'me',
  strategy({skipHiddenOrders:true}),
 );
 assert.equal(hidden.guardrail,'hidden-skipped');
 assert.equal(hidden.targetPrice,null);

 // Side scope exclusion
 const buySkipped=evaluateBulkReprice(
  baseSell({type:'buy'}),
  [quote('b1',40,{type:'buy'})],
  new Set(['my-order']),
  'me',
  strategy({sideScope:'sell'}),
 );
 assert.equal(buySkipped.guardrail,'side-excluded');
 assert.equal(buySkipped.targetPrice,null);
});

test('scalar Aleca cache evaluation applies offset, floor, and max-drop guardrail',()=>{
 const ok=evaluateScalarReprice(baseSell({platinum:40}),36,strategy({offsetPlatinum:-1,maxDropPercent:25}));
 assert.equal(ok.guardrail,null);
 assert.equal(ok.targetPrice,35);

 const guarded=evaluateScalarReprice(baseSell({platinum:100}),40,strategy({offsetPlatinum:-1,maxDropPercent:25}));
 assert.equal(guarded.guardrail,'max-drop-exceeded');
 assert.equal(guarded.targetPrice,null);
 assert.equal(guarded.rawTargetPrice,39);
});

test('high-value tight-cluster isolated bait is stripped while real supply walls stand',()=>{
 const order=baseSell({platinum:220});
 const baitBook:ExtendedQuote[]=[
  quote('single-bait',175,{quantity:1}),
  quote('s1',215,{quantity:2}),
  quote('s2',220,{quantity:3}),
  quote('s3',224,{quantity:1}),
 ];
 const res=evaluateBulkReprice(order,baitBook,new Set(['my-order']),'me',strategy({
  reference:'lowest-credible',
  offsetPlatinum:-1,
 }));
 assert.equal(res.guardrail,null);
 assert.equal(res.lowestCredible,215);
 assert.equal(res.targetPrice,214);
 assert.equal(res.filteredOutliers,1);

 // Genuine 4-unit supply wall at 175p is respected as real supply, not single-unit bait
 const wallBook:ExtendedQuote[]=[
  quote('real-wall',175,{quantity:4}),
  quote('s1',215,{quantity:2}),
  quote('s2',220,{quantity:3}),
 ];
 const wallRes=evaluateBulkReprice(order,wallBook,new Set(['my-order']),'me',strategy({
  reference:'lowest-credible',
  offsetPlatinum:0,
  maxDropPercent:0,
 }));
 assert.equal(wallRes.lowestCredible,175);
 assert.equal(wallRes.targetPrice,175);
});

test('hybrid planner skips live HTTP for already-optimal liquid snapshot orders and uses book_top for single variants',()=>{
 const nowMs=Date.parse('2026-12-10T10:00:00Z');
 const freshIso='2026-12-10T09:55:00Z';
 const snapshots=new Map<string,SnapshotRowQuote>([
  ['optimal_set',{
   slug:'optimal_set',
   unitPrice:50,
   priceFetchedAt:freshIso,
   maximumBuy:42,
   samples:[
    {sellerId:'s1',platinum:50,unitPrice:50,perTrade:1,quantity:2,trades:2,status:'ingame'},
    {sellerId:'s2',platinum:50,unitPrice:50,perTrade:1,quantity:1,trades:1,status:'ingame'},
    {sellerId:'s3',platinum:52,unitPrice:52,perTrade:1,quantity:1,trades:1,status:'ingame'},
   ],
  }],
  ['stale_change_part',{
   slug:'stale_change_part',
   unitPrice:30,
   priceFetchedAt:freshIso,
   samples:[
    {sellerId:'s1',platinum:30,unitPrice:30,perTrade:1,quantity:2,trades:2,status:'ingame'},
    {sellerId:'s2',platinum:31,unitPrice:31,perTrade:1,quantity:1,trades:1,status:'ingame'},
    {sellerId:'s3',platinum:32,unitPrice:32,perTrade:1,quantity:1,trades:1,status:'ingame'},
   ],
  }],
 ]);

 const orders:BulkOrder[]=[
  baseSell({id:'o-optimal',itemId:'id-opt',platinum:50,rank:0}),
  baseSell({id:'o-needs-reprice',itemId:'id-chg',platinum:40,rank:0}),
  baseSell({id:'o-max-mod',itemId:'id-flow',platinum:120,rank:10}),
  baseSell({id:'o-multi-0',itemId:'id-vital',platinum:5,rank:0}),
  baseSell({id:'o-multi-10',itemId:'id-vital',platinum:80,rank:10}),
 ];
 const slugMap:Record<string,string>={
  'id-opt':'optimal_set',
  'id-chg':'stale_change_part',
  'id-flow':'primed_flow',
  'id-vital':'vitality',
 };

 const plan=selectHybridLiveVerifyTargets({
  orders,
  slugForOrder:o=>slugMap[o.itemId]??null,
  snapshotBySlug:snapshots,
  ownIds:new Set(orders.map(o=>o.id)),
  accountId:'me',
  strategy:strategy({reference:'lowest-credible',offsetPlatinum:0}),
  nowMs,
 });

 assert.equal(plan.preEvaluated.has('o-optimal'),true);
 assert.equal(plan.preEvaluated.get('o-optimal')?.evaluation.targetPrice,50);
 assert.equal(plan.fetchSpecs.some(s=>s.slug==='optimal_set'),false);

 const chgSpec=plan.fetchSpecs.find(s=>s.slug==='stale_change_part');
 assert.equal(chgSpec?.action,'book_top');

 const flowSpec=plan.fetchSpecs.find(s=>s.slug==='primed_flow');
 assert.equal(flowSpec?.action,'book_top');
 assert.equal(flowSpec?.query.rank,10);

 const vitalSpec=plan.fetchSpecs.find(s=>s.slug==='vitality');
 assert.equal(vitalSpec?.action,'book');
});
