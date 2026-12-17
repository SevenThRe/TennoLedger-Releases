import NumberFlow from '@number-flow/react';
import {useMotion} from './MotionProvider';
import {startMarketPrices,useMarketPrices} from './useMarketPrices';
import {parseTradeWhisperDetected,resolveTradeWhisperItem} from './tradeWhisperOverlayModel';
import {rewardPrices} from './rewardPrices';
import {missionZh} from './worldModel';
import RelicRecommendationsOverlay from './RelicRecommendationsOverlay';
import TradeOverlayActions from './TradeOverlayActions';
import {inventorySetState,type InventorySet} from './inventorySetsModel';
import OrdisAvatar from './OrdisAvatar';
import {useOrdisAppearance} from './useOrdisAppearance';
import {useOrdisCompanionHidden} from './useOrdisIdlePrefs';
import {buildIntactChanceMap,buildIntactChanceRangeMap,collectParentBlueprintIds,isRelicRewardInFoundry,mergeRelicRewardPrices,rankRelicRewardChoices,type IntactChanceRange,type LiveRewardQuoteLike,type RelicRewardCandidate} from './relicRewardAdvisorModel';
import {isInventoryAvailable} from './resourceDemand';
import {parseRivenCapture,captureComparisonRows,capturePrimaryCard,captureCardSignature,captureSimilarRequest,type CaptureWeaponCatalogEntry} from './rivenCaptureModel';
import {parseMergedRivens,type MergedRiven} from './rivenMergedModel';
import {useMarketSession} from './MarketAccount';
import {localizeBackendError} from './backendErrorModel';
import {mergeRelicAliases} from './relicAliases';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';import {invoke} from '@tauri-apps/api/core';import {listen} from '@tauri-apps/api/event';import {getCurrentWindow} from '@tauri-apps/api/window';import {useTranslation} from 'react-i18next';import {native} from './api';import {overlayKind,overlayDefaults,formatRewardCopyText,nextRewardAutoCopy,buildOverlayRewardVaultedMap,isOverlayRewardVaulted,isOverlayItemFavorited,isOverlayComponentSufficient,resolveOverlaySetPrice,type OverlayKind,type OverlayPreferences,type RewardAutoCopyState} from './overlayModel';import {builtComponentIdsByReward,rewardOwnedCount} from './ownedRelicRewards';import type {Sources} from './masteryModel';import {useEscapeHandler} from './escapeStack';import {ThemeRuntime} from './useTheme';import {useCollectionSnapshot} from './useCollectionSnapshot';import type {Relic} from './relicModel';import {rewardQuote,cachedRewardQuote} from './priceService';import Artwork from './Artwork';import {craftingNames} from './itemNames';import type {DetailItem} from './ItemDetails';import './gameOverlay.css';
type OverlayCatalogItem=DetailItem&{vaulted?:boolean|null;maxRank?:number|null};
type Data={expiresInMs?:number|null;kind:OverlayKind;payload:any;preview:boolean;preferences:OverlayPreferences};
export default function GameOverlay(){useEffect(startMarketPrices,[]);const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a,kind=overlayKind(new URLSearchParams(location.search).get('overlay'));
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[noticeExpired,setNoticeExpired]=useState(false);
 useEffect(()=>{if(kind!=='game-notification'||!data)return;setNoticeExpired(false);const timer=setTimeout(()=>setNoticeExpired(true),data.expiresInMs??6500);return()=>clearTimeout(timer);},[kind,data]);useEffect(()=>{document.documentElement.dataset.overlay='true';document.documentElement.dataset.overlayKind=kind??'';return()=>{delete document.documentElement.dataset.overlay;delete document.documentElement.dataset.overlayKind;};},[]);
 useEffect(()=>{if(!native){if(kind)void fetch('/qa/overlay-preview.json').then(r=>r.json()).then(samples=>setData({kind,preferences:overlayDefaults,preview:true,payload:samples[kind]})).catch(e=>setError(localizeBackendError(e,en?'en':'zh')));return;}let live=true;const reload=()=>void invoke<Data>('overlay_content').then(v=>{if(live)setData(v);}).catch(e=>{if(live)setError(localizeBackendError(e,en?'en':'zh'));});reload();const off=listen('overlay-content-updated',reload);return()=>{live=false;void off.then(f=>f()).catch(()=>{});};},[kind,en]);
 useEffect(()=>{if(!native)return;let last=0;const touch=()=>{if(Date.now()-last<5000)return;last=Date.now();void invoke('overlay_touch').catch(()=>{});};window.addEventListener('pointerdown',touch);window.addEventListener('keydown',touch);return()=>{window.removeEventListener('pointerdown',touch);window.removeEventListener('keydown',touch);};},[]);
 const lastCloseRef=useRef(0);
 const close=()=>{if(!native)return;const now=Date.now();if(now-lastCloseRef.current<250)return;lastCloseRef.current=now;void invoke('overlay_close').catch(e=>{setError(localizeBackendError(e,en?'en':'zh'));void getCurrentWindow().hide().catch(()=>{});});};useEscapeHandler(true,close);
 if(!kind)return <p>{L('覆盖层类型无效','Invalid overlay')}</p>;const titles:Record<OverlayKind,[string,string]>={'relic-rewards':['遗物奖励','Relic rewards'],'relic-recommendations':['遗物推荐','Relic recommendations'],'trade-finished':['交易完成','Trade completed'],'trade-whisper':['WM 交易来客','WFM Trade Whisper'],'riven-chat':['聊天紫卡','Chat Riven'],'riven-reroll':['洗练对比','Reroll comparison'],'game-notification':['游戏通知','In-game notification']};
 if(kind==='game-notification'&&noticeExpired)return null;
 if(kind==='game-notification'){const rawTitle=String(data?.payload?.title||''),rawBody=String(data?.payload?.body||''),previewTitle=data?.preview&&en&&rawTitle==='稀有奖励提醒'?'Rare reward alert':rawTitle,previewBody=data?.preview&&en&&rawBody.includes('此窗口为布局预览')?'Sample: a new invasion reward is active. Layout preview only; no real notification was sent.':rawBody;return <section className="gameOverlay compactGameNotice"><ThemeRuntime overlay/><div className="noticeContentWindow"><div className="noticeContentHolder"><div className="noticeSource"><img src="/tenno-ledger.svg" alt=""/><span>{previewTitle||L('游戏通知','Game notification')}</span></div><p>{error||(previewBody?previewBody.split(' · ').map(part=>en?part:missionZh[part]??part).join(' · '):L('读取中…','Loading…'))}</p></div></div></section>;}
 if(kind==='trade-whisper')return <section className={'gameOverlay '+kind}><ThemeRuntime overlay/>{error&&<p role="alert">{error}</p>}{!data?<p>{L('读取中…','Loading…')}</p>:<TradeWhisper data={data} en={en} onClose={close}/>}</section>;
 if(kind==='trade-finished')return <section className={'gameOverlay '+kind}><ThemeRuntime overlay/>{error&&<p role="alert">{error}</p>}{!data?<p>{L('读取中…','Loading…')}</p>:<Trade data={data} en={en} onClose={close}/>}</section>;
 return <section className={'gameOverlay '+kind}><ThemeRuntime overlay/><header><div className="overlayDragHandle" data-tauri-drag-region><img src="/tenno-ledger.svg" alt="" data-tauri-drag-region/><h1 data-tauri-drag-region>{L(...titles[kind])}</h1>{data?.preview&&<small data-tauri-drag-region>{L('布局预览 · 非真实数据','Layout preview · Sample data')}</small>}</div><button type="button" className="overlayCloseBtn" aria-label={L('关闭覆盖层','Close overlay')} onPointerDown={e=>{e.stopPropagation();if(e.button===0)close();}} onClick={close}>×</button></header>{error&&<p role="alert">{error}</p>}{!data?<p>{L('读取中…','Loading…')}</p>:kind==='relic-rewards'?<Rewards data={data} en={en} onClose={close}/>:kind==='relic-recommendations'?<RelicRecommendationsOverlay data={data} en={en}/>:<Riven data={data} en={en}/>}</section>;
}
function useCatalog(){const [items,setItems]=useState<Map<string,OverlayCatalogItem>>(new Map());useEffect(()=>{let live=true;void fetch('/catalog.json').then(r=>r.json()).then(d=>{if(live)setItems(new Map(d.items.map((i:OverlayCatalogItem)=>[i.id,i])));}).catch(()=>{});return()=>{live=false;};},[]);return items;}
export function Rewards({data,en,onClose}:{data:Data;en:boolean;onClose?:()=>void}){
 const session=useMarketSession(),platform=session.platform??'pc';
 const priceState=useMarketPrices(platform);
 const readCachedQuote=useCallback((slug:string)=>cachedRewardQuote(slug,platform),[platform]);
 const [ordisAppearance]=useOrdisAppearance();
 const ordisCompanionHidden=useOrdisCompanionHidden();
 const L=(a:string,b:string)=>en?b:a,items=useCatalog(),snapshot=useCollectionSnapshot(),displayName=useMemo(()=>craftingNames(items,en),[items,en]),[liveQuotes,setLiveQuotes]=useState<Record<string,LiveRewardQuoteLike>>({}),[liveSetPrices,setLiveSetPrices]=useState<Record<string,number|null>>({}),[copied,setCopied]=useState('');
 const [slugs,setSlugs]=useState<Record<string,string>>({}),[slugsLoaded,setSlugsLoaded]=useState(false),[ducats,setDucats]=useState<Record<string,number|null>>({}),[intactChances,setIntactChances]=useState<Record<string,number>>({}),[intactChanceRanges,setIntactChanceRanges]=useState<Record<string,IntactChanceRange>>({}),[vaultedByRewardId,setVaultedByRewardId]=useState<Record<string,boolean>>({}),[sources,setSources]=useState<Sources|null>(null),[sets,setSets]=useState<InventorySet[]>([]),[quotesSettledFor,setQuotesSettledFor]=useState('');
 const lastCopied=useRef<RewardAutoCopyState|null>(null);
 useEffect(()=>{let live=true;void fetch('/relic-catalog.json').then(r=>r.json()).then(d=>{if(!live)return;const relics=(d.items as Relic[])??[];const rewards=relics.flatMap(r=>r.rewards);setSlugs(Object.fromEntries(rewards.filter(w=>w.marketSlug).map(w=>[w.id,w.marketSlug!])));setDucats(Object.fromEntries(rewards.map(w=>[w.id,w.ducats??null])));setIntactChances(buildIntactChanceMap(relics));setIntactChanceRanges(buildIntactChanceRangeMap(relics));setVaultedByRewardId(buildOverlayRewardVaultedMap(relics));}).catch(()=>{}).finally(()=>{if(live)setSlugsLoaded(true);});void fetch('/inventory-sets.json').then(r=>r.json()).then(d=>{if(live)setSets(d.sets??[]);}).catch(()=>{});void fetch('/mastery-sources.json').then(r=>r.json()).then(d=>{if(live)setSources(d);}).catch(()=>{});return()=>{live=false;};},[]);
 const builtIds=useMemo(()=>builtComponentIdsByReward(sources),[sources]);
 const overlayInventory=useMemo(()=>data.preview?{complete:false,counts:data.payload?.sampleCounts??{}}:snapshot,[data.preview,data.payload?.sampleCounts,snapshot]);
 const cards:Array<{itemId:string|null;text:string;quantity?:number}>=(data.payload?.cards??[]).slice(0,4);
 const cardKey=JSON.stringify(cards.map(c=>[c.itemId,c.text,c.quantity??1]));
 const reference=rewardPrices(cards.flatMap(c=>c.itemId?[c.itemId]:[]),slugs,priceState.snapshot,readCachedQuote,undefined,en);
 const prices=data.preview?data.payload?.samplePrices??{}:mergeRelicRewardPrices(reference.prices,liveQuotes,reference.fetchedAt);
 const matchedSets=useMemo(()=>cards.map(c=>c.itemId?sets.find(set=>set.parts?.some(part=>part.itemId===c.itemId)):undefined),[cardKey,sets]);
 const setSlugMap=useMemo(()=>Object.fromEntries(matchedSets.flatMap(set=>set?.slug?[[set.slug,set.slug]]:[])),[matchedSets]);
 const matchedSetSlugs=useMemo(()=>Object.keys(setSlugMap),[setSlugMap]);
 const setKey=JSON.stringify(matchedSetSlugs);
 const setReference=rewardPrices(matchedSetSlugs,setSlugMap,priceState.snapshot,readCachedQuote,undefined,en);
 // OCR captureId changes on every frame; it must not clear prices or cancel
 // in-flight results when the same cards are still on screen.
 useEffect(()=>{
  let live=true;
  const timers:number[]=[];
  setLiveQuotes({});
  if(!slugsLoaded)return()=>{live=false;};
  const ids=native&&!data.preview?[...new Set(cards.flatMap(c=>c.itemId?[c.itemId]:[]))].filter(id=>id!=='/Lotus/Types/Recipes/Components/FormaBlueprint'&&slugs[id]):[];
  if(!ids.length){setQuotesSettledFor(cardKey);return()=>{live=false;};}
  const pending=new Set(ids);
  let settled=false;
  const poll=(delays:readonly number[])=>{
   if(!live||!pending.size)return;
   const batch=[...pending];
   void Promise.allSettled(batch.map(id=>rewardQuote(slugs[id],platform).then(q=>{
    if(!live)return;
    if(q.price!=null&&Number.isFinite(q.price)&&q.price>0){
     pending.delete(id);
    }
    if(q.price!=null||q.fetchedAt){
     setLiveQuotes(p=>({...p,[id]:{price:q.price,fetchedAt:q.fetchedAt}}));
    }
   }))).finally(()=>{
    if(!live)return;
    if(!settled){settled=true;setQuotesSettledFor(cardKey);}
    if(!pending.size||!delays.length)return;
    const [nextDelay,...rest]=delays;
    timers.push(window.setTimeout(()=>poll(rest),nextDelay));
   });
  };
  poll([800,1400,2200,3000,4000,5000]);
  return()=>{live=false;for(const id of timers)clearTimeout(id);};
 },[cardKey,slugs,slugsLoaded,data.preview,platform]);
 useEffect(()=>{
  let live=true;
  const timers:number[]=[];
  setLiveSetPrices({});
  const missing=native&&!data.preview?matchedSetSlugs.filter(slug=>setReference.prices[slug]==null):[];
  if(!missing.length)return()=>{live=false;};
  const pending=new Set(missing);
  const poll=(delays:readonly number[])=>{
   if(!live||!pending.size)return;
   const batch=[...pending];
   void Promise.allSettled(batch.map(slug=>rewardQuote(slug,platform).then(q=>{
    if(!live)return;
    if(q.price!=null&&Number.isFinite(q.price)&&q.price>0){
     pending.delete(slug);
     setLiveSetPrices(p=>({...p,[slug]:q.price}));
    }
   }))).finally(()=>{
    if(!live||!pending.size||!delays.length)return;
    const [nextDelay,...rest]=delays;
    timers.push(window.setTimeout(()=>poll(rest),nextDelay));
   });
  };
  poll([1200,1800,2500,3500,4500]);
  return()=>{live=false;for(const id of timers)clearTimeout(id);};
 },[setKey,data.preview,platform]);
 const copyText=formatRewardCopyText(cards.map(c=>({itemId:c.itemId,text:c.text,name:c.itemId?displayName(c.itemId)||c.text:c.text,quantity:c.quantity,price:c.itemId?prices[c.itemId]??null:null})));
 const copy=(text=copyText)=>void navigator.clipboard.writeText(text).then(()=>setCopied(L('已复制','Copied'))).catch(()=>setCopied(L('复制失败','Copy failed')));
 const sessionKey=typeof data.payload?.rewardSession==='string'&&data.payload.rewardSession?data.payload.rewardSession:cardKey;
 const pricesReady=slugsLoaded&&quotesSettledFor===cardKey;
 useEffect(()=>{
  if(!data.preferences.copyRewards||data.preview||!copyText)return;
  const decision=nextRewardAutoCopy(lastCopied.current,sessionKey,copyText,pricesReady);
  lastCopied.current=decision.next;
  if(decision.copy)copy(copyText);
 },[sessionKey,copyText,pricesReady,data.preferences.copyRewards,data.preview]);
 const favorites=data.preview?(data.payload?.sampleFavorites??snapshot?.favorites??[]):(snapshot?.favorites??[]);
 const known=Object.values(prices).filter((n):n is number=>typeof n==='number'),best=known.length?Math.max(...known):null;
 const inventoryAvailable=!data.preview&&isInventoryAvailable(snapshot);
 const advisorCandidates=useMemo<RelicRewardCandidate[]>(()=>cards.map((c,n)=>{
  const item=c.itemId?items.get(c.itemId):undefined;
  const set=matchedSets[n];
  const parent=set?.parentId?items.get(set.parentId):undefined;
  const parentId=parent?.id??set?.parentId??null;
  const parentBlueprintIds=collectParentBlueprintIds(parent?.recipe?.parts,set?.slug,set?.parts);
  const parentInFoundry=!data.preview&&isRelicRewardInFoundry(snapshot?.pendingRecipes,{parentId,itemId:c.itemId,parentBlueprintIds});
  const parentOwnedCount=parentId&&!data.preview?(snapshot?.counts[parentId]??(inventoryAvailable?0:null)):null;
  const parentRank=parentId&&!data.preview&&snapshot?.ranks&&Object.prototype.hasOwnProperty.call(snapshot.ranks,parentId)?snapshot.ranks[parentId]:null;
  const ranksComplete=!data.preview&&snapshot?.masteryAccount?.ranksComplete===true;
  const partOwnedCount=c.itemId?rewardOwnedCount(overlayInventory,c.itemId,builtIds):null;
  const partNeededCount=set?.parts?.find(part=>part.itemId===c.itemId)?.quantity??1;
  const qtyPrefix=typeof c.quantity==='number'&&c.quantity>1?`${c.quantity}× `:'';
  const label=qtyPrefix+(item?displayName(item.id):c.text||L('未识别','Unresolved'));
  return {
   index:n,
   itemId:c.itemId,
   label,
   quantity:c.quantity,
   parentId,
   parentName:parent?displayName(parent.id):set?.name??null,
   parentMaxRank:parent?.maxRank??null,
   parentRank,
   ranksComplete,
   parentOwnedCount,
   parentInFoundry,
   partOwnedCount,
   partNeededCount,
   favorite:isOverlayItemFavorited(favorites,c.itemId,parentId),
   vaulted:isOverlayRewardVaulted(item,parent,vaultedByRewardId,c.itemId),
   price:c.itemId?prices[c.itemId]??null:null,
   ducats:c.itemId?ducats[c.itemId]??null:null,
   intactChance:c.itemId?intactChances[c.itemId]??null:null,
   intactChanceRange:c.itemId?intactChanceRanges[c.itemId]??null:null,
  };
 }),[cardKey,items,matchedSets,snapshot,inventoryAvailable,overlayInventory,builtIds,vaultedByRewardId,favorites,prices,ducats,intactChances,intactChanceRanges,displayName,data.preview,en]);
 const advice=useMemo(()=>rankRelicRewardChoices(advisorCandidates,en),[advisorCandidates,en]);
 const ordisAdviceLine=en?advice.ordisLineEn:advice.ordisLineZh;
 return <><div className="overlayRewards">{cards.map((c,n)=>{const item=c.itemId?items.get(c.itemId):undefined,price=c.itemId?prices[c.itemId]:null,set=matchedSets[n],parent=set?.parentId?items.get(set.parentId):undefined,previewCounts=data.preview?(data.payload?.sampleCounts??null):null,known=data.preview?Boolean(parent&&previewCounts&&previewCounts[parent.id]!==undefined):Boolean(inventoryAvailable||(parent&&snapshot?.counts[parent.id]!==undefined)),crafted=parent&&known?((data.preview?previewCounts?.[parent.id]:snapshot?.counts[parent.id])??0)>0:null,amount=c.itemId?rewardOwnedCount(overlayInventory,c.itemId,builtIds):null,need=set?.parts?.find(part=>part.itemId===c.itemId)?.quantity??1,qtyPrefix=typeof c.quantity==='number'&&c.quantity>1?`${c.quantity}× `:'',rewardLabel=qtyPrefix+(item?displayName(item.id):c.text||L('未识别','Unresolved')),vaulted=isOverlayRewardVaulted(item,parent,vaultedByRewardId,c.itemId),cardFavorite=isOverlayItemFavorited(favorites,c.itemId,set?.parentId??parent?.id),setPrice=resolveOverlaySetPrice(set?.slug,setReference.prices,liveSetPrices,data.payload?.sampleSetPrices??data.payload?.samplePrices,data.preview),isRecommended=advice.bestIndex!==null?advice.bestIndex===n:(price!==null&&price!==undefined&&price===best);return <article key={`${data.payload?.rewardSession??''}:${n}`} className={isRecommended?'recommended':''}>{isRecommended&&advice.bestIndex===n&&<span className="overlayOrdisPickBadge">{L('Ordis 推荐','Ordis Pick')}</span>}<strong className="overlayRewardName" title={rewardLabel}>{rewardLabel}</strong><div className="overlayRewardPrices"><span title={c.itemId?reference.titles[c.itemId]:undefined}>{price??(c.itemId==='/Lotus/Types/Recipes/Components/FormaBlueprint'?L('不可交易','Untradeable'):'—')}<img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/></span>{vaulted&&<span className="overlayRewardVaulted" title={L('已入库','Vaulted')} aria-label={L('已入库','Vaulted')}><img src="/reference/ui/vaulted.png" alt={L('已入库','Vaulted')}/></span>}{cardFavorite&&<span className="overlayRewardFav" title={L('已收藏','Favorite')} aria-label={L('已收藏','Favorite')}><img src="/reference/ui/star2.png" alt={L('已收藏','Favorite')}/></span>}<span>{c.itemId?ducats[c.itemId]??'—':'—'}<img src="/reference/ui/ducats.png" alt={L('杜卡德','Ducats')}/></span></div><div className="overlayRewardOwnership"><span className={crafted===true?'crafted':crafted===false?'notCrafted':''}>{crafted===true?L('已制造','Crafted'):crafted===false?L('未制造','Not crafted'):'—'}</span><span>{amount??'—'}/{need}</span></div><div className="overlayRewardFoundry"><div className="overlayRewardComponents">{set?.parts?.map(part=>{const partOwned=rewardOwnedCount(overlayInventory,part.itemId,builtIds);const sufficient=isOverlayComponentSufficient(partOwned,part.quantity);const partFav=isOverlayItemFavorited(favorites,part.itemId,set.parentId??parent?.id);const tileClass=[part.itemId===c.itemId?'highlighted':'',sufficient?'sufficient gotNeccessaryComponents':''].filter(Boolean).join(' ');return <div className={tileClass} key={part.itemId} title={`${displayName(part.itemId)} (${partOwned??'—'}/${part.quantity})`}><Artwork item={items.get(part.itemId)}/><span className="overlayComponentCount">{partOwned??'—'}</span>{partFav&&<span className="overlayComponentFav" title={L('已收藏','Favorite')} aria-label={L('已收藏','Favorite')}><img src="/reference/ui/star2.png" alt=""/></span>}</div>;})}</div>{set?.parts?.length?<div className="overlayRewardSetPrice" title={set.slug?setReference.titles[set.slug]:undefined}><span>{L('整套','Set')}</span><strong>{setPrice??'—'}</strong><img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/></div>:null}</div></article>;})}</div>{!cards.length&&<p>{L('奖励名称尚未识别','Reward names are unresolved')}</p>}{advice.best&&ordisCompanionHidden&&<div className="overlayOrdisStrip" role="status" data-tauri-drag-region><OrdisAvatar size={22} mood="ready" appearance={ordisAppearance} reduced={true}/><span className="overlayOrdisStripText" title={ordisAdviceLine}>{ordisAdviceLine}</span></div>}<footer className="overlayRewardFooter" data-tauri-drag-region><strong data-tauri-drag-region><img src="/tenno-ledger.svg" alt="" data-tauri-drag-region/>TennoLedger</strong><button disabled={!copyText} onClick={()=>copy()}>{copied||L('复制奖励','Copy rewards')}</button>{data.preferences.showBalances&&<span data-tauri-drag-region><img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/>{snapshot?.playerProfile?.platinum??'—'}<img src="/reference/ui/ducats.png" alt={L('杜卡德','Ducats')}/>{snapshot?.playerProfile?.ducats??'—'}</span>}{onClose&&<button type="button" className="overlayRewardCloseBtn" aria-label={L('关闭覆盖层','Close overlay')} onPointerDown={e=>{e.stopPropagation();if(e.button===0)onClose();}} onClick={onClose}>×</button>}</footer></>;
}
async function copyOverlayClipboard(text:string):Promise<boolean>{
 if(!text)return false;
 try{
  await navigator.clipboard.writeText(text);
  return true;
 }catch{
  try{
   const area=document.createElement('textarea');
   area.value=text;
   area.style.position='fixed';
   area.style.opacity='0';
   document.body.appendChild(area);
   area.select();
   const ok=document.execCommand('copy');
   document.body.removeChild(area);
   return ok;
  }catch{
   return false;
  }
 }
}

