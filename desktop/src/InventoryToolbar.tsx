import {useEffect,useRef,useState,type ReactNode} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {availableInventoryGroups,type InventoryFilters} from './inventoryFiltersModel';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {MotionNumber,TabPill,popoverMotionProps,useMotion} from './MotionProvider';
import {ChevronDownIcon,HamburgerMenuIcon} from '@radix-ui/react-icons';
import './inventoryToolbar.css';
export default function InventoryToolbar({en,category,onCategory,search,onSearch,filters,onFilters,order,onOrder,descending,onReverse,view,onView,platinum,ducats,safeOnly,quick,arcaneProgress=false,error,priceUnknown=0,excludedIlliquid=0,priceTimestamp,priceError,modEquippedKnown=true,marketConnected=true}:{en:boolean;category:string;onCategory:(category:string)=>void;search:string;onSearch:(text:string)=>void;filters:InventoryFilters;onFilters:(filters:InventoryFilters)=>void;order:string;onOrder:(order:string)=>void;descending:boolean;onReverse:()=>void;view:string;onView:(view:'cards'|'compact')=>void;platinum:number|null;ducats:number|null;safeOnly:boolean;quick?:ReactNode;arcaneProgress?:boolean;error?:string;priceUnknown?:number;excludedIlliquid?:number;priceTimestamp?:string;priceError?:string;modEquippedKnown?:boolean;marketConnected?:boolean}){
 const L=(zh:string,english:string)=>en?english:zh,[open,setOpen]=useState(false),[more,setMore]=useState(false),[wide,setWide]=useState(true),root=useRef<HTMLDivElement>(null),moreMenuRef=useRef<HTMLDivElement>(null);
 const motion = useMotion(); const {reduced} = motion;
 const groups=availableInventoryGroups(category,arcaneProgress),active=groups.filter(group=>!!filters[group.key]);
 const orderFilterNeedsLogin=!marketConnected&&!!filters.orderPlaced;
 useEffect(()=>{
  const target=root.current;
  if(!target)return;
  const observer=new ResizeObserver(()=>setWide(target.clientWidth>620));
  observer.observe(target);
  const closeMore=(event:PointerEvent)=>{
   if(!moreMenuRef.current?.contains(event.target as Node))setMore(false);
  };
  document.addEventListener('pointerdown',closeMore);
  return()=>{
   observer.disconnect();
   document.removeEventListener('pointerdown',closeMore);
  };
 },[]);
 useEscapeHandler(open||more,()=>{setOpen(false);setMore(false);});
 const categories=[['component','全部部件','All parts','infinity.png'],['relics','遗物','Relics','prime.png'],['mod','MOD','Mods','mods.png'],['resource','杂项','Misc','misc.png'],['arcane','赋能','Arcanes','arcane.png'],['sets','套装','Sets','set.png'],['ducats','杜卡德','Ducats','ducats.png']];
 const visibleCategories=wide?categories:[...categories.slice(0,3),categories.find(row=>row[0]===category&&!['component','relics','mod'].includes(category))??categories[3]];
 const hiddenCategories=categories.filter(row=>!visibleCategories.includes(row));
 const select=(value:string)=>{onCategory(value);setMore(false);setOpen(false);};
 const button=(row:string[],withPill=false)=><button type="button" className={'inventoryCategory'+(withPill?' motionTabBtn':'')+(category===row[0]?' selected':'')} key={row[0]} aria-pressed={category===row[0]} onClick={()=>select(row[0])}>{withPill&&category===row[0]&&<TabPill layoutId="inventory-cat-pill"/>}<img src={'/reference/ui/'+row[3]} alt=""/><span className="motionTabLabel">{L(row[1],row[2])}</span></button>;
 const chipTransition=reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}:{duration:0.15,ease:MOTION_EASE.outExpo};
 const panelTransition=reduced?{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}:{duration:0.16,ease:MOTION_EASE.outExpo};
 return <div className="inventoryControlsV3" ref={root}>
  <header className="inventoryHeaderV3">
   <h1>{L('库存','Inventory')}</h1>
   {!arcaneProgress&&<div className="inventoryTotalsV3">
    <div><img src="/reference/ui/platinum.png" alt=""/><span><small>{safeOnly?L('可挂售价值','Value to list'):L('预估价值','Estimated value')}</small><strong title={[priceTimestamp?L('报价时间：','Prices fetched: ')+new Date(priceTimestamp).toLocaleString():'',priceUnknown?L('缺价物品种类：','Unpriced item types: ')+priceUnknown:'',excludedIlliquid?L(`已排除 ${excludedIlliquid} 种低流通/无成交物品`,`Excluded ${excludedIlliquid} illiquid / low-volume items`):'',priceError??''].filter(Boolean).join(' · ')}>{platinum!==null?<MotionNumber value={platinum} prefix={priceUnknown>0?'≥ ':undefined} format={{maximumFractionDigits:2}} locales={en?'en':'zh-CN'}/>:'—'}</strong></span></div>
    {(category==='component'||category==='ducats')&&<div><img src="/reference/ui/ducats.png" alt=""/><span><small>{category==='ducats'?L('计划兑换','Planned Ducats'):L('杜卡德','Ducats')}</small><strong>{ducats!==null?<MotionNumber value={ducats} format={{maximumFractionDigits:0}} locales={en?'en':'zh-CN'}/>:'—'}</strong></span></div>}
   </div>}
  </header>
  <div className="inventoryToolbarV3">
   <div className="inventoryCategoriesV3">
    {visibleCategories.map(row=>button(row,true))}
    {!wide&&<div className="inventoryMore" ref={moreMenuRef}>
     <button type="button" aria-haspopup="menu" aria-expanded={more} onClick={()=>setMore(!more)}><span>{L('更多','More')}</span><ChevronDownIcon className="inventoryMoreChevron" aria-hidden="true"/></button>
     <AnimatePresence>{more&&<m.div key="inventory-more-menu" role="menu" {...popoverMotionProps(motion,'bottom')}>{hiddenCategories.map(row=>button(row,false))}</m.div>}</AnimatePresence>
    </div>}
   </div>
   <div className="inventoryToolbarActions">
    <SearchInput className="inventorySearchV3" ariaLabel={L('搜索库存','Search inventory')} clearLabel={L('清空库存搜索','Clear inventory search')} placeholder={L('搜索','Search')} value={search} onChange={onSearch}/>
    {groups.length>0&&<div className="inventoryFilterV3">
     <button type="button" className={(active.length?'active ':'')+(open?'open':'')} aria-expanded={open} aria-controls="inventory-filter-panel" onClick={()=>setOpen(!open)}><img src="/reference/ui/filter.png" alt=""/><span>{L('筛选','Filters')}</span>{active.length>0&&<b>{active.length}</b>}</button>
    </div>}
    {category!=='ducats'&&<div className="inventoryOrderingV3">
     <button type="button" aria-label={L('反转排序','Reverse ordering')} title={descending?L('从高到低','Highest first'):L('从低到高','Lowest first')} onClick={onReverse}><HamburgerMenuIcon style={{transform:descending?undefined:"rotate(180deg)"}}/></button>
     <ThemeSelect label={L('库存排序','Inventory ordering')} value={order} onChange={onOrder} options={(arcaneProgress?[['remaining',L('最接近完成','Closest to completion')],['name',L('名称','Name')],['amount',L('数量','Amount')]]:[['name',L('名称','Name')],['platPrice',L('白金','Platinum')],...(category==='component'?[['ducats',L('杜卡德','Ducats')]]:[]),['amount',L('数量','Amount')],...(category==='component'?[['ducanator',L('杜卡德 / 白金','Ducanator')]]:[]),...(category==='sets'?[['complete',L('套装完整度','Set completion')]]:[])])} />
    </div>}
    {category!=='ducats'&&<div className="inventoryViewSwitchV3">
     {(['cards','compact'] as const).map(v=><button type="button" className="motionTabBtn" aria-label={v==='cards'?L('卡片视图','Card view'):L('紧凑列表','Compact list')} aria-pressed={view===v} key={v} onClick={()=>onView(v)}>{view===v&&<TabPill layoutId="inventory-view-pill"/>}<svg viewBox="0 0 24 24"><path d={v==='cards'?'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z':'M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1'}/></svg></button>)}
    </div>}
   </div>
  </div>
  <AnimatePresence initial={false}>
   {open&&groups.length>0&&<m.div key="inventory-filter-panel" id="inventory-filter-panel" className="inventoryFilterPanelV3" role="region" aria-label={L('筛选库存','Filter inventory')} initial={reduced?{opacity:0}:{opacity:0,y:-6,clipPath:'inset(0 0 100% 0 round 10px)'}} animate={reduced?{opacity:1}:{opacity:1,y:0,clipPath:'inset(0 0 0% 0 round 10px)'}} exit={reduced?{opacity:0}:{opacity:0,y:-4,clipPath:'inset(0 0 100% 0 round 10px)'}} transition={panelTransition}>
    <div className="inventoryFilterHeader">
     <strong>{L('筛选库存','Filter inventory')}{active.length>0&&<span>{active.length}</span>}</strong>
     <div className="inventoryFilterHeaderActions">
      {active.length>0&&<button type="button" className="inventoryFilterReset" onClick={()=>onFilters({})}>{L('重置全部','Reset all')}</button>}
      <button type="button" className="inventoryFilterClose" onClick={()=>setOpen(false)}><span aria-hidden="true">×</span><span>{L('关闭筛选','Close filters')}</span></button>
     </div>
    </div>
    <div className="inventoryFilterBody">
     {groups.map((group,idx)=><fieldset key={group.key} className="inventoryFilterGroup motionStaggerItem" style={{'--stagger-i':idx} as import('react').CSSProperties}>
      <legend><span className="inventoryFilterGroupHeading"><span className={'inventoryFilterSymbol inventoryFilterSymbol-'+group.key} aria-hidden="true"/><span>{L(group.zh,group.en)}</span></span></legend>
      {group.key==='equipped'&&!modEquippedKnown&&<small className="inventoryFilterFieldHint">{L('当前快照未包含装备状态','Equipment status unavailable in current snapshot')}</small>}
      {group.key==='orderPlaced'&&orderFilterNeedsLogin&&<small className="inventoryFilterFieldHint warning" role="status">{L('请登录 warframe.market 以核实挂单状态','Sign in to warframe.market to filter by listed orders')}</small>}
      <div className="inventoryFilterOptions">
       {group.options.map(([value,zh,english])=><button type="button" key={value} aria-pressed={filters[group.key]===value} onClick={()=>{const next={...filters};if(next[group.key]===value)delete next[group.key];else next[group.key]=value;onFilters(next);}}>{L(zh,english)}</button>)}
      </div>
     </fieldset>)}
    </div>
   </m.div>}
  </AnimatePresence>
  {quick}
  <AnimatePresence initial={false}>
   {active.length>0&&<m.div key="inventory-filter-chips" className="inventoryFilterChipsV3" initial={reduced?{opacity:0}:{opacity:0,y:-4}} animate={{opacity:1,y:0}} exit={reduced?{opacity:0}:{opacity:0,y:-4}} transition={chipTransition}>
    <AnimatePresence initial={false}>
     {active.map(group=><m.button type="button" key={group.key} initial={reduced?{opacity:0}:{opacity:0,scale:0.94}} animate={{opacity:1,scale:1}} exit={reduced?{opacity:0}:{opacity:0,scale:0.94}} transition={chipTransition} onClick={()=>{const next={...filters};delete next[group.key];onFilters(next);}}><small>{L(group.zh,group.en)}</small><span>{L(...group.options.find(row=>row[0]===filters[group.key])!.slice(1) as [string,string])}</span><i>×</i></m.button>)}
    </AnimatePresence>
    <button type="button" className="clear" onClick={()=>onFilters({})}>{L('清空筛选','Clear filters')}</button>
   </m.div>}
  </AnimatePresence>
  {orderFilterNeedsLogin&&<p className="inventoryFilterHint" role="status">{L('请登录 warframe.market 以核实挂单状态','Sign in to warframe.market to filter by listed orders')}</p>}
  {error&&<p className="inventoryControlError" role="alert">{error}</p>}
 </div>;
}
