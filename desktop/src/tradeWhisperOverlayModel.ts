import {craftingNames,itemName} from './itemNames.ts';
import {inventorySetState,type InventorySet} from './inventorySetsModel.ts';
import {relicOwned} from './relicAliases.ts';
import type {Relic} from './relicModel.ts';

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
 qualifierLabel?:string|null;
 copySearchName:string;
 inviteCommand:string|null;
 platinum:number;
 quantity:number;
 ownedCount:number|null;
 marketMinSell:number|null;
 artworkItem?:WhisperCatalogItem;
};

const GENERIC_BLUEPRINT_IMAGE='/reference/artwork/7103cbbb3146baadbd3ca506.png';

const RELIC_REFINEMENT_SUFFIX:Record<string,string>={
 Intact:'Bronze',
 Exceptional:'Silver',
 Flawless:'Gold',
 Radiant:'Platinum',
};

const RELIC_REFINEMENT_LABELS:Record<string,{zh:string;en:string}>={
 Intact:{zh:'完整',en:'Intact'},
 Exceptional:{zh:'优良',en:'Exceptional'},
 Flawless:{zh:'无暇',en:'Flawless'},
 Radiant:{zh:'光辉',en:'Radiant'},
};

type WhisperQualifiers={
 baseName:string;
 rank:number|null;
 refinement:'Intact'|'Exceptional'|'Flawless'|'Radiant'|null;
 veiled:boolean;
};

function parseRefinementToken(token:string):WhisperQualifiers['refinement']{
 const t=token.trim().toLowerCase();
 if(t==='intact'||t==='完整')return 'Intact';
 if(t==='exceptional'||t==='优良')return 'Exceptional';
 if(t==='flawless'||t==='无暇')return 'Flawless';
 if(t==='radiant'||t==='光辉')return 'Radiant';
 return null;
}

function splitWhisperQualifiers(raw:string):WhisperQualifiers{
 let base=raw.trim();
 let rank:number|null=null;
 let refinement:WhisperQualifiers['refinement']=null;
 let veiled=false;

 const parenRe=/\s*[\(（]([^()（）]+)[\)）]\s*$/u;
 while(true){
  const m=parenRe.exec(base);
  if(!m)break;
  const parts=m[1].split(/[,，]/).map(s=>s.trim()).filter(Boolean);
  let recognized=false;
  for(const p of parts){
   const rankMatch=/^(?:rank|r|等级)\s*(\d+)$/i.exec(p);
   if(rankMatch){
    rank=Number.parseInt(rankMatch[1],10);
    recognized=true;
    continue;
   }
   const ref=parseRefinementToken(p);
   if(ref){
    refinement=ref;
    recognized=true;
    continue;
   }
   if(/^(?:veiled|unrevealed|未揭示|尚未揭开)$/i.test(p)){
    veiled=true;
    recognized=true;
   }
  }
  if(!recognized)break;
  base=base.slice(0,m.index).trim();
 }
 return {baseName:base||raw.trim(),rank,refinement,veiled};
}

function formatQualifierLabel(q:WhisperQualifiers,en:boolean):string|null{
 const bits:string[]=[];
 if(q.rank!==null)bits.push(en?`Rank ${q.rank}`:`等级 ${q.rank}`);
 if(q.refinement){
  const label=RELIC_REFINEMENT_LABELS[q.refinement];
  bits.push(en?label.en:label.zh);
 }
 return bits.length?bits.join(' · '):null;
}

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
 const withoutQualifiers=splitWhisperQualifiers(trimmed).baseName;
 const stripped=withoutQualifiers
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

function matchMarketRowSingle(rawName:string,wmRows:readonly WhisperMarketRow[]):WhisperMarketRow|null{
 const needle=normalizeLookupKey(rawName);
 if(!needle)return null;
 const needleNoBp=needle.replace(/\s+(?:blueprint|蓝图)$/iu,'').trim();
 let fallbackAddBp:WhisperMarketRow|null=null;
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
   if(!fallbackAddBp&&(norm===`${needle} blueprint`||norm===`${needle} 蓝图`)){
    fallbackAddBp=row;
   }
   if(!fallbackNoBp&&needleNoBp&&needleNoBp!==needle&&norm===needleNoBp){
    fallbackNoBp=row;
   }
  }
 }
 return fallbackAddBp??fallbackNoBp;
}