function TradeWhisper({data,en,onClose}:{data:Data;en:boolean;onClose:()=>void}){
 const L=(a:string,b:string)=>en?b:a;
 const items=useCatalog();
 const snapshot=useCollectionSnapshot();
 const session=useMarketSession(),platform=session.platform??'pc';
 const priceState=useMarketPrices(platform);
 const [ordisAppearance]=useOrdisAppearance();
 const {reduced}=useMotion();
 const [sets,setSets]=useState<InventorySet[]>([]);
 const [relics,setRelics]=useState<Relic[]>([]);
 const [copiedItem,setCopiedItem]=useState(false);
 const [copiedInvite,setCopiedInvite]=useState(false);
 const itemCopyTimerRef=useRef<number|null>(null);
 const inviteCopyTimerRef=useRef<number|null>(null);

 useEffect(()=>{
  let live=true;
  void fetch('/inventory-sets.json').then(r=>r.json()).then(d=>{if(live&&Array.isArray(d?.sets))setSets(d.sets);}).catch(()=>{});
  void fetch('/relic-catalog.json').then(r=>r.json()).then(d=>{if(live&&Array.isArray(d?.items))setRelics(mergeRelicAliases(d.items));}).catch(()=>{});
  return()=>{live=false;};
 },[]);

 const parsed=useMemo(()=>parseTradeWhisperDetected(data.payload),[data.payload]);
 const whisperCounts=data.preview?(data.payload?.sampleCounts??null):(snapshot?.counts??null);
 const whisperComplete=data.preview?false:Boolean(snapshot?.complete);
 const resolved=useMemo(()=>{
  if(!parsed)return null;
  return resolveTradeWhisperItem({
   whisper:parsed,
   wmRows:priceState.snapshot?.rows??null,
   catalogById:items,
   sets,
   relics,
   counts:whisperCounts,
   inventoryComplete:whisperComplete,
   en,
  });
 },[parsed,priceState.snapshot?.rows,items,sets,relics,whisperCounts,whisperComplete,en]);

 useEffect(()=>{
  if(itemCopyTimerRef.current!==null){window.clearTimeout(itemCopyTimerRef.current);itemCopyTimerRef.current=null;}
  if(inviteCopyTimerRef.current!==null){window.clearTimeout(inviteCopyTimerRef.current);inviteCopyTimerRef.current=null;}
  setCopiedItem(false);
  setCopiedInvite(false);
  return()=>{
   if(itemCopyTimerRef.current!==null){window.clearTimeout(itemCopyTimerRef.current);itemCopyTimerRef.current=null;}
   if(inviteCopyTimerRef.current!==null){window.clearTimeout(inviteCopyTimerRef.current);inviteCopyTimerRef.current=null;}
  };
 },[resolved?.id]);

 if(!resolved)return <p>{L('等待交易私聊数据…','Waiting for trade whisper…')}</p>;

 const isBuyer=resolved.intent==='buy';
 const copyItem=()=>{
  void copyOverlayClipboard(resolved.copySearchName).then(ok=>{
   if(!ok)return;
   if(itemCopyTimerRef.current!==null)window.clearTimeout(itemCopyTimerRef.current);
   setCopiedItem(true);
   itemCopyTimerRef.current=window.setTimeout(()=>{itemCopyTimerRef.current=null;setCopiedItem(false);},2400);
  });
 };
 const copyInvite=()=>{
  if(!resolved.inviteCommand)return;
  void copyOverlayClipboard(resolved.inviteCommand).then(ok=>{
   if(!ok)return;
   if(inviteCopyTimerRef.current!==null)window.clearTimeout(inviteCopyTimerRef.current);
   setCopiedInvite(true);
   inviteCopyTimerRef.current=window.setTimeout(()=>{inviteCopyTimerRef.current=null;setCopiedInvite(false);},2400);
  });
 };

 return (
  <div className={'whisperOverlayShell '+(isBuyer?'is-buy':'is-sell')}>
   <div className="whisperOverlayHead" data-tauri-drag-region>
    <div className="whisperOverlayBrand" data-tauri-drag-region>
     <OrdisAvatar size={20} mood="ready" appearance={ordisAppearance} reduced={reduced}/>
     <span className={'whisperIntentPill '+(isBuyer?'is-buy':'is-sell')}>
      {isBuyer?L('有人想买','WTB'):L('有人想卖','WTS')}
     </span>
     <strong className="whisperPartner" data-tauri-drag-region>{resolved.partner||L('Warframe 玩家','Tenno')}</strong>
     {data.preview&&<small className="whisperPreviewTag">{L('预览','Preview')}</small>}
    </div>
    <button type="button" className="overlayCloseBtn" aria-label={L('关闭覆盖层','Close overlay')} onPointerDown={e=>{e.stopPropagation();if(e.button===0)onClose();}} onClick={onClose}>×</button>
   </div>
   <div className="whisperOverlayBody">
    <div className="whisperArtFrame">
     <Artwork item={resolved.artworkItem}/>
    </div>
    <div className="whisperItemCopy">
     <strong className="whisperItemTitle" title={resolved.localizedName}>
      {resolved.localizedName}
      {resolved.qualifierLabel&&<span className="whisperQty">{resolved.qualifierLabel}</span>}
      {resolved.quantity>1&&<span className="whisperQty">×{resolved.quantity}</span>}
     </strong>
     <div className="whisperItemSub">
      {resolved.secondaryName&&<span className="whisperSubOrig" title={resolved.secondaryName}>{resolved.secondaryName}</span>}
      {resolved.ownedCount!==null&&(
       <span className={'whisperStockBadge'+(resolved.ownedCount>0?' has-stock':'')}>
        {L(`库存 ×${resolved.ownedCount}`,`Stock ×${resolved.ownedCount}`)}
       </span>
      )}
     </div>
    </div>
    <div className="whisperPriceBox">
     <strong className="whisperPriceValue">
      {resolved.platinum}
      <img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/>
     </strong>
     {resolved.marketMinSell!==null&&(
      <small>{L(`市价 ${resolved.marketMinSell}p`,`Min ${resolved.marketMinSell}p`)}</small>
     )}
    </div>
   </div>
   <div className="whisperOverlayActions">
    <button type="button" className={'whisperCopyBtn primary'+(copiedItem?' is-copied':'')} onClick={copyItem} title={L(`复制「${resolved.copySearchName}」以在交易栏粘贴搜索`,`Copy "${resolved.copySearchName}" to paste in trade search`)}>
     {copiedItem
      ?L(`✓ 已复制「${resolved.copySearchName}」`,`✓ Copied "${resolved.copySearchName}"`)
      :L(`复制物品名：${resolved.copySearchName}`,`Copy: ${resolved.copySearchName}`)}
    </button>
    {resolved.inviteCommand&&(
     <button type="button" className={'whisperCopyBtn secondary'+(copiedInvite?' is-copied':'')} onClick={copyInvite} title={resolved.inviteCommand}>
      {copiedInvite?L('✓ 已复制邀请','✓ Invite copied'):L('复制 /invite','Copy /invite')}
     </button>
    )}
   </div>
  </div>
 );
}

