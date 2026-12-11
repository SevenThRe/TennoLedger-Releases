import {reserveCraftingStock,type CraftStock,type SaleRecipe} from './saleCrafting.ts';
import {craftingProgress} from './craftingProgress.ts';
import {isInventoryAvailable,type DemandSnapshot} from './resourceDemand.ts';

type SaleItem={id:string;maxRank?:number};
/** Reference InventoryHelpers completion rules, with explicit unknown capture states. */
export function saleGoalCompleted(id:string,items:ReadonlyMap<string,SaleItem>,snapshot:DemandSnapshot|null,onlyFavorites:boolean):boolean|null{
 if(onlyFavorites){
  if(!Array.isArray(snapshot?.favorites))return null;
  if(!snapshot.favorites.includes(id))return true;
 }
 const item=items.get(id);if(!item)return null;
 const state=craftingProgress(item,snapshot);
 if(state.owned!==null&&state.owned>0)return true;
 if(!onlyFavorites&&state.mastered===true)return true;
 if(state.owned===null||(!onlyFavorites&&state.mastered===null))return null;
 return false;
}

export function saleSnapshot<T extends CraftStock>(rows:readonly T[],recipes:readonly SaleRecipe[]|null,items:ReadonlyMap<string,SaleItem>,snapshot:DemandSnapshot|null,onlyFavorites=false){
 const queue=snapshot?.pendingRecipes;
 const queueKnown=queue!=null&&Object.entries(queue).every(([id,n])=>!!id&&Number.isSafeInteger(n)&&n>0);
 const pendingCounts=queueKnown?new Map<string,number>(Object.entries(queue!)):null;
 const pending=pendingCounts?new Set(pendingCounts.keys()):null;
 // Deduct all queued copies per pending blueprint ID across rows without mutating the snapshot.
 const remaining=new Map<string,number>(pendingCounts??[]);
 const available=rows.map(row=>{
  const rem=remaining.get(row.id)??0;
  if(rem<=0||row.owned<=0)return {...row};
  const take=Math.min(row.owned,rem);
  remaining.set(row.id,rem-take);
  return {...row,owned:row.owned-take};
 });
 const inventoryAvailable=isInventoryAvailable(snapshot);
 const count=(id:string)=>{
  const n=snapshot?.counts[id];
  return n===undefined?(inventoryAvailable?0:null):Number.isSafeInteger(n)&&n>=0?n:null;
 };
 return reserveCraftingStock(available,inventoryAvailable?recipes:null,r=>saleGoalCompleted(r.id,items,snapshot,onlyFavorites),count,pending,pendingCounts);
}
