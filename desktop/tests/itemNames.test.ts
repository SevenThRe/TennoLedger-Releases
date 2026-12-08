import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {itemName,craftingNames} from '../src/itemNames.ts';

test('blueprint owners already carrying the suffix do not duplicate it',()=>{
 const items=new Map([
  ['forma',{id:'forma',name:'Forma Blueprint',zh:'Forma 蓝图',recipe:{parts:[{itemId:'bp'}]}}],
  ['bp',{id:'bp',name:'Blueprint',zh:''}],
 ]);
 assert.equal(craftingNames(items,true)('bp'),'Forma Blueprint');
 assert.equal(craftingNames(items)('bp'),'Forma 蓝图');
});
test('component labels share Chinese fallback without overriding full catalog translations',()=>{
 assert.equal(itemName({name:'Blueprint',zh:''}),'蓝图');
 assert.equal(itemName({name:'Systems',zh:'�'}),'系统');
 assert.equal(itemName({name:'Blade',zh:'战刃 Prime 刀刃'}),'战刃 Prime 刀刃');
 assert.equal(itemName({name:'Blueprint',zh:'蓝图'},true),'Blueprint');
});
test('nested recipes qualify generic parts by their own weapon instead of the tree root',()=>{
 const items=new Map([
  ['root',{id:'root',name:'Combined',zh:'组合武器',recipe:{parts:[{itemId:'child'},{itemId:'root-bp'}]}}],
  ['child',{id:'child',name:'Child',zh:'子武器',recipe:{parts:[{itemId:'child-bp'}]}}],
  ['root-bp',{id:'root-bp',name:'Blueprint',zh:''}],
  ['child-bp',{id:'child-bp',name:'Blueprint',zh:''}],
 ]);
 const name=craftingNames(items);
 assert.equal(name('root-bp'),'组合武器 蓝图');
 assert.equal(name('child-bp'),'子武器 蓝图');
 assert.equal(craftingNames(items,true)('child-bp'),'Child Blueprint');
});
test('shared parts never acquire a guessed owner name',()=>{
 const items=new Map([
  ['a',{id:'a',name:'A',recipe:{parts:[{itemId:'part'}]}}],
  ['b',{id:'b',name:'B',recipe:{parts:[{itemId:'part'}]}}],
  ['part',{id:'part',name:'Link'}],
 ]);
 assert.equal(craftingNames(items)('part'),'连接器');
});
test('bow limbs, sentinel parts, and melee parts with spaces qualify with their Prime parent',()=>{
 const items=new Map([
  ['ballistica',{id:'ballistica',name:'Ballistica Prime',zh:'布里斯提卡 Prime',recipe:{parts:[{itemId:'b_up'}]}}],
  ['b_up',{id:'b_up',name:'Upper Limb',zh:'上弓臂'}],
  ['daikyu',{id:'daikyu',name:'Daikyu Prime',zh:'大久和弓 Prime',recipe:{parts:[{itemId:'d_lo'}]}}],
  ['d_lo',{id:'d_lo',name:'Lower Limb',zh:'下弓臂'}],
  ['glaive',{id:'glaive',name:'Glaive Prime',zh:'战刃 Prime',recipe:{parts:[{itemId:'g_disc'}]}}],
  ['g_disc',{id:'g_disc',name:'Disc',zh:'圆盘'}],
  ['carrier',{id:'carrier',name:'Carrier Prime',zh:'搬运者 Prime',recipe:{parts:[{itemId:'c_car'},{itemId:'c_cer'}]}}],
  ['c_car',{id:'c_car',name:'Carapace',zh:'外壳'}],
  ['c_cer',{id:'c_cer',name:'Cerebrum',zh:'头部'}],
 ]);
 const zh=craftingNames(items,false),en=craftingNames(items,true);
 assert.equal(zh('b_up'),'布里斯提卡 Prime 上弓臂');
 assert.equal(en('b_up'),'Ballistica Prime Upper Limb');
 assert.equal(zh('d_lo'),'大久和弓 Prime 下弓臂');
 assert.equal(en('d_lo'),'Daikyu Prime Lower Limb');
 assert.equal(zh('g_disc'),'战刃 Prime 圆盘');
 assert.equal(zh('c_car'),'搬运者 Prime 外壳');
 assert.equal(zh('c_cer'),'搬运者 Prime 头部');
});

test('plural weapon parts and Chinese-bare parts with English owner prefix qualify cleanly',()=>{
 const items=new Map([
  ['decurion',{id:'decurion',name:'Dual Decurion',zh:'什长双枪',recipe:{parts:[{itemId:'dec_b'},{itemId:'dec_r'}]}}],
  ['dec_b',{id:'dec_b',name:'Decurion Barrel',zh:'枪管'}],
  ['dec_r',{id:'dec_r',name:'Decurion Receiver',zh:'枪机'}],
  ['vipers',{id:'vipers',name:'Twin Vipers Wraith',zh:'双子蝰蛇·亡魂',recipe:{parts:[{itemId:'vip_b'},{itemId:'vip_r'}]}}],
  ['vip_b',{id:'vip_b',name:'Barrels',zh:'枪管'}],
  ['vip_r',{id:'vip_r',name:'Receivers',zh:'枪机'}],
 ]);
 const zh=craftingNames(items,false),en=craftingNames(items,true);
 assert.equal(zh('dec_b'),'什长双枪 枪管');
 assert.equal(en('dec_b'),'Decurion Barrel');
 assert.equal(zh('dec_r'),'什长双枪 枪机');
 assert.equal(zh('vip_b'),'双子蝰蛇·亡魂 枪管');
 assert.equal(en('vip_b'),'Twin Vipers Wraith Barrels');
 assert.equal(zh('vip_r'),'双子蝰蛇·亡魂 枪机');
 assert.equal(en('vip_r'),'Twin Vipers Wraith Receivers');
});

