import test from 'node:test';
import assert from 'node:assert/strict';
import {relicAcquisition} from '../src/relicAliases.ts';
import {builtComponentIdsByReward,ownedRelicRewards,rewardOwnedCount} from '../src/ownedRelicRewards.ts';
import type {Relic} from '../src/relicModel.ts';
const relic:Relic={id:'old',base:'Lith G12',name:'Lith G12 Intact',era:'Lith',refinement:'Intact',vaulted:true,rewards:[{id:'part',name:'Part',chance:2}]};
test('built components resolve their blueprint acquisition without inventing unrelated mappings',()=>{
 const sources={items:{frame:{parts:[{itemId:'part',ownedItemId:'built',quantity:1,drops:[]}]}},marketSlugs:{}};
 const inventory={counts:{old:3},complete:true};
 assert.equal(relicAcquisition([relic],'built',inventory,sources)[0].count,3);
 assert.equal(relicAcquisition([relic],'built',inventory,sources)[0].chance,2);
 assert.deepEqual(relicAcquisition([relic],'other',inventory,sources),[]);
});
test('item and crafting acquisition rows merge equivalent aliases and retain combined inventory',()=>{
 const rows=relicAcquisition([relic,{...relic,id:'new'}],'part',{counts:{old:2,new:3},complete:true});
 assert.equal(rows.length,1);assert.equal(rows[0].count,5);assert.equal(rows[0].chance,2);
 assert.deepEqual(rows[0].aliases,['old','new']);
});
test('acquisition keeps refinement choices, excludes unrelated rewards and preserves unknown quantities',()=>{
 const rows=[relic,{...relic,id:'new'},{...relic,id:'rad',refinement:'Radiant',rewards:[{id:'part',name:'Part',chance:10}]}];
 const result=relicAcquisition(rows,'part',{counts:{old:1,rad:2},complete:false});
 assert.equal(result.length,2);assert.equal(result[0].refinement,'Radiant');assert.equal(result[1].count,null);
 assert.deepEqual(relicAcquisition(rows,'unrelated',{counts:{},complete:true}),[]);
});
test('ownedRelicRewards sums duplicate Forma slot chances and rewardOwnedCount includes built ownedItemId',()=>{
 const forma='/Lotus/Types/Recipes/Components/FormaBlueprint';
 const mesoD1:Relic={id:'meso-d1',base:'Meso D1',name:'Meso D1 Intact',era:'Meso',refinement:'Intact',vaulted:true,rewards:[{id:forma,name:'Forma Blueprint',chance:11},{id:forma,name:'Forma Blueprint',chance:25.33}]};
 const map=ownedRelicRewards([mesoD1],{complete:true,counts:{'meso-d1':3}});
 assert.equal(map.get(forma)?.length,1);
 assert.equal(map.get(forma)?.[0].chance,36.33);
 const builtIds=builtComponentIdsByReward({items:{frost:{parts:[{itemId:'bp',ownedItemId:'built',quantity:1,drops:[]}]}},marketSlugs:{}});
 assert.equal(rewardOwnedCount({complete:true,counts:{built:1}},'bp',builtIds),1);
 assert.equal(rewardOwnedCount({complete:true,counts:{bp:2,built:1}},'bp',builtIds),3);
 assert.equal(rewardOwnedCount({complete:false,counts:{}},'bp',builtIds),null);
});
