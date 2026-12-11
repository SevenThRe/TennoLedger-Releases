import {inventoryEstimate} from './saleValuation';
import {useAppPreferences} from './useAppPreferences';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Relic,Inventory} from './relicModel';
import type {InventoryViewPreferences} from './inventoryViewModel';
import {matchesInventoryFilters,type InventoryFilters} from './inventoryFiltersModel';
import {relicListedCount} from './saleFilter';
import {relicOwned} from './relicAliases';
import {refinementLabel,relicEraLabel} from './relicLabels';
import {relicImage} from './relicImage';
import {searchText} from './searchText';
import {useRelicFavorites} from './useRelicFavorites';
import {isRelicFavorite} from './relicFavorites';
import {loadUpgradeBook} from './upgradeQuotes';
import {marketOrderQuotes} from './marketModel';
import {useMarketSession} from './MarketAccount';
import {native} from './api';
import {openInventoryTrade} from './inventoryTrade';
import RelicOverview from './RelicOverview';
import {isInventoryAvailable} from './resourceDemand';
const RELIC_NAME_COLLATOR=new Intl.Collator(undefined,{numeric:true});
function relicUnitSellPrice(orders:Record<string,any>[],refinement:string):number|null{
 const quoted=marketOrderQuotes(orders,{subtype:refinement.toLowerCase()});
 const allSells=quoted.filter(row=>row.type==='sell');
 if(!allSells.length)return null;
 const singleUnitSells=allSells.filter(row=>(row.perTrade??1)===1);
 const sells=singleUnitSells.length?singleUnitSells:allSells;
 const ingameSells=sells.filter(row=>row.user?.status==='ingame');
 const activeSells=ingameSells.length?ingameSells:sells;
 const chosen=activeSells[0];
 const raw=chosen.platinum/(chosen.perTrade??1);
 if(!Number.isFinite(raw)||raw<=0)return null;
 const buys=quoted.filter(row=>row.type==='buy');
 const topBuy=buys[0]?buys[0].platinum/(buys[0].perTrade??1):null;
 // Reject lone overpriced illiquid asks (e.g. single 500p relic listing with zero buyers or huge spread).
 if(activeSells.length<2&&buys.length===0&&raw>80)return null;
 if(topBuy!==null&&topBuy>0&&raw>Math.max(topBuy*5,topBuy+60)&&activeSells.length<3){
  return Math.max(1,Math.round(topBuy));
 }
 if(activeSells.length>=2){
  const second=activeSells[1].platinum/(activeSells[1].perTrade??1);
  if(Number.isFinite(second)&&second>0&&raw*2.5<second&&(chosen.quantity??1)<=1){
   return Math.max(1,Math.round(second));
  }
 }
 return Math.max(1,Math.round(raw));
}
const EMPTY_PRICES:Record<string,number|null>={};
export default function InventoryRelics({relics,snapshot,en,search,filters,preferences,onTotals,listedBySlug=null}:{onTotals?:(value:number|null)=>void;relics:Relic[];snapshot:Inventory|null;en:boolean;search:string;filters:InventoryFilters;preferences:InventoryViewPreferences;listedBySlug?:ReadonlyMap<string,number>|null}){
 const session=useMarketSession(),platform=session.platform??'pc';
 const [opened,setOpened]=useState<Relic|null>(null),[limit,setLimit]=useState(60),[pricesByPlatform,setPricesByPlatform]=useState<Record<string,Record<string,number|null>>>({}),{favorites,toggleFavorite,favoriteError}=useRelicFavorites();
 const prices=pricesByPlatform[platform]??EMPTY_PRICES;
 const pricesRef=useRef(pricesByPlatform);pricesRef.current=pricesByPlatform;
 const L=(zh:string,english:string)=>en?english:zh;
 const [appPreferences]=useAppPreferences(),[showAll,setShowAll]=useState(false);
 const rows=useMemo(()=>relics.map(relic=>({relic,amount:relicOwned(snapshot,relic),price:prices[relic.id]??null,favorite:isRelicFavorite(favorites,relic,relics)})).filter(row=>row.amount!==null&&row.amount>0&&searchText(search,row.relic.name,row.relic.base,relicEraLabel(row.relic.era,en),refinementLabel(row.relic.refinement,en))&&matchesInventoryFilters(filters,{itemOwned:null,copies:row.amount,vaulted:row.relic.vaulted,listed:relicListedCount(row.relic.marketSlug,listedBySlug,row.relic.refinement),prime:null,favorite:row.favorite,price:row.price,completeSet:null})).sort((a,b)=>{if(preferences.order==='name')return (preferences.descending?1:-1)*RELIC_NAME_COLLATOR.compare(a.relic.name,b.relic.name);const av=preferences.order==='platPrice'?a.price:a.amount,bv=preferences.order==='platPrice'?b.price:b.amount;return av===null?bv===null?0:1:bv===null?-1:(preferences.descending?bv-av:av-bv)||RELIC_NAME_COLLATOR.compare(a.relic.name,b.relic.name);}),[relics,snapshot,en,search,filters,preferences,prices,favorites,listedBySlug]);
 const totals=inventoryEstimate(rows.map(row=>({quantity:row.amount,price:row.price})));
 useEffect(()=>onTotals?.(totals.total),[totals.total,onTotals]);
 const visible=appPreferences.fullInventoryExperienceEnabled||showAll?rows:rows.slice(0,Math.min(100,limit));
 const quoteRelics=useMemo(()=>{
  const visibleIds=new Set(visible.map(r=>r.relic.id));
  const ordered=[...visible.map(r=>r.relic),...rows.filter(r=>!visibleIds.has(r.relic.id)).map(r=>r.relic)];
  return ordered;
 },[visible,rows]);
 const quoteKey=quoteRelics.map(relic=>relic.id).join('|');
 useEffect(()=>{
  if(!native)return;
  const platformPrices=pricesRef.current[platform]??EMPTY_PRICES;
  const targets=quoteRelics.filter(relic=>relic.marketSlug&&platformPrices[relic.id]===undefined);
  if(!targets.length)return;
  let live=true,nextIndex=0;
  const worker=async()=>{
   while(live){
    const idx=nextIndex++;
    if(idx>=targets.length)return;
    const relic=targets[idx];
    try{
     const book=await loadUpgradeBook(relic.marketSlug!,platform);
     const price=relicUnitSellPrice(book.orders,relic.refinement);
     if(live)setPricesByPlatform(old=>({...old,[platform]:{...(old[platform]??{}),[relic.id]:price}}));
    }catch{
     if(live)setPricesByPlatform(old=>({...old,[platform]:{...(old[platform]??{}),[relic.id]:null}}));
    }
   }
  };
  void Promise.all(Array.from({length:Math.min(3,targets.length)},worker));
  return()=>{live=false;};
 },[quoteKey,platform]);
 useEffect(()=>{setLimit(60);setShowAll(false);},[search,filters,preferences.order,preferences.descending]);
 return <div className="virtualGridSection"><div className={'inventoryGrid'+(preferences.view==='compact'?' inventoryCompact':'')}>{visible.map(({relic,amount,price,favorite})=><article className={'inventoryCard'+(preferences.view==='compact'?' compactInventoryCard':'')} key={relic.id} tabIndex={0} onClick={e=>{if(!(e.target as HTMLElement).closest('button'))setOpened(relic);}} onKeyDown={e=>{if(e.target===e.currentTarget&&['Enter',' '].includes(e.key)){e.preventDefault();setOpened(relic);}}}><button type="button" className="inventoryArt" onClick={()=>setOpened(relic)}><img src={relicImage(relic.era,relic.refinement)} alt=""/></button><div className="inventoryIdentity"><button type="button" className="inventoryName" onClick={()=>setOpened(relic)}>{relic.base} {refinementLabel(relic.refinement,en)}</button><div className="inventoryNumbers"><span>{L('拥有','Owned')} <strong>×{amount}</strong></span><span className="inventoryVaultBadge"><img src={'/reference/ui/'+(relic.vaulted?'vaulted.png':relic.vaulted===false?'notVaulted.png':'question.png')} alt=""/>{relic.vaulted===null?L('入库未知','Vault unknown'):relic.vaulted?L('已入库','Vaulted'):L('未入库','Unvaulted')}</span><button type="button" className="inventoryFavorite" aria-label={L('收藏 ','Favorite ')+relic.name} aria-pressed={favorite} onClick={()=>toggleFavorite(relic,relics)}><img src={'/reference/ui/'+(favorite?'star2.png':'starEmpty.png')} alt=""/></button></div></div><div className="inventoryCardFooter"><div className="inventoryCardValues"><div className="inventoryUnitQuote"><span>{L('单件价格','Price each')}</span><strong>{price==null?'—':Math.round(price)}<img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/></strong></div></div>{relic.marketSlug&&<button type="button" className="inventoryTradeButton" onClick={()=>openInventoryTrade({id:relic.id,slug:relic.marketSlug!,name:relic.base+' '+refinementLabel(relic.refinement,en),englishName:relic.name,subtype:relic.refinement.toLowerCase(),platform})}>{L('交易','Trade')} ›</button>}</div></article>)}</div>{favoriteError&&<p role="alert">{favoriteError}</p>}{!appPreferences.fullInventoryExperienceEnabled&&!showAll&&rows.length>limit&&<button onClick={()=>{if(limit>=100)setShowAll(true);else setLimit(n=>Math.min(100,n+60));}}>{limit>=100?L('显示全部匹配结果','Show all matches'):L('显示更多','Show more')}</button>}{!rows.length&&<p>{snapshot?L('没有符合条件的遗物','No matching relics'):L('等待库存同步','Waiting for inventory sync')}</p>}{opened&&<RelicOverview snapshot={snapshot} relic={opened} variants={relics} counts={snapshot?.counts??{}} complete={isInventoryAvailable(snapshot)} en={en} onClose={()=>setOpened(null)}/>}</div>;
}
