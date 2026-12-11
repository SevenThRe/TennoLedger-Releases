import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
 BOUNTY_AYA_HUB_ORDER,
 BOUNTY_CHALLENGE_ICON_PATH,
 BOUNTY_CONTRACT_ICON_PATH,
 BOUNTY_FARMING_RECOMMENDATIONS,
 BOUNTY_SYNDICATE_ORDER,
 CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,
 CETUS_SEARCH_AND_RESCUE_JOB_TYPE,
 DEIMOS_BRUTE_FORCE_JOB_TYPE,
 VENUS_HUNTER_KILLER_JOB_TYPE,
 VENUS_NETWORK_COLLAPSE_JOB_TYPE,
 FOCUS_LENS_RANK1_ICON,
 FOCUS_LENS_RANK2_ICON,
 FOCUS_LENS_RANK3_ICON,
 FOCUS_LENS_RANK4_ICON,
 FOCUS_SCHOOL_ICONS,
 bountyMissionLabel,
 bountyRotationProgress,
 bountyTierVisual,
 buildBountyPriceIndex,
 buildBountyRecipeGraph,
 buildCatalogRewardRows,
 buildPendingRecipePhaseMap,
 cleanBountyTitle,
 cleanChallengeDesc,
 collectBountyWarmupSlugs,
 computeBountyStageOdds,
 createBountySubscription,
 decodeBountyShareCode,
 defaultBountyPreferences,
 describeBountySubscription,
 encodeBountyShareCode,
 extractHubFeaturedRewards,
 extractNarmerHighlights,
 filterCatalogRewardRows,
 findActiveBountyMatches,
 findActiveRecommendedJobs,
 findBountyJobRecommendation,
 findMatchingSubscription,
 findRecommendationSubscriptionState,
 formatBountyInlineChipName,
 formatCompactOwnedCount,
 formatPlatinum,
 formatPlatinumNumber,
 groupRewardsByRarity,
 isAyaRecommendedSubscription,
 isCetusAyaRecommendedSubscription,
 isJobChallengeExcluded,
 listSyndicateChallengeGroups,
 listSyndicateJobOptions,
 listSyndicateMissionOptions,
 listSyndicateTierOptions,
 matchesBountySubscription,
 mergeBountySubscriptions,
 missionTypeIconPath,
 normalizeBountyGameRef,
 pickOverviewJobs,
 rarityLabel,
 recommendedAyaJobTypesForSyndicate,
 resolveBountyItemPrice,
 resolveBountyRewardIcon,
 resolveBountyRewardOwnership,
 resolveJobMissionType,
 sortCatalogRewardRows,
 subscriptionCoversTier,
 subscriptionIconVisual,
 syndicateIconPath,
 syndicateLabel,
 tierLabel,
 tierVisualForKey,
 toggleBountyChallengeExclusion,
 toggleBountySubscriptionList,
 upsertBountySubscription,
 type BountyCatalog,
 type BountyJob,
 type BountySubscription,
 type BountySyndicate,
 type CatalogGraphItem,
} from '../src/bountyModel.ts';
import type {MarketRankingRow} from '../src/marketRankingModel.ts';

const catalogPath=path.resolve(import.meta.dirname,'../public/bounty-catalog.json');
const catalog=JSON.parse(fs.readFileSync(catalogPath,'utf-8')) as BountyCatalog;

const sampleJob=(overrides:Partial<BountyJob>={}):BountyJob=>({
 id:'CetusSyndicate:tier2:1000',
 syndicate:'CetusSyndicate',
 jobType:'/Lotus/Types/Gameplay/Eidolon/Jobs/CaptureBountyCapTwo',
 titleZh:'间谍捕手',
 titleEn:'SPY CATCHER',
 tierKey:'tier2',
 tierIndex:2,
 tierLabelZh:'2级赏金',
 tierLabelEn:'Tier 2 Bounty',
 minLevel:10,
 maxLevel:30,
 masteryReq:1,
 standingStages:[580,580,580],
 standingTotal:1740,
 rewardDeck:'/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableARewards',
 rotation:'A',
 isSteelPath:false,
 isNarmer:false,
 isVault:false,
 isEndless:false,
 nodeId:null,
 nodeZh:null,
 nodeEn:null,
 missionType:null,
 challengeId:null,
 challengeZh:null,
 challengeEn:null,
 allyZh:null,
 allyEn:null,
 activation:'2026-11-21T10:00:00.000Z',
 expiry:'2026-11-21T12:30:00.000Z',
 rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableARewards'].rewards,
 ...overrides,
});

test('subscription matching handles specific Cetus Tier 2 silver item, whole rarity, cross-tier, Zariman mission+challenge, and disabled rules',()=>{
 const cetusTier2A=sampleJob();
 const cetusTier2B=sampleJob({
  id:'CetusSyndicate:tier2:2000',
  rewardDeck:'/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableBRewards',
  rotation:'B',
  rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableBRewards'].rewards,
 });

 const silverTarget=createBountySubscription({
  syndicate:'CetusSyndicate',
  tierKey:'tier2',
  rarity:'uncommon',
  itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',
  itemNameZh:'蓄力装填',
  itemNameEn:'Charged Chamber',
 },'2026-11-21T09:00:00.000Z','sub-1');

 const matchedA=matchesBountySubscription(silverTarget,cetusTier2A);
 assert.ok(matchedA);
 assert.equal(matchedA.length,1);
 assert.equal(matchedA[0].zh,'蓄力装填');
 assert.equal(matchesBountySubscription(silverTarget,cetusTier2B),null);

 // Whole rarity match (all silver rewards in Tier 2)
 const wholeSilver=createBountySubscription({
  syndicate:'CetusSyndicate',
  tierKey:'tier2',
  rarity:'uncommon',
 },'2026-11-21T09:00:00.000Z','sub-2');
 assert.equal(matchesBountySubscription(wholeSilver,cetusTier2A)?.length,4);

 // Cross-tier Aya tracking
 const crossTierAya=createBountySubscription({
  syndicate:'CetusSyndicate',
  tierKey:'all',
  rarity:'uncommon',
  itemId:'/Lotus/Types/Items/MiscItems/SchismKey',
 },'2026-11-21T09:00:00.000Z','sub-3');
 assert.equal(matchesBountySubscription(crossTierAya,cetusTier2B)?.[0].zh,'阿耶精华');

 // Zariman missionType + challenge match
 const zarimanJob=sampleJob({
  id:'ZarimanSyndicate:tier1:1000',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier1',
  tierIndex:1,
  rotation:null,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanUseVoidRiftsEasyChallenge',
  rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/ZarimanJobMissionRewards/TierATableRewards'].rewards,
 });
 const zarimanSub=createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKey:'all',
  rarity:'all',
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanUseVoidRiftsEasyChallenge',
 },'2026-11-21T09:00:00.000Z','sub-4');
 assert.deepEqual(matchesBountySubscription(zarimanSub,zarimanJob),[]);
 assert.equal(matchesBountySubscription({...zarimanSub,missionType:'Survival'},zarimanJob),null);

 // Disabled rule never matches
 assert.equal(matchesBountySubscription({...silverTarget,enabled:false},cetusTier2A),null);
});

test('catalog reward explorer merges A/B/C rotations, expands Steel Path Tier 6, and filters by Chinese, English, and Pinyin',()=>{
 const cetusTier2B=sampleJob({
  rewardDeck:'/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableBRewards',
  rotation:'B',
  rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableBRewards'].rewards,
 });
 const activeSyndicates:BountySyndicate[]=[{
  tag:'CetusSyndicate',
  nameZh:'希图斯',
  nameEn:'Ostrons',
  hubZh:'夜灵平野',
  hubEn:'Plains of Eidolon',
  rotatesRewards:true,
  rotation:'B',
  vaultRotation:null,
  activation:'2026-11-21T10:00:00.000Z',
  expiry:'2026-11-21T12:30:00.000Z',
  jobs:[cetusTier2B],
 }];
 const now=Date.parse('2026-11-21T11:00:00.000Z');
 const rows=buildCatalogRewardRows(catalog,activeSyndicates,now);

 // Cetus Tier 2 Charged Chamber is only in Table A -> waiting while Table B is active
 const charged=rows.find(r=>
  r.syndicate==='CetusSyndicate'&&r.tierKey==='tier2'&&r.rarity==='uncommon'&&r.en==='Charged Chamber',
 );
 assert.ok(charged);
 assert.deepEqual(charged.rotations,['A']);
 assert.equal(charged.activeNow,false);

 // Speed Trigger is in Table B -> active right now
 const speedTrigger=rows.find(r=>
  r.syndicate==='CetusSyndicate'&&r.tierKey==='tier2'&&r.rarity==='uncommon'&&r.en==='Speed Trigger',
 );
 assert.ok(speedTrigger);
 assert.deepEqual(speedTrigger.rotations,['B']);
 assert.equal(speedTrigger.activeNow,true);

 // Gara Systems Blueprint appears in A, B, and C
 const garaSys=rows.find(r=>
  r.syndicate==='CetusSyndicate'&&r.tierKey==='tier2'&&r.rarity==='uncommon'&&r.en==='Gara Systems Blueprint',
 );
 assert.ok(garaSys);
 assert.deepEqual(garaSys.rotations,['A','B','C']);
 assert.equal(garaSys.activeNow,true);

 // Steel Path Tier 6 expansion exists for Cetus/Solaris/Entrati
 assert.ok(rows.some(r=>r.syndicate==='CetusSyndicate'&&r.tierKey==='steelPath'));

 // Chinese, English, and Pinyin queries
 assert.ok(filterCatalogRewardRows(rows,{query:'蓄力装填',syndicate:'CetusSyndicate',tierKey:'tier2',rarity:'uncommon',availability:'waiting'}).some(r=>r.en==='Charged Chamber'));
 assert.ok(filterCatalogRewardRows(rows,{query:'xlzt',syndicate:'CetusSyndicate',tierKey:'tier2',rarity:'uncommon',availability:'all'}).some(r=>r.en==='Charged Chamber'));
 assert.ok(filterCatalogRewardRows(rows,{query:'Speed Trigger',syndicate:'CetusSyndicate',tierKey:'tier2',rarity:'uncommon',availability:'active'}).some(r=>r.en==='Speed Trigger'));
});

