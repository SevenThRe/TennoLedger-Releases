import {accountStorageKey,snapshotScope} from './accountScopeModel';
import type {NavigationDetail} from './navigationModel';
type PlannerNavigation=Extract<NavigationDetail,{page:'planner'}>;
import {PlannerFilterPanel,PlannerFilterChoices,PlannerFilterSummary,type PlannerFilterGroup} from './PlannerFilters';
import ModDetails from './ModDetails';
import EndoHelper from './EndoHelper';
import FarmRoutes,{type FarmRoutesSnapshot} from './FarmRoutes';
import ModLoadoutBuilder from './ModLoadoutBuilder';
import type {LoadoutDraft} from './assistant/loadoutModel';
import {LOADOUT_SAVED_EVENT,listSavedLoadouts} from './assistant/loadoutRuntime';
import {useAccounts} from './AccountProvider';
import {publishLiveUiSelection} from './useDesktopEnvironmentPrefs';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,TabPill,useMotion} from './MotionProvider';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {useDropLocation} from './useDropLocation';
import {
 bestModDropSummary,
 buildModPlan,
 classifyModAcquisition,
 classifyModVariant,
 matchesModProgressFilter,
 modAcquisitionLabel,
 modCategoryLabel,
 modRarityLabel,
 visiblePlannerMods,
 type ModAcquisitionKind,
 type ModPlannerSnapshot,
 type PlannerMod,
} from './modPlannerModel';
import {modVariantBadge} from './modVariantModel';
import {modUpgradeCost} from './modUpgradePlan';
import {itemName} from './itemNames';
import {searchText} from './searchText';
import Artwork from './Artwork';
import SearchInput from './SearchInput';
import type {DetailItem} from './ItemDetails';
import './modPlanner.css';

const ACQUISITION_OPTIONS:readonly ModAcquisitionKind[]=['star-chart','enemy-activity','syndicate','primed','other'];

function readSavedFarmIds(storageKey:string):string[]{
 try{
  const raw=localStorage.getItem(storageKey);
  if(!raw)return [];
  const parsed=JSON.parse(raw) as {selectedIds?:unknown};
  return Array.isArray(parsed?.selectedIds)?parsed.selectedIds.filter((s):s is string=>typeof s==='string'):[];
 }catch{
  return [];
 }
}

