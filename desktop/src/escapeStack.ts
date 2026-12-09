import {useEffect,useRef} from 'react';

export type EscapeHandler=()=>boolean|void;

export interface EscapeKeyEvent{
 key:string;
 defaultPrevented?:boolean;
 isComposing?:boolean;
 altKey?:boolean;
 ctrlKey?:boolean;
 metaKey?:boolean;
 shiftKey?:boolean;
 preventDefault():void;
 stopPropagation():void;
}

export interface EscapeStack{
 push(handler:EscapeHandler,tag?:string):()=>void;
 handleKeyDown(event:EscapeKeyEvent):boolean;
 size():number;
 topTag():string|undefined;
 clear():void;
}

interface StackEntry{
 id:number;
 handler:EscapeHandler;
 tag?:string;
}

export function createEscapeStack():EscapeStack{
 const entries:StackEntry[]=[];
 let nextId=1;

 function push(handler:EscapeHandler,tag?:string):()=>void{
  const entry:StackEntry={id:nextId++,handler,tag};
  entries.push(entry);
  let removed=false;
  return()=>{
   if(removed)return;
   removed=true;
   const index=entries.indexOf(entry);
   if(index>=0)entries.splice(index,1);
  };
 }

 function handleKeyDown(event:EscapeKeyEvent):boolean{
  if(event.defaultPrevented||event.isComposing||event.key!=='Escape')return false;
  if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return false;
  if(!entries.length)return false;

  const snapshot=[...entries];
  for(let i=snapshot.length-1;i>=0;i-=1){
   const entry=snapshot[i];
   if(!entries.includes(entry))continue;
   if(entry.handler()===false)continue;
   event.preventDefault();
   event.stopPropagation();
   return true;
  }
  return false;
 }

 return{
  push,
  handleKeyDown,
  size:()=>entries.length,
  topTag:()=>entries[entries.length-1]?.tag,
  clear:()=>{entries.length=0;},
 };
}

const globalEscapeStack=createEscapeStack();
let windowListenerAttached=false;

function handleWindowKeyDown(event:KeyboardEvent):void{
 globalEscapeStack.handleKeyDown(event);
}

function syncWindowListener():void{
 if(typeof window==='undefined')return;
 const needsListener=globalEscapeStack.size()>0;
 if(needsListener&&!windowListenerAttached){
  window.addEventListener('keydown',handleWindowKeyDown,false);
  windowListenerAttached=true;
 }else if(!needsListener&&windowListenerAttached){
  window.removeEventListener('keydown',handleWindowKeyDown,false);
  windowListenerAttached=false;
 }
}

export function pushEscapeHandler(handler:EscapeHandler,tag?:string):()=>void{
 const remove=globalEscapeStack.push(handler,tag);
 syncWindowListener();
 return()=>{
  remove();
  syncWindowListener();
 };
}

export function hasEscapeHandlers():boolean{
 return globalEscapeStack.size()>0;
}

export function escapeHandlerCount():number{
 return globalEscapeStack.size();
}

export function topEscapeTag():string|undefined{
 return globalEscapeStack.topTag();
}

export function useEscapeHandler(active:boolean,onEscape:EscapeHandler,tag?:string):void{
 const handlerRef=useRef(onEscape);
 handlerRef.current=onEscape;

 useEffect(()=>{
  if(!active)return;
  return pushEscapeHandler(()=>handlerRef.current(),tag);
 },[active,tag]);
}
