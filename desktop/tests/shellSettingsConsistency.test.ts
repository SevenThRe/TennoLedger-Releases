import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';

function loadTsx(relativePath:string,mocks:Record<string,unknown>,extraGlobals:Record<string,unknown>={}){
 const source=readFileSync(new URL(relativePath,import.meta.url),'utf8').replace(/\bimport\.meta\.env\.DEV\b/g,'false');
 const transpiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 const exports:Record<string,any>={};
 vm.runInNewContext(transpiled,{
  exports,
  URL,
  URLSearchParams,
  console,
  setTimeout,
  clearTimeout,
  innerWidth:1280,
  innerHeight:800,
  location:{search:''},
  document:{body:{},documentElement:{lang:'zh-CN',dataset:{}},activeElement:null,querySelector:()=>null},
  window:{addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>{}},
  ...extraGlobals,
  require:(name:string)=>{
   if(name==='react')return React;
   if(name==='react/jsx-runtime')return jsx;
   if(name==='react-dom')return {createPortal:(node:React.ReactNode)=>node};
   if(name.endsWith('.css'))return {};
   if(Object.hasOwn(mocks,name))return mocks[name];
   throw Error(`Unexpected require in ${relativePath}: ${name}`);
  },
 });
 return exports;
}

type CapturedSelect={label:string;value:string;disabled?:boolean;options:readonly (readonly string[])[];onChange:(value:string)=>void};

function createThemeSelectMock(captured:CapturedSelect[]){
 return {
  __esModule:true,
  default:(props:CapturedSelect)=>{
   captured.push(props);
   return React.createElement(
    'button',
    {
     type:'button',
     'data-theme-select':'true',
     'aria-label':props.label,
     disabled:props.disabled,
    },
    props.options.find(o=>o[0]===props.value)?.[1]??props.value,
   );
  },
 };
}

