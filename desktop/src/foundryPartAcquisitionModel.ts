import {classifyRelicRarity,type RelicRarity} from './filterModel.ts';
import type {Sources} from './masteryModel.ts';
import {
 MINING_ALT_SOURCE_LABELS,
 MINING_VENDOR_LABELS,
 MINING_ZONE_LABELS,
 RAW_MINERAL_BY_ID,
 type DrillTier,
 type MineralRarity,
 type OpenWorldZone,
 type VeinKind,
} from './miningCatalogModel.ts';
import type {Inventory,Relic} from './relicModel.ts';
import {relicOwned} from './relicAliases.ts';

export type PartAcquisitionKind=
 |'relic'
 |'mining'
 |'resource'
 |'drop'
 |'craftable'
 |'blueprint_non_drop'
 |'unknown';

export type DropSourceKind='bounty'|'planet'|'enemy'|'mission';

export type RawPartDrop={
 location:string;
 chance:number|null;
 reward?:string;
 rotation?:string;
};

export type PartRelicPreviewRow={
 id:string;
 base:string;
 name:string;
 era:string;
 refinement:string;
 chance:number;
 radiantChance:number|null;
 count:number|null;
 countComplete?:boolean;
 vaulted:boolean|null;
 rarity:RelicRarity;
};

export type PartDropPreviewRow={
 key:string;
 locationRaw:string;
 locationLabel:string;
 rotation:string|null;
 chance:number|null;
 reward:string|null;
 sourceKind:DropSourceKind;
};

export type PartMiningPreview={
 zone:OpenWorldZone;
 zoneLabel:string;
 vein:VeinKind;
 veinLabel:string;
 oreColor:'red'|'yellow';
 rarity:MineralRarity;
 drillTier:DrillTier;
 vendorLabel:string;
 altSourceLabels:string[];
};

export type PartRecipeIngredientPreview={
 itemId:string;
 name:string;
 owned:number|null;
 required:number;
 sufficient:boolean;
};

export type PartRecipePreview={
 output:number;
 credits:number;
 seconds:number;
 ingredients:PartRecipeIngredientPreview[];
 totalIngredients:number;
};

export type FoundryPartAcquisitionPreview={
 kind:PartAcquisitionKind;
 kindBadgeZh:string;
 kindBadgeEn:string;
 ownedRelics:PartRelicPreviewRow[];
 totalOwnedRelics:number;
 otherRelics:PartRelicPreviewRow[];
 totalOtherRelics:number;
 mining:PartMiningPreview|null;
 locationHint:string|null;
 drops:PartDropPreviewRow[];
 totalDrops:number;
 recipe:PartRecipePreview|null;
 fallbackHintZh:string|null;
 fallbackHintEn:string|null;
};

export type FoundryPartAcquisitionInput={
 partId:string;
 partNameEn:string;
 partCategory?:string;
 isPrimeParent?:boolean;
 mergedRelics:readonly Relic[];
 relicMappings?:Sources|null;
 snapshot:Pick<Inventory,'counts'|'complete'>|null;
 ownedRelicRows?:readonly PartRelicPreviewRow[];
 itemDrops?:readonly RawPartDrop[];
 resourceDrops?:readonly RawPartDrop[];
 descriptionZh?:string|null;
 descriptionEn?:string|null;
 recipe?:{output:number;credits?:number;seconds?:number;parts:{itemId:string;quantity:number}[]}|null;
 resolveItemName?:(id:string)=>string;
 countOf?:(id:string)=>number|null;
 translateLocation?:(raw:string)=>string;
 en:boolean;
};

const CONCLAVE_RE=/\bconclave\b|lunaro|cephalon capture|team annihilation|\bannihilation\b/i;
const PLACEHOLDER_DROP_RE=/^in-game missions\s*\/\s*vendor offerings$/i;
const RELIC_DROP_LOCATION_RE=/\b(?:lith|meso|neo|axi|requiem|omnia)\s+[a-z]\d+\b/i;
const BOUNTY_LOCATION_RE=/bounty|赏金|tier\s+\d|level\s+\d+\s*-\s*\d+|isolation vault|narmer/i;
const PLANET_OPEN_WORLD_RE=/^(?:earth\/cetus|venus\/orb vallis|deimos\/cambion drift|deimos\/necralisk|zariman|sanctum|h[öo]llvania)/i;
const ROTATION_SUFFIX_RE=/,?\s*Rotation\s+([ABC])\s*$/i;
const BLUEPRINT_HINT_RE=/blueprint|蓝图|总图/i;

