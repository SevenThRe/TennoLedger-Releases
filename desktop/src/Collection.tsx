import {lazy,Suspense,useDeferredValue,useEffect,useMemo,useRef,useState,useId} from 'react';
const InventoryListing=lazy(()=>import('./InventoryListing'));
const DucatsCalculator=lazy(()=>import('./DucatsCalculator'));
const InventorySets=lazy(()=>import('./InventorySets'));
const InventoryRelics=lazy(()=>import('./InventoryRelics'));
const Mastery=lazy(()=>import('./Mastery'));
const CraftingModal=lazy(()=>import('./CraftingModal'));
const ItemDetails=lazy(()=>import('./ItemDetails'));
import {useInventoryUpgradePrices,inventoryUpgradeQuoteKey} from './useInventoryUpgradePrices';
import {loadAlecaLiquidityMap} from './upgradeQuotes';
import type {AlecaPublicPrice} from './marketAlecaModel';
import {evaluateItemLiquidity,formatIlliquidTooltip,isIlliquidAssessment,type LiquidityAssessment} from './marketLiquidityModel';
import {computeCardGridColumns,DEFAULT_CARD_GRID_GAP,type CardGridKind} from './cardGridLayoutModel';
import FoundryCategories from './FoundryCategories';
import InventoryToolbar from './InventoryToolbar';
import {matchesInventoryFilters,inventoryCategoryFilters,inventoryCategoryOrder,modEquippedState,type InventoryFilters,type InventoryFacts} from './inventoryFiltersModel';
import {useAppPreferences} from './useAppPreferences';
import {snapshotScope} from './accountScopeModel';
import {arcaneProgress,matchesArcaneProgress,compareArcaneProgress,upgradeInstances,upgradeOwnership,type UpgradeRanks,type ArcaneProgressFilter} from './upgradeInventoryModel';
import {compareInventory,inventoryCompletion,inventoryViewKey,readInventoryView,type InventoryViewPreferences,type InventoryOrder} from './inventoryViewModel';
import {saleValuation,inventoryEstimate} from './saleValuation';
import {inventoryMarketSlugs} from './inventoryMarketModel';
import {resolveFoundryTradeData} from './foundryPartAcquisitionModel';
import {useInventorySale,InventorySaleContext,InventoryPriceContext,InventoryPriceMetadataContext,InventoryDucatContext,InventoryTradeContext} from './InventorySale';
import {matchesSaleFilterMode} from './saleFilter';
import SearchInput from './SearchInput';
import FoundryShardBadges from './FoundryShardBadges';
import type {ShardFrame} from './archonModel';
import type {ShardFocus} from './shardFocus';
import {searchText} from './searchText';
import {itemName,craftingNames} from './itemNames';
import Artwork from './Artwork';
import ThemeSelect from './ThemeSelect';
import FoundryFilterPanel,{FoundryFilterSummary,FoundryFilterTrigger} from './FoundryFilterPanel';
import FoundryPartTooltip,{useFoundryPartTooltip,type FoundryPartRelicRow} from './FoundryPartTooltip';
import FoundryCraftIcon,{FoundryOrbCraftIcon} from './FoundryCraftIcon';
import {HamburgerMenuIcon} from '@radix-ui/react-icons';
import {ownedRelicRewards} from './ownedRelicRewards';
import {mergeRelicAliases} from './relicAliases';
import type {Relic} from './relicModel';
import InventoryCard,{ArcaneCollectionCard,copyCardNameAndAnnounce} from './InventoryCard';
import './inventory.css';
import {useVirtualizer} from '@tanstack/react-virtual';
import {AnimatePresence} from 'motion/react';
import {useMotion} from './MotionProvider';
import {invoke} from '@tauri-apps/api/core';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import {fetchJsonCached} from './staticDataCache';
import {publishSharedCollectionSnapshot,useCollectionSnapshotState,type LiveCollection} from './useCollectionSnapshot';
import {clearFilters,matches,compactCount,inCollectionPage,inCollectionCategory,masteredState,classifyRelicRarity,compareFoundryItems,defaultFoundrySortDescending,foundrySortKey,readFoundrySort,type FoundrySortKey,type FoundrySortPreferences} from './filterModel';
import {knownRank,type MasteryAccount,type PlayerProfile,type Sources} from './masteryModel';
import {useWorld} from './WorldProvider';
import {resurgenceItemIds} from './resurgenceModel';
import {isInventoryAvailable} from './resourceDemand';
import type {TreePlan} from './CraftingModal';
import {buildParentIndex,upstreamSummary} from './craftingUpstreamModel';
import {buildFoundryCraftIndex,estimateCraftProgress,formatCraftRemaining,foundryFilterFacts,getComponentCraftBadge,getInventoryCraftBadge,inventoryFoundryFilterState,type PendingRecipeEntry,type PendingRecipeMeta} from './pendingFoundryModel';
import {useFoundryCraftProgress} from './useUiPreferences';
const treeFixture=import.meta.env.DEV&&new URLSearchParams(location.search).get('qaTree')==='atlas'?'/qa/crafting-atlas':'/qa';
const qaMode=import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='inventory-parity' || import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='workshop' || import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='shards';
const masteryQA=import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='mastery';
const relicBadgeQA=import.meta.env.DEV&&!native&&new URLSearchParams(location.search).get('qa')==='relic-badge';
type Item={arcane?:{maximumRank:number;category?:string};mod?:import('./InventoryCard').ModData;displayParts?:{itemId:string;quantity:number}[];image:string;imageUrl:string;id:string;name:string;zh:string;category:string;prime:boolean;masteryReq:number;maxRank:number;xpPerRank:number;vaulted:boolean|null;recipe?:{output:number;credits:number;seconds:number;parts:{itemId:string;quantity:number}[]}};
type Snapshot={accountScope?:string|null;missingOwnedGroups?:string[]|null;unrankedEquipmentCounts?:Record<string,number|null>|null;upgradeCountsByRank?:UpgradeRanks;archonShardFrames?:ShardFrame[]|null;playerProfile?:PlayerProfile|null;masteryAccount?:MasteryAccount|null;pendingRecipes?:Record<string,number>|null;pendingRecipeEntries?:PendingRecipeEntry[]|null;schemaVersion:number;capturedAt:string;source:string;complete:boolean;masteryRank:number|null;credits:number|null;counts:Record<string,number>;ranks:Record<string,number>;favorites:string[];primeResurgence?:string[]|null;helminth?:string[]|null;archonShards?:string[]|null;incarnon?:string[]|null;progenitorBonuses?:Record<string,import('./InventoryCard').ProgenitorBonus[]>|null;modUsedBy?:Record<string,string[]>|null};
type Plan={needs:{itemId:string;needed:number;owned:number|null;missing:number|null}[];credits:number;ready:boolean|null;enoughMastery:boolean|null};
const blank=():Snapshot=>({schemaVersion:1,capturedAt:new Date().toISOString(),source:'manual',complete:false,masteryRank:null,credits:null,counts:{},ranks:{},favorites:[]});
const download=(data:unknown,name:string)=>{const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
const COLLECTION_FILTER_STORAGE_PREFIX='tennoledger.collection.filters.v1:';
type PersistedCollectionState={category?:string;filters?:ReturnType<typeof clearFilters>;inventoryFilters?:InventoryFilters;masteryOrder?:string};
function readPersistedCollectionState(page:string):PersistedCollectionState{
 try{
  const raw=localStorage.getItem(COLLECTION_FILTER_STORAGE_PREFIX+page);
  if(!raw)return {};
  const parsed:unknown=JSON.parse(raw);
  return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?(parsed as PersistedCollectionState):{};
 }catch{return {};}
}
function savePersistedCollectionState(page:string,state:PersistedCollectionState){
 try{localStorage.setItem(COLLECTION_FILTER_STORAGE_PREFIX+page,JSON.stringify(state));}catch{}
}

export default function Collection({page,onOpenShards}:{page:string;onOpenShards?:(target:ShardFocus)=>void}){const {i18n}=useTranslation();const en=i18n.language.startsWith('en');const L=(zh:string,english:string)=>en?english:zh;const {scope:accountScope}=useAccounts();const sharedCollection=useCollectionSnapshotState();const initialSaved=readPersistedCollectionState(page);const [items,setItems]=useState<Item[]>([]),[qaSnapshot,setQaSnapshot]=useState<Snapshot|null>(null),[error,setError]=useState(''),[search,setSearch]=useState(''),[category,setCategory]=useState(initialSaved.category||(page==='inventory'?'component':'all')),[selected,setSelected]=useState<Item|null>(null),[plan,setPlan]=useState<Plan|null>(null),[quantity,setQuantity]=useState(1),[planning,setPlanning]=useState<string[]>([]),[busy,setBusy]=useState(false),[detailMode,setDetailMode]=useState<'details'|'tree'>('details'),[readiness,setReadiness]=useState<Record<string,boolean|null>>({}),[filters,setFilters]=useState(()=>({...clearFilters(),...(initialSaved.filters??{})})),[tree,setTree]=useState<TreePlan|null>(null),[treeBusy,setTreeBusy]=useState(false),[treeError,setTreeError]=useState(''),[masteryOrder,setMasteryOrder]=useState(initialSaved.masteryOrder||'name');const snapshot:Snapshot|null=native?(sharedCollection.snapshot as unknown as Snapshot|null):qaSnapshot;
const [appPreferences]=useAppPreferences();
const [craftProgressStyle]=useFoundryCraftProgress();
const [inventoryFilters,setInventoryFilters]=useState<InventoryFilters>(()=>initialSaved.inventoryFilters??{});
const [filterPanelOpen,setFilterPanelOpen]=useState(false);
const filterPanelId=useId();
const filterTriggerRef=useRef<HTMLButtonElement>(null);
const prevPageRef=useRef(page);
useEffect(()=>{
 if(prevPageRef.current===page)return;
 prevPageRef.current=page;
 const saved=readPersistedCollectionState(page);
 setCategory(saved.category||(page==='inventory'?'component':'all'));
 setInventoryFilters(saved.inventoryFilters??{});
 setFilters({...clearFilters(),...(saved.filters??{})});
 setMasteryOrder(saved.masteryOrder||'name');
 setFilterPanelOpen(false);
},[page]);
useEffect(()=>{
 savePersistedCollectionState(page,{category,filters,inventoryFilters,masteryOrder});
},[page,category,filters,inventoryFilters,masteryOrder]);
const [showAllMatches,setShowAllMatches]=useState(false);
const [setInventoryValue,setSetInventoryValue]=useState<number|null>(null),[relicInventoryValue,setRelicInventoryValue]=useState<number|null>(null),[ducatsTabTotals,setDucatsTabTotals]=useState<{platinum:number|null;ducats:number|null}>({platinum:null,ducats:null});
const sale=useInventorySale({enabled:page==='inventory',items,snapshot,en});
const [alecaLiquidity,setAlecaLiquidity]=useState<ReadonlyMap<string,AlecaPublicPrice>>(()=>new Map());
useEffect(()=>{setAlecaLiquidity(new Map());},[sale.platform]);
const liquidityBySlug=useMemo(()=>{
 const map=new Map<string,{volume:number|null;buyPrice:number|null;minR0:number|null;minRMax:number|null}>();
 for(const row of sale.priceState.snapshot?.rows??[]){
  if(row.volume!=null||row.maximumBuy!=null||row.minimumSell!=null){
   map.set(row.slug,{volume:row.volume??null,buyPrice:row.maximumBuy??null,minR0:row.minimumSell??null,minRMax:null});
  }
 }
 for(const [slug,entry] of alecaLiquidity){
  const prev=map.get(slug);
  map.set(slug,{
   volume:entry.volume??prev?.volume??null,
   buyPrice:entry.insta??prev?.buyPrice??null,
   minR0:entry.minR0??prev?.minR0??null,
   minRMax:entry.minRMax??prev?.minRMax??null,
  });
 }
 return map;
},[sale.priceState.snapshot,alecaLiquidity]);
const [inventoryView,setInventoryView]=useState<InventoryViewPreferences>(()=>{try{return readInventoryView(localStorage.getItem(inventoryViewKey));}catch{return readInventoryView(null);}});
const [inventoryPreferenceError,setInventoryPreferenceError]=useState(false);
useEffect(()=>{try{localStorage.setItem(inventoryViewKey,JSON.stringify(inventoryView));setInventoryPreferenceError(false);}catch{setInventoryPreferenceError(true);}},[inventoryView]);
const saleParts=page==='inventory'&&category==='component';
const [upgradeView,setUpgradeView]=useState<{mode:'collection'|'copies';filter:ArcaneProgressFilter;order:'remaining'|'name'|'amount';reverse:boolean;onlyOwned:boolean}>(()=>{try{const v=JSON.parse(localStorage.getItem('tennoledger.inventory.upgrades.v1')??'null');return {mode:v?.mode==='copies'?'copies':'collection',filter:['all','incomplete','ready','maxed','missing','unknown'].includes(v?.filter)?v.filter:'all',order:['remaining','name','amount'].includes(v?.order)?v.order:'remaining',reverse:v?.reverse===true,onlyOwned:v?.onlyOwned!==false};}catch{return {mode:'collection',filter:'all',order:'remaining',reverse:false,onlyOwned:true};}});
useEffect(()=>{try{localStorage.setItem('tennoledger.inventory.upgrades.v1',JSON.stringify(upgradeView));}catch{setInventoryPreferenceError(true);}},[upgradeView]);
const arcaneCollection=page==='inventory'&&category==='arcane'&&upgradeView.mode==='collection';
const deferredSearch=useDeferredValue(search);

const upgradePriceItems=useMemo(()=>page==='inventory'&&(category==='mod'||category==='arcane')?items.filter(i=>(category==='mod'?i.category==='mod':i.category==='arcane')&&searchText(deferredSearch,i.name,i.zh,i.id)):[],[items,page,category,deferredSearch]);
const upgradePrices=useInventoryUpgradePrices(upgradePriceItems,snapshot,sale.tradeSlugs,sale.platform,page==='inventory'&&!arcaneCollection&&(!!inventoryFilters.minPlat||inventoryView.order==='platPrice'),liquidityBySlug,sale.prices,page==='inventory'&&(category==='mod'||category==='arcane')&&!arcaneCollection);
const searchId=useId();
useEffect(()=>{if(page!=='inventory'&&(category==='sets'||category==='ducats'))setCategory('all');},[page,category]);
const [catalogReady,setCatalogReady]=useState(false);
useEffect(()=>{
 let alive=true;
 const controller=typeof AbortController!=='undefined'?new AbortController():null;
 const fetchOpts=controller?{signal:controller.signal}:undefined;
 const onFetchErr=(e:unknown)=>{if(alive&&!(e instanceof Error&&e.name==='AbortError'))setError(String(e));};
 if(relicBadgeQA)fetch('/qa/relic-badge-snapshot.json',fetchOpts).then(r=>r.json()).then(v=>{if(alive)setQaSnapshot(v);}).catch(onFetchErr);
 if(masteryQA&&!native)fetch('/qa/mastery-snapshot.json',fetchOpts).then(r=>r.json()).then(v=>{if(alive)setQaSnapshot(v);}).catch(onFetchErr);
 if(qaMode&&!native){
  fetch(new URLSearchParams(location.search).get('qa')==='shards'?'/qa/shards-snapshot.json':(new URLSearchParams(location.search).get('qa')==='inventory-parity'?'/qa/inventory-parity-snapshot.json':treeFixture+'/workshop-snapshot.json'),fetchOpts).then(r=>r.json()).then(v=>{if(alive)setQaSnapshot(v);}).catch(onFetchErr);
  fetch(treeFixture+'/workshop-readiness.json',fetchOpts).then(r=>r.json()).then(v=>{if(alive)setReadiness(v);}).catch(onFetchErr);
 }
 fetchJsonCached<{items:Item[]}>('/catalog.json','Catalog unavailable').then(d=>{if(alive)setItems(d.items);}).catch(onFetchErr).finally(()=>{if(alive)setCatalogReady(true);});
 return()=>{alive=false;controller?.abort();};
},[]);
const [readinessLoading,setReadinessLoading]=useState(false);
const hasSnapshotRef=useRef(false);
hasSnapshotRef.current=snapshot!==null;
const readinessLoadedKeyRef=useRef('');
const prevScopeRef=useRef(accountScope);
useEffect(()=>{setSelected(null);},[page]);
useEffect(()=>{
 const needReadiness=page==='foundry';
 if(!native||!needReadiness)return;
 if(!sharedCollection.loaded&&sharedCollection.snapshot===null)return;
 const key=`${accountScope}:${sharedCollection.version}`;
 if(readinessLoadedKeyRef.current===key)return;
 if(!hasSnapshotRef.current)setReadiness({});
 if(!sharedCollection.snapshot){
  readinessLoadedKeyRef.current=key;
  return;
 }
 let alive=true;
 setReadinessLoading(true);
 void invoke<Record<string,boolean|null>>('crafting_readiness')
  .then(value=>{
   if(!alive)return;
   readinessLoadedKeyRef.current=key;
   setReadiness(value);
   setError('');
  })
  .catch(e=>{if(alive)setError(String(e));})
  .finally(()=>{if(alive)setReadinessLoading(false);});
 return()=>{alive=false;};
},[page,accountScope,sharedCollection.loaded,sharedCollection.version,sharedCollection.snapshot]);
useEffect(()=>{
 if(!native)return;
 if(prevScopeRef.current!==accountScope){
  prevScopeRef.current=accountScope;
  setSelected(null);setPlan(null);setTree(null);setTreeHistory([]);setInitialPart(null);setPlanning([]);
  setReadiness({});readinessLoadedKeyRef.current='';
 }
},[accountScope]);
const reading=native?(sharedCollection.loading||readinessLoading):false;
const displayError=error||(native?sharedCollection.error:'');
useEffect(()=>{let alive=true;setPlan(null);if(selected?.recipe&&native)invoke<Plan>('crafting_plan',{id:selected.id,quantity}).then(p=>{if(alive)setPlan(p);}).catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;};},[selected,quantity,snapshot]);

const [foundrySort,setFoundrySort]=useState<FoundrySortPreferences>(()=>{try{return readFoundrySort(localStorage.getItem(foundrySortKey));}catch{return readFoundrySort(null);}});
useEffect(()=>{try{localStorage.setItem(foundrySortKey,JSON.stringify(foundrySort));}catch{}},[foundrySort]);
const partTooltip=useFoundryPartTooltip();
useEffect(()=>{partTooltip.dismiss();},[page,category,filters,search,foundrySort,selected,partTooltip.dismiss]);
const [treeHistory,setTreeHistory]=useState<string[]>([]);
const [treeAttempt,setTreeAttempt]=useState(0);
const [initialPart,setInitialPart]=useState<string|null>(null);
const [relics,setRelics]=useState<Relic[]>([]),[relicMappings,setRelicMappings]=useState<Sources|null>(null),[resourceMeta,setResourceMeta]=useState<PendingRecipeMeta>(null);
const [nowMs,setNowMs]=useState(()=>Date.now());
useEffect(()=>{setNowMs(Date.now());},[snapshot]);
useEffect(()=>{
 if(relics.length>0&&relicMappings)return;
 let live=true;
 const load=()=>{
  if(!relics.length)void fetchJsonCached<{items:Relic[]}>('/relic-catalog.json','Relic catalog unavailable').then(d=>{if(live)setRelics(d.items);}).catch(e=>{if(live)setError(String(e));});
  if(!relicMappings)void fetchJsonCached<Sources>('/mastery-sources.json','Acquisition mappings unavailable').then(s=>{if(live)setRelicMappings(s);}).catch(e=>{if(live)setError(String(e));});
 };
 if(page!=='foundry'){load();return()=>{live=false;};}
 const timer=window.setTimeout(load,120);
 return()=>{live=false;window.clearTimeout(timer);};
},[page,relics.length,relicMappings]);
const hasPendingRecipes=(snapshot?.pendingRecipeEntries?.length??0)>0||Object.keys(snapshot?.pendingRecipes??{}).length>0;
useEffect(()=>{if(!hasPendingRecipes||resourceMeta)return;let live=true;fetchJsonCached<{pendingRecipeOutputs?:Record<string,{itemId:string;output:number;reusable:boolean}>;blueprintIds?:readonly string[]}>('/resource-index.json').then(d=>{if(live&&d)setResourceMeta({pendingRecipeOutputs:d.pendingRecipeOutputs,blueprintIds:d.blueprintIds});}).catch(()=>{});return()=>{live=false;};},[hasPendingRecipes,resourceMeta]);
const craftIndex=useMemo(()=>buildFoundryCraftIndex(items,snapshot,nowMs,resourceMeta),[items,snapshot,nowMs,resourceMeta]);
const hasTimedCrafting=!!craftIndex?.hasTimedCrafting;
useEffect(()=>{if(!hasTimedCrafting)return;const timer=setInterval(()=>setNowMs(Date.now()),30_000);return()=>clearInterval(timer);},[hasTimedCrafting]);
const mergedRelics=useMemo(()=>relics.length?mergeRelicAliases(relics):[],[relics]);
const EMPTY_RELIC_SOURCES:ReturnType<typeof ownedRelicRewards>=new Map();
const relicSources=useMemo(()=>mergedRelics.length&&relicMappings?ownedRelicRewards(mergedRelics,snapshot,relicMappings):EMPTY_RELIC_SOURCES,[mergedRelics,snapshot,relicMappings]);
const foundryTradeData=useMemo(()=>{
 if(page!=='foundry')return {tradeSlugs:{} as Record<string,string>,prices:{} as Record<string,number>};
 const rows=sale.priceState.snapshot?.rows??[];
 const baseSlugs=inventoryMarketSlugs(rows,relicMappings?.marketSlugs??{});
 return resolveFoundryTradeData({items,baseSlugs,priceRows:rows,liquidityBySlug});
},[page,items,sale.priceState.snapshot,relicMappings,liquidityBySlug]);
const activeTradeSlugs=page==='foundry'?foundryTradeData.tradeSlugs:sale.tradeSlugs;
const activePrices=page==='foundry'?foundryTradeData.prices:sale.prices;
const relicVaultedById=useMemo(()=>new Map(mergedRelics.map(r=>[r.id,r.vaulted])),[mergedRelics]);
const partRelicRows=(partId:string):FoundryPartRelicRow[]=>(relicSources.get(partId)??[]).map(r=>({...r,vaulted:relicVaultedById.get(r.id)??null,rarity:classifyRelicRarity(r.chance,r.refinement)}));
const world=useWorld();
const liveResurgence=useMemo(()=>resurgenceItemIds(world.status.primeVaultTraders,Date.now()),[world.status.primeVaultTraders]);
const inventoryComplete=isInventoryAvailable(snapshot);
const byId=useMemo(()=>new Map(items.map(i=>[i.id,i])),[items]);const describePart=useMemo(()=>craftingNames(byId,en),[byId,en]);const describe=useMemo(()=>{if(page!=='inventory')return (id:string)=>itemName(byId.get(id),en);const rows=new Map((sale.priceState.snapshot?.rows??[]).map(row=>[row.slug,row]));const marketNames:Record<string,string>={};for(const [id,slug] of Object.entries(sale.tradeSlugs)){const row=rows.get(slug);const label=row?.i18n[en?'en':'zh-hans']?.name;if(label)marketNames[id]=label;}return craftingNames(byId,en,marketNames);},[page,byId,en,sale.priceState.snapshot,sale.tradeSlugs]);const name=(i?:Item)=>page==='inventory'&&i?describe(i.id):i?.category==='component'?describePart(i.id):itemName(i,en);const count=(id:string):number|null=>{const item=byId.get(id);if(page==='inventory'&&(item?.category==='mod'||item?.category==='arcane')){const owned=upgradeOwnership(snapshot?.upgradeCountsByRank,id,item.category==='mod'?item.mod?.fusionLimit:item.arcane?.maximumRank);if(owned.known)return owned.owned;}return snapshot?(snapshot.counts[id]??(inventoryComplete?0:null)):null;};const rank=(id:string):number|null=>knownRank(snapshot,id);
const isMastered=(i:Item)=>i.maxRank>0&&rank(i.id)!==null&&rank(i.id)!>=i.maxRank;
const parentIndex=useMemo(()=>buildParentIndex(items),[items]);
const listFlag=(list:string[]|null|undefined,id:string)=>list==null?null:list.includes(id);
const inventoryParents=useMemo(()=>{if(page!=='inventory')return new Map<string,Item[]>();const result=new Map<string,Item[]>();for(const [ownerId,source] of Object.entries(relicMappings?.items??{})){const owner=byId.get(ownerId);if(!owner)continue;for(const part of source.parts){const list=result.get(part.itemId)??[];list.push(owner);result.set(part.itemId,list);}}return result;},[page,relicMappings,byId]);
const liquidSalePrice=(i:Item):number|null=>{
 const raw=sale.prices[i.id]??null;
 if(raw===null)return null;
 const slug=sale.tradeSlugs[i.id];
 const liq=slug?liquidityBySlug.get(slug):undefined;
 return evaluateItemLiquidity({sellPrice:raw,buyPrice:liq?.buyPrice??null,volume:liq?.volume??null,category:i.category}).valuationPrice;
};
const inventoryFacts=(i:Item):InventoryFacts=>{const parents=inventoryParents.get(i.id)??[];const states=parents.map(p=>{const n=count(p.id),r=rank(p.id);return n!==null&&n>0||r!==null&&p.maxRank>0&&r>=p.maxRank?true:n===null||p.maxRank>0&&r===null?null:false;});const setStates=parents.map(p=>{const parts=relicMappings?.items[p.id]?.parts;return parts?.length?inventoryCompletion(parts,count):null;});return {itemOwned:states.some(v=>v===true)?true:states.length&&states.every(v=>v===false)?false:null,copies:count(i.id),vaulted:parents.length?parents[0].vaulted:i.vaulted,listed:sale.listedForItem(i.id),prime:parents.length?parents.some(p=>p.prime):i.prime,favorite:!!snapshot?.favorites.some(id=>id===i.id||parents.some(p=>p.id===id)),price:liquidSalePrice(i),completeSet:setStates.some(n=>n===1)?true:setStates.length&&setStates.every(n=>n!==null)?false:null,rank:rank(i.id),equipped:i.category==='mod'?modEquippedState(i.id,snapshot?.modUsedBy??undefined,inventoryComplete):null,foundryStatus:inventoryFoundryFilterState(craftIndex,i.id)};};
const filtered=useMemo(()=>{
 const matched=items.filter(i=>inCollectionPage(i,page)&&inCollectionCategory(i,category)&&(!saleParts||(sale.safety.has(i.id)&&(count(i.id)??0)>0))&&matchesSaleFilterMode(i.id,saleParts?sale.saleMode:'all',sale.safety)&&matches(page==='inventory'?clearFilters():filters,{prime:i.prime,owned:count(i.id)===null?null:count(i.id)!>0,mastered:masteredState(i.maxRank,rank(i.id)),vaulted:i.vaulted,ready:readiness[i.id]??null,enough:snapshot?.masteryRank==null?null:snapshot.masteryRank>=i.masteryReq,...foundryFilterFacts(craftIndex,i.id),resurgence:snapshot?.primeResurgence!=null?listFlag(snapshot.primeResurgence,i.id):liveResurgence!=null?(i.prime&&liveResurgence.has(i.id)):null,used:parentIndex.has(i.id),favorite:!!snapshot?.favorites.some(id=>id===i.id||i.recipe?.parts.some(p=>p.itemId===id)),helminth:i.category==='warframe'&&!i.prime?listFlag(snapshot?.helminth,i.id):null,shards:i.category==='warframe'?listFlag(snapshot?.archonShards,i.id):null,incarnon:['primary','secondary','melee'].includes(i.category)?listFlag(snapshot?.incarnon,i.id):null})&&(page!=='inventory'||matchesInventoryFilters({...inventoryFilters,leveledUp:'',...((i.category==='mod'||i.category==='arcane')?{minPlat:'',...(!arcaneCollection?{orderPlaced:'',moreThanOneCopies:''}:{})}:{})},inventoryFacts(i)))&&searchText(deferredSearch,i.name,i.zh,i.id,name(i)));
 if(page==='inventory'){
  const decorated=matched.map(item=>({item,row:{id:item.id,name:name(item),amount:count(item.id),price:liquidSalePrice(item),ducats:sale.ducats[item.id]??null,completion:inventoryCompletion(item.displayParts??item.recipe?.parts,count)}}));
  decorated.sort((a,b)=>compareInventory(a.row,b.row,inventoryView));
  return decorated.map(entry=>entry.item);
 }
 if(page==='foundry'){
  const sortOptions={...foundrySort,en};
  const decorated=matched.map(item=>({item,row:{id:item.id,name:name(item),ready:readiness[item.id]??null,owned:count(item.id)===null?null:count(item.id)!>0,mastered:masteredState(item.maxRank,rank(item.id)),masteryReq:item.masteryReq}}));
  decorated.sort((a,b)=>compareFoundryItems(a.row,b.row,sortOptions));
  return decorated.map(entry=>entry.item);
 }
 if(page==='mastery'&&masteryOrder==='xp'){
  const decorated=matched.map(item=>{const r=rank(item.id);return {item,v:r===null?-1:(item.maxRank-r)*item.xpPerRank};});
  decorated.sort((a,b)=>b.v-a.v||a.item.name.localeCompare(b.item.name));
  return decorated.map(entry=>entry.item);
 }
 if(page==='mastery'&&masteryOrder==='owned'){
  const decorated=matched.map(item=>({item,v:count(item.id)??-1}));
  decorated.sort((a,b)=>b.v-a.v||a.item.name.localeCompare(b.item.name));
  return decorated.map(entry=>entry.item);
 }
 return matched.sort((a,b)=>a.name.localeCompare(b.name));
},[items,page,category,filters,snapshot,inventoryComplete,liveResurgence,deferredSearch,readiness,parentIndex,masteryOrder,saleParts,sale.saleMode,sale.safety,sale.listedForItem,sale.prices,sale.tradeSlugs,sale.ducats,liquidityBySlug,inventoryView,foundrySort,en,arcaneCollection,inventoryFilters,inventoryParents,relicMappings,craftIndex]);
const arcaneProgressById=useMemo(()=>page==='inventory'&&category==='arcane'?new Map(items.filter(i=>i.category==='arcane').map(i=>[i.id,arcaneProgress(i,snapshot?.upgradeCountsByRank)])):new Map(),[page,category,items,snapshot]);
const arcaneSummary=useMemo(()=>{if(!arcaneProgressById.size)return {total:0,unknown:0,maxed:0,ready:0};const rows=[...arcaneProgressById.values()];return {total:rows.length,unknown:rows.filter(r=>!r.known).length,maxed:rows.filter(r=>r.known&&r.maxed!>0).length,ready:rows.filter(r=>r.known&&!r.maxed&&r.remaining===0).length};},[arcaneProgressById]);
const inventoryRows=useMemo(()=>{
 if(page!=='inventory')return [];
 const rows=filtered.flatMap(item=>{
  if(arcaneCollection){const progress=arcaneProgressById.get(item.id);return progress&&matchesArcaneProgress(progress,upgradeView.filter)?[{item,rank:null,count:progress.owned,key:item.id}]:[];}
  if(item.category==='mod'||item.category==='arcane')return upgradeInstances(item,snapshot?.upgradeCountsByRank,count(item.id)).filter(row=>{
   if((item.category==='arcane'||category==='mod'&&upgradeView.onlyOwned)&&row.count!==null&&row.count<=0)return false;
   if(inventoryFilters.moreThanOneCopies&&(row.count===null||(inventoryFilters.moreThanOneCopies==='yes'?row.count<=1:row.count>1)))return false;
   if(inventoryFilters.leveledUp&&(row.rank===null||(inventoryFilters.leveledUp==='yes'?row.rank<=0:row.rank!==0)))return false;
   if(inventoryFilters.orderPlaced){
    const listedQty=row.rank===null?sale.listedForItem(item.id):sale.listedForItem(item.id,undefined,row.rank);
    if(listedQty===null||(inventoryFilters.orderPlaced==='yes'?listedQty<=0:listedQty>0))return false;
   }
   if(inventoryFilters.minPlat&&(row.rank===null||(upgradePrices.prices[inventoryUpgradeQuoteKey(item.id,row.rank)]??-1)<=Number(inventoryFilters.minPlat)))return false;
   return true;
  }).map(row=>({item,rank:row.rank,count:row.count,key:item.id+':'+(row.rank??'unknown')}));
  return [{item,rank:null,count:count(item.id),key:item.id}];
 });
 if(arcaneCollection){
  const amountPrefs={...inventoryView,order:'amount' as const,descending:!upgradeView.reverse};
  const decorated=rows.map(r=>{
   const progress=arcaneProgressById.get(r.item.id)!;
   return {r,label:name(r.item),progress,amountRow:{id:r.key,name:name(r.item),amount:progress.known?progress.equivalent:null,price:null,ducats:null,completion:null}};
  });
  decorated.sort((a,b)=>{
   if(upgradeView.order==='remaining')return compareArcaneProgress(a.progress,b.progress,upgradeView.reverse)||a.label.localeCompare(b.label);
   if(upgradeView.order==='name')return (upgradeView.reverse?-1:1)*a.label.localeCompare(b.label);
   return compareInventory(a.amountRow,b.amountRow,amountPrefs);
  });
  return decorated.map(entry=>entry.r);
 }
 const decorated=rows.map(r=>{
  let sortPrice:number|null;
  if(r.item.category==='mod'||r.item.category==='arcane'){
   sortPrice=r.rank===null?null:upgradePrices.prices[inventoryUpgradeQuoteKey(r.item.id,r.rank)]??null;
  }else{
   const raw=sale.prices[r.item.id]??null;
   const slug=sale.tradeSlugs[r.item.id];
   const liq=slug?liquidityBySlug.get(slug):undefined;
   sortPrice=raw===null?null:evaluateItemLiquidity({sellPrice:raw,buyPrice:liq?.buyPrice??null,volume:liq?.volume??null,category:r.item.category}).valuationPrice;
  }
  return {r,sortRow:{id:r.key,name:name(r.item),amount:r.count,price:sortPrice,ducats:sale.ducats[r.item.id]??null,completion:inventoryCompletion(r.item.displayParts??r.item.recipe?.parts,count)}};
 });
 decorated.sort((a,b)=>compareInventory(a.sortRow,b.sortRow,inventoryView));
 return decorated.map(entry=>entry.r);
},[page,filtered,arcaneCollection,arcaneProgressById,upgradeView,snapshot,category,inventoryView,sale.prices,sale.tradeSlugs,sale.ducats,liquidityBySlug,en,upgradePrices.prices]);
const liquidityTargets=useMemo(()=>{
 if(page!=='inventory'||!native||sale.platform!=='pc'||category==='sets'||category==='relics'||arcaneCollection)return '[]';
 const slugs:string[]=[];
 const seen=new Set<string>();
 const source=category==='mod'||category==='arcane'
  ?inventoryRows.map(r=>({item:r.item,owned:r.count}))
  :filtered.map(item=>({item,owned:sale.safety.get(item.id)?.owned??count(item.id)}));
 for(const entry of source){
  if(entry.owned!==null&&entry.owned<=0)continue;
  const slug=sale.tradeSlugs[entry.item.id];
  if(!slug||seen.has(slug))continue;
  seen.add(slug);
  slugs.push(slug);
 }
 slugs.sort();
 return JSON.stringify(slugs);
},[page,sale.platform,category,arcaneCollection,inventoryRows,filtered,sale.tradeSlugs,sale.safety,snapshot,inventoryComplete]);
useEffect(()=>{
 if(page!=='inventory'||!native||sale.platform!=='pc')return;
 const slugs:string[]=JSON.parse(liquidityTargets);
 if(!slugs.length)return;
 let live=true;
 void loadAlecaLiquidityMap(slugs,sale.platform).then(fetched=>{
  if(!live||fetched.size===0)return;
  setAlecaLiquidity(prev=>{
   let changed=false;
   for(const [slug,value] of fetched){
    const old=prev.get(slug);
    if(!old||old.volume!==value.volume||old.insta!==value.insta||old.minR0!==value.minR0||old.minRMax!==value.minRMax){changed=true;break;}
   }
   if(!changed)return prev;
   const next=new Map(prev);
   for(const [slug,value] of fetched)next.set(slug,value);
   return next;
  });
 });
 return()=>{live=false;};
},[page,sale.platform,liquidityTargets]);
const nonUpgradeLiquidity=useMemo(()=>{
 if(page!=='inventory'||category==='mod'||category==='arcane'||category==='sets'||category==='relics')return new Map<string,LiquidityAssessment>();
 const map=new Map<string,LiquidityAssessment>();
 for(const i of filtered){
  const rawPrice=sale.prices[i.id]??null;
  if(rawPrice===null)continue;
  const slug=sale.tradeSlugs[i.id];
  const liq=slug?liquidityBySlug.get(slug):undefined;
  map.set(i.id,evaluateItemLiquidity({sellPrice:rawPrice,buyPrice:liq?.buyPrice??null,volume:liq?.volume??null,category:i.category}));
 }
 return map;
},[page,category,filtered,sale.prices,sale.tradeSlugs,liquidityBySlug]);
const totalMatches=page==='inventory'?inventoryRows.length:filtered.length;
const resultsLimited=!appPreferences.fullInventoryExperienceEnabled&&!showAllMatches&&page!=='mastery'&&totalMatches>=100;
const displayCount=resultsLimited?Math.min(100,totalMatches):totalMatches;
useEffect(()=>{let active=true;setTree(null);setTreeError('');if(detailMode!=='tree'||!selected)return;setTreeBusy(true);const task=native?invoke<TreePlan>('crafting_tree',{id:selected.id,quantity}):qaMode?fetch(treeFixture+'/workshop-tree.json').then(r=>r.json()).then((p:TreePlan)=>{if(p.root.itemId!==selected.id||quantity!==1)throw new Error('This explicit QA fixture only supports its declared item x1');return p;}):Promise.resolve(null);task.then(p=>{if(active)setTree(p);}).catch(e=>{if(active)setTreeError(String(e));}).finally(()=>{if(active)setTreeBusy(false);});return()=>{active=false;};},[selected,detailMode,quantity,snapshot,treeAttempt]);
const saleValue=useMemo(()=>{
 if(page!=='inventory')return {total:0,unknown:0,illiquidCount:0};
 if(category==='mod'||category==='arcane'){
  return inventoryEstimate(inventoryRows.map(row=>{
   if(row.rank===null)return {quantity:row.count,price:null};
   const qKey=inventoryUpgradeQuoteKey(row.item.id,row.rank);
   if(upgradePrices.illiquid[qKey])return {quantity:row.count,price:null,illiquid:true};
   if(Object.hasOwn(upgradePrices.prices,qKey))return {quantity:row.count,price:upgradePrices.prices[qKey]};
   if(row.rank===0){
    const slug=sale.tradeSlugs[row.item.id];
    const liq=slug?liquidityBySlug.get(slug):undefined;
    if(liq&&liq.volume!==null&&liq.minR0!==null){
     const pre=evaluateItemLiquidity({sellPrice:liq.minR0,buyPrice:liq.buyPrice,volume:liq.volume,rank:0,category:row.item.category});
     if(isIlliquidAssessment(pre))return {quantity:row.count,price:null,illiquid:true};
    }
   }
   return {quantity:row.count,price:null};
  }));
 }
 return inventoryEstimate(filtered.map(i=>{
  const qty=sale.safeOnly?(sale.safety.get(i.id)?.safeToList??null):(sale.safety.get(i.id)?.owned??count(i.id));
  const assessment=nonUpgradeLiquidity.get(i.id);
  if(assessment&&isIlliquidAssessment(assessment))return {quantity:qty,price:null,illiquid:true};
  return {quantity:qty,price:assessment?assessment.valuationPrice:sale.prices[i.id]};
 }));
},[page,category,inventoryRows,upgradePrices.prices,upgradePrices.illiquid,sale.tradeSlugs,liquidityBySlug,filtered,sale.safeOnly,sale.safety,sale.prices,nonUpgradeLiquidity,snapshot,inventoryComplete]);
const ducatValue=useMemo(()=>page!=='inventory'?{total:0,unknown:0}:saleValuation(filtered.map(i=>({quantity:sale.safeOnly?(sale.safety.get(i.id)?.safeToList??null):(sale.safety.get(i.id)?.owned??count(i.id)),price:sale.ducats[i.id]})),true),[page,filtered,sale.safeOnly,sale.safety,sale.ducats,snapshot,inventoryComplete]);
const initialLoading=!displayError&&(!catalogReady||(native&&reading&&!snapshot));
const isCompactList=page==='inventory'&&!arcaneCollection&&inventoryView.view==='compact';
const gridHostRef=useRef<HTMLDivElement|null>(null);
const [gridCols,setGridCols]=useState(()=>isCompactList?1:4);
useEffect(()=>{
 const kind:CardGridKind=page==='inventory'?(arcaneCollection?'arcaneCollection':inventoryView.view==='compact'?'inventoryCompact':'inventory'):'foundry';
 if(kind==='inventoryCompact'){
  setGridCols(computeCardGridColumns(0,kind,DEFAULT_CARD_GRID_GAP));
  return;
 }
 if(initialLoading)return;
 const node=gridHostRef.current;
 if(!node)return;
 const compute=()=>{
  const w=node.clientWidth||900;
  setGridCols(computeCardGridColumns(w,kind,DEFAULT_CARD_GRID_GAP));
 };
 compute();
 const observer=new ResizeObserver(compute);
 observer.observe(node);
 return()=>observer.disconnect();
},[page,category,arcaneCollection,inventoryView.view,initialLoading]);
const effectiveGridCols=isCompactList?1:Math.max(1,gridCols);
const displayEntries=useMemo(
 ()=>(page==='inventory'?inventoryRows:filtered.map(item=>({item,rank:null as number|null,count:null as number|null,key:item.id}))).slice(0,displayCount),
 [page,inventoryRows,filtered,displayCount],
);
const virtualRowCount=Math.ceil(displayEntries.length/effectiveGridCols);
const rowVirtualizer=useVirtualizer({
 count:virtualRowCount,
 getScrollElement:()=>(gridHostRef.current?.closest('.collectionWorldMain') as HTMLElement|null)??(gridHostRef.current?.closest('main') as HTMLElement|null),
 estimateSize:()=>page==='inventory'?(isCompactList?76:214):234,
 overscan:3,
 gap:isCompactList?6:12,
});
useEffect(()=>{
 rowVirtualizer.measure();
 gridHostRef.current?.querySelectorAll<HTMLElement>('.virtualGridRow').forEach(row=>rowVirtualizer.measureElement(row));
},[page,category,arcaneCollection,inventoryView.view,gridCols]);
useEffect(()=>{setShowAllMatches(false);},[page,category,filters,inventoryFilters,search,sale.saleMode,inventoryView.order,inventoryView.descending,foundrySort.order,foundrySort.descending,upgradeView]);

const {reduced,config:motionConfig}=useMotion();
const [headerScrolled,setHeaderScrolled]=useState(false);
const layoutRef=useRef<HTMLDivElement|null>(null);
useEffect(()=>{
 if(page==='mastery'||initialLoading){setHeaderScrolled(false);return;}
 const anchor=layoutRef.current;
 const scrollers=[anchor?.closest('.collectionWorldMain'),anchor?.closest('main')].filter((el,idx,arr):el is HTMLElement=>el instanceof HTMLElement&&arr.indexOf(el)===idx);
 if(!scrollers.length){setHeaderScrolled(false);return;}
 const sync=()=>{
  const next=scrollers.some(el=>el.scrollTop>4);
  setHeaderScrolled(prev=>prev===next?prev:next);
 };
 sync();
 scrollers.forEach(el=>el.addEventListener('scroll',sync,{passive:true}));
 return()=>{scrollers.forEach(el=>el.removeEventListener('scroll',sync));};
},[page,category,initialLoading]);
const [starPopId,setStarPopId]=useState<string|null>(null);
const [copiedId,setCopiedId]=useState<string|null>(null);
const copiedTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
useEffect(()=>()=>{if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);},[]);
function copyItemName(id:string,label:string){
 void copyCardNameAndAnnounce(label,en).then(ok=>{
  if(!ok)return;
  if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);
  setCopiedId(id);
  copiedTimerRef.current=setTimeout(()=>{copiedTimerRef.current=null;setCopiedId(cur=>cur===id?null:cur);},1200);
 });
}
const favoritePending=useRef(false);
async function toggleFavorite(id:string){
 if(favoritePending.current)return;
 const enabling=!(snapshot?.favorites.includes(id)??false);
 if(masteryQA&&!native){const next=structuredClone(snapshot??blank());next.favorites=next.favorites.includes(id)?next.favorites.filter(x=>x!==id):[...next.favorites,id];setQaSnapshot(next);publishSharedCollectionSnapshot(next as unknown as LiveCollection,accountScope);if(enabling&&!reduced)setStarPopId(id);return;}
 if(!native||!snapshot)return;
 favoritePending.current=true;setBusy(true);
 try{const current=await invoke<Snapshot>('set_collection_favorite',{id,enabled:enabling,expectedScope:snapshotScope(snapshot)});publishSharedCollectionSnapshot(current as unknown as LiveCollection,accountScope);if(enabling&&!reduced)setStarPopId(id);setError('');}catch(e){setError(String(e));}finally{favoritePending.current=false;setBusy(false);}
}
async function persist(next:Snapshot){if(masteryQA&&!native){setQaSnapshot(next);publishSharedCollectionSnapshot(next as unknown as LiveCollection,accountScope);return;}if(!native)throw new Error(L('请在桌面程序中保存','Save from the desktop application'));setBusy(true);try{const s=await invoke<Snapshot>('import_collection',{input:JSON.stringify(next),expectedScope:snapshot?snapshotScope(snapshot):accountScope});publishSharedCollectionSnapshot(s as unknown as LiveCollection,accountScope);setError('');}finally{setBusy(false);}}
async function importFile(file?:File){if(!file)return;try{if(file.size>10*1024*1024)throw new Error('10 MiB limit');await persist(JSON.parse(await file.text()));}catch(e){setError(String(e));}}
async function editEntry(i:Item,field:'count'|'rank',value:string){try{const n=value===''?null:Number(value);if(n!==null&&(!Number.isSafeInteger(n)||n<0))throw new Error('Invalid number');const s=structuredClone(snapshot??blank());s.source='manual';s.capturedAt=new Date().toISOString();const target=field==='count'?s.counts:s.ranks;if(n===null)delete target[i.id];else target[i.id]=n;await persist(s);}catch(e){setError(String(e));}}
const potential=planning.reduce((n,id)=>{const i=byId.get(id);const r=rank(id);return n+(i&&r!==null?Math.max(0,i.maxRank-r)*i.xpPerRank:0);},0);
const loadingTitle=page==='foundry'?L('正在加载铸造厂…','Loading Foundry…'):page==='inventory'?L('正在读取库存…','Loading inventory…'):L('正在加载精通数据…','Loading Mastery…');
return <InventorySaleContext.Provider value={sale.safety}><InventoryPriceContext.Provider value={activePrices}><InventoryPriceMetadataContext.Provider value={sale.priceMetadata}><InventoryDucatContext.Provider value={sale.ducats}><InventoryTradeContext.Provider value={activeTradeSlugs}>{page==='inventory'&&<div className="collectionToolbarHeader motionScrollHeader" data-scrolled={headerScrolled?'true':'false'}><InventoryToolbar en={en} category={category} onCategory={value=>{setCategory(value);setInventoryFilters(current=>inventoryCategoryFilters(current,value,value==='arcane'&&upgradeView.mode==='collection'));setInventoryView(current=>({...current,order:inventoryCategoryOrder(current.order,value) as InventoryOrder}));}} search={search} onSearch={value=>{setSearch(value);}} filters={inventoryFilters} onFilters={setInventoryFilters} order={arcaneCollection?upgradeView.order:inventoryView.order} onOrder={value=>{if(arcaneCollection)setUpgradeView(v=>({...v,order:value as 'remaining'|'name'|'amount'}));else setInventoryView(v=>({...v,order:value as InventoryOrder}));}} descending={arcaneCollection?!upgradeView.reverse:inventoryView.descending} onReverse={()=>{if(arcaneCollection)setUpgradeView(v=>({...v,reverse:!v.reverse}));else setInventoryView(v=>({...v,descending:!v.descending}));}} view={inventoryView.view} onView={view=>setInventoryView(v=>({...v,view}))} platinum={category==='sets'?setInventoryValue:category==='relics'?relicInventoryValue:category==='ducats'?ducatsTabTotals.platinum:sale.canValue?saleValue.total:null} priceUnknown={category!=='sets'&&category!=='relics'&&category!=='ducats'?saleValue.unknown:0} excludedIlliquid={category!=='sets'&&category!=='relics'&&category!=='ducats'?saleValue.illiquidCount:0} priceTimestamp={sale.priceState.snapshot?.fetchedAt} priceError={sale.priceState.error} ducats={category==='ducats'?ducatsTabTotals.ducats:saleParts&&sale.canValue?ducatValue.total:null} safeOnly={saleParts&&sale.safeOnly} modEquippedKnown={snapshot?.modUsedBy!=null} marketConnected={sale.marketConnected} quick={<>{saleParts?sale.controls:null}{category!=='ducats'&&<Suspense fallback={null}><InventoryListing items={items} en={en} defaultCategory={category} filteredIds={category==='component'?filtered.map(i=>i.id):undefined}/></Suspense>}</>} arcaneProgress={arcaneCollection} error={displayError}/></div>}{upgradePrices.progress&&<p role="status" className="inventoryPriceProgress">{L('正在核对各等级报价 ','Loading rank-specific prices ')}{upgradePrices.progress}</p>}{reading&&!initialLoading&&<div className="collectionReadStatus" role="status" aria-live="polite"><span className="collectionReadSpinner" aria-hidden="true"/><span>{L('正在同步库存…','Syncing inventory…')}</span></div>}<div className="collectionDataTools motionScrollHeader" data-scrolled={headerScrolled?'true':'false'} hidden={page==='mastery'||page==='inventory'}><div className="collectionTools compactTools">{page==='foundry'?<FoundryCategories category={category} onChange={setCategory} en={en}/>:<div className="categoryTabs">{[['all','infinity.png'],...(page==='inventory'?[['component','set.png'],['sets','set.png'],['mod','mods.png'],['arcane','arcane.png'],['resource','misc.png']]:[]),['warframe','warframe.png'],['primary','primary.png'],['secondary','pistol.png'],['melee','melee.png'],['amp','tenno.webp'],['archwing','arch.png'],['pet','companion.png']].map(([c,icon])=><button key={c} className={category===c?'selected':''} aria-label={L(({all:'全部',component:'部件',sets:'套装',mod:'MOD',arcane:'赋能',resource:'资源',warframe:'战甲',primary:'主武器',secondary:'副武器',melee:'近战',amp:'增幅器',archwing:'Archwing',pet:'同伴'} as Record<string,string>)[c]??c,'Category '+c)} title={L(({all:'全部',component:'部件',sets:'套装',mod:'MOD',arcane:'赋能',resource:'资源',warframe:'战甲',primary:'主武器',secondary:'副武器',melee:'近战',amp:'增幅器',archwing:'Archwing',pet:'同伴'} as Record<string,string>)[c]??c,c)} aria-pressed={category===c} onClick={()=>setCategory(c)}><img src={'/reference/ui/'+icon} alt=""/>{c==='all'?L('全部','All'):''}</button>)}</div>}<div className="foundryToolbarActions"><SearchInput id={searchId} className={"catalogSearch"+(search?" hasValue":"")} ariaLabel={L('搜索目录','Search catalog')} clearLabel={L('清空搜索','Clear search')} placeholder={L('搜索','Search')} value={search} onChange={value=>{setSearch(value);}}/>{page==='foundry'&&<div className="foundryOrdering"><button type="button" className="foundryOrderingDir" aria-label={foundrySort.descending?L('切换为升序','Switch to ascending'):L('切换为降序','Switch to descending')} title={foundrySort.descending?L('降序（点击切换升序）','Descending (click for ascending)'):L('升序（点击切换降序）','Ascending (click for descending)')} onClick={()=>setFoundrySort(s=>({...s,descending:!s.descending}))}><HamburgerMenuIcon style={{transform:foundrySort.descending?undefined:'rotate(180deg)'}}/></button><ThemeSelect label={L('铸造厂排序','Foundry ordering')} value={foundrySort.order} onChange={value=>{const order=value as FoundrySortKey;setFoundrySort({order,descending:defaultFoundrySortDescending(order)});}} options={[['name',L('名称','Name')],['ready',L('可制造优先','Ready to build')],['owned',L('拥有状态','Owned')],['mastered',L('精通状态','Mastered')],['masteryReq',L('段位需求','Mastery Req')]]}/></div>}<FoundryFilterTrigger filters={filters} open={filterPanelOpen} onToggle={()=>setFilterPanelOpen(v=>!v)} panelId={filterPanelId} en={en} showLabel={page==='foundry'} hidden={page==='inventory'&&category==='sets'} triggerRef={filterTriggerRef}/></div></div><FoundryFilterSummary filters={filters} onChange={next=>{setFilters(next);}} en={en}/>{displayError&&<p role="alert" className="notice">{displayError}</p>}
</div>{page==='foundry'&&<FoundryFilterPanel filters={filters} onChange={next=>{setFilters(next);}} open={filterPanelOpen} onClose={()=>{setFilterPanelOpen(false);filterTriggerRef.current?.focus();}} panelId={filterPanelId} en={en} hidden={page!=='foundry'} allowedKeys={arcaneCollection?['favorite']:undefined}/>}{initialLoading?<section className="collectionLoadingStage" role="status" aria-live="polite" aria-busy="true"><div className="collectionLoadingSkeletons motionSkeletonGrid" aria-hidden="true">{Array.from({length:6},(_,idx)=><div key={idx} className="motionSkeleton collectionLoadingSkeletonCard"/>)}</div><div className="collectionLoadingCard"><span className="collectionLoadingSpinner" aria-hidden="true"/><strong>{loadingTitle}</strong><small>{L('正在加载本地目录与实时库存','Loading catalog and inventory data')}</small></div></section>:<>{page==='mastery'&&<Suspense fallback={null}><Mastery items={items} snapshot={snapshot} en={en} busy={busy} onOpen={id=>{const i=byId.get(id);if(i){setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}}} onFavorite={id=>void toggleFavorite(id)}/></Suspense>}
{page==='inventory'&&(category==='mod'||category==='arcane')&&<div className="upgradeInventoryControls">{category==='mod'?<label><input type="checkbox" checked={upgradeView.onlyOwned} onChange={e=>setUpgradeView(v=>({...v,onlyOwned:e.target.checked}))}/>{L('仅已拥有','Only owned')}</label>:<><div className="inventoryArcaneModes" role="group" aria-label={L('赋能模式','Arcane mode')}>{(['collection','copies'] as const).map(mode=><button key={mode} aria-pressed={upgradeView.mode===mode} onClick={()=>setUpgradeView(v=>({...v,mode}))}>{mode==='collection'?L('收集进度','Collection progress'):L('已拥有副本','Owned copies')}</button>)}</div>{arcaneCollection&&<><div className="inventoryArcaneSummary"><strong>{arcaneSummary.unknown?'—':arcaneSummary.maxed+' / '+arcaneSummary.total} {L('已满级','maxed')}</strong><span>{arcaneSummary.unknown?L('部分进度待核实','Some progress unverified'):arcaneSummary.ready+' '+L('项可升满','ready to max')}</span></div><ThemeSelect label={L('赋能收集筛选','Arcane collection filter')} value={upgradeView.filter} onChange={value=>setUpgradeView(v=>({...v,filter:value as ArcaneProgressFilter}))} options={[['all',L('全部赋能','All Arcanes')],['incomplete',L('仍需收集','Still collecting')],['ready',L('可升至满级','Ready to max')],['maxed',L('已拥有满级','Max rank owned')],['missing',L('未拥有','Not owned')],['unknown',L('待核实','Unverified')]]}/><div className="inventoryOrdering"><button aria-label={L('反转赋能排序','Reverse arcane ordering')} onClick={()=>setUpgradeView(v=>({...v,reverse:!v.reverse}))}>{upgradeView.reverse?'↓':'↑'}</button><ThemeSelect label={L('赋能排序','Arcane ordering')} value={upgradeView.order} onChange={value=>setUpgradeView(v=>({...v,order:value as 'remaining'|'name'|'amount'}))} options={[['remaining',L('最接近完成','Closest to completion')],['name',L('名称','Name')],['amount',L('数量','Amount')]]}/></div></>}</>}</div>}
<div ref={layoutRef} className={page==='mastery'?'collectionLayout masteryDetailLayout':'collectionLayout'}>{page==='inventory'&&category==='sets'&&<Suspense fallback={null}><InventorySets items={byId} snapshot={snapshot} en={en} search={search} preferences={inventoryView} platform={sale.platform} rowFilter={row=>{const parent=row.set.parentId?byId.get(row.set.parentId):null;const n=parent?count(parent.id):null,r=parent?rank(parent.id):null;return matchesInventoryFilters(inventoryFilters,{itemOwned:n!==null&&n>0||(parent&&parent.maxRank>0&&r!==null&&r>=parent.maxRank)?true:n===null||(parent&&parent.maxRank>0&&r===null)?null:false,copies:row.ready,vaulted:parent?.vaulted??null,listed:sale.listedForItem(row.set.id,row.set.slug),prime:parent?.prime??null,favorite:!!parent&&!!snapshot?.favorites.includes(parent.id),price:row.price,completeSet:row.completion===null?null:row.completion===1});}} onTotals={setSetInventoryValue} onFavorite={id=>void toggleFavorite(id)} onOpen={id=>{const item=byId.get(id);if(item){setSelected(item);setInitialPart(null);setDetailMode('details');setQuantity(1);}}} busy={busy}/></Suspense>}{page==='inventory'&&category==='relics'&&<Suspense fallback={null}><InventoryRelics relics={mergedRelics} snapshot={snapshot} en={en} search={search} filters={inventoryFilters} preferences={inventoryView} listedBySlug={sale.listedBySlug} onTotals={setRelicInventoryValue}/></Suspense>}{page==='inventory'&&category==='ducats'&&<Suspense fallback={null}><DucatsCalculator items={items} byId={byId} snapshot={snapshot} counts={snapshot?.counts} favorites={snapshot?.favorites} currentDucats={snapshot?.playerProfile?.ducats} safety={sale.safety} ducatsMap={sale.ducats} prices={sale.prices} tradeSlugs={sale.tradeSlugs} inventoryParents={inventoryParents} describeName={describe} search={search} platform={sale.platform} en={en} onTotals={setDucatsTabTotals}/></Suspense>}{page!=='mastery'&&!(page==='inventory'&&['sets','relics','ducats'].includes(category))&&<div className="virtualGridSection"><div ref={gridHostRef} className="virtualGridContainer" style={displayEntries.length>0?{minHeight:rowVirtualizer.getTotalSize()}:undefined}>{(()=>{const vRows=rowVirtualizer.getVirtualItems();const rowsToRender=vRows.length>0?vRows:Array.from({length:Math.min(virtualRowCount,6)},(_,index)=>({index,start:index*(page==='inventory'?(isCompactList?82:226):246)}));return rowsToRender.map(vRow=>{const slice=displayEntries.slice(vRow.index*effectiveGridCols,(vRow.index+1)*effectiveGridCols);return <div key={vRow.index} data-index={vRow.index} ref={rowVirtualizer.measureElement} className={'virtualGridRow '+(page==='inventory'?'inventoryGrid'+(arcaneCollection?' inventoryArcaneCollection':inventoryView.view==='compact'?' inventoryCompact':''):'itemGrid')} style={{transform:`translateY(${vRow.start}px)`,gridTemplateColumns:`repeat(${effectiveGridCols},minmax(0,1fr))`}}>{slice.map(({item:i,rank:upgradeRank,count:upgradeCount,key},colIdx)=>{const flatIdx=vRow.index*effectiveGridCols+colIdx;const shouldStagger=!reduced&&motionConfig.pageTransitions&&flatIdx<8;if(page==='inventory'){const itemSlug=sale.tradeSlugs[i.id];const itemLiq=itemSlug?liquidityBySlug.get(itemSlug):undefined;const maxUpRank=i.category==='mod'?i.mod?.fusionLimit:i.arcane?.maximumRank;const prefillSell=upgradeRank===0?(itemLiq?.minR0??sale.prices[i.id]??null):(typeof maxUpRank==='number'&&maxUpRank>0&&upgradeRank===maxUpRank?(itemLiq?.minRMax??null):null);const nonUpAssessment=nonUpgradeLiquidity.get(i.id);const nonUpIlliquid=nonUpAssessment?isIlliquidAssessment(nonUpAssessment):false;const invCard=arcaneCollection?<ArcaneCollectionCard key={key} item={i} name={name(i)} progress={arcaneProgressById.get(i.id)!} en={en} onOpen={()=>{setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}}/>:<InventoryCard key={key} onQuote={upgradePrices.receive} liquidityVolume={itemLiq?.volume??null} liquidityBuyHint={itemLiq?.buyPrice??null} prefillSellHint={prefillSell} illiquid={nonUpIlliquid} illiquidTitle={nonUpAssessment&&nonUpIlliquid?formatIlliquidTooltip(nonUpAssessment,en):''} useDucanator={inventoryView.order==='ducanator'} vaulted={inventoryFacts(i).vaulted??null} upgradeRank={upgradeRank} compact={inventoryView.view==='compact'} favorite={!!snapshot?.favorites.includes(i.id)} canFavorite={!busy&&!!snapshot&&(native||masteryQA)} onFavorite={()=>void toggleFavorite(i.id)} item={i} mastered={isMastered(i)} name={name(i)} count={upgradeCount} en={en} progenitorBonuses={snapshot?.progenitorBonuses} modUsedBy={snapshot?.modUsedBy} foundryCraft={getInventoryCraftBadge(craftIndex,i.id,nowMs,en)} onOpen={()=>{setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}}/>;return shouldStagger?<div key={`${category}:${key}`} className="motionStaggerItem" style={{'--stagger-i':flatIdx,minWidth:0,display:'grid'} as import('react').CSSProperties}>{invCard}</div>:invCard;}
const craftStatus=page==='foundry'?craftIndex?.byItemId.get(i.id):undefined;
const hasClaimable=(craftStatus?.directClaimable??0)+(craftStatus?.partClaimable??0)>0;
const hasCrafting=(craftStatus?.directCrafting??0)+(craftStatus?.partCrafting??0)+(craftStatus?.directUnknown??0)+(craftStatus?.partUnknown??0)>0;
const soonestCraftingPartId=(()=>{
 const ids=craftStatus?.partItemIds.crafting;
 if(!ids?.length)return null;
 let bestId=ids[0];
 let bestMs=Number.POSITIVE_INFINITY;
 for(const partId of ids){
  const partStatus=craftIndex?.byItemId.get(partId);
  const ms=partStatus?.directNextCompletionMs??partStatus?.partNextCompletionMs??null;
  if(ms!==null&&ms<bestMs){bestMs=ms;bestId=partId;}
 }
 return bestId;
})();
const firstCraftingPartSec=soonestCraftingPartId?byId.get(soonestCraftingPartId)?.recipe?.seconds??null:null;
const estimatedCraftProgress=page==='foundry'?estimateCraftProgress({status:craftStatus,nowMs,en,recipeSeconds:i.recipe?.seconds??null,partRecipeSeconds:firstCraftingPartSec,category:i.category}):null;
const craftProgress=craftProgressStyle!=='off'?estimatedCraftProgress:null;
const formatPartNames=(ids:string[])=>ids.map(id=>name(byId.get(id))).join(en?', ':'、');
const cardCraftIcon=(()=>{
 if(!craftStatus)return null;
 if(craftStatus.directClaimable>0)return {phase:'claimable' as const,isPart:false,count:craftStatus.directClaimable,completionMs:null,totalSeconds:estimatedCraftProgress?.totalSeconds??null,percent:100,partNames:null};
 if(craftStatus.directCrafting>0)return {phase:'crafting' as const,isPart:false,count:craftStatus.directCrafting,completionMs:craftStatus.directNextCompletionMs,totalSeconds:estimatedCraftProgress?.totalSeconds??null,percent:estimatedCraftProgress?.percent??null,partNames:null};
 if(craftStatus.partClaimable>0)return {phase:'claimable' as const,isPart:true,count:craftStatus.partClaimable,completionMs:null,totalSeconds:estimatedCraftProgress?.totalSeconds??null,percent:100,partNames:formatPartNames(craftStatus.partItemIds.claimable)||null};
 if(craftStatus.partCrafting>0)return {phase:'crafting' as const,isPart:true,count:craftStatus.partCrafting,completionMs:craftStatus.partNextCompletionMs,totalSeconds:estimatedCraftProgress?.totalSeconds??null,percent:estimatedCraftProgress?.percent??null,partNames:formatPartNames(craftStatus.partItemIds.crafting)||null};
 if(craftStatus.directUnknown>0)return {phase:'unknown' as const,isPart:false,count:craftStatus.directUnknown,completionMs:null,totalSeconds:null,percent:null,partNames:null};
 if(craftStatus.partUnknown>0)return {phase:'unknown' as const,isPart:true,count:craftStatus.partUnknown,completionMs:null,totalSeconds:null,percent:null,partNames:formatPartNames(craftStatus.partItemIds.unknown)||null};
 return null;
})();
const cardFillStyle=(()=>{const base:Record<string,string|number>={};if(craftProgress&&craftProgressStyle==='card_fill')base['--craft-progress']=`${craftProgress.percent}%`;if(shouldStagger)base['--stagger-i']=flatIdx;return Object.keys(base).length?(base as import('react').CSSProperties):undefined;})();
return <article className={'itemCard visualCard '+i.category+(isMastered(i)?' mastered':'')+(count(i.id)!>0?' owned':'')+(hasClaimable?' claimable':hasCrafting?' crafting':'')+(craftProgress&&craftProgressStyle==='card_fill'?` hasCraftCardFill is-phase-${craftProgress.phase}`:'')+(craftProgress&&craftProgressStyle==='bar'?' hasCraftProgressBar':'')+(shouldStagger?' motionStaggerItem':'')} style={cardFillStyle} key={shouldStagger?`${category}:${i.id}`:i.id} tabIndex={0} aria-label={L('查看详情 ','Open details for ')+name(i)} onClick={e=>{if((e.target as HTMLElement).closest('button'))return;setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}} onKeyDown={e=>{if(e.target!==e.currentTarget||!['Enter',' '].includes(e.key))return;e.preventDefault();setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}}>
{craftProgress&&craftProgressStyle==='card_fill'&&<span className={'foundryCardFillLayer is-'+craftProgress.phase} aria-hidden="true"/>}
<div className="itemHeading"><button className={'favoriteButton'+(starPopId===i.id?' motionStarPop':'')} onAnimationEnd={()=>setStarPopId(cur=>cur===i.id?null:cur)} disabled={busy||!native||!snapshot} aria-label={L('收藏 ','Favorite ')+name(i)} onClick={()=>void toggleFavorite(i.id)}><img src={'/reference/ui/'+(snapshot?.favorites.includes(i.id)?'star2.png':'starEmpty.png')} alt=""/></button><button type="button" className={'itemName cardCopyName'+(copiedId===i.id?' is-copied':'')} title={L('点击复制名称：','Click to copy name: ')+name(i)} onClick={e=>{e.stopPropagation();copyItemName(i.id,name(i));}}>{name(i)}</button>{i.recipe&&<button type="button" className="foundryTreeAction" title={L('制造树','Crafting tree')} aria-label={L('制造树','Crafting tree')} onClick={()=>{setDetailMode('tree');setInitialPart(null);setSelected(i);setQuantity(1);}}><img src="/reference/ui/set.png" alt=""/></button>}</div>
<div className="visualCardBody"><div className="foundryArtworkWrap"><button className="itemArtwork" aria-label={L('详情 ','Details ')+name(i)} onClick={()=>{setDetailMode('details');setInitialPart(null);setSelected(i);setQuantity(1);}}><Artwork item={i}/></button>{onOpenShards&&i.category==='warframe'&&<FoundryShardBadges frames={snapshot?.archonShardFrames} itemId={i.id} en={en} onOpen={onOpenShards}/>}</div><div className="componentOrbs">{(i.displayParts??i.recipe?.parts??[]).map((p,n)=>{const c=byId.get(p.itemId);const amount=count(p.itemId);const partLabel=describePart(p.itemId);const hasOwnedRelics=(relicSources.get(p.itemId)?.length??0)>0;const orbCraft=page==='foundry'?getComponentCraftBadge(craftIndex,p.itemId,nowMs,en,true):null;const tooltipCraft=page==='foundry'?getComponentCraftBadge(craftIndex,p.itemId,nowMs,en,false):null;const orbCraftProgress=orbCraft?estimateCraftProgress({status:craftIndex?.byItemId.get(p.itemId),nowMs,en,recipeSeconds:c?.recipe?.seconds??null,category:c?.category}):null;const craftAria=orbCraft?` · ${orbCraft.phase==='claimable'?L('待领取','Ready to claim'):orbCraft.remainingText?L('锻造中 ','Crafting ')+orbCraft.remainingText:L('锻造中','In Foundry')}`:'';const openTooltip=(anchor:HTMLElement)=>{const partTradeSlug=activeTradeSlugs[p.itemId];const partMarketPrice=activePrices[p.itemId]??(partTradeSlug?(liquidityBySlug.get(partTradeSlug)?.minR0??null):null);partTooltip.show({anchor,parentId:i.id,partId:p.itemId,partName:partLabel,owned:amount,required:p.quantity,craft:tooltipCraft,relics:partRelicRows(p.itemId),partItem:c,parentItem:i,tradeSlug:partTradeSlug,marketPrice:partMarketPrice});};return <button key={p.itemId+n} type="button" className={'componentOrb '+(amount!==null&&amount>=p.quantity?'sufficient':'')+(orbCraft?' '+orbCraft.phase:'')} aria-label={`${partLabel} · ${L('拥有','Owned')}: ${amount===null?L('未知','Unknown'):amount} / ${p.quantity}${craftAria}`} onMouseEnter={e=>openTooltip(e.currentTarget)} onMouseLeave={()=>partTooltip.scheduleClose()} onFocus={e=>openTooltip(e.currentTarget)} onBlur={()=>partTooltip.scheduleClose()} onClick={()=>{partTooltip.dismiss();if(c){setDetailMode('details');setInitialPart(p.itemId);setSelected(i);setQuantity(1);}}}><Artwork item={c}/>{hasOwnedRelics&&<span className="relicAvailable" aria-hidden="true"><img src="/reference/ui/fissure.webp" alt=""/></span>}{orbCraft&&<FoundryOrbCraftIcon phase={orbCraft.phase} percent={orbCraftProgress?.percent??null}/>}{amount!==null&&amount>0&&<span className="orbCount">{compactCount(amount)}</span>}{amount!==null&&amount>=p.quantity&&<img className="ownedCheck" src="/reference/ui/tick.png" alt={L('数量满足','Sufficient')}/>}</button>;})}</div></div>
{craftProgress&&craftProgressStyle==='bar'&&<div className={'foundryCraftProgressBar is-'+craftProgress.phase} role="progressbar" aria-valuenow={craftProgress.percent} aria-valuemin={0} aria-valuemax={100} aria-label={craftProgress.phase==='claimable'?L('锻造完成，等待领取','Ready to claim'):L(`锻造进度 ${craftProgress.percent}%`,`Crafting ${craftProgress.percent}%`)}><div className="foundryCraftProgressMeta"><span>{craftProgress.phase==='claimable'?(craftProgress.isPart?L('部件待领取','Part ready'):L('待领取','Ready to claim')):(craftProgress.remainingText?(craftProgress.isPart?`${L('部件','Part')} · ${craftProgress.remainingText}`:craftProgress.remainingText):(craftProgress.isPart?L('部件锻造中','Part crafting'):L('锻造中','Crafting')))}</span><strong>{craftProgress.percent}%</strong></div><div className="foundryCraftProgressTrack"><span className="foundryCraftProgressFill" style={{width:`${craftProgress.percent}%`}}/></div></div>}
<div className="cardStatus">{isMastered(i)&&<img className="masteredLaurel" src="/reference/ui/mastered_laurel.png" alt={L('已精通','Mastered')} title={L('已精通','Mastered')}/>}{i.prime&&<span><img src={'/reference/ui/'+(i.vaulted===true?'vaulted.png':i.vaulted===false?'notVaulted.png':'question.png')} alt=""/>{i.vaulted===true?L('已入库','Vaulted'):i.vaulted===false?L('未入库','Unvaulted'):L('入库状态未知','Vault status unknown')}</span>}{(i.category==='warframe'&&!i.prime&&listFlag(snapshot?.helminth,i.id)===true)?<span className="foundryOwnership"><img src="/reference/ui/helminth.png" alt=""/>{L('已吞噬','Subsumed')}</span>:(count(i.id)!==null&&count(i.id)!>0)?<span className="foundryOwnership"><img src="/reference/ui/tick.png" alt=""/>{L('已拥有','Owned')}</span>:count(i.id)===null?<span className="foundryOwnership"><span title={L('尚未读取库存','Inventory unavailable')}>{L('库存未知','Unknown inventory')}</span></span>:null}{cardCraftIcon&&<FoundryCraftIcon phase={cardCraftIcon.phase} isPart={cardCraftIcon.isPart} count={cardCraftIcon.count} completionMs={cardCraftIcon.completionMs} totalSeconds={cardCraftIcon.totalSeconds} percent={cardCraftIcon.percent} partNames={cardCraftIcon.partNames} en={en}/>}{parentIndex.has(i.id)&&(()=>{const summary=upstreamSummary(i.id,parentIndex,id=>name(byId.get(id)),4);const previewText=summary.preview.map(e=>`${name(byId.get(e.itemId))}${e.quantity>1?` ×${e.quantity}`:''}`).join(en?', ':'、')+(summary.remaining>0?(en?`, +${summary.remaining} more`:` 等共 ${summary.count} 项`):'');return <button type="button" className="foundryUsedBadge" title={L('用于制造：','Used to craft: ')+previewText} aria-label={L('用于制造：','Used to craft: ')+previewText} onClick={e=>{e.stopPropagation();setDetailMode(i.recipe?'tree':'details');setInitialPart(null);setTreeHistory([]);setSelected(i);setQuantity(1);}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>{L('合成','Crafts')}{summary.count>1?' ×'+summary.count:''}</button>;})()}</div>
{page==='mastery'&&<label className="masterySelect"><input type="checkbox" checked={planning.includes(i.id)} onChange={e=>setPlanning(e.target.checked?[...planning,i.id]:planning.filter(id=>id!==i.id))}/>{rank(i.id)??'—'} / {i.maxRank} · {rank(i.id)===null?'—':Math.max(0,i.maxRank-rank(i.id)!)*i.xpPerRank} XP</label>}

</article>;})}</div>;});})()}</div>{!displayCount&&<p className="muted">{L('没有符合条件的条目','No matching items')}</p>}{resultsLimited&&<div className="afResultsMore"><span>{L('显示前 100 项匹配结果','Showing the first 100 matches')}</span><button onClick={()=>setShowAllMatches(true)}>{L('显示全部匹配结果','Show all matches')}</button></div>}</div>}<Suspense fallback={null}><AnimatePresence>{selected&&detailMode==='tree'&&<CraftingModal key="crafting-modal" snapshot={snapshot} counts={snapshot?.counts??{}} complete={inventoryComplete} plan={tree} items={byId} en={en} busy={treeBusy} error={treeError} onRetry={()=>setTreeAttempt(n=>n+1)} onClose={()=>{setSelected(null);setTreeHistory([]);}} quantity={quantity} onQuantity={setQuantity} backName={treeHistory.length?itemName(byId.get(treeHistory.at(-1)!),en):undefined} onBack={()=>{const previous=treeHistory.at(-1);if(previous){setTreeHistory(h=>h.slice(0,-1));setSelected(byId.get(previous)??null);setQuantity(1);}}} onOpenRelated={id=>{const next=byId.get(id);if(next?.recipe){setTreeHistory(h=>[...h,selected.id]);setSelected(next);setQuantity(1);}}}/>}</AnimatePresence></Suspense>
{selected&&detailMode==='details'&&<Suspense fallback={null}><ItemDetails snapshot={snapshot} key={selected.id+':'+(initialPart??'')} initialPart={initialPart} item={selected} items={byId} en={en} counts={snapshot?.counts??{}} complete={inventoryComplete} favorites={snapshot?.favorites??[]} actionError={error} canFavorite={!busy&&((native&&!!snapshot)||masteryQA)} onFavorite={id=>void toggleFavorite(id)} onClose={()=>setSelected(null)} onTree={()=>setDetailMode('tree')} onOpenRelated={id=>{const next=byId.get(id);if(next){setInitialPart(null);setTreeHistory([]);setSelected(next);setQuantity(1);}}}/></Suspense>}<FoundryPartTooltip target={partTooltip.target} en={en} mergedRelics={mergedRelics} relicMappings={relicMappings} snapshot={snapshot} resolveItemName={describePart} countOf={count} onKeepOpen={partTooltip.keepOpen} onScheduleClose={()=>partTooltip.scheduleClose()} onDismiss={partTooltip.dismiss} onViewDetails={(parentId,partId)=>{const parent=byId.get(parentId);if(parent){setDetailMode('details');setInitialPart(partId);setSelected(parent);setQuantity(1);}}}/></div></>}</InventoryTradeContext.Provider></InventoryDucatContext.Provider></InventoryPriceMetadataContext.Provider></InventoryPriceContext.Provider></InventorySaleContext.Provider>;
}
