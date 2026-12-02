import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 activeFilterEntries,
 classifyRelicRarity,
 clearFilters,
 compareFoundryItems,
 computeTooltipPosition,
 countActiveFilters,
 defaultFoundrySortDescending,
 foundryFilterChipLabel,
 readFoundrySort,
 type FoundrySortItem,
} from '../src/filterModel.ts';

test('countActiveFilters and activeFilterEntries track active tri-state filters in canonical order',()=>{
 const filters=clearFilters();
 assert.equal(countActiveFilters(filters),0);
 assert.deepEqual(activeFilterEntries(filters),[]);

 filters.favorite='yes';
 filters.prime='yes';
 filters.ready='no';
 assert.equal(countActiveFilters(filters),3);
 assert.deepEqual(activeFilterEntries(filters),[
  {key:'prime',value:'yes'},
  {key:'ready',value:'no'},
  {key:'favorite',value:'yes'},
 ]);

 filters.ready='all';
 assert.equal(countActiveFilters(filters),2);
 assert.deepEqual(activeFilterEntries(filters),[
  {key:'prime',value:'yes'},
  {key:'favorite',value:'yes'},
 ]);
});

test('foundryFilterChipLabel formats localized standalone and yes/no labels',()=>{
 assert.equal(foundryFilterChipLabel('prime','yes',false),'Prime');
 assert.equal(foundryFilterChipLabel('prime','no',false),'普通');
 assert.equal(foundryFilterChipLabel('prime','no',true),'Normal');
 assert.equal(foundryFilterChipLabel('mastered','yes',false),'已精通');
 assert.equal(foundryFilterChipLabel('mastered','no',true),'Unmastered');
 assert.equal(foundryFilterChipLabel('ready','yes',false),'可制造: 是');
 assert.equal(foundryFilterChipLabel('ready','no',true),'Ready to build: No');
 assert.equal(foundryFilterChipLabel('vaulted','yes',false),'入库: 是');
 assert.equal(foundryFilterChipLabel('incarnon','no',true),'Incarnon genesis: No');
 assert.equal(foundryFilterChipLabel('claimable','yes',false),'待领取');
 assert.equal(foundryFilterChipLabel('claimable','no',true),'Not claimable');
 assert.equal(foundryFilterChipLabel('crafting','yes',false),'锻造中');
 assert.equal(foundryFilterChipLabel('crafting','no',true),'Not crafting');
});

const sample=(overrides:Partial<FoundrySortItem>&{id:string;name:string}):FoundrySortItem=>({
 ready:null,
 owned:null,
 mastered:null,
 masteryReq:0,
 ...overrides,
});

test('compareFoundryItems sorts by Chinese and English locales with numeric awareness and deterministic ID tie-breaking',()=>{
 const enItems=[
  sample({id:'/b',name:'Mk10 Rifle'}),
  sample({id:'/a',name:'Mk2 Rifle'}),
  sample({id:'/c',name:'Ash Prime'}),
 ];
 const enAsc=[...enItems].sort((a,b)=>compareFoundryItems(a,b,{order:'name',descending:false,en:true}));
 assert.deepEqual(enAsc.map(i=>i.name),['Ash Prime','Mk2 Rifle','Mk10 Rifle']);
 const enDesc=[...enItems].sort((a,b)=>compareFoundryItems(a,b,{order:'name',descending:true,en:true}));
 assert.deepEqual(enDesc.map(i=>i.name),['Mk10 Rifle','Mk2 Rifle','Ash Prime']);

 const tied=[
  sample({id:'/z',name:'Same'}),
  sample({id:'/a',name:'Same'}),
 ];
 assert.deepEqual(
  [...tied].sort((a,b)=>compareFoundryItems(a,b,{order:'name',descending:false,en:true})).map(i=>i.id),
  ['/a','/z']
 );
 assert.deepEqual(
  [...tied].sort((a,b)=>compareFoundryItems(a,b,{order:'name',descending:true,en:true})).map(i=>i.id),
  ['/a','/z']
 );

 const zhItems=[
  sample({id:'/z1',name:'磁力'}),
  sample({id:'/z2',name:'艾什'}),
  sample({id:'/z3',name:'剧毒之触'}),
 ];
 const expectedZh=[...zhItems].map(i=>i.name).sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true,sensitivity:'base'}));
 const actualZh=[...zhItems].sort((a,b)=>compareFoundryItems(a,b,{order:'name',descending:false,en:false})).map(i=>i.name);
 assert.deepEqual(actualZh,expectedZh);
});

