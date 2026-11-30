import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';

function loadSearchInputModule(){
 const exports:any={};
 const source=readFileSync(new URL('../src/SearchInput.tsx',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 vm.runInNewContext(compiled,{
  exports,
  require:(name:string)=>{
   if(name==='react')return React;
   if(name==='react/jsx-runtime')return jsx;
   if(name.endsWith('.css'))return{};
   if(name==='./MarketIcon')return{__esModule:true,default:({name:iconName}:{name:string})=>React.createElement('svg',{'data-icon':iconName})};
   throw new Error(`Unexpected import: ${name}`);
  },
 });
 return exports;
}

function createFakeTimers(){
 let now=0;
 let nextId=1;
 const tasks=new Map<number,{at:number;fn:()=>void}>();
 return{
  setTimeout(fn:()=>void,ms:number){
   const id=nextId++;
   tasks.set(id,{at:now+ms,fn});
   return id;
  },
  clearTimeout(id:unknown){
   tasks.delete(id as number);
  },
  advance(ms:number){
   now+=ms;
   while(true){
    let dueId:number|null=null;
    let dueAt=Infinity;
    for(const [id,task] of tasks){
     if(task.at<=now&&task.at<dueAt){
      dueAt=task.at;
      dueId=id;
     }
    }
    if(dueId===null)break;
    const task=tasks.get(dueId)!;
    tasks.delete(dueId);
    task.fn();
   }
  },
  pendingCount(){return tasks.size;},
 };
}

const SearchInputModule=loadSearchInputModule();
const {createSearchController,DEFAULT_SEARCH_DEBOUNCE_MS}=SearchInputModule;
const SearchInput=SearchInputModule.default;

test('debounces typing updates by debounceMs and coalesces rapid keystrokes',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'',
  debounceMs:DEFAULT_SEARCH_DEBOUNCE_MS,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 controller.input('a');
 timers.advance(100);
 controller.input('as');
 timers.advance(100);
 controller.input('ash');
 assert.equal(controller.getDraft(),'ash');
 assert.deepEqual(emitted,[]);

 timers.advance(179);
 assert.deepEqual(emitted,[]);
 timers.advance(1);
 assert.deepEqual(emitted,['ash']);
 assert.equal(controller.hasPending(),false);
});

test('never emits mid-composition for CJK IME and flushes immediately on compositionEnd without duplicates',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 controller.compositionStart();
 controller.input('z',true);
 controller.input('zh',true);
 controller.input('zhan',true);
 timers.advance(1000);
 assert.deepEqual(emitted,[]);
 assert.equal(controller.getDraft(),'zhan');

 controller.compositionEnd('战甲');
 assert.deepEqual(emitted,['战甲']);
 assert.equal(controller.isComposing(),false);
 assert.equal(controller.hasPending(),false);

 // Browser trailing input event after compositionEnd should not schedule a duplicate emit.
 controller.input('战甲',false);
 timers.advance(500);
 assert.deepEqual(emitted,['战甲']);
});

test('Enter flushes pending draft immediately and cancels debounce timer; ignored mid-composition',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 controller.input('volt');
 assert.equal(controller.hasPending(),true);
 assert.equal(controller.enter(false),true);
 assert.deepEqual(emitted,['volt']);
 assert.equal(controller.hasPending(),false);

 timers.advance(500);
 assert.deepEqual(emitted,['volt']);

 controller.compositionStart();
 controller.input('volt p',true);
 assert.equal(controller.enter(true),false);
 assert.deepEqual(emitted,['volt']);
});