test('subscription toggle is idempotent and active match + progress helpers handle boundaries',()=>{
 const target={
  syndicate:'CetusSyndicate',
  tierKey:'tier2',
  rarity:'uncommon' as const,
  itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',
  itemNameZh:'蓄力装填',
  itemNameEn:'Charged Chamber',
 };
 const first=toggleBountySubscriptionList([],target,'2026-11-21T09:00:00.000Z');
 assert.equal(first.added,true);
 assert.equal(first.subscriptions.length,1);
 assert.ok(findMatchingSubscription(first.subscriptions,target));

 const second=toggleBountySubscriptionList(first.subscriptions,target,'2026-11-21T09:05:00.000Z');
 assert.equal(second.added,false);
 assert.equal(second.subscriptions.length,0);

 const job=sampleJob();
 const groups=groupRewardsByRarity(job.rewards);
 assert.equal(groups.common.length,4);
 assert.equal(groups.uncommon.length,4);
 assert.equal(groups.rare.length,1);

 const prefs={...defaultBountyPreferences(),subscriptions:first.subscriptions};
 const syndicates:BountySyndicate[]=[{
  tag:'CetusSyndicate',
  nameZh:'希图斯',
  nameEn:'Ostrons',
  hubZh:'夜灵平野',
  hubEn:'Plains of Eidolon',
  rotatesRewards:true,
  rotation:'A',
  vaultRotation:null,
  activation:job.activation,
  expiry:job.expiry,
  jobs:[job],
 }];
 assert.equal(findActiveBountyMatches(syndicates,prefs,Date.parse('2026-11-21T11:00:00.000Z')).length,1);
 assert.equal(findActiveBountyMatches(syndicates,prefs,Date.parse('2026-11-21T12:30:00.000Z')).length,0);

 assert.equal(bountyRotationProgress(job.activation,job.expiry,Date.parse('2026-11-21T09:00:00.000Z')),0);
 assert.equal(bountyRotationProgress(job.activation,job.expiry,Date.parse('2026-11-21T11:15:00.000Z')),50);
 assert.equal(bountyRotationProgress(job.activation,job.expiry,Date.parse('2026-11-21T13:00:00.000Z')),100);
});

test('visual tier badges, syndicate icons, reward artwork resolver, and concise labels work without UI deps',()=>{
 assert.equal(syndicateIconPath('CetusSyndicate'),'/syndicates/CetusSyndicate.png');
 assert.equal(syndicateIconPath('HexSyndicate'),'/syndicates/HexSyndicate.png');
 assert.equal(syndicateIconPath('UnknownSyndicate'),'/reference/ui/world.png');

 assert.deepEqual(bountyTierVisual({tierKey:'tier2',tierIndex:2,isSteelPath:false,isNarmer:false,isVault:false}),{badge:'2',tone:'t2',icon:'/reference/bounties/tier2.png'});
 assert.deepEqual(bountyTierVisual({tierKey:'steelPath',tierIndex:6,isSteelPath:true,isNarmer:false,isVault:false}),{badge:'SP',tone:'sp',icon:'/reference/bounties/steel-path.png'});
 assert.deepEqual(bountyTierVisual({tierKey:'narmer',tierIndex:7,isSteelPath:false,isNarmer:true,isVault:false}),{badge:'N',tone:'narmer',icon:'/reference/bounties/narmer.png',fullColor:true});
 assert.deepEqual(bountyTierVisual({tierKey:'vault2',tierIndex:2,isSteelPath:false,isNarmer:false,isVault:true}),{badge:'V2',tone:'vault',icon:'/reference/bounties/vault2.png'});
 assert.deepEqual(bountyTierVisual({tierKey:'lich',tierIndex:7,isSteelPath:false,isNarmer:false,isVault:false}),{badge:'C',tone:'lich',icon:'/reference/bounties/coda.png'});

 const iconMap={
  '/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod':'/reference/mod-cards/abc.webp',
  '/Lotus/Types/Items/MiscItems/Nistlepod':'/reference/artwork/xyz.png',
 };
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',en:'Charged Chamber',category:'mod'},iconMap),{src:'/reference/mod-cards/abc.webp',isModCard:true});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/MiscItems/Nistlepod',en:'Nistlepod',category:'item'},iconMap),{src:'/reference/artwork/xyz.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/MiscItems/SchismKey',en:'Aya',category:'aya'},iconMap),{src:'/reference/ui/aya.webp',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'@endo:600',en:'600 Endo',category:'endo'},iconMap),{src:'/reference/ui/endo.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'@credits:4500',en:'4,500 Credits',category:'credits'},iconMap),{src:'/reference/ui/credits.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Game/Projections/T2VoidProjection',en:'Meso D8 Relic',category:'relic'},iconMap),{src:'/reference/ui/fissure-tier-meso.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Upgrades/Focus/AttackLens',en:'Madurai Lens',category:'item'},iconMap),{src:FOCUS_LENS_RANK1_ICON,isModCard:false,overlaySrc:FOCUS_SCHOOL_ICONS.Attack});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Upgrades/Focus/PowerLensGreater',en:'Greater Zenurik Lens',category:'item'},iconMap),{src:FOCUS_LENS_RANK2_ICON,isModCard:false,overlaySrc:FOCUS_SCHOOL_ICONS.Power});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB',en:'Ayatan Amber Star',category:'item'},iconMap),{src:'/reference/artwork/93070015ad3656b38634e1ca.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/Deimos/InfestedWyrmBlood',en:'Fass Residue',category:'item'},iconMap),{src:'/reference/artwork/db7cddfac57f70d3e040882d.png',isModCard:false});

 assert.equal(rarityLabel('uncommon',false),'银奖励');
 assert.equal(rarityLabel('uncommon',true),'Silver');
 assert.equal(syndicateLabel('CetusSyndicate',catalog,false),'夜灵平野');
 assert.equal(syndicateLabel('all',catalog,false),'全部平原');
 assert.equal(tierLabel('tier2',false),'2级');
 assert.equal(tierLabel('narmer',false),'合一众');
 assert.equal(tierLabel('lich',false),'终结者');
 assert.equal(cleanBountyTitle('大起大落（合一众）'),'大起大落');
 assert.equal(cleanBountyTitle('Rise and Fall (Narmer)'),'Rise and Fall');

 assert.equal(
  cleanChallengeDesc('|OPEN_COLOR|杀毒赏金任务|CLOSE_COLOR|\r\n从高处击杀 50 名敌人'),
  '从高处击杀 50 名敌人',
 );
 assert.equal(
  cleanChallengeDesc('|OPEN_COLOR||ALLY|的赏金任务|CLOSE_COLOR|\r\n使用战甲技能击杀 10 名敌人'),
  '使用战甲技能击杀 10 名敌人',
 );

 const cetusOverviewSyndicate:BountySyndicate={
  tag:'CetusSyndicate',
  nameZh:'希图斯',
  nameEn:'Ostrons',
  hubZh:'夜灵平野',
  hubEn:'Plains of Eidolon',
  rotatesRewards:true,
  rotation:'B',
  vaultRotation:null,
  activation:'2026-11-21T10:00:00.000Z',
  expiry:'2026-11-21T12:30:00.000Z',
  jobs:[
   sampleJob({
    id:'cetus:t2',
    tierKey:'tier2',
    tierIndex:2,
    rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierBTableBRewards'].rewards,
   }),
   sampleJob({
    id:'cetus:t4',
    tierKey:'tier4',
    tierIndex:4,
    rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierDTableBRewards'].rewards,
   }),
   sampleJob({
    id:'cetus:sp',
    tierKey:'steelPath',
    tierIndex:6,
    isSteelPath:true,
    rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/TierETableBRewards'].rewards,
   }),
   sampleJob({
    id:'cetus:narmer',
    tierKey:'narmer',
    tierIndex:7,
    isNarmer:true,
    rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/EidolonJobMissionRewards/NarmerTableBRewards'].rewards,
   }),
  ],
 };
 const featured=extractHubFeaturedRewards(cetusOverviewSyndicate);
 assert.equal(featured.labelZh,'MOD 轮换');
 assert.ok(featured.items.length>0);
 assert.ok(featured.items.every(i=>i.reward.category==='mod'));

 const narmer=extractNarmerHighlights([cetusOverviewSyndicate]);
 assert.ok(narmer);
 assert.equal(narmer.items[0].reward.category,'blueprint');
 assert.equal(pickOverviewJobs(cetusOverviewSyndicate).map(j=>j.tierKey).join(','),'steelPath,narmer');

 const solarisBonds:BountySyndicate={
  tag:'SolarisSyndicate',
  nameZh:'索拉里斯联盟',
  nameEn:'Solaris United',
  hubZh:'奥布山谷',
  hubEn:'Orb Vallis',
  rotatesRewards:true,
  rotation:'B',
  vaultRotation:null,
  activation:'2026-11-21T10:00:00.000Z',
  expiry:'2026-11-21T12:30:00.000Z',
  jobs:[
   sampleJob({
    id:'sol:t1',
    syndicate:'SolarisSyndicate',
    tierKey:'tier1',
    tierIndex:1,
    rewards:catalog.decks['/Lotus/Types/Game/MissionDecks/VenusJobMissionRewards/VenusTierATableBRewards'].rewards,
   }),
  ],
 };
 assert.ok(extractHubFeaturedRewards(solarisBonds).items.some(i=>i.reward.zh.includes('债券')));
});

