import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import {createUpgradeBookCache,upgradePlatforms} from '../src/upgradeQuotes.ts';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('upgradePlatforms includes mobile and createUpgradeBookCache forwards forceRefresh option',async()=>{
 assert.ok(upgradePlatforms.includes('mobile'));
 const seen:Array<{slug:string;platform:string;force:boolean|undefined}>=[];
 let clock=1_000_000;
 const load=createUpgradeBookCache(
  async(slug,platform,force)=>{
   seen.push({slug,platform,force});
   return {data:[],fetchedAt:new Date(clock).toISOString()};
  },
  {now:()=>clock,interval:0},
 );
 await load('serration','mobile');
 await load('serration','mobile',{forceRefresh:true});
 assert.deepEqual(seen,[
  {slug:'serration',platform:'mobile',force:false},
  {slug:'serration',platform:'mobile',force:true},
 ]);
});

test('useMarketPrices caches stores per platform and passes { platform } to market_analytics',async()=>{
 const calls:Array<{cmd:string;args:any}>=[];
 const exports:any={};
 const makeSnapshot=(platform:string,price:number)=>({
  platform,
  source:'price-engine',
  algorithm:'median-online-sell-v1',
  fetchedAt:new Date().toISOString(),
  rows:[{slug:'serration',gameRef:'/Lotus/Mod',i18n:{en:{name:'Serration'}},unitPrice:price,volume:1,totalValue:price,algorithm:'median-online-sell-v1',priceFetchedAt:new Date().toISOString()}],
 });
 const priceStoreExports:any={};
 vm.runInNewContext(
  ts.transpileModule(read('../src/marketPriceStore.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,
  {exports:priceStoreExports,require:(n:string)=>{throw Error(n);}},
 );
 const context={
  exports,
  require:(name:string)=>{
   if(name==='react')return {useEffect:()=>{},useSyncExternalStore:()=>({})};
   if(name==='@tauri-apps/api/core')return {
    invoke:async(cmd:string,args:any)=>{
     calls.push({cmd,args});
     const platform=args?.platform??'pc';
     return makeSnapshot(platform,platform==='mobile'?42:15);
    },
   };
   if(name==='@tauri-apps/api/event')return {listen:async()=>()=>{}};
   if(name==='./api')return {native:true};
   if(name==='./marketPriceStore')return priceStoreExports;
   throw Error('Unexpected import: '+name);
  },
  window:{setInterval:()=>1,addEventListener:()=>{},removeEventListener:()=>{}},
  clearInterval:()=>{},
  fetch:async()=>({ok:false,status:404}),
 };
 vm.runInNewContext(
  ts.transpileModule(read('../src/useMarketPrices.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,
  context,
 );

 const pcStore=exports.getMarketPriceStore('pc');
 const mobileStore=exports.getMarketPriceStore('mobile');
 assert.notEqual(pcStore,mobileStore);
 assert.equal(exports.getMarketPriceStore('mobile'),mobileStore);
 const pcSnap=await exports.loadMarketPrices('pc');
 const mobileSnap=await exports.loadMarketPrices('mobile');
 assert.equal(pcSnap.rows[0].unitPrice,15);
 assert.equal(mobileSnap.rows[0].unitPrice,42);
 assert.deepEqual(JSON.parse(JSON.stringify(calls)),[
  {cmd:'market_analytics',args:{platform:'pc'}},
  {cmd:'market_analytics',args:{platform:'mobile'}},
 ]);
});

test('InventorySale supports non-PC platforms, scoped requests, 250ms order-event debounce, and cached items catalog',()=>{
 const saleSrc=read('../src/InventorySale.tsx');
 assert.match(saleSrc,/useMarketPrices\(pricePlatform\)/);
 assert.doesNotMatch(saleSrc,/pricePlatform==='pc'\?itemPrices/);
 assert.match(saleSrc,/'market_request_scoped'/);
 assert.match(saleSrc,/expectedAccount:session\.accountId\?\?''/);
 assert.match(saleSrc,/expectedPlatform:pricePlatform/);
 assert.match(saleSrc,/marketCatalogRef/);
 assert.match(saleSrc,/250/);

 const modExports:any={};
 const platformCalls:string[]=[];
 const mockModules:Record<string,any>={
  react:React,
  'react/jsx-runtime':jsx,
  './inventoryPriceMetadata':{inventoryPriceMetadata:()=>({})},
  './useMarketPrices':{
   useMarketPrices:(p?:string)=>{
    platformCalls.push(p??'pc');
    return {snapshot:{platform:p??'pc',source:'test',fetchedAt:'2026-12-03T00:00:00Z',rows:[]},error:''};
   },
   warmMarketPrices:async()=>{},
  },
  './inventoryMarketModel':{inventoryMarketSlugs:()=>({})},
  './endoPrices':{endoPrices:(ids:string[])=>Object.fromEntries(ids.map(id=>[id,27]))},
  './saleAccountResponse':{saleAccountResponse:()=>({market:[],orders:[]})},
  '@tauri-apps/api/core':{invoke:async()=>({data:[]})},
  './api':{native:true},
  './MarketAccount':{useMarketSession:()=>({connected:true,accountId:'acc-1',ingameName:'Tenno',platform:'mobile'})},
  './MarketPreferences':{useMarketPreferences:()=>({preferences:{},update:()=>{}})},
  './saleAvailability':{saleAvailability:()=>[]},
  './saleFilter':{buildListedBySlug:()=>new Map(),countOverlisted:()=>0,resolveListedForItem:()=>null},
  './ThemeSelect':{default:()=>null,__esModule:true},
  './InventorySaleTooltip':{default:()=>null,SALE_TOOLTIP_CLOSE_GRACE_MS:160,__esModule:true},
  './resourceDemand':{isInventoryAvailable:(s:{complete?:boolean;missingOwnedGroups?:readonly string[]|null}|null|undefined)=>Boolean(s?.complete)},
  './marketEvents':{subscribeMarketOrdersChanged:()=>()=>{}},
  './staticDataCache':{fetchJsonCached:async()=>({})},
  './MotionProvider':{TabPill:()=>null},
  './inventorySale.css':{},
 };
 vm.runInNewContext(
  ts.transpileModule(saleSrc.replace(/import\.meta\.env/g,'({DEV:false})'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,
  {exports:modExports,require:(n:string)=>mockModules[n],location:{search:''}},
 );
 let out:any=null;
 function Probe(){
  out=modExports.useInventorySale({enabled:true,items:[{id:'/Lotus/Part',name:'Part',category:'component'}],snapshot:null,en:true});
  return null;
 }
 renderToStaticMarkup(React.createElement(Probe));
 assert.deepEqual(platformCalls,['mobile']);
 assert.equal(out.platform,'mobile');
 assert.equal(out.prices['/Lotus/Part'],27);
});

test('Market queue, InventoryListing, MarketBulk, RelicTrade, VeiledTrade, RivenMarket, and TradeSidebar contracts hold',()=>{
 const assistantRuntimeSrc=read('../src/assistantMarketRuntime.ts');
 assert.match(assistantRuntimeSrc,/notifyMarketOrdersChanged\(\{\s*kind:\s*'mutated',\s*source:\s*'assistant-market'\s*\}\)/);

 const marketSrc=read('../src/Market.tsx');
 assert.match(marketSrc,/\['pc','ps4','xbox','switch','mobile'\]/);
 assert.doesNotMatch(marketSrc,/source:'market-queue'\}\);\s*const toastByKind/);

 const accountSrc=read('../src/MarketAccount.tsx');
 assert.match(accountSrc,/\['pc','ps4','xbox','switch','mobile'\]/);

 const accountCss=read('../src/marketAccount.css');
 assert.doesNotMatch(accountCss,/\.marketAuthDialog input\s*[,{]/);
 assert.match(accountCss,/\.marketAuthDialog input:not\(\[type=checkbox\]\):not\(\[type=radio\]\)/);
 assert.match(accountCss,/\.marketAuthDialog \.marketRemember input\[type=checkbox\]:checked::before/);
 assert.match(accountCss,/\.marketPresence \.marketAutoToggle input\[type=checkbox\]\[role=switch\]:checked/);
 assert.match(accountCss,/\.marketPresence \.marketAutoSkipCheck input\[type=checkbox\]:checked::before/);

 const rivenCss=read('../src/riven.css');
 assert.doesNotMatch(rivenCss,/\.marketAccount input\s*[,{]/);
 assert.doesNotMatch(rivenCss,/\.rivenDialog input\s*[,{]/);
 assert.match(rivenCss,/\.marketAccount input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=file\]\)/);

 const presenceSrc=read('../src/MarketPresence.tsx');
 assert.match(presenceSrc,/role="switch"/);
 assert.match(presenceSrc,/marketAutoToggle/);
 assert.match(presenceSrc,/marketAutoSkipCheck/);

 const relicSrc=read('../src/RelicTrade.tsx');
 assert.match(relicSrc,/notifyMarketOrdersChanged\(\{kind:'mutated',source:'relic-trade'\}\)/);

 const veiledSrc=read('../src/VeiledTrade.tsx');
 assert.match(veiledSrc,/notifyMarketOrdersChanged\(\{kind:'mutated',source:'veiled-trade'\}\)/);

 const rivenSrc=read('../src/RivenMarket.tsx');
 assert.match(rivenSrc,/notifyMarketOrdersChanged\(\{kind:'mutated',source:'riven-market'\}\)/);
 assert.match(rivenSrc,/subscribeMarketOrdersChanged/);
 assert.match(rivenSrc,/detail\.source==='riven-market'/);
 assert.match(rivenSrc,/detail\.source!=='trade-finish-auction'/);

 const listingSrc=read('../src/InventoryListing.tsx');
 assert.doesNotMatch(listingSrc,/setTimeout\(resolve,500\)/);
 assert.match(listingSrc,/QUOTE_PREPARE_CONCURRENCY=3/);
 assert.match(listingSrc,/now-old\.at<=120000/);
 assert.match(listingSrc,/try\{\s*const frozen=structuredClone\(inputs\)/);
 assert.match(listingSrc,/finally\{if\(anyMutated\)void notifyMarketOrdersChanged\(\{kind:'mutated',source:'inventory-listing'\}\)/);

 const listingServiceSrc=read('../src/inventoryListingService.ts');
 assert.doesNotMatch(listingServiceSrc,/quoteKeyOf\s*:/);

 const bulkSrc=read('../src/MarketBulk.tsx');
 assert.doesNotMatch(bulkSrc,/setTimeout\(resolve,150\)/);
 assert.match(bulkSrc,/request\(ctx,spec\.action,spec\.slug,spec\.query as Row,true,'bulk'\)/);

 const sidebarSrc=read('../src/TradeSidebar.tsx');
 assert.match(sidebarSrc,/loadUpgradeBook\(target\.slug,platform,\{forceRefresh:revision>0\}\)/);
 assert.match(sidebarSrc,/useMarketPrices\(target\?\.platform\?\?session\.platform\)/);
});
