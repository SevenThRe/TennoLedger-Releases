import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {m} from 'motion/react';
import {modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import Artwork from './Artwork';
import MarketIcon from './MarketIcon';
import WikiLinks from './WikiLinks';
import {useOfficialWiki} from './useOfficialWiki';
import {useDropLocation} from './useDropLocation';
import type {DetailItem} from './ItemDetails';
import {modCategoryLabel,modRarityLabel,modRarityTone,type PlannerMod,type ModPlannerSnapshot} from './modPlannerModel';
import {classifyModVariant,modVariantBadge} from './modVariantModel';
import {modRankOwnership,modUpgradeCost} from './modUpgradePlan';
import {itemName} from './itemNames';
import {searchText} from './searchText';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {ORDIS_OPEN_WITH_PROMPT_EVENT,type OrdisOpenPromptDetail} from './ordisModel';
import './modPlanner.css';

function formatRotation(rotation:string|null|undefined,en:boolean):string{
 const raw=(rotation??'').trim();
 if(!raw)return '';
 if(en)return raw.length===1?`Rot ${raw}`:raw;
 const single=/^(?:Rotation\s+)?([A-Z])$/i.exec(raw);
 return single?`${single[1].toUpperCase()} 轮`:raw;
}

function dropChanceTier(chance:number|null):'high'|'mid'|'low'|'unknown'{
 if(chance==null||!Number.isFinite(chance))return 'unknown';
 if(chance>=15)return 'high';
 if(chance>=5)return 'mid';
 return 'low';
}

const bodyInertLocks=new WeakMap<HTMLElement,{count:number;initialInert:boolean}>();

function acquireBodyInert(exclude:HTMLElement|null):HTMLElement[]{
 const locked:HTMLElement[]=[];
 for(const child of Array.from(document.body.children)){
  if(!(child instanceof HTMLElement)||child===exclude||child.dataset.modDetailsOverlay==='true')continue;
  const existing=bodyInertLocks.get(child);
  if(existing){
   existing.count+=1;
  }else{
   bodyInertLocks.set(child,{count:1,initialInert:child.inert});
  }
  child.inert=true;
  locked.push(child);
 }
 return locked;
}

function releaseBodyInert(locked:readonly HTMLElement[]):void{
 for(const element of locked){
  const existing=bodyInertLocks.get(element);
  if(!existing)continue;
  existing.count-=1;
  if(existing.count<=0){
   bodyInertLocks.delete(element);
   element.inert=existing.initialInert;
  }
 }
}

export default function ModDetails({mod,items,snapshot,en,onClose,onFavorite,onPlanFarm,inFarmRoute=false,busy=false}:{mod:PlannerMod;items:Map<string,DetailItem>;snapshot:ModPlannerSnapshot|null;en:boolean;onClose:()=>void;onFavorite?:(id:string,enabled:boolean)=>void;onPlanFarm?:(id:string)=>void;inFarmRoute?:boolean;busy?:boolean}){
 const L=(zh:string,english:string)=>en?english:zh;
 const num=(n:number|null|undefined)=>n==null?'—':n.toLocaleString();
 const motion = useMotion(); const {reduced} = motion;
 const locationName=useDropLocation(en);
 const [query,setQuery]=useState('');
 const [previewRank,setPreviewRank]=useState(mod.maximumRank);
 const overlay=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null);
 useEscapeHandler(true,onClose);
 useEffect(()=>{setQuery('');setPreviewRank(mod.maximumRank);},[mod.id,mod.maximumRank]);
 useEffect(()=>{
  const before=document.activeElement as HTMLElement|null;
  const locked=acquireBodyInert(overlay.current);
  close.current?.focus();
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Tab'){
    const controls=Array.from(overlay.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]')??[]).filter(e=>e.getClientRects().length>0);
    const first=controls[0],last=controls.at(-1);
    if(e.shiftKey&&(document.activeElement===first||!overlay.current?.contains(document.activeElement))){e.preventDefault();last?.focus();}
    else if(!e.shiftKey&&(document.activeElement===last||!overlay.current?.contains(document.activeElement))){e.preventDefault();first?.focus();}
   }
  };
  window.addEventListener('keydown',key,true);
  return()=>{window.removeEventListener('keydown',key,true);releaseBodyInert(locked);if(before?.isConnected)before.focus();};
 },[]);

 const item=items.get(mod.id);
 const name=itemName(item,en)||mod.id.split('/').at(-1)||mod.id;
 const englishSubtitle=!en&&item?.name&&item.name!==name?item.name:'';
 const officialWiki=useOfficialWiki(item?.id,item?.detail?.wiki);
 const ownership=modRankOwnership(snapshot?.upgradeCountsByRank,mod.id,mod.maximumRank);
 const favorite=!!snapshot?.favorites?.includes(mod.id);
 const ranks=Object.entries(snapshot?.upgradeCountsByRank?.[mod.id]??{}).filter(([,count])=>count>0).sort(([a],[b])=>Number(b)-Number(a));
 const rarityTone=modRarityTone(mod.rarity);
 const variant=classifyModVariant({id:mod.id,name:item?.name,rarity:mod.rarity,hidden:mod.hidden});
 const isRetiredVariant=variant!=='standard';
 const categoryText=modCategoryLabel(mod.category,en);
 const rarityText=modRarityLabel(mod.rarity,en);

 const sortedLevels=useMemo(()=>[...mod.levels].sort((a,b)=>a.rank-b.rank),[mod.levels]);
 const activeLevel=sortedLevels.find(row=>row.rank===previewRank)??sortedLevels.find(row=>row.rank===mod.maximumRank)??sortedLevels.at(-1);
 const activeEffectText=(!en&&activeLevel?.textZh?activeLevel.textZh:activeLevel?.text)||'';
 const descriptionText=(!en&&mod.descriptionZh?mod.descriptionZh:mod.description)||'';

 const currentRank=ownership.known&&ownership.owned?ownership.highestRank??0:0;
 const isMaxed=ownership.known&&!!ownership.maxed;
 const maxCost=mod.upgradeSupported?modUpgradeCost(currentRank,mod.maximumRank,mod.rarityMultiplier):null;
 const fullCostFromZero=mod.upgradeSupported?modUpgradeCost(0,mod.maximumRank,mod.rarityMultiplier):null;
 const previewStepCost=mod.upgradeSupported&&previewRank>currentRank?modUpgradeCost(currentRank,previewRank,mod.rarityMultiplier):null;
 const ownedEndo=snapshot?.playerProfile?.endo??null;
 const ownedCredits=snapshot?.credits??null;
 const missingEndo=maxCost&&ownedEndo!=null?Math.max(0,maxCost.endo-ownedEndo):null;
 const missingCredits=maxCost&&ownedCredits!=null?Math.max(0,maxCost.credits-ownedCredits):null;
 const canAffordMax=!!maxCost&&missingEndo===0&&missingCredits===0;

 const equippedOn=useMemo(()=>((snapshot?.modUsedBy?.[mod.id])??[]).filter(Boolean),[snapshot?.modUsedBy,mod.id]);

 const localizedSources=useMemo(()=>{
  if(isRetiredVariant)return [];
  return mod.sources.map(s=>{
   const localized=locationName(s.location);
   const rot=formatRotation(s.rotation,en);
   return {...s,localized,rot};
  }).sort((a,b)=>(b.chance??-1)-(a.chance??-1));
 },[mod.sources,locationName,en,isRetiredVariant]);

 const filteredSources=useMemo(()=>localizedSources.filter(s=>searchText(query,s.localized,s.location,s.reward??'',s.rotation??'',s.rot)),[localizedSources,query]);
 const progressPct=ownership.known&&ownership.owned?(mod.maximumRank?Math.min(100,Math.round((currentRank/mod.maximumRank)*100)):100):0;

 const statusLabel=!ownership.known
  ?L('等级未读取','Rank unavailable')
  :isMaxed
   ?L('已拥有满级','Max rank owned')
   :ownership.owned
    ?L(`已拥有 ×${ownership.owned} · 最高 R${currentRank}`,`Owned ×${ownership.owned} · R${currentRank}`)
    :L('未拥有','Not owned');

 const statusClass=!ownership.known?'unknown':isMaxed?'maxed':ownership.owned?'owned':'missing';

 const askOrdis=()=>{
  onClose();
  window.dispatchEvent(new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT,{detail:{
   prompt:L(
    `帮我分析 MOD「${name}」（itemId: ${mod.id}）：适合哪些战甲或武器配装、是否值得升满，以及目前最快的获取途径是什么？`,
    `Analyze MOD "${name}" (itemId: ${mod.id}): best build synergies, whether it's worth maxing, and the fastest acquisition route?`,
   ),
   autoSend:true,
   focusedItem:{id:mod.id,name:item?.name??name,zh:item?.zh??name,category:'mod'},
  }}));
 };

 const artItem=item?.mod?.wikiaThumbnail?{...item,image:item.mod.wikiaThumbnail}:item;

 return createPortal(
  <m.div ref={overlay} data-mod-details-overlay="true" className="modPlanShade" {...modalBackdropProps(motion)} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
   <m.section className="modPlanDetails" role="dialog" aria-modal="true" aria-label={name} {...modalPanelProps(motion)}>
    <header className="modDetailHeader">
     <div className={`modDetailArtFrame rarity-${rarityTone}`}>
      <Artwork item={artItem}/>
     </div>
     <div className="modDetailTitleBlock">
      <div className="modDetailTitleRow">
       <h3>{name}</h3>
       {englishSubtitle&&<span className="modDetailSubTitle">{englishSubtitle}</span>}
      </div>
      <div className="modDetailBadges">
       <span className="modDetailBadge">{categoryText}</span>
       <span className={`modDetailBadge rarity-${rarityTone}`}>{rarityText}</span>
       <span className="modDetailBadge">{L(`最高等级 ${mod.maximumRank}`,`Max Rank ${mod.maximumRank}`)}</span>
       <span className={`modDetailBadge status-${statusClass}`}>{statusLabel}</span>
       {isRetiredVariant&&<span className="modDetailBadge status-legacy">{modVariantBadge(variant,en)}</span>}
      </div>
     </div>
     <div className="modDetailHeaderActions">
      <button type="button" className={`modDetailIconBtn modDetailFavBtn${favorite?' active':''}`} disabled={!onFavorite||busy} aria-pressed={favorite} aria-label={favorite?L('取消收藏','Remove favorite'):L('加入收藏','Favorite')} title={favorite?L('移出收藏与升级计划','Remove from favorites & upgrade plan'):L('加入收藏与升级计划','Add to favorites & upgrade plan')} onClick={()=>onFavorite?.(mod.id,!favorite)}>
       <img src={`/reference/ui/${favorite?'star2.png':'starEmpty.png'}`} alt=""/>
      </button>
      <button ref={close} type="button" className="modDetailIconBtn modDetailCloseBtn" onClick={onClose} aria-label={L('关闭 MOD 详情','Close MOD details')}>
       <MarketIcon name="close"/>
      </button>
     </div>
    </header>

    <div className="modDetailBody">
     <div className="modDetailTopGrid">
      <section className="modDetailCard modDetailEffectCard">
       <div className="modDetailCardHead">
        <h4>{previewRank===mod.maximumRank?L('满级效果','At max rank'):L(`等级 ${previewRank} 效果`,`Effect at Rank ${previewRank}`)}</h4>
        {sortedLevels.length>1&&<span className="modDetailCardMeta">R{previewRank} / R{mod.maximumRank}</span>}
       </div>
       {sortedLevels.length>1&&(
        <div className="modDetailRankTabs" role="tablist" aria-label={L('查看各等级效果','Preview effect by rank')}>
         {sortedLevels.map(row=>{
          const isOwnedMark=ownership.known&&!!ownership.owned&&row.rank===currentRank;
          return (
           <button key={row.rank} type="button" role="tab" aria-selected={previewRank===row.rank} className={isOwnedMark?'ownedMark':''} onClick={()=>setPreviewRank(row.rank)}>
            <span>R{row.rank}</span>
           </button>
          );
         })}
        </div>
       )}
       <div className="modDetailEffectBox">
        <p className="modDetailEffectText">{activeEffectText||L('暂无效果数据','Effect unavailable')}</p>
        {descriptionText&&descriptionText!==activeEffectText&&<p className="modDetailLoreText">{descriptionText}</p>}
       </div>
       {previewStepCost&&previewRank!==mod.maximumRank&&(
        <div className="modDetailPreviewCost">
         <span>{L(`升至 R${previewRank} 所需`,`To reach R${previewRank}`)}</span>
         <strong><img src="/reference/ui/endo.png" alt=""/>{num(previewStepCost.endo)}</strong>
         <strong><img src="/reference/ui/credits.png" alt=""/>{num(previewStepCost.credits)}</strong>
        </div>
       )}
      </section>

      <section className="modDetailCard modDetailProgressCard">
       <div className="modDetailCardHead">
        <h4>{L('持有与升级预算','Ownership & Upgrade Cost')}</h4>
        {ownership.known&&<span className="modDetailCardMeta">{L(`共 ${ownership.owned} 张`,`${ownership.owned} total`)}</span>}
       </div>

       <div className="modDetailRankChips">
        {!ownership.known
         ?<span className="modDetailMutedNote">{L('等待读取 MOD 等级库存','Waiting for MOD rank inventory')}</span>
         :ranks.length
          ?ranks.map(([rank,count])=>(
           <span key={rank} className={`modDetailRankChip${Number(rank)===mod.maximumRank?' maxed':''}`}>
            <strong>R{rank}</strong>
            <small>×{count}</small>
           </span>
          ))
          :<span className="modDetailMutedNote">{L('当前库存中未持有该 MOD','Not currently owned in inventory')}</span>}
       </div>

       <div className="modDetailMeter">
        <div className="modDetailMeterLabels">
         <span>{ownership.known&&ownership.owned?L(`当前最高 R${currentRank} / R${mod.maximumRank}`,`Highest R${currentRank} / R${mod.maximumRank}`):L(`最高等级 R${mod.maximumRank}`,`Max Rank R${mod.maximumRank}`)}</span>
         <span>{progressPct}%</span>
        </div>
        <div className="modPlanBar"><i className={isMaxed?'complete':''} style={{width:`${progressPct}%`}}/></div>
       </div>

       {!mod.upgradeSupported?(
        <div className="modDetailBudgetNote">{L('该 MOD 仅追踪收集状态，不计入内融核心升级预算。','Collection tracking only; excluded from Endo upgrade budget.')}</div>
       ):isMaxed?(
        <div className="modDetailBudgetDone">
         <strong>{L('已拥有满级版本','Max rank copy owned')}</strong>
         {fullCostFromZero&&<small>{L(`0 级升满参考：${num(fullCostFromZero.endo)} Endo · ${num(fullCostFromZero.credits)} 现金`,`R0 → Max reference: ${num(fullCostFromZero.endo)} Endo · ${num(fullCostFromZero.credits)} credits`)}</small>}
        </div>
       ):maxCost?(
        <div className="modDetailBudgetGrid">
         <div className="modDetailBudgetItem">
          <span>{ownership.owned?L(`R${currentRank} → R${mod.maximumRank} 内融核心`,`R${currentRank} → R${mod.maximumRank} Endo`):L('0 级升满内融核心','Endo to max (from R0)')}</span>
          <strong><img src="/reference/ui/endo.png" alt=""/>{num(maxCost.endo)}</strong>
          {missingEndo!=null&&<small className={missingEndo===0?'ok':'warn'}>{missingEndo===0?L('余额充足','Covered'):L(`还差 ${num(missingEndo)}`,`Need ${num(missingEndo)} more`)}</small>}
         </div>
         <div className="modDetailBudgetItem">
          <span>{ownership.owned?L(`R${currentRank} → R${mod.maximumRank} 现金`,`R${currentRank} → R${mod.maximumRank} Credits`):L('0 级升满现金','Credits to max (from R0)')}</span>
          <strong><img src="/reference/ui/credits.png" alt=""/>{num(maxCost.credits)}</strong>
          {missingCredits!=null&&<small className={missingCredits===0?'ok':'warn'}>{missingCredits===0?L('余额充足','Covered'):L(`还差 ${num(missingCredits)}`,`Need ${num(missingCredits)} more`)}</small>}
         </div>
         {ownership.known&&ownership.owned&&canAffordMax&&<div className="modDetailReadyBanner">{L('当前内融核心与现金充足，可立即升至满级','Sufficient Endo and Credits to max immediately')}</div>}
        </div>
       ):null}

       {equippedOn.length>0&&(
        <div className="modDetailEquipped">
         <span className="modDetailEquippedLabel">{L(`已装备于 ${equippedOn.length} 件装备`,`Equipped on ${equippedOn.length} items`)}</span>
         <div className="modDetailEquippedList">
          {equippedOn.slice(0,8).map((ref,idx)=>{
           const eq=items.get(ref);
           const label=eq?itemName(eq,en):ref;
           return <span key={`${ref}-${idx}`} className="modDetailEquippedChip" title={label}>{eq&&<Artwork item={eq}/>}<span>{label}</span></span>;
          })}
          {equippedOn.length>8&&<span className="modDetailEquippedChip">+{equippedOn.length-8}</span>}
         </div>
        </div>
       )}
      </section>
     </div>

     <div className="modDetailLinksRow">
      {item&&<WikiLinks name={item.name} zh={item.zh} en={en} itemId={item.id} category={item.category} officialWiki={officialWiki}/>}
      {onPlanFarm&&!isRetiredVariant&&(
       <button type="button" className={`modDetailActionBtn modDetailFarmBtn${inFarmRoute?' active':''}`} onClick={()=>{onClose();onPlanFarm(mod.id);}}>
        <img src="/reference/ui/galaxy.png" alt=""/>
        <span>{inFarmRoute?L('已在刷取路线 · 去查看','In Farm Route · View'):L('加入刷取路线','Plan Farm Route')}</span>
       </button>
      )}
      <button type="button" className="modDetailActionBtn" onClick={askOrdis}>
       <img src="/reference/ui/mods.png" alt=""/>
       <span>{L('问奥迪斯配装与刷法','Ask Ordis for builds & farm')}</span>
      </button>
     </div>

     <section className="modDetailCard modDetailSourcesCard">
      <div className="modDetailSourcesHead">
       <div className="modDetailCardHead">
        <h4>{L('获取途径','Acquisition sources')}</h4>
        <span className="modDetailCardMeta">{!isRetiredVariant&&mod.sources.length>0?`${filteredSources.length} / ${mod.sources.length}`:'0'}</span>
       </div>
       {!isRetiredVariant&&mod.sources.length>0&&(
        <SearchInput className="modDetailSourceSearch" value={query} onChange={setQuery} ariaLabel={L('搜索来源','Search sources')} clearLabel={L('清空来源搜索','Clear source search')} placeholder={L('搜索掉落节点、敌人或轮次…','Search drop nodes, enemies, or rotations…')}/>
       )}
      </div>
      <div className="modDetailSourcesList">
       {filteredSources.map((s,n)=>(
        <div className="modPlanSource" key={`${s.location}-${s.rotation??''}-${n}`}>
         <div className="modPlanSourceMain">
          <strong>{s.localized}</strong>
          {!en&&s.localized!==s.location&&<small>{s.location}</small>}
         </div>
         <div className="modPlanSourceMeta">
          {s.rot&&<span className="modPlanRotation">{s.rot}</span>}
          <span className={`modPlanChance tier-${dropChanceTier(s.chance)}`}>{s.chance==null?'—':`${+s.chance.toFixed(2)}%`}</span>
         </div>
        </div>
       ))}
       {!filteredSources.length&&(
        <p className="modDetailEmptySources">
         {variant==='flawed'
          ?L('该 MOD 为旧版「瑕（破损）」变体，已从星图任务掉落中移除且无法交易（仅可在地球铁醒杂货堆以 5,000 星币购买纪念），请查看常规版本。','Retired Flawed MOD variant: removed from Star Chart drops and untradable (only available as a novelty in Iron Wake for 5,000 Credits). Use the standard version instead.')
          :variant==='legacy'
           ?L('该条目为 Warframe 旧版内部变体，游戏内已无法常规获取或交易，请查看同名常规版本。','Legacy internal Warframe MOD variant: unobtainable and untradable in-game. Use the standard version instead.')
           :mod.sources.length
            ?L('没有匹配的获取途径','No matching acquisition sources')
            :L('暂无官方掉落来源记录（可能来自活动、商店或集团兑换）','No drop sources listed (may come from events, vendors, or syndicates)')}
        </p>
       )}
      </div>
     </section>
    </div>

    <footer className="modDetailFooter">
     <span className="modDetailFooterHint">
      {mod.upgradeSupported
       ?(favorite?L('已加入右侧满级升级计划队列','Included in your max-rank upgrade plan'):L('加入收藏后将自动计入满级升级预算','Favorite to include in your max-rank upgrade plan'))
       :L('仅收藏追踪，不计入升级预算','Tracked in favorites only')}
     </span>
     <div className="modDetailFooterBtns">
      {onPlanFarm&&!isRetiredVariant&&(
       <button type="button" className={`modDetailPlanBtn modDetailFarmBtn${inFarmRoute?' active':''}`} onClick={()=>{onClose();onPlanFarm(mod.id);}}>
        <img src="/reference/ui/galaxy.png" alt=""/>
        <span>{inFarmRoute?L('查看刷取路线','View Farm Route'):L('加入刷取路线','Plan Farm Route')}</span>
       </button>
      )}
      <button type="button" className={`modDetailPlanBtn${favorite?' active':''}`} disabled={!onFavorite||busy} onClick={()=>onFavorite?.(mod.id,!favorite)}>
       <img src={`/reference/ui/${favorite?'star2.png':'starEmpty.png'}`} alt=""/>
       <span>{favorite?L('取消收藏','Remove favorite'):mod.upgradeSupported?L('加入升级计划','Add to upgrade plan'):L('加入收藏','Favorite')}</span>
      </button>
      <button type="button" className="modDetailCloseFooterBtn" onClick={onClose}>{L('关闭','Close')}</button>
     </div>
    </footer>
   </m.section>
  </m.div>,
  document.body,
 );
}
