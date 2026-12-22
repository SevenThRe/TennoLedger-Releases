import type {BountyPreferences,BountySyndicate} from './bountyModel.ts';
import {defaultBountyPreferences} from './bountyModel.ts';
import type {FissureMode} from './fissureModes.ts';
import {itemName} from './itemNames.ts';
export type {BountyPreferences,BountySyndicate};
export type WorldEvent={id:string;kind:string;nodeId:string;node:string;planet:string;missionType:string;faction:string;tier?:string|null;steelPath:boolean;voidStorm?:boolean;activation:string;expiry:string;rewards:string[];rating?:string|null;predicted:boolean};
export type Cycle={id:string;name:string;state:string;nextState:string;expiry:string};
export type FissureRule={id:string;type:string;mode:string;location:string;steelPath:string};
export type RewardPreferences={enabled:boolean;catalyst:boolean;reactor:boolean;exilus:boolean;anyWeaponPart?:boolean;weaponParts:string[]};
export type DeliverySettings={windowsEnabled:boolean;soundEnabled:boolean;onlyBackgroundGame:boolean;webhookEnabled:boolean;webhookConfigured:boolean;messageTemplate:string;conversationEnabled?:boolean;conversationTemplate?:string;wfmMessageTemplate?:string;webhookUrl?:string;clearWebhook?:boolean};
export type WorldReward={id:string;name:string;quantity:number;category:'catalyst'|'reactor'|'exilus'|'weapon'|'other'};
export type RewardMission={id:string;kind:'invasion'|'alert'|'event';nodeId:string;node:string;planet:string;missionType:string;activation:string;expiry:string|null;side:'attacker'|'defender'|null;faction:string;progressPercent:number|null;requiredCompletions:number|null;eventTarget:number|null;rewards:WorldReward[]};
export const defaultRewardPreferences=():RewardPreferences=>({enabled:false,catalyst:true,reactor:true,exilus:true,anyWeaponPart:false,weaponParts:[]});
export const defaultDelivery=():DeliverySettings=>({windowsEnabled:true,soundEnabled:true,onlyBackgroundGame:true,webhookEnabled:false,webhookConfigured:false,messageTemplate:'{body}',conversationEnabled:true,conversationTemplate:'收到来自 <PLAYER_NAME> 的新游戏会话',wfmMessageTemplate:'新 Warframe.market 消息：<WFM_MESSAGE>'});
export const activeReward=(row:RewardMission,now=Date.now())=>Date.parse(row.activation)<=now&&(!row.expiry||Date.parse(row.expiry)>now);
export function matchesReward(reward:WorldReward,p:RewardPreferences){return reward.category==='weapon'?(Boolean(p.anyWeaponPart)||p.weaponParts.includes(reward.id)):reward.category==='catalyst'?p.catalyst:reward.category==='reactor'?p.reactor:reward.category==='exilus'?p.exilus:false;}
export function rewardOwned(counts:Record<string,number>|undefined,complete:boolean|undefined,id:string):number|null{return counts&&Object.hasOwn(counts,id)?counts[id]:complete?0:null;}
export function rewardDisplayName(reward:Pick<WorldReward,'id'|'name'|'category'>,item:{name:string;zh?:string;category?:string}|undefined,parents:readonly {name:string;zh?:string}[],en=false){
 if(reward.id==='@credits')return en?'Credits':'现金';
 const leaf=reward.id.split('/').at(-1)??'',special:Record<string,[string,string]>={OrokinCatalyst:['奥罗金催化剂','Orokin Catalyst'],OrokinReactor:['奥罗金反应堆','Orokin Reactor'],UtilityUnlocker:['特殊功能槽连接器','Exilus Adapter'],WeaponUtilityUnlocker:['武器特殊功能槽连接器','Exilus Weapon Adapter'],EnergyComponent:['电磁力场装置','Fieldron'],BioComponent:['突变原聚合物','Mutagen Mass'],ChemComponent:['爆燃喷射器','Detonite Injector'],InfestedAladCoordinate:['异融阿拉德 V 导航坐标','Mutalist Alad V Nav Coordinate'],Kuva:['赤毒','Kuva'],Forma:['塑形块','Forma'],UmbraForma:['暗影塑形块','Umbra Forma'],AuraForma:['光环塑形块','Aura Forma'],StanceForma:['架势塑形块','Stance Forma'],Nitain:['泥炭萃取物','Nitain Extract'],Tellurium:['碲','Tellurium']};
 const base=leaf.replace(/Blueprint$/,'');if(Object.hasOwn(special,base))return special[base][en?1:0]+(leaf.endsWith('Blueprint')?(en?' Blueprint':'蓝图'):'');
 const name=item?itemName({...item,id:reward.id},en):itemName({id:reward.id,name:reward.name},en);
 if(parents.length&&(reward.category==='weapon'||item?.category==='component')){const parent=[...new Set(parents.map(p=>itemName(p,en)))].slice(0,3).filter(p=>!name.toLowerCase().includes(p.toLowerCase()));if(parent.length)return parent.join(' / ')+' '+name;}
 return name;
}
export type Subscriptions={fissureEnabled:boolean;fissureAll?:boolean;fissureRules:FissureRule[];alertEnabled:boolean;alertRewards:string[];arbitrationEnabled:boolean;arbitrationTiers:string[];arbitrationNodes:string[];arbitrationPreferences?:import('./arbitrationModel').ArbitrationPreferences|null;cycleStates:string[];timerLeadMinutes?:number;rewardPreferences?:RewardPreferences;bountyPreferences?:BountyPreferences;delivery?:DeliverySettings};
export type WorldNotice={id:string;title:string;body:string;createdAt:string;kind:string;deliveryError?:string|null;systemState?:string|null};
export function noticeForScope(notice:WorldNotice,scope:string){for(const prefix of ['riven-monitor:','conversation:'])if(notice.id.startsWith(prefix))return notice.id.slice(prefix.length).split(':')[0]===scope;return true;}
export type CircuitSchedule={Activation:{$date:{$numberLong:string}};Expiry:{$date:{$numberLong:string}};CategoryChoices:{Category:string;Choices:string[]}[]};
export type VoidTrader={Activation:{$date:{$numberLong:string}};Expiry:{$date:{$numberLong:string}};Node:string;Manifest?:{ItemType:string;PrimePrice:number;RegularPrice:number}[]};
export type SortieMissionInfo={node:string;missionType:string;modifierType?:string|null};
export type SortieInfo={id:string;activation:string;expiry:string;boss:string;missions:SortieMissionInfo[]};
export type ConquestMissionInfo={missionType:string;faction?:string;deviation?:string|null;risks?:string[]};
export type ConquestInfo={kind:string;activation:string;expiry:string;missionTypes:string[];missions?:ConquestMissionInfo[];variables?:string[]};
export type NightwaveChallengeInfo={id:string;challenge:string;activation:string;expiry:string;daily:boolean};
export type NightwaveInfo={season:number;activation:string;expiry:string;activeChallenges:NightwaveChallengeInfo[]};
export type WorldStatus={bounties?:BountySyndicate[];rewardMissions?:RewardMission[];primeVaultTraders?:import("./resurgenceModel").ResurgenceTrader[];voidTraders?:VoidTrader[];circuit?:CircuitSchedule[];sortie?:SortieInfo|null;archonHunt?:SortieInfo|null;conquests?:ConquestInfo[];nightwave?:NightwaveInfo|null;updatedAt:string|null;error:string|null;stale:boolean;fissures:WorldEvent[];alerts:WorldEvent[];arbitrations:WorldEvent[];cycles:Cycle[];subscriptions:Subscriptions;notifications:WorldNotice[];sources:{id:string;url:string;fetchedAt:string|null;error:string|null}[]};
export const defaultSubscriptions=():Subscriptions=>({fissureEnabled:false,fissureRules:[],alertEnabled:false,alertRewards:[],arbitrationEnabled:false,arbitrationTiers:['S','A'],arbitrationNodes:[],cycleStates:[],timerLeadMinutes:3,rewardPreferences:defaultRewardPreferences(),bountyPreferences:defaultBountyPreferences(),delivery:defaultDelivery()});
export const emptyWorld=():WorldStatus=>({updatedAt:null,error:null,stale:true,fissures:[],alerts:[],arbitrations:[],cycles:[],bounties:[],subscriptions:defaultSubscriptions(),notifications:[],sources:[]});
/** Explicit development fixtures work on any page; production can never enable them. */
export function worldPreviewEnabled(dev:boolean,search:string){const params=new URLSearchParams(search);return dev&&(params.get('worldFixture')==='1'||['world','modules','arbitrations','bounties','stats'].includes(params.get('qa')??''));}
export function previewWorldStatus(source:WorldStatus,now=Date.now()):WorldStatus{
 const result=structuredClone(source),at=Date.parse(source.updatedAt??'');if(!Number.isFinite(at)||!Number.isFinite(now))return result;const delta=now-at;
 const shift=(value:string)=>{const time=Date.parse(value);return Number.isFinite(time)?new Date(time+delta).toISOString():value;};
 for(const list of [result.fissures,result.alerts,result.arbitrations])for(const row of list){row.activation=shift(row.activation);row.expiry=shift(row.expiry);}
 for(const row of result.cycles)row.expiry=shift(row.expiry);
 for(const syn of result.bounties??[]){syn.activation=shift(syn.activation);syn.expiry=shift(syn.expiry);for(const job of syn.jobs){job.activation=shift(job.activation);job.expiry=shift(job.expiry);}}
 for(const row of result.rewardMissions??[]){row.activation=shift(row.activation);if(row.expiry)row.expiry=shift(row.expiry);}
 for(const list of [result.voidTraders??[],result.primeVaultTraders??[],result.circuit??[]])for(const row of list)for(const field of ['Activation','Expiry'] as const){const value=row[field]?.$date;if(value){const old=Number(value.$numberLong);if(Number.isFinite(old))value.$numberLong=String(old+delta);}}
 result.updatedAt=new Date(now).toISOString();return result;
}
export const remaining=(expiry:string,now=Date.now())=>Math.max(0,Math.ceil((Date.parse(expiry)-now)/1000));
export function countdown(expiry:string,now=Date.now(),en=true){const seconds=Math.max(0,Math.floor((Date.parse(expiry)-now)/1000));if(!Number.isFinite(seconds))return '—';const h=Math.floor(seconds/3600),m=Math.floor(seconds%3600/60),s=seconds%60;if(h>=24)return en?`${Math.floor(h/24)}d ${h%24}h`:`${Math.floor(h/24)}天 ${h%24}小时`;return h?`${h}h ${m.toString().padStart(2,'0')}m`:`${m}m ${s.toString().padStart(2,'0')}s`;}
export const active=(event:WorldEvent,now=Date.now())=>Date.parse(event.activation)<=now&&Date.parse(event.expiry)>now;
export const upcoming=(event:WorldEvent,now=Date.now())=>Date.parse(event.expiry)>now;
const normalizeFissureMode=(mode:string)=>mode==='Exterminate'?'Extermination':mode;
export function matchesFissure(event:WorldEvent,rule:FissureRule){return (rule.type==='all'||rule.type.toLowerCase()===event.tier?.toLowerCase())&&(rule.mode==='all'||normalizeFissureMode(rule.mode)===normalizeFissureMode(event.missionType))&&(rule.location==='all'||rule.location===event.planet)&&(rule.steelPath==='all'||event.steelPath===(rule.steelPath==='steelPath'));}
export const highValue=(event:WorldEvent)=>event.rating==='S'||event.rating==='A';
export const toggleValue=(values:string[],value:string)=>values.includes(value)?values.filter(x=>x!==value):[...values,value];
export const FISSURE_RULE_MODES=['Extermination','Capture','Defense','Mirror Defense','Mobile Defense','Survival','Excavation','Interception','Spy','Rescue','Sabotage','Orokin Sabotage','Hive Sabotage','Assassination','Disruption','Alchemy','Skirmish','Volatile','Orphix','Assault','Hijack','Hive','Infested Salvage','Defection','Void Flood','Void Cascade','Void Armageddon','Racket','Mayhem','Convoy'] as const;
export const missionZh:Record<string,string>={Extermination:'歼灭',Exterminate:'歼灭',Capture:'捕获',Defense:'防御','Mirror Defense':'镜像防御','Mobile Defense':'移动防御','Stage Defense':'舞台防御',Survival:'生存',Excavation:'挖掘',Interception:'拦截',Spy:'间谍',Rescue:'救援',Sabotage:'破坏','Orokin Sabotage':'奥罗金破坏','Hive Sabotage':'清巢破坏',Assassination:'刺杀',Disruption:'中断',Alchemy:'炼金',Skirmish:'前哨战',Volatile:'易变',Orphix:'奥影',Assault:'强袭',Hijack:'劫持',Hive:'清巢','Infested Salvage':'清巢回收',Defection:'叛逃','Void Flood':'虚空洪流','Void Cascade':'虚空覆涌','Void Armageddon':'虚空大决战',Arena:'竞技场',Rush:'追击',Pursuit:'追捕',Caches:'资源储藏箱','Free Roam':'自由漫游',Netracells:'纺络密室','Steel Path':'钢铁之路',Normal:'普通',Hard:'困难','The Perita Rebellion':'佩里塔叛乱','Legacyte Harvest':'传承种收割','Sanctuary Onslaught':'圣殿突袭','Elite Sanctuary Onslaught':'精英圣殿突袭','Deep Archimedea':'深层科研','Temporal Archimedea':'时光科研',Relay:'中继站','Shrine Defense':'神殿防御',Ascension:'扬升',Junction:'接合点',Descent:'下潜',Conclave:'武形秘仪',Faceoff:'对决','Hell-Scrub':'地狱清扫',Racket:'黑产',Mayhem:'作乱',Convoy:'护送','Tau War':'Tau 战争','Rush (Archwing)':'追击（Archwing）','Mobile Defense (Archwing)':'移动防御（Archwing）','Sabotage (Archwing)':'破坏（Archwing）','Interception (Archwing)':'拦截（Archwing）','Exterminate (Archwing)':'歼灭（Archwing）','Extermination (Archwing)':'歼灭（Archwing）','Pursuit (Archwing)':'追捕（Archwing）','Defense (Archwing)':'防御（Archwing）','Assassination (Archwing)':'刺杀（Archwing）',Unknown:'未知任务'};
export function missionLabelZh(type:string):string{
 if(Object.hasOwn(missionZh,type))return missionZh[type];
 const arch=/^(.+?)\s*\(Archwing\)$/i.exec(type.trim());
 if(arch){
  const base=arch[1].trim();
  const baseZh=Object.hasOwn(missionZh,base)?missionZh[base]:base;
  return `${baseZh}（Archwing）`;
 }
 return type;
}
export const stateZh:Record<string,string>={day:'昼',night:'夜',warm:'暖',cold:'冷',fass:'Fass',vome:'Vome',corpus:'Corpus',grineer:'Grineer',fear:'恐惧',joy:'喜悦',anger:'愤怒',envy:'嫉妒',sorrow:'悲伤'};

