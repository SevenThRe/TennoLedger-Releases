import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allocateListings,buildListingInventoryGuard,defaultListingOptions,listingPrice,listingParts,listingOrdersFingerprint,matchesListingInventoryGuard,InventoryListingRunner,type ListingCandidate,type ListingRow} from '../src/inventoryListingModel.ts';
const now=1000000,options={...defaultListingOptions,keepNear:0,maxQuantity:9998},quote={at:now,prices:[9,10,11]};
const part=(id:string):ListingCandidate=>({id,itemId:'wm-'+id,slug:id,name:id,kind:'part',parts:[{id,quantity:1}],favorite:false,reserveSet:false});
const set:ListingCandidate={id:'set',itemId:'wm-set',slug:'set',name:'Set',kind:'set',parts:[{id:'a',quantity:2},{id:'b',quantity:1}],favorite:false,reserveSet:true};
const candidates=[part('a'),part('b'),set],quotes={'wm-a':quote,'wm-b':quote,'wm-set':quote};
const build=(stock:Record<string,number|null>,reserved={a:0,b:0},listed={a:0,b:0},o=options)=>allocateListings(candidates,stock,reserved,listed,quotes,o,now);
test('sets consume the same stock as parts and repeated parts combine',()=>{
 assert.deepEqual(listingParts([{id:'a',quantity:1},{id:'a',quantity:1}]),[{id:'a',quantity:2}]);
 const p=build({a:5,b:2});assert.equal(p.rows.find(r=>r.candidate.id==='set')?.quantity,2);assert.equal(p.rows.find(r=>r.candidate.id==='a')?.quantity,1);assert.equal(p.rows.find(r=>r.candidate.id==='b')?.quantity,0);
});
test('existing set and part orders subtract before new allocations',()=>{const p=build({a:9,b:4},{a:1,b:1},{a:4,b:2});assert.equal(p.rows.find(r=>r.candidate.id==='set')?.quantity,1);assert.equal(p.rows.find(r=>r.candidate.id==='a')?.quantity,2);});
test('unknown stock/reservations cannot create orders',()=>{assert.equal(build({a:null,b:2}).rows.find(r=>r.candidate.id==='set')?.quantity,0);const p=allocateListings([part('a')],{a:8},{a:null},{},quotes,options,now);assert.equal(p.rows[0].quantity,0);});
test('near-complete reserve counts missing types but keeps actual required quantities',()=>{const p=build({a:1,b:8},{a:0,b:0},{a:0,b:0},{...options,keepNear:1});assert.equal(p.keep.a,1);assert.equal(p.keep.b,1);assert.equal(p.rows.find(r=>r.candidate.id==='b')?.quantity,7);});
test('favorites protect ingredients even when their set is not selected',()=>{const p=allocateListings([{...set,favorite:true},part('a')],{a:5,b:2},{a:0,b:0},{},quotes,options,now,new Set(['a']));assert.equal(p.rows.find(r=>r.candidate.id==='a')?.quantity,0);});
test('unselected sets leave sale stock available to parts',()=>{const p=allocateListings(candidates,{a:5,b:2},{a:0,b:0},{},quotes,options,now,new Set(['a']));assert.equal(p.rows.find(r=>r.candidate.id==='a')?.quantity,5);});
test('stale, future, absent and malformed quotes cannot yield prices',()=>{for(const q of [undefined,{at:now-120001,prices:[10]},{at:now+6000,prices:[10]},{at:now,prices:[NaN,0,-1,900000]}])assert.equal(listingPrice(q,options,now).price,null);});
test('median offset uses one integer final price, warnings are explicit',()=>{assert.equal(listingPrice(quote,options,now).price,9);assert.equal(listingPrice(quote,{...options,percent:true,offset:-15},now).price,9);assert.ok(listingPrice({at:now,prices:[10]},options,now).warnings.length);assert.ok(listingPrice(quote,{...options,offset:100},now).warnings.length);});
test('manual overrides cannot oversell or bypass missing quotes',()=>{const p=allocateListings([part('a')],{a:2},{a:0},{},quotes,options,now,undefined,{a:{quantity:3,price:10}});assert.equal(p.rows[0].quantity,0);assert.equal(allocateListings([part('a')],{a:2},{a:0},{},{},options,now,undefined,{a:{quantity:1,price:10}}).rows[0].quantity,0);});
test('limits and conflicting identities fail closed',()=>{assert.throws(()=>allocateListings([part('a'),part('a')],{a:2},{a:0},{},quotes,options,now));assert.throws(()=>build({a:2,b:2},{a:0,b:0},{a:0,b:0},{...options,maxOrders:NaN}));assert.equal(build({a:9,b:2},{a:0,b:0},{a:0,b:0},{...options,maxOrders:1}).rows.filter(r=>r.quantity>0).length,1);});
test('inventory conservation across 800 deterministic combinations',()=>{for(let n=0;n<800;n++){const stock={a:n%31,b:(n*7)%23},reserved={a:n%3,b:n%2},listed={a:n%5,b:n%4};const p=build(stock,reserved,listed,{...options,preferSets:n%2===0});for(const id of ['a','b'] as const){const consumed=p.rows.reduce((sum,r)=>sum+r.quantity*(r.parts.find(p=>p.id===id)?.quantity??0),0);assert.ok(consumed<=Math.max(0,stock[id]-reserved[id]-listed[id]));assert.ok(consumed>=0);}}});
test('order fingerprints ignore response order and catch hidden quantity/price/variant changes',()=>{const a={id:'1',itemId:'a',type:'sell',quantity:1,platinum:5},b={...a,id:'2'};assert.equal(listingOrdersFingerprint([a,b]),listingOrdersFingerprint([b,a]));for(const change of [{quantity:2},{platinum:6},{visible:false},{rank:0}])assert.notEqual(listingOrdersFingerprint([a]),listingOrdersFingerprint([{...a,...change}]));assert.throws(()=>listingOrdersFingerprint([a,a]));});
const rows=()=>build({a:5,b:2}).rows.filter(r=>r.quantity>0);
test('runner journals before mutation and rejects repeated execution',async()=>{const events:string[]=[],runner=new InventoryListingRunner();const io={validate:async()=>{events.push('validate');},write:async(r:ListingRow)=>{events.push('write');return {id:r.candidate.id};},journal:(r:ListingRow|null)=>{events.push(r?'journal':'clear');},reconcile:async()=>null,publish:()=>{},wait:async()=>{}};const r=await runner.run(rows(),io);assert.ok(r.every(r=>r.state==='success'));assert.deepEqual(events.slice(0,4),['validate','journal','write','clear']);await assert.rejects(runner.run(rows(),io));});
test('uncertain write stops the batch and is never retried or cleared',async()=>{let writes=0,clears=0,reconciles=0;const r=await new InventoryListingRunner().run(rows(),{validate:async()=>{},write:async()=>{writes++;throw Error('timeout');},journal:r=>{if(!r)clears++;},reconcile:async()=>{reconciles++;return null;},publish:()=>{},wait:async()=>{}});assert.equal(writes,1);assert.equal(clears,0);assert.equal(reconciles,1);assert.equal(r[0].state,'uncertain');assert.equal(r[1].state,'cancelled');});
test('failed persistence or changed preflight sends zero writes',async()=>{for(const failure of ['journal','validate']){let writes=0;await new InventoryListingRunner().run(rows(),{validate:async()=>{if(failure==='validate')throw Error('changed');},write:async()=>{writes++;return {id:'x'};},journal:()=>{if(failure==='journal')throw Error('quota');},reconcile:async()=>null,publish:()=>{},wait:async()=>{}});assert.equal(writes,0);}});
test('cancel during preflight does not transmit',async()=>{const runner=new InventoryListingRunner();let writes=0;await runner.run(rows(),{validate:async()=>{runner.cancel();},write:async()=>{writes++;return {id:'x'};},journal:()=>{},reconcile:async()=>null,publish:()=>{},wait:async()=>{}});assert.equal(writes,0);});

