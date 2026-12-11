import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {availableInventoryGroups,matchesInventoryFilters,modEquippedState,type InventoryFacts} from '../src/inventoryFiltersModel.ts';
import {
 buildListedBySlug,
 countOverlisted,
 isOverlistedRow,
 matchesSaleFilter,
 matchesSaleFilterMode,
 relicListedCount,
 resolveListedForItem,
 type SaleFilterRow,
} from '../src/saleFilter.ts';
import {relicOwned} from '../src/relicAliases.ts';
import {refinementLabel,relicEraLabel} from '../src/relicLabels.ts';
import {searchText} from '../src/searchText.ts';
import {inventoryEstimate,saleValuation} from '../src/saleValuation.ts';
import {isRelicFavorite} from '../src/relicFavorites.ts';
import {isInventoryAvailable} from '../src/resourceDemand.ts';

const baseFacts:InventoryFacts={
 itemOwned:true,
 copies:2,
 vaulted:false,
 listed:0,
 prime:false,
 favorite:false,
 price:12,
 completeSet:null,
 rank:5,
 equipped:null,
};

function loadTsx(relativePath:string,mocks:Record<string,unknown>){
 const source=readFileSync(new URL(relativePath,import.meta.url),'utf8').replace(/\bimport\.meta\.env\.DEV\b/g,'false');
 const transpiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 const exports:Record<string,any>={};
 vm.runInNewContext(transpiled,{
  exports,
  require:(name:string)=>{
   if(name==='react')return React;
   if(name==='react/jsx-runtime')return jsx;
   if(name.endsWith('.css'))return {};
   if(Object.hasOwn(mocks,name))return mocks[name];
   throw Error(`Unexpected require in ${relativePath}: ${name}`);
  },
 });
 return exports;
}

