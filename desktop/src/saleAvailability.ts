import {saleSnapshot} from './saleSnapshot.ts';
import {applyListingReservations} from './saleListings.ts';
import {saleOrderParts,type SaleMarketItem,type SaleMarketOrder,type SaleSet} from './saleOrderParts.ts';
import type {SaleRecipe,CraftStock} from './saleCrafting.ts';
import type {DemandSnapshot} from './resourceDemand.ts';
import type {InventorySet} from './inventorySetsModel.ts';
type Item={id:string;name:string;maxRank?:number};
type Sources={marketSlugs:Record<string,string>;items:Record<string,{parts:{itemId:string;quantity:number}[]}>};
const slug=(name:string)=>name.replace(/&/g,' and ').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');

function buildSaleSets(
 items:ReadonlyMap<string,Item>,
 recipes:readonly SaleRecipe[]|null,
 sources:Sources|null,
 inventorySets?:readonly InventorySet[]|null,
):SaleSet[]|null{
 if(!sources&&!inventorySets?.length)return null;
 const bySlug=new Map<string,SaleSet>();
 const add=(entry:SaleSet)=>{
  if(!entry.slug||bySlug.has(entry.slug))return;
  bySlug.set(entry.slug,entry);
 };
 for(const s of inventorySets??[]){
  if(!s.slug||!s.parts?.length)continue;
  add({
   id:s.parentId??s.id,
   slug:s.slug,
   parts:s.parts.map(p=>({
    itemId:p.itemId,
    quantity:p.quantity,
    slug:p.slug??sources?.marketSlugs[p.itemId]??(items.has(p.itemId)?slug(items.get(p.itemId)!.name):undefined),
   })),
  });
 }
 if(sources){
  for(const [id,row] of Object.entries(sources.items)){
   const base=slug(items.get(id)?.name??'');
   if(!base)continue;
   add({
    id,
    slug:base+'_set',
    parts:row.parts.map(p=>({
     ...p,
     slug:sources.marketSlugs[p.itemId]??(items.has(p.itemId)?slug(items.get(p.itemId)!.name):undefined),
    })),
   });
  }
  for(const recipe of recipes??[]){
   const base=slug(recipe.name||items.get(recipe.id)?.name||'');
   if(!base||bySlug.has(base+'_set'))continue;
   const tracked=(recipe.components??[])
    .filter(c=>!!sources.marketSlugs[c.id])
    .map(c=>({itemId:c.id,quantity:c.needed,slug:sources.marketSlugs[c.id]}));
   if(tracked.length>0){
    add({id:recipe.id,slug:base+'_set',parts:tracked});
   }
  }
 }
 return [...bySlug.values()];
}

/** Compose captured stock, crafting requirements and account orders; performs no writes. */
export function saleAvailability<T extends CraftStock>(rows:readonly T[],catalog:readonly Item[],recipes:readonly SaleRecipe[]|null,sources:Sources|null,snapshot:DemandSnapshot|null,market:readonly SaleMarketItem[]|null,orders:readonly SaleMarketOrder[]|null,onlyFavorites=false,inventorySets?:readonly InventorySet[]|null){
 const items=new Map(catalog.map(i=>[i.id,i]));
 const identities=rows.map(r=>({id:r.id,slug:sources?.marketSlugs[r.id]??(items.has(r.id)?slug(items.get(r.id)!.name):undefined)}));
 const sets=buildSaleSets(items,recipes,sources,inventorySets);
 const reserved=saleSnapshot(rows,recipes,items,snapshot,onlyFavorites);
 return applyListingReservations(reserved,orders,saleOrderParts(identities,market,sets));
}
