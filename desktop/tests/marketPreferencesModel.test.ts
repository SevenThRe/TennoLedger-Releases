import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMarketPreferences,restoreMarketAuto,marketAutoKey,readMarketBook,saveMarketBook} from '../src/marketPreferencesModel.ts';
import {matchingBulkPrice} from '../src/marketBulkModel.ts';
import {marketTradeQuotes,marketRankTradeQuotes,marketSuggestedPrice} from '../src/marketModel.ts';
test('absent and damaged prefs never enable Auto restore or suppress first memory question',()=>{for(const raw of [null,'broken','[]','null','{"autoKeepEnabled":"true","skipWarningAutoKeep":"true"}']){const p=parseMarketPreferences(raw);assert.equal(p.autoKeepEnabled,false);assert.equal(p.skipWarningAutoKeep,false);assert.equal(p.marketInGameOnly,true);assert.equal(p.bulkOrderPriceSource,'aleca-public');}assert.equal(restoreMarketAuto(parseMarketPreferences(null),'true'),false);assert.equal(restoreMarketAuto({...parseMarketPreferences(null),autoKeepEnabled:true},'true'),true);assert.notEqual(marketAutoKey('a','pc'),marketAutoKey('a','xbox'));assert.notEqual(marketAutoKey('a','pc'),marketAutoKey('b','pc'));});
test('complete local books are public platform/slug scoped, bounded by freshness and tolerate broken storage',()=>{const values=new Map<string,string>(),store={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}},now=Date.parse('2026-10-25T00:00:00Z');saveMarketBook(store,'part','pc',[{rank:3,platinum:10}],new Date(now).toISOString());assert.deepEqual(readMarketBook(store,'part','pc',now)?.rows,[{rank:3,platinum:10}]);assert.equal(readMarketBook(store,'part','xbox',now),null);assert.equal(readMarketBook(store,'part','pc',now+900000),null);assert.equal(readMarketBook({getItem:()=>'{broken'},'x','pc'),null);assert.equal(readMarketBook({getItem:()=>{throw Error('unavailable');}},'x','pc'),null);});
test('right-side in-game preference expands online/offline only when explicitly disabled without relaxing variants',()=>{const rows=['ingame','online','offline'].map((status,n)=>({id:status,type:'sell',rank:2,visible:true,quantity:1,platinum:30-n,user:{status,locale:'en'}}));assert.deepEqual(marketTradeQuotes(rows,{rank:2}).map(r=>r.id),['ingame']);assert.deepEqual(marketTradeQuotes(rows,{rank:2},false).map(r=>r.id),['offline','online','ingame']);assert.equal(marketRankTradeQuotes(rows,2,false).length,3);assert.equal(marketRankTradeQuotes(rows,3,false).length,0);assert.equal(marketSuggestedPrice(rows,{rank:2}),30);assert.equal(marketSuggestedPrice(rows,{rank:2},false),28);});

test('cached batch books retain exact rank, side, own-account exclusion and cross-locale lowball protection',()=>{const now=Date.parse('2026-10-25T00:00:00Z'),map=new Map<string,string>(),store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}},order={id:'mine',itemId:'item',type:'sell' as const,quantity:2,platinum:80,rank:3},quotes=[{...order,id:'rank0',rank:0,platinum:1,user:{id:'other0',status:'ingame',locale:'en'}},{...order,id:'bait',platinum:2,quantity:1,user:{id:'bait',status:'ingame',locale:'zh'}},{...order,id:'mine',platinum:3,user:{id:'me',status:'ingame',locale:'en'}},{...order,id:'match1',platinum:40,quantity:3,user:{id:'other1',status:'ingame',locale:'en'}},{...order,id:'match2',platinum:42,quantity:2,user:{id:'other2',status:'ingame',locale:'zh'}}];saveMarketBook(store,'slug','pc',quotes,new Date(now).toISOString());const book=readMarketBook<typeof quotes[number]>(store,'slug','pc',now);assert.equal(matchingBulkPrice(order,book!.rows,new Set(['mine']),'me'),40);});

test('fresh price source follows original Aleca default while preserving explicit existing selections',()=>{assert.equal(parseMarketPreferences(null).bulkOrderPriceSource,'aleca-public');for(const source of ['snapshot-hybrid','live','local-cache','aleca-public'])assert.equal(parseMarketPreferences(JSON.stringify({bulkOrderPriceSource:source})).bulkOrderPriceSource,source);});

test('original automatic completed-trade countdown defaults on but preserves an explicit user opt-out',()=>{
 const defaults=parseMarketPreferences(null);
 assert.equal(defaults.autoCompleteTrades,true);
 assert.equal(defaults.autoPositiveReviewOnPurchase,true);
 assert.equal(defaults.autoTradeDelaySeconds,3);
 assert.equal(parseMarketPreferences('{"autoCompleteTrades":false,"autoPositiveReviewOnPurchase":false,"autoTradeDelaySeconds":5}').autoCompleteTrades,false);
 assert.equal(parseMarketPreferences('{"autoPositiveReviewOnPurchase":false}').autoPositiveReviewOnPurchase,false);
 assert.equal(parseMarketPreferences('{"autoTradeDelaySeconds":5}').autoTradeDelaySeconds,5);
 assert.equal(parseMarketPreferences('{"autoTradeDelaySeconds":0}').autoTradeDelaySeconds,1);
 assert.equal(parseMarketPreferences('{"autoTradeDelaySeconds":99}').autoTradeDelaySeconds,10);
 assert.equal(parseMarketPreferences('{"autoTradeDelaySeconds":"bad"}').autoTradeDelaySeconds,3);
});