test('platinum price indexing, relic normalization, state resolution, sorting, tradable filter, and warmup deduplication',()=>{
 const wmRow=(overrides:Partial<MarketRankingRow> & {slug:string;enName:string}):MarketRankingRow=>({
  slug:overrides.slug,
  gameRef:overrides.gameRef,
  i18n:{en:{name:overrides.enName}},
  unitPrice:overrides.unitPrice??null,
  volume:null,
  totalValue:null,
  priceFetchedAt:overrides.priceFetchedAt??null,
  stale:overrides.stale??false,
  sampleCount:overrides.sampleCount??null,
  lastError:overrides.lastError??null,
 });

 const rows:MarketRankingRow[]=[
  wmRow({
   slug:'augur_secrets',
   gameRef:'/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod',
   enName:'Augur Secrets',
   unitPrice:18,
   priceFetchedAt:'2026-11-22T06:00:00Z',
   sampleCount:5,
   stale:false,
  }),
  wmRow({
   slug:'ayatan_amber_star',
   gameRef:'/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB',
   enName:'Ayatan Amber Star',
   unitPrice:2.5,
   priceFetchedAt:'2026-11-22T05:00:00Z',
   stale:true,
  }),
  wmRow({
   slug:'meso_d8_intact',
   gameRef:'/Lotus/Types/Game/Projections/T2VoidProjectionVorunaPrimeC',
   enName:'Meso D8 Relic',
   unitPrice:null,
   priceFetchedAt:'2026-11-22T06:00:00Z',
   stale:false,
  }),
  wmRow({
   slug:'charged_chamber',
   gameRef:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',
   enName:'Charged Chamber',
   unitPrice:null,
   priceFetchedAt:null,
   stale:true,
  }),
  wmRow({
   slug:'gladiator_vice',
   gameRef:'/Lotus/Upgrades/Mods/Sets/Gladiator/MeleeGladiatorViceMod',
   enName:'Gladiator Vice',
   unitPrice:null,
   lastError:'timeout',
   stale:true,
  }),
  wmRow({
   slug:'madurai_lens',
   gameRef:'/Lotus/Upgrades/Focus/AttackLens',
   enName:'Madurai Lens',
   unitPrice:6,
   priceFetchedAt:'2026-11-22T06:00:00Z',
   stale:false,
  }),
 ];

 const index=buildBountyPriceIndex(rows);

 assert.equal(normalizeBountyGameRef('/Lotus/Types/Game/Projections/T2VoidProjectionVorunaPrimeCBronze'),'/Lotus/Types/Game/Projections/T2VoidProjectionVorunaPrimeC');
 assert.equal(normalizeBountyGameRef('/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod'),'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod');

 // Exact priced match
 const augur=resolveBountyItemPrice({itemId:'/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod',en:'Augur Secrets',quantity:1},index);
 assert.equal(augur.slug,'augur_secrets');
 assert.equal(augur.state,'priced');
 assert.equal(augur.unitPrice,18);
 assert.equal(augur.totalPrice,18);
 assert.equal(augur.sampleCount,5);
 assert.equal(augur.stale,false);

 // Quantity multiplier + En name fallback on gameRef miss
 const stars=resolveBountyItemPrice({itemId:'/Lotus/Custom/AmberStarAlias',en:'Ayatan Amber Star',quantity:2},index);
 assert.equal(stars.slug,'ayatan_amber_star');
 assert.equal(stars.state,'priced');
 assert.equal(stars.unitPrice,2.5);
 assert.equal(stars.totalPrice,5);
 assert.equal(stars.stale,true);

 // Relic Bronze suffix normalization + no-orders distinction
 const relic=resolveBountyItemPrice({itemId:'/Lotus/Types/Game/Projections/T2VoidProjectionVorunaPrimeCBronze',en:'Meso D8 Intact',quantity:1},index);
 assert.equal(relic.slug,'meso_d8_intact');
 assert.equal(relic.state,'no-orders');
 assert.equal(relic.unitPrice,null);

 // Pending & Error states
 assert.equal(resolveBountyItemPrice({itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',en:'Charged Chamber',quantity:1},index).state,'pending');
 assert.equal(resolveBountyItemPrice({itemId:'/Lotus/Upgrades/Mods/Sets/Gladiator/MeleeGladiatorViceMod',en:'Gladiator Vice',quantity:1},index).state,'error');

 // Untradable exclusions
 assert.equal(resolveBountyItemPrice({itemId:'/Lotus/Types/Items/MiscItems/SchismKey',en:'Aya',quantity:1},index).state,'untradable');
 assert.equal(resolveBountyItemPrice({itemId:'@endo:600',en:'600 Endo',quantity:1},index).state,'untradable');
 assert.equal(resolveBountyItemPrice({itemId:'@credits:4500',en:'4,500 Credits',quantity:1},index).state,'untradable');

 // Platinum formatting
 assert.equal(formatPlatinumNumber(18), '18');
 assert.equal(formatPlatinum(18), '18p');
 assert.equal(formatPlatinum(2.5), '2.5p');
 assert.equal(formatPlatinum(2.01), '2p');

 const makeExplorerRow=(key:string,itemId:string,en:string,activeNow:boolean,quantity=1)=>({
  key,
  syndicate:'CetusSyndicate',
  syndicateZh:'希图斯',
  syndicateEn:'Ostrons',
  hubZh:'夜灵平野',
  hubEn:'Plains of Eidolon',
  tierKey:'tier5',
  tierIndex:5,
  tierLabelZh:'5级',
  tierLabelEn:'Tier 5',
  minLevel:40,
  maxLevel:60,
  rarity:'rare' as const,
  itemId,
  zh:en,
  en,
  quantity,
  category:'mod',
  chance:10,
  finalChance:25,
  rotations:['A' as const],
  rotatesRewards:true,
  activeNow,
  activeJobIds:activeNow?['job-1']:[],
 });

 const sampleRows=[
  makeExplorerRow('r-aya','/Lotus/Types/Items/MiscItems/SchismKey','Aya',true),
  makeExplorerRow('r-pending','/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod','Charged Chamber',false),
  makeExplorerRow('r-lens','/Lotus/Upgrades/Focus/AttackLens','Madurai Lens',true),
  makeExplorerRow('r-augur','/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod','Augur Secrets',false),
  makeExplorerRow('r-noorders','/Lotus/Types/Game/Projections/T2VoidProjectionVorunaPrimeCBronze','Meso D8 Intact',true),
  makeExplorerRow('r-endo','@endo:600','600 Endo',true),
 ];

 // tradableOnly filter drops Aya and Endo while keeping priced + unpriced tradables
 const tradableFiltered=filterCatalogRewardRows(sampleRows,{
  query:'',
  syndicate:'all',
  tierKey:'all',
  rarity:'all',
  availability:'all',
  tradableOnly:true,
 },index);
 assert.deepEqual(tradableFiltered.map(r=>r.key),['r-pending','r-lens','r-augur','r-noorders']);

 // Descending platinum sort: priced desc -> unpriced tradable (active first) -> untradable last
 const sortedDesc=sortCatalogRewardRows(sampleRows,'platinum-desc',index);
 assert.deepEqual(sortedDesc.map(r=>r.key),['r-augur','r-lens','r-noorders','r-pending','r-aya','r-endo']);

 // Ascending platinum sort: lowest priced first, STILL keeps untradables strictly last
 const sortedAsc=sortCatalogRewardRows(sampleRows,'platinum-asc',index);
 assert.deepEqual(sortedAsc.map(r=>r.key),['r-lens','r-augur','r-noorders','r-pending','r-aya','r-endo']);

 // Warmup collection skips fresh rows (augur_secrets, meso_d8_intact, madurai_lens) and untradables, preserves priority & deduplicates
 const warmupSlugs=collectBountyWarmupSlugs([
  {itemId:'/Lotus/Types/Items/MiscItems/SchismKey',en:'Aya'},
  {itemId:'/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod',en:'Augur Secrets'}, // fresh -> skip
  {itemId:'/Lotus/Custom/AmberStarAlias',en:'Ayatan Amber Star'}, // stale -> include
  {itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',en:'Charged Chamber'}, // unfetched -> include
  {itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',en:'Charged Chamber'}, // duplicate -> skip
  {itemId:'/Lotus/Upgrades/Mods/Sets/Gladiator/MeleeGladiatorViceMod',en:'Gladiator Vice'}, // error/stale -> include if under limit
 ],index,2);
 assert.deepEqual(warmupSlugs,['ayatan_amber_star','charged_chamber']);
});

test('real bounty catalog matches expected tradable subset in wm-prices snapshot without matching untradables',()=>{
 const wmPath=path.resolve(import.meta.dirname,'../public/wm-prices.json');
 const wmData=JSON.parse(fs.readFileSync(wmPath,'utf-8')) as {rows:MarketRankingRow[]};
 const index=buildBountyPriceIndex(wmData.rows);
 const allRows=buildCatalogRewardRows(catalog,[],Date.now());
 const uniqueItems=new Map<string,{itemId:string;en:string;quantity:number}>();
 for(const row of allRows){
  if(!uniqueItems.has(row.itemId)){
   uniqueItems.set(row.itemId,{itemId:row.itemId,en:row.en,quantity:row.quantity});
  }
 }
 let tradableCount=0;
 for(const item of uniqueItems.values()){
  if(resolveBountyItemPrice(item,index).state!=='untradable')tradableCount++;
 }
 assert.ok(tradableCount>=150,`Expected at least 150 tradable bounty items, got ${tradableCount}`);
 assert.equal(resolveBountyItemPrice({itemId:'/Lotus/Types/Items/MiscItems/SchismKey',en:'Aya',quantity:1},index).state,'untradable');
 assert.equal(resolveBountyItemPrice({itemId:'@endo:600',en:'600 Endo',quantity:1},index).state,'untradable');
 assert.equal(resolveBountyItemPrice({itemId:'@credits:4500',en:'4,500 Credits',quantity:1},index).state,'untradable');

 // Isolation Vault Damaged Necramech Weapon parts map strictly to damaged_necramech_weapon_* (never voidrig_set / built mech) and keep distinct compact labels
 const stockPrice=resolveBountyItemPrice({
  itemId:'/Lotus/Types/Gameplay/InfestedMicroplanet/Resources/Mechs/DamagedMechWeaponStockItem',
  en:'Damaged Necramech Weapon Stock',
  quantity:1,
 },index);
 assert.equal(stockPrice.slug,'damaged_necramech_weapon_stock');
 assert.equal(
  formatBountyInlineChipName({zh:'损坏的殁世机甲武器 枪托',en:'Damaged Necramech Weapon Stock',quantity:1},false),
  '机甲武器·枪托',
 );
 assert.equal(
  formatBountyInlineChipName({zh:'损坏的殁世机甲 外壳',en:'Damaged Necramech Casing',quantity:1},false),
  '损坏机甲·外壳',
 );
});

test('all Warframe bounty tier, mission, challenge, and syndicate textures exist on disk with valid image headers',()=>{
 const publicDir=path.resolve(import.meta.dirname,'../public');
 const readDimensions=(publicPath:string):{width:number;height:number;size:number}=>{
  assert.ok(publicPath.startsWith('/'),`Expected leading slash on ${publicPath}`);
  assert.ok(!publicPath.endsWith('warning.png')&&!publicPath.endsWith('expert.png')&&!publicPath.endsWith('crown.png'),`Legacy fallback icon should not be used: ${publicPath}`);
  const full=path.join(publicDir,publicPath.slice(1));
  assert.ok(fs.existsSync(full),`Missing public texture: ${publicPath}`);
  const buf=fs.readFileSync(full);
  assert.ok(buf.byteLength>0,`Empty texture file: ${publicPath}`);
  const isPng=buf.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  const isWebp=buf.subarray(0,4).toString('ascii')==='RIFF'&&buf.subarray(8,12).toString('ascii')==='WEBP';
  assert.ok(isPng||isWebp,`Invalid PNG/WebP header for ${publicPath}`);
  if(isPng){
   const width=buf.readUInt32BE(16);
   const height=buf.readUInt32BE(20);
   assert.ok(width>0&&width<=512&&height>0&&height<=512,`Unexpected dimensions ${width}x${height} for ${publicPath}`);
   return {width,height,size:buf.byteLength};
  }
  return {width:1,height:1,size:buf.byteLength};
 };

 readDimensions(BOUNTY_CONTRACT_ICON_PATH);
 readDimensions(BOUNTY_CHALLENGE_ICON_PATH);
 readDimensions(FOCUS_LENS_RANK1_ICON);
 readDimensions(FOCUS_LENS_RANK2_ICON);
 readDimensions(FOCUS_LENS_RANK3_ICON);
 readDimensions(FOCUS_LENS_RANK4_ICON);
 for(const schoolIcon of Object.values(FOCUS_SCHOOL_ICONS)){
  readDimensions(schoolIcon);
 }
 readDimensions('/reference/artwork/93070015ad3656b38634e1ca.png');
 readDimensions('/reference/artwork/fc04a4d23fdf2b59f1515da8.png');
 readDimensions('/reference/artwork/db7cddfac57f70d3e040882d.png');
 readDimensions('/reference/ui/build.png');
 readDimensions('/reference/ui/wrench.png');
 readDimensions('/reference/ui/mastered_laurel.png');

 for(const syn of BOUNTY_SYNDICATE_ORDER){
  const synIcon=syndicateIconPath(syn);
  const expectedIcon=syn.startsWith('TauFornax')?'/syndicates/TauFornaxSyndicate.png':`/syndicates/${syn}.png`;
  assert.equal(synIcon,expectedIcon);
  if(syn.startsWith('TauFornax')&&!fs.existsSync(path.join(publicDir,synIcon.slice(1))))continue;
  readDimensions(synIcon);
 }
 for(const art of [
  '/reference/artwork/40cfc96a370ac38d900b9b27.png',
  '/reference/artwork/9a1ce1111a05370c306124a1.png',
  '/reference/artwork/8a4c4c0494c9ad57001a9a64.png',
 ]){
  if(fs.existsSync(path.join(publicDir,art.slice(1))))readDimensions(art);
 }

 const tierKeys=[
  'all','tier1','tier2','tier3','tier4','tier5','tier6',
  'steelPath','plagueStarSp','narmer','vault1','vault2','vault3',
  'ghoul1','ghoul2','plagueStar','lich',
 ];
 for(const tk of tierKeys){
  const vis=tierVisualForKey(tk);
  assert.ok(vis.icon.startsWith('/reference/bounties/'),`Expected /reference/bounties/ icon for ${tk}, got ${vis.icon}`);
  readDimensions(vis.icon);
 }

 const missionChecks:Array<[string,string|undefined,string]>=[
  ['Extermination','ZarimanSyndicate','/reference/bounties/mission-extermination.png'],
  ['Defense','HexSyndicate','/reference/bounties/mission-defense.png'],
  ['Mirror Defense','EntratiLabSyndicate','/reference/bounties/mission-mirror-defense.png'],
  ['Mobile Defense','ZarimanSyndicate','/reference/bounties/mission-mobile-defense.png'],
  ['Survival','EntratiLabSyndicate','/reference/bounties/mission-survival.png'],
  ['Survival','HexSyndicate','/reference/bounties/mission-hell-scrub.png'],
  ['Hell-Scrub',undefined,'/reference/bounties/mission-hell-scrub.png'],
  ['Capture','ZarimanSyndicate','/reference/bounties/mission-capture.png'],
  ['Capture','HexSyndicate','/reference/bounties/mission-legacyte-harvest.png'],
  ['Legacyte Harvest',undefined,'/reference/bounties/mission-legacyte-harvest.png'],
  ['Assassination','HexSyndicate','/reference/bounties/mission-assassination.png'],
  ['Alchemy','EntratiLabSyndicate','/reference/bounties/mission-alchemy.png'],
  ['Void Cascade','ZarimanSyndicate','/reference/bounties/mission-void-cascade.png'],
  ['Void Flood','ZarimanSyndicate','/reference/bounties/mission-void-flood.png'],
  ['Void Armageddon','ZarimanSyndicate','/reference/bounties/mission-void-armageddon.png'],
  ['Disruption','EntratiLabSyndicate','/reference/bounties/mission-disruption.png'],
  ['Spy',undefined,'/reference/bounties/mission-spy.png'],
 ];
 for(const [mt,syn,expected] of missionChecks){
  const resolved=missionTypeIconPath(mt,syn);
  assert.equal(resolved,expected);
  readDimensions(resolved!);
 }
 assert.equal(missionTypeIconPath(null),null);
 assert.equal(missionTypeIconPath('Unknown'),null);

 const ruleSub=createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['Extermination'],
 });
 const subVis=subscriptionIconVisual(ruleSub);
 assert.equal(subVis.syndicateIcon,'/syndicates/ZarimanSyndicate.png');
 assert.equal(subVis.overlayIcon,'/reference/bounties/mission-extermination.png');
 readDimensions(subVis.syndicateIcon);
 readDimensions(subVis.overlayIcon);
});

test('multi-tier, multi-mission, challenge exclude/include, SolNode850 Capture, and legacy rules match Rust parity',()=>{
 const zarimanDeck=catalog.decks['/Lotus/Types/Game/MissionDecks/ZarimanJobMissionRewards/TierETableRewards'].rewards;
 const zTier1Exterm=sampleJob({
  id:'z:t1',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier1',
  tierIndex:1,
  rotation:null,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanExterminateFastCompleteChallenge',
  rewards:zarimanDeck,
 });
 const zTier4Melica=sampleJob({
  id:'z:t4:melica',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  rotation:null,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge',
  rewards:zarimanDeck,
 });
 const zTier4OperatorHard=sampleJob({
  id:'z:t4:op',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  rotation:null,
  missionType:'Mobile Defense',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorHardChallenge',
  rewards:zarimanDeck,
 });
 const zTier5Fast=sampleJob({
  id:'z:t5:fast',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier5',
  tierIndex:5,
  rotation:null,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanExterminateFastCompleteChallenge',
  rewards:zarimanDeck,
 });
 const zTier5Flood=sampleJob({
  id:'z:t5:flood',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier5',
  tierIndex:5,
  rotation:null,
  missionType:'Void Flood',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanExterminateFastCompleteChallenge',
  rewards:zarimanDeck,
 });
 const cetusNoChallenge=sampleJob({
  id:'cetus:t4',
  syndicate:'CetusSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  missionType:null,
  challengeId:null,
 });

 const opGroup=listSyndicateChallengeGroups(catalog,'ZarimanSyndicate').find(g=>
  g.challengeIds.includes('/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorEasyChallenge'),
 );
 assert.ok(opGroup);
 assert.ok(opGroup.challengeIds.includes('/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorHardChallenge'));

 const fastGameplaySub=createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['extermination ','Mobile Defense'],
  challengeMode:'exclude',
  challengeIds:[
   '/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge',
   ...opGroup.challengeIds,
  ],
 },'2026-11-21T09:00:00.000Z','sub-fast');

 assert.equal(matchesBountySubscription(fastGameplaySub,zTier1Exterm),null);
 assert.equal(matchesBountySubscription(fastGameplaySub,zTier4Melica),null);
 assert.equal(matchesBountySubscription(fastGameplaySub,zTier4OperatorHard),null);
 assert.deepEqual(matchesBountySubscription(fastGameplaySub,zTier5Fast),[]);
 assert.equal(matchesBountySubscription(fastGameplaySub,zTier5Flood),null);
 assert.equal(subscriptionCoversTier(fastGameplaySub,'ZarimanSyndicate','tier4'),true);
 assert.equal(subscriptionCoversTier(fastGameplaySub,'ZarimanSyndicate','tier2'),false);

 const openWorldExclude={
  ...fastGameplaySub,
  syndicate:'CetusSyndicate',
  missionTypes:undefined,
  missionType:null,
 };
 assert.deepEqual(matchesBountySubscription(openWorldExclude,cetusNoChallenge),[]);

 const whitelistSub=createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['Extermination'],
  challengeMode:'include',
  challengeIds:['/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge'],
 },'2026-11-21T09:00:00.000Z','sub-incl');
 assert.deepEqual(matchesBountySubscription(whitelistSub,zTier4Melica),[]);
 assert.equal(matchesBountySubscription(whitelistSub,zTier5Fast),null);
 assert.equal(matchesBountySubscription({...whitelistSub,syndicate:'CetusSyndicate',missionTypes:undefined,missionType:null},cetusNoChallenge),null);

 const legacySub:BountySubscription={
  id:'legacy-1',
  enabled:true,
  syndicate:'ZarimanSyndicate',
  tierKey:'tier5',
  rarity:'all',
  itemId:null,
  itemNameZh:null,
  itemNameEn:null,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanExterminateFastCompleteChallenge',
  createdAt:'2026-11-21T09:00:00.000Z',
 };
 assert.deepEqual(matchesBountySubscription(legacySub,zTier5Fast),[]);
 assert.equal(matchesBountySubscription(legacySub,zTier4Melica),null);

 const hexLegacyteJob=sampleJob({
  id:'hex:t4:850',
  syndicate:'HexSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  nodeId:'SolNode850',
  missionType:null,
  challengeId:'/Lotus/Types/Challenges/Vania/VaniaSafeCracker',
 });
 assert.equal(resolveJobMissionType(hexLegacyteJob),'Capture');
 const hexCaptureSub=createBountySubscription({
  syndicate:'HexSyndicate',
  tierKey:'tier4',
  missionType:'Capture',
 });
 assert.deepEqual(matchesBountySubscription(hexCaptureSub,hexLegacyteJob),[]);
});

