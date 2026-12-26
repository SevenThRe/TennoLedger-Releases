import {exactItemName,itemName} from './itemNames.ts';
import {knownItemArtwork} from './artworkModel.ts';
import {fetchJsonCached} from './staticDataCache.ts';

export type VendorOffer={
 itemId:string;
 expiry:string;
 quantity:number;
 prices:{itemId:string;quantity:number}[];
 purchaseLimit:number|null;
 element:string|null;
 bonusPercent:number|null;
};

export type VendorSnapshot={
 id:string;
 capturedAt:string;
 expiry:string|null;
 offers:VendorOffer[];
 error:string|null;
};

export const currencyIds={
 steel:'/Lotus/Types/Items/MiscItems/SteelEssence',
 holokey:'/Lotus/Types/Items/MiscItems/GranumBucks',
 coda:'/Lotus/Types/Items/MiscItems/CodaWeaponBucks',
 pathosClamp:'/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem',
} as const;

// WFCD warframe-worldstate-data 3.18.1 / SteelPathOffering parser epoch 2020-11-16 UTC.
export const steelRotation=[
 {name:'Umbra Forma Blueprint',zh:'Umbra Forma 蓝图',cost:150,match:'Umbra Forma'},
 {name:'50,000 Kuva',zh:'50,000 赤毒',cost:55,match:'Kuva'},
 {name:'Kitgun Riven Mod',zh:'组合枪紫卡',cost:75,match:'Kitgun Riven'},
 {name:'3 × Forma',zh:'3 × Forma',cost:75,match:'Forma'},
 {name:'Zaw Riven Mod',zh:'Zaw 紫卡',cost:75,match:'Zaw Riven'},
 {name:'30,000 Endo',zh:'30,000 内融核心',cost:150,match:'Endo'},
 {name:'Rifle Riven Mod',zh:'步枪紫卡',cost:75,match:'Rifle Riven'},
 {name:'Shotgun Riven Mod',zh:'霰弹枪紫卡',cost:75,match:'Shotgun Riven'},
];
const STEEL_EPOCH=Date.parse('2020-11-16T00:00:00Z');
const STEEL_WEEK_MS=604800000;

export function steelWeek(now:number){
 const index=Math.floor((now-STEEL_EPOCH)/STEEL_WEEK_MS);
 return {
  index:((index%8)+8)%8,
  activation:new Date(STEEL_EPOCH+index*STEEL_WEEK_MS).toISOString(),
  expiry:new Date(STEEL_EPOCH+(index+1)*STEEL_WEEK_MS).toISOString(),
 };
}

export function vendorExpired(v:VendorSnapshot|undefined,now:number){
 return !v?.expiry||!Number.isFinite(Date.parse(v.expiry))||Date.parse(v.expiry)<=now;
}

export function affordable(
 offer:VendorOffer,
 snapshot:{complete:boolean;counts:Record<string,number>}|null,
):boolean|null{
 if(!snapshot)return null;
 let unknown=false;
 for(const p of offer.prices){
  const n=snapshot.counts[p.itemId]??(snapshot.complete?0:null);
  if(n==null)unknown=true;
  else if(n<p.quantity)return false;
 }
 return unknown?null:true;
}

export const TESHIN_WEEKLY_OFFER_FALLBACK:Readonly<Record<string,readonly [string,string,string]>>={
 EvergreenLoginRewardFusionBundle:['30,000 Endo','30,000 内融核心','endo.png'],
 RawModularPistolRandomMod:['Kitgun Riven Mod','组合枪紫卡','rivenIcon.png'],
 RawModularMeleeRandomMod:['Zaw Riven Mod','Zaw 紫卡','rivenIcon.png'],
 RawRifleRandomMod:['Rifle Riven Mod','步枪紫卡','rivenIcon.png'],
 RawShotgunRandomMod:['Shotgun Riven Mod','霰弹枪紫卡','rivenIcon.png'],
};

export type VendorItem={
 id:string;
 name:string;
 zh?:string;
 image?:string;
 imageUrl?:string;
 category?:string;
 mod?:{wikiaThumbnail?:string;cardImage?:string};
};

export type VendorRelicRef={
 id:string;
 name?:string;
 base?:string;
 era?:string;
 refinement?:string;
};

export type VendorProgenitorBonus={element:string;percent:number};

export type VendorInventorySnapshot={
 complete?:boolean;
 counts?:Record<string,number>|null;
 ranks?:Record<string,number>|null;
 progenitorBonuses?:Record<string,VendorProgenitorBonus[]>|null;
};