export const DEFAULT_NOTICE_DISPLAY_MS=6500;
export type NoticeTimerState={id:string|null;remainingMs:number;startedAt:number|null;paused:boolean};
export function createNoticeTimer(noticeId:string|null,durationMs=DEFAULT_NOTICE_DISPLAY_MS):NoticeTimerState{
 return {id:noticeId,remainingMs:noticeId?Math.max(0,durationMs):0,startedAt:null,paused:false};
}
export function syncNoticeTimerHead(timer:NoticeTimerState,headId:string|null,durationMs=DEFAULT_NOTICE_DISPLAY_MS):NoticeTimerState{
 if(headId===timer.id)return timer;
 return createNoticeTimer(headId,durationMs);
}
export function startNoticeTimer(timer:NoticeTimerState,now:number):NoticeTimerState{
 if(!timer.id||timer.paused||timer.startedAt!==null)return timer;
 return {...timer,startedAt:now};
}
export function pauseNoticeTimer(timer:NoticeTimerState,now:number):NoticeTimerState{
 if(!timer.id)return timer;
 const elapsed=timer.startedAt!==null?Math.max(0,now-timer.startedAt):0;
 return {...timer,remainingMs:Math.max(0,timer.remainingMs-elapsed),startedAt:null,paused:true};
}
export function resumeNoticeTimer(timer:NoticeTimerState,now:number):NoticeTimerState{
 if(!timer.id)return timer;
 if(!timer.paused&&timer.startedAt!==null)return timer;
 return {...timer,paused:false,startedAt:now};
}
export function dismissHeadNotice(queue:readonly WorldNotice[]):WorldNotice[]{return queue.length<=1?[]:queue.slice(1);}
export function dismissNoticeById(queue:readonly WorldNotice[],id:string):WorldNotice[]{return queue.filter(n=>n.id!==id);}
export function dismissAllNotices():WorldNotice[]{return [];}

