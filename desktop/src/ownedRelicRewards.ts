import {owned,type Relic,type Inventory} from './relicModel.ts';
import type {Sources} from './masteryModel.ts';
export type RelicSource={id:string;name:string;era:string;refinement:string;count:number;countComplete?:boolean;chance:number};
export function builtComponentIdsByReward(sources?:Sources|null):Map<string,string[]>{
 const result=new Map<string,Set<string>>();
 for(const parent of Object.values(sources?.items??{}))for(const part of parent.parts){
  if(!part.ownedItemId||part.ownedItemId===part.itemId)continue;
  const ids=result.get(part.itemId)??new Set<string>();ids.add(part.ownedItemId);result.set(part.itemId,ids);
 }
 return new Map([...result].map(([id,ids])=>[id,[...ids]]));
}
export function rewardOwnedCount(inventory:Pick<Inventory,'counts'|'complete'|'missingOwnedGroups'>|null|undefined,itemId:string,builtIds?:ReadonlyMap<string,readonly string[]>|null):number|null{
 if(!inventory)return null;
 const ids=[itemId,...(builtIds?.get(itemId)??[])];
 let total=0,known=false;
 for(const id of ids){
  const n=owned(inventory as Inventory,id);
  if(n!==null){total+=n;known=true;}
 }
 return known?total:null;
}
export function ownedRelicRewards(relics:Relic[],inventory:Inventory|null,sources?:Sources|null):Map<string,RelicSource[]>{
 const result=new Map<string,RelicSource[]>();
 if(!inventory)return result;
 const built=builtComponentIdsByReward(sources);
 for(const relic of relics){
 const counts=[...new Set([relic.id,...relic.aliases??[]])].map(id=>inventory.counts[id]??(inventory.complete?0:null));
 if(counts.some(n=>n!==null&&(!Number.isSafeInteger(n)||n<0)))continue;
 const countComplete=counts.every(n=>n!==null);
 const count=counts.reduce<number>((total,n)=>total+(n??0),0);
 if(!Number.isSafeInteger(count)||count<=0)continue;
 for(const reward of relic.rewards){if(!Number.isFinite(reward.chance)||reward.chance<=0)continue;for(const id of new Set([reward.id,...built.get(reward.id)??[]])){const rows=result.get(id)??[];const existing=rows.find(r=>r.id===relic.id);if(existing)existing.chance=Number((existing.chance+reward.chance).toFixed(4));else rows.push({id:relic.id,name:relic.base,era:relic.era,refinement:relic.refinement,count,countComplete,chance:reward.chance});result.set(id,rows);}}}
 for(const rows of result.values())rows.sort((a,b)=>b.chance-a.chance||a.name.localeCompare(b.name));
 return result;
}
