import {loadMarketPrices,useMarketPrices} from './useMarketPrices';
import {inventoryEstimate} from './saleValuation';
import {useAppPreferences} from './useAppPreferences';
import {useEffect,useMemo,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import Artwork from './Artwork';
import {itemName} from './itemNames';
import {searchText} from './searchText';
import {openInventoryTrade} from './inventoryTrade';
import ThemeSelect from './ThemeSelect';
import {useMotion} from './MotionProvider';
import {compareInventorySets,inventorySetQuotes,inventorySetState,inventorySetResultWindow,type InventorySet,type InventorySetSnapshot,type InventorySetRow} from './inventorySetsModel';
import type {InventoryViewPreferences} from './inventoryViewModel';
type Item={id:string;name:string;zh:string;image:string;imageUrl?:string;category:string;prime:boolean;vaulted:boolean|null};
const GENERIC_BLUEPRINT_IMG='/reference/artwork/7103cbbb3146baadbd3ca506.png';
function normalizeArtworkCategory(category?:string):string{
 if(category==='archmelee')return 'melee';
 if(category==='archgun')return 'primary';
 return category||'component';
}
export function resolveSetArtworkItem(set:InventorySet,parent:Item|undefined,items:ReadonlyMap<string,Item>){
 const localParentImage=parent?.image&&parent.image.startsWith('/')?parent.image:undefined;
 const localPartImage=(set.parts??[])
  .map(p=>items.get(p.itemId)?.image)
  .find((img):img is string=>typeof img==='string'&&img.startsWith('/')&&img!==GENERIC_BLUEPRINT_IMG);
 const localFallback=localParentImage??localPartImage??'/reference/ui/set.png';
 if(parent&&localParentImage){
  return {
   ...parent,
   category:normalizeArtworkCategory(parent.category),
   image:localParentImage,
   imageUrl:parent.imageUrl||set.imageUrl||localFallback,
  };
 }
 return {
  id:parent?.id??set.id,
  category:normalizeArtworkCategory(parent?.category),
  image:set.imageUrl||parent?.image||localFallback,
  imageUrl:localFallback,
 };
}
export default function InventorySets({items,snapshot,en,search,preferences,onFavorite,onOpen,busy,rowFilter,onTotals,platform='pc'}:{platform?:string;rowFilter?:(row:InventorySetRow)=>boolean;onTotals?:(platinum:number|null)=>void;items:ReadonlyMap<string,Item>;snapshot:(InventorySetSnapshot&{favorites:string[]})|null;en:boolean;search:string;preferences:InventoryViewPreferences;onFavorite:(id:string)=>void;onOpen:(id:string)=>void;busy:boolean}){
 const L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();
 const sharedPrices=useMarketPrices(platform);
 const [sets,setSets]=useState<InventorySet[]>([]),[loadError,setLoadError]=useState(''),[quotes,setQuotes]=useState<Record<string,number>>({}),[quoteError,setQuoteError]=useState(''),[loading,setLoading]=useState(false),[retry,setRetry]=useState(0),[quoteRetry,setQuoteRetry]=useState(0),[filter,setFilter]=useState('all'),[favoritesOnly,setFavoritesOnly]=useState(false),[limit,setLimit]=useState(60);
 const [appPreferences]=useAppPreferences(),[showAllMatches,setShowAllMatches]=useState(false);
 const [celebratingSetIds,setCelebratingSetIds]=useState<ReadonlySet<string>>(()=>new Set());
 const prevReadyIdsRef=useRef<Set<string>|null>(null);
 const celebrateTimersRef=useRef<Map<string,ReturnType<typeof setTimeout>>>(new Map());
 const end=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{let live=true;setLoadError('');void fetch('/inventory-sets.json').then(r=>{if(!r.ok)throw Error('Set catalog: '+r.status);return r.json();}).then(data=>{if(!Array.isArray(data.sets))throw Error('Invalid set catalog');if(live)setSets(data.sets);}).catch(e=>{if(live)setLoadError(String(e));});return()=>{live=false;};},[retry]);
 useEffect(()=>{if(!native||!sets.length)return;let live=true;setLoading(true);setQuoteError('');void loadMarketPrices(platform).then(result=>{if(live)setQuotes(inventorySetQuotes(sets,result.rows));}).catch(e=>{if(live)setQuoteError(String(e));}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[sets,quoteRetry,sharedPrices.snapshot,platform]);
 const setStates=useMemo(()=>sets.map(set=>({set,state:inventorySetState(set,snapshot)})),[sets,snapshot]);
 useEffect(()=>{
  if(!sets.length||!snapshot)return;
  const currentReadyIds=new Set<string>();
  for(const {set,state} of setStates){if(state.ready!==null&&state.ready>0)currentReadyIds.add(set.id);}
  if(prevReadyIdsRef.current===null){prevReadyIdsRef.current=currentReadyIds;return;}
  const newlyReady:string[]=[];
  for(const id of currentReadyIds){if(!prevReadyIdsRef.current.has(id))newlyReady.push(id);}
  prevReadyIdsRef.current=currentReadyIds;
  if(reduced||!newlyReady.length)return;
  setCelebratingSetIds(prev=>{const next=new Set(prev);for(const id of newlyReady)next.add(id);return next;});
  for(const id of newlyReady){
   const existing=celebrateTimersRef.current.get(id);
   if(existing)clearTimeout(existing);
   const timer=setTimeout(()=>{
    celebrateTimersRef.current.delete(id);
    setCelebratingSetIds(prev=>{if(!prev.has(id))return prev;const next=new Set(prev);next.delete(id);return next;});
   },720);
   celebrateTimersRef.current.set(id,timer);
  }
 },[setStates,sets.length,snapshot,reduced]);
 useEffect(()=>{
  if(!reduced)return;
  for(const timer of celebrateTimersRef.current.values())clearTimeout(timer);
  celebrateTimersRef.current.clear();
  setCelebratingSetIds(prev=>prev.size?new Set():prev);
 },[reduced]);
 useEffect(()=>()=>{
  for(const timer of celebrateTimersRef.current.values())clearTimeout(timer);
  celebrateTimersRef.current.clear();
 },[]);
 const rows=useMemo(()=>setStates.map(({set,state})=>{const parent=set.parentId?items.get(set.parentId):undefined;const name=parent?itemName(parent,en)+' '+L('套装','Set'):set.name;return {set,name,price:quotes[set.slug]??null,...state};}).filter(r=>searchText(search,r.name,r.set.name,r.set.slug,...(r.set.parts??[]).map(p=>{const i=items.get(p.itemId);return i?itemName(i,en):p.name??p.slug;}))&&(!rowFilter||rowFilter(r))&&(!favoritesOnly||!!r.set.parentId&&!!snapshot?.favorites.includes(r.set.parentId))&&(filter==='all'||filter==='ready'&&r.ready!==null&&r.ready>0||filter==='partial'&&r.completion!==null&&r.completion>0&&r.completion<1||filter==='unknown'&&r.ready===null)).sort((a,b)=>compareInventorySets(a,b,preferences)),[setStates,items,snapshot,en,search,quotes,preferences,filter,favoritesOnly,rowFilter]);
 const totals=inventoryEstimate(rows.map(row=>({quantity:row.ready,price:row.price})));
 useEffect(()=>onTotals?.(totals.total),[totals.total,onTotals]);
 const {items:visibleRows,limited:resultsLimited}=inventorySetResultWindow(rows,appPreferences.fullInventoryExperienceEnabled,showAllMatches),displayCount=visibleRows.length;
 useEffect(()=>{setLimit(60);setShowAllMatches(false);},[search,preferences.order,preferences.descending,filter,favoritesOnly]);
 useEffect(()=>{const target=end.current;if(!target||limit>=displayCount)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();setLimit(n=>Math.min(displayCount,n+60));}},{root:target.closest('main'),rootMargin:'500px'});observer.observe(target);return()=>observer.disconnect();},[limit,displayCount]);
 return <section className="inventorySets" aria-label={L('套装库存','Set inventory')}><div className="inventorySetToolbar"><ThemeSelect label={L('套装状态','Set status')} value={filter} onChange={setFilter} options={[['all',L('全部套装','All sets')],['ready',L('完整套装','Complete sets')],['partial',L('尚缺部件','Partial sets')],['unknown',L('待核实','Unverified')]]}/><label><input type="checkbox" checked={favoritesOnly} onChange={e=>setFavoritesOnly(e.target.checked)}/>{L('仅收藏','Favorites only')}</label><small title={L('组成与数量未核实的套装不会按零套处理','Unverified composition or quantities stay unknown')}>{rows.length} {L('套装','sets')} · {sets.filter(s=>!s.parts).length} {L('项部件待核实','component contracts unverified')}</small><button disabled={!native||loading} onClick={()=>setQuoteRetry(n=>n+1)}>{loading?L('读取报价…','Loading prices…'):L(`刷新报价 · ${platform.toUpperCase()}`,`Refresh prices · ${platform.toUpperCase()}`)}</button></div>{loadError&&<p role="alert">{loadError}<button onClick={()=>setRetry(n=>n+1)}>{L('重试','Retry')}</button></p>}{quoteError&&<p role="status" title={quoteError}>{L('套装报价不可用','Set prices unavailable')}</p>}<div className={'inventorySetGrid'+(preferences.view==='compact'?' compactSets':'')}>{visibleRows.slice(0,limit).map(row=>{const parent=row.set.parentId?items.get(row.set.parentId):undefined;return <article className={'inventorySetCard'+(celebratingSetIds.has(row.set.id)&&!reduced?' motionSuccessRipple':'')} key={row.set.id}><div className="inventorySetIdentity"><div className="inventorySetArtwork"><Artwork item={resolveSetArtworkItem(row.set,parent,items)}/></div><div><div className="inventoryCardHeading"><span className="inventoryName" title={row.name}>{row.name}</span></div><span className={row.ready!==null&&row.ready>0?'setReady':''}>{row.ready??'—'} {L('套已拥有','owned')}</span><span className="inventorySetBadges">{parent?.vaulted!==null&&parent?.vaulted!==undefined&&<small>{parent.vaulted?L('已入库','Vaulted'):L('未入库','Unvaulted')}</small>}{row.completion===1&&<span title={L('部件齐备','All parts owned')} aria-label={L('部件齐备','All parts owned')}>✓</span>}{row.completion===null&&<small>{L('部件待核实','Components unverified')}</small>}</span></div></div><div className="inventorySetParts">{row.parts.length?row.parts.map(p=>{const part=items.get(p.id);return <button key={p.id} disabled={!row.set.parts?.find(piece=>piece.itemId===p.id)?.slug} className={p.owned!==null&&p.owned>=p.quantity?'satisfied':''} title={(part?itemName(part,en):p.name??p.id)+(p.countPolicy==='unranked-instance'?L(' · 仅计入经验明确为0的未使用实例',' · Only instances with explicit zero XP are tradable'):'')} onClick={()=>{const component=row.set.parts?.find(piece=>piece.itemId===p.id);if(component?.slug)openInventoryTrade({id:p.id,slug:component.slug,name:part?itemName(part,en):p.name??p.id,englishName:part?.name??p.name??p.id,platform});}}><Artwork item={part??{id:p.id,category:'component',imageUrl:p.imageUrl}}/><span>{part?itemName(part,en):p.name??p.id}</span><b>{p.owned??'—'} / {p.quantity}</b></button>;}):<span title={row.set.unverifiedReason??''}>{L('套装组成待核实','Set composition unverified')}</span>}</div><footer><span><small>{L('单套价格','Price each')}</small><b>{row.price==null?'—':Math.round(row.price)} <img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/></b></span><span><small>{L('单套杜卡德','Ducats each')}</small><b>{row.ducats??'—'} <img src="/reference/ui/ducats.png" alt={L('杜卡德','Ducats')}/></b></span><button className="inventoryTradeButton" onClick={()=>openInventoryTrade({id:row.set.parentId??row.set.id,slug:row.set.slug,name:row.name,englishName:row.set.name,platform})}>{L('交易','Trade')} ›</button></footer></article>;})}</div>{!loadError&&!rows.length&&<p>{L('没有符合条件的套装','No matching sets')}</p>}{resultsLimited&&<div className="afResultsMore"><span>{L('显示前 100 项匹配结果','Showing the first 100 matches')}</span><button onClick={()=>{setShowAllMatches(true);setLimit(rows.length);}}>{L('显示全部匹配结果','Show all matches')}</button></div>}{limit<displayCount&&<div ref={end} aria-hidden="true"/>}</section>;
}

