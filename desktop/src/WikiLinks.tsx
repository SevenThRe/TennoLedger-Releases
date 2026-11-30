import {useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {resolveWikiLinks,type WikiParentInput} from './wiki';

type WikiLinksProps={
 name:string;
 zh?:string;
 en?:boolean;
 itemId?:string;
 category?:string;
 officialWiki?:string;
 parent?:WikiParentInput;
};

export default function WikiLinks({name,zh,en=false,itemId,category,officialWiki,parent}:WikiLinksProps){
 const [error,setError]=useState('');
 const links=resolveWikiLinks({id:itemId,name,zh,category,officialWiki,parent},en?'en':'zh');
 const parentLabel=parent?(en?parent.name:(parent.zh?.trim()||parent.name)):'';
 return <div className="wikiLinks">{links.map((link,index)=>{
  const label=en?link.labelEn:link.labelZh;
  const title=link.resolvedFromParent&&parentLabel?(en?`${label} (${parentLabel})`:`${label}（${parentLabel}）`):label;
  return <a key={link.provider} className={index===0?'wikiLink primary':'wikiLink secondary'} href={link.url} title={title} target="_blank" rel="noreferrer" onClick={e=>{if(native){e.preventDefault();setError('');void invoke('open_wiki',{url:link.url}).catch(err=>setError(String(err)));}}}>{label} ↗</a>;
 })}{error&&<span role="alert">{error}</span>}</div>;
}
