import {useEffect,useMemo,useState} from 'react';
import Artwork from './Artwork';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {itemName} from './itemNames';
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
 useEscapeHandler(pickerOpen,()=>{setPickerOpen(false);});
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
    const res=await fetch(url);
    if(!res.ok)return null;
    return (await res.json()) as T;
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

 const displayName=(id:string)=>itemName(allItems.get(id),en)||farmCatalog.find(c=>c.id===id)?.name||id.split('/').at(-1)||id;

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
   .filter(item=>item.drops.length>0&&!manualGoalIds.has(item.id)&&(!q||searchText(q,item.name,item.zh??'',item.category)))
   .slice(0,60);
 },[farmCatalog,manualGoalIds,pickerSearch]);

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

 return <section className="modPlannerWorkspace farmRoutesWorkspace">
  <style>{`
   .farmRoutesHeader{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
   .farmRoutesActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
   .farmRoutesBtn{background:var(--color-bg-1);border:1px solid var(--ui-line-strong);color:var(--color-text);border-radius:7px;padding:6px 12px;font-size:12px;cursor:pointer}
   .farmRoutesBtn:hover:not(:disabled){background:var(--color-card-hover)}
   .farmRoutesBtn.primary{background:var(--color-card-active);border-color:var(--color-tab-lighter)}
   .farmRoutesBtn:disabled{opacity:.45;cursor:default}
   .farmRoutesGrid{display:grid;grid-template-columns:300px minmax(0,1fr);gap:14px;min-height:0;flex:1}
   .farmRoutesPanel{border:1px solid var(--ui-line);border-radius:10px;background:var(--color-bg-1);min-height:0;display:flex;flex-direction:column;overflow:hidden}
   .farmRoutesPanelHead{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;border-bottom:1px solid var(--ui-line)}
   .farmRoutesPanelHead h3{margin:0;font-size:15px;font-weight:500}
   .farmRoutesPanelHead small{color:var(--color-navigation-hover);font-size:11px}
   .farmRoutesToggles{display:flex;flex-direction:column;gap:6px;padding:10px 14px;border-bottom:1px solid var(--ui-line);font-size:12px}
   .farmRoutesToggles label{display:flex;align-items:center;gap:8px;cursor:pointer}
   .farmRoutesGoalList{overflow:auto;min-height:0;flex:1;padding:10px;display:flex;flex-direction:column;gap:8px}
   .farmRoutesGoal{background:var(--color-card);border:1px solid var(--ui-line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:6px}
   .farmRoutesGoal.selected{border-color:var(--color-tab-lighter);background:var(--color-card-active)}
   .farmRoutesGoal.paused{opacity:.6}
   .farmRoutesGoalTop{display:flex;align-items:center;gap:8px;min-width:0}
   .farmRoutesGoalBtn{flex:1;min-width:0;display:flex;align-items:center;gap:8px;background:none;border:0;color:inherit;padding:0;text-align:left;cursor:pointer}
   .farmRoutesGoalBtn img{width:32px;height:32px;object-fit:contain;flex:none}
   .farmRoutesGoalBtn span{display:flex;flex-direction:column;min-width:0}
   .farmRoutesGoalBtn strong{font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
   .farmRoutesGoalBtn small{font-size:11px;color:var(--color-navigation-hover)}
   .farmRoutesGoalControls{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px}
   .farmRoutesGoalControls input{width:70px;padding:3px 6px;border-radius:5px;border:1px solid var(--ui-line);background:var(--color-bg-1);color:var(--color-text);font-size:12px}
   .farmRoutesMain{display:flex;flex-direction:column;gap:10px;min-height:0;overflow:hidden}
   .farmRoutesStops{border:1px solid var(--ui-line);border-radius:10px;background:var(--color-bg-1);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
   .farmRoutesStopList{display:flex;flex-wrap:wrap;gap:8px;max-height:140px;overflow:auto}
   .farmRoutesStopChip{display:flex;align-items:center;gap:6px;padding:6px 8px;border:1px solid var(--ui-line);border-radius:7px;background:var(--color-card);font-size:12px}
   .farmRoutesStopChip b{color:var(--color-tab-lighter);font-variant-numeric:tabular-nums}
   .farmRoutesStopChip button{background:none;border:0;color:var(--color-navigation-hover);cursor:pointer;padding:0 3px;font-size:12px}
   .farmRoutesStopChip button:hover:not(:disabled){color:var(--color-text)}
   .farmRoutesList{overflow:auto;min-height:0;flex:1;display:flex;flex-direction:column;gap:10px;padding-right:4px}
   .farmRouteCard{border:1px solid var(--ui-line);border-radius:10px;background:var(--color-card);padding:12px;display:flex;flex-direction:column;gap:10px}
   .farmRouteHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
   .farmRouteOverlap{display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:54px;padding:5px 8px;border-radius:8px;background:var(--color-card-active);border:1px solid var(--color-tab-lighter);font-weight:600;font-size:15px}
   .farmRouteOverlap small{font-size:10px;font-weight:400;color:var(--color-navigation-hover)}
   .farmRouteInfo{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
   .farmRouteInfo strong{font-size:14px;font-weight:500;overflow-wrap:anywhere}
   .farmRouteInfo small{font-size:11px;color:var(--color-navigation-hover)}
   .farmRouteRewards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
   .farmRouteReward{border:1px solid var(--ui-line);border-radius:8px;background:var(--color-bg-1);padding:8px;display:flex;flex-direction:column;gap:5px;font-size:12px}
   .farmRouteRewardTop{display:flex;align-items:center;justify-content:space-between;gap:6px}
   .farmRouteRewardId{display:flex;align-items:center;gap:6px;min-width:0}
   .farmRouteRewardId img{width:24px;height:24px;object-fit:contain;flex:none}
   .farmRouteRewardId strong{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
   .farmRouteRate{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--color-navigation-hover)}
   .farmRouteTag{display:inline-block;padding:1px 6px;border-radius:4px;border:1px solid var(--ui-line);background:var(--color-bg-2);font-size:10px;color:var(--color-navigation-hover)}
   .farmRoutesPickerList{display:flex;flex-direction:column;gap:6px;max-height:55vh;overflow:auto;margin-top:10px}
   .farmRoutesPickerRow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--ui-line);border-radius:7px;background:var(--color-card);color:var(--color-text);cursor:pointer;text-align:left}
   .farmRoutesPickerRow:hover{background:var(--color-card-hover);border-color:var(--color-tab-lighter)}
   .farmRoutesPickerRow img{width:28px;height:28px;object-fit:contain;flex:none}
   @container mod-planner (max-width:780px){.farmRoutesGrid{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}}
  `}</style>
  <div className="farmRoutesHeader">
   <div>
    <h2>{L('刷取路线','Farm Routes')}</h2>
    <small>{L('按掉落节点与轮次聚合多个目标，优先推荐高重叠度刷取点','Aggregate multiple goals by drop node & rotation, prioritizing high-overlap nodes')}</small>
   </div>
   <div className="farmRoutesActions">
    <button type="button" className="farmRoutesBtn primary" onClick={()=>setPickerOpen(true)}>+ {L('添加目标','Add target')}</button>
   </div>
  </div>
  {storageError&&<p role="alert">{L('路线偏好无法保存到本地存储','Farm route preferences could not be saved')}</p>}
  {loadWarning&&<p role="status">{loadWarning}</p>}
  {notice&&<p role="status">{notice} <button type="button" className="farmRoutesBtn" onClick={()=>setNotice('')}>{L('关闭','Dismiss')}</button></p>}
  {!plan.inventoryKnown&&<p role="status">{L('等待库存同步，当前按目标总量规划','Waiting for inventory sync; planning by target quantities')}</p>}
  <div className="farmRoutesGrid">
   <aside className="farmRoutesPanel">
    <div className="farmRoutesPanelHead">
     <div><h3>{L('刷取目标','Targets')} · {plan.targets.length}</h3><small>{plan.activeTargetIds.length} {L('项仍需刷取','active')}</small></div>
     {plan.targets.some(t=>!t.paused&&t.known&&t.missing===0&&manualGoalIds.has(t.id))&&<button type="button" className="farmRoutesBtn" onClick={removeCompleted}>{L('清除已完成','Clear done')}</button>}
    </div>
    <div className="farmRoutesToggles">
     <label><input type="checkbox" checked={includeFavorites} onChange={e=>setIncludeFavorites(e.target.checked)}/>{L('包含收藏物品与制造缺口','Include favorites & crafting shortages')}</label>
     <label><input type="checkbox" checked={includeUnownedMods} onChange={e=>setIncludeUnownedMods(e.target.checked)}/>{L('包含未拥有 MOD','Include unowned MODs')}</label>
    </div>
    <div className="farmRoutesGoalList">
     {!plan.targets.length&&<p>{L('添加 MOD、资源或物品目标，或勾选上方自动包含收藏。','Add mods, resources, or items, or enable favorites above.')}</p>}
     {plan.targets.map(target=>{
      const isManual=manualGoalIds.has(target.id);
      return <article key={target.id} className={'farmRoutesGoal'+(target.paused?' paused':'')+(focusedTarget===target.id?' selected':'')}>
       <div className="farmRoutesGoalTop">
        <button type="button" className="farmRoutesGoalBtn" onClick={()=>setFocusedTarget(curr=>curr===target.id?'':target.id)} title={L('仅显示此目标的刷取点','Filter routes for this target')}>
         {artFor(target.id)}
         <span>
          <strong>{displayName(target.id)}</strong>
          <small>{target.paused?L('已暂停','Paused'):!target.known?L('库存待核实','Inventory unverified'):target.missing===0?L('已达成','Target reached'):`${L('还差','Missing')} ${target.missing.toLocaleString()}`}</small>
         </span>
        </button>
        <span className={'modPlanOwnership '+(target.known?(target.missing===0?'owned':'missing'):'')}>{target.known?`${target.owned?.toLocaleString()}/${target.quantity.toLocaleString()}`:`—/${target.quantity.toLocaleString()}`}</span>
       </div>
       <div className="farmRoutesGoalControls">
        {target.fromFavorites&&<span className="farmRouteTag">{L('收藏','Favorite')}</span>}
        {target.fromUnowned&&<span className="farmRouteTag">{L('未拥有','Unowned')}</span>}
        {isManual&&<>
         <label>{L('总量','Total')} <input type="number" min="1" max="1000000000" value={target.quantity} onChange={e=>updateGoalQuantity(target.id,e.target.value)}/></label>
         <button type="button" className="farmRoutesBtn" onClick={()=>togglePauseGoal(target.id)}>{target.paused?L('恢复','Resume'):L('暂停','Pause')}</button>
         <button type="button" className="farmRoutesBtn" aria-label={L('移除目标','Remove target')} onClick={()=>removeManualGoal(target.id)}>×</button>
        </>}
       </div>
      </article>;
     })}
    </div>
   </aside>

   <div className="farmRoutesMain">
    <section className="farmRoutesStops">
     <div className="farmRoutesHeader">
      <div><strong>{L('我的路线站点','Your stops')}</strong> <span className="farmRouteTag">{stops.length} / 12</span> {stops.length>0&&<small> · {L(`覆盖 ${stopsCoverage} 个目标`,`Covers ${stopsCoverage} targets`)}</small>}</div>
      <div className="farmRoutesActions">
       <button type="button" className="farmRoutesBtn primary" disabled={!plan.routes.length} onClick={applySuggestedStops}>{L('智能推荐路线','Suggest stops')}</button>
       {stops.length>0&&<button type="button" className="farmRoutesBtn" onClick={()=>setStops([])}>{L('清空路线','Clear')}</button>}
      </div>
     </div>
     {!savedStops.length?<small>{L('从下方保存掉落节点，或点击「智能推荐路线」自动计算最少站点组合。','Save nodes below or click Suggest stops for minimal set cover.')}</small>:<div className="farmRoutesStopList">
      {savedStops.map((stop,index)=><div key={stop.key} className="farmRoutesStopChip">
       <b>{String(index+1).padStart(2,'0')}</b>
       <span>{stop.route?locationName(stop.route.location):stop.key.split('|')[1]||stop.key}{stop.route?.rotation?` · ${L('轮次','Rot')} ${stop.route.rotation}`:''}{stop.route?` (${stop.route.targetCount})`:''}</span>
       <button type="button" disabled={index===0} aria-label={L('上移','Move earlier')} onClick={()=>moveStop(stop.key,-1)}>↑</button>
       <button type="button" disabled={index===savedStops.length-1} aria-label={L('下移','Move later')} onClick={()=>moveStop(stop.key,1)}>↓</button>
       <button type="button" aria-label={L('移除站点','Remove stop')} onClick={()=>setStops(prev=>prev.filter(k=>k!==stop.key))}>×</button>
      </div>)}
     </div>}
    </section>

    <div className="modPlanTools">
     <SearchInput value={search} onChange={setSearch} placeholder={L('搜索节点、星球或目标物品','Search nodes, planets, or target items')} ariaLabel={L('搜索刷取路线','Search farm routes')} clearLabel={L('清空搜索','Clear search')}/>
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
    </div>

    {focusedTarget&&<div className="farmRoutesHeader"><small>{L('当前仅显示目标：','Filtered for target: ')}<strong>{displayName(focusedTarget)}</strong></small><button type="button" className="farmRoutesBtn" onClick={()=>setFocusedTarget('')}>{L('显示全部目标','Show all targets')}</button></div>}
    {plan.uncoveredTargetIds.length>0&&<details><summary>{L(`${plan.uncoveredTargetIds.length} 个目标在当前掉落表中暂无记录`,`${plan.uncoveredTargetIds.length} targets have no drop table records`)}</summary><small>{plan.uncoveredTargetIds.map(displayName).join(en?', ':'、')}</small></details>}
    <small>{loadingExtra?L('正在加载完整掉落表…','Loading full drop tables…'):`${visibleRoutes.length} ${L('个可选刷取节点','matching drop nodes')}`}</small>

    <div className="farmRoutesList">
     {visibleRoutes.slice(0,limit).map(route=>{
      const saved=stops.includes(route.key);
      return <article key={route.key} className="farmRouteCard">
       <div className="farmRouteHead">
        <span className="farmRouteOverlap">{route.targetCount}<small>{L('目标',route.targetCount===1?'target':'targets')}</small></span>
        <div className="farmRouteInfo">
         <strong>{locationName(route.location)}</strong>
         <small>{route.rotation?`${L('轮次','Rotation')} ${route.rotation} · `:''}{sourceKindLabel(route.sourceKind)}{route.combinedChance!==null?` · ${L('单次命中任一目标','Any-target chance')} ${formatChance(route.combinedChance)}`:''}</small>
        </div>
        <button type="button" className={'farmRoutesBtn'+(saved?' primary':'')} onClick={()=>toggleStop(route)}>{saved?L('✓ 已加入路线','✓ Saved'):L('+ 加入路线','+ Save stop')}</button>
       </div>
       <div className="farmRouteRewards">
        {route.rewards.map(reward=><div key={reward.itemId} className="farmRouteReward">
         <div className="farmRouteRewardTop">
          <div className="farmRouteRewardId">{artFor(reward.itemId)}<strong title={displayName(reward.itemId)}>{displayName(reward.itemId)}</strong></div>
          <small>{L('缺','Need')} {reward.missing.toLocaleString()}</small>
         </div>
         {reward.rates.slice(0,3).map((rate,idx)=><div key={idx} className="farmRouteRate">
          <span>{rate.relicName?`${L('经由','Via')} ${rate.relicName} · `:''}{rate.amount>1?`×${rate.amount.toLocaleString()} · `:''}{formatChance(rate.chance)}</span>
          <span>{rate.expectedLoops!==null?`~${rate.expectedLoops.toLocaleString()} ${L('次',rate.expectedLoops===1?'loop':'loops')}${rate.relicName?L('/遗物','/relic'):''}`:'—'}</span>
         </div>)}
        </div>)}
       </div>
      </article>;
     })}
     {!visibleRoutes.length&&<p>{!plan.targets.length?L('请先添加刷取目标或启用「包含收藏物品」','Add targets or enable favorites to calculate farm routes.'):L('没有符合当前筛选条件的刷取节点','No drop nodes match the current filters.')}</p>}
     {visibleRoutes.length>limit&&<button type="button" className="modPlanMore" onClick={()=>setLimit(n=>n+40)}>{L('显示更多节点','Show more nodes')}</button>}
    </div>
   </div>
  </div>

  {pickerOpen&&<div className="modPlanShade" onMouseDown={e=>{if(e.target===e.currentTarget)setPickerOpen(false);}}>
   <section className="modPlanDetails" role="dialog" aria-modal="true" aria-label={L('添加刷取目标','Add farm target')}>
    <header><h3>{L('添加刷取目标','Add farm target')}</h3><button type="button" onClick={()=>setPickerOpen(false)}>×</button></header>
    <div>
     <SearchInput autoFocus value={pickerSearch} onChange={setPickerSearch} placeholder={L('搜索 MOD、资源或物品名称','Search mods, resources, or items')} ariaLabel={L('搜索目标物品','Search target items')} clearLabel={L('清空搜索','Clear search')}/>
     <div className="farmRoutesPickerList">
      {pickerRows.map(item=><button key={item.id} type="button" className="farmRoutesPickerRow" onClick={()=>addManualGoal(item.id)}>
       <span className="farmRouteRewardId">{artFor(item.id)}<span><strong>{displayName(item.id)}</strong> <small className="farmRouteTag">{item.category}</small></span></span>
       <small>{item.drops.length} {L('个来源','sources')}</small>
      </button>)}
      {!pickerRows.length&&<p>{L('没有匹配的可刷取条目','No matching farmable items')}</p>}
     </div>
    </div>
    <footer><button type="button" onClick={()=>setPickerOpen(false)}>{L('关闭','Close')}</button></footer>
   </section>
  </div>}
 </section>;
}
