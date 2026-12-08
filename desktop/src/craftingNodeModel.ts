import type {TreeNode} from './craftingDisplay.ts';
export type CraftingItem={id:string;name:string;zh:string;category?:string;image:string;imageUrl:string;recipe?:{output:number;credits?:number;seconds?:number;parts:{itemId:string;quantity:number;reusable?:boolean}[]}};
export const isMarketResourceRecipe=(recipe?:{parts:{itemId:string}[]})=>!!recipe?.parts.some(part=>part.itemId.endsWith('ResourceBlueprint'));
export const craftingState=(n:TreeNode)=>n.status==='owned'?'owned':n.status==='covered'?'covered':n.status==='craft'||n.status==='craftable'?'craftable':n.status==='unknown'?'unknown':'missing';
export function craftableQuantity(node:TreeNode,items:ReadonlyMap<string,CraftingItem>):number|null{
 if(node.missing===null||node.status==='covered')return null;
 if(node.missing===0)return 0;
 const recipe=items.get(node.itemId)?.recipe;
 if(!recipe||!node.children.length)return 0;
 if(node.children.some(c=>c.allocated===null))return null;
 const batches=Math.ceil(node.missing/recipe.output);
 let available=batches;
 let hasUnknown=false;
 for(const child of node.children){
  const part=recipe.parts.find(p=>p.itemId===child.itemId);
  if(!part)return 0;
  const allocated=child.allocated??0;
  const perBatch=part.reusable?part.quantity:(child.needed/batches);
  const fromAllocated=part.reusable?(allocated>=part.quantity?batches:0):(perBatch<=0?batches:Math.floor(allocated/perBatch));
  if(fromAllocated>=batches)continue;
  const ready=craftableQuantity(child,items);
  if(ready===null){
   hasUnknown=true;
   continue;
  }
  const childAvailable=part.reusable?(allocated+ready>=part.quantity?batches:0):(perBatch<=0?batches:Math.floor((allocated+ready)/perBatch));
  if(childAvailable<available)available=childAvailable;
 }
 if(hasUnknown)return null;
 return Math.min(node.missing,available*recipe.output);
}
export const craftingDuration=(n:number|null|undefined)=>{
 if(n==null)return '—';
 if(n===0)return '0';
 const totalMinutes=Math.ceil(n/60);
 const d=Math.floor(totalMinutes/1440);
 const h=Math.floor((totalMinutes%1440)/60);
 const m=totalMinutes%60;
 return `${d?d+'d ':''}${h?h+'h ':''}${m?m+'m':''}`.trim();
};
export const craftingQuantity=(n:number|null)=>n===null?'—':n>=1000?new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(n):n.toLocaleString();