test('syndicate option discovery, challenge variant grouping, 1-click challenge exclusion toggle, upsert, and low-density summaries',()=>{
 assert.deepEqual(listSyndicateMissionOptions('CetusSyndicate'),[]);
 assert.deepEqual(listSyndicateMissionOptions('SolarisSyndicate'),[]);
 assert.deepEqual(listSyndicateMissionOptions('EntratiSyndicate'),[]);
 assert.deepEqual(
  listSyndicateMissionOptions('ZarimanSyndicate'),
  ['Extermination','Mobile Defense','Void Cascade','Void Flood','Void Armageddon'],
 );
 assert.ok(listSyndicateMissionOptions('HexSyndicate').includes('Capture'));
 assert.equal(bountyMissionLabel('Void Cascade',false),'虚空覆涌');

 const cetusTiers=listSyndicateTierOptions(catalog,[],'CetusSyndicate').map(t=>t.tierKey);
 assert.ok(cetusTiers.includes('tier1')&&cetusTiers.includes('tier5')&&cetusTiers.includes('steelPath')&&cetusTiers.includes('narmer'));
 const hexTiers=listSyndicateTierOptions(catalog,[],'HexSyndicate').map(t=>t.tierKey);
 assert.ok(hexTiers.includes('tier6')&&hexTiers.includes('lich'));

 const zarimanGroups=listSyndicateChallengeGroups(catalog,'ZarimanSyndicate');
 const hexGroups=listSyndicateChallengeGroups(catalog,'HexSyndicate');
 assert.equal(zarimanGroups.length,19);
 assert.equal(hexGroups.length,12);
 for(const g of [...zarimanGroups,...hexGroups]){
  assert.doesNotMatch(g.zh,/[（(]/);
  assert.doesNotMatch(g.en,/[（(]/);
  assert.ok(g.challengeIds.length>=1);
 }

 const safeGroup=hexGroups.find(g=>g.challengeIds.includes('/Lotus/Types/Challenges/Vania/VaniaSafeCracker'));
 assert.ok(safeGroup);
 assert.ok(safeGroup.challengeIds.some(id=>id.includes('LichVaniaSafeCracker')));

 const melicaJob=sampleJob({
  id:'z:t5:melica',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier5',
  tierIndex:5,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge',
 });
 const firstToggle=toggleBountyChallengeExclusion([],melicaJob,catalog,'2026-11-21T09:00:00.000Z');
 assert.equal(firstToggle.excluded,true);
 assert.equal(firstToggle.subscriptions.length,1);
 assert.deepEqual(firstToggle.subscriptions[0].tierKeys,['tier4','tier5']);
 assert.equal(isJobChallengeExcluded(firstToggle.subscriptions,melicaJob),true);

 const opJob=sampleJob({
  id:'z:t4:op',
  syndicate:'ZarimanSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  missionType:'Extermination',
  challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorEasyChallenge',
 });
 const secondToggle=toggleBountyChallengeExclusion(firstToggle.subscriptions,opJob,catalog,'2026-11-21T09:01:00.000Z');
 assert.equal(secondToggle.excluded,true);
 assert.equal(secondToggle.subscriptions.length,1);
 assert.equal(
  isJobChallengeExcluded(secondToggle.subscriptions,{
   ...opJob,
   challengeId:'/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorHardChallenge',
  }),
  true,
 );

 const summaryZh=describeBountySubscription(secondToggle.subscriptions[0],catalog,false);
 assert.equal(summaryZh.title,'4级/5级 · 全部玩法');
 assert.equal(summaryZh.subtitle,'扎里曼十零号 · 已排除 2 项挑战');
 assert.match(summaryZh.tooltip,/^排除挑战：/);

 const edited=upsertBountySubscription(secondToggle.subscriptions,{
  id:secondToggle.subscriptions[0].id,
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['Extermination'],
  challengeMode:'exclude',
  challengeIds:secondToggle.subscriptions[0].challengeIds,
 });
 assert.equal(edited.length,1);
 const editedZh=describeBountySubscription(edited[0],catalog,false);
 assert.equal(editedZh.title,'4级/5级 · 歼灭');
 assert.equal(editedZh.subtitle,'扎里曼十零号 · 已排除 2 项挑战');
 const editedEn=describeBountySubscription(edited[0],catalog,true);
 assert.equal(editedEn.title,'T4/T5 · Extermination');
 assert.equal(editedEn.subtitle,'Zariman Ten Zero · 2 excluded');

 const restored=toggleBountyChallengeExclusion(edited,melicaJob,catalog,'2026-11-21T09:02:00.000Z');
 assert.equal(restored.excluded,false);
 assert.equal(isJobChallengeExcluded(restored.subscriptions,melicaJob),false);
 assert.equal(isJobChallengeExcluded(restored.subscriptions,opJob),true);
});

test('offline TLB1 share codes round-trip, extract from chat text, deduplicate on merge, and reject malformed inputs',()=>{
 const r1=createBountySubscription({
  syndicate:'ZarimanSyndicate',
  tierKeys:['tier4','tier5'],
  missionTypes:['Extermination','Void Cascade'],
  challengeMode:'exclude',
  challengeIds:[
   '/Lotus/Types/Challenges/Zariman/ZarimanFindMelicaCacheChallenge',
   '/Lotus/Types/Challenges/Zariman/ZarimanKillAsOperatorEasyChallenge',
  ],
 },'2026-11-21T09:00:00.000Z','orig-1');
 const r2={
  ...createBountySubscription({
   syndicate:'CetusSyndicate',
   tierKey:'tier2',
   rarity:'uncommon',
   itemId:'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod',
   itemNameZh:'蓄力装填',
   itemNameEn:'Charged Chamber',
  },'2026-11-21T09:00:00.000Z','orig-2'),
  enabled:false,
 };

 const code=encodeBountyShareCode([r1,r2]);
 assert.ok(code.startsWith('TLB1:'));
 assert.doesNotMatch(code,/[+/=]/);

 const chatMessage=`氏族扎里曼速刷与夜灵银卡订阅口令：${code} 复制后直接粘贴即可！`;
 const decoded=decodeBountyShareCode(chatMessage,'2026-12-05T10:00:00.000Z');
 assert.ok(decoded);
 assert.equal(decoded.length,2);
 assert.deepEqual(decoded[0].tierKeys,['tier4','tier5']);
 assert.deepEqual(decoded[0].missionTypes,['Extermination','Void Cascade']);
 assert.equal(decoded[0].challengeMode,'exclude');
 assert.equal(decoded[0].challengeIds?.length,2);
 assert.equal(decoded[1].itemId,'/Lotus/Upgrades/Mods/Rifle/SniperReloadDamageMod');
 assert.equal(decoded[1].itemNameZh,'蓄力装填');
 assert.equal(decoded[1].enabled,false);

 const stdBase64='TLB1:'+Buffer.from(JSON.stringify([{s:'HexSyndicate',t:['tier6','lich'],m:['Capture']}]),'utf8').toString('base64');
 const stdDecoded=decodeBountyShareCode(stdBase64);
 assert.ok(stdDecoded);
 assert.equal(stdDecoded.length,1);
 assert.deepEqual(stdDecoded[0].tierKeys,['tier6','lich']);
 assert.equal(stdDecoded[0].missionType,'Capture');

 const merged1=mergeBountySubscriptions([r1],decoded);
 assert.equal(merged1.addedCount,1);
 assert.equal(merged1.skippedCount,1);
 assert.equal(merged1.subscriptions.length,2);
 assert.ok(merged1.subscriptions.some(s=>s.id==='orig-1'));

 const merged2=mergeBountySubscriptions(merged1.subscriptions,decoded);
 assert.equal(merged2.addedCount,0);
 assert.equal(merged2.skippedCount,2);

 assert.equal(decodeBountyShareCode('hello world'),null);
 assert.equal(decodeBountyShareCode('TLB1:!!!invalid!!!'),null);
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from('{"not":"array"}').toString('base64url')),null);
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify([{s:'FakeSyndicate'}])).toString('base64url')),null);
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify([{s:'CetusSyndicate',t:['tier99']}])).toString('base64url')),null);
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify([{s:'CetusSyndicate',i:'bad\u0000id'}])).toString('base64url')),null);
 const over100=Array.from({length:101},()=>({s:'CetusSyndicate'}));
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify(over100)).toString('base64url')),null);
});

