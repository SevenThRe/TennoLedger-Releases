export type ImageItem={id:string;image?:string;imageUrl?:string;category?:string;mod?:{wikiaThumbnail?:string;cardImage?:string}};
const GENERIC_BLUEPRINT_IMAGE='/reference/artwork/7103cbbb3146baadbd3ca506.png';
const KNOWN_ITEM_ARTWORK:Record<string,readonly string[]>={
 '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB':[
  '/reference/artwork/93070015ad3656b38634e1ca.png',
  'https://warframe.market/static/assets/items/images/en/ayatan_amber_star.9657dbb79cc82338d5b3caa62da3e934.png',
  'https://cdn.alecaframe.com/warframeData/img/OroFusexOrnamentB.png',
 ],
 '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentA':[
  '/reference/artwork/fc04a4d23fdf2b59f1515da8.png',
  'https://warframe.market/static/assets/items/images/en/ayatan_cyan_star.89fae8de34c9b16b9f5a9c6acb84e8d9.png',
  'https://cdn.alecaframe.com/warframeData/img/OroFusexOrnamentA.png',
 ],
 '/Lotus/Types/Items/MiscItems/RivenFragment':[
  '/reference/artwork/d63c1d28b8980cb9101d0d79.png',
  'https://cdn.alecaframe.com/warframeData/img/RivenFragment.png',
 ],
 '/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint':[
  '/reference/artwork/30a08adafb2daeece54f45db.png',
  'https://cdn.alecaframe.com/warframeData/img/UtilityWeaponModule.png',
 ],
 '/Lotus/Types/Items/MiscItems/WeaponUtilityUnlocker':[
  '/reference/artwork/30a08adafb2daeece54f45db.png',
  'https://cdn.alecaframe.com/warframeData/img/UtilityWeaponModule.png',
 ],
 '/Lotus/Types/Recipes/Components/FormaStanceBlueprint':[
  '/reference/artwork/653eed7a61c67d99e622a76f.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Resources/CraftingComponents/StanceForma.png',
 ],
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinArmsBlueprint':[
  '/reference/artwork/4443c57c3b3eb610fde6745b.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Operator/ArmourSets/Arms/TeshinArmourArms.png',
 ],
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinBodyBlueprint':[
  '/reference/artwork/178f458ca1227bc2ff4f3456.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Operator/ArmourSets/Body/TeshinArmourBody.png',
 ],
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinHeadBlueprint':[
  '/reference/artwork/d2f550b9fa73714f457ab90d.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Operator/Cosmetics/Hoods/TeshinArmourHead.png',
 ],
 '/Lotus/Types/Recipes/OperatorArmour/HardMode/OperatorTeshinLegsBlueprint':[
  '/reference/artwork/d8243dfb59cf68bff38d9d34.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Operator/ArmourSets/Leggings/TeshinArmourLegs.png',
 ],
 '/Lotus/Types/BoosterPacks/RandomSyndicateProjectionPack':[
  '/reference/artwork/ffb3bd57ebb15f39a7ede0a4.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Pickups/VoidProjectionRandom.png',
 ],
 '/Lotus/Types/BoosterPacks/BaroTreasureBox':[
  '/reference/artwork/3b0afb38db99cf850c091315.png',
  'https://browse.wf/Lotus/Interface/Icons/StoreIcons/Objects/BaroTreasureBox.png',
 ],
};
export function knownItemArtwork(id?:string):string|undefined{
 return id?KNOWN_ITEM_ARTWORK[id]?.[0]:undefined;
}
export function artworkSources(item?:ImageItem){
 const fallback=item?.category==='mod'?'/mod-card-placeholder.svg':'/reference/ui/'+({warframe:'warframe.png',pet:'companion.png',sentinel:'companion.png',primary:'primary.png',secondary:'pistol.png',melee:'melee.png',amp:'tenno.webp'}[item?.category??'']??'question.png');
 const known=item?.id?KNOWN_ITEM_ARTWORK[item.id]:undefined;
 const prefersKnown=Boolean(known&&(!item?.image||item.image===GENERIC_BLUEPRINT_IMAGE));
 // A mod illustration (e.g. RifleDamageAmountMod.jpg) is not the mod card.
 // Missing full art must not silently fall back to a plausible but wrong icon.
 const candidates=item?.category==='mod'
  ?[item.mod?.cardImage,item.mod?.wikiaThumbnail,item.mod?.wikiaThumbnail&&item.imageUrl===item.mod.wikiaThumbnail?item.image:undefined,fallback]
  :prefersKnown
   ?[...(known??[]),item?.image,item?.imageUrl,fallback]
   :[item?.image,item?.imageUrl,...(known??[]),fallback];
 return [...new Set(candidates.filter((s):s is string=>typeof s==='string'&&!!s))];
}
