import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 circuitIncarnonProgress,
 circuitWarframeProgress,
 circuitWarframeStatus,
 installedCircuitIncarnon,
 resolveCircuitCatalogItem,
 type CircuitCatalogItem,
} from '../src/circuitStatus.ts';
import {buildFoundryCraftIndex} from '../src/pendingFoundryModel.ts';

const item={id:'normal',maxRank:30};

test('sold mastered frame and subsumed frame still complete circuit reward',()=>{
 assert.equal(circuitWarframeStatus({ranks:{normal:30}},item).complete,true);
 assert.deepEqual(circuitWarframeStatus({helminth:['normal']},item),{mastered:false,subsumed:true,complete:true});
});

test('Prime mastery does not imply normal mastery, unknown does not complete',()=>{
 assert.equal(circuitWarframeStatus({ranks:{prime:30}},item).complete,false);
 assert.equal(circuitWarframeStatus(null,item).complete,false);
 assert.equal(circuitWarframeStatus({ranks:{normal:29}},item).complete,false);
});

test('mastery and subsumption remain independent and can both display',()=>{
 assert.deepEqual(circuitWarframeStatus({ranks:{normal:30},helminth:['normal']},item),{mastered:true,subsumed:true,complete:true});
});

test('installed Prime counts for circuit base weapon, unrelated ownership does not',()=>{
 const items=[
  {id:'okina-prime',name:'Okina Prime'},
  {id:'dera-vandal',name:'Dera Vandal'},
  {id:'dual-toxocyst',name:'Dual Toxocyst'},
  {id:'dual-ichor',name:'Dual Ichor'},
  {id:'ack-brunt',name:'Ack & Brunt'},
 ];
 assert.equal(installedCircuitIncarnon(['okina-prime'],'Okina',items),true);
 assert.equal(installedCircuitIncarnon(['dera-vandal'],'Okina',items),false);
 assert.equal(installedCircuitIncarnon(null,'Okina',items),false);
 assert.equal(installedCircuitIncarnon(['dual-toxocyst'],'DualToxocyst',items),true);
 assert.equal(installedCircuitIncarnon(['dual-ichor'],'DualIchor',items),true);
 assert.equal(installedCircuitIncarnon(['ack-brunt'],'AckAndBrunt',items),true);
});

test('resolveCircuitCatalogItem normalizes PascalCase and ampersands and prefers matching category',()=>{
 const items:CircuitCatalogItem[]=[
  {id:'comp-dual-ichor',name:'Dual Ichor',category:'component',maxRank:0},
  {id:'wep-dual-ichor',name:'Dual Ichor',zh:'恶脓双斧',category:'melee',maxRank:30,image:'/reference/artwork/dual-ichor.png'},
  {id:'wep-dual-toxocyst',name:'Dual Toxocyst',zh:'毒囊双枪',category:'secondary',maxRank:30,image:'/reference/artwork/dual-tox.png'},
  {id:'wep-ack-brunt',name:'Ack & Brunt',zh:'认知 & 冲击',category:'melee',maxRank:30,image:'/reference/artwork/ack.png'},
  {id:'wep-ceramic',name:'Ceramic Dagger',zh:'陶瓷匕首',category:'melee',maxRank:30},
  {id:'wep-nami',name:'Nami Solo',zh:'海波单剑',category:'melee',maxRank:30},
  {id:'wf-trinity',name:'Trinity',category:'warframe',maxRank:30},
 ];
 assert.equal(resolveCircuitCatalogItem(items,'DualIchor',true)?.id,'wep-dual-ichor');
 assert.equal(resolveCircuitCatalogItem(items,'DualToxocyst',true)?.id,'wep-dual-toxocyst');
 assert.equal(resolveCircuitCatalogItem(items,'AckAndBrunt',true)?.id,'wep-ack-brunt');
 assert.equal(resolveCircuitCatalogItem(items,'CeramicDagger',true)?.id,'wep-ceramic');
 assert.equal(resolveCircuitCatalogItem(items,'NamiSolo',true)?.id,'wep-nami');
 assert.equal(resolveCircuitCatalogItem(items,'Trinity',false)?.id,'wf-trinity');
});