test('Cetus, Deimos, and Solaris Aya farming recommendations, open-world jobTypes matching, icons, summaries, and TLB1 job compression',()=>{
 assert.equal(BOUNTY_FARMING_RECOMMENDATIONS.length,5);
 assert.deepEqual(BOUNTY_AYA_HUB_ORDER.map(h=>h.syndicate),['CetusSyndicate','EntratiSyndicate','SolarisSyndicate']);
 const rescueRec=BOUNTY_FARMING_RECOMMENDATIONS[0];
 const cacheRec=BOUNTY_FARMING_RECOMMENDATIONS[1];
 const deimosBruteRec=BOUNTY_FARMING_RECOMMENDATIONS[2];
 const venusCollapseRec=BOUNTY_FARMING_RECOMMENDATIONS[3];
 const venusHunterRec=BOUNTY_FARMING_RECOMMENDATIONS[4];

 assert.deepEqual(recommendedAyaJobTypesForSyndicate('CetusSyndicate'),[
  CETUS_SEARCH_AND_RESCUE_JOB_TYPE,
  CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,
 ]);
 assert.deepEqual(recommendedAyaJobTypesForSyndicate('EntratiSyndicate'),[
  DEIMOS_BRUTE_FORCE_JOB_TYPE,
 ]);
 assert.deepEqual(recommendedAyaJobTypesForSyndicate('SolarisSyndicate'),[
  VENUS_NETWORK_COLLAPSE_JOB_TYPE,
  VENUS_HUNTER_KILLER_JOB_TYPE,
 ]);
 assert.deepEqual(recommendedAyaJobTypesForSyndicate('ZarimanSyndicate'),[]);

 // Catalog job discovery puts recommended Aya tasks first for Cetus, Entrati, and Solaris and returns empty for modern hubs
 const cetusJobs=listSyndicateJobOptions(catalog,'CetusSyndicate');
 assert.ok(cetusJobs.length>=15);
 assert.equal(cetusJobs[0].jobType,CETUS_SEARCH_AND_RESCUE_JOB_TYPE);
 assert.ok(cetusJobs[0].recommendation);
 assert.equal(cetusJobs[1].jobType,CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE);
 assert.ok(cetusJobs[1].recommendation);
 const deimosJobs=listSyndicateJobOptions(catalog,'EntratiSyndicate');
 assert.ok(deimosJobs.length>=5);
 assert.equal(deimosJobs[0].jobType,DEIMOS_BRUTE_FORCE_JOB_TYPE);
 assert.ok(deimosJobs[0].recommendation);
 const solarisJobs=listSyndicateJobOptions(catalog,'SolarisSyndicate');
 assert.ok(solarisJobs.length>=15);
 assert.equal(solarisJobs[0].jobType,VENUS_NETWORK_COLLAPSE_JOB_TYPE);
 assert.ok(solarisJobs[0].recommendation);
 assert.equal(solarisJobs[1].jobType,VENUS_HUNTER_KILLER_JOB_TYPE);
 assert.ok(solarisJobs[1].recommendation);
 assert.deepEqual(listSyndicateJobOptions(catalog,'ZarimanSyndicate'),[]);

 // Recommendation matching applies strictly to tier5 & steelPath with those jobTypes
 const cetusTier5Rescue=sampleJob({
  id:'cetus:t5:rescue',
  tierKey:'tier5',
  tierIndex:5,
  jobType:CETUS_SEARCH_AND_RESCUE_JOB_TYPE,
  titleZh:'搜索并救援',
  titleEn:'SEARCH AND RESCUE',
 });
 const cetusSpCache=sampleJob({
  id:'cetus:sp:cache',
  tierKey:'steelPath',
  tierIndex:6,
  isSteelPath:true,
  jobType:CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,
  titleZh:'找出遗失的器物',
  titleEn:'FIND THE HIDDEN ARTIFACT',
 });
 const cetusTier4Cache=sampleJob({
  id:'cetus:t4:cache',
  tierKey:'tier4',
  tierIndex:4,
  jobType:CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,
 });
 const cetusTier5Other=sampleJob({
  id:'cetus:t5:assassinate',
  tierKey:'tier5',
  tierIndex:5,
  jobType:'/Lotus/Types/Gameplay/Eidolon/Jobs/AssassinateBountyAss',
 });
 const deimosTier5Brute=sampleJob({
  id:'entrati:t5:brute',
  syndicate:'EntratiSyndicate',
  tierKey:'tier5',
  tierIndex:5,
  jobType:DEIMOS_BRUTE_FORCE_JOB_TYPE,
  titleZh:'蛮暴之力',
  titleEn:'BRUTE FORCE',
 });
 const venusTier5Collapse=sampleJob({
  id:'solaris:t5:collapse',
  syndicate:'SolarisSyndicate',
  tierKey:'tier5',
  tierIndex:5,
  jobType:VENUS_NETWORK_COLLAPSE_JOB_TYPE,
  titleZh:'网络崩溃',
  titleEn:'NETWORK COLLAPSE',
 });
 const venusSpHunter=sampleJob({
  id:'solaris:sp:hunter',
  syndicate:'SolarisSyndicate',
  tierKey:'steelPath',
  tierIndex:6,
  isSteelPath:true,
  jobType:VENUS_HUNTER_KILLER_JOB_TYPE,
  titleZh:'猎人杀手',
  titleEn:'HUNTER-KILLER',
 });
 const venusTier4Collapse=sampleJob({
  id:'solaris:t4:collapse',
  syndicate:'SolarisSyndicate',
  tierKey:'tier4',
  tierIndex:4,
  jobType:VENUS_NETWORK_COLLAPSE_JOB_TYPE,
 });

 assert.equal(findBountyJobRecommendation(cetusTier5Rescue)?.id,rescueRec.id);
 assert.equal(findBountyJobRecommendation(cetusSpCache)?.id,cacheRec.id);
 assert.equal(findBountyJobRecommendation(cetusTier4Cache),null);
 assert.equal(findBountyJobRecommendation(cetusTier5Other),null);
 assert.equal(findBountyJobRecommendation(deimosTier5Brute)?.id,deimosBruteRec.id);
 assert.equal(findBountyJobRecommendation(venusTier5Collapse)?.id,venusCollapseRec.id);
 assert.equal(findBountyJobRecommendation(venusSpHunter)?.id,venusHunterRec.id);
 assert.equal(findBountyJobRecommendation(venusTier4Collapse),null);

 // Active job matching and subscription coverage (exact vs combined rule)
 const rescueSub=createBountySubscription(rescueRec.target,'2026-11-21T09:00:00.000Z','sub-rescue');
 assert.deepEqual(matchesBountySubscription(rescueSub,cetusTier5Rescue),[]);
 assert.equal(matchesBountySubscription(rescueSub,cetusTier5Other),null);
 assert.equal(matchesBountySubscription(rescueSub,cetusTier4Cache),null);
 assert.equal(matchesBountySubscription(rescueSub,cetusSpCache),null);

 assert.equal(isAyaRecommendedSubscription(rescueSub),true);
 assert.equal(isCetusAyaRecommendedSubscription(rescueSub),true);
 assert.equal(subscriptionIconVisual(rescueSub).overlayIcon,'/reference/ui/aya.webp');
 assert.equal(subscriptionIconVisual(rescueSub).fullColor,true);

 const deimosBruteSub=createBountySubscription(deimosBruteRec.target,'2026-11-21T09:00:00.000Z','sub-deimos-brute');
 assert.deepEqual(matchesBountySubscription(deimosBruteSub,deimosTier5Brute),[]);
 assert.equal(isAyaRecommendedSubscription(deimosBruteSub),true);
 assert.equal(isCetusAyaRecommendedSubscription(deimosBruteSub),false);
 assert.equal(subscriptionIconVisual(deimosBruteSub).overlayIcon,'/reference/ui/aya.webp');
 const deimosBruteZh=describeBountySubscription(deimosBruteSub,catalog,false);
 assert.equal(deimosBruteZh.title,'5级/钢铁之路 · 蛮暴之力');
 assert.equal(deimosBruteZh.subtitle,'魔胎之境 · 阿耶速刷');
 const deimosBruteEn=describeBountySubscription(deimosBruteSub,catalog,true);
 assert.equal(deimosBruteEn.title,'T5/Steel Path · Brute Force');
 assert.equal(deimosBruteEn.subtitle,'Cambion Drift · Aya Fast Farm');

 const venusCollapseSub=createBountySubscription(venusCollapseRec.target,'2026-11-21T09:00:00.000Z','sub-venus-collapse');
 assert.deepEqual(matchesBountySubscription(venusCollapseSub,venusTier5Collapse),[]);
 assert.equal(matchesBountySubscription(venusCollapseSub,venusSpHunter),null);
 assert.equal(isAyaRecommendedSubscription(venusCollapseSub),true);
 assert.equal(isCetusAyaRecommendedSubscription(venusCollapseSub),false);
 assert.equal(subscriptionIconVisual(venusCollapseSub).overlayIcon,'/reference/ui/aya.webp');
 assert.equal(subscriptionIconVisual(venusCollapseSub).fullColor,true);
 const venusCollapseZh=describeBountySubscription(venusCollapseSub,catalog,false);
 assert.equal(venusCollapseZh.title,'5级/钢铁之路 · 网络崩溃');
 assert.equal(venusCollapseZh.subtitle,'奥布山谷 · 阿耶速刷');
 const venusCollapseEn=describeBountySubscription(venusCollapseSub,catalog,true);
 assert.equal(venusCollapseEn.title,'T5/Steel Path · Network Collapse');
 assert.equal(venusCollapseEn.subtitle,'Orb Vallis · Aya Fast Farm');

 const rescueZh=describeBountySubscription(rescueSub,catalog,false);
 assert.equal(rescueZh.title,'5级/钢铁之路 · 搜索并救援');
 assert.equal(rescueZh.subtitle,'夜灵平野 · 阿耶速刷');
 const rescueEn=describeBountySubscription(rescueSub,catalog,true);
 assert.equal(rescueEn.title,'T5/Steel Path · Search and Rescue');
 assert.equal(rescueEn.subtitle,'Plains of Eidolon · Aya Fast Farm');

 const exactState=findRecommendationSubscriptionState([rescueSub],rescueRec);
 assert.equal(exactState.exact?.id,'sub-rescue');
 assert.equal(exactState.coveredBy?.id,'sub-rescue');
 assert.equal(findRecommendationSubscriptionState([rescueSub],cacheRec).coveredBy,undefined);

 const combinedSub=createBountySubscription({
  syndicate:'CetusSyndicate',
  tierKeys:['tier5','steelPath'],
  jobTypes:[CETUS_SEARCH_AND_RESCUE_JOB_TYPE,CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE],
 },'2026-11-21T09:00:00.000Z','sub-pair');
 const coveredState=findRecommendationSubscriptionState([combinedSub],cacheRec);
 assert.equal(coveredState.exact,undefined);
 assert.equal(coveredState.coveredBy?.id,'sub-pair');
 assert.deepEqual(matchesBountySubscription(combinedSub,cetusSpCache),[]);

 const activeSyndicates:BountySyndicate[]=[
  {
   tag:'CetusSyndicate',
   nameZh:'希图斯',
   nameEn:'Ostrons',
   hubZh:'夜灵平野',
   hubEn:'Plains of Eidolon',
   rotatesRewards:true,
   rotation:'A',
   vaultRotation:null,
   activation:'2026-11-21T10:00:00.000Z',
   expiry:'2026-11-21T12:30:00.000Z',
   jobs:[cetusTier4Cache,cetusTier5Rescue,cetusSpCache,cetusTier5Other],
  },
  {
   tag:'EntratiSyndicate',
   nameZh:'英择谛',
   nameEn:'Entrati',
   hubZh:'魔胎之境',
   hubEn:'Cambion Drift',
   rotatesRewards:true,
   rotation:'A',
   vaultRotation:'A',
   activation:'2026-11-21T10:00:00.000Z',
   expiry:'2026-11-21T12:30:00.000Z',
   jobs:[deimosTier5Brute],
  },
  {
   tag:'SolarisSyndicate',
   nameZh:'索拉里斯联盟',
   nameEn:'Solaris United',
   hubZh:'奥布山谷',
   hubEn:'Orb Vallis',
   rotatesRewards:true,
   rotation:'B',
   vaultRotation:null,
   activation:'2026-11-21T10:00:00.000Z',
   expiry:'2026-11-21T12:30:00.000Z',
   jobs:[venusTier4Collapse,venusTier5Collapse,venusSpHunter],
  },
 ];
 const activeNow=Date.parse('2026-11-21T11:00:00.000Z');
 assert.deepEqual(findActiveRecommendedJobs(activeSyndicates,rescueRec,activeNow).map(j=>j.id),['cetus:t5:rescue']);
 assert.deepEqual(findActiveRecommendedJobs(activeSyndicates,cacheRec,activeNow).map(j=>j.id),['cetus:sp:cache']);
 assert.deepEqual(findActiveRecommendedJobs(activeSyndicates,deimosBruteRec,activeNow).map(j=>j.id),['entrati:t5:brute']);
 assert.deepEqual(findActiveRecommendedJobs(activeSyndicates,venusCollapseRec,activeNow).map(j=>j.id),['solaris:t5:collapse']);
 assert.deepEqual(findActiveRecommendedJobs(activeSyndicates,venusHunterRec,activeNow).map(j=>j.id),['solaris:sp:hunter']);

 // Share code round-trip preserves jobTypes and rejects invalid j entries
 const shareCode=encodeBountyShareCode([combinedSub]);
 const decoded=decodeBountyShareCode(shareCode,'2026-12-05T10:00:00.000Z');
 assert.ok(decoded);
 assert.equal(decoded.length,1);
 assert.deepEqual(decoded[0].jobTypes,[CETUS_SEARCH_AND_RESCUE_JOB_TYPE,CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE]);
 assert.deepEqual(decoded[0].tierKeys,['tier5','steelPath']);

 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify([{s:'CetusSyndicate',j:['   ']}])).toString('base64url')),null);
 assert.equal(decodeBountyShareCode('TLB1:'+Buffer.from(JSON.stringify([{s:'CetusSyndicate',j:'not-array'}])).toString('base64url')),null);
});

