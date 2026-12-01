import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';

function loadThemeSelectModule(){
 const exports:any={};
 const source=readFileSync(new URL('../src/ThemeSelect.tsx',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
 }).outputText;
 vm.runInNewContext(compiled,{
  exports,
  require:(name:string)=>{
   if(name==='react')return React;
   if(name==='react/jsx-runtime')return jsx;
   if(name==='react-dom')return{createPortal:(node:React.ReactNode)=>node};
   if(name==='@radix-ui/react-icons')return{
    CheckIcon:()=>React.createElement('svg',{'data-icon':'check'}),
    ChevronDownIcon:()=>React.createElement('svg',{'data-icon':'chevron'}),
   };
   if(name==='./escapeStack')return{useEscapeHandler:()=>{}};
   if(name==='motion/react')return{
    AnimatePresence:({children}:{children:React.ReactNode})=>children,
    m:new Proxy({},{get:(_t,tag:string)=>({children,initial:_i,animate:_a,exit:_e,transition:_tr,...rest}:Record<string,unknown>)=>React.createElement(tag,rest,children as React.ReactNode)}),
   };
   if(name==='./MotionProvider')return{
    useMotion:()=>({tier:'full',reduced:false,userReduced:false,systemReduced:false}),
    popoverMotionProps:()=>({}),
   };
   if(name.endsWith('.css'))return{};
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
   for(const [id,task] of [...tasks]){
    if(task.at<=now){
     tasks.delete(id);
     task.fn();
    }
   }
  },
 };
}

const ThemeSelectModule=loadThemeSelectModule();
const {findTypeaheadMatch,createTypeaheadBuffer,TYPEAHEAD_RESET_MS}=ThemeSelectModule;
const ThemeSelect=ThemeSelectModule.default;

const englishOptions=[
 ['amount','Amount'],
 ['alpha','Alpha'],
 ['alpine','Alpine'],
 ['beta','Beta'],
 ['set','Set completion'],
] as const;

const zhOptions=[
 ['name','按名称排序'],
 ['plat','按白金排序'],
 ['ducats','按杜卡德排序'],
 ['ducanator','杜卡德 / 白金'],
] as const;

test('findTypeaheadMatch performs case-insensitive prefix match with cyclic wraparound from currentIndex + 1',()=>{
 assert.equal(findTypeaheadMatch(englishOptions,'a',-1),0);
 assert.equal(findTypeaheadMatch(englishOptions,'A',0),1);
 assert.equal(findTypeaheadMatch(englishOptions,'a',1),2);
 assert.equal(findTypeaheadMatch(englishOptions,'a',2),0);
 assert.equal(findTypeaheadMatch(englishOptions,'b',3),3);
 assert.equal(findTypeaheadMatch(englishOptions,'alp',0),1);
 assert.equal(findTypeaheadMatch(englishOptions,'alpi',1),2);
});

test('findTypeaheadMatch prefers prefix matches over substring matches and supports CJK fallback',()=>{
 // '杜卡' is a prefix of index 3 ('杜卡德 / 白金') and a substring of index 2 ('按杜卡德排序').
 assert.equal(findTypeaheadMatch(zhOptions,'杜卡',0),3);
 // '白金' is only a substring; starting from index 0 finds index 1 ('按白金排序'), then wraps to index 3.
 assert.equal(findTypeaheadMatch(zhOptions,'白金',0),1);
 assert.equal(findTypeaheadMatch(zhOptions,'白金',1),3);
 // English substring fallback.
 assert.equal(findTypeaheadMatch(englishOptions,'completion',0),4);
});

test('findTypeaheadMatch returns -1 on empty options, blank queries, or no match',()=>{
 assert.equal(findTypeaheadMatch([],'a',0),-1);
 assert.equal(findTypeaheadMatch(englishOptions,'',0),-1);
 assert.equal(findTypeaheadMatch(englishOptions,'   ',0),-1);
 assert.equal(findTypeaheadMatch(englishOptions,'zzz',0),-1);
 assert.equal(findTypeaheadMatch(englishOptions,'beta',99),3);
});

test('rolling 600ms typeahead buffer refines multi-character prefixes, cycles repeated chars, and resets on timeout',()=>{
 const timers=createFakeTimers();
 const buffer=createTypeaheadBuffer(TYPEAHEAD_RESET_MS,timers);

 // Start at Beta (3): 'a' -> Amount (0), 'l' -> Alpha (1), 'p' -> stays Alpha (1), 'i' -> Alpine (2).
 let idx=buffer.push('a',englishOptions,3);
 assert.equal(idx,0);
 idx=buffer.push('l',englishOptions,idx);
 assert.equal(idx,1);
 idx=buffer.push('p',englishOptions,idx);
 assert.equal(idx,1);
 idx=buffer.push('i',englishOptions,idx);
 assert.equal(idx,2);
 assert.equal(buffer.getBuffer(),'alpi');

 // After 600ms, buffer resets and next 'a' cycles forward from Alpine (2) -> Amount (0).
 timers.advance(TYPEAHEAD_RESET_MS);
 assert.equal(buffer.getBuffer(),'');
 idx=buffer.push('a',englishOptions,idx);
 assert.equal(idx,0);

 // Rapid repeated 'a' within 600ms cycles to Alpha (1) -> Alpine (2).
 idx=buffer.push('a',englishOptions,idx);
 assert.equal(idx,1);
 idx=buffer.push('a',englishOptions,idx);
 assert.equal(idx,2);

 buffer.reset();
 assert.equal(buffer.getBuffer(),'');
});

test('ThemeSelect keeps its existing prop signature and renders accessible closed trigger markup',()=>{
 const html=renderToStaticMarkup(React.createElement(ThemeSelect,{
  label:'Inventory ordering',
  value:'beta',
  options:englishOptions,
  onChange:()=>{},
 }));
 assert.ok(html.includes('aria-label="Inventory ordering"'));
 assert.ok(html.includes('aria-haspopup="menu"'));
 assert.ok(html.includes('aria-expanded="false"'));
 assert.ok(html.includes('>Beta<'));

 const disabledHtml=renderToStaticMarkup(React.createElement(ThemeSelect,{
  label:'Inventory ordering',
  value:'alpha',
  options:englishOptions,
  onChange:()=>{},
  disabled:true,
 }));
 assert.match(disabledHtml,/<button[^>]*disabled=""/);
});