export function ModPlannerView({
 catalog,
 items,
 snapshot,
 en,
 onFavorite,
 onAddToFarmRoute,
 onOpenFarmRoutes,
 farmRouteIds,
 busy=false,
 preferencesKey='tennoledger.mod-planner.v1',
}:{
 preferencesKey?:string;
 catalog:PlannerMod[];
 items:Map<string,DetailItem>;
 snapshot:ModPlannerSnapshot|null;
 en:boolean;
 onFavorite?:(id:string,enabled:boolean)=>void;
 onAddToFarmRoute?:(ids:readonly string[])=>void;
 onOpenFarmRoutes?:()=>void;
 farmRouteIds?:ReadonlySet<string>;
 busy?:boolean;
}){
 const L=(zh:string,english:string)=>en?english:zh,num=(n:number|null|undefined)=>n==null?'—':n.toLocaleString();
 const motion = useMotion();
 const locationName=useDropLocation(en);
 const [saved]=useState(()=>{
  try{
   const value=JSON.parse(localStorage.getItem(preferencesKey)??'{}');
   if(!value||typeof value!=='object'||Array.isArray(value))throw Error();
   return {
    progress:['','needed','owned','missing'].includes(value.progress)?value.progress:'',
    source:ACQUISITION_OPTIONS.includes(value.source)?value.source:'',
    category:catalog.some(m=>m.category===value.category)?value.category:'',
    rarity:['Common','Uncommon','Rare','Legendary'].includes(value.rarity)?value.rarity:'',
    favoriteOnly:value.favoriteOnly===true,
    excludeFavorites:value.favoriteOnly!==true&&value.excludeFavorites===true,
    hidden:value.hidden===true,
    error:false,
   };
  }catch{
   return {progress:'',source:'',category:'',rarity:'',favoriteOnly:false,excludeFavorites:false,hidden:false,error:true};
  }
 });
 const [queueExpanded,setQueueExpanded]=useState(false),[filtersOpen,setFiltersOpen]=useState(false);
 const filterCloseTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const openFilters=()=>{clearTimeout(filterCloseTimer.current);setFiltersOpen(true);};
 const closeFiltersSoon=()=>{clearTimeout(filterCloseTimer.current);filterCloseTimer.current=setTimeout(()=>setFiltersOpen(false),200);};
 useEffect(()=>()=>clearTimeout(filterCloseTimer.current),[]);
 const [storageError,setStorageError]=useState(saved.error),firstSave=useRef(true);
 const [search,setSearch]=useState(''),[progress,setProgress]=useState<string>(saved.progress),[sourceFilter,setSourceFilter]=useState<string>(saved.source),[category,setCategory]=useState<string>(saved.category),[rarity,setRarity]=useState<string>(saved.rarity),[favoriteOnly,setFavoriteOnly]=useState(saved.favoriteOnly),[excludeFavorites,setExcludeFavorites]=useState(saved.excludeFavorites),[hidden,setHidden]=useState(saved.hidden),[limit,setLimit]=useState(60),[selected,setSelected]=useState(''),[removal,setRemoval]=useState('');
 useEffect(()=>{
  if(firstSave.current){firstSave.current=false;return;}
  try{
   localStorage.setItem(preferencesKey,JSON.stringify({progress,source:sourceFilter,category,rarity,favoriteOnly,excludeFavorites,hidden}));
   setStorageError(false);
  }catch{
   setStorageError(true);
  }
 },[progress,sourceFilter,category,rarity,favoriteOnly,excludeFavorites,hidden,preferencesKey]);
 const names=useMemo(()=>new Map([...items].map(([id,item])=>[id,item.name])),[items]);
 const data=useMemo(()=>buildModPlan(catalog,snapshot,{useFavorites:true,goals:[]},names),[catalog,snapshot,names]);
 const name=useCallback((id:string)=>itemName(items.get(id),en)||id.split('/').at(-1)||id,[items,en]);
 const collection=useMemo(()=>visiblePlannerMods(data.items,hidden),[data.items,hidden]);
 const acqById=useMemo(()=>new Map(collection.map(m=>[m.id,classifyModAcquisition(m)])),[collection]);
 const bestDropById=useMemo(()=>new Map(collection.map(m=>[m.id,bestModDropSummary(m)])),[collection]);

 const rows=useMemo(()=>collection.filter(m=>{
  const acq=acqById.get(m.id)??'other';
  const bestDrop=bestDropById.get(m.id);
  const dropText=bestDrop?locationName(bestDrop.location):'';
  if(!matchesModProgressFilter(m,progress,data.inventoryKnown))return false;
  if(sourceFilter&&acq!==sourceFilter)return false;
  if(category&&m.category!==category)return false;
  if(rarity&&m.rarity!==rarity)return false;
  if(favoriteOnly&&!m.favorite)return false;
  if(excludeFavorites&&m.favorite)return false;
  return searchText(search,name(m.id),items.get(m.id)?.name??'',m.category,modCategoryLabel(m.category,false),modRarityLabel(m.rarity,false),dropText,modAcquisitionLabel(acq,false));
 }).sort((a,b)=>Number(b.favorite)-Number(a.favorite)||Number(Boolean(farmRouteIds?.has(b.id)))-Number(Boolean(farmRouteIds?.has(a.id)))||name(a.id).localeCompare(name(b.id))),[collection,acqById,bestDropById,locationName,progress,data.inventoryKnown,sourceFilter,category,rarity,favoriteOnly,excludeFavorites,search,name,items,farmRouteIds]);

 const groups:PlannerFilterGroup[]=[
  {id:'progress',label:L('升级进度','Progress'),value:progress,change:setProgress,options:[{value:'needed',label:L('尚未满级','Not maxed')},{value:'owned',label:L('拥有且未满级','Owned, not maxed')},{value:'missing',label:L('未拥有','Not owned')}]},
  {id:'source',label:L('获取途径','Acquisition'),value:sourceFilter,change:setSourceFilter,options:ACQUISITION_OPTIONS.map(value=>({value,label:modAcquisitionLabel(value,en)}))},
  {id:'category',label:L('装备类别','Equipment'),value:category,change:setCategory,options:[...new Set(catalog.map(m=>m.category))].sort().map(value=>({value,label:modCategoryLabel(value,en)}))},
  {id:'rarity',label:L('稀有度','Rarity'),value:rarity,change:setRarity,options:['Common','Uncommon','Rare','Legendary'].map(value=>({value,label:modRarityLabel(value,en)}))},
  {id:'favorite',label:L('收藏','Favorites'),value:favoriteOnly?'yes':excludeFavorites?'no':'',change:value=>{setFavoriteOnly(value==='yes');setExcludeFavorites(value==='no');},options:[{value:'yes',label:L('仅收藏','Favorites only')},{value:'no',label:L('排除收藏','Exclude favorites')}]},
  {id:'catalog',label:L('目录','Catalog'),value:hidden?'all':'',change:value=>setHidden(value==='all'),options:[{value:'all',label:L('包含旧版 / 瑕变体','Include flawed / legacy variants')}]},
 ];
 const scroll=useRef<HTMLDivElement>(null);
 useEffect(()=>{setLimit(60);scroll.current?.scrollTo(0,0);},[search,progress,sourceFilter,category,rarity,favoriteOnly,excludeFavorites,hidden]);

 const active=data.items.find(m=>m.id===selected);
 useEffect(()=>{if(active){publishLiveUiSelection({surface:'loadout',title:name(active.id),subtitle:`${active.category} · ${active.rarity}`,itemId:active.id,details:active.known?`${L('等级','Rank')} ${active.highestRank??0}/${active.maximumRank} · ${active.owned} ${L('已拥有','owned')}`:`${L('最高等级','Max rank')} ${active.maximumRank}`,updatedAtMs:Date.now()});}else if(category){publishLiveUiSelection({surface:'loadout',title:category,subtitle:L('MOD 规划','Mod Planner'),details:`${rows.length} MOD`,updatedAtMs:Date.now()});}},[active,category,en,name,rows.length]);
 const statuses:Record<string,string>={paused:L('已暂停','Paused'),complete:L('已完成','Complete'),unknown:L('待核实','Unverified'),not_owned:L('未拥有','Not owned'),saving:L('预算不足','Saving up'),ready:L('可升级','Ready')};
 const art=(id:string)=>{const item=items.get(id);return <Artwork item={item?.mod?.wikiaThumbnail?{...item,image:item.mod.wikiaThumbnail}:item}/>;};
 const favorite=(id:string,enabled:boolean)=>{setRemoval('');onFavorite?.(id,enabled);};

 const unownedGoalIds=useMemo(()=>data.plan.goals.filter(g=>g.status==='not_owned'||(!data.inventoryKnown&&g.status==='unknown')).map(g=>g.id),[data.plan.goals,data.inventoryKnown]);
 const routedModCount=useMemo(()=>farmRouteIds?collection.filter(m=>farmRouteIds.has(m.id)).length:0,[farmRouteIds,collection]);
 const clearAllFilters=()=>{setProgress('');setSourceFilter('');setCategory('');setRarity('');setFavoriteOnly(false);setExcludeFavorites(false);setHidden(false);setSearch('');};

 return <section className="modPlannerWorkspace">
  <h2>{L('MOD 规划','Mod Planner')}</h2>
  {storageError&&<p role="alert">{L('筛选偏好无法读取或保存','Filter preferences unavailable')}</p>}
  {!data.inventoryKnown&&(
   <div className="modPlanOfflineBanner" role="status">
    <span>
     {L(
      '未同步游戏库存 · 已开启离线规划模式（「未拥有 / 尚未满级」按全目录展示，可直接筛选掉落并加入刷取路线）',
      'Inventory unsynced · Offline planning mode active ("Not owned / Not maxed" show full catalog to filter drops & plan farm routes)',
     )}
    </span>
    {onOpenFarmRoutes&&(
     <button type="button" className="modPlanBannerBtn" onClick={onOpenFarmRoutes}>
      <img src="/reference/ui/galaxy.png" alt=""/>
      <span>{routedModCount>0?L(`查看刷取路线 (${routedModCount})`,`Farm Routes (${routedModCount})`):L('前往刷取路线','Open Farm Routes')}</span>
     </button>
    )}
   </div>
  )}
  <div className="modPlanMetrics">
   <article>
    <span>{L('已满级 MOD','Mods at max rank')}</span>
    <strong>{data.inventoryKnown?collection.filter(m=>m.known&&!!m.maxed).length:'—'} <small>/ {collection.length}</small></strong>
    <div className="modPlanBar"><i style={{transform:`scaleX(${data.inventoryKnown&&collection.length?Math.min(1,collection.filter(m=>m.known&&!!m.maxed).length/collection.length):0})`}}/></div>
    <small>{data.inventoryKnown?collection.filter(m=>!!m.owned).length+' '+L('种已拥有','owned types'):L('等待库存同步','Waiting for inventory sync')}</small>
   </article>
   {(['endo','credits'] as const).map(currency=>{
    const owned=currency==='endo'?snapshot?.playerProfile?.endo:snapshot?.credits,needed=currency==='endo'?data.plan.totalEndo:data.plan.totalCredits,missing=currency==='endo'?data.plan.missingEndo:data.plan.missingCredits,known=data.inventoryKnown&&owned!=null&&!data.plan.incomplete;
    return <article key={currency} className={known&&!missing?'covered':''}>
     <span>{currency==='endo'?'Endo':L('现金','Credits')} · {L('拥有 / 需要','owned / needed')}</span>
     <strong>{num(owned)} <small>/ {known?num(needed):'—'}</small><img className="modPlanCurrencyIcon" src={'/reference/ui/'+currency+'.png'} alt=""/></strong>
     <div className="modPlanBar"><i className={known&&!missing?'complete':''} style={{transform:`scaleX(${known?Math.min(1,needed?owned!/needed:1):0})`}}/></div>
     <small>{known?(missing?num(missing)+' '+L('仍缺少','still needed'):num(Math.max(0,owned!-needed))+' '+L('剩余','to spare')):L('待核实','Unverified')}</small>
    </article>;
   })}
  </div>
  <div className="modPlanLayout">
   <div className="modPlanCollection">
    <div className="modPlanTools">
     <SearchInput value={search} onChange={setSearch} placeholder={L('搜索 MOD 名称或掉落节点','Search mods or drop nodes')} ariaLabel={L('搜索 MOD','Search mods')} clearLabel={L('清空搜索','Clear search')}/>
     <button className="modPlanFilterToggle" aria-expanded={filtersOpen} onMouseEnter={openFilters} onMouseLeave={closeFiltersSoon} onClick={event=>{if(event.detail===0)setFiltersOpen(v=>!v);else openFilters();}}>
      <img src="/reference/ui/filter.png" alt=""/>{L('筛选','Filters')}{groups.some(g=>g.value)&&' · '+groups.filter(g=>g.value).length}
     </button>
    </div>
    <div className="modPlanQuickRows">
     <div className="plannerFilterQuick"><PlannerFilterChoices group={groups[0]} all={L('全部 MOD','All mods')}/></div>
     <div className="plannerFilterQuick modPlanSourceQuick"><PlannerFilterChoices group={groups[1]} all={L('全部途径','All sources')}/></div>
    </div>
    <PlannerFilterSummary groups={groups} clear={L('清除筛选','Clear filters')}/>
    <small>{rows.length} MOD</small>
    <div ref={scroll} className="modPlanResults">
     <AnimatePresence>{filtersOpen&&<m.div key="planner-hover-filter" className="plannerHoverFilter" onMouseEnter={openFilters} onMouseLeave={closeFiltersSoon} {...popoverMotionProps(motion,'bottom')}><PlannerFilterPanel groups={groups} en={en} onClose={()=>setFiltersOpen(false)}/></m.div>}</AnimatePresence>
     <div className="modPlanGrid">
      {rows.slice(0,limit).map(mod=>{
       const cost=mod.upgradeSupported?modUpgradeCost(mod.known&&mod.owned?mod.highestRank!:0,mod.maximumRank,mod.rarityMultiplier):null;
       const variant=classifyModVariant({id:mod.id,name:items.get(mod.id)?.name,rarity:mod.rarity,hidden:mod.hidden});
       const isRetiredVariant=variant!=='standard';
       const acq=acqById.get(mod.id)??'other';
       const bestDrop=bestDropById.get(mod.id);
       const dropLabel=isRetiredVariant
        ?modVariantBadge(variant,en)
        :bestDrop
         ?`${locationName(bestDrop.location)}${bestDrop.chance!=null?` · ${+bestDrop.chance.toFixed(1)}%`:''}`
         :modAcquisitionLabel(acq,en);
       const inRoute=Boolean(farmRouteIds?.has(mod.id));
       return <article key={mod.id} className={(mod.favorite?'planned':'')+(inRoute?' routed':'')+(isRetiredVariant?' is-legacy-variant':'')} onClick={e=>{if(!(e.target as HTMLElement).closest('button'))setSelected(mod.id);}}>
        <button className="modPlanStar" aria-label={L('收藏 ','Favorite ')+name(mod.id)} aria-pressed={mod.favorite} disabled={!onFavorite||busy} onClick={()=>favorite(mod.id,!mod.favorite)}><img src={'/reference/ui/'+(mod.favorite?'star2.png':'starEmpty.png')} alt=""/></button>
        <button className="modPlanIdentity" onClick={()=>setSelected(mod.id)}>
         {art(mod.id)}
         <strong>{name(mod.id)}</strong>
         <small>{modCategoryLabel(mod.category,en)} · {modRarityLabel(mod.rarity,en)}</small>
        </button>
        <div className="modPlanStatusLine">
         <span className={'modPlanOwnership '+(isRetiredVariant?'legacy':mod.known?(mod.owned?'owned':'missing'):'offline')}>
          {isRetiredVariant
           ?(variant==='flawed'?L('瑕 · 不可交易','Flawed · Untradable'):L('旧版变体','Legacy'))
           :mod.known?num(mod.owned)+' '+L('已拥有','owned'):L('离线规划','Offline')}
         </span>
         <span className="modPlanRankText">
          {mod.known?(mod.owned?`R${mod.highestRank}/${mod.maximumRank}`:`R0/${mod.maximumRank}`):`R${mod.maximumRank}`}
         </span>
        </div>
        <div className="modPlanBar"><i style={{width:(mod.known&&mod.owned?(mod.maximumRank?mod.highestRank!/mod.maximumRank*100:100):0)+'%'}}/></div>
        <span className={`modPlanSourceHint acq-${acq}`} title={dropLabel}>{dropLabel}</span>
        <div className="modPlanCardFooter">
         <div className="modPlanCostStack">
          <strong>{mod.maxed?L('已满级','Maxed'):mod.upgradeSupported?num(cost?.endo)+' Endo':L('仅追踪','Track')}</strong>
          {mod.upgradeSupported&&!mod.maxed&&<small>{num(cost?.credits)} {L('现金','cr')}</small>}
         </div>
         {onAddToFarmRoute&&!mod.maxed&&!isRetiredVariant&&(
          <button
           type="button"
           className={'modPlanFarmBtn'+(inRoute?' is-routed':'')}
           title={inRoute?L('已在刷取路线，点击查看','In Farm Route, click to view'):L('加入刷取路线规划掉落','Add to Farm Routes')}
           onClick={()=>onAddToFarmRoute([mod.id])}
          >
           <img src="/reference/ui/galaxy.png" alt=""/>
           <span>{inRoute?L('已加路线','Routed'):L('刷取','Farm')}</span>
          </button>
         )}
        </div>
       </article>;
      })}
     </div>
     {!rows.length&&(
      !data.inventoryKnown&&progress==='owned'?(
       <div className="modPlanEmptyGuide">
        <strong>{L('「拥有且未满级」需要先同步游戏库存','Sync game inventory to filter owned MODs')}</strong>
        <p>{L('当前处于离线模式，系统无法判断哪些 MOD 已拥有；你可以切到「未拥有」或「全部 MOD」直接按星图掉落规划刷取路线。','Inventory is not synced yet. Switch to "Not owned" or "All mods" to filter drop locations and plan farm routes offline.')}</p>
        <div className="modPlanEmptyActions">
         <button type="button" onClick={()=>setProgress('missing')}>{L('切到「未拥有」离线规划','Use "Not owned" offline')}</button>
         <button type="button" onClick={clearAllFilters}>{L('显示全部 MOD','Show all MODs')}</button>
        </div>
       </div>
      ):(
       <div className="modPlanEmptyGuide">
        <strong>{L('没有匹配的 MOD','No matching mods')}</strong>
        {groups.some(g=>g.value)&&<button type="button" onClick={clearAllFilters}>{L('清除全部筛选','Clear all filters')}</button>}
       </div>
      )
     )}
     {rows.length>limit&&<button className="modPlanMore" onClick={()=>setLimit(n=>n+60)}>{L('显示更多物品','Show more items')}</button>}
    </div>
   </div>
   <section className={'modPlanQueue'+(queueExpanded?' expanded':'')}>
    <header>
     <div>
      <h3>{L('升级计划','Your upgrade plan')} · {data.plan.goals.length}</h3>
      <small>{data.plan.ready} {L('项可升级','ready to upgrade')}{unownedGoalIds.length>0?` · ${unownedGoalIds.length} ${L('项未拥有','missing')}`:''}</small>
     </div>
     <button className="modPlanQueueToggle" aria-expanded={queueExpanded} onClick={()=>setQueueExpanded(v=>!v)}>{queueExpanded?L('收起','Hide'):L('展开','Show')}</button>
    </header>
    {onAddToFarmRoute&&unownedGoalIds.length>0&&(
     <div className="modPlanQueueActionBar">
      <button type="button" className="modPlanQueueFarmBtn" onClick={()=>onAddToFarmRoute(unownedGoalIds)}>
       <img src="/reference/ui/galaxy.png" alt=""/>
       <span>{L(`刷取全部未拥有 MOD (${unownedGoalIds.length})`,`Farm All Missing MODs (${unownedGoalIds.length})`)}</span>
      </button>
     </div>
    )}
    {!unownedGoalIds.length&&onOpenFarmRoutes&&routedModCount>0&&(
     <div className="modPlanQueueActionBar">
      <button type="button" className="modPlanQueueFarmBtn is-secondary" onClick={onOpenFarmRoutes}>
       <img src="/reference/ui/galaxy.png" alt=""/>
       <span>{L(`查看刷取路线中的 ${routedModCount} 张 MOD`,`View ${routedModCount} MODs in Farm Routes`)}</span>
      </button>
     </div>
    )}
    <div>
     {!data.plan.goals.length&&<p>{L('收藏 MOD 可计算满级 Endo 预算；或直接点击左侧卡片的「刷取」按钮将其加入刷取路线。','Favorite MODs to budget max-rank Endo, or click "Farm" on any card to send it straight to Farm Routes.')}</p>}
     {data.plan.goals.map(goal=><article key={goal.id} onClick={e=>{if(!(e.target as HTMLElement).closest('button'))setSelected(goal.id);}}>
      <button className="modPlanGoalIdentity" onClick={()=>setSelected(goal.id)}>
       {art(goal.id)}
       <span>
        <strong>{name(goal.id)}</strong>
        <small className={'modPlanOwnership '+(goal.known?(goal.owned?'owned':'missing'):'')}>{goal.known?num(data.items.find(m=>m.id===goal.id)?.owned)+' '+L('已拥有','owned'):'—'}</small>
       </span>
      </button>
      <p>{goal.known&&goal.owned?L('等级','Rank')+' '+goal.currentRank+' → '+goal.targetRank:L('最高等级','Max rank')+' '+goal.targetRank}<b className={goal.status}>{statuses[goal.status]}</b></p>
      <div className="modPlanGoalFoot">
       {goal.known&&goal.status!=='complete'&&<small>{num(goal.endo)} Endo · {num(goal.credits)} {L('现金','credits')}</small>}
       {onAddToFarmRoute&&(goal.status==='not_owned'||goal.status==='unknown')&&(
        <button type="button" className="modPlanMiniFarmBtn" onClick={()=>onAddToFarmRoute([goal.id])}>
         <img src="/reference/ui/galaxy.png" alt=""/>
         <span>{L('去刷取','Farm')}</span>
        </button>
       )}
      </div>
      <button className="modPlanStar" disabled={!onFavorite||busy} aria-label={L('移出收藏 ','Remove favorite ')+name(goal.id)} onClick={()=>setRemoval(goal.id)}><img src="/reference/ui/star2.png" alt=""/></button>
      {removal===goal.id&&<div className="modPlanConfirm"><span>{L('从所有页面的收藏中移除？','Remove from favorites across the app?')}</span><button disabled={busy} onClick={()=>favorite(goal.id,false)}>{L('移除','Remove')}</button><button onClick={()=>setRemoval('')}>{L('取消','Cancel')}</button></div>}
     </article>)}
    </div>
   </section>
  </div>
  <AnimatePresence>
   {active&&(
    <ModDetails
     key={active.id}
     mod={active}
     items={items}
     snapshot={snapshot}
     en={en}
     onClose={()=>setSelected('')}
     onFavorite={onFavorite}
     onPlanFarm={onAddToFarmRoute?id=>onAddToFarmRoute([id]):undefined}
     inFarmRoute={Boolean(farmRouteIds?.has(active.id))}
     busy={busy}
    />
   )}
  </AnimatePresence>
 </section>;
}
export default function ModPlanner({requestedView,onViewChange,initialLoadoutDraft,onConsumeLoadoutDraft}:{requestedView?:PlannerNavigation;onViewChange?:(view:PlannerNavigation['view'])=>void;initialLoadoutDraft?:LoadoutDraft|null;onConsumeLoadoutDraft?:()=>void}={}){
 const {i18n}=useTranslation(),snapshot=useCollectionSnapshot(),{scope}=useAccounts();
 const [tab,setTab]=useState<PlannerNavigation['view']>('mods');
 const en=i18n.language.startsWith('en');
 const pendingNavigation=useRef<PlannerNavigation['view']|null>(null);
 useEffect(()=>{if(requestedView){pendingNavigation.current=requestedView.view;setTab(requestedView.view);}},[requestedView]);
 useEffect(()=>{if(pendingNavigation.current&&pendingNavigation.current!==tab)return;pendingNavigation.current=null;onViewChange?.(tab);},[tab,onViewChange]);
 const [catalog,setCatalog]=useState<PlannerMod[]|null>(null),[items,setItems]=useState(new Map<string,DetailItem>()),[error,setError]=useState(''),[retry,setRetry]=useState(0),[busy,setBusy]=useState(false);
 const [pendingFarmIds,setPendingFarmIds]=useState<string[]>([]);
 const farmStorageKey=accountStorageKey('tennoledger.farm-workflow.v1',scope);
 const [farmRouteIds,setFarmRouteIds]=useState<ReadonlySet<string>>(()=>new Set(readSavedFarmIds(farmStorageKey)));
 useEffect(()=>{setFarmRouteIds(new Set(readSavedFarmIds(farmStorageKey)));},[farmStorageKey]);
 const handleFarmSelectedChange=useCallback((ids:readonly string[])=>{setFarmRouteIds(new Set(ids));},[]);
 const handleAddToFarmRoute=useCallback((ids:readonly string[])=>{
  const unique=[...new Set(ids.filter(Boolean))];
  if(!unique.length)return;
  setPendingFarmIds(unique);
  setFarmRouteIds(prev=>{const next=new Set(prev);for(const id of unique)next.add(id);return next;});
  setTab('farm-routes');
 },[]);
 const handleConsumeIncomingFarm=useCallback(()=>{setPendingFarmIds([]);},[]);
 const pending=useRef(false);
 useEffect(()=>{let live=true;setError('');Promise.all(['/mod-planner-index.json','/catalog.json'].map(url=>fetch(url).then(r=>{if(!r.ok)throw Error(url+': '+r.status);return r.json();}))).then(([index,catalog])=>{if(live){setCatalog(index.items);setItems(new Map(catalog.items.map((item:DetailItem)=>[item.id,item])));}}).catch(e=>{if(live)setError(String(e));});return()=>{live=false;};},[retry]);
 useEffect(()=>{if(!initialLoadoutDraft)return;const eqItem=items.get(initialLoadoutDraft.equipmentId),eqName=initialLoadoutDraft.equipmentName||itemName(eqItem,en)||initialLoadoutDraft.equipmentId,filled=initialLoadoutDraft.slots.filter(s=>Boolean(s.itemId)).length;publishLiveUiSelection({surface:'loadout',title:initialLoadoutDraft.title||eqName,subtitle:eqName,itemId:initialLoadoutDraft.equipmentId,details:`${filled}/${initialLoadoutDraft.slots.length} ${en?'slots':'槽位'}`,updatedAtMs:Date.now()});},[initialLoadoutDraft,items,en]);
 useEffect(()=>{if(tab!=='loadout'||initialLoadoutDraft)return;let live=true;const syncLatest=()=>{void listSavedLoadouts(scope).then(rows=>{if(!live||!rows.length)return;const top=rows[0],eqItem=items.get(top.equipmentId),eqName=top.draft.equipmentName||itemName(eqItem,en)||top.equipmentId,filled=top.draft.slots.filter(s=>Boolean(s.itemId)).length;publishLiveUiSelection({surface:'loadout',title:top.title||eqName,subtitle:eqName,itemId:top.equipmentId,details:`${filled}/${top.draft.slots.length} ${en?'slots':'槽位'}`,updatedAtMs:Date.now()});}).catch(()=>{});};syncLatest();window.addEventListener(LOADOUT_SAVED_EVENT,syncLatest);return()=>{live=false;window.removeEventListener(LOADOUT_SAVED_EVENT,syncLatest);};},[tab,scope,initialLoadoutDraft,items,en]);
 const favoriteMany=async(ids:readonly string[],enabled:boolean):Promise<number>=>{const unique=[...new Set(ids.filter(Boolean))];if(!unique.length||pending.current)return 0;pending.current=true;setBusy(true);let succeeded=0;try{const expectedScope=snapshotScope(snapshot);for(const id of unique){await invoke('set_collection_favorite',{id,expectedScope,enabled});succeeded+=1;}setError('');}catch(e){setError(String(e));}finally{if(succeeded>0)window.dispatchEvent(new Event('myframe-collection-updated'));pending.current=false;setBusy(false);}return succeeded;};
 const favorite=async(id:string,enabled:boolean)=>{await favoriteMany([id],enabled);};
 return <div className="plannerPageHost">
  <div className="plannerTabs" role="tablist" aria-label={en?'Planner':'规划'}>
   {([['mods','mods.png',en?'MOD planner':'MOD 规划'],['loadout','Modular.png',en?'Loadout Builder':'模组装配'],['endo','endo.png',en?'Endo helper':'内融核心助手'],['farm-routes','galaxy.png',en?'Farm Routes':'刷取路线']] as const).map(([key,icon,label])=><button key={key} role="tab" className="motionTabBtn" aria-selected={tab===key} onClick={()=>setTab(key)}>{tab===key&&<TabPill layoutId="planner-tabs"/>}<img className="plannerSectionImg" src={`/reference/ui/${icon}`} alt=""/><span className="motionTabLabel">{label}</span></button>)}
  </div>
  {error&&<p role="alert">{error}<button onClick={()=>setRetry(n=>n+1)}>{i18n.language.startsWith('en')?'Retry':'重试'}</button></p>}
  {catalog?tab==='loadout'?<ModLoadoutBuilder plannerMods={catalog} en={en} initialDraft={initialLoadoutDraft} onConsumeInitialDraft={onConsumeLoadoutDraft} onFavorite={native&&snapshot?(id,enabled)=>void favorite(id,enabled):undefined} onFavoriteMany={native&&snapshot?favoriteMany:undefined}/>:tab==='endo'?<EndoHelper catalog={catalog} items={items} snapshot={snapshot as ModPlannerSnapshot|null} en={en} busy={busy} onFavorite={native&&snapshot?(id,enabled)=>void favorite(id,enabled):undefined}/>:tab==='farm-routes'?<FarmRoutes catalog={catalog} items={items} snapshot={snapshot as FarmRoutesSnapshot|null} en={en} incomingGoalIds={pendingFarmIds} onConsumeIncomingGoalIds={handleConsumeIncomingFarm} onSelectedIdsChange={handleFarmSelectedChange}/>:<ModPlannerView catalog={catalog} items={items} snapshot={snapshot as ModPlannerSnapshot|null} en={i18n.language.startsWith('en')} busy={busy} onFavorite={native&&snapshot?(id,enabled)=>void favorite(id,enabled):undefined} onAddToFarmRoute={handleAddToFarmRoute} onOpenFarmRoutes={()=>setTab('farm-routes')} farmRouteIds={farmRouteIds}/>:<p role="status">{i18n.language.startsWith('en')?'Loading mods…':'正在读取 MOD…'}</p>}
 </div>;
}
