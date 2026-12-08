import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import test from 'node:test';
import {artworkSources} from '../src/artworkModel.ts';
import {itemName} from '../src/itemNames.ts';
import {
 formatValencePercent,
 mergeVendorCatalogs,
 resolveValenceWeaponStatus,
 resolveVendorItem,
 vendorGroup,
 vendorId,
 vendorOwnedCount,
 type VendorItem,
 type VendorRelicRef,
} from '../src/vendorCatalogModel.ts';

test('removes only the outer store prefix, preserving glyph identifiers',()=>{
 assert.equal(vendorId('/Lotus/StoreItems/Types/StoreItems/AvatarImages/ImageBaroKiteer'),'/Lotus/Types/StoreItems/AvatarImages/ImageBaroKiteer');
});

test('groups Baro skins separately from weapons and mods',()=>{
 assert.equal(vendorGroup(undefined,'/Lotus/Upgrades/Skins/Necramech/EvilBaroNecramechSkin'),'cosmetics');
 assert.equal(vendorGroup({id:'x',name:'x',zh:'',image:'',category:'melee'},'x'),'weapons');
 assert.equal(vendorGroup({id:'x',name:'x',zh:'',image:'',category:'mod'},'x'),'mods');
 assert.equal(vendorGroup(undefined,'/Lotus/Types/StoreItems/AvatarImages/ImageBaroKiteer'),'cosmetics');
});

test('mergeVendorCatalogs retains mod card metadata from catalog.json and non-generic artwork/names from vendor-catalog.json',()=>{
 const merged=mergeVendorCatalogs<VendorItem>(
  [
   {id:'/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert',name:'Primed Flow',zh:'川流不息 Prime',image:'/reference/artwork/raw.png',category:'mod'},
   {id:'/Lotus/Types/Recipes/Components/FormaStanceBlueprint',name:'Stance Forma Blueprint',zh:'架式 Forma 蓝图',image:'/reference/artwork/653eed7a61c67d99e622a76f.png',category:'component'},
  ],
  [
   {id:'/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert',name:'Primed Flow',zh:'川流不息 Prime',image:'/reference/artwork/raw.png',category:'mod',mod:{cardImage:'/reference/mod-cards/primed-flow.webp'}},
   {id:'/Lotus/Types/Recipes/Components/FormaStanceBlueprint',name:'Blueprint',zh:'',image:'/reference/artwork/7103cbbb3146baadbd3ca506.png',category:'component'},
  ],
 );
 const primedFlow=merged.get('/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert');
 assert.equal(artworkSources(primedFlow)[0],'/reference/mod-cards/primed-flow.webp');

 const stanceForma=merged.get('/Lotus/Types/Recipes/Components/FormaStanceBlueprint');
 assert.equal(stanceForma?.name,'Stance Forma Blueprint');
 assert.equal(stanceForma?.zh,'架式 Forma 蓝图');
 assert.equal(stanceForma?.image,'/reference/artwork/653eed7a61c67d99e622a76f.png');
});

test('resolveVendorItem handles double StoreItems prefixes, future MPV bundles, and future relics without placeholders',()=>{
 const lookup=new Map<string,VendorItem>([
  ['/Lotus/Types/AvatarImages/AvatarImageLokiActionTwitch',{id:'/Lotus/Types/AvatarImages/AvatarImageLokiActionTwitch',name:'Verv Loki Glyph',zh:'热忱 Loki 浮印',image:'/reference/artwork/loki.png',category:'cosmetic'}],
  ['/Lotus/Powersuits/Xaku/XakuPrime',{id:'/Lotus/Powersuits/Xaku/XakuPrime',name:'Xaku Prime',zh:'Xaku Prime',image:'/reference/artwork/xaku-prime.png',category:'warframe'}],
  ['/Lotus/Powersuits/Lavos/LavosPrime',{id:'/Lotus/Powersuits/Lavos/LavosPrime',name:'Lavos Prime',zh:'Lavos Prime',image:'/reference/artwork/lavos-prime.png',category:'warframe'}],
 ]);
 const glyph=resolveVendorItem(lookup,'/Lotus/StoreItems/Types/StoreItems/AvatarImages/AvatarImageLokiActionTwitch');
 assert.equal(glyph?.zh,'热忱 Loki 浮印');
 assert.equal(glyph?.image,'/reference/artwork/loki.png');

 const single=resolveVendorItem(lookup,'/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVXakuPrimeSinglePack');
 assert.equal(single?.name,'Xaku Prime Pack');
 assert.equal(single?.zh,'Xaku Prime 组合包');
 assert.equal(single?.image,'/reference/artwork/xaku-prime.png');

 const dual=resolveVendorItem(lookup,'/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVXakuLavosPrimeDualPack');
 assert.equal(dual?.name,'Xaku & Lavos Prime Dual Pack');
 assert.equal(dual?.zh,'Xaku 和 Lavos Prime 双重组合包');
 assert.equal(dual?.image,'/reference/artwork/xaku-prime.png');

 const relic=resolveVendorItem(lookup,'/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionFutureVaultABronze');
 assert.equal(relic?.image,'/reference/relics/RelicAxiD.png');
 assert.equal(relic?.zh,'后纪遗物');
});

