import {useCallback,useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {appPreferencesKey,readAppPreferences,parseAppPreferences,type AppPreferences} from './appPreferencesModel';
const read=()=>{try{return readAppPreferences(localStorage.getItem(appPreferencesKey));}catch{return readAppPreferences(null);}};
const writeStorage=(value:AppPreferences)=>{try{localStorage.setItem(appPreferencesKey,JSON.stringify(value));}catch{}};
let nativeRead:Promise<AppPreferences>|null=null;let revision=0;let writes:Promise<unknown>=Promise.resolve();
const RETRY_DELAYS_MS=[1500,3000,6000];
export function useAppPreferences(){
 const [preferences,setPreferences]=useState(read),[error,setError]=useState(''),[ready,setReady]=useState(!native);
 const aliveRef=useRef(true);
 const readyRef=useRef(ready);readyRef.current=ready;
 const retryCountRef=useRef(0);
 const retryTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const loadNative=useCallback((force=false)=>{
  if(!native)return Promise.resolve();
  if(retryTimerRef.current!==null){clearTimeout(retryTimerRef.current);retryTimerRef.current=null;}
  if(force)nativeRead=null;
  const observed=revision;
  nativeRead??=invoke<AppPreferences>('app_preferences').then(parseAppPreferences);
  return nativeRead.then(p=>{
   retryCountRef.current=0;
   if(!aliveRef.current)return;
   if(observed===revision){writeStorage(p);setPreferences(p);}else setPreferences(read());
   setError('');
   setReady(true);
  }).catch(e=>{
   nativeRead=null;
   if(!aliveRef.current)return;
   setError(String(e));
   const attempt=retryCountRef.current;
   if(attempt<RETRY_DELAYS_MS.length){
    retryCountRef.current=attempt+1;
    retryTimerRef.current=setTimeout(()=>{retryTimerRef.current=null;if(aliveRef.current&&!readyRef.current)void loadNative(true);},RETRY_DELAYS_MS[attempt]);
   }
  });
 },[]);
 const retry=useCallback(()=>{retryCountRef.current=0;return loadNative(true);},[loadNative]);
 useEffect(()=>{
  aliveRef.current=true;
  const sync=()=>setPreferences(read());
  const storage=(e:StorageEvent)=>{if(e.key===appPreferencesKey||e.key===null)sync();};
  const onFocus=()=>{if(native&&!readyRef.current)void loadNative(true);};
  window.addEventListener(appPreferencesKey,sync);
  window.addEventListener('storage',storage);
  window.addEventListener('focus',onFocus);
  if(native)void loadNative(false);
  return()=>{
   aliveRef.current=false;
   if(retryTimerRef.current!==null){clearTimeout(retryTimerRef.current);retryTimerRef.current=null;}
   window.removeEventListener(appPreferencesKey,sync);
   window.removeEventListener('storage',storage);
   window.removeEventListener('focus',onFocus);
  };
 },[loadNative]);
 const savePreferences=useCallback(async(next:AppPreferences)=>{
  const value=parseAppPreferences(next);
  const current=++revision;
  try{
   const save=writes.then(()=>native?invoke<AppPreferences>('app_set_preferences',{preferences:value}):value);
   writes=save.catch(()=>{});
   const saved=await save;
   writeStorage(saved);
   nativeRead=Promise.resolve(saved);
   window.dispatchEvent(new Event(appPreferencesKey));
   if(aliveRef.current){
    setPreferences(saved);
    setReady(true);
    if(current===revision)setError('');
   }
  }catch(e){
   if(aliveRef.current)setError(String(e));
   throw e;
  }
 },[]);
 return [preferences,savePreferences,error,ready,retry] as const;
}
