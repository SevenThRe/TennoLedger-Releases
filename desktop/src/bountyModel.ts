import {itemName} from './itemNames.ts';
import {searchText} from './searchText.ts';
import type {MarketRankingRow} from './marketRankingModel.ts';
import {normalizePendingEntries,type PendingSnapshotLike} from './pendingFoundryModel.ts';

function firstNonEmpty(...values:(string|null|undefined)[]):string{
 for(const value of values){
  const trimmed=value?.trim();
  if(trimmed&&!trimmed.includes('\uFFFD'))return trimmed;
 }
 return '';
}

export type BountyRarity='common'|'uncommon'|'rare';
export type BountyRarityFilter='all'|BountyRarity;
export type BountyRotation='A'|'B'|'C';
export type BountyChallengeMode='any'|'exclude'|'include';

export type BountyReward={
 itemId:string;
 zh:string;
 en:string;
 quantity:number;
 rarity:BountyRarity;
 chance:number;
 finalChance:number|null;
 category:string;
};

export type BountyJob={
 id:string;
 syndicate:string;
 jobType:string;
 titleZh:string;
 titleEn:string;
 tierKey:string;
 tierIndex:number;
 tierLabelZh:string;
 tierLabelEn:string;
 minLevel:number;
 maxLevel:number;
 masteryReq:number;
 standingStages:number[];
 standingTotal:number;
 rewardDeck:string;
 rotation:BountyRotation|null;
 isSteelPath:boolean;
 isNarmer:boolean;
 isVault:boolean;
 isEndless:boolean;
 nodeId:string|null;
 nodeZh:string|null;
 nodeEn:string|null;
 missionType:string|null;
 challengeId:string|null;
 challengeZh:string|null;
 challengeEn:string|null;
 allyZh:string|null;
 allyEn:string|null;
 activation:string;
 expiry:string;
 rewards:BountyReward[];
};

export type BountySyndicate={
 tag:string;
 nameZh:string;
 nameEn:string;
 hubZh:string;
 hubEn:string;
 rotatesRewards:boolean;
 rotation:BountyRotation|null;
 vaultRotation:BountyRotation|null;
 activation:string;
 expiry:string;
 jobs:BountyJob[];
};

export type BountySubscription={
 id:string;
 enabled:boolean;
 syndicate:string;
 tierKey:string;
 rarity:BountyRarityFilter;
 itemId:string|null;
 itemNameZh:string|null;
 itemNameEn:string|null;
 missionType:string|null;
 challengeId:string|null;
 tierKeys?:string[];
 jobTypes?:string[];
 missionTypes?:string[];
 challengeMode?:BountyChallengeMode;
 challengeIds?:string[];
 createdAt:string;
};

export type BountyPreferences={
 enabled:boolean;
 soundEnabled:boolean;
 showInEvents:boolean;
 subscriptions:BountySubscription[];
};

export type BountyCatalogDeck={
 syndicate:string;
 applicableSyndicates:string[];
 tierKey:string;
 tierIndex:number;
 tierLabelZh:string;
 tierLabelEn:string;
 minLevel:number;
 maxLevel:number;
 standingStages:number[];
 rotation:BountyRotation|null;
 isSteelPath:boolean;
 isNarmer:boolean;
 isVault:boolean;
 isEndless:boolean;
 isEvent:boolean;
 rewards:BountyReward[];
};

export type BountyCatalogSyndicate={
 tag:string;
 nameZh:string;
 nameEn:string;
 hubZh:string;
 hubEn:string;
 planetZh:string;
 planetEn:string;
 rotatesRewards:boolean;
 hasVaultRot:boolean;
};

export type BountyCatalogJob={
 zh:string;
 en:string;
 stages?:string[][];
};

export type BountyEncounterPace='fast'|'medium'|'slow';

export type BountyStageEncounterOdd={
 id:string;
 zh:string;
 en:string;
 pace:BountyEncounterPace;
 chance:number;
 expectedCount:number;
 finalChance:number;
};

export type BountyStageOddsSummary={
 stageCount:number;
 slowStageChance:number;
 expectedSlowCount:number;
 encounters:BountyStageEncounterOdd[];
};

export type BountyCatalog={
 schemaVersion:number;
 syndicates:BountyCatalogSyndicate[];
 decks:Record<string,BountyCatalogDeck>;
 jobs:Record<string,BountyCatalogJob>;
 challenges:Record<string,{zh:string;en:string;descZh:string;descEn:string}>;
 allies:Record<string,{zh:string;en:string}>;
};

export type BountyActiveMatch={
 subscription:BountySubscription;
 syndicate:BountySyndicate;
 job:BountyJob;
 matchedRewards:BountyReward[];
};

export type BountyCatalogRewardRow={
 key:string;
 syndicate:string;
 syndicateZh:string;
 syndicateEn:string;
 hubZh:string;
 hubEn:string;
 tierKey:string;
 tierIndex:number;
 tierLabelZh:string;
 tierLabelEn:string;
 minLevel:number;
 maxLevel:number;
 rarity:BountyRarity;
 itemId:string;
 zh:string;
 en:string;
 quantity:number;
 category:string;
 chance:number;
 finalChance:number|null;
 rotations:BountyRotation[];
 rotatesRewards:boolean;
 activeNow:boolean;
 activeJobIds:string[];
};

export type BountyBrowseFilter={
 query:string;
 syndicate:string;
 tierKey:string;
 rarity:BountyRarityFilter;
 availability:'all'|'active'|'waiting';
 tradableOnly?:boolean;
};

export type BountySortMode='default'|'platinum-desc'|'platinum-asc';
export type BountyPriceState='priced'|'no-orders'|'pending'|'error'|'untradable';

export interface BountyItemPrice{
 slug:string|null;
 state:BountyPriceState;
 unitPrice:number|null;
 totalPrice:number|null;
 stale:boolean;
 sampleCount:number|null;
 fetchedAt:string|null;
 error:string|null;
}

export interface BountyPriceIndex{
 byGameRef:ReadonlyMap<string,MarketRankingRow>;
 byEnName:ReadonlyMap<string,MarketRankingRow>;
}

export type BountySubscriptionTarget={
 syndicate:string;
 tierKey?:string;
 rarity?:BountyRarityFilter;
 itemId?:string|null;
 itemNameZh?:string|null;
 itemNameEn?:string|null;
 missionType?:string|null;
 challengeId?:string|null;
 tierKeys?:readonly string[];
 jobTypes?:readonly string[];
 missionTypes?:readonly string[];
 challengeMode?:BountyChallengeMode;
 challengeIds?:readonly string[];
};

export type BountySubscriptionDraft=BountySubscriptionTarget&{
 id?:string;
 enabled?:boolean;
 createdAt?:string;
};

export type BountyTierOption={
 tierKey:string;
 tierIndex:number;
 isSteelPath:boolean;
 isNarmer:boolean;
 isVault:boolean;
};

export type BountyChallengeGroup={
 groupKey:string;
 zh:string;
 en:string;
 descZh:string;
 descEn:string;
 challengeIds:string[];
};

export type BountySubscriptionSummary={
 title:string;
 subtitle:string;
 tooltip:string;
};

export type BountyChallengeToggleResult={
 subscriptions:BountySubscription[];
 excluded:boolean;
 challengeIds:string[];
 challengeTitleZh:string;
 challengeTitleEn:string;
};

export type BountySubscriptionMergeResult={
 subscriptions:BountySubscription[];
 addedCount:number;
 skippedCount:number;
};

export type BountyFarmingRecommendation={
 id:string;
 goal:'aya';
 syndicate:string;
 jobType:string;
 tierKeys:readonly string[];
 titleZh:string;
 aliasZh?:string;
 titleEn:string;
 playstyleZh:string;
 playstyleEn:string;
 ayaRateLabelZh:string;
 ayaRateLabelEn:string;
 target:BountySubscriptionTarget;
};

export type BountyJobOption={
 jobType:string;
 zh:string;
 en:string;
 isNarmer:boolean;
 recommendation:BountyFarmingRecommendation|null;
};

export const CETUS_SEARCH_AND_RESCUE_JOB_TYPE='/Lotus/Types/Gameplay/Eidolon/Jobs/RescueBountyResc';
export const CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE='/Lotus/Types/Gameplay/Eidolon/Jobs/ReclamationBountyCache';
export const DEIMOS_BRUTE_FORCE_JOB_TYPE='/Lotus/Types/Gameplay/InfestedMicroplanet/Jobs/DeimosGrnSurvivorBounty';
export const VENUS_NETWORK_COLLAPSE_JOB_TYPE='/Lotus/Types/Gameplay/Venus/Jobs/VenusCullJobAssassinate';
export const VENUS_HUNTER_KILLER_JOB_TYPE='/Lotus/Types/Gameplay/Venus/Jobs/VenusCullJobExterminate';
export const AYA_FARM_TIERS=['tier5','steelPath'] as const;
export const CETUS_AYA_FARM_TIERS=AYA_FARM_TIERS;

export type BountyAyaHubMeta={
 syndicate:string;
 rateSummaryZh:string;
 rateSummaryEn:string;
};

export const BOUNTY_AYA_HUB_ORDER:readonly BountyAyaHubMeta[]=[
 {
  syndicate:'CetusSyndicate',
  rateSummaryZh:'5级 / 钢铁 · 33% / 终段 38.8% · 均 1.69/把',
  rateSummaryEn:'T5 / SP · 33% / Final 38.8% · ~1.69/run',
 },
 {
  syndicate:'EntratiSyndicate',
  rateSummaryZh:'5级 / 钢铁 · 28.6% / 终段 43.5% · 均 1.66/把',
  rateSummaryEn:'T5 / SP · 28.6% / Final 43.5% · ~1.66/run',
 },
 {
  syndicate:'SolarisSyndicate',
  rateSummaryZh:'5级 / 钢铁 · 20% / 终段 33.3% · 均 1.23/把',
  rateSummaryEn:'T5 / SP · 20% / Final 33.3% · ~1.23/run',
 },
];

export const BOUNTY_FARMING_RECOMMENDATIONS:readonly BountyFarmingRecommendation[]=[
 {
  id:'cetus-aya-search-and-rescue',
  goal:'aya',
  syndicate:'CetusSyndicate',
  jobType:CETUS_SEARCH_AND_RESCUE_JOB_TYPE,
  tierKeys:AYA_FARM_TIERS,
  titleZh:'搜索并救援',
  titleEn:'Search and Rescue',
  playstyleZh:'单刷 / 组队',
  playstyleEn:'Solo / Squad',
  ayaRateLabelZh:'5级 / 钢铁 · 阿耶 33% / 终段 38.8%',
  ayaRateLabelEn:'T5 / SP · Aya 33% / Final 38.8%',
  target:{
   syndicate:'CetusSyndicate',
   tierKeys:AYA_FARM_TIERS,
   rarity:'all',
   itemId:null,
   jobTypes:[CETUS_SEARCH_AND_RESCUE_JOB_TYPE],
  },
 },
 {
  id:'cetus-aya-find-hidden-artifact',
  goal:'aya',
  syndicate:'CetusSyndicate',
  jobType:CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,
  tierKeys:AYA_FARM_TIERS,
  titleZh:'找出遗失的器物',
  aliasZh:'寻找隐藏的神器',
  titleEn:'Find the Hidden Artifact',
  playstyleZh:'极限车队',
  playstyleEn:'Speedrun Squad',
  ayaRateLabelZh:'5级 / 钢铁 · 阿耶 33% / 终段 38.8%',
  ayaRateLabelEn:'T5 / SP · Aya 33% / Final 38.8%',
  target:{
   syndicate:'CetusSyndicate',
   tierKeys:AYA_FARM_TIERS,
   rarity:'all',
   itemId:null,
   jobTypes:[CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE],
  },
 },
 {
  id:'entrati-aya-brute-force',
  goal:'aya',
  syndicate:'EntratiSyndicate',
  jobType:DEIMOS_BRUTE_FORCE_JOB_TYPE,
  tierKeys:AYA_FARM_TIERS,
  titleZh:'蛮暴之力',
  titleEn:'Brute Force',
  playstyleZh:'单刷 / 组队',
  playstyleEn:'Solo / Squad',
  ayaRateLabelZh:'5级 / 钢铁 · 阿耶 28.6% / 终段 43.5%',
  ayaRateLabelEn:'T5 / SP · Aya 28.6% / Final 43.5%',
  target:{
   syndicate:'EntratiSyndicate',
   tierKeys:AYA_FARM_TIERS,
   rarity:'all',
   itemId:null,
   jobTypes:[DEIMOS_BRUTE_FORCE_JOB_TYPE],
  },
 },
 {
  id:'solaris-aya-network-collapse',
  goal:'aya',
  syndicate:'SolarisSyndicate',
  jobType:VENUS_NETWORK_COLLAPSE_JOB_TYPE,
  tierKeys:AYA_FARM_TIERS,
  titleZh:'网络崩溃',
  titleEn:'Network Collapse',
  playstyleZh:'单刷 / 组队',
  playstyleEn:'Solo / Squad',
  ayaRateLabelZh:'5级 / 钢铁 · 阿耶 20% / 终段 33.3%',
  ayaRateLabelEn:'T5 / SP · Aya 20% / Final 33.3%',
  target:{
   syndicate:'SolarisSyndicate',
   tierKeys:AYA_FARM_TIERS,
   rarity:'all',
   itemId:null,
   jobTypes:[VENUS_NETWORK_COLLAPSE_JOB_TYPE],
  },
 },
 {
  id:'solaris-aya-hunter-killer',
  goal:'aya',
  syndicate:'SolarisSyndicate',
  jobType:VENUS_HUNTER_KILLER_JOB_TYPE,
  tierKeys:AYA_FARM_TIERS,
  titleZh:'猎人杀手',
  titleEn:'Hunter-Killer',
  playstyleZh:'单刷 / 组队',
  playstyleEn:'Solo / Squad',
  ayaRateLabelZh:'5级 / 钢铁 · 阿耶 20% / 终段 33.3%',
  ayaRateLabelEn:'T5 / SP · Aya 20% / Final 33.3%',
  target:{
   syndicate:'SolarisSyndicate',
   tierKeys:AYA_FARM_TIERS,
   rarity:'all',
   itemId:null,
   jobTypes:[VENUS_HUNTER_KILLER_JOB_TYPE],
  },
 },
];

export const BOUNTY_SYNDICATE_ORDER=[
 'CetusSyndicate',
 'SolarisSyndicate',
 'EntratiSyndicate',
 'ZarimanSyndicate',
 'EntratiLabSyndicate',
 'HexSyndicate',
 'TauFornaxCasino',
 'TauFornaxDocks',
 'TauFornaxJunkyard',
] as const;

export const defaultBountyPreferences=():BountyPreferences=>({
 enabled:true,
 soundEnabled:true,
 showInEvents:true,
 subscriptions:[],
});

export function rarityLabel(rarity:BountyRarityFilter,en=false):string{
 switch(rarity){
  case 'common':return en?'Bronze':'铜奖励';
  case 'uncommon':return en?'Silver':'银奖励';
  case 'rare':return en?'Gold':'金奖励';
  default:return en?'All rarities':'全部稀有度';
 }
}

export function rarityShortLabel(rarity:BountyRarity,en=false):string{
 switch(rarity){
  case 'common':return en?'Bronze':'铜奖励';
  case 'uncommon':return en?'Silver':'银奖励';
  case 'rare':return en?'Gold':'金奖励';
 }
}