export type ValenceWeaponStatus={
 ownedCount:number|null;
 owned:boolean;
 rank:number|null;
 maxRank:number;
 mastered:boolean;
 bonuses:VendorProgenitorBonus[];
 topBonus:VendorProgenitorBonus|null;
 isMaxValence:boolean;
};

const GENERIC_BLUEPRINT_IMAGE='/reference/artwork/7103cbbb3146baadbd3ca506.png';
const BARE_PART_NAMES=new Set(['Blueprint','Chassis','Neuroptics','Systems','Barrel','Receiver','Stock','Blade','Handle','Hilt','Guard','Link','Grip','String','Head','Carapace','Cerebrum']);
const RELIC_INTACT_ARTWORK:Record<string,string>={
 Lith:'/reference/relics/RelicLithD.png',
 Meso:'/reference/relics/RelicMesoD.png',
 Neo:'/reference/relics/RelicNeoD.png',
 Axi:'/reference/relics/RelicAxiD.png',
 Requiem:'/reference/relics/RelicImmortalD.png',
};
const RELIC_ERA_ZH:Record<string,string>={
 Lith:'古纪',
 Meso:'前纪',
 Neo:'中纪',
 Axi:'后纪',
 Requiem:'安魂',
};

// Strip only the outer store prefix: some real identifiers contain a nested StoreItems segment.
export const vendorId=(id:string)=>id.replace('/StoreItems/','/');

export function vendorIdCandidates(rawId:string):string[]{
 const strippedOnce=vendorId(rawId);
 const strippedAll=rawId.replaceAll('/StoreItems/','/');
 return [...new Set([strippedOnce,rawId,strippedAll])];
}

export function mergeVendorCatalogs<T extends {id:string;name:string;zh?:string;image?:string;imageUrl?:string;category?:string}>(
 vendorItems:readonly T[],
 catalogItems:readonly T[],
):Map<string,T>{
 const merged=new Map<string,T>();
 for(const item of vendorItems){
  if(item?.id)merged.set(item.id,item);
 }
 for(const cat of catalogItems){
  if(!cat?.id)continue;
  const prev=merged.get(cat.id);
  if(!prev){
   merged.set(cat.id,cat);
   continue;
  }
  const nextZh=cat.zh?.trim()?cat.zh:(prev.zh?.trim()?prev.zh:'');
  const nextName=cat.name&&!BARE_PART_NAMES.has(cat.name)?cat.name:(prev.name||cat.name);
  const catImg=cat.image?.trim()??'';
  const prevImg=prev.image?.trim()??'';
  const nextImage=catImg&&catImg!==GENERIC_BLUEPRINT_IMAGE
   ?catImg
   :(prevImg&&prevImg!==GENERIC_BLUEPRINT_IMAGE?prevImg:(catImg||prevImg));
  const nextImageUrl=cat.imageUrl?.trim()||prev.imageUrl?.trim()||undefined;
  merged.set(cat.id,{
   ...prev,
   ...cat,
   name:nextName,
   zh:nextZh,
   image:nextImage,
   ...(nextImageUrl?{imageUrl:nextImageUrl}:{}),
  });
 }
 return merged;
}

function inferRelicEra(id:string,relic?:VendorRelicRef):string|null{
 if(relic?.era&&RELIC_INTACT_ARTWORK[relic.era])return relic.era;
 const match=/\/T([1-5])VoidProjection/i.exec(id);
 if(!match)return null;
 return ({'1':'Lith','2':'Meso','3':'Neo','4':'Axi','5':'Requiem'})[match[1]]??null;
}