export const fissureTiers=['lith','meso','neo','axi','requiem','omnia'] as const;
export type FissureTierFilter='all'|typeof fissureTiers[number];
const fissureTierZh:Record<string,string>={lith:'古纪',meso:'前纪',neo:'中纪',axi:'后纪',requiem:'安魂',omnia:'全能'};
const fissureTierEn:Record<string,string>={lith:'Lith',meso:'Meso',neo:'Neo',axi:'Axi',requiem:'Requiem',omnia:'Omnia'};
export function fissureTierLabel(tier:string,en=false):string{
 const key=tier.toLowerCase();
 if(key==='all')return en?'All relics':'所有遗物';
 return (en?fissureTierEn[key]:fissureTierZh[key])??tier;
}
export const FISSURE_MODE_STORAGE_KEY='tennoledger.worldFissureMode';
export const FISSURE_TIER_STORAGE_KEY='tennoledger.worldFissureTier';
const validFissureModes=new Set<string>(['all','normal','hard','storm','any']);
const validFissureTiers=new Set<string>(['all',...fissureTiers]);
export function loadFissureMode(storage:Pick<Storage,'getItem'>|null|undefined=typeof localStorage!=='undefined'?localStorage:null):FissureMode{
 try{
  const saved=storage?.getItem(FISSURE_MODE_STORAGE_KEY)??storage?.getItem('worldFissureMode');
  if(saved&&validFissureModes.has(saved))return saved as FissureMode;
 }catch{}
 return 'all';
}
export function saveFissureMode(mode:FissureMode,storage:Pick<Storage,'setItem'>|null|undefined=typeof localStorage!=='undefined'?localStorage:null):void{
 try{storage?.setItem(FISSURE_MODE_STORAGE_KEY,mode);}catch{}
}
export function loadFissureTier(storage:Pick<Storage,'getItem'>|null|undefined=typeof localStorage!=='undefined'?localStorage:null):FissureTierFilter{
 try{
  const saved=storage?.getItem(FISSURE_TIER_STORAGE_KEY)?.toLowerCase();
  if(saved&&validFissureTiers.has(saved))return saved as FissureTierFilter;
 }catch{}
 return 'all';
}
export function saveFissureTier(tier:string,storage:Pick<Storage,'setItem'>|null|undefined=typeof localStorage!=='undefined'?localStorage:null):void{
 const normalized=tier.toLowerCase();
 if(!validFissureTiers.has(normalized))return;
 try{storage?.setItem(FISSURE_TIER_STORAGE_KEY,normalized);}catch{}
}

export function enqueueNotice(queue:WorldNotice[],notice:WorldNotice):WorldNotice[]{return queue.some(n=>n.id===notice.id)?queue:[...queue,notice];}

export const canAutoDismissNotice=(notice:WorldNotice,_visible:boolean,_focused:boolean)=>notice.kind!=='test';

export function notificationStateHint(state?:string|null,en=false){
 if(state==='ordis-takeover')return en?'Broadcast by floating Ordis.':'已由悬浮 Ordis 实时播报。';
 if(state==='foreground-suppressed')return en?'Paused by preference while Warframe is in the foreground.':'游戏在前台，已按偏好暂停提醒。';
 if(state==='game-unavailable-suppressed')return en?'Waiting for Warframe to run in the background.':'等待游戏在后台运行，当前不发送提醒。';
 if(state==='in-app-only')return en?'In-app notification only; external channels are off.':'仅应用内提醒，外部渠道已关闭。';
 const suppressed=['busy','d3d-fullscreen','presentation','quiet-time','not-present','windows-store-app'].includes(state??'');
 return suppressed?(en?'Windows is busy or suppressing banners; the message remains in TennoLedger.':'Windows 正忙或正在限制横幅，消息已保留在 TennoLedger。'):'';
}
