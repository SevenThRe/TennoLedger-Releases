import test from 'node:test';
import assert from 'node:assert/strict';
import {
 buildCraftingReserveMap,
 resolveFixOrderAvailability,
} from '../src/marketInventoryFixModel.ts';
import {buildBulkPlan,type BulkOrder} from '../src/marketBulkModel.ts';
import {parseMarketPreferences} from '../src/marketPreferencesModel.ts';

const AFENTIS_WEAPON='/Lotus/Weapons/Tenno/LongGuns/PrimeAfentis/PrimeAfentisWeapon';
const AFENTIS_HANDLE='/Lotus/Types/Recipes/Weapons/WeaponParts/AfentisPrimeHandle';
const SAROFANG_WEAPON='/Lotus/Weapons/Tenno/Melee/Axe/PrimeVorunaAxeWeapon';
const SAROFANG_HANDLE='/Lotus/Types/Recipes/Weapons/WeaponParts/SarofangPrimeHandle';

const catalog=[
 {id:AFENTIS_WEAPON,name:'Afentis Prime',category:'primary',maxRank:30},
 {id:AFENTIS_HANDLE,name:'Afentis Prime Handle',category:'component'},
 {id:SAROFANG_WEAPON,name:'Sarofang Prime',category:'melee',maxRank:30},
 {id:SAROFANG_HANDLE,name:'Sarofang Prime Handle',category:'component'},
];

const recipes=[
 {
  id:AFENTIS_WEAPON,
  name:'Afentis Prime',
  components:[{id:AFENTIS_HANDLE,needed:1,output:1}],
 },
 {
  id:SAROFANG_WEAPON,
  name:'Sarofang Prime',
  components:[{id:SAROFANG_HANDLE,needed:1,output:1}],
 },
];

const sources={
 marketSlugs:{
  [AFENTIS_HANDLE]:'afentis_prime_handle',
  [SAROFANG_HANDLE]:'sarofang_prime_handle',
 },
};

const snapshot={
 complete:true,
 counts:{
  [AFENTIS_HANDLE]:1,
  [SAROFANG_HANDLE]:2,
 },
 ranks:{},
 masteryAccount:{ranksComplete:true},
 favorites:[],
 pendingRecipes:{},
};

test('inventory fix defaults to respecting crafting reserves and fixes overlisted orders matching Inventory page',()=>{
 const prefs=parseMarketPreferences(null);
 assert.equal(prefs.craftingReserveMode,'unowned');
 assert.equal(prefs.bulkFixRespectReserve,true);

 const reserveMap=buildCraftingReserveMap(catalog,recipes,sources,snapshot,'unowned');

 // User scenario: Afentis Prime Handle owned 1, reserved 1, listed 1 -> delete
 const afentisRes=resolveFixOrderAvailability({
  rawOwned:1,
  market:{gameRef:AFENTIS_HANDLE,slug:'afentis_prime_handle'},
  setContracts:[],
  reserveMap,
  respectCraftingReserve:true,
 });
 assert.equal(afentisRes.available,0);
 assert.equal(afentisRes.keepForCrafting,1);
 assert.match(afentisRes.detailZh,/制造预留 1.*可售 0/);

 // User scenario: Sarofang Prime Handle owned 2, reserved 1, listed 2 -> reduce to 1
 const sarofangRes=resolveFixOrderAvailability({
  rawOwned:2,
  market:{gameRef:SAROFANG_HANDLE,slug:'sarofang_prime_handle'},
  setContracts:[],
  reserveMap,
  respectCraftingReserve:true,
 });
 assert.equal(sarofangRes.available,1);
 assert.equal(sarofangRes.keepForCrafting,1);
 assert.match(sarofangRes.detailZh,/制造预留 1.*可售 1/);

 const orders:BulkOrder[]=[
  {id:'o-afentis',itemId:'m-afentis',type:'sell',platinum:4,quantity:1,visible:true},
  {id:'o-sarofang',itemId:'m-sarofang',type:'sell',platinum:2,quantity:2,visible:true},
 ];
 const plan=buildBulkPlan('fix',orders,orders,{accountId:'me',platform:'pc'},{
  id:'fix-1',
  createdAt:'2026-12-08T14:32:00Z',
  label:o=>o.id,
  owned:new Map([
   ['o-afentis',afentisRes.available],
   ['o-sarofang',sarofangRes.available],
  ]),
  ownedDetails:new Map([
   ['o-afentis',afentisRes.detailZh],
   ['o-sarofang',sarofangRes.detailZh],
  ]),
 });
 assert.equal(plan.items[0].action,'delete');
 assert.equal(plan.items[1].action,'update');
 assert.deepEqual(plan.items[1].body,{quantity:1});
 assert.match(plan.items[0].detail??'',/可售 0/);
 assert.match(plan.items[1].detail??'',/可售 1/);
});

test('disabling crafting reserve or switching to favorites-only adjusts sellable counts accurately',()=>{
 const rawMode=resolveFixOrderAvailability({
  rawOwned:1,
  market:{gameRef:AFENTIS_HANDLE,slug:'afentis_prime_handle'},
  setContracts:[],
  reserveMap:buildCraftingReserveMap(catalog,recipes,sources,snapshot,'unowned'),
  respectCraftingReserve:false,
 });
 assert.equal(rawMode.available,1);

 // In favorites-only mode, non-favorited Afentis is not reserved.
 const favReserveMap=buildCraftingReserveMap(catalog,recipes,sources,{...snapshot,favorites:[SAROFANG_WEAPON]},'favorites');
 const afentisFav=resolveFixOrderAvailability({
  rawOwned:1,
  market:{gameRef:AFENTIS_HANDLE,slug:'afentis_prime_handle'},
  setContracts:[],
  reserveMap:favReserveMap,
  respectCraftingReserve:true,
 });
 assert.equal(afentisFav.available,1);

 const sarofangFav=resolveFixOrderAvailability({
  rawOwned:2,
  market:{gameRef:SAROFANG_HANDLE,slug:'sarofang_prime_handle'},
  setContracts:[],
  reserveMap:favReserveMap,
  respectCraftingReserve:true,
 });
 assert.equal(sarofangFav.available,1);
});

test('Prime set orders also deduct crafting reserves across set parts',()=>{
 const reserveMap=buildCraftingReserveMap(catalog,recipes,sources,snapshot,'unowned');
 const setRes=resolveFixOrderAvailability({
  rawOwned:1,
  market:{gameRef:AFENTIS_WEAPON,slug:'afentis_prime_set'},
  setContracts:[
   {
    parentId:AFENTIS_WEAPON,
    slug:'afentis_prime_set',
    name:'Afentis Prime Set',
    parts:[{itemId:AFENTIS_HANDLE,quantity:1}],
   } as any,
  ],
  reserveMap,
  respectCraftingReserve:true,
 });
 assert.equal(setRes.available,0);
 assert.equal(setRes.keepForCrafting,1);
});