export function isLowSignalConclaveDrop(location:string):boolean{
 return CONCLAVE_RE.test(location);
}

export function extractLocationHint(description?:string|null):string|null{
 if(!description)return null;
 const cleaned=description.replace(/<[^>]+>/g,' ').replace(/\r/g,'');
 const zhMatch=cleaned.match(/(?:获取地点|获得地点|掉落地点)[：:]\s*([^\n]+)/);
 if(zhMatch&&zhMatch[1]?.trim()){
  return zhMatch[1].trim().replace(/\s+/g,' ');
 }
 const enMatch=cleaned.match(/(?:Location|Locations)[：:]\s*([^\n]+)/i);
 if(enMatch&&enMatch[1]?.trim()){
  return enMatch[1].trim().replace(/\s+/g,' ');
 }
 return null;
}

export function classifyDropSourceKind(location:string):DropSourceKind{
 if(BOUNTY_LOCATION_RE.test(location))return 'bounty';
 if(PLANET_OPEN_WORLD_RE.test(location))return 'planet';
 if(location.includes('/'))return 'mission';
 return 'enemy';
}

export function buildPartMiningPreview(partId:string,en:boolean):PartMiningPreview|null{
 const meta=RAW_MINERAL_BY_ID.get(partId);
 if(!meta)return null;
 const zoneMeta=MINING_ZONE_LABELS[meta.zone];
 const vendorMeta=MINING_VENDOR_LABELS[meta.vendor];
 const veinLabel=meta.vein==='gem'
  ?(en?'Blue Gem Vein':'蓝色宝石矿脉')
  :zoneMeta.oreColor==='yellow'
   ?(en?'Yellow Ore Vein':'黄色矿石矿脉')
   :(en?'Red Ore Vein':'红色矿石矿脉');
 return {
  zone:meta.zone,
  zoneLabel:en?zoneMeta.en:zoneMeta.zh,
  vein:meta.vein,
  veinLabel,
  oreColor:zoneMeta.oreColor,
  rarity:meta.rarity,
  drillTier:meta.drillTier,
  vendorLabel:en?vendorMeta.en:vendorMeta.zh,
  altSourceLabels:meta.altSources.map(src=>en?MINING_ALT_SOURCE_LABELS[src].en:MINING_ALT_SOURCE_LABELS[src].zh),
 };
}

function collectRewardAliases(partId:string,sources?:Sources|null):Set<string>{
 const ids=new Set<string>([partId]);
 if(!sources?.items)return ids;
 for(const parent of Object.values(sources.items)){
  for(const part of parent.parts){
   if(part.ownedItemId===partId)ids.add(part.itemId);
   if(part.itemId===partId&&part.ownedItemId)ids.add(part.ownedItemId);
  }
 }
 return ids;
}

