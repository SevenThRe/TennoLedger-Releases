import {referencePriceTitle} from './inventoryPriceMetadata';
import {inventoryDucatRatio} from './inventoryMarketModel';
import './inventoryFamilyParity.css';
import UpgradePrices,{type UpgradeQuoteReport} from './UpgradePrices';
import type {ArcaneProgress} from './upgradeInventoryModel';
import {openInventoryTrade} from './inventoryTrade';
import {memo,useContext,useEffect,useRef,useState} from 'react';
import {emit} from '@tauri-apps/api/event';
import {native} from './api';
import {DEFAULT_ORDIS_SPEAK_DURATION_MS,NATIVE_ORDIS_SPEAK_EVENT,ORDIS_SPEAK_EVENT,formatCopiedItemBubble,type OrdisSpeakPayload} from './ordisModel';
import {InventoryTradeContext,InventoryDucatContext,InventoryPriceContext,InventoryPriceMetadataContext,InventorySaleSummary} from './InventorySale';
import type {CraftBadgeInfo} from './pendingFoundryModel';
import FoundryCraftIcon from './FoundryCraftIcon';
import Artwork from './Artwork';

let speakEventSeq=0;
export function emitCompanionBubble(payload:OrdisSpeakPayload):void{
 const text=payload.text.trim();
 if(!text)return;
 const detail:OrdisSpeakPayload={
  ...payload,
  text,
  id:payload.id??`speak-${Date.now()}-${++speakEventSeq}`,
  durationMs:payload.durationMs??DEFAULT_ORDIS_SPEAK_DURATION_MS,
 };
 try{
  window.dispatchEvent(new CustomEvent(ORDIS_SPEAK_EVENT,{detail}));
 }catch{}
 if(native){
  void emit(NATIVE_ORDIS_SPEAK_EVENT,detail).catch(()=>{});
 }
}

export async function copyTextWithFallback(text:string):Promise<boolean>{
 if(!text)return false;
 if(typeof navigator!=='undefined'&&navigator.clipboard?.writeText){
  try{
   await navigator.clipboard.writeText(text);
   return true;
  }catch{}
 }
 if(typeof document==='undefined'||!document.body)return false;
 const area=document.createElement('textarea');
 area.value=text;
 area.setAttribute('readonly','');
 area.style.position='fixed';
 area.style.left='-9999px';
 area.style.top='0';
 area.style.opacity='0';
 document.body.appendChild(area);
 try{
  area.focus();
  area.select();
  return document.execCommand('copy');
 }catch{
  return false;
 }finally{
  document.body.removeChild(area);
 }
}