test('Settings, OverlaySettings, MenuScaleSettings, and AccountProfiles use ThemeSelect with zero native selects',()=>{
 const files=['../src/Settings.tsx','../src/OverlaySettings.tsx','../src/MenuScaleSettings.tsx','../src/AccountProfiles.tsx'];
 for(const file of files){
  const source=readFileSync(new URL(file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/<select[\s>]/,`${file} must not render native <select>`);
  assert.match(source,/ThemeSelect/,`${file} must import and use ThemeSelect`);
 }

 const overlaySelects:CapturedSelect[]=[];
 const overlayMod=loadTsx('../src/OverlaySettings.tsx',{
  './MenuScaleSettings':{__esModule:true,default:()=>React.createElement('div',{'data-menu-scale':'true'})},
  './ThemeSelect':createThemeSelectMock(overlaySelects),
  '@tauri-apps/api/core':{invoke:async()=>({})},
  'react-i18next':{useTranslation:()=>({i18n:{language:'en'}})},
  './api':{native:false},
  './overlayModel':{
   overlayDefaults:{enabled:true,relicRewards:true,relicRecommendations:true,tradeFinished:true,rivenChat:true,rivenReroll:true,gameNotifications:true,clickThrough:false,showBalances:true,copyRewards:false,relicTimeoutSeconds:15,scale:100},
   overlayKind:(k:string)=>k,
   parseOverlayPreferences:(v:any)=>v,
  },
 });
 const overlayHtml=renderToStaticMarkup(React.createElement(overlayMod.default));
 assert.equal(overlayHtml.includes('<select'),false);
 assert.equal(overlaySelects.length,2);
 assert.equal(overlaySelects[0].label,'Relic overlay auto-hide');
 assert.equal(overlaySelects[0].value,'15');
 assert.equal(overlaySelects[0].options.length,60);
 assert.equal(overlaySelects[0].options[0][0],'1');
 assert.equal(overlaySelects[0].options[59][0],'60');
 assert.equal(overlaySelects[1].label,'Overlay scale');
 assert.equal(overlaySelects[1].value,'100');
 assert.deepEqual(Array.from(overlaySelects[1].options,o=>o[0]),['70','80','90','100','110','120','130','140','150']);

 const scaleSelects:CapturedSelect[]=[];
 const scaleMod=loadTsx('../src/MenuScaleSettings.tsx',{
  'react-i18next':{useTranslation:()=>({i18n:{language:'en'}})},
  '@tauri-apps/api/core':{invoke:async()=>({mode:'full',percent:100})},
  './api':{native:false},
  './ThemeSelect':createThemeSelectMock(scaleSelects),
 });
 const scaleHtml=renderToStaticMarkup(React.createElement(scaleMod.default));
 assert.equal(scaleHtml.includes('<select'),false);
 assert.equal(scaleSelects.length,1);
 assert.equal(scaleSelects[0].label,'Menu Scale mode');
 assert.equal(scaleSelects[0].value,'full');
 assert.equal(scaleSelects[0].disabled,true);
 assert.deepEqual(Array.from(scaleSelects[0].options,o=>o[0]),['full','legacy','custom']);

 const accountSelects:CapturedSelect[]=[];
 let selectedScope='';
 const accountMod=loadTsx('../src/AccountProfiles.tsx',{
  'react-i18next':{useTranslation:()=>({i18n:{language:'zh-CN'}})},
  './AccountProvider':{
   useAccounts:()=>({
    scope:'acc-1',
    ready:true,
    switching:false,
    error:'',
    profiles:[
     {accountScope:'acc-1',name:'Lotus',unassigned:false},
     {accountScope:'legacy',name:'',unassigned:true},
    ],
    select:async(v:string)=>{selectedScope=v;},
    refresh:async()=>{},
   }),
  },
  './api':{native:true},
  './ThemeSelect':createThemeSelectMock(accountSelects),
 });
 const accountHtml=renderToStaticMarkup(React.createElement(accountMod.default));
 assert.equal(accountHtml.includes('<select'),false);
 assert.equal(accountSelects.length,1);
 assert.equal(accountSelects[0].label,'已保存账号');
 assert.equal(accountSelects[0].value,'acc-1');
 assert.equal(accountSelects[0].disabled,false);
 assert.deepEqual(Array.from(accountSelects[0].options,o=>[o[0],o[1]]),[['acc-1','Lotus'],['legacy','旧资料（未归属）']]);
 accountSelects[0].onChange('legacy');
 assert.equal(selectedScope,'legacy');

 const settingsSelects:CapturedSelect[]=[];
 let changedLanguage='';
 let updatedCloseAction='';
 const settingsMod=loadTsx('../src/Settings.tsx',{
  './viewportBounds':{visibleBounds:()=>({left:0,top:48,width:1280,height:752})},
  './i18n':{currentLanguagePreference:()=>'auto'},
  './useArbitrationRuns':{useArbitrationRuns:()=>({status:{autoOpen:false},canEdit:true,loading:false,refresh:()=>{}})},
  './MarketPreferences':{__esModule:true,default:()=>null},
  './OrdisReactionSettings':{__esModule:true,default:()=>React.createElement('div',{'data-ordis-settings':'true'})},
  './OverlaySettings':{__esModule:true,default:()=>null},
  './StatsSharing':{__esModule:true,default:()=>null},
  './ThemeSettings':{__esModule:true,default:()=>null},
  './NotificationPreferences':{__esModule:true,default:()=>null},
  './WorldRewardPreferences':{__esModule:true,default:()=>null},
  './useAppPreferences':{
   useAppPreferences:()=>[
    {closeAction:'ask',warnOnClose:true,launchOnSecondary:false,statsTabEnabled:true,fullInventoryExperienceEnabled:false,recordStats:true},
    async(next:{closeAction:string})=>{updatedCloseAction=next.closeAction;},
    '',
    true,
   ],
  },
  './Help':{replayWelcome:()=>{}},
  'react-i18next':{useTranslation:()=>({i18n:{language:'en'}})},
  '@tauri-apps/api/core':{invoke:async()=>true},
  './api':{native:false},
  './useUiPreferences':{useZoom:()=>[100,()=>{}],useFoundryCraftProgress:()=>['bar',()=>{}]},
  './useMotionPreferences':{useMotionPreferences:()=>({preferences:{mode:'follow-theme',custom:{profile:'orokin',speed:1,hoverLift:true,rollingNumbers:true,pageTransitions:true,ambientEffects:true,chartAnimations:true},respectSystemReducedMotion:true},setPreferences:()=>{},setMode:()=>{},setCustomMotion:()=>{}})},
  './masteryPreferences':{useMasteryPreferences:()=>[{hideFounders:false,includeForma:false},()=>{}]},
  './Collector':{useCollector:()=>({status:{enabled:false,code:'idle',scanCode:'idle'},setStatus:()=>{}})},
  './AccountProfiles':{__esModule:true,default:()=>null},
  './SearchInput':{__esModule:true,default:()=>null},
  './ThemeSelect':createThemeSelectMock(settingsSelects),
  './escapeStack':{useEscapeHandler:()=>{}},
  './useFocusTrap':{useFocusTrap:()=>{}},
  './appToast':{showErrorToast:()=>{},showSuccessToast:()=>{}},
  'motion/react':{
   AnimatePresence:({children}:{children:React.ReactNode})=>children,
   m:new Proxy({},{get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,layoutId:_l,...rest}:Record<string,unknown>)=>React.createElement(tag,rest,children as React.ReactNode)}),
  },
  './MotionProvider':{
   useMotion:()=>({tier:'full',reduced:false,source:'theme',mode:'follow-theme',profile:'orokin',config:{profile:'orokin',speed:1,hoverLift:true,rollingNumbers:true,pageTransitions:true,ambientEffects:true,chartAnimations:true},userReduced:false,systemReduced:false}),
   modalBackdropProps:()=>({}),
   modalPanelProps:()=>({}),
   panelSwitchMotionProps:()=>({}),
   TabPill:({className}:{className?:string})=>React.createElement('span',{className,'aria-hidden':'true'}),
  },
 });
 const settingsHtml=renderToStaticMarkup(
  React.createElement(
   settingsMod.default,
   {
    languages:[{id:'zh-CN',name:'简体中文'},{id:'en',name:'English'}],
    onLanguageChange:async(id:string)=>{changedLanguage=id;},
    onNavigate:()=>{},
    onClose:()=>{},
   },
   null,
  ),
 );
 assert.equal(settingsHtml.includes('<select'),false);
 assert.equal(settingsSelects.length,5);
 assert.equal(settingsSelects[0].label,'When closing window');
 assert.equal(settingsSelects[0].value,'ask');
 assert.deepEqual(Array.from(settingsSelects[0].options,o=>o[0]),['ask','minimize','close']);
 settingsSelects[0].onChange('minimize');
 assert.equal(updatedCloseAction,'minimize');
 assert.equal(settingsSelects[1].label,'Interface scale');
 assert.equal(settingsSelects[1].value,'100');
 assert.equal(settingsSelects[2].label,'Motion mode');
 assert.equal(settingsSelects[2].value,'follow-theme');
 assert.deepEqual(Array.from(settingsSelects[2].options,o=>o[0]),['follow-theme','custom','reduced']);
 assert.equal(settingsSelects[3].label,'Build progress display style');
 assert.equal(settingsSelects[3].value,'bar');
 assert.deepEqual(Array.from(settingsSelects[3].options,o=>o[0]),['bar','card_fill']);
 assert.equal(settingsSelects[4].label,'Interface language');
 assert.equal(settingsSelects[4].value,'auto');
 assert.deepEqual(Array.from(settingsSelects[4].options,o=>o[0]),['auto','zh-CN','en']);
 settingsSelects[4].onChange('zh-CN');
 assert.equal(changedLanguage,'zh-CN');
 assert.match(settingsHtml,/Reduce motion/);
 assert.match(settingsHtml,/id="settings-tab-ordis"/);
 assert.equal(settingsHtml.includes('data-ordis-settings="true"'),false,'Ordis settings must not render inside General tab');
});