test('real catalog recipe graph and bounty ownership/crafted resolution distinguish missing, blueprint-only, crafting, crafted, and mastered',()=>{
 const itemCatalogPath=path.resolve(import.meta.dirname,'../public/catalog.json');
 const itemCatalog=JSON.parse(fs.readFileSync(itemCatalogPath,'utf-8')) as {items:CatalogGraphItem[]};
 const graph=buildBountyRecipeGraph(itemCatalog.items);

 // 2-hop Warframe component blueprint -> component -> Warframe
 const xakuSysId='/Lotus/Types/Recipes/WarframeRecipes/BrokenFrameSystemsBlueprint';
 const xakuSysCompId='/Lotus/Types/Recipes/WarframeRecipes/BrokenFrameSystemsComponent';
 const xakuId='/Lotus/Powersuits/BrokenFrame/BrokenFrame';
 assert.equal(graph.directCraftTarget.get(xakuSysId)?.id,xakuSysCompId);
 assert.ok((graph.parentEquipments.get(xakuSysId)??[]).some(p=>p.id===xakuId));

 // 1-hop main blueprint -> Warframe / Weapon
 const gyreBpId='/Lotus/Types/Recipes/WarframeRecipes/GyreBlueprint';
 const gyreId='/Lotus/Powersuits/Gyre/Gyre';
 assert.equal(graph.directCraftTarget.get(gyreBpId)?.id,gyreId);
 assert.ok((graph.parentEquipments.get(gyreBpId)??[]).some(p=>p.id===gyreId));

 // Generic resources like Orokin Cell must NOT attach equipment parents
 assert.equal(graph.parentEquipments.get('/Lotus/Types/Items/MiscItems/OrokinCell'),undefined);

 // Unknown when snapshot absent
 assert.equal(resolveBountyRewardOwnership({itemId:xakuSysId,category:'blueprint'},null,graph).status,'unknown');

 const nowMs=Date.parse('2026-12-06T12:00:00.000Z');
 const pending=buildPendingRecipePhaseMap({
  pendingRecipeEntries:[
   {itemType:xakuSysId,completionAt:'2026-12-06T13:00:00.000Z'},
   {itemType:'/Lotus/Types/Recipes/Weapons/DuviriRifleBlueprint',completionAt:'2026-12-06T11:30:00.000Z'},
  ],
 },nowMs);

 // 1. Blueprint crafting
 const craftingRes=resolveBountyRewardOwnership(
  {itemId:xakuSysId,category:'blueprint'},
  {complete:true,counts:{[xakuSysId]:1},ranks:{}},
  graph,
  pending,
 );
 assert.equal(craftingRes.status,'crafting');
 assert.equal(craftingRes.craftPhase,'crafting');
 assert.equal(craftingRes.ownedCount,1);

 // 2. Blueprint claimable
 const readyRes=resolveBountyRewardOwnership(
  {itemId:'/Lotus/Types/Recipes/Weapons/DuviriRifleBlueprint',category:'blueprint'},
  {complete:true,counts:{},ranks:{}},
  graph,
  pending,
 );
 assert.equal(readyRes.status,'crafting');
 assert.equal(readyRes.craftPhase,'claimable');

 // 3. Crafted component part (Systems built in inventory, Warframe not yet built)
 const partBuiltRes=resolveBountyRewardOwnership(
  {itemId:xakuSysId,category:'blueprint'},
  {complete:true,counts:{[xakuSysCompId]:1},ranks:{}},
  graph,
 );
 assert.equal(partBuiltRes.status,'crafted-part');
 assert.equal(partBuiltRes.craftedCount,1);
 assert.equal(partBuiltRes.ownedCount,0);

 // 4. Blueprint only (has BP, part not crafted, Warframe not crafted)
 const bpOnlyRes=resolveBountyRewardOwnership(
  {itemId:xakuSysId,category:'blueprint'},
  {complete:true,counts:{[xakuSysId]:2},ranks:{}},
  graph,
 );
 assert.equal(bpOnlyRes.status,'blueprint-only');
 assert.equal(bpOnlyRes.ownedCount,2);

 // 5. Parent Warframe built / helminth-subsumed -> crafted-equipment
 const builtEqRes=resolveBountyRewardOwnership(
  {itemId:xakuSysId,category:'blueprint'},
  {complete:true,counts:{[xakuSysId]:1},ranks:{},helminth:[xakuId]},
  graph,
 );
 assert.equal(builtEqRes.status,'crafted-equipment');
 assert.equal(builtEqRes.ownedCount,1);

 // 6. Parent Warframe mastered -> mastered (even if BP count is 0)
 const masteredRes=resolveBountyRewardOwnership(
  {itemId:xakuSysId,category:'blueprint'},
  {complete:true,counts:{},ranks:{[xakuId]:30}},
  graph,
 );
 assert.equal(masteredRes.status,'mastered');
 assert.equal(masteredRes.ownedCount,0);

 // 7. Regular items + Fass Residue alias lookup + compact multiplier formatting
 const fassRes=resolveBountyRewardOwnership(
  {itemId:'/Lotus/Types/Items/Deimos/InfestedWyrmBlood',category:'item'},
  {complete:true,counts:{'/Lotus/Types/Game/FishBait/Infested/InfestedFishBaitA':1240},ranks:{}},
  graph,
 );
 assert.equal(fassRes.status,'owned');
 assert.equal(fassRes.ownedCount,1240);
 assert.equal(formatCompactOwnedCount(4),'×4');
 assert.equal(formatCompactOwnedCount(999),'×999');
 assert.equal(formatCompactOwnedCount(1240),'×1.2k');
 assert.equal(formatCompactOwnedCount(15300),'×15k');

 const missingRes=resolveBountyRewardOwnership(
  {itemId:'/Lotus/Upgrades/Focus/WardLens',category:'item'},
  {complete:true,counts:{},ranks:{}},
  graph,
 );
 assert.equal(missingRes.status,'missing');
 assert.equal(missingRes.ownedCount,0);
});