export async function copyCardNameAndAnnounce(label:string,en:boolean):Promise<boolean>{
 const clean=label.trim();
 if(!clean)return false;
 const copied=await copyTextWithFallback(clean);
 if(!copied)return false;
 const text=formatCopiedItemBubble(clean,en);
 if(text){
  emitCompanionBubble({text,durationMs:DEFAULT_ORDIS_SPEAK_DURATION_MS,kind:'ready'});
 }
 return true;
}
export type ModData={rarity?:string;polarity?:string;baseDrain?:number;fusionLimit?:number;compatName?:string;levelStats?:{stats:string[]}[];wikiaThumbnail?:string};
export type ProgenitorBonus={element:string;percent:number};
const PROGENITOR_ELEMENTS:Record<string,{zh:string;en:string;color:string;icon:string}>={
 impact:{zh:'冲击',en:'Impact',color:'#9ea8b8',icon:'/reference/ui/elements/impact.png'},
 heat:{zh:'火焰',en:'Heat',color:'#f0935b',icon:'/reference/ui/elements/heat.png'},
 fire:{zh:'火焰',en:'Heat',color:'#f0935b',icon:'/reference/ui/elements/heat.png'},
 cold:{zh:'冰冻',en:'Cold',color:'#7cc4f5',icon:'/reference/ui/elements/cold.png'},
 freeze:{zh:'冰冻',en:'Cold',color:'#7cc4f5',icon:'/reference/ui/elements/cold.png'},
 electricity:{zh:'电击',en:'Electricity',color:'#b794f6',icon:'/reference/ui/elements/electricity.png'},
 electric:{zh:'电击',en:'Electricity',color:'#b794f6',icon:'/reference/ui/elements/electricity.png'},
 toxin:{zh:'毒素',en:'Toxin',color:'#7ed98b',icon:'/reference/ui/elements/toxin.png'},
 poison:{zh:'毒素',en:'Toxin',color:'#7ed98b',icon:'/reference/ui/elements/toxin.png'},
 magnetic:{zh:'磁力',en:'Magnetic',color:'#8ca9f7',icon:'/reference/ui/elements/magnetic.png'},
 radiation:{zh:'辐射',en:'Radiation',color:'#e9cc6d',icon:'/reference/ui/elements/radiation.png'},
};
export function progenitorElementMeta(element:string,en:boolean):{label:string;color:string;icon:string|null}{
 const key=element.replace(/^(?:DT_|InnateDamage|Innate)/i,'').trim().toLowerCase();
 const entry=PROGENITOR_ELEMENTS[key];
 return entry?{label:en?entry.en:entry.zh,color:entry.color,icon:entry.icon}:{label:element,color:'#c9b4fb',icon:null};
}
const ILLIQUID_BADGE_STYLE={display:'inline-flex',alignItems:'center',padding:'1px 6px',borderRadius:4,border:'1px solid var(--ui-line, rgba(255,255,255,0.14))',background:'var(--color-bg-1, rgba(255,255,255,0.04))',color:'var(--color-navigation-hover, #9ea8b8)',fontSize:11,fontWeight:500,lineHeight:'16px',whiteSpace:'nowrap' as const};
const InventoryCard=memo(function InventoryCard({item,name,count,en,onOpen,mastered=false,compact=false,favorite=false,canFavorite=false,onFavorite,upgradeRank=null,useDucanator=false,vaulted=null,onQuote,liquidityVolume=null,liquidityBuyHint=null,prefillSellHint=null,illiquid=false,illiquidTitle='',progenitorBonuses,modUsedBy,foundryCraft=null}:{item:{id:string;name?:string;imageUrl?:string;image:string;category:string;mod?:ModData};onQuote?:(id:string,rank:number,price:number|null,report?:UpgradeQuoteReport)=>void;liquidityVolume?:number|null;liquidityBuyHint?:number|null;prefillSellHint?:number|null;illiquid?:boolean;illiquidTitle?:string;useDucanator?:boolean;vaulted?:boolean|null;upgradeRank?:number|null;mastered?:boolean;compact?:boolean;favorite?:boolean;canFavorite?:boolean;onFavorite?:()=>void;name:string;count:number|null;en:boolean;onOpen:()=>void;progenitorBonuses?:Record<string,ProgenitorBonus[]>|null;modUsedBy?:Record<string,string[]>|null;foundryCraft?:CraftBadgeInfo|null}){
 const prevFav=useRef(favorite);
 const [starPop,setStarPop]=useState(false);
 const [copied,setCopied]=useState(false);
 const copiedTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);},[]);
 const handleCopyName=(e:React.MouseEvent<HTMLButtonElement>)=>{
  e.stopPropagation();
  void copyCardNameAndAnnounce(name,en).then(ok=>{
   if(!ok)return;
   if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);
   setCopied(true);
   copiedTimerRef.current=setTimeout(()=>{copiedTimerRef.current=null;setCopied(false);},1200);
  });
 };
 useEffect(()=>{
  const isReduced=typeof document!=='undefined'&&document.documentElement.dataset.motionTier==='reduced';
  if(favorite&&!prevFav.current&&!isReduced)setStarPop(true);
  else if(!favorite)setStarPop(false);
  prevFav.current=favorite;
 },[favorite]);
 const m=item.mod,maximumRank=item.category==='mod'?m?.fusionLimit:(item as {arcane?:{maximumRank:number}}).arcane?.maximumRank,upgraded=item.category==='mod'||item.category==='arcane',price=useContext(InventoryPriceContext)[item.id],ducats=useContext(InventoryDucatContext)[item.id],tradeSlug=useContext(InventoryTradeContext)[item.id];
 const priceMetadata=useContext(InventoryPriceMetadataContext)[item.id];
 const hasDetails=upgraded&&!['riven','requiem'].includes(m?.rarity?.toLowerCase()??'');
 const rarity=en?({common:'Common',uncommon:'Uncommon',rare:'Rare',legendary:'Legendary'} as Record<string,string>)[m?.rarity?.toLowerCase()??'']:({common:'常见',uncommon:'罕见',rare:'稀有',legendary:'传说'} as Record<string,string>)[m?.rarity?.toLowerCase()??''];
 const bonuses=(progenitorBonuses?.[item.id]??[]).filter(b=>b&&typeof b.element==='string'&&typeof b.percent==='number'&&Number.isFinite(b.percent)).sort((a,b)=>b.percent-a.percent);
 const topBonus=bonuses[0],topBonusMeta=topBonus?progenitorElementMeta(topBonus.element,en):null;
 const equippedItems=item.category==='mod'?(modUsedBy?.[item.id]??[]).filter(Boolean):[];
 const craftClass=foundryCraft?(foundryCraft.phase==='claimable'?'claimable ':'crafting '):'';
 return <article className={'inventoryCard '+(m?'modInventory ':'')+(item.category==='component'?'hasSaleSafety ':'')+(hasDetails?'hasDetails ':'')+craftClass+(compact?'compactInventoryCard':'')} data-rarity={m?.rarity?.toLowerCase()} tabIndex={hasDetails?0:undefined} aria-label={(en?'Open details for ':'查看详情 ')+name} onClick={e=>{if(hasDetails&&!(e.target as HTMLElement).closest('button'))onOpen();}} onKeyDown={e=>{if(hasDetails&&e.target===e.currentTarget&&['Enter',' '].includes(e.key)){e.preventDefault();onOpen();}}}>
 {hasDetails?<button className="inventoryArt" onClick={onOpen} aria-label={(en?'Details ':'详情 ')+name}><Artwork item={item}/></button>:<div className="inventoryArt"><Artwork item={item}/></div>}{favorite&&<span className={'inventoryFavoriteMark'+(starPop?' motionStarPop':'')} onAnimationEnd={()=>setStarPop(false)} title={en?'Favorite':'已收藏'}><img src="/reference/ui/star2.png" alt=""/></span>}
 <div className="inventoryIdentity"><button type="button" className={'inventoryName cardCopyName'+(copied?' is-copied':'')} onClick={handleCopyName} title={(en?'Click to copy name: ':'点击复制名称：')+name}>{name}</button><div className="inventoryNumbers"><span>{en?'Owned':'拥有'} <strong>×{count??'—'}</strong></span>{foundryCraft&&<FoundryCraftIcon compact phase={foundryCraft.phase} count={foundryCraft.count} completionMs={foundryCraft.completionMs} en={en}/>}{vaulted!==null&&<span className="inventoryVaultBadge"><img src={'/reference/ui/'+(vaulted?'vaulted.png':'notVaulted.png')} alt=""/>{en?(vaulted?'Vaulted':'Unvaulted'):(vaulted?'已入库':'未入库')}</span>}{rarity&&<span className="inventoryModRarity">{rarity}</span>}{upgraded&&<span className={upgradeRank!==null&&upgradeRank===maximumRank?'upgradeMaxRank':''}>{en?'Rank':'等级'} {upgradeRank??'—'}<span> / {maximumRank??'—'}</span></span>}{topBonus&&topBonusMeta&&<span className="inventoryProgenitorBadge" title={bonuses.map(b=>`${progenitorElementMeta(b.element,en).label} ${Math.round(b.percent)}%`).join(' · ')} style={{display:'inline-flex',alignItems:'center',gap:4,padding:'1px 6px',borderRadius:4,border:`1px solid ${topBonusMeta.color}66`,background:`${topBonusMeta.color}18`,color:topBonusMeta.color,fontSize:11,fontWeight:500,fontVariantNumeric:'tabular-nums'}}>{topBonusMeta.icon?<img src={topBonusMeta.icon} alt={topBonusMeta.label} style={{width:14,height:14,objectFit:'contain'}}/>:topBonusMeta.label} {Math.round(topBonus.percent)}%{bonuses.length>1?` +${bonuses.length-1}`:''}</span>}{equippedItems.length>0&&<span className="inventoryModUsedBy" title={equippedItems.join(en?', ':'、')} style={{display:'inline-flex',alignItems:'center',gap:3,padding:'1px 5px',borderRadius:4,border:'1px solid #78c9ad55',background:'#78c9ad18',color:'#a7dfcc',fontSize:11}}>{en?`Equipped on ${equippedItems.length} ${equippedItems.length===1?'item':'items'}`:`已装备于 ${equippedItems.length} 件装备`}</span>}{mastered&&item.category!=='component'&&<svg className="inventoryMasteredMark" viewBox="0 0 24 24" role="img" aria-label={en?'Resulting item owned or mastered':'成品已拥有或精通'}><circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/></svg>}</div></div>
 {item.category==='component'&&<InventorySaleSummary id={item.id} en={en}/>}
 {upgraded?<UpgradePrices itemId={item.id} marketSlug={tradeSlug} name={name} englishName={item.name??name} rank={upgradeRank} maxRank={maximumRank} en={en} volume={liquidityVolume} buyPriceHint={liquidityBuyHint} prefillSellHint={prefillSellHint??(upgradeRank===0?(price??null):null)} category={item.category} onQuote={(rank,price,report)=>onQuote?.(item.id,rank,price,report)}/>:(()=>{const effectivePrice=illiquid?null:price;const showPrice=item.category==='component'||Boolean(tradeSlug)||(price!=null&&price>0);const showDucats=item.category==='component'||(ducats??0)>0;if(!showPrice&&!showDucats&&!tradeSlug)return null;const quoteTitle=[illiquid&&illiquidTitle?illiquidTitle:'',referencePriceTitle(priceMetadata,en)].filter(Boolean).join(' · ');return <div className="inventoryCardFooter"><div className="inventoryCardValues">{showPrice&&<div className="inventoryUnitQuote" title={quoteTitle}><span>{en?'Reference each':'参考单价'}</span><strong>{effectivePrice&&effectivePrice>0?Math.round(effectivePrice):'—'} <img src="/reference/ui/platinum.png" alt={en?'Platinum':'白金'}/>{illiquid&&<span className="inventoryIlliquidBadge" title={illiquidTitle||quoteTitle} style={ILLIQUID_BADGE_STYLE}>{en?'Low vol.':'低流通'}</span>}</strong></div>}{showDucats&&<div className="inventoryUnitQuote ducatQuote"><span>{useDucanator?(en?'Ducats / pt':'杜卡德 / 白金'):(en?'Ducats each':'单件杜卡德')}</span><strong>{useDucanator?inventoryDucatRatio(ducats,effectivePrice)?.toLocaleString(undefined,{maximumFractionDigits:2})??'—':ducats&&ducats>0?ducats:'—'} <img src="/reference/ui/ducats.png" alt={en?'Ducats':'杜卡德'}/></strong></div>}</div>{tradeSlug&&<button type="button" className="inventoryTradeButton" onClick={()=>openInventoryTrade({id:item.id,slug:tradeSlug,name,englishName:item.name??name})}>{en?'Trade':'交易'} <svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>}</div>;})()}
 </article>;
});
export default InventoryCard;

