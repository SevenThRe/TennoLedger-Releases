type NamedItem={id:string;name:string;zh?:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]};
const parts:Record<string,string>={Blueprint:'蓝图',Chassis:'机体',Neuroptics:'头部神经光元',Systems:'系统',Barrel:'枪管',Barrels:'枪管',Receiver:'枪机',Receivers:'枪机',Stock:'枪托',Stocks:'枪托',Blade:'刀刃',Blades:'爪刃',Handle:'握柄',Hilt:'握柄',Guard:'护手',Disc:'圆盘',Chain:'链条',Carapace:'外壳',Cerebrum:'头部',Link:'连接器',String:'弓弦',Grip:'握把','Upper Limb':'上弓臂','Lower Limb':'下弓臂',UpperLimb:'上弓臂',LowerLimb:'下弓臂',Limbs:'弓臂',Ornament:'饰物',Pouch:'袋',Stars:'镖星',Boot:'靴',Gauntlet:'拳套',Head:'头部',Parts:'部件'};
const genericZhParts=new Set(Object.values(parts));
export function cleanItemLabel(value:string){
 const stripped=value.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
 return stripped.replace(/^(\S+(?:\s+Prime)?)\s+\1(?=\s)/,'$1');
}
export function itemName(item:Pick<NamedItem,'name'|'zh'>|undefined,en=false){
 if(!item)return '—';
 if(en)return cleanItemLabel(item.name);
 const translated=item.zh?.trim();
 const raw=translated&&!translated.includes('\uFFFD')?translated:item.name;
 const value=cleanItemLabel(raw);
 return parts[value]??value;
}
/** Qualify generic parts only when their actual recipe owner is unambiguous. */
export function craftingNames(items:ReadonlyMap<string,NamedItem>,en=false,marketNames:Readonly<Record<string,string>>={}){
 const owners=new Map<string,Set<string>>();
 for(const owner of items.values())for(const part of [...(owner.recipe?.parts??[]),...(owner.displayParts??[])]){
  if(part.itemId===owner.id)continue;
  const ids=owners.get(part.itemId)??new Set<string>();ids.add(owner.id);owners.set(part.itemId,ids);
 }
 return (id:string)=>{
  if(marketNames[id])return marketNames[id];
  const item=items.get(id);if(!item)return id.split('/').at(-1)??id;
  const label=itemName(item,en);
  const isBareEn=Object.hasOwn(parts,item.name);
  const isBareZh=!en&&(genericZhParts.has(label)||(item.name==='String'&&label==='鞭绳'));
  if(!isBareEn&&!isBareZh)return label;
  // A full translated component name already identifies its owner.
  if(!en&&!isBareZh&&label!==item.name)return label;
  const candidates=[...(owners.get(id)??[])].map(key=>items.get(key)!).filter(owner=>!Object.hasOwn(parts,owner.name));
  if(candidates.length!==1)return label;
  const owner=itemName(candidates[0],en);
  return owner===label||owner.endsWith(' '+label)?owner:owner+' '+label;
 };
}
export function qualifyPartWithParent(
 partId:string,
 item:Pick<NamedItem,'name'|'zh'>|undefined,
 parent:Pick<NamedItem,'name'|'zh'>|undefined,
 describePart:(id:string)=>string,
 marketLabel:string|undefined,
 en=false,
):string{
 const marketText=marketLabel?cleanItemLabel(marketLabel):'';
 if(marketText&&!marketText.includes('\uFFFD'))return marketText;
 const described=cleanItemLabel(describePart(partId));
 const base=described&&described!=='—'?described:item?itemName(item,en):'';
 if(!parent)return base||(partId.split('/').at(-1)??partId);
 const owner=itemName(parent,en);
 if(!base)return owner;
 const lowerBase=base.toLowerCase();
 const lowerOwner=owner.toLowerCase();
 const ownerEn=cleanItemLabel(parent.name).toLowerCase();
 if(lowerBase.includes(lowerOwner)||(ownerEn&&lowerBase.includes(ownerEn)))return base;
 return cleanItemLabel(`${owner} ${base}`);
}
