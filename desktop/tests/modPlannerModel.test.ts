import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bestModDropSummary,buildModPlan,classifyModAcquisition,matchesModProgressFilter,modAcquisitionLabel,modCategoryLabel,modRarityLabel,modRarityTone,visiblePlannerMods,type PlannerMod} from '../src/modPlannerModel.ts';
import {classifyModVariant,isObtainableMod} from '../src/modVariantModel.ts';
import {itemName} from '../src/itemNames.ts';
import {marketCatalogResolver} from '../src/marketModel.ts';
const catalog:PlannerMod[]=JSON.parse(readFileSync(new URL('../public/mod-planner-index.json',import.meta.url),'utf8')).items;
const supported=catalog.filter(row=>row.upgradeSupported),mod=supported.find(row=>row.maximumRank===10&&row.rarity==='Legendary')!;

test('Warm Coat internal variants do not inflate missing collection; real owned copies remain distinct',()=>{
 const normal='/Lotus/Upgrades/Mods/Warframe/AvatarMissionSpecificResistanceIce';
 const expert='/Lotus/Upgrades/Mods/Warframe/Expert/AvatarMissionSpecificResistanceIceExpert';
 const intermediate='/Lotus/Upgrades/Mods/Warframe/Intermediate/AvatarMissionSpecificResistanceIceIntermediate';
 const subset=catalog.filter(m=>[normal,expert,intermediate].includes(m.id));
 assert.equal(subset.length,3);
 const build=(ranks:Record<string,Record<string,number>>,favorites:string[]=[])=>buildModPlan(subset,{upgradeCountsByRank:ranks,favorites},{useFavorites:true,goals:[]});
 assert.deepEqual(visiblePlannerMods(build({}).items).map(m=>m.id),[normal]);
 assert.equal(visiblePlannerMods(build({}).items,true).length,3);
 const owned=visiblePlannerMods(build({[expert]:{'5':1}}).items);
 assert.equal(owned.find(m=>m.id===expert)?.highestRank,5);
 assert.equal(owned.find(m=>m.id===normal)?.owned,0);
 assert.equal(visiblePlannerMods(build({},[intermediate]).items).length,2);
});
test('patched production catalog has bounded supported costs and distinct IDs',()=>{
 assert.equal(new Set(catalog.map(m=>m.id)).size,catalog.length);
 assert.ok(supported.length>1000);
 for(const row of supported){assert.ok(row.maximumRank>0&&row.maximumRank<=20);assert.ok(row.rarityMultiplier>=1&&row.rarityMultiplier<=4);assert.ok(!row.id.includes('/Railjack/'));}
});
test('real MOD metadata and rank snapshot produce exact full upgrade budget',()=>{
 const result=buildModPlan(catalog,{upgradeCountsByRank:{[mod.id]:{'0':1}},credits:1976436,playerProfile:{endo:40920}},{useFavorites:false,goals:[{id:mod.id,targetRank:10}]});
 assert.equal(result.plan.goals[0].status,'ready');assert.equal(result.plan.totalEndo,40920);
 assert.equal(buildModPlan(catalog,null,{useFavorites:false,goals:[{id:mod.id,targetRank:10}]}).plan.goals[0].status,'unknown');
});
test('favorites select supported targets and disregard manual reserves',()=>{
 const unsupported=catalog.find(row=>!row.upgradeSupported)!;
 const result=buildModPlan(catalog,{upgradeCountsByRank:{[mod.id]:{'0':1}},favorites:[mod.id,unsupported.id],credits:1976436,playerProfile:{endo:40920}},{useFavorites:true,goals:[],reservedEndo:1e9,reservedCredits:1e12});
 assert.equal(result.plan.goals.length,1);assert.equal(result.plan.goals[0].status,'ready');
 assert.throws(()=>buildModPlan(catalog,null,{useFavorites:false,goals:Array(101).fill({id:mod.id,targetRank:10})}));
});
test('all catalog MOD categories and rarities localize cleanly in Chinese and keep English labels',()=>{
 for(const category of new Set(catalog.map(m=>m.category))){
  const zh=modCategoryLabel(category,false);
  assert.ok(zh&&zh.trim().length>0,`missing zh label for ${category}`);
  assert.equal(modCategoryLabel(category,true),category);
 }
 assert.equal(modCategoryLabel('Tektolyst Artifact Mod',false),'构造圣物 MOD');
 assert.equal(modRarityLabel('Rare',false),'稀有');
 assert.equal(modRarityLabel('Legendary',false),'传说');
 assert.equal(modRarityTone('Rare'),'rare');
 assert.equal(modRarityTone('Legendary'),'legendary');
});
test('planner and sibling CSS style .searchInput wrappers and override global .primary on WikiLinks',()=>{
 const modCss=readFileSync(new URL('../src/modPlanner.css',import.meta.url),'utf8');
 assert.match(modCss,/\.modPlanTools>\.searchInput\{[^}]*flex:1/);
 assert.match(modCss,/\.modPlanDetails \.wikiLinks a\.primary\{[^}]*background:/);
 assert.match(modCss,/\.modPlanDetails \.modDetailSourceSearch/);
 const endoCss=readFileSync(new URL('../src/endoHelper.css',import.meta.url),'utf8');
 assert.match(endoCss,/\.endoToolbar>\.searchInput\{[^}]*flex:1/);
 const resCss=readFileSync(new URL('../src/resourceSources.css',import.meta.url),'utf8');
 assert.match(resCss,/\.resourceSourceBody \.wikiLinks a\.primary\{[^}]*background:/);
});

