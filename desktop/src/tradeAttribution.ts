import type {Trade,Exchange,ExchangeItem} from './api';
import type {AnalyticsCatalogItem} from './analyticsCatalog';
import type {MarketRankingRow} from './marketRankingModel';
import {marketSlug,marketCatalogResolver,marketDisplayName} from './marketModel.ts';
import {exchangeCurrency,platinumId} from './tradeHistoryModel.ts';
import {rivenTitles} from './rivenPresentation.ts';

const GENERIC_PART_IMAGE_RE=/\/(GenericWeaponPrime|GenericComponent|Blueprint\.png|PrimeHelmet|PrimeChassis|PrimeSystems)/i;

function isCurrencyItemId(itemId:string):boolean{
 return itemId===platinumId||itemId.startsWith('/AF_Special/Credits');
}

function singleItemFromExchange(exchange:Exchange):ExchangeItem|null{
 if(exchange.kind!=='sale'&&exchange.kind!=='purchase')return null;
 const itemSide=exchange.kind==='sale'?exchange.sent:exchange.received;
 const currencySide=exchange.kind==='sale'?exchange.received:exchange.sent;
 const tradedItems=itemSide.filter(i=>i.itemId&&!isCurrencyItemId(i.itemId));
 const oppositeItems=currencySide.filter(i=>i.itemId&&!isCurrencyItemId(i.itemId));
 if(tradedItems.length!==1||oppositeItems.length!==0)return null;
 const plat=exchangeCurrency(exchange,exchange.kind==='sale'?'received':'sent');
 const reversePlat=exchangeCurrency(exchange,exchange.kind==='sale'?'sent':'received');
 if(plat<=0||reversePlat!==0)return null;
 return tradedItems[0];
}

function enrichCatalogComponents(items:readonly AnalyticsCatalogItem[]):Map<string,AnalyticsCatalogItem>{
 const catalog=new Map(items.map(item=>[item.id,item]));
 const parentsByPart=new Map<string,AnalyticsCatalogItem[]>();
 for(const item of items){
  for(const part of item.recipe?.parts??[]){
   const list=parentsByPart.get(part.itemId);
   if(list)list.push(item);
   else parentsByPart.set(part.itemId,[item]);
  }
 }
 for(const item of items){
  if(item.category!=='component')continue;
  const parents=parentsByPart.get(item.id);
  if(!parents||parents.length!==1)continue;
  const parent=parents[0];
  const partEn=item.name.trim();
  const parentEn=parent.name.trim();
  const qualifiedEn=parentEn&&partEn&&!partEn.toLowerCase().includes(parentEn.toLowerCase())
   ?`${parentEn} ${partEn}`
   :partEn;
  const partZh=item.zh?.trim()||(partEn.toLowerCase()==='blueprint'?'蓝图':'');
  const parentZh=parent.zh?.trim()||parentEn;
  const qualifiedZh=parentZh&&partZh&&!partZh.toLowerCase().includes(parentZh.toLowerCase())
   ?`${parentZh} ${partZh}`
   :(partZh||qualifiedEn);
  const useParentArt=Boolean(parent.image||parent.imageUrl)&&(!item.imageUrl||GENERIC_PART_IMAGE_RE.test(item.imageUrl));
  catalog.set(item.id,{
   ...item,
   name:qualifiedEn,
   zh:qualifiedZh,
   ...(useParentArt?{image:parent.image??item.image,imageUrl:parent.imageUrl??item.imageUrl}:{}),
  });
 }
 return catalog;
}

// A reference multi-item sale represents one classified transaction. Its full
// price belongs to the first item (or its matched set), never to every component.
export function attributeTrades(trades:readonly Trade[],exchanges:readonly Exchange[],items:readonly AnalyticsCatalogItem[],market:readonly MarketRankingRow[]|null){
 const catalog=enrichCatalogComponents(items);
 const bySlug=new Map((market??[]).map(item=>[item.slug,item]));
 const sets=(market??[])
  .filter(item=>item.i18n.en?.name?.endsWith(' Set'))
  .map(item=>({item,base:item.i18n.en!.name!.slice(0,-4)}))
  .sort((a,b)=>b.base.length-a.base.length);
 const resolve=marketCatalogResolver([...catalog.values()]);
 const projected:Trade[]=[];const unresolved:Exchange[]=[];
 const rivenItem=(id:string):AnalyticsCatalogItem|undefined=>{
  const prefix='/AF_Special/Riven/';if(!id.startsWith(prefix))return undefined;
  const [weaponName,...suffix]=id.slice(prefix.length).split('/');
  if(!weaponName||!suffix.length||suffix.some(part=>!part))return undefined;
  const weapon=items.find(item=>item.name===weaponName);
  const titles=rivenTitles({name:suffix.join(' '),weaponName,veiled:false},weapon);
  return {id,name:[weaponName,...suffix].join(' '),zh:titles.primary,category:'riven',image:weapon?.image,imageUrl:weapon?.imageUrl};
 };
 const classify=(trade:Trade,multiple:boolean):Trade=>{
  const riven=rivenItem(trade.itemId);
  if(riven){catalog.set(riven.id,riven);return {...trade,name:riven.name,category:'riven'};}
  const local=catalog.get(trade.itemId),name=local?.name??trade.name;
  const set=multiple?sets.find(({base})=>{
   const idx=name.indexOf(base);
   if(idx<0)return false;
   const before=idx===0||!/[a-z0-9]/i.test(name[idx-1]);
   const after=idx+base.length===name.length||!/[a-z0-9]/i.test(name[idx+base.length]);
   return before&&after;
  })?.item:undefined;
  const match=set??bySlug.get(marketSlug(name));
  if(!match)return {...trade,name};
  const id='market:'+match.slug,base=resolve(match);
  const preferLocalArt=local?.category==='component'&&Boolean(local.image||local.imageUrl);
  catalog.set(id,{
   id,
   marketSlug:match.slug,
   name:match.i18n.en?.name??name,
   zh:marketDisplayName(match,base,'zh-CN'),
   category:set?'set':local?.category??trade.category,
   image:preferLocalArt?local?.image??base?.image:base?.image,
   imageUrl:preferLocalArt
    ?local?.imageUrl??base?.imageUrl
    :(match.i18n.en?.thumb?'https://warframe.market/static/assets/'+match.i18n.en.thumb:base?.imageUrl),
  });
  return {...trade,itemId:id,name:match.i18n.en?.name??name,category:set?'set':trade.category};
 };
 for(const trade of trades)projected.push(classify(trade,false));
 for(const exchange of exchanges){
  const single=singleItemFromExchange(exchange);
  const isSingle=Boolean(single&&(!exchange.referenceItem||exchange.referenceItem.itemId===single.itemId));
  const first=exchange.referenceItem??single;
  const isMulti=!isSingle;
  const riven=first?rivenItem(first.itemId):undefined;
  if(riven)catalog.set(riven.id,riven);
  if((isMulti&&market===null&&!riven)||exchange.kind==='exchange'||!first||!catalog.has(first.itemId)){unresolved.push(exchange);continue;}
  const local=catalog.get(first.itemId)!;
  projected.push(classify({id:exchange.id,ts:exchange.ts,partner:exchange.partner,itemId:first.itemId,name:local.name,quantity:first.quantity,platinum:exchangeCurrency(exchange,exchange.kind==='sale'?'received':'sent'),side:exchange.kind,category:''},isMulti));
 }
 return {trades:projected,unresolved,catalog};
}