test('all tradable weapon and warframe stocks/barrels/receivers in catalog resolve with owner names',()=>{
 const catalog=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf8')) as {items:{id:string;name:string;zh?:string;category:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]}[]};
 const tradables=JSON.parse(readFileSync(new URL('../public/inventory-tradables.json',import.meta.url),'utf8')) as Record<string,string>;
 const byId=new Map(catalog.items.map(i=>[i.id,i]));
 const zh=craftingNames(byId,false),en=craftingNames(byId,true);
 const bareParts=new Set(['枪托','枪管','枪机','Stock','Barrel','Receiver','Stocks','Barrels','Receivers']);
 for(const id of Object.keys(tradables)){
  const item=byId.get(id);
  if(!item||item.category!=='component')continue;
  assert.equal(bareParts.has(zh(id)),false,`Bare ZH component name for ${id}: ${zh(id)}`);
  assert.equal(bareParts.has(en(id)),false,`Bare EN component name for ${id}: ${en(id)}`);
 }
});

test('itemName strips raw Warframe markup tags and collapses duplicated prefixes across catalog.json',()=>{
 assert.equal(itemName({name:'Onorix',zh:'<ARCHWING> 奥努里克斯'},false),'奥努里克斯');
 assert.equal(itemName({name:'<ARCHWING> Onorix',zh:'<ARCHWING> 奥努里克斯'},true),'Onorix');
 assert.equal(itemName({name:'Odonata Prime Systems Blueprint',zh:'<ARCHWING> 陨蜓 Prime 陨蜓 Prime 系统 蓝图'},false),'陨蜓 Prime 系统 蓝图');
 assert.equal(itemName({name:'Amesha Systems Blueprint',zh:'<ARCHWING> 圣使 圣使 系统 蓝图'},false),'圣使 系统 蓝图');
 assert.equal(itemName({name:'<SHARD_BLUE_SIMPLE> Azure Archon Shard',zh:'<SHARD_BLUE_SIMPLE>蔚蓝执刑官源力石'},false),'蔚蓝执刑官源力石');
 assert.equal(itemName({name:'Mandachord Mandachord Body',zh:'曼达和弦琴 琴身'},true),'Mandachord Body');

 const catalog=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf8')) as {items:{id:string;name:string;zh?:string}[]};
 const dupPrefix=/^(\S+(?:\s+Prime)?)\s+\1(?=\s)/;
 for(const item of catalog.items){
  const enLabel=itemName(item,true);
  const zhLabel=itemName(item,false);
  assert.doesNotMatch(enLabel,/<[^>]+>/,`Raw markup tag in resolved EN name for ${item.id}: ${enLabel}`);
  assert.doesNotMatch(zhLabel,/<[^>]+>/,`Raw markup tag in resolved ZH name for ${item.id}: ${zhLabel}`);
  assert.doesNotMatch(enLabel,dupPrefix,`Duplicate prefix in resolved EN name for ${item.id}: ${enLabel}`);
  assert.doesNotMatch(zhLabel,dupPrefix,`Duplicate prefix in resolved ZH name for ${item.id}: ${zhLabel}`);
 }
});

test('Requiem relic rewards resolve full blueprint, Ayatan Star, and Riven Sliver names',()=>{
 const catalog=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf8')) as {items:{id:string;name:string;zh?:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]}[]};
 const byId=new Map(catalog.items.map(i=>[i.id,i]));
 const zh=craftingNames(byId,false),en=craftingNames(byId,true);
 assert.equal(zh('/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint'),'武器特殊功能槽连接器 蓝图');
 assert.equal(en('/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint'),'Exilus Weapon Adapter Blueprint');
 assert.equal(zh('/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB'),'阿耶檀识琥珀星');
 assert.equal(en('/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB'),'Ayatan Amber Star');
 assert.equal(zh('/Lotus/Types/Items/MiscItems/RivenFragment'),'裂罅碎块');
 assert.equal(en('/Lotus/Types/Items/MiscItems/RivenFragment'),'Riven Sliver');
});

test('localized bare weapon part nouns like 锤头 and 弓身 qualify with their unique parent across catalog.json',()=>{
 const catalog=JSON.parse(readFileSync(new URL('../public/catalog.json',import.meta.url),'utf8')) as {items:{id:string;name:string;zh?:string;category:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]}[]};
 const byId=new Map(catalog.items.map(i=>[i.id,i]));
 const zh=craftingNames(byId,false),en=craftingNames(byId,true);
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/FragorPrimeHead'),'重击巨锤 Prime 锤头');
 assert.equal(en('/Lotus/Types/Recipes/Weapons/WeaponParts/FragorPrimeHead'),'Fragor Prime Head');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/VolnusPrimeHead'),'创伤 Prime 锤头');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeBowGrip'),'帕里斯 Prime 弓身');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeHikouHolster'),'飞扬 Prime 镖袋');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeHikouStars'),'飞扬 Prime 星镖');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/KogakePrimeBoot'),'科加基 Prime 靴子');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/PrimeVenkaClawsGauntlet'),'凯旋之爪 Prime 手套');
 assert.equal(zh('/Lotus/Types/Recipes/Weapons/WeaponParts/GrnGhoulSawBlade'),'尸鬼电锯 锯片');
});
