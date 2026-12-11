export const MARKET_ORDERS_EVENT='market-orders-updated';
export const LEGACY_MARKET_ORDERS_EVENT='market-orders-changed';
export const OPEN_TRADE_FINISH_EVENT='open-trade-finish';
export const WORLD_UPDATED_EVENT='world-updated';
export const WORLD_FALLBACK_POLL_MS=15000;

export type MarketOrdersEventKind='mutated'|'synced';
export type MarketOrdersEventDetail={kind:MarketOrdersEventKind;source?:string;id?:string};

export type MarketEventTransport={
 native:boolean;
 emitEvent:(event:string,payload:MarketOrdersEventDetail)=>Promise<void>;
 listenEvent:(event:string,handler:(payload:unknown)=>void)=>Promise<()=>void>;
 dispatchLocal:(event:string,detail:MarketOrdersEventDetail)=>void;
 listenLocal:(event:string,handler:(detail:unknown)=>void)=>()=>void;
};

export function parseMarketOrdersEventDetail(value:unknown):MarketOrdersEventDetail{
 if(!value||typeof value!=='object')return {kind:'mutated'};
 const raw=value as Record<string,unknown>;
 const kind:MarketOrdersEventKind=raw.kind==='synced'?'synced':'mutated';
 return {
  kind,
  ...(typeof raw.source==='string'&&raw.source?{source:raw.source}:{}),
  ...(typeof raw.id==='string'&&raw.id?{id:raw.id}:{}),
 };
}

export function createMarketEventBus(transport:MarketEventTransport,instanceId=`win-${Math.random().toString(36).slice(2,10)}`){
 let seq=0;
 async function notifyMarketOrdersChanged(options?:{kind?:MarketOrdersEventKind;source?:string}):Promise<void>{
  const detail:MarketOrdersEventDetail={
   kind:options?.kind??'mutated',
   ...(options?.source?{source:options.source}:{}),
   id:`${instanceId}:${++seq}`,
  };
  transport.dispatchLocal(MARKET_ORDERS_EVENT,detail);
  if(transport.native){
   try{await transport.emitEvent(MARKET_ORDERS_EVENT,detail);}catch{}
  }
 }

 function subscribeMarketOrdersChanged(
  callback:(detail:MarketOrdersEventDetail)=>void,
  options?:{includeSynced?:boolean},
 ):()=>void{
  const includeSynced=options?.includeSynced??true;
  const seenIds=new Set<string>();
  let active=true;

  const deliver=(raw:unknown)=>{
   if(!active)return;
   const detail=parseMarketOrdersEventDetail(raw);
   if(detail.id){
    if(seenIds.has(detail.id))return;
    seenIds.add(detail.id);
    if(seenIds.size>128){
     const oldest=seenIds.values().next().value;
     if(oldest!==undefined)seenIds.delete(oldest);
    }
   }
   if(!includeSynced&&detail.kind==='synced')return;
   callback(detail);
  };

  const offPrimary=transport.listenLocal(MARKET_ORDERS_EVENT,deliver);
  const offLegacy=transport.listenLocal(LEGACY_MARKET_ORDERS_EVENT,deliver);
  let unlistenNative:(()=>void)|null=null;
  if(transport.native){
   void transport.listenEvent(MARKET_ORDERS_EVENT,deliver).then(stop=>{
    if(active)unlistenNative=stop;
    else stop();
   }).catch(()=>{});
  }

  return ()=>{
   active=false;
   offPrimary();
   offLegacy();
   if(unlistenNative){
    const stop=unlistenNative;
    unlistenNative=null;
    stop();
   }
  };
 }

 return {notifyMarketOrdersChanged,subscribeMarketOrdersChanged};
}

const isTauriRuntime=()=>typeof window!=='undefined'&&('__TAURI_INTERNALS__' in window||'__TAURI__' in window);