test('computeBountyStageOdds calculates exact open-world stage probabilities and slow-stage risk',()=>{
 const artifactOdds=computeBountyStageOdds(catalog,CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,5);
 assert.ok(artifactOdds);
 assert.equal(artifactOdds.stageCount,5);
 const defend=artifactOdds.encounters.find(e=>e.id==='eidolon:DynamicDefend');
 const vault=artifactOdds.encounters.find(e=>e.id==='eidolon:DynamicResourceTheft');
 const caveCache=artifactOdds.encounters.find(e=>e.id==='eidolon:HiddenResourceCachesCave');
 assert.ok(defend&&vault&&caveCache);
 assert.equal(defend.chance,66.7);
 assert.equal(vault.chance,66.7);
 assert.equal(caveCache.chance,50);
 assert.equal(caveCache.finalChance,50);
 assert.ok(artifactOdds.slowStageChance>95);

 const rescueOdds=computeBountyStageOdds(catalog,CETUS_SEARCH_AND_RESCUE_JOB_TYPE,5);
 assert.ok(rescueOdds);
 assert.equal(rescueOdds.encounters.some(e=>e.id==='eidolon:DynamicResourceTheft'),false);
 assert.equal(rescueOdds.encounters.some(e=>e.id==='eidolon:HiddenResourceCaches'),false);
 const finalRescue=rescueOdds.encounters.find(e=>e.id==='eidolon:DynamicRescue');
 assert.equal(finalRescue?.chance,100);
 assert.equal(finalRescue?.finalChance,100);

 const bruteForceOdds=computeBountyStageOdds(catalog,DEIMOS_BRUTE_FORCE_JOB_TYPE,5);
 assert.ok(bruteForceOdds);
 assert.equal(bruteForceOdds.slowStageChance,0);
 assert.equal(bruteForceOdds.expectedSlowCount,0);
 const grnSquad=bruteForceOdds.encounters.find(e=>e.id==='deimos:DynamicGrineerSurvivors');
 assert.equal(grnSquad?.finalChance,100);

 // 3-stage lower tier keeps the final stage and slices intermediate pools
 const t1Artifact=computeBountyStageOdds(catalog,CETUS_FIND_HIDDEN_ARTIFACT_JOB_TYPE,3);
 assert.ok(t1Artifact);
 assert.equal(t1Artifact.stageCount,3);
 const t1Defend=t1Artifact.encounters.find(e=>e.id==='eidolon:DynamicDefend');
 assert.equal(t1Defend?.chance,33.3);
 assert.equal(t1Artifact.encounters.find(e=>e.id==='eidolon:HiddenResourceCachesCave')?.finalChance,50);

 // Unknown or non-open-world job returns null
 assert.equal(computeBountyStageOdds(catalog,'/Lotus/Types/Gameplay/Zariman/Jobs/Unknown',1),null);
});

