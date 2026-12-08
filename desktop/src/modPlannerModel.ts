import {modRankOwnership,modUpgradePlan} from './modUpgradePlan.ts';
import {classifyModVariant,isLegacyOrFlawedMod,isObtainableMod} from './modVariantModel.ts';
export type PlannerMod={id:string;category:string;rarity:string;maximumRank:number;rarityMultiplier:number;upgradeSupported:boolean;hidden:boolean;description:string;descriptionZh?:string;levels:{rank:number;text:string;textZh?:string}[];sources:{location:string;chance:number|null;reward?:string|null;rotation?:string|null}[]};
export type ModGoal={id:string;targetRank:number;paused?:boolean};
export type ModPlannerSnapshot={upgradeCountsByRank?:Record<string,Record<string,number>|null>|null;looseUnrankedMods?:Record<string,number|null>|null;favorites?:string[];credits?:number|null;playerProfile?:{endo?:number|null}|null;modUsedBy?:Record<string,string[]>|null};
const MOD_CATEGORY_ZH:Record<string,string>={
 'Warframe Mod':'战甲 MOD',
 'Primary Mod':'主武器 MOD',
 'Secondary Mod':'副武器 MOD',
 'Melee Mod':'近战 MOD',
 'Shotgun Mod':'霰弹枪 MOD',
 'Companion Mod':'同伴 MOD',
 'Stance Mod':'架势 MOD',
 'Posture Mod':'姿态 MOD',
 'Aura':'光环 MOD',
 'Archwing Mod':'Archwing MOD',
 'Arch-Gun Mod':'空战枪械 MOD',
 'Arch-Melee Mod':'空战近战 MOD',
 'Necramech Mod':'殁世机甲 MOD',
 'Railjack Mod':'航道星舰 MOD',
 'Plexus Mod':'星舰中枢 MOD',
 'Parazon Mod':'灭骸之刃 MOD',
 'K-Drive Mod':'K式悬浮板 MOD',
 'Tektolyst Artifact Mod':'构造圣物 MOD',
 'Mod Set Mod':'组合 MOD',
 'Peculiar Mod':'奇特 MOD',
 'Transmutation Mod':'转换 MOD',
};
const MOD_RARITY_ZH:Record<string,string>={
 Common:'常见',
 Uncommon:'罕见',
 Rare:'稀有',
 Legendary:'传说',
 Unknown:'未知',
};
export type ModRarityTone='common'|'uncommon'|'rare'|'legendary'|'unknown';
export type ModAcquisitionKind='star-chart'|'enemy-activity'|'syndicate'|'primed'|'other'|'legacy';
const CONCLAVE_SOURCE_RE=/\bconclave\b/i;
const AUGMENT_MOD_RE=/(?:Augment|DisablePassiveMod)/i;
const PRIMED_MOD_RE=/(?:\/Expert\/|Primed)/i;
export function modCategoryLabel(category:string,en:boolean):string{
 if(en)return category;
 return MOD_CATEGORY_ZH[category]??category;
}
export function modRarityLabel(rarity:string,en:boolean):string{
 if(en)return rarity;
 return MOD_RARITY_ZH[rarity]??rarity;
}
export function modRarityTone(rarity:string):ModRarityTone{
 switch(rarity){
  case 'Common':return 'common';
  case 'Uncommon':return 'uncommon';
  case 'Rare':return 'rare';
  case 'Legendary':return 'legendary';
  default:return 'unknown';
 }
}
export function classifyModAcquisition(mod:Pick<PlannerMod,'id'|'rarity'|'sources'>&{name?:string|null}):ModAcquisitionKind{
 if(isLegacyOrFlawedMod(mod))return 'legacy';
 const usable=(mod.sources??[]).filter(s=>s.location&&!CONCLAVE_SOURCE_RE.test(s.location));
 if(usable.some(s=>s.location.includes('/')))return 'star-chart';
 if(usable.length>0)return 'enemy-activity';
 if(AUGMENT_MOD_RE.test(mod.id))return 'syndicate';
 if(mod.rarity==='Legendary'||PRIMED_MOD_RE.test(mod.id))return 'primed';
 return 'other';
}
export function modAcquisitionLabel(kind:ModAcquisitionKind,en:boolean):string{
 switch(kind){
  case 'star-chart':return en?'Star Chart Drops':'星图节点掉落';
  case 'enemy-activity':return en?'Enemy / Activity':'敌人 / 特殊掉落';
  case 'syndicate':return en?'Syndicate Augment':'集团强化兑换';
  case 'primed':return en?'Baro / Primed':'虚空商人 / 传说';
  case 'legacy':return en?'Legacy / Flawed · Retired':'旧版 / 瑕 · 不可刷取';
  default:return en?'Vendor / Special':'商店 / 特殊 / 交易';
 }
}
export function bestModDropSummary(mod:Pick<PlannerMod,'id'|'rarity'|'sources'>&{name?:string|null}):{location:string;chance:number|null;rotation:string|null}|null{
 if(isLegacyOrFlawedMod(mod))return null;
 const usable=(mod.sources??[]).filter(s=>s.location&&!CONCLAVE_SOURCE_RE.test(s.location));
 if(!usable.length)return null;
 const sorted=[...usable].sort((a,b)=>{
  const aNode=a.location.includes('/')?1:0;
  const bNode=b.location.includes('/')?1:0;
  if(aNode!==bNode)return bNode-aNode;
  return (b.chance??-1)-(a.chance??-1);
 });
 const best=sorted[0];
 return {location:best.location,chance:best.chance??null,rotation:best.rotation??null};
}
export function matchesModProgressFilter(
 mod:{known:boolean;owned:number|null;maxed:number|null},
 progress:string,
 inventoryKnown:boolean,
):boolean{
 if(!progress)return true;
 if(!inventoryKnown){
  if(progress==='owned')return false;
  return true;
 }
 if(!mod.known)return false;
 if(progress==='missing')return mod.owned===0;
 if(progress==='owned')return !!mod.owned&&!mod.maxed;
 return !mod.maxed;
}
export function visiblePlannerMods<T extends {id:string;rarity?:string;hidden:boolean;owned:number|null;favorite:boolean}>(items:readonly T[],includeHidden=false){
 return items.filter(m=>isObtainableMod(m)||(m.owned??0)>0||includeHidden||m.favorite);
}
export {classifyModVariant,isLegacyOrFlawedMod,isObtainableMod};
export function buildModPlan(catalog:readonly PlannerMod[],snapshot:ModPlannerSnapshot|null,request:{useFavorites:boolean;goals:readonly ModGoal[];reservedEndo?:number;reservedCredits?:number},names:ReadonlyMap<string,string>=new Map()){
 if(!request.useFavorites&&request.goals.length>100)throw Error('MOD plan exceeds 100 goals');
 const inventoryKnown=snapshot?.upgradeCountsByRank!=null;
 const items=catalog.map(mod=>({...mod,...modRankOwnership(snapshot?.upgradeCountsByRank,mod.id,mod.maximumRank),favorite:!!snapshot?.favorites?.includes(mod.id)}));
 const byId=new Map(items.map(item=>[item.id,item]));
 const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
 const goals=request.useFavorites?items.filter(item=>item.favorite&&item.upgradeSupported).sort((a,b)=>compare((names.get(a.id)??a.id).toLowerCase(),(names.get(b.id)??b.id).toLowerCase())||compare(a.id,b.id)).map(item=>({id:item.id,targetRank:item.maximumRank})):request.goals;
 const targets=goals.map(goal=>{const item=byId.get(goal.id);return {id:goal.id,currentRank:item?.highestRank??0,targetRank:Number.isSafeInteger(goal.targetRank)?Math.max(0,Math.min(20,goal.targetRank)):NaN,maximumRank:item?.maximumRank??0,rarityMultiplier:item?.rarityMultiplier??0,owned:(item?.owned??0)>0,known:item?.known??false,paused:'paused' in goal?goal.paused:false};});
 const plan=modUpgradePlan(targets,{endo:snapshot?.playerProfile?.endo??null,credits:snapshot?.credits??null,reservedEndo:request.useFavorites?0:request.reservedEndo,reservedCredits:request.useFavorites?0:request.reservedCredits},inventoryKnown);
 return {inventoryKnown,items,plan};
}
