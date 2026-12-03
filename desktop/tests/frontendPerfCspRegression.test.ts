import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fetchJsonCached,clearStaticDataCache} from '../src/staticDataCache.ts';
import {refreshCollectionState} from '../src/collectionRefresh.ts';

const read=(relativePath:string)=>readFileSync(new URL(relativePath,import.meta.url),'utf8');

test('desktop/index.html and FarmRoutes.tsx contain zero inline <style> tags (prevents Tauri CSP nonce injection)',()=>{
 const indexHtml=read('../index.html');
 assert.doesNotMatch(indexHtml,/<style\b/i,'desktop/index.html must never contain <style> tags (triggers __TAURI_STYLE_NONCE__ and breaks MotionNumber)');

 const farmRoutes=read('../src/FarmRoutes.tsx');
 assert.doesNotMatch(farmRoutes,/<style\b/i,'FarmRoutes.tsx must not render inline <style> tags');
 assert.match(farmRoutes,/import\s+['"]\.\/farmRoutes\.css['"]/);

 const farmRoutesCss=read('../src/farmRoutes.css');
 assert.match(farmRoutesCss,/\.farmRoutesGrid\{/);
});

test('fetchJsonCached deduplicates concurrent/repeat requests and evicts rejected promises for retry',async()=>{
 clearStaticDataCache();
 const originalFetch=globalThis.fetch;
 let calls=0;
 let shouldFail=true;
 globalThis.fetch=(async(input:string|URL|Request)=>{
  calls++;
  if(shouldFail)return {ok:false,status:503,json:async()=>({})} as Response;
  return {ok:true,status:200,json:async()=>({url:String(input),calls})} as Response;
 }) as typeof fetch;
 try{
  await assert.rejects(fetchJsonCached('/test-retry.json','Unavailable'),/Unavailable/);
  assert.equal(calls,1);

  shouldFail=false;
  const [a,b]=await Promise.all([
   fetchJsonCached<{url:string;calls:number}>('/test-retry.json'),
   fetchJsonCached<{url:string;calls:number}>('/test-retry.json'),
  ]);
  assert.equal(calls,2,'Concurrent callers must share one in-flight fetch');
  assert.deepEqual(a,b);
  assert.equal(a.calls,2);

  const c=await fetchJsonCached<{url:string;calls:number}>('/test-retry.json');
  assert.equal(calls,2,'Cached entry must be reused without refetching');
  assert.equal(c,a);
 }finally{
  clearStaticDataCache();
  globalThis.fetch=originalFetch;
 }
});

test('refreshCollectionState applies snapshot immediately without waiting for slow crafting_readiness',async()=>{
 let resolveReadiness!:(v:Record<string,boolean>)=>void;
 const readinessPromise=new Promise<Record<string,boolean>>(r=>{resolveReadiness=r;});
 let snapshotApplied:unknown=null;
 let readinessApplied:unknown=null;

 const task=refreshCollectionState(
  async()=>({masteryRank:30}),
  ()=>readinessPromise,
  ()=>true,
  v=>{snapshotApplied=v;},
  v=>{readinessApplied=v;},
 );

 // Yield microtasks for load() to settle while readinessPromise is still pending.
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(snapshotApplied,{masteryRank:30},'Snapshot must apply before crafting_readiness settles');
 assert.equal(readinessApplied,null);

 resolveReadiness({'/Lotus/Frame':true});
 const errors=await task;
 assert.deepEqual(errors,[]);
 assert.deepEqual(readinessApplied,{'/Lotus/Frame':true});
});

test('useMarketPrices removes 5s polling storm and window focus refetch',()=>{
 const src=read('../src/useMarketPrices.ts');
 assert.doesNotMatch(src,/setInterval\([^,]+,\s*5000\s*\)/);
 assert.doesNotMatch(src,/addEventListener\(\s*['"]focus['"]/);
 assert.match(src,/60_000/);
 assert.match(src,/market-prices-updated/);
});

test('main.tsx eliminates tab-switch sync storm, key={accountScope} remounts, and blank Ordis workspace gaps',()=>{
 const mainSrc=read('../src/main.tsx');
 assert.doesNotMatch(mainSrc,/collector_request_refresh[^\n]*\[page\]/);
 assert.doesNotMatch(mainSrc,/<Navigation\s+key=/);
 assert.doesNotMatch(mainSrc,/<CollectionWorldLayout\s+key=\{accountScope\}/);
 assert.match(mainSrc,/\['foundry','mastery','inventory'\]\.includes\(page\)\?'collection-shell':page/);

 // Ordis mount invariant, non-null Suspense fallback, ErrorBoundary, and deferred float startup.
 assert.match(mainSrc,/useEffect\(\(\)=>\{if\(page==='ordis'\)setAssistantMounted\(true\);\},\[page\]\)/);
 assert.match(mainSrc,/\{\(assistantMounted\|\|page==='ordis'\)&&<div className="ordisPageHost"/);
 assert.match(mainSrc,/class OrdisWorkspaceBoundary extends React\.Component/);
 assert.match(mainSrc,/reportClientFault\('handled_error',error\)/);
 assert.match(mainSrc,/<React\.Suspense fallback=\{<OrdisLoadingShell/);
 assert.match(mainSrc,/setTimeout\(\(\)=>\{[\s\S]*?ordis_float_show[\s\S]*?\},1200\)/);

 const styleCss=read('../src/style.css');
 assert.match(styleCss,/main\.ordisWorkspaceMain\{/);
 assert.match(styleCss,/\.ordisPageHost:not\(\[hidden\]\)\{/);
 assert.match(styleCss,/\.ordisLoadingShell/);
 assert.match(styleCss,/\.ordisErrorFallback/);
});

test('static JSON, snapshot, ledger, collector, and world polling performance invariants hold',()=>{
 const routineSrc=read('../src/useRoutineAdvisor.ts');
 assert.doesNotMatch(routineSrc,/\/syndicates\.json/);
 assert.match(routineSrc,/\/syndicate-catalog\.json/);
 assert.match(routineSrc,/options\?:\s*\{\s*enabled\?:\s*boolean\s*\}/);

 const todoHostSrc=read('../src/TodoRuntimeHost.tsx');
 assert.match(todoHostSrc,/useRoutineAdvisor\(en,\s*\{\s*enabled:\s*hasActiveRoutineTodos\s*\}\)/);

 const collectionSrc=read('../src/Collection.tsx');
 assert.match(collectionSrc,/fetchJsonCached/);
 assert.match(collectionSrc,/hasPendingRecipes/);
 assert.match(collectionSrc,/if\(!hasPendingRecipes\|\|resourceMeta\)return;/);

 const ledgerSrc=read('../src/useLedger.ts');
 assert.match(ledgerSrc,/new Set\(\['overview','analytics'\]\)/);

 const collectorSrc=read('../src/Collector.tsx');
 assert.match(collectorSrc,/s\.enabled&&!s\.lastInventoryAt&&s\.scanCode!=='helper-fetching'/);

 const worldSrc=read('../src/WorldProvider.tsx');
 assert.match(worldSrc,/native&&!isOrdisFloatHost\?setInterval\(/);
 assert.match(worldSrc,/60_000/);

 const saleSrc=read('../src/InventorySale.tsx');
 assert.match(saleSrc,/const EMPTY_SLUGS/);
 assert.match(saleSrc,/const EMPTY_PRICES/);
 assert.match(saleSrc,/const EMPTY_META/);
 assert.match(saleSrc,/const EMPTY_SAFETY/);
 assert.match(saleSrc,/if\(!enabled\)return;/);
});

test('tauri.conf.json CSP allows blob: images and WASM eval required by Rive Sentinel avatars',()=>{
 const tauriConf=JSON.parse(read('../src-tauri/tauri.conf.json')) as {app?:{security?:{csp?:string}}};
 const csp=tauriConf.app?.security?.csp??'';
 assert.match(csp,/\bscript-src\b[^;]*'wasm-unsafe-eval'/);
 assert.match(csp,/\bimg-src\b[^;]*\bblob:/);
 assert.match(csp,/\bconnect-src\b[^;]*\bblob:/);
});
