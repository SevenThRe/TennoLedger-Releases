import {createPortal} from 'react-dom';
import {useEffect,useMemo,useRef,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import {useFocusTrap} from './useFocusTrap';
import './farmRoutes.css';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {craftingNames,itemName} from './itemNames';
import {searchText} from './searchText';
import {useDropLocation} from './useDropLocation';
import type {DetailItem} from './ItemDetails';
import type {PlannerMod,ModPlannerSnapshot} from './modPlannerModel';
import type {Relic} from './relicModel';
import type {DemandCatalog} from './resourceDemand';
import {resourceDemand} from './resourceDemand';
import {
 buildFarmCatalog,
 buildFarmRoutes,
 collectAutoGoals,
 filterAndSortFarmRoutes,
 suggestFarmStops,
 type FarmGoalInput,
 type FarmInventoryInput,
 type FarmRoute,
 type FarmRoutesOrdering,
 type FarmSourceKind,
} from './farmRoutesModel';

export type FarmRoutesSnapshot=ModPlannerSnapshot&{
 complete?:boolean;
 missingOwnedGroups?:string[]|null;
 counts?:Record<string,number>;
 pendingRecipes?:Record<string,number>|null;
 ranks?:Record<string,number>;
 masteryRank?:number|null;
 masteryAccount?:{ranksComplete?:boolean}|null;
};

type SavedPreferences={
 includeFavorites:boolean;
 includeUnownedMods:boolean;
 manualGoals:{id:string;quantity:number;paused?:boolean}[];
 stops:string[];
 ordering:FarmRoutesOrdering;
 sourceKind:''|FarmSourceKind;
};

const DEFAULT_PREFERENCES:SavedPreferences={
 includeFavorites:true,
 includeUnownedMods:false,
 manualGoals:[],
 stops:[],
 ordering:'overlap',
 sourceKind:'',
};

const CATEGORY_LABELS:Record<string,{zh:string;en:string}>={
 mod:{zh:'MOD',en:'MOD'},
 warframe:{zh:'战甲',en:'Warframe'},
 primary:{zh:'主武器',en:'Primary'},
 secondary:{zh:'副武器',en:'Secondary'},
 melee:{zh:'近战',en:'Melee'},
 archwing:{zh:'Archwing',en:'Archwing'},
 pet:{zh:'同伴',en:'Companion'},
 sentinel:{zh:'守护',en:'Sentinel'},
 component:{zh:'部件',en:'Component'},
 resource:{zh:'资源',en:'Resource'},
 arcane:{zh:'赋能',en:'Arcane'},
 relic:{zh:'遗物',en:'Relic'},
 misc:{zh:'杂项',en:'Misc'},
};

function categoryLabel(cat:string,en:boolean):string{
 const hit=CATEGORY_LABELS[cat.toLowerCase()];
 return hit?(en?hit.en:hit.zh):cat;
}

function sourceKindIcon(kind:FarmSourceKind):string{
 if(kind==='relic')return '/reference/ui/fissure.webp';
 if(kind==='region')return '/reference/ui/earth.png';
 if(kind==='activity')return '/reference/ui/galaxy.png';
 return '/reference/ui/treasure.png';
}

function loadPreferences(key:string):{value:SavedPreferences;error:boolean}{
 try{
  const raw=localStorage.getItem(key);
  if(!raw)return {value:DEFAULT_PREFERENCES,error:false};
  const parsed=JSON.parse(raw) as Partial<SavedPreferences>;
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Invalid');
  const manualGoals=Array.isArray(parsed.manualGoals)
   ?parsed.manualGoals
     .filter((g):g is {id:string;quantity:number;paused?:boolean}=>!!g&&typeof g.id==='string'&&typeof g.quantity==='number'&&Number.isFinite(g.quantity)&&g.quantity>=1)
     .map(g=>({id:g.id,quantity:Math.min(1_000_000_000,Math.floor(g.quantity)),paused:g.paused===true}))
     .slice(0,100)
   :[];
  const stops=Array.isArray(parsed.stops)
   ?[...new Set(parsed.stops.filter((s):s is string=>typeof s==='string'))].slice(0,12)
   :[];
  const ordering:FarmRoutesOrdering=parsed.ordering==='chance'||parsed.ordering==='name'?parsed.ordering:'overlap';
  const sourceKind:''|FarmSourceKind=
   parsed.sourceKind==='activity'||parsed.sourceKind==='relic'||parsed.sourceKind==='region'||parsed.sourceKind==='other'
    ?parsed.sourceKind
    :'';
  return {
   value:{
    includeFavorites:parsed.includeFavorites!==false,
    includeUnownedMods:parsed.includeUnownedMods===true,
    manualGoals,
    stops,
    ordering,
    sourceKind,
   },
   error:false,
  };
 }catch{
  return {value:DEFAULT_PREFERENCES,error:true};
 }
}

type ExtraData={
 resourceCatalog:DemandCatalog|null;
 resourceItems:DetailItem[];
 itemDetails:Record<string,{drops?:{location:string;chance:number;type?:string}[]}>;
 relics:Relic[];
};

const EMPTY_EXTRA:ExtraData={resourceCatalog:null,resourceItems:[],itemDetails:{},relics:[]};

export default function FarmRoutes({
 catalog,
 items,
 snapshot,
 en,
 preferencesKey='tennoledger.farm-routes.v1',
}:{
 catalog:PlannerMod[];
 items:Map<string,DetailItem>;
 snapshot:FarmRoutesSnapshot|null;
 en:boolean;
 preferencesKey?:string;
}){
 const L=(zh:string,english:string)=>en?english:zh;
 const motion = useMotion(); const {reduced} = motion;
 const locationName=useDropLocation(en);
 const [initial]=useState(()=>loadPreferences(preferencesKey));
 const [includeFavorites,setIncludeFavorites]=useState(initial.value.includeFavorites);
 const [includeUnownedMods,setIncludeUnownedMods]=useState(initial.value.includeUnownedMods);
 const [manualGoals,setManualGoals]=useState(initial.value.manualGoals);
 const [stops,setStops]=useState(initial.value.stops);
 const [ordering,setOrdering]=useState<FarmRoutesOrdering>(initial.value.ordering);
 const [sourceKind,setSourceKind]=useState<''|FarmSourceKind>(initial.value.sourceKind);
 const [storageError,setStorageError]=useState(initial.error);
 const [search,setSearch]=useState('');
 const [focusedTarget,setFocusedTarget]=useState('');
 const [limit,setLimit]=useState(40);
 const [pickerOpen,setPickerOpen]=useState(false);
 const pickerDialogRef=useRef<HTMLElement>(null);
 useEscapeHandler(pickerOpen,()=>{setPickerOpen(false);});
 useFocusTrap(pickerOpen,pickerDialogRef,{autoFocus:false,restoreFocus:true});
 const [pickerSearch,setPickerSearch]=useState('');
 const [notice,setNotice]=useState('');
 const [extra,setExtra]=useState<ExtraData>(EMPTY_EXTRA);
 const [loadingExtra,setLoadingExtra]=useState(true);
 const [loadWarning,setLoadWarning]=useState('');

 useEffect(()=>{
  try{
   localStorage.setItem(preferencesKey,JSON.stringify({includeFavorites,includeUnownedMods,manualGoals,stops,ordering,sourceKind}));
   setStorageError(false);
  }catch{
   setStorageError(true);
  }
 },[includeFavorites,includeUnownedMods,manualGoals,stops,ordering,sourceKind,preferencesKey]);

 useEffect(()=>{
  let live=true;
  setLoadingExtra(true);
  setLoadWarning('');
  const loadJson=async<T,>(url:string):Promise<T|null>=>{
   try{
    return await fetchJsonCached<T>(url);
   }catch{
    return null;
   }
  };
  void Promise.all([
   loadJson<DemandCatalog&{items?:DetailItem[]}>('/resource-index.json'),
   loadJson<{items?:Record<string,{drops?:{location:string;chance:number;type?:string}[]}>}>('/item-details.json'),
   loadJson<{items?:Relic[]}>('/relic-catalog.json'),
  ]).then(([resourceIndex,details,relics])=>{
   if(!live)return;
   if(!resourceIndex&&!details&&!relics){
    setLoadWarning(L('扩展掉落表未完全加载，当前基于 MOD 来源规划','Extended drop tables unavailable; planning from MOD sources'));
   }
   setExtra({
    resourceCatalog:resourceIndex,
    resourceItems:Array.isArray(resourceIndex?.items)?resourceIndex.items:[],
    itemDetails:details?.items??{},
    relics:Array.isArray(relics?.items)?relics.items:[],
   });
   setLoadingExtra(false);
  });
  return()=>{live=false;};
 },[en]);

 const allItems=useMemo(()=>{
  const merged=new Map<string,DetailItem>(items);
  for(const item of extra.resourceItems){
   if(!merged.has(item.id))merged.set(item.id,item);
  }
  return merged;
 },[items,extra.resourceItems]);

 const describeItem=useMemo(()=>craftingNames(allItems,en),[allItems,en]);

 const farmCatalog=useMemo(
  ()=>buildFarmCatalog({
   mods:catalog,
   items:[...allItems.values()],
   itemDetails:extra.itemDetails,
   resourceDropSources:extra.resourceCatalog?.dropSources,
   relics:extra.relics,
  }),
  [catalog,allItems,extra],
 );

 const farmById=useMemo(()=>new Map(farmCatalog.map(c=>[c.id,c])),[farmCatalog]);

 const favoriteResourceMissing=useMemo(()=>{
  if(!includeFavorites||!extra.resourceCatalog||!snapshot?.favorites?.length)return undefined;
  const demand=resourceDemand(
   extra.resourceCatalog,
   {
    complete:Boolean(snapshot.complete),
    missingOwnedGroups:snapshot.missingOwnedGroups,
    counts:snapshot.counts??{},
    masteryRank:snapshot.masteryRank,
    credits:snapshot.credits,
    pendingRecipes:snapshot.pendingRecipes,
    favorites:snapshot.favorites,
    ranks:snapshot.ranks,
    masteryAccount:snapshot.masteryAccount,
   },
   allItems as Map<string,{name:string;maxRank?:number}>,
  );
  const missing:Record<string,number>={};
  for(const [id,req] of Object.entries(demand.favorites.requirements)){
   if(id!=='credits'&&req.missing>0)missing[id]=req.missing;
  }
  return missing;
 },[includeFavorites,extra.resourceCatalog,snapshot,allItems]);

 const inventoryInput:FarmInventoryInput=useMemo(
  ()=>snapshot
   ?{
     complete:snapshot.complete,
     counts:snapshot.counts,
     upgradeCountsByRank:snapshot.upgradeCountsByRank,
     favorites:snapshot.favorites,
    }
   :null,
  [snapshot],
 );

 const combinedGoals:FarmGoalInput[]=useMemo(()=>{
  const auto=collectAutoGoals(farmCatalog,inventoryInput,{
   includeFavorites,
   includeUnownedMods,
   extraDemandMissing:favoriteResourceMissing,
  });
  return [...manualGoals,...auto];
 },[farmCatalog,inventoryInput,includeFavorites,includeUnownedMods,favoriteResourceMissing,manualGoals]);

 const plan=useMemo(
  ()=>buildFarmRoutes(farmCatalog,inventoryInput,combinedGoals),
  [farmCatalog,inventoryInput,combinedGoals],
 );

 const displayName=(id:string)=>{
  const described=describeItem(id);
  if(described&&described!=='—')return described;
  const fallback=farmById.get(id);
  if(fallback)return itemName({name:fallback.name,zh:fallback.zh},en);
  return id.split('/').at(-1)||id;
 };

 const visibleRoutes=useMemo(
  ()=>filterAndSortFarmRoutes(plan.routes,{
   search,
   sourceKind,
   focusedTargetId:focusedTarget,
   ordering,
   translateLocation:locationName,
  }),
  [plan.routes,search,sourceKind,focusedTarget,ordering,locationName],
 );

 useEffect(()=>{setLimit(40);},[search,sourceKind,focusedTarget,ordering]);

 const routeByKey=useMemo(()=>new Map(plan.routes.map(r=>[r.key,r])),[plan.routes]);
 const savedStops=useMemo(()=>stops.map(key=>({key,route:routeByKey.get(key)??null})),[stops,routeByKey]);
 const stopsCoverage=useMemo(()=>new Set(savedStops.flatMap(s=>s.route?.rewards.map(r=>r.itemId)??[])).size,[savedStops]);

 const manualGoalIds=useMemo(()=>new Set(manualGoals.map(g=>g.id)),[manualGoals]);
 const pickerRows=useMemo(()=>{
  const q=pickerSearch.trim();
  return farmCatalog
   .filter(item=>item.drops.length>0&&!manualGoalIds.has(item.id)&&(!q||searchText(q,displayName(item.id),item.name,item.zh||'',categoryLabel(item.category,false),categoryLabel(item.category,true))))
   .slice(0,60);
 },[farmCatalog,manualGoalIds,pickerSearch,en,describeItem]);

 const addManualGoal=(id:string)=>{
  const existing=plan.targets.find(t=>t.id===id);
  const nextQty=existing&&existing.owned!==null?existing.owned+1:1;
  setManualGoals(prev=>prev.some(g=>g.id===id)?prev:[...prev,{id,quantity:nextQty,paused:false}]);
  setPickerOpen(false);
  setPickerSearch('');
 };

 const updateGoalQuantity=(id:string,raw:string)=>{
  const n=Number(raw);
  if(!Number.isFinite(n)||n<1)return;
  setManualGoals(prev=>prev.map(g=>g.id===id?{...g,quantity:Math.min(1_000_000_000,Math.floor(n))}:g));
 };

 const togglePauseGoal=(id:string)=>{
  setManualGoals(prev=>prev.map(g=>g.id===id?{...g,paused:!g.paused}:g));
 };

 const removeManualGoal=(id:string)=>{
  setManualGoals(prev=>prev.filter(g=>g.id!==id));
  if(focusedTarget===id)setFocusedTarget('');
 };

 const removeCompleted=()=>{
  const completed=new Set(plan.targets.filter(t=>!t.paused&&t.known&&t.missing===0).map(t=>t.id));
  setManualGoals(prev=>prev.filter(g=>!completed.has(g.id)));
 };

 const toggleStop=(route:FarmRoute)=>{
  setNotice('');
  if(stops.includes(route.key)){
   setStops(prev=>prev.filter(k=>k!==route.key));
  }else if(stops.length>=12){
   setNotice(L('路线最多保存 12 个站点，请先移除部分站点','Your route holds up to 12 stops. Remove one before adding another.'));
  }else{
   setStops(prev=>[...prev,route.key]);
  }
 };

 const moveStop=(key:string,delta:number)=>{
  setStops(prev=>{
   const index=prev.indexOf(key),next=index+delta;
   if(index<0||next<0||next>=prev.length)return prev;
   const copy=[...prev];
   copy.splice(index,1);
   copy.splice(next,0,key);
   return copy;
  });
 };

 const applySuggestedStops=()=>{
  const additions=suggestFarmStops(plan.routes,stops,12);
  if(additions.length===0){
   setNotice(L('当前路线已覆盖所有可刷取目标','Your saved stops already cover all farmable targets.'));
   return;
  }
  setStops(prev=>[...prev,...additions].slice(0,12));
  setNotice(L(`已添加 ${additions.length} 个高重叠度推荐站点`,`Added ${additions.length} recommended overlap stops.`));
 };

 const sourceKindLabel=(kind:FarmSourceKind)=>{
  if(kind==='activity')return L('任务 / 活动','Mission / activity');
  if(kind==='relic')return L('遗物','Relic');
  if(kind==='region')return L('星球资源区','Resource region');
  return L('敌人 / 商人 / 其他','Enemy, vendor, or other');
 };

 const formatChance=(chance:number|null)=>{
  if(chance===null)return L('概率未知','Rate N/A');
  if(chance>0&&chance<0.01)return '<0.01%';
  return `${chance.toLocaleString(undefined,{maximumFractionDigits:2})}%`;
 };

 const artFor=(id:string)=>{
  const item=allItems.get(id);
  return <Artwork item={item?.mod?.wikiaThumbnail?{...item,image:item.mod.wikiaThumbnail}:item}/>;
 };

 const hasDoneManual=plan.targets.some(t=>!t.paused&&t.known&&t.missing===0&&manualGoalIds.has(t.id));

 return <section className="modPlannerWorkspace farmRoutesWorkspace">
  <header className="farmRoutesHero">
   <div className="farmRoutesHeroIdentity">
    <div className="farmRoutesHeroIcon" aria-hidden="true">
     <img src="/reference/ui/galaxy.png" alt=""/>
    </div>
    <div className="farmRoutesHeroCopy">
     <div className="farmRoutesHeroTitleRow">
      <h2>{L('刷取路线','Farm Routes')}</h2>
      <span className="farmRoutesStatPill">{plan.activeTargetIds.length} {L('项待刷','active')}</span>
      <span className="farmRoutesStatPill">{visibleRoutes.length} {L('个节点','nodes')}</span>
      {stops.length>0&&<span className="farmRoutesStatPill is-accent">{stops.length} {L('站已规划','stops')}</span>}
     </div>
     <p>{L('按掉落节点与轮次聚合多个目标，优先推荐高重叠度刷取点','Aggregate multiple goals by drop node & rotation, prioritizing high-overlap nodes')}</p>
    </div>
   </div>
   <div className="farmRoutesActions">
    <button type="button" className="farmRoutesBtn primary" onClick={()=>setPickerOpen(true)}>
     <img src="/reference/ui/plus.png" alt="" className="farmRoutesIcon"/>
     <span>{L('添加目标','Add target')}</span>
    </button>
   </div>
  </header>

  {storageError&&<div role="alert" className="farmRoutesBanner is-error"><img src="/reference/ui/warning.png" alt=""/><span>{L('路线偏好无法保存到本地存储','Farm route preferences could not be saved')}</span></div>}
  {loadWarning&&<div role="status" className="farmRoutesBanner is-warn"><img src="/reference/ui/warning.png" alt=""/><span>{loadWarning}</span></div>}
  {!plan.inventoryKnown&&<div role="status" className="farmRoutesBanner is-info"><img src="/reference/ui/time.png" alt=""/><span>{L('等待库存同步，当前按目标总量规划','Waiting for inventory sync; planning by target quantities')}</span></div>}
  {notice&&<div role="status" className="farmRoutesBanner is-accent"><span>{notice}</span><button type="button" className="farmRoutesGhostBtn" onClick={()=>setNotice('')}>{L('关闭','Dismiss')}</button></div>}

  <div className="farmRoutesGrid">
   <aside className="farmRoutesPanel">
    <div className="farmRoutesPanelHead">
     <div>
      <h3>{L('刷取目标','Targets')} <span className="farmRoutesCountBadge">{plan.targets.length}</span></h3>
      <small>{plan.activeTargetIds.length} {L('项仍需刷取','still needed')}</small>
     </div>
     {hasDoneManual&&<button type="button" className="farmRoutesGhostBtn" onClick={removeCompleted}>{L('清除已完成','Clear done')}</button>}
    </div>

    <div className="farmRoutesToggles">
     <label className="farmRoutesSwitchRow">
      <span>{L('包含收藏物品与制造缺口','Include favorites & crafting shortages')}</span>
      <input type="checkbox" role="switch" checked={includeFavorites} onChange={e=>setIncludeFavorites(e.target.checked)}/>
     </label>
     <label className="farmRoutesSwitchRow">
      <span>{L('包含未拥有 MOD','Include unowned MODs')}</span>
      <input type="checkbox" role="switch" checked={includeUnownedMods} onChange={e=>setIncludeUnownedMods(e.target.checked)}/>
     </label>
    </div>

    <div className="farmRoutesGoalList">
     {!plan.targets.length&&(
      <div className="farmRoutesEmptySide">
       <img src="/reference/ui/star2.png" alt=""/>
       <strong>{L('尚未设置刷取目标','No farm targets yet')}</strong>
       <p>{L('点击右上角「添加目标」选择 MOD、资源或装备部件，或开启上方收藏同步。','Add mods, resources, or parts above, or enable favorites sync.')}</p>
      </div>
     )}
     {plan.targets.map(target=>{
      const isManual=manualGoalIds.has(target.id);
      const isFocused=focusedTarget===target.id;
      const done=target.known&&target.missing===0;
      const title=displayName(target.id);
      return <article key={target.id} className={'farmRoutesGoal'+(target.paused?' paused':'')+(isFocused?' selected':'')+(done?' is-done':'')}>
       <div className="farmRoutesGoalTop">
        <button type="button" className="farmRoutesGoalBtn" onClick={()=>setFocusedTarget(curr=>curr===target.id?'':target.id)} title={L('点击筛选此目标的刷取点','Filter routes for this target')}>
         <span className="farmRoutesGoalThumb">{artFor(target.id)}</span>
         <span className="farmRoutesGoalMeta">
          <strong>{title}</strong>
          <small>{target.paused?L('已暂停','Paused'):!target.known?L('库存待核实','Inventory unverified'):done?L('已达成','Target reached'):`${L('还差','Need')} ${target.missing.toLocaleString()}`}</small>
         </span>
        </button>
        <span className={'farmRoutesQtyPill '+(target.known?(done?'is-done':'is-missing'):'')}>
         {target.known?`${target.owned?.toLocaleString()}/${target.quantity.toLocaleString()}`:`—/${target.quantity.toLocaleString()}`}
        </span>
       </div>
       {(target.fromFavorites||target.fromUnowned||isManual)&&(
        <div className="farmRoutesGoalControls">
         {target.fromFavorites&&<span className="farmRouteTag is-fav"><img src="/reference/ui/star2.png" alt=""/>{L('收藏','Favorite')}</span>}
         {target.fromUnowned&&<span className="farmRouteTag">{L('未拥有','Unowned')}</span>}
         {isManual&&(
          <div className="farmRoutesGoalEdit">
           <label className="farmRoutesQtyInput">
            <span>{L('目标','Qty')}</span>
            <input type="number" min="1" max="1000000000" value={target.quantity} onChange={e=>updateGoalQuantity(target.id,e.target.value)}/>
           </label>
           <button type="button" className="farmRoutesMiniBtn" onClick={()=>togglePauseGoal(target.id)}>{target.paused?L('恢复','Resume'):L('暂停','Pause')}</button>
           <button type="button" className="farmRoutesMiniIconBtn" aria-label={L('移除目标','Remove target')} onClick={()=>removeManualGoal(target.id)}>
            <img src="/reference/ui/close.png" alt=""/>
           </button>
          </div>
         )}
        </div>
       )}
      </article>;
     })}
    </div>
   </aside>

   <div className="farmRoutesMain">
    <section className="farmRoutesStops">
     <div className="farmRoutesStopsHead">
      <div className="farmRoutesStopsTitle">
       <img src="/reference/ui/galaxy.png" alt="" className="farmRoutesSectionImg"/>
       <strong>{L('我的路线站点','Your stops')}</strong>
       <span className="farmRoutesCountBadge">{stops.length} / 12</span>
       {stops.length>0&&<small>{L(`共覆盖 ${stopsCoverage} 个目标`,`Covers ${stopsCoverage} targets`)}</small>}
      </div>
      <div className="farmRoutesActions">
       <button type="button" className="farmRoutesBtn primary" disabled={!plan.routes.length} onClick={applySuggestedStops}>
        <img src="/reference/ui/star2.png" alt="" className="farmRoutesIcon"/>
        <span>{L('智能推荐路线','Suggest stops')}</span>
       </button>
       {stops.length>0&&<button type="button" className="farmRoutesGhostBtn" onClick={()=>setStops([])}>{L('清空路线','Clear')}</button>}
      </div>
     </div>
     {!savedStops.length?(
      <p className="farmRoutesStopsEmpty">{L('点击下方节点卡片的「加入路线」，或点右上角「智能推荐路线」自动计算最少站点组合。','Save drop nodes below or click Suggest stops for minimal set cover.')}</p>
     ):(
      <div className="farmRoutesStopList">
       {savedStops.map((stop,index)=><div key={stop.key} className="farmRoutesStopChip">
        <span className="farmRoutesStopOrder">{String(index+1).padStart(2,'0')}</span>
        {stop.route&&<img src={sourceKindIcon(stop.route.sourceKind)} alt="" className="farmRoutesStopIcon"/>}
        <span className="farmRoutesStopName">
         {stop.route?locationName(stop.route.location):stop.key.split('|')[1]||stop.key}
         {stop.route?.rotation?` · ${L('轮次','Rot')} ${stop.route.rotation}`:''}
        </span>
        {stop.route&&<span className="farmRoutesStopCount">{stop.route.targetCount}</span>}
        <div className="farmRoutesStopOps">
         <button type="button" disabled={index===0} aria-label={L('上移','Move earlier')} onClick={()=>moveStop(stop.key,-1)}>▲</button>
         <button type="button" disabled={index===savedStops.length-1} aria-label={L('下移','Move later')} onClick={()=>moveStop(stop.key,1)}>▼</button>
         <button type="button" aria-label={L('移除站点','Remove stop')} onClick={()=>setStops(prev=>prev.filter(k=>k!==stop.key))}>
          <img src="/reference/ui/close.png" alt=""/>
         </button>
        </div>
       </div>)}
      </div>
     )}
    </section>

    <div className="farmRoutesToolbar">
     <SearchInput className="farmRoutesSearch" value={search} onChange={setSearch} placeholder={L('搜索节点、星球或目标物品','Search nodes, planets, or target items')} ariaLabel={L('搜索刷取路线','Search farm routes')} clearLabel={L('清空搜索','Clear search')}/>
     <ThemeSelect
      label={L('来源筛选','Source filter')}
      value={sourceKind}
      onChange={value=>setSourceKind(value as ''|FarmSourceKind)}
      options={[
       ['',L('全部来源','All sources')],
       ['activity',L('任务与活动','Missions & activities')],
       ['relic',L('遗物','Relics')],
       ['region',L('星球资源区','Resource regions')],
       ['other',L('敌人与商人','Enemies & vendors')],
      ]}
     />
     <ThemeSelect
      label={L('路线排序','Route ordering')}
      value={ordering}
      onChange={value=>setOrdering(value as FarmRoutesOrdering)}
      options={[
       ['overlap',L('重叠目标最多','Most overlapping targets')],
       ['chance',L('综合掉率最高','Highest drop chance')],
       ['name',L('节点名称','Location name')],
      ]}
     />
     <span className="farmRoutesToolbarCount">
      {loadingExtra?L('加载掉落表中…','Loading drops…'):`${visibleRoutes.length} ${L('个节点','nodes')}`}
     </span>
    </div>

    {focusedTarget&&(
     <div className="farmRoutesFilterBar">
      <span>{L('仅显示目标：','Filtered for: ')}<strong>{displayName(focusedTarget)}</strong></span>
      <button type="button" className="farmRoutesGhostBtn" onClick={()=>setFocusedTarget('')}>{L('显示全部目标','Show all targets')}</button>
     </div>
    )}

    {plan.uncoveredTargetIds.length>0&&(
     <details className="farmRoutesUncovered">
      <summary>
       <img src="/reference/ui/warning.png" alt=""/>
       <span>{L(`${plan.uncoveredTargetIds.length} 个目标在当前掉落表中暂无记录`,`${plan.uncoveredTargetIds.length} targets have no drop table records`)}</span>
      </summary>
      <p>{plan.uncoveredTargetIds.map(displayName).join(en?', ':'、')}</p>
     </details>
    )}

    <div className="farmRoutesList">
     {visibleRoutes.slice(0,limit).map(route=>{
      const saved=stops.includes(route.key);
      return <article key={route.key} className={'farmRouteCard'+(saved?' is-saved':'')+(route.targetCount>=2?' is-overlap':'')}>
       <div className="farmRouteHead">
        <div className={'farmRouteOverlap'+(route.targetCount>=2?' is-high':'')}>
         <strong>{route.targetCount}</strong>
         <small>{L('目标',route.targetCount===1?'target':'targets')}</small>
        </div>
        <div className="farmRouteInfo">
         <strong>{locationName(route.location)}</strong>
         <div className="farmRouteMetaRow">
          <span className={'farmRouteSourceBadge is-'+route.sourceKind}>
           <img src={sourceKindIcon(route.sourceKind)} alt=""/>
           <span>{sourceKindLabel(route.sourceKind)}</span>
          </span>
          {route.rotation&&<span className="farmRouteRotBadge">{L('轮次','Rot')} {route.rotation}</span>}
          {route.combinedChance!==null&&(
           <span className="farmRouteChanceBadge">
            {L('任一命中','Any-target')} <b>{formatChance(route.combinedChance)}</b>
           </span>
          )}
         </div>
        </div>
        <button type="button" className={'farmRoutesBtn'+(saved?' is-added':' primary')} onClick={()=>toggleStop(route)}>
         <img src={saved?'/reference/ui/tick.png':'/reference/ui/plus.png'} alt="" className="farmRoutesIcon"/>
         <span>{saved?L('已加入路线','Saved'):L('加入路线','Save stop')}</span>
        </button>
       </div>

       <div className="farmRouteRewards">
        {route.rewards.map(reward=><div key={reward.itemId} className="farmRouteReward">
         <div className="farmRouteRewardTop">
          <div className="farmRouteRewardId">
           <span className="farmRouteRewardThumb">{artFor(reward.itemId)}</span>
           <strong title={displayName(reward.itemId)}>{displayName(reward.itemId)}</strong>
          </div>
          <span className="farmRouteNeedBadge">{L('缺','Need')} {reward.missing.toLocaleString()}</span>
         </div>
         <div className="farmRouteRates">
          {reward.rates.slice(0,3).map((rate,idx)=><div key={idx} className="farmRouteRate">
           <span>{rate.relicName?`${L('经由','Via')} ${rate.relicName} · `:''}{rate.amount>1?`×${rate.amount.toLocaleString()} · `:''}<b>{formatChance(rate.chance)}</b></span>
           <span className="farmRouteLoops">{rate.expectedLoops!==null?`~${rate.expectedLoops.toLocaleString()} ${L('次',rate.expectedLoops===1?'loop':'loops')}${rate.relicName?L('/遗物','/relic'):''}`:'—'}</span>
          </div>)}
         </div>
        </div>)}
       </div>
      </article>;
     })}
     {!visibleRoutes.length&&(
      <div className="farmRoutesEmptyMain">
       <img src="/reference/ui/galaxy.png" alt=""/>
       <strong>{!plan.targets.length?L('请先添加刷取目标','Add farm targets first'):L('没有符合当前筛选条件的刷取节点','No drop nodes match your filters')}</strong>
       <p>{!plan.targets.length?L('添加任意目标或在左侧开启「包含收藏物品与制造缺口」即可自动计算重叠节点。','Add targets or enable favorites on the left to compute optimal drop nodes.'):L('尝试清空搜索词或切换来源筛选。','Try clearing search or changing the source filter.')}</p>
      </div>
     )}
     {visibleRoutes.length>limit&&<button type="button" className="modPlanMore" onClick={()=>setLimit(n=>n+40)}>{L('显示更多节点','Show more nodes')}</button>}
    </div>
   </div>
  </div>

  {typeof document!=='undefined'&&createPortal(
   <AnimatePresence>
    {pickerOpen&&(
     <m.div
      key="farm-routes-picker-modal"
      className="farmPickerShade"
      onMouseDown={e=>{if(e.target===e.currentTarget)setPickerOpen(false);}}
      {...modalBackdropProps(motion)}
     >
      <m.section
       ref={pickerDialogRef}
       tabIndex={-1}
       className="farmPickerDialog"
       role="dialog"
       aria-modal="true"
       aria-label={L('添加刷取目标','Add farm target')}
       {...modalPanelProps(motion)}
      >
       <header className="farmPickerHeader">
        <div className="farmPickerTitle">
         <span className="farmPickerTitleIcon" aria-hidden="true"><img src="/reference/ui/galaxy.png" alt=""/></span>
         <div>
          <h3>{L('添加刷取目标','Add farm target')}</h3>
          <small>{L('选择要聚合规划掉落节点的 MOD、资源或部件','Select a MOD, resource, or part to aggregate drop nodes')}</small>
         </div>
        </div>
        <button type="button" className="farmPickerClose" aria-label={L('关闭','Close')} onClick={()=>setPickerOpen(false)}>
         <img src="/reference/ui/close.png" alt=""/>
        </button>
       </header>
       <div className="farmPickerBody">
        <SearchInput autoFocus className="farmPickerSearch" value={pickerSearch} onChange={setPickerSearch} placeholder={L('搜索 MOD、资源、部件或战甲名称','Search mods, resources, parts, or items')} ariaLabel={L('搜索目标物品','Search target items')} clearLabel={L('清空搜索','Clear search')}/>
        <div className="farmRoutesPickerList">
         {pickerRows.map(item=><button key={item.id} type="button" className="farmRoutesPickerRow" onClick={()=>addManualGoal(item.id)}>
          <span className="farmRouteRewardId">
           <span className="farmRoutesPickerThumb">{artFor(item.id)}</span>
           <span className="farmRoutesPickerMeta">
            <strong>{displayName(item.id)}</strong>
            <span className="farmRouteTag">{categoryLabel(item.category,en)}</span>
           </span>
          </span>
          <span className="farmRoutesPickerSources">{item.drops.length} {L('个来源','sources')}</span>
         </button>)}
         {!pickerRows.length&&<p className="farmPickerEmpty">{L('没有匹配的可刷取条目','No matching farmable items')}</p>}
        </div>
       </div>
       <footer className="farmPickerFooter">
        <button type="button" className="farmRoutesGhostBtn" onClick={()=>setPickerOpen(false)}>{L('关闭','Close')}</button>
       </footer>
      </m.section>
     </m.div>
    )}
   </AnimatePresence>,
   document.body,
  )}
 </section>;
}