function buildRelicSections(
 mergedRelics:readonly Relic[],
 partId:string,
 snapshot:Pick<Inventory,'counts'|'complete'>|null,
 relicMappings?:Sources|null,
 precomputedOwned?:readonly PartRelicPreviewRow[],
 ownedLimit=5,
 otherLimit=4,
):{ownedRelics:PartRelicPreviewRow[];totalOwnedRelics:number;otherRelics:PartRelicPreviewRow[];totalOtherRelics:number}{
 const ownedRows:PartRelicPreviewRow[]=precomputedOwned
  ?[...precomputedOwned]
  :[];
 const rewardIds=collectRewardAliases(partId,relicMappings);
 const byBase=new Map<string,{
  intact:Relic|null;
  intactChance:number|null;
  radiantChance:number|null;
  fallback:Relic;
  fallbackChance:number;
  ownedTotal:number;
 }>();

 for(const relic of mergedRelics){
  const reward=relic.rewards.find(r=>rewardIds.has(r.id));
  if(!reward)continue;
  const ownedCount=snapshot?relicOwned(snapshot,relic):null;
  const refLower=relic.refinement.toLowerCase();
  if(!precomputedOwned&&ownedCount!==null&&ownedCount>0){
   ownedRows.push({
    id:relic.id,
    base:relic.base,
    name:relic.base,
    era:relic.era,
    refinement:relic.refinement,
    chance:reward.chance,
    radiantChance:null,
    count:ownedCount,
    vaulted:relic.vaulted??null,
    rarity:classifyRelicRarity(reward.chance,relic.refinement),
   });
  }
  const existing=byBase.get(relic.base);
  if(!existing){
   byBase.set(relic.base,{
    intact:refLower==='intact'?relic:null,
    intactChance:refLower==='intact'?reward.chance:null,
    radiantChance:refLower==='radiant'?reward.chance:null,
    fallback:relic,
    fallbackChance:reward.chance,
    ownedTotal:ownedCount&&ownedCount>0?ownedCount:0,
   });
  }else{
   if(refLower==='intact'){existing.intact=relic;existing.intactChance=reward.chance;}
   if(refLower==='radiant'){existing.radiantChance=reward.chance;}
   if(ownedCount&&ownedCount>0)existing.ownedTotal+=ownedCount;
  }
 }

 ownedRows.sort((a,b)=>(b.count??0)-(a.count??0)||b.chance-a.chance||a.base.localeCompare(b.base));
 const ownedBaseKeys=new Set(ownedRows.map(r=>r.base.toLowerCase()));

 const otherAll:PartRelicPreviewRow[]=[];
 for(const entry of byBase.values()){
  if(entry.ownedTotal>0||ownedBaseKeys.has(entry.fallback.base.toLowerCase()))continue;
  const rep=entry.intact??entry.fallback;
  const chance=entry.intactChance??entry.fallbackChance;
  otherAll.push({
   id:rep.id,
   base:rep.base,
   name:rep.base,
   era:rep.era,
   refinement:rep.refinement,
   chance,
   radiantChance:entry.radiantChance,
   count:0,
   vaulted:rep.vaulted??null,
   rarity:classifyRelicRarity(chance,rep.refinement),
  });
 }

 const vaultRank=(v:boolean|null)=>v===false?0:v===null?1:2;
 otherAll.sort((a,b)=>
  vaultRank(a.vaulted)-vaultRank(b.vaulted)
  ||(b.radiantChance??b.chance)-(a.radiantChance??a.chance)
  ||a.base.localeCompare(b.base)
 );

 return {
  ownedRelics:ownedRows.slice(0,ownedLimit),
  totalOwnedRelics:ownedRows.length,
  otherRelics:otherAll.slice(0,otherLimit),
  totalOtherRelics:otherAll.length,
 };
}

function normalizeChance(value:number|null|undefined):number|null{
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return null;
 return Number(value.toFixed(2));
}

function buildDropSection(
 itemDrops:readonly RawPartDrop[]|undefined,
 resourceDrops:readonly RawPartDrop[]|undefined,
 hasRelics:boolean,
 hasLocationHint:boolean,
 translateLocation:(raw:string)=>string,
 limit=4,
):{drops:PartDropPreviewRow[];totalDrops:number}{
 const combined=[...(itemDrops??[]),...(resourceDrops??[])];
 if(!combined.length)return {drops:[],totalDrops:0};

 const filteredRaw=combined.filter(d=>{
  const loc=(d.location??'').trim();
  if(!loc)return false;
  if(PLACEHOLDER_DROP_RE.test(loc))return false;
  if(hasRelics&&RELIC_DROP_LOCATION_RE.test(loc))return false;
  return true;
 });

 const hasNonConclave=filteredRaw.some(d=>!isLowSignalConclaveDrop(d.location));
 const usable=hasNonConclave||hasLocationHint
  ?filteredRaw.filter(d=>!isLowSignalConclaveDrop(d.location))
  :filteredRaw;

 const dedup=new Map<string,PartDropPreviewRow>();
 for(const raw of usable){
  const trimmed=raw.location.trim();
  const rotMatch=trimmed.match(ROTATION_SUFFIX_RE);
  const rotation=raw.rotation?.trim()||(rotMatch?rotMatch[1].toUpperCase():null);
  const baseLocation=rotMatch?trimmed.replace(ROTATION_SUFFIX_RE,'').trim():trimmed;
  const chance=normalizeChance(raw.chance);
  const key=`${baseLocation.toLowerCase()}::${rotation??''}`;
  const prev=dedup.get(key);
  if(prev&&(prev.chance??-1)>=(chance??-1))continue;
  dedup.set(key,{
   key,
   locationRaw:baseLocation,
   locationLabel:translateLocation(baseLocation),
   rotation,
   chance,
   reward:raw.reward?.trim()||null,
   sourceKind:classifyDropSourceKind(baseLocation),
  });
 }

 const sorted=[...dedup.values()].sort((a,b)=>
  (b.chance??-1)-(a.chance??-1)||a.locationLabel.localeCompare(b.locationLabel)
 );

 return {
  drops:sorted.slice(0,limit),
  totalDrops:sorted.length,
 };
}