test('modEquippedState resolves equipped/unequipped accurately without faking unread snapshots',()=>{
 const usedBy={'/Lotus/Mods/Serration':['/Lotus/Weapons/BratonPrime'],'/Lotus/Mods/Blank':['']};
 assert.equal(modEquippedState('/Lotus/Mods/Serration',usedBy,true),true);
 assert.equal(modEquippedState('/Lotus/Mods/Serration',usedBy,false),true);
 assert.equal(modEquippedState('/Lotus/Mods/Vitality',usedBy,true),false);
 assert.equal(modEquippedState('/Lotus/Mods/Blank',usedBy,true),false);
 assert.equal(modEquippedState('/Lotus/Mods/Vitality',usedBy,false),null);
 assert.equal(modEquippedState('/Lotus/Mods/Vitality',{},true),false);
 assert.equal(modEquippedState('/Lotus/Mods/Vitality',{},false),null);
 assert.equal(modEquippedState('/Lotus/Mods/Serration',undefined,true),null);
 assert.equal(modEquippedState('/Lotus/Mods/Serration',null,true),null);

 assert.equal(matchesInventoryFilters({equipped:'yes'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Serration',usedBy,true)}),true);
 assert.equal(matchesInventoryFilters({equipped:'no'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Serration',usedBy,true)}),false);
 assert.equal(matchesInventoryFilters({equipped:'no'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Vitality',usedBy,true)}),true);
 assert.equal(matchesInventoryFilters({equipped:'yes'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Vitality',usedBy,true)}),false);
 assert.equal(matchesInventoryFilters({equipped:'no'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Vitality',undefined,true)}),false);
 assert.equal(matchesInventoryFilters({equipped:'no'},{...baseFacts,equipped:modEquippedState('/Lotus/Mods/Vitality',usedBy,false)}),false);
});

test('buildListedBySlug aggregates sell orders across categories and keeps unverified state null',()=>{
 assert.equal(buildListedBySlug(null,[]),null);
 assert.equal(buildListedBySlug([],null),null);
 const empty=buildListedBySlug([],[]);
 assert.ok(empty instanceof Map);
 assert.equal(empty.size,0);

 const market=[
  {id:'m1',slug:'serration'},
  {id:'m2',slug:'lith_a1_relic'},
  {id:'m3',slug:'arcane_energize'},
  {id:'dup',slug:'ambiguous_a'},
  {id:'dup',slug:'ambiguous_b'},
 ];
 const orders=[
  {id:'o1',itemId:'m1',type:'sell',quantity:2},
  {id:'o1',itemId:'m1',type:'sell',quantity:99},
  {id:'o2',itemId:'m1',type:'sell',quantity:3,visible:false},
  {id:'o3',itemId:'m1',type:'buy',quantity:5},
  {id:'o4',itemId:'m2',type:'sell',quantity:4},
  {id:'o5',type:'sell',quantity:1,item:{id:'m3',slug:'Arcane_Energize'}},
  {id:'o6',itemId:'dup',type:'sell',quantity:2},
  {id:'o7',itemId:'m2',type:'sell',quantity:0},
 ];
 const listed=buildListedBySlug(market,orders)!;
 assert.equal(listed.get('serration'),5);
 assert.equal(listed.get('lith_a1_relic'),4);
 assert.equal(listed.get('arcane_energize'),1);
 assert.equal(listed.has('ambiguous_a'),false);
 assert.equal(listed.has('ambiguous_b'),false);
});

test('resolveListedForItem and relicListedCount cover components, mods, arcanes, sets and relics',()=>{
 const safety=new Map([
  ['/Lotus/Parts/AshSystems',{listedForSale:3}],
  ['/Lotus/Parts/AshChassis',{listedForSale:0}],
 ]);
 const listedBySlug=new Map([
  ['serration',2],
  ['arcane_energize',1],
  ['lith_a1_relic',4],
  ['ash_prime_set',1],
 ]);
 const tradeSlugs={
  '/Lotus/Mods/Serration':'serration',
  '/Lotus/Arcanes/Energize':'arcane_energize',
  '/Lotus/Mods/Vitality':'vitality',
 };

 assert.equal(resolveListedForItem('/Lotus/Parts/AshSystems',safety,listedBySlug,tradeSlugs),3);
 assert.equal(resolveListedForItem('/Lotus/Parts/AshChassis',safety,listedBySlug,tradeSlugs),0);
 assert.equal(resolveListedForItem('/Lotus/Mods/Serration',safety,listedBySlug,tradeSlugs),2);
 assert.equal(resolveListedForItem('/Lotus/Arcanes/Energize',safety,listedBySlug,tradeSlugs),1);
 assert.equal(resolveListedForItem('/Lotus/Mods/Vitality',safety,listedBySlug,tradeSlugs),0);
 assert.equal(resolveListedForItem('/Lotus/Sets/AshPrime',safety,listedBySlug,tradeSlugs,'ash_prime_set'),1);
 assert.equal(resolveListedForItem('/Lotus/Mods/Unmapped',safety,listedBySlug,tradeSlugs),0);
 assert.equal(resolveListedForItem('/Lotus/Mods/Serration',safety,null,tradeSlugs),null);

 assert.equal(relicListedCount('lith_a1_relic',listedBySlug),4);
 assert.equal(relicListedCount('meso_b2_relic',listedBySlug),0);
 assert.equal(relicListedCount(null,listedBySlug),0);
 assert.equal(relicListedCount('lith_a1_relic',null),null);
});

test('3-state SaleFilterMode distinguishes all, safe, and overlisted while keeping legacy matchesSaleFilter',()=>{
 const rows=new Map<string,Partial<SaleFilterRow>&{owned?:number}>([
  ['spare',{owned:4,safeToSell:3,listedForSale:1,safeToList:2}],
  ['exact',{owned:2,safeToSell:2,listedForSale:2,safeToList:0}],
  ['overlisted',{owned:2,safeToSell:1,listedForSale:2,safeToList:0}],
  ['overlistedZeroSafe',{owned:1,safeToSell:0,listedForSale:1,safeToList:0}],
  ['unownedOverlisted',{owned:0,safeToSell:0,listedForSale:1,safeToList:0}],
  ['unknownListing',{owned:3,safeToSell:2,listedForSale:null,safeToList:null}],
  ['unknownCraft',{owned:3,safeToSell:null,listedForSale:2,safeToList:null}],
  ['invalid',{owned:2,safeToSell:NaN,listedForSale:2,safeToList:NaN}],
 ]);

 for(const id of [...rows.keys(),'missing']){
  assert.equal(matchesSaleFilterMode(id,'all',rows),true);
 }

 assert.equal(matchesSaleFilterMode('spare','safe',rows),true);
 assert.equal(matchesSaleFilter('spare',true,rows as any),true);
 for(const id of ['exact','overlisted','overlistedZeroSafe','unknownListing','unknownCraft','invalid','missing']){
  assert.equal(matchesSaleFilterMode(id,'safe',rows),false);
  assert.equal(matchesSaleFilter(id,true,rows as any),false);
 }

 assert.equal(isOverlistedRow(rows.get('overlisted')),true);
 assert.equal(isOverlistedRow(rows.get('overlistedZeroSafe')),true);
 assert.equal(matchesSaleFilterMode('overlisted','overlisted',rows),true);
 assert.equal(matchesSaleFilterMode('overlistedZeroSafe','overlisted',rows),true);
 for(const id of ['spare','exact','unknownListing','unknownCraft','invalid','missing']){
  assert.equal(matchesSaleFilterMode(id,'overlisted',rows),false);
 }

 assert.equal(countOverlisted(rows),2);
});

test('InventoryToolbar unlocks equipped filter and shows warframe.market login hint when disconnected',()=>{
 const toolbarSource=readFileSync(new URL('../src/InventoryToolbar.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(toolbarSource,/disabled=\{group\.key==='equipped'\}/);
 assert.doesNotMatch(toolbarSource,/装备状态尚未读取/);

 const mod=loadTsx('../src/InventoryToolbar.tsx',{
  './inventoryFiltersModel':{availableInventoryGroups},
  './ThemeSelect':{default:({label,value}:{label:string;value:string})=>React.createElement('button',{'aria-label':label},value),__esModule:true},
  './SearchInput':{default:({ariaLabel,value}:{ariaLabel?:string;value:string})=>React.createElement('input',{'aria-label':ariaLabel,defaultValue:value}),__esModule:true},
  './escapeStack':{useEscapeHandler:()=>{}},
  '@radix-ui/react-icons':{HamburgerMenuIcon:()=>React.createElement('span',null,'≡'),ChevronDownIcon:()=>React.createElement('span',null,'⌄')},
  './MarketIcon':{default:({name}:{name:string})=>React.createElement('span',null,name),__esModule:true},
  'motion/react':{
   AnimatePresence:({children}:{children:React.ReactNode})=>children,
   m:new Proxy({},{get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,layoutId:_l,...rest}:Record<string,unknown>)=>React.createElement(tag,rest,children as React.ReactNode)}),
  },
  './motionModel':{
   MOTION_DURATIONS:{t1Fast:0.09,t1Base:0.14,t1Fade:0.095,t2Enter:0.18,t2Exit:0.13,t2Panel:0.24,t2Page:0.17},
   MOTION_EASE:{outExpo:[0.16,1,0.3,1],outQuart:[0.25,1,0.5,1]},
  },
  './MotionProvider':{
   useMotion:()=>({tier:'full',reduced:false,userReduced:false,systemReduced:false}),
   popoverMotionProps:()=>({}),
   TabPill:({className}:{className?:string})=>React.createElement('span',{className,'aria-hidden':'true'}),
   MotionNumber:({value,prefix='',suffix=''}:{value:number;prefix?:string;suffix?:string})=>React.createElement('span',null,`${prefix}${value}${suffix}`),
  },
 });
 const Toolbar=mod.default;

 const props={
  category:'mod',
  onCategory:()=>{},
  search:'',
  onSearch:()=>{},
  filters:{orderPlaced:'yes'},
  onFilters:()=>{},
  order:'amount',
  onOrder:()=>{},
  descending:true,
  onReverse:()=>{},
  view:'cards',
  onView:()=>{},
  platinum:100,
  ducats:null,
  safeOnly:false,
 };

 const zhDisconnected=renderToStaticMarkup(React.createElement(Toolbar,{...props,en:false,marketConnected:false}));
 assert.ok(zhDisconnected.includes('请登录 warframe.market 以核实挂单状态'));

 const enDisconnected=renderToStaticMarkup(React.createElement(Toolbar,{...props,en:true,marketConnected:false}));
 assert.ok(enDisconnected.includes('Sign in to warframe.market to filter by listed orders'));

 const connected=renderToStaticMarkup(React.createElement(Toolbar,{...props,en:false,marketConnected:true}));
 assert.equal(connected.includes('请登录 warframe.market 以核实挂单状态'),false);
});

test('InventoryRelics resolves relic listed status via listedBySlug for orderPlaced filtering',()=>{
 const mod=loadTsx('../src/InventoryRelics.tsx',{
  './saleValuation':{inventoryEstimate,saleValuation},
  './useAppPreferences':{useAppPreferences:()=>[{fullInventoryExperienceEnabled:true}]},
  './inventoryFiltersModel':{matchesInventoryFilters},
  './resourceDemand':{isInventoryAvailable},
  './saleFilter':{relicListedCount},
  './relicAliases':{relicOwned},
  './relicLabels':{refinementLabel,relicEraLabel},
  './relicImage':{relicImage:()=>'/relic.png'},
  './searchText':{searchText},
  './useRelicFavorites':{useRelicFavorites:()=>({favorites:[],toggleFavorite:()=>{},favoriteError:''})},
  './relicFavorites':{isRelicFavorite},
  './upgradeQuotes':{loadUpgradeBook:async()=>({orders:[]})},
  './marketModel':{marketOrderQuotes:()=>[]},
  './MarketAccount':{useMarketSession:()=>({profile:{platform:'pc'}})},
  './api':{native:false},
  './inventoryTrade':{openInventoryTrade:()=>{}},
  './RelicOverview':{default:()=>null,__esModule:true},
 });
 const InventoryRelics=mod.default;

 const relics=[
  {id:'r1',name:'Lith A1 Intact',base:'Lith A1',era:'Lith',refinement:'Intact',vaulted:true,rewards:[],marketSlug:'lith_a1_relic'},
  {id:'r2',name:'Meso B2 Intact',base:'Meso B2',era:'Meso',refinement:'Intact',vaulted:false,rewards:[],marketSlug:'meso_b2_relic'},
 ];
 const snapshot={complete:true,counts:{r1:3,r2:2}};
 const preferences={view:'cards',order:'name',descending:false};
 const listedBySlug=new Map([['lith_a1_relic',2]]);

 const onlyListed=renderToStaticMarkup(React.createElement(InventoryRelics,{
  relics,snapshot,en:true,search:'',filters:{orderPlaced:'yes'},preferences,listedBySlug,
 }));
 assert.ok(onlyListed.includes('Lith A1'));
 assert.equal(onlyListed.includes('Meso B2'),false);

 const onlyUnlisted=renderToStaticMarkup(React.createElement(InventoryRelics,{
  relics,snapshot,en:true,search:'',filters:{orderPlaced:'no'},preferences,listedBySlug,
 }));
 assert.equal(onlyUnlisted.includes('Lith A1'),false);
 assert.ok(onlyUnlisted.includes('Meso B2'));

 const signedOut=renderToStaticMarkup(React.createElement(InventoryRelics,{
  relics,snapshot,en:true,search:'',filters:{orderPlaced:'no'},preferences,listedBySlug:null,
 }));
 assert.equal(signedOut.includes('Lith A1'),false);
 assert.equal(signedOut.includes('Meso B2'),false);
});

test('InventorySale exposes 3-state controls, ThemeSelect, Favorites-only warning, and listed helpers',()=>{
 const saleSource=readFileSync(new URL('../src/InventorySale.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(saleSource,/<select[\s>]/);
 assert.match(saleSource,/ThemeSelect/);
 assert.match(saleSource,/切回未拥有且未精通/);
 assert.match(saleSource,/Use unowned &amp; unmastered|Use unowned & unmastered/);

 const mod=loadTsx('../src/InventorySale.tsx',{
  './inventoryPriceMetadata':{inventoryPriceMetadata:()=>({})},
  './useMarketPrices':{useMarketPrices:()=>({snapshot:null,error:''}),warmMarketPrices:async()=>{}},
  './inventoryMarketModel':{inventoryMarketSlugs:()=>({})},
  './endoPrices':{endoPrices:()=>({})},
  './saleAccountResponse':{saleAccountResponse:()=>({market:[],orders:[]})},
  '@tauri-apps/api/core':{invoke:async()=>({data:[]})},
  './api':{native:false},
  './MarketAccount':{useMarketSession:()=>({connected:false,platform:'pc'})},
  './MarketPreferences':{useMarketPreferences:()=>({preferences:{},update:()=>{}})},
  './saleAvailability':{saleAvailability:()=>[]},
  './saleFilter':{buildListedBySlug,countOverlisted,resolveListedForItem},
  './marketEvents':{subscribeMarketOrdersChanged:()=>()=>{}},
  './staticDataCache':{fetchJsonCached:async()=>({})},
  './ThemeSelect':{default:({label,value,options}:{label:string;value:string;options:readonly (readonly string[])[]})=>React.createElement('button',{'data-theme-select':'true','aria-label':label},options.find(o=>o[0]===value)?.[1]??value),__esModule:true},
  './InventorySaleTooltip':{default:()=>null,SALE_TOOLTIP_CLOSE_GRACE_MS:160,__esModule:true},
  './resourceDemand':{isInventoryAvailable},
  './MotionProvider':{TabPill:({className}:{className?:string})=>React.createElement('span',{className,'aria-hidden':'true'})},
 });

 let captured:any=null;
 function Harness({en}:{en:boolean}){
  captured=mod.useInventorySale({enabled:true,items:[],snapshot:null,en});
  return captured.controls;
 }

 const zhHtml=renderToStaticMarkup(React.createElement(Harness,{en:false}));
 assert.ok(zhHtml.includes('全部已拥有部件'));
 assert.ok(zhHtml.includes('可安全挂单'));
 assert.ok(zhHtml.includes('超额挂单'));
 assert.ok(zhHtml.includes('data-theme-select="true"'));
 assert.equal(zhHtml.includes('<select'),false);
 assert.equal(captured.saleMode,'all');
 assert.equal(captured.safeOnly,false);
 assert.equal(captured.overlistedCount,0);
 assert.equal(captured.listedBySlug,null);
 assert.equal(captured.listedForItem('/Lotus/Mods/Serration','serration'),null);
 assert.equal(captured.marketConnected,false);

 const enHtml=renderToStaticMarkup(React.createElement(Harness,{en:true}));
 assert.ok(enHtml.includes('All owned parts'));
 assert.ok(enHtml.includes('Safe to list'));
 assert.ok(enHtml.includes('Overlisted'));
});