test('compareFoundryItems keeps unknown tri-state values last for ready, owned, and mastered in both directions',()=>{
 const rows=[
  sample({id:'/unknown',name:'Alpha',ready:null,owned:null,mastered:null}),
  sample({id:'/no',name:'Bravo',ready:false,owned:false,mastered:false}),
  sample({id:'/yes',name:'Charlie',ready:true,owned:true,mastered:true}),
 ];

 for(const order of ['ready','owned','mastered'] as const){
  const desc=[...rows].sort((a,b)=>compareFoundryItems(a,b,{order,descending:true,en:true}));
  assert.deepEqual(desc.map(r=>r.id),['/yes','/no','/unknown'],`${order} descending`);

  const asc=[...rows].sort((a,b)=>compareFoundryItems(a,b,{order,descending:false,en:true}));
  assert.deepEqual(asc.map(r=>r.id),['/no','/yes','/unknown'],`${order} ascending`);
 }
});

test('compareFoundryItems sorts masteryReq numerically and breaks ties by name',()=>{
 const rows=[
  sample({id:'/mr8b',name:'Zephyr',masteryReq:8}),
  sample({id:'/mr0',name:'Excalibur',masteryReq:0}),
  sample({id:'/mr15',name:'Akjagara Prime',masteryReq:15}),
  sample({id:'/mr8a',name:'Banshee',masteryReq:8}),
  sample({id:'/bad',name:'AAA Invalid',masteryReq:-1}),
 ];
 const desc=[...rows].sort((a,b)=>compareFoundryItems(a,b,{order:'masteryReq',descending:true,en:true}));
 assert.deepEqual(desc.map(r=>r.id),['/mr15','/mr8a','/mr8b','/mr0','/bad']);

 const asc=[...rows].sort((a,b)=>compareFoundryItems(a,b,{order:'masteryReq',descending:false,en:true}));
 assert.deepEqual(asc.map(r=>r.id),['/mr0','/mr8a','/mr8b','/mr15','/bad']);
});

test('readFoundrySort safely restores persisted sort preferences and rejects invalid input',()=>{
 assert.deepEqual(readFoundrySort(null),{order:'name',descending:false});
 assert.deepEqual(readFoundrySort('{invalid'),{order:'name',descending:false});
 assert.deepEqual(readFoundrySort(JSON.stringify({order:'bogus',descending:true})),{order:'name',descending:true});
 assert.deepEqual(readFoundrySort(JSON.stringify({order:'ready'})),{order:'ready',descending:true});
 assert.deepEqual(readFoundrySort(JSON.stringify({order:'masteryReq',descending:false})),{order:'masteryReq',descending:false});
 assert.equal(defaultFoundrySortDescending('name'),false);
 assert.equal(defaultFoundrySortDescending('ready'),true);
});

