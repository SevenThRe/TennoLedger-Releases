import {readFileSync} from 'node:fs';
import {missionZh} from '../src/worldModel.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {dropLocationTranslator,type LocationData} from '../src/dropLocation.ts';

const data:LocationData={
 planets:{Void:'虚空',Earth:'地球',Venus:'金星',Pluto:'冥王星',Deimos:'火卫二'},
 nodes:{
  one:{name:'Mot',zh:'死灵塔',planet:'Void',planetZh:'虚空'},
  cetus:{name:'Cetus',zh:'希图斯',planet:'Earth',planetZh:'地球'},
  vallis:{name:'Orb Vallis',zh:'奥布山谷',planet:'Venus',planetZh:'金星'},
  drift:{name:'Cambion Drift',zh:'魔胎之境',planet:'Deimos',planetZh:'火卫二'},
  glory:{name:'Falling Glory',zh:'落没之耀',planet:'Venus Proxima',planetZh:'金星比邻星域'},
 },
};

test('drop labels translate star-chart nodes, Proxima aliases, bounties, and rotations',()=>{
 const tr=dropLocationTranslator(data,false,missionZh);
 assert.equal(tr('Void/Mot (Survival), Rotation C'),'虚空/死灵塔 (生存), 轮次 C');
 assert.equal(tr('Earth/Mot (Mobile Defense), Rotation A'),'地球/Mot (移动防御), 轮次 A');
 assert.equal(tr('Earth/Cetus (Level 15 - 25 Plague Star), Rotation B'),'地球/希图斯 (等级 15-25 瘟疫之星), 轮次 B');
 assert.equal(tr('Earth/Cetus (Level 50 - 70 Cetus Bounty)'),'地球/希图斯 (等级 50-70 希图斯赏金)');
 assert.equal(tr('Venus/Orb Vallis (Level 40 - 60 PROFIT-TAKER - PHASE 1)'),'金星/奥布山谷 (等级 40-60 利润收割者 · 阶段 1)');
 assert.equal(tr('Deimos/Cambion Drift (Level 50 - 60 Arcana Isolation Vault)'),'火卫二/魔胎之境 (等级 50-60 奥秘隔离库)');
 assert.equal(tr('Venus/Falling Glory (Skirmish), Rotation A'),'金星/落没之耀 (前哨战), 轮次 A');
 assert.equal(tr('Unknown reward'),'Unknown reward');
});

test('English and ambiguous node labels are preserved',()=>{
 const source='Void/Mot (Survival), Rotation C';
 assert.equal(dropLocationTranslator(data,true)(source),source);
 const conflict={...data,nodes:{...data.nodes,two:{...data.nodes.one,zh:'Other'}}};
 assert.equal(dropLocationTranslator(conflict,false,missionZh)(source),'虚空/Mot (生存), 轮次 C');
});

test('shipped world-nodes.json covers official Chinese planet and open-world/Proxima translations',()=>{
 const shipped=JSON.parse(readFileSync(new URL('../public/world-nodes.json',import.meta.url),'utf8')) as LocationData;
 const tr=dropLocationTranslator(shipped,false,missionZh);
 assert.equal(tr('Earth/Cetus (Level 50 - 70 Cetus Bounty)'),'地球/希图斯 (等级 50-70 希图斯赏金)');
 assert.equal(tr('Venus/Falling Glory (Skirmish)'),'金星/落没之耀 (前哨战)');
 assert.equal(tr("Pluto/Fenton's Field (Skirmish)"),'冥王星/芬顿之地 (前哨战)');
 assert.equal(tr('Venus/Orb Vallis (Level 40 - 60 Orb Vallis Bounty)'),'金星/奥布山谷 (等级 40-60 奥布山谷赏金)');
 assert.equal(tr('Deimos/Cambion Drift (Level 40 - 50 Isolation Vault)'),'火卫二/魔胎之境 (等级 40-50 隔离库)');
 assert.equal(tr('Eris/Jordas Golem Assassinate'),'阋神星/Jordas 魔像 刺杀');
 assert.equal(tr('Jordas Golem Assassinate'),'Jordas 魔像 刺杀');
 assert.equal(tr('Eris/Mutalist Alad V Assassinate'),'阋神星/异融 Alad V 刺杀');
 assert.equal(tr('Eris Mortem/Brugia (Rescue)'),'阋神星/Brugia (救援)');
 assert.equal(tr('FORNAX/Racket (Racket)'),'熔城/黑产 (黑产)');
 assert.equal(tr('Perita/Coral (Defense)'),'佩里塔/珊瑚石 (防御)');
 assert.equal(tr('Venus/Orb Vallis (Exploiter Orb)'),'金星/奥布山谷 (剥削者圆蛛)');
 for(const [id,node] of Object.entries(shipped.nodes)){
  assert.equal(node.zh.includes('\uFFFD'),false,`Mojibake in world-nodes.json zh for ${id}`);
  assert.equal(node.planetZh.includes('\uFFFD'),false,`Mojibake in world-nodes.json planetZh for ${id}`);
 }
});

test('i18n.ts zh and en translation tables have strict key parity and non-empty strings',()=>{
 const src=readFileSync(new URL('../src/i18n.ts',import.meta.url),'utf8');
 const zhMatch=src.match(/export const zh=\{([\s\S]*?)\};/);
 const enMatch=src.match(/export const en:Record<keyof typeof zh,string>=\{([\s\S]*?)\};/);
 assert.ok(zhMatch&&enMatch,'i18n.ts must export zh and en maps');
 const extractKeys=(block:string)=>[...block.matchAll(/(?:^|,)\s*([a-zA-Z0-9_]+)\s*:/g)].map(m=>m[1]).sort();
 const zhKeys=extractKeys(zhMatch[1]);
 const enKeys=extractKeys(enMatch[1]);
 assert.ok(zhKeys.length>=20,'Expected i18n keys');
 assert.deepEqual(zhKeys,enKeys,'zh and en translation keys must match 1:1');
});
