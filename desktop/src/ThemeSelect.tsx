import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {CheckIcon,ChevronDownIcon} from '@radix-ui/react-icons';
import {AnimatePresence,m} from 'motion/react';
import {useEscapeHandler} from './escapeStack';
import {popoverMotionProps,useMotion} from './MotionProvider';
import './themeSelect.css';

export const TYPEAHEAD_RESET_MS=600;

export interface TypeaheadTimers{
 setTimeout(fn:()=>void,ms:number):unknown;
 clearTimeout(id:unknown):void;
}

export interface TypeaheadBuffer{
 push(key:string,options:readonly (readonly string[])[],currentIndex:number):number;
 getBuffer():string;
 reset():void;
}

const defaultTimers:TypeaheadTimers={
 setTimeout:(fn,ms)=>globalThis.setTimeout(fn,ms),
 clearTimeout:(id)=>globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function findTypeaheadMatch(options:readonly (readonly string[])[],query:string,currentIndex=-1):number{
 if(!options.length)return -1;
 const needle=query.trim().toLocaleLowerCase();
 if(!needle)return -1;
 const start=currentIndex>=0&&currentIndex<options.length?(currentIndex+1)%options.length:0;

 for(let offset=0;offset<options.length;offset+=1){
  const index=(start+offset)%options.length;
  const text=(options[index]?.[1]??options[index]?.[0]??'').toLocaleLowerCase();
  if(text.startsWith(needle))return index;
 }

 for(let offset=0;offset<options.length;offset+=1){
  const index=(start+offset)%options.length;
  const text=(options[index]?.[1]??options[index]?.[0]??'').toLocaleLowerCase();
  if(text.includes(needle))return index;
 }

 return -1;
}

export function createTypeaheadBuffer(resetMs=TYPEAHEAD_RESET_MS,timers:TypeaheadTimers=defaultTimers):TypeaheadBuffer{
 let buffer='';
 let timer:unknown=null;

 function clearTimer():void{
  if(timer!==null){
   timers.clearTimeout(timer);
   timer=null;
  }
 }

 function reset():void{
  clearTimer();
  buffer='';
 }

 function push(key:string,options:readonly (readonly string[])[],currentIndex:number):number{
  clearTimer();
  const nextBuffer=buffer+key;
  buffer=nextBuffer;
  timer=timers.setTimeout(()=>{
   timer=null;
   buffer='';
  },resetMs);

  if(!options.length)return -1;

  if(nextBuffer.length===1){
   return findTypeaheadMatch(options,nextBuffer,currentIndex);
  }

  const searchFrom=currentIndex>=0&&currentIndex<options.length?(currentIndex-1+options.length)%options.length:-1;
  const multiMatch=findTypeaheadMatch(options,nextBuffer,searchFrom);
  if(multiMatch>=0)return multiMatch;

  const lowerKey=key.toLocaleLowerCase();
  const repeatedSameChar=Array.from(nextBuffer.toLocaleLowerCase()).every(ch=>ch===lowerKey);
  if(repeatedSameChar){
   return findTypeaheadMatch(options,key,currentIndex);
  }
  return -1;
 }

 return{
  push,
  getBuffer:()=>buffer,
  reset,
 };
}

function isTypeaheadKey(event:ReactKeyboardEvent,hasBuffer:boolean):boolean{
 if(event.nativeEvent?.isComposing)return false;
 if(event.ctrlKey||event.metaKey||event.altKey)return false;
 if(event.key.length!==1)return false;
 if(event.key===' '&&!hasBuffer)return false;
 return true;
}

/** Theme-owned popup: avoids OS select colours and clipping by scroll panels. */
export default function ThemeSelect({label,value,options,onChange,disabled=false,className}:{label:string;value:string;options:readonly (readonly string[])[];onChange:(value:string)=>void;disabled?:boolean;className?:string}){
 const id=useId(),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const pendingFocusIndex=useRef<number|null>(null);
 const typeaheadRef=useRef<TypeaheadBuffer|null>(null);
 if(!typeaheadRef.current)typeaheadRef.current=createTypeaheadBuffer();
 const [open,setOpen]=useState(false),[position,setPosition]=useState({left:0,top:0,minWidth:120,maxWidth:320,maxHeight:320,up:false});
 const motion = useMotion(); const {reduced} = motion;

 const focusOption=(index:number)=>{
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button')??[]);
  const target=buttons[index];
  if(!target)return;
  target.focus({preventScroll:true});
  target.scrollIntoView?.({block:'nearest'});
 };

 const close=(focus=false)=>{
  typeaheadRef.current?.reset();
  pendingFocusIndex.current=null;
  setOpen(false);
  if(focus)trigger.current?.focus();
 };

 useEscapeHandler(open&&!disabled,()=>{
  close(true);
 });

 useEffect(()=>{
  if(disabled&&open)close(false);
 },[disabled,open]);

 useEffect(()=>()=>typeaheadRef.current?.reset(),[]);

 useLayoutEffect(()=>{
  if(!open||disabled)return;
  const place=()=>{
   const r=trigger.current?.getBoundingClientRect(),el=menu.current;
   if(!r||!el)return;
   const maxWidth=Math.max(120,window.innerWidth-16);
   const minWidth=Math.min(r.width,maxWidth);
   const estHeight=Math.min(options.length*36+14,320);
   const below=window.innerHeight-r.bottom-12,above=r.top-12;
   const up=below<estHeight&&above>below;
   const maxHeight=Math.min(320,Math.max(40,up?above:below));
   el.style.minWidth=`${minWidth}px`;
   el.style.maxWidth=`${maxWidth}px`;
   el.style.maxHeight=`${maxHeight}px`;
   el.dataset.scrolling='false';
   el.dataset.scrolling=el.scrollHeight>el.clientHeight+1?'true':'false';
   const menuWidth=Math.min(Math.max(minWidth,el.offsetWidth),maxWidth);
   const menuHeight=Math.min(el.offsetHeight||estHeight,maxHeight);
   const preferredLeft=r.left+menuWidth<=window.innerWidth-8?r.left:r.right-menuWidth;
   const left=Math.max(8,Math.min(preferredLeft,Math.max(8,window.innerWidth-menuWidth-8)));
   const top=up?Math.max(8,r.top-menuHeight-5):r.bottom+5;
   setPosition({left,top,minWidth,maxWidth,maxHeight,up});
  };
  place();
  window.addEventListener('resize',place);
  return()=>{window.removeEventListener('resize',place);};
 },[open,disabled,options.length]);

 useEffect(()=>{
  if(!open||disabled)return;
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button')??[]);
  if(pendingFocusIndex.current!==null&&buttons[pendingFocusIndex.current]){
   focusOption(pendingFocusIndex.current);
   pendingFocusIndex.current=null;
  }else{
   menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({preventScroll:true});
  }

  const outside=(e:PointerEvent)=>{
   if(!trigger.current?.contains(e.target as Node)&&!menu.current?.contains(e.target as Node))close(false);
  };

  const scrollStarts=new Map<EventTarget,[number,number]>();
  for(let parent=trigger.current?.parentElement??null;parent;parent=parent.parentElement){
   scrollStarts.set(parent,[parent.scrollLeft,parent.scrollTop]);
  }
  if(document.scrollingElement){
   scrollStarts.set(document.scrollingElement,[document.scrollingElement.scrollLeft,document.scrollingElement.scrollTop]);
  }
  scrollStarts.set(window,[window.scrollX,window.scrollY]);

  const onScroll=(event:Event)=>{
   if(menu.current&&event.target instanceof Node&&menu.current.contains(event.target))return;
   const target=event.target===document?document.scrollingElement:event.target;
   if(!target)return;
   const initial=scrollStarts.get(target);
   if(!initial)return;
   const currentLeft=target===window?window.scrollX:(target as Element).scrollLeft;
   const currentTop=target===window?window.scrollY:(target as Element).scrollTop;
   if(initial[0]!==currentLeft||initial[1]!==currentTop){
    close(false);
   }
  };

  document.addEventListener('pointerdown',outside);
  window.addEventListener('scroll',onScroll,true);
  return()=>{
   document.removeEventListener('pointerdown',outside);
   window.removeEventListener('scroll',onScroll,true);
  };
 },[open,disabled]);

 return <><button ref={trigger} type="button" className={className?`themeSelectTrigger ${className}`:'themeSelectTrigger'} disabled={disabled} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined} onClick={()=>{if(!disabled){if(open)close(false);else setOpen(true);}}} onKeyDown={e=>{
  if(disabled)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   setOpen(true);
  }else if(isTypeaheadKey(e,typeaheadRef.current!.getBuffer().length>0)){
   e.preventDefault();
   const selectedIndex=options.findIndex(o=>o[0]===value);
   const match=typeaheadRef.current!.push(e.key,options,selectedIndex);
   if(match>=0)pendingFocusIndex.current=match;
   if(!open)setOpen(true);
   else if(match>=0)focusOption(match);
  }
 }}><span>{options.find(o=>o[0]===value)?.[1]??value}</span><ChevronDownIcon/></button>{typeof document!=='undefined'&&createPortal(<AnimatePresence>{open&&!disabled&&<m.div key={id} ref={menu} id={id} className="themeSelectMenu" role="menu" aria-label={label} style={{left:position.left,top:position.top,minWidth:position.minWidth,maxWidth:position.maxWidth,maxHeight:position.maxHeight}} {...popoverMotionProps(motion,position.up?'top':'bottom')} onKeyDown={e=>{
  const buttons=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button')??[]),index=buttons.indexOf(document.activeElement as HTMLButtonElement);
  if(e.key==='Tab'){
   e.preventDefault();
   close(true);
  }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
   e.preventDefault();
   typeaheadRef.current?.reset();
   if(!buttons.length)return;
   const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
   focusOption(next);
  }else if(isTypeaheadKey(e,typeaheadRef.current!.getBuffer().length>0)){
   e.preventDefault();
   const match=typeaheadRef.current!.push(e.key,options,index);
   if(match>=0)focusOption(match);
  }
 }}>{options.map(([key,text])=><button type="button" role="menuitemradio" aria-checked={value===key} key={key} onClick={()=>{onChange(key);close(true);}}><span>{text}</span>{value===key&&<CheckIcon/>}</button>)}</m.div>}</AnimatePresence>,document.body)}</>;
}
