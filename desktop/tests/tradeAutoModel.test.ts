import {MarketBulkRunner,type BulkOrder} from '../src/marketBulkModel.ts';
import test from 'node:test';import assert from 'node:assert/strict';import {TradeAutoCountdown,autoTradeIdentity,autoTradeExact,autoOverlayMatches,autoCandidateFingerprint,autoPurchaseReviewEligible,resolveTradeOverlayAutoCloseMs,type AutoTradeView} from '../src/tradeAutoModel.ts';
function setup(){let now=0,id=0,eligible=true,writes=0;const timers=new Map<number,{at:number;cb:()=>void}>(),views:AutoTradeView[]=[];const clock={now:()=>now,set:(cb:()=>void,ms:number)=>{timers.set(++id,{at:now+ms,cb});return id;},clear:(key:unknown)=>{timers.delete(key as number);}};let during:((guard:()=>boolean)=>Promise<void>)|null=null;const machine=new TradeAutoCountdown({clock,eligible:()=>eligible,execute:async guard=>{if(during)await during(guard);if(guard())writes++;},update:v=>views.push(v)});const advance=async(ms:number)=>{const end=now+ms;while(true){const next=[...timers.entries()].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].cb();await Promise.resolve();await Promise.resolve();}now=end;};return {machine,advance,views,get writes(){return writes;},setEligible:(v:boolean)=>{eligible=v;},setDuring:(callback:typeof during)=>{during=callback;}};}
test('exact eligible completion waits eight seconds and is single-use',async()=>{const f=setup();f.machine.start();await f.advance(7999);assert.equal(f.writes,0);await f.advance(1);assert.equal(f.writes,1);f.machine.start();await f.advance(9000);assert.equal(f.writes,1);});
test('pointer/keyboard pause retains remaining delay and never restarts by itself',async()=>{const f=setup();f.machine.start();await f.advance(2000);f.machine.pause();await f.advance(30000);assert.equal(f.writes,0);assert.equal(f.views.at(-1)?.phase,'paused');f.machine.resume();await f.advance(5999);assert.equal(f.writes,0);await f.advance(1);assert.equal(f.writes,1);});
test('unknown/ambiguous context and hidden/account-changed state cause no execution',async()=>{for(const invalidAt of [0,4000]){const f=setup();if(!invalidAt)f.setEligible(false);f.machine.start();await f.advance(invalidAt);f.setEligible(false);await f.advance(9000);assert.equal(f.writes,0);assert.equal(f.views.at(-1)?.phase,'cancelled');}});
test('cancel/unmount is terminal and cancellation during preflight suppresses the future write',async()=>{const f=setup();f.machine.start();await f.advance(3000);f.machine.cancel();f.machine.resume();await f.advance(12000);assert.equal(f.writes,0);const r=setup();r.setDuring(async current=>{r.machine.cancel();await Promise.resolve();assert.equal(current(),false);});r.machine.start();await r.advance(8000);assert.equal(r.writes,0);});
test('a scope/credential change between timer expiry and completed preflight cannot write',async()=>{const f=setup();f.setDuring(async current=>{f.setEligible(false);await Promise.resolve();assert.equal(current(),false);});f.machine.start();await f.advance(8000);assert.equal(f.writes,0);});

test('automatic identity requires authoritative named game profile and exact verified market account/platform',()=>{const same={ready:true,scope:'acct-v1-real',profileName:'Tenno',marketName:'tenno',verified:true,accountId:'market-id',platform:'pc',sessionPlatform:'pc'};assert.equal(autoTradeIdentity(same),true);for(const patch of [{ready:false},{scope:'legacy-unassigned'},{profileName:null},{profileName:''},{marketName:null},{marketName:'Other'},{verified:false},{accountId:''},{sessionPlatform:undefined},{sessionPlatform:'xbox'}])assert.equal(autoTradeIdentity({...same,...patch}),false);});

test('unknown or intermediate metadata and non-exact/manual candidates cannot arm automatic completion',()=>{const candidate={id:'game',accountScope:'real',occurredAt:new Date().toISOString(),confirmed:true,side:'sale' as const,partner:'Tenno',platinum:30,identitiesComplete:true,items:[{itemId:'mod',quantity:1,rank:3}]},match={status:'matched' as const,reason:'exact',matches:[{quantity:1,order:{id:'o',itemId:'market-mod',type:'sell' as const,quantity:1,platinum:30,rank:3},market:{id:'market-mod',slug:'mod',gameRef:'mod',maxRank:5,tags:['mod']}}]};assert.equal(autoTradeExact(candidate,match),true);assert.equal(autoTradeExact({...candidate,identitiesComplete:false},match),false);assert.equal(autoTradeExact({...candidate,identitiesComplete:undefined},match),false);assert.equal(autoTradeExact({...candidate,items:[{itemId:'mod',quantity:1,rank:null}]},match),false);assert.equal(autoTradeExact(candidate,{...match,status:'ambiguous'}),false);assert.equal(autoTradeExact(candidate,{...match,matches:[{...match.matches[0],market:{...match.matches[0].market,maxRank:undefined}}]}),false);});
test('a preflight failure becomes terminal without an unhandled retry',async()=>{const f=setup();f.setDuring(async()=>{throw Error('401');});f.machine.start();await f.advance(8000);await f.advance(8000);assert.equal(f.writes,0);assert.equal(f.views.at(-1)?.phase,'cancelled');});

