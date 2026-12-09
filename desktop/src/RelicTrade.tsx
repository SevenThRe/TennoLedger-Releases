import {inMarketContext} from './marketRequestContext';
import ThemeSelect from './ThemeSelect';
import {relicOwned} from './relicAliases';
import type {Inventory} from './relicModel';
import {useEffect,useState,useSyncExternalStore,useRef,useMemo} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import MarketAccount,{useMarketSession,sessionChanged} from './MarketAccount';
import {isMarketSessionResetError,native} from './api';
import {localizeBackendError} from './backendErrorModel';
import {notifyMarketOrdersChanged} from './marketEvents';
import {loadUpgradeBook} from './upgradeQuotes';
import {VeiledSubmissions} from './veiledSubmission';
import {submitRelicOrder,relicOrders,relicWhisper,type RelicMarketItem,type RelicOrder} from './relicTradeModel';
import type {Relic} from './relicModel';
const submissions=new VeiledSubmissions();
function suggestedRelicPrice(rows:RelicOrder[],side:'buy'|'sell'):number|null{
 const matching=rows.filter(q=>q.type===side);
 if(!matching.length)return null;
 const chosen=matching.find(q=>q.user?.status==='ingame')??matching[0];
 const raw=chosen.platinum/(chosen.perTrade??1);
 return Number.isFinite(raw)&&raw>0?Math.max(1,Math.round(raw)):null;
}
export default function RelicTrade({relic,owned,initialSide,onClose}:{relic:Relic;owned:number|null;initialSide:'buy'|'sell';onClose:()=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const session=useMarketSession(),platform=session.platform??'pc';
 const [item,setItem]=useState<RelicMarketItem|null>(null),[quotes,setQuotes]=useState<RelicOrder[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[price,setPrice]=useState(1),[quantity,setQuantity]=useState(1),[side,setSide]=useState(initialSide),[revision,setRevision]=useState(0),[copied,setCopied]=useState('');
 const priceEdited=useRef(false);
 useEffect(()=>{if(!copied)return;const timer=setTimeout(()=>setCopied(''),1500);return()=>clearTimeout(timer);},[copied]);
 async function copyQuote(order:RelicOrder){try{await navigator.clipboard.writeText(relicWhisper(relic.base,relic.refinement,order));setCopied(order.id);setError('');}catch(e){setError(L('复制密语失败：','Failed to copy whisper: ')+String(e));}}
 const key=JSON.stringify([session.ingameName,platform,relic.marketSlug,relic.refinement,side]);
 const context=useMemo(()=>({}),[key,relic.id,session.connected,session.verified,session.accountId,session.sessionGeneration]);
 const active=useRef<object|null>(context);active.current=context;
 const isCurrent=()=>active.current===context;
 useEffect(()=>{active.current=context;setError('');return()=>{if(active.current===context)active.current=null;};},[context]);
 const {pending,receipt,error:postError}=useSyncExternalStore(submissions.subscribe,()=>submissions.get(key));
 useEffect(()=>{priceEdited.current=false;},[relic.id,platform,side]);
 useEffect(()=>{let live=true;setItem(null);setQuotes([]);setError('');if(!native)return;setLoading(true);void(async()=>{try{
  if(!relic.marketSlug)throw Error(L('缺少遗物市场映射','Missing relic market mapping'));
  const catalog=await invoke<{data:RelicMarketItem[]}>('market_request',{action:'items',key:'',platform,token:'',body:{}});
  if(!Array.isArray(catalog.data))throw Error(L('市场目录格式变化','Market catalog format changed'));
  const found=catalog.data.find(i=>i.slug===relic.marketSlug);if(!found)throw Error(L('市场未找到该遗物','Relic not found on market'));
  const book=await loadUpgradeBook(found.slug,platform,{forceRefresh:revision>0});
  const parsed=relicOrders(book.orders,relic.refinement);
  if(live){
   setItem(found);
   setQuotes(parsed);
   if(!priceEdited.current){
    const suggested=suggestedRelicPrice(parsed,side);
    if(suggested!==null)setPrice(suggested);
   }
  }
 }catch(e){if(live)setError(localizeBackendError(e,en?'en':'zh'));}finally{if(live)setLoading(false);}})();return()=>{live=false;};},[relic.id,platform,revision,en]);
 useEffect(()=>{
  if(priceEdited.current||!quotes.length)return;
  const suggested=suggestedRelicPrice(quotes,side);
  if(suggested!==null)setPrice(suggested);
 },[side,quotes]);
 async function submit(){
  if(!native||!session.connected||!session.verified||!item||pending||receipt)return;
  setError('');
  const hadReceipt=Boolean(submissions.get(key).receipt);
  try{await submissions.submit(key,()=>submitRelicOrder(item,relic.refinement,side,price,quantity,
   async()=>relicOwned(await inMarketContext(isCurrent,()=>invoke<Inventory|null>('load_collection')),relic),
   async body=>{try{return await inMarketContext(isCurrent,()=>invoke<{data:{id:string}}>('market_request_scoped',{action:'create',key:'',platform,body,expectedAccount:session.accountId??'',expectedPlatform:platform,expectedGeneration:session.sessionGeneration??null}));}catch(e){if(isCurrent()&&isMarketSessionResetError(e))sessionChanged();throw e;}}));
  if(!hadReceipt&&submissions.get(key).receipt)void notifyMarketOrdersChanged({kind:'mutated',source:'relic-trade'});}catch(e){if(isCurrent())setError(localizeBackendError(e,en?'en':'zh'));}
 }

 return <section className="relicTrade" aria-label={L('遗物交易','Relic trading')}><header><h3>{L('遗物交易','Relic trading')}</h3><button disabled={pending} aria-label={L('关闭遗物交易','Close relic trading')} onClick={onClose}>×</button></header><small>{relic.name} · {platform} · {L('拥有','Owned')} {owned??'—'}</small><MarketAccount initiallyOpen={false}/>{!native?<p>{L('请在桌面程序中查看报价和交易','Use the desktop app to view quotes and trade')}</p>:<><button disabled={loading||pending} onClick={()=>setRevision(n=>n+1)}>{loading?L('读取报价…','Loading quotes…'):L('刷新报价','Refresh quotes')}</button>{['sell','buy'].map(type=><div className="relicTradeQuotes" key={type}><h4>{type==='sell'?L('出售报价','Sell orders'):L('收购报价','Buy orders')}</h4>{quotes.filter(q=>q.type===type).slice(0,5).map(q=><div key={q.id}><span>{q.user?.ingameName}<small>{q.user?.status==='ingame'?L('游戏中','In game'):L('在线','Online')}</small></span><b>{q.platinum} {L('白金','Platinum')} / {q.perTrade??1} {L('个','each')}</b><small>×{q.quantity}</small><button aria-label={L('复制密语 ','Copy whisper ')+(q.user?.ingameName??'')} title={copied===q.id?L('已复制','Copied'):L('复制交易密语','Copy trade whisper')} disabled={!q.user?.ingameName} onClick={()=>void copyQuote(q)}><img src={'/reference/ui/'+(copied===q.id?'tick':'copy')+'.png'} alt=""/></button></div>)}{!loading&&!quotes.some(q=>q.type===type)&&<small>{L('暂无该精炼等级的在线报价','No online quotes for this refinement')}</small>}</div>)}</>}<form onSubmit={e=>{e.preventDefault();void submit();}}><label>{L('方向','Side')}<ThemeSelect label={L('方向','Side')} disabled={pending||!!receipt} value={side} onChange={value=>setSide(value as 'buy'|'sell')} options={[['sell',L('出售','Sell')],['buy',L('收购','Buy')]]}/></label><label>{L('单价','Unit price')}<input type="number" required min="1" max="800000" disabled={pending||!!receipt} value={price} onChange={e=>{priceEdited.current=true;setPrice(Number(e.target.value));}}/></label><label>{L('数量','Quantity')}<input type="number" required min="1" max={side==='sell'?Math.max(1,Math.min(owned??1,9998)):9998} disabled={pending||!!receipt} value={quantity} onChange={e=>setQuantity(Number(e.target.value))}/></label><button disabled={!native||loading||pending||!!receipt||!item||!session.connected||!session.verified||side==='sell'&&(owned===null||owned<1)}>{pending?L('提交中…','Submitting…'):side==='sell'?L('发布出售','Post sell order'):L('发布收购','Post buy order')}</button></form>{copied&&<small role="status">{L('交易密语已复制','Trade whisper copied')}</small>}{receipt&&<p role="status" title={receipt}>{L('已发布 ✓','Posted ✓')} <button type="button" onClick={()=>{submissions.clear(key);setError('');}}>{L('新建另一笔','Create another')}</button></p>}{(error||postError)&&<p role="alert">{error||localizeBackendError(postError,en?'en':'zh')}</p>}</section>;
}
