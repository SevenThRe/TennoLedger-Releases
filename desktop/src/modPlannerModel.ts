import {modRankOwnership,modUpgradePlan} from './modUpgradePlan.ts';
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
export function visiblePlannerMods<T extends {hidden:boolean;owned:number|null;favorite:boolean}>(items:readonly T[],includeHidden=false){
 return items.filter(m=>!m.hidden||(m.owned??0)>0||includeHidden||m.favorite);
}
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
