import {craftingNames,itemName} from './itemNames.ts';
import type {InventorySet} from './inventorySetsModel.ts';

export type TradeWhisperPayload={
 id:string;
 accountScope?:string;
 partner:string;
 intent:'buy'|'sell';
 itemName:string;
 platinum:number;
 quantity:number;
 source:string;
 capturedAt:string;
};

export type WhisperMarketRow={
 slug:string;
 gameRef?:string|null;
 minimumSell?:number|null;
 unitPrice?:number|null;
 i18n?:{
  en?:{name?:string};
  'zh-hans'?:{name?:string};
  zh?:{name?:string};
 };
};

export type WhisperCatalogItem={
 id:string;
 name:string;
 zh?:string;
 image?:string;
 imageUrl?:string;
 category?:string;
 mod?:{wikiaThumbnail?:string;cardImage?:string};
 recipe?:{parts:{itemId:string}[]};
 displayParts?:{itemId:string}[];
};

export type ResolvedTradeWhisper={
 id:string;
 partner:string;
 intent:'buy'|'sell';
 rawItemName:string;
 itemId:string|null;
 localizedName:string;
 secondaryName:string|null;
 copySearchName:string;
 inviteCommand:string|null;
 platinum:number;
 quantity:number;
 ownedCount:number|null;
 marketMinSell:number|null;
 artworkItem?:WhisperCatalogItem;
};

const GENERIC_BLUEPRINT_IMAGE='/reference/artwork/7103cbbb3146baadbd3ca506.png';

function normalizeLookupKey(text:string):string{
 return text
  .normalize('NFKC')
  .trim()
  .replace(/^\[([^\[\]]+)\]$/,'$1')
  .replace(/&/g,' and ')
  .replace(/\s+/g,' ')
  .toLowerCase();
}

export function stripSetSuffixForTradeSearch(name:string):string{
 const trimmed=name.trim();
 const stripped=trimmed
  .replace(/\s*(?:一套|套装)\s*$/u,'')
  .replace(/\s+set$/i,'')
  .trim();
 return stripped||trimmed;
}

export function parseTradeWhisperDetected(value:unknown,expectedScope?:string):TradeWhisperPayload|null{
 if(!value||typeof value!=='object')return null;
 const raw=value as Record<string,unknown>;
 const scope=typeof raw.accountScope==='string'?raw.accountScope:undefined;
 if(expectedScope&&scope&&scope!==expectedScope)return null;
 const itemNameVal=typeof raw.itemName==='string'?raw.itemName.trim():'';
 if(!itemNameVal)return null;
 const plat=typeof raw.platinum==='number'&&Number.isFinite(raw.platinum)?Math.round(raw.platinum):0;
 if(plat<=0)return null;
 const qty=typeof raw.quantity==='number'&&Number.isSafeInteger(raw.quantity)&&raw.quantity>0?raw.quantity:1;
 const rawIntent=typeof raw.intent==='string'?raw.intent.trim().toLowerCase():'buy';
 const intent:'buy'|'sell'=rawIntent==='sell'||rawIntent==='出售'?'sell':'buy';
 const partner=typeof raw.partner==='string'?raw.partner.trim():'';
 const id=typeof raw.id==='string'&&raw.id.trim()?raw.id.trim():`${intent}:${itemNameVal.toLowerCase()}:${plat}:${qty}`;
 const source=typeof raw.source==='string'&&raw.source.trim()?raw.source.trim():'chat-ocr';
 const capturedAt=typeof raw.capturedAt==='string'&&raw.capturedAt.trim()?raw.capturedAt.trim():new Date().toISOString();
 return {
  id,
  ...(scope?{accountScope:scope}:{}),
  partner,
  intent,
  itemName:itemNameVal,
  platinum:plat,
  quantity:qty,
  source,
  capturedAt,
 };
}

function matchMarketRow(rawName:string,wmRows:readonly WhisperMarketRow[]|null|undefined):WhisperMarketRow|null{
 if(!wmRows?.length)return null;
 const needle=normalizeLookupKey(rawName);
 if(!needle)return null;
 const needleNoBp=needle.replace(/\s+blueprint$/i,'').trim();
 let fallbackNoBp:WhisperMarketRow|null=null;
 for(const row of wmRows){
  const candidates=[
   row.i18n?.en?.name,
   row.i18n?.['zh-hans']?.name,
   row.i18n?.zh?.name,
   row.slug?.replace(/_/g,' '),
  ];
  for(const c of candidates){
   if(!c)continue;
   const norm=normalizeLookupKey(c);
   if(norm===needle)return row;
   if(!fallbackNoBp&&needleNoBp&&needleNoBp!==needle&&norm===needleNoBp){
    fallbackNoBp=row;
   }
  }
 }
 return fallbackNoBp;
}

function pickArtworkItem(
 itemId:string|null,
 catalogById:ReadonlyMap<string,WhisperCatalogItem>,
 sets:readonly InventorySet[]|null|undefined,
):WhisperCatalogItem|undefined{
 if(!itemId)return undefined;
 const direct=catalogById.get(itemId);
 if(direct&&direct.image&&direct.image!==GENERIC_BLUEPRINT_IMAGE&&direct.category!=='component'){
  return direct;
 }
 if(sets?.length){
  const parentSet=sets.find(s=>s.parentId===itemId||s.parts?.some(p=>p.itemId===itemId));
  const parent=parentSet?.parentId?catalogById.get(parentSet.parentId):undefined;
  if(parent&&parent.image)return parent;
 }
 return direct;
}