export const ArcaneCollectionCard=memo(function ArcaneCollectionCard({item,name,progress,en,onOpen}:{item:{id:string;image:string;imageUrl?:string;category:string;arcane?:{maximumRank:number;category?:string}};name:string;progress:ArcaneProgress;en:boolean;onOpen:()=>void}){
 const [copied,setCopied]=useState(false);
 const copiedTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);},[]);
 const handleCopyName=(e:React.MouseEvent<HTMLButtonElement>)=>{
  e.stopPropagation();
  void copyCardNameAndAnnounce(name,en).then(ok=>{
   if(!ok)return;
   if(copiedTimerRef.current!==null)clearTimeout(copiedTimerRef.current);
   setCopied(true);
   copiedTimerRef.current=setTimeout(()=>{copiedTimerRef.current=null;setCopied(false);},1200);
  });
 };
 const status=!progress.known?(en?'Progress unavailable':'进度待核实'):progress.maxed!>0?(en?'Max rank owned':'已拥有满级'):progress.remaining===0?(en?'Ready to max':'可升至满级'):(en?progress.remaining+' copies remaining':'还需 '+progress.remaining+' 份');
 const ranks=progress.ranks?Object.entries(progress.ranks).map(([rank,count])=>en?`${count} at rank ${rank}`:`等级 ${rank} ×${count}`).join(' · '):'';
 return <article role="button" tabIndex={0} className="inventoryArcaneCard" onClick={e=>{if((e.target as HTMLElement).closest('button'))return;onOpen();}} onKeyDown={e=>{if(e.target!==e.currentTarget||!['Enter',' '].includes(e.key))return;e.preventDefault();onOpen();}} title={ranks||status}><Artwork item={item}/><div><button type="button" className={'inventoryArcaneName cardCopyName'+(copied?' is-copied':'')} onClick={handleCopyName} title={(en?'Click to copy name: ':'点击复制名称：')+name}><strong>{name}</strong></button><small>{item.arcane?.category??(en?'Arcane':'赋能')}</small><div className="inventoryArcaneProgress" role="progressbar" aria-label={en?'Collection progress':'收集进度'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent??undefined}><span style={{width:(progress.percent??0)+'%'}}/></div><div className="inventoryArcaneNumbers"><b>{progress.known?`${progress.equivalent} / ${progress.required}`:'—'} {en?'copies':'份'}</b><span className={progress.known&&progress.remaining===0?'complete':''}>{status}</span></div></div></article>;
});
