import {useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {useTranslation} from 'react-i18next';
import {itemName} from './itemNames';
import {
 TabPill,
 modalBackdropProps,
 modalPanelProps,
 popoverMotionProps,
 useMotion,
} from './MotionProvider';
import {MOTION_DURATIONS,MOTION_EASE} from './motionModel';
import {native} from './api';
import {showErrorToast,showInfoToast,showSuccessToast} from './appToast';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import {
 BellIcon,
 ClockIcon,
 Cross2Icon,
 MagnifyingGlassIcon,
 MixerHorizontalIcon,
 TrashIcon,
} from './arbitrationIcons';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {
 AYA_FARM_TIERS,
 BOUNTY_AYA_HUB_ORDER,
 BOUNTY_CHALLENGE_ICON_PATH,
 BOUNTY_CONTRACT_ICON_PATH,
 BOUNTY_FARMING_RECOMMENDATIONS,
 BOUNTY_SYNDICATE_ORDER,
 EMPTY_BOUNTY_RECIPE_GRAPH,
 bountyMissionLabel,
 bountyRotationProgress,
 bountyTierVisual,
 buildBountyPriceIndex,
 buildCatalogRewardRows,
 buildPendingRecipePhaseMap,
 catalogDecksForRotation,
 cleanBountyTitle,
 cleanChallengeDesc,
 collectBountyWarmupSlugs,
 computeBountyStageOdds,
 decodeBountyShareCode,
 describeBountySubscription,
 effectiveSubscriptionChallenges,
 effectiveSubscriptionJobTypes,
 effectiveSubscriptionMissions,
 effectiveSubscriptionTiers,
 encodeBountyShareCode,
 extractHubFeaturedRewards,
 extractNarmerHighlights,
 filterCatalogRewardRows,
 findActiveRecommendedJobs,
 findBountyJobRecommendation,
 findMatchingSubscription,
 findRecommendationSubscriptionState,
 formatBountyInlineChipName,
 formatCompactOwnedCount,
 formatPlatinum,
 formatPlatinumNumber,
 groupRewardsByRarity,
 inferBountyRewardCategory,
 isBountyActive,
 isJobChallengeExcluded,
 listSyndicateChallengeGroups,
 listSyndicateJobOptions,
 listSyndicateMissionOptions,
 listSyndicateTierOptions,
 missionTypeIconPath,
 pickOverviewJobs,
 rarityLabel,
 rarityShortLabel,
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
 type BountyChallengeMode,
 type BountyFeaturedReward,
 type BountyItemPrice,
 type BountyJob,
 type BountyRarity,
 type BountyRarityFilter,
 type BountyReward,
 type BountyRewardOwnership,
 type BountyRotation,
 type BountySortMode,
 type BountySubscription,
 type BountySubscriptionTarget,
 type BountySyndicate,
} from './bountyModel';
import {useBounties,useBountyPriceRows} from './useBounties';
import {warmMarketPrices} from './useMarketPrices';
import {countdown,notificationStateHint} from './worldModel';
import './bounties.css';

type BountyView='active'|'subscriptions';

const VALID_HUB_SET=new Set<string>(BOUNTY_SYNDICATE_ORDER);
const BOUNTY_MODAL_THEME_VARS={
 '--bounty-common':'#c8915a',
 '--bounty-uncommon':'#b9cadf',
 '--bounty-rare':'#e6c568',
 '--bounty-accent':'var(--color-tab-lighter,#b69cff)',
 '--bounty-muted':'var(--color-navigation-hover,#b6c4df)',
} as CSSProperties;

function BountyCycleStrip({
 activeSyndicate,
 initialNow,
 title,
 en,
}:{
 activeSyndicate:BountySyndicate|null;
 initialNow:number;
 title?:string;
 en:boolean;
}){
 const [tickNow,setTickNow]=useState(initialNow);
 useEffect(()=>{
  setTickNow(Date.now());
  const timer=setInterval(()=>setTickNow(Date.now()),1000);
  return()=>clearInterval(timer);
 },[activeSyndicate?.expiry]);
 const cycleLive=activeSyndicate?isBountyActive(activeSyndicate.activation,activeSyndicate.expiry,tickNow):false;
 const cycleProgress=activeSyndicate?bountyRotationProgress(activeSyndicate.activation,activeSyndicate.expiry,tickNow):0;
 return (
  <div className="bountyCycleStrip" title={title}>
   <span className="bountyCycleTime">
    <ClockIcon/>
    <strong>{activeSyndicate?countdown(activeSyndicate.expiry,tickNow,en):'—'}</strong>
   </span>
   <span className="bountyMiniProgress" aria-hidden="true">
    <span style={{width:`${cycleLive?cycleProgress:0}%`}}/>
   </span>
  </div>
 );
}

function SpeakerIcon(){
 return (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
   <path d="M11 5 6 9H2v6h4l5 4V5Z"/>
   <path d="M15.5 8.5a5 5 0 0 1 0 7"/>
   <path d="M18.5 5.5a9.5 9.5 0 0 1 0 13"/>
  </svg>
 );
}

function CopyShareIcon(){
 return (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
   <rect x="9" y="9" width="11" height="11" rx="2"/>
   <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
  </svg>
 );
}

function PlusIcon(){
 return (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
   <path d="M8 3v10M3 8h10"/>
  </svg>
 );
}

function MissionTypeIcon({
 type,
 syndicate,
 className='bountyMissionIcon',
}:{
 type:string|null|undefined;
 syndicate?:string|null;
 className?:string;
}){
 const src=missionTypeIconPath(type,syndicate)??BOUNTY_CONTRACT_ICON_PATH;
 return <img className={className} src={src} alt="" aria-hidden="true"/>;
}

function formatRewardName(reward:Pick<BountyReward,'zh'|'en'|'quantity'|'category'>,en:boolean):string{
 const base=itemName({name:reward.en,zh:reward.zh},en);
 if(reward.category==='endo'||reward.category==='credits'||reward.quantity<=1)return base;
 return `${base} ×${reward.quantity.toLocaleString()}`;
}

function formatInlineChipName(reward:Pick<BountyReward,'zh'|'en'|'quantity'>,en:boolean):string{
 return formatBountyInlineChipName(reward,en);
}

function formatChance(chance:number):string{
 return `${chance.toFixed(chance%1===0?0:chance*10%1===0?1:2)}%`;
}

function formatStagePct(chance:number):string{
 return Math.abs(chance-Math.round(chance))<0.05?`${Math.round(chance)}%`:`${chance.toFixed(1)}%`;
}

function formatPriceTooltip(
 price:BountyItemPrice,
 quantity:number,
 live:boolean,
 en:boolean,
):string{
 const L=(zh:string,eng:string)=>en?eng:zh;
 if(price.state==='priced'&&price.unitPrice!==null&&price.totalPrice!==null){
  const parts=[L(`warframe.market 卖单中位价 ${formatPlatinum(price.unitPrice)}`,`warframe.market sell median ${formatPlatinum(price.unitPrice)}`)];
  if(quantity>1){
   parts.push(`×${quantity} = ${formatPlatinum(price.totalPrice)}`);
  }
  if(price.sampleCount!==null){
   parts.push(`${price.sampleCount} ${L('笔在线卖单','online offers')}`);
  }
  if(price.stale){
   parts.push(L('缓存待刷新','Cached, refreshing'));
  }
  return parts.join(' · ');
 }
 if(price.state==='no-orders')return L('暂无在线卖单','No online sell orders');
 if(price.state==='error'){
  return price.error
   ?`${L('行情读取失败','Price fetch failed')} · ${price.error}`
   :L('行情读取失败','Price fetch failed');
 }
 return live?L('行情获取中','Fetching price'):L('桌面端实时获取行情','Live prices in desktop app');
}

function BountyPriceBadge({
 price,
 quantity=1,
 live,
 en,
 compact=false,
}:{
 price:BountyItemPrice;
 quantity?:number;
 live:boolean;
 en:boolean;
 compact?:boolean;
}){
 if(price.state==='untradable')return null;
 const title=formatPriceTooltip(price,quantity,live,en);
 if(compact){
  if(price.state!=='priced'||price.totalPrice===null)return null;
  return (
   <span className="bountyChipPrice" title={title}>
    {formatPlatinum(price.totalPrice)}
   </span>
  );
 }
 if(price.state==='priced'&&price.totalPrice!==null){
  return (
   <span className={'bountyPriceBadge priced'+(price.stale?' stale':'')} title={title}>
    <img src="/reference/ui/platinum.png" alt=""/>
    <span>{formatPlatinumNumber(price.totalPrice)}</span>
   </span>
  );
 }
 return (
  <span className="bountyPriceBadge unpriced" title={title}>
   —
  </span>
 );
}

function levelBadgeTone(job:Pick<BountyJob,'isSteelPath'|'isNarmer'>):string{
 if(job.isSteelPath)return 'sp';
 if(job.isNarmer)return 'narmer';
 return 'std';
}

function pickTierPreviewRewards(rewards:readonly BountyReward[]):BountyReward[]{
 const ordered=[
  ...rewards.filter(r=>r.rarity==='rare'),
  ...rewards.filter(r=>r.rarity==='uncommon'),
  ...rewards.filter(r=>r.rarity==='common'),
 ];
 const out:BountyReward[]=[];
 const seen=new Set<string>();
 for(const reward of ordered){
  if(seen.has(reward.itemId))continue;
  seen.add(reward.itemId);
  out.push(reward);
  if(out.length>=3)break;
 }
 return out;
}

function tierPipText(badge:string):string|null{
 if(/^[1-6]$/.test(badge))return badge;
 if(/^V([1-3])$/.test(badge))return badge.slice(1);
 if(/^G([1-2])$/.test(badge))return badge.slice(1);
 return null;
}

function TierMedal({
 job,
}:{
 job:Pick<BountyJob,'tierKey'|'tierIndex'|'isSteelPath'|'isNarmer'|'isVault'>;
}){
 const visual=bountyTierVisual(job);
 const pip=tierPipText(visual.badge);
 return (
  <span className={`bountyTierMedal ${visual.tone}${visual.fullColor?' fullColor':''}`} aria-hidden="true">
   <img src={visual.icon} alt=""/>
   {pip&&<small className="bountyTierRankPip">{pip}</small>}
  </span>
 );
}

function TierChipCrest({
 tierKey,
 tierIndex,
}:{
 tierKey:string;
 tierIndex?:number;
}){
 const visual=tierVisualForKey(tierKey,tierIndex);
 return (
  <span className={`bountyTierChipCrest ${visual.tone}${visual.fullColor?' fullColor':''}`} aria-hidden="true">
   <img src={visual.icon} alt=""/>
  </span>
 );
}

function SubscriptionRuleBadge({sub}:{sub:BountySubscription}){
 const vis=subscriptionIconVisual(sub);
 const showOverlay=vis.overlayIcon!==vis.syndicateIcon;
 return (
  <span className={`bountySubBadge ${vis.tone}`} aria-hidden="true">
   <img className="bountySubSynImg" src={vis.syndicateIcon} alt=""/>
   {showOverlay&&(
    <span className={'bountySubCorner'+(vis.fullColor?' fullColor':'')}>
     <img src={vis.overlayIcon} alt=""/>
    </span>
   )}
  </span>
 );
}

function ownershipStatusBadge(
 ownership:BountyRewardOwnership,
 en:boolean,
):{label:string;tone:string}|null{
 switch(ownership.status){
  case 'mastered':
   return {label:en?'Mastered':'已精通',tone:'mastered'};
  case 'crafted-equipment':
   return {
    label:ownership.parentProgressText
     ?(en?`Built ${ownership.parentProgressText}`:`已造 ${ownership.parentProgressText}`)
     :(en?'Built':'已制造'),
    tone:'crafted',
   };
  case 'crafted-part':
   return {label:en?'Part Built':'部件已造',tone:'crafted'};
  case 'crafting':
   return {
    label:ownership.craftPhase==='claimable'?(en?'Ready':'待领取'):(en?'Crafting':'锻造中'),
    tone:'crafting',
   };
  case 'blueprint-only':
   return {label:en?'BP Only':'未制造',tone:'blueprint'};
  default:
   return null;
 }
}

function formatOwnershipTooltip(
 ownership:BountyRewardOwnership,
 en:boolean,
):string[]{
 const L=(zh:string,eng:string)=>en?eng:zh;
 const lines:string[]=[];
 if(ownership.ownedCount!==null){
  lines.push(`${L('当前库存','Owned')} ${ownership.ownedCount.toLocaleString()}`);
 }
 if(ownership.craftedCount>0){
  lines.push(`${L('已制成部件','Crafted parts')} ${ownership.craftedCount.toLocaleString()}`);
 }
 const parent=en?ownership.parentLabelEn:ownership.parentLabelZh;
 const badge=ownershipStatusBadge(ownership,en);
 if(badge){
  lines.push(parent?`${parent} · ${badge.label}`:badge.label);
 }else if(ownership.status==='missing'&&ownership.isBlueprint&&parent){
  lines.push(`${parent} · ${L('尚未拥有','Not owned')}`);
 }
 return lines;
}

function RewardThumb({
 reward,
 itemIcons,
 size='md',
 title,
 ownership,
 en=false,
}:{
 reward:Pick<BountyReward,'itemId'|'en'|'category'|'rarity'>;
 itemIcons:Readonly<Record<string,string>>;
 size?:'xs'|'sm'|'md';
 title?:string;
 ownership?:BountyRewardOwnership;
 en?:boolean;
}){
 const icon=resolveBountyRewardIcon(reward,itemIcons);
 const status=ownership?.status;
 const statusClass=status&&status!=='unknown'&&status!=='missing'?` state-${status}`:'';
 const showOverlays=size!=='xs'&&ownership&&status!=='unknown'&&status!=='missing';
 let craftMarkTone:'mastered'|'crafted'|'crafting'|null=null;
 let craftMarkIcon='';
 if(showOverlays){
  if(status==='mastered'){
   craftMarkTone='mastered';
   craftMarkIcon='/reference/ui/mastered_laurel.png';
  }else if(status==='crafted-equipment'||status==='crafted-part'){
   craftMarkTone='crafted';
   craftMarkIcon='/reference/ui/build.png';
  }else if(status==='crafting'){
   craftMarkTone='crafting';
   craftMarkIcon='/reference/ui/wrench.png';
  }
 }
 const ownedQty=ownership?.ownedCount??0;
 const craftedQty=ownership?.craftedCount??0;
 const qtyCount=showOverlays
  ?(ownedQty>0?ownedQty:(status==='crafted-part'&&craftedQty>0?craftedQty:0))
  :0;
 const qtyTone=status==='blueprint-only'
  ?'blueprint'
  :(ownedQty===0&&status==='crafted-part'?'crafted':'owned');
 const craftMarkTitle=craftMarkTone?ownershipStatusBadge(ownership!,en)?.label:undefined;
 return (
  <span className={`bountyLootThumb ${reward.rarity} ${size}${statusClass}${icon.isBlueprintArt?' blueprintArt':''}`} title={title}>
   <span className="bountyLootThumbFrame">
    <img
     src={icon.src}
     className={icon.isModCard?'modCard':undefined}
     alt=""
     loading="lazy"
     onError={e=>{
      if(e.currentTarget.dataset.fb)return;
      e.currentTarget.dataset.fb='1';
      e.currentTarget.src='/reference/ui/ingredient.png';
     }}
    />
    {icon.overlaySrc&&(
     <img className="bountyLensSchoolOverlay" src={icon.overlaySrc} alt="" aria-hidden="true"/>
    )}
   </span>
   {craftMarkTone&&(
    <span className={`bountyCraftMark ${craftMarkTone}`} title={craftMarkTitle} aria-hidden="true">
     <img src={craftMarkIcon} alt=""/>
    </span>
   )}
   {qtyCount>0&&(
    <span className={`bountyOwnedQty ${qtyTone}`} aria-hidden="true">
     {formatCompactOwnedCount(qtyCount)}
    </span>
   )}
  </span>
 );
}

export default function Bounties({
 view,
 onView,
 onSettings,
}:{
 view:BountyView;
 onView:(next:BountyView)=>void;
 onSettings:()=>void;
}){
 const {i18n}=useTranslation();
 const en=i18n.language.startsWith('en');
 const L=(zh:string,eng:string)=>en?eng:zh;
 const motion = useMotion(); const {reduced} = motion;
 const b=useBounties();
 const bountyPrices=useBountyPriceRows();
 const snapshot=useCollectionSnapshot();
 const recipeGraph=b.recipeGraph??EMPTY_BOUNTY_RECIPE_GRAPH;
 const pendingPhases=useMemo(
  ()=>buildPendingRecipePhaseMap(snapshot,b.now),
  [snapshot,b.now],
 );
 const scrollRef=useRef<HTMLDivElement>(null);
 const warmedAtRef=useRef<Map<string,number>>(new Map());
 const ruleModalRef=useRef<HTMLDivElement>(null);
 const importModalRef=useRef<HTMLDivElement>(null);

 const [selectedHub,setSelectedHub]=useState<string|null>(null);
 const [rotationView,setRotationView]=useState<'live'|BountyRotation>('live');
 const [selectedTierKey,setSelectedTierKey]=useState<string>('');
 const [controlsOpen,setControlsOpen]=useState(false);
 const [testNoticeText,setTestNoticeText]=useState<string>('');
 const [soundFeedback,setSoundFeedback]=useState<string>('');
 const [showAllExplorer,setShowAllExplorer]=useState(false);

 const [filterQuery,setFilterQuery]=useState('');
 const [filterSyndicate,setFilterSyndicate]=useState<string>('all');
 const [filterTier,setFilterTier]=useState<string>('all');
 const [filterRarity,setFilterRarity]=useState<BountyRarityFilter>('all');
 const [filterAvailability,setFilterAvailability]=useState<'all'|'active'|'waiting'>('all');
 const [filterTradableOnly,setFilterTradableOnly]=useState(false);
 const [explorerSort,setExplorerSort]=useState<BountySortMode>('default');

 const [ruleModalOpen,setRuleModalOpen]=useState(false);
 const [editingRuleId,setEditingRuleId]=useState<string|null>(null);
 const [ruleHub,setRuleHub]=useState<string>('ZarimanSyndicate');
 const [ruleRarity,setRuleRarity]=useState<BountyRarityFilter>('all');
 const [ruleTiers,setRuleTiers]=useState<string[]>(['tier5']);
 const [ruleJobTypes,setRuleJobTypes]=useState<string[]>([]);
 const [ruleModes,setRuleModes]=useState<string[]>([]);
 const [ruleChallengeMode,setRuleChallengeMode]=useState<BountyChallengeMode>('any');
 const [ruleChallengeIds,setRuleChallengeIds]=useState<string[]>([]);
 const [challengeFoldOpen,setChallengeFoldOpen]=useState(false);

 const [importModalOpen,setImportModalOpen]=useState(false);
 const [importText,setImportText]=useState('');

 useEscapeHandler(controlsOpen,()=>setControlsOpen(false));
 useEscapeHandler(ruleModalOpen,()=>setRuleModalOpen(false));
 useEscapeHandler(importModalOpen,()=>setImportModalOpen(false));
 useFocusTrap(ruleModalOpen,ruleModalRef);
 useFocusTrap(importModalOpen,importModalRef);

 useEffect(()=>{
  scrollRef.current?.scrollTo(0,0);
 },[view,selectedHub]);

 const displaySyndicates=useMemo<BountySyndicate[]>(()=>{
  return BOUNTY_SYNDICATE_ORDER.map(tag=>{
   const liveSyn=b.bounties.find(s=>s.tag===tag);
   const catSyn=b.catalog?.syndicates.find(s=>s.tag===tag);
   if(rotationView==='live'||!catSyn?.rotatesRewards||!b.catalog){
    return liveSyn??{
     tag,
     nameZh:catSyn?.nameZh??tag,
     nameEn:catSyn?.nameEn??tag,
     hubZh:catSyn?.hubZh??tag,
     hubEn:catSyn?.hubEn??tag,
     rotatesRewards:catSyn?.rotatesRewards??false,
     rotation:null,
     vaultRotation:null,
     activation:'',
     expiry:'',
     jobs:[],
    };
   }
   const decks=catalogDecksForRotation(b.catalog,tag,rotationView);
   const previewJobs:BountyJob[]=decks.map(deck=>({
    id:`preview:${tag}:${deck.tierKey}:${rotationView}`,
    syndicate:tag,
    jobType:'',
    titleZh:deck.tierLabelZh,
    titleEn:deck.tierLabelEn,
    tierKey:deck.tierKey,
    tierIndex:deck.tierIndex,
    tierLabelZh:deck.tierLabelZh,
    tierLabelEn:deck.tierLabelEn,
    minLevel:deck.minLevel,
    maxLevel:deck.maxLevel,
    masteryReq:0,
    standingStages:deck.standingStages,
    standingTotal:deck.standingStages.reduce((sum,v)=>sum+v,0),
    rewardDeck:'',
    rotation:rotationView,
    isSteelPath:deck.isSteelPath,
    isNarmer:deck.isNarmer,
    isVault:deck.isVault,
    isEndless:deck.isEndless,
    nodeId:null,
    nodeZh:null,
    nodeEn:null,
    missionType:null,
    challengeId:null,
    challengeZh:null,
    challengeEn:null,
    allyZh:null,
    allyEn:null,
    activation:liveSyn?.activation??'',
    expiry:liveSyn?.expiry??'',
    rewards:deck.rewards,
   }));
   return {
    tag,
    nameZh:liveSyn?.nameZh??catSyn.nameZh,
    nameEn:liveSyn?.nameEn??catSyn.nameEn,
    hubZh:liveSyn?.hubZh??catSyn.hubZh,
    hubEn:liveSyn?.hubEn??catSyn.hubEn,
    rotatesRewards:catSyn.rotatesRewards,
    rotation:liveSyn?.rotation??null,
    vaultRotation:liveSyn?.vaultRotation??null,
    activation:liveSyn?.activation??'',
    expiry:liveSyn?.expiry??'',
    jobs:previewJobs,
   };
  });
 },[b.bounties,b.catalog,rotationView]);

 const primaryRotatingSyn=useMemo(
  ()=>b.bounties.find(s=>s.rotatesRewards&&s.jobs.length>0)??b.bounties[0]??null,
  [b.bounties],
 );

 const activeSyndicate=useMemo(
  ()=>(selectedHub?b.bounties.find(s=>s.tag===selectedHub):primaryRotatingSyn)??null,
  [b.bounties,selectedHub,primaryRotatingSyn],
 );

 const selectedDisplaySyn=useMemo(
  ()=>(selectedHub?displaySyndicates.find(s=>s.tag===selectedHub):null)??null,
  [displaySyndicates,selectedHub],
 );

 const catalogSyndicate=useMemo(
  ()=>(selectedHub?b.catalog?.syndicates.find(s=>s.tag===selectedHub):b.catalog?.syndicates.find(s=>s.rotatesRewards))??null,
  [b.catalog,selectedHub],
 );

 const priceIndex=useMemo(
  ()=>buildBountyPriceIndex(bountyPrices.rows),
  [bountyPrices.rows],
 );

 const allCatalogRows=useMemo(
  ()=>b.catalog?buildCatalogRewardRows(b.catalog,b.bounties,b.now):[],
  [b.catalog,b.bounties,b.now],
 );

 const filteredExplorerRows=useMemo(()=>{
  const filtered=filterCatalogRewardRows(allCatalogRows,{
   query:filterQuery,
   syndicate:filterSyndicate,
   tierKey:filterTier,
   rarity:filterRarity,
   availability:filterAvailability,
   tradableOnly:filterTradableOnly,
  },priceIndex);
  return sortCatalogRewardRows(filtered,explorerSort,priceIndex);
 },[allCatalogRows,filterQuery,filterSyndicate,filterTier,filterRarity,filterAvailability,filterTradableOnly,explorerSort,priceIndex]);

 const explorerPriceStats=useMemo(()=>{
  if(explorerSort==='default')return null;
  let tradable=0;
  let priced=0;
  for(const row of filteredExplorerRows){
   const state=resolveBountyItemPrice(row,priceIndex).state;
   if(state!=='untradable'){
    tradable++;
    if(state==='priced')priced++;
   }
  }
  return {tradable,priced};
 },[explorerSort,filteredExplorerRows,priceIndex]);

 const displayedJobs=selectedDisplaySyn?.jobs??[];
 const isInspectingInactiveRotation=rotationView!=='live'&&rotationView!==activeSyndicate?.rotation;

 const selectedJob=useMemo(
  ()=>displayedJobs.find(j=>j.tierKey===selectedTierKey)??displayedJobs[0]??null,
  [displayedJobs,selectedTierKey],
 );

 const narmerHighlight=useMemo(
  ()=>extractNarmerHighlights(displaySyndicates),
  [displaySyndicates],
 );

 useEffect(()=>{
  if(!native||bountyPrices.rows.length===0)return;
  const candidates:Pick<BountyReward,'itemId'|'en'>[]=[];
  if(view==='active'){
   if(selectedJob){
    candidates.push(...selectedJob.rewards);
    for(const job of selectedDisplaySyn?.jobs??[]){
     if(job.id!==selectedJob.id)candidates.push(...job.rewards);
    }
   }else{
    if(narmerHighlight){
     candidates.push(...narmerHighlight.items.map(item=>item.reward));
    }
    for(const syn of displaySyndicates){
     const featured=extractHubFeaturedRewards(syn);
     candidates.push(...featured.items.map(item=>item.reward));
    }
    for(const syn of displaySyndicates){
     for(const job of syn.jobs)candidates.push(...job.rewards);
    }
   }
  }else{
   for(const sub of b.preferences.subscriptions){
    if(sub.itemId){
     candidates.push({itemId:sub.itemId,en:sub.itemNameEn??''});
    }
   }
   candidates.push(...filteredExplorerRows);
  }
  const limit=view==='active'?48:(explorerSort==='default'?60:172);
  const rawSlugs=collectBountyWarmupSlugs(candidates,priceIndex,limit);
  const nowMs=Date.now();
  const toWarm=rawSlugs.filter(slug=>{
   const prev=warmedAtRef.current.get(slug);
   return prev===undefined||nowMs-prev>=600_000;
  });
  if(!toWarm.length)return;
  for(const slug of toWarm){
   warmedAtRef.current.set(slug,nowMs);
  }
  void warmMarketPrices(toWarm,'pc').catch(()=>{});
 },[
  view,
  bountyPrices.rows.length,
  priceIndex,
  selectedJob,
  selectedDisplaySyn,
  narmerHighlight,
  displaySyndicates,
  b.preferences.subscriptions,
  filteredExplorerRows,
  explorerSort,
 ]);

 const bountyNotifications=useMemo(
  ()=>b.status.notifications.filter(n=>n.kind==='bounty').slice(0,10),
  [b.status.notifications],
 );

 const availableTiers=useMemo(()=>{
  const seen=new Map<string,{key:string;index:number}>();
  for(const row of allCatalogRows){
   if(filterSyndicate!=='all'&&row.syndicate!==filterSyndicate)continue;
   if(!seen.has(row.tierKey)){
    seen.set(row.tierKey,{key:row.tierKey,index:row.tierIndex});
   }
  }
  return [...seen.values()].sort((a,c)=>a.index-c.index);
 },[allCatalogRows,filterSyndicate]);

 const modalTierOptions=useMemo(
  ()=>listSyndicateTierOptions(b.catalog,b.bounties,ruleHub),
  [b.catalog,b.bounties,ruleHub],
 );
 const modalJobOptions=useMemo(
  ()=>listSyndicateJobOptions(b.catalog,ruleHub,b.bounties),
  [b.catalog,ruleHub,b.bounties],
 );
 const modalMissionOptions=useMemo(
  ()=>listSyndicateMissionOptions(ruleHub,b.bounties),
  [ruleHub,b.bounties],
 );
 const modalChallengeGroups=useMemo(
  ()=>listSyndicateChallengeGroups(b.catalog,ruleHub,b.bounties),
  [b.catalog,ruleHub,b.bounties],
 );
 const selectedModalChallengeGroupCount=useMemo(
  ()=>modalChallengeGroups.filter(g=>g.challengeIds.some(id=>ruleChallengeIds.includes(id))).length,
  [modalChallengeGroups,ruleChallengeIds],
 );
 const parsedImportRules=useMemo(
  ()=>importText.trim()?decodeBountyShareCode(importText):null,
  [importText],
 );

 function defaultTiersForHub(hubTag:string):string[]{
  if(hubTag==='all')return [];
  const opts=listSyndicateTierOptions(b.catalog,b.bounties,hubTag);
  if(opts.some(o=>o.tierKey==='tier5'))return ['tier5'];
  return opts.length>0?[opts[opts.length-1].tierKey]:['tier5'];
 }

 function openCreateRuleModal(){
  const initialHub=selectedHub&&VALID_HUB_SET.has(selectedHub)?selectedHub:'ZarimanSyndicate';
  setEditingRuleId(null);
  setRuleHub(initialHub);
  setRuleRarity('all');
  setRuleTiers(defaultTiersForHub(initialHub));
  setRuleJobTypes([]);
  setRuleModes([]);
  setRuleChallengeMode('any');
  setRuleChallengeIds([]);
  setChallengeFoldOpen(false);
  setRuleModalOpen(true);
 }

 function openEditRuleModal(sub:BountySubscription){
  const validHub=sub.syndicate==='all'||VALID_HUB_SET.has(sub.syndicate)?sub.syndicate:'ZarimanSyndicate';
  const tiers=effectiveSubscriptionTiers(sub);
  const jobTypes=effectiveSubscriptionJobTypes(sub);
  const missions=effectiveSubscriptionMissions(sub);
  const ch=effectiveSubscriptionChallenges(sub);
  setEditingRuleId(sub.id);
  setRuleHub(validHub);
  setRuleRarity(sub.rarity);
  setRuleTiers(tiers.includes('all')?[]:tiers);
  setRuleJobTypes(jobTypes);
  setRuleModes(missions);
  setRuleChallengeMode(ch.mode);
  setRuleChallengeIds(ch.ids);
  setChallengeFoldOpen(false);
  setRuleModalOpen(true);
 }

 function handleSelectRuleHub(nextHub:string){
  setRuleHub(nextHub);
  setRuleTiers(defaultTiersForHub(nextHub));
  setRuleJobTypes([]);
  setRuleModes([]);
  setRuleChallengeMode('any');
  setRuleChallengeIds([]);
 }

 function toggleRuleTier(tierKey:string){
  setRuleTiers(prev=>prev.includes(tierKey)?prev.filter(k=>k!==tierKey):[...prev,tierKey]);
 }

 function toggleRuleJobType(jobType:string){
  setRuleJobTypes(prev=>prev.includes(jobType)?prev.filter(j=>j!==jobType):[...prev,jobType]);
 }

 function fillHubAyaPair(){
  const jobs=recommendedAyaJobTypesForSyndicate(ruleHub);
  if(jobs.length===0)return;
  setRuleTiers([...AYA_FARM_TIERS]);
  setRuleJobTypes(jobs);
 }

 function toggleRuleMode(mode:string){
  setRuleModes(prev=>prev.includes(mode)?prev.filter(m=>m!==mode):[...prev,mode]);
 }

 function toggleRuleChallengeGroup(groupIds:readonly string[]){
  const allSelected=groupIds.every(id=>ruleChallengeIds.includes(id));
  const anySelected=groupIds.some(id=>ruleChallengeIds.includes(id));
  const nextIds=anySelected||allSelected
   ?ruleChallengeIds.filter(id=>!groupIds.includes(id))
   :[...new Set([...ruleChallengeIds,...groupIds])];
  setRuleChallengeIds(nextIds);
  if(ruleChallengeMode==='any'&&nextIds.length>0){
   setRuleChallengeMode('exclude');
  }
 }

 async function handleSaveRule(){
  const effectiveChMode:BountyChallengeMode=
   (ruleChallengeMode==='exclude'||ruleChallengeMode==='include')&&ruleChallengeIds.length>0
    ?ruleChallengeMode
    :'any';
  const ok=await b.upsertSubscription({
   id:editingRuleId??undefined,
   syndicate:ruleHub,
   rarity:ruleRarity,
   tierKey:ruleTiers.length===1?ruleTiers[0]:'all',
   tierKeys:ruleTiers.length>0?ruleTiers:undefined,
   jobTypes:ruleJobTypes.length>0?ruleJobTypes:undefined,
   missionType:ruleModes.length===1?ruleModes[0]:null,
   missionTypes:ruleModes.length>0?ruleModes:undefined,
   challengeMode:effectiveChMode,
   challengeIds:effectiveChMode==='any'?[]:ruleChallengeIds,
  });
  if(ok){
   setRuleModalOpen(false);
   showSuccessToast(editingRuleId?L('规则已更新','Rule updated'):L('规则已添加','Rule added'));
  }
 }

 async function handleCopyShareCode(subs:readonly BountySubscription[],toastMsg:string){
  if(!subs.length)return;
  const code=encodeBountyShareCode(subs);
  try{
   if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
   await navigator.clipboard.writeText(code);
   showSuccessToast(toastMsg);
  }catch{
   showErrorToast(L('复制失败，请检查剪贴板权限','Copy failed, check clipboard access'));
  }
 }

 function openImportShareModal(){
  setImportText('');
  setImportModalOpen(true);
 }

 async function handleConfirmImport(){
  const res=await b.importShareCode(importText);
  if(!res.ok){
   showErrorToast(L('订阅口令无效','Invalid share code'));
   return;
  }
  setImportModalOpen(false);
  setImportText('');
  if(res.addedCount>0){
   showSuccessToast(L(`已合并导入 ${res.addedCount} 条规则`,`Imported ${res.addedCount} rule(s)`));
  }else{
   showInfoToast(L('所有规则均已存在','All rules already exist'));
  }
 }

 async function handleToggleJobChallengeExclusion(job:BountyJob){
  const res=await b.toggleChallengeExclusion(job);
  if(!res.ok)return;
  const label=en?res.challengeTitleEn:res.challengeTitleZh;
  showSuccessToast(
   res.excluded
    ?L(`已排除挑战：${label}`,`Excluded challenge: ${label}`)
    :L(`已恢复挑战：${label}`,`Restored challenge: ${label}`),
  );
 }

 function drillToHub(tag:string,tierKey=''){
  setSelectedHub(tag);
  setSelectedTierKey(tierKey);
  onView('active');
 }

 function isTracked(target:BountySubscriptionTarget):BountySubscription|undefined{
  return findMatchingSubscription(b.preferences.subscriptions,target);
 }

 function featuredTarget(entry:BountyFeaturedReward):BountySubscriptionTarget{
  return {
   syndicate:entry.syndicate,
   tierKey:entry.tierKey,
   rarity:entry.reward.rarity,
   itemId:entry.reward.itemId,
   itemNameZh:entry.reward.zh,
   itemNameEn:entry.reward.en,
  };
 }

 function isItemHit(syndicate:string,tierKey:string,reward:BountyReward):boolean{
  return b.activeMatches.some(
   m=>m.syndicate.tag===syndicate&&m.job.tierKey===tierKey&&m.matchedRewards.some(r=>r.itemId===reward.itemId&&r.rarity===reward.rarity),
  );
 }

 function tierHasAnyRule(job:BountyJob):boolean{
  return b.preferences.subscriptions.some(sub=>
   subscriptionCoversTier(sub,job.syndicate,job.tierKey),
  );
 }

 async function handleTestBounty(){
  setTestNoticeText('');
  setSoundFeedback('');
  const notice=await b.testBountyAlert();
  if(notice){
   setTestNoticeText(
    notice.deliveryError||
     notificationStateHint(notice.systemState,en)||
     L('已发送测试提醒','Test alert sent'),
   );
  }
 }

 async function handlePreviewSound(){
  setTestNoticeText('');
  const ok=await b.previewSound();
  setSoundFeedback(ok?L('已播放提示音','Sound played'):L('当前环境音频不可用','Audio unavailable'));
 }

 function resetExplorerFilters(){
  setFilterQuery('');
  setFilterSyndicate('all');
  setFilterTier('all');
  setFilterRarity('all');
  setFilterAvailability('all');
  setFilterTradableOnly(false);
  setExplorerSort('default');
  setShowAllExplorer(false);
 }

 function subscriptionMatchCount(subId:string):number{
  return b.activeMatches.filter(m=>m.subscription.id===subId).length;
 }

 const tierRuleTarget:BountySubscriptionTarget={
  syndicate:filterSyndicate,
  tierKey:filterTier,
  rarity:filterRarity,
  itemId:null,
 };
 const tierRuleSaved=isTracked(tierRuleTarget);

 const sourceBountyCycle=b.status.sources.find(s=>s.id==='bounty-cycle');
 const worldSource=b.status.sources.find(s=>s.id==='official');
 const syncError=b.error||b.status.error||sourceBountyCycle?.error||'';
 const visibleExplorerRows=showAllExplorer?filteredExplorerRows:filteredExplorerRows.slice(0,120);

 const selectedJobMission=selectedJob?resolveJobMissionType(selectedJob):null;

 const selectedTierTarget:BountySubscriptionTarget|null=selectedJob?{
  syndicate:selectedJob.syndicate,
  tierKey:selectedJob.tierKey,
  rarity:'all',
  itemId:null,
  missionType:null,
  challengeId:null,
 }:null;
 const selectedTierTracked=selectedTierTarget?isTracked(selectedTierTarget):undefined;

 const selectedModeTarget:BountySubscriptionTarget|null=selectedJob&&selectedJobMission?{
  syndicate:selectedJob.syndicate,
  tierKey:selectedJob.tierKey,
  rarity:'all',
  itemId:null,
  missionType:selectedJobMission,
  challengeId:null,
 }:null;
 const selectedModeTracked=selectedModeTarget?isTracked(selectedModeTarget):undefined;

 const selectedJobRecommendation=selectedJob?findBountyJobRecommendation(selectedJob):null;
 const selectedJobTarget:BountySubscriptionTarget|null=
  selectedJob&&!selectedJobMission&&selectedJob.jobType&&!selectedJob.id.startsWith('preview:')&&!selectedJob.jobType.startsWith('/Lotus/Types/Game/MissionDecks/')
   ?{
    syndicate:selectedJob.syndicate,
    tierKey:selectedJob.tierKey,
    rarity:'all',
    itemId:null,
    jobTypes:[selectedJob.jobType],
   }
   :null;
 const selectedJobTracked=selectedJobTarget?isTracked(selectedJobTarget):undefined;

 const selectedChallengeMeta=selectedJob?.challengeId
  ?b.catalog?.challenges[selectedJob.challengeId]
  :undefined;
 const selectedChallengeTitle=selectedJob
  ?(selectedChallengeMeta
   ?(en?selectedChallengeMeta.en:selectedChallengeMeta.zh)
   :(en?selectedJob.challengeEn:selectedJob.challengeZh))
  :null;
 const selectedChallengeDesc=selectedChallengeMeta
  ?cleanChallengeDesc(en?selectedChallengeMeta.descEn:selectedChallengeMeta.descZh)
  :'';
 const selectedChallengeExcluded=selectedJob
  ?isJobChallengeExcluded(b.preferences.subscriptions,{...selectedJob,missionType:selectedJobMission})
  :false;

 const selectedJobGroups=useMemo(
  ()=>selectedJob?groupRewardsByRarity(selectedJob.rewards):null,
  [selectedJob],
 );
 const selectedJobMatches=useMemo(
  ()=>selectedJob?b.activeMatches.filter(m=>m.job.id===selectedJob.id):[],
  [b.activeMatches,selectedJob],
 );
 const maxStageStanding=useMemo(
  ()=>selectedJob&&selectedJob.standingStages.length?Math.max(...selectedJob.standingStages,1):1,
  [selectedJob],
 );

 const hubFilterOptions=useMemo(
  ()=>[['all',L('全部平原','All hubs')] as const,...BOUNTY_SYNDICATE_ORDER.map(tag=>[tag,syndicateLabel(tag,b.catalog,en)] as const)],
  [b.catalog,en],
 );
 const tierFilterOptions=useMemo(
  ()=>[['all',L('全部等级','All tiers')] as const,...availableTiers.map(t=>[t.key,tierLabel(t.key,en)] as const)],
  [availableTiers,en],
 );
 const rarityFilterOptions=useMemo(
  ()=>[
   ['all',L('全部稀有度','All rarities')] as const,
   ['common',rarityLabel('common',en)] as const,
   ['uncommon',rarityLabel('uncommon',en)] as const,
   ['rare',rarityLabel('rare',en)] as const,
  ],
  [en],
 );
 const availabilityFilterOptions=useMemo(
  ()=>[
   ['all',L('全部状态','All')] as const,
   ['active',L('当前','Current')] as const,
   ['waiting',L('待轮','Wait')] as const,
  ],
  [en],
 );
 const sortFilterOptions=useMemo(
  ()=>[
   ['default',L('默认排序','Default')] as const,
   ['platinum-desc',L('白金高→低','Plat High→Low')] as const,
   ['platinum-asc',L('白金低→高','Plat Low→High')] as const,
  ],
  [en],
 );

 const showRotationControls=view==='active'&&(selectedHub===null||(catalogSyndicate?.rotatesRewards??false));
 const liveTableSyndicate=selectedHub?activeSyndicate:primaryRotatingSyn;

 const challengeSummaryLabel=
  ruleChallengeMode==='any'||selectedModalChallengeGroupCount===0
   ?L('不限','Any')
   :ruleChallengeMode==='exclude'
    ?L(`排除 ${selectedModalChallengeGroupCount} 项`,`Exclude ${selectedModalChallengeGroupCount}`)
    :L(`仅限 ${selectedModalChallengeGroupCount} 项`,`Only ${selectedModalChallengeGroupCount}`);

 return (
  <section className="bountyWorkspace" aria-label={L('赏金面板','Bounties panel')}>
   <header className="bountyTopBar">
    <div className="bountyTopLeft">
     <h1>{L('赏金','Bounties')}</h1>
     {view==='active'&&(
      <BountyCycleStrip
       activeSyndicate={activeSyndicate}
       initialNow={b.now}
       title={catalogSyndicate?(en?catalogSyndicate.hubEn:catalogSyndicate.hubZh):undefined}
       en={en}
      />
     )}
     {b.activeMatches.length>0&&(
      <button
       type="button"
       className="bountyHitPill"
       title={L('跳转查看当前追踪赏金','Jump to current tracked bounty')}
       onClick={()=>{
        const hit=b.activeMatches[0];
        setRotationView('live');
        drillToHub(hit.syndicate.tag,hit.job.tierKey);
       }}
      >
       <span className="bountyDot hit"/>
       {L(`当前 ${b.activeMatches.length}`,`${b.activeMatches.length} Current`)}
      </button>
     )}
     {syncError&&(
      <span className="bountyWarnPill" role="status" title={syncError}>
       <span className="bountyDot warn"/>
       {L('同步异常','Sync err')}
      </span>
     )}
    </div>

    <div className="bountyTopRight">
     <div className="bountyViewTabs" role="tablist" aria-label={L('赏金视图','Bounty views')}>
      <button
       type="button"
       role="tab"
       aria-selected={view==='active'}
       className={'motionTabBtn'+(view==='active'?' selected':'')}
       onClick={()=>onView('active')}
      >
       {view==='active'&&<TabPill layoutId="bounty-view-tabs"/>}
       <span className="motionTabLabel">{L('当前','Active')}</span>
      </button>
      <button
       type="button"
       role="tab"
       aria-selected={view==='subscriptions'}
       className={'motionTabBtn'+(view==='subscriptions'?' selected':'')}
       title={b.activeMatches.length>0?L(`当前 ${b.activeMatches.length}`,`${b.activeMatches.length} Current`):undefined}
       onClick={()=>onView('subscriptions')}
      >
       {view==='subscriptions'&&<TabPill layoutId="bounty-view-tabs"/>}
       <span className="motionTabLabel">{L('追踪','Tracked')}</span>
       {(b.preferences.subscriptions.length>0||b.activeMatches.length>0)&&(
        <small className={b.activeMatches.length>0?'hit':''}>
         {b.activeMatches.length>0?`${b.activeMatches.length}/${b.preferences.subscriptions.length}`:b.preferences.subscriptions.length}
        </small>
       )}
      </button>
     </div>

     <button
      type="button"
      className={'bountyDrawerToggle'+(controlsOpen?' open':'')}
      aria-expanded={controlsOpen}
      aria-label={L('提醒设置与测试','Alerts & tools')}
      title={L('提醒设置与测试','Alerts & tools')}
      onClick={()=>setControlsOpen(open=>!open)}
     >
      <span className={'bountyDot '+(b.preferences.enabled?'live':'muted')}/>
      <MixerHorizontalIcon/>
     </button>
    </div>
   </header>

   <AnimatePresence>
    {controlsOpen&&(
     <m.div key="bounty-control-drawer" className="bountyControlDrawer" {...popoverMotionProps(motion,'bottom')}>
      <label title={L('开启轮换提醒','Enable rotation alerts')}>
       <span>{L('提醒','Alerts')}</span>
       <input
        type="checkbox"
        role="switch"
        disabled={!b.canEdit}
        checked={b.preferences.enabled}
        onChange={()=>void b.toggleEnabled()}
       />
      </label>
      <label title={L('刷出当前追踪项时播放提示音','Play sound when tracked bounty is current')}>
       <span>{L('提示音','Sound')}</span>
       <input
        type="checkbox"
        role="switch"
        disabled={!b.canEdit}
        checked={b.preferences.soundEnabled}
        onChange={()=>void b.toggleSound()}
       />
      </label>
      <button type="button" className="bountyBtn sm" title={soundFeedback||L('试听提示音','Preview sound')} onClick={()=>void handlePreviewSound()}>
       <SpeakerIcon/>
       {L('试听','Sound')}
      </button>
      <button type="button" className="bountyBtn sm primary" title={testNoticeText||L('发送测试提醒','Send test alert')} disabled={!b.canEdit||b.testing} onClick={()=>void handleTestBounty()}>
       <BellIcon/>
       {b.testing?L('发送中','Sending'):L('测试','Test')}
      </button>
      <button type="button" className="bountyBtn sm" title={L('全局通知设置','Global notification settings')} onClick={onSettings}>
       <MixerHorizontalIcon/>
       {L('设置','Settings')}
      </button>
      {(testNoticeText||soundFeedback)&&(
       <span className="bountyStatusBadge live" role="status" title={testNoticeText||soundFeedback}>
        <span className="bountyDot live"/>
        {soundFeedback&&!testNoticeText?L('已播放','Played'):L('已触发','Sent')}
       </span>
      )}
      <span className="bountyTelemetry" title={L('数据来源：Warframe worldState.php 与 browse.wf','Sources: Warframe worldState.php & browse.wf')}>
       worldState{worldSource?.fetchedAt?` · ${new Date(worldSource.fetchedAt).toLocaleTimeString(i18n.language,{hour:'2-digit',minute:'2-digit'})}`:''}
      </span>
     </m.div>
    )}
   </AnimatePresence>

   <div className="bountyScroll" ref={scrollRef}>
    {view==='active'?(
     <AnimatePresence mode="wait" initial={false}>
      {selectedHub===null?(
       <m.div
        key="bounty-overview"
        className="bountyOverviewWrap"
        initial={reduced?false:{opacity:0,x:-12}}
        animate={{opacity:1,x:0}}
        exit={reduced?{opacity:0}:{opacity:0,x:-12}}
        transition={reduced?{duration:0}:{duration:MOTION_DURATIONS.t2Page,ease:MOTION_EASE.outExpo}}
       >
        <div className="bountyRotationToolbar">
         <div className="bountyRotationTabs" role="group" aria-label={L('轮换表','Rotation tables')}>
          {(['A','B','C'] as const).map(rot=>{
           const isLiveTable=liveTableSyndicate?.rotation===rot;
           const isSelected=isLiveTable?rotationView==='live'||rotationView===rot:rotationView===rot;
           return (
            <button
             key={rot}
             type="button"
             className={'motionTabBtn'+(isSelected?' selected':'')}
             title={isLiveTable?L('当前实时轮换表','Current live rotation'):L('切换查看奖励表','Inspect reward table')}
             onClick={()=>setRotationView(isLiveTable?'live':rot)}
            >
             {isSelected&&<TabPill layoutId="bounty-rot-tabs"/>}
             {isLiveTable&&<span className="bountyDot live"/>}
             <span className="motionTabLabel">{L(`表 ${rot}`,`Table ${rot}`)}</span>
            </button>
           );
          })}
         </div>
         {isInspectingInactiveRotation&&(
          <span className="bountyStatusBadge muted">
           <span className="bountyDot muted"/>
           {L('预览','Preview')}
          </span>
         )}
        </div>

        {narmerHighlight&&(
         <section className="bountyNarmerBar" aria-label={L('合一众','Narmer')}>
          <button
           type="button"
           className="bountyNarmerTitle"
           onClick={()=>drillToHub(narmerHighlight.job.syndicate,narmerHighlight.job.tierKey)}
          >
           <img src="/reference/bounties/narmer.png" alt=""/>
           <strong>{L('合一众','Narmer')}</strong>
           <span className="bountyLvPill narmer">
            {narmerHighlight.job.minLevel>0?`LV ${narmerHighlight.job.minLevel}-${narmerHighlight.job.maxLevel}`:'LV 50-70'}
           </span>
          </button>
          <div className="bountyNarmerChips">
           {narmerHighlight.items.map(entry=>{
            const target=featuredTarget(entry);
            const tracked=isTracked(target);
            const hit=isItemHit(entry.syndicate,entry.tierKey,entry.reward);
            const name=formatRewardName(entry.reward,en);
            const price=resolveBountyItemPrice(entry.reward,priceIndex);
            const ownership=resolveBountyRewardOwnership(entry.reward,snapshot,recipeGraph,pendingPhases);
            const priceTag=price.state==='priced'&&price.totalPrice!==null?` · ${formatPlatinum(price.totalPrice)}`:'';
            const chipTip=[`${name} · ${formatChance(entry.reward.chance)}${priceTag}`,...formatOwnershipTooltip(ownership,en)].join(' · ');
            return (
             <button
              key={entry.reward.itemId}
              type="button"
              className={'bountyInlineLootChip'+(tracked?' tracked':'')+(hit?' hit':'')+(ownership.status!=='unknown'&&ownership.status!=='missing'?` state-${ownership.status}`:'')}
              disabled={!b.canEdit}
              aria-pressed={!!tracked}
              title={chipTip}
              onClick={()=>void b.toggleSubscription(target)}
             >
              <RewardThumb reward={entry.reward} itemIcons={b.itemIcons} size="xs" ownership={ownership} en={en}/>
              <span className="bountyChipName">{name}</span>
              <BountyPriceBadge price={price} quantity={entry.reward.quantity} live={bountyPrices.live} en={en} compact/>
             </button>
            );
           })}
          </div>
         </section>
        )}

        <div className="bountyOverviewGrid">
         {displaySyndicates.map(syn=>{
          const hubName=en?syn.hubEn:syn.hubZh;
          const featured=extractHubFeaturedRewards(syn);
          const highlightJobs=pickOverviewJobs(syn);
          const ayaFastJobs=syn.jobs.filter(job=>findBountyJobRecommendation(job)!==null);
          const hubHits=b.activeMatches.filter(m=>m.syndicate.tag===syn.tag).length;
          return (
           <article key={syn.tag} className="bountyHubCard" data-hub={syn.tag}>
            <header className="bountyHubCardHead">
             <button
              type="button"
              className="bountyHubTrigger"
              onClick={()=>drillToHub(syn.tag)}
             >
              <img className="bountyHubEmblem" src={syndicateIconPath(syn.tag)} alt=""/>
              <h2>{hubName}</h2>
              <span className="bountyChevron" aria-hidden="true">›</span>
             </button>
             <div className="bountyHubHeadRight">
              {syn.vaultRotation&&(
               <span className="bountyRotBadge vault" title={L('隔离库当前轮换','Isolation Vault rotation')}>
                {L(`库 ${syn.vaultRotation}`,`Vault ${syn.vaultRotation}`)}
               </span>
              )}
              {hubHits>0&&(
               <span className="bountyHitPill" title={L(`当前 ${hubHits}`,`${hubHits} Current`)}>
                <span className="bountyDot hit"/>
                {hubHits}
               </span>
              )}
             </div>
            </header>

            {featured.items.length>0&&(
             <div className="bountyFeaturedBlock">
              <div className="bountyFeaturedLabel">{en?featured.labelEn:featured.labelZh}</div>
              <div className="bountyChipGrid">
               {featured.items.map(entry=>{
                const target=featuredTarget(entry);
                const tracked=isTracked(target);
                const hit=isItemHit(entry.syndicate,entry.tierKey,entry.reward);
                const chipLabel=formatInlineChipName(entry.reward,en);
                const fullName=itemName({name:entry.reward.en,zh:entry.reward.zh},en);
                const price=resolveBountyItemPrice(entry.reward,priceIndex);
                const ownership=resolveBountyRewardOwnership(entry.reward,snapshot,recipeGraph,pendingPhases);
                const priceTag=price.state==='priced'&&price.totalPrice!==null?` · ${formatPlatinum(price.totalPrice)}`:'';
                const chipTip=[`${tierLabel(entry.tierKey,en)} · ${rarityShortLabel(entry.reward.rarity,en)} · ${fullName} · ${formatChance(entry.reward.chance)}${priceTag}`,...formatOwnershipTooltip(ownership,en)].join(' · ');
                return (
                 <button
                  key={`${entry.tierKey}-${entry.reward.itemId}`}
                  type="button"
                  className={'bountyInlineLootChip'+(tracked?' tracked':'')+(hit?' hit':'')+(ownership.status!=='unknown'&&ownership.status!=='missing'?` state-${ownership.status}`:'')}
                  disabled={!b.canEdit}
                  aria-pressed={!!tracked}
                  title={chipTip}
                  onClick={()=>void b.toggleSubscription(target)}
                 >
                  <RewardThumb reward={entry.reward} itemIcons={b.itemIcons} size="xs" ownership={ownership} en={en}/>
                  <span className="bountyChipName">{chipLabel}</span>
                  <BountyPriceBadge price={price} quantity={entry.reward.quantity} live={bountyPrices.live} en={en} compact/>
                 </button>
                );
               })}
              </div>
             </div>
            )}

            {ayaFastJobs.length>0&&(
             <div className="bountyAyaBanner">
              <span className="bountyAyaBannerLabel">
               <img src="/reference/ui/aya.webp" alt=""/>
               <span>{L('阿耶速刷','Aya Fast')}</span>
              </span>
              <div className="bountyAyaBannerChips">
               {ayaFastJobs.map(job=>{
                const rec=findBountyJobRecommendation(job);
                const jobTitle=rec
                 ?(en?rec.titleEn:rec.titleZh)
                 :cleanBountyTitle(en?job.titleEn:job.titleZh);
                return (
                 <button
                  key={job.id}
                  type="button"
                  className="bountyAyaChip"
                  title={rec?(en?rec.ayaRateLabelEn:rec.ayaRateLabelZh):undefined}
                  onClick={()=>drillToHub(syn.tag,job.tierKey)}
                 >
                  <span>{tierLabel(job.tierKey,en)} · {jobTitle}</span>
                 </button>
                );
               })}
              </div>
             </div>
            )}

            <div className="bountyMiniJobList">
             {highlightJobs.map(job=>{
              const tierText=tierLabel(job.tierKey,en);
              const tierVis=bountyTierVisual(job);
              const titleText=cleanBountyTitle(en?job.titleEn:job.titleZh);
              const jobHit=b.activeMatches.some(m=>m.job.id===job.id);
              const jobRec=findBountyJobRecommendation(job);
              const ch=job.challengeId?b.catalog?.challenges[job.challengeId]:undefined;
              const challengeTitle=ch?(en?ch.en:ch.zh):(en?job.challengeEn:job.challengeZh);
              const challengeDesc=ch?cleanChallengeDesc(en?ch.descEn:ch.descZh):'';
              const jobMission=resolveJobMissionType(job);
              const missionText=jobMission?bountyMissionLabel(jobMission,en):null;
              const hasNarrative=(jobMission||challengeTitle||challengeDesc)&&!['CetusSyndicate','SolarisSyndicate','EntratiSyndicate'].includes(syn.tag);
              const lvText=job.minLevel>0?(job.minLevel===job.maxLevel?`LV ${job.minLevel}`:`LV ${job.minLevel}-${job.maxLevel}`):'';
              return (
               <button
                key={job.id}
                type="button"
                className={'bountyMiniJob'+(jobHit?' hit':'')}
                onClick={()=>drillToHub(syn.tag,job.tierKey)}
               >
                <div className="bountyMiniJobTop">
                 <span className={`bountyTierPill ${tierVis.tone}`}>
                  <img className={'bountyMiniTierIcon'+(tierVis.fullColor?' fullColor':'')} src={tierVis.icon} alt=""/>
                  {tierText}
                  {jobHit&&<span className="bountyDot hit"/>}
                 </span>
                 {titleText!==tierText&&titleText.toLowerCase()!==(missionText??'').toLowerCase()&&<strong className="bountyMiniJobTitle">{titleText}</strong>}
                 {lvText&&<span className={`bountyLvPill ${levelBadgeTone(job)}`}>{lvText}</span>}
                </div>
                {hasNarrative?(
                 <div className="bountyMiniJobMeta">
                  {missionText&&(
                   <span className="bountyMissionBadge">
                    <MissionTypeIcon type={jobMission} syndicate={syn.tag}/>
                    <span>{missionText}</span>
                   </span>
                  )}
                  {challengeTitle&&<span className="bountyChallengeName">{challengeTitle}</span>}
                  {job.allyZh&&<span className="bountyAllyTag">{en?job.allyEn:job.allyZh}</span>}
                 </div>
                ):(
                 (job.standingTotal>0||jobRec)&&(
                  <div className="bountyMiniJobMeta">
                   {job.standingTotal>0&&(
                    <span className="bountyTierStanding">
                     <img src="/reference/ui/standing.svg" alt=""/>
                     {job.standingTotal.toLocaleString()}
                    </span>
                   )}
                   {jobRec&&(
                    <span className="bountyAyaTag" title={en?jobRec.ayaRateLabelEn:jobRec.ayaRateLabelZh}>
                     <img src="/reference/ui/aya.webp" alt=""/>
                     <span>{L('阿耶推荐','Aya Pick')}</span>
                    </span>
                   )}
                  </div>
                 )
                )}
                {hasNarrative&&challengeDesc&&(
                 <div className="bountyObjBranch" title={challengeDesc}>
                  <span>{challengeDesc}</span>
                 </div>
                )}
               </button>
              );
             })}
            </div>
           </article>
          );
         })}
        </div>
       </m.div>
      ):(
       <m.div
        key="bounty-detail"
        className="bountyDetailWrap"
        initial={reduced?false:{opacity:0,x:12}}
        animate={{opacity:1,x:0}}
        exit={reduced?{opacity:0}:{opacity:0,x:12}}
        transition={reduced?{duration:0}:{duration:MOTION_DURATIONS.t2Page,ease:MOTION_EASE.outExpo}}
       >
        <div className="bountyDrillNav">
         <button type="button" className="bountyBackBtn" onClick={()=>setSelectedHub(null)}>
          ‹ {L('一览','Overview')}
         </button>
         <div className="bountyMiniHubStrip" role="tablist" aria-label={L('切换平原','Switch hub')}>
          {BOUNTY_SYNDICATE_ORDER.map(tag=>{
           const syn=displaySyndicates.find(s=>s.tag===tag);
           const hubName=en?syn?.hubEn??tag:syn?.hubZh??tag;
           const hits=b.activeMatches.filter(m=>m.syndicate.tag===tag).length;
           return (
            <button
             key={tag}
             type="button"
             role="tab"
             data-hub={tag}
             aria-selected={selectedHub===tag}
             title={hits>0?L(`当前 ${hits}`,`${hits} Current`):undefined}
             className={'bountyMiniHubBtn'+(selectedHub===tag?' selected':'')+(hits>0?' hasHit':'')}
             onClick={()=>drillToHub(tag)}
            >
             <img src={syndicateIconPath(tag)} alt=""/>
             <span>{hubName}</span>
             {hits>0&&<small>{hits}</small>}
            </button>
           );
          })}
         </div>
        </div>

        {showRotationControls&&(
         <div className="bountyRotationToolbar">
          <div className="bountyRotationTabs" role="group" aria-label={L('轮换表','Rotation tables')}>
           {(['A','B','C'] as const).map(rot=>{
            const isLiveTable=activeSyndicate?.rotation===rot;
            const isSelected=isLiveTable?rotationView==='live'||rotationView===rot:rotationView===rot;
            return (
             <button
              key={rot}
              type="button"
              className={'motionTabBtn'+(isSelected?' selected':'')}
              title={isLiveTable?L('当前实时轮换表','Current live rotation'):L('切换查看奖励表','Inspect reward table')}
              onClick={()=>setRotationView(isLiveTable?'live':rot)}
             >
              {isSelected&&<TabPill layoutId="bounty-rot-tabs"/>}
              {isLiveTable&&<span className="bountyDot live"/>}
              <span className="motionTabLabel">{L(`表 ${rot}`,`Table ${rot}`)}</span>
             </button>
            );
           })}
          </div>
          {activeSyndicate?.vaultRotation&&(
           <span className="bountyRotBadge vault" title={L('隔离库当前轮换','Current Isolation Vault rotation')}>
            {L(`库 ${activeSyndicate.vaultRotation}`,`Vault ${activeSyndicate.vaultRotation}`)}
           </span>
          )}
          {isInspectingInactiveRotation&&(
           <span className="bountyStatusBadge muted">
            <span className="bountyDot muted"/>
            {L('预览','Preview')}
           </span>
          )}
         </div>
        )}

        {displayedJobs.length>0&&selectedJob&&selectedJobGroups?(
         <div className="bountyBoard">
          <div className="bountyTierRail" role="tablist" aria-label={L('赏金等级','Bounty tiers')}>
           {displayedJobs.map(job=>{
            const isSelected=job.tierKey===selectedJob.tierKey;
            const tierName=tierLabel(job.tierKey,en);
            const cleanedTitle=cleanBountyTitle(en?job.titleEn:job.titleZh);
            const showSubtitle=cleanedTitle!==tierName&&cleanedTitle!==job.tierLabelZh&&cleanedTitle!==job.tierLabelEn;
            const jobHit=b.activeMatches.some(m=>m.job.id===job.id);
            const hasTracked=tierHasAnyRule(job);
            const jobRec=findBountyJobRecommendation(job);
            const previews=pickTierPreviewRewards(job.rewards);
            return (
             <button
              key={job.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={'bountyTierItem motionTabBtn'+(isSelected?' selected':'')+(jobHit?' matched':'')}
              onClick={()=>setSelectedTierKey(job.tierKey)}
             >
              {isSelected&&<TabPill layoutId="bounty-tier-indicator" className="motionTierRail"/>}
              <TierMedal job={job}/>
              <div className="bountyTierInfo">
               <div className="bountyTierTop">
                <strong>{tierName}</strong>
                {job.minLevel>0&&(
                 <span className="bountyLevel">Lv {job.minLevel}{job.maxLevel!==job.minLevel?`-${job.maxLevel}`:''}</span>
                )}
                {jobRec&&(
                 <span className="bountyAyaTag" title={en?jobRec.ayaRateLabelEn:jobRec.ayaRateLabelZh}>
                  <img src="/reference/ui/aya.webp" alt=""/>
                  <span>{L('阿耶','Aya')}</span>
                 </span>
                )}
                {(jobHit||hasTracked)&&(
                 <span className={'bountyTierStateDot'+(jobHit?' hit':' tracked')} aria-hidden="true"/>
                )}
               </div>
               {showSubtitle&&(
                <span className="bountyTierName">{cleanedTitle}</span>
               )}
               <div className="bountyTierFoot">
                {job.standingTotal>0&&(
                 <span className="bountyTierStanding">
                  <img src="/reference/ui/standing.svg" alt=""/>
                  {job.standingTotal.toLocaleString()}
                 </span>
                )}
                <div className="bountyMiniLoot">
                 {previews.map(reward=>(
                  <RewardThumb
                   key={reward.itemId}
                   reward={reward}
                   itemIcons={b.itemIcons}
                   size="xs"
                   title={formatRewardName(reward,en)}
                  />
                 ))}
                </div>
               </div>
              </div>
             </button>
            );
           })}
          </div>

          <section className={'bountyDetailPane'+(selectedJobMatches.length>0?' matched':'')} aria-label={tierLabel(selectedJob.tierKey,en)}>
           <header className="bountyDetailHeader">
            <div className="bountyDetailTitleWrap">
             <h2>{cleanBountyTitle(en?selectedJob.titleEn:selectedJob.titleZh)}</h2>
             {(selectedJobMission||selectedJob.allyZh||selectedChallengeTitle)&&(
              <div className="bountyDetailMeta">
               {selectedJobMission&&(
                <span className="bountyTagChip">
                 <MissionTypeIcon type={selectedJobMission} syndicate={selectedJob.syndicate}/>
                 {bountyMissionLabel(selectedJobMission,en)}
                </span>
               )}
               {selectedJob.allyZh&&(
                <span className="bountyTagChip ally">{en?selectedJob.allyEn:selectedJob.allyZh}</span>
               )}
               {selectedChallengeTitle&&(
                selectedJob.challengeId?(
                 <button
                  type="button"
                  className={'bountyTagChip challenge interactive'+(selectedChallengeExcluded?' excluded':'')}
                  disabled={!b.canEdit}
                  aria-pressed={selectedChallengeExcluded}
                  title={[
                   selectedChallengeDesc,
                   selectedChallengeExcluded
                    ?L('点击恢复此挑战','Click to allow this challenge')
                    :L('点击排除此挑战','Click to exclude this challenge'),
                  ].filter(Boolean).join(' · ')}
                  onClick={()=>void handleToggleJobChallengeExclusion(selectedJob)}
                 >
                  <img className="bountyChallengeIcon" src={BOUNTY_CHALLENGE_ICON_PATH} alt="" aria-hidden="true"/>
                  <span className="bountyChallengeText">{selectedChallengeTitle}</span>
                  {selectedChallengeExcluded&&(
                   <em className="bountyChallengeExclBadge">{L('已排除','Excluded')}</em>
                  )}
                 </button>
                ):(
                 <span className="bountyTagChip challenge" title={selectedChallengeDesc||selectedChallengeTitle}>
                  <img className="bountyChallengeIcon" src={BOUNTY_CHALLENGE_ICON_PATH} alt="" aria-hidden="true"/>
                  <span className="bountyChallengeText">{selectedChallengeTitle}</span>
                 </span>
                )
               )}
              </div>
             )}
            </div>

            <div className="bountyDetailActions">
             {selectedJobTarget&&(
              <button
               type="button"
               className={'bountyTrackPill'+(selectedJobTracked?' active':'')}
               disabled={!b.canEdit}
               aria-pressed={!!selectedJobTracked}
               title={L('追踪此档该赏金任务名称','Track this specific bounty task at this tier')}
               onClick={()=>void b.toggleSubscription(selectedJobTarget)}
              >
               <img className="bountyTrackPillImg" src={selectedJobRecommendation?'/reference/ui/aya.webp':BOUNTY_CONTRACT_ICON_PATH} alt="" aria-hidden="true"/>
               {selectedJobTracked?L('已追任务','Task tracked'):L('追此任务','Track task')}
              </button>
             )}
             {selectedModeTarget&&selectedJobMission&&(
              <button
               type="button"
               className={'bountyTrackPill'+(selectedModeTracked?' active':'')}
               disabled={!b.canEdit}
               aria-pressed={!!selectedModeTracked}
               title={L(
                `仅在${tierLabel(selectedJob.tierKey,false)}轮换到「${bountyMissionLabel(selectedJobMission,false)}」时提醒`,
                `Alert only when ${tierLabel(selectedJob.tierKey,true)} rotates to ${bountyMissionLabel(selectedJobMission,true)}`,
               )}
               onClick={()=>void b.toggleSubscription(selectedModeTarget)}
              >
               <MissionTypeIcon type={selectedJobMission} syndicate={selectedJob.syndicate}/>
               {selectedModeTracked
                ?L(`已追 ${tierLabel(selectedJob.tierKey,false)}·${bountyMissionLabel(selectedJobMission,false)}`,`Tracked ${tierLabel(selectedJob.tierKey,true)} · ${bountyMissionLabel(selectedJobMission,true)}`)
                :L(`追 ${tierLabel(selectedJob.tierKey,false)}·${bountyMissionLabel(selectedJobMission,false)}`,`Track ${tierLabel(selectedJob.tierKey,true)} · ${bountyMissionLabel(selectedJobMission,true)}`)}
              </button>
             )}
             {selectedTierTarget&&(!selectedJobMission||selectedTierTracked)&&(
              <button
               type="button"
               className={'bountyTrackPill'+(selectedTierTracked?' active':'')}
               disabled={!b.canEdit}
               aria-pressed={!!selectedTierTracked}
               title={selectedJobMission
                ?L(`移除旧的${tierLabel(selectedJob.tierKey,false)}整档（不限玩法）追踪`,`Remove legacy ${tierLabel(selectedJob.tierKey,true)} all-modes subscription`)
                :L('追踪此档全部赏金','Track entire tier')}
               onClick={()=>void b.toggleSubscription(selectedTierTarget)}
              >
               <BellIcon/>
               {selectedJobMission
                ?L(`取消 ${tierLabel(selectedJob.tierKey,false)}整档`,`Remove ${tierLabel(selectedJob.tierKey,true)} all`)
                :(selectedTierTracked?L('已追整档','Tier tracked'):L('追整档','Track tier'))}
              </button>
             )}
            </div>
           </header>

           {selectedJobRecommendation&&(
            <div className="bountyDetailRecBar" role="note">
             <img src="/reference/ui/aya.webp" alt=""/>
             <div className="bountyDetailRecHead">
              <strong>{L('阿耶速刷推荐','Aya Fast Farm')}</strong>
              <span className="bountyRecPlaystyle">{en?selectedJobRecommendation.playstyleEn:selectedJobRecommendation.playstyleZh}</span>
              {!en&&selectedJobRecommendation.aliasZh&&(
               <span className="bountyRecAlias">{selectedJobRecommendation.aliasZh}</span>
              )}
              <span className="bountyDetailRecRate">
               {en?selectedJobRecommendation.ayaRateLabelEn:selectedJobRecommendation.ayaRateLabelZh}
              </span>
             </div>
            </div>
           )}

           {selectedJob.standingStages.length>0&&(
            <div className="bountyStageStrip">
             <span className="bountyStageTotal" title={selectedJob.standingStages.map((v,i)=>`${L('阶段','S')}${i+1}: ${v}`).join(' / ')}>
              <img src="/reference/ui/standing.svg" alt=""/>
              <strong>
               {selectedJob.syndicate==='ZarimanSyndicate'
                ?`${selectedJob.standingTotal} ${L('羽翎','Quill')}`
                :selectedJob.standingTotal.toLocaleString()}
              </strong>
             </span>
             <div className="bountyStageTicks">
              {selectedJob.standingStages.map((val,idx)=>(
               <div
                key={`${idx}-${val}`}
                className="bountyStageTick"
                style={{flexGrow:Math.max(1,val)}}
                title={`${L('阶段','Stage')} ${idx+1} · ${val.toLocaleString()}`}
               >
                <span style={{width:`${Math.round((val/maxStageStanding)*100)}%`}}/>
               </div>
              ))}
             </div>
            </div>
           )}

           {(()=>{
            const stageOdds=computeBountyStageOdds(b.catalog,selectedJob.jobType,selectedJob.standingStages.length);
            if(!stageOdds)return null;
            return (
             <div className="bountyStageOddsPanel">
              <div className="bountyStageOddsHead">
               <span className="bountyStageOddsLabel">{L('可能阶段概率','Possible Stage Odds')}</span>
               <span className={'bountyStageRiskPill '+(stageOdds.slowStageChance===0?'safe':'slow')}>
                {stageOdds.slowStageChance===0
                 ?L('无长阶段','No slow stages')
                 :L(`长阶段 ${formatStagePct(stageOdds.slowStageChance)} · 均 ${stageOdds.expectedSlowCount.toFixed(1)} 段`,`Slow ${formatStagePct(stageOdds.slowStageChance)} · ~${stageOdds.expectedSlowCount.toFixed(1)}/run`)}
               </span>
              </div>
              <div className="bountyStageOddsList">
               {stageOdds.encounters.map(enc=>{
                const label=en?enc.en:enc.zh;
                const tip=[
                 `${label} · ${formatStagePct(enc.chance)}`,
                 enc.expectedCount>1.01?L(`均 ${enc.expectedCount.toFixed(2)} 次/把`,`~${enc.expectedCount.toFixed(2)}/run`):null,
                 enc.finalChance>0?L(`终段 ${formatStagePct(enc.finalChance)}`,`Final ${formatStagePct(enc.finalChance)}`):null,
                ].filter(Boolean).join(' · ');
                return (
                 <span key={enc.id} className={`bountyStageOddChip pace-${enc.pace}`} title={tip}>
                  <span className={`bountyStagePaceDot ${enc.pace}`}/>
                  <span className="bountyStageOddName">{label}</span>
                  <span className="bountyStageOddPct">{formatStagePct(enc.chance)}</span>
                  {enc.finalChance>0&&(
                   <em className="bountyStageFinalTag">{L('终','F')}</em>
                  )}
                 </span>
                );
               })}
              </div>
             </div>
            );
           })()}

           <div className="bountyRarityGroups">
            {(['rare','uncommon','common'] as const).map((rarity:BountyRarity)=>{
             const list=selectedJobGroups[rarity];
             if(!list.length)return null;
             const rarityTarget:BountySubscriptionTarget={
              syndicate:selectedJob.syndicate,
              tierKey:selectedJob.tierKey,
              rarity,
              itemId:null,
             };
             const rarityTracked=isTracked(rarityTarget);
             return (
              <section key={rarity} className={`bountyRaritySection ${rarity}`}>
               <div className="bountyRarityHead">
                <span className={`bountyRarityDot ${rarity}`}/>
                <strong>{rarityShortLabel(rarity,en)}</strong>
                <span className="bountyRarityCount">{list.length}</span>
                <button
                 type="button"
                 className={'bountyRarityTrackBtn'+(rarityTracked?' active':'')}
                 disabled={!b.canEdit}
                 aria-pressed={!!rarityTracked}
                 title={L('追踪此稀有度整组','Track entire rarity tier')}
                 onClick={()=>void b.toggleSubscription(rarityTarget)}
                >
                 {rarityTracked?L('已追','Tracked'):L('整组','Group')}
                </button>
               </div>

               <div className="bountyLootGrid">
                {list.map((reward,idx)=>{
                 const itemTarget:BountySubscriptionTarget={
                  syndicate:selectedJob.syndicate,
                  tierKey:selectedJob.tierKey,
                  rarity,
                  itemId:reward.itemId,
                  itemNameZh:reward.zh,
                  itemNameEn:reward.en,
                 };
                 const itemTracked=isTracked(itemTarget);
                 const itemHit=selectedJobMatches.some(m=>m.matchedRewards.some(r=>r.itemId===reward.itemId&&r.rarity===rarity));
                 const ownership=resolveBountyRewardOwnership(reward,snapshot,recipeGraph,pendingPhases);
                 const ownBadge=ownershipStatusBadge(ownership,en);
                 const displayName=formatRewardName(reward,en);
                 const price=resolveBountyItemPrice(reward,priceIndex);
                 const barPct=Math.min(100,Math.max(5,reward.finalChance??reward.chance));
                 const chanceTitle=[
                  `${L('基础概率','Base')} ${formatChance(reward.chance)}`,
                  reward.finalChance!==null?`${L('终段概率','Final stage')} ${formatChance(reward.finalChance)}`:null,
                  ...formatOwnershipTooltip(ownership,en),
                 ].filter(Boolean).join(' · ');
                 const tileStateClass=ownership.status!=='unknown'&&ownership.status!=='missing'
                  ?` state-${ownership.status}`
                  :'';
                 return (
                  <article
                   key={`${reward.itemId}-${reward.quantity}-${idx}`}
                   className={'bountyLootTile'+(itemTracked?' tracked':'')+(itemHit?' hit':'')+tileStateClass}
                  >
                   <RewardThumb reward={reward} itemIcons={b.itemIcons} ownership={ownership} en={en}/>
                   <div className="bountyLootInfo">
                    <div className="bountyLootHead">
                     <span className="bountyLootName" title={displayName}>{displayName}</span>
                     <BountyPriceBadge price={price} quantity={reward.quantity} live={bountyPrices.live} en={en}/>
                    </div>
                    <div className="bountyChanceBar" aria-hidden="true">
                     <span className={rarity} style={{width:`${barPct}%`}}/>
                    </div>
                    <span className="bountyLootMeta" title={chanceTitle}>
                     {formatChance(reward.chance)}
                     {reward.finalChance!==null&&` · ${L('终','F')} ${formatChance(reward.finalChance)}`}
                     {ownBadge?(
                      <span className={`bountyOwnPill ${ownBadge.tone}`}>{ownBadge.label}</span>
                     ):(
                      ownership.ownedCount!==null&&ownership.ownedCount===0&&` · ${L('未拥有','0')}`
                     )}
                    </span>
                   </div>
                   <button
                    type="button"
                    className={'bountyLootTrackBtn'+(itemTracked?' active':'')+(itemHit?' hit':'')}
                    disabled={!b.canEdit}
                    aria-pressed={!!itemTracked}
                    aria-label={(itemTracked?L('取消追踪 ','Untrack '):L('追踪 ','Track '))+itemName({name:reward.en,zh:reward.zh},en)}
                    title={itemHit?L('当前','Current'):itemTracked?L('取消追踪','Untrack'):L('追踪','Track')}
                    onClick={()=>void b.toggleSubscription(itemTarget)}
                   >
                    <BellIcon/>
                   </button>
                  </article>
                 );
                })}
               </div>
              </section>
             );
            })}
           </div>
          </section>
         </div>
        ):(
         <div className="bountyEmpty">
          <ClockIcon/>
          <h3>{L('暂无赏金','No bounty data')}</h3>
         </div>
        )}
       </m.div>
      )}
     </AnimatePresence>
    ):(
     <div className="bountyTrackerStack">
      <section className="bountyTrackedPanel">
       <div className="bountySectionHead">
        <div className="bountySectionTitle">
         <h2>{L('已追踪','Tracked')}</h2>
         <span className="bountyCountPill">{b.preferences.subscriptions.length}</span>
        </div>
        <div className="bountyHeadActions">
         <button
          type="button"
          className="bountyBtn sm"
          disabled={!b.canEdit}
          onClick={openImportShareModal}
         >
          {L('导入','Import')}
         </button>
         <button
          type="button"
          className="bountyBtn sm"
          disabled={b.preferences.subscriptions.length===0}
          onClick={()=>void handleCopyShareCode(b.preferences.subscriptions,L('订阅口令已复制','Share code copied'))}
         >
          {L('分享','Share')}
         </button>
         <button
          type="button"
          className="bountyBtn sm primary"
          disabled={!b.canEdit}
          onClick={openCreateRuleModal}
         >
          <PlusIcon/>
          {L('添加规则','Add rule')}
         </button>
        </div>
       </div>

       {b.preferences.subscriptions.length===0?(
        <span className="bountyStatusBadge muted">
         <span className="bountyDot muted"/>
         {L('暂无','None')}
        </span>
       ):(
        <div className="bountySubGrid">
         {b.preferences.subscriptions.map(sub=>{
          const info=describeBountySubscription(sub,b.catalog,en);
          const hits=subscriptionMatchCount(sub.id);
          const subPrice=sub.itemId
           ?resolveBountyItemPrice({itemId:sub.itemId,en:sub.itemNameEn,quantity:1},priceIndex)
           :null;
          const isItemRule=Boolean(sub.itemId);
          const statusLabel=!sub.enabled
           ?L('暂停','Paused')
           :hits>0
            ?(hits>1?L(`当前 ${hits}`,`${hits} Current`):L('当前','Current'))
            :L('待轮','Wait');
          const bodyContent=(
           <>
            <div className="bountySubTop">
             <strong>{info.title}</strong>
             {subPrice&&<BountyPriceBadge price={subPrice} quantity={1} live={bountyPrices.live} en={en}/>}
             <span className={'bountyStatusBadge'+(hits>0?' hit':!sub.enabled?' muted':' wait')}>
              <span className={'bountyDot'+(hits>0?' hit':' muted')}/>
              {statusLabel}
             </span>
            </div>
            <small className="bountySubMeta">{info.subtitle}</small>
           </>
          );
          return (
           <article key={sub.id} className={'bountySubCard'+(hits>0?' hit':'')+(!sub.enabled?' paused':'')}>
            {sub.itemId?(
             <RewardThumb
              reward={{
               itemId:sub.itemId,
               en:sub.itemNameEn??sub.itemId,
               category:inferBountyRewardCategory(sub.itemId,sub.itemNameEn,b.catalog),
               rarity:sub.rarity==='all'?'uncommon':sub.rarity,
              }}
              itemIcons={b.itemIcons}
              size="sm"
             />
            ):(
             <SubscriptionRuleBadge sub={sub}/>
            )}

            {isItemRule?(
             <div className="bountySubBody" title={info.tooltip||undefined}>
              {bodyContent}
             </div>
            ):(
             <button
              type="button"
              className="bountySubBody editable"
              disabled={!b.canEdit}
              title={info.tooltip||L('点击编辑规则','Click to edit rule')}
              onClick={()=>openEditRuleModal(sub)}
             >
              {bodyContent}
             </button>
            )}

            <div className="bountySubActions">
             <button
              type="button"
              className="bountyIconBtn"
              aria-label={L('复制口令 ','Copy code ')+info.title}
              title={L('复制单条口令','Copy rule code')}
              onClick={()=>void handleCopyShareCode([sub],L('单条订阅口令已复制','Rule code copied'))}
             >
              <CopyShareIcon/>
             </button>
             <input
              type="checkbox"
              role="switch"
              aria-label={L('启用或暂停 ','Toggle ')+info.title}
              disabled={!b.canEdit}
              checked={sub.enabled}
              onChange={()=>void b.toggleSubscriptionEnabled(sub.id)}
             />
             <button
              type="button"
              className="bountyIconBtn danger"
              aria-label={L('删除 ','Delete ')+info.title}
              title={L('删除','Delete')}
              disabled={!b.canEdit}
              onClick={()=>void b.removeSubscription(sub.id)}
             >
              <TrashIcon/>
             </button>
            </div>
           </article>
          );
         })}
        </div>
       )}
      </section>

      <section className="bountyRecPanel" aria-label={L('阿耶速刷推荐','Aya Fast Farm Picks')}>
       {(()=>{
        const recStates=BOUNTY_FARMING_RECOMMENDATIONS.map(rec=>({
         rec,
         state:findRecommendationSubscriptionState(b.preferences.subscriptions,rec),
         activeJobs:findActiveRecommendedJobs(b.bounties,rec,b.now),
        }));
        const trackedRecCount=recStates.filter(item=>Boolean(item.state.exact||item.state.coveredBy)).length;
        return (
         <>
          <div className="bountySectionHead">
           <div className="bountySectionTitle">
            <img className="bountyRecHeadIcon" src="/reference/ui/aya.webp" alt=""/>
            <h2>{L('阿耶速刷推荐','Aya Fast Farm Picks')}</h2>
            <span className="bountyCountPill">
             {L(`已追 ${trackedRecCount} / ${recStates.length}`,`${trackedRecCount} / ${recStates.length} tracked`)}
            </span>
           </div>
          </div>

          <div className="bountyRecGroups">
           {BOUNTY_AYA_HUB_ORDER.map(hubMeta=>{
            const groupItems=recStates.filter(item=>item.rec.syndicate===hubMeta.syndicate);
            if(groupItems.length===0)return null;
            return (
             <div key={hubMeta.syndicate} className="bountyRecGroup" data-hub={hubMeta.syndicate}>
              <div className="bountyRecGroupHead">
               <img className="bountyRecHubIcon" src={syndicateIconPath(hubMeta.syndicate)} alt=""/>
               <strong>{syndicateLabel(hubMeta.syndicate,b.catalog,en)}</strong>
               <span className="bountyRecGroupRate">{en?hubMeta.rateSummaryEn:hubMeta.rateSummaryZh}</span>
              </div>
              <div className="bountyRecGrid">
               {groupItems.map(({rec,state,activeJobs})=>{
                const isActive=activeJobs.length>0;
                const isTrackedRec=Boolean(state.exact||state.coveredBy);
                return (
                 <article key={rec.id} data-hub={rec.syndicate} className={'bountyRecCard'+(isActive?' active':'')+(isTrackedRec?' tracked':'')}>
                  <div className="bountyRecTop">
                   <img className="bountyRecIcon" src="/reference/ui/aya.webp" alt=""/>
                   <div className="bountyRecTitleWrap">
                    <div className="bountyRecTitleRow">
                     <strong>{en?rec.titleEn:rec.titleZh}</strong>
                     {!en&&rec.aliasZh&&<span className="bountyRecAlias">{rec.aliasZh}</span>}
                     <span className="bountyRecPlaystyle">{en?rec.playstyleEn:rec.playstyleZh}</span>
                    </div>
                    <small className="bountyRecSub">
                     {rec.tierKeys.map(t=>tierLabel(t,en)).join('/')}
                    </small>
                   </div>
                   {isActive?(
                    <button
                     type="button"
                     className="bountyStatusBadge hit bountyRecLiveBtn"
                     title={L('跳转到当前轮次查看奖励','Open active tier rewards')}
                     onClick={()=>drillToHub(rec.syndicate,activeJobs[0].tierKey)}
                    >
                     <span className="bountyDot hit"/>
                     {`${L('当前','Current')} · ${activeJobs.map(j=>tierLabel(j.tierKey,en)).join('/')}`}
                    </button>
                   ):(
                    <span className="bountyStatusBadge wait">
                     <span className="bountyDot muted"/>
                     {L('待轮','Wait')}
                    </span>
                   )}
                  </div>

                  {(()=>{
                   const recOdds=computeBountyStageOdds(b.catalog,rec.jobType,5);
                   if(!recOdds)return null;
                   const slowEncs=recOdds.encounters.filter(e=>e.pace==='slow');
                   const finalEncs=recOdds.encounters.filter(e=>e.finalChance>0);
                   return (
                    <div className="bountyRecStageOdds">
                     <span className={'bountyStageRiskPill '+(recOdds.slowStageChance===0?'safe':'slow')}>
                      {recOdds.slowStageChance===0
                       ?L('无长阶段','No slow stages')
                       :L(`长阶段 ${formatStagePct(recOdds.slowStageChance)}`,`Slow ${formatStagePct(recOdds.slowStageChance)}`)}
                     </span>
                     {(slowEncs.length>0?slowEncs:finalEncs).map(enc=>(
                      <span key={enc.id} className={`bountyStageOddChip compact pace-${enc.pace}`}>
                       <span className="bountyStageOddName">{en?enc.en:enc.zh}</span>
                       <span className="bountyStageOddPct">{formatStagePct(enc.chance)}</span>
                       {enc.finalChance>0&&<em className="bountyStageFinalTag">{L('终','F')}</em>}
                      </span>
                     ))}
                    </div>
                   );
                  })()}

                  <div className="bountyRecFoot">
                   <span className="bountyRecScope">
                    {en?rec.ayaRateLabelEn:rec.ayaRateLabelZh}
                   </span>
                   {state.exact?(
                    <button
                     type="button"
                     className="bountyBtn sm active"
                     disabled={!b.canEdit}
                     aria-pressed={true}
                     onClick={()=>void b.toggleSubscription(rec.target)}
                    >
                     <BellIcon/>
                     {L('已追踪','Tracked')}
                    </button>
                   ):state.coveredBy?(
                    <button
                     type="button"
                     className="bountyBtn sm active"
                     disabled={!b.canEdit}
                     title={L('已被现有规则覆盖，点击编辑该规则','Covered by an existing rule, click to edit')}
                     onClick={()=>openEditRuleModal(state.coveredBy!)}
                    >
                     <BellIcon/>
                     {L('已覆盖','Covered')}
                    </button>
                   ):(
                    <button
                     type="button"
                     className="bountyBtn sm"
                     disabled={!b.canEdit}
                     aria-pressed={false}
                     onClick={()=>{
                      void b.toggleSubscription(rec.target).then(ok=>{
                       if(ok){
                        showSuccessToast(L(`已追踪：${rec.titleZh}`,`Tracked: ${rec.titleEn}`));
                       }
                      });
                     }}
                    >
                     <BellIcon/>
                     {L('订阅提醒','Track')}
                    </button>
                   )}
                  </div>
                 </article>
                );
               })}
              </div>
             </div>
            );
           })}
          </div>
         </>
        );
       })()}
      </section>

      <details className="bountyAccordion">
       <summary>
        <span>{L('提醒记录','Alert history')}</span>
        <span className="bountyCountPill">{bountyNotifications.length}</span>
       </summary>
       <div className="bountyAccordionBody">
        {bountyNotifications.length===0?(
         <span className="bountyStatusBadge muted">
          <span className="bountyDot muted"/>
          {L('暂无','None')}
         </span>
        ):(
         <div className="bountyNoticeHistory">
          {bountyNotifications.map(n=>(
           <article key={n.id}>
            <div>
             <strong>{n.title}</strong>
             <time>{new Date(n.createdAt).toLocaleString(i18n.language)}</time>
            </div>
            <p>{n.body}</p>
            {n.deliveryError&&<small>{n.deliveryError}</small>}
           </article>
          ))}
         </div>
        )}
       </div>
      </details>

      <section className="bountyExplorerPanel">
       <div className="bountySectionHead">
        <h2>{L('全池检索','All rewards')}</h2>
        <div className="bountySectionCounts">
         {explorerPriceStats&&explorerPriceStats.tradable>0&&explorerPriceStats.priced<explorerPriceStats.tradable&&(
          <span className="bountyCountPill" title={L('warframe.market 实时行情缓存','warframe.market live price cache')}>
           {`${explorerPriceStats.priced}/${explorerPriceStats.tradable} ${L('已报价','Priced')}`}
          </span>
         )}
         <span className="bountyCountPill">{filteredExplorerRows.length}</span>
        </div>
       </div>

       <div className="bountyExplorerFilters">
        <SearchInput
         className="bountySearchBox"
         ariaLabel={L('搜索赏金奖励','Search bounty rewards')}
         clearLabel={L('清空搜索','Clear search')}
         placeholder={L('搜索奖励或拼音','Search')}
         value={filterQuery}
         onChange={value=>{setFilterQuery(value);setShowAllExplorer(false);}}
        />

        <div className="bountyFilterRow">
         <ThemeSelect
          label={L('筛选平原','Filter hub')}
          value={filterSyndicate}
          options={hubFilterOptions}
          onChange={val=>{setFilterSyndicate(val);setFilterTier('all');setShowAllExplorer(false);}}
         />
         <ThemeSelect
          label={L('筛选等级','Filter tier')}
          value={filterTier}
          options={tierFilterOptions}
          onChange={val=>{setFilterTier(val);setShowAllExplorer(false);}}
         />
         <ThemeSelect
          label={L('筛选稀有度','Filter rarity')}
          value={filterRarity}
          options={rarityFilterOptions}
          onChange={val=>{setFilterRarity(val as BountyRarityFilter);setShowAllExplorer(false);}}
         />
         <ThemeSelect
          label={L('筛选当前状态','Filter status')}
          value={filterAvailability}
          options={availabilityFilterOptions}
          onChange={val=>{setFilterAvailability(val as 'all'|'active'|'waiting');setShowAllExplorer(false);}}
         />
         <ThemeSelect
          label={L('按白金排序','Sort by platinum')}
          value={explorerSort}
          options={sortFilterOptions}
          onChange={val=>{setExplorerSort(val as BountySortMode);setShowAllExplorer(false);}}
         />
         <label
          className={'bountyTradableToggle'+(filterTradableOnly?' active':'')}
          title={L('仅显示可在 warframe.market 交易的奖励','Show only rewards tradable on warframe.market')}
         >
          <span>{L('仅可交易','Tradable')}</span>
          <input
           type="checkbox"
           role="switch"
           checked={filterTradableOnly}
           onChange={e=>{setFilterTradableOnly(e.target.checked);setShowAllExplorer(false);}}
          />
         </label>
        </div>

        {(filterSyndicate!=='all'||filterTier!=='all'||filterRarity!=='all')&&(
         <div className="bountyQuickRuleBar">
          <b>{syndicateLabel(filterSyndicate,b.catalog,en)} · {tierLabel(filterTier,en)} · {rarityLabel(filterRarity,en)}</b>
          <button
           type="button"
           className={'bountyBtn sm'+(tierRuleSaved?' active':'')}
           disabled={!b.canEdit}
           onClick={()=>void b.toggleSubscription(tierRuleTarget)}
          >
           <BellIcon/>
           {tierRuleSaved?L('已追','Tracked'):L('追踪筛选','Track filter')}
          </button>
         </div>
        )}
       </div>

       <div className="bountyExplorerList">
        {visibleExplorerRows.map(row=>{
         const target:BountySubscriptionTarget={
          syndicate:row.syndicate,
          tierKey:row.tierKey,
          rarity:row.rarity,
          itemId:row.itemId,
          itemNameZh:row.zh,
          itemNameEn:row.en,
         };
         const saved=isTracked(target);
         const activeRot=b.bounties.find(s=>s.tag===row.syndicate)?.rotation??null;
         const rowPrice=resolveBountyItemPrice(row,priceIndex);
         const ownership=resolveBountyRewardOwnership(row,snapshot,recipeGraph,pendingPhases);
         const ownBadge=ownershipStatusBadge(ownership,en);
         const rowStateClass=ownership.status!=='unknown'&&ownership.status!=='missing'
          ?` state-${ownership.status}`
          :'';
         return (
          <article key={row.key} className={'bountyExplorerRow'+(row.activeNow?' active':'')+(saved?' tracked':'')+rowStateClass}>
           <RewardThumb reward={row} itemIcons={b.itemIcons} size="sm" ownership={ownership} en={en}/>
           <div className="bountyExplorerBody">
            <div className="bountyExplorerTop">
             <strong>{formatRewardName(row,en)}</strong>
             <span className={`bountyRarityPill ${row.rarity}`}>{rarityShortLabel(row.rarity,en)}</span>
             {ownBadge&&<span className={`bountyOwnPill ${ownBadge.tone}`}>{ownBadge.label}</span>}
             {row.rotations.length>0?(
              <div className="bountyRotTags">
               {row.rotations.map(rot=>(
                <span key={rot} className={activeRot===rot&&row.activeNow?'live':''}>
                 {L(`表 ${rot}`,`Rot ${rot}`)}
                </span>
               ))}
              </div>
             ):(
              <span className="bountyFixedTag">{L('固定','Fixed')}</span>
             )}
            </div>
            <small>
             {en?row.hubEn:row.hubZh} · {tierLabel(row.tierKey,en)}
             {row.minLevel>0?` · Lv ${row.minLevel}-${row.maxLevel}`:''}
             {` · ${formatChance(row.chance)}`}
             {row.finalChance!==null?` · ${L('终','F')} ${formatChance(row.finalChance)}`:''}
            </small>
           </div>
           <div className="bountyExplorerActions">
            <BountyPriceBadge price={rowPrice} quantity={row.quantity} live={bountyPrices.live} en={en}/>
            <span className={'bountyStatusBadge'+(row.activeNow?' live':' muted')}>
             <span className={'bountyDot'+(row.activeNow?' live':' muted')}/>
             {row.activeNow?L('当前','Current'):L('待轮','Wait')}
            </span>
            <button
             type="button"
             className={'bountyLootTrackBtn'+(saved?' active':'')}
             disabled={!b.canEdit}
             aria-pressed={!!saved}
             aria-label={(saved?L('取消追踪 ','Untrack '):L('追踪 ','Track '))+formatRewardName(row,en)}
             title={saved?L('取消追踪','Untrack'):L('追踪','Track')}
             onClick={()=>void b.toggleSubscription(target)}
            >
             <BellIcon/>
            </button>
           </div>
          </article>
         );
        })}

        {filteredExplorerRows.length>120&&!showAllExplorer&&(
         <button type="button" className="bountyShowMoreBtn" onClick={()=>setShowAllExplorer(true)}>
          {L(`展开 ${filteredExplorerRows.length}`,`Show ${filteredExplorerRows.length}`)}
         </button>
        )}

        {!filteredExplorerRows.length&&(
         <div className="bountyEmpty">
          <MagnifyingGlassIcon/>
          <h3>{L('无匹配','No matches')}</h3>
          <button type="button" className="bountyBtn sm" onClick={resetExplorerFilters}>
           {L('重置筛选','Reset')}
          </button>
         </div>
        )}
       </div>
      </section>
     </div>
    )}
   </div>

   {typeof document!=='undefined'&&createPortal(
    <>
     <AnimatePresence>
      {ruleModalOpen&&(
       <m.div
        key="bounty-rule-modal"
        className="bountyModalBackdrop"
        style={BOUNTY_MODAL_THEME_VARS}
        {...modalBackdropProps(motion)}
        onMouseDown={e=>{if(e.target===e.currentTarget)setRuleModalOpen(false);}}
       >
      <m.div
       ref={ruleModalRef}
       role="dialog"
       aria-modal="true"
       aria-labelledby="bounty-rule-modal-title"
       className="bountyModalPanel"
       {...modalPanelProps(motion)}
      >
       <header className="bountyModalHead">
        <h3 id="bounty-rule-modal-title">
         {editingRuleId?L('编辑规则','Edit rule'):L('添加规则','Add rule')}
        </h3>
        <button
         type="button"
         className="bountyIconBtn"
         aria-label={L('关闭','Close')}
         onClick={()=>setRuleModalOpen(false)}
        >
         <Cross2Icon/>
        </button>
       </header>

       <div className="bountyModalField">
        <div className="bountyModalFieldLabel">
         <span>{L('平原','Hub')}</span>
        </div>
        <div className="bountyModalChips">
         <button
          type="button"
          className={'bountyModalChip'+(ruleHub==='all'?' on':'')}
          aria-pressed={ruleHub==='all'}
          onClick={()=>handleSelectRuleHub('all')}
         >
          <img className="bountyModalHubIcon" src={BOUNTY_CONTRACT_ICON_PATH} alt=""/>
          <span>{syndicateLabel('all',b.catalog,en)}</span>
         </button>
         {BOUNTY_SYNDICATE_ORDER.map(tag=>(
          <button
           key={tag}
           type="button"
           className={'bountyModalChip'+(ruleHub===tag?' on':'')}
           aria-pressed={ruleHub===tag}
           onClick={()=>handleSelectRuleHub(tag)}
          >
           <img className="bountyModalHubIcon" src={syndicateIconPath(tag)} alt=""/>
           <span>{syndicateLabel(tag,b.catalog,en)}</span>
          </button>
         ))}
        </div>
       </div>

       <div className="bountyModalField">
        <div className="bountyModalFieldLabel">
         <span>{L('等级档位','Tiers')}</span>
         <small>
          {ruleTiers.length>0
           ?L(`已选 ${ruleTiers.length} 档`,`${ruleTiers.length} selected`)
           :L('全部等级','All tiers')}
         </small>
        </div>
        <div className="bountyModalChips">
         {modalTierOptions.map(opt=>{
          const selected=ruleTiers.includes(opt.tierKey);
          return (
           <button
            key={opt.tierKey}
            type="button"
            className={'bountyModalChip'+(selected?' on':'')}
            aria-pressed={selected}
            onClick={()=>toggleRuleTier(opt.tierKey)}
           >
            <TierChipCrest tierKey={opt.tierKey} tierIndex={opt.tierIndex}/>
            <span>{tierLabel(opt.tierKey,en)}</span>
           </button>
          );
         })}
        </div>
       </div>

       {modalJobOptions.length>0&&(
        <div className="bountyModalField">
         <div className="bountyModalFieldLabel">
          <span>{L('指定任务','Specific bounties')}</span>
          <div className="bountyModalLabelActions">
           {(()=>{
            const ayaJobs=recommendedAyaJobTypesForSyndicate(ruleHub);
            if(ayaJobs.length===0)return null;
            return (
             <button
              type="button"
              className="bountyModalQuickFill"
              onClick={fillHubAyaPair}
             >
              <img src="/reference/ui/aya.webp" alt=""/>
              <span>{ayaJobs.length>1?L('填入阿耶双图','Fill Aya pair'):L('填入阿耶推荐','Fill Aya pick')}</span>
             </button>
            );
           })()}
           <small>
            {ruleJobTypes.length>0
             ?L(`已选 ${ruleJobTypes.length} 项`,`${ruleJobTypes.length} selected`)
             :L('不选表示不限','Any if none selected')}
           </small>
          </div>
         </div>
         <div className="bountyModalChips bountyJobChips">
          {modalJobOptions.map(opt=>{
           const selected=ruleJobTypes.includes(opt.jobType);
           const rec=opt.recommendation;
           const tip=rec?(en?rec.ayaRateLabelEn:rec.ayaRateLabelZh):undefined;
           return (
            <button
             key={opt.jobType}
             type="button"
             className={'bountyModalChip'+(selected?' on':'')+(rec?' rec':'')}
             aria-pressed={selected}
             title={tip}
             onClick={()=>toggleRuleJobType(opt.jobType)}
            >
             {rec&&<img className="bountyModalChipIcon" src="/reference/ui/aya.webp" alt=""/>}
             <span>{en?opt.en:opt.zh}</span>
            </button>
           );
          })}
         </div>
        </div>
       )}

       {modalMissionOptions.length>0&&(
        <div className="bountyModalField">
         <div className="bountyModalFieldLabel">
          <span>{L('任务类型','Mission type')}</span>
          <small>
           {ruleModes.length>0
            ?L(`已选 ${ruleModes.length} 项`,`${ruleModes.length} selected`)
            :L('不选表示不限','Any if none selected')}
          </small>
         </div>
         <div className="bountyModalChips">
          {modalMissionOptions.map(mode=>{
           const selected=ruleModes.includes(mode);
           return (
            <button
             key={mode}
             type="button"
             className={'bountyModalChip'+(selected?' on':'')}
             aria-pressed={selected}
             onClick={()=>toggleRuleMode(mode)}
            >
             <MissionTypeIcon type={mode} syndicate={ruleHub}/>
             <span>{bountyMissionLabel(mode,en)}</span>
            </button>
           );
          })}
         </div>
        </div>
       )}

       {modalChallengeGroups.length>0&&(
        <details
         className="bountyChallengeFold"
         open={challengeFoldOpen}
         onToggle={e=>setChallengeFoldOpen(e.currentTarget.open)}
        >
         <summary>
          <span>{L('挑战过滤','Challenge filter')}</span>
          <small>{challengeSummaryLabel}</small>
         </summary>
         <div className="bountyChallengeFoldBody">
          <div className="bountySegGroup" role="group" aria-label={L('挑战过滤模式','Challenge filter mode')}>
           <button
            type="button"
            className={ruleChallengeMode==='any'?'on':''}
            aria-pressed={ruleChallengeMode==='any'}
            onClick={()=>{setRuleChallengeMode('any');setRuleChallengeIds([]);}}
           >
            {L('不限','Any')}
           </button>
           <button
            type="button"
            className={ruleChallengeMode==='exclude'?'on':''}
            aria-pressed={ruleChallengeMode==='exclude'}
            onClick={()=>setRuleChallengeMode('exclude')}
           >
            {L('排除勾选','Exclude')}
           </button>
           <button
            type="button"
            className={ruleChallengeMode==='include'?'on':''}
            aria-pressed={ruleChallengeMode==='include'}
            onClick={()=>setRuleChallengeMode('include')}
           >
            {L('仅限勾选','Only')}
           </button>
          </div>

          <div className="bountyModalChips bountyChallengeChips">
           {modalChallengeGroups.map(group=>{
            const selected=group.challengeIds.some(id=>ruleChallengeIds.includes(id));
            const tip=en?group.descEn:group.descZh;
            const cls=selected?(ruleChallengeMode==='include'?'on':'excl'):'';
            return (
             <button
              key={group.groupKey}
              type="button"
              className={'bountyModalChip'+(cls?` ${cls}`:'')}
              aria-pressed={selected}
              title={tip||undefined}
              onClick={()=>toggleRuleChallengeGroup(group.challengeIds)}
             >
              <span>{en?group.en:group.zh}</span>
             </button>
            );
           })}
          </div>
         </div>
        </details>
       )}

       <footer className="bountyModalFoot">
        <button type="button" className="bountyBtn" onClick={()=>setRuleModalOpen(false)}>
         {L('取消','Cancel')}
        </button>
        <button
         type="button"
         className="bountyBtn primary"
         disabled={!b.canEdit}
         onClick={()=>void handleSaveRule()}
        >
         {L('保存','Save')}
        </button>
       </footer>
      </m.div>
     </m.div>
    )}
   </AnimatePresence>

     <AnimatePresence>
      {importModalOpen&&(
       <m.div
        key="bounty-import-modal"
        className="bountyModalBackdrop"
        style={BOUNTY_MODAL_THEME_VARS}
        {...modalBackdropProps(motion)}
        onMouseDown={e=>{if(e.target===e.currentTarget)setImportModalOpen(false);}}
       >
      <m.div
       ref={importModalRef}
       role="dialog"
       aria-modal="true"
       aria-labelledby="bounty-import-modal-title"
       className="bountyModalPanel compact"
       {...modalPanelProps(motion)}
      >
       <header className="bountyModalHead">
        <h3 id="bounty-import-modal-title">{L('导入订阅口令','Import share code')}</h3>
        <button
         type="button"
         className="bountyIconBtn"
         aria-label={L('关闭','Close')}
         onClick={()=>setImportModalOpen(false)}
        >
         <Cross2Icon/>
        </button>
       </header>

       <textarea
        className="bountyShareTextarea"
        rows={3}
        aria-label={L('订阅口令','Share code')}
        placeholder={L('粘贴包含 TLB1:... 的订阅口令','Paste text containing TLB1:...')}
        value={importText}
        onChange={e=>setImportText(e.target.value)}
       />

       <div
        className={'bountyImportStatus'+(parsedImportRules?.length?' ok':importText.trim()?' err':'')}
        role="status"
       >
        {!importText.trim()
         ?L('粘贴好友分享的 TLB1:... 口令','Paste a friend’s TLB1:... share code')
         :parsedImportRules&&parsedImportRules.length>0
          ?L(`识别到 ${parsedImportRules.length} 条规则`,`Recognized ${parsedImportRules.length} rule(s)`)
          :L('未识别到有效口令','Invalid or empty share code')}
       </div>

       <footer className="bountyModalFoot">
        <button type="button" className="bountyBtn" onClick={()=>setImportModalOpen(false)}>
         {L('取消','Cancel')}
        </button>
        <button
         type="button"
         className="bountyBtn primary"
         disabled={!b.canEdit||!parsedImportRules||parsedImportRules.length===0}
         onClick={()=>void handleConfirmImport()}
        >
         {L('合并导入','Import')}
        </button>
       </footer>
      </m.div>
     </m.div>
      )}
     </AnimatePresence>
    </>,
    document.body,
   )}
  </section>
 );
}