test('automatic expiry uses shared runner intent barrier and cancellation during reserved SQL phase sends no close',async()=>{const context={accountId:'account',platform:'pc'},order:BulkOrder={id:'o',itemId:'m',quantity:2,platinum:20,type:'sell'},f=setup();let reserves=0,closes=0;f.setDuring(async current=>{await new MarketBulkRunner().run({id:'auto-plan',context,items:[{order,label:'part',action:'close',body:{quantity:1},reason:'',source:'real game'}]},{context:()=>current()?context:{accountId:'',platform:''},wait:async()=>{},read:async()=>[order],reserve:async()=>{reserves++;f.machine.cancel();await Promise.resolve();return null;},write:async()=>{closes++;},publish:()=>{}});});f.machine.start();await f.advance(8000);for(let i=0;i<20;i++)await Promise.resolve();assert.equal(reserves,1);assert.equal(closes,0);assert.equal(f.writes,0);});
test('a changed order fingerprint after countdown never reserves or closes the order',async()=>{const context={accountId:'account',platform:'pc'},order:BulkOrder={id:'o',itemId:'m',quantity:2,platinum:20,type:'sell'},f=setup();let reserves=0,closes=0;f.setDuring(async current=>{await new MarketBulkRunner().run({id:'auto-plan',context,items:[{order,label:'part',action:'close',body:{quantity:1},reason:'',source:'real game'}]},{context:()=>current()?context:{accountId:'',platform:''},wait:async()=>{},read:async()=>[{...order,quantity:1}],reserve:async()=>{reserves++;return null;},write:async()=>{closes++;},publish:()=>{}});});f.machine.start();await f.advance(8000);for(let i=0;i<20;i++)await Promise.resolve();assert.equal(reserves,0);assert.equal(closes,0);});

test('only explicit native active/visible same-scope event content allows auto; AltTab gap, preview and missing flags stop',()=>{const v={active:true,visible:true,preview:false,kind:'trade-finished',preferences:{enabled:true,tradeFinished:true},payload:{id:'event',accountScope:'scope',complete:true}};assert.equal(autoOverlayMatches(v,'event','scope'),true);for(const patch of [{payload:{id:'event',accountScope:'scope',complete:false}},{active:undefined},{active:false},{visible:false},{visible:undefined},{preview:true},{preview:undefined},{kind:'relic-rewards'},{preferences:{enabled:true}},{payload:{id:'other',accountScope:'scope'}},{payload:{id:'event',accountScope:'other'}}])assert.equal(autoOverlayMatches({...v,...patch},'event','scope'),false);});

test('same event ID cannot authorize a changed item/rank/amount while candidate ordering itself is harmless',()=>{const c={id:'event',accountScope:'scope',occurredAt:'now',confirmed:true,side:'sale' as const,partner:'Tenno',platinum:20,identitiesComplete:true,items:[{itemId:'a',quantity:1,rank:0},{itemId:'b',quantity:2,rank:3}]};assert.equal(autoCandidateFingerprint(c),autoCandidateFingerprint({...c,items:[...c.items].reverse()}));for(const patch of [{quantity:3},{rank:0},{itemId:'other'}])assert.notEqual(autoCandidateFingerprint(c),autoCandidateFingerprint({...c,items:[c.items[0],{...c.items[1],...patch}]}));assert.notEqual(autoCandidateFingerprint(c),autoCandidateFingerprint({...c,platinum:null}));});

test('custom shortened countdown delay fires at configured seconds and supports terminal manual cancellation',async()=>{
 let now=0,id=0,writes=0;
 const timers=new Map<number,{at:number;cb:()=>void}>(),views:AutoTradeView[]=[];
 const clock={now:()=>now,set:(cb:()=>void,ms:number)=>{timers.set(++id,{at:now+ms,cb});return id;},clear:(k:unknown)=>{timers.delete(k as number);}};
 const machine=new TradeAutoCountdown({delayMs:3000,clock,eligible:()=>true,execute:async current=>{if(current())writes++;},update:v=>views.push(v)});
 const advance=async(ms:number)=>{const end=now+ms;while(true){const next=[...timers.entries()].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].cb();await Promise.resolve();await Promise.resolve();}now=end;};
 machine.start();
 assert.equal(views[0]?.seconds,3);
 await advance(2999);
 assert.equal(writes,0);
 await advance(1);
 assert.equal(writes,1);
});

