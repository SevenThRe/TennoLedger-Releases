import test from 'node:test';
import assert from 'node:assert/strict';
import {
 LEGACY_MARKET_ORDERS_EVENT,
 MARKET_ORDERS_EVENT,
 WORLD_FALLBACK_POLL_MS,
 createMarketEventBus,
 mergeWorldStatusUpdate,
 nextTradeFinishFocus,
 parseOpenTradeFinishPayload,
 resolveFocusedTradeEvent,
 type MarketEventTransport,
 type MarketOrdersEventDetail,
} from '../src/marketEvents.ts';
import {emptyWorld,noticeForScope} from '../src/worldModel.ts';

function createMockTauriMesh(){
 const nativeListeners=new Map<string,Set<(payload:unknown)=>void>>();
 const emitNative=async(event:string,payload:unknown)=>{
  await Promise.resolve();
  for(const handler of [...(nativeListeners.get(event)??[])])handler(payload);
 };
 const createWindowTransport=(native=true)=>{
  const localListeners=new Map<string,Set<(detail:unknown)=>void>>();
  const transport:MarketEventTransport={
   native,
   emitEvent:(event,payload)=>emitNative(event,payload),
   listenEvent:async(event,handler)=>{
    let set=nativeListeners.get(event);
    if(!set){set=new Set();nativeListeners.set(event,set);}
    set.add(handler);
    return ()=>{set!.delete(handler);};
   },
   dispatchLocal:(event,detail)=>{
    for(const handler of [...(localListeners.get(event)??[])])handler(detail);
   },
   listenLocal:(event,handler)=>{
    let set=localListeners.get(event);
    if(!set){set=new Set();localListeners.set(event,set);}
    set.add(handler);
    return ()=>{set!.delete(handler);};
   },
  };
  return {transport,localListeners};
 };
 return {createWindowTransport};
}

test('overlay mutation reaches main Market and InventorySale across windows exactly once',async()=>{
 const mesh=createMockTauriMesh();
 const overlay=createMarketEventBus(mesh.createWindowTransport(true).transport,'overlay');
 const main=createMarketEventBus(mesh.createWindowTransport(true).transport,'main');
 const marketHits:MarketOrdersEventDetail[]=[];
 const saleHits:MarketOrdersEventDetail[]=[];

 const offMarket=main.subscribeMarketOrdersChanged(d=>marketHits.push(d),{includeSynced:false});
 const offSale=main.subscribeMarketOrdersChanged(d=>saleHits.push(d));
 await Promise.resolve();

 await overlay.notifyMarketOrdersChanged({kind:'mutated',source:'trade-overlay'});

 assert.equal(marketHits.length,1);
 assert.equal(saleHits.length,1);
 assert.equal(marketHits[0].kind,'mutated');
 assert.equal(marketHits[0].source,'trade-overlay');
 offMarket();
 offSale();
});

test('same-window mutation deduplicates local dispatch and Tauri echo',async()=>{
 const mesh=createMockTauriMesh();
 const main=createMarketEventBus(mesh.createWindowTransport(true).transport,'main');
 let marketCalls=0;
 let saleCalls=0;

 const offMarket=main.subscribeMarketOrdersChanged(()=>{marketCalls++;},{includeSynced:false});
 const offSale=main.subscribeMarketOrdersChanged(()=>{saleCalls++;});
 await Promise.resolve();

 await main.notifyMarketOrdersChanged({kind:'mutated',source:'quote-composer'});

 assert.equal(marketCalls,1);
 assert.equal(saleCalls,1);
 offMarket();
 offSale();
});

test('Market synced notification updates InventorySale without self-refresh loop',async()=>{
 const mesh=createMockTauriMesh();
 const main=createMarketEventBus(mesh.createWindowTransport(true).transport,'main');
 let marketCalls=0;
 let saleCalls=0;

 const offMarket=main.subscribeMarketOrdersChanged(()=>{marketCalls++;},{includeSynced:false});
 const offSale=main.subscribeMarketOrdersChanged(()=>{saleCalls++;});
 await Promise.resolve();

 await main.notifyMarketOrdersChanged({kind:'synced',source:'market-refresh'});

 assert.equal(marketCalls,0);
 assert.equal(saleCalls,1);
 offMarket();
 offSale();
});

test('legacy local events without payload still notify Market and InventorySale',()=>{
 const mesh=createMockTauriMesh();
 const win=mesh.createWindowTransport(false);
 const bus=createMarketEventBus(win.transport,'main');
 const seen:MarketOrdersEventDetail[]=[];

 const off=bus.subscribeMarketOrdersChanged(d=>seen.push(d),{includeSynced:false});
 for(const fn of win.localListeners.get(LEGACY_MARKET_ORDERS_EVENT)??[])fn(undefined);
 for(const fn of win.localListeners.get(MARKET_ORDERS_EVENT)??[])fn(undefined);

 assert.equal(seen.length,2);
 assert.deepEqual(seen.map(s=>s.kind),['mutated','mutated']);
 off();
});

