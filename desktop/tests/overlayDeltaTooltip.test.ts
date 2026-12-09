import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {
 isOverlayRewardVaulted,
 isOverlayItemFavorited,
 isOverlayComponentSufficient,
 resolveOverlaySetPrice,
} from '../src/overlayModel.ts';
import {computeTooltipPosition} from '../src/filterModel.ts';
import {searchText} from '../src/searchText.ts';
import {refinementLabel,relicEraLabel} from '../src/relicLabels.ts';
import {refinementOrder} from '../src/relicOverviewModel.ts';
import {isInventoryAvailable} from '../src/resourceDemand.ts';

function loadTsx(relativePath:string,mocks:Record<string,unknown>){
 const source=readFileSync(new URL(relativePath,import.meta.url),'utf8').replace(/\bimport\.meta\.env\.DEV\b/g,'false');
 const transpiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 const exports:Record<string,any>={};
 vm.runInNewContext(transpiled,{
  exports,
  location:{search:''},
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

test('overlayModel helpers resolve vaulted, favorite, sufficiency, and set price without fabricating zero',()=>{
 assert.equal(isOverlayRewardVaulted({vaulted:true},{vaulted:false}),true);
 assert.equal(isOverlayRewardVaulted({vaulted:false},{vaulted:true}),true);
 assert.equal(isOverlayRewardVaulted({vaulted:null},{vaulted:false}),false);
 assert.equal(isOverlayRewardVaulted(undefined,undefined),false);

 assert.equal(isOverlayItemFavorited(['/part/a'],'/part/a','/parent/x'),true);
 assert.equal(isOverlayItemFavorited(['/parent/x'],'/part/b','/parent/x'),true);
 assert.equal(isOverlayItemFavorited(['/other'],'/part/b','/parent/x'),false);
 assert.equal(isOverlayItemFavorited(null,'/part/a','/parent/x'),false);

 assert.equal(isOverlayComponentSufficient(2,2),true);
 assert.equal(isOverlayComponentSufficient(3,2),true);
 assert.equal(isOverlayComponentSufficient(1,2),false);
 assert.equal(isOverlayComponentSufficient(null,1),false);
 assert.equal(isOverlayComponentSufficient(undefined,1),false);
 assert.equal(isOverlayComponentSufficient(1,0),false);

 assert.equal(resolveOverlaySetPrice('wisp_prime_set',{wisp_prime_set:85},{wisp_prime_set:90}),85);
 assert.equal(resolveOverlaySetPrice('wisp_prime_set',{wisp_prime_set:null},{wisp_prime_set:90}),90);
 assert.equal(resolveOverlaySetPrice('wisp_prime_set',{wisp_prime_set:0},{wisp_prime_set:0}),null);
 assert.equal(resolveOverlaySetPrice('wisp_prime_set',{},{},{wisp_prime_set:120},true),120);
 assert.equal(resolveOverlaySetPrice('wisp_prime_set',{},{},{wisp_prime_set:0},true),null);
 assert.equal(resolveOverlaySetPrice(null,{wisp_prime_set:85},{}),null);
});

test('GameOverlay uses useEscapeHandler and includes vaulted, favorite, sufficiency, and set price markup',()=>{
 const source=readFileSync(new URL('../src/GameOverlay.tsx',import.meta.url),'utf8');
 assert.match(source,/import \{useEscapeHandler\} from '\.\/escapeStack'/);
 assert.match(source,/useEscapeHandler\(true,close\)/);
 assert.doesNotMatch(source,/e\.key==='Escape'/);
 assert.match(source,/overlayRewardVaulted/);
 assert.match(source,/overlayRewardFav/);
 assert.match(source,/overlayComponentFav/);
 assert.match(source,/overlayRewardSetPrice/);
 assert.match(source,/sufficient gotNeccessaryComponents/);
});

test('RelicRecommendationsOverlay, InventoryListing, and InventorySets have zero native select tags and render ThemeSelect',()=>{
 for(const file of ['../src/RelicRecommendationsOverlay.tsx','../src/InventoryListing.tsx','../src/InventorySets.tsx']){
  const source=readFileSync(new URL(file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/<select[\s>]/,`${file} should not contain native <select>`);
  assert.match(source,/import ThemeSelect from '\.\/ThemeSelect'/,`${file} should import ThemeSelect`);
 }

 const recSource=readFileSync(new URL('../src/RelicRecommendationsOverlay.tsx',import.meta.url),'utf8');
 assert.equal((recSource.match(/<ThemeSelect\b/g)??[]).length,5);
 const listSource=readFileSync(new URL('../src/InventoryListing.tsx',import.meta.url),'utf8');
 assert.equal((listSource.match(/<ThemeSelect\b/g)??[]).length,5);
 const setsSource=readFileSync(new URL('../src/InventorySets.tsx',import.meta.url),'utf8');
 assert.equal((setsSource.match(/<ThemeSelect\b/g)??[]).length,1);

 const themeSelectStub=({label,value,options}:{label:string;value:string;options:readonly (readonly string[])[]})=>
  React.createElement('button',{'data-theme-select':label,'aria-label':label},options.find(o=>o[0]===value)?.[1]??value);

 const setsMod=loadTsx('../src/InventorySets.tsx',{
  './useMarketPrices':{loadMarketPrices:async()=>({rows:[]}),useMarketPrices:()=>({snapshot:null,error:''})},
  './saleValuation':{inventoryEstimate:()=>({total:null,pricedCount:0,unknown:0}),saleValuation:()=>({total:null,unknown:0})},
  './useAppPreferences':{useAppPreferences:()=>[{fullInventoryExperienceEnabled:true}]},
  '@tauri-apps/api/core':{invoke:async()=>null},
  './api':{native:false},
  './Artwork':{default:()=>null,__esModule:true},
  './itemNames':{itemName:(i:{name:string})=>i.name},
  './searchText':{searchText},
  './inventoryTrade':{openInventoryTrade:()=>{}},
  './ThemeSelect':{default:themeSelectStub,__esModule:true},
  './MotionProvider':{useMotion:()=>({tier:'full',reduced:false,userReduced:false,systemReduced:false})},
  './inventorySetsModel':{
   compareInventorySets:()=>0,
   inventorySetQuotes:()=>({}),
   inventorySetState:()=>({parts:[],ready:0,completion:0,ducats:0}),
   inventorySetResultWindow:(rows:unknown[])=>({items:rows,limited:false}),
  },
 });

 const setsHtml=renderToStaticMarkup(React.createElement(setsMod.default,{
  items:new Map(),
  snapshot:null,
  en:true,
  search:'',
  preferences:{view:'cards',order:'name',descending:false},
  onFavorite:()=>{},
  onOpen:()=>{},
  busy:false,
 }));
 assert.ok(setsHtml.includes('data-theme-select="Set status"'));
 assert.equal(setsHtml.includes('<select'),false);

 const recMod=loadTsx('../src/RelicRecommendationsOverlay.tsx',{
  './useMarketPrices':{useMarketPrices:()=>({snapshot:null,error:''})},
  './MarketAccount':{useMarketSession:()=>({platform:'pc'})},
  './backendErrorModel':{localizeBackendError:(e:unknown)=>String(e)},
  './relicPlannerFilters':{readPlannerOverlayFilters:()=>null,plannerOverlayKey:'k',plannerOverlayEvent:'e',relicFamilyCount:()=>0,matchesRelicTenCopies:()=>true},
  './ownedRelicRewards':{builtComponentIdsByReward:()=>new Map(),rewardOwnedCount:()=>null},
  './itemNames':{craftingNames:()=>()=>'',exactItemName:()=>null},
  './AccountProvider':{useAccounts:()=>({scope:'default'})},
  './accountScopeModel':{accountStorageKey:(k:string)=>k},
  '@tauri-apps/api/event':{listen:async()=>()=>{}},
  './relicModel':{matchesRelic:()=>true,owned:()=>null},
  './relicPlannerState':{allRewardState:()=>'all',accepts:()=>true,missingReward:()=>false,isFormaReward:()=>false},
  './relicExtrasModel':{rewardParentState:()=>'unknown',expectedBest:()=>null},
  './relicSorting':{refinementGain:()=>null},
  './api':{native:false},
  './useCollectionSnapshot':{useCollectionSnapshot:()=>null},
  './relicOverviewModel':{relicDucatValues:()=>({}),refinementOrder},
  './relicQuotes':{loadRelicQuotes:async()=>null},
  './priceService':{cachedRewardQuote:()=>null,rewardQuote:async()=>({price:null})},
  './relicFavorites':{isRelicFavorite:()=>false,isRewardFavorite:()=>false},
  './useRelicFavorites':{useRelicFavorites:()=>({favorites:[],toggleFavorite:()=>{},favoriteError:''})},
  './relicAliases':{mergeRelicAliases:(x:unknown[])=>x,relicOwned:()=>0},
  './relicLabels':{refinementLabel,relicEraLabel},
  './dropLocation':{localizeRelicBase:(s:string)=>s},
  './relicImage':{relicImage:()=>'/relic.png'},
  './relicRecommendationsModel':{recommendationRows:()=>[],mergeRecommendationQuotes:(a:unknown)=>a,voidTraceId:'/trace'},
  './ThemeSelect':{default:themeSelectStub,__esModule:true},
 });

 const recHtml=renderToStaticMarkup(React.createElement(recMod.default,{
  data:{payload:{era:'Axi'},preview:true},
  en:true,
 }));
 for(const label of ['Relic era','Squad size','Refinement','Vault filter','Recommendation sort']){
  assert.ok(recHtml.includes(`data-theme-select="${label}"`),`Missing ThemeSelect ${label}`);
 }
 assert.equal(recHtml.includes('<select'),false);
});

test('InventoryChanges wires ChangeView tabs, SearchInput, and useEscapeHandler without ad-hoc Escape listener',()=>{
 const source=readFileSync(new URL('../src/InventoryChanges.tsx',import.meta.url),'utf8');
 assert.match(source,/import SearchInput from '\.\/SearchInput'/);
 assert.match(source,/import \{useEscapeHandler\} from '\.\/escapeStack'/);
 assert.match(source,/useEscapeHandler\(open,\(\)=>\{setOpen\(false\);\}\)/);
 assert.doesNotMatch(source,/e\.key==='Escape'/);
 assert.match(source,/inventoryChangesTabs/);
 assert.match(source,/<SearchInput\b/);
 for(const view of ['parts','mod','arcane','all']){
  assert.match(source,new RegExp(`key:'${view}'`));
 }
});

test('InventorySaleTooltip builds structured equation, tone, and capped neededForItems chips',()=>{
 const tooltipMod=loadTsx('../src/InventorySaleTooltip.tsx',{
  'react-dom':{createPortal:(node:React.ReactNode)=>node},
  './escapeStack':{useEscapeHandler:()=>{}},
  './filterModel':{computeTooltipPosition},
 });
 const {buildSaleTooltipModel,InventorySaleTooltipContent}=tooltipMod;

 const spare=buildSaleTooltipModel({
  owned:5,keepForCrafting:1,safeToSell:4,listedForSale:1,safeToList:3,ordersPlaced:true,
  neededForItems:['Wisp Prime','Fulmin Prime'],onlyFavorites:false,
 },false);
 assert.equal(spare.tone,'spare');
 assert.deepEqual(Array.from(spare.equation,(t:any)=>[t.operator,t.label,t.value]),[
  ['','拥有','5'],
  ['−','制造预留','1'],
  ['−','已挂单','1'],
  ['=','可再挂单','3'],
 ]);
 assert.deepEqual(Array.from(spare.neededChips),['Wisp Prime','Fulmin Prime']);
 assert.equal(spare.moreNeededCount,0);

 const conflict=buildSaleTooltipModel({
  owned:2,keepForCrafting:1,safeToSell:1,listedForSale:3,safeToList:0,ordersPlaced:true,
  neededForItems:['A','B','C','D','E','F','G','H','A'],onlyFavorites:true,
 },true);
 assert.equal(conflict.tone,'conflict');
 assert.equal(conflict.equation[3].label,'Over-listed');
 assert.equal(conflict.equation[3].value,'−2');
 assert.equal(conflict.neededChips.length,6);
 assert.equal(conflict.moreNeededCount,2);
 assert.equal(conflict.totalNeededCount,8);
 assert.equal(conflict.favoritesOnly,true);

 const html=renderToStaticMarkup(React.createElement(InventorySaleTooltipContent,{model:conflict,en:true}));
 assert.ok(html.includes('Over-listed'));
 assert.ok(html.includes('−2'));
 assert.ok(html.includes('+2 more'));
 assert.ok(html.includes('Favorites only'));

 const unknown=buildSaleTooltipModel({
  owned:3,keepForCrafting:0,safeToSell:null,listedForSale:null,safeToList:null,ordersPlaced:null,
  neededForItems:[],onlyFavorites:false,
 },false);
 assert.equal(unknown.tone,'unknown');
 assert.equal(unknown.equation[1].value,'—');
 assert.equal(unknown.equation[2].value,'—');
 assert.equal(unknown.equation[3].value,'—');
 assert.equal(unknown.equation[3].label,'未核实');
});

test('InventorySaleSummary renders focusable trigger without nested raw title over portal and InventorySaleTooltip uses portal + escapeStack',()=>{
 const tooltipSource=readFileSync(new URL('../src/InventorySaleTooltip.tsx',import.meta.url),'utf8');
 assert.match(tooltipSource,/createPortal/);
 assert.match(tooltipSource,/computeTooltipPosition/);
 assert.match(tooltipSource,/useEscapeHandler\(active,onDismiss\)/);

 const saleMod=loadTsx('../src/InventorySale.tsx',{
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
  './saleFilter':{buildListedBySlug:()=>null,countOverlisted:()=>0,resolveListedForItem:()=>null},
  './marketEvents':{subscribeMarketOrdersChanged:()=>()=>{}},
  './staticDataCache':{fetchJsonCached:async()=>({})},
  './ThemeSelect':{default:()=>null,__esModule:true},
  './InventorySaleTooltip':{default:()=>null,SALE_TOOLTIP_CLOSE_GRACE_MS:160,__esModule:true},
  './resourceDemand':{isInventoryAvailable},
  './MotionProvider':{TabPill:()=>null},
 });

 const map=new Map([['/part/a',{
  owned:4,keepForCrafting:1,safeToSell:3,listedForSale:1,safeToList:2,ordersPlaced:true,
  neededForItems:['Wisp Prime','Hildryn Prime'],onlyFavorites:false,
 }]]);
 const html=renderToStaticMarkup(
  React.createElement(
   saleMod.InventorySaleContext.Provider,
   {value:map},
   React.createElement(saleMod.InventorySaleSummary,{id:'/part/a',en:false})
  )
 );
 assert.ok(html.includes('tabindex="0"'));
 assert.ok(html.includes('aria-label="可再挂单 2"'));
 assert.equal(html.includes('Wisp Prime, Hildryn Prime'),false);
});

test('InventoryChanges qualifies generic parts via craftingNames and sidebar active pill CSS is never clamped to legacy 34px width',()=>{
 const changesSource=readFileSync(new URL('../src/InventoryChanges.tsx',import.meta.url),'utf8');
 assert.match(changesSource,/import \{craftingNames\} from '\.\/itemNames'/);
 assert.doesNotMatch(changesSource,/\bitemName\(/);
 assert.match(changesSource,/craftingNames\(catalog,false,marketNames\.zh\)/);
 assert.match(changesSource,/craftingNames\(catalog,true,marketNames\.en\)/);

 const styleCss=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
 assert.doesNotMatch(styleCss,/nav button span\s*\{[^}]*width\s*:/);

 const motionCss=readFileSync(new URL('../src/motion.css',import.meta.url),'utf8');
 assert.match(motionCss,/\.motionTabPill\s*\{[^}]*inset:\s*0;[^}]*width:\s*auto;[^}]*height:\s*auto;/s);

 const navCss=readFileSync(new URL('../src/navigation.css',import.meta.url),'utf8');
 assert.match(navCss,/\.navActivePill\{[^}]*inset:0;[^}]*width:auto;[^}]*height:auto;/);
});

test('Collection provides styled initial loading stage, non-layout-shifting background sync pill, and skips non-foundry readiness IPC',()=>{
 const collectionSrc=readFileSync(new URL('../src/Collection.tsx',import.meta.url),'utf8');
 assert.match(collectionSrc,/const initialLoading=/);
 assert.match(collectionSrc,/className="collectionLoadingStage"/);
 assert.match(collectionSrc,/reading&&!initialLoading&&<div className="collectionReadStatus"/);
 assert.match(collectionSrc,/const needReadiness=page==='foundry'/);
 assert.match(collectionSrc,/if\(!hasSnapshotRef\.current\)setReadiness\(\{\}\)/);

 const inventoryCss=readFileSync(new URL('../src/inventory.css',import.meta.url),'utf8');
 assert.match(inventoryCss,/\.collectionLoadingStage\{/);
 assert.match(inventoryCss,/\.collectionLoadingCard\{/);
 assert.match(inventoryCss,/\.collectionReadStatus\{[^}]*position:fixed;/);
 assert.match(inventoryCss,/:root\[data-motion-tier='reduced'\] \.collectionLoadingSpinner/);

 const artworkSrc=readFileSync(new URL('../src/Artwork.tsx',import.meta.url),'utf8');
 assert.match(artworkSrc,/decoding="async"/);
 assert.match(artworkSrc,/useEffect\(\(\)=>\{setFailed\(\[\]\);\},\[item\?\.id\]\)/);

 const shellSrc=readFileSync(new URL('../src/WindowShell.tsx',import.meta.url),'utf8');
 assert.match(shellSrc,/className="titlebarQuickSearch"/);
 assert.match(shellSrc,/tennoledger-open-command-palette/);
 const shellCss=readFileSync(new URL('../src/windowShell.css',import.meta.url),'utf8');
 assert.match(shellCss,/\.windowTitlebarSide\{[^}]*flex:1 1 0;/);
 assert.match(shellCss,/\.titlebarQuickSearch\{/);
 const navSrc=readFileSync(new URL('../src/Navigation.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(navSrc,/navQuickSearch/);
});