test('Tau Fornax hubs (Lastbloom Lounge, Manifold 90-BF, Elder Rustgarden) expose tiers, missions, featured Brysko drops, artwork, and share codes',()=>{
 assert.equal(syndicateLabel('TauFornaxCasino',catalog,false),'终绽休息室');
 assert.equal(syndicateLabel('TauFornaxCasino',catalog,true),'Lastbloom Lounge');
 assert.equal(syndicateLabel('TauFornaxDocks',catalog,false),'万生巢 90-BF');
 assert.equal(syndicateLabel('TauFornaxDocks',catalog,true),'Manifold 90-BF');
 assert.equal(syndicateLabel('TauFornaxJunkyard',catalog,false),'长者锈园');
 assert.equal(syndicateLabel('TauFornaxJunkyard',catalog,true),'Elder Rustgarden');

 assert.equal(bountyMissionLabel('Mayhem',false),'作乱');
 assert.equal(bountyMissionLabel('Racket',false),'黑产');
 assert.deepEqual(listSyndicateMissionOptions('TauFornaxJunkyard'),['Racket','Spy','Assassination','Void Cascade']);
 assert.deepEqual(listSyndicateTierOptions(catalog,[],'TauFornaxJunkyard').map(t=>t.tierKey),['tier1','tier2','tier3','tier4']);

 const rows=buildCatalogRewardRows(catalog,[],Date.now());
 assert.ok(filterCatalogRewardRows(rows,{query:'长者锈园',syndicate:'all',tierKey:'all',rarity:'all',availability:'all'}).some(r=>r.zh==='Brysko 机体 蓝图'));
 assert.ok(filterCatalogRewardRows(rows,{query:'Elder Rustgarden',syndicate:'all',tierKey:'all',rarity:'all',availability:'all'}).some(r=>r.en==='Brysko Chassis Blueprint'));
 assert.ok(filterCatalogRewardRows(rows,{query:'czxy',syndicate:'all',tierKey:'all',rarity:'all',availability:'all'}).some(r=>r.syndicate==='TauFornaxJunkyard'));

 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/FusionTreasures/OroFusexB',en:'Ayatan Ayr Sculpture',category:'item'},{}),{src:'/reference/artwork/40cfc96a370ac38d900b9b27.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/FusionTreasures/OroFusexC',en:'Ayatan Orta Sculpture',category:'item'},{}),{src:'/reference/artwork/9a1ce1111a05370c306124a1.png',isModCard:false});
 assert.deepEqual(resolveBountyRewardIcon({itemId:'/Lotus/Types/Items/FusionTreasures/OroFusexE',en:'Ayatan Piv Sculpture',category:'item'},{}),{src:'/reference/artwork/8a4c4c0494c9ad57001a9a64.png',isModCard:false});

 const rustgardenSyndicate:BountySyndicate={
  tag:'TauFornaxJunkyard',
  nameZh:'熔城联盟',
  nameEn:'Fornax Alliance',
  hubZh:'长者锈园',
  hubEn:'Elder Rustgarden',
  rotatesRewards:false,
  rotation:null,
  vaultRotation:null,
  activation:'2026-12-13T10:00:00.000Z',
  expiry:'2026-12-13T12:30:00.000Z',
  jobs:['A','B','C','D'].map((letter,idx)=>{
   const deckId=`/Lotus/Types/Game/MissionDecks/TauFornaxMissionRewards/JunkyardTier${letter}BountyRewards`;
   const deck=catalog.decks[deckId];
   return sampleJob({
    id:`TauFornaxJunkyard:${deck.tierKey}:1000`,
    syndicate:'TauFornaxJunkyard',
    jobType:deckId,
    tierKey:deck.tierKey,
    tierIndex:idx+1,
    minLevel:deck.minLevel,
    maxLevel:deck.maxLevel,
    standingStages:deck.standingStages,
    standingTotal:deck.standingStages[0],
    rewardDeck:deckId,
    rotation:null,
    rewards:deck.rewards,
   });
  }),
 };
 const featured=extractHubFeaturedRewards(rustgardenSyndicate);
 assert.equal(featured.labelZh,'Brysko · 特产');
 assert.ok(featured.items.some(i=>i.reward.zh==='Brysko 机体 蓝图'));
 assert.ok(featured.items.some(i=>i.reward.zh==='液压流体'));
 assert.deepEqual(pickOverviewJobs(rustgardenSyndicate).map(j=>j.tierKey),['tier2','tier3','tier4']);

 const tauRule=createBountySubscription({
  syndicate:'TauFornaxJunkyard',
  tierKeys:['tier3','tier4'],
  missionTypes:['Racket','Spy'],
 },'2026-12-13T10:00:00.000Z','tau-1');
 assert.equal(subscriptionIconVisual(tauRule).syndicateIcon,'/syndicates/TauFornaxSyndicate.png');
 const share=encodeBountyShareCode([tauRule]);
 const decoded=decodeBountyShareCode(share);
 assert.ok(decoded);
 assert.equal(decoded[0].syndicate,'TauFornaxJunkyard');
 assert.deepEqual(decoded[0].tierKeys,['tier3','tier4']);
 assert.deepEqual(decoded[0].missionTypes,['Racket','Spy']);
});