function Trade({data,en,onClose}:{data:Data;en:boolean;onClose:()=>void}){
 const L=(a:string,b:string)=>en?b:a;
 const p=data.payload??{};
 const items=useCatalog();
 const displayName=useMemo(()=>craftingNames(items,en),[items,en]);
 const {reduced}=useMotion();
 const [sets,setSets]=useState<InventorySet[]>([]);
 const [error,setError]=useState('');
 const [displayPlat,setDisplayPlat]=useState(0);
 const [hovered,setHovered]=useState(false);
 const [autoCloseDelayMs,setAutoCloseDelayMs]=useState<number|null>(null);
 const onCloseRef=useRef(onClose);onCloseRef.current=onClose;

 useEffect(()=>{
  let live=true;
  void fetch('/inventory-sets.json').then(r=>r.json()).then(d=>{if(live&&Array.isArray(d?.sets))setSets(d.sets);}).catch(()=>{});
  return()=>{live=false;};
 },[]);

 const kind:( 'sale'|'purchase'|'exchange' )=p.kind==='purchase'?'purchase':p.kind==='exchange'?'exchange':'sale';
 const platinum=typeof p.platinum==='number'&&Number.isFinite(p.platinum)?Math.max(0,Math.round(p.platinum)):0;
 const tradeKey=String(p.id??p.capturedAt??'trade');

 useEffect(()=>{
  setHovered(false);
  setAutoCloseDelayMs(null);
  setError('');
 },[tradeKey]);

 useEffect(()=>{
  if(!native||data.preview||hovered||error||autoCloseDelayMs===null)return;
  const timer=window.setTimeout(()=>onCloseRef.current(),autoCloseDelayMs);
  return()=>window.clearTimeout(timer);
 },[tradeKey,data.preview,hovered,error,autoCloseDelayMs]);

 useEffect(()=>{
  if(reduced){setDisplayPlat(platinum);return;}
  setDisplayPlat(0);
  const timer=window.setTimeout(()=>setDisplayPlat(platinum),110);
  return()=>window.clearTimeout(timer);
 },[tradeKey,platinum,reduced]);

 const sentItems:any[]=(p.sent??[]).filter((row:any)=>row?.itemId!=='/AF_Special/Platinum');
 const receivedItems:any[]=(p.received??[]).filter((row:any)=>row?.itemId!=='/AF_Special/Platinum');

 const resolveRowMeta=(row:any)=>{
  const id=typeof row?.itemId==='string'?row.itemId:'';
  const direct=id?items.get(id):undefined;
  const parentSet=id&&sets.length?sets.find(s=>s.parentId===id||s.parts?.some(part=>part.itemId===id)):undefined;
  const parent=parentSet?.parentId?items.get(parentSet.parentId):undefined;
  const art=direct&&direct.category!=='component'&&direct.image&&direct.image!=='/reference/artwork/7103cbbb3146baadbd3ca506.png'
   ?direct
   :(parent??direct);
  const label=(id&&items.has(id)?displayName(id):null)||row?.rawDisplayName||L('未知物品','Unknown item');
  const qty=typeof row?.quantity==='number'&&row.quantity>0?row.quantity:1;
  const rank=row?.rank!==null&&row?.rank!==undefined?row.rank:null;
  return {id,art,label,qty,rank};
 };

 const renderItemNode=(rows:any[],roleClass:string)=>{
  const primary=rows[0]?resolveRowMeta(rows[0]):null;
  const extraCount=Math.max(0,rows.length-1);
  const fullTooltip=rows.map(r=>{const m=resolveRowMeta(r);return `${m.label} ×${m.qty}${m.rank!==null?` (R${m.rank})`:''}`;}).join('\n');
  return (
   <div className={'tradeFlowNode is-item '+roleClass} title={fullTooltip}>
    <div className="tradeFlowArt">
     <Artwork item={primary?.art}/>
     {primary&&primary.qty>1&&<span className="tradeFlowQty">×{primary.qty}</span>}
     {extraCount>0&&<span className="tradeFlowExtra">+{extraCount}</span>}
    </div>
    <strong className="tradeFlowName">{primary?.label??L('交易物品','Traded item')}</strong>
    {primary?.rank!==null&&primary?.rank!==undefined&&(
     <small className="tradeFlowSub">{L(`等级 ${primary.rank}`,`Rank ${primary.rank}`)}</small>
    )}
   </div>
  );
 };

 const renderPlatNode=(sign:'+'|'-',roleClass:string)=>(
  <div className={'tradeFlowNode is-plat '+roleClass}>
   <div className={'tradeFlowPlatEmblem '+(sign==='+'?'is-gain':'is-spend')}>
    <img src="/reference/ui/platinum.png" alt={L('白金','Platinum')}/>
   </div>
   <strong className={'tradeFlowPlatAmount '+(sign==='+'?'is-gain':'is-spend')}>
    {sign}
    <NumberFlow value={displayPlat} animated={!reduced}/>
   </strong>
   <small className="tradeFlowSub">{L('白金','Platinum')}</small>
  </div>
 );

 const badgeText=kind==='sale'
  ?L('卖出成交','Sold')
  :kind==='purchase'
   ?L('买入成交','Bought')
   :L('物品交换','Exchanged');

 return (
  <div key={tradeKey} className={'tradeCompactShell is-'+kind} onPointerEnter={()=>setHovered(true)} onPointerLeave={()=>setHovered(false)}>
   <div className="tradeCompactHead" data-tauri-drag-region>
    <div className="tradeCompactHeadLeft" data-tauri-drag-region>
     <img src="/tenno-ledger.svg" alt="" data-tauri-drag-region/>
     <span className={'tradeKindPill is-'+kind}>{badgeText}</span>
     <strong className="tradePartnerName" data-tauri-drag-region>{(data.preview&&en&&p.partner==='示例玩家'?'Sample Tenno':p.partner)||L('交易对象','Partner')}</strong>
     {data.preview&&<small className="whisperPreviewTag">{L('预览','Preview')}</small>}
    </div>
    <button type="button" className="overlayCloseBtn" aria-label={L('关闭覆盖层','Close overlay')} onPointerDown={e=>{e.stopPropagation();if(e.button===0)onClose();}} onClick={onClose}>×</button>
   </div>

   <div className={'tradeFlowStage is-'+kind}>
    {kind==='sale'
     ?renderItemNode(sentItems,'is-from')
     :kind==='purchase'
      ?renderPlatNode('-','is-from')
      :renderItemNode(sentItems,'is-from')}

    <div className="tradeFlowBridge" aria-hidden="true">
     <div className="tradeFlowTrack">
      <span className="tradeFlowBeam"/>
      <span className="tradeFlowOrb"/>
     </div>
     <span className="tradeFlowArrow">➔</span>
    </div>

    {kind==='sale'
     ?renderPlatNode('+','is-to')
     :kind==='purchase'
      ?renderItemNode(receivedItems,'is-to')
      :renderItemNode(receivedItems,'is-to')}
   </div>

   <TradeOverlayActions event={p} preview={data.preview} onAutoCloseDelayChange={setAutoCloseDelayMs}/>
   {error&&<p className="tradeCompactHint" role="alert">{error}</p>}

   <footer className="tradeCompactFoot">
    <button type="button" className="tradeCompactLinkBtn" disabled={!native||data.preview||!p.id} onClick={()=>void invoke('overlay_open_market',{eventId:p.id}).catch(e=>setError(localizeBackendError(e,en?'en':'zh')))}>
     {L('核对市场订单','Review orders')}
    </button>
    <small>{p.complete?L('游戏日志已确认','Log verified'):L('明细待核对','Needs review')}</small>
   </footer>
  </div>
 );
}
type RivenMarketSnapshot={time:number;minPrice:number|null;listings:MergedRiven[]};
const rivenOverlayMarketCache=new Map<string,RivenMarketSnapshot>();
function Riven({data,en}:{data:Data;en:boolean}){
 const L=(a:string,b:string)=>en?b:a;
 const items=useCatalog(),capture=useMemo(()=>parseRivenCapture(data.payload),[data.payload]);
 const cards=capture?.cards??[],comparison=capture?captureComparisonRows(capture):[];
 const primary=capturePrimaryCard(capture),signature=captureCardSignature(primary);
 const [rivenWeapons,setRivenWeapons]=useState<CaptureWeaponCatalogEntry[]>([]);
 const [market,setMarket]=useState<{signature:string;minPrice:number|null;listings:MergedRiven[]}|null>(null);
 const [marketLoading,setMarketLoading]=useState(false),[marketFailed,setMarketFailed]=useState(false);
 useEffect(()=>{let live=true;void fetch('/riven-catalog.json').then(r=>r.json()).then(d=>{if(live&&Array.isArray(d?.weapons))setRivenWeapons(d.weapons);}).catch(()=>{});return()=>{live=false;};},[]);
 const similarRequest=useMemo(()=>captureSimilarRequest(primary,rivenWeapons),[signature,rivenWeapons]);
 useEffect(()=>{
  if(!native||data.preview||!signature||!similarRequest){setMarket(null);setMarketLoading(false);setMarketFailed(false);return;}
  const cached=rivenOverlayMarketCache.get(signature);
  if(cached&&Date.now()-cached.time<120000){setMarket({signature,minPrice:cached.minPrice,listings:cached.listings});setMarketLoading(false);setMarketFailed(false);return;}
  let live=true;
  setMarketFailed(false);
  const timer=setTimeout(()=>{
   if(!live)return;
   setMarketLoading(true);
   const similarJob=invoke<{data:unknown;weaponSlug:string}>('riven_similar',{weaponSlug:similarRequest.weaponSlug,attrs:similarRequest.attrs,filters:similarRequest.filters});
   const historyJob=invoke<{minimumPrice?:number|null;weaponSlug:string}>('riven_history',{weaponSlug:similarRequest.weaponSlug});
   void Promise.allSettled([similarJob,historyJob]).then(([simRes,histRes])=>{
    if(!live)return;
    let listings:MergedRiven[]=[],simOk=false;
    if(simRes.status==='fulfilled'&&simRes.value.weaponSlug===similarRequest.weaponSlug){
     try{listings=parseMergedRivens(simRes.value.data).slice(0,3);simOk=true;}catch{}
    }
    let minPrice:number|null=null,histOk=false;
    if(histRes.status==='fulfilled'&&histRes.value.weaponSlug===similarRequest.weaponSlug){
     histOk=true;
     const raw=histRes.value.minimumPrice;
     if(typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>0)minPrice=raw;
    }
    if(!simOk&&!histOk){setMarket(null);setMarketFailed(true);return;}
    if(rivenOverlayMarketCache.size>=50)rivenOverlayMarketCache.clear();
    rivenOverlayMarketCache.set(signature,{time:Date.now(),minPrice,listings});
    setMarket({signature,minPrice,listings});
   }).finally(()=>{if(live)setMarketLoading(false);});
  },250);
  return()=>{live=false;clearTimeout(timer);};
 },[signature,similarRequest?.weaponSlug,data.preview]);
 const activeMarket=market?.signature===signature?market:null;
 return <><div className="overlayRivens">{cards.map((c,i)=><article key={i}><small>{c.side==='left'?L('洗练前','Before'):c.side==='right'?L('洗练后','After'):L('识别紫卡','Recognized Riven')}</small><div className="overlayRivenIdentity"><Artwork item={items.get(c.weaponId)}/><div><h2>{!en&&c.weaponNameZh?c.weaponNameZh:c.weaponName} {c.rivenName??''}</h2>{!en&&<small>{c.weaponName} {c.rivenName??''}</small>}</div></div>{(c.attributes??[]).map((a,n)=><p key={n}><b>{a.printedSign==='+'?'+':a.printedSign==='×'?'×':''}{a.printedSign==='×'?a.value:(a.signedValue??a.value??'—')}{a.printedSign==='×'?'':a.unit??''}</b> {!en&&a.nameZh?a.nameZh:a.name}</p>)}<footer><span>{L('段位','MR')} {c.masteryLevel??'—'}</span><span>{L('等级','Rank')} {c.rank??'—'}</span><span>{L('洗练','Rolls')} {c.rerolls??'—'}</span></footer>{c.warnings?.length>0&&<small>{L('部分字段未识别','Some fields are unresolved')}</small>}</article>)}</div>{comparison.some(row=>row.delta!==null)&&<div className="overlayRivenDeltas">{comparison.filter(row=>row.delta!==null).map(row=><small key={row.slug}>{!en?row.after?.nameZh??row.after?.name:row.after?.name} · {row.rankAssumed?L('同级差值','Delta (same rank)'):L('差值','Delta')} {row.delta!>0?'+':''}{+row.delta!.toFixed(2)}{row.after?.unit}</small>)}</div>}{native&&!data.preview&&primary&&(marketLoading||activeMarket||marketFailed)&&<section className="overlayRivenMarket" style={{marginTop:10,padding:'8px 10px',border:'1px solid #3f4962',borderRadius:8,background:'#1d2538'}}><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginBottom:6}}><strong>{L('相似市场参考','Similar market listings')}</strong>{activeMarket?.minPrice!=null&&<small>{L('最低参考价','Min price')} <b>{activeMarket.minPrice}p</b></small>}{marketLoading&&<small>{L('查询行情中…','Loading prices…')}</small>}</div>{marketFailed&&<small>{L('市场参考暂不可用','Market reference unavailable')}</small>}{activeMarket&&activeMarket.listings.length>0&&<div style={{display:'grid',gap:4}}>{activeMarket.listings.map(row=><div key={row.source+':'+row.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,fontSize:12}}><span>{row.source===2?'WFM':'Riven.market'}</span><b>{row.price}p</b><small>{Math.round(row.similarity*100)}% {L('相似','match')}</small></div>)}</div>}{activeMarket&&!activeMarket.listings.length&&!marketLoading&&<small>{L('暂无相似挂牌','No similar listings found')}</small>}</section>}{!cards.length&&<p>{data.preview?L('布局预览：识别到有效紫卡词条后显示；未读取的等级与洗练次数保持未知。','Preview: valid recognized Riven attributes appear here; unknown ranks and rolls remain unknown.'):L('等待紫卡识别结果…','Waiting for recognized Riven details…')}</p>}</>;
}

import './overlayParity.css';
