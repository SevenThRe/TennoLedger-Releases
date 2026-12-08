import {useEffect,useState,type CSSProperties} from 'react';
import Artwork from './Artwork';
import ItemDetails,{type DetailItem} from './ItemDetails';
import {progenitorElementMeta} from './InventoryCard';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {assetCount} from './standingModel';
import {affordable,currencyIds,steelRotation,steelWeek,vendorExpired,type VendorOffer} from './vendorModel';
import {
 formatValencePercent,
 mergeVendorCatalogs,
 resolveValenceWeaponStatus,
 resolveVendorItem,
 vendorOwnedCount,
 type VendorRelicRef,
} from './vendorCatalogModel';
import {fetchJsonCached} from './staticDataCache';
import {itemName} from './itemNames';
import {countdown} from './worldModel';
import './accountModules.css';

type ExchangeCatalogItem=DetailItem & {maxRank?:number};

export default function ExchangePanel({now,en}:{now:number;en:boolean}){
 const snapshot=useCollectionSnapshot();
 const [lookup,setLookup]=useState<Map<string,ExchangeCatalogItem>>(()=>new Map());
 const [relics,setRelics]=useState<Map<string,VendorRelicRef>>(()=>new Map());
 const [selected,setSelected]=useState<ExchangeCatalogItem|null>(null);
 const L=(zh:string,english:string)=>en?english:zh;
 const n=(v:number|null)=>v==null?'—':v.toLocaleString(en?'en':'zh-CN');

 useEffect(()=>{
  let live=true;
  void Promise.all([
   fetchJsonCached<{items:ExchangeCatalogItem[]}>('/vendor-catalog.json','catalog'),
   fetchJsonCached<{items:ExchangeCatalogItem[]}>('/catalog.json','catalog'),
   fetchJsonCached<{items:VendorRelicRef[]}>('/relic-catalog.json','catalog').catch(()=>({items:[]})),
  ]).then(([vendorDoc,catalogDoc,relicDoc])=>{
   if(!live)return;
   setLookup(mergeVendorCatalogs(vendorDoc.items??[],catalogDoc.items??[]));
   setRelics(new Map((relicDoc.items??[]).map(r=>[r.id,r])));
  }).catch(()=>{});
  return()=>{live=false;};
 },[]);

 const week=steelWeek(now),reward=steelRotation[week.index],next=steelRotation[(week.index+1)%8];
 const weeklyNames:Record<string,[string,string,string]>={
  EvergreenLoginRewardFusionBundle:['30,000 Endo','30,000 内融核心','endo.png'],
  RawModularPistolRandomMod:['Kitgun Riven Mod','组合枪紫卡','rivenIcon.png'],
  RawModularMeleeRandomMod:['Zaw Riven Mod','Zaw 紫卡','rivenIcon.png'],
  RawRifleRandomMod:['Rifle Riven Mod','步枪紫卡','rivenIcon.png'],
  RawShotgunRandomMod:['Shotgun Riven Mod','霰弹枪紫卡','rivenIcon.png'],
 };
 const itemFor=(id:string):ExchangeCatalogItem=>{
  const override=weeklyNames[id.split('/').at(-1)??''];
  if(override)return {id,name:override[0],zh:override[1],category:'other',image:'/reference/ui/'+override[2]};
  return resolveVendorItem(lookup,id,relics)??{id,name:id.split('/').at(-1)??id,zh:'',category:'other'};
 };
 const name=(id:string)=>itemName(itemFor(id),en);
 const currency=(id:string)=>id===currencyIds.steel?L('钢铁精华','Steel Essence'):id===currencyIds.holokey?L('堕落全息密钥','Corrupted Holokeys'):id===currencyIds.coda?L('活体心肌','Live Heartcells'):name(id);

 function offerCard(vendorKey:'tenet'|'coda'|'teshin',offer:VendorOffer,expired:boolean){
  const item=itemFor(offer.itemId);
  const can=affordable(offer,snapshot);
  const isValenceVendor=vendorKey==='tenet'||vendorKey==='coda';
  const weaponStatus=isValenceVendor
   ?resolveValenceWeaponStatus(snapshot,offer.itemId,item.id,item.maxRank??40)
   :null;
  const ownedCount=isValenceVendor
   ?(weaponStatus?.ownedCount??null)
   :vendorOwnedCount(snapshot,offer.itemId,item.id);
  const owned=ownedCount!=null&&ownedCount>0;
  const mastered=Boolean(weaponStatus?.mastered);
  const topBonus=weaponStatus?.topBonus??null;
  const topBonusMeta=topBonus?progenitorElementMeta(topBonus.element,en):null;
  const allBonusesTitle=weaponStatus&&weaponStatus.bonuses.length>0
   ?weaponStatus.bonuses.map(b=>`${progenitorElementMeta(b.element,en).label} ${formatValencePercent(b.percent)}`).join(' · ')
   :undefined;
  const cardClass='exchangeItem'+(owned?' is-owned':'')+(mastered?' is-mastered':'');
  const offerBonusMeta=offer.element?progenitorElementMeta(offer.element,en):null;

  return (
   <button
    className={cardClass}
    key={offer.itemId+offer.expiry+offer.quantity+JSON.stringify(offer.prices)}
    onClick={()=>setSelected({...item,recipe:undefined,displayParts:[]})}
   >
    {owned&&<span className="exchangeOwnedCheck" aria-label={L('已拥有','Owned')}>✓</span>}
    <div className="exchangeArt">
     <Artwork item={item}/>
    </div>
    <b>{name(offer.itemId)}{offer.quantity>1?` × ${offer.quantity}`:''}</b>
    {isValenceVendor&&snapshot&&(
     <div className="exchangeWeaponStatus">
      <div className="exchangeStatusPills">
       <span className={'exchangePill '+(owned?'is-owned':'is-missing')}>
        {owned?(ownedCount&&ownedCount>1?L(`已拥有 ×${ownedCount}`,`Owned ×${ownedCount}`):L('已拥有','Owned')):L('未拥有','Not owned')}
       </span>
       <span
        className={'exchangePill '+(mastered?'is-mastered':'is-unmastered')}
        title={weaponStatus?.rank!=null?`${L('当前等级','Rank')} ${weaponStatus.rank} / ${weaponStatus.maxRank}`:undefined}
       >
        {mastered&&<img src="/reference/ui/mastered_laurel.png" alt=""/>}
        {mastered
         ?L('已精通','Mastered')
         :(weaponStatus?.rank!=null&&weaponStatus.rank>0
          ?`${L('未精通','Unmastered')} Lv.${weaponStatus.rank}`
          :L('未精通','Unmastered'))}
       </span>
      </div>
      {owned&&(
       topBonus&&topBonusMeta?(
        <div
         className={'exchangeValenceRow'+(weaponStatus?.isMaxValence?' is-max':'')}
         style={{'--valence-color':topBonusMeta.color} as CSSProperties}
         title={allBonusesTitle}
        >
         <span className="exchangeValenceLabel">{L('仓库效价','Owned')}</span>
         <span className="exchangeValenceValue">
          {topBonusMeta.icon?<img className="exchangeValenceIcon" src={topBonusMeta.icon} alt={topBonusMeta.label}/>:<span>{topBonusMeta.label}</span>}
          <span>{formatValencePercent(topBonus.percent)}</span>
          {weaponStatus&&weaponStatus.bonuses.length>1?` +${weaponStatus.bonuses.length-1}`:''}
         </span>
        </div>
       ):(
        <div className="exchangeValenceRow is-empty">
         <span className="exchangeValenceLabel">{L('仓库效价','Owned')}</span>
         <span className="exchangeValenceValue">{L('未读取','Unavailable')}</span>
        </div>
       )
      )}
     </div>
    )}
    <div className="exchangePrice">{offer.prices.map(p=><span key={p.itemId}>{n(p.quantity)} <small>{currency(p.itemId)}</small></span>)}</div>
    <small className={expired?'moduleWarning':can===true?'exchangeReady':''}>
     {expired?L('轮换已结束','Rotation ended'):can===true?L('材料充足','Materials ready'):can===false?L('材料不足','Insufficient materials'):L('库存未读取','Inventory unavailable')}
    </small>
    {offer.element&&offer.bonusPercent!=null&&(
     <small className="exchangeOfferValence" title={`${offerBonusMeta?.label??offer.element} ${formatValencePercent(offer.bonusPercent)}`}>
      <span>{L('商店效价','Shop')}</span>
      {offerBonusMeta?.icon?<img className="exchangeValenceIcon" src={offerBonusMeta.icon} alt={offerBonusMeta.label}/>:<span>{offerBonusMeta?.label??offer.element}</span>}
      <span>{formatValencePercent(offer.bonusPercent)}</span>
     </small>
    )}
   </button>
  );
 }

 return (
  <div className="accountModule exchangeModule">
   <section className="steelWeekly">
    <div className="steelEmblem"><img src="/reference/ui/SteelEssence.webp" alt=""/></div>
    <div>
     <span className="moduleKicker">{L('钢铁之路 · 每周兑换','STEEL PATH · WEEKLY EXCHANGE')}</span>
     <h3>{en?reward.name:reward.zh}</h3>
     <p>{reward.cost} {L('钢铁精华','Steel Essence')} <span>· {L('持有','Owned')} {n(assetCount(snapshot,currencyIds.steel))}</span></p>
     <small>{L('轮换排期 · 下周','Schedule · Next week')}：{en?next.name:next.zh}</small>
    </div>
    <div className="steelTimer">
     <span>{L('下次轮换','Next rotation')}</span>
     <time>{countdown(week.expiry,now,en)}</time>
     <small>{L('每周一 08:00（UTC+8）','Monday 00:00 UTC')}</small>
    </div>
   </section>
   {(['tenet','coda','teshin'] as const).map(id=>{
    const v=snapshot?.vendors?.find(v=>v.id===id);
    const expired=vendorExpired(v,now);
    const title=id==='teshin'?L('Teshin 兑换清单','Teshin inventory'):id==='tenet'?L('信条武器 · Ergo Glast','Tenet weapons · Ergo Glast'):L('终幕武器 · Eleanor','Coda weapons · Eleanor');
    const token=id==='teshin'?currencyIds.steel:id==='tenet'?currencyIds.holokey:currencyIds.coda;
    return (
     <section className="vendorSection" key={id}>
      <div className="moduleSectionTitle">
       <h3>{title}</h3>
       <span>{currency(token)} <b>{n(assetCount(snapshot,token))}</b></span>
       {v?.expiry&&<time>{expired?L('待刷新','Awaiting refresh'):countdown(v.expiry,now,en)}</time>}
      </div>
      {v?.error&&<p className="moduleNotice">{L('商店读取失败，保留上次记录。','Vendor unavailable. Showing the last snapshot.')}</p>}
      {v?.offers.length?(
       <>
        {id==='teshin'?(
         <details className="teshinInventory">
          <summary>{L('查看兑换清单','View exchange inventory')} · {v.offers.length}</summary>
          <div className="exchangeGrid">{v.offers.map(o=>offerCard(id,o,expired||Date.parse(o.expiry)<=now))}</div>
         </details>
        ):(
         <div className="exchangeGrid">{v.offers.map(o=>offerCard(id,o,expired||Date.parse(o.expiry)<=now))}</div>
        )}
        <div className="vendorFoot">
         <small>{L('采集于','Collected')} {new Date(v.capturedAt).toLocaleString(en?'en':'zh-CN')}</small>
         {id!=='teshin'&&v.offers.some(o=>o.bonusPercent==null)&&<small title={L('接口提供随机种子，尚未可靠解码商店轮换元素与加成；上方展示为你当前仓库持有的武器效价。','Shop rotation seed is not decoded yet; the valence badge above shows the weapon currently in your inventory.')}>{L('商店轮换效价未读取','Shop rotation valence unavailable')}</small>}
        </div>
       </>
      ):(
       <p className="moduleEmpty">{L('等待采集当前商店 · 启动采集后自动更新','Waiting for the current vendor · Start collection to sync')}</p>
      )}
     </section>
    );
   })}
   {selected&&<ItemDetails item={selected} items={lookup} en={en} counts={snapshot?.counts??{}} complete={snapshot?.complete??false} favorites={snapshot?.favorites??[]} snapshot={snapshot} canFavorite={false} onFavorite={()=>{}} onClose={()=>setSelected(null)}/>}
  </div>
 );
}
