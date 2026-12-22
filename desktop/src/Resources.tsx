import {resourceInventoryNeed} from './resourceInventoryNeed';
import './inventoryFamilyParity.css';
import {snapshotScope} from './accountScopeModel';
import type {NavigationDetail} from './navigationModel';
type ResourceNavigation=Extract<NavigationDetail,{page:'resources'}>;
import type {ShardFocus} from './shardFocus';
import {isInventoryAvailable,resourceDemand,type DemandCatalog} from './resourceDemand';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {m} from 'motion/react';
import {useTranslation} from 'react-i18next';
import {panelSwitchMotionProps,TabPill,useMotion} from './MotionProvider';
import {publishSharedCollectionSnapshot,useCollectionSnapshot,type LiveCollection} from './useCollectionSnapshot';
import {itemName} from './itemNames';
import {searchText} from './searchText';
import Artwork from './Artwork';
import ItemDetails,{type DetailItem} from './ItemDetails';
import ArchonShards from './ArchonShards';
import ResourceSources from './ResourceSources';
import './resources.css';
import ResourceCrafting from './ResourceCrafting';
import ResourceMining from './ResourceMining';
import type {MiningPlannerItem} from './miningPlannerModel';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useResourcePreferences} from './useResourcePreferences';
import {collectRecipeIngredientIds,filterAndSortInventoryResources,resourceProgress,type ResourceInventoryFilter,type ResourceInventoryOrder} from './resourceUsageModel';
import {DUCATS_ITEM_ID,mergeBaroDucatRequirement} from './baroDucatsModel';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';

type ResourceCatalogItem=DetailItem&MiningPlannerItem;
const RESOURCE_CARD_MIN_WIDTH=178;
const RESOURCE_CARD_GAP=10;
const RESOURCE_ROW_ESTIMATE_PX=248;

export function computeResourceGridColumns(containerWidth:number):number{
 if(!Number.isFinite(containerWidth)||containerWidth<=0)return 4;
 if(containerWidth<=470)return 2;
 return Math.max(1,Math.floor((containerWidth+RESOURCE_CARD_GAP)/(RESOURCE_CARD_MIN_WIDTH+RESOURCE_CARD_GAP)));
}