test('classifyRelicRarity distinguishes common, uncommon, and rare across refinements including Radiant',()=>{
 assert.equal(classifyRelicRarity(25.33,'Intact'),'common');
 assert.equal(classifyRelicRarity(11,'Intact'),'uncommon');
 assert.equal(classifyRelicRarity(2,'Intact'),'rare');
 assert.equal(classifyRelicRarity(23.33,'Exceptional'),'common');
 assert.equal(classifyRelicRarity(13,'Exceptional'),'uncommon');
 assert.equal(classifyRelicRarity(4,'Exceptional'),'rare');
 assert.equal(classifyRelicRarity(20,'Flawless'),'common');
 assert.equal(classifyRelicRarity(17,'Flawless'),'uncommon');
 assert.equal(classifyRelicRarity(6,'Flawless'),'rare');
 // Radiant silver (20%) exceeds bronze (16.67%).
 assert.equal(classifyRelicRarity(16.67,'Radiant'),'common');
 assert.equal(classifyRelicRarity(20,'Radiant'),'uncommon');
 assert.equal(classifyRelicRarity(10,'Radiant'),'rare');
 assert.equal(classifyRelicRarity(0,'Intact'),null);
 assert.equal(classifyRelicRarity(Number.NaN,'Intact'),null);
});

test('computeTooltipPosition prefers placing above anchor, flips below near top edge, and clamps inside viewport',()=>{
 const centered=computeTooltipPosition(
  {left:500,top:400,width:48,height:48},
  {width:300,height:160},
  {width:1280,height:800},
  10,
  8
 );
 assert.equal(centered.placement,'top');
 assert.equal(centered.left,374);
 assert.equal(centered.top,230);

 const nearTop=computeTooltipPosition(
  {left:500,top:40,width:48,height:48},
  {width:300,height:160},
  {width:1280,height:800},
  10,
  8
 );
 assert.equal(nearTop.placement,'bottom');
 assert.equal(nearTop.top,98);

 const nearRight=computeTooltipPosition(
  {left:1220,top:400,width:48,height:48},
  {width:300,height:160},
  {width:1280,height:800},
  10,
  8
 );
 assert.equal(nearRight.left,972);

 const nearLeft=computeTooltipPosition(
  {left:10,top:400,width:48,height:48},
  {width:300,height:160},
  {width:1280,height:800},
  10,
  8
 );
 assert.equal(nearLeft.left,8);
});

test('Collection.tsx uses ThemeSelect instead of native select and removes hover filter auto-close timer',()=>{
 const source=readFileSync(new URL('../src/Collection.tsx',import.meta.url),'utf8');
 assert.equal(/<select[\s>]/.test(source),false,'Collection.tsx must not contain native <select> elements');
 assert.equal(source.includes('deferFilterClose'),false,'Collection.tsx must not use flaky 200ms hover filter close timer');
 assert.equal(source.includes('FoundryFilterTrigger'),true);
 assert.equal(source.includes('FoundryFilterPanel'),true);
 assert.equal(source.includes('FoundryFilterSummary'),true);
 assert.equal(source.includes('foundryToolbarActions'),true);
 assert.equal(source.includes('FoundryPartTooltip'),true);
});

test('Foundry inline filter panel and single-row categories match AlecaFrame parity contract',()=>{
 const panelSource=readFileSync(new URL('../src/FoundryFilterPanel.tsx',import.meta.url),'utf8');
 const panelCss=readFileSync(new URL('../src/foundryFilterPanel.css',import.meta.url),'utf8');
 const categoriesSource=readFileSync(new URL('../src/FoundryCategories.tsx',import.meta.url),'utf8');

 assert.equal(panelSource.includes('useEscapeHandler'),true);
 assert.equal(panelSource.includes('pointerdown'),false,'inline filter panel must not close on outside pointerdown');
 assert.equal(panelSource.includes('foundryFilterPanel'),true);
 assert.equal(panelSource.includes('Close filters'),true);
 assert.equal(panelSource.includes('Filter foundry'),true);

 for(const key of ['prime','mastered','owned','vaulted','ready','enough','claimable','crafting','resurgence','used','favorite','helminth','shards','incarnon']){
  assert.equal(panelCss.includes(`.foundryFilterSymbol-${key}`),true,`missing symbol style for ${key}`);
 }

 assert.equal(categoriesSource.includes('foundryMore'),false,'FoundryCategories must render all categories inline without a More menu');
 assert.equal(categoriesSource.includes("'Arch'"),true,'English Archwing category should use compact Arch label');
});
