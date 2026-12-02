export type Tri='all'|'yes'|'no';
export type Filters={prime:Tri;mastered:Tri;owned:Tri;vaulted:Tri;ready:Tri;enough:Tri;claimable:Tri;crafting:Tri;resurgence:Tri;used:Tri;favorite:Tri;helminth:Tri;shards:Tri;incarnon:Tri};
export const FILTER_KEYS:readonly (keyof Filters)[]=['prime','mastered','owned','vaulted','ready','enough','claimable','crafting','resurgence','used','favorite','helminth','shards','incarnon'];
export const clearFilters=():Filters=>({prime:'all',mastered:'all',owned:'all',vaulted:'all',ready:'all',enough:'all',claimable:'all',crafting:'all',resurgence:'all',used:'all',favorite:'all',helminth:'all',shards:'all',incarnon:'all'});
export type Facts=Record<keyof Filters,boolean|null>;
export function matches(filters:Filters,facts:Facts){return (Object.keys(filters) as (keyof Filters)[]).every(k=>filters[k]==='all'||facts[k]===(filters[k]==='yes'));}
export function toggle(current:Tri,value:Tri):Tri{return current===value?'all':value;}
export function compactCount(value:number|null){if(value===null)return '—';if(value>=1000000)return `${Math.floor(value/100000)/10}M`;if(value>=1000)return `${Math.floor(value/100)/10}K`;return String(value);}

// Foundry enumerates the equipment catalog before joining account ownership.
// Recipes are an optional action, never a prerequisite for listing equipment.
export function inCollectionPage(item:{maxRank:number;recipe?:unknown},page:string){return page==='foundry'?item.maxRank>0||!!item.recipe:page==='mastery'?item.maxRank>0:true;}
export function inCollectionCategory(item:{category:string;id?:string},category:string){if(category==='modular')return /\/Modular|\/SUModular/.test(item.id??'');return category==='all'||(category==='archwing'?['archwing','archgun','archmelee']:category==='pet'?['pet','sentinel','sentinelweapon']:[category]).includes(item.category);}
export function masteredState(maxRank:number,rank:number|null):boolean|null{return maxRank>0&&rank!==null?rank>=maxRank:null;}

export type ActiveFilterEntry={key:keyof Filters;value:'yes'|'no'};
export function activeFilterEntries(filters:Filters):ActiveFilterEntry[]{
 const entries:ActiveFilterEntry[]=[];
 for(const key of FILTER_KEYS){
  const value=filters[key];
  if(value==='yes'||value==='no')entries.push({key,value});
 }
 return entries;
}
export function countActiveFilters(filters:Filters):number{
 return activeFilterEntries(filters).length;
}

export type FoundryFilterDefinition={key:keyof Filters;zh:string;en:string;yesZh?:string;yesEn?:string;noZh?:string;noEn?:string};
export const FOUNDRY_FILTER_DEFINITIONS:readonly FoundryFilterDefinition[]=[
 {key:'prime',zh:'类型',en:'Type',yesZh:'Prime',yesEn:'Prime',noZh:'普通',noEn:'Normal'},
 {key:'mastered',zh:'精通',en:'Mastery',yesZh:'已精通',yesEn:'Mastered',noZh:'未精通',noEn:'Unmastered'},
 {key:'owned',zh:'拥有',en:'Owned'},
 {key:'vaulted',zh:'入库',en:'Vaulted'},
 {key:'ready',zh:'可制造',en:'Ready to build'},
 {key:'enough',zh:'段位满足',en:'Enough mastery'},
 {key:'claimable',zh:'铸造台待领取',en:'Ready to claim',yesZh:'待领取',yesEn:'Claimable',noZh:'非待领取',noEn:'Not claimable'},
 {key:'crafting',zh:'正在锻造',en:'Crafting in Foundry',yesZh:'锻造中',yesEn:'Crafting',noZh:'未在锻造',noEn:'Not crafting'},
 {key:'resurgence',zh:'Prime 重生活动',en:'Prime resurgence'},
 {key:'used',zh:'用于制造',en:'Used for crafting'},
 {key:'favorite',zh:'收藏',en:'Favorite'},
 {key:'helminth',zh:'已被大嘴吞噬',en:'Helminth done'},
 {key:'shards',zh:'装有执刑官源力石',en:'Contains archon shards'},
 {key:'incarnon',zh:'装有灵化之源',en:'Incarnon genesis'},
];

