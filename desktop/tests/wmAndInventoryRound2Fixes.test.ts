import test from 'node:test';
import assert from 'node:assert/strict';
import {saleSnapshot} from '../src/saleSnapshot.ts';
import {saleAvailability} from '../src/saleAvailability.ts';
import {buildListedBySlug,relicListedCount,resolveListedForItem} from '../src/saleFilter.ts';
import {createUpgradeBookCache} from '../src/upgradeQuotes.ts';
import {formatAutoPresenceCommand,parseMarketPreferences} from '../src/marketPreferencesModel.ts';
import {matchTradeFinish,planSharedPartSiblingTrims,type FinishCandidate,type FinishMarketItem} from '../src/tradeFinishModel.ts';
import {rankMatchingFinishAuctions} from '../src/tradeFinishAuctionModel.ts';
import {
 allocateListings,
 buildListingInventoryGuard,
 candidateQuoteKey,
 defaultListingOptions,
 matchesListingInventoryGuard,
 type ListingCandidate,
} from '../src/inventoryListingModel.ts';
import type {DemandSnapshot} from '../src/resourceDemand.ts';
import type {SaleRecipe} from '../src/saleCrafting.ts';
import type {InventorySet} from '../src/inventorySetsModel.ts';
import type {BulkOrder} from '../src/marketBulkModel.ts';
import type {Auction,Riven} from '../src/rivenModel.ts';

test('saleSnapshot deducts full pendingRecipes count (>1) across stock without under-reserving',()=>{
 const items=new Map([['weapon',{id:'weapon',maxRank:30}]]);
 const recipes:SaleRecipe[]=[{id:'weapon',components:[{id:'part',needed:1,output:1,kind:'blueprint',components:[]}]}];
 const base:DemandSnapshot={
  complete:true,
  counts:{part:5},
  ranks:{weapon:30},
  masteryAccount:{ranksComplete:true},
  favorites:[],
  pendingRecipes:{part:3},
 };
 const res=saleSnapshot([{id:'part',owned:5}],recipes,items,base);
 assert.equal(res[0].owned,2);
 assert.equal(res[0].safeToSell,2);
});

test('saleAvailability isolates unresolved new Prime set sell orders without poisoning unrelated parts',()=>{
 const catalog=[
  {id:'/Lotus/Powersuits/AshPrime',name:'Ash Prime',maxRank:30},
  {id:'/Lotus/Parts/AshSystems',name:'Ash Prime Systems Blueprint',maxRank:0},
  {id:'/Lotus/Powersuits/NewPrime',name:'New Prime',maxRank:30},
  {id:'/Lotus/Parts/NewSystems',name:'New Prime Systems Blueprint',maxRank:0},
 ];
 const recipes:SaleRecipe[]=[
  {id:'/Lotus/Powersuits/AshPrime',components:[{id:'/Lotus/Parts/AshSystems',needed:1,output:1,kind:'blueprint',components:[]}]},
 ];
 const sources={
  marketSlugs:{
   '/Lotus/Parts/AshSystems':'ash_prime_systems_blueprint',
   '/Lotus/Parts/NewSystems':'new_prime_systems_blueprint',
  },
  items:{
   '/Lotus/Powersuits/AshPrime':{parts:[{itemId:'/Lotus/Parts/AshSystems',quantity:1}]},
  },
 };
 const sets:InventorySet[]=[
  {
   id:'set-ash',
   slug:'ash_prime_set',
   parentId:'/Lotus/Powersuits/AshPrime',
   name:'Ash Prime Set',
   unverifiedReason:null,
   parts:[{itemId:'/Lotus/Parts/AshSystems',quantity:1,slug:'ash_prime_systems_blueprint',ducats:45}],
  },
 ];
 const snapshot:DemandSnapshot={
  complete:true,
  counts:{'/Lotus/Parts/AshSystems':4,'/Lotus/Parts/NewSystems':3},
  ranks:{'/Lotus/Powersuits/AshPrime':30,'/Lotus/Powersuits/NewPrime':30},
  masteryAccount:{ranksComplete:true},
  favorites:[],
  pendingRecipes:{},
 };
 const market=[
  {id:'m-ash-set',slug:'ash_prime_set',gameRef:'/Lotus/Powersuits/AshPrime',tags:['set','prime']},
  {id:'m-brand-new-set',slug:'new_prime_set',tags:['set','prime']},
 ];
 const orders=[
  {id:'o1',itemId:'m-ash-set',type:'sell',quantity:1},
  {id:'o2',itemId:'m-brand-new-set',type:'sell',quantity:1},
 ];
 const rows=saleAvailability(
  [
   {id:'/Lotus/Parts/AshSystems',owned:4},
   {id:'/Lotus/Parts/NewSystems',owned:3},
  ],
  catalog,
  recipes,
  sources,
  snapshot,
  market,
  orders,
  false,
  sets,
 );
 const ash=rows.find(r=>r.id==='/Lotus/Parts/AshSystems')!;
 const brandNew=rows.find(r=>r.id==='/Lotus/Parts/NewSystems')!;
 assert.equal(ash.listedForSale,1);
 assert.equal(ash.safeToList,3);
 assert.equal(brandNew.listedForSale,null);
 assert.equal(brandNew.safeToList,null);
});