export function tierLabel(tierKey:string,en=false):string{
 const map:Record<string,[string,string]>={
  all:['全部等级','All tiers'],
  tier1:['1级','T1'],
  tier2:['2级','T2'],
  tier3:['3级','T3'],
  tier4:['4级','T4'],
  tier5:['5级','T5'],
  tier6:['6级','T6'],
  steelPath:['钢铁之路','Steel Path'],
  narmer:['合一众','Narmer'],
  vault1:['隔离库1','Vault 1'],
  vault2:['隔离库2','Vault 2'],
  vault3:['隔离库3','Vault 3'],
  ghoul1:['尸鬼1','Ghoul 1'],
  ghoul2:['尸鬼2','Ghoul 2'],
  plagueStar:['瘟疫之星','Plague Star'],
  plagueStarSp:['钢铁瘟疫','Plague SP'],
  lich:['终结者','Coda'],
 };
 const entry=map[tierKey];
 return entry?entry[en?1:0]:tierKey;
}

export function cleanBountyTitle(title:string):string{
 return title.replace(/\s*[（(][^）)]*[）)]/g,'').trim()||title.trim();
}

export function syndicateLabel(tag:string,catalog:BountyCatalog|null,en=false):string{
 if(tag==='all')return en?'All hubs':'全部平原';
 const found=catalog?.syndicates.find(s=>s.tag===tag);
 if(found)return en?found.hubEn:found.hubZh;
 const fallback:Record<string,[string,string]>={
  CetusSyndicate:['夜灵平野','Plains of Eidolon'],
  SolarisSyndicate:['奥布山谷','Orb Vallis'],
  EntratiSyndicate:['魔胎之境','Cambion Drift'],
  ZarimanSyndicate:['扎里曼十零号','Zariman'],
  EntratiLabSyndicate:['解剖圣所','Sanctum Anatomica'],
  HexSyndicate:['霍瓦尼亚 1999','Höllvania 1999'],
  TauFornaxCasino:['终绽休息室','Lastbloom Lounge'],
  TauFornaxDocks:['万生巢 90-BF','Manifold 90-BF'],
  TauFornaxJunkyard:['长者锈园','Elder Rustgarden'],
 };
 return fallback[tag]?.[en?1:0]??tag;
}

export function isBountyActive(activation:string,expiry:string,now=Date.now()):boolean{
 const start=Date.parse(activation),end=Date.parse(expiry);
 return Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&end>now;
}

export function bountyRotationProgress(activation:string,expiry:string,now=Date.now()):number{
 const start=Date.parse(activation),end=Date.parse(expiry);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return 0;
 return Math.max(0,Math.min(100,((now-start)/(end-start))*100));
}

export function nextBountyBoundaryMs(bounties:readonly BountySyndicate[],now=Date.now()):number|null{
 let next=Infinity;
 const consider=(iso:string)=>{
  const ms=Date.parse(iso);
  if(Number.isFinite(ms)&&ms>now&&ms<next)next=ms;
 };
 for(const syn of bounties){
  consider(syn.activation);
  consider(syn.expiry);
  for(const job of syn.jobs){
   consider(job.activation);
   consider(job.expiry);
  }
 }
 return Number.isFinite(next)?next:null;
}

export function groupRewardsByRarity(rewards:readonly BountyReward[]):Record<BountyRarity,BountyReward[]>{
 const groups:Record<BountyRarity,BountyReward[]>={common:[],uncommon:[],rare:[]};
 for(const reward of rewards){
  groups[reward.rarity].push(reward);
 }
 return groups;
}

const VALID_TIER_KEYS=[
 'all',
 'tier1',
 'tier2',
 'tier3',
 'tier4',
 'tier5',
 'tier6',
 'steelPath',
 'narmer',
 'vault1',
 'vault2',
 'vault3',
 'ghoul1',
 'ghoul2',
 'plagueStar',
 'plagueStarSp',
 'lich',
] as const;

const VALID_TIER_SET=new Set<string>(VALID_TIER_KEYS);
const VALID_RARITY_SET=new Set<string>(['all','common','uncommon','rare']);
const TIER_SORT_WEIGHT=new Map<string,number>(VALID_TIER_KEYS.map((k,idx)=>[k,idx]));

const MISSION_ZH_MAP:Readonly<Record<string,string>>={
 Extermination:'歼灭',
 Exterminate:'歼灭',
 Capture:'捕获',
 Defense:'防御',
 'Mirror Defense':'镜像防御',
 'Mobile Defense':'移动防御',
 'Stage Defense':'舞台防御',
 Survival:'生存',
 Excavation:'挖掘',
 Interception:'拦截',
 Spy:'间谍',
 Rescue:'救援',
 Sabotage:'破坏',
 Assassination:'刺杀',
 Disruption:'中断',
 Alchemy:'炼金',
 'Legacyte Harvest':'传承种收割',
 'Hell-Scrub':'地狱净化',
 Skirmish:'前哨战',
 Volatile:'易变',
 Orphix:'奥影',
 Assault:'强袭',
 Hijack:'劫持',
 Hive:'清巢',
 'Infested Salvage':'清巢回收',
 Defection:'叛逃',
 'Void Flood':'虚空洪流',
 'Void Cascade':'虚空覆涌',
 'Void Armageddon':'虚空大决战',
 Mayhem:'作乱',
 Racket:'黑产',
 Convoy:'护送',
 Descent:'下潜',
 'The Perita Rebellion':'佩里塔叛乱',
 'Tau War':'佩里塔叛乱',
};

const SYNDICATE_CANONICAL_MISSIONS:Readonly<Record<string,readonly string[]>>={
 CetusSyndicate:[],
 SolarisSyndicate:[],
 EntratiSyndicate:[],
 ZarimanSyndicate:['Extermination','Mobile Defense','Void Cascade','Void Flood','Void Armageddon'],
 EntratiLabSyndicate:['Extermination','Alchemy','Mirror Defense','Survival','Disruption','Assassination'],
 HexSyndicate:['Extermination','Survival','Defense','Capture','Assassination'],
 TauFornaxCasino:['Assassination','Void Cascade','Mayhem','Survival'],
 TauFornaxDocks:['Mayhem','Survival','Racket','Spy'],
 TauFornaxJunkyard:['Racket','Spy','Assassination','Void Cascade'],
};

const SYNDICATE_CHALLENGE_PREFIXES:Readonly<Record<string,readonly string[]>>={
 CetusSyndicate:['/Lotus/Types/Challenges/Eidolon/'],
 SolarisSyndicate:['/Lotus/Types/Challenges/Venus/','/Lotus/Types/Challenges/Solaris/'],
 EntratiSyndicate:['/Lotus/Types/Challenges/Deimos/','/Lotus/Types/Challenges/InfestedMicroplanet/'],
 ZarimanSyndicate:['/Lotus/Types/Challenges/Zariman/'],
 EntratiLabSyndicate:['/Lotus/Types/Challenges/EntratiLab/'],
 HexSyndicate:['/Lotus/Types/Challenges/Vania/'],
 TauFornaxCasino:['/Lotus/Types/Challenges/TauFornax/'],
 TauFornaxDocks:['/Lotus/Types/Challenges/TauFornax/'],
 TauFornaxJunkyard:['/Lotus/Types/Challenges/TauFornax/'],
};

const SYNDICATE_DEFAULT_HIGH_TIERS:Readonly<Record<string,readonly string[]>>={
 ZarimanSyndicate:['tier4','tier5'],
 EntratiLabSyndicate:['tier4','tier5'],
 HexSyndicate:['tier5','tier6'],
 TauFornaxCasino:['tier3','tier4'],
 TauFornaxDocks:['tier3','tier4'],
 TauFornaxJunkyard:['tier3','tier4'],
};

export function bountyMissionLabel(missionType:string,en=false):string{
 const trimmed=missionType.trim();
 if(en)return trimmed;
 return MISSION_ZH_MAP[trimmed]??trimmed;
}

function dedupeTierKeys(keys:readonly string[]):string[]{
 const filtered:string[]=[];
 const seen=new Set<string>();
 for(const raw of keys){
  const key=raw.trim();
  if(!key||!VALID_TIER_SET.has(key)||seen.has(key))continue;
  if(key==='all')return ['all'];
  seen.add(key);
  filtered.push(key);
 }
 return filtered.sort((a,b)=>(TIER_SORT_WEIGHT.get(a)??99)-(TIER_SORT_WEIGHT.get(b)??99));
}

function dedupeMissionTypes(types:readonly string[]):string[]{
 const out:string[]=[];
 const seenLower=new Set<string>();
 for(const raw of types){
  const trimmed=raw.trim();
  if(!trimmed)continue;
  const lower=trimmed.toLowerCase();
  if(seenLower.has(lower))continue;
  seenLower.add(lower);
  out.push(trimmed);
 }
 return out;
}

function dedupeJobTypes(types:readonly string[]):string[]{
 const out:string[]=[];
 const seen=new Set<string>();
 for(const raw of types){
  const trimmed=raw.trim();
  if(!trimmed||seen.has(trimmed))continue;
  seen.add(trimmed);
  out.push(trimmed);
 }
 return out;
}

export function effectiveSubscriptionTiers(
 sub:Pick<BountySubscription,'tierKey'|'tierKeys'>,
):string[]{
 if(sub.tierKeys&&sub.tierKeys.length>0){
  const deduped=dedupeTierKeys(sub.tierKeys);
  if(deduped.length>0)return deduped;
 }
 const fallback=sub.tierKey?.trim()||'all';
 return [VALID_TIER_SET.has(fallback)?fallback:'all'];
}

export function effectiveSubscriptionJobTypes(
 sub:Pick<BountySubscription,'jobTypes'>,
):string[]{
 if(sub.jobTypes&&sub.jobTypes.length>0){
  return dedupeJobTypes(sub.jobTypes);
 }
 return [];
}

export function effectiveSubscriptionMissions(
 sub:Pick<BountySubscription,'missionType'|'missionTypes'>,
):string[]{
 if(sub.missionTypes&&sub.missionTypes.length>0){
  return dedupeMissionTypes(sub.missionTypes);
 }
 return sub.missionType?.trim()?[sub.missionType.trim()]:[];
}

export function effectiveSubscriptionChallenges(
 sub:Pick<BountySubscription,'challengeId'|'challengeMode'|'challengeIds'>,
):{mode:BountyChallengeMode;ids:string[]}{
 const mode:BountyChallengeMode=sub.challengeMode??'any';
 const ids=[...new Set((sub.challengeIds??[]).map(s=>s.trim()).filter(Boolean))];
 if((mode==='exclude'||mode==='include')&&ids.length>0){
  return {mode,ids};
 }
 if(mode==='any'&&ids.length===0&&sub.challengeId?.trim()){
  return {mode:'include',ids:[sub.challengeId.trim()]};
 }
 return {mode:'any',ids:[]};
}

export function subscriptionCoversTier(
 sub:Pick<BountySubscription,'enabled'|'syndicate'|'tierKey'|'tierKeys'>,
 syndicate:string,
 tierKey:string,
):boolean{
 if(!sub.enabled)return false;
 if(sub.syndicate!=='all'&&sub.syndicate!==syndicate)return false;
 const tiers=effectiveSubscriptionTiers(sub);
 return tiers.includes('all')||tiers.includes(tierKey);
}

export function resolveJobMissionType(
 job:{missionType:string|null;nodeId?:string|null},
):string|null{
 const trimmed=job.missionType?.trim()??'';
 if(trimmed&&trimmed.toLowerCase()!=='unknown'){
  return trimmed;
 }
 if(job.nodeId==='SolNode850')return 'Capture';
 return null;
}

export function isJobChallengeExcluded(
 subs:readonly BountySubscription[],
 job:Pick<BountyJob,'syndicate'|'tierKey'|'missionType'|'challengeId'>&{nodeId?:string|null},
):boolean{
 if(!job.challengeId)return false;
 return subs.some(sub=>{
  if(!sub.enabled||sub.itemId||sub.rarity!=='all')return false;
  if(!subscriptionCoversTier(sub,job.syndicate,job.tierKey))return false;
  const missions=effectiveSubscriptionMissions(sub);
  if(missions.length>0){
   const jobMt=resolveJobMissionType(job)?.toLowerCase()??'';
   if(!jobMt||!missions.some(m=>m.toLowerCase()===jobMt))return false;
  }
  return (sub.challengeMode??'any')==='exclude'&&(sub.challengeIds??[]).includes(job.challengeId!);
 });
}

export function matchesBountySubscription(sub:BountySubscription,job:BountyJob):BountyReward[]|null{
 if(!sub.enabled)return null;
 if(sub.syndicate!=='all'&&sub.syndicate!==job.syndicate)return null;
 if(sub.tierKeys&&sub.tierKeys.length>0){
  if(!sub.tierKeys.includes('all')&&!sub.tierKeys.includes(job.tierKey))return null;
 }else if(sub.tierKey!=='all'&&sub.tierKey!==job.tierKey){
  return null;
 }
 if(sub.jobTypes&&sub.jobTypes.length>0){
  const jobJt=job.jobType?.trim()??'';
  if(!jobJt||!sub.jobTypes.some(jt=>jt.trim()===jobJt))return null;
 }
 if(sub.missionTypes&&sub.missionTypes.length>0){
  const jobMt=resolveJobMissionType(job)?.toLowerCase()??'';
  if(!jobMt)return null;
  if(!sub.missionTypes.some(m=>m.trim().toLowerCase()===jobMt))return null;
 }else if(sub.missionType&&sub.missionType.trim()){
  const jobMt=resolveJobMissionType(job)?.toLowerCase()??'';
  if(!jobMt||jobMt!==sub.missionType.trim().toLowerCase())return null;
 }
 const chMode:BountyChallengeMode=sub.challengeMode??'any';
 const chIds=sub.challengeIds??[];
 if(chMode==='exclude'&&chIds.length>0){
  if(job.challengeId&&chIds.includes(job.challengeId))return null;
 }else if(chMode==='include'&&chIds.length>0){
  if(!job.challengeId||!chIds.includes(job.challengeId))return null;
 }else if(chMode==='any'&&chIds.length===0&&sub.challengeId){
  if(job.challengeId!==sub.challengeId)return null;
 }
 if(!sub.itemId&&sub.rarity==='all')return [];
 const matched=job.rewards.filter(reward=>
  (sub.rarity==='all'||reward.rarity===sub.rarity)
  &&(!sub.itemId||reward.itemId===sub.itemId),
 );
 return matched.length>0?matched:null;
}

export function findActiveBountyMatches(
 bounties:readonly BountySyndicate[],
 prefs:BountyPreferences,
 now=Date.now(),
):BountyActiveMatch[]{
 const matches:BountyActiveMatch[]=[];
 for(const syndicate of bounties){
  for(const job of syndicate.jobs){
   if(!isBountyActive(job.activation,job.expiry,now))continue;
   for(const sub of prefs.subscriptions){
    const matchedRewards=matchesBountySubscription(sub,job);
    if(matchedRewards!==null){
     matches.push({subscription:sub,syndicate,job,matchedRewards});
    }
   }
  }
 }
 return matches;
}