test('Settings, WindowShell, Help, Navigation, and PlayerCard delegate Escape to useEscapeHandler',()=>{
 const files=['../src/Settings.tsx','../src/WindowShell.tsx','../src/Help.tsx','../src/Navigation.tsx','../src/PlayerCard.tsx','../src/ChangelogModal.tsx'];
 for(const file of files){
  const source=readFileSync(new URL(file,import.meta.url),'utf8');
  assert.match(source,/useEscapeHandler\(/,`${file} must use useEscapeHandler`);
  assert.doesNotMatch(source,/\.key\s*===\s*['"]Escape['"]/,`${file} must not keep ad-hoc Escape checks`);
 }
 const windowShellSource=readFileSync(new URL('../src/WindowShell.tsx',import.meta.url),'utf8');
 assert.match(windowShellSource,/useEscapeHandler\(confirmClose\s*&&\s*!closingBusy/);
 const settingsSource=readFileSync(new URL('../src/Settings.tsx',import.meta.url),'utf8');
 assert.match(settingsSource,/useFocusTrap\(/);
 const helpSource=readFileSync(new URL('../src/Help.tsx',import.meta.url),'utf8');
 assert.match(helpSource,/useFocusTrap\(/);
});

test('Settings and ThemeSettings wire appToast feedback while preserving inline status and alert nodes',()=>{
 const settingsSource=readFileSync(new URL('../src/Settings.tsx',import.meta.url),'utf8');
 assert.match(settingsSource,/from '\.\/appToast'/);
 assert.match(settingsSource,/showSuccessToast\(/);
 assert.match(settingsSource,/showErrorToast\(/);
 assert.match(settingsSource,/role="alert"/);
 assert.match(settingsSource,/role="status"/);

 const themeSource=readFileSync(new URL('../src/ThemeSettings.tsx',import.meta.url),'utf8');
 assert.match(themeSource,/from '\.\/appToast'/);
 assert.match(themeSource,/showSuccessToast\(/);
 assert.match(themeSource,/showErrorToast\(/);
 assert.match(themeSource,/role="status"/);
});

test('Legacy MyFrame and AlecaFrame 3.0.4 reference user-facing copy are cleaned up',async()=>{
 const helpSource=readFileSync(new URL('../src/Help.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(helpSource,/AlecaFrame 3\.0\.4 reference/);
 assert.match(helpSource,/TennoLedger preview: /);
 assert.match(helpSource,/天诺手账页面预览：/);

 const apiMod=loadTsx('../src/api.ts',{
  '@tauri-apps/api/core':{invoke:async()=>({}),isTauri:()=>false},
  './backendErrorModel.ts':{localizeBackendError:(v:unknown)=>String(v)},
 });
 await assert.rejects(
  ()=>apiMod.save('{}'),
  (err:Error)=>{
   assert.match(err.message,/TennoLedger/);
   assert.doesNotMatch(err.message,/MyFrame/);
   return true;
  },
 );

 const i18nMod=loadTsx('../src/i18n.ts',{
  '@tauri-apps/api/core':{invoke:async()=>'',isTauri:()=>false},
  '@tauri-apps/api/event':{emit:async()=>{},listen:async()=>()=>{}},
  './api.ts':apiMod,
  './backendErrorModel.ts':{localizeBackendError:(v:unknown)=>String(v)},
  './tauriCoreLocalized.ts':{registerTauriCoreLangResolver:()=>{}},
  './languageModel':{languagePreference:()=>'auto',launcherUiLanguage:()=>'en',followWarframeLanguage:'auto'},
  './settingsModel':{readLanguagePacks:()=>[],builtinLanguages:[],packsKey:'packs',languageKey:'lang'},
  i18next:{default:{use:()=>({init:async()=>{}}),changeLanguage:async()=>{}},__esModule:true},
  'react-i18next':{initReactI18next:{}},
 });
 assert.doesNotMatch(i18nMod.zh.itemNote,/MyFrame/);
 assert.match(i18nMod.zh.itemNote,/TennoLedger/);
 assert.doesNotMatch(i18nMod.en.itemNote,/MyFrame/);
 assert.match(i18nMod.en.itemNote,/TennoLedger/);
 for(const [key,val] of Object.entries(i18nMod.zh as Record<string,string>)){
  assert.doesNotMatch(val,/MyFrame/,`zh.${key} must not contain MyFrame`);
 }
 for(const [key,val] of Object.entries(i18nMod.en as Record<string,string>)){
  assert.doesNotMatch(val,/MyFrame/,`en.${key} must not contain MyFrame`);
 }
 assert.match(i18nMod.zh.dbNote,/myframe\.sqlite3/);
 assert.match(i18nMod.en.dbNote,/myframe\.sqlite3/);
});

test('ChangelogModal renders offline localized dialog with Escape support and Help exposes What\'s new button',()=>{
 let escapeActive=false;
 let escapeCallback:(()=>void)|null=null;
 const changelogMod=loadTsx('../src/ChangelogModal.tsx',{
  './escapeStack':{
   useEscapeHandler:(active:boolean,cb:()=>void)=>{
    escapeActive=active;
    escapeCallback=cb;
   },
  },
  './useFocusTrap':{useFocusTrap:()=>{}},
  'motion/react':{
   m:new Proxy({},{get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,...rest}:Record<string,unknown>)=>React.createElement(tag,rest,children as React.ReactNode)}),
  },
  './MotionProvider':{
   useMotion:()=>({tier:'full',reduced:false,userReduced:false,systemReduced:false}),
   modalBackdropProps:()=>({}),
   modalPanelProps:()=>({}),
   panelSwitchMotionProps:()=>({}),
  },
 });
 const ChangelogModal=changelogMod.default;
 let closed=0;

 const zhHtml=renderToStaticMarkup(React.createElement(ChangelogModal,{en:false,version:'0.1.14',onClose:()=>{closed+=1;}}));
 assert.equal(escapeActive,true);
 assert.ok(escapeCallback);
 (escapeCallback as ()=>void)();
 assert.equal(closed,1);
 assert.ok(zhHtml.includes('role="dialog"'));
 assert.ok(zhHtml.includes('aria-modal="true"'));
 assert.ok(zhHtml.includes('更新日志'));
 assert.ok(zhHtml.includes('v0.1.14'));
 assert.ok(zhHtml.includes('铸造厂与库存'));
 assert.ok(zhHtml.includes('遗物规划与游戏内覆盖层'));
 assert.ok(zhHtml.includes('anyWeaponPart'));
 assert.ok(zhHtml.includes('ThemeSelect'));

 const enHtml=renderToStaticMarkup(React.createElement(ChangelogModal,{en:true,version:'0.1.14',onClose:()=>{}}));
 assert.ok(enHtml.includes('What&#x27;s new'));
 assert.ok(enHtml.includes('Offline release notes'));
 assert.ok(enHtml.includes('Foundry &amp; Inventory'));
 assert.ok(enHtml.includes('Zariman'));
 assert.ok(enHtml.includes('SearchInput'));

 const changelogSource=readFileSync(new URL('../src/ChangelogModal.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(changelogSource,/\bfetch\s*\(/);

 const helpMod=loadTsx('../src/Help.tsx',{
  './themeCatalog':{communityThemes:[]},
  './UpdateFailureNotice':{__esModule:true,default:()=>null},
  './updateDiagnostics':{safeUpdateError:(e:unknown)=>String(e)},
  './DiagnosticTools':{__esModule:true,default:()=>null},
  './connectionDiagnostics':{connectionChecks:()=>({game:null,inventory:null}),inventoryFailureText:()=>null},
  './LocalGuide':{__esModule:true,default:()=>null},
  './ChangelogModal':{__esModule:true,default:()=>null},
  './escapeStack':{useEscapeHandler:()=>{}},
  './useFocusTrap':{useFocusTrap:()=>{}},
  './settingsModel':{languageKey:'myframe.language'},
  './useTheme':{useTheme:()=>({theme:null,apply:()=>{},reset:()=>{}})},
  './useMotionPreferences':{useMotionPreferences:()=>({preferences:{mode:'follow-theme',custom:{profile:'orokin',speed:1,hoverLift:true,rollingNumbers:true,pageTransitions:true,ambientEffects:true,chartAnimations:true},respectSystemReducedMotion:true},setPreferences:()=>{},setMode:()=>{},setCustomMotion:()=>{}})},
  './i18n':{currentLanguagePreference:()=>'auto'},
  'motion/react':{
   AnimatePresence:({children}:{children:React.ReactNode})=>children,
   m:new Proxy({},{get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,layoutId:_l,...rest}:Record<string,unknown>)=>React.createElement(tag,rest,children as React.ReactNode)}),
  },
  './MotionProvider':{
   useMotion:()=>({tier:'full',reduced:false,userReduced:false,systemReduced:false}),
   modalBackdropProps:()=>({}),
   modalPanelProps:()=>({}),
   panelSwitchMotionProps:()=>({}),
   MotionNumber:({value,prefix='',suffix=''}:{value:number;prefix?:string;suffix?:string})=>React.createElement('span',null,`${prefix}${value}${suffix}`),
   TabPill:({className}:{className?:string})=>React.createElement('span',{className,'aria-hidden':'true'}),
  },
  './motionModel':{
   MOTION_DURATIONS:{t1Fast:0.09,t1Base:0.14,t1Fade:0.095,t2Enter:0.18,t2Exit:0.13,t2Panel:0.24,t2Page:0.17},
   MOTION_EASE:{outExpo:[0.16,1,0.3,1],outQuart:[0.25,1,0.5,1]},
  },
  'react-i18next':{useTranslation:()=>({i18n:{language:'en'}})},
  '@tauri-apps/api/core':{invoke:async()=>({configured:false})},
  '@tauri-apps/api/app':{getVersion:async()=>'0.1.14'},
  './applicationUpdate':{checkApplicationUpdate:async()=>null},
  './StartupUpdate':{installApplicationUpdate:async()=>{}},
  './api':{native:false},
  './Collector':{useCollector:()=>({status:{enabled:false,code:'idle',scanCode:'idle',observedItems:0}})},
  './collectorStatusModel':{collectorWorkerStatus:()=>({degraded:false,label:'',hint:''})},
  './collectorSync':{requestGameSync:async()=>{}},
  './dataFreshness':{freshAccount:()=>false},
  './MarketIcon':{__esModule:true,default:()=>null},
  '../package.json':{version:'0.1.14'},
 });
 const helpEnHtml=renderToStaticMarkup(React.createElement(helpMod.default,{onNavigate:()=>{}}));
 assert.ok(helpEnHtml.includes('What&#x27;s new'));
 assert.ok(helpEnHtml.includes('Check for updates'));
 assert.ok(helpEnHtml.includes('0.1.14'));
});
