import {useState,useEffect} from 'react';
const key='myframe.mastery.preferences';
export type MasteryPreferences={includeForma:boolean;hideFounders:boolean;showProjectedRank:boolean};
export function parseMasteryPreferences(raw:string|null):MasteryPreferences{
 try{
  const x=JSON.parse(raw||'{}');
  return {includeForma:x.includeForma!==false,hideFounders:x.hideFounders===true,showProjectedRank:x.showProjectedRank!==false};
 }catch{
  return {includeForma:true,hideFounders:false,showProjectedRank:true};
 }
}
export function useMasteryPreferences(){
 const read=()=>parseMasteryPreferences(localStorage.getItem(key));
 const [value,setValue]=useState<MasteryPreferences>(read);
 useEffect(()=>{
  const update=()=>setValue(read());
  window.addEventListener('mastery-preferences',update);
  return()=>window.removeEventListener('mastery-preferences',update);
 },[]);
 return [value,(next:MasteryPreferences)=>{
  setValue(next);
  try{localStorage.setItem(key,JSON.stringify(next));}catch{}
  window.dispatchEvent(new Event('mastery-preferences'));
 }] as const;
}
