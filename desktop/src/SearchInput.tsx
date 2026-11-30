import {useEffect,useRef,useState} from 'react';
import MarketIcon from './MarketIcon';
import './searchInput.css';

export const DEFAULT_SEARCH_DEBOUNCE_MS=180;

export interface SearchControllerTimers{
 setTimeout(fn:()=>void,ms:number):unknown;
 clearTimeout(id:unknown):void;
}

export interface SearchControllerOptions{
 initialValue:string;
 debounceMs?:number;
 onChange:(value:string)=>void;
 onDraftChange?:(draft:string)=>void;
 timers?:SearchControllerTimers;
}

export interface SearchEscapeResult{
 handled:boolean;
 draft:string;
}

export interface SearchController{
 getDraft():string;
 isComposing():boolean;
 hasPending():boolean;
 setDebounceMs(ms:number):void;
 setOnChange(fn:(value:string)=>void):void;
 syncExternal(value:string):boolean;
 compositionStart():void;
 compositionEnd(finalValue:string):void;
 input(nextValue:string,isComposingEvent?:boolean):void;
 enter(isComposingEvent?:boolean):boolean;
 escape(isComposingEvent?:boolean):SearchEscapeResult;
 clear():void;
 dispose():void;
}

const defaultTimers:SearchControllerTimers={
 setTimeout:(fn,ms)=>globalThis.setTimeout(fn,ms),
 clearTimeout:(id)=>globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function createSearchController(options:SearchControllerOptions):SearchController{
 const timers=options.timers??defaultTimers;
 let debounceMs=options.debounceMs??DEFAULT_SEARCH_DEBOUNCE_MS;
 let onChange=options.onChange;
 const onDraftChange=options.onDraftChange;
 let draft=options.initialValue;
 let lastExternal=options.initialValue;
 let lastCommitted=options.initialValue;
 let composing=false;
 let timer:unknown=null;

 function cancelPending():void{
  if(timer!==null){
   timers.clearTimeout(timer);
   timer=null;
  }
 }

 function updateDraft(next:string):void{
  if(draft===next)return;
  draft=next;
  onDraftChange?.(draft);
 }

 function commit(force=false):void{
  cancelPending();
  if(!force&&draft===lastCommitted)return;
  lastCommitted=draft;
  onChange(draft);
 }

 return{
  getDraft:()=>draft,
  isComposing:()=>composing,
  hasPending:()=>timer!==null,
  setDebounceMs(ms:number){debounceMs=ms;},
  setOnChange(fn:(value:string)=>void){onChange=fn;},
  syncExternal(value:string):boolean{
   if(value===lastExternal)return false;
   lastExternal=value;
   if(value===lastCommitted)return false;
   cancelPending();
   composing=false;
   lastCommitted=value;
   if(draft!==value){
    draft=value;
    onDraftChange?.(draft);
    return true;
   }
   return false;
  },
  compositionStart():void{
   composing=true;
   cancelPending();
  },
  compositionEnd(finalValue:string):void{
   composing=false;
   cancelPending();
   updateDraft(finalValue);
   commit(false);
  },
  input(nextValue:string,isComposingEvent=false):void{
   cancelPending();
   updateDraft(nextValue);
   if(composing||isComposingEvent)return;
   if(draft===lastCommitted)return;
   if(debounceMs<=0||draft.trim()===''){
    commit(false);
    return;
   }
   timer=timers.setTimeout(()=>{
    timer=null;
    commit(false);
   },debounceMs);
  },
  enter(isComposingEvent=false):boolean{
   if(composing||isComposingEvent)return false;
   if(timer===null&&draft===lastCommitted)return false;
   commit(true);
   return true;
  },
  escape(isComposingEvent=false):SearchEscapeResult{
   if(composing||isComposingEvent)return{handled:false,draft};
   if(!draft.length)return{handled:false,draft};
   cancelPending();
   updateDraft('');
   lastCommitted='';
   onChange('');
   return{handled:true,draft:''};
  },
  clear():void{
   cancelPending();
   composing=false;
   const hadContent=draft.length>0||lastCommitted.length>0;
   updateDraft('');
   lastCommitted='';
   if(hadContent)onChange('');
  },
  dispose():void{
   cancelPending();
  },
 };
}

export interface SearchInputProps{
 id?:string;
 value:string;
 onChange:(value:string)=>void;
 placeholder?:string;
 ariaLabel?:string;
 clearLabel?:string;
 debounceMs?:number;
 className?:string;
 autoFocus?:boolean;
 disabled?:boolean;
}

export default function SearchInput({
 id,
 value,
 onChange,
 placeholder,
 ariaLabel,
 clearLabel,
 debounceMs=DEFAULT_SEARCH_DEBOUNCE_MS,
 className,
 autoFocus=false,
 disabled=false,
}:SearchInputProps){
 const [draft,setDraft]=useState(value);
 const inputRef=useRef<HTMLInputElement>(null);
 const controllerRef=useRef<SearchController|null>(null);

 if(!controllerRef.current){
  controllerRef.current=createSearchController({
   initialValue:value,
   debounceMs,
   onChange,
   onDraftChange:setDraft,
  });
 }

 const controller=controllerRef.current;
 controller.setOnChange(onChange);
 controller.setDebounceMs(debounceMs);

 useEffect(()=>{
  controller.syncExternal(value);
 },[controller,value]);

 useEffect(()=>{
  if(disabled)controller.dispose();
 },[controller,disabled]);

 useEffect(()=>()=>controller.dispose(),[controller]);

 return(
  <div
   className={className?`searchInput ${className}`:'searchInput'}
   onClick={event=>{if(event.target===event.currentTarget&&!disabled)inputRef.current?.focus();}}
  >
   <MarketIcon name="search"/>
   <input
    ref={inputRef}
    id={id}
    type="text"
    autoComplete="off"
    value={draft}
    placeholder={placeholder}
    aria-label={ariaLabel}
    autoFocus={autoFocus}
    disabled={disabled}
    onCompositionStart={()=>{controller.compositionStart();}}
    onCompositionEnd={event=>{controller.compositionEnd(event.currentTarget.value);}}
    onChange={event=>{controller.input(event.target.value,Boolean((event.nativeEvent as InputEvent|undefined)?.isComposing));}}
    onKeyDown={event=>{
     const composingEvent=Boolean(event.nativeEvent?.isComposing);
     if(event.key==='Escape'){
      const result=controller.escape(composingEvent);
      if(result.handled){
       event.preventDefault();
       event.stopPropagation();
       event.nativeEvent?.stopPropagation?.();
       inputRef.current?.focus({preventScroll:true});
      }
     }else if(event.key==='Enter'){
      controller.enter(composingEvent);
     }
    }}
   />
   <button
    type="button"
    className="searchInputClear"
    aria-label={clearLabel??'Clear search'}
    title={clearLabel??'Clear search'}
    disabled={disabled||!draft}
    onClick={()=>{
     if(disabled)return;
     controller.clear();
     inputRef.current?.focus({preventScroll:true});
    }}
   >
    <MarketIcon name="close"/>
   </button>
  </div>
 );
}
