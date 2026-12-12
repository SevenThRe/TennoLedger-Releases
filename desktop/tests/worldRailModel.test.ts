import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 WORLD_RAIL_COLLAPSED_KEY,
 groupRailFissures,
 railTime,
 readWorldRailCollapsed,
 worldResetTimes,
 writeWorldRailCollapsed,
} from '../src/worldRailModel.ts';
import {FISSURE_RULE_MODES,matchesFissure,missionZh,type WorldEvent} from '../src/worldModel.ts';
test('fissures group by relic tier, retaining mission order and unknown groups',()=>{
 const rows=[['a','Axi'],['b','Lith'],['c','Axi'],['d','Omnia'],['e','unknown']].map(([id,tier])=>({id,tier} as WorldEvent));
 assert.deepEqual(groupRailFissures(rows).map(g=>[g.tier,g.missions.map(m=>m.id)]),[['lith',['b']],['axi',['a','c']],['omnia',['d']],['unknown',['e']]]);
});
test('FISSURE_RULE_MODES contains only valid world-nodes mission types with unique zh labels',()=>{
 const worldNodes=JSON.parse(readFileSync(new URL('../public/world-nodes.json',import.meta.url),'utf8')).nodes as Record<string,{missionType?:string}>;
 const validModes=new Set(Object.values(worldNodes).map(n=>n.missionType).filter(Boolean));
 const invalid=FISSURE_RULE_MODES.filter(mode=>!validModes.has(mode));
 assert.deepEqual(invalid,[]);
 const seenZh=new Set<string>();
 for(const mode of FISSURE_RULE_MODES){
  const zh=missionZh[mode];
  assert.ok(zh,`missing missionZh for ${mode}`);
  assert.equal(seenZh.has(zh),false,`duplicate zh label ${zh} for ${mode}`);
  seenZh.add(zh);
 }
 assert.equal(matchesFissure({id:'1',kind:'fissure',nodeId:'SolNode1',node:'E Prime',planet:'Earth',missionType:'Extermination',faction:'Grineer',tier:'Lith',steelPath:false,activation:'',expiry:'',rewards:[],predicted:false},{id:'r1',type:'all',mode:'Exterminate',location:'all',steelPath:'all'}),true);
});
test('sortie follows Eastern noon in both seasons and across DST transition',()=>{
 for(const [now,expiry] of [['2026-07-01T15:00:00Z','2026-07-01T16:00:00Z'],['2026-01-01T15:00:00Z','2026-01-01T17:00:00Z'],['2026-10-31T17:00:00Z','2026-11-01T17:00:00Z'],['2026-03-07T18:00:00Z','2026-03-08T16:00:00Z']])assert.equal(new Date(worldResetTimes(Date.parse(now)).sortie).toISOString(),new Date(expiry).toISOString());
 const reset=worldResetTimes(Date.parse('2026-10-25T18:00:00Z'));
 assert.equal(new Date(reset.weekly).toISOString(),'2026-10-26T00:00:00.000Z');
 assert.equal(new Date(reset.daily).toISOString(),'2026-10-26T00:00:00.000Z');
 assert.equal(railTime('invalid',0),'—');
 assert.equal(railTime(90061000,0),'1d 1h');
 assert.equal(railTime(359000,0),'5m 59s');
});
test('WorldRail stays expanded by default on foundry, mastery, inventory, and routine pages',()=>{
 const store=new Map<string,string>([[WORLD_RAIL_COLLAPSED_KEY,'true']]);
 const storage={
  getItem:(k:string)=>store.get(k)??null,
  setItem:(k:string,v:string)=>{store.set(k,v);},
  removeItem:(k:string)=>{store.delete(k);},
 };
 for(const page of ['foundry','mastery','inventory','routine']){
  assert.equal(readWorldRailCollapsed(storage,page),false,`${page} must start expanded despite legacy global collapse`);
  writeWorldRailCollapsed(storage,page,true);
  assert.equal(readWorldRailCollapsed(storage,page),false,`${page} must not stay collapsed across navigation`);
 }
 writeWorldRailCollapsed(storage,'rivens',true);
 assert.equal(readWorldRailCollapsed(storage,'rivens'),true);
 assert.equal(readWorldRailCollapsed(storage,'analytics'),false);
 assert.equal(readWorldRailCollapsed(storage,'foundry'),false);
 assert.equal(readWorldRailCollapsed(storage,'mastery'),false);
 writeWorldRailCollapsed(storage,'rivens',false);
 assert.equal(readWorldRailCollapsed(storage,'rivens'),false);
 assert.equal(store.has(WORLD_RAIL_COLLAPSED_KEY),false);
});
test('CollectionWorldLayout eagerly imports world.css before foundryLayout.css so grid layout loads at startup',()=>{
 const layoutSrc=readFileSync(new URL('../src/CollectionWorldLayout.tsx',import.meta.url),'utf8');
 const worldCssPos=layoutSrc.indexOf("import './world.css';");
 const foundryCssPos=layoutSrc.indexOf("import './foundryLayout.css';");
 assert.ok(worldCssPos>=0,'CollectionWorldLayout must eagerly import ./world.css');
 assert.ok(foundryCssPos>worldCssPos,'./world.css must load before ./foundryLayout.css');
 const worldCss=readFileSync(new URL('../src/world.css',import.meta.url),'utf8');
 assert.match(worldCss,/\.collectionWorldLayout\{display:grid;grid-template-columns:minmax\(0,1fr\) 332px/);
});
