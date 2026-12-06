import test from 'node:test';
import assert from 'node:assert/strict';
import {
 buildFoundryPartAcquisition,
 extractLocationHint,
 formatRecipeDuration,
 isLowSignalConclaveDrop,
} from '../src/foundryPartAcquisitionModel.ts';
import type {Relic} from '../src/relicModel.ts';

const SAMPLE_RELICS:Relic[]=[
 {
  id:'lith-w4-intact',
  base:'Lith W4',
  era:'Lith',
  refinement:'Intact',
  vaulted:false,
  rewards:[{id:'/Lotus/Parts/WispPrimeBp',name:'Wisp Prime Blueprint',chance:2}],
 },
 {
  id:'lith-w4-radiant',
  base:'Lith W4',
  era:'Lith',
  refinement:'Radiant',
  vaulted:false,
  rewards:[{id:'/Lotus/Parts/WispPrimeBp',name:'Wisp Prime Blueprint',chance:10}],
 },
 {
  id:'axi-w1-intact',
  base:'Axi W1',
  era:'Axi',
  refinement:'Intact',
  vaulted:true,
  rewards:[{id:'/Lotus/Parts/WispPrimeBp',name:'Wisp Prime Blueprint',chance:11}],
 },
 {
  id:'axi-w1-radiant',
  base:'Axi W1',
  era:'Axi',
  refinement:'Radiant',
  vaulted:true,
  rewards:[{id:'/Lotus/Parts/WispPrimeBp',name:'Wisp Prime Blueprint',chance:20}],
 },
];

test('Prime part with 0 owned relics deduplicates refinements and prioritizes unvaulted relics',()=>{
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Parts/WispPrimeBp',
  partNameEn:'Wisp Prime Blueprint',
  isPrimeParent:true,
  mergedRelics:SAMPLE_RELICS,
  snapshot:{counts:{},complete:true},
  en:false,
 });
 assert.equal(res.kind,'relic');
 assert.equal(res.ownedRelics.length,0);
 assert.equal(res.otherRelics.length,2);
 assert.equal(res.otherRelics[0].base,'Lith W4');
 assert.equal(res.otherRelics[0].vaulted,false);
 assert.equal(res.otherRelics[0].chance,2);
 assert.equal(res.otherRelics[0].radiantChance,10);
 assert.equal(res.otherRelics[1].base,'Axi W1');
 assert.equal(res.otherRelics[1].vaulted,true);
 assert.equal(res.fallbackHintZh,null);
});

test('Prime part with owned relics separates owned vs unowned bases without duplicates',()=>{
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Parts/WispPrimeBp',
  partNameEn:'Wisp Prime Blueprint',
  isPrimeParent:true,
  mergedRelics:SAMPLE_RELICS,
  snapshot:{counts:{'lith-w4-radiant':3},complete:true},
  en:false,
 });
 assert.equal(res.ownedRelics.length,1);
 assert.equal(res.ownedRelics[0].base,'Lith W4');
 assert.equal(res.ownedRelics[0].count,3);
 assert.equal(res.otherRelics.length,1);
 assert.equal(res.otherRelics[0].base,'Axi W1');
});

test('Resource extracts planet location hint and filters low-signal Conclave drops',()=>{
 assert.equal(isLowSignalConclaveDrop('Neptune/Cephalon Capture (Conclave), Rotation B'),true);
 assert.equal(
  extractLocationHint('从战后残骸中回收的高价值金属。\n\n获取地点：火星，木星和赛德娜'),
  '火星，木星和赛德娜',
 );
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Types/Items/MiscItems/Salvage',
  partNameEn:'Salvage',
  mergedRelics:[],
  snapshot:{counts:{},complete:true},
  descriptionZh:'从战后残骸中回收的高价值金属。\n\n获取地点：火星，木星和赛德娜',
  resourceDrops:[
   {location:'Neptune/Cephalon Capture (Conclave), Rotation B',chance:12.65,reward:'600X Salvage'},
   {location:'Saturn/Annihilation (Conclave), Rotation B',chance:12.65,reward:'600X Salvage'},
  ],
  en:false,
 });
 assert.equal(res.kind,'resource');
 assert.equal(res.locationHint,'火星，木星和赛德娜');
 assert.equal(res.drops.length,0);
 assert.equal(res.fallbackHintZh,null);
});

test('Open-world mineral resolves mining zone, vein color, vendor, and alternate sources',()=>{
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Types/Items/Gems/Solaris/SolarisEidolonGemAItem',
  partNameEn:'Amarast',
  mergedRelics:[],
  snapshot:{counts:{},complete:true},
  en:false,
 });
 assert.equal(res.kind,'mining');
 assert.ok(res.mining);
 assert.equal(res.mining.zone,'solaris');
 assert.equal(res.mining.vein,'gem');
 assert.equal(res.mining.drillTier,'sunpoint');
 assert.equal(res.mining.vendorLabel,'烟指');
 assert.deepEqual(res.mining.altSourceLabels,['剥削者圆蛛']);
});

test('Boss/enemy drops preserve exact percentage values (e.g. 0.5% and 5.87%) and sort descending',()=>{
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Types/Recipes/Weapons/WeaponParts/WarHilt',
  partNameEn:'War Hilt',
  mergedRelics:[],
  snapshot:{counts:{},complete:true},
  itemDrops:[
   {location:'Aerolyst',chance:0.5},
   {location:'Protector Stalker',chance:5.87},
  ],
  en:false,
 });
 assert.equal(res.kind,'drop');
 assert.equal(res.drops.length,2);
 assert.equal(res.drops[0].locationRaw,'Protector Stalker');
 assert.equal(res.drops[0].chance,5.87);
 assert.equal(res.drops[1].locationRaw,'Aerolyst');
 assert.equal(res.drops[1].chance,0.5);
});

test('Craftable component resolves sub-recipe ingredients and ignores generic placeholder drop',()=>{
 assert.equal(formatRecipeDuration(82800,false),'23 小时');
 assert.equal(formatRecipeDuration(43200,true),'12h');
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Types/Items/MiscItems/Forma',
  partNameEn:'Forma Blueprint',
  mergedRelics:[],
  snapshot:{counts:{},complete:true},
  resourceDrops:[{location:'In-Game Missions / Vendor Offerings',chance:null}],
  recipe:{
   output:1,
   credits:35000,
   seconds:82800,
   parts:[
    {itemId:'bp',quantity:1},
    {itemId:'cell',quantity:1},
   ],
  },
  resolveItemName:id=>id==='bp'?'Forma 蓝图':'奥罗金电池',
  countOf:id=>id==='bp'?4:0,
  en:false,
 });
 assert.equal(res.kind,'craftable');
 assert.ok(res.recipe);
 assert.equal(res.recipe.ingredients[0].sufficient,true);
 assert.equal(res.recipe.ingredients[1].sufficient,false);
 assert.equal(res.drops.length,0);
});

test('Non-drop blueprint shows Market/Dojo/Quest guidance instead of missing relic dead-end',()=>{
 const res=buildFoundryPartAcquisition({
  partId:'/Lotus/Types/Recipes/Weapons/BrokenScepterBlueprint',
  partNameEn:'Blueprint',
  isPrimeParent:false,
  mergedRelics:[],
  snapshot:{counts:{},complete:true},
  en:false,
 });
 assert.equal(res.kind,'blueprint_non_drop');
 assert.equal(res.kindBadgeZh,'商店 / 任务蓝图');
 assert.ok(res.fallbackHintZh?.includes('商店'));
 assert.equal(res.fallbackHintZh?.includes('遗物'),false);
});
