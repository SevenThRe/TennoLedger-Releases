import type {Relic} from './relicModel.ts';
export const refinementOrder=['Intact','Exceptional','Flawless','Radiant'];
export function relicRewardTiers(active:Relic,variants:Relic[]){
 // Radiant silver rewards (20%) exceed bronze rewards (16.67%): do not rank
 // rarity from the currently selected refinement's probability.
 const intact=variants.find(r=>r.base===active.base&&r.refinement==='Intact');
 const queues=new Map<string,number[]>();
 for(const r of intact?.rewards??[]){const list=queues.get(r.id)??[];list.push(r.chance);queues.set(r.id,list);}
 const sameOrder=intact?.rewards.length===active.rewards.length&&active.rewards.every((r,idx)=>intact.rewards[idx]?.id===r.id);
 return active.rewards.map((r,idx)=>{const chance=sameOrder?intact!.rewards[idx].chance:queues.get(r.id)?.shift();return {...r,tier:chance==null?-1:chance>=20?0:chance>=10?1:2};}).sort((a,b)=>a.tier-b.tier);
}
export function relicDucatValues(relic:Relic){return Object.fromEntries(relic.rewards.map(r=>[r.id,r.ducats??(r.id==='/Lotus/Types/Recipes/Components/FormaBlueprint'?0:null)]));}
