import {invoke} from '@tauri-apps/api/core';
import {marketOrderQuotes} from './marketModel.ts';
import {alecaCacheableSlug,type AlecaPublicPrice} from './marketAlecaModel.ts';
export type UpgradeOrder=Record<string,any>;
export type UpgradeBook={slug:string;platform:string;orders:UpgradeOrder[];fetchedAt:string};
export type UpgradeBookResponse={data:unknown;fetchedAt:string};
export type UpgradeBookOptions=boolean|{forceRefresh?:boolean};
export type RankQuoteSummary={sell:number|null;buy:number|null;sellCount:number;buyCount:number};
export const upgradePlatforms=['pc','ps4','xbox','switch','mobile'] as const;
export const ALECA_LIQUIDITY_BATCH_LIMIT=200;
export const ALECA_LIQUIDITY_TTL_MS=15*60*1000;
export function validUpgradeRank(rank:unknown,maxRank?:unknown):rank is number{
 return typeof rank==='number'&&Number.isInteger(rank)&&rank>=0&&rank<=100
  &&(maxRank===undefined||maxRank===null||typeof maxRank==='number'&&Number.isInteger(maxRank)&&rank<=maxRank);
}
export function parseUpgradeOrders(data:unknown):UpgradeOrder[]{
 if(Array.isArray(data))return data.filter(value=>value&&typeof value==='object'&&!Array.isArray(value));
 if(data&&typeof data==='object'&&'sell' in data&&'buy' in data&&Array.isArray(data.sell)&&Array.isArray(data.buy))return parseUpgradeOrders([...data.sell,...data.buy]);
 throw Error('报价响应格式错误 / Invalid order response');
}
function buildRankQuotes(sell:number|null,buy:number|null,sellCount:number,buyCount:number):RankQuoteSummary{
 const summary={sell,buy} as RankQuoteSummary;
 Object.defineProperties(summary,{
  sellCount:{value:sellCount,enumerable:false,configurable:true},
  buyCount:{value:buyCount,enumerable:false,configurable:true},
 });
 return summary;
}
export function rankQuotes(orders:UpgradeOrder[],rank:unknown):RankQuoteSummary{
 if(!validUpgradeRank(rank))return buildRankQuotes(null,null,0,0);
 // A missing rank is unknown even for rank zero, never a zero-rank quote.
 const exact=marketOrderQuotes(orders.filter(order=>validUpgradeRank(order?.rank)&&order.rank===rank),{rank});
 const sells=exact.filter(row=>row.type==='sell');
 const buys=exact.filter(row=>row.type==='buy');
 const sell=sells[0]?sells[0].platinum/(sells[0].perTrade??1):null;
 const buy=buys[0]?buys[0].platinum/(buys[0].perTrade??1):null;
 return buildRankQuotes(sell,buy,sells.length,buys.length);
}
export function createUpgradeBookCache(load:(slug:string,platform:string,force?:boolean)=>Promise<UpgradeBookResponse>,options:{now?:()=>number;wait?:(ms:number)=>Promise<void>;ttl?:number;interval?:number;concurrency?:number;cacheKeyExtra?:()=>string}={}){
 const now=options.now??Date.now,wait=options.wait??(ms=>new Promise(resolve=>setTimeout(resolve,ms)));
 const ttl=options.ttl??15*60*1000,interval=options.interval??400,maxConcurrency=Math.max(1,Math.floor(options.concurrency??1));
 const cache=new Map<string,{at:number;book:UpgradeBook}>(),pending=new Map<string,Promise<UpgradeBook>>(),retryAfter=new Map<string,number>();
 let queue=Promise.resolve(),lastStart:number|null=null;
 const slots=Array.from({length:maxConcurrency},()=>Promise.resolve());
 let nextSlot=0;
 return (slug:string,platform='pc',options:UpgradeBookOptions=false):Promise<UpgradeBook>=>{
  const force=typeof options==='boolean'?options:Boolean(options?.forceRefresh);
  if(!/^[a-z0-9_]+$/.test(slug)||!upgradePlatforms.includes(platform as any))return Promise.reject(Error('物品或平台无效'));
  const extra=optionsKeyExtra();
  const key=extra?JSON.stringify([platform,slug,extra]):JSON.stringify([platform,slug]),old=cache.get(key);
  const active=pending.get(key);if(active)return active;
  if(!force&&old&&now()-old.at>=0&&now()-old.at<ttl)return Promise.resolve(old.book);
  if(!force&&(retryAfter.get(key)??0)>now())return Promise.reject(Error('行情稍后重试 / Retry quotes later'));
  const runRequest=async()=>{
   const delay=lastStart===null?0:Math.max(0,interval-(now()-lastStart));if(delay)await wait(delay);
   lastStart=now();
   const value=await load(slug,platform,force);
   if(typeof value.fetchedAt!=='string'||!Number.isFinite(Date.parse(value.fetchedAt)))throw Error('报价缺少有效获取时间');
   const book={slug,platform,orders:parseUpgradeOrders(value.data),fetchedAt:value.fetchedAt};
   // Base freshness on server receipt time, so old backend-cache data does not
   // gain another full lifetime every time a component mounts.
   cache.set(key,{at:Math.min(now(),Date.parse(value.fetchedAt)),book});retryAfter.delete(key);
   if(cache.size>4096)cache.delete(cache.keys().next().value!);
   return book;
  };
  let job:Promise<UpgradeBook>;
  if(maxConcurrency<=1){
   job=queue.then(runRequest).catch(error=>{retryAfter.set(key,now()+30000);throw error;}).finally(()=>pending.delete(key));
   pending.set(key,job);queue=job.then(()=>{},()=>{});
  }else{
   const slotIdx=nextSlot++%maxConcurrency;
   job=slots[slotIdx].then(runRequest).catch(error=>{retryAfter.set(key,now()+30000);throw error;}).finally(()=>pending.delete(key));
   pending.set(key,job);slots[slotIdx]=job.then(()=>{},()=>{});
  }
  return job;
 };
 function optionsKeyExtra(){
  return typeof options.cacheKeyExtra==='function'?options.cacheKeyExtra():'';
 }
}
function readCrossplayPreference():boolean{
 try{
  if(typeof localStorage!=='undefined'){
   const raw=localStorage.getItem('myframe.market.preferences.v1');
   if(raw){
    const parsed=JSON.parse(raw);
    if(typeof parsed?.crossplay==='boolean')return parsed.crossplay;
   }
  }
 }catch{}
 return true;
}
export const loadUpgradeBook=createUpgradeBookCache((slug,platform,forceRefresh=false)=>invoke<UpgradeBookResponse>('market_request',{action:'book',key:slug,platform,token:'',body:{},forceRefresh,priority:'bulk',crossplay:readCrossplayPreference()}),{interval:0,concurrency:3,cacheKeyExtra:()=>String(readCrossplayPreference())});

