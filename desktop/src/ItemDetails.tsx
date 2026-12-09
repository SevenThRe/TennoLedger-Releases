import {detailPartRows,localizeItemDetail,type LocalizedItemDetail} from './detailParts';
import type {Sources} from './masteryModel';
import {relicAcquisition} from './relicAliases';
import RelicOverview,{refinementLabel} from './RelicOverview';
import {useDropLocation} from './useDropLocation';
import {localizeRelicBase} from './dropLocation';
import {itemName,craftingNames} from './itemNames';
import {extractLocationHint} from './foundryPartAcquisitionModel';
import {relicImage} from './relicImage';
import type {Relic,Inventory} from './relicModel';
import WikiLinks from './WikiLinks';
import {resolveWikiParent} from './wiki';
import {useEffect,useMemo,useState,useContext,useRef} from 'react';
import {createPortal} from 'react-dom';
import {InventoryTradeContext,InventoryPriceContext} from './InventorySale';
import {openInventoryTrade} from './inventoryTrade';
import Artwork from './Artwork';
import {buildParentIndex,directUpstream} from './craftingUpstreamModel';
import {progenitorElementMeta,type ProgenitorBonus} from './InventoryCard';
import {useEscapeHandler} from './escapeStack';
import {m} from 'motion/react';
import {MOTION_EASE} from './motionModel';
import {modalBackdropProps,modalPanelProps,TabPill,useMotion} from './MotionProvider';
import {ORDIS_OPEN_WITH_PROMPT_EVENT,type OrdisOpenPromptDetail} from './ordisModel';
import './itemDetails.css';