test('buildListedBySlug tracks exact subtype for relics and exact rank for mods/arcanes',()=>{
 const market=[
  {id:'m-mod',slug:'serration'},
  {id:'m-relic',slug:'lith_a1_relic'},
 ];
 const orders=[
  {id:'o1',itemId:'m-mod',type:'sell',quantity:1,rank:10},
  {id:'o2',itemId:'m-relic',type:'sell',quantity:2,subtype:'radiant'},
 ];
 const listed=buildListedBySlug(market,orders)!;
 assert.equal(listed.get('serration'),1);
 assert.equal(listed.get('lith_a1_relic'),2);

 // Relic refinement separation: Radiant is listed (2), Intact is NOT listed (0)
 assert.equal(relicListedCount('lith_a1_relic',listed,'Radiant'),2);
 assert.equal(relicListedCount('lith_a1_relic',listed,'Intact'),0);
 assert.equal(relicListedCount('lith_a1_relic',listed),2);

 // Mod rank separation: Rank 10 is listed (1), Rank 0 is NOT listed (0)
 const safety=new Map();
 const slugs={'/Lotus/Mods/Serration':'serration'};
 assert.equal(resolveListedForItem('/Lotus/Mods/Serration',safety,listed,slugs,undefined,10),1);
 assert.equal(resolveListedForItem('/Lotus/Mods/Serration',safety,listed,slugs,undefined,0),0);
 assert.equal(resolveListedForItem('/Lotus/Mods/Serration',safety,listed,slugs),1);
});

test('createUpgradeBookCache supports multi-slot concurrency when configured',async()=>{
 let active=0,maxActive=0;
 const read=createUpgradeBookCache(
  async()=>{
   active++;
   maxActive=Math.max(maxActive,active);
   await new Promise(res=>setTimeout(res,15));
   active--;
   return {data:[],fetchedAt:new Date().toISOString()};
  },
  {interval:0,concurrency:3},
 );
 await Promise.all([read('mod_a'),read('mod_b'),read('mod_c'),read('mod_d')]);
 assert.equal(maxActive,3);
});

test('parseMarketPreferences and formatAutoPresenceCommand support online vs invisible offline status',()=>{
 assert.equal(parseMarketPreferences(null).autoOfflineStatus,'invisible');
 assert.equal(parseMarketPreferences('{"autoOfflineStatus":"online"}').autoOfflineStatus,'online');
 assert.equal(parseMarketPreferences('{"autoOfflineStatus":"invalid"}').autoOfflineStatus,'invisible');
 assert.equal(formatAutoPresenceCommand(false,'online'),'false');
 assert.equal(formatAutoPresenceCommand(true,'invisible'),'true');
 assert.equal(formatAutoPresenceCommand(true,'online'),'true:online');
});

