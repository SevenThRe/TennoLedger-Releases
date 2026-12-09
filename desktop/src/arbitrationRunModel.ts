export type ArbitrationView='schedule'|'preferences'|'history';
export type RunMetadata={notes:string;role:string;favorite:boolean;manualVitus:number|null};
export type RunInterval={index:number;kind:string;start:number;end:number|null;complete:boolean;drones:number};
export type SpawnPosition={seconds:number;x:number;y:number;z:number;kind:'enemy'|'drone'|'objective';name:string};
export type AgentType={name:string;kind:string;count:number};
export type ArbitrationRun={id:string;nodeId:string;node:string;planet:string;missionType:string;source:string;status:string;startUtc:string|null;endUtc:string|null;startLogSeconds:number;lastLogSeconds:number;gameplayStart:number|null;gameplayEnd:number|null;isHost:boolean|null;startObserved:boolean;hasGap:boolean;droneTelemetry:boolean;wavesCompleted:number;rewardCycles:number|null;enemySpawns:number|null;droneSpawns:number;intervals:RunInterval[];timeline:{seconds:number;kind:string;label:string}[];samples:{seconds:number;enemies:number;drones:number;live:number}[];droneTimes:number[];qualityNotes:string[];retainedLog?:string;logTruncated?:boolean;positions?:SpawnPosition[];agentTypes?:AgentType[];metadata:RunMetadata;vitusStart?:number|null;vitusEnd?:number|null;actualVitus?:number|null};
export type RunFilter={search:string;status:string;favoritesOnly:boolean;offset:number};
export type RunPage={runs:ArbitrationRun[];total:number};
export type CaptureStatus={code:string;error:string|null;current:ArbitrationRun|null;autoOpen:boolean;liveWindowVisible?:boolean};
export const emptyCapture:CaptureStatus={code:'waiting-account',error:null,current:null,autoOpen:true,liveWindowVisible:false};
export function missionSeconds(r:ArbitrationRun,nowLogSeconds=r.lastLogSeconds){return r.gameplayStart===null?null:Math.max(0,(r.gameplayEnd??nowLogSeconds)-r.gameplayStart);}
export function durationLabel(seconds:number|null){if(seconds===null||!Number.isFinite(seconds))return '—';const s=Math.max(0,Math.floor(seconds));return s>=3600?`${Math.floor(s/3600)}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`:`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
export const runStatus=(status:string,en=false)=>en?({recording:'Recording',completed:'Completed',failed:'Failed',aborted:'Aborted',ended:'Ended',interrupted:'Interrupted'}[status]??status):({recording:'进行中',completed:'已完成',failed:'失败',aborted:'已中止',ended:'已结束',interrupted:'采集中断'}[status]??status);
export function runSourceLabel(source:string,en=false):string{
 const norm=source.trim().toLowerCase();
 if(norm==='live'||norm==='live-ee-log')return en?'Live':'实时采集';
 if(norm==='import'||norm==='import-ee-log')return en?'Imported':'日志导入';
 if(norm==='offline-replay')return en?'Offline replay':'离线回放';
 return source;
}
const QUALITY_NOTE_EN:Readonly<Record<string,string>>={
 '日志单行超限，已跳过':'An oversized log line was skipped',
 '半途开始采集，缺少任务起点':'Capture started mid-mission; mission start is missing',
 '日志超过五分钟没有事件':'No log events recorded for more than 5 minutes',
 '房主迁移，统计可能不完整':'Host migration occurred; statistics may be incomplete',
 '波次记录达到上限':'Interval record limit reached',
 '缺少首波起点':'Missing first interval start timestamp',
 '采样数量达到上限':'Sample record limit reached',
};
export function localizeArbitrationQualityNote(note:string,en=false):string{
 if(!en)return note;
 return Object.hasOwn(QUALITY_NOTE_EN,note)?QUALITY_NOTE_EN[note]:note;
}
export function formatArbitrationEventLabel(event:{kind:string;label:string},en=false):string{
 if(event.kind==='end')return runStatus(event.label,en);
 if(!en)return event.label;
 if(event.kind==='start')return 'Gameplay begins';
 if(event.kind==='migration')return 'Host migration';
 if(event.kind==='wave'){const n=event.label.match(/\d+/)?.[0];return n?'Wave '+n:'Wave';}
 if(event.kind==='reward'||event.kind==='rotation'){const n=event.label.match(/\d+/)?.[0];return n?'Reward rotation '+n:'Reward rotation';}
 return event.label;
}
export const isLiveRecording=(r:Pick<ArbitrationRun,'status'>|null|undefined)=>r?.status==='recording';
export const summaryIntervalMode=(r:Pick<ArbitrationRun,'intervals'|'wavesCompleted'>):'wave'|'rotation'=>(r.intervals.some(i=>i.kind==='wave')||r.wavesCompleted>0)?'wave':'rotation';
export const vitusAssumptions='满加成预估按 arbi.guide 模型（资源双倍 + 掉落几率双倍 + 18% 寻回兽，且所有生成无人机均被击杀并拾取）；无加成期望按基础 6% 无人机掉落 + 轮次奖励计算。实得精华通过撤离前后库存增量自动统计或手动填写。';
// Independent expression of the published arbi.guide expectation model used in AlecaFrame 3.0.4.
export function expectedVitus(drones:number,cycles:number,blessed=false,mirror=false){return drones*(blessed?.354:.2832)+cycles+(mirror?2:3)*(.07*Math.min(cycles,4)+.10*Math.max(cycles-4,0));}
/** Unboosted baseline expectation: base 6% drone drop (1 VE) + guaranteed rotation Vitus + rotation drop table. */
export function expectedVitusBase(drones:number,cycles:number,mirror=false){return drones*.06+cycles+(mirror?2:3)*(.07*Math.min(cycles,4)+.10*Math.max(cycles-4,0));}
export type ObservedVitus={value:number;source:'manual'|'inventory';before:number|null;after:number|null;ratePerMin:number|null;ratePerHour:number|null};
export function observedVitus(r:ArbitrationRun,nowLogSeconds=r.lastLogSeconds):ObservedVitus|null{
 const manual=r.metadata?.manualVitus;
 const actual=r.actualVitus;
 const valid=(n:number|null|undefined):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
 const seconds=missionSeconds(r,nowLogSeconds);
 if(valid(manual)){
  return {value:manual,source:'manual',before:valid(r.vitusStart)?r.vitusStart:null,after:valid(r.vitusEnd)?r.vitusEnd:null,ratePerMin:seconds&&seconds>0?manual*60/seconds:null,ratePerHour:seconds&&seconds>0?manual*3600/seconds:null};
 }
 if(valid(actual)){
  return {value:actual,source:'inventory',before:valid(r.vitusStart)?r.vitusStart:null,after:valid(r.vitusEnd)?r.vitusEnd:null,ratePerMin:seconds&&seconds>0?actual*60/seconds:null,ratePerHour:seconds&&seconds>0?actual*3600/seconds:null};
 }
 return null;
}
export function runEstimate(r:ArbitrationRun){const seconds=missionSeconds(r);if(!r.droneTelemetry||r.rewardCycles===null||seconds===null||r.gameplayStart===null||r.droneTimes.length!==r.droneSpawns)return null;const start=r.gameplayStart,end=r.gameplayEnd??r.lastLogSeconds;const drones=r.droneTimes.filter(t=>Number.isFinite(t)&&t>=start&&t<=end).length;const mirror=r.missionType==='Mirror Defense'||['SolNode719','SolNode450'].includes(r.nodeId)||['Munio','Tyana Pass'].includes(r.node);const base=expectedVitusBase(drones,r.rewardCycles,mirror),low=expectedVitus(drones,r.rewardCycles,false,mirror),high=expectedVitus(drones,r.rewardCycles,true,mirror);return {base,low,high,drones,lowRate:seconds>0?low*60/seconds:null,highRate:seconds>0?high*60/seconds:null,droneRate:seconds>0?drones*60/seconds:null};}
export function rangeLabel(low:number,high:number){return Math.abs(low-high)<.05?low.toFixed(1):`${low.toFixed(1)}–${high.toFixed(1)}`;}
export function intervalStats(run:ArbitrationRun){const durations=run.intervals.filter(w=>w.complete&&w.end!==null).map(w=>w.end!-w.start).sort((a,b)=>a-b);const n=durations.length;return n?{fastest:durations[0],median:n%2?durations[Math.floor(n/2)]:(durations[n/2-1]+durations[n/2])/2,slowest:durations[n-1]}:null;}
