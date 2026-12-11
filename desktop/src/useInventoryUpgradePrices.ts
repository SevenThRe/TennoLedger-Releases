import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {native} from './api';
import {loadUpgradeBook,rankQuotes} from './upgradeQuotes';
import {upgradeInstances,type UpgradeRanks} from './upgradeInventoryModel';
import {evaluateItemLiquidity,isIlliquidAssessment} from './marketLiquidityModel';
import type {UpgradeQuoteReport} from './UpgradePrices';

export const inventoryUpgradeQuoteKey=(id:string,rank:number)=>JSON.stringify([id,rank]);
type Item={id:string;category:string;mod?:{fusionLimit?:number};arcane?:{maximumRank:number}};
export type UpgradeLiquidityHint={volume?:number|null;buyPrice?:number|null;minR0?:number|null;minRMax?:number|null};

type StoredUpgradeQuote={
 id:string;
 rank:number;
 referenceSellPrice:number|null;
 buyPrice:number|null;
 buyOrderCount:number|null;
 volume:number|null;
 explicitValuationPrice:number|null;
 explicitIlliquid:boolean;
 hasReport:boolean;
};

export function useInventoryUpgradePrices(
 items:Item[],
 snapshot:{complete:boolean;counts:Record<string,number>;upgradeCountsByRank?:UpgradeRanks}|null,
 slugs:Readonly<Record<string,string>>,
 platform:string,
 loadAll:boolean,
 liquidityBySlug?:ReadonlyMap<string,UpgradeLiquidityHint>,
 fallbackR0Prices?:Readonly<Record<string,number>>,
 resolveOwnedValuation=false,
){
 const [rawQuotes,setRawQuotes]=useState<Record<string,StoredUpgradeQuote>>({}),[progress,setProgress]=useState('');
 const liquidityRef=useRef(liquidityBySlug);
 liquidityRef.current=liquidityBySlug;

 const receive=useCallback((id:string,rank:number,price:number|null,report?:UpgradeQuoteReport)=>{
  const key=inventoryUpgradeQuoteKey(id,rank);
  const next:StoredUpgradeQuote=report
   ?{
     id,
     rank,
     referenceSellPrice:report.referenceSellPrice,
     buyPrice:report.buyPrice??null,
     buyOrderCount:report.buyOrderCount??null,
     volume:report.volume??null,
     explicitValuationPrice:report.valuationPrice,
     explicitIlliquid:!report.tradable&&(report.reason==='low_volume'||report.reason==='no_buyers'),
     hasReport:true,
    }
   :{
     id,
     rank,
     referenceSellPrice:price,
     buyPrice:null,
     buyOrderCount:null,
     volume:null,
     explicitValuationPrice:price,
     explicitIlliquid:false,
     hasReport:false,
    };
  setRawQuotes(old=>{
   const prev=old[key];
   if(
    prev&&
    prev.referenceSellPrice===next.referenceSellPrice&&
    prev.buyPrice===next.buyPrice&&
    prev.buyOrderCount===next.buyOrderCount&&
    prev.volume===next.volume&&
    prev.explicitValuationPrice===next.explicitValuationPrice&&
    prev.explicitIlliquid===next.explicitIlliquid&&
    prev.hasReport===next.hasReport
   )return old;
   return {...old,[key]:next};
  });
 },[]);

 useEffect(()=>{setRawQuotes({});},[platform]);

 const candidates=useMemo(()=>{
  if(!loadAll&&!resolveOwnedValuation)return [];
  return items
   .filter(item=>slugs[item.id])
   .map(item=>{
    const slug=slugs[item.id];
    const maxRank=item.category==='mod'?item.mod?.fusionLimit:item.arcane?.maximumRank;
    const instances=upgradeInstances(item,snapshot?.upgradeCountsByRank,snapshot?.counts[item.id]??(snapshot?.complete?0:null));
    const ranks=instances
     .filter(row=>{
      if(row.rank===null)return false;
      if(loadAll)return true;
      if(row.count===null||row.count<=0)return false;
      const liq=liquidityBySlug?.get(slug);
      const r0Prefill=liq?.minR0??fallbackR0Prices?.[item.id]??null;
      if(row.rank===0&&r0Prefill!==null&&Number.isFinite(r0Prefill)&&r0Prefill>0)return false;
      if(typeof maxRank==='number'&&maxRank>0&&row.rank===maxRank&&liq?.minRMax!=null&&Number.isFinite(liq.minRMax)&&liq.minRMax>0)return false;
      return true;
     })
     .map(row=>row.rank as number);
    return {item,slug,ranks};
   })
   .filter(row=>row.ranks.length>0);
 },[items,snapshot,slugs,loadAll,resolveOwnedValuation,liquidityBySlug,fallbackR0Prices]);
 const key=JSON.stringify(candidates.map(row=>[row.item.id,row.slug,row.ranks]));

 useEffect(()=>{
  if(!native||(!loadAll&&!resolveOwnedValuation)||!candidates.length){setProgress('');return;}
  let live=true,index=0,done=0;setProgress('0/'+candidates.length);
  const worker=async()=>{
   while(live&&index<candidates.length){
    const row=candidates[index++];
    try{
     const book=await loadUpgradeBook(row.slug,platform);
     if(live){
      const liq=liquidityRef.current?.get(row.slug);
      for(const rank of row.ranks){
       const q=rankQuotes(book.orders,rank);
       const assessment=evaluateItemLiquidity({
        sellPrice:q.sell,
        buyPrice:q.buy??(rank===0?(liq?.buyPrice??null):null),
        buyOrderCount:q.buyCount,
        volume:liq?.volume??null,
        rank,
        category:row.item.category,
       });
       receive(row.item.id,rank,assessment.valuationPrice,{
        valuationPrice:assessment.valuationPrice,
        referenceSellPrice:assessment.referenceSellPrice,
        buyPrice:q.buy,
        buyOrderCount:q.buyCount,
        tradable:assessment.tradable,
        reason:assessment.reason,
        volume:assessment.volume,
       });
      }
     }
    }catch{
     if(live)for(const rank of row.ranks)receive(row.item.id,rank,null);
    }
    if(live)setProgress(++done===candidates.length?'':done+'/'+candidates.length);
   }
  };
  void Promise.all(Array.from({length:Math.min(4,candidates.length)},worker));
  return()=>{live=false;};
 },[key,platform,loadAll,resolveOwnedValuation,receive]);

 const {prices,illiquid}=useMemo(()=>{
  const nextPrices:Record<string,number|null>={};
  const nextIlliquid:Record<string,boolean>={};
  const itemById=new Map(items.map(item=>[item.id,item]));
  // Instant prefill from batched Aleca R0/RMax + local R0 snapshot before live order books arrive.
  for(const item of items){
   const slug=slugs[item.id];
   if(!slug)continue;
   const liq=liquidityBySlug?.get(slug);
   const r0Sell=liq?.minR0??fallbackR0Prices?.[item.id]??null;
   if(r0Sell!==null&&Number.isFinite(r0Sell)&&r0Sell>0){
    const r0Key=inventoryUpgradeQuoteKey(item.id,0);
    const assessment=evaluateItemLiquidity({
     sellPrice:r0Sell,
     buyPrice:liq?.buyPrice??null,
     volume:liq?.volume??null,
     rank:0,
     category:item.category,
    });
    nextPrices[r0Key]=assessment.valuationPrice;
    nextIlliquid[r0Key]=isIlliquidAssessment(assessment);
   }
   const maxRank=item.category==='mod'?item.mod?.fusionLimit:item.arcane?.maximumRank;
   if(typeof maxRank==='number'&&maxRank>0&&liq?.minRMax!=null&&Number.isFinite(liq.minRMax)&&liq.minRMax>0){
    const rMaxKey=inventoryUpgradeQuoteKey(item.id,maxRank);
    const assessment=evaluateItemLiquidity({
     sellPrice:liq.minRMax,
     buyPrice:null,
     volume:liq.volume??null,
     rank:maxRank,
     category:item.category,
    });
    nextPrices[rMaxKey]=assessment.valuationPrice;
    nextIlliquid[rMaxKey]=isIlliquidAssessment(assessment);
   }
  }
  for(const [qKey,stored] of Object.entries(rawQuotes)){
   if(!stored.hasReport&&stored.referenceSellPrice===null){
    nextPrices[qKey]=null;
    nextIlliquid[qKey]=false;
    continue;
   }
   const slug=slugs[stored.id];
   const liq=slug?liquidityBySlug?.get(slug):undefined;
   const effectiveVolume=liq?.volume??stored.volume;
   const effectiveBuyPrice=stored.buyPrice??(stored.rank===0?(liq?.buyPrice??null):null);
   if(stored.hasReport||effectiveVolume!==null){
    const assessment=evaluateItemLiquidity({
     sellPrice:stored.referenceSellPrice,
     buyPrice:effectiveBuyPrice,
     buyOrderCount:stored.buyOrderCount,
     volume:effectiveVolume,
     rank:stored.rank,
     category:itemById.get(stored.id)?.category,
    });
    nextPrices[qKey]=assessment.valuationPrice;
    nextIlliquid[qKey]=isIlliquidAssessment(assessment);
   }else{
    nextPrices[qKey]=stored.explicitValuationPrice;
    nextIlliquid[qKey]=stored.explicitIlliquid;
   }
  }
  return {prices:nextPrices,illiquid:nextIlliquid};
 },[rawQuotes,liquidityBySlug,fallbackR0Prices,items,slugs]);

 return {prices,illiquid,receive,progress};
}