test('real vendor-catalog + catalog resolve Resurgence, Baro, and Teshin items to real on-disk game assets',()=>{
 const vendorDoc=JSON.parse(readFileSync(new URL('../public/vendor-catalog.json',import.meta.url),'utf-8')) as {items:VendorItem[]};
 const catalogDoc=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf-8')) as {items:VendorItem[]};
 const relicDoc=JSON.parse(readFileSync(new URL('../public/relic-catalog.json',import.meta.url),'utf-8')) as {items:VendorRelicRef[]};
 const lookup=mergeVendorCatalogs(vendorDoc.items,catalogDoc.items);
 const relics=new Map(relicDoc.items.map(r=>[r.id,r]));

 const mustResolve=[
  // Prime Resurgence current & evergreen packs, scenes, glyphs, palettes
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVSevagothPrimeSinglePack',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVSevagothHydroidPrimeDualPack',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVHydroidPrimeSinglePack',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVNavicPrimeSentAccessories',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVSpritsailPrimeArmorSet',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVNecraloidBundle',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVayasPrimeAccessories',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVAviaPrimeArmorSet',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVervArmorSet',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVervSentrexSentAccessories',
  '/Lotus/Types/StoreItems/Packages/OpulaArmourBundle',
  '/Lotus/Types/StoreItems/Packages/PrimeColorPackA',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVIridosArmorSet',
  '/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVoidTraceBundle',
  '/Lotus/Types/Game/ShipScenes/PrimeLisetFiligreeScene',
  '/Lotus/Types/Game/ShipScenes/CorpusShipScene',
  '/Lotus/StoreItems/Types/StoreItems/AvatarImages/AvatarImageLokiActionTwitch',
  '/Lotus/StoreItems/Types/StoreItems/AvatarImages/AvatarImageOctaviaActionTwitch',
  '/Lotus/StoreItems/Types/StoreItems/AvatarImages/AvatarImageSwitch2Glyph',
  '/Lotus/StoreItems/Types/StoreItems/SuitCustomizations/ColourPickerPrimeDayItemA',
  '/Lotus/StoreItems/Types/StoreItems/SuitCustomizations/ColourPickerTwitchItemC',
  // Baro Ki'Teer mods, boosters, Void Surplus
  '/Lotus/StoreItems/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert',
  '/Lotus/StoreItems/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert',
  '/Lotus/StoreItems/Upgrades/Mods/Rifle/EventSniperReloadDamageMod',
  '/Lotus/Types/StoreItems/Boosters/AffinityBoosterStoreItem',
  '/Lotus/Types/StoreItems/Boosters/CreditBoosterStoreItem',
  '/Lotus/Types/StoreItems/Boosters/ModDropChanceBoosterStoreItem',
  '/Lotus/Types/StoreItems/Boosters/ResourceDropChanceBoosterStoreItem',
  '/Lotus/StoreItems/Types/BoosterPacks/BaroTreasureBox',
  // Teshin Steel Path blueprints & Relic Pack
  '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinArmsBlueprint',
  '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinBodyBlueprint',
  '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinHeadBlueprint',
  '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinLegsBlueprint',
  '/Lotus/Types/Recipes/Components/FormaStanceBlueprint',
  '/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack',
 ];

 for(const rawId of mustResolve){
  const item=resolveVendorItem(lookup,rawId,relics);
  assert.ok(item,`expected vendor item to resolve: ${rawId}`);
  const zh=itemName(item,false);
  const en=itemName(item,true);
  assert.ok(zh&&zh!=='蓝图'&&!zh.startsWith('MPV'),`expected localized zh name for ${rawId}, got ${zh}`);
  assert.ok(en&&en!=='Blueprint'&&!en.startsWith('MPV'),`expected clean en name for ${rawId}, got ${en}`);
  const primary=artworkSources(item)[0];
  assert.ok(primary,`expected artwork for ${rawId}`);
  assert.notEqual(primary,'/reference/ui/question.png',`placeholder question.png for ${rawId}`);
  assert.notEqual(primary,'/mod-card-placeholder.svg',`placeholder mod card for ${rawId}`);
  assert.notEqual(primary,'/reference/artwork/7103cbbb3146baadbd3ca506.png',`generic blueprint placeholder for ${rawId}`);
  assert.ok(primary.startsWith('/reference/'),`expected local on-disk artwork for ${rawId}, got ${primary}`);
  assert.ok(existsSync(new URL('../public'+primary,import.meta.url)),`artwork missing on disk for ${rawId}: ${primary}`);
 }
});