export function foundryFilterChipLabel(key:keyof Filters,value:'yes'|'no',en:boolean):string{
 const def=FOUNDRY_FILTER_DEFINITIONS.find(item=>item.key===key);
 if(!def)return `${key}: ${value}`;
 const customLabel=value==='yes'?(en?def.yesEn:def.yesZh):(en?def.noEn:def.noZh);
 if(customLabel)return customLabel;
 const groupLabel=en?def.en:def.zh;
 const answer=value==='yes'?(en?'Yes':'是'):(en?'No':'否');
 return `${groupLabel}: ${answer}`;
}

export type FoundrySortKey='name'|'ready'|'owned'|'mastered'|'masteryReq';
export type FoundrySortPreferences={order:FoundrySortKey;descending:boolean};
export const foundrySortKey='tennoledger.foundrySort';
export const defaultFoundrySort:FoundrySortPreferences={order:'name',descending:false};
const FOUNDRY_SORT_KEYS:readonly FoundrySortKey[]=['name','ready','owned','mastered','masteryReq'];

export function defaultFoundrySortDescending(order:FoundrySortKey):boolean{
 return order!=='name';
}

export function readFoundrySort(raw:string|null):FoundrySortPreferences{
 try{
  const parsed=JSON.parse(raw??'null');
  const order:FoundrySortKey=FOUNDRY_SORT_KEYS.includes(parsed?.order)?parsed.order:'name';
  const descending=typeof parsed?.descending==='boolean'?parsed.descending:defaultFoundrySortDescending(order);
  return {order,descending};
 }catch{
  return {...defaultFoundrySort};
 }
}

export type FoundrySortItem={
 id:string;
 name:string;
 ready:boolean|null;
 owned:boolean|null;
 mastered:boolean|null;
 masteryReq:number;
};

function foundrySortScore(item:FoundrySortItem,order:Exclude<FoundrySortKey,'name'>):number|null{
 if(order==='masteryReq')return Number.isFinite(item.masteryReq)&&item.masteryReq>=0?item.masteryReq:null;
 const flag=item[order];
 return flag===null?null:flag?1:0;
}

const EN_FOUNDRY_COLLATOR=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
const ZH_FOUNDRY_COLLATOR=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});

export function compareFoundryItems(
 a:FoundrySortItem,
 b:FoundrySortItem,
 options:{order:FoundrySortKey;descending:boolean;en:boolean}
):number{
 const collator=options.en?EN_FOUNDRY_COLLATOR:ZH_FOUNDRY_COLLATOR;
 const byName=()=>collator.compare(a.name,b.name)||a.id.localeCompare(b.id);
 if(options.order==='name'){
  const primary=collator.compare(a.name,b.name);
  if(primary!==0)return options.descending?-primary:primary;
  return a.id.localeCompare(b.id);
 }
 const av=foundrySortScore(a,options.order);
 const bv=foundrySortScore(b,options.order);
 if(av===null||bv===null)return av===bv?byName():av===null?1:-1;
 if(av!==bv)return options.descending?bv-av:av-bv;
 return byName();
}

export type RelicRarity='common'|'uncommon'|'rare'|null;
export function classifyRelicRarity(chance:number,refinement?:string):RelicRarity{
 if(!Number.isFinite(chance)||chance<=0)return null;
 if(refinement==='Radiant'){
  if(chance>=19)return 'uncommon';
  if(chance>=13)return 'common';
  return 'rare';
 }
 if(chance>=19.5)return 'common';
 if(chance>=10)return 'uncommon';
 return 'rare';
}

export function computeTooltipPosition(
 anchor:{left:number;top:number;width:number;height:number;bottom?:number},
 card:{width:number;height:number},
 viewport:{width:number;height:number},
 gap=8,
 margin=8
):{left:number;top:number;placement:'top'|'bottom'}{
 const anchorBottom=anchor.bottom??anchor.top+anchor.height;
 const centeredLeft=anchor.left+anchor.width/2-card.width/2;
 const maxLeft=Math.max(margin,viewport.width-card.width-margin);
 const left=Math.max(margin,Math.min(centeredLeft,maxLeft));
 const aboveTop=anchor.top-card.height-gap;
 const belowTop=anchorBottom+gap;
 const spaceAbove=anchor.top-margin;
 const spaceBelow=viewport.height-anchorBottom-margin;
 const placeBelow=aboveTop<margin&&spaceBelow>spaceAbove;
 const rawTop=placeBelow?belowTop:aboveTop;
 const maxTop=Math.max(margin,viewport.height-card.height-margin);
 const top=Math.max(margin,Math.min(rawTop,maxTop));
 return {left,top,placement:placeBelow?'bottom':'top'};
}
