import {appendModVariantLabel} from './modVariantModel.ts';
type NamedItem={id:string;name:string;zh?:string;recipe?:{parts:{itemId:string}[]};displayParts?:{itemId:string}[]};
const parts:Record<string,string>={Blueprint:'蓝图',Chassis:'机体',Neuroptics:'头部神经光元',Systems:'系统',Barrel:'枪管',Barrels:'枪管',Receiver:'枪机',Receivers:'枪机',Stock:'枪托',Stocks:'枪托',Blade:'刀刃',Blades:'爪刃',Handle:'握柄',Hilt:'握柄',Guard:'护手',Disc:'圆盘',Chain:'链条',Carapace:'外壳',Cerebrum:'头部',Link:'连接器',String:'弓弦',Grip:'握把','Upper Limb':'上弓臂','Lower Limb':'下弓臂',UpperLimb:'上弓臂',LowerLimb:'下弓臂',Limbs:'弓臂',Ornament:'饰物',Pouch:'袋',Stars:'镖星',Boot:'靴',Gauntlet:'拳套',Head:'头部',Parts:'部件',Engine:'引擎',Engines:'引擎',Subcortex:'下皮层',Motor:'马达',Core:'核心',Harness:'外甲',Wings:'机翼',Avionics:'飞航系统',Fuselage:'机身',Aegis:'盾',Glove:'手套',Heatsink:'散热片',Hook:'弯钩',Rivet:'铆钉','Day Aspect':'白昼面','Night Aspect':'黑夜面','Left Gauntlet':'左拳套','Right Gauntlet':'右拳套'};
const genericZhParts=new Set([...Object.values(parts),'锤头','弓身','镖袋','星镖','靴子','手套','锯片','机架','枪把','鞭绳']);
const EXACT_ITEM_NAMES:Record<string,{en:string;zh:string}>={
 '/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint':{en:'Exilus Weapon Adapter Blueprint',zh:'武器特殊功能槽连接器 蓝图'},
 '/Lotus/Types/Items/MiscItems/WeaponUtilityUnlocker':{en:'Exilus Weapon Adapter',zh:'武器特殊功能槽连接器'},
 '/Lotus/Types/Recipes/Components/UtilityUnlockerBlueprint':{en:'Exilus Warframe Adapter Blueprint',zh:'战甲特殊功能槽连接器 蓝图'},
 '/Lotus/Types/Items/MiscItems/UtilityUnlocker':{en:'Exilus Warframe Adapter',zh:'战甲特殊功能槽连接器'},
 '/Lotus/Types/Recipes/Components/FormaStanceBlueprint':{en:'Stance Forma Blueprint',zh:'架式 Forma 蓝图'},
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinArmsBlueprint':{en:'Hawk Bishamo Pauldrons Blueprint',zh:'鹰之军神护肩 蓝图'},
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinBodyBlueprint':{en:'Hawk Bishamo Cuirass Blueprint',zh:'鹰之军神胸甲 蓝图'},
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinHeadBlueprint':{en:'Hawk Bishamo Helmet Blueprint',zh:'鹰之军神头盔 蓝图'},
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinLegsBlueprint':{en:'Hawk Bishamo Greaves Blueprint',zh:'鹰之军神护胫 蓝图'},
 '/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack':{en:'Relic Pack',zh:'遗物组合包'},
 '/Lotus/Types/BoosterPacks/BaroTreasureBox':{en:'Void Surplus',zh:'虚空余货'},
 '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB':{en:'Ayatan Amber Star',zh:'阿耶檀识琥珀星'},
 '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA':{en:'Ayatan Cyan Star',zh:'阿耶檀识青蓝星'},
 '/Lotus/Types/Items/MiscItems/RivenFragment':{en:'Riven Sliver',zh:'裂罅碎块'},
};
export function exactItemName(id:string,en=false):string|null{
 const hit=EXACT_ITEM_NAMES[id];
 return hit?(en?hit.en:hit.zh):null;
}
export function cleanItemLabel(value:string){
 const stripped=value.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
 return stripped
  .replace(/^(.{2,40}?)\s+\1(?=\s|$)/,'$1')
  .replace(/^([\u4e00-\u9fa5]{2,})\s+\1(?=[\u4e00-\u9fa5])/,'$1');
}
export function isBarePartName(value:string):boolean{
 const cleaned=cleanItemLabel(value);
 return Object.hasOwn(parts,cleaned)||genericZhParts.has(cleaned);
}
export function itemName(item:(Pick<NamedItem,'name'|'zh'>&{id?:string;rarity?:string})|undefined,en=false){
 if(!item)return '—';
 const exact=item.id?exactItemName(item.id,en):null;
 const withVariant=(label:string)=>item.id?appendModVariantLabel(label,{id:item.id,name:item.name,rarity:item.rarity},en):label;
 if(en){
  const label=cleanItemLabel(item.name);
  return withVariant(exact&&(!label||Object.hasOwn(parts,label))?exact:label);
 }
 const translated=item.zh?.trim();
 const raw=translated&&!translated.includes('\uFFFD')?translated:item.name;
 const value=cleanItemLabel(raw);
 const mapped=parts[value]??value;
 return withVariant(exact&&(!mapped||genericZhParts.has(mapped)||Object.hasOwn(parts,item.name))?exact:mapped);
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
  const exact=exactItemName(id,en);
  const item=items.get(id);
  if(!item)return exact??id.split('/').at(-1)??id;
  const label=itemName(item,en);
  if(exact&&label===exact)return exact;
  const isBareEn=Object.hasOwn(parts,item.name);
  const isBareZh=!en&&genericZhParts.has(label);
  if(!isBareEn&&!isBareZh)return label;
  const candidates=[...(owners.get(id)??[])].map(key=>items.get(key)!).filter(owner=>!Object.hasOwn(parts,owner.name));
  if(candidates.length!==1)return exact??label;
  const owner=itemName(candidates[0],en);
  const lowerLabel=label.toLowerCase();
  if(lowerLabel.includes(owner.toLowerCase()))return label;
  const ownerEn=itemName(candidates[0],true).toLowerCase();
  if(!en&&ownerEn&&lowerLabel.includes(ownerEn))return label;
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
