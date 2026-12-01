/** Keep recipe slots visible, but never reuse inventory between identical slots. */
export function detailPartRows(parts:readonly {itemId:string;quantity:number}[],counts:Record<string,number>,complete:boolean){
 const consumed=new Map<string,number>();
 return parts.map((part,index)=>{
  const previous=consumed.get(part.itemId)??0;
  const known=counts[part.itemId]??(complete?0:null);
  const available=known===null?null:Math.max(0,known-previous);
  consumed.set(part.itemId,previous+Math.max(0,part.quantity));
  return {...part,key:`${part.itemId}:${index}`,available,sufficient:part.quantity>0&&available!==null&&available>=part.quantity};
 });
}

export type LocalizedItemDetail={
 description?:string;
 passive?:string;
 abilities?:readonly {name?:string;description?:string}[];
};

export function localizeItemDetail<T extends {
 description:string;
 passive?:string;
 abilities?:{name:string;description:string;image:string}[];
}>(detail:T|undefined,zh:LocalizedItemDetail|undefined,en:boolean):T|undefined{
 if(!detail||en||!zh)return detail;
 const abilities=detail.abilities?.map((ability,index)=>{
  const loc=zh.abilities?.[index];
  if(!loc)return ability;
  return {
   ...ability,
   name:loc.name?.trim()||ability.name,
   description:loc.description?.trim()||ability.description,
  };
 });
 return {
  ...detail,
  description:zh.description?.trim()||detail.description,
  passive:zh.passive?.trim()||detail.passive,
  abilities,
 };
}