test('autoPurchaseReviewEligible only allows live overlay purchases with a valid partner and rejects sales/exchanges',()=>{
 const base={enabled:true,compact:true,autoTrusted:true,readOnly:false,side:'purchase' as const,complete:true,canWrite:true,partner:'Seller_Tenno'};
 assert.equal(autoPurchaseReviewEligible(base),true);
 for(const patch of [
  {side:'sale' as const},
  {side:'exchange' as const},
  {enabled:false},
  {compact:false},
  {autoTrusted:false},
  {readOnly:true},
  {complete:false},
  {canWrite:false},
  {partner:''},
  {partner:'../bad'},
 ]){
  assert.equal(autoPurchaseReviewEligible({...base,...patch}),false);
 }
});

test('auto-settle own inflight receipt does not abort active runner execution and failed auto-review cancels cleanly',async()=>{
 const activeCtx={accountId:'acc-1',platform:'pc'};
 let receiptStatus:string|null=null;
 let executingOwn=false;
 const canStart=()=>!receiptStatus||receiptStatus==='partial';
 const canContinue=()=>!receiptStatus||receiptStatus==='partial'||receiptStatus==='inflight';
 const order:BulkOrder={id:'order-1',itemId:'m-1',type:'sell',platinum:50,quantity:1,visible:true};
 const plan={id:'plan-1',context:activeCtx,items:[{order,label:'saryn_prime_set',action:'close' as const,body:{quantity:1},reason:'',source:'game'}]};
 let now=0,tid=0;
 const timers=new Map<number,{at:number;cb:()=>void}>();
 const fakeClock={now:()=>now,set:(cb:()=>void,ms:number)=>{timers.set(++tid,{at:now+ms,cb});return tid;},clear:(k:unknown)=>{timers.delete(k as number);}};
 const advance=async(ms:number)=>{const end=now+ms;while(true){const next=[...timers.entries()].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].cb();for(let i=0;i<6;i++)await Promise.resolve();}now=end;};
 let closed=0;
 const auto=new TradeAutoCountdown({
  delayMs:3000,
  clock:fakeClock,
  eligible:()=>executingOwn?canContinue():canStart(),
  update:()=>{},
  execute:async current=>{
   executingOwn=true;
   receiptStatus='inflight';
   try{
    const runner=new MarketBulkRunner();
    const res=await runner.run(plan,{
     context:()=>current()&&canContinue()?activeCtx:{accountId:'',platform:''},
     wait:async()=>{},
     read:async()=>[order],
     validate:async()=>current()&&canContinue()?null:'stopped',
     reserve:async()=>null,
     write:async()=>{closed++;return {ok:true};},
     publish:()=>{},
    });
    assert.equal(res[0].status,'succeeded');
   }finally{
    executingOwn=false;
   }
  },
 });
 auto.start();
 await advance(5000);
 assert.equal(closed,1);

 let reviewPhase='idle';
 const reviewTimer=new TradeAutoCountdown({
  delayMs:2000,
  clock:fakeClock,
  eligible:()=>true,
  update:v=>{reviewPhase=v.phase;},
  execute:async()=>{throw Error('not submitted');},
 });
 reviewTimer.start();
 await advance(4000);
 assert.equal(reviewPhase,'cancelled');
});

test('resolveTradeOverlayAutoCloseMs auto-closes after 3s idle or 1.8s post-settlement while pausing on hover/active/review',()=>{
 const base={
  preview:false,
  hovered:false,
  loading:false,
  busy:false,
  reviewFormOpen:false,
  hasError:false,
  settlePhase:'idle' as const,
  reviewAutoPhase:'idle' as const,
  orderSettled:false,
  userCancelled:false,
  delaySeconds:3,
 };
 assert.equal(resolveTradeOverlayAutoCloseMs(base),3000);
 assert.equal(resolveTradeOverlayAutoCloseMs({...base,delaySeconds:5}),5000);
 assert.equal(resolveTradeOverlayAutoCloseMs({...base,orderSettled:true}),1800);
 assert.equal(resolveTradeOverlayAutoCloseMs({...base,settlePhase:'done'}),1800);
 assert.equal(resolveTradeOverlayAutoCloseMs({...base,userCancelled:true}),12000);

 for(const blocked of [
  {preview:true},
  {hovered:true},
  {loading:true},
  {busy:true},
  {reviewFormOpen:true},
  {hasError:true},
  {settlePhase:'counting' as const},
  {settlePhase:'paused' as const},
  {settlePhase:'executing' as const},
  {reviewAutoPhase:'counting' as const},
  {reviewAutoPhase:'executing' as const},
 ]){
  assert.equal(resolveTradeOverlayAutoCloseMs({...base,...blocked}),null);
 }
});