test('classifyModAcquisition and offline progress filtering keep missing/needed usable without live inventory',()=>{
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/Rifle/Serration',rarity:'Uncommon',sources:[{location:'Earth/Lith (Defense)',chance:7.69}]}),'star-chart');
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/Warframe/CondOverload',rarity:'Rare',sources:[{location:'Drekar Butcher',chance:0.02}]}),'enemy-activity');
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/Warframe/AlchemistPassiveAugmentCard',rarity:'Rare',sources:[]}),'syndicate');
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/Warframe/Expert/ContinuityExpert',rarity:'Legendary',sources:[]}),'primed');
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/Companion/CatbrowPrecept',rarity:'Rare',sources:[]}),'other');
 // Conclave-only drops do not misclassify as Star Chart
 assert.equal(classifyModAcquisition({id:'/Lotus/Upgrades/Mods/PvP/ConclaveMod',rarity:'Rare',sources:[{location:'Conclave',chance:5}]}),'other');
 assert.equal(modAcquisitionLabel('star-chart',false),'星图节点掉落');
 assert.equal(modAcquisitionLabel('star-chart',true),'Star Chart Drops');

 const best=bestModDropSummary({id:'/Lotus/Upgrades/Mods/Rifle/Serration',rarity:'Uncommon',sources:[{location:'Some Enemy',chance:50},{location:'Earth/Cetus (Bounty)',chance:15,rotation:'A'}]});
 assert.deepEqual(best,{location:'Earth/Cetus (Bounty)',chance:15,rotation:'A'});

 // Offline mode: missing & needed stay usable instead of returning 0 mods; owned honestly requires live inventory
 const unknownMod={known:false,owned:null,maxed:null};
 assert.equal(matchesModProgressFilter(unknownMod,'missing',false),true);
 assert.equal(matchesModProgressFilter(unknownMod,'needed',false),true);
 assert.equal(matchesModProgressFilter(unknownMod,'owned',false),false);
 // Live inventory synced: exact filtering applies
 assert.equal(matchesModProgressFilter({known:true,owned:0,maxed:0},'missing',true),true);
 assert.equal(matchesModProgressFilter({known:true,owned:2,maxed:0},'missing',true),false);
 assert.equal(matchesModProgressFilter({known:true,owned:2,maxed:0},'owned',true),true);
 assert.equal(matchesModProgressFilter({known:true,owned:1,maxed:1},'needed',true),false);
});

