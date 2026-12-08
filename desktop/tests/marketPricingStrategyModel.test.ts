import test from 'node:test';
import assert from 'node:assert/strict';
import {
 DEFAULT_MARKET_REPRICE_STRATEGY,
 evaluateBulkReprice,
 evaluateScalarReprice,
 formatRepriceStrategySummary,
 parseMarketRepriceStrategy,
 type MarketRepriceStrategy,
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