test('planSharedPartSiblingTrims trims or deletes over-listed shared-part sibling orders without double subtraction',()=>{
 const scope='acct-1';
 const setContract:InventorySet={
  id:'ash-set',
  parentId:'/Lotus/Powersuits/AshPrime',
  slug:'ash_prime_set',
  name:'Ash Prime Set',
  unverifiedReason:null,
  parts:[
   {itemId:'/Lotus/Parts/AshSystems',quantity:1,slug:'ash_prime_systems_blueprint',ducats:65},
   {itemId:'/Lotus/Parts/AshChassis',quantity:1,slug:'ash_prime_chassis_blueprint',ducats:15},
  ],
 };
 const market:FinishMarketItem[]=[
  {id:'m-set',slug:'ash_prime_set',gameRef:'/Lotus/Powersuits/AshPrime',tags:['set']},
  {id:'m-sys',slug:'ash_prime_systems_blueprint',gameRef:'/Lotus/Parts/AshSystems'},
  {id:'m-cha',slug:'ash_prime_chassis_blueprint',gameRef:'/Lotus/Parts/AshChassis'},
 ];
 const setOrder:BulkOrder={id:'ord-set',itemId:'m-set',type:'sell',platinum:80,quantity:1,visible:true};
 const sysOrder:BulkOrder={id:'ord-sys',itemId:'m-sys',type:'sell',platinum:45,quantity:1,visible:true};
 const chaOrder:BulkOrder={id:'ord-cha',itemId:'m-cha',type:'sell',platinum:10,quantity:3,visible:true};

 const candidate:FinishCandidate={
  id:'trade-1',
  accountScope:scope,
  occurredAt:'2026-12-10T10:05:00Z',
  confirmed:true,
  side:'sale',
  partner:'Buyer',
  platinum:80,
  items:[
   {itemId:'/Lotus/Parts/AshSystems',quantity:1},
   {itemId:'/Lotus/Parts/AshChassis',quantity:1},
  ],
 };
 const now=Date.parse('2026-12-10T10:05:05Z');
 const match=matchTradeFinish(candidate,[setOrder,sysOrder,chaOrder],market,[setContract],now,scope);
 assert.equal(match.status,'matched');
 assert.equal(match.matches[0].order.id,'ord-set');

 // Case A: Snapshot predates trade (1 Systems, 3 Chassis owned before selling 1 Set -> 0 Systems, 2 Chassis left)
 const preSnap={
  complete:true,
  accountScope:scope,
  capturedAt:'2026-12-10T10:00:00Z',
  counts:{'/Lotus/Parts/AshSystems':1,'/Lotus/Parts/AshChassis':3},
 };
 const trimsA=planSharedPartSiblingTrims({
  candidate,
  match,
  remainingOrders:[sysOrder,chaOrder],
  market,
  sets:[setContract],
  snapshot:preSnap,
  activeScope:scope,
 });
 assert.deepEqual(
  trimsA.map(t=>({id:t.order.id,action:t.action,qty:t.newQuantity})),
  [
   {id:'ord-sys',action:'delete',qty:0},
   {id:'ord-cha',action:'update',qty:2},
  ],
 );

 // Case B: Snapshot captured AFTER trade (already shows 0 Systems, 2 Chassis -> exact same trim, no double subtraction!)
 const postSnap={
  complete:true,
  accountScope:scope,
  capturedAt:'2026-12-10T10:05:03Z',
  counts:{'/Lotus/Parts/AshSystems':0,'/Lotus/Parts/AshChassis':2},
 };
 const trimsB=planSharedPartSiblingTrims({
  candidate,
  match,
  remainingOrders:[sysOrder,chaOrder],
  market,
  sets:[setContract],
  snapshot:postSnap,
  activeScope:scope,
 });
 assert.deepEqual(
  trimsB.map(t=>({id:t.order.id,action:t.action,qty:t.newQuantity})),
  [
   {id:'ord-sys',action:'delete',qty:0},
   {id:'ord-cha',action:'update',qty:2},
  ],
 );
});