test('circuitWarframeProgress tracks owned, crafting, and partial blueprint/built parts percentages',()=>{
 const now=Date.parse('2026-06-01T12:00:00Z');
 const catalog:CircuitCatalogItem[]=[
  {
   id:'/Lotus/Powersuits/Trinity/Trinity',
   name:'Trinity',
   category:'warframe',
   maxRank:30,
   recipe:{
    seconds:259200,
    parts:[
     {itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint'},
     {itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetComponent'},
     {itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinityChassisComponent'},
     {itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinitySystemsComponent'},
     {itemId:'/Lotus/Types/Items/MiscItems/OrokinCell'},
    ],
   },
  },
  {id:'/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint',name:'Blueprint',zh:'',category:'component',maxRank:0},
  {
   id:'/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetComponent',
   name:'Neuroptics',
   zh:'头部神经光元',
   category:'component',
   maxRank:0,
   recipe:{parts:[{itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetBlueprint'}]},
  },
  {
   id:'/Lotus/Types/Recipes/WarframeRecipes/TrinityChassisComponent',
   name:'Chassis',
   zh:'机体',
   category:'component',
   maxRank:0,
   recipe:{parts:[{itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinityChassisBlueprint'}]},
  },
  {
   id:'/Lotus/Types/Recipes/WarframeRecipes/TrinitySystemsComponent',
   name:'Systems',
   zh:'系统',
   category:'component',
   maxRank:0,
   recipe:{parts:[{itemId:'/Lotus/Types/Recipes/WarframeRecipes/TrinitySystemsBlueprint'}]},
  },
  {id:'/Lotus/Types/Items/MiscItems/OrokinCell',name:'Orokin Cell',zh:'奥罗金电池',category:'component',maxRank:0},
 ];
 const byId=new Map(catalog.map(i=>[i.id,i]));
 const trinity=catalog[0];

 // 2/4 parts owned (Blueprint + Built Neuroptics) -> 50% partial fill
 const partialSnap={
  counts:{
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint':1,
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetComponent':1,
  },
 };
 const partial=circuitWarframeProgress(partialSnap,trinity,byId,null,now,false);
 assert.equal(partial.tone,'partial');
 assert.equal(partial.fillPercent,50);
 assert.equal(partial.ownedPartsCount,2);
 assert.equal(partial.totalPartsCount,4);
 assert.equal(partial.parts.find(p=>p.kind==='blueprint')?.state,'blueprint');
 assert.equal(partial.parts.find(p=>p.kind==='neuroptics')?.state,'built');
 assert.equal(partial.parts.find(p=>p.kind==='chassis')?.state,'missing');

 // Part crafting in Foundry (Chassis crafting + Blueprint + Neuroptics built) -> 75% crafting tone
 const partCraftSnap={
  counts:{
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint':1,
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetComponent':1,
  },
  pendingRecipeEntries:[
   {itemType:'/Lotus/Types/Recipes/WarframeRecipes/TrinityChassisBlueprint',completionAt:'2026-06-01T18:00:00Z'},
  ],
 };
 const partCraftIdx=buildFoundryCraftIndex(catalog,partCraftSnap,now);
 const partCrafting=circuitWarframeProgress(partCraftSnap,trinity,byId,partCraftIdx,now,false);
 assert.equal(partCrafting.tone,'crafting');
 assert.equal(partCrafting.fillPercent,75);
 assert.equal(partCrafting.partClaimable,false);
 assert.equal(partCrafting.partActivelyCrafting,true);
 assert.equal(partCrafting.parts.find(p=>p.kind==='chassis')?.state,'crafting');

 // Part ready to claim in Foundry (Systems finished + Blueprint + Neuroptics built) -> claimable, not actively crafting
 const partClaimSnap={
  counts:{
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint':1,
   '/Lotus/Types/Recipes/WarframeRecipes/TrinityHelmetComponent':1,
  },
  pendingRecipeEntries:[
   {itemType:'/Lotus/Types/Recipes/WarframeRecipes/TrinitySystemsBlueprint',completionAt:'2026-06-01T10:00:00Z'},
  ],
 };
 const partClaimIdx=buildFoundryCraftIndex(catalog,partClaimSnap,now);
 const partClaimable=circuitWarframeProgress(partClaimSnap,trinity,byId,partClaimIdx,now,false);
 assert.equal(partClaimable.tone,'claimable');
 assert.equal(partClaimable.fillPercent,75);
 assert.equal(partClaimable.partClaimable,true);
 assert.equal(partClaimable.partActivelyCrafting,false);
 assert.equal(partClaimable.parts.find(p=>p.kind==='systems')?.state,'claimable');

 // Warframe directly crafting in Foundry -> crafting tone with craft percentage
 const frameCraftSnap={
  counts:{},
  pendingRecipeEntries:[
   {itemType:'/Lotus/Types/Recipes/WarframeRecipes/TrinityBlueprint',completionAt:'2026-06-03T00:00:00Z'},
  ],
 };
 const frameCraftIdx=buildFoundryCraftIndex(catalog,frameCraftSnap,now);
 const frameCrafting=circuitWarframeProgress(frameCraftSnap,trinity,byId,frameCraftIdx,now,false);
 assert.equal(frameCrafting.tone,'crafting');
 assert.equal(frameCrafting.craftPhase,'crafting');
 assert.ok(frameCrafting.fillPercent>=45&&frameCrafting.fillPercent<=55);

 // Owned unmastered Warframe -> owned tone, 100%
 const owned=circuitWarframeProgress({counts:{'/Lotus/Powersuits/Trinity/Trinity':1}},trinity,byId,null,now,false);
 assert.equal(owned.tone,'owned');
 assert.equal(owned.fillPercent,100);
 assert.equal(owned.owned,true);
});

test('circuitIncarnonProgress distinguishes installed, adapter owned, and host weapon ownership',()=>{
 const now=Date.parse('2026-06-01T12:00:00Z');
 const catalog:CircuitCatalogItem[]=[
  {id:'/Lotus/Weapons/DualTox',name:'Dual Toxocyst',zh:'毒囊双枪',category:'secondary',maxRank:30},
  {id:'/Lotus/Weapons/DualIchor',name:'Dual Ichor',zh:'恶脓双斧',category:'melee',maxRank:30},
 ];

 const withAdapter=circuitIncarnonProgress(
  {counts:{'/Lotus/Types/Items/MiscItems/IncarnonAdapters/DualToxocystIncarnonUnlocker':2,'/Lotus/Weapons/DualTox':1}},
  'DualToxocyst',
  catalog,
  null,
  now,
  false,
 );
 assert.equal(withAdapter.tone,'owned');
 assert.equal(withAdapter.adapterOwned,true);
 assert.equal(withAdapter.adapterCount,2);
 assert.equal(withAdapter.fillPercent,100);

 const withWeaponOnly=circuitIncarnonProgress(
  {counts:{'/Lotus/Weapons/DualIchor':1}},
  'DualIchor',
  catalog,
  null,
  now,
  false,
 );
 assert.equal(withWeaponOnly.tone,'partial');
 assert.equal(withWeaponOnly.installed,false);
 assert.equal(withWeaponOnly.adapterOwned,false);
 assert.equal(withWeaponOnly.weaponOwned,true);
 assert.equal(withWeaponOnly.fillPercent,30);
});

test('WorldCycles maps Zariman to ZarimanSyndicate emblem instead of generic world globe',()=>{
 const src=readFileSync(new URL('../src/WorldCycles.tsx',import.meta.url),'utf8');
 assert.match(src,/zariman:\s*'\/syndicates\/ZarimanSyndicate\.png'/);
});

test('CircuitPanel uses Duviri/Steel Path icons, distinguishes claimable parts, and avoids prime.png for Incarnon adapters',()=>{
 const src=readFileSync(new URL('../src/CircuitPanel.tsx',import.meta.url),'utf8');
 assert.match(src,/\/reference\/ui\/duviriCircuit\.png/);
 assert.match(src,/\/reference\/ui\/warframe\.png/);
 assert.match(src,/\/reference\/ui\/expert\.png/);
 assert.match(src,/部件待领取/);
 assert.match(src,/Part ready to claim/);
 assert.match(src,/circuitPartBar/);
 assert.equal(src.includes('/reference/ui/prime.png'),false);
});
