import {useTranslation} from 'react-i18next';
import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import {useMarketSession} from './MarketAccount';
import TradeFinishPanel from './TradeFinishPanel';
import {parseGameTradeFinished,type GameTradeFinished,type FinishMarketItem} from './tradeFinishModel';
import {notifyMarketOrdersChanged} from './marketEvents';
import './marketBulk.css';

/** Uses the same exact-match, scoped requests and durable receipts as the main market. */
export default function TradeOverlayActions({event,preview,onAutoCloseDelayChange}:{event:unknown;preview:boolean;onAutoCloseDelayChange?:(delayMs:number|null)=>void}){
 const {i18n}=useTranslation(),L=(zh:string,en:string)=>i18n.language.startsWith('en')?en:zh;

 const accounts=useAccounts(),session=useMarketSession(),[market,setMarket]=useState<FinishMarketItem[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(''),[trusted,setTrusted]=useState<GameTradeFinished|null>(null);
 const parsed=parseGameTradeFinished(event,accounts.scope),platform=session.platform??'pc';
 const onAutoCloseRef=useRef(onAutoCloseDelayChange);onAutoCloseRef.current=onAutoCloseDelayChange;
 useEffect(()=>{setTrusted(null);if(!native||preview||!accounts.ready||!parsed)return;let live=true;setLoading(true);setError('');void Promise.all([invoke<{data:unknown}>('market_request',{action:'items',key:'',platform,token:'',body:{}}),invoke<unknown[]>('game_recent_trade_finishes',{expectedScope:accounts.scope})]).then(([result,recent])=>{if(!Array.isArray(result.data))throw Error(L("市场目录格式变化","Unexpected market catalog format"));const saved=recent.map(v=>parseGameTradeFinished(v,accounts.scope)).find(v=>v?.id===parsed.id);if(live){setMarket(result.data as FinishMarketItem[]);setTrusted(saved??null);}}).catch(e=>{if(live)setError(String(e));}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[preview,accounts.ready,accounts.scope,parsed?.id,platform,session.accountId,session.sessionGeneration]);
 useEffect(()=>{
  if(preview){onAutoCloseRef.current?.(null);return;}
  if(!accounts.ready){onAutoCloseRef.current?.(null);return;}
  if(!parsed){onAutoCloseRef.current?.(3500);return;}
 },[preview,accounts.ready,parsed]);

 if(preview)return (
  <section className="tradeOverlayActions tradeOverlayCompactActions">
   <div className="tradeCompactStatusBar is-preview">
    <span>{L('3 秒后自动结算 WM 挂单（预览）','Auto-settles WFM order in 3s (preview)')}</span>
    <button type="button" disabled>{L('取消','Cancel')}</button>
   </div>
  </section>
 );
 if(!accounts.ready)return <p className="tradeCompactHint" role="status">{L("读取当前游戏账号…","Loading the current game account…")}</p>;
 if(!parsed)return <p className="tradeCompactHint" role="alert">{L("此成交不属于当前游戏账号，请在主窗口核对。","This trade belongs to another game account.")}</p>;
 return (
  <section className="tradeOverlayActions tradeOverlayCompactActions">
   {!session.connected&&<p className="tradeCompactHint">{L("主窗口登录 WM 后可自动结算挂单。","Sign in to WFM in the main window for auto-settlement.")}</p>}
   {error&&<p className="tradeCompactHint" role="alert">{error}</p>}
   <TradeFinishPanel
    session={session}
    platform={platform}
    market={market}
    initialEvent={trusted??event}
    autoTrusted={trusted!==null}
    compact
    readOnly={preview}
    externalLoading={loading}
    onAutoCloseDelayChange={onAutoCloseDelayChange}
    disabled={loading||!session.connected||!market.length}
    onRunning={()=>{}}
    onRefresh={async()=>{await notifyMarketOrdersChanged({kind:'mutated',source:'trade-overlay'});}}
   />
  </section>
 );
}