export function normalizeTarget(target:BountySubscriptionTarget){
 const tierKeys=target.tierKeys&&target.tierKeys.length>0
  ?dedupeTierKeys(target.tierKeys)
  :[];
 const rawSingleTier=target.tierKey?.trim()||'all';
 const singleTier=VALID_TIER_SET.has(rawSingleTier)?rawSingleTier:'all';
 const tierKey=tierKeys.length===1
  ?tierKeys[0]
  :tierKeys.length>1
   ?'all'
   :singleTier;
 const missionTypes=target.missionTypes&&target.missionTypes.length>0
  ?dedupeMissionTypes(target.missionTypes)
  :[];
 const jobTypes=target.jobTypes&&target.jobTypes.length>0
  ?dedupeJobTypes(target.jobTypes)
  :[];
 const missionType=missionTypes.length===1
  ?missionTypes[0]
  :missionTypes.length>1
   ?null
   :(target.missionType?.trim()||null);
 const rawChallengeIds=target.challengeIds&&target.challengeIds.length>0
  ?[...new Set(target.challengeIds.map(s=>s.trim()).filter(Boolean))]
  :[];
 const rawMode:BountyChallengeMode=target.challengeMode??'any';
 const challengeMode:BountyChallengeMode=(rawMode==='exclude'||rawMode==='include')&&rawChallengeIds.length>0
  ?rawMode
  :'any';
 const challengeIds=challengeMode==='any'?[]:rawChallengeIds;
 const challengeId=challengeIds.length>0
  ?null
  :(target.challengeId?.trim()||null);
 const rarity:BountyRarityFilter=target.rarity&&VALID_RARITY_SET.has(target.rarity)
  ?target.rarity
  :'all';
 return {
  syndicate:target.syndicate?.trim()||'all',
  tierKey,
  rarity,
  itemId:target.itemId??null,
  itemNameZh:target.itemNameZh??null,
  itemNameEn:target.itemNameEn??null,
  missionType,
  challengeId,
  tierKeys,
  jobTypes,
  missionTypes,
  challengeMode,
  challengeIds,
 };
}

export function canonicalSubscriptionSignature(
 sub:Pick<BountySubscription,'syndicate'|'tierKey'|'rarity'|'itemId'|'missionType'|'challengeId'|'tierKeys'|'jobTypes'|'missionTypes'|'challengeMode'|'challengeIds'>,
):string{
 const tiers=effectiveSubscriptionTiers(sub);
 const jobTypes=[...effectiveSubscriptionJobTypes(sub)].sort();
 const missions=effectiveSubscriptionMissions(sub).map(m=>m.toLowerCase()).sort();
 const ch=effectiveSubscriptionChallenges(sub);
 const sortedChIds=[...ch.ids].sort();
 return JSON.stringify([
  sub.syndicate||'all',
  tiers,
  sub.rarity||'all',
  sub.itemId??null,
  jobTypes,
  missions,
  ch.mode,
  sortedChIds,
 ]);
}

export function findMatchingSubscription(
 subs:readonly BountySubscription[],
 target:BountySubscriptionTarget,
):BountySubscription|undefined{
 const sig=canonicalSubscriptionSignature(normalizeTarget(target));
 return subs.find(sub=>canonicalSubscriptionSignature(sub)===sig);
}