test('existing order quantity cap limits additions before confirmation',()=>{
 const c={...part('a'),maxAdditional:2};const p=allocateListings([c],{a:100},{a:0},{},quotes,options,now);assert.equal(p.rows[0].quantity,2);
 const edited=allocateListings([c],{a:100},{a:0},{},quotes,options,now,undefined,{a:{quantity:3,price:10}});assert.equal(edited.rows[0].quantity,0);
});

test('depth-aware listing price respects supply walls while rejecting lowball bait and upper bots',()=>{
 // Exact Shade Prime Carapace scenario: 30p x12 wall ahead of 35/35/40/45.
 const wall={at:now,prices:[30,35,35,40,45],offers:[{price:30,quantity:12},{price:35,quantity:6},{price:35,quantity:3},{price:40,quantity:3},{price:45,quantity:1}]};
 assert.equal(listingPrice(wall,{...options,offset:0},now).reference,30);
 assert.equal(listingPrice(wall,{...options,offset:-1},now).price,29);

 // Single 1-unit flash undercut at 28p ahead of 35p stays anchored at 35p.
 const flash={at:now,prices:[28,35,35,40,45],offers:[{price:28,quantity:1},{price:35,quantity:6},{price:35,quantity:3},{price:40,quantity:3},{price:45,quantity:1}]};
 assert.equal(listingPrice(flash,{...options,offset:0},now).reference,35);

 // Huge-quantity single-seller lowball bait (1p x999) is ignored even in lowest mode.
 const bait={at:now,prices:[1,35,35,40,45],offers:[{price:1,quantity:999},{price:35,quantity:6},{price:35,quantity:3},{price:40,quantity:3},{price:45,quantity:1}]};
 assert.equal(listingPrice(bait,{...options,offset:0},now).reference,35);
 assert.equal(listingPrice(bait,{...options,mode:'lowest',offset:0},now).price,35);

 // Upper-tail overpriced bots [4, 5, 29, 30] are trimmed to [4, 5].
 const bots={at:now,prices:[4,5,29,30],offers:[{price:4,quantity:1},{price:5,quantity:1},{price:29,quantity:10},{price:30,quantity:10}]};
 assert.equal(listingPrice(bots,{...options,offset:0},now).reference,4.5);

 // Online fallback quotes still produce a price with a clear warning.
 const onlineFallback=listingPrice({at:now,prices:[18,20,22],offers:[{price:18,quantity:1},{price:20,quantity:1},{price:22,quantity:1}],fallbackOnline:true},{...options,offset:0},now);
 assert.equal(onlineFallback.price,20);
 assert.ok(onlineFallback.warnings.some(w=>w.includes('在线卖家')));
});

