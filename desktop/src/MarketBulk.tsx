import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,popoverMotionProps,useMotion} from './MotionProvider';
import {useEscapeHandler} from './escapeStack';
import {alecaBulkPrice,alecaCacheableSlug,type AlecaPublicPrice} from './marketAlecaModel';
import {useMarketPreferences} from './MarketPreferences';
import {readMarketBook,saveMarketBook} from './marketPreferencesModel';
import {useMarketBulkDialog} from './marketBulkDialog';
import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import Artwork from './Artwork';
import type {ImageItem} from './artworkModel';
import MarketIcon from './MarketIcon';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {isMarketSessionResetError,native} from './api';
import {marketWriteDefinitelyRejected} from './marketActions';
import type {MarketSession} from './MarketAccount';
import {MarketBulkRunner,buildBulkPlan,canUseGroupVisibility,groupVisibilityResults,isGroupEndpointUnsupported,matchingBulkPrice,sameBulkContext,type BulkItem,type BulkAction,type BulkContext,type BulkOrder,type BulkPlan,type BulkResult,type BulkQuote} from './marketBulkModel';
import './marketBulk.css';
type Row=Record<string,any>;
const BULK_OPTION_ICONS:Record<BulkAction,string>={prices:'/reference/ui/platinum.png',show:'/reference/ui/wfMarketIcon.png',hide:'/reference/ui/wfMarketIconBW.png',fix:'/reference/ui/warning.png',delete:'/reference/ui/close.png'};
const decodeOrders=(value:unknown,en=false):BulkOrder[]=>{if(Array.isArray(value))return value;if(value&&typeof value==='object'&&Array.isArray((value as Row).sell)&&Array.isArray((value as Row).buy))return [...(value as Row).sell,...(value as Row).buy];throw Error(en?'Order response format changed; refresh and retry':'订单响应格式变化');};
export default function MarketBulk({session,platform,rows,filtered,marketFor,artworkFor,label,owned,disabled,disabledReason,onRunning,onRefresh}:{session:MarketSession;platform:string;rows:Row[];filtered:Row[];marketFor:(order:Row)=>Row|undefined;artworkFor?:(order:Row)=>Row|undefined;label:(order:Row)=>string;owned:(order:Row,fresh?:Row)=>number|null;disabled:boolean;disabledReason?:string;onRunning:(running:boolean)=>void;onRefresh:()=>Promise<void>}){
 const {preferences}=useMarketPreferences(); const motion = useMotion(), { reduced } = motion;
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const hasFilteredSubset=filtered.length!==rows.length;
 const [menuOpen,setMenuOpen]=useState(false),[menuAction,setMenuAction]=useState<BulkAction|null>(null);const menuRoot=useRef<HTMLDivElement>(null),menuToggle=useRef<HTMLButtonElement>(null);
 useEscapeHandler(menuOpen,()=>{setMenuOpen(false);menuToggle.current?.focus();});
 useEffect(()=>{if(!menuOpen)return;const outside=(e:PointerEvent)=>{if(!menuRoot.current?.contains(e.target as Node))setMenuOpen(false);};document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('pointerdown',outside);};},[menuOpen]);
 const [priceSource,setPriceSource]=useState('');
 const [action,setAction]=useState<BulkAction>('prices'),[scope,setScope]=useState<'all'|'filtered'>('all'),[plan,setPlan]=useState<BulkPlan|null>(null),[results,setResults]=useState<BulkResult[]>([]),[preparing,setPreparing]=useState(false),[cancellingPrepare,setCancellingPrepare]=useState(false),[running,setRunning]=useState(false),[cancelling,setCancelling]=useState(false),[historyView,setHistoryView]=useState(false),[error,setError]=useState(''),[prepared,setPrepared]=useState(0);
 const activeScope:'all'|'filtered'=hasFilteredSubset?scope:'all',targetRows=activeScope==='filtered'?filtered:rows;
 const labels:Record<BulkAction,string>={prices:L('更新为最新价格','Update prices to latest'),show:activeScope==='filtered'?L('显示筛选订单','Show filtered orders'):L('显示全部订单','Show all orders'),hide:activeScope==='filtered'?L('隐藏筛选订单','Hide filtered orders'):L('隐藏全部订单','Hide all orders'),fix:L('按库存匹配数量','Match quantities to inventory'),delete:activeScope==='filtered'?L('移除筛选订单','Remove filtered orders'):L('移除全部订单','Remove all orders')};
 const statuses:Record<string,string>={pending:L('待执行','Pending'),running:L('执行中','Running'),succeeded:L('成功','Succeeded'),unchanged:L('未变','Unchanged'),skipped:L('跳过','Skipped'),failed:L('失败','Failed'),uncertain:L('结果待核实','Uncertain'),cancelled:L('未执行','Cancelled')};
 const context:BulkContext={accountId:session.connected?session.accountId??'':'',platform},contextRef=useRef(context);contextRef.current=context;
 const runner=useRef<MarketBulkRunner|null>(null),generation=useRef(0),alive=useRef(true),lock=useRef(false);
 const scopeKey=JSON.stringify(context);
 const dialog=useMarketBulkDialog(!!plan,running,()=>{setPlan(null);setResults([]);});
 useEffect(()=>{generation.current++;runner.current?.cancel();setPlan(null);setResults([]);setPreparing(false);setError('');},[scopeKey]);
 useEffect(()=>{alive.current=true;const cancel=()=>{generation.current++;runner.current?.cancel();setPlan(null);setResults([]);};window.addEventListener('market-session-changed',cancel);window.addEventListener('myframe-account-changed',cancel);return()=>{alive.current=false;cancel();window.removeEventListener('market-session-changed',cancel);window.removeEventListener('myframe-account-changed',cancel);onRunning(false);};},[]);
 const wait=async()=>{};
 const request=(ctx:BulkContext,action:string,key='',body:Row={},forceRefresh=false)=>invoke<{data:unknown;fetchedAt:string}>('market_request_scoped',{action,key,platform:ctx.platform,body,expectedAccount:ctx.accountId,expectedPlatform:ctx.platform,forceRefresh}).catch(error=>{if(isMarketSessionResetError(error))window.dispatchEvent(new Event('market-session-changed'));throw error;});
 async function prepare(selectedAction:BulkAction=action,selectedScope=scope){
  const action=selectedAction,scope=selectedScope;
  if(lock.current||disabled||!native||!context.accountId)return;lock.current=true;setPreparing(true);setCancellingPrepare(false);setError('');setPrepared(0);setPriceSource(preferences.bulkOrderPriceSource);setPlan(null);setResults([]);setHistoryView(false);onRunning(true);
  const run=++generation.current,ctx={...context},current=()=>alive.current&&run===generation.current&&sameBulkContext(ctx,contextRef.current);
  try{
   const latest=decodeOrders((await request(ctx,'mine')).data,en);if(!current())return;
   const requested=new Set((scope==='all'?rows:filtered).map(o=>o.id));
   const inventory=action==='fix'?await invoke<Row|null>('load_collection'):null;
   if(!current())return;
   const selected=scope==='all'?latest:latest.filter(o=>requested.has(o.id)),prices=new Map<string,number|null>(),counts=new Map<string,number|null>(),books=new Map<string,BulkQuote[]>(),bookTimes=new Map<string,string>(),bookErrors=new Set<string>(),priceErrors=new Set<string>(),ownIds=new Set(latest.map(o=>o.id));
   const alecaPrices=new Map<string,AlecaPublicPrice>();
   if(action==='prices'&&preferences.bulkOrderPriceSource==='aleca-public'){
    if(ctx.platform!=='pc')throw Error(L('Aleca公开缓存源仅确认PC，请切换实时来源','Aleca public cache only supports PC; switch to live quotes'));
    const slugs=[...new Set(selected.map(order=>marketFor(order)?.slug).filter((s):s is string=>typeof s==='string'&&!!s&&alecaCacheableSlug(s)))];
    for(let i=0;i<slugs.length;i+=200){if(!current())return;const reply=await invoke<AlecaPublicPrice[]>('market_aleca_prices',{slugs:slugs.slice(i,i+200),platform:ctx.platform});if(!current())return;for(const price of reply)alecaPrices.set(price.slug,price);}
   }else if(action==='prices'&&preferences.bulkOrderPriceSource==='live'){
    const slugs=[...new Set(selected.map(order=>marketFor(order)?.slug).filter((s):s is string=>typeof s==='string'&&!!s))];
    let nextIndex=0;
    const worker=async()=>{
     while(current()){
      const idx=nextIndex++;
      if(idx>=slugs.length)return;
      const slug=slugs[idx];
      try{
       const reply=await request(ctx,'book',slug,{},true),rows=decodeOrders(reply.data,en) as BulkQuote[];
       if(!current())return;
       books.set(slug,rows);
       bookTimes.set(slug,reply.fetchedAt||new Date().toISOString());
       saveMarketBook(localStorage,slug,ctx.platform,rows,reply.fetchedAt);
      }catch{
       books.set(slug,[]);
       bookErrors.add(slug);
      }
      if(current())setPrepared(n=>n+1);
     }
    };
    await Promise.all(Array.from({length:Math.min(3,slugs.length)},worker));
    if(!current())return;
   }
   for(const order of selected){
    if(!current())return;
    if(action==='prices'&&preferences.bulkOrderPriceSource==='aleca-public'){
     const item=marketFor(order),price=alecaPrices.get(item?.slug??''),maxRank=item?.maxRank==null?null:Number(item.maxRank);prices.set(order.id,alecaBulkPrice(order,price,maxRank));if(price)bookTimes.set(item!.slug,price.fetchedAt);
    }else if(action==='prices'){
     const slug=marketFor(order)?.slug;
     if(slug&&!books.has(slug)&&preferences.bulkOrderPriceSource==='local-cache'){
      try{const cached=readMarketBook<BulkQuote>(localStorage,slug,ctx.platform);if(!cached)throw Error(L('没有新鲜本地缓存','No fresh local cache'));books.set(slug,cached.rows);bookTimes.set(slug,cached.fetchedAt);}catch{books.set(slug,[]);bookErrors.add(slug);}
     }
     if(slug&&bookErrors.has(slug))priceErrors.add(order.id);
     prices.set(order.id,slug?matchingBulkPrice(order,books.get(slug)??[],ownIds,ctx.accountId):null);
    }else if(action==='fix')counts.set(order.id,inventory?owned(order,inventory):null);
    if(current()&&preferences.bulkOrderPriceSource!=='live')setPrepared(n=>n+1);
   }
   if(!current())return;
   const next=buildBulkPlan(action,selected,latest,ctx,{id:crypto.randomUUID(),createdAt:new Date().toISOString(),label,prices,priceErrors,owned:counts,scope});
   if(action==='prices')for(const item of next.items){const slug=marketFor(item.order)?.slug;item.source=(preferences.bulkOrderPriceSource==='aleca-public'?L('Aleca公开缓存报价','Aleca public cache'):preferences.bulkOrderPriceSource==='local-cache'?L('本地最近报价缓存','Local quote cache'):L('WFM 实时报价','WFM live quotes'))+' · '+(bookTimes.get(slug??'')??L('无可用报价','No quote available'));if(preferences.bulkOrderPriceSource==='local-cache'&&priceErrors.has(item.order.id))item.reason=L('本地缓存缺失或已过期，未生成改价','Local cache missing or expired; price unchanged');}
   setPlan(next);
  }catch(e){if(current())setError(String(e));}finally{lock.current=false;if(alive.current){setPreparing(false);setCancellingPrepare(false);onRunning(false);}}
 }
 async function execute(){
  if(!plan||session.verified!==true||historyView||lock.current||!sameBulkContext(plan.context,contextRef.current))return;lock.current=true;setRunning(true);setCancelling(false);setError('');onRunning(true);
  const task=new MarketBulkRunner();runner.current=task;const run=generation.current;
  const historyKey='myframe.marketBulk.history.v1:'+JSON.stringify([plan.context.accountId,plan.context.platform]);
  let lastPersistedAt=0,lastResults:BulkResult[]|null=null,persistedLatest=false;
  const persistResults=(value:BulkResult[])=>{try{localStorage.setItem(historyKey,JSON.stringify({plan,results:value}));lastPersistedAt=Date.now();persistedLatest=true;}catch{if(alive.current&&run===generation.current)setError(L('任务结果无法保存在本地，请保留当前页面核对','Could not save task results locally; keep this page open to review'));}};
  const publish=(value:BulkResult[])=>{lastResults=value;persistedLatest=false;const isTerminal=value.every(r=>r.status!=='pending'&&r.status!=='running');if(isTerminal||Date.now()-lastPersistedAt>=1500)persistResults(value);if(alive.current&&run===generation.current)setResults(value);};
  let cachedInventory:Row|null=null,inventoryDirty=false,stopCollectionListener:(()=>void)|null=null;
  try{
   if(plan.action==='fix'){
    if(native)stopCollectionListener=await listen('collection-updated',()=>{inventoryDirty=true;}).catch(()=>null);
    inventoryDirty=false;
    cachedInventory=await invoke<Row|null>('load_collection');
   }
   let fallbackToPerOrder=false;
   if(canUseGroupVisibility(plan)){
    publish(groupVisibilityResults(plan,'running',''));
    try{
     await request(plan.context,'update_group','all',{visible:plan.action==='show'});
     if(alive.current&&run===generation.current){
      publish(groupVisibilityResults(plan,'succeeded',L('市场已返回成功回执（整组）','Market confirmed (group)')));
     }
    }catch(err){
     if(isGroupEndpointUnsupported(err)){
      if(task.isCancelled()||!alive.current||run!==generation.current||!sameBulkContext(plan.context,contextRef.current)){
       if(alive.current&&run===generation.current){
        publish(groupVisibilityResults(plan,'cancelled',L('未执行；已完成变更保留','Not run; completed changes kept')));
       }
      }else{
       fallbackToPerOrder=true;
      }
     }else if(alive.current&&run===generation.current){
      publish(groupVisibilityResults(plan,marketWriteDefinitelyRejected(err)?'failed':'uncertain',String(err)));
      setError(String(err));
     }
    }
   }
   if(!canUseGroupVisibility(plan)||fallbackToPerOrder){
    await task.run(plan,{context:()=>contextRef.current,wait,read:async()=>decodeOrders((await request(plan.context,'mine')).data,en),validate:async item=>{if(plan.action!=='fix')return null;if(inventoryDirty){inventoryDirty=false;cachedInventory=await invoke<Row|null>('load_collection');}const available=cachedInventory?owned(item.order,cachedInventory):null;return available!==item.inventoryOwned?L('库存或账号已变化，请重新预览','Inventory or account changed; preview again'):null;},write:item=>request(plan.context,item.action!,item.order.id,item.body),publish});
   }
   if(alive.current&&run===generation.current)try{await onRefresh();}catch(e){setError(L('任务已停止；刷新订单失败：','Task stopped; failed to refresh orders: ')+String(e));}
  }catch(e){if(alive.current&&run===generation.current)setError(String(e));}finally{stopCollectionListener?.();if(lastResults&&!persistedLatest)persistResults(lastResults);lock.current=false;if(alive.current){setRunning(false);setCancelling(false);onRunning(false);}}
 }
 function showHistory(){try{const saved=JSON.parse(localStorage.getItem('myframe.marketBulk.history.v1:'+JSON.stringify([context.accountId,context.platform]))??'null');if(!saved?.plan||!sameBulkContext(saved.plan.context,context)||!Array.isArray(saved.plan.items)||saved.plan.items.length>5000||!Array.isArray(saved.results)||!Object.hasOwn(labels,saved.plan.action))throw Error(L('没有可显示的本账号任务结果','No saved task results for this account'));setHistoryView(true);setPriceSource(saved.plan.items.some((i:BulkItem)=>i.source?.startsWith('Aleca公开缓存')||i.source?.startsWith('Aleca public cache'))?'aleca-public':saved.plan.items.some((i:BulkItem)=>i.source?.startsWith('本地最近报价缓存')||i.source?.startsWith('Local quote cache'))?'local-cache':'live');setPlan(saved.plan);setResults(saved.results);}catch(e){setError(String(e));}}
 const changed=plan?.items.filter(i=>i.action).length??0,finished=historyView||results.length>0&&!running;
 const priceHint=plan?.action==='prices'?priceSource==='aleca-public'?L('Aleca 公开缓存 · 仅0级/满级及支持规格','AlecaFrame cache · supported ranks and variants'):priceSource==='local-cache'?L('本地缓存 · 15分钟内相同规格游戏中深度参考价','Local cache · matching in-game depth reference, under 15 minutes old'):L('WFM 实时相同规格游戏中深度参考价（全语言卖家）','Live WFM · matching in-game depth reference (all locales)'):plan?.action==='fix'?L('只减少超出本次库存的卖单数量，不增加挂单','Only reduce sell quantities to current inventory'):L('核对下列变更后执行','Review these changes before applying');
 return <div className="marketBulk marketBulkToolbar" ref={menuRoot}><button ref={menuToggle} type="button" className="itemDetailsButton marketToolbarButton" title={disabled?disabledReason:undefined} aria-expanded={menuOpen} disabled={disabled||preparing||running} onClick={()=>{setMenuOpen(!menuOpen);setMenuAction(null);}}><img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>{L('批量操作','Bulk actions')}</button>
 <AnimatePresence>{menuOpen&&<m.div key="market-bulk-menu" className="marketBulkMenu" {...popoverMotionProps(motion,'bottom')}><div className="marketBulkHeading"><strong className="marketBulkHeadingTitle"><img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>{activeScope==='filtered'?L('当前筛选订单','Filtered orders'):L('全部订单','All orders')}</strong><button className="marketIconButton" aria-label={L('关闭批量操作','Close bulk actions')} onClick={()=>{setMenuOpen(false);menuToggle.current?.focus();}}><MarketIcon name="close"/></button></div>{hasFilteredSubset&&<div className="marketBulkScope" role="group" aria-label={L('作用范围','Scope')}><button type="button" aria-pressed={activeScope==='all'} onClick={()=>{setScope('all');setMenuAction(null);}}>{L('全部','All')} ({rows.length})</button><button type="button" aria-pressed={activeScope==='filtered'} onClick={()=>{setScope('filtered');setMenuAction(null);}}>{L('当前筛选','Filtered')} ({filtered.length})</button></div>}<p>{activeScope==='filtered'?L('仅作用于当前筛选匹配的订单','Only includes listings matching current filters'):L('包含当前筛选之外的订单','Includes listings outside your current filters')}</p>{menuAction===null?<>{(Object.keys(labels) as BulkAction[]).map(key=><button className={'marketBulkOption'+(key==='delete'?' danger':'')} key={key} disabled={!native||!context.accountId||!targetRows.length} onClick={()=>setMenuAction(key)}><img className="marketBulkOptionImg" src={BULK_OPTION_ICONS[key]} alt=""/><span>{labels[key]}</span><MarketIcon name="arrow"/></button>)}</>:<div className="marketBulkConfirmation"><strong>{labels[menuAction]}?</strong><p>{L(({prices:'根据设置中的报价来源更新订单价格；无匹配报价的订单将跳过。数量和可见性保持不变。',show:activeScope==='filtered'?'让当前筛选的订单在 warframe.market 上可见。':'让全部订单在 warframe.market 上可见。',hide:activeScope==='filtered'?'保留当前筛选的订单，对其他玩家隐藏。':'保留订单，对其他玩家隐藏。',fix:'将卖单数量减少到最新库存数量；库存为零时移除卖单。',delete:activeScope==='filtered'?'从 warframe.market 删除当前筛选的订单。':'从 warframe.market 删除全部订单。'})[menuAction],({prices:'Match prices using the source selected in Settings. Orders without matching quotes are skipped. Quantities and visibility stay the same.',show:activeScope==='filtered'?'Make filtered orders visible on warframe.market.':'Make every order visible on warframe.market.',hide:activeScope==='filtered'?'Keep filtered listings, but hide them from other players.':'Keep your listings, but hide them from other players.',fix:'Reduce sell quantities to the copies in your latest inventory. Remove sell orders with no copies left.',delete:activeScope==='filtered'?'Delete the filtered orders from warframe.market.':'Delete every order from warframe.market.'})[menuAction])}</p><div><button className="itemDetailsButton" onClick={()=>setMenuAction(null)}>{L('返回','Back')}</button><button className={'itemDetailsButton '+(menuAction==='delete'?'marketDanger':'marketPrimary')} onClick={()=>{setAction(menuAction);setScope(activeScope);setMenuOpen(false);void prepare(menuAction,activeScope);}}>{L('预览变更','Preview changes')}</button></div></div>}</m.div>}</AnimatePresence>
 {preparing&&<span className="marketBulkPrep" role="status"><img className="marketBulkWmIcon" src="/reference/ui/wfMarketIcon.png" alt=""/><span>{cancellingPrepare?L('取消中，等待当前读取结束','Cancelling…'):L('正在读取最新订单 / 报价','Reading current orders / quotes')} · {prepared}</span><button disabled={cancellingPrepare} onClick={()=>{generation.current++;setCancellingPrepare(true);}}>{L('取消','Cancel')}</button></span>}{error&&!plan&&<span role="alert">{error}</span>}{createPortal(<AnimatePresence>{plan&&<m.div key="market-bulk-modal" className="marketBulkShade" {...modalBackdropProps(motion)}><m.section ref={dialog} role="dialog" aria-modal="true" aria-label={L('批量订单预览','Bulk order preview')} className="marketBulkDialog" {...modalPanelProps(motion)}>
  <header className="marketBulkDialogHeader">
   <div className="marketBulkBrand"><img src={BULK_OPTION_ICONS[plan.action]} alt=""/></div>
   <div className="marketBulkTitleGroup">
    <h2>{labels[plan.action]}</h2>
    <div className="marketBulkMetaPills">
     <span className="marketBulkMetaPill is-account"><img src="/reference/ui/wfMarketIcon.png" alt=""/>{session.ingameName??plan.context.accountId} · {plan.context.platform.toUpperCase()}</span>
     <span className="marketBulkMetaPill">{L(plan.items.length+' 条订单',plan.items.length+' orders')}</span>
     <span className="marketBulkMetaPill is-accent">{L(changed+' 项变更',changed+' changes')}</span>
     {historyView&&<span className="marketBulkMetaPill">{L('历史核对','History')}</span>}
    </div>
   </div>
   <button className="marketBulkCloseBtn" disabled={running} aria-label={L('关闭批量任务','Close bulk task')} onClick={()=>{setPlan(null);setResults([]);}}>×</button>
  </header>
  <p className="marketBulkSubtitle">{priceHint}</p>
  {plan.action==='delete'&&<div className="marketBulkWarningBanner" role="alert"><img src="/reference/ui/warning.png" alt=""/><span>{L('下列订单将从 Warframe.market 下架。','These orders will be removed from Warframe.market.')}</span></div>}
  <div className="marketBulkRows"><table><thead><tr><th>{L('订单','Order')}</th><th>{L('当前','Current')}</th><th>{L('计划','Planned')}</th><th>{L('状态','Status')}</th></tr></thead><tbody>{plan.items.map((item,index)=>{const result=results[index];const rawArt=artworkFor?.(item.order);const art:ImageItem|undefined=rawArt&&typeof rawArt.id==='string'?(rawArt as ImageItem):undefined;const statusKey=result?.status??(item.action?'pending':'skipped');return <tr key={item.order.id}>
   <td><div className="marketBulkItemCell">{art?<div className="marketBulkThumb"><Artwork item={art}/></div>:null}<div className="marketBulkItemInfo"><strong>{item.label}</strong><small><span className={'marketBulkTypeTag '+(item.order.type==='sell'?'is-sell':'is-buy')}>{item.order.type==='sell'?L('卖出','Sell'):L('买入','Buy')}</span><span>{item.order.id}</span></small></div></div></td>
   <td className="marketBulkNumCell"><span className="marketBulkPtVal">{item.order.platinum}<img className="marketBulkPtIcon" src="/reference/ui/platinum.png" alt=""/></span> · ×{item.order.quantity} · {item.order.visible===false?L('隐藏','Hidden'):L('显示','Visible')}</td>
   <td className="marketBulkNumCell" title={item.source}>{item.action==='delete'?<span className="marketBulkPlanRemove">{L('下架','Remove')}</span>:item.body.platinum!=null?<span className="marketBulkPtVal is-planned">{item.body.platinum}<img className="marketBulkPtIcon" src="/reference/ui/platinum.png" alt=""/></span>:item.body.quantity!=null?'×'+item.body.quantity:item.body.visible!==undefined?item.body.visible?L('显示','Show'):L('隐藏','Hide'):<span className="marketBulkMuted">{item.reason}</span>}</td>
   <td className={'bulkStatus '+statusKey} title={result?.message??item.source}><span className={'marketBulkStatusPill is-'+statusKey}>{result?statuses[result.status]:item.action?L('待执行','Pending'):L('跳过','Skipped')}</span>{result?.message&&<small>{result.message}</small>}</td>
  </tr>;})}</tbody></table></div>
  {error&&<p className="marketBulkError" role="alert">{error}</p>}
  {results.length>0&&<div role="status" className="marketBulkSummary">{['succeeded','unchanged','skipped','failed','uncertain','cancelled'].map(status=>{const count=results.filter(r=>r.status===status).length;return <span key={status} className={'marketBulkSummaryChip is-'+status+(count===0?' is-zero':'')}>{statuses[status]} {count}</span>;})}</div>}
  <footer className="marketBulkDialogFooter"><span>{L('取消会保留已完成变更；写请求结果不明时停止，不自动重试。','Completed changes are kept if cancelled. Uncertain writes stop the task without retrying.')}</span><div className="marketBulkFooterActions">{running?<button className="marketBulkBtn is-danger" disabled={cancelling} onClick={()=>{setCancelling(true);runner.current?.cancel();}}>{cancelling?L('取消中，等待当前请求结束','Cancelling…'):L('取消剩余任务','Cancel remaining')}</button>:finished?<button className="marketBulkBtn is-primary" onClick={()=>{setPlan(null);setResults([]);}}>{L('完成','Done')}</button>:<><button className="marketBulkBtn" onClick={()=>setPlan(null)}>{L('返回','Back')}</button><button className={'marketBulkBtn '+(plan.action==='delete'?'is-danger':'is-primary')} disabled={!changed||session.verified!==true||disabled||!sameBulkContext(plan.context,contextRef.current)} onClick={()=>void execute()}><img className="marketBulkBtnIcon" src="/reference/ui/wfMarketIcon.png" alt=""/>{L('执行 '+changed+' 项变更','Apply '+changed+' changes')}</button></>}</div></footer>
 </m.section></m.div>}</AnimatePresence>,document.body)}</div>;
}