function makeSubscriptionId():string{
 return typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'
  ?crypto.randomUUID()
  :`bounty-sub-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
}

function validSubscriptionId(id:string|undefined):string{
 if(id&&id.length<=64&&!id.includes(':')&&!/[\u0000-\u001f\u007f]/.test(id)){
  return id;
 }
 return makeSubscriptionId();
}

export function createBountySubscription(
 target:BountySubscriptionTarget,
 createdAt=new Date().toISOString(),
 id=makeSubscriptionId(),
):BountySubscription{
 const norm=normalizeTarget(target);
 const sub:BountySubscription={
  id:validSubscriptionId(id),
  enabled:true,
  syndicate:norm.syndicate,
  tierKey:norm.tierKey,
  rarity:norm.rarity,
  itemId:norm.itemId,
  itemNameZh:norm.itemNameZh,
  itemNameEn:norm.itemNameEn,
  missionType:norm.missionType,
  challengeId:norm.challengeId,
  createdAt,
 };
 if(norm.tierKeys.length>0)sub.tierKeys=norm.tierKeys;
 if(norm.jobTypes.length>0)sub.jobTypes=norm.jobTypes;
 if(norm.missionTypes.length>0)sub.missionTypes=norm.missionTypes;
 if(norm.challengeMode!=='any'&&norm.challengeIds.length>0){
  sub.challengeMode=norm.challengeMode;
  sub.challengeIds=norm.challengeIds;
 }
 return sub;
}

export function toggleBountySubscriptionList(
 subs:readonly BountySubscription[],
 target:BountySubscriptionTarget,
 createdAt=new Date().toISOString(),
):{subscriptions:BountySubscription[];added:boolean}{
 const existing=findMatchingSubscription(subs,target);
 if(existing){
  return {subscriptions:subs.filter(sub=>sub.id!==existing.id),added:false};
 }
 return {subscriptions:[createBountySubscription(target,createdAt),...subs],added:true};
}

export function upsertBountySubscription(
 subs:readonly BountySubscription[],
 draft:BountySubscriptionDraft,
 createdAt=new Date().toISOString(),
):BountySubscription[]{
 if(draft.id){
  const existingIdx=subs.findIndex(s=>s.id===draft.id);
  if(existingIdx>=0){
   const prev=subs[existingIdx];
   const updated=createBountySubscription(draft,draft.createdAt??prev.createdAt,prev.id);
   updated.enabled=draft.enabled??prev.enabled;
   return subs.map((s,idx)=>idx===existingIdx?updated:s);
  }
 }
 const duplicate=findMatchingSubscription(subs,draft);
 if(duplicate){
  const updated=createBountySubscription(draft,duplicate.createdAt,duplicate.id);
  updated.enabled=draft.enabled??true;
  return subs.map(s=>s.id===duplicate.id?updated:s);
 }
 const created=createBountySubscription(draft,draft.createdAt??createdAt,draft.id);
 if(draft.enabled!==undefined)created.enabled=draft.enabled;
 return [created,...subs].slice(0,100);
}

export function buildCatalogRewardRows(
 catalog:BountyCatalog,
 activeBounties:readonly BountySyndicate[],
 now=Date.now(),
):BountyCatalogRewardRow[]{
 const syndicateMap=new Map(catalog.syndicates.map(s=>[s.tag,s]));
 const activeSlotMap=new Map<string,string[]>();
 for(const syn of activeBounties){
  for(const job of syn.jobs){
   if(!isBountyActive(job.activation,job.expiry,now))continue;
   for(const reward of job.rewards){
    const key=`${syn.tag}|${job.tierKey}|${reward.rarity}|${reward.itemId}`;
    const list=activeSlotMap.get(key)??[];
    list.push(job.id);
    activeSlotMap.set(key,list);
   }
  }
 }

 const merged=new Map<string,BountyCatalogRewardRow>();
 const registerRow=(
  synTag:string,
  deck:BountyCatalogDeck,
  reward:BountyReward,
  tierOverride?:{tierKey:string;tierIndex:number;tierLabelZh:string;tierLabelEn:string;minLevel:number;maxLevel:number},
 )=>{
  const syn=syndicateMap.get(synTag);
  if(!syn)return;
  const tierKey=tierOverride?.tierKey??deck.tierKey;
  const key=`${synTag}|${tierKey}|${reward.rarity}|${reward.itemId}`;
  const activeJobIds=activeSlotMap.get(key)??[];
  const existing=merged.get(key);
  if(existing){
   if(deck.rotation&&!existing.rotations.includes(deck.rotation)){
    existing.rotations.push(deck.rotation);
    existing.rotations.sort();
   }
   existing.chance=Math.max(existing.chance,reward.chance);
   if(reward.finalChance!==null){
    existing.finalChance=existing.finalChance===null?reward.finalChance:Math.max(existing.finalChance,reward.finalChance);
   }
   return;
  }
  merged.set(key,{
   key,
   syndicate:synTag,
   syndicateZh:syn.nameZh,
   syndicateEn:syn.nameEn,
   hubZh:syn.hubZh,
   hubEn:syn.hubEn,
   tierKey,
   tierIndex:tierOverride?.tierIndex??deck.tierIndex,
   tierLabelZh:tierOverride?.tierLabelZh??deck.tierLabelZh,
   tierLabelEn:tierOverride?.tierLabelEn??deck.tierLabelEn,
   minLevel:tierOverride?.minLevel??deck.minLevel,
   maxLevel:tierOverride?.maxLevel??deck.maxLevel,
   rarity:reward.rarity,
   itemId:reward.itemId,
   zh:reward.zh,
   en:reward.en,
   quantity:reward.quantity,
   category:reward.category,
   chance:reward.chance,
   finalChance:reward.finalChance,
   rotations:deck.rotation?[deck.rotation]:[],
   rotatesRewards:syn.rotatesRewards,
   activeNow:activeJobIds.length>0,
   activeJobIds,
  });
 };

 for(const deck of Object.values(catalog.decks)){
  for(const synTag of deck.applicableSyndicates){
   for(const reward of deck.rewards){
    registerRow(synTag,deck,reward);
    // Steel Path Tier 6 in Cetus / Solaris / Entrati uses the same Tier 5 (E) reward deck.
    if(deck.tierKey==='tier5'&&['CetusSyndicate','SolarisSyndicate','EntratiSyndicate'].includes(synTag)){
     registerRow(synTag,deck,reward,{
      tierKey:'steelPath',
      tierIndex:6,
      tierLabelZh:'钢铁之路',
      tierLabelEn:'Steel Path',
      minLevel:100,
      maxLevel:100,
     });
    }
   }
  }
 }

 const rarityWeight:Record<BountyRarity,number>={rare:0,uncommon:1,common:2};
 return [...merged.values()].sort((a,b)=>{
  const synOrder=BOUNTY_SYNDICATE_ORDER.indexOf(a.syndicate as typeof BOUNTY_SYNDICATE_ORDER[number])
   -BOUNTY_SYNDICATE_ORDER.indexOf(b.syndicate as typeof BOUNTY_SYNDICATE_ORDER[number]);
  if(synOrder!==0)return synOrder;
  if(a.tierIndex!==b.tierIndex)return a.tierIndex-b.tierIndex;
  if(a.rarity!==b.rarity)return rarityWeight[a.rarity]-rarityWeight[b.rarity];
  return a.zh.localeCompare(b.zh,'zh-CN');
 });
}

export function filterCatalogRewardRows(
 rows:readonly BountyCatalogRewardRow[],
 filter:BountyBrowseFilter,
 priceIndex?:BountyPriceIndex,
):BountyCatalogRewardRow[]{
 return rows.filter(row=>{
  if(filter.syndicate!=='all'&&row.syndicate!==filter.syndicate)return false;
  if(filter.tierKey!=='all'&&row.tierKey!==filter.tierKey)return false;
  if(filter.rarity!=='all'&&row.rarity!==filter.rarity)return false;
  if(filter.availability==='active'&&!row.activeNow)return false;
  if(filter.availability==='waiting'&&row.activeNow)return false;
  if(filter.tradableOnly&&priceIndex&&resolveBountyItemPrice(row,priceIndex).state==='untradable')return false;
  if(filter.query.trim()){
   return searchText(
    filter.query,
    row.zh,
    row.en,
    row.syndicateZh,
    row.syndicateEn,
    row.hubZh,
    row.hubEn,
    row.tierLabelZh,
    row.tierLabelEn,
    rarityShortLabel(row.rarity,false),
    rarityShortLabel(row.rarity,true),
   );
  }
  return true;
 });
}

export function catalogDecksForRotation(
 catalog:BountyCatalog,
 syndicateTag:string,
 rotation:BountyRotation,
):BountyCatalogDeck[]{
 return Object.values(catalog.decks)
  .filter(deck=>
   deck.applicableSyndicates.includes(syndicateTag)
   &&deck.rotation===rotation
   &&!deck.isEvent,
  )
  .sort((a,b)=>a.tierIndex-b.tierIndex);
}

const VALID_BOUNTY_SYNDICATES=new Set<string>(BOUNTY_SYNDICATE_ORDER);

export const BOUNTY_CONTRACT_ICON_PATH='/reference/bounties/bounty.png';
export const BOUNTY_CHALLENGE_ICON_PATH='/reference/bounties/challenge.png';

export function syndicateIconPath(tag:string):string{
 if(tag==='TauFornaxSyndicate'||tag.startsWith('TauFornax'))return '/syndicates/TauFornaxSyndicate.png';
 return VALID_BOUNTY_SYNDICATES.has(tag)?`/syndicates/${tag}.png`:'/reference/ui/world.png';
}

export type BountyTierTone='t1'|'t2'|'t3'|'t4'|'t5'|'t6'|'sp'|'narmer'|'vault'|'lich'|'event';

export type BountyTierVisual={
 badge:string;
 tone:BountyTierTone;
 icon:string;
 fullColor?:boolean;
};

export function tierVisualForKey(tierKey:string,tierIndex?:number):BountyTierVisual{
 if(tierKey==='steelPath'||tierKey==='plagueStarSp'){
  return {badge:'SP',tone:'sp',icon:'/reference/bounties/steel-path.png'};
 }
 if(tierKey==='narmer'){
  return {badge:'N',tone:'narmer',icon:'/reference/bounties/narmer.png',fullColor:true};
 }
 if(tierKey==='vault1'||tierKey==='vault2'||tierKey==='vault3'){
  const vNum=/^vault([1-3])$/.exec(tierKey)?.[1]??'1';
  return {badge:`V${vNum}`,tone:'vault',icon:`/reference/bounties/vault${vNum}.png`};
 }
 if(tierKey==='lich'){
  return {badge:'C',tone:'lich',icon:'/reference/bounties/coda.png'};
 }
 if(tierKey==='ghoul1'||tierKey==='ghoul2'){
  return {badge:tierKey==='ghoul2'?'G2':'G1',tone:'event',icon:'/reference/bounties/ghoul.png'};
 }
 if(tierKey==='plagueStar'){
  return {badge:'PS',tone:'event',icon:'/reference/bounties/plague-star.png'};
 }
 if(tierKey==='all'){
  return {badge:'*',tone:'t1',icon:BOUNTY_CONTRACT_ICON_PATH};
 }
 const explicitTier=/^tier([1-6])$/.exec(tierKey);
 const rank=explicitTier
  ?Number(explicitTier[1])
  :Math.min(6,Math.max(1,tierIndex??1));
 const tones=['t1','t2','t3','t4','t5','t6'] as const;
 return {
  badge:String(rank),
  tone:tones[rank-1],
  icon:`/reference/bounties/tier${rank}.png`,
 };
}

export function bountyTierVisual(
 job:Pick<BountyJob,'tierKey'|'tierIndex'|'isSteelPath'|'isNarmer'|'isVault'>,
):BountyTierVisual{
 if(job.isSteelPath||job.tierKey==='steelPath'||job.tierKey==='plagueStarSp'){
  return tierVisualForKey('steelPath',job.tierIndex);
 }
 if(job.isNarmer||job.tierKey==='narmer'){
  return tierVisualForKey('narmer',job.tierIndex);
 }
 if(job.tierKey==='vault1'||job.tierKey==='vault2'||job.tierKey==='vault3'||job.isVault){
  const vNum=/^vault([1-3])$/.exec(job.tierKey)?.[1]
   ??String(Math.min(3,Math.max(1,job.tierIndex)));
  return tierVisualForKey(`vault${vNum}`,Number(vNum));
 }
 return tierVisualForKey(job.tierKey,job.tierIndex);
}

export function missionTypeIconPath(
 missionType:string|null|undefined,
 syndicateTag?:string|null,
):string|null{
 const key=(missionType??'').trim().toLowerCase();
 if(!key||key==='unknown')return null;
 if(key==='hell-scrub'||(syndicateTag==='HexSyndicate'&&key==='survival')){
  return '/reference/bounties/mission-hell-scrub.png';
 }
 if(key==='legacyte harvest'||(syndicateTag==='HexSyndicate'&&key==='capture')){
  return '/reference/bounties/mission-legacyte-harvest.png';
 }
 if(key.includes('exterminat'))return '/reference/bounties/mission-extermination.png';
 if(key==='mirror defense'||key.includes('mirror'))return '/reference/bounties/mission-mirror-defense.png';
 if(key==='mobile defense'||key.includes('mobile'))return '/reference/bounties/mission-mobile-defense.png';
 if(key.includes('defense')||key.includes('defend'))return '/reference/bounties/mission-defense.png';
 if(key.includes('survival'))return '/reference/bounties/mission-survival.png';
 if(key.includes('capture'))return '/reference/bounties/mission-capture.png';
 if(key.includes('assassinat'))return '/reference/bounties/mission-assassination.png';
 if(key.includes('alchemy'))return '/reference/bounties/mission-alchemy.png';
 if(key.includes('void cascade')||key.includes('cascade'))return '/reference/bounties/mission-void-cascade.png';
 if(key.includes('void flood')||key.includes('flood'))return '/reference/bounties/mission-void-flood.png';
 if(key.includes('void armageddon')||key.includes('armageddon'))return '/reference/bounties/mission-void-armageddon.png';
 if(key.includes('disrupt'))return '/reference/bounties/mission-disruption.png';
 if(key.includes('spy'))return '/reference/bounties/mission-spy.png';
 return BOUNTY_CONTRACT_ICON_PATH;
}

export type BountySubscriptionIconVisual={
 syndicateIcon:string;
 overlayIcon:string;
 tone:BountyTierTone;
 badge:string;
 fullColor?:boolean;
};

export function subscriptionIconVisual(sub:BountySubscription):BountySubscriptionIconVisual{
 const syndicateIcon=VALID_BOUNTY_SYNDICATES.has(sub.syndicate)
  ?syndicateIconPath(sub.syndicate)
  :BOUNTY_CONTRACT_ICON_PATH;
 const tiers=effectiveSubscriptionTiers(sub);
 const missions=effectiveSubscriptionMissions(sub);
 const ch=effectiveSubscriptionChallenges(sub);
 const tierVis=tiers.length===1&&tiers[0]!=='all'
  ?tierVisualForKey(tiers[0])
  :tiers.length>1&&!tiers.includes('all')
   ?tierVisualForKey(tiers[tiers.length-1])
   :{badge:'*',tone:'t4' as BountyTierTone,icon:BOUNTY_CONTRACT_ICON_PATH};
 const singleMissionIcon=missions.length===1
  ?missionTypeIconPath(missions[0],sub.syndicate)
  :null;
 const isAyaRec=isAyaRecommendedSubscription(sub);
 const overlayIcon=isAyaRec
  ?'/reference/ui/aya.webp'
  :(singleMissionIcon
   ??(tiers.includes('all')&&ch.mode!=='any'&&ch.ids.length>0
    ?BOUNTY_CHALLENGE_ICON_PATH
    :tierVis.icon));
 return {
  syndicateIcon,
  overlayIcon,
  tone:tierVis.tone,
  badge:tierVis.badge,
  ...(isAyaRec||overlayIcon==='/reference/bounties/narmer.png'?{fullColor:true}:{}),
 };
}

export const GENERIC_BLUEPRINT_ARTWORK='/reference/artwork/7103cbbb3146baadbd3ca506.png';

export const BOUNTY_ITEM_ID_ALIASES:Readonly<Record<string,string>>={
 '/Lotus/Types/Items/Deimos/InfestedWyrmBlood':'/Lotus/Types/Game/FishBait/Infested/InfestedFishBaitA',
};

export const FOCUS_LENS_RANK1_ICON='/reference/bounties/focus-lens-1.png';
export const FOCUS_LENS_RANK2_ICON='/reference/artwork/44b1eeb7a84496ff07ef96f1.png';
export const FOCUS_LENS_RANK3_ICON='/reference/artwork/1f92856dc4bca43b575b5aeb.png';
export const FOCUS_LENS_RANK4_ICON='/reference/artwork/ed551612d7d5700d1db83c2b.png';

export const FOCUS_SCHOOL_ICONS:Readonly<Record<string,string>>={
 Attack:'/reference/bounties/focus-school-madurai.png',
 Defense:'/reference/bounties/focus-school-vazarin.png',
 Tactic:'/reference/bounties/focus-school-naramon.png',
 Power:'/reference/bounties/focus-school-zenurik.png',
 Ward:'/reference/bounties/focus-school-unairu.png',
};

export type BountyRewardIcon={
 src:string;
 isModCard:boolean;
 overlaySrc?:string;
 isBlueprintArt?:boolean;
};

export function inferBountyRewardCategory(
 itemId:string,
 en?:string|null,
 catalog?:BountyCatalog|null,
):string{
 if(catalog){
  for(const deck of Object.values(catalog.decks)){
   const found=deck.rewards.find(r=>r.itemId===itemId);
   if(found?.category)return found.category;
  }
 }
 if(itemId==='/Lotus/Types/Items/MiscItems/SchismKey')return 'aya';
 if(itemId.startsWith('@endo:')||/\/Endo\b/i.test(itemId))return 'endo';
 if(itemId.startsWith('@credits:')||itemId==='@credits')return 'credits';
 if(/\/Projections\/|VoidProjection/i.test(itemId)||/\b(Lith|Meso|Neo|Axi|Requiem)\s+[A-Z]\d+\s+Relic\b/i.test(en??''))return 'relic';
 if(/Blueprint$/i.test(itemId))return 'blueprint';
 return 'item';
}

export function resolveBountyRewardIcon(
 reward:Pick<BountyReward,'itemId'|'en'|'category'>,
 catalogIcons:Readonly<Record<string,string>>,
):BountyRewardIcon{
 const effectiveCategory=!reward.category||reward.category==='item'
  ?inferBountyRewardCategory(reward.itemId,reward.en)
  :reward.category;
 if(reward.itemId==='/Lotus/Types/Recipes/Lens/GenericLensOstronBlueprint'){
  return {src:FOCUS_LENS_RANK3_ICON,isModCard:false,isBlueprintArt:true};
 }
 if(reward.itemId==='/Lotus/Types/Recipes/Lens/GenericLensLuaBlueprint'){
  return {src:FOCUS_LENS_RANK4_ICON,isModCard:false,isBlueprintArt:true};
 }
 const focusMatch=/\/Upgrades\/Focus\/(Attack|Defense|Tactic|Power|Ward)Lens(Greater|Ostron|Lua)?$/.exec(reward.itemId);
 if(focusMatch){
  const school=focusMatch[1];
  const tier=focusMatch[2]??'';
  const src=tier==='Greater'
   ?FOCUS_LENS_RANK2_ICON
   :tier==='Ostron'
    ?FOCUS_LENS_RANK3_ICON
    :tier==='Lua'
     ?FOCUS_LENS_RANK4_ICON
     :FOCUS_LENS_RANK1_ICON;
  return {
   src,
   isModCard:false,
   overlaySrc:FOCUS_SCHOOL_ICONS[school],
  };
 }
 const aliasId=BOUNTY_ITEM_ID_ALIASES[reward.itemId];
 const directRaw=catalogIcons[reward.itemId]||(aliasId?catalogIcons[aliasId]:undefined);
 if(directRaw&&directRaw!==GENERIC_BLUEPRINT_ARTWORK){
  const isBlueprintArt=effectiveCategory==='blueprint'||/Blueprint$/i.test(reward.itemId);
  return {
   src:directRaw,
   isModCard:directRaw.startsWith('/reference/mod-cards/'),
   ...(isBlueprintArt?{isBlueprintArt:true}:{}),
  };
 }
 if(effectiveCategory==='aya'||reward.itemId==='/Lotus/Types/Items/MiscItems/SchismKey'){
  return {src:'/reference/ui/aya.webp',isModCard:false};
 }
 if(effectiveCategory==='endo'){
  return {src:'/reference/ui/endo.png',isModCard:false};
 }
 if(effectiveCategory==='credits'){
  return {src:'/reference/ui/credits.png',isModCard:false};
 }
 if(effectiveCategory==='relic'){
  const lower=`${reward.en} ${reward.itemId}`.toLowerCase();
  if(lower.includes('lith')||lower.includes('t1void'))return {src:'/reference/ui/fissure-tier-lith.png',isModCard:false};
  if(lower.includes('meso')||lower.includes('t2void'))return {src:'/reference/ui/fissure-tier-meso.png',isModCard:false};
  if(lower.includes('neo')||lower.includes('t3void'))return {src:'/reference/ui/fissure-tier-neo.png',isModCard:false};
  if(lower.includes('axi')||lower.includes('t4void'))return {src:'/reference/ui/fissure-tier-axi.png',isModCard:false};
  if(lower.includes('requiem')||lower.includes('t5void'))return {src:'/reference/ui/fissure-tier-requiem.png',isModCard:false};
  return {src:'/reference/ui/fissure.webp',isModCard:false};
 }
 if(reward.itemId==='@orofusex-b'||reward.itemId==='/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB'){
  return {src:'/reference/artwork/93070015ad3656b38634e1ca.png',isModCard:false};
 }
 if(reward.itemId==='/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA'){
  return {src:'/reference/artwork/fc04a4d23fdf2b59f1515da8.png',isModCard:false};
 }
 if(reward.itemId==='/Lotus/Types/Items/FusionTreasures/OroFusexB'){
  return {src:'/reference/artwork/40cfc96a370ac38d900b9b27.png',isModCard:false};
 }
 if(reward.itemId==='/Lotus/Types/Items/FusionTreasures/OroFusexC'){
  return {src:'/reference/artwork/9a1ce1111a05370c306124a1.png',isModCard:false};
 }
 if(reward.itemId==='/Lotus/Types/Items/FusionTreasures/OroFusexE'){
  return {src:'/reference/artwork/8a4c4c0494c9ad57001a9a64.png',isModCard:false};
 }
 if(reward.itemId==='/Lotus/Types/Items/Deimos/InfestedWyrmBlood'){
  return {src:'/reference/artwork/db7cddfac57f70d3e040882d.png',isModCard:false};
 }
 if(reward.itemId.includes('/Upgrades/Focus/')){
  return {src:FOCUS_LENS_RANK1_ICON,isModCard:false};
 }
 if(reward.itemId.includes('OroFusexOrnament')){
  return {src:'/reference/artwork/93070015ad3656b38634e1ca.png',isModCard:false};
 }
 if(effectiveCategory==='mod')return {src:'/reference/ui/mods.png',isModCard:false};
 if(effectiveCategory==='blueprint')return {src:'/reference/ui/build.png',isModCard:false,isBlueprintArt:true};
 if(effectiveCategory==='lore')return {src:'/reference/ui/book.png',isModCard:false};
 return {src:'/reference/ui/ingredient.png',isModCard:false};
}

export const BOUNTY_EQUIPMENT_CATEGORIES=new Set<string>([
 'warframe',
 'primary',
 'secondary',
 'melee',
 'archgun',
 'archmelee',
 'sentinel',
 'pet',
 'archwing',
 'necramech',
 'companion',
 'kdrive',
 'amp',
]);

export type CatalogGraphItem={
 id?:string;
 name?:string;
 zh?:string;
 category?:string;
 maxRank?:number;
 displayParts?:readonly {itemId?:string}[];
 recipe?:{parts?:readonly {itemId?:string}[]}|null;
};

export type BountyRecipeEquipmentNode={
 id:string;
 zh:string;
 en:string;
 category:string;
 maxRank:number;
 blueprintId:string|null;
};

export type BountyRecipeDirectTarget={
 id:string;
 zh:string;
 en:string;
 category:string;
};

export type BountyRecipeGraph={
 directCraftTarget:ReadonlyMap<string,BountyRecipeDirectTarget>;
 parentEquipments:ReadonlyMap<string,readonly BountyRecipeEquipmentNode[]>;
};

export const EMPTY_BOUNTY_RECIPE_GRAPH:BountyRecipeGraph={
 directCraftTarget:new Map(),
 parentEquipments:new Map(),
};

export type BountyOwnershipStatus=
 |'unknown'
 |'missing'
 |'owned'
 |'blueprint-only'
 |'crafting'
 |'crafted-part'
 |'crafted-equipment'
 |'mastered';

export type BountyRewardOwnership={
 status:BountyOwnershipStatus;
 isBlueprint:boolean;
 ownedCount:number|null;
 craftedCount:number;
 craftPhase:'claimable'|'crafting'|null;
 parentLabelZh:string|null;
 parentLabelEn:string|null;
 parentProgressText:string|null;
};

export type BountyOwnershipSnapshotLike={
 complete?:boolean;
 counts?:Record<string,number>|null;
 ranks?:Record<string,number>|null;
 helminth?:string[]|null;
}|null|undefined;

function isTrackableRecipePart(partId:string):boolean{
 return /Blueprint$|\/Recipes\/|\/WeaponParts\/|\/Mechs\//i.test(partId);
}

export function buildBountyRecipeGraph(items:readonly CatalogGraphItem[]):BountyRecipeGraph{
 const byId=new Map<string,CatalogGraphItem>();
 for(const item of items){
  if(item.id&&!byId.has(item.id)){
   byId.set(item.id,item);
  }
 }

 const bpCandidates=new Map<string,BountyRecipeDirectTarget[]>();
 for(const item of items){
  if(!item.id||!item.recipe?.parts?.length)continue;
  for(const part of item.recipe.parts){
   const pid=part.itemId;
   if(!pid||!/Blueprint$/i.test(pid))continue;
   const target:BountyRecipeDirectTarget={
    id:item.id,
    zh:firstNonEmpty(item.zh,item.name,item.id),
    en:firstNonEmpty(item.name,item.zh,item.id),
    category:item.category??'',
   };
   const list=bpCandidates.get(pid);
   if(list)list.push(target);
   else bpCandidates.set(pid,[target]);
  }
 }

 const directCraftTarget=new Map<string,BountyRecipeDirectTarget>();
 for(const [bpId,targets] of bpCandidates.entries()){
  const unique=new Map(targets.map(t=>[t.id,t]));
  if(unique.size===1){
   directCraftTarget.set(bpId,unique.values().next().value!);
  }else{
   const eq=targets.find(t=>BOUNTY_EQUIPMENT_CATEGORIES.has(t.category));
   if(eq)directCraftTarget.set(bpId,eq);
  }
 }

 const parentMap=new Map<string,BountyRecipeEquipmentNode[]>();
 const attachParent=(partId:string,node:BountyRecipeEquipmentNode)=>{
  const list=parentMap.get(partId);
  if(list){
   if(!list.some(existing=>existing.id===node.id))list.push(node);
  }else{
   parentMap.set(partId,[node]);
  }
 };

 for(const item of items){
  if(!item.id||!item.category||!BOUNTY_EQUIPMENT_CATEGORIES.has(item.category))continue;
  const directParts=[
   ...(item.recipe?.parts??[]),
   ...(item.displayParts??[]),
  ];
  if(directParts.length===0)continue;
  const mainBlueprintId=
   (item.recipe?.parts??[]).find(p=>p.itemId&&/Blueprint$/i.test(p.itemId))?.itemId
   ??directParts.find(p=>p.itemId&&/Blueprint$/i.test(p.itemId))?.itemId
   ??null;
  const node:BountyRecipeEquipmentNode={
   id:item.id,
   zh:firstNonEmpty(item.zh,item.name,item.id),
   en:firstNonEmpty(item.name,item.zh,item.id),
   category:item.category,
   maxRank:typeof item.maxRank==='number'&&item.maxRank>0?item.maxRank:30,
   blueprintId:mainBlueprintId,
  };
  for(const part of directParts){
   const pid=part.itemId;
   if(!pid)continue;
   if(!isTrackableRecipePart(pid))continue;
   const partItem=byId.get(pid);
   attachParent(pid,node);
   for(const subPart of partItem?.recipe?.parts??[]){
    const subId=subPart.itemId;
    if(!subId)continue;
    if(isTrackableRecipePart(subId)){
     attachParent(subId,node);
    }
   }
  }
 }

 return {directCraftTarget,parentEquipments:parentMap};
}

export function buildPendingRecipePhaseMap(
 snapshot:PendingSnapshotLike,
 nowMs=Date.now(),
):ReadonlyMap<string,'claimable'|'crafting'>{
 const map=new Map<string,'claimable'|'crafting'>();
 const normalized=normalizePendingEntries(snapshot);
 if(!normalized)return map;
 for(const entry of normalized.entries){
  if(!entry.itemType)continue;
  const completionMs=entry.completionAt?Date.parse(entry.completionAt):NaN;
  const phase=Number.isFinite(completionMs)&&completionMs<=nowMs?'claimable':'crafting';
  const prev=map.get(entry.itemType);
  if(!prev||phase==='claimable'){
   map.set(entry.itemType,phase);
  }
 }
 return map;
}

function readSnapshotCount(counts:Record<string,number>|null|undefined,complete:boolean|undefined,id:string):number|null{
 if(!counts)return complete?0:null;
 if(Object.hasOwn(counts,id))return counts[id];
 const alias=BOUNTY_ITEM_ID_ALIASES[id];
 if(alias&&Object.hasOwn(counts,alias))return counts[alias];
 return complete?0:null;
}

export function resolveBountyRewardOwnership(
 reward:Pick<BountyReward,'itemId'|'category'>,
 snapshot:BountyOwnershipSnapshotLike,
 recipeGraph:BountyRecipeGraph,
 pendingPhases?:ReadonlyMap<string,'claimable'|'crafting'>,
):BountyRewardOwnership{
 const isBlueprint=reward.category==='blueprint'||/Blueprint$/i.test(reward.itemId);
 if(!snapshot||!reward.itemId.startsWith('/Lotus/')){
  return {
   status:'unknown',
   isBlueprint,
   ownedCount:null,
   craftedCount:0,
   craftPhase:null,
   parentLabelZh:null,
   parentLabelEn:null,
   parentProgressText:null,
  };
 }

 const counts=snapshot.counts??undefined;
 const ranks=snapshot.ranks??undefined;
 const helminth=snapshot.helminth??undefined;
 const ownedCount=readSnapshotCount(counts,snapshot.complete,reward.itemId);
 const directTarget=recipeGraph.directCraftTarget.get(reward.itemId);
 const directCraftedCount=directTarget?(counts&&Object.hasOwn(counts,directTarget.id)?counts[directTarget.id]:0):0;
 const directPendingPhase=pendingPhases?.get(reward.itemId)??null;
 const parents=recipeGraph.parentEquipments.get(reward.itemId)??[];

 if(parents.length>0){
  let masteredCount=0;
  let builtCount=0;
  let parentCraftingPhase:'claimable'|'crafting'|null=null;
  for(const parent of parents){
   const rank=ranks&&Object.hasOwn(ranks,parent.id)?ranks[parent.id]:-1;
   const isMastered=rank>=parent.maxRank;
   const isOwned=(counts&&Object.hasOwn(counts,parent.id)?counts[parent.id]:0)>0
    ||(helminth?.includes(parent.id)??false);
   if(isMastered)masteredCount++;
   if(isMastered||isOwned)builtCount++;
   const bpPhase=parent.blueprintId?pendingPhases?.get(parent.blueprintId):undefined;
   if(bpPhase==='claimable'||(!parentCraftingPhase&&bpPhase==='crafting')){
    parentCraftingPhase=bpPhase;
   }
  }
  const allMastered=masteredCount===parents.length;
  const allBuilt=builtCount===parents.length;
  const effectiveCrafting=directPendingPhase??parentCraftingPhase;
  const parentLabelZh=parents.map(p=>p.zh).join(' / ');
  const parentLabelEn=parents.map(p=>p.en).join(' / ');
  const parentProgressText=parents.length>1?`${builtCount}/${parents.length}`:null;

  let status:BountyOwnershipStatus;
  if(allMastered)status='mastered';
  else if(allBuilt)status='crafted-equipment';
  else if(directCraftedCount>0)status='crafted-part';
  else if(effectiveCrafting)status='crafting';
  else if((ownedCount??0)>0)status=isBlueprint?'blueprint-only':'owned';
  else if(ownedCount===0)status='missing';
  else status='unknown';

  return {
   status,
   isBlueprint,
   ownedCount,
   craftedCount:directCraftedCount,
   craftPhase:status==='crafting'?effectiveCrafting:null,
   parentLabelZh,
   parentLabelEn,
   parentProgressText,
  };
 }

 if(isBlueprint){
  let status:BountyOwnershipStatus;
  if(directPendingPhase)status='crafting';
  else if(directCraftedCount>0)status='crafted-part';
  else if((ownedCount??0)>0)status='blueprint-only';
  else if(ownedCount===0)status='missing';
  else status='unknown';

  return {
   status,
   isBlueprint:true,
   ownedCount,
   craftedCount:directCraftedCount,
   craftPhase:directPendingPhase,
   parentLabelZh:directTarget?.zh??null,
   parentLabelEn:directTarget?.en??null,
   parentProgressText:null,
  };
 }

 const status:BountyOwnershipStatus=(ownedCount??0)>0
  ?'owned'
  :ownedCount===0
   ?'missing'
   :'unknown';
 return {
  status,
  isBlueprint:false,
  ownedCount,
  craftedCount:0,
  craftPhase:null,
  parentLabelZh:null,
  parentLabelEn:null,
  parentProgressText:null,
 };
}

export function formatCompactOwnedCount(count:number):string{
 if(count<1000)return `×${count}`;
 if(count<10_000)return `×${(count/1000).toFixed(1).replace(/\.0$/,'')}k`;
 return `×${Math.floor(count/1000)}k`;
}

export function cleanChallengeDesc(desc:string):string{
 const stripped=desc
  .replace(/\|OPEN_COLOR\|[\s\S]*?\|CLOSE_COLOR\|/g,'')
  .replace(/\|[A-Z_]+\|/g,'')
  .replace(/\r\n/g,'\n')
  .split('\n')
  .map(line=>line.trim())
  .filter(Boolean)
  .join(' ')
  .trim();
 if(!stripped)return '';
 return stripped.replace(/\s*[（(][^）)]*[）)]/g,'').trim()||stripped;
}

export type BountyFeaturedReward={
 reward:BountyReward;
 tierKey:string;
 syndicate:string;
 jobId:string;
};

export function extractNarmerHighlights(
 bounties:readonly BountySyndicate[],
):{job:BountyJob;items:BountyFeaturedReward[]}|null{
 const job=bounties.flatMap(s=>s.jobs).find(j=>j.tierKey==='narmer'||j.isNarmer);
 if(!job)return null;
 const picked:BountyFeaturedReward[]=[];
 const seen=new Set<string>();
 for(const group of [
  job.rewards.filter(r=>r.category==='blueprint'),
  job.rewards.filter(r=>r.category==='mod'),
 ]){
  for(const reward of group){
   if(seen.has(reward.itemId))continue;
   seen.add(reward.itemId);
   picked.push({reward,tierKey:job.tierKey,syndicate:job.syndicate,jobId:job.id});
   if(picked.length>=5)return {job,items:picked};
  }
 }
 return picked.length?{job,items:picked}:null;
}

export function extractHubFeaturedRewards(
 syndicate:BountySyndicate,
):{labelZh:string;labelEn:string;items:BountyFeaturedReward[]}{
 const picked:BountyFeaturedReward[]=[];
 const seen=new Set<string>();
 const add=(job:BountyJob|undefined,pred:(r:BountyReward)=>boolean,limit:number)=>{
  if(!job)return;
  for(const reward of job.rewards){
   if(picked.length>=limit)return;
   if(seen.has(reward.itemId)||!pred(reward))continue;
   seen.add(reward.itemId);
   picked.push({reward,tierKey:job.tierKey,syndicate:job.syndicate,jobId:job.id});
  }
 };
 const byTier=(key:string)=>syndicate.jobs.find(j=>j.tierKey===key);
 if(syndicate.tag==='CetusSyndicate'){
  for(const key of ['tier4','tier3','tier2','tier1']){
   add(byTier(key),r=>r.category==='mod',8);
  }
  return {labelZh:'MOD 轮换',labelEn:'Mods',items:picked};
 }
 if(syndicate.tag==='SolarisSyndicate'){
  for(const key of ['tier1','tier2','tier3','tier4','tier5']){
   add(byTier(key),r=>r.zh.includes('债券')||r.en.includes('Debt-Bond'),8);
  }
  for(const key of ['tier5','tier4','tier3','tier2']){
   add(byTier(key),r=>r.category==='mod',8);
  }
  return {labelZh:'债券 · MOD',labelEn:'Bonds & Mods',items:picked};
 }
 if(syndicate.tag==='EntratiSyndicate'){
  for(const job of syndicate.jobs.filter(j=>j.isVault)){
   add(
    job,
    r=>r.category==='blueprint'||/蓝图|枪机|枪管|枪托|Blueprint|Barrel|Receiver|Stock/i.test(`${r.zh} ${r.en}`),
    6,
   );
  }
  for(const key of ['tier4','tier3','tier2']){
   add(byTier(key),r=>r.category==='mod',6);
  }
  return {labelZh:'隔离库 · MOD',labelEn:'Vault & Mods',items:picked};
 }
 if(syndicate.tag.startsWith('TauFornax')){
  const t4=byTier('tier4')??syndicate.jobs[syndicate.jobs.length-1];
  const t2=byTier('tier2')??syndicate.jobs[0];
  add(t4,r=>r.category==='blueprint',4);
  add(
   t4,
   r=>/Signet|Amniotika|Hydraulystic/i.test(r.itemId),
   4,
  );
  add(t2,r=>r.itemId.endsWith('ChimericDistillate'),4);
  add(t4,r=>r.category==='aya',4);
  return {labelZh:'Brysko · 特产',labelEn:'Brysko & Drops',items:picked};
 }
 return {labelZh:'',labelEn:'',items:[]};
}

export function pickOverviewJobs(syndicate:BountySyndicate):BountyJob[]{
 const pickKeys=(keys:string[])=>
  keys.map(k=>syndicate.jobs.find(j=>j.tierKey===k)).filter((j):j is BountyJob=>!!j);
 if(syndicate.tag==='CetusSyndicate'||syndicate.tag==='SolarisSyndicate'){
  const list=pickKeys(['steelPath','narmer']);
  return list.length?list:syndicate.jobs.slice(-2);
 }
 if(syndicate.tag==='EntratiSyndicate'){
  const list=pickKeys(['tier5','steelPath']);
  return list.length?list:syndicate.jobs.filter(j=>!j.isVault).slice(-2);
 }
 if(syndicate.tag==='ZarimanSyndicate'||syndicate.tag==='EntratiLabSyndicate'){
  const list=pickKeys(['tier3','tier4','tier5']);
  return list.length?list:syndicate.jobs.slice(-3);
 }
 if(syndicate.tag==='HexSyndicate'){
  const list=pickKeys(['tier5','tier6','lich']);
  return list.length?list:syndicate.jobs.slice(-3);
 }
 if(syndicate.tag.startsWith('TauFornax')){
  const list=pickKeys(['tier2','tier3','tier4']);
  return list.length?list:syndicate.jobs.slice(-3);
 }
 return syndicate.jobs.slice(0,3);
}

const PROJECTION_PREFIX='/Lotus/Types/Game/Projections/';
const EMPTY_PRICE_INDEX:BountyPriceIndex={
 byGameRef:new Map(),
 byEnName:new Map(),
};

/** Normalize relic itemIds from bounty decks by stripping Bronze/Silver/Gold tier suffixes. */
export function normalizeBountyGameRef(itemId:string):string{
 if(itemId.startsWith(PROJECTION_PREFIX)){
  return itemId.replace(/(Bronze|Silver|Gold)$/,'');
 }
 return itemId;
}

export function buildBountyPriceIndex(rows:readonly MarketRankingRow[]|undefined):BountyPriceIndex{
 if(!rows?.length)return EMPTY_PRICE_INDEX;
 const byGameRef=new Map<string,MarketRankingRow>();
 const byEnName=new Map<string,MarketRankingRow>();
 for(const row of rows){
  if(row.gameRef&&!byGameRef.has(row.gameRef)){
   byGameRef.set(row.gameRef,row);
  }
  const enName=row.i18n?.en?.name?.trim().toLowerCase();
  if(enName&&!byEnName.has(enName)){
   byEnName.set(enName,row);
  }
 }
 return {byGameRef,byEnName};
}

function lookupMarketRow(
 reward:{itemId:string;en?:string|null},
 index:BountyPriceIndex,
):MarketRankingRow|undefined{
 const direct=index.byGameRef.get(reward.itemId);
 if(direct)return direct;
 const normalized=normalizeBountyGameRef(reward.itemId);
 if(normalized!==reward.itemId){
  const byNormalized=index.byGameRef.get(normalized);
  if(byNormalized)return byNormalized;
 }
 if(reward.itemId.startsWith('@endo:')||reward.itemId.startsWith('@credits:')){
  return undefined;
 }
 const enKey=reward.en?.trim().toLowerCase();
 return enKey?index.byEnName.get(enKey):undefined;
}

export function resolveBountyItemPrice(
 reward:{itemId:string;en?:string|null;quantity?:number},
 index:BountyPriceIndex,
):BountyItemPrice{
 const row=lookupMarketRow(reward,index);
 if(!row){
  return {
   slug:null,
   state:'untradable',
   unitPrice:null,
   totalPrice:null,
   stale:false,
   sampleCount:null,
   fetchedAt:null,
   error:null,
  };
 }
 const qty=Math.max(1,reward.quantity??1);
 const hasUnitPrice=typeof row.unitPrice==='number'&&Number.isFinite(row.unitPrice)&&row.unitPrice>=0;
 const unitPrice=hasUnitPrice?row.unitPrice:null;
 const state:BountyPriceState=unitPrice!==null
  ?'priced'
  :row.lastError
   ?'error'
   :row.priceFetchedAt
    ?'no-orders'
    :'pending';
 return {
  slug:row.slug,
  state,
  unitPrice,
  totalPrice:unitPrice!==null?unitPrice*qty:null,
  stale:Boolean(row.stale),
  sampleCount:typeof row.sampleCount==='number'?row.sampleCount:null,
  fetchedAt:row.priceFetchedAt??null,
  error:row.lastError??null,
 };
}

export function formatPlatinumNumber(value:number):string{
 if(Math.abs(value-Math.round(value))<0.05)return String(Math.round(value));
 return value.toFixed(1);
}

export function formatPlatinum(value:number):string{
 return `${formatPlatinumNumber(value)}p`;
}

export function formatBountyInlineChipName(
 reward:Pick<BountyReward,'zh'|'en'|'quantity'>,
 en=false,
):string{
 const raw=itemName({name:reward.en,zh:reward.zh},en);
 if((reward.zh.includes('债券')||reward.en.includes('Debt-Bond'))&&reward.quantity>1){
  return `${reward.quantity}× ${raw}`;
 }
 if(!en){
  const weaponMatch=/^损坏的殁世机甲武器\s*(.+)$/.exec(raw);
  if(weaponMatch)return `机甲武器·${weaponMatch[1].trim()}`;
  const mechMatch=/^损坏的殁世机甲\s*(.+)$/.exec(raw);
  if(mechMatch)return `损坏机甲·${mechMatch[1].trim()}`;
 }else{
  const weaponEn=/^Damaged Necramech Weapon\s+(.+)$/i.exec(raw);
  if(weaponEn)return `Dmg Weapon ${weaponEn[1].trim()}`;
  const mechEn=/^Damaged Necramech\s+(.+)$/i.exec(raw);
  if(mechEn)return `Dmg Mech ${mechEn[1].trim()}`;
 }
 return raw;
}

export function sortCatalogRewardRows(
 rows:readonly BountyCatalogRewardRow[],
 sortMode:BountySortMode,
 priceIndex:BountyPriceIndex,
):BountyCatalogRewardRow[]{
 if(sortMode==='default')return [...rows];
 const desc=sortMode==='platinum-desc';
 const decorated=rows.map((row,index)=>({
  row,
  index,
  price:resolveBountyItemPrice(row,priceIndex),
 }));
 decorated.sort((a,b)=>{
  const rank=(state:BountyPriceState)=>state==='priced'?0:state==='untradable'?2:1;
  const tierDiff=rank(a.price.state)-rank(b.price.state);
  if(tierDiff!==0)return tierDiff;
  if(a.price.state==='priced'&&b.price.state==='priced'){
   const totalDiff=desc
    ?(b.price.totalPrice!)-(a.price.totalPrice!)
    :(a.price.totalPrice!)-(b.price.totalPrice!);
   if(totalDiff!==0)return totalDiff;
   const unitDiff=desc
    ?(b.price.unitPrice!)-(a.price.unitPrice!)
    :(a.price.unitPrice!)-(b.price.unitPrice!);
   if(unitDiff!==0)return unitDiff;
   if(a.row.activeNow!==b.row.activeNow)return a.row.activeNow?-1:1;
   if(a.row.chance!==b.row.chance)return b.row.chance-a.row.chance;
   return a.index-b.index;
  }
  if(a.price.state!=='untradable'&&a.row.activeNow!==b.row.activeNow){
   return a.row.activeNow?-1:1;
  }
  return a.index-b.index;
 });
 return decorated.map(entry=>entry.row);
}

export function collectBountyWarmupSlugs(
 rewards:readonly Pick<BountyReward,'itemId'|'en'>[],
 priceIndex:BountyPriceIndex,
 limit=60,
):string[]{
 if(limit<=0)return [];
 const out:string[]=[];
 const seen=new Set<string>();
 for(const reward of rewards){
  const row=lookupMarketRow(reward,priceIndex);
  if(!row||seen.has(row.slug))continue;
  if(!row.stale&&Boolean(row.priceFetchedAt))continue;
  seen.add(row.slug);
  out.push(row.slug);
  if(out.length>=limit)break;
 }
 return out;
}

export function listSyndicateTierOptions(
 catalog:BountyCatalog|null,
 bounties:readonly BountySyndicate[],
 syndicateTag:string,
):BountyTierOption[]{
 const map=new Map<string,BountyTierOption>();
 const addOption=(opt:BountyTierOption)=>{
  if(!VALID_TIER_SET.has(opt.tierKey)||opt.tierKey==='all')return;
  if(!map.has(opt.tierKey))map.set(opt.tierKey,opt);
 };

 if(catalog){
  for(const deck of Object.values(catalog.decks)){
   if(syndicateTag!=='all'&&!deck.applicableSyndicates.includes(syndicateTag))continue;
   if(deck.isEvent)continue;
   addOption({
    tierKey:deck.tierKey,
    tierIndex:deck.tierIndex,
    isSteelPath:deck.isSteelPath,
    isNarmer:deck.isNarmer,
    isVault:deck.isVault,
   });
   const spHubs=['CetusSyndicate','SolarisSyndicate','EntratiSyndicate'];
   const hasSteelPathDeck=deck.tierKey==='tier5'&&(syndicateTag==='all'?deck.applicableSyndicates.some(tag=>spHubs.includes(tag)):spHubs.includes(syndicateTag));
   if(hasSteelPathDeck){
    addOption({
     tierKey:'steelPath',
     tierIndex:6,
     isSteelPath:true,
     isNarmer:false,
     isVault:false,
    });
   }
  }
 }

 for(const syn of bounties){
  if(syndicateTag!=='all'&&syn.tag!==syndicateTag)continue;
  for(const job of syn.jobs){
   addOption({
    tierKey:job.tierKey,
    tierIndex:job.tierIndex,
    isSteelPath:job.isSteelPath,
    isNarmer:job.isNarmer,
    isVault:job.isVault,
   });
  }
 }

 if(map.size===0){
  const fallbackKeys=syndicateTag==='HexSyndicate'
   ?['tier1','tier2','tier3','tier4','tier5','tier6','lich']
   :syndicateTag.startsWith('TauFornax')
    ?['tier1','tier2','tier3','tier4']
    :['tier1','tier2','tier3','tier4','tier5'];
  fallbackKeys.forEach((key,idx)=>{
   addOption({
    tierKey:key,
    tierIndex:idx+1,
    isSteelPath:key==='steelPath',
    isNarmer:key==='narmer',
    isVault:key.startsWith('vault'),
   });
  });
 }

 return [...map.values()].sort((a,b)=>{
  if(a.tierIndex!==b.tierIndex)return a.tierIndex-b.tierIndex;
  return (TIER_SORT_WEIGHT.get(a.tierKey)??99)-(TIER_SORT_WEIGHT.get(b.tierKey)??99);
 });
}

export function listSyndicateMissionOptions(
 syndicateTag:string,
 bounties:readonly BountySyndicate[]=[],
):string[]{
 const seed:string[]=[];
 if(syndicateTag==='all'){
  for(const list of Object.values(SYNDICATE_CANONICAL_MISSIONS)){
   seed.push(...list);
  }
 }else{
  seed.push(...(SYNDICATE_CANONICAL_MISSIONS[syndicateTag]??[]));
 }
 for(const syn of bounties){
  if(syndicateTag!=='all'&&syn.tag!==syndicateTag)continue;
  for(const job of syn.jobs){
   const resolved=resolveJobMissionType(job);
   if(resolved)seed.push(resolved);
  }
 }
 return dedupeMissionTypes(seed);
}

const SYNDICATE_JOB_PREFIXES:Readonly<Record<string,readonly string[]>>={
 CetusSyndicate:['/Lotus/Types/Gameplay/Eidolon/Jobs/'],
 SolarisSyndicate:['/Lotus/Types/Gameplay/Venus/Jobs/'],
 EntratiSyndicate:['/Lotus/Types/Gameplay/InfestedMicroplanet/Jobs/'],
};

const RECOMMENDATION_BY_ID=new Map<string,BountyFarmingRecommendation>(
 BOUNTY_FARMING_RECOMMENDATIONS.map(rec=>[`${rec.syndicate}|${rec.jobType}`,rec]),
);

const RECOMMENDATION_ORDER=new Map<string,number>(
 BOUNTY_FARMING_RECOMMENDATIONS.map((rec,idx)=>[`${rec.syndicate}|${rec.jobType}`,idx]),
);

export function findBountyJobRecommendation(
 job:Pick<BountyJob,'syndicate'|'tierKey'|'jobType'>,
):BountyFarmingRecommendation|null{
 const jobType=job.jobType?.trim();
 if(!jobType)return null;
 const rec=RECOMMENDATION_BY_ID.get(`${job.syndicate}|${jobType}`);
 if(!rec)return null;
 return rec.tierKeys.includes(job.tierKey)?rec:null;
}

export function findActiveRecommendedJobs(
 bounties:readonly BountySyndicate[],
 rec:BountyFarmingRecommendation,
 now=Date.now(),
):BountyJob[]{
 const matches:BountyJob[]=[];
 for(const syn of bounties){
  if(syn.tag!==rec.syndicate)continue;
  for(const job of syn.jobs){
   if(!isBountyActive(job.activation,job.expiry,now))continue;
   if(job.jobType===rec.jobType&&rec.tierKeys.includes(job.tierKey)){
    matches.push(job);
   }
  }
 }
 return matches;
}

export function findRecommendationSubscriptionState(
 subs:readonly BountySubscription[],
 rec:BountyFarmingRecommendation,
):{exact:BountySubscription|undefined;coveredBy:BountySubscription|undefined}{
 const exact=findMatchingSubscription(subs,rec.target);
 const coveredBy=subs.find(sub=>{
  if(!sub.enabled||sub.itemId||sub.rarity!=='all')return false;
  if(sub.syndicate!=='all'&&sub.syndicate!==rec.syndicate)return false;
  const tiers=effectiveSubscriptionTiers(sub);
  if(!tiers.includes('all')&&!rec.tierKeys.some(tk=>tiers.includes(tk)))return false;
  const jobTypes=effectiveSubscriptionJobTypes(sub);
  return jobTypes.includes(rec.jobType);
 });
 return {exact,coveredBy};
}

export function recommendedAyaJobTypesForSyndicate(syndicate:string):string[]{
 return BOUNTY_FARMING_RECOMMENDATIONS
  .filter(rec=>rec.syndicate===syndicate)
  .map(rec=>rec.jobType);
}

export function isAyaRecommendedSubscription(sub:BountySubscription):boolean{
 if(sub.itemId||sub.syndicate==='all')return false;
 const jobTypes=effectiveSubscriptionJobTypes(sub);
 if(jobTypes.length===0)return false;
 const tiers=effectiveSubscriptionTiers(sub);
 if(tiers.length===0)return false;
 return jobTypes.every(jt=>{
  const rec=RECOMMENDATION_BY_ID.get(`${sub.syndicate}|${jt}`);
  return Boolean(rec&&tiers.every(t=>rec.tierKeys.includes(t)));
 });
}

export function isCetusAyaRecommendedSubscription(sub:BountySubscription):boolean{
 return sub.syndicate==='CetusSyndicate'&&isAyaRecommendedSubscription(sub);
}

export function listSyndicateJobOptions(
 catalog:BountyCatalog|null,
 syndicateTag:string,
 bounties:readonly BountySyndicate[]=[],
):BountyJobOption[]{
 const prefixes=SYNDICATE_JOB_PREFIXES[syndicateTag];
 if(!prefixes?.length)return [];
 const map=new Map<string,BountyJobOption>();
 const register=(jobType:string,rawZh:string,rawEn:string)=>{
  const trimmed=jobType.trim();
  if(!trimmed||trimmed.startsWith('preview:'))return;
  if(map.has(trimmed))return;
  const rec=RECOMMENDATION_BY_ID.get(`${syndicateTag}|${trimmed}`)??null;
  const leaf=trimmed.split('/').pop()??trimmed;
  const zh=rec?rec.titleZh:cleanBountyTitle(firstNonEmpty(rawZh,rawEn,leaf));
  const en=rec?rec.titleEn:cleanBountyTitle(firstNonEmpty(rawEn,rawZh,leaf));
  map.set(trimmed,{
   jobType:trimmed,
   zh,
   en,
   isNarmer:trimmed.includes('/Narmer/'),
   recommendation:rec,
  });
 };

 if(catalog){
  for(const [jobType,pair] of Object.entries(catalog.jobs)){
   if(!prefixes.some(prefix=>jobType.startsWith(prefix)))continue;
   register(jobType,pair.zh,pair.en);
  }
 }

 for(const syn of bounties){
  if(syn.tag!==syndicateTag)continue;
  for(const job of syn.jobs){
   if(!job.jobType||!prefixes.some(prefix=>job.jobType.startsWith(prefix)))continue;
   register(job.jobType,job.titleZh,job.titleEn);
  }
 }

 return [...map.values()].sort((a,b)=>{
  const recA=RECOMMENDATION_ORDER.get(`${syndicateTag}|${a.jobType}`);
  const recB=RECOMMENDATION_ORDER.get(`${syndicateTag}|${b.jobType}`);
  if(recA!==undefined||recB!==undefined){
   if(recA===undefined)return 1;
   if(recB===undefined)return -1;
   return recA-recB;
  }
  if(a.isNarmer!==b.isNarmer)return a.isNarmer?1:-1;
  return a.zh.localeCompare(b.zh,'zh-CN');
 });
}

function challengeVariantRank(id:string):number{
 const leaf=id.split('/').pop()??id;
 if(leaf.startsWith('Lich'))return 4;
 if(/VeryHard(Challenge)?$/.test(leaf))return 3;
 if(/Hard(Challenge)?$/.test(leaf))return 2;
 if(/Easy(Challenge)?$/.test(leaf))return 1;
 return 0;
}

function canonicalChallengeStem(id:string):string{
 const leaf=id.split('/').pop()??id;
 return leaf
  .replace(/^Lich/,'')
  .replace(/(Easy|Normal|Hard|VeryHard)(?=Challenge$|$)/,'');
}

export function listSyndicateChallengeGroups(
 catalog:BountyCatalog|null,
 syndicateTag:string,
 bounties:readonly BountySyndicate[]=[],
):BountyChallengeGroup[]{
 const prefixes=syndicateTag==='all'?null:(SYNDICATE_CHALLENGE_PREFIXES[syndicateTag]??[]);
 const rawEntries:Array<{id:string;zh:string;en:string;descZh:string;descEn:string}>=[];
 const seenIds=new Set<string>();

 if(catalog){
  for(const [id,meta] of Object.entries(catalog.challenges)){
   if(prefixes&&!prefixes.some(prefix=>id.startsWith(prefix)))continue;
   seenIds.add(id);
   const fallbackLeaf=id.split('/').pop()??id;
   rawEntries.push({
    id,
    zh:firstNonEmpty(meta.zh,meta.en,fallbackLeaf),
    en:firstNonEmpty(meta.en,meta.zh,fallbackLeaf),
    descZh:meta.descZh,
    descEn:meta.descEn,
   });
  }
 }

 for(const syn of bounties){
  if(syndicateTag!=='all'&&syn.tag!==syndicateTag)continue;
  for(const job of syn.jobs){
   if(!job.challengeId||seenIds.has(job.challengeId))continue;
   seenIds.add(job.challengeId);
   const meta=catalog?.challenges[job.challengeId];
   const fallbackLeaf=job.challengeId.split('/').pop()??job.challengeId;
   rawEntries.push({
    id:job.challengeId,
    zh:firstNonEmpty(meta?.zh,job.challengeZh,meta?.en,job.challengeEn,fallbackLeaf),
    en:firstNonEmpty(meta?.en,job.challengeEn,meta?.zh,job.challengeZh,fallbackLeaf),
    descZh:meta?.descZh??'',
    descEn:meta?.descEn??'',
   });
  }
 }

 const grouped=new Map<string,Array<{id:string;zh:string;en:string;descZh:string;descEn:string}>>();
 for(const entry of rawEntries){
  const nameKey=`${entry.zh}|${entry.en}`;
  const list=grouped.get(nameKey);
  if(list)list.push(entry);
  else grouped.set(nameKey,[entry]);
 }

 const usedGroupKeys=new Set<string>();
 const out:BountyChallengeGroup[]=[];
 for(const entries of grouped.values()){
  const ranked=[...entries].sort((a,b)=>{
   const diff=challengeVariantRank(a.id)-challengeVariantRank(b.id);
   return diff!==0?diff:a.id.localeCompare(b.id);
  });
  const primary=ranked[0];
  let groupKey=canonicalChallengeStem(primary.id);
  if(usedGroupKeys.has(groupKey)){
   groupKey=`${groupKey}:${primary.zh}`;
  }
  usedGroupKeys.add(groupKey);
  const descZh=ranked.map(e=>cleanChallengeDesc(e.descZh)).find(Boolean)??'';
  const descEn=ranked.map(e=>cleanChallengeDesc(e.descEn)).find(Boolean)??'';
  const challengeIds=entries.map(e=>e.id).sort();
  out.push({
   groupKey,
   zh:primary.zh,
   en:primary.en,
   descZh,
   descEn,
   challengeIds,
  });
 }

 return out.sort((a,b)=>a.zh.localeCompare(b.zh,'zh-CN'));
}

export function toggleBountyChallengeExclusion(
 subs:readonly BountySubscription[],
 job:Pick<BountyJob,'syndicate'|'tierKey'|'missionType'|'challengeId'|'challengeZh'|'challengeEn'>&{nodeId?:string|null},
 catalog:BountyCatalog|null,
 createdAt=new Date().toISOString(),
):BountyChallengeToggleResult{
 if(!job.challengeId){
  return {
   subscriptions:[...subs],
   excluded:false,
   challengeIds:[],
   challengeTitleZh:'',
   challengeTitleEn:'',
  };
 }

 const groups=listSyndicateChallengeGroups(catalog,job.syndicate);
 const matchedGroup=groups.find(g=>g.challengeIds.includes(job.challengeId!));
 const groupIds=matchedGroup?matchedGroup.challengeIds:[job.challengeId];
 const catEntry=catalog?.challenges[job.challengeId];
 const fallbackLeaf=job.challengeId.split('/').pop()??job.challengeId;
 const challengeTitleZh=firstNonEmpty(matchedGroup?.zh,catEntry?.zh,job.challengeZh,matchedGroup?.en,catEntry?.en,job.challengeEn,fallbackLeaf);
 const challengeTitleEn=firstNonEmpty(matchedGroup?.en,catEntry?.en,job.challengeEn,matchedGroup?.zh,catEntry?.zh,job.challengeZh,fallbackLeaf);

 const coversJob=(sub:BountySubscription):boolean=>{
  if(!sub.enabled||sub.itemId||sub.rarity!=='all')return false;
  if(!subscriptionCoversTier(sub,job.syndicate,job.tierKey))return false;
  const missions=effectiveSubscriptionMissions(sub);
  if(missions.length>0){
   const jobMt=resolveJobMissionType(job)?.toLowerCase()??'';
   if(!jobMt||!missions.some(m=>m.toLowerCase()===jobMt))return false;
  }
  return true;
 };

 const coveringIndices:number[]=[];
 subs.forEach((sub,idx)=>{
  if(coversJob(sub))coveringIndices.push(idx);
 });

 const groupIdSet=new Set(groupIds);
 const excludingIndices=coveringIndices.filter(idx=>{
  const sub=subs[idx];
  return (sub.challengeMode??'any')==='exclude'&&(sub.challengeIds??[]).some(id=>groupIdSet.has(id));
 });

 if(excludingIndices.length>0){
  const nextSubs=subs.map((sub,idx)=>{
   if(!excludingIndices.includes(idx))return sub;
   const remaining=(sub.challengeIds??[]).filter(id=>!groupIdSet.has(id));
   const next={...sub};
   if(remaining.length>0){
    next.challengeMode='exclude';
    next.challengeIds=remaining;
   }else{
    delete next.challengeMode;
    delete next.challengeIds;
    next.challengeId=null;
   }
   return next;
  });
  return {
   subscriptions:nextSubs,
   excluded:false,
   challengeIds:groupIds,
   challengeTitleZh,
   challengeTitleEn,
  };
 }

 const writableIdx=coveringIndices.find(idx=>subs[idx].syndicate===job.syndicate&&(subs[idx].challengeMode??'any')!=='include')
  ??coveringIndices.find(idx=>(subs[idx].challengeMode??'any')!=='include');

 if(writableIdx!==undefined){
  const nextSubs=subs.map((sub,idx)=>{
   if(idx!==writableIdx)return sub;
   const prevIds=(sub.challengeMode??'any')==='exclude'?(sub.challengeIds??[]):[];
   return {
    ...sub,
    challengeId:null,
    challengeMode:'exclude' as const,
    challengeIds:[...new Set([...prevIds,...groupIds])],
   };
  });
  return {
   subscriptions:nextSubs,
   excluded:true,
   challengeIds:groupIds,
   challengeTitleZh,
   challengeTitleEn,
  };
 }

 const highTiers=SYNDICATE_DEFAULT_HIGH_TIERS[job.syndicate];
 const initialTiers=highTiers&&highTiers.includes(job.tierKey)
  ?[...highTiers]
  :[job.tierKey];
 const created=createBountySubscription({
  syndicate:job.syndicate,
  tierKeys:initialTiers,
  rarity:'all',
  challengeMode:'exclude',
  challengeIds:groupIds,
 },createdAt);
 return {
  subscriptions:[created,...subs].slice(0,100),
  excluded:true,
  challengeIds:groupIds,
  challengeTitleZh,
  challengeTitleEn,
 };
}

function itemRotationsInCatalog(
 catalog:BountyCatalog|null,
 syndicate:string,
 tiers:readonly string[],
 rarity:BountyRarityFilter,
 itemId:string,
):BountyRotation[]{
 if(!catalog||syndicate==='all')return [];
 const syn=catalog.syndicates.find(s=>s.tag===syndicate);
 if(!syn?.rotatesRewards)return [];
 const rotSet=new Set<BountyRotation>();
 const matchAllTiers=tiers.includes('all');
 for(const deck of Object.values(catalog.decks)){
  if(!deck.rotation||!deck.applicableSyndicates.includes(syndicate))continue;
  const deckTierMatches=matchAllTiers
   ||tiers.includes(deck.tierKey)
   ||(deck.tierKey==='tier5'&&tiers.includes('steelPath')&&['CetusSyndicate','SolarisSyndicate','EntratiSyndicate'].includes(syndicate));
  if(!deckTierMatches)continue;
  const hasReward=deck.rewards.some(r=>r.itemId===itemId&&(rarity==='all'||r.rarity===rarity));
  if(hasReward)rotSet.add(deck.rotation);
 }
 return [...rotSet].sort();
}

export function describeBountySubscription(
 sub:BountySubscription,
 catalog:BountyCatalog|null,
 en=false,
):BountySubscriptionSummary{
 const synName=syndicateLabel(sub.syndicate,catalog,en);
 const tiers=effectiveSubscriptionTiers(sub);
 const tierText=tiers.includes('all')
  ?tierLabel('all',en)
  :tiers.map(t=>tierLabel(t,en)).join('/');
 const missions=effectiveSubscriptionMissions(sub);
 const missionText=missions.length>0
  ?missions.map(m=>bountyMissionLabel(m,en)).join(en?', ':'、')
  :'';
 const jobTypes=effectiveSubscriptionJobTypes(sub);
 const jobNames=jobTypes.map(jt=>{
  const rec=RECOMMENDATION_BY_ID.get(`${sub.syndicate}|${jt}`)
   ??BOUNTY_FARMING_RECOMMENDATIONS.find(r=>r.jobType===jt);
  if(rec)return en?rec.titleEn:rec.titleZh;
  const pair=catalog?.jobs[jt];
  const fallback=jt.split('/').pop()??jt;
  if(pair)return cleanBountyTitle(firstNonEmpty(en?pair.en:pair.zh,en?pair.zh:pair.en,fallback));
  return fallback;
 });
 const jobText=jobNames.join(en?', ':'、');
 const filterText=[jobText,missionText].filter(Boolean).join(' · ');

 const ch=effectiveSubscriptionChallenges(sub);
 const challengeNames:string[]=[];
 const seenNames=new Set<string>();
 for(const cid of ch.ids){
  const pair=catalog?.challenges[cid];
  const fallback=cid.split('/').pop()??cid;
  const label=pair
   ?firstNonEmpty(en?pair.en:pair.zh,en?pair.zh:pair.en,fallback)
   :fallback;
  if(!label||seenNames.has(label))continue;
  seenNames.add(label);
  challengeNames.push(label);
 }

 let challengeSuffix='';
 let tooltip='';
 if(ch.mode==='exclude'&&challengeNames.length>0){
  challengeSuffix=en
   ?`${challengeNames.length} excluded`
   :`已排除 ${challengeNames.length} 项挑战`;
  tooltip=en
   ?`Excluded: ${challengeNames.join(', ')}`
   :`排除挑战：${challengeNames.join('、')}`;
 }else if(ch.mode==='include'&&challengeNames.length>0){
  challengeSuffix=en
   ?`Only ${challengeNames.length} challenge${challengeNames.length>1?'s':''}`
   :`仅限 ${challengeNames.length} 项挑战`;
  tooltip=en
   ?`Allowed: ${challengeNames.join(', ')}`
   :`仅限挑战：${challengeNames.join('、')}`;
 }

 if(sub.itemId){
  const fallbackName=firstNonEmpty(sub.itemNameEn,sub.itemNameZh,sub.itemId);
  const title=sub.itemNameEn||sub.itemNameZh
   ?itemName({name:fallbackName,zh:sub.itemNameZh??undefined},en)
   :sub.itemId;
  const rots=itemRotationsInCatalog(catalog,sub.syndicate,tiers,sub.rarity,sub.itemId);
  const rotText=rots.length>0?(en?`Table ${rots.join('/')}`:`表 ${rots.join('/')}`):'';
  const subtitle=[
   synName,
   tierText,
   sub.rarity!=='all'?rarityLabel(sub.rarity,en):'',
   filterText,
   rotText,
   challengeSuffix,
  ].filter(Boolean).join(' · ');
  return {title,subtitle,tooltip};
 }

 if(sub.rarity!=='all'){
  const title=[tierText,rarityLabel(sub.rarity,en),filterText].filter(Boolean).join(' · ');
  const subtitle=[synName,challengeSuffix].filter(Boolean).join(' · ');
  return {title,subtitle,tooltip};
 }

 const hubHasModes=(SYNDICATE_CANONICAL_MISSIONS[sub.syndicate]?.length??0)>0;
 const ayaFastTag=isAyaRecommendedSubscription(sub)
  ?(en?'Aya Fast Farm':'阿耶速刷')
  :'';
 const title=filterText
  ?(!tiers.includes('all')?`${tierText} · ${filterText}`:filterText)
  :!tiers.includes('all')
   ?(hubHasModes&&(tiers.length>1||Boolean(challengeSuffix))
    ?`${tierText} · ${en?'All modes':'全部玩法'}`
    :tierText)
   :synName;
 const subtitle=[synName,ayaFastTag,challengeSuffix].filter(Boolean).join(' · ');
 return {title,subtitle,tooltip};
}

const SHARE_CODE_PREFIX='TLB1:';
const B64URL_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CHALLENGE_PATH_PREFIX='/Lotus/Types/Challenges/';
const JOB_PATH_PREFIX='/Lotus/Types/Gameplay/';
const LOTUS_PATH_PREFIX='/Lotus/';

function encodeBase64UrlBytes(bytes:Uint8Array):string{
 let out='';
 let i=0;
 for(;i+2<bytes.length;i+=3){
  const n=(bytes[i]<<16)|(bytes[i+1]<<8)|bytes[i+2];
  out+=B64URL_ALPHABET[(n>>18)&63]
   +B64URL_ALPHABET[(n>>12)&63]
   +B64URL_ALPHABET[(n>>6)&63]
   +B64URL_ALPHABET[n&63];
 }
 const rem=bytes.length-i;
 if(rem===1){
  const n=bytes[i]<<16;
  out+=B64URL_ALPHABET[(n>>18)&63]+B64URL_ALPHABET[(n>>12)&63];
 }else if(rem===2){
  const n=(bytes[i]<<16)|(bytes[i+1]<<8);
  out+=B64URL_ALPHABET[(n>>18)&63]+B64URL_ALPHABET[(n>>12)&63]+B64URL_ALPHABET[(n>>6)&63];
 }
 return out;
}

function decodeBase64FlexibleBytes(encoded:string):Uint8Array|null{
 const cleaned=encoded.replace(/=+$/,'');
 if(!cleaned||cleaned.length%4===1)return null;
 const vals:number[]=[];
 for(let i=0;i<cleaned.length;i++){
  const code=cleaned.charCodeAt(i);
  let v=-1;
  if(code>=65&&code<=90)v=code-65;
  else if(code>=97&&code<=122)v=code-97+26;
  else if(code>=48&&code<=57)v=code-48+52;
  else if(code===45||code===43)v=62;
  else if(code===95||code===47)v=63;
  if(v<0)return null;
  vals.push(v);
 }
 const outLen=Math.floor((vals.length*3)/4);
 const out=new Uint8Array(outLen);
 let outIdx=0;
 for(let i=0;i<vals.length;i+=4){
  const b0=vals[i];
  const b1=vals[i+1];
  out[outIdx++]=(b0<<2)|(b1>>4);
  if(i+2<vals.length){
   const b2=vals[i+2];
   out[outIdx++]=((b1&15)<<4)|(b2>>2);
   if(i+3<vals.length){
    const b3=vals[i+3];
    out[outIdx++]=((b2&3)<<6)|b3;
   }
  }
 }
 return out;
}

type PackedShareRule={
 s:string;
 t?:string[];
 r?:BountyRarityFilter;
 i?:string;
 zh?:string;
 en?:string;
 j?:string[];
 m?:string[];
 cm?:'e'|'i';
 c?:string[];
 off?:1;
};

function isCleanBoundedStr(val:unknown,maxLen:number):val is string{
 return typeof val==='string'&&val.length>0&&val.length<=maxLen&&!/[\u0000-\u001f\u007f]/.test(val);
}

export function encodeBountyShareCode(subs:readonly BountySubscription[]):string{
 const packed:PackedShareRule[]=subs.slice(0,100).map(sub=>{
  const tiers=effectiveSubscriptionTiers(sub);
  const jobTypes=effectiveSubscriptionJobTypes(sub);
  const missions=effectiveSubscriptionMissions(sub);
  const ch=effectiveSubscriptionChallenges(sub);
  const entry:PackedShareRule={s:sub.syndicate||'all'};
  if(!(tiers.length===1&&tiers[0]==='all'))entry.t=tiers;
  if(sub.rarity&&sub.rarity!=='all')entry.r=sub.rarity;
  if(sub.itemId){
   entry.i=sub.itemId.startsWith(LOTUS_PATH_PREFIX)
    ?`~${sub.itemId.slice(LOTUS_PATH_PREFIX.length)}`
    :sub.itemId;
  }
  if(sub.itemNameZh)entry.zh=sub.itemNameZh;
  if(sub.itemNameEn)entry.en=sub.itemNameEn;
  if(jobTypes.length>0){
   entry.j=jobTypes.map(jt=>
    jt.startsWith(JOB_PATH_PREFIX)
     ?`~${jt.slice(JOB_PATH_PREFIX.length)}`
     :jt,
   );
  }
  if(missions.length>0)entry.m=missions;
  if((ch.mode==='exclude'||ch.mode==='include')&&ch.ids.length>0){
   entry.cm=ch.mode==='exclude'?'e':'i';
   entry.c=ch.ids.map(id=>
    id.startsWith(CHALLENGE_PATH_PREFIX)
     ?`~${id.slice(CHALLENGE_PATH_PREFIX.length)}`
     :id,
   );
  }
  if(!sub.enabled)entry.off=1;
  return entry;
 });
 const jsonBytes=new TextEncoder().encode(JSON.stringify(packed));
 return `${SHARE_CODE_PREFIX}${encodeBase64UrlBytes(jsonBytes)}`;
}

function parsePackedRule(raw:unknown,createdAt:string):BountySubscription|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const obj=raw as Record<string,unknown>;
 const syn=typeof obj.s==='string'?obj.s.trim():'';
 if(syn!=='all'&&!VALID_BOUNTY_SYNDICATES.has(syn))return null;

 let tierKeys:string[]=[];
 if(obj.t!==undefined){
  if(!Array.isArray(obj.t)||obj.t.length>32)return null;
  for(const t of obj.t){
   if(typeof t!=='string'||!VALID_TIER_SET.has(t))return null;
  }
  tierKeys=dedupeTierKeys(obj.t as string[]);
 }

 let rarity:BountyRarityFilter='all';
 if(obj.r!==undefined){
  if(typeof obj.r!=='string'||!VALID_RARITY_SET.has(obj.r))return null;
  rarity=obj.r as BountyRarityFilter;
 }

 let itemId:string|null=null;
 if(obj.i!==undefined&&obj.i!==null){
  if(typeof obj.i!=='string')return null;
  const expanded=obj.i.startsWith('~')?`${LOTUS_PATH_PREFIX}${obj.i.slice(1)}`:obj.i;
  if(!isCleanBoundedStr(expanded,512))return null;
  itemId=expanded;
 }

 let itemNameZh:string|null=null;
 if(obj.zh!==undefined&&obj.zh!==null){
  if(!isCleanBoundedStr(obj.zh,256))return null;
  itemNameZh=obj.zh;
 }

 let itemNameEn:string|null=null;
 if(obj.en!==undefined&&obj.en!==null){
  if(!isCleanBoundedStr(obj.en,256))return null;
  itemNameEn=obj.en;
 }

 let jobTypes:string[]=[];
 if(obj.j!==undefined){
  if(!Array.isArray(obj.j)||obj.j.length>32)return null;
  for(const rawJt of obj.j){
   if(typeof rawJt!=='string')return null;
   const expanded=rawJt.startsWith('~')?`${JOB_PATH_PREFIX}${rawJt.slice(1)}`:rawJt;
   if(!isCleanBoundedStr(expanded.trim(),512))return null;
   jobTypes.push(expanded.trim());
  }
  jobTypes=dedupeJobTypes(jobTypes);
 }

 let missionTypes:string[]=[];
 if(obj.m!==undefined){
  if(!Array.isArray(obj.m)||obj.m.length>32)return null;
  for(const m of obj.m){
   if(typeof m!=='string'||!isCleanBoundedStr(m.trim(),128))return null;
  }
  missionTypes=dedupeMissionTypes(obj.m as string[]);
 }

 let challengeMode:BountyChallengeMode='any';
 if(obj.cm!==undefined&&obj.cm!==null){
  if(obj.cm==='e'||obj.cm==='exclude')challengeMode='exclude';
  else if(obj.cm==='i'||obj.cm==='include')challengeMode='include';
  else if(obj.cm==='any')challengeMode='any';
  else return null;
 }

 let challengeIds:string[]=[];
 if(obj.c!==undefined){
  if(!Array.isArray(obj.c)||obj.c.length>200)return null;
  for(const rawCid of obj.c){
   if(typeof rawCid!=='string')return null;
   const expanded=rawCid.startsWith('~')?`${CHALLENGE_PATH_PREFIX}${rawCid.slice(1)}`:rawCid;
   if(!isCleanBoundedStr(expanded,512))return null;
   challengeIds.push(expanded);
  }
 }

 if(obj.off!==undefined&&obj.off!==1&&obj.off!==0&&typeof obj.off!=='boolean'){
  return null;
 }

 const created=createBountySubscription({
  syndicate:syn,
  tierKey:tierKeys.length===1?tierKeys[0]:'all',
  tierKeys:tierKeys.length>1?tierKeys:undefined,
  rarity,
  itemId,
  itemNameZh,
  itemNameEn,
  jobTypes:jobTypes.length>0?jobTypes:undefined,
  missionType:missionTypes.length===1?missionTypes[0]:null,
  missionTypes:missionTypes.length>1?missionTypes:undefined,
  challengeMode,
  challengeIds,
 },createdAt);
 if(obj.off===1||obj.off===true)created.enabled=false;
 return created;
}

export function decodeBountyShareCode(raw:string,createdAt=new Date().toISOString()):BountySubscription[]|null{
 if(typeof raw!=='string'||!raw.includes(SHARE_CODE_PREFIX))return null;
 const regex=/TLB1:([A-Za-z0-9+/_-]+={0,2})/g;
 let match:RegExpExecArray|null;
 while((match=regex.exec(raw))!==null){
  const bytes=decodeBase64FlexibleBytes(match[1]);
  if(!bytes)continue;
  let parsed:unknown;
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
   parsed=JSON.parse(text);
  }catch{
   continue;
  }
  if(!Array.isArray(parsed)||parsed.length>100)continue;
  const subs:BountySubscription[]=[];
  let valid=true;
  for(const item of parsed){
   const sub=parsePackedRule(item,createdAt);
   if(!sub){
    valid=false;
    break;
   }
   subs.push(sub);
  }
  if(valid)return subs;
 }
 return null;
}

export function mergeBountySubscriptions(
 existing:readonly BountySubscription[],
 incoming:readonly BountySubscription[],
):BountySubscriptionMergeResult{
 const seenSignatures=new Set<string>(existing.map(canonicalSubscriptionSignature));
 const usedIds=new Set<string>(existing.map(s=>s.id));
 const added:BountySubscription[]=[];
 let skippedCount=0;

 for(const rule of incoming){
  const sig=canonicalSubscriptionSignature(rule);
  if(seenSignatures.has(sig)||existing.length+added.length>=100){
   skippedCount++;
   continue;
  }
  seenSignatures.add(sig);
  let id=validSubscriptionId(rule.id);
  while(usedIds.has(id)){
   id=makeSubscriptionId();
  }
  usedIds.add(id);
  added.push({...rule,id});
 }

 return {
  subscriptions:[...added,...existing],
  addedCount:added.length,
  skippedCount,
 };
}

type EncounterMeta={
 zh:string;
 en:string;
 pace:BountyEncounterPace;
};

const BOUNTY_ENCOUNTER_META:Record<string,EncounterMeta>={
 'eidolon:DynamicDefend':{zh:'防御该区域',en:'Liberate the Camp',pace:'slow'},
 'eidolon:DynamicResourceTheft':{zh:'防卫重甲金库',en:'Armored Vault',pace:'slow'},
 'eidolon:HiddenResourceCachesCave':{zh:'洞穴储藏箱',en:'Cave Caches',pace:'slow'},
 'eidolon:HiddenResourceCaches':{zh:'搜寻储藏箱',en:'Cache Recovery',pace:'medium'},
 'eidolon:DynamicHijack':{zh:'护送无人机',en:'Drone Escort',pace:'medium'},
 'eidolon:DynamicSabotage':{zh:'破坏补给线',en:'Supply Sabotage',pace:'medium'},
 'eidolon:DynamicCaveExterminate':{zh:'洞穴歼灭',en:'Cave Exterminate',pace:'medium'},
 'eidolon:DynamicCapture':{zh:'捕获目标',en:'Capture',pace:'fast'},
 'eidolon:DynamicRescue':{zh:'营救人质',en:'Rescue',pace:'fast'},
 'eidolon:DynamicAssassinate':{zh:'刺杀目标',en:'Assassinate',pace:'fast'},
 'eidolon:DynamicExterminate':{zh:'歼灭敌人',en:'Exterminate',pace:'fast'},
 'deimos:DynamicAreaDefense':{zh:'区域防御',en:'Area Defense',pace:'slow'},
 'deimos:DynamicExcavation':{zh:'挖掘',en:'Excavation',pace:'slow'},
 'deimos:DynamicExcavationEndless':{zh:'无尽挖掘',en:'Endless Excavation',pace:'slow'},
 'deimos:DynamicCorpusSurvivors':{zh:'护送研究员',en:'Latrox Une',pace:'slow'},
 'deimos:DynamicPurify':{zh:'净化样本',en:'Purify Samples',pace:'medium'},
 'deimos:DynamicKeyPieces':{zh:'收集样本',en:'Collect Samples',pace:'fast'},
 'deimos:DynamicGrineerSurvivors':{zh:'协助 Grineer',en:'Grineer Squad',pace:'fast'},
 'deimos:DynamicAssassinate':{zh:'刺杀目标',en:'Assassinate',pace:'fast'},
 'deimos:DynamicExterminate':{zh:'歼灭感染者',en:'Exterminate',pace:'fast'},
 'venus:DynamicAmbush':{zh:'伏击线圈滚轮',en:'Ambush Coildrive',pace:'slow'},
 'venus:DynamicDroneDefense':{zh:'防御无人机',en:'Drone Defense',pace:'slow'},
 'venus:DynamicExcavation':{zh:'挖掘',en:'Excavation',pace:'slow'},
 'venus:DynamicResourceCapture':{zh:'占领补给箱',en:'Case Capture',pace:'slow'},
 'venus:DynamicCaches':{zh:'搜寻储藏箱',en:'Cache Recovery',pace:'medium'},
 'venus:DynamicCachesAirDrop':{zh:'拦截空投箱',en:'Credit Caches',pace:'medium'},
 'venus:DynamicRecovery':{zh:'搜寻尸体',en:'Search Bodies',pace:'medium'},
 'venus:DynamicBaseSpy':{zh:'潜入间谍',en:'Spy',pace:'fast'},
 'venus:DynamicAssassinate':{zh:'刺杀目标',en:'Assassinate',pace:'fast'},
 'venus:DynamicExterminate':{zh:'歼灭敌人',en:'Exterminate',pace:'fast'},
 'venus:DynamicExterminateDrones':{zh:'摧毁无人机',en:'Destroy Drones',pace:'fast'},
 'venus:DynamicExterminateMoas':{zh:'歼灭恐鸟',en:'Destroy Moas',pace:'fast'},
};

function normalizeEncounterKey(rawPath:string):{key:string;meta:EncounterMeta}{
 const leaf=rawPath.split('/').pop()??rawPath;
 const normalizedLeaf=leaf.startsWith('Narmer')?leaf.slice('Narmer'.length):leaf;
 const lower=rawPath.toLowerCase();
 const region=lower.includes('/eidolon/')
  ?'eidolon'
  :lower.includes('/infestedmicroplanet/')
   ?'deimos'
   :lower.includes('/venus/')
    ?'venus'
    :'other';
 const key=`${region}:${normalizedLeaf}`;
 const found=BOUNTY_ENCOUNTER_META[key];
 if(found)return {key,meta:found};
 const fallbackLabel=normalizedLeaf
  .replace(/^Dynamic/,'')
  .replace(/([a-z])([A-Z])/g,'$1 $2')
  .trim()||leaf;
 return {key,meta:{zh:fallbackLabel,en:fallbackLabel,pace:'medium'}};
}

const PACE_ORDER:Record<BountyEncounterPace,number>={slow:0,medium:1,fast:2};

export function computeBountyStageOdds(
 catalog:BountyCatalog|null,
 jobType:string,
 stageCount?:number,
):BountyStageOddsSummary|null{
 const rawStages=catalog?.jobs[jobType]?.stages;
 if(!rawStages?.length)return null;

 const targetCount=stageCount&&stageCount>0&&stageCount<rawStages.length
  ?stageCount
  :rawStages.length;
 const activeRawStages=targetCount<rawStages.length
  ?[...rawStages.slice(0,targetCount-1),rawStages[rawStages.length-1]]
  :rawStages;

 const keyToIdx=new Map<string,number>();
 const metas:{key:string;meta:EncounterMeta}[]=[];
 const stagesIdx:number[][]=activeRawStages.map(stage=>{
  const unique:number[]=[];
  for(const raw of stage){
   const norm=normalizeEncounterKey(raw);
   let idx=keyToIdx.get(norm.key);
   if(idx===undefined){
    idx=metas.length;
    keyToIdx.set(norm.key,idx);
    metas.push(norm);
   }
   if(!unique.includes(idx))unique.push(idx);
  }
  return unique;
 }).filter(st=>st.length>0);

 if(!stagesIdx.length||metas.length>24)return null;

 let dist=new Map<number,number>([[0,1]]);
 const expectedCounts=new Array<number>(metas.length).fill(0);
 const finalStageIdx=stagesIdx.length-1;
 const finalChances=new Array<number>(metas.length).fill(0);

 for(let s=0;s<stagesIdx.length;s++){
  const pool=stagesIdx[s];
  const nextDist=new Map<number,number>();
  for(const [state,prob] of dist){
   const usedMask=state>>>5;
   const lastIdx=(state&31)-1;
   let candidates=pool.filter(idx=>(usedMask&(1<<idx))===0);
   if(!candidates.length){
    const nonRepeat=pool.filter(idx=>idx!==lastIdx);
    candidates=nonRepeat.length?nonRepeat:pool;
   }
   const stepProb=prob/candidates.length;
   for(const idx of candidates){
    expectedCounts[idx]+=stepProb;
    if(s===finalStageIdx)finalChances[idx]+=stepProb;
    const nextMask=usedMask|(1<<idx);
    const nextState=(nextMask<<5)|(idx+1);
    nextDist.set(nextState,(nextDist.get(nextState)??0)+stepProb);
   }
  }
  dist=nextDist;
 }

 const atLeastOnce=new Array<number>(metas.length).fill(0);
 let slowMask=0;
 for(let i=0;i<metas.length;i++){
  if(metas[i].meta.pace==='slow')slowMask|=1<<i;
 }
 let slowStageChance=0;
 for(const [state,prob] of dist){
  const usedMask=state>>>5;
  if((usedMask&slowMask)!==0)slowStageChance+=prob;
  for(let i=0;i<metas.length;i++){
   if((usedMask&(1<<i))!==0)atLeastOnce[i]+=prob;
  }
 }

 let expectedSlowCount=0;
 const encounters:BountyStageEncounterOdd[]=metas.map((entry,i)=>{
  if(entry.meta.pace==='slow')expectedSlowCount+=expectedCounts[i];
  return {
   id:entry.key,
   zh:entry.meta.zh,
   en:entry.meta.en,
   pace:entry.meta.pace,
   chance:Math.round(atLeastOnce[i]*1000)/10,
   expectedCount:Math.round(expectedCounts[i]*100)/100,
   finalChance:Math.round(finalChances[i]*1000)/10,
  };
 }).sort((a,b)=>{
  if(PACE_ORDER[a.pace]!==PACE_ORDER[b.pace])return PACE_ORDER[a.pace]-PACE_ORDER[b.pace];
  if(b.chance!==a.chance)return b.chance-a.chance;
  return b.finalChance-a.finalChance;
 });

 return {
  stageCount:stagesIdx.length,
  slowStageChance:Math.round(slowStageChance*1000)/10,
  expectedSlowCount:Math.round(expectedSlowCount*100)/100,
  encounters,
 };
}