test('Escape clears non-empty draft and stops propagation, lets empty draft bubble, and respects IME',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 // Empty draft: Escape bubbles to parent modal.
 const emptyEscape=controller.escape(false);
 assert.equal(emptyEscape.handled,false);
 assert.equal(emptyEscape.draft,'');
 assert.deepEqual(emitted,[]);

 // Non-empty draft: clears immediately and signals handled.
 controller.input('mesa');
 const clearEscape=controller.escape(false);
 assert.equal(clearEscape.handled,true);
 assert.equal(clearEscape.draft,'');
 assert.equal(controller.getDraft(),'');
 assert.equal(controller.hasPending(),false);
 assert.deepEqual(emitted,['']);

 timers.advance(500);
 assert.deepEqual(emitted,['']);

 // Second Escape now bubbles because draft is empty.
 const secondEscape=controller.escape(false);
 assert.equal(secondEscape.handled,false);
 assert.equal(secondEscape.draft,'');

 // IME active: Escape must not clear draft.
 controller.compositionStart();
 controller.input('me',true);
 const imeEscape=controller.escape(true);
 assert.equal(imeEscape.handled,false);
 assert.equal(imeEscape.draft,'me');
 assert.equal(controller.getDraft(),'me');
});

test('backspacing to empty flushes immediately without waiting for debounceMs',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'ash',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 controller.input('');
 assert.deepEqual(emitted,['']);
 assert.equal(controller.hasPending(),false);
});

test('external value changes sync draft and cancel pending debounce without clobbering on parent echo',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 // Type and commit 'a', then immediately type 'ab' before parent echoes 'a'.
 controller.input('a');
 timers.advance(180);
 assert.deepEqual(emitted,['a']);
 controller.input('ab');
 assert.equal(controller.syncExternal('a'),false);
 assert.equal(controller.getDraft(),'ab');
 assert.equal(controller.hasPending(),true);

 // External reset to '' cancels pending timer and resets draft.
 assert.equal(controller.syncExternal(''),true);
 assert.equal(controller.getDraft(),'');
 assert.equal(controller.hasPending(),false);
 timers.advance(500);
 assert.deepEqual(emitted,['a']);
});

test('clear button resets draft immediately and dispose cancels pending timers',()=>{
 const timers=createFakeTimers();
 const emitted:string[]=[];
 const controller=createSearchController({
  initialValue:'rhino',
  debounceMs:180,
  onChange:(v:string)=>emitted.push(v),
  timers,
 });

 controller.clear();
 assert.equal(controller.getDraft(),'');
 assert.deepEqual(emitted,['']);

 controller.input('nova');
 assert.equal(timers.pendingCount(),1);
 controller.dispose();
 assert.equal(timers.pendingCount(),0);
 timers.advance(500);
 assert.deepEqual(emitted,['']);
});

test('SearchInput renders expected accessible markup and clear button disabled state',()=>{
 const emptyHtml=renderToStaticMarkup(React.createElement(SearchInput,{
  id:'inv-search',
  value:'',
  onChange:()=>{},
  placeholder:'Search inventory',
  ariaLabel:'Search inventory',
  clearLabel:'Clear inventory search',
  className:'inventorySearchV3',
 }));
 assert.ok(emptyHtml.includes('id="inv-search"'));
 assert.ok(emptyHtml.includes('class="searchInput inventorySearchV3"'));
 assert.ok(emptyHtml.includes('aria-label="Search inventory"'));
 assert.ok(emptyHtml.includes('aria-label="Clear inventory search"'));
 assert.match(emptyHtml,/<button[^>]*disabled=""/);

 const filledHtml=renderToStaticMarkup(React.createElement(SearchInput,{
  value:'ash',
  onChange:()=>{},
  ariaLabel:'Search',
  clearLabel:'Clear',
 }));
 assert.ok(filledHtml.includes('value="ash"'));
 assert.doesNotMatch(filledHtml,/<button[^>]*disabled=""/);
});

test('MarketIcon sets explicit SVG size and stroke defaults so search icons never render as filled black blobs',()=>{
 const marketIconSource=readFileSync(new URL('../src/MarketIcon.tsx',import.meta.url),'utf8');
 assert.match(marketIconSource,/fill="none"/);
 assert.match(marketIconSource,/stroke="currentColor"/);
 assert.match(marketIconSource,/width=\{16\}/);
 assert.match(marketIconSource,/height=\{16\}/);
 assert.match(marketIconSource,/\.\/marketIcon\.css/);

 const searchSource=readFileSync(new URL('../src/SearchInput.tsx',import.meta.url),'utf8');
 assert.match(searchSource,/\.\/searchInput\.css/);
});
