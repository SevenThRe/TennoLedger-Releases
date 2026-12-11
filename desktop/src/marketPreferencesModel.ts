import {
 DEFAULT_MARKET_REPRICE_STRATEGY,
 parseMarketRepriceStrategy,
 type MarketRepriceStrategy,
} from './marketPricingStrategyModel.ts';

export type CraftingReserveMode='unowned'|'favorites';
export type AutoOfflineStatus='invisible'|'online';

export type MarketPreferences={
 bulkOrderPriceSource:'snapshot-hybrid'|'live'|'local-cache'|'aleca-public';
 marketInGameOnly:boolean;
 marketAllLocales:boolean;
 crossplay:boolean;
 autoKeepEnabled:boolean;
 autoOfflineStatus:AutoOfflineStatus;
 skipWarningAutoKeep:boolean;
 autoCompleteTrades:boolean;
 autoPositiveReviewOnPurchase:boolean;
 autoTradeDelaySeconds:number;
 craftingReserveMode:CraftingReserveMode;
 bulkFixRespectReserve:boolean;
 reprice:MarketRepriceStrategy;
};

export const AUTO_TRADE_DELAY_OPTIONS=[2,3,5,8,10] as const;
export const DEFAULT_AUTO_TRADE_DELAY_SECONDS=3;

export function clampAutoTradeDelaySeconds(value:unknown,fallback=DEFAULT_AUTO_TRADE_DELAY_SECONDS):number{
 const parsed=typeof value==='number'?value:typeof value==='string'?Number(value):NaN;
 if(!Number.isFinite(parsed))return fallback;
 return Math.min(10,Math.max(1,Math.round(parsed)));
}

export const marketPreferenceKey='myframe.market.preferences.v1',marketPreferenceEvent='myframe-market-preferences-changed';
export const marketPreferenceDefaults:MarketPreferences={
 bulkOrderPriceSource:'aleca-public',
 marketInGameOnly:true,
 marketAllLocales:true,
 crossplay:true,
 autoKeepEnabled:false,
 autoOfflineStatus:'invisible',
 skipWarningAutoKeep:false,
 autoCompleteTrades:true,
 autoPositiveReviewOnPurchase:true,
 autoTradeDelaySeconds:DEFAULT_AUTO_TRADE_DELAY_SECONDS,
 craftingReserveMode:'unowned',
 bulkFixRespectReserve:true,
 reprice:{...DEFAULT_MARKET_REPRICE_STRATEGY},
};

export function parseMarketPreferences(raw:string|null):MarketPreferences{
 try{
  const v=JSON.parse(raw??'{}');
  return {
   bulkOrderPriceSource:v?.bulkOrderPriceSource==='snapshot-hybrid'?'snapshot-hybrid':v?.bulkOrderPriceSource==='live'?'live':v?.bulkOrderPriceSource==='local-cache'?'local-cache':'aleca-public',
   marketInGameOnly:typeof v?.marketInGameOnly==='boolean'?v.marketInGameOnly:true,
   marketAllLocales:typeof v?.marketAllLocales==='boolean'?v.marketAllLocales:true,
   crossplay:typeof v?.crossplay==='boolean'?v.crossplay:true,
   autoKeepEnabled:v?.autoKeepEnabled===true,
   autoOfflineStatus:v?.autoOfflineStatus==='online'?'online':'invisible',
   skipWarningAutoKeep:v?.skipWarningAutoKeep===true,
   autoCompleteTrades:v?.autoCompleteTrades!==false,
   autoPositiveReviewOnPurchase:v?.autoPositiveReviewOnPurchase!==false,
   autoTradeDelaySeconds:clampAutoTradeDelaySeconds(v?.autoTradeDelaySeconds,DEFAULT_AUTO_TRADE_DELAY_SECONDS),
   craftingReserveMode:v?.craftingReserveMode==='favorites'?'favorites':'unowned',
   bulkFixRespectReserve:v?.bulkFixRespectReserve!==false,
   reprice:parseMarketRepriceStrategy(v?.reprice),
  };
 }catch{
  return {...marketPreferenceDefaults,reprice:{...DEFAULT_MARKET_REPRICE_STRATEGY}};
 }
}

export const marketAutoKey=(accountId:string,platform:string)=>'myframe.marketAuto.v1:'+JSON.stringify([accountId,platform]);
export const restoreMarketAuto=(prefs:MarketPreferences,raw:string|null)=>prefs.autoKeepEnabled&&raw==='true';
export const formatAutoPresenceCommand=(enabled:boolean,offlineStatus:AutoOfflineStatus='invisible'):string=>!enabled?'false':offlineStatus==='online'?'true:online':'true';
type Store={getItem:(key:string)=>string|null;setItem:(key:string,value:string)=>void};
const bookKey=(slug:string,platform:string)=>'myframe.marketBook.v1:'+JSON.stringify([platform,slug]);
/** Public complete books only; 15 minute TTL, exact platform and slug namespace. */
export function readMarketBook<T>(storage:Pick<Store,'getItem'>,slug:string,platform:string,now=Date.now()):{rows:T[];fetchedAt:string}|null{try{const v=JSON.parse(storage.getItem(bookKey(slug,platform))??'null'),age=now-Date.parse(v?.fetchedAt);return typeof v?.fetchedAt==='string'&&Array.isArray(v?.rows)&&v.rows.length<=10000&&Number.isFinite(age)&&age>=0&&age<900000?{rows:v.rows,fetchedAt:v.fetchedAt}:null;}catch{return null;}}
export function saveMarketBook<T>(storage:Store,slug:string,platform:string,rows:T[],fetchedAt=new Date().toISOString()){if(!Number.isFinite(Date.parse(fetchedAt))||rows.length>10000)return;try{storage.setItem(bookKey(slug,platform),JSON.stringify({rows,fetchedAt}));}catch{}}