test('allocateListings prioritizes higher-value candidates under maxOrders and targeted inventory guard tolerates unrelated syncs',()=>{
 const highValueQuotes={
  'wm-a':{at:now,prices:[5,6,7]},
  'wm-b':{at:now,prices:[45,50,55]},
  'wm-set':{at:now,prices:[20,22,25]},
 };
 const plan=allocateListings([part('a'),part('b')],{a:2,b:2},{a:0,b:0},{},highValueQuotes,{...options,maxOrders:1},now);
 assert.equal(plan.rows.find(r=>r.candidate.id==='b')?.quantity,2);
 assert.equal(plan.rows.find(r=>r.candidate.id==='a')?.quantity,0);

 const activeRows=plan.rows.filter(r=>r.quantity>0);
 const guard=buildListingInventoryGuard({accountScope:'acc-1',counts:{a:2,b:2,credits:100},pendingRecipes:{},favorites:[]},activeRows,{b:'parent-b'},true);
 assert.equal(matchesListingInventoryGuard({complete:true,accountScope:'acc-1',counts:{a:0,b:3,credits:999},pendingRecipes:{other:1},favorites:['other']},guard),true);
 assert.equal(matchesListingInventoryGuard({complete:true,accountScope:'acc-1',counts:{b:1},pendingRecipes:{},favorites:[]},guard),false);
 assert.equal(matchesListingInventoryGuard({complete:true,accountScope:'acc-1',counts:{b:2},pendingRecipes:{b:1},favorites:[]},guard),false);
 assert.equal(matchesListingInventoryGuard({complete:true,accountScope:'acc-1',counts:{b:2},pendingRecipes:{},favorites:['parent-b']},guard),false);
});