test('vendorOwnedCount resolves across StoreItems prefixes and respects complete snapshots',()=>{
 const snap={
  complete:true,
  counts:{
   '/Lotus/Types/AvatarImages/AvatarImageLokiActionTwitch':1,
   '/Lotus/Types/Game/Projections/T1VoidProjectionSevagothHydroidVaultABronze':4,
  },
 };
 assert.equal(vendorOwnedCount(snap,'/Lotus/StoreItems/Types/StoreItems/AvatarImages/AvatarImageLokiActionTwitch'),1);
 assert.equal(vendorOwnedCount(snap,'/Lotus/StoreItems/Types/Game/Projections/T1VoidProjectionSevagothHydroidVaultABronze'),4);
 assert.equal(vendorOwnedCount(snap,'/Lotus/Types/UnownedItem'),0);
 assert.equal(vendorOwnedCount({complete:false,counts:{}},'/Lotus/Types/UnownedItem'),null);
 assert.equal(vendorOwnedCount(null,'/Lotus/Types/UnownedItem'),null);
});

test('resolveValenceWeaponStatus computes owned, mastered (rank 40), and highest warehouse progenitor valence',()=>{
 const tenetId='/Lotus/Weapons/Corpus/BoardExec/Primary/CrpBEArcaPlasmor/CrpBEArcaPlasmor';
 const codaId='/Lotus/Weapons/Infested/InfestedLich/LongGuns/CodaHema';
 const soldId='/Lotus/Weapons/Corpus/BoardExec/Secondary/CrpBECycron/CrpBECycron';
 const snap={
  complete:true,
  counts:{[tenetId]:2,[codaId]:1},
  ranks:{[tenetId]:40,[codaId]:32,[soldId]:40},
  progenitorBonuses:{
   [tenetId]:[{element:'Heat',percent:41.5},{element:'Toxin',percent:60.0}],
   [codaId]:[{element:'Magnetic',percent:54.2}],
  },
 };

 const tenet=resolveValenceWeaponStatus(snap,tenetId,tenetId,40);
 assert.equal(tenet.owned,true);
 assert.equal(tenet.ownedCount,2);
 assert.equal(tenet.mastered,true);
 assert.deepEqual(tenet.topBonus,{element:'Toxin',percent:60.0});
 assert.equal(tenet.bonuses.length,2);
 assert.equal(tenet.isMaxValence,true);

 const coda=resolveValenceWeaponStatus(snap,codaId,codaId,40);
 assert.equal(coda.owned,true);
 assert.equal(coda.mastered,false);
 assert.equal(coda.rank,32);
 assert.deepEqual(coda.topBonus,{element:'Magnetic',percent:54.2});
 assert.equal(coda.isMaxValence,false);

 const sold=resolveValenceWeaponStatus(snap,soldId,soldId,40);
 assert.equal(sold.owned,false);
 assert.equal(sold.mastered,true);
 assert.equal(sold.topBonus,null);

 assert.equal(formatValencePercent(60.0),'60%');
 assert.equal(formatValencePercent(54.24),'54.2%');
 assert.equal(formatValencePercent(25),'25%');

 for(const el of ['impact','heat','cold','electricity','toxin','magnetic','radiation']){
  assert.ok(existsSync(new URL(`../public/reference/ui/elements/${el}.png`,import.meta.url)),`missing element icon ${el}.png`);
 }
});