export function formatRecipeDuration(seconds:number,en:boolean):string{
 if(!Number.isFinite(seconds)||seconds<=0)return '';
 const totalMins=Math.round(seconds/60);
 if(totalMins<60)return en?`${totalMins}m`:`${totalMins} 分钟`;
 const hours=Math.floor(totalMins/60);
 const mins=totalMins%60;
 if(hours>=24&&hours%24===0&&mins===0){
  const days=hours/24;
  return en?`${days}d`:`${days} 天`;
 }
 return mins>0
  ?(en?`${hours}h ${mins}m`:`${hours} 小时 ${mins} 分`)
  :(en?`${hours}h`:`${hours} 小时`);
}

export function buildFoundryPartAcquisition(input:FoundryPartAcquisitionInput):FoundryPartAcquisitionPreview{
 const translate=input.translateLocation??((s:string)=>s);
 const {ownedRelics,totalOwnedRelics,otherRelics,totalOtherRelics}=buildRelicSections(
  input.mergedRelics,
  input.partId,
  input.snapshot,
  input.relicMappings,
  input.ownedRelicRows,
 );
 const hasRelics=totalOwnedRelics>0||totalOtherRelics>0;
 const mining=buildPartMiningPreview(input.partId,input.en);
 const locationHint=extractLocationHint(input.en?input.descriptionEn:input.descriptionZh)
  ??extractLocationHint(input.en?input.descriptionZh:input.descriptionEn);
 const {drops,totalDrops}=buildDropSection(
  input.itemDrops,
  input.resourceDrops,
  hasRelics,
  Boolean(locationHint),
  translate,
 );

 let recipePreview:PartRecipePreview|null=null;
 if(input.recipe?.parts?.length){
  const ingredients=input.recipe.parts.slice(0,5).map(p=>{
   const owned=input.countOf?input.countOf(p.itemId):null;
   return {
    itemId:p.itemId,
    name:input.resolveItemName?input.resolveItemName(p.itemId):(p.itemId.split('/').at(-1)??p.itemId),
    owned,
    required:p.quantity,
    sufficient:owned!==null&&owned>=p.quantity,
   };
  });
  recipePreview={
   output:input.recipe.output||1,
   credits:input.recipe.credits??0,
   seconds:input.recipe.seconds??0,
   ingredients,
   totalIngredients:input.recipe.parts.length,
  };
 }

 const isBlueprint=BLUEPRINT_HINT_RE.test(input.partNameEn)||input.partId.includes('/Recipes/');

 let kind:PartAcquisitionKind='unknown';
 let kindBadgeZh='部件';
 let kindBadgeEn='Component';

 if(hasRelics){
  kind='relic';
  kindBadgeZh='遗物部件';
  kindBadgeEn='Relic Part';
 }else if(mining){
  kind='mining';
  kindBadgeZh=mining.vein==='gem'?'矿脉宝石':'矿脉矿石';
  kindBadgeEn=mining.vein==='gem'?'Mined Gem':'Mined Ore';
 }else if(locationHint&&isBlueprint){
  kind='blueprint_non_drop';
  kindBadgeZh=input.isPrimeParent?'Prime 蓝图':'声望 / 商店蓝图';
  kindBadgeEn=input.isPrimeParent?'Prime Blueprint':'Vendor / Quest Blueprint';
 }else if(locationHint){
  kind='resource';
  kindBadgeZh='星图资源';
  kindBadgeEn='Star Chart Resource';
 }else if(drops.length>0){
  kind='drop';
  kindBadgeZh=drops[0].sourceKind==='bounty'?'赏金掉落':drops[0].sourceKind==='enemy'?'敌人 / Boss 掉落':'任务掉落';
  kindBadgeEn=drops[0].sourceKind==='bounty'?'Bounty Drop':drops[0].sourceKind==='enemy'?'Enemy / Boss Drop':'Mission Drop';
 }else if(recipePreview){
  kind='craftable';
  kindBadgeZh='可铸造组件';
  kindBadgeEn='Craftable Part';
 }else if(isBlueprint){
  kind='blueprint_non_drop';
  kindBadgeZh=input.isPrimeParent?'Prime 蓝图':'商店 / 任务蓝图';
  kindBadgeEn=input.isPrimeParent?'Prime Blueprint':'Market / Quest Blueprint';
 }

 const hasAnyDirectSource=hasRelics||Boolean(mining)||Boolean(locationHint)||drops.length>0||Boolean(recipePreview);
 const fallbackHintZh=hasAnyDirectSource
  ?null
  :kind==='blueprint_non_drop'
   ?'非随机掉落件 · 通常来自游戏内商店（星币购买）、氏族道场实验室、系列任务奖励或集团 / 西玛里斯声望兑换。'
   :'本地掉落表暂无记录 · 可通过下方 Wiki 或查看详情确认具体获取方式（商店 / 集团 / 活动 / 特殊任务）。';
 const fallbackHintEn=hasAnyDirectSource
  ?null
  :kind==='blueprint_non_drop'
   ?'Not a random drop · Usually obtained via the in-game Market (Credits), Clan Dojo Labs, Quest rewards, or Syndicate / Simaris offerings.'
   :'No drop-table entry locally · Check Wiki or Details below for Market, Syndicate, Event, or Quest acquisition.';

 return {
  kind,
  kindBadgeZh,
  kindBadgeEn,
  ownedRelics,
  totalOwnedRelics,
  otherRelics,
  totalOtherRelics,
  mining,
  locationHint,
  drops,
  totalDrops,
  recipe:recipePreview,
  fallbackHintZh,
  fallbackHintEn,
 };
}