export function resolveTradeWhisperItem(input:{
 whisper:TradeWhisperPayload;
 wmRows?:readonly WhisperMarketRow[]|null;
 catalogById?:ReadonlyMap<string,WhisperCatalogItem>|null;
 sets?:readonly InventorySet[]|null;
 counts?:Readonly<Record<string,number>>|null;
 en:boolean;
}):ResolvedTradeWhisper{
 const {whisper,wmRows,sets,counts,en}=input;
 const catalog=input.catalogById??new Map<string,WhisperCatalogItem>();
 const matchedRow=matchMarketRow(whisper.itemName,wmRows);

 let itemId:string|null=matchedRow?.gameRef??null;
 let enName=matchedRow?.i18n?.en?.name?.trim()||'';
 let zhName=matchedRow?.i18n?.['zh-hans']?.name?.trim()||matchedRow?.i18n?.zh?.name?.trim()||'';

 if(!itemId&&catalog.size>0){
  const needle=normalizeLookupKey(whisper.itemName);
  const describeEn=craftingNames(catalog,true);
  const describeZh=craftingNames(catalog,false);
  for(const item of catalog.values()){
   const cEn=describeEn(item.id);
   const cZh=describeZh(item.id);
   if(
    normalizeLookupKey(item.name)===needle
    ||normalizeLookupKey(item.zh??'')===needle
    ||normalizeLookupKey(cEn)===needle
    ||normalizeLookupKey(cZh)===needle
   ){
    itemId=item.id;
    if(!enName)enName=cEn||itemName(item,true);
    if(!zhName)zhName=cZh||itemName(item,false);
    break;
   }
  }
 }

 if(itemId&&catalog.has(itemId)&&(!enName||!zhName)){
  const describeEn=craftingNames(catalog,true);
  const describeZh=craftingNames(catalog,false);
  if(!enName)enName=describeEn(itemId);
  if(!zhName)zhName=describeZh(itemId);
 }

 const localizedName=en
  ?(enName||whisper.itemName)
  :(zhName||enName||whisper.itemName);

 const secondaryCandidate=en?(zhName&&zhName!==localizedName?zhName:null):(enName&&enName!==localizedName?enName:(whisper.itemName!==localizedName?whisper.itemName:null));
 const copySearchName=stripSetSuffixForTradeSearch(localizedName);
 const artworkItem=pickArtworkItem(itemId,catalog,sets);

 let ownedCount:number|null=null;
 if(counts&&itemId){
  const directCount=counts[itemId];
  if(typeof directCount==='number'&&Number.isFinite(directCount)){
   ownedCount=Math.max(0,Math.floor(directCount));
  }
 }

 const marketMinSell=matchedRow
  ?(typeof matchedRow.minimumSell==='number'&&Number.isFinite(matchedRow.minimumSell)&&matchedRow.minimumSell>0
   ?Math.round(matchedRow.minimumSell)
   :(typeof matchedRow.unitPrice==='number'&&Number.isFinite(matchedRow.unitPrice)&&matchedRow.unitPrice>0
    ?Math.round(matchedRow.unitPrice)
    :null))
  :null;

 const cleanPartner=whisper.partner.trim();
 const inviteCommand=cleanPartner&&/^[a-zA-Z0-9_.-]{2,32}$/.test(cleanPartner)
  ?`/invite ${cleanPartner}`
  :null;

 return {
  id:whisper.id,
  partner:cleanPartner,
  intent:whisper.intent,
  rawItemName:whisper.itemName,
  itemId,
  localizedName,
  secondaryName:secondaryCandidate,
  copySearchName,
  inviteCommand,
  platinum:whisper.platinum,
  quantity:whisper.quantity,
  ownedCount,
  marketMinSell,
  artworkItem,
 };
}

export function formatOrdisTradeWhisperCallout(resolved:ResolvedTradeWhisper,en:boolean):string{
 const who=resolved.partner||(en?'A Tenno':'有玩家');
 const qty=resolved.quantity>1?` ×${resolved.quantity}`:'';
 const stockZh=resolved.ownedCount!==null?`，库存 ×${resolved.ownedCount}`:'';
 const stockEn=resolved.ownedCount!==null?` (in stock ×${resolved.ownedCount})`:'';
 if(resolved.intent==='buy'){
  return en
   ?`Operator! ${who} wants to buy "${resolved.localizedName}"${qty} for ${resolved.platinum}p${stockEn}.`
   :`指挥官！${who} 想买【${resolved.localizedName}】${qty}（出价 ${resolved.platinum} 白金${stockZh}），已准备好一键复制搜索名！`;
 }
 return en
  ?`Operator! ${who} is offering to sell "${resolved.localizedName}"${qty} for ${resolved.platinum}p.`
  :`指挥官！${who} 想出售【${resolved.localizedName}】${qty}（报价 ${resolved.platinum} 白金）。`;
}
