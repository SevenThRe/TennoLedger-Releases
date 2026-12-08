import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import * as bountyModel from '../src/bountyModel.ts';
import * as itemNames from '../src/itemNames.ts';
import * as motionModel from '../src/motionModel.ts';
import * as worldModel from '../src/worldModel.ts';

function loadTsx(relativePath:string,mocks:Record<string,unknown>){
 const source=fs.readFileSync(new URL(relativePath,import.meta.url),'utf8').replace(/\bimport\.meta\.env\.DEV\b/g,'false');
 const transpiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 const exports:Record<string,unknown>={};
 vm.runInNewContext(transpiled,{
  exports,
  URL,
  URLSearchParams,
  console,
  setTimeout,
  clearTimeout,
  require:(name:string)=>{
   if(name==='react')return React;
   if(name==='react-dom')return {createPortal:(node:React.ReactNode)=>node};
   if(name==='react/jsx-runtime')return jsx;
   if(name.endsWith('.css'))return {};
   if(Object.hasOwn(mocks,name))return mocks[name];
   throw Error(`Unexpected require in ${relativePath}: ${name}`);
  },
 });
 return exports;
}

test('main.tsx and page CSS remove EventSidebar from bounties and arbitrations while keeping overview and WorldRailSidebar intact',()=>{
 const mainSrc=fs.readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(mainSrc,/page==='bounties'&&[^\n]*EventSidebar/);
 assert.doesNotMatch(mainSrc,/page==='arbitrations'&&[^\n]*EventSidebar/);
 assert.match(mainSrc,/page==='overview'&&<div className="statsWorkspace"><AssetHistory[^<]*\/><EventSidebar/);
 assert.match(mainSrc,/WorldRailSidebar/);

 const bountyCss=fs.readFileSync(new URL('../src/bounties.css',import.meta.url),'utf8');
 assert.match(bountyCss,/\.bountyPageLayout\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
 assert.doesNotMatch(bountyCss,/\.bountyPageLayout\{[^}]*400px/);

 const arbCss=fs.readFileSync(new URL('../src/arbitrations.css',import.meta.url),'utf8');
 assert.match(arbCss,/\.arbitrationPageLayout\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
 assert.doesNotMatch(arbCss,/\.arbitrationPageLayout\{[^}]*400px/);
});

test('Bounties.tsx obeys UI hygiene, Current copy replacement, and renders SSR cleanly in zh-CN and en',()=>{
 const bountiesSrc=fs.readFileSync(new URL('../src/Bounties.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(bountiesSrc,/命中/);
 assert.doesNotMatch(bountiesSrc,/在池/);
 assert.doesNotMatch(bountiesSrc,/<select[\s>]/);
 assert.doesNotMatch(bountiesSrc,/\.key\s*===\s*['"]Escape['"]/);
 assert.doesNotMatch(bountiesSrc,/console\.log/);
 assert.doesNotMatch(bountiesSrc,/[\u{1F300}-\u{1FAFF}]/u);
 assert.match(bountiesSrc,/import\s*\{\s*AnimatePresence,\s*m\s*\}\s*from\s*'motion\/react'/);
 assert.match(bountiesSrc,/useEscapeHandler\(/);
 assert.match(bountiesSrc,/useFocusTrap\(/);

 const catalog=JSON.parse(fs.readFileSync(new URL('../public/bounty-catalog.json',import.meta.url),'utf8')) as bountyModel.BountyCatalog;
 const snap=JSON.parse(fs.readFileSync(new URL('../public/qa/world-snapshot.json',import.meta.url),'utf8')) as {bounties:bountyModel.BountySyndicate[]};
 const arbIcons=loadTsx('../src/arbitrationIcons.tsx',{});

 const subGameplay=bountyModel.createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['Extermination','Mobile Defense'],
  challengeMode:'exclude',
  challengeIds:['/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge'],
 },'2026-12-01T00:00:00Z','sub-z-fast');

 const subItem=bountyModel.createBountySubscription({
  syndicate:'CetusSyndicate',
  tierKey:'tier2',
  rarity:'uncommon',
  itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',
  itemNameZh:'蓄力装填',
  itemNameEn:'Charged Chamber',
 },'2026-12-01T00:00:00Z','sub-cetus-mod');

 const prefs={...bountyModel.defaultBountyPreferences(),subscriptions:[subGameplay,subItem]};
 const nowMs=Date.parse(snap.bounties[0].activation)+60_000;
 const activeMatches=bountyModel.findActiveBountyMatches(snap.bounties,prefs,nowMs);
 assert.ok(activeMatches.length>=1);

 const renderForLang=(lang:'zh-CN'|'en',view:'active'|'subscriptions')=>{
  const mod=loadTsx('../src/Bounties.tsx',{
   'motion/react':{
    AnimatePresence:({children}:{children:React.ReactNode})=>children,
    m:new Proxy({},{
     get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,layoutId:_l,...rest}:Record<string,unknown>)=>
      React.createElement(tag,rest,children as React.ReactNode),
    }),
   },
   'react-i18next':{useTranslation:()=>({i18n:{language:lang}})},
   './MotionProvider':{
    TabPill:({className}:{className?:string})=>React.createElement('span',{className}),
    modalBackdropProps:()=>({}),
    modalPanelProps:()=>({}),
    popoverMotionProps:()=>({}),
    useMotion:()=>({reduced:false}),
   },
   './motionModel':motionModel,
   './api':{native:false},
   './appToast':{showErrorToast:()=>{},showInfoToast:()=>{},showSuccessToast:()=>{}},
   './escapeStack':{useEscapeHandler:()=>{}},
   './useFocusTrap':{useFocusTrap:()=>{}},
   './arbitrationIcons':arbIcons,
   './ThemeSelect':{
    __esModule:true,
    default:(props:{label:string;value:string})=>React.createElement('button',{type:'button','aria-label':props.label},props.value),
   },
   './SearchInput':{
    __esModule:true,
    default:(props:{ariaLabel?:string;placeholder?:string;value?:string})=>React.createElement('input',{type:'text','aria-label':props.ariaLabel,placeholder:props.placeholder,defaultValue:props.value}),
   },
   './useCollectionSnapshot':{useCollectionSnapshot:()=>null},
   './itemNames':itemNames,
   './bountyModel':bountyModel,
   './useBounties':{
    useBounties:()=>({
     status:{sources:[],notifications:[],error:''},
     bounties:snap.bounties,
     catalog,
     itemIcons:{},
     recipeGraph:bountyModel.EMPTY_BOUNTY_RECIPE_GRAPH,
     preferences:prefs,
     activeMatches,
     loaded:true,
     busy:false,
     testing:false,
     canEdit:true,
     error:'',
     now:nowMs,
     save:async()=>true,
     toggleEnabled:async()=>true,
     toggleSound:async()=>true,
     toggleSubscription:async()=>true,
     upsertSubscription:async()=>true,
     addSubscriptions:async()=>({ok:true,addedCount:1,skippedCount:0}),
     importShareCode:async()=>({ok:true,addedCount:1,skippedCount:0}),
     toggleChallengeExclusion:async()=>({ok:true,excluded:true,challengeTitleZh:'',challengeTitleEn:''}),
     toggleSubscriptionEnabled:async()=>true,
     removeSubscription:async()=>true,
     testBountyAlert:async()=>null,
     previewSound:async()=>true,
    }),
    useBountyPriceRows:()=>({rows:[],loading:false,error:'',live:false}),
   },
   './useMarketPrices':{warmMarketPrices:async()=>{}},
   './worldModel':worldModel,
  });
  const Bounties=mod.default as React.ComponentType<{view:'active'|'subscriptions';onView:(v:'active'|'subscriptions')=>void;onSettings:()=>void}>;
  return renderToStaticMarkup(React.createElement(Bounties,{view,onView:()=>{},onSettings:()=>{}}));
 };

 const zhActive=renderForLang('zh-CN','active');
 assert.ok(zhActive.includes(`当前 ${activeMatches.length}`));
 assert.ok(zhActive.includes('阿耶速刷'));
 assert.ok(zhActive.includes('搜索并救援'));
 assert.ok(zhActive.includes('/reference/ui/aya.webp'));
 assert.ok(zhActive.includes('/reference/bounties/'));
 assert.ok(zhActive.includes('/syndicates/ZarimanSyndicate.png'));
 assert.equal(zhActive.includes('命中'),false);
 assert.equal(zhActive.includes('<select'),false);

 const enActive=renderForLang('en','active');
 assert.ok(enActive.includes(`${activeMatches.length} Current`));
 assert.ok(enActive.includes('Aya Fast'));

 const zhSubs=renderForLang('zh-CN','subscriptions');
 assert.ok(zhSubs.includes('已追踪'));
 assert.ok(zhSubs.includes('阿耶速刷推荐'));
 assert.ok(zhSubs.includes('搜索并救援'));
 assert.ok(zhSubs.includes('找出遗失的器物'));
 assert.ok(zhSubs.includes('寻找隐藏的神器'));
 assert.ok(zhSubs.includes('蛮暴之力'));
 assert.ok(zhSubs.includes('网络崩溃'));
 assert.ok(zhSubs.includes('猎人杀手'));
 assert.equal(zhSubs.includes('一键全追'),false);
 assert.equal(zhSubs.includes('bountyRecDesc'),false);
 assert.ok(zhSubs.includes('导入'));
 assert.ok(zhSubs.includes('分享'));
 assert.ok(zhSubs.includes('添加规则'));
 assert.ok(zhSubs.includes('扎里曼十零号 · 已排除 1 项挑战'));
 assert.equal(zhSubs.includes('命中'),false);
 assert.equal(zhSubs.includes('<select'),false);

 const enSubs=renderForLang('en','subscriptions');
 assert.ok(enSubs.includes('Aya Fast Farm Picks'));
 assert.ok(enSubs.includes('Search and Rescue'));
 assert.ok(enSubs.includes('Find the Hidden Artifact'));
 assert.ok(enSubs.includes('Brute Force'));
 assert.ok(enSubs.includes('Network Collapse'));
 assert.ok(enSubs.includes('Hunter-Killer'));
 assert.equal(enSubs.includes('Track all'),false);
 assert.equal(enSubs.includes('bountyRecDesc'),false);
 assert.ok(enSubs.includes('Import'));
 assert.ok(enSubs.includes('Share'));
 assert.ok(enSubs.includes('Add rule'));
 assert.ok(enSubs.includes('Zariman Ten Zero · 1 excluded'));
});