const defaultTransport:MarketEventTransport={
 get native(){return isTauriRuntime();},
 emitEvent:async(event,payload)=>{
  const mod=await import('@tauri-apps/api/event');
  await mod.emit(event,payload);
 },
 listenEvent:async(event,handler)=>{
  const mod=await import('@tauri-apps/api/event');
  return mod.listen(event,e=>handler(e.payload));
 },
 dispatchLocal:(event,detail)=>{
  if(typeof window==='undefined')return;
  window.dispatchEvent(new CustomEvent(event,{detail}));
 },
 listenLocal:(event,handler)=>{
  if(typeof window==='undefined')return ()=>{};
  const listener=(e:Event)=>handler(e instanceof CustomEvent?e.detail:undefined);
  window.addEventListener(event,listener);
  return ()=>window.removeEventListener(event,listener);
 },
};

const defaultBus=createMarketEventBus(defaultTransport);
export const notifyMarketOrdersChanged=defaultBus.notifyMarketOrdersChanged;
export const subscribeMarketOrdersChanged=defaultBus.subscribeMarketOrdersChanged;

export type TradeFinishFocus={eventId:string;seq:number};

export function parseOpenTradeFinishPayload(value:unknown):{eventId:string}{
 if(!value||typeof value!=='object')return {eventId:''};
 const eventId=(value as Record<string,unknown>).eventId;
 if(typeof eventId!=='string')return {eventId:''};
 const trimmed=eventId.trim();
 return {eventId:trimmed.length<=100?trimmed:''};
}

export function nextTradeFinishFocus(previous:TradeFinishFocus|null,payload:unknown):TradeFinishFocus{
 const {eventId}=parseOpenTradeFinishPayload(payload);
 return {eventId,seq:(previous?.seq??0)+1};
}

export type TradeFinishReceiptStatus='inflight'|'done'|'review'|'partial'|'dismissed';

export type FocusedTradeResolution<T extends {id:string;capturedAt:string}>=
 |{status:'missing'}
 |{status:'ignored';event:T;receiptStatus:'done'|'dismissed'}
 |{status:'expired';event:T}
 |{status:'highlight-only';event:T;receiptStatus:'inflight'|'review'}
 |{status:'ready';event:T};

export function resolveFocusedTradeEvent<T extends {id:string;capturedAt:string}>(
 events:readonly T[],
 eventId:string,
 receipts:Readonly<Record<string,{status:TradeFinishReceiptStatus}|undefined>>,
 now=Date.now(),
 maxAgeMs=15*60000,
):FocusedTradeResolution<T>{
 if(!eventId)return {status:'missing'};
 const event=events.find(entry=>entry.id===eventId);
 if(!event)return {status:'missing'};
 const receiptStatus=receipts[event.id]?.status;
 if(receiptStatus==='done'||receiptStatus==='dismissed')return {status:'ignored',event,receiptStatus};
 if(now-Date.parse(event.capturedAt)>maxAgeMs)return {status:'expired',event};
 if(receiptStatus==='inflight'||receiptStatus==='review')return {status:'highlight-only',event,receiptStatus};
 return {status:'ready',event};
}

export function mergeWorldStatusUpdate<T extends {notifications:readonly N[];subscriptions:S},N,S>(
 current:T,
 incoming:T,
 filterNotifications:(notifications:readonly N[])=>N[],
 preserveSubscriptions:boolean,
):T{
 return {
  ...incoming,
  notifications:filterNotifications(incoming.notifications),
  subscriptions:preserveSubscriptions?current.subscriptions:incoming.subscriptions,
 };
}

export const activeManualMarketSources=new Set<string>();

export function setManualMarketBusy(source:string,busy:boolean):void{
 const key=source.trim();
 if(!key)return;
 if(busy)activeManualMarketSources.add(key);
 else activeManualMarketSources.delete(key);
}

export function isManualMarketBusy():boolean{
 return activeManualMarketSources.size>0;
}
