import {loadMarketPrices,useMarketPrices} from './useMarketPrices';
import RelicPlannerFilterPanel from './RelicPlannerFilterPanel';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {showErrorToast,showSuccessToast,showWarningToast} from './appToast';
import {relicFamilyCount,matchesRelicTenCopies,plannerRefinementRows,plannerOverlayKey,plannerOverlayEvent,type PlannerOverlayFilters} from './relicPlannerFilters';
import {useAccounts} from './AccountProvider';
import {accountStorageKey} from './accountScopeModel';
import {emit} from '@tauri-apps/api/event';
import './inventoryFamilyParity.css';
import {useAppPreferences} from './useAppPreferences';
import {voidTraceId} from './relicRecommendationsModel';
import {mergeRelicAliases,relicOwned} from './relicAliases';
import {groupedValue,compareRelicValues,refinementGain} from './relicSorting';
import {relicDucatValues} from './relicOverviewModel';
import {useTranslation} from 'react-i18next';
import {craftingNames,exactItemName} from './itemNames';
import {knownItemArtwork} from './artworkModel';
import {useRelicFavorites} from './useRelicFavorites';
import {isRelicFavorite,isRewardFavorite} from './relicFavorites';
import RelicOverview,{refinementLabel} from './RelicOverview';
import {relicEraLabel} from './relicLabels';
import {localizeRelicBase} from './dropLocation';
import {builtComponentIdsByReward,rewardOwnedCount} from './ownedRelicRewards';
import {rewardQuote,cachedRewardQuote} from './priceService';
import {loadRelicQuotes} from './relicQuotes';
import {relicImage} from './relicImage';
import {useEffect,useMemo,useRef,useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {AnimatePresence,m} from 'motion/react';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {MotionNumber,popoverMotionProps,TabPill,useMotion} from './MotionProvider';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {owned,matchesRelic,matchesRelicReward,groupRelics,relicResultWindow,relicOwnershipMatches,type Relic,type Inventory} from './relicModel';
import {computeCardGridColumns} from './cardGridLayoutModel';
import './relic.css';
import {allRewardState,isFormaReward,accepts,missingReward} from './relicPlannerState';
import type {Sources,MasteryItem} from './masteryModel';
import {rewardParentState} from './relicExtrasModel';
import RelicExtras from './RelicExtras';
import {expectedBest,lowestSell} from './relicExtrasModel';
import {publishLiveUiSelection} from './useDesktopEnvironmentPrefs';
const relicQA=import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='workshop';
const RELIC_FILTERS_KEY='tennoledger.relicPlanner.filters.v1';
type SavedRelicFilters={era?:string;level?:string;stock?:string;vault?:string;players?:number;sort?:string;descending?:boolean;rewardFilter?:string;parentFilter?:string;favoriteMode?:string;tenCopies?:string};
function readSavedRelicFilters():SavedRelicFilters{
 try{
  const raw=localStorage.getItem(RELIC_FILTERS_KEY);
  if(!raw)return {};
  const p:unknown=JSON.parse(raw);
  return p&&typeof p==='object'&&!Array.isArray(p)?(p as SavedRelicFilters):{};
 }catch{return {};}
}
export default function RelicPlanner(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en');
 const savedRelic=useMemo(readSavedRelicFilters,[]);
 const motion = useMotion(); const {reduced} = motion;
 const gridRef=useRef<HTMLDivElement|null>(null);
 const [scrolled,setScrolled]=useState(false);
 const sharedPrices=useMarketPrices();
 const [preferences]=useAppPreferences();
 const [showAllResults,setShowAllResults]=useState(false);
 const [filtersOpen,setFiltersOpen]=useState(false);
 const filterTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const cancelFilterClose=()=>{if(filterTimer.current!==null){clearTimeout(filterTimer.current);filterTimer.current=null;}};
 const openFilters=()=>{cancelFilterClose();setFiltersOpen(true);};
 const closeFilters=()=>{cancelFilterClose();setFiltersOpen(false);};
 const deferFilterClose=()=>{cancelFilterClose();filterTimer.current=setTimeout(()=>{setFiltersOpen(false);filterTimer.current=null;},200);};
 useEffect(()=>()=>{if(filterTimer.current!==null)clearTimeout(filterTimer.current);},[]);
 const L=(zh:string,english:string)=>en?english:zh;
 const [overview,setOverview]=useState<Relic|null>(null);
 const [catalog,setCatalog]=useState<MasteryItem[]>([]),[sources,setSources]=useState<Sources|null>(null),[rewardFilter,setRewardFilter]=useState(savedRelic.rewardFilter||'all'),[parentFilter,setParentFilter]=useState(savedRelic.parentFilter||'all');
 useEffect(()=>{void Promise.all([fetch('/catalog.json').then(r=>r.json()),fetch('/mastery-sources.json').then(r=>r.json())]).then(([c,s])=>{setCatalog(c.items);setSources(s);}).catch(()=>{});},[]);
 const lookup=useMemo(()=>{const parents=new Map<string,MasteryItem[]>(),images=new Map(catalog.map(i=>[i.id,i.image]));for(const item of catalog){if(item.maxRank<=0)continue;for(const id of new Set([item.id,...(sources?.items[item.id]?.parts??[]).flatMap(p=>[p.itemId,p.ownedItemId].filter((x):x is string=>!!x))])){const group=parents.get(id)??[];group.push(item);parents.set(id,group);}}return {parents,images};},[catalog,sources]);
 const builtIds=useMemo(()=>builtComponentIdsByReward(sources),[sources]);
 const rewardNames=useMemo(()=>{const byId=new Map(catalog.map(i=>[i.id,i])),name=craftingNames(byId);return (id:string)=>exactItemName(id,false)??(byId.has(id)?name(id):'');},[catalog]);
 const rewardImage=(id:string)=>knownItemArtwork(id)||lookup.images.get(id)||lookup.parents.get(id)?.[0]?.image;
 const rewardFavorite=(id:string)=>isRewardFavorite(snapshot?.favorites??[],id,lookup.parents.get(id)??[]);
 const parentState=(id:string)=>rewardParentState(lookup.parents.get(id)??[],snapshot);
 const parentOwned=(id:string)=>{const state=parentState(id);return state==='unknown'?null:state!=='missing';};
 const [quotes,setQuotes]=useState<Record<string,number|null>>({}),[pricing,setPricing]=useState('');
 const {favorites,toggleFavorite,favoriteError}=useRelicFavorites();
 const {scope}=useAccounts();
 const [favoriteMode,setFavoriteMode]=useState(savedRelic.favoriteMode||'all'),[tenCopies,setTenCopies]=useState(savedRelic.tenCopies||'');
 const onlyFavorites=favoriteMode==='yes';
 const [items,setItems]=useState<Relic[]>([]),[snapshot,setSnapshot]=useState<Inventory|null>(null),[error,setError]=useState(''),[q,setQ]=useState(''),[era,setEra]=useState(savedRelic.era||''),[level,setLevel]=useState(savedRelic.level||''),[stock,setStock]=useState(savedRelic.stock||'owned'),[vault,setVault]=useState(savedRelic.vault||'all'),[minimum,setMinimum]=useState(1),[players,setPlayers]=useState(typeof savedRelic.players==='number'&&savedRelic.players>=1&&savedRelic.players<=4?savedRelic.players:1),[selected,setSelected]=useState<string|null>(null),[wanted,setWanted]=useState<Set<string>>(new Set()),[sort,setSort]=useState(savedRelic.sort||'plat'),[descending,setDescending]=useState(savedRelic.descending!==false);
 useEffect(()=>{
  try{localStorage.setItem(RELIC_FILTERS_KEY,JSON.stringify({era,level,stock,vault,players,sort,descending,rewardFilter,parentFilter,favoriteMode,tenCopies}));}catch{}
 },[era,level,stock,vault,players,sort,descending,rewardFilter,parentFilter,favoriteMode,tenCopies]);
 useEffect(()=>{
  if(!native)return;
  const restored:Record<string,number|null>={};
  for(const reward of new Map(items.flatMap(r=>r.rewards).map(r=>[r.id,r])).values()){
   if(!reward.marketSlug)continue;
   const quote=cachedRewardQuote(reward.marketSlug);
   if(quote)restored[reward.id]=quote.price;
  }
  setQuotes(old=>({...old,...restored}));
 },[items]);
 useEffect(()=>{let alive=true;fetch('/relic-catalog.json').then(r=>{if(!r.ok)throw new Error('遗物目录不可用');return r.json();}).then(d=>{if(alive)setItems(mergeRelicAliases(d.items));}).catch(e=>setError(String(e)));const reload=()=>{if(native)void invoke<Inventory|null>('load_collection').then(s=>{if(alive)setSnapshot(s);}).catch(e=>setError(String(e)));};if(relicQA&&!native)void fetch('/qa/workshop-snapshot.json').then(r=>{if(!r.ok)throw Error('QA snapshot unavailable');return r.json();}).then(s=>{if(alive)setSnapshot(s);}).catch(e=>{if(alive)setError(String(e));});reload();const off=native?listen('collection-updated',reload):null;return()=>{alive=false;void off?.then(f=>f());};},[]);
 useEffect(()=>{if(gridRef.current)gridRef.current.scrollTop=0;setScrolled(false);setShowAllResults(false);},[q,era,level,stock,vault,minimum,sort,descending,rewardFilter,parentFilter,onlyFavorites,players,favoriteMode,tenCopies]);
 const relicById=useMemo(()=>new Map(items.map(r=>[r.id,r])),[items]);
 const count=(id:string)=>{const relic=relicById.get(id);return relic?relicOwned(snapshot,relic):rewardOwnedCount(snapshot,id,builtIds);};
 useEffect(()=>{if(!native||!items.length)return;let live=true;void loadMarketPrices().then(result=>{const prices=new Map(result.rows.map(row=>[row.slug,row.unitPrice]));if(live)setQuotes(old=>{const next={...old};for(const relic of items)for(const reward of relic.rewards){const price=reward.marketSlug?prices.get(reward.marketSlug):null;if(typeof price==='number'&&Number.isFinite(price)&&price>0)next[reward.id]=price;}return next;});}).catch(e=>{if(live)setPriceNotice(String(e));});return()=>{live=false;};},[items,scope,sharedPrices.snapshot]);
 const allVariants=useMemo(()=>new Map(groupRelics(items).map(g=>[g.base,g.variants])),[items]);
 const rows=items.filter(r=>(rewardFilter==='all'||accepts(allRewardState(r.rewards,id=>{const n=rewardOwnedCount(snapshot,id,builtIds);return n===null?null:n>0;}),rewardFilter))&&(parentFilter==='all'||accepts(allRewardState(r.rewards,parentOwned),parentFilter))&&((favoriteMode!=='yes'&&favoriteMode!=='no')||(isRelicFavorite(favorites,r,items)||r.rewards.some(reward=>rewardFavorite(reward.id)))===(favoriteMode==='yes'))&&matchesRelicTenCopies(relicFamilyCount((level?[r]:(allVariants.get(r.base)??[])),snapshot),tenCopies)&&(!era||r.era===era)&&(!level||r.refinement===level)&&matchesRelic(r,q,rewardNames)&&(vault==='all'||r.vaulted===(vault==='yes'))&&(stock!=='owned'||(count(r.id)??0)>0)&&relicOwnershipMatches((level?[r]:(allVariants.get(r.base)??[])).map(v=>count(v.id)),stock,minimum)).sort((a,b)=>sort==='stock'?(count(b.id)??-1)-(count(a.id)??-1)||a.name.localeCompare(b.name):a.name.localeCompare(b.name));
 const value=(r:Relic)=>expectedBest(r,sort==='ducats'||sort==='efficiency'?relicDucatValues(r):quotes,players);
 const score=(g:{base:string;variants:Relic[]})=>{if(sort==='stock'){const n=g.variants.map(r=>count(r.id));return n.some(x=>x===null)?null:n.reduce<number>((a,b)=>a+(b??0),0);}if(sort==='missing'){const n=g.variants[0].rewards.filter(r=>!isFormaReward(r.id)).map(r=>{const n=count(r.id),p=parentOwned(r.id);return missingReward(n,p);});return n.some(x=>x===null)?null:n.filter(x=>x===true).length;}if(sort==='efficiency'||sort==='platEfficiency'){return refinementGain(allVariants.get(g.base)??[],value);}return groupedValue(g.variants.map(value),descending);};
 const groups=groupRelics(rows).sort((a,b)=>{const byName=a.base.localeCompare(b.base,undefined,{numeric:true});if(favoriteMode==='order'){const fav=(g:typeof a)=>isRelicFavorite(favorites,g.variants[0],items)||g.variants[0].rewards.some(r=>rewardFavorite(r.id));const difference=Number(fav(b))-Number(fav(a));if(difference)return difference;}return sort==='name'?(descending?-byName:byName):compareRelicValues(score(a),score(b),descending)||byName;});
 const {items:visibleGroups,limited:resultsLimited}=relicResultWindow(groups,preferences.fullInventoryExperienceEnabled,showAllResults);
 const [relicCols,setRelicCols]=useState(2);
 useEffect(()=>{
  const node=gridRef.current;
  if(!node)return;
  const compute=()=>{
   const w=node.clientWidth||720;
   setRelicCols(computeCardGridColumns(w,'relic',12));
  };
  compute();
  const observer=new ResizeObserver(compute);
  observer.observe(node);
  return()=>observer.disconnect();
 },[]);
 const relicRowCount=Math.ceil(visibleGroups.length/Math.max(1,relicCols));
 const relicVirtualizer=useVirtualizer({
  count:relicRowCount,
  getScrollElement:()=>gridRef.current,
  estimateSize:()=>280,
  overscan:3,
  gap:12,
 });

 const priceRun=useRef(0),[priceNotice,setPriceNotice]=useState('');
 useEffect(()=>{priceRun.current++;setPricing('');return()=>{priceRun.current++;};},[q,era,level,stock,vault,minimum,sort,descending,rewardFilter,parentFilter,onlyFavorites,snapshot,favoriteMode,tenCopies]);
 async function refreshVisible(){
  const run=++priceRun.current,current=()=>priceRun.current===run;
  const rewards=[...new Map(visibleGroups.flatMap(g=>g.variants[0].rewards).map(r=>[r.id,r])).values()];
  setPriceNotice('');setPricing(`0/${rewards.length}`);
  try{
   const result=await loadRelicQuotes(rewards,slug=>rewardQuote(slug),current,(prices,done)=>{setQuotes(old=>({...old,...prices}));setPricing(`${done}/${rewards.length}`);});
   if(!result)return;
   const notices=[];
   if(result.errors.length)notices.push(L(`${result.errors.length} 项报价查询失败`,`${result.errors.length} quote requests failed`));
   if(result.stale)notices.push(L('部分使用缓存价格','Some cached prices used'));
   const summary=notices.join(' · ');
   setPriceNotice(result.stale?summary:'');
   if(result.errors.length)showErrorToast(summary);
   else if(result.stale)showWarningToast(summary);
   else showSuccessToast(L(`已刷新 ${rewards.length} 项遗物奖励行情`,`Refreshed ${rewards.length} relic reward quotes`));
  }catch(e){if(current()){showErrorToast(String(e));}}finally{if(current())setPricing('');}
 }

 const filterCount=[rewardFilter!=='all',parentFilter!=='all',favoriteMode!=='all',!!level,vault!=='all',!!tenCopies].filter(Boolean).length;const hasFilters=filterCount>0;
 function clearFilters(){setRewardFilter('all');setParentFilter('all');setFavoriteMode('all');setTenCopies('');setLevel('');setVault('all');setMinimum(1);}
 useEscapeHandler(filtersOpen,()=>setFiltersOpen(false));
 useEffect(()=>{if(!filtersOpen)return;const close=(event:PointerEvent)=>{if(!(event.target instanceof Element)||!event.target.closest('.relicFilterPopover'))setFiltersOpen(false);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[filtersOpen]);
 async function pushToOverlay(){try{const filters:PlannerOverlayFilters={era,refinement:level,vault,favorites:favoriteMode as PlannerOverlayFilters['favorites'],sort,descending,players,search:q.slice(0,500),rewardFilter,parentFilter,tenCopies};localStorage.setItem(accountStorageKey(plannerOverlayKey,scope),JSON.stringify(filters));if(native)await emit(plannerOverlayEvent,{scope,filters});else window.dispatchEvent(new CustomEvent(plannerOverlayEvent,{detail:{scope,filters}}));showSuccessToast(L('已应用到遗物推荐浮层，仅显示已拥有遗物','Filters applied to the relic recommendation overlay, owned relics only'));}catch(e){showErrorToast(String(e));}}
 const sortOptions=[
  ['name',L('名称排序','Name')],
  ['stock',L('库存排序','Quantity')],
  ['plat',L('白金收益','Platinum value')],
  ['ducats',L('杜卡德收益','Ducat value')],
  ['platEfficiency',L('最佳升级，白金','Best upgrade, platinum')],
  ['efficiency',L('最佳升级，杜卡德','Best upgrade, ducats')],
  ['missing',L('缺少且成品未拥有','Missing rewards and parents')],
 ] as const;
 const squadOptions=[1,2,3,4].map(n=>[String(n),`${n} ${L('名玩家',n===1?'player':'players')}`] as const);
 const active=items.find(r=>r.id===selected);const choose=(r:Relic,focusedReward?:Relic['rewards'][number])=>{setSelected(r.id);setWanted(new Set());setOverview(r);const relicLabel=localizeRelicBase(r.base,en),ownedQty=count(r.id),avgPlat=expectedBest(r,quotes,players),refText=refinementLabel(r.refinement,en),rewardList=r.rewards.map(rw=>en?rw.name:rewardNames(rw.id)||rw.name).slice(0,4).join(' / ');if(focusedReward){const rwTitle=en?focusedReward.name:rewardNames(focusedReward.id)||focusedReward.name,rwPlat=quotes[focusedReward.id];publishLiveUiSelection({surface:'relic',title:`${relicLabel} · ${rwTitle}`,subtitle:[refText,ownedQty!=null?`×${ownedQty}`:'',rwPlat!=null?`${rwPlat}p`:''].filter(Boolean).join(' · '),itemId:focusedReward.id,details:rewardList||undefined,updatedAtMs:Date.now()});}else{publishLiveUiSelection({surface:'relic',title:`${relicLabel} (${refText})`,subtitle:[r.vaulted===true?L('已入库','Vaulted'):r.vaulted===false?L('未入库','Unvaulted'):'',ownedQty!=null?`×${ownedQty}`:'',avgPlat!=null?`${avgPlat.toFixed(1)}p`:''].filter(Boolean).join(' · '),itemId:r.id,details:rewardList||undefined,updatedAtMs:Date.now()});}};
 const traceBalance=owned(snapshot,voidTraceId);
 const chipTransition=reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}:{duration:0.15,ease:MOTION_EASE.outExpo};
 const chipRows:[string,boolean,string,string,()=>void][]=[
  ['vault',vault!=='all',L('入库','Vaulted'),L(vault==='yes'?'已入库':'未入库',vault==='yes'?'Vaulted':'Unvaulted'),()=>setVault('all')],
  ['rewards',rewardFilter!=='all',L('奖励','Rewards'),L(rewardFilter==='yes'?'全部已拥有':'缺少奖励',rewardFilter==='yes'?'All owned':'Missing'),()=>setRewardFilter('all')],
  ['parents',parentFilter!=='all',L('成品','Items'),L(parentFilter==='yes'?'已拥有/精通':'缺少成品',parentFilter==='yes'?'Owned/mastered':'Missing'),()=>setParentFilter('all')],
  ['tenCopies',!!tenCopies,L('数量','Copies'),L(tenCopies==='yes'?'≥ 10':'< 10',tenCopies==='yes'?'10+':'< 10'),()=>setTenCopies('')],
  ['refinement',!!level,L('精炼','Refinement'),refinementLabel(level,en),()=>setLevel('')],
  ['favorite',favoriteMode!=='all',L('收藏','Favorite'),L(favoriteMode==='yes'?'仅收藏':favoriteMode==='no'?'排除收藏':'收藏优先',favoriteMode==='yes'?'Only':favoriteMode==='no'?'Excluded':'First'),()=>setFavoriteMode('all')]
 ];
 return <><section className="panel relicPlanner">{(error||favoriteError)&&<p role="alert">{error||favoriteError}</p>}
<div className="relicPlannerHeader motionScrollHeader" data-scrolled={scrolled?'true':'false'}>
<header className="relicPageHeading"><h1>{L('遗物规划','Relic Planner')}</h1><div className="relicTraceBalance" title={L('可用于精炼的虚空光体','Void traces available for refining relics')}><img src="/reference/ui/trace.webp" alt={L('虚空光体','Void traces')}/><strong>{traceBalance===null?'—':<MotionNumber value={traceBalance}/>}</strong></div></header><div className="relicToolbar">
 <div className="relicEraTabs" role="group" aria-label={L('纪元','Era')}>
 {['','Lith','Meso','Neo','Axi','Requiem','Vanguard'].map(x=>{const label=x?relicEraLabel(x,en):L('全部','All');const title=x?relicEraLabel(x,en):L('全部纪元','All eras');return <button key={x} className={'motionTabBtn'+(era===x?' active':'')} aria-pressed={era===x} aria-label={title} onClick={()=>setEra(x)} title={title}>{era===x&&<TabPill layoutId="relic-era-pill"/>}{x?<img src={relicImage(x)} alt=""/>:<img src="/reference/ui/infinity.png" alt=""/>}<span className="motionTabLabel">{label}</span></button>;})}
 </div>
 <div className="relicToolbarActions">
 <SearchInput className="relicSearch" ariaLabel={L('搜索遗物或奖励','Search relics or rewards')} clearLabel={L('清空遗物搜索','Clear relic search')} placeholder={L('搜索遗物 / 奖励','Search relics / rewards')} value={q} onChange={setQ}/>
 <div className="relicFilterPopover"><button type="button" className={'relicFilterToggle'+(hasFilters?' active':'')+(filtersOpen?' open':'')} aria-label={L('遗物筛选','Relic filters')} aria-expanded={filtersOpen} aria-controls="relic-filter-panel" onClick={()=>setFiltersOpen(v=>!v)}><img src="/reference/ui/filter.png" alt=""/><span>{L('筛选','Filters')}</span>{filterCount>0&&<b>{filterCount}</b>}</button><AnimatePresence>{filtersOpen&&<m.div key="relic-filter-panel-wrap" className="relicFilterPopoverAnchor" {...popoverMotionProps(motion,'bottom')}><RelicPlannerFilterPanel en={en} activeCount={filterCount} onReset={clearFilters} onClose={closeFilters} value={{vault,rewards:rewardFilter,parents:parentFilter,tenCopies,refinement:level,favorite:favoriteMode}} onChange={(key,value)=>{({vault:setVault,rewards:setRewardFilter,parents:setParentFilter,tenCopies:setTenCopies,refinement:setLevel,favorite:setFavoriteMode})[key](value);}}/></m.div>}</AnimatePresence></div>
 <button className="relicSortDirection" aria-label={L(descending?'降序，点击升序':'升序，点击降序',descending?'Descending, switch to ascending':'Ascending, switch to descending')} title={L(descending?'降序':'升序',descending?'Descending':'Ascending')} onClick={()=>setDescending(v=>!v)}><img src={'/reference/ui/'+(descending?'ordering.png':'orderingReverse.png')} alt=""/></button><ThemeSelect label={L('排序','Sort')} value={sort} options={sortOptions} onChange={setSort}/>

 </div>
</div>

<div className="relicPlannerOptions"><div className="relicOwnershipQuick" role="group" aria-label={L('遗物拥有状态','Relic ownership')}>{[['all',L('所有遗物','All relics')],['owned',L('已拥有','Owned')],['missing',L('缺少','Missing')]].map(([key,label])=><button key={key} aria-pressed={stock===key} className={'motionTabBtn'+(stock===key?' selected':'')} onClick={()=>{setStock(key);setMinimum(1);}}>{stock===key&&<TabPill layoutId="relic-own-pill"/>}<span className="motionTabLabel">{label}</span></button>)}</div> <label className="relicSquad">{L('开启此遗物的玩家数','Players opening this relic')}<ThemeSelect label={L('规划小队人数','Planner squad size')} value={String(players)} options={squadOptions} onChange={value=>setPlayers(Number(value))}/></label><span className="relicValueAssumption">{players===1?L('数值按开启一个遗物计算','Values for opening one relic'):L(`数值按 ${players} 个相同遗物计算`,`Values assume ${players} matching relics`)}</span><button className="relicApplyFilters" onClick={()=>void pushToOverlay()}><img src="/reference/ui/link.png" alt=""/>{L('应用筛选到浮层','Apply filters to overlay')}</button></div>
<AnimatePresence initial={false}>{hasFilters&&<m.div key="relic-filter-chips" className="relicPlannerFilterChips" initial={reduced?{opacity:0}:{opacity:0,y:-4}} animate={{opacity:1,y:0}} exit={reduced?{opacity:0}:{opacity:0,y:-4}} transition={chipTransition}><AnimatePresence initial={false}>{chipRows.filter(row=>row[1]).map(([key,,groupLabel,valueLabel,remove])=><m.button type="button" key={key} initial={reduced?{opacity:0}:{opacity:0,scale:0.94}} animate={{opacity:1,scale:1}} exit={reduced?{opacity:0}:{opacity:0,scale:0.94}} transition={chipTransition} onClick={remove}><small>{groupLabel}</small><span>{valueLabel}</span><i>×</i></m.button>)}</AnimatePresence><button type="button" className="clear" onClick={clearFilters}>{L('清空筛选','Clear filters')}</button></m.div>}</AnimatePresence>
<div className="relicListStatus"><span>{visibleGroups.length} {L('种遗物','relics')}{resultsLimited?L(' 已显示',' shown'):''}</span><button disabled={!native||!!pricing} onClick={()=>void refreshVisible()}>{pricing||L('刷新行情 · PC','Refresh prices · PC')}</button>{priceNotice&&<small role="status">{priceNotice}</small>}</div>
</div>
<div className="relicPlannerBody"><div className="relicGrid" ref={gridRef} onScroll={e=>{const next=e.currentTarget.scrollTop>4;setScrolled(prev=>prev===next?prev:next);}}>
{visibleGroups.length>0&&<div className="virtualGridContainer" style={{height:relicVirtualizer.getTotalSize()}}>{(()=>{const vRows=relicVirtualizer.getVirtualItems();const rowsToRender=vRows.length>0?vRows:Array.from({length:Math.min(relicRowCount,4)},(_,index)=>({index,start:index*292}));return rowsToRender.map(vRow=>{const slice=visibleGroups.slice(vRow.index*relicCols,(vRow.index+1)*relicCols);return <div key={vRow.index} data-index={vRow.index} ref={relicVirtualizer.measureElement} className="virtualGridRow" style={{transform:`translateY(${vRow.start}px)`,gridTemplateColumns:`repeat(${relicCols},minmax(0,1fr))`}}>{slice.map(g=>{const first=g.variants[0],relicLabel=localizeRelicBase(g.base,en),favorite=isRelicFavorite(favorites,first,items)||first.rewards.some(r=>rewardFavorite(r.id));return <article className={'relicPlannerCard '+(active?.base===g.base?'selected ':'')+(favorite?'favoriteRelic':'')} key={g.base} onClick={e=>{if(!(e.target as HTMLElement).closest('button'))choose(first);}}>
<div className="relicCardHeader"><div className="relicArtwork"><img src={relicImage(first.era,g.variants.some(r=>r.refinement==='Radiant'&&(count(r.id)??0)>0)?'Radiant':first.refinement)} alt=""/><span className="relicOwnedCount">×{g.variants.some(r=>count(r.id)===null)?'—':g.variants.reduce((n,r)=>n+(count(r.id)??0),0)}</span></div><div className="relicCardTitle"><h3>{relicLabel}</h3><div className="relicCardBadges"><span className={'relicVaultBadge '+(first.vaulted?'vaulted':'')}><img src={'/reference/ui/'+(first.vaulted===true?'vaulted.png':first.vaulted===false?'notVaulted.png':'question.png')} alt=""/>{first.vaulted===null?L('入库未知','Vault unknown'):first.vaulted?L('已入库','Vaulted'):L('未入库','Unvaulted')}</span><button className="relicFavoriteButton" aria-label={L('收藏 ','Favorite ')+relicLabel} aria-pressed={isRelicFavorite(favorites,first,items)} onClick={()=>toggleFavorite(first,items)}><img src={'/reference/ui/'+(favorite?'star2.png':'starEmpty.png')} alt=""/></button></div></div><button className="relicOpenButton" aria-label={L('打开遗物详情 ','Open relic details ')+relicLabel} onClick={()=>choose(first)}><svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button></div>
<div className="relicRefinementTable"><div className="relicRefinementTableHeader"><span>{L('精炼','Refinement')}</span><span>{L('拥有','Owned')}</span><span><img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/>{L('均值','Avg.')}</span><span><img src="/reference/ui/ducats.png" alt={L('杜卡德','Ducats')}/>{L('均值','Avg.')}</span></div>{plannerRefinementRows(g.variants,snapshot,stock).map(r=><button key={r.id} className={'relicRefinementRow '+((count(r.id)??0)===0?'not-owned':'')} title={L('查看精炼奖励：','View refinement rewards: ')+refinementLabel(r.refinement,en)} onClick={()=>choose(r)}><span>{refinementLabel(r.refinement,en)}</span><span>×{count(r.id)??'—'}</span><strong>{expectedBest(r,quotes,players)?.toFixed(1)??'—'}</strong><strong>{expectedBest(r,relicDucatValues(r),players)?.toFixed(1)??'—'}</strong></button>)}</div>
<div className="relicCardRewards">{first.rewards.map((r,idx)=><button key={`${r.id}:${idx}`} className={'relicRewardPreview '+((count(r.id)??0)>0?'owned ':'')+(matchesRelicReward(r,q,rewardNames(r.id))?'search-match':'')} title={(en?r.name:rewardNames(r.id)||r.name)} onClick={()=>choose(first,r)}><span className="relicRewardPicture">{rewardImage(r.id)&&<img src={rewardImage(r.id)} alt=""/>}</span><span className="relicRewardText"><span className="relicRewardName">{en?r.name:rewardNames(r.id)||r.name}</span><span className="relicRewardMeta">{(count(r.id)??0)>0&&<span>{L('已拥有','Owned')} ×{count(r.id)}</span>}{parentOwned(r.id)===true&&<img src="/reference/ui/tick.png" alt={parentState(r.id)==='mastered'?L('成品已精通','Parent mastered'):L('成品已拥有','Parent owned')}/>}{rewardFavorite(r.id)&&<img src="/reference/ui/star2.png" alt={L('已收藏','Favorite')}/>}</span></span></button>)}</div></article>;})}</div>;});})()}</div>}
{resultsLimited&&<div className="relicResultsMore"><span>{L('显示前 50 条匹配结果','Showing the first 50 matches')}</span><button onClick={()=>setShowAllResults(true)}>{L('显示全部匹配结果','Show all matches')}</button></div>}
{!rows.length&&<div className="relicPlannerEmpty"><h3>{L('没有匹配的遗物','No matching relics')}</h3><p>{L('尝试其他搜索条件，或清除筛选。','Try a different search or clear your filters.')}</p><button onClick={()=>{setQ('');setEra('');clearFilters();}}>{L('清除搜索与筛选','Clear search & filters')}</button></div>}
</div></div>
{active&&<details className="relicAdvancedAnalysis"><summary>{L('奖励概率分析','Reward probability analysis')}</summary><RelicExtras en={en} relic={active} players={players} snapshot={snapshot} wanted={wanted} toggleWanted={(id)=>setWanted(old=>{const n=new Set(old);n.has(id)?n.delete(id):n.add(id);const targets=[...n].map(wid=>en?active.rewards.find(x=>x.id===wid)?.name??wid:rewardNames(wid)||active.rewards.find(x=>x.id===wid)?.name||wid).join(' + ');publishLiveUiSelection({surface:'relic',title:localizeRelicBase(active.base,en),subtitle:refinementLabel(active.refinement,en),itemId:id,details:targets||undefined,updatedAtMs:Date.now()});return n;})}/></details>}
</section><AnimatePresence>{overview&&<RelicOverview key={overview.id} initialPlayers={players} snapshot={snapshot} relic={overview} variants={items} counts={snapshot?.counts??{}} complete={snapshot?.complete??false} en={en} onClose={()=>setOverview(null)}/>}</AnimatePresence></>;
}
