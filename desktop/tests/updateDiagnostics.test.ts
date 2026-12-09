import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import {build} from 'esbuild';
import * as diagnostics from '../src/updateDiagnostics.ts';
import {runUpdate,type UpdateState} from '../src/updateFlow.ts';
const malicious='https://proxyuser:proxypass@evil.invalid/a?token=secret Authorization: Bearer private';
const diagnostic=(kind='timeout',stage='manifest')=>JSON.stringify({type:'update-diagnostic',schema:1,kind,stage,elapsedMs:15001,status:null,causes:['unknown','timeout']});
const exports:any={};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/UpdateFailureNotice.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:(name:string)=>name==='react'?React:name==='react/jsx-runtime'?jsx:diagnostics});
test('actual update error component renders Chinese stages, safe diagnostics and fixed official recovery',()=>{
 for(const stage of ['manifest','signature','archive'])for(const kind of ['timeout','connect','tls','http','parse','signature','hash']){
  const html=renderToStaticMarkup(React.createElement(exports.default,{error:diagnostic(kind,stage),en:false}));
  assert.ok(html.includes('15001 ms'));assert.ok(html.includes('复制诊断'));assert.ok(html.includes(diagnostics.manualUpdateUrl));assert.ok(html.includes(diagnostics.gitlabUpdateUrl));assert.ok(html.includes('0.1.8'));assert.ok(!html.includes('更新成功'));
 }
});
test('network check report formatting summarizes recommended mirror and probe status',()=>{
 const report:diagnostics.NetworkCheckReport={
  checkedAt:'2026-12-01T00:00:00Z',
  recommended:'gitlab',
  mirrors:[
   {id:'github',reachable:false,latencyMs:4001,status:null,errorKind:'timeout',releaseUrl:diagnostics.manualUpdateUrl},
   {id:'gitlab',reachable:true,latencyMs:215,status:200,errorKind:null,releaseUrl:diagnostics.gitlabUpdateUrl},
  ],
 };
 assert.ok(diagnostics.networkCheckSummary(report,false).includes('GitLab'));
 assert.ok(diagnostics.mirrorProbeSummary(report.mirrors[0],false).includes('超时'));
 assert.ok(diagnostics.mirrorProbeSummary(report.mirrors[1],false).includes('215 ms'));
 assert.ok(diagnostics.networkCheckSummary({...report,recommended:null},true).includes('No update mirror'));
});
test('untrusted nested strings, URLs, headers and diagnostic fields cannot escape into UI or exported diagnostics',()=>{
 for(const error of [malicious,Error(malicious),JSON.stringify({type:'update-diagnostic',schema:1,stage:malicious,kind:malicious,elapsedMs:malicious,status:malicious,causes:[malicious,{cause:malicious}],url:malicious}),{cause:Error(malicious)}]){
  const safe=diagnostics.safeUpdateError(error);const html=renderToStaticMarkup(React.createElement(exports.default,{error,en:true}));
  for(const secret of ['proxyuser','proxypass','evil.invalid','token=','Authorization','private']){assert.ok(!safe.includes(secret));assert.ok(!html.includes(secret));}
  assert.ok(html.includes('cause unknown'));assert.ok(html.includes('Official full installer'));
 }
});
test('startup flow reports a safe failure and never installs after failed check/download',async()=>{
 for(const phase of ['check','download']){let installed=0;const states:UpdateState[]=[];
  await runUpdate({check:async()=>{if(phase==='check')throw Error(diagnostic());return {version:'1.0.0',download:async()=>{throw Error(malicious);},install:async()=>{installed++;},close:async()=>{}};},prepare:async()=>{},resume:async()=>{}},s=>states.push(s));
  assert.equal(installed,0);assert.equal(states.at(-1)?.phase,'error');assert.ok(!states.at(-1)?.error?.includes('secret'));
 }
});
test('actual applicationUpdate keeps null fallback but blocks every error and sanitizes full-updater failure',async()=>{
 const result=await build({entryPoints:[new URL('../src/applicationUpdate.ts',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')],bundle:true,write:false,format:'iife',globalName:'AppUpdate',plugins:[{name:'mock',setup(b){b.onResolve({filter:/^@tauri-apps\//},a=>({path:a.path,namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({loader:'js',contents:a.path.endsWith('/core')?'export const invoke=(...a)=>globalThis.invokeMock(...a);':a.path.endsWith('/event')?'export const listen=async()=>()=>{};':'export const check=(...a)=>globalThis.checkMock(...a);'}));}}]});
 for(const kind of [null,'timeout','connect','tls','http','parse','signature','validation','range','hash','unknown']){let fallback=0;const ctx:any={Error,invokeMock:async()=>{if(kind)throw Error(diagnostic(kind));return null;},checkMock:async()=>{fallback++;return null;}};vm.createContext(ctx);vm.runInContext(result.outputFiles[0].text,ctx);
  if(kind){await assert.rejects(ctx.AppUpdate.checkApplicationUpdate(),e=>JSON.parse((e as Error).message).kind===kind);assert.equal(fallback,0);}else{assert.equal(await ctx.AppUpdate.checkApplicationUpdate(),null);assert.equal(fallback,1);}
 }
 const ctx:any={Error,invokeMock:async()=>null,checkMock:async()=>{throw Error(malicious);}};vm.createContext(ctx);vm.runInContext(result.outputFiles[0].text,ctx);await assert.rejects(ctx.AppUpdate.checkApplicationUpdate(),e=>!String(e).includes('secret'));
});
test('mirror probe summary displays optional direct/proxy transport badge in both zh and en',()=>{
 const directProbe:diagnostics.MirrorProbe={id:'gitlab',reachable:true,latencyMs:4450,status:200,errorKind:null,releaseUrl:diagnostics.gitlabUpdateUrl,transport:'direct'};
 const proxyFailProbe:diagnostics.MirrorProbe={id:'github',reachable:false,latencyMs:5004,status:null,errorKind:'tls',releaseUrl:diagnostics.manualUpdateUrl,transport:'proxy'};
 assert.equal(diagnostics.mirrorProbeSummary(directProbe,false),'可用 · 直连 (4450 ms)');
 assert.equal(diagnostics.mirrorProbeSummary(directProbe,true),'Reachable · Direct (4450 ms)');
 assert.equal(diagnostics.mirrorProbeSummary(proxyFailProbe,false),'TLS 失败 · 代理 (5004 ms)');
 assert.equal(diagnostics.mirrorProbeSummary(proxyFailProbe,true),'TLS error · Proxy (5004 ms)');
});
test('route attempt diagnostics stay strictly allowlisted, capped at 8, and summarized bilingually',()=>{
 const validDiag=JSON.stringify({
  type:'update-diagnostic',
  schema:1,
  stage:'archive',
  kind:'tls',
  elapsedMs:5004,
  status:null,
  causes:['tls'],
  mirror:'gitlab',
  transport:'direct',
  attempts:[
   {mirror:'github',transport:'proxy',kind:'tls',elapsedMs:5004,status:null},
   {mirror:'gitlab',transport:'proxy',kind:'http',elapsedMs:320,status:503},
   {mirror:'gitlab',transport:'direct',kind:'timeout',elapsedMs:8001,status:null},
  ],
 });
 const zhSummary=diagnostics.updateErrorSummary(validDiag,false);
 assert.ok(zhSummary.includes('GitHub/代理 TLS'),zhSummary);
 assert.ok(zhSummary.includes('GitLab/代理 HTTP 503'),zhSummary);
 assert.ok(zhSummary.includes('GitLab/直连 超时'),zhSummary);
 const enSummary=diagnostics.updateErrorSummary(validDiag,true);
 assert.ok(enSummary.includes('GitHub/Proxy TLS'),enSummary);
 assert.ok(enSummary.includes('GitLab/Direct Timeout'),enSummary);

 const forged=JSON.stringify({
  type:'update-diagnostic',
  schema:1,
  stage:'archive',
  kind:'tls',
  elapsedMs:100,
  status:null,
  causes:['tls'],
  mirror:malicious,
  transport:malicious,
  attempts:[
   {mirror:malicious,transport:'proxy',kind:'tls',elapsedMs:10,status:null,url:malicious},
   ...Array.from({length:12},(_,i)=>({mirror:i%2===0?'github':'gitlab',transport:i%2===0?'proxy':'direct',kind:malicious,elapsedMs:i,status:999,extra:malicious})),
  ],
 });
 const safe=diagnostics.safeUpdateError(forged);
 for(const secret of ['proxyuser','proxypass','evil.invalid','token=','Authorization','private']){
  assert.ok(!safe.includes(secret),safe);
 }
 const parsed=JSON.parse(safe);
 assert.equal(parsed.mirror,undefined);
 assert.equal(parsed.transport,undefined);
 assert.ok(Array.isArray(parsed.attempts));
 assert.equal(parsed.attempts.length,7);
 assert.equal(parsed.attempts[0].kind,'unknown');
 assert.equal(parsed.attempts[0].status,null);
});
test('startup update failure heading distinguishes download/archive, install, rollback, and check errors',()=>{
 const archiveErr=diagnostic('tls','archive');
 const downloadErr=diagnostic('timeout','download');
 const installErr=diagnostic('unknown','install');
 const prepareErr=diagnostic('unknown','prepare');
 const manifestErr=diagnostic('timeout','manifest');
 const rollbackErr=JSON.stringify({type:'update-diagnostic',schema:1,stage:'install',kind:'rollback',elapsedMs:null,status:null,causes:[]});

 assert.equal(diagnostics.startupUpdateFailureHeading(archiveErr,false),'更新下载失败');
 assert.equal(diagnostics.startupUpdateFailureHeading(archiveErr,true),'Update download failed');
 assert.equal(diagnostics.startupUpdateFailureHeading(downloadErr,false),'更新下载失败');
 assert.equal(diagnostics.startupUpdateFailureHeading(downloadErr,true),'Update download failed');
 assert.equal(diagnostics.startupUpdateFailureHeading(installErr,false),'更新安装失败');
 assert.equal(diagnostics.startupUpdateFailureHeading(installErr,true),'Update install failed');
 assert.equal(diagnostics.startupUpdateFailureHeading(prepareErr,false),'更新安装失败');
 assert.equal(diagnostics.startupUpdateFailureHeading(manifestErr,false),'暂时无法检查更新');
 assert.equal(diagnostics.startupUpdateFailureHeading(manifestErr,true),'Could not check for updates');
 assert.equal(diagnostics.startupUpdateFailureHeading(rollbackErr,false),'上次更新已回滚');
 assert.equal(diagnostics.startupUpdateFailureHeading(rollbackErr,true),'Previous update rolled back');

 const startupSource=readFileSync(new URL('../src/StartupUpdate.tsx',import.meta.url),'utf8');
 assert.ok(startupSource.includes('startupUpdateFailureHeading('));
});