test('unsubscribing before native listen resolves immediately cleans up listener',async()=>{
 let resolveListen!:((stop:()=>void)=>void);
 let stopped=false;
 const transport:MarketEventTransport={
  native:true,
  emitEvent:async()=>{},
  listenEvent:()=>new Promise(resolve=>{resolveListen=resolve;}),
  dispatchLocal:()=>{},
  listenLocal:()=>()=>{},
 };
 const bus=createMarketEventBus(transport,'main');
 const off=bus.subscribeMarketOrdersChanged(()=>{});
 off();
 resolveListen(()=>{stopped=true;});
 await Promise.resolve();
 assert.equal(stopped,true);
});

test('open-trade-finish payload parsing validates eventId and increments focus seq monotonically',()=>{
 assert.deepEqual(parseOpenTradeFinishPayload({eventId:'  evt-42  '}),{eventId:'evt-42'});
 assert.deepEqual(parseOpenTradeFinishPayload({eventId:'x'.repeat(101)}),{eventId:''});
 assert.deepEqual(parseOpenTradeFinishPayload(null),{eventId:''});

 const first=nextTradeFinishFocus(null,{eventId:'evt-1'});
 const second=nextTradeFinishFocus(first,{eventId:'evt-1'});
 const third=nextTradeFinishFocus(second,{});
 assert.deepEqual(first,{eventId:'evt-1',seq:1});
 assert.deepEqual(second,{eventId:'evt-1',seq:2});
 assert.deepEqual(third,{eventId:'',seq:3});
});

test('resolveFocusedTradeEvent distinguishes ready, partial, highlight-only, ignored, expired, and missing events',()=>{
 const now=Date.parse('2026-11-30T12:00:00Z');
 const fresh={id:'evt-1',capturedAt:'2026-11-30T11:55:00Z'};
 const stale={id:'evt-old',capturedAt:'2026-11-30T11:30:00Z'};

 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{},now).status,'ready');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{'evt-1':{status:'partial'}},now).status,'ready');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{'evt-1':{status:'review'}},now).status,'highlight-only');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{'evt-1':{status:'inflight'}},now).status,'highlight-only');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{'evt-1':{status:'done'}},now).status,'ignored');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-1',{'evt-1':{status:'dismissed'}},now).status,'ignored');
 assert.equal(resolveFocusedTradeEvent([stale],'evt-old',{},now).status,'expired');
 assert.equal(resolveFocusedTradeEvent([fresh],'evt-missing',{},now).status,'missing');
 assert.equal(resolveFocusedTradeEvent([fresh],'',{},now).status,'missing');
});

test('mergeWorldStatusUpdate filters notifications by account scope and respects subscription preservation',()=>{
 assert.ok(WORLD_FALLBACK_POLL_MS>=15000);
 const current={
  ...emptyWorld(),
  subscriptions:{...emptyWorld().subscriptions,fissureEnabled:true},
 };
 const incoming={
  ...emptyWorld(),
  updatedAt:'2026-11-30T12:00:00Z',
  stale:false,
  subscriptions:{...emptyWorld().subscriptions,fissureEnabled:false},
  notifications:[
   {id:'conversation:scope-a:1',title:'A',body:'private A',createdAt:'2026-11-30T12:00:00Z',kind:'conversation'},
   {id:'conversation:scope-b:2',title:'B',body:'private B',createdAt:'2026-11-30T12:00:00Z',kind:'conversation'},
   {id:'cycle:earth:1',title:'Earth',body:'Night',createdAt:'2026-11-30T12:00:00Z',kind:'cycle'},
  ],
 };

 const preserved=mergeWorldStatusUpdate(
  current,
  incoming,
  notices=>notices.filter(n=>noticeForScope(n,'scope-a')),
  true,
 );
 assert.equal(preserved.subscriptions.fissureEnabled,true);
 assert.deepEqual(preserved.notifications.map(n=>n.id),['conversation:scope-a:1','cycle:earth:1']);
 assert.equal(preserved.stale,false);

 const accepted=mergeWorldStatusUpdate(
  current,
  incoming,
  notices=>notices.filter(n=>noticeForScope(n,'scope-b')),
  false,
 );
 assert.equal(accepted.subscriptions.fissureEnabled,false);
 assert.deepEqual(accepted.notifications.map(n=>n.id),['conversation:scope-b:2','cycle:earth:1']);
});