function resolvePrimeFramePair<T extends {id:string;name:string;zh?:string;image?:string;imageUrl?:string;category?:string}>(
 lookup:ReadonlyMap<string,T>,
 rawFrames:string,
):[T,T]|null{
 const framesBySlug=new Map<string,T>();
 for(const item of lookup.values()){
  if(item.category!=='warframe'||!/\bPrime$/i.test(item.name))continue;
  const base=item.name.replace(/\s+Prime$/i,'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  if(base)framesBySlug.set(base,item);
 }
 const target=rawFrames.replace(/[^a-z0-9]/gi,'').toLowerCase();
 for(const [slugA,frameA] of framesBySlug){
  if(!target.startsWith(slugA))continue;
  const rest=target.slice(slugA.length);
  const frameB=framesBySlug.get(rest);
  if(frameB)return [frameA,frameB];
 }
 return null;
}

function resolvePrimeFrameSingle<T extends {id:string;name:string;zh?:string;image?:string;imageUrl?:string;category?:string}>(
 lookup:ReadonlyMap<string,T>,
 rawFrame:string,
):T|null{
 const target=rawFrame.replace(/[^a-z0-9]/gi,'').toLowerCase();
 for(const item of lookup.values()){
  if(item.category!=='warframe'||!/\bPrime$/i.test(item.name))continue;
  const base=item.name.replace(/\s+Prime$/i,'').replace(/[^a-z0-9]/gi,'').toLowerCase();
  if(base===target)return item;
 }
 return null;
}

export function resolveVendorItem<T extends {id:string;name:string;zh?:string;image?:string;imageUrl?:string;category?:string}>(
 lookup:ReadonlyMap<string,T>,
 rawId:string,
 relics?:ReadonlyMap<string,VendorRelicRef>,
):T|undefined{
 const candidates=vendorIdCandidates(rawId);
 for(const candidate of candidates){
  const found=lookup.get(candidate);
  if(found){
   const relic=relics?.get(candidate);
   const era=inferRelicEra(candidate,relic);
   if(era&&!found.image){
    return {...found,image:RELIC_INTACT_ARTWORK[era]};
   }
   return found;
  }
 }

 const canonical=candidates[0];
 const relic=candidates.map(c=>relics?.get(c)).find(Boolean);
 const era=inferRelicEra(canonical,relic);
 if(era){
  const enBase=relic?.base||relic?.name||`${era} Relic`;
  const zhBase=relic?.base
   ?relic.base.replace(new RegExp(`^${era}\\s+`),`${RELIC_ERA_ZH[era]??era} `)+' 遗物'
   :`${RELIC_ERA_ZH[era]??era}遗物`;
  return {
   id:canonical,
   name:enBase,
   zh:zhBase,
   image:RELIC_INTACT_ARTWORK[era],
   category:'other',
  } as T;
 }

 const tail=canonical.split('/').at(-1)??'';
 const singleMatch=/^MPV([A-Za-z0-9]+?)PrimeSinglePack$/.exec(tail);
 if(singleMatch){
  const frame=resolvePrimeFrameSingle(lookup,singleMatch[1]);
  if(frame){
   const frameName=itemName(frame,true);
   const frameZh=itemName(frame,false);
   return {
    id:canonical,
    name:`${frameName} Pack`,
    zh:`${frameZh} 组合包`,
    image:frame.image,
    imageUrl:frame.imageUrl,
    category:'bundle',
   } as T;
  }
 }
 const dualMatch=/^MPV([A-Za-z0-9]+?)PrimeDualPack$/.exec(tail);
 if(dualMatch){
  const pair=resolvePrimeFramePair(lookup,dualMatch[1]);
  if(pair){
   const a=pair[0].name.replace(/\s+Prime$/i,'');
   const b=pair[1].name.replace(/\s+Prime$/i,'');
   return {
    id:canonical,
    name:`${a} & ${b} Prime Dual Pack`,
    zh:`${a} 和 ${b} Prime 双重组合包`,
    image:pair[0].image||pair[1].image,
    imageUrl:pair[0].imageUrl||pair[1].imageUrl,
    category:'bundle',
   } as T;
  }
 }

 for(const candidate of candidates){
  const exactEn=exactItemName(candidate,true);
  const exactZh=exactItemName(candidate,false);
  const knownArt=knownItemArtwork(candidate);
  if(exactEn||knownArt){
   return {
    id:candidate,
    name:exactEn??tail,
    zh:exactZh??'',
    image:knownArt??'',
    category:'other',
   } as T;
  }
 }

 return undefined;
}

export function vendorGroup(item:VendorItem|undefined,id:string){
 if(item?.category==='mod'||id.includes('/Mods/'))return 'mods';
 if(['primary','secondary','melee','archgun','archmelee','amp'].includes(item?.category??''))return 'weapons';
 if(
  item?.category==='cosmetic'
  ||id.includes('/Skins/')
  ||id.includes('/AvatarImages/')
  ||id.includes('/ShipScenes/')
  ||id.includes('/ShipDecos/')
  ||id.includes('/SuitCustomizations/')
 )return 'cosmetics';
 return 'other';
}

function allIdCandidates(rawId:string,resolvedId?:string):string[]{
 const ids=vendorIdCandidates(rawId);
 if(resolvedId){
  for(const c of vendorIdCandidates(resolvedId)){
   if(!ids.includes(c))ids.push(c);
  }
 }
 return ids;
}

export function vendorOwnedCount(
 snapshot:VendorInventorySnapshot|null|undefined,
 rawId:string,
 resolvedId?:string,
):number|null{
 if(!snapshot)return null;
 const counts=snapshot.counts;
 let best:number|null=null;
 if(counts){
  for(const id of allIdCandidates(rawId,resolvedId)){
   const value=counts[id];
   if(typeof value==='number'&&Number.isFinite(value)){
    best=best===null?value:Math.max(best,value);
   }
  }
 }
 if(best!==null)return best;
 return snapshot.complete?0:null;
}

export function resolveValenceWeaponStatus(
 snapshot:VendorInventorySnapshot|null|undefined,
 rawId:string,
 resolvedId?:string,
 maxRank=40,
):ValenceWeaponStatus{
 const ids=allIdCandidates(rawId,resolvedId);
 const ownedCount=vendorOwnedCount(snapshot,rawId,resolvedId);
 const owned=ownedCount!==null&&ownedCount>0;

 let rank:number|null=null;
 const ranks=snapshot?.ranks;
 if(ranks){
  for(const id of ids){
   const value=ranks[id];
   if(typeof value==='number'&&Number.isFinite(value)){
    rank=rank===null?value:Math.max(rank,value);
   }
  }
 }
 const effectiveMaxRank=maxRank>0?maxRank:40;
 const mastered=rank!==null&&rank>=effectiveMaxRank;

 const maxByPair=new Map<string,{element:string;percent:number;count:number}>();
 const sourceBonuses=snapshot?.progenitorBonuses;
 if(sourceBonuses){
  for(const id of ids){
   const list=sourceBonuses[id];
   if(!list?.length)continue;
   const bucketCounts=new Map<string,{element:string;percent:number;count:number}>();
   for(const entry of list){
    if(!entry||typeof entry.element!=='string'||typeof entry.percent!=='number'||!Number.isFinite(entry.percent))continue;
    const key=`${entry.element}:${entry.percent}`;
    const existing=bucketCounts.get(key);
    if(existing)existing.count++;
    else bucketCounts.set(key,{element:entry.element,percent:entry.percent,count:1});
   }
   for(const [key,entry] of bucketCounts){
    const prev=maxByPair.get(key);
    if(!prev||entry.count>prev.count){
     maxByPair.set(key,{element:entry.element,percent:entry.percent,count:entry.count});
    }
   }
  }
 }
 const bonuses:VendorProgenitorBonus[]=[];
 for(const entry of maxByPair.values()){
  for(let i=0;i<entry.count;i++){
   bonuses.push({element:entry.element,percent:entry.percent});
  }
 }
 bonuses.sort((a,b)=>b.percent-a.percent||a.element.localeCompare(b.element));
 const topBonus=bonuses[0]??null;
 return {
  ownedCount,
  owned,
  rank,
  maxRank:effectiveMaxRank,
  mastered,
  bonuses,
  topBonus,
  isMaxValence:topBonus!==null&&topBonus.percent>=59.95,
 };
}

export function formatValencePercent(percent:number):string{
 const rounded=Math.round(percent*10)/10;
 return Number.isInteger(rounded)?`${rounded}%`:`${rounded.toFixed(1)}%`;
}

export function resolveVendorOfferItem<T extends VendorItem>(
 lookup:ReadonlyMap<string,T>,
 itemId:string,
 relics?:ReadonlyMap<string,VendorRelicRef>,
):T{
 const leaf=itemId.split('/').at(-1)??'';
 const override=TESHIN_WEEKLY_OFFER_FALLBACK[leaf];
 if(override){
  return {
   id:itemId,
   name:override[0],
   zh:override[1],
   category:'other',
   image:'/reference/ui/'+override[2],
  } as T;
 }
 return resolveVendorItem(lookup,itemId,relics)??({
  id:itemId,
  name:leaf||itemId,
  zh:'',
  category:'other',
  image:'',
 } as T);
}

export type VendorCatalogBundle<T extends VendorItem=VendorItem>={
 catalogItems:T[];
 lookup:Map<string,T>;
 relics:Map<string,VendorRelicRef>;
};

export async function loadVendorCatalogBundle<T extends VendorItem=VendorItem>():Promise<VendorCatalogBundle<T>>{
 const [vendorDoc,catalogDoc,relicDoc]=await Promise.all([
  fetchJsonCached<{items:T[]}>('/vendor-catalog.json','catalog').catch(()=>({items:[] as T[]})),
  fetchJsonCached<{items:T[]}>('/catalog.json','catalog').catch(()=>({items:[] as T[]})),
  fetchJsonCached<{items:VendorRelicRef[]}>('/relic-catalog.json','catalog').catch(()=>({items:[] as VendorRelicRef[]})),
 ]);
 const catalogItems=catalogDoc.items??[];
 return {
  catalogItems,
  lookup:mergeVendorCatalogs(vendorDoc.items??[],catalogItems),
  relics:new Map((relicDoc.items??[]).map(r=>[r.id,r])),
 };
}
