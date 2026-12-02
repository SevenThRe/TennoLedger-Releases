import {referencePriceTitle} from './inventoryPriceMetadata';
import {inventoryDucatRatio} from './inventoryMarketModel';
import './inventoryFamilyParity.css';
import UpgradePrices from './UpgradePrices';
import type {ArcaneProgress} from './upgradeInventoryModel';
import {openInventoryTrade} from './inventoryTrade';
import {useContext,useEffect,useRef,useState} from 'react';
import {InventoryTradeContext,InventoryDucatContext,InventoryPriceContext,InventoryPriceMetadataContext,InventorySaleSummary} from './InventorySale';
import type {CraftBadgeInfo} from './pendingFoundryModel';
import Artwork from './Artwork';
export type ModData={rarity?:string;polarity?:string;baseDrain?:number;fusionLimit?:number;compatName?:string;levelStats?:{stats:string[]}[];wikiaThumbnail?:string};
export type ProgenitorBonus={element:string;percent:number};
const PROGENITOR_ELEMENTS:Record<string,{zh:string;en:string;color:string}>={
 impact:{zh:'冲击',en:'Impact',color:'#9ea8b8'},
 heat:{zh:'火焰',en:'Heat',color:'#f0935b'},
 fire:{zh:'火焰',en:'Heat',color:'#f0935b'},
 cold:{zh:'冰冻',en:'Cold',color:'#7cc4f5'},
 freeze:{zh:'冰冻',en:'Cold',color:'#7cc4f5'},
 electricity:{zh:'电击',en:'Electricity',color:'#b794f6'},
 electric:{zh:'电击',en:'Electricity',color:'#b794f6'},
 toxin:{zh:'毒素',en:'Toxin',color:'#7ed98b'},
 poison:{zh:'毒素',en:'Toxin',color:'#7ed98b'},
 magnetic:{zh:'磁力',en:'Magnetic',color:'#8ca9f7'},
 radiation:{zh:'辐射',en:'Radiation',color:'#e9cc6d'},
};
export function progenitorElementMeta(element:string,en:boolean):{label:string;color:string}{
 const key=element.replace(/^(?:DT_|InnateDamage|Innate)/i,'').trim().toLowerCase();
 const entry=PROGENITOR_ELEMENTS[key];
 return entry?{label:en?entry.en:entry.zh,color:entry.color}:{label:element,color:'#c9b4fb'};
}
export default function InventoryCard({item,name,count,en,onOpen,mastered=false,compact=false,favorite=false,canFavorite=false,onFavorite,upgradeRank=null,useDucanator=false,vaulted=null,onQuote,progenitorBonuses,modUsedBy,foundryCraft=null}:{item:{id:string;name?:string;imageUrl?:string;image:string;category:string;mod?:ModData};onQuote?:(id:string,rank:number,price:number|null)=>void;useDucanator?:boolean;vaulted?:boolean|null;upgradeRank?:number|null;mastered?:boolean;compact?:boolean;favorite?:boolean;canFavorite?:boolean;onFavorite?:()=>void;name:string;count:number|null;en:boolean;onOpen:()=>void;progenitorBonuses?:Record<string,ProgenitorBonus[]>|null;modUsedBy?:Record<string,string[]>|null;foundryCraft?:CraftBadgeInfo|null}){
 const prevFav=useRef(favorite);
 const [starPop,setStarPop]=useState(false);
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
 const craftLabel=foundryCraft?(foundryCraft.phase==='claimable'?(en?'Ready to claim':'待领取'):foundryCraft.phase==='crafting'&&foundryCraft.remainingText?(en?`Crafting · ${foundryCraft.remainingText}`:`锻造中 · ${foundryCraft.remainingText}`):(en?'In Foundry':'锻造中'))+(foundryCraft.count>1?` ×${foundryCraft.count}`:''):null;
 return <article className={'inventoryCard '+(m?'modInventory ':'')+(item.category==='component'?'hasSaleSafety ':'')+(hasDetails?'hasDetails ':'')+craftClass+(compact?'compactInventoryCard':'')} data-rarity={m?.rarity?.toLowerCase()} tabIndex={hasDetails?0:undefined} aria-label={(en?'Open details for ':'查看详情 ')+name} onClick={e=>{if(hasDetails&&!(e.target as HTMLElement).closest('button'))onOpen();}} onKeyDown={e=>{if(hasDetails&&e.target===e.currentTarget&&['Enter',' '].includes(e.key)){e.preventDefault();onOpen();}}}>
 {hasDetails?<button className="inventoryArt" onClick={onOpen} aria-label={(en?'Details ':'详情 ')+name}><Artwork item={item}/></button>:<div className="inventoryArt"><Artwork item={item}/></div>}{favorite&&<span className={'inventoryFavoriteMark'+(starPop?' motionStarPop':'')} onAnimationEnd={()=>setStarPop(false)} title={en?'Favorite':'已收藏'}><img src="/reference/ui/star2.png" alt=""/></span>}
 <div className="inventoryIdentity"><button className="inventoryName" onClick={()=>hasDetails&&onOpen()} tabIndex={hasDetails?0:-1} title={name}>{name}</button><div className="inventoryNumbers"><span>{en?'Owned':'拥有'} <strong>×{count??'—'}</strong></span>{craftLabel&&foundryCraft&&<span className={'inventoryFoundryBadge '+foundryCraft.phase} title={en?'In Foundry':'铸造台状态'}>{craftLabel}</span>}{vaulted!==null&&<span className="inventoryVaultBadge"><img src={'/reference/ui/'+(vaulted?'vaulted.png':'notVaulted.png')} alt=""/>{en?(vaulted?'Vaulted':'Unvaulted'):(vaulted?'已入库':'未入库')}</span>}{rarity&&<span className="inventoryModRarity">{rarity}</span>}{upgraded&&<span className={upgradeRank!==null&&upgradeRank===maximumRank?'upgradeMaxRank':''}>{en?'Rank':'等级'} {upgradeRank??'—'}<span> / {maximumRank??'—'}</span></span>}{topBonus&&topBonusMeta&&<span className="inventoryProgenitorBadge" title={bonuses.map(b=>`${progenitorElementMeta(b.element,en).label} ${Math.round(b.percent)}%`).join(' · ')} style={{display:'inline-flex',alignItems:'center',gap:3,padding:'1px 5px',borderRadius:4,border:`1px solid ${topBonusMeta.color}66`,background:`${topBonusMeta.color}18`,color:topBonusMeta.color,fontSize:11,fontWeight:500}}>{topBonusMeta.label} {Math.round(topBonus.percent)}%{bonuses.length>1?` +${bonuses.length-1}`:''}</span>}{equippedItems.length>0&&<span className="inventoryModUsedBy" title={equippedItems.join(en?', ':'、')} style={{display:'inline-flex',alignItems:'center',gap:3,padding:'1px 5px',borderRadius:4,border:'1px solid #78c9ad55',background:'#78c9ad18',color:'#a7dfcc',fontSize:11}}>{en?`Equipped on ${equippedItems.length} ${equippedItems.length===1?'item':'items'}`:`已装备于 ${equippedItems.length} 件装备`}</span>}{mastered&&item.category!=='component'&&<svg className="inventoryMasteredMark" viewBox="0 0 24 24" role="img" aria-label={en?'Resulting item owned or mastered':'成品已拥有或精通'}><circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/></svg>}</div></div>
 {item.category==='component'&&<InventorySaleSummary id={item.id} en={en}/>}
 {upgraded?<UpgradePrices itemId={item.id} marketSlug={tradeSlug} name={name} englishName={item.name??name} rank={upgradeRank} maxRank={maximumRank} en={en} onQuote={(rank,price)=>onQuote?.(item.id,rank,price)}/>:(()=>{const showPrice=item.category==='component'||Boolean(tradeSlug)||(price!=null&&price>0);const showDucats=item.category==='component'||(ducats??0)>0;if(!showPrice&&!showDucats&&!tradeSlug)return null;return <div className="inventoryCardFooter"><div className="inventoryCardValues">{showPrice&&<div className="inventoryUnitQuote" title={referencePriceTitle(priceMetadata,en)}><span>{en?'Reference each':'参考单价'}</span><strong>{price&&price>0?price:'—'} <img src="/reference/ui/platinum.png" alt={en?'Platinum':'白金'}/></strong></div>}{showDucats&&<div className="inventoryUnitQuote ducatQuote"><span>{useDucanator?(en?'Ducats / pt':'杜卡德 / 白金'):(en?'Ducats each':'单件杜卡德')}</span><strong>{useDucanator?inventoryDucatRatio(ducats,price)?.toLocaleString(undefined,{maximumFractionDigits:2})??'—':ducats&&ducats>0?ducats:'—'} <img src="/reference/ui/ducats.png" alt={en?'Ducats':'杜卡德'}/></strong></div>}</div>{tradeSlug&&<button type="button" className="inventoryTradeButton" onClick={()=>openInventoryTrade({id:item.id,slug:tradeSlug,name,englishName:item.name??name})}>{en?'Trade':'交易'} <svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>}</div>;})()}
 </article>;
}