export type FoundryTradeCatalogItem={
 id:string;
 recipe?:{parts:{itemId:string}[]};
 displayParts?:{itemId:string}[];
};

export type FoundryTradePriceRow={
 slug:string;
 gameRef?:string;
 minimumSell?:number|null;
 unitPrice?:number|null;
};

export function resolveFoundryTradeData(params:{
 items:readonly FoundryTradeCatalogItem[];
 baseSlugs:Readonly<Record<string,string>>;
 priceRows:readonly FoundryTradePriceRow[];
 liquidityBySlug?:ReadonlyMap<string,{minR0:number|null}>;
}):{tradeSlugs:Record<string,string>;prices:Record<string,number>}{
 const {items,baseSlugs,priceRows,liquidityBySlug}=params;
 const byId=new Map(items.map(i=>[i.id,i]));
 const priceBySlug=new Map<string,number>();
 for(const row of priceRows){
  const liqPrice=liquidityBySlug?.get(row.slug)?.minR0;
  const price=liqPrice??row.minimumSell??row.unitPrice??null;
  if(typeof price==='number'&&Number.isFinite(price)){
   priceBySlug.set(row.slug,price);
  }
 }

 const resolveSlug=(id:string):string|undefined=>{
  if(Object.hasOwn(baseSlugs,id)&&baseSlugs[id])return baseSlugs[id];
  if(id.endsWith('Component')){
   const bpId=id.slice(0,-'Component'.length)+'Blueprint';
   if(Object.hasOwn(baseSlugs,bpId)&&baseSlugs[bpId])return baseSlugs[bpId];
  }
  const item=byId.get(id);
  for(const part of item?.recipe?.parts??[]){
   if(part.itemId.endsWith('Blueprint')&&Object.hasOwn(baseSlugs,part.itemId)&&baseSlugs[part.itemId]){
    return baseSlugs[part.itemId];
   }
  }
  return undefined;
 };

 const tradeSlugs:Record<string,string>={...baseSlugs};
 const prices:Record<string,number>={};

 const record=(id:string)=>{
  const slug=resolveSlug(id);
  if(!slug)return;
  tradeSlugs[id]=slug;
  const price=priceBySlug.get(slug);
  if(price!=null)prices[id]=price;
 };

 for(const id of Object.keys(baseSlugs))record(id);
 for(const item of items){
  record(item.id);
  for(const part of item.displayParts??[])record(part.itemId);
  for(const part of item.recipe?.parts??[])record(part.itemId);
 }

 return {tradeSlugs,prices};
}
