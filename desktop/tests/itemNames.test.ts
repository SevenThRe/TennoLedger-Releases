import {test} from 'node:test';
import assert from 'node:assert/strict';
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