test('flawed and legacy MOD variants are labeled clearly, excluded from default planner/trade matching, and never duplicate obtainable MODs',()=>{
 const catalogJson=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf8')) as {items:{id:string;name:string;zh?:string;category:string}[]};
 const tradables=JSON.parse(readFileSync(new URL('../public/inventory-tradables.json',import.meta.url),'utf8')) as Record<string,string>;
 const catById=new Map(catalogJson.items.map(x=>[x.id,x]));

 // 1. Flawed & Legacy Stormbringer variants carry explicit suffixes while real Stormbringer/Primed/Galvanized stay clean
 const flawedId='/Lotus/Upgrades/Mods/Rifle/Beginner/WeaponElectricityDamageModBeginner';
 const legacyExpertId='/Lotus/Upgrades/Mods/Rifle/Expert/WeaponElectricityDamageModExpert';
 const realId='/Lotus/Upgrades/Mods/Rifle/WeaponElectricityDamageMod';
 const galvSteelId='/Lotus/Upgrades/Mods/Melee/Expert/WeaponCritChanceSPMod';

 assert.equal(classifyModVariant({id:flawedId,name:'Stormbringer',rarity:'Uncommon'}),'flawed');
 assert.equal(classifyModVariant({id:legacyExpertId,name:'Stormbringer',rarity:'Uncommon'}),'legacy');
 assert.equal(classifyModVariant({id:realId,name:'Stormbringer',rarity:'Uncommon'}),'standard');
 assert.equal(classifyModVariant({id:galvSteelId,name:'Galvanized Steel',rarity:'Rare'}),'standard');

 assert.equal(itemName({id:flawedId,name:'Stormbringer',zh:'暴风使者'},false),'暴风使者（瑕）');
 assert.equal(itemName({id:flawedId,name:'Stormbringer',zh:'暴风使者'},true),'Stormbringer (Flawed)');
 assert.equal(itemName({id:legacyExpertId,name:'Stormbringer',zh:'暴风使者'},false),'暴风使者（旧版）');
 assert.equal(itemName({id:realId,name:'Stormbringer',zh:'暴风使者'},false),'暴风使者');
 assert.equal(itemName({id:galvSteelId,name:'Galvanized Steel',zh:'镀层 斩铁'},false),'镀层 斩铁');

 // 2. Flawed/Legacy variants never claim Star Chart drops
 assert.equal(classifyModAcquisition({id:flawedId,rarity:'Uncommon',sources:[{location:'Earth/Lith',chance:10}]}),'legacy');
 assert.equal(bestModDropSummary({id:flawedId,rarity:'Uncommon',sources:[{location:'Earth/Lith',chance:10}]}),null);

 // 3. Zero tradable MODs are misclassified, and zero duplicate-name obtainable MODs exist in shipped data
 for(const id of Object.keys(tradables)){
  const c=catById.get(id);
  if(!c||c.category!=='mod')continue;
  const p=catalog.find(m=>m.id===id);
  assert.equal(classifyModVariant({id,name:c.name,rarity:p?.rarity}),'standard',`Tradable MOD ${id} misclassified`);
 }
 const obtainable=catalog.filter(m=>isObtainableMod({id:m.id,name:catById.get(m.id)?.name,rarity:m.rarity,hidden:m.hidden}));
 const seenNames=new Map<string,string>();
 for(const m of obtainable){
  const c=catById.get(m.id);
  const label=itemName(c?{...c,rarity:m.rarity}:{id:m.id,name:m.id,rarity:m.rarity},false);
  assert.equal(seenNames.has(label),false,`Duplicate obtainable MOD name "${label}": ${seenNames.get(label)} vs ${m.id}`);
  seenNames.set(label,m.id);
 }

 // 4. marketCatalogResolver always prefers the standard tradable MOD over trailing Flawed/Legacy variants
 const resolve=marketCatalogResolver([
  {id:realId,name:'Stormbringer',zh:'暴风使者',category:'mod'},
  {id:flawedId,name:'Stormbringer',zh:'暴风使者',category:'mod'},
  {id:legacyExpertId,name:'Stormbringer',zh:'暴风使者',category:'mod'},
 ]);
 assert.equal(resolve({slug:'stormbringer',name:'Stormbringer'})?.id,realId);
});
