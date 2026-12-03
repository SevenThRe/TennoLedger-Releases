import {useEffect,useSyncExternalStore} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {createMarketPriceStore,type MarketPlatform} from './marketPriceStore';

const SUPPORTED_PLATFORMS:readonly MarketPlatform[]=['pc','ps4','xbox','switch','mobile'];
const normalizePlatform=(platform?:string|null):MarketPlatform=>SUPPORTED_PLATFORMS.includes(platform as MarketPlatform)?(platform as MarketPlatform):'pc';
const noStorage={
 getItem:()=>null,setItem:()=>{}, // SQLite is the persistent authority; no per-window price database.
};
function createPlatformStore(platform:MarketPlatform){
 return createMarketPriceStore(async()=>{
  const value:any=await invoke('market_analytics',{platform});
  if(value.algorithm!=='median-online-sell-v1')throw Error('行情算法版本不匹配');
  return value;
 },noStorage,undefined,platform);
}
const platformStores=new Map<MarketPlatform,ReturnType<typeof createPlatformStore>>();
export const marketPrices=createPlatformStore('pc');
platformStores.set('pc',marketPrices);
export function getMarketPriceStore(platform?:string|null){
 const normalized=normalizePlatform(platform);
 let store=platformStores.get(normalized);
 if(!store){
  store=createPlatformStore(normalized);
  platformStores.set(normalized,store);
 }
 return store;
}
const MARKET_PRICE_POLL_MS=60_000;
export const loadMarketPrices=(platform?:string|null)=>getMarketPriceStore(platform).read();
export function useMarketPrices(platform?:string|null){
 const store=getMarketPriceStore(platform);
 const state=useSyncExternalStore(store.subscribe,store.getSnapshot);
 useEffect(()=>{if(native)void store.refresh().catch(()=>{});},[store]);
 return state;
}
export function startMarketPrices(){
 if(!native)return()=>{};
 // Packaged public snapshot makes even the first launch independent of network latency.
 void fetch('/wm-prices.json').then(r=>{if(!r.ok)throw Error(String(r.status));return r.json();}).then(value=>{if(value.algorithm==='median-online-sell-v1')marketPrices.seed(value);}).catch(()=>{});
 const refresh=()=>{for(const store of platformStores.values())void store.refresh(true).catch(()=>{});};refresh();
 const timer=window.setInterval(refresh,MARKET_PRICE_POLL_MS);
 window.addEventListener('market-prices-updated',refresh);
 const off=listen('market-prices-updated',refresh);
 return()=>{clearInterval(timer);window.removeEventListener('market-prices-updated',refresh);void off.then(f=>f()).catch(()=>{});};
}

export async function warmMarketPrices(slugs:readonly string[],platform='pc'){if(native&&slugs.length)await invoke('market_price_warm',{slugs:[...new Set(slugs)].slice(0,1000),platform});}