export default function Resources({shardFocus,requestedView,onViewChange}:{shardFocus?:ShardFocus;requestedView?:ResourceNavigation;onViewChange?:(view:ResourceNavigation['view'])=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const motion = useMotion(); const {reduced} = motion;
 const snapshot=useCollectionSnapshot();
 const {preferences,update,storageError}=useResourcePreferences();
 const {view,inventoryFilter,inventoryOrder:order}=preferences;
 const setView=(view:'inventory'|'plan'|'mining'|'shards')=>{update({view});setSearch('');setSelected(null);};
 useEffect(()=>{if(shardFocus)setView('shards');},[shardFocus]);
 const pendingNavigation=useRef<ResourceNavigation['view']|null>(null);
 useEffect(()=>{if(requestedView){pendingNavigation.current=requestedView.view;if(requestedView.view!==view)update({view:requestedView.view});}},[requestedView]);
 useEffect(()=>{if(pendingNavigation.current&&pendingNavigation.current!==view)return;pendingNavigation.current=null;onViewChange?.(view);},[view,onViewChange]);
 const setInventoryFilter=(next:ResourceInventoryFilter)=>update({inventoryFilter:next,ownedOnly:next==='owned'});
 const setOrder=(inventoryOrder:ResourceInventoryOrder)=>update({inventoryOrder});
 const [busy,setBusy]=useState(false);
 const favoritePending=useRef(false);
 const favorite=async(id:string,enabled:boolean)=>{if(!native||!snapshot||favoritePending.current)return;favoritePending.current=true;setBusy(true);try{const updated=await invoke<LiveCollection|null>('set_collection_favorite',{id,expectedScope:snapshotScope(snapshot),enabled});if(updated&&typeof updated==='object'){publishSharedCollectionSnapshot(updated,snapshotScope(snapshot));}else{window.dispatchEvent(new CustomEvent('myframe-collection-updated'));}setError('');}catch(e){setError(String(e));}finally{favoritePending.current=false;setBusy(false);}};
 const [demandCatalog,setDemandCatalog]=useState<DemandCatalog|null>(null);
 const [items,setItems]=useState<ResourceCatalogItem[]>([]),[ids,setIds]=useState<string[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[catalogRetry,setCatalogRetry]=useState(0);
 const [search,setSearch]=useState(''),[selected,setSelected]=useState<DetailItem|null>(null);
 const scroll=useRef<HTMLDivElement>(null);
 const [gridCols,setGridCols]=useState(4);
 useEffect(()=>{setSearch('');setSelected(null);scroll.current?.scrollTo(0,0);},[view]);
 useEffect(()=>{
  if(view!=='inventory')return;
  const node=scroll.current;
  if(!node)return;
  const syncCols=()=>{
   const w=node.clientWidth;
   if(w>0)setGridCols(computeResourceGridColumns(w));
  };
  syncCols();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(syncCols);
  observer.observe(node);
  return()=>observer.disconnect();
 },[view,loading]);
 useEffect(()=>{
  let live=true;
  const controller=typeof AbortController!=='undefined'?new AbortController():null;
  setLoading(true);
  setError('');
  Promise.all(['/catalog.json','/resource-index.json'].map(async url=>{const r=await fetch(url,controller?{signal:controller.signal}:undefined);if(!r.ok)throw Error(`${url}: ${r.status}`);return r.json();}))
   .then(([catalog,index])=>{if(!Array.isArray(catalog.items)||!Array.isArray(index.items)||!Array.isArray(index.ids)||!Array.isArray(index.goalIds)||!index.recipes)throw Error(L('资源目录格式无效','Invalid resource catalog'));if(live){setItems([...catalog.items,...index.items]);setIds(index.ids);setDemandCatalog(index);}})
   .catch(e=>{if(live&&!(e instanceof Error&&e.name==='AbortError'))setError(String(e));})
   .finally(()=>{if(live)setLoading(false);});
  return()=>{live=false;controller?.abort();};
 },[catalogRetry]);
 const known=isInventoryAvailable(snapshot);
 const quantity=(id:string)=>snapshot?.counts[id]??(known?0:null);
 const all=useMemo(()=>{const map=new Map<string,ResourceCatalogItem>();for(const item of items){const prev=map.get(item.id);map.set(item.id,prev?{...prev,...item,zh:item.zh||prev.zh,image:item.image||prev.image,imageUrl:item.imageUrl||prev.imageUrl,detail:item.detail??prev.detail}:item);}return map;},[items]);
 const demand=useMemo(()=>demandCatalog?resourceDemand(demandCatalog,snapshot,all):null,[demandCatalog,snapshot,all]);
 const inventoryDemand=useMemo(()=>{
  if(!demand)return null;
  const includeBaro=ids.includes(DUCATS_ITEM_ID);
  return {
   favorites:mergeBaroDucatRequirement(demand.favorites,snapshot,all,'favorites',includeBaro)??demand.favorites,
   remaining:mergeBaroDucatRequirement(demand.remaining,snapshot,all,'remaining',includeBaro)??demand.remaining,
  };
 },[demand,ids,snapshot,all]);
 const recipeIngredientIds=useMemo(()=>collectRecipeIngredientIds(demandCatalog?.recipes),[demandCatalog]);
 const compactNumber=useMemo(()=>new Intl.NumberFormat(i18n.language,{notation:'compact',maximumFractionDigits:1}),[i18n.language]);
 const format=(value:number|null)=>value===null?'—':compactNumber.format(value);
 const need=(id:string,scope:'favorites'|'remaining')=>{const state=resourceInventoryNeed(inventoryDemand?.[scope],id),value=state.quantity===null?'—':format(state.quantity),hasUse=recipeIngredientIds.has(id)||id===DUCATS_ITEM_ID;return {covered:state.covered,muted:state.kind==='none'&&!hasUse,text:state.kind==='atLeast'?L(`至少 ${value} 缺少`,`At least ${value} needed`):state.kind==='missing'?L(`${value} 缺少`,`${value} needed`):state.kind==='keep'?L(`${value} 应保留`,`${value} to keep`):state.kind==='none'?(hasUse?L('无需保留','Not needed'):L('无蓝图需求','No blueprint use')):state.kind==='unverified'?L('未核实','Unverified'):L('不可用','Unavailable')};};
 const resourceItems=useMemo(()=>ids.map(id=>all.get(id)).filter((item):item is DetailItem=>!!item),[ids,all]);
 const rows=useMemo(()=>filterAndSortInventoryResources(resourceItems,{filter:inventoryFilter,order,search,matchesSearch:(item,q)=>searchText(q,itemName(item,false),itemName(item,true),item.name,item.zh,item.id),owned:id=>quantity(id),remainingPlan:inventoryDemand?.remaining,displayName:item=>itemName(item,en)}),[resourceItems,inventoryFilter,order,search,snapshot,known,inventoryDemand,en]);
 const effectiveCols=Math.max(1,gridCols);
 const virtualRowCount=view==='inventory'?Math.ceil(rows.length/effectiveCols):0;
 const rowVirtualizer=useVirtualizer({
  count:virtualRowCount,
  enabled:view==='inventory',
  getScrollElement:()=>scroll.current,
  estimateSize:()=>RESOURCE_ROW_ESTIMATE_PX,
  overscan:3,
  gap:RESOURCE_CARD_GAP,
  initialRect:{width:960,height:720},
 });
 useLayoutEffect(()=>{
  if(view!=='inventory')return;
  rowVirtualizer.measure();
  scroll.current?.querySelectorAll<HTMLElement>('.resourceVirtualRow').forEach(row=>{
   rowVirtualizer.measureElement(row);
  });
 },[view,effectiveCols,rows,rowVirtualizer]);
 useEffect(()=>{scroll.current?.scrollTo(0,0);},[search,inventoryFilter,order]);
 const virtualRows=rowVirtualizer.getVirtualItems();
 const rowsToRender=virtualRows.length>0?virtualRows:Array.from({length:Math.min(virtualRowCount,6)},(_,index)=>({key:index,index,start:index*(RESOURCE_ROW_ESTIMATE_PX+RESOURCE_CARD_GAP)}));
 return <section className="resourceInventory resourceWorkspace" aria-label={L('资源库存','Resource inventory')}>
  <nav className="resourceViews" aria-label={L('资源页面','Resource pages')}>{[['inventory','/reference/ui/misc.png',L('资源库存','Resource inventory')],['plan','/reference/ui/build.png',L('制造助手','Crafting helper')],['mining','/reference/ui/treasure.png',L('采矿规划','Mining planner')],['shards','/reference/shards/red_mythic.webp',L('源力石','Archon shards')]].map(([key,icon,label])=><button key={key} className="motionTabBtn" aria-pressed={view===key} onClick={()=>setView(key as 'inventory'|'plan'|'mining'|'shards')}>{view===key&&<TabPill layoutId="resource-view-pill" className="motionTabPill resourceViewPill"/>}<img className="resourceSectionImg" src={icon} alt=""/><span className="motionTabLabel">{label}</span></button>)}</nav>
  {storageError&&<p role="alert">{L('页面偏好无法读取或保存，当前设置仍可使用','Page preferences could not be read or saved; current settings remain usable')}</p>}
  <m.div key={view} className="resourceViewBody" {...panelSwitchMotionProps(motion)}>
  {view!=='shards'&&<h2>{view==='inventory'?L('资源库存','Resource inventory'):view==='mining'?L('采矿规划','Mining planner'):L('制造助手','Crafting helper')}</h2>}
  {view==='inventory'&&<>
  <div className="resourceToolbar"><div className="resourceOwnership" role="group" aria-label={L('资源筛选','Resource filter')}>{([['all',L('全部','All'),undefined],['owned',L('已拥有','Owned'),undefined],['missing',L('有缺口','Missing'),L('仅显示全毕业仍有缺口的资源','Only show resources still missing for all unlocks')]] as const).map(([key,label,title])=><button key={key} className="motionTabBtn" aria-pressed={inventoryFilter===key} title={title} onClick={()=>setInventoryFilter(key)}>{inventoryFilter===key&&<TabPill layoutId="resource-ownership-pill" className="motionTabPill resourceOwnershipPill"/>}<span className="motionTabLabel">{label}</span></button>)}</div><SearchInput ariaLabel={L('搜索资源','Search resources')} clearLabel={L('清空搜索','Clear search')} placeholder={L('搜索资源名称','Search resources by name')} value={search} onChange={setSearch}/><ThemeSelect label={L('资源排序','Resource ordering')} value={order} onChange={value=>setOrder(value as ResourceInventoryOrder)} options={[['name',L('名称','Name')],['quantity',L('拥有数量','Owned quantity')],['shortage',L('缺口最大','Largest shortage')],['needed',L('毕业总需','Total needed')]]}/></div>
  {error&&<p role="alert">{error}</p>}
  <div className="resourceScroll" ref={scroll}>
   {loading?<p role="status">{L('正在读取资源目录…','Loading resources…')}</p>:rows.length>0?<div className="resourceVirtualGrid" style={{height:rowVirtualizer.getTotalSize()}}>{rowsToRender.map(vRow=>{const rowItems=rows.slice(vRow.index*effectiveCols,(vRow.index+1)*effectiveCols);return <div key={vRow.key} data-index={vRow.index} ref={rowVirtualizer.measureElement} className="resourceCards resourceVirtualRow" style={{transform:`translateY(${vRow.start}px)`,gridTemplateColumns:`repeat(${effectiveCols},minmax(0,1fr))`}}>{rowItems.map(item=>{const label=itemName(item,en),ownedQty=quantity(item.id),favNeed=need(item.id,'favorites'),remNeed=need(item.id,'remaining'),prog=resourceProgress(inventoryDemand?.remaining,item.id),ratio=Math.max(0,Math.min(1,prog.percent/100)),progTitle=prog.known&&prog.needed>0?`${prog.covered.toLocaleString()} / ${prog.needed.toLocaleString()}${prog.missing>0?` · ${L('还差','Missing')} ${prog.missing.toLocaleString()}`:''}`:undefined;return <button className="resourceInventoryCard" key={item.id} onClick={()=>setSelected(item)}><span className="resourceInventoryIdentity"><Artwork item={item}/><strong title={label}>{label}</strong><span className="resourceAmount" title={ownedQty?.toLocaleString(i18n.language)}>{format(ownedQty)} <small>{L('已拥有','owned')}</small></span></span><span className="resourceNeeds"><span><span>{L('收藏需求','Favorites')}</span><strong className={favNeed.covered?'covered':favNeed.muted?'muted':''}>{favNeed.covered&&<img src="/reference/ui/tick.png" alt=""/>}{favNeed.text}</strong></span><span><span>{L('全部未解锁','All unlocks')}</span><strong className={remNeed.covered?'covered':remNeed.muted?'muted':''} title={progTitle}>{remNeed.covered&&<img src="/reference/ui/tick.png" alt=""/>}{remNeed.text}</strong></span>{prog.known&&prog.needed>0&&<span className="resourceCardProgress" title={progTitle}><span className="resourceCardBar"><i className={prog.missing===0?'ok':undefined} style={{transform:`scaleX(${ratio})`}}/></span><b>{prog.percent}% · {format(prog.needed)}</b></span>}</span><span className="resourceSourceLink">{L('来源与详情','Sources & details')} <svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></span></button>;})}</div>;})}</div>:null}
   {!loading&&!error&&!rows.length&&<p>{inventoryFilter==='missing'&&!inventoryDemand?.remaining.inventoryKnown?L('等待完整库存与段位同步以计算缺口','Waiting for complete inventory and mastery sync to calculate shortages'):L('没有匹配的资源','No matching resources')}</p>}
  </div>
  </>}
  {view==='inventory'&&error&&<button onClick={()=>setCatalogRetry(n=>n+1)}>{L('重试','Retry')}</button>}{(view==='plan'||view==='mining')&&error&&<p role="alert">{error} <button onClick={()=>setCatalogRetry(n=>n+1)}>{L('重试','Retry')}</button></p>}
  {(view==='plan'||view==='mining')&&loading&&!demandCatalog&&<p role="status">{L('正在读取制造配方…','Loading crafting recipes…')}</p>}
  {view==='plan'&&demandCatalog&&<ResourceCrafting uiPreferences={preferences} onPreferences={update} catalog={demandCatalog} items={all} snapshot={snapshot} en={en} busy={busy} canFavorite={native&&!!snapshot} onFavorite={(id,enabled)=>void favorite(id,enabled)} onOpen={setSelected}/>}
  {view==='mining'&&demandCatalog&&<ResourceMining catalog={demandCatalog} items={all} snapshot={snapshot} en={en} busy={busy} canFavorite={native&&!!snapshot} onFavorite={(id,enabled)=>void favorite(id,enabled)} onOpen={setSelected}/>}
  {view==='shards'&&<ArchonShards focus={shardFocus} snapshot={snapshot} items={all} en={en} onOpen={setSelected}/>}
  </m.div>
  {selected&&view==='shards'&&<ItemDetails item={selected} items={all} en={en} counts={snapshot?.counts??{}} complete={known} favorites={snapshot?.favorites??[]} canFavorite={native&&!!snapshot&&!busy} onFavorite={id=>void favorite(id,!snapshot?.favorites?.includes(id))} onClose={()=>setSelected(null)}/>}
  {selected&&view!=='shards'&&demandCatalog&&<ResourceSources item={selected} items={all} catalog={demandCatalog} snapshot={snapshot} en={en} remainingPlan={inventoryDemand?.remaining} favoritePlan={inventoryDemand?.favorites} defaultScope="remaining" favorites={snapshot?.favorites??[]} busy={busy} canFavorite={native&&!!snapshot} onFavorite={(id,enabled)=>void favorite(id,enabled)} onClose={()=>setSelected(null)}/>}
 </section>;
}