const ALECA_SLUG_RE=/^[a-z0-9_]+$/;
export function createAlecaLiquidityCache(
 load:(slugs:string[],platform:string)=>Promise<AlecaPublicPrice[]>,
 options:{now?:()=>number;ttl?:number;cooldown?:number}={},
){
 const now=options.now??Date.now;
 const ttl=options.ttl??ALECA_LIQUIDITY_TTL_MS;
 const cooldown=options.cooldown??30_000;
 const cache=new Map<string,{at:number;price:AlecaPublicPrice}>();
 const pending=new Map<string,Promise<AlecaPublicPrice|null>>();
 const retryAfter=new Map<string,number>();

 return async(slugs:readonly string[],platform='pc'):Promise<Map<string,AlecaPublicPrice>>=>{
  const result=new Map<string,AlecaPublicPrice>();
  if(platform!=='pc'||!Array.isArray(slugs)||slugs.length===0)return result;

  const unique:string[]=[];
  const seen=new Set<string>();
  for(const raw of slugs){
   if(typeof raw!=='string'||raw.length===0||raw.length>100)continue;
   if(!ALECA_SLUG_RE.test(raw)||!alecaCacheableSlug(raw)||seen.has(raw))continue;
   seen.add(raw);
   unique.push(raw);
  }
  if(unique.length===0)return result;

  const currentNow=now();
  const inFlight:Promise<void>[]=[];
  const missing:string[]=[];
  for(const slug of unique){
   const cached=cache.get(slug);
   if(cached&&currentNow-cached.at>=0&&currentNow-cached.at<ttl){
    result.set(slug,cached.price);
    continue;
   }
   const active=pending.get(slug);
   if(active){
    inFlight.push(active.then(price=>{if(price)result.set(slug,price);}));
    continue;
   }
   if((retryAfter.get(slug)??0)>currentNow)continue;
   missing.push(slug);
  }

  const batchTasks:Promise<void>[]=[];
  for(let i=0;i<missing.length;i+=ALECA_LIQUIDITY_BATCH_LIMIT){
   const chunk=missing.slice(i,i+ALECA_LIQUIDITY_BATCH_LIMIT);
   const chunkPromise=Promise.resolve()
    .then(()=>load(chunk,platform))
    .then(rows=>{
     const doneNow=now();
     const bySlug=new Map<string,AlecaPublicPrice>();
     if(Array.isArray(rows)){
      for(const row of rows){
       if(!row||typeof row.slug!=='string'||!row.slug)continue;
       const parsedAt=typeof row.fetchedAt==='string'?Date.parse(row.fetchedAt):NaN;
       const at=Number.isFinite(parsedAt)?Math.min(doneNow,parsedAt):doneNow;
       cache.set(row.slug,{at,price:row});
       retryAfter.delete(row.slug);
       bySlug.set(row.slug,row);
      }
     }
     while(cache.size>4096){
      const oldest=cache.keys().next().value;
      if(oldest===undefined)break;
      cache.delete(oldest);
     }
     return bySlug;
    })
    .catch(()=>{
     const until=now()+cooldown;
     for(const slug of chunk)retryAfter.set(slug,until);
     return new Map<string,AlecaPublicPrice>();
    });

   for(const slug of chunk){
    const slugPromise=chunkPromise.then(bySlug=>bySlug.get(slug)??null).finally(()=>{
     if(pending.get(slug)===slugPromise)pending.delete(slug);
    });
    pending.set(slug,slugPromise);
    batchTasks.push(slugPromise.then(price=>{if(price)result.set(slug,price);}));
   }
  }

  if(inFlight.length>0||batchTasks.length>0){
   await Promise.all([...inFlight,...batchTasks]);
  }
  return result;
 };
}

export const loadAlecaLiquidityMap=createAlecaLiquidityCache((slugs,platform)=>invoke<AlecaPublicPrice[]>('market_aleca_prices',{slugs,platform}));
