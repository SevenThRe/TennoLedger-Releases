import type {PriceSnapshot} from './marketPriceStore.ts';
import type {Quote} from './quoteCache.ts';

// The reward screen has seconds to live. Never put the account/order queue on
// its critical path. Snapshot prices are reference prices, not live listings.
export function rewardPrices(ids:readonly string[],slugs:Record<string,string>,snapshot:PriceSnapshot|null,readQuote:(slug:string)=>Quote|null,now=Date.now(),en=false){
 if(snapshot&&(now-Date.parse(snapshot.fetchedAt)>86400000||Date.parse(snapshot.fetchedAt)>now))snapshot=null;
 const rows=new Map(snapshot?.rows.map(row=>[row.slug,row])??[]);
 const prices:Record<string,number|null>={},titles:Record<string,string>={},fetchedAt:Record<string,string>={};
 for(const id of ids){
  const slug=slugs[id];if(!slug||id==='/Lotus/Types/Recipes/Components/FormaBlueprint')continue;
  const row=rows.get(slug),quote=snapshot?.algorithm==='median-online-sell-v1'?null:readQuote(slug);
  if(snapshot?.algorithm==='median-online-sell-v1'&&row){
   const age=now-Date.parse(row.priceFetchedAt??'');
   prices[id]=row.algorithm==='median-online-sell-v1'&&Number.isFinite(age)&&age>=0&&age<=86400000?row.unitPrice:null;
   if(row.priceFetchedAt&&Number.isFinite(age)&&age>=0&&age<=86400000)fetchedAt[id]=row.priceFetchedAt;
   titles[id]=prices[id]!=null
    ?(en
     ?`${age>900000?'Stale ref price':'Ref price'} · Online sell depth ref · ${row.sampleCount??0} sellers · ${row.priceFetchedAt}`
     :`${age>900000?'旧参考价':'参考价'} · 在线卖单深度参考价 · ${row.sampleCount??0} 个卖家 · ${row.priceFetchedAt}`)
    :row.lastError
     ?(en?'Price update failed':'行情更新失败')
     :Number.isFinite(age)
      ?(en?'No eligible online sell orders':'暂无符合条件的在线卖单')
      :(en?'Waiting for price cache':'等待行情缓存');
   continue;
  }
  if(row?.priceFetchedAt&&(now-Date.parse(row.priceFetchedAt)>86400000||Date.parse(row.priceFetchedAt)>now))continue;
  if(quote?.price!=null&&(!snapshot||Date.parse(quote.fetchedAt)>=Date.parse(snapshot.fetchedAt))){
   prices[id]=quote.price;fetchedAt[id]=quote.fetchedAt;
   titles[id]=en?`Online seller cache · ${quote.fetchedAt}`:`在线卖家缓存 · ${quote.fetchedAt}`;
  }else if(row?.unitPrice!=null&&row.unitPrice>0){
   const stamp=row.priceFetchedAt??snapshot!.fetchedAt;
   prices[id]=row.unitPrice;fetchedAt[id]=stamp;
   const stale=now-Date.parse(stamp)>900000;
   titles[id]=en
    ?`${stale?'Stale ref price':'Ref price'} · ${row.algorithm==='median-online-sell-v1'?'Online sell depth ref · '+(row.sampleCount??0)+' sellers':snapshot!.source} · ${stamp}`
    :`${stale?'旧参考价':'参考价'} · ${row.algorithm==='median-online-sell-v1'?'在线卖单深度参考价 · '+(row.sampleCount??0)+' 个卖家':snapshot!.source} · ${stamp}`;
  }
 }
 return {prices,titles,fetchedAt};
}
