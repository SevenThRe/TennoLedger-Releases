import {invoke,isTauri} from '@tauri-apps/api/core';
import {
 createLocalizedBackendError,
 hasBackendErrorCode,
 isMarketSessionResetError,
 localizeBackendError,
 parseBackendError,
 type BackendErrorLang,
 type LocalizedBackendError,
} from './backendErrorModel.ts';
export {
 createLocalizedBackendError,
 hasBackendErrorCode,
 isMarketSessionResetError,
 localizeBackendError,
 parseBackendError,
 type LocalizedBackendError,
};
let uiLangResolver:(()=>BackendErrorLang)|null=null;
export function registerUiLangResolver(resolver:()=>BackendErrorLang):void{uiLangResolver=resolver;}
function activeUiLang():BackendErrorLang{
 if(uiLangResolver){try{return uiLangResolver();}catch{}}
 try{
  if(typeof document!=='undefined'&&String(document.documentElement?.lang||'').toLowerCase().startsWith('zh'))return 'zh';
 }catch{}
 return 'en';
}
export function formatBackendError(err:unknown,lang?:BackendErrorLang):string{
 return localizeBackendError(err,lang??activeUiLang());
}
export type Point={ts:string;[key:string]:string|number|null};
export type Trade={id:string;ts:string;itemId:string;name:string;side:'purchase'|'sale';quantity:number;platinum:number;partner:string;category:string};
export type ExchangeItem={itemId:string;quantity:number};
export type Exchange={id:string;ts:string;partner:string;kind:'sale'|'purchase'|'exchange';sent:ExchangeItem[];received:ExchangeItem[];referenceItem?:ExchangeItem};
export type Dataset={generalDataPoints:Point[];trades:Trade[];exchanges?:Exchange[]};
export type Analytics={revenue:number;expenses:number;netFlow:number;count:number;items:{itemId:string;name:string;bought:number;sold:number;spent:number;received:number}[]};
export const native=isTauri();
export const empty:Dataset={generalDataPoints:[],trades:[]};
export function toLocalizedError(err:unknown,lang?:BackendErrorLang):LocalizedBackendError{
 return createLocalizedBackendError(err,lang??activeUiLang());
}
export async function invokeLocalized<T>(cmd:string,args?:Record<string,unknown>,lang?:BackendErrorLang):Promise<T>{
 try{return await invoke<T>(cmd,args);}catch(err){throw toLocalizedError(err,lang);}
}
export async function load():Promise<Dataset>{return native?invokeLocalized<Dataset>('load_data'):empty;}
export async function save(input:string,expectedScope?:string):Promise<Dataset>{
 if(!native){
  const msg=activeUiLang()==='zh'?'请在 TennoLedger 桌面程序中导入数据':'Open the TennoLedger desktop app to import data';
  throw new Error(msg);
 }
 return invokeLocalized<Dataset>('import_data',{input,expectedScope});
}
export async function analyze():Promise<Analytics>{return native?invokeLocalized<Analytics>('analytics'):{revenue:0,expenses:0,netFlow:0,count:0,items:[]};}
export type Ledger={data:Dataset;stats:Analytics};
export const ledgerQA=(()=>{try{return Boolean(import.meta.env.DEV)&&!native&&typeof location!=='undefined'&&(new URLSearchParams(location.search).get('qa')==='ledger'||new URLSearchParams(location.search).get('qa')==='stats');}catch{return false;}})();
export async function loadLedger():Promise<Ledger>{
 if(ledgerQA){
  const response=await fetch(new URLSearchParams(location.search).get('qa')==='stats'?'/qa/stats-ledger.json':'/qa/ledger.json');
  if(!response.ok){
   throw Error(activeUiLang()==='zh'?'账目演示数据未加载':'Ledger demo data failed to load');
  }
  return response.json();
 }
 return native?invokeLocalized<Ledger>('load_ledger'):{data:empty,stats:{revenue:0,expenses:0,netFlow:0,count:0,items:[]}};
}
export async function openReferenceUrl(url:string):Promise<void>{
 if(!native){
  if(typeof window!=='undefined'&&typeof window.open==='function')window.open(url,'_blank','noopener,noreferrer');
  return;
 }
 return invokeLocalized<void>('open_reference_url',{url});
}
