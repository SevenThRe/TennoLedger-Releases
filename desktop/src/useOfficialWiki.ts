import {useEffect,useState} from 'react';

let cachedWikiMap:Record<string,string>|null=null;
let pendingWikiMap:Promise<Record<string,string>>|null=null;

export function loadOfficialWikiMap():Promise<Record<string,string>>{
 if(cachedWikiMap)return Promise.resolve(cachedWikiMap);
 if(!pendingWikiMap){
  pendingWikiMap=(typeof fetch==='function'
   ?fetch('/item-details.json').then(r=>{if(!r.ok)throw Error(String(r.status));return r.json();})
   :Promise.resolve(null))
   .then(data=>{
    const map:Record<string,string>={};
    if(data&&typeof data==='object'&&'items' in data&&data.items&&typeof data.items==='object'){
     for(const [id,entry] of Object.entries(data.items as Record<string,{wiki?:unknown}>)){
      if(typeof entry?.wiki==='string'&&entry.wiki.trim())map[id]=entry.wiki.trim();
     }
    }
    cachedWikiMap=map;
    return map;
   })
   .catch(()=>{
    pendingWikiMap=null;
    return {};
   });
 }
 return pendingWikiMap;
}

export function useOfficialWiki(itemId:string|undefined,existing?:string):string|undefined{
 const [loaded,setLoaded]=useState<string|undefined>(()=>existing||(itemId&&cachedWikiMap?cachedWikiMap[itemId]:undefined));
 useEffect(()=>{
  if(existing){setLoaded(existing);return;}
  if(!itemId){setLoaded(undefined);return;}
  if(cachedWikiMap){setLoaded(cachedWikiMap[itemId]);return;}
  let active=true;
  void loadOfficialWikiMap().then(map=>{if(active)setLoaded(map[itemId]);});
  return()=>{active=false;};
 },[itemId,existing]);
 return existing||loaded;
}
