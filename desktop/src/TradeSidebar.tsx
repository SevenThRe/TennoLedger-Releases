import {useMarketPrices,warmMarketPrices} from './useMarketPrices';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {showErrorToast,showSuccessToast} from './appToast';
import {tradeSearch} from './tradeSearch';
import {openMarketLogin,marketReadFailure} from './marketLoginNavigation';
import {useAccounts} from './AccountProvider';
import {useRef} from 'react';
import QuoteOrderComposer from './QuoteOrderComposer';
import {useMarketPreferences} from './MarketPreferences';
import {useEffect,useMemo,useState,type ReactNode} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {TabPill,useMotion} from './MotionProvider';
import {MOTION_DURATIONS} from './motionModel';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import {hasBackendErrorCode} from './backendErrorModel';
import {useMarketSession} from './MarketAccount';
import {consumePendingInventoryTrade,inventoryTradeEvent,inventoryTradeTarget,type InventoryTradeTarget} from './inventoryTrade';
import {marketWhisper,orderComparisonPrice} from './marketModel';
import {sidebarQuotes,sidebarEmptyReason,quoteLocale,quotePlatform} from './sidebarQuotesModel';
import {loadUpgradeBook} from './upgradeQuotes';
import {fetchJsonCached} from './staticDataCache';
import {ChevronLeftIcon} from '@radix-ui/react-icons';
import MarketIcon from './MarketIcon';
import Artwork from './Artwork';
import './tradeSidebar.css';
import './tradeSidebarParity.css';
type Order=Record<string,any>;
export function TradeQuoteView({target,orders,en,onCopy,mode='sell'}:{target:InventoryTradeTarget;orders:Order[];en:boolean;onCopy:(text:string)=>void|Promise<void>;mode?:'sell'|'buy'}){
 const {preferences}=useMarketPreferences(),{reduced}=useMotion(),[copied,setCopied]=useState(''),[flashRowId,setFlashRowId]=useState('');
 const flashTimer=useRef<ReturnType<typeof setTimeout>|null>(null),flashFrame=useRef<number|null>(null);
 const quotes=sidebarQuotes(orders,target,preferences.marketInGameOnly).filter(row=>row.type===mode);
 const clearFlash=()=>{if(flashTimer.current){clearTimeout(flashTimer.current);flashTimer.current=null;}if(flashFrame.current!==null){cancelAnimationFrame(flashFrame.current);flashFrame.current=null;}};
 useEffect(()=>{setCopied('');setFlashRowId('');clearFlash();return clearFlash;},[target.slug,mode]);
 function markCopied(id:string){
  setCopied(id);
  clearFlash();
  setFlashRowId('');
  flashFrame.current=requestAnimationFrame(()=>{
   flashFrame.current=null;
   setFlashRowId(id);
   flashTimer.current=setTimeout(()=>{setFlashRowId('');flashTimer.current=null;},360);
  });
 }
 return <div className="quoteListings">{quotes.map(row=>{const isCopied=copied===row.id;return <button type="button" className={'quoteListing'+(flashRowId===row.id?' motionCopyFlash':'')} key={row.id} title={en?'Copy in-game whisper':'复制游戏内私聊'} onClick={()=>{void Promise.resolve(onCopy(marketWhisper(target.englishName,row))).then(()=>markCopied(row.id)).catch(()=>{});}}><span className="quoteTrader"><span className="quoteIdentity"><strong title={row.user.ingameName}>{row.user.ingameName}</strong><small className="quotePlatform" data-platform={row.user.platform??target.platform??'pc'}>{quotePlatform(row.user.platform??target.platform??'pc')}</small><small className="quoteRegion">{quoteLocale(row.user.locale)}</small></span><span className="quoteMeta"><small className={'quotePresenceBadge '+row.user.status}><i/>{row.user.status==='ingame'?(en?'In game':'游戏中'):row.user.status==='online'?(en?'Online':'在线'):(en?'Offline':'离线')}</small><small>{row.quantity} {mode==='sell'?(en?'available':'可用'):(en?'wanted':'需求')}</small></span></span><span className="quoteAmount"><strong>{row.platinum}<img src="/reference/ui/platinum.png" alt={en?'Platinum':'白金'}/></strong>{(row.perTrade??1)>1&&<small>{en?'Pack of ':'每组 '}{row.perTrade}</small>}</span><span className={'quoteCopy'+(isCopied?' copied':'')}><AnimatePresence mode="wait" initial={false}><m.span key={isCopied?'check':'copy'} className="quoteCopyIcon" initial={reduced?{opacity:0}:{opacity:0,scale:0.7}} animate={{opacity:1,scale:1}} exit={reduced?{opacity:0}:{opacity:0,scale:0.75}} transition={reduced?{duration:MOTION_DURATIONS.t1Fast}:{type:'spring',stiffness:560,damping:30,mass:0.6}}><MarketIcon name={isCopied?'check':'copy'}/></m.span></AnimatePresence><small>{isCopied?(en?'Copied':'已复制'):(en?'Whisper':'私聊')}</small></span></button>;})}{!quotes.length&&<div className="tradeQuoteEmpty">{sidebarEmptyReason(orders,target,mode,en)}</div>}</div>;
}
type SidebarProps={children:ReactNode;fissures?:ReactNode;tradeContent?:ReactNode;onBack?:()=>void};
type PanelState={target:InventoryTradeTarget|null;tab:'timers'|'fissures'|'trade';mode:'sell'|'buy'};
const panelStates=new Map<string,PanelState>();
export default function TradeSidebar(props:SidebarProps){const {scope}=useAccounts();return <AccountTradeSidebar key={scope} {...props} scope={scope}/>;}
function AccountTradeSidebar({children,fissures,tradeContent,onBack,scope}:SidebarProps&{scope:string}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh,session=useMarketSession(),{preferences}=useMarketPreferences();
 const [target,setTarget]=useState<InventoryTradeTarget|null>(()=>panelStates.get(scope)?.target??null),[tab,setTab]=useState<'timers'|'fissures'|'trade'>(()=>panelStates.get(scope)?.tab??'timers'),[mode,setMode]=useState<'sell'|'buy'>(()=>panelStates.get(scope)?.mode??'sell'),[revision,setRevision]=useState(0);
 const marketPrices=useMarketPrices(target?.platform??session.platform);
 const [result,setResult]=useState<{key:string;orders:Order[];fetchedAt:string}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),[searching,setSearching]=useState(false),[search,setSearch]=useState(''),[catalog,setCatalog]=useState<{items:any[];slugs:Record<string,string>}|null>(null);
 const sidebarRef=useRef<HTMLElement>(null);
 const latest=useRef<PanelState>({target,tab,mode});latest.current={target,tab,mode};
 useEffect(()=>()=>{panelStates.set(scope,latest.current);if(panelStates.size>8)panelStates.delete(panelStates.keys().next().value!);},[scope]);
 useEffect(()=>{
  const pending=consumePendingInventoryTrade();
  if(pending){
   setTarget(pending);
   setTab('trade');
   setSearching(false);
   setRevision(0);
  }
 },[]);
 const trade=tab==='trade',platform=target?.platform??session.platform??'pc',key=JSON.stringify([target?.slug,platform,target?.rank,target?.subtype,target?.charges,target?.amberStars,target?.cyanStars,target?.perTrade,revision]);
 useEffect(()=>{let live=true;void Promise.all([fetchJsonCached<{items:any[]}>('/catalog.json'),fetchJsonCached<{marketSlugs?:Record<string,string>}>('/mastery-sources.json')]).then(([c,s])=>{if(live)setCatalog({items:c.items,slugs:s.marketSlugs??{}});}).catch(()=>{});return()=>{live=false;};},[]);
 useEffect(()=>{if(!native&&import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='inventory-parity')void fetch('/qa/inventory-sidebar-orders.json').then(r=>r.json()).then(data=>{setTarget(data.target);setTab('trade');});},[]);
 const catalogById=useMemo(()=>{const map=new Map<string,any>();for(const row of catalog?.items??[]){if(typeof row?.id==='string'&&!map.has(row.id))map.set(row.id,row);}return map;},[catalog]);
 const candidates=useMemo(()=>tradeSearch(search,marketPrices.snapshot?.rows??[]),[search,marketPrices.snapshot]);
 useEffect(()=>{const select=(event:Event)=>{const next=inventoryTradeTarget((event as CustomEvent).detail);if(next){event.preventDefault();consumePendingInventoryTrade();setTarget(next);setTab('trade');setSearching(false);setRevision(0);}};window.addEventListener(inventoryTradeEvent,select);return()=>window.removeEventListener(inventoryTradeEvent,select);},[]);
 useEffect(()=>{setResult(null);setError('');setLoading(false);if(tradeContent||!target||!trade)return;if(!native){if(import.meta.env.DEV&&new URLSearchParams(location.search).get('qa')==='inventory-parity'){let live=true;void fetch('/qa/inventory-sidebar-orders.json').then(r=>r.json()).then(data=>{if(live)setResult({key,orders:data.orders,fetchedAt:data.fetchedAt});});return()=>{live=false;};}setError(L('请在桌面程序读取实时报价','Open the desktop app for live orders'));return;}let live=true;setLoading(true);void loadUpgradeBook(target.slug,platform,{forceRefresh:revision>0}).then(book=>{if(live)setResult({key,orders:book.orders,fetchedAt:book.fetchedAt});}).catch(e=>{if(live)setError(String(e));}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[key,trade,en,tradeContent]);
 useEffect(()=>{if(target&&trade)void warmMarketPrices([target.slug],platform).catch(()=>{});},[target?.slug,platform,trade]);
 const orders=result?.key===key?result.orders:[],quotes=sidebarQuotes(orders,target??{},preferences.marketInGameOnly),sells=quotes.filter(q=>q.type==='sell'),buys=quotes.filter(q=>q.type==='buy');
 const bestSideUnit=(side:'sell'|'buy')=>{
  const first=side==='sell'?sells[0]:buys[0];
  if(!first)return null;
  const raw=Number(first.platinum)/(first.perTrade??1);
  return Number.isFinite(raw)&&raw>0?Math.max(1,Math.round(raw)):null;
 };
 const suggestedPrice=useMemo(()=>{
  if(!target||!orders.length)return null;
  const unit=orderComparisonPrice(orders,{...target,type:mode},session.accountId??null);
  if(unit===null||!Number.isFinite(unit)||unit<=0)return null;
  return Math.max(1,Math.round(unit*(target.perTrade??1)));
 },[orders,target,mode,session.accountId]);
 const art=target?.id?catalogById.get(target.id):undefined;
 useEscapeHandler(Boolean(onBack)&&!(searching&&!search),()=>{onBack?.();});
 useEscapeHandler(searching&&!search,()=>setSearching(false));
 async function copy(text:string){try{await navigator.clipboard.writeText(text);showSuccessToast(L('交易密语已复制','Trade whisper copied'),undefined,1600,{dedupeKey:'trade-whisper-copy',silentHistory:true});}catch(e){const msg=L('私聊复制失败','Could not copy whisper');setError(msg);showErrorToast(msg);throw e;}}
 return <aside ref={sidebarRef} className="collectionTradeSidebar">{onBack&&<div className="tradeSidebarBackBar"><button type="button" className="tradeSidebarBackBtn" onClick={onBack}><ChevronLeftIcon/><span>{L('返回','Back')}</span></button>{trade&&target&&<span className="tradeSidebarBackTitle" title={en?target.englishName:target.name}>{en?target.englishName:target.name}</span>}</div>}<div className="collectionTradeTabs"><button className="motionTabBtn" aria-pressed={tab==='timers'} onClick={()=>setTab('timers')}>{tab==='timers'&&<TabPill layoutId="trade-sidebar-tabs"/>}<span className="railTabContent"><span className="railTabIcon railTabTimers" aria-hidden="true"/><span className="railTabLabel">{L('计时与事件','Timers & Events')}</span></span></button>{fissures&&<button className="motionTabBtn" aria-pressed={tab==='fissures'} onClick={()=>setTab('fissures')}>{tab==='fissures'&&<TabPill layoutId="trade-sidebar-tabs"/>}<span className="railTabContent"><span className="railTabIcon railTabFissures" aria-hidden="true"/><span className="railTabLabel">{L('裂缝','Fissures')}</span></span></button>}<button className="motionTabBtn" aria-pressed={trade} onClick={()=>setTab('trade')}>{trade&&<TabPill layoutId="trade-sidebar-tabs"/>}<span className="railTabContent"><span className="railTabIcon railTabMarket" aria-hidden="true"/><span className="railTabLabel">{L('买入 / 卖出','Buy / Sell')}</span></span></button></div>{tab==='timers'&&<div>{children}</div>}{tab==='fissures'&&fissures&&<div>{fissures}</div>}{trade&&(tradeContent??<section className="tradeQuotePanel quoteWorkspace" aria-label={L('买入与卖出','Buy and sell')}><div className="quoteSearch"><div className="quoteSearchBar">{target&&!searching?<button className="quoteSelectedItem" title={L('搜索其他物品','Search for another item')} onClick={()=>{setSearching(true);setSearch('');}}><Artwork item={art}/><strong>{en?target.englishName:target.name}</strong><MarketIcon name="search"/></button>:<div className="quoteSearchInput" onFocus={()=>setSearching(true)}><SearchInput autoFocus className="quoteSearchField" ariaLabel={L('搜索市场物品','Search market items')} clearLabel={L('清空搜索','Clear search')} placeholder={L('搜索物品','Search items')} value={search} onChange={setSearch}/></div>}<button className="sideIconButton" aria-label={L('刷新报价','Refresh offers')} title={result?.fetchedAt?new Date(result.fetchedAt).toLocaleString():undefined} disabled={!target||loading} onClick={()=>setRevision(n=>n+1)}><MarketIcon name="refresh"/></button></div>{searching&&<div className="quoteSuggestions">{candidates.map(item=><button key={item.slug} onClick={()=>{setTarget(item);setSearching(false);setRevision(0);}}><Artwork item={catalogById.get(item.id)}/><span>{en?item.englishName:item.name}</span></button>)}{!!search.trim()&&!candidates.length&&<p>{L('没有匹配的市场物品','No matching market items')}</p>}</div>}</div>{target?<><div className="quoteIntent" role="tablist" aria-label={L('报价方向','Offer side')}>{(['sell','buy'] as const).map(side=><button className="motionTabBtn" role="tab" aria-selected={mode===side} key={side} onClick={()=>setMode(side)}>{mode===side&&<TabPill layoutId="trade-quote-intent"/>}<span>{side==='sell'?L('卖单','Sell orders'):L('买单','Buy orders')}{mode===side&&<small>{side==='sell'?sells.length:buys.length}</small>}</span><span><small>{side==='sell'?L('最低','Min'):L('最高','Max')}</small><strong>{bestSideUnit(side)??'—'}</strong><img src="/reference/ui/platinum.png" alt=""/></span></button>)}</div>{!session.connected&&!session.restoring&&<p className="sideNotice" role="status"><span>{hasBackendErrorCode(session.sessionError,'MARKET_SESSION_EXPIRED')||hasBackendErrorCode(session.sessionError,'MARKET_SAVED_SESSION_EXPIRED')||hasBackendErrorCode(session.sessionError,'MARKET_SESSION_EXPIRED_TRACE')||hasBackendErrorCode(session.sessionError,'MARKET_HTTP_SESSION_EXPIRED')||session.sessionError?.includes('过期')?L('WM 登录已失效','WM session expired'):L('未登录 WM','Not signed in to WM')}</span> <button type="button" onClick={openMarketLogin}>{L('前往 WM 登录','Sign in at WM')}</button></p>}{loading&&<p role="status">{L('读取报价…','Loading offers…')}</p>}{error&&<p role="alert">{error}</p>}{!loading&&!error&&<TradeQuoteView target={target} orders={orders} en={en} mode={mode} onCopy={copy}/>}<QuoteOrderComposer key={target.slug} target={target} mode={mode} en={en} suggested={suggestedPrice} onPosted={()=>setRevision(value=>value+1)} onVariant={patch=>setTarget(value=>value?{...value,...patch}:value)}/></>:<div className="tradeQuoteEmpty"><MarketIcon name="box"/><strong>{L('尚未选择物品','No item selected')}</strong><p>{L('搜索物品，或在库存选择买入 / 卖出','Search for an item or select Buy / Sell in Inventory')}</p><button onClick={()=>setSearching(true)}><MarketIcon name="search"/>{L('搜索物品','Search items')}</button></div>}</section>)}</aside>;
}
