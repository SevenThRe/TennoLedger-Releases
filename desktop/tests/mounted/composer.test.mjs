import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const require=createRequire(new URL('../../package.json',import.meta.url));
const {build}=require('esbuild');
const built=await build({
 stdin:{
  contents:`import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MotionProvider} from './MotionProvider';
import C from './QuoteOrderComposer';
function App(){
 const [target,setTarget]=useState(window.initialTarget);
 const [,update]=useState(0);
 window.changeTarget=setTarget;
 window.rerender=()=>update(x=>x+1);
 window.currentTarget=target;
 return <MotionProvider><C key={target.slug} target={target} mode="sell" suggested={5} en={false} onPosted={()=>window.posted++} onVariant={patch=>{window.trace.push({type:'onVariant',patch});setTarget(v=>({...v,...patch}));}}/></MotionProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);`,
  resolveDir:fileURLToPath(new URL('../../src/',import.meta.url)),
  loader:'tsx',
 },
 bundle:true,
 write:false,
 format:'iife',
 jsx:'automatic',
 plugins:[
  {
   name:'css-stub',
   setup(b){
    b.onResolve({filter:/\.css$/},a=>({path:a.path,namespace:'css-stub'}));
    b.onLoad({filter:/.*/,namespace:'css-stub'},()=>({loader:'js',contents:''}));
   },
  },
  {
   name:'local-boundaries',
   setup(b){
    b.onResolve({filter:/^(\.\/MarketAccount|\.\/api|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/},a=>({path:a.path,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({
     loader:'js',
     contents:a.path==='./api'
      ?'export const native=true;'
      :a.path==='./MarketAccount'
       ?'export const useMarketSession=()=>window.session;export const sessionChanged=()=>{};'
       :a.path==='@tauri-apps/api/event'
        ?'export const listen=async()=>()=>{};export const emit=async()=>{};'
        :'export const invoke=(...args)=>window.mockInvoke(...args);export const isTauri=()=>false;',
    }));
   },
  },
 ],
});

const SUBTYPE_LABELS={intact:'完整',exceptional:'优良',flawless:'无暇',radiant:'光辉'};
const tick=()=>new Promise(r=>setTimeout(r,40));
const catalog={data:[{id:'axi',slug:'axi_c12_relic',subtypes:['intact','exceptional','flawless','radiant'],bulkTradable:true}]};

async function mount({delay=false,create='ok'}={}){
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost',runScripts:'dangerously',pretendToBeVisual:true});
 const w=dom.window;
 w.matchMedia=()=>({matches:true,media:'',onchange:null,addListener:()=>{},removeListener:()=>{},addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>false});
 w.trace=[];
 w.posted=0;
 w.session={connected:true,verified:true,accountId:'test',sessionGeneration:1,platform:'pc'};
 w.initialTarget={id:'axi',slug:'axi_c12_relic',name:'Axi C12',englishName:'Axi C12',subtype:'flawless'};
 const catalogs=[],creates=[];
 w.mockInvoke=(command,args)=>{
  w.trace.push({type:'invoke',command,args});
  if(args?.action==='items')return delay?new Promise(resolve=>catalogs.push({resolve,platform:args.platform})):Promise.resolve(catalog);
  if(args?.action==='create'){
   if(create==='uncertain')return Promise.reject(Error('network response lost'));
   if(create==='trace-rejected')return Promise.reject('ERR::MARKET_LOGIN_WITH_TRACE::{"detail":"ERR::MARKET_HTTP_INVALID_FIELDS::{\\"status\\":422,\\"detail\\":\\"\\"}","traceId":"t-422"}');
   if(create==='pending')return new Promise(resolve=>creates.push(resolve));
   return Promise.resolve({data:{id:'LOCAL-MOCK-ONLY'}});
  }
  throw Error(`Unexpected mock command: ${command}`);
 };
 w.eval(built.outputFiles[0].text);
 await tick();
 await tick();
 const subtypeTrigger=()=>w.document.querySelector('button.themeSelectTrigger[aria-label="类型"]');
 const change=async patch=>{w.changeTarget({...w.currentTarget,...patch});await tick();};
 const selectSubtype=async subtype=>{
  const trigger=subtypeTrigger();
  assert.ok(trigger,'ThemeSelect trigger should be mounted');
  trigger.click();
  await tick();
  const label=SUBTYPE_LABELS[subtype]??subtype;
  const items=Array.from(w.document.querySelectorAll('[role="menuitemradio"]'));
  const targetItem=items.find(el=>el.textContent?.trim()===label);
  assert.ok(targetItem,`ThemeSelect menu should contain option "${label}"`);
  targetItem.click();
  await tick();
 };
 const edit=async(selector,value)=>{
  const el=w.document.querySelector(selector);
  assert.ok(el,`Missing input ${selector}`);
  Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(el,value);
  el.dispatchEvent(new w.Event('input',{bubbles:true}));
  await tick();
 };
 const submit=async()=>{w.document.querySelector('form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();};
 return {dom,w,catalogs,creates,subtypeTrigger,selectSubtype,change,edit,submit};
}

for(const subtype of ['intact','radiant']){
 const h=await mount();
 await h.change({subtype});
 assert.equal(h.subtypeTrigger().textContent.trim(),SUBTYPE_LABELS[subtype]);
 await h.submit();
 assert.equal(h.w.trace.find(t=>t.args?.action==='create').args.body.subtype,subtype);
 h.dom.window.close();
 console.log('PASS same slug => '+subtype+' ThemeSelect/payload');
}
{
 const h=await mount({delay:true});
 await h.change({subtype:'intact'});
 h.catalogs[0].resolve(catalog);
 await tick();
 await tick();
 assert.equal(h.w.currentTarget.subtype,'intact');
 assert.equal(h.subtypeTrigger().textContent.trim(),SUBTYPE_LABELS.intact);
 await h.submit();
 assert.equal(h.w.trace.find(t=>t.args?.action==='create').args.body.subtype,'intact');
 h.dom.window.close();
 console.log('PASS delayed old catalog uses latest variant');
}
{
 const h=await mount({delay:true});
 await h.change({platform:'xbox',subtype:'radiant'});
 assert.equal(h.catalogs.length,2);
 assert.equal(h.catalogs[1].platform,'xbox');
 h.catalogs[0].resolve(catalog);
 await tick();
 assert.equal(h.subtypeTrigger(),null);
 h.catalogs[1].resolve(catalog);
 await tick();
 await tick();
 await h.submit();
 const body=h.w.trace.find(t=>t.args?.action==='create').args;
 assert.equal(body.platform,'xbox');
 assert.equal(body.body.subtype,'radiant');
 h.dom.window.close();
 console.log('PASS platform invalidates previous catalog');
}
{
 const h=await mount();
 await h.edit('[aria-label="订单数量"]','7');
 await h.edit('[aria-label="订单价格"]','27');
 await h.selectSubtype('radiant');
 await h.edit('[aria-label="订单价格"]','27');
 assert.equal(h.w.currentTarget.subtype,'radiant');
 assert.equal(h.w.document.querySelector('[aria-label="订单数量"]').value,'7');
 assert.equal(h.w.document.querySelector('[aria-label="订单价格"]').value,'27');
 assert.equal(h.w.trace.filter(t=>t.args?.action==='items').length,1);
 await h.submit();
 const payload=h.w.trace.find(t=>t.args?.action==='create').args.body;
 assert.equal(payload.quantity,7);
 assert.equal(payload.platinum,27);
 assert.equal(payload.subtype,'radiant');
 h.dom.window.close();
 console.log('PASS edits survive onVariant echo via real ThemeSelect without catalog reload');
}
{
 const h=await mount({create:'pending'});
 await h.submit();
 assert.ok(h.subtypeTrigger().disabled);
 await h.submit();
 assert.equal(h.creates.length,1);
 await h.change({subtype:'intact'});
 assert.ok(h.subtypeTrigger().disabled);
 h.w.session={...h.w.session,accountId:'other',sessionGeneration:2};
 h.w.rerender();
 await tick();
 h.creates[0]({data:{id:'OLD-ACCOUNT'}});
 await tick();
 assert.equal(h.w.posted,0);
 h.dom.window.close();
 console.log('PASS busy dedup and stale account receipt isolation');
}
{
 const h=await mount({create:'uncertain'});
 await h.submit();
 assert.ok(h.subtypeTrigger().disabled);
 assert.match(h.w.document.body.textContent,/请核对订单/);
 await h.change({subtype:'intact'});
 assert.ok(h.subtypeTrigger().disabled);
 h.dom.window.close();
 console.log('PASS uncertain receipt stays blocked on variant switch');
}
{
 const h=await mount({create:'trace-rejected'});
 await h.submit();
 assert.equal(h.subtypeTrigger().disabled,false,'Definite 422 wrapped in MARKET_LOGIN_WITH_TRACE must keep composer editable');
 assert.equal(h.w.document.body.textContent.includes('请核对订单'),false,'Definite 422 must not enter uncertain receipt state');
 assert.match(h.w.document.body.textContent,/422/);
 h.dom.window.close();
 console.log('PASS MARKET_LOGIN_WITH_TRACE wrapped 422 keeps composer editable');
}
console.log('PASS 8 mounted production composer scenarios (real ThemeSelect + MotionProvider); no real IPC/network');