import {readFileSync} from 'node:fs';
import {craftingNames,qualifyPartWithParent} from '../src/itemNames.ts';

test('qualifyPartWithParent never returns blank names and qualifies bare parts like Handle/Blueprint',()=>{
 const items=new Map([
  ['/Lotus/Weapons/SilvaAegisPrime',{id:'/Lotus/Weapons/SilvaAegisPrime',name:'Silva & Aegis Prime',zh:'席瓦 & 神盾 Prime'}],
  ['/Lotus/Parts/SilvaHandle',{id:'/Lotus/Parts/SilvaHandle',name:'Hilt',zh:'握柄'}],
  ['/Lotus/Powersuits/FrostPrime',{id:'/Lotus/Powersuits/FrostPrime',name:'Frost Prime',zh:'Frost Prime'}],
  ['/Lotus/Parts/FrostBp',{id:'/Lotus/Parts/FrostBp',name:'Blueprint',zh:''}],
  ['/Lotus/Powersuits/CitrinePrime',{id:'/Lotus/Powersuits/CitrinePrime',name:'Citrine Prime',zh:'Citrine Prime'}],
  ['/Lotus/Parts/CitrineChassis',{id:'/Lotus/Parts/CitrineChassis',name:'Citrine Prime Chassis Blueprint',zh:'Citrine Prime 机体 蓝图'}],
 ]);
 const describeZh=craftingNames(items,false);
 const describeEn=craftingNames(items,true);

 assert.equal(
  qualifyPartWithParent('/Lotus/Parts/SilvaHandle',items.get('/Lotus/Parts/SilvaHandle'),items.get('/Lotus/Weapons/SilvaAegisPrime'),describeZh,undefined,false),
  '席瓦 & 神盾 Prime 握柄',
 );
 assert.equal(
  qualifyPartWithParent('/Lotus/Parts/FrostBp',items.get('/Lotus/Parts/FrostBp'),items.get('/Lotus/Powersuits/FrostPrime'),describeZh,undefined,false),
  'Frost Prime 蓝图',
 );
 assert.equal(
  qualifyPartWithParent('/Lotus/Parts/FrostBp',items.get('/Lotus/Parts/FrostBp'),items.get('/Lotus/Powersuits/FrostPrime'),describeEn,undefined,true),
  'Frost Prime Blueprint',
 );
 assert.equal(
  qualifyPartWithParent('/Lotus/Parts/CitrineChassis',items.get('/Lotus/Parts/CitrineChassis'),items.get('/Lotus/Powersuits/CitrinePrime'),describeZh,undefined,false),
  'Citrine Prime 机体 蓝图',
 );
 assert.equal(
  qualifyPartWithParent('/Lotus/Parts/SilvaHandle',items.get('/Lotus/Parts/SilvaHandle'),items.get('/Lotus/Weapons/SilvaAegisPrime'),describeZh,'席瓦 & 神盾 Prime 握柄',false),
  '席瓦 & 神盾 Prime 握柄',
 );
});

test('InventoryListing and CircuitPanel avoid generic lucide SVGs and render item artwork',()=>{
 const listingSrc=readFileSync(new URL('../src/InventoryListing.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(listingSrc,/from\s+['"]lucide-react['"]/);
 assert.match(listingSrc,/wfMarketIcon\.png/);
 assert.match(listingSrc,/<Artwork\b/);
 assert.match(listingSrc,/actionableIds/);
 assert.match(listingSrc,/previewAt/);

 const circuitSrc=readFileSync(new URL('../src/CircuitPanel.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(circuitSrc,/from\s+['"]lucide-react['"]/);
 assert.match(circuitSrc,/<Artwork\b/);
});
