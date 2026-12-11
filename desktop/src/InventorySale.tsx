import {inventoryPriceMetadata,type PriceMetadata} from './inventoryPriceMetadata';
import {useMarketPrices,warmMarketPrices} from './useMarketPrices';
import {inventoryMarketSlugs} from './inventoryMarketModel';
import {endoPrices as itemPrices} from './endoPrices';
import type {MarketRankingRow} from './marketRankingModel';
import {saleAccountResponse} from './saleAccountResponse';
import {createContext,useCallback,useContext,useEffect,useId,useMemo,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useMarketSession} from './MarketAccount';
import {useMarketPreferences} from './MarketPreferences';
import {saleAvailability} from './saleAvailability';
import {buildListedBySlug,countOverlisted,resolveListedForItem,type SaleFilterMode} from './saleFilter';
import ThemeSelect from './ThemeSelect';
import InventorySaleTooltip,{SALE_TOOLTIP_CLOSE_GRACE_MS,type SaleSafetyData} from './InventorySaleTooltip';
import {isInventoryAvailable,type DemandSnapshot} from './resourceDemand';
import type {SaleRecipe} from './saleCrafting';
import type {SaleMarketItem,SaleMarketOrder} from './saleOrderParts';
import type {InventorySet} from './inventorySetsModel';
import {subscribeMarketOrdersChanged} from './marketEvents';
import {fetchJsonCached} from './staticDataCache';
import {TabPill} from './MotionProvider';
import './inventorySale.css';
type Safety=SaleSafetyData;
const EMPTY_SLUGS:Readonly<Record<string,string>>=Object.freeze({});
const EMPTY_PRICES:Readonly<Record<string,number>>=Object.freeze({});
const EMPTY_META:Readonly<Record<string,PriceMetadata>>=Object.freeze({});
const EMPTY_DUCATS:Readonly<Record<string,number>>=Object.freeze({});
const EMPTY_SAFETY:ReadonlyMap<string,Safety>=new Map();
export const InventoryTradeContext=createContext<Readonly<Record<string,string>>>({});
export const InventoryDucatContext=createContext<Readonly<Record<string,number>>>({});
export const InventoryPriceMetadataContext=createContext<Readonly<Record<string,PriceMetadata>>>({});
export const InventoryPriceContext=createContext<Readonly<Record<string,number>>>({});
export const InventorySaleContext=createContext<ReadonlyMap<string,Safety>>(new Map());
type Item={id:string;name:string;category:string;maxRank?:number};
type Sources=Parameters<typeof saleAvailability>[3];
export function useInventorySale({enabled,items,snapshot,en}:{enabled:boolean;items:Item[];snapshot:DemandSnapshot|null;en:boolean}){
 const session=useMarketSession();
 const {preferences:marketPrefs,update:updateMarketPrefs}=useMarketPreferences();
 const [data,setData]=useState<{recipes:SaleRecipe[];sources:Sources;ducats:Record<string,number>;sets:InventorySet[]}|null>(null);
 const [account,setAccount]=useState<{key:string;revision:number;market:SaleMarketItem[];orders:SaleMarketOrder[]}|null>(null);
 const [saleMode,setSaleMode]=useState<SaleFilterMode>('all');
 const safeOnly=saleMode==='safe';
 const onlyFavorites=marketPrefs.craftingReserveMode==='favorites';
 const setOnlyFavorites=useCallback((favorites:boolean)=>updateMarketPrefs({craftingReserveMode:favorites?'favorites':'unowned'}),[updateMarketPrefs]);
 const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const pricePlatform=session.platform??'pc';
 const publicPrices=useMarketPrices(pricePlatform);
 const [fixtureQuotes,setFixtureQuotes]=useState<{rows:MarketRankingRow[];fetchedAt:string}|null>(null);
 const quotes=native?publicPrices.snapshot:fixtureQuotes;
 useEffect(()=>{let live=true;if(!native&&import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='inventory-parity')void fetch('/qa/inventory-parity-quotes.json').then(r=>r.json()).then(data=>{if(live)setFixtureQuotes(data);});return()=>{live=false;};},[]);
 const tradeSlugs=useMemo(()=>enabled?inventoryMarketSlugs(quotes?.rows??[],data?.sources?.marketSlugs??{}):EMPTY_SLUGS,[enabled,quotes,data]);
 const prices=useMemo(()=>!enabled?EMPTY_PRICES:itemPrices(items.map(i=>i.id),data?.sources?.marketSlugs??{},quotes?.rows??[]),[enabled,items,data,quotes]);
 const priceMetadata=useMemo(()=>!enabled?EMPTY_META:inventoryPriceMetadata(items.map(i=>i.id),data?.sources?.marketSlugs??{},quotes?.rows??[],publicPrices.error),[enabled,items,data,quotes,publicPrices.error]);
 const key=JSON.stringify([session.connected,session.accountId??'',session.ingameName??'',pricePlatform,session.sessionGeneration??null]);
 const marketCatalogRef=useRef<{platform:string;data:unknown[]}|null>(null);
 const warmedAtRef=useRef<Map<string,number>>(new Map());
 useEffect(()=>{
  if(!enabled)return;
  let live=true;
  const unavailable=en?'Crafting catalog unavailable':'制造目录不可用';
  void Promise.all([
   fetchJsonCached<{recipes:SaleRecipe[];ducats?:Record<string,number>}>('/sale-crafting-index.json',unavailable),
   fetchJsonCached<Sources>('/mastery-sources.json',unavailable),
   fetchJsonCached<{sets?:InventorySet[]}>('/inventory-sets.json',unavailable).catch(()=>({sets:[]})),
  ]).then(([index,sources,setsPayload])=>{if(live)setData({recipes:index.recipes,sources,ducats:index.ducats??{},sets:Array.isArray(setsPayload?.sets)?setsPayload.sets:[]});}).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[enabled,en]);
 useEffect(()=>{
  if(!enabled)return;
  let timer:ReturnType<typeof setTimeout>|null=null;
  const unlisten=subscribeMarketOrdersChanged(()=>{
   if(timer!==null)clearTimeout(timer);
   timer=setTimeout(()=>{timer=null;setRevision(n=>n+1);},250);
  });
  return()=>{if(timer!==null)clearTimeout(timer);unlisten();};
 },[enabled]);
 useEffect(()=>{
  setBusy(false);
  if(!enabled||!native||!session.connected){setAccount(null);return;}
  let live=true;setBusy(true);setError('');
  const request=(action:string)=>invoke<{data:any}>('market_request_scoped',{action,key:'',platform:pricePlatform,body:{},expectedAccount:session.accountId??'',expectedPlatform:pricePlatform,expectedGeneration:session.sessionGeneration??undefined});
  const cachedCatalog=marketCatalogRef.current?.platform===pricePlatform?marketCatalogRef.current.data:null;
  void(cachedCatalog?Promise.all([Promise.resolve({data:cachedCatalog}),request('mine')]):Promise.all([request('items'),request('mine')])).then(([catalog,result])=>{
   if(live&&!cachedCatalog&&Array.isArray(catalog.data))marketCatalogRef.current={platform:pricePlatform,data:catalog.data};
   const parsed=saleAccountResponse(catalog.data,result.data);
   if(live)setAccount({key,revision,...parsed});
  }).catch(e=>{if(live){setAccount(null);setError(String(e));}}).finally(()=>{if(live)setBusy(false);});
  return()=>{live=false;};
 },[enabled,key,revision]);
 const quotesBySlug=useMemo(()=>new Map((quotes?.rows??[]).map(row=>[row.slug,row])),[quotes]);
 const warmTargets=useMemo(()=>{
  if(!enabled)return '[]';
  const slugs:string[]=[];
  const seen=new Set<string>();
  for(const item of items){
   if((snapshot?.counts[item.id]??0)<=0)continue;
   const slug=tradeSlugs[item.id];
   if(!slug||seen.has(slug))continue;
   const row=quotesBySlug.get(slug);
   if(row&&!row.stale&&Boolean(row.priceFetchedAt))continue;
   seen.add(slug);
   slugs.push(slug);
  }
  return JSON.stringify(slugs);
 },[enabled,items,snapshot,tradeSlugs,quotesBySlug]);
 useEffect(()=>{
  if(!enabled)return;
  const rawSlugs:string[]=JSON.parse(warmTargets);
  if(!rawSlugs.length)return;
  const nowMs=Date.now();
  const toWarm=rawSlugs.filter(slug=>{
   const prev=warmedAtRef.current.get(`${pricePlatform}:${slug}`);
   return prev===undefined||nowMs-prev>=600_000;
  });
  if(!toWarm.length)return;
  for(const slug of toWarm){
   warmedAtRef.current.set(`${pricePlatform}:${slug}`,nowMs);
  }
  void warmMarketPrices(toWarm,pricePlatform).catch(()=>{});
 },[enabled,warmTargets,pricePlatform]);
 const currentAccount=account?.key===key&&account.revision===revision?account:null;
 const inventoryComplete=isInventoryAvailable(snapshot);
 const safety=useMemo(()=>{
  if(!enabled)return EMPTY_SAFETY;
  const rows=items.filter(i=>i.category==='component'&&!!data?.sources?.marketSlugs[i.id]).map(i=>({id:i.id,owned:snapshot?.counts[i.id]??0}));
  return new Map(saleAvailability(rows,items,data?.recipes??null,data?.sources??null,snapshot,currentAccount?.market??null,currentAccount?.orders??null,onlyFavorites,data?.sets??null).map(r=>[r.id,{...r,onlyFavorites}]));
 },[enabled,items,snapshot,data,currentAccount,onlyFavorites]);
 const listedBySlug=useMemo(()=>enabled&&currentAccount?buildListedBySlug(currentAccount.market,currentAccount.orders):null,[enabled,currentAccount]);
 const listedForItem=useMemo(()=>(id:string,explicitSlug?:string,rank?:number|null):number|null=>resolveListedForItem(id,safety,listedBySlug,tradeSlugs,explicitSlug,rank),[safety,listedBySlug,tradeSlugs]);
 const overlistedCount=useMemo(()=>countOverlisted(safety),[safety]);
 const saleChoices:readonly [SaleFilterMode,string][]=[['all',en?'All owned parts':'全部已拥有部件'],['safe',en?'Safe to list':'可安全挂单'],['overlisted',en?'Overlisted':'超额挂单']];
 const controls=enabled?<div className="inventorySaleBar"><div className="inventorySaleControls"><div className="inventorySaleChoices" role="group" aria-label={en?'Selling filter':'挂单筛选'}>{saleChoices.map(([mode,label])=><button type="button" key={mode} className={'motionTabBtn'+(mode==='overlisted'&&overlistedCount>0?' hasOverlisted':'')} aria-pressed={saleMode===mode} onClick={()=>setSaleMode(mode)}>{saleMode===mode&&<TabPill layoutId="inventory-sale-pill"/>}<span className="motionTabLabel">{label}</span>{mode==='overlisted'&&overlistedCount>0&&<b className="inventoryOverlistedBadge">{overlistedCount}</b>}</button>)}</div><div className="inventoryCraftingReserve"><span>{en?'Keep for crafting':'制造预留'}</span><ThemeSelect label={en?'Keep for crafting':'制造预留'} value={onlyFavorites?'favorites':'unowned'} onChange={v=>setOnlyFavorites(v==='favorites')} options={[['unowned',en?'Unowned & unmastered':'未拥有且未精通'],['favorites',en?'Favorites only':'仅收藏']]}/></div>{saleMode!=='all'&&(!inventoryComplete||!session.connected||busy)&&<span role="status">{!inventoryComplete?(en?'Waiting for inventory':'等待库存数据'):!session.connected?(en?'Sign in and sync orders':'请登录并同步订单'):(en?'Verifying orders…':'正在核实卖单…')}</span>}{error&&<button type="button" className="inventorySyncRetry" title={error} disabled={!native||busy} onClick={()=>setRevision(n=>n+1)}>{en?'Retry sync':'重新同步'}</button>}</div>{onlyFavorites&&<div className="inventoryReserveWarning" role="status"><div><strong>{en?'Favorites only: other crafting needs are ignored':'仅按收藏预留：其他制造需求将被忽略'}</strong><p>{en?'Only your unowned favorites reserve parts. Parts needed for other items may be shown as safe to list.':'当前仅保留未拥有的收藏物品所需部件，其他未拥有或未精通物品所需部件可能会显示为可安全挂单。'}</p></div><button type="button" onClick={()=>setOnlyFavorites(false)}>{en?'Use unowned & unmastered':'切回未拥有且未精通'}</button></div>}</div>:null;
 return {safety,safeOnly,saleMode,setSaleMode,overlistedCount,listedBySlug,listedForItem,marketConnected:session.connected,controls,prices,priceMetadata,platform:pricePlatform,tradeSlugs,ducats:enabled?(data?.ducats??EMPTY_DUCATS):EMPTY_DUCATS,priceState:publicPrices,canValue:inventoryComplete&&(saleMode==='all'||currentAccount!==null)};
}
export function InventorySaleSummary({id,en}:{id:string;en:boolean}){
 const row=useContext(InventorySaleContext).get(id);
 const tooltipId=useId();
 const anchorRef=useRef<HTMLDivElement>(null);
 const closeTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [open,setOpen]=useState(false);

 const cancelClose=useCallback(()=>{
  if(closeTimerRef.current!==null){
   clearTimeout(closeTimerRef.current);
   closeTimerRef.current=null;
  }
 },[]);

 const openTooltip=useCallback(()=>{
  cancelClose();
  setOpen(true);
 },[cancelClose]);

 const scheduleClose=useCallback(()=>{
  cancelClose();
  closeTimerRef.current=setTimeout(()=>{
   closeTimerRef.current=null;
   setOpen(false);
  },SALE_TOOLTIP_CLOSE_GRACE_MS);
 },[cancelClose]);

 const dismiss=useCallback(()=>{
  cancelClose();
  setOpen(false);
 },[cancelClose]);

 useEffect(()=>()=>{
  if(closeTimerRef.current!==null)clearTimeout(closeTimerRef.current);
 },[]);

 if(!row)return null;
 const known=row.safeToSell!==null,listed=row.listedForSale!==null;
 const conflict=known&&listed?Math.max(0,row.listedForSale!-row.safeToSell!):0;
 const fallbackLabel=!known
  ?(en?'Crafting unknown':'制造需求未知')
  :!listed
   ?(en?'Listings unverified':'卖单未核实')
   :conflict
    ?(en?`Over-listed by ${conflict}`:`超额挂单 ${conflict}`)
    :(en?`Safe to list: ${row.safeToList??'—'}`:`可再挂单 ${row.safeToList??'—'}`);
 return <>
  <div
   ref={anchorRef}
   className={'inventorySaleSafety'+(conflict?' conflict':'')}
   tabIndex={0}
   aria-label={fallbackLabel}
   aria-describedby={open?tooltipId:undefined}
   title={open?undefined:fallbackLabel}
   onMouseEnter={openTooltip}
   onMouseLeave={scheduleClose}
   onFocus={openTooltip}
   onBlur={event=>{
    if(!anchorRef.current?.contains(event.relatedTarget as Node|null))scheduleClose();
   }}
  >
   <div className={'inventoryListable'+(!conflict&&(row.safeToList??0)>0?' spare':'')}><strong>{conflict||(row.safeToList??'—')}</strong><span>{conflict?(en?'Over-listed':'超额挂单'):(en?'More to list':'可再挂单')}</span></div>
   <dl><div><dt>{en?'Already listed':'已挂单'}</dt><dd>{row.listedForSale??'—'}</dd></div><div><dt>{known?(en?'Keep for crafting':'制造预留'):(en?'Crafting unknown':'制造需求未知')}</dt>{known&&<dd>{row.keepForCrafting}</dd>}</div></dl>
   {known&&!listed&&<small>{en?'Listings unverified':'卖单未核实'}</small>}
  </div>
  {open&&<InventorySaleTooltip id={tooltipId} anchor={anchorRef.current} row={row} en={en} onKeepOpen={openTooltip} onScheduleClose={scheduleClose} onDismiss={dismiss}/>}
 </>;
}