test('rankMatchingFinishAuctions auto-preselects sold Riven missing from current inventory',()=>{
 const makeAuction=(id:string,weapon:string,name:string,price:number,rerolls:number):Auction=>({
  id,
  closed:false,
  visible:true,
  starting_price:price,
  buyout_price:price,
  item:{
   type:'riven',
   weapon_url_name:weapon,
   name,
   mod_rank:8,
   mastery_level:14,
   re_rolls:rerolls,
   polarity:'madurai',
   attributes:[
    {url_name:'critical_chance',value:150,positive:true},
    {url_name:'critical_damage',value:120,positive:true},
   ],
  },
 });
 const a1=makeAuction('a1','torid','croni-critatis',450,12);
 const a2=makeAuction('a2','torid','visican',300,5);
 const stillOwned:Riven[]=[
  {
   id:'local-2',
   weaponName:'Torid',
   weaponSlug:'torid',
   name:'visican',
   rank:8,
   maxRank:8,
   masteryLevel:14,
   rerolls:5,
   polarity:'madurai',
   veiled:false,
   tradeable:true,
   attributes:[],
  },
 ];
 const res=rankMatchingFinishAuctions([a2,a1],{platinum:450,items:[]},stillOwned);
 assert.equal(res.autoSelected?.id,'a1');
 assert.equal(res.ranked[0].auction.id,'a1');
 assert.equal(res.ranked[0].missingFromInventory,true);
 assert.equal(res.ranked[1].missingFromInventory,false);
});

test('allocateListings and ListingInventoryGuard support multi-rank Mods and refined Relics on the same WFM itemId',()=>{
 const now=1_000_000;
 const modR0:ListingCandidate={
  id:'mod:/Lotus/Mods/Serration:0',
  itemId:'wm-serration',
  quoteKey:'wm-serration:r=0',
  slug:'serration',
  name:'Serration (Rank 0)',
  kind:'part',
  listingCategory:'mod',
  rank:0,
  parts:[{id:'/Lotus/Mods/Serration#rank=0',quantity:1}],
  favorite:false,
  reserveSet:false,
 };
 const modR10:ListingCandidate={
  id:'mod:/Lotus/Mods/Serration:10',
  itemId:'wm-serration',
  quoteKey:'wm-serration:r=10',
  slug:'serration',
  name:'Serration (Max R10)',
  kind:'part',
  listingCategory:'mod',
  rank:10,
  parts:[{id:'/Lotus/Mods/Serration#rank=10',quantity:1}],
  favorite:false,
  reserveSet:false,
 };
 const quotes={
  [candidateQuoteKey(modR0)]:{at:now,prices:[4,5,5]},
  [candidateQuoteKey(modR10)]:{at:now,prices:[110,120,125]},
 };
 const plan=allocateListings(
  [modR0,modR10],
  {'/Lotus/Mods/Serration#rank=0':6,'/Lotus/Mods/Serration#rank=10':2},
  {'/Lotus/Mods/Serration#rank=0':1,'/Lotus/Mods/Serration#rank=10':1},
  {},
  quotes,
  defaultListingOptions,
  now,
 );
 assert.equal(plan.rows.find(r=>r.candidate.rank===0)?.quantity,5);
 assert.equal(plan.rows.find(r=>r.candidate.rank===10)?.quantity,1);

 const snapshot={
  complete:true,
  accountScope:'acct-1',
  counts:{'/Lotus/Mods/Serration':8},
  pendingRecipes:{},
  favorites:[],
  upgradeCountsByRank:{'/Lotus/Mods/Serration':{'0':6,'10':2}},
 };
 const guard=buildListingInventoryGuard(snapshot,plan.rows.filter(r=>r.quantity>0),{},true);
 assert.deepEqual(guard.upgradeRanks,{'/Lotus/Mods/Serration':{'0':6,'10':2}});
 assert.equal(matchesListingInventoryGuard(snapshot,guard),true);
 assert.equal(
  matchesListingInventoryGuard(
   {...snapshot,upgradeCountsByRank:{'/Lotus/Mods/Serration':{'0':6,'10':1}}},
   guard,
  ),
  false,
 );
});