export function ArcaneCollectionCard({item,name,progress,en,onOpen}:{item:{id:string;image:string;imageUrl?:string;category:string;arcane?:{maximumRank:number;category?:string}};name:string;progress:ArcaneProgress;en:boolean;onOpen:()=>void}){
 const status=!progress.known?(en?'Progress unavailable':'进度待核实'):progress.maxed!>0?(en?'Max rank owned':'已拥有满级'):progress.remaining===0?(en?'Ready to max':'可升至满级'):(en?progress.remaining+' copies remaining':'还需 '+progress.remaining+' 份');
 const ranks=progress.ranks?Object.entries(progress.ranks).map(([rank,count])=>en?`${count} at rank ${rank}`:`等级 ${rank} ×${count}`).join(' · '):'';
 return <button type="button" className="inventoryArcaneCard" onClick={onOpen} title={ranks||status}><Artwork item={item}/><div><strong>{name}</strong><small>{item.arcane?.category??(en?'Arcane':'赋能')}</small><div className="inventoryArcaneProgress" role="progressbar" aria-label={en?'Collection progress':'收集进度'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent??undefined}><span style={{width:(progress.percent??0)+'%'}}/></div><div className="inventoryArcaneNumbers"><b>{progress.known?`${progress.equivalent} / ${progress.required}`:'—'} {en?'copies':'份'}</b><span className={progress.known&&progress.remaining===0?'complete':''}>{status}</span></div></div></button>;
}