export type ItemDetailsSnapshot=Inventory&{progenitorBonuses?:Record<string,ProgenitorBonus[]>|null;modUsedBy?:Record<string,string[]>|null};
export type DetailItem={detail?:Detail;mod?:{wikiaThumbnail?:string};id:string;name:string;zh:string;image?:string;imageUrl?:string;category:string;recipe?:{output:number;parts:{itemId:string;quantity:number;reusable?:boolean}[]};displayParts?:{itemId:string;quantity:number}[]};
type Detail={passive?:string;abilities?:{name:string;description:string;image:string}[];description:string;wiki:string;stats:Record<string,number>;drops:{location:string;chance:number}[];components:string[]};
const labels:Record<string,[string,string]>={health:['基础生命值','Base health'],shield:['基础护盾','Base shield'],armor:['基础护甲','Base armor'],power:['基础能量','Base energy'],sprintSpeed:['冲刺速度','Sprint speed'],criticalChance:['暴击几率','Critical chance'],criticalMultiplier:['暴击倍率','Critical multiplier'],procChance:['触发几率','Status chance'],fireRate:['攻击速度','Fire rate'],accuracy:['精准度','Accuracy'],magazineSize:['弹匣容量','Magazine'],reloadTime:['装填时间','Reload time'],totalDamage:['总伤害','Total damage'],range:['攻击范围','Range'],comboDuration:['连击持续时间','Combo duration'],blockingAngle:['格挡角度','Blocking angle']};
let cachedDetailsZh:Record<string,LocalizedItemDetail>|null=null;
let detailsZhPromise:Promise<Record<string,LocalizedItemDetail>>|null=null;
function loadDetailsZh():Promise<Record<string,LocalizedItemDetail>>{
 if(cachedDetailsZh)return Promise.resolve(cachedDetailsZh);
 if(!detailsZhPromise){
  detailsZhPromise=fetch('/item-details-zh.json').then(r=>r.ok?r.json():null).then(d=>{
   const items=(d&&typeof d==='object'&&d.items&&typeof d.items==='object'?d.items:{}) as Record<string,LocalizedItemDetail>;
   cachedDetailsZh=items;
   return items;
  }).catch(()=>{detailsZhPromise=null;return {};});
 }
 return detailsZhPromise;
}
export default function ItemDetails({item,items,en,counts,complete,favorites,onFavorite,onClose,onTree,onOpenRelated,canFavorite,initialPart=null,snapshot,progenitorBonuses,modUsedBy,actionError='' }:{actionError?:string;snapshot?:ItemDetailsSnapshot|null;progenitorBonuses?:Record<string,ProgenitorBonus[]>|null;modUsedBy?:Record<string,string[]>|null;initialPart?:string|null;item:DetailItem;items:Map<string,DetailItem>;en:boolean;counts:Record<string,number>;complete:boolean;favorites:string[];onFavorite:(id:string)=>void;onClose:()=>void;onTree?:()=>void;onOpenRelated?:(id:string)=>void;canFavorite:boolean}){
 const tradeSlugs=useContext(InventoryTradeContext),prices=useContext(InventoryPriceContext),dialog=useRef<HTMLElement>(null); const motion = useMotion(), { reduced } = motion;
 const [openedRelic,setOpenedRelic]=useState<Relic|null>(null);
 useEffect(()=>setOpenedRelic(null),[item.id]);
 const locationName=useDropLocation(en);
 const [sources,setSources]=useState<Sources|null>(null);
 const [relics,setRelics]=useState<Relic[]>([]),[loadError,setLoadError]=useState('');
 useEffect(()=>{let active=true;void Promise.all(['/relic-catalog.json','/mastery-sources.json'].map(url=>fetch(url).then(r=>{if(!r.ok)throw Error('Acquisition catalog unavailable');return r.json();}))).then(([r,s])=>{if(active){setRelics(r.items);setSources(s);}}).catch(e=>{if(active)setLoadError(String(e));});return()=>{active=false;};},[]);
 const [detailsLoaded,setDetailsLoaded]=useState(false),[loadedDetails,setDetails]=useState<Record<string,Detail>>({}),[detailsZh,setDetailsZh]=useState<Record<string,LocalizedItemDetail>>(()=>cachedDetailsZh??{}),[selected,setSelected]=useState<string|null>(null),[usedExpanded,setUsedExpanded]=useState(false);
 const details=item.detail?{...loadedDetails,[item.id]:item.detail}:loadedDetails;
 const L=(zh:string,english:string)=>en?english:zh,name=(i?:DetailItem)=>itemName(i,en),describePart=useMemo(()=>craftingNames(items,en),[items,en]),describePartEn=useMemo(()=>craftingNames(items,true),[items]),data=localizeItemDetail(details[item.id],detailsZh[item.id],en);
 const selectedDetail=selected?localizeItemDetail(details[selected],detailsZh[selected],en):undefined;
 const selectedDescription=(()=>{
  if(!selected||selected===item.id)return '';
  if(en)return (selectedDetail?.description??'').replace(/<[^>]*>/g,'');
  const directZh=detailsZh[selected]?.description?.trim();
  if(directZh)return directZh.replace(/<[^>]*>/g,'');
  const altId=selected.endsWith('Blueprint')?selected.slice(0,-'Blueprint'.length)+'Component':selected.endsWith('Component')?selected.slice(0,-'Component'.length)+'Blueprint':null;
  const altZh=altId?detailsZh[altId]?.description?.trim():'';
  if(altZh)return altZh.replace(/<[^>]*>/g,'');
  const raw=(selectedDetail?.description??'').replace(/<[^>]*>/g,'').trim();
  if(!raw)return '';
  const parentRaw=(details[item.id]?.description??'').replace(/<[^>]*>/g,'').trim();
  if(parentRaw&&raw===parentRaw)return '';
  return /[\u4e00-\u9fff]/.test(raw)?raw:'';
 })();
 const selectedLocationHint=extractLocationHint(selectedDetail?.description??details[selected??'']?.description);
 const parentIndex=useMemo(()=>buildParentIndex(items.values()),[items]);
 const usedFor=useMemo(()=>directUpstream(item.id,parentIndex,id=>name(items.get(id))),[item.id,parentIndex,items,en]);
 const wikiParent=useMemo(()=>resolveWikiParent(item.id,items,parentIndex,id=>details[id]?.wiki),[item.id,items,parentIndex,details]);
 useEffect(()=>setUsedExpanded(false),[item.id]);
 const parts=item.displayParts??item.recipe?.parts??data?.components.map(itemId=>({itemId,quantity:0}))??[];
 useEffect(()=>{let active=true;fetch('/item-details.json').then(r=>{if(!r.ok)throw Error('Item details unavailable');return r.json();}).then(d=>{if(active)setDetails(d.items);}).catch(e=>{if(active)setLoadError(String(e));}).finally(()=>{if(active)setDetailsLoaded(true);});return()=>{active=false;};},[]);
 useEffect(()=>{if(en)return;let active=true;void loadDetailsZh().then(items=>{if(active)setDetailsZh(items);});return()=>{active=false;};},[en]);
 const partKey=parts.map(p=>p.itemId).join('|');
 useEffect(()=>setSelected(initialPart&&parts.some(p=>p.itemId===initialPart)?initialPart:parts[0]?.itemId??item.id),[item.id,partKey,initialPart]);
 const relicDrops=selected?relicAcquisition(relics,selected,{counts,complete},sources):[];
 const star=(id:string)=><button className="detailStar" disabled={!canFavorite} aria-label={L('收藏 ','Favorite ')+name(items.get(id))} aria-pressed={favorites.includes(id)} onClick={e=>{e.stopPropagation();onFavorite(id);}}><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/></svg></button>;
 const value=(key:string,n:number)=>['criticalChance','procChance'].includes(key)?`${+(n*100).toFixed(2)}%`:+n.toFixed(2);
 const componentRows=detailPartRows(parts.length?parts:[{itemId:item.id,quantity:0}],counts,complete),partItem=selected?items.get(selected)??item:item;
 const categoryLabel:Record<string,string>={warframe:L('战甲','Warframe'),primary:L('主武器','Primary'),secondary:L('副武器','Secondary'),melee:L('近战武器','Melee'),amp:L('增幅器','Amp'),archwing:L('曲翼','Archwing'),archgun:L('曲翼枪械','Archgun'),archmelee:L('曲翼近战','Archmelee'),companion:L('同伴','Companion'),pet:L('同伴','Companion'),sentinel:L('守护','Sentinel'),sentinelweapon:L('守护武器','Sentinel Weapon'),necramech:L('殁世机甲','Necramech'),'k-drive':L('K式悬浮板','K-Drive'),plexus:L('星舰中枢','Plexus'),mod:L('MOD','Mod'),arcane:L('赋能','Arcane'),component:L('部件','Component'),resource:L('资源','Resource'),misc:L('杂项','Misc')};
 const hasStats=!!Object.keys(data?.stats??{}).length||!!data?.abilities?.length||!!data?.passive;
 const itemBonuses=((progenitorBonuses??snapshot?.progenitorBonuses)?.[item.id]??[]).filter(b=>b&&typeof b.element==='string'&&typeof b.percent==='number'&&Number.isFinite(b.percent)).sort((a,b)=>b.percent-a.percent);
 const modEquippedOn=item.category==='mod'?((modUsedBy??snapshot?.modUsedBy)?.[item.id]??[]).filter(Boolean):[];
 useEscapeHandler(true,()=>{if(openedRelic)return false;onClose();});
 const wasRelicOpen=useRef(false);
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;dialog.current?.focus();return()=>{previous?.focus();};},[]);
 useEffect(()=>{if(openedRelic){wasRelicOpen.current=true;return;}if(wasRelicOpen.current){wasRelicOpen.current=false;if(dialog.current&&!dialog.current.contains(document.activeElement))dialog.current.focus();}const key=(e:KeyboardEvent)=>{if(e.key==='Tab'){const nodes=[...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,[tabindex="0"]')??[])].filter(n=>n.getClientRects().length);if(!nodes.length)return;const first=nodes[0],last=nodes.at(-1)!;if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);};},[openedRelic]);
 const modal=<m.div className="modalShade itemDetailsShade" {...modalBackdropProps(motion)} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><m.section ref={dialog} tabIndex={-1} className="itemDetailsModal" {...modalPanelProps(motion)} role="dialog" aria-modal="true" aria-label={name(item)}>
 <header className="itemDetailsHeader"><div className="itemDetailsArtwork"><Artwork item={item}/></div><div className="itemDetailsTitle"><h2>{name(item)}</h2><div style={{display:'flex',flexWrap:'wrap',gap:6,alignItems:'center'}}><span className="itemDetailsBadge">{categoryLabel[item.category]??item.category}</span>{itemBonuses.map((bonus,idx)=>{const meta=progenitorElementMeta(bonus.element,en);return <span key={`${bonus.element}-${idx}`} className="itemDetailsBadge" title={`${meta.label} ${Math.round(bonus.percent)}% · ${L('玄骸 / 信条 / 终幕元素加成','Progenitor elemental bonus')}`} style={{display:'inline-flex',alignItems:'center',gap:4,borderColor:`${meta.color}66`,background:`${meta.color}18`,color:meta.color,fontVariantNumeric:'tabular-nums'}}>{meta.icon?<img src={meta.icon} alt={meta.label} style={{width:14,height:14,objectFit:'contain'}}/>:meta.label} {Math.round(bonus.percent)}%</span>;})}{modEquippedOn.length>0&&<span className="itemDetailsBadge" style={{borderColor:'#78c9ad55',background:'#78c9ad18',color:'#a7dfcc'}}>{en?`Equipped on ${modEquippedOn.length} ${modEquippedOn.length===1?'item':'items'}`:`已装备于 ${modEquippedOn.length} 件装备`}</span>}</div></div>{star(item.id)}<button type="button" className="itemDetailsClose" aria-label={L('关闭','Close')} onClick={onClose}><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
 <div className="itemDetailsContent">{(loadError||actionError)&&<p role="alert">{actionError||loadError}</p>}
 {!item.detail&&!detailsLoaded?<div className="itemDetailsSkeleton" role="status" aria-label={L('正在加载物品详情…','Loading item details…')}><div className="motionSkeleton itemDetailsSkelLine wide"/><div className="motionSkeleton itemDetailsSkelLine"/><div className="itemDetailsSkelGrid"><div className="motionSkeleton itemDetailsSkelPane"/><div className="motionSkeleton itemDetailsSkelPane"/></div></div>:<><div className="foundryItemIntro"><p className="itemDetailsDescription">{(data?.description??'').replace(/<[^>]*>/g,'')}</p><div className="foundryItemLinks">{onTree&&item.recipe&&parts.length>1&&<button className="itemDetailsButton" onClick={onTree}><svg viewBox="0 0 24 24"><path d="M12 8v4M5 16v-4h14v4"/><rect x="8" y="2" width="8" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="16" y="16" width="6" height="6" rx="1"/></svg>{L('制造树','Crafting tree')}</button>}<button type="button" className="itemDetailsButton" onClick={()=>{const label=name(item);onClose();window.dispatchEvent(new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT,{detail:{prompt:L(`帮我分析「${label}」（itemId: ${item.id}）：我目前差哪些材料、最快怎么刷、市场行情如何？`,`Analyze "${label}" (itemId: ${item.id}): missing parts, best farm route, and live market value?`),autoSend:true,focusedItem:{id:item.id,name:item.name,zh:item.zh,category:item.category}}}));}}><svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/></svg>{L('问奥迪斯','Ask Ordis')}</button><WikiLinks name={item.name} zh={item.zh} en={en} itemId={item.id} category={item.category} officialWiki={data?.wiki} parent={wikiParent}/></div>{modEquippedOn.length>0&&<div className="foundryUsedFor"><span className="foundryUsedForLabel">{L('已装备于','Equipped on')} <small>{modEquippedOn.length}</small></span><div className="foundryUsedForList">{modEquippedOn.slice(0,12).map((ref,idx)=>{const equipped=items.get(ref),label=equipped?name(equipped):ref;const body=<>{equipped&&<Artwork item={equipped}/>}<span>{label}</span>{onOpenRelated&&equipped&&<span aria-hidden="true">›</span>}</>;return onOpenRelated&&equipped?<button type="button" className="foundryUsedChip" key={`${ref}-${idx}`} title={label} onClick={()=>onOpenRelated(equipped.id)}>{body}</button>:<span className="foundryUsedChip readonly" key={`${ref}-${idx}`} title={label}>{body}</span>;})}{modEquippedOn.length>12&&<span className="foundryUsedChip readonly">+{modEquippedOn.length-12}</span>}</div></div>}{usedFor.length>0&&<div className="foundryUsedFor"><span className="foundryUsedForLabel">{L('用于制造','Used to craft')} <small>{usedFor.length}</small></span><div className="foundryUsedForList">{(usedExpanded?usedFor:usedFor.slice(0,6)).map(edge=>{const parent=items.get(edge.itemId),label=parent?name(parent):edge.itemId;const body=<><Artwork item={parent}/><span>{label}</span>{edge.quantity>1&&<small>×{edge.quantity}</small>}{onOpenRelated&&parent&&<span aria-hidden="true">›</span>}</>;return onOpenRelated&&parent?<button type="button" className="foundryUsedChip" key={edge.itemId} title={`${label}${edge.quantity>1?` ×${edge.quantity}`:''}`} onClick={()=>onOpenRelated(edge.itemId)}>{body}</button>:<span className="foundryUsedChip readonly" key={edge.itemId} title={`${label}${edge.quantity>1?` ×${edge.quantity}`:''}`}>{body}</span>;})}{usedFor.length>6&&<button type="button" className="foundryUsedChip toggle" onClick={()=>setUsedExpanded(v=>!v)}>{usedExpanded?L('收起','Less'):`+${usedFor.length-6}`}</button>}</div></div>}</div>
 <div className={'foundryItemAcquisition'+(parts.length>1?'':' single')}>
 {parts.length>1&&<section className="itemDetailsPanel foundryComponentPanel"><div className="itemDetailsSectionHeading"><h3>{L('部件','Components')}</h3><span>{parts.length}</span></div><div className="foundryComponentList">{componentRows.map(part=>{const i=items.get(part.itemId);return <div className={'foundryComponentRow'+(part.sufficient?' owned':'')} key={part.key}><button type="button" className={'foundryComponentSelect motionTabBtn'+(selected===part.itemId?' selected':'')} onClick={()=>setSelected(part.itemId)}>{selected===part.itemId&&<TabPill layoutId="detail-part-rail" className="motionTierRail"/>}<Artwork item={i}/><span className="foundryComponentText"><strong>{describePart(part.itemId)}</strong><span>{part.quantity>0?`${part.available??'—'} / ${part.quantity} ${L('拥有','owned')}`:L('拥有 ×','Owned ×')+(part.available??'—')}{part.sufficient&&' ✓'}</span></span></button>{star(part.itemId)}</div>;})}</div></section>}
 <section className="itemDetailsPanel foundryComponentDetails"><m.div key={selected??item.id} className="foundryComponentDetailsInner" initial={reduced?{opacity:0}:{opacity:0,y:4}} animate={{opacity:1,y:0}} transition={reduced?{duration:0.08,ease:'easeOut'}:{duration:0.13,ease:MOTION_EASE.outExpo}}><div className="foundrySelectedComponentHeader"><Artwork item={partItem}/><div><h3>{selected?describePart(selected):name(partItem)}</h3><p className="itemDetailsDescription">{selectedDescription}</p></div>{selected&&tradeSlugs[selected]&&<button type="button" className="detailTradeButton" onClick={()=>openInventoryTrade({id:selected,slug:tradeSlugs[selected],name:describePart(selected),englishName:describePartEn(selected)})}>{L('交易','Trade')} <strong>{prices[selected]??'—'} <img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/></strong></button>}</div>
 {parts.length<=1&&<div className="foundrySingleOwnership">{L('拥有 ×','Owned ×')}{componentRows[0]?.available??'—'}</div>}
 <div className="itemDetailsSectionHeading foundryLocationsHeading"><h3>{L('获取途径','Where to find it')}</h3></div><div className="itemDetailsLocationList">{relicDrops.length?relicDrops.map(r=>{const relicLabel=localizeRelicBase(r.base,en);return <button type="button" className={'itemDetailsLocationRow'+((r.count??0)>0?' owned':'')} onClick={()=>setOpenedRelic(r)} aria-label={L('查看遗物 ','View relic rewards ')+relicLabel+' '+refinementLabel(r.refinement,en)} key={r.id}><img src={relicImage(r.era,r.refinement)} alt=""/><span>{relicLabel} <small>{refinementLabel(r.refinement,en)}{(r.count??0)>0&&<span>{L('拥有 ×','Owned ×')}{r.count}</span>}</small></span><strong>{+r.chance.toFixed(2)}%</strong><svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>;}):selected&&details[selected]?.drops?.length?details[selected].drops.map((drop,index)=><div className="itemDetailsLocationRow" key={index}><span/><span>{locationName(drop.location)}</span><strong>{+Number(drop.chance).toFixed(2)}%</strong></div>):selectedLocationHint?<div className="itemDetailsLocationRow"><img src="/reference/ui/galaxy.png" alt=""/><span>{locationName(selectedLocationHint)}</span><strong/></div>:<div className="itemDetailsNote">{L('未找到该物品的掉落信息','No drops were found for this item')}</div>}</div></m.div></section></div>
 {hasStats&&<details className="itemDetailsPanel foundryItemStats" open><summary><h3>{L('属性与技能','Stats & abilities')}</h3><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div className="foundryStatsContent"><div className="foundryStatGrid">{Object.entries(data?.stats??{}).map(([key,n])=><div className="foundryStat" key={key}><span>{labels[key]?.[en?1:0]??key}</span><strong>{value(key,n)}</strong></div>)}</div>{data?.passive&&!data.passive.includes('|')&&<div className="foundryPassive"><strong>{L('被动','Passive')}</strong><p>{data.passive.replace(/<[^>]*>/g,'')}</p></div>}{!!data?.abilities?.length&&<div className="foundryAbilities">{data.abilities.map((a,index)=><div className="foundryAbility" key={a.name}><div className="foundryAbilityIcon">{a.image&&<img src={a.image} alt=""/>}<span>{index+1}</span></div><div><h4>{a.name}</h4><p>{a.description.replace(/<[^>]*>/g,'')}</p></div></div>)}</div>}</div></details>}
 </>}
 </div></m.section>{openedRelic&&<RelicOverview relic={openedRelic} variants={relics} counts={counts} complete={complete} snapshot={snapshot} en={en} onClose={()=>setOpenedRelic(null)}/>}
 </m.div>;
 return typeof document!=='undefined'?createPortal(modal,document.body):modal;
}
