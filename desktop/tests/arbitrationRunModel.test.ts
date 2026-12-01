import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durationLabel,expectedVitus,expectedVitusBase,intervalStats,isLiveRecording,missionSeconds,observedVitus,rangeLabel,runEstimate,summaryIntervalMode,type ArbitrationRun} from '../src/arbitrationRunModel.ts';
const run=():ArbitrationRun=>({id:'arby-test',nodeId:'SolNode707',node:'Hyf',planet:'Deimos',missionType:'Defense',source:'test',status:'aborted',startUtc:null,endUtc:null,startLogSeconds:218.317,lastLogSeconds:280.4,gameplayStart:231.292,gameplayEnd:280.4,isHost:true,startObserved:true,hasGap:false,droneTelemetry:true,wavesCompleted:3,rewardCycles:1,enemySpawns:54,droneSpawns:4,intervals:[],timeline:[],samples:[],droneTimes:[231.3,261.406,265.334,279.882],qualityNotes:[],metadata:{notes:'',role:'',favorite:false,manualVitus:null}});
test('Hyf screenshot: 49 seconds, 4 drones and 2.3-2.6 expected VE',()=>{const r=run(),e=runEstimate(r)!;assert.equal(durationLabel(missionSeconds(r)),'0:49');assert.equal(rangeLabel(e.low,e.high),'2.3–2.6');assert.equal(rangeLabel(e.lowRate!,e.highRate!),'2.9–3.2');assert.equal(e.droneRate!.toFixed(1),'4.9');});
test('missing spawn telemetry, missing start or incomplete rewards is unknown',()=>{for(const change of [{droneTelemetry:false},{gameplayStart:null},{rewardCycles:null},{droneSpawns:8}])assert.equal(runEstimate({...run(),...change}),null);});
test('setup and post extraction drones are excluded',()=>{const r=run();r.droneTimes=[220,231.3,265,290];const e=runEstimate(r)!;assert.equal(e.drones,2);assert.equal(e.low,expectedVitus(2,1));});
test('manual actual VE does not change expectation',()=>{const r=run(),before=runEstimate(r);r.metadata.manualVitus=999;assert.deepEqual(runEstimate(r),before);});
test('reward table first four cycles and mirror defense model',()=>{assert.equal(expectedVitus(0,4),4.84);assert.ok(Math.abs(expectedVitus(0,5)-6.14)<1e-12);assert.ok(Math.abs(expectedVitus(0,4,false,true)-4.56)<1e-12);});
test('median uses only complete intervals and duration handles hours',()=>{const r=run();r.intervals=[{index:1,kind:'wave',start:0,end:20,complete:true,drones:1},{index:2,kind:'wave',start:20,end:30,complete:true,drones:1},{index:3,kind:'wave',start:30,end:null,complete:false,drones:1}];assert.deepEqual(intervalStats(r),{fastest:10,median:15,slowest:20});assert.equal(durationLabel(3661),'1:01:01');assert.equal(durationLabel(null),'—');});
test('summary interval mode and live recording guard handle client defense vs host defense',()=>{assert.equal(summaryIntervalMode({wavesCompleted:3,intervals:[]}),'wave');assert.equal(summaryIntervalMode({wavesCompleted:0,intervals:[{index:1,kind:'rotation',start:10,end:190,complete:true,drones:0}]}),'rotation');assert.equal(isLiveRecording({status:'recording'}),true);for(const status of ['completed','aborted','ended','interrupted'])assert.equal(isLiveRecording({status}),false);});
test('observedVitus prefers manual override, falls back to inventory delta, and computes unboosted base expectation',()=>{
 const r=run();
 r.gameplayStart=0;r.gameplayEnd=145;r.lastLogSeconds=145;r.wavesCompleted=6;r.rewardCycles=2;r.droneSpawns=9;
 r.droneTimes=[10,25,40,55,70,85,100,115,130];
 const est=runEstimate(r)!;
 assert.equal(rangeLabel(est.low,est.high),'5.0–5.6');
 assert.ok(est.base<3.1&&est.base>2.8);
 assert.equal(est.base,expectedVitusBase(9,2,false));
 assert.equal(observedVitus(r),null);

 r.vitusStart=120;r.vitusEnd=122;r.actualVitus=2;
 const inv=observedVitus(r)!;
 assert.equal(inv.source,'inventory');
 assert.equal(inv.value,2);
 assert.equal(inv.before,120);
 assert.equal(inv.after,122);
 assert.ok(Math.abs(inv.ratePerMin!-(2*60/145))<1e-9);

 r.metadata.manualVitus=3;
 const manual=observedVitus(r)!;
 assert.equal(manual.source,'manual');
 assert.equal(manual.value,3);
});