function matchMarketRow(rawName:string,baseName:string,wmRows:readonly WhisperMarketRow[]|null|undefined):WhisperMarketRow|null{
 if(!wmRows?.length)return null;
 const exact=matchMarketRowSingle(rawName,wmRows);
 if(exact)return exact;
 if(baseName!==rawName){
  return matchMarketRowSingle(baseName,wmRows);
 }
 return null;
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

function resolveRelicOwnedCount(
 itemId:string|null,
 slug:string,
 refinement:WhisperQualifiers['refinement'],
 counts:Readonly<Record<string,number>>,
 complete:boolean,
 relics?:readonly Relic[]|null,
):number|null{
 if(relics?.length&&slug){
  const matching=relics.filter(r=>r.marketSlug===slug&&(!refinement||r.refinement===refinement));
  if(matching.length>0){
   let total=0;
   let anyUnknown=false;
   for(const r of matching){
    const n=relicOwned({complete,counts},r);
    if(n===null)anyUnknown=true;
    else total+=n;
   }
   return anyUnknown?null:total;
  }
 }
 if(itemId){
  const baseId=itemId.replace(/(?:Bronze|Silver|Gold|Platinum)$/,'');
  const suffixes=refinement?[RELIC_REFINEMENT_SUFFIX[refinement]]:Object.values(RELIC_REFINEMENT_SUFFIX);
  let total=0;
  let anyKnown=false;
  for(const suffix of suffixes){
   const key=baseId+suffix;
   if(Object.hasOwn(counts,key)){
    const n=counts[key];
    if(typeof n==='number'&&Number.isFinite(n)){
     total+=Math.max(0,Math.floor(n));
     anyKnown=true;
    }
   }
  }
  if(anyKnown)return total;
  if(complete)return 0;
 }
 return null;
}

export function resolveTradeWhisperItem(input:{
 whisper:TradeWhisperPayload;
 wmRows?:readonly WhisperMarketRow[]|null;
 catalogById?:ReadonlyMap<string,WhisperCatalogItem>|null;
 sets?:readonly InventorySet[]|null;
 relics?:readonly Relic[]|null;
 counts?:Readonly<Record<string,number>>|null;
 inventoryComplete?:boolean;
 en:boolean;
}):ResolvedTradeWhisper{
 const {whisper,wmRows,sets,relics,counts,en}=input;
 const catalog=input.catalogById??new Map<string,WhisperCatalogItem>();
 const qualifiers=splitWhisperQualifiers(whisper.itemName);
 const matchedRow=matchMarketRow(whisper.itemName,qualifiers.baseName,wmRows);

 let itemId:string|null=matchedRow?.gameRef??null;
 let enName=matchedRow?.i18n?.en?.name?.trim()||'';
 let zhName=matchedRow?.i18n?.['zh-hans']?.name?.trim()||matchedRow?.i18n?.zh?.name?.trim()||'';

 if(!itemId&&catalog.size>0){
  const needle=normalizeLookupKey(qualifiers.baseName);
  const describeEn=craftingNames(catalog,true);
  const describeZh=craftingNames(catalog,false);
  let fallbackCandidate:{item:WhisperCatalogItem;cEn:string;cZh:string}|null=null;
  for(const item of catalog.values()){
   const cEn=describeEn(item.id);
   const cZh=describeZh(item.id);
   const nName=normalizeLookupKey(item.name);
   const nZh=normalizeLookupKey(item.zh??'');
   const nCEn=normalizeLookupKey(cEn);
   const nCZh=normalizeLookupKey(cZh);
   const exactHit=nName===needle||nZh===needle||nCEn===needle||nCZh===needle;
   const bpHit=nName===`${needle} blueprint`||nCEn===`${needle} blueprint`||nZh===`${needle} 蓝图`||nCZh===`${needle} 蓝图`;
   if(!exactHit&&!bpHit)continue;
   const isUntradeableBuiltComponent=item.category==='component'&&!item.id.endsWith('Blueprint')&&!bpHit;
   if(!isUntradeableBuiltComponent){
    itemId=item.id;
    if(!enName)enName=cEn||itemName(item,true);
    if(!zhName)zhName=cZh||itemName(item,false);
    break;
   }
   if(!fallbackCandidate){
    fallbackCandidate={item,cEn,cZh};
   }
  }
  if(!itemId&&fallbackCandidate){
   itemId=fallbackCandidate.item.id;
   if(!enName)enName=fallbackCandidate.cEn||itemName(fallbackCandidate.item,true);
   if(!zhName)zhName=fallbackCandidate.cZh||itemName(fallbackCandidate.item,false);
  }
 }

 if(itemId&&catalog.has(itemId)&&(!enName||!zhName)){
  const describeEn=craftingNames(catalog,true);
  const describeZh=craftingNames(catalog,false);
  if(!enName)enName=describeEn(itemId);
  if(!zhName)zhName=describeZh(itemId);
 }

 const qualifierLabel=formatQualifierLabel(qualifiers,en);
 const localizedName=en
  ?(enName||whisper.itemName)
  :(zhName||enName||whisper.itemName);

 const secondaryCandidate=en?(zhName&&zhName!==localizedName?zhName:null):(enName&&enName!==localizedName?enName:(whisper.itemName!==localizedName?whisper.itemName:null));
 const copySearchName=stripSetSuffixForTradeSearch(localizedName);
 const artworkItem=pickArtworkItem(itemId,catalog,sets);

 let ownedCount:number|null=null;
 if(counts){
  const complete=input.inventoryComplete??true;
  const slug=matchedRow?.slug??'';
  if(slug.endsWith('_set')){
   const matchedSet=sets?.find(s=>s.slug===slug||(itemId&&s.parentId===itemId));
   if(matchedSet){
    ownedCount=inventorySetState(matchedSet,{complete,counts}).ready;
   }
  }else if(slug.endsWith('_relic')||(itemId?.includes('/Projections/')??false)){
   ownedCount=resolveRelicOwnedCount(itemId,slug,qualifiers.refinement,counts,complete,relics);
  }else if(itemId){
   if(Object.hasOwn(counts,itemId)){
    const directCount=counts[itemId];
    if(typeof directCount==='number'&&Number.isFinite(directCount)){
     ownedCount=Math.max(0,Math.floor(directCount));
    }
   }else if(complete){
    ownedCount=0;
   }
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
  qualifierLabel,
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
