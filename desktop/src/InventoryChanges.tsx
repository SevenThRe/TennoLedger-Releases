import PanelIcon from './PanelIcon';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {useTranslation} from 'react-i18next';
import {useAccounts} from './AccountProvider';
import {useMarketSession} from './MarketAccount';
import {native} from './api';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import {craftingNames} from './itemNames';
import {searchText} from './searchText';
import {useMarketPrices} from './useMarketPrices';
import {rivenInventoryRefresh} from './rivenInventoryRefresh';
import type {DetailItem} from './ItemDetails';
import InventoryChangeQuote from './InventoryChangeQuote';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {harrowChassisId,parseInventoryChanges,inventoryChangeRows,inventoryChangeTotals,type InventoryChangesData,type ChangeView,type ChangeQuote} from './inventoryChangesModel';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import {MotionNumber,TabPill,modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import {MOTION_DURATIONS,MOTION_SPRINGS} from './motionModel';
import './inventoryChanges.css';
const empty:InventoryChangesData={revision:0,pending:{}};
const CHANGE_VIEWS:readonly {key:ChangeView;zh:string;en:string}[]=[
 {key:'parts',zh:'部件',en:'Parts'},
 {key:'mod',zh:'MOD',en:'Mods'},
 {key:'arcane',zh:'赋能',en:'Arcanes'},
 {key:'all',zh:'全部',en:'All'},
];
export default function InventoryChanges(){
 const {scope}=useAccounts(),session=useMarketSession(),platform=session.platform??'pc',marketPriceState=useMarketPrices(),{i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const motion = useMotion(); const {reduced} = motion;
 const snapshot=useCollectionSnapshot();
 const qa=import.meta.env.DEV&&!native&&new URLSearchParams(location.search).get('qa')==='delta';
 const [stored,setStored]=useState({scope,value:empty}),[error,setError]=useState(''),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[compact,setCompact]=useState(false),[query,setQuery]=useState(''),[view,setView]=useState<ChangeView>('parts'),[limit,setLimit]=useState(60),[reload,setReload]=useState(0);
 const [catalog,setCatalog]=useState<Map<string,DetailItem>>(new Map()),[ducats,setDucats]=useState<Record<string,number>>({}),[slugs,setSlugs]=useState<Record<string,string>>({}),[metadataReady,setMetadataReady]=useState(false),[metadataError,setMetadataError]=useState(''),[metadataAttempt,setMetadataAttempt]=useState(0),[quotes,setQuotes]=useState<Record<string,ChangeQuote>>({});
 const [noticeDismissed,setNoticeDismissed]=useState(false);
 useEffect(()=>setNoticeDismissed(false),[scope,stored.value.revision]);
 const data=stored.scope===scope?stored.value:empty,pendingCount=Object.keys(data.pending).length,harrows=data.pending[harrowChassisId]?.quantity??0;
 const quoteContext=JSON.stringify([scope,platform,open]),quoteContextRef=useRef(quoteContext);quoteContextRef.current=quoteContext;
 const end=useRef<HTMLDivElement>(null),scroll=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null),modalRef=useRef<HTMLElement>(null),generation=useRef(0),ackPending=useRef(false),scopeRef=useRef(scope);scopeRef.current=scope;
 useEffect(()=>{generation.current++;ackPending.current=false;setBusy(false);setOpen(false);setQuery('');setView('parts');setStored({scope,value:empty});setQuotes({});setError('');},[scope]);
 useEffect(()=>{
  const expectedScope=scope;const reader=rivenInventoryRefresh(async()=>{
   if(native)return parseInventoryChanges(await invoke('inventory_changes',{expectedScope}));
   if(qa){const response=await fetch('/qa/inventory-changes.json');if(!response.ok)throw Error('Delta fixture unavailable');return parseInventoryChanges(await response.json());}
   return empty;
  },value=>{if(scopeRef.current===expectedScope)setStored({scope:expectedScope,value});},()=>{},message=>{if(scopeRef.current===expectedScope)setError(message);});
  const refresh=()=>void reader.refresh();refresh();const off=native?listen('collection-updated',refresh):null;
  return()=>{reader.dispose();void off?.then(f=>f());};
 },[scope,reload,qa]);
 const shouldLoad=(open||pendingCount>0)&&!metadataReady;
 useEffect(()=>{if(!shouldLoad)return;let alive=true;setMetadataError('');void Promise.all([fetchJsonCached<{items?:DetailItem[]}>('/catalog.json','Item metadata unavailable'),fetchJsonCached<Record<string,string>>('/inventory-tradables.json','Item metadata unavailable'),fetchJsonCached<{ducats?:Record<string,number>}>('/sale-crafting-index.json','Item metadata unavailable')]).then(([c,m,d])=>{if(!Array.isArray(c.items)||!m||typeof m!=='object')throw Error('Item metadata invalid');if(alive){setCatalog(new Map(c.items.map((i:DetailItem)=>[i.id,i])));setSlugs(m);setDucats(d.ducats??{});setMetadataReady(true);}}).catch(e=>{if(alive)setMetadataError(String(e));});return()=>{alive=false;};},[shouldLoad,metadataAttempt]);
 useEscapeHandler(open,()=>{setOpen(false);});
 useFocusTrap(open,modalRef,{autoFocus:false,restoreFocus:false});
 useEffect(()=>{generation.current++;setQuotes({});if(!open)return;const previous=document.activeElement as HTMLElement|null;close.current?.focus();return()=>{previous?.focus();};},[open,scope,platform]);
 useEffect(()=>()=>{generation.current++;},[]);
 const rowsByView=useMemo(()=>({
  parts:inventoryChangeRows(data,catalog,slugs,'parts'),
  mod:inventoryChangeRows(data,catalog,slugs,'mod'),
  arcane:inventoryChangeRows(data,catalog,slugs,'arcane'),
  all:inventoryChangeRows(data,catalog,slugs,'all'),
 }),[data,catalog,slugs]);
 const marketNames=useMemo(()=>{
  const rows=new Map((marketPriceState.snapshot?.rows??[]).map(row=>[row.slug,row]));
  const zh:Record<string,string>={},eng:Record<string,string>={};
  for(const [id,slug] of Object.entries(slugs)){
   const row=rows.get(slug);
   if(row?.i18n['zh-hans']?.name)zh[id]=row.i18n['zh-hans'].name;
   if(row?.i18n.en?.name)eng[id]=row.i18n.en.name;
  }
  return {zh,en:eng};
 },[marketPriceState.snapshot,slugs]);
 const describeZh=useMemo(()=>craftingNames(catalog,false,marketNames.zh),[catalog,marketNames.zh]);
 const describeEn=useMemo(()=>craftingNames(catalog,true,marketNames.en),[catalog,marketNames.en]);
 const describe=en?describeEn:describeZh;
 const rows=rowsByView[view];
 const visible=useMemo(()=>rows.filter(row=>{const item=catalog.get(row.id);return searchText(query,describeEn(row.id),describeZh(row.id),item?.name??'',item?.zh??'',row.id);}),[rows,query,catalog,describeEn,describeZh]);
 const partRows=rowsByView.parts,partCopies=partRows.reduce((sum,row)=>sum+row.quantity,0);
 const totals=useMemo(()=>inventoryChangeTotals(visible,quotes,ducats,platform),[visible,quotes,ducats,platform]);
 useEffect(()=>{setLimit(60);if(scroll.current)scroll.current.scrollTop=0;},[query,view,open,compact]);
 useEffect(()=>{if(!open||!end.current)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))setLimit(n=>Math.min(visible.length,n+60));},{root:scroll.current,rootMargin:'160px'});observer.observe(end.current);return()=>observer.disconnect();},[open,limit,visible.length]);
 async function acknowledge(){if(ackPending.current)return;ackPending.current=true;const request=++generation.current,expectedScope=scope,revision=data.revision;setBusy(true);setError('');try{if(native){await invoke('acknowledge_inventory_changes',{revision,expectedScope});const next=parseInventoryChanges(await invoke('inventory_changes',{expectedScope}));if(request===generation.current&&scopeRef.current===expectedScope)setStored({scope:expectedScope,value:next});}else if(qa)setStored({scope:expectedScope,value:{...empty,revision:revision+1}});if(request===generation.current&&scopeRef.current===expectedScope)setOpen(false);}catch(e){if(request===generation.current&&scopeRef.current===expectedScope)setError(String(e));}finally{if(request===generation.current){ackPending.current=false;setBusy(false);}}}
 const format=(n:number)=>n.toLocaleString(en?'en':'zh-CN',{maximumFractionDigits:1});
 const numberLocale=en?'en':'zh-CN';
 const showErrorNotice=!pendingCount&&!open&&!!error;
 const showNotice=pendingCount>0&&metadataReady&&partCopies>0&&!noticeDismissed&&!open;
 const noticeMotion=reduced
  ?{initial:{opacity:0},animate:{opacity:1},exit:{opacity:0},transition:{duration:MOTION_DURATIONS.t1Fade,ease:'easeOut' as const}}
  :{initial:{opacity:0,x:-14,y:8},animate:{opacity:1,x:0,y:0},exit:{opacity:0,x:-10,y:6},transition:MOTION_SPRINGS.panel};
 const changesModal=<AnimatePresence>{open&&<m.div key="changes-modal-shade" className="inventoryChangesShade" onMouseDown={e=>{if(e.button===0&&e.target===e.currentTarget)setOpen(false);}} {...modalBackdropProps(motion)}><m.section ref={modalRef} className="inventoryChangesModal" role="dialog" aria-modal="true" aria-label={L('新增物品','New items')} {...modalPanelProps(motion)}>
 <header><h2>{L('发现新物品','New items found')}</h2><div className="inventoryChangeHeaderActions"><div className="inventoryChangeViewSwitch"><button className="motionTabBtn" title={L('卡片视图','Card view')} aria-label={L('卡片视图','Card view')} aria-pressed={!compact} onClick={()=>setCompact(false)}>{!compact&&<TabPill layoutId="inventory-changes-view-pill" className="motionTabPill inventoryChangeTabPill"/>}<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg></button><button className="motionTabBtn" title={L('紧凑列表','Compact list')} aria-label={L('紧凑列表','Compact list')} aria-pressed={compact} onClick={()=>setCompact(true)}>{compact&&<TabPill layoutId="inventory-changes-view-pill" className="motionTabPill inventoryChangeTabPill"/>}<svg viewBox="0 0 24 24"><path d="M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1"/></svg></button></div><button ref={close} onClick={()=>setOpen(false)} aria-label={L('关闭新增物品','Close new items')}><PanelIcon name="close"/></button></div></header>
 <div className="inventoryChangesBody">{!error&&!metadataError&&<div className="inventoryChangesToolbar"><div className="inventoryChangesTabs" role="group" aria-label={L('新增物品分类','New item category')}>{CHANGE_VIEWS.map(tab=>{const count=rowsByView[tab.key].length;return <button key={tab.key} type="button" className="motionTabBtn" aria-pressed={view===tab.key} onClick={()=>setView(tab.key)}>{view===tab.key&&<TabPill layoutId="inventory-changes-cat-pill" className="motionTabPill inventoryChangeCatPill"/>}<span>{L(tab.zh,tab.en)}</span>{count>0&&<small>{format(count)}</small>}</button>;})}</div><SearchInput className={'inventoryChangesSearch'+(query?' hasValue':'')} value={query} onChange={setQuery} placeholder={L('搜索物品名称 / ID','Search name / ID')} ariaLabel={L('搜索新增物品','Search new items')} clearLabel={L('清空搜索','Clear search')}/></div>}{metadataReady&&!error&&!metadataError&&<div className="inventoryChangesOverview"><div><strong>{totals.copies===0&&totals.unknownEquivalent>0?<>+<MotionNumber value={totals.unknownEquivalent} format={{maximumFractionDigits:1}} locales={numberLocale}/> {L('基础等价份数','rank-zero equivalents')}</>:<><MotionNumber value={totals.copies} format={{maximumFractionDigits:1}} locales={numberLocale}/> {L('新增件数','new copies')}{totals.unknownEquivalent>0&&<> · +{format(totals.unknownEquivalent)} {L('基础等价份数','rank-zero equivalents')}</>}</>}</strong><span>{format(totals.itemTypes)} {L('种物品','different items')}</span></div><div className="inventoryChangesTotals"><div title={totals.unpriced?L('部分物品价格未知','Some item prices are unknown'):undefined}><img src="/reference/ui/platinum.png" alt=""/><span>{L('预估价值','Estimated value')}<strong>{totals.platinum===null?'—':<MotionNumber value={totals.platinum} format={{maximumFractionDigits:1}} locales={numberLocale}/>}</strong></span></div><div><img src="/reference/ui/ducats.png" alt=""/><span>{L('杜卡德','Ducats')}<strong>{totals.ducats===null?'—':<MotionNumber value={totals.ducats} format={{maximumFractionDigits:1}} locales={numberLocale}/>}</strong></span></div></div></div>}
 {error||metadataError?<div className="inventoryChangesEmpty" role="alert"><h3>{L('新增物品读取失败',"Items couldn't be loaded")}</h3><p>{L('请重新读取最近发现的物品','Try loading your latest finds again')}</p><button type="button" className="inventoryChangeRetry" onClick={()=>{setError('');setReload(n=>n+1);setMetadataAttempt(n=>n+1);}}>{L('重试','Try again')}</button><details><summary>{L('错误详情','Error details')}</summary>{error||metadataError}</details></div>:<div ref={scroll} className={'inventoryChangesRows'+(compact?' compact':'')}>{visible.slice(0,limit).map(row=>{const item=catalog.get(row.id),expectedQuoteContext=quoteContext,expectedScope=scope;const displayName=item?describe(row.id):(row.id.split('/').at(-1)??row.id),displayNameEn=item?describeEn(row.id):(row.id.split('/').at(-1)??row.id);const owned=!row.upgraded&&snapshot?(snapshot.counts[row.id]??(snapshot.complete?0:null)):null;const ducatEach=!row.upgraded&&Number.isSafeInteger(ducats[row.id])?ducats[row.id]:null;return <article key={row.key}>
 <div className="inventoryChangeArtwork"><Artwork item={item}/></div><div className="inventoryChangeIdentity"><strong title={item?displayName:row.id}>{displayName}</strong><div className="inventoryChangeMeta"><span>{owned===null?'—':format(owned)} {L('持有','owned')}</span><span className="inventoryChangeGained">+{format(row.quantity)} {row.unknownEquivalent?L('基础等价份数','rank-zero equivalents'):L('新增','new')}</span>{row.upgraded&&<span>{L('等级','Rank')} {row.rank??'—'}</span>}</div></div>
 <div className="inventoryChangeCardFooter"><div className="inventoryChangeValues"><InventoryChangeQuote key={JSON.stringify([scope,platform,row.key])} row={row} slug={slugs[row.id]} platform={platform} en={en} viewport={scroll} onQuote={(key,value)=>{if(scopeRef.current===expectedScope&&quoteContextRef.current===expectedQuoteContext)setQuotes(old=>({...old,[key]:value}));}}/><div className={'inventoryChangeDucats'+(ducatEach===null||ducatEach===0?' is-empty':'')}><span>{L('每件杜卡德','Ducats each')}</span><strong>{ducatEach===null||ducatEach===0?'—':format(ducatEach)}<img src="/reference/ui/ducats.png" alt=""/></strong></div></div>{item&&slugs[row.id]&&(!row.upgraded||row.rank!==null)&&<button className="inventoryChangeTrade" onClick={()=>{setOpen(false);window.dispatchEvent(new CustomEvent('myframe-open-market',{detail:{id:row.id,slug:slugs[row.id],name:displayName,englishName:displayNameEn,platform,...(row.upgraded?{rank:row.rank}:{})}}));}}>{L('交易','Trade')}<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>}</div></article>;})}{visible.length>limit&&<div ref={end} aria-hidden="true"/>}{!visible.length&&(!metadataReady&&!metadataError?<div className="motionSkeletonGrid" role="status" aria-label={L('读取物品目录…','Loading item catalog…')}>{Array.from({length:6},(_,idx)=><div key={idx} className="motionSkeleton motionSkeletonCard"/>)}</div>:<p role="status">{L('没有符合条件的条目','No matching items')}</p>)}</div>}</div>
 <footer><span>{harrows>0&&<>{L('另外获得：','Also found: ')}<strong>{format(harrows)} {L('个 Harrow 机体蓝图','Harrow chassis blueprints')}</strong></>}</span><div className="inventoryChangeFooterActions"><button className="inventoryChangeLater" onClick={()=>setOpen(false)}>{L('稍后查看','Continue later')}</button><button className="inventoryChangeMarkSeen" disabled={busy||!pendingCount||!!error||!metadataReady} title={L('标记本次全部分类的新增记录为已读','Mark new records in every category as read')} onClick={()=>void acknowledge()}><svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>{busy?L('处理中…','Working…'):L('标记为已读','Mark as seen')}</button></div></footer>
 </m.section></m.div>}</AnimatePresence>;
 return <><AnimatePresence>{showErrorNotice&&<m.button key="changes-error-notice" className="inventoryChangesNotice" onClick={()=>setOpen(true)} {...noticeMotion}>{L('新增物品读取失败','New items unavailable')}</m.button>}{showNotice&&<m.div key="changes-notice" className="inventoryChangesNotice" {...noticeMotion}><button className="inventoryChangesOpen" onClick={()=>setOpen(true)}><span className="inventoryChangesNoticeIcon"><PanelIcon name="arbitration"/></span><span><strong>{metadataReady?format(partCopies):'…'} {L('件新增物品','new items found')}</strong><small>{L('查看物品','Review items')} →</small></span></button><button className="inventoryChangesNoticeClose" aria-label={L('关闭新增提示','Dismiss new items notice')} onClick={()=>setNoticeDismissed(true)}><PanelIcon name="close"/></button></m.div>}</AnimatePresence>{typeof document!=='undefined'?createPortal(changesModal,document.body):changesModal}</>;
}

