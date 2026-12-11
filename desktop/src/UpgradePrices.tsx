import {useEffect,useRef,useState} from 'react';
import {native} from './api';
import {useMarketSession} from './MarketAccount';
import {openInventoryTrade} from './inventoryTrade';
import {loadUpgradeBook,rankQuotes,validUpgradeRank,type UpgradeBook} from './upgradeQuotes';
import {evaluateItemLiquidity,formatIlliquidTooltip,isIlliquidAssessment,type LiquidityReason} from './marketLiquidityModel';

export type UpgradeQuoteReport={
 valuationPrice:number|null;
 referenceSellPrice:number|null;
 buyPrice:number|null;
 buyOrderCount:number;
 tradable:boolean;
 reason:LiquidityReason;
 volume:number|null;
};

export type UpgradePricesProps={
 itemId:string;
 marketSlug?:string|null;
 name:string;
 englishName:string;
 rank:number|null;
 maxRank?:number|null;
 en:boolean;
 platform?:string;
 volume?:number|null;
 buyPriceHint?:number|null;
 prefillSellHint?:number|null;
 category?:string;
 onQuote?:(rank:number,price:number|null,report?:UpgradeQuoteReport)=>void;
};

const ILLIQUID_BADGE_STYLE={
 display:'inline-flex',
 alignItems:'center',
 padding:'1px 6px',
 borderRadius:4,
 border:'1px solid var(--ui-line, rgba(255,255,255,0.14))',
 background:'var(--color-bg-1, rgba(255,255,255,0.04))',
 color:'var(--color-navigation-hover, #9ea8b8)',
 fontSize:11,
 fontWeight:500,
 lineHeight:'16px',
 whiteSpace:'nowrap' as const,
};

export default function UpgradePrices({itemId,marketSlug,name,englishName,rank,maxRank,en,platform,volume,buyPriceHint,prefillSellHint,category,onQuote}:UpgradePricesProps){
 const session=useMarketSession(),effectivePlatform=platform??session.platform??'pc';
 const root=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(false),[result,setResult]=useState<UpgradeBook|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const valid=!!marketSlug&&validUpgradeRank(rank,maxRank),key=JSON.stringify([marketSlug,effectivePlatform,rank]);
 useEffect(()=>{const node=root.current;if(!node)return;const observer=new IntersectionObserver(entries=>setVisible(entries.some(entry=>entry.isIntersecting)),{threshold:0});observer.observe(node);return()=>observer.disconnect();},[]);
 useEffect(()=>{setResult(null);setError('');setLoading(false);if(!visible||!valid||!marketSlug||!native)return;let live=true;setLoading(true);void loadUpgradeBook(marketSlug,effectivePlatform).then(book=>{if(live)setResult(book);}).catch(error=>{if(live)setError(String(error));}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[key,visible,valid]);
 const current=result&&result.slug===marketSlug&&result.platform===effectivePlatform?result:null,prices=rankQuotes(current?.orders??[],rank);
 const effectiveBuyPrice=prices.buy??(rank===0?(buyPriceHint??null):null);
 const prefillAssessment=!current&&valid&&prefillSellHint!=null&&Number.isFinite(prefillSellHint)&&prefillSellHint>0
  ?evaluateItemLiquidity({sellPrice:prefillSellHint,buyPrice:rank===0?(buyPriceHint??null):null,volume:volume??null,rank,category})
  :null;
 const assessment=current?evaluateItemLiquidity({sellPrice:prices.sell,buyPrice:effectiveBuyPrice,buyOrderCount:prices.buyCount,volume:volume??null,rank,category}):prefillAssessment;
 const illiquid=assessment?isIlliquidAssessment(assessment):false;
 const illiquidTooltip=assessment&&illiquid?formatIlliquidTooltip(assessment,en):'';
 const displayPrice=assessment?assessment.valuationPrice:null;
 useEffect(()=>{
  if(current&&valid&&rank!==null&&assessment){
   onQuote?.(rank,assessment.valuationPrice,{
    valuationPrice:assessment.valuationPrice,
    referenceSellPrice:assessment.referenceSellPrice,
    buyPrice:prices.buy,
    buyOrderCount:prices.buyCount,
    tradable:assessment.tradable,
    reason:assessment.reason,
    volume:assessment.volume,
   });
  }
 },[current,valid,rank,assessment?.valuationPrice,assessment?.referenceSellPrice,assessment?.tradable,assessment?.reason,assessment?.volume,prices.buy,prices.buyCount,onQuote]);
 const status=!valid?(en?'Exact rank or market identity unavailable':'等级或市场标识待核实'):!native?(en?'Open desktop app for quotes':'请在桌面程序读取报价'):error||(loading?(en?'Loading quotes…':'读取报价…'):current?(en?'Fetched ':'获取于 ')+new Date(current.fetchedAt).toLocaleString(en?'en':'zh-CN'):(en?'Quotes load when visible':'可见时读取报价'));
 const footerTitle=[`${effectivePlatform.toUpperCase()} · ${en?'Rank':'等级'} ${rank??'—'}/${maxRank??'—'}`,illiquidTooltip,status].filter(Boolean).join(' · ');
 return <div ref={root} className="upgradePrices inventoryCardFooter" data-item-id={itemId} data-rank={rank??undefined} title={footerTitle}><div className="inventoryCardValues"><div className="inventoryUnitQuote" title={illiquidTooltip||undefined}><span>{en?'Price each':'单件价格'}</span><strong>{loading&&displayPrice==null?'…':displayPrice==null?'—':Math.round(displayPrice)}<img src="/reference/ui/platinum.png" alt={en?'Platinum':'白金'}/>{(!loading||displayPrice!=null)&&illiquid&&<span className="inventoryIlliquidBadge" title={illiquidTooltip} style={ILLIQUID_BADGE_STYLE}>{en?'Low vol.':'低流通'}</span>}</strong></div>{error&&<span role="status" className="inventoryQuoteError">{en?'Price unavailable':'报价不可用'}</span>}</div>{valid&&<button type="button" className="inventoryTradeButton" title={en?'View sell orders (WTS), price per item':'查看卖单，单件价格'} onClick={()=>openInventoryTrade({id:itemId,slug:marketSlug!,name,englishName,rank:rank!,platform:effectivePlatform})}>{en?'Trade':'交易'}<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>}</div>;
}
