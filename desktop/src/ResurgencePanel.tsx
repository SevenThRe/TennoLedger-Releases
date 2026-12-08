import {Suspense,lazy,useEffect,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {useVendorPopover} from './useVendorPopover';
import {createPortal} from 'react-dom';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import './baro.css';
import {activeResurgence,resurgenceOffers,rotationCountdown,type ResurgenceTrader} from './resurgenceModel';
import {mergeVendorCatalogs,resolveVendorItem,vendorOwnedCount,type VendorRelicRef} from './vendorCatalogModel';
import {itemName} from './itemNames';
import type {DetailItem} from './ItemDetails';

const ItemDetails=lazy(()=>import('./ItemDetails'));
type ResurgenceCatalogItem=DetailItem & {maxRank?:number};

export default function ResurgencePanel({traders,now,en,stale}:{traders:ResurgenceTrader[];now:number;en:boolean;stale:boolean}){
 const snapshot=useCollectionSnapshot();
 const motion=useMotion();
 const [lookup,setLookup]=useState<Map<string,ResurgenceCatalogItem>>(()=>new Map());
 const [relics,setRelics]=useState<Map<string,VendorRelicRef>>(()=>new Map());
 const [selected,setSelected]=useState<DetailItem|null>(null);
 const {open,setOpen,position,trigger,panel,toggle}=useVendorPopover('resurgence');

 useEffect(()=>{
  if(!open||lookup.size>0)return;
  let alive=true;
  void Promise.all([
   fetchJsonCached<{items:ResurgenceCatalogItem[]}>('/vendor-catalog.json','catalog'),
   fetchJsonCached<{items:ResurgenceCatalogItem[]}>('/catalog.json','catalog'),
   fetchJsonCached<{items:VendorRelicRef[]}>('/relic-catalog.json','catalog').catch(()=>({items:[]})),
  ]).then(([vendorDoc,catalogDoc,relicDoc])=>{
   if(!alive)return;
   setLookup(mergeVendorCatalogs(vendorDoc.items??[],catalogDoc.items??[]));
   setRelics(new Map((relicDoc.items??[]).map(r=>[r.id,r])));
  }).catch(()=>{});
  return()=>{alive=false;};
 },[open,lookup.size]);

 const trader=activeResurgence(traders,now);
 const goods=resurgenceOffers(trader);

 return (
  <div className="baroPanel resurgencePanel">
   <button ref={trigger} className="baroTrigger resurgenceTrigger" aria-expanded={open} aria-controls="resurgence-inventory" onClick={toggle}>
    <img src="/reference/ui/aya.webp" alt=""/>
    <span className="railVendorCopy">
     <strong>{en?'Prime Resurgence':'Prime 重生'}</strong>
     <time>
      {trader?(en?'Rotation, ':'轮换，')+rotationCountdown(Number(trader.Expiry.$date.$numberLong),now,en):(en?'Unavailable':'暂无排期')}
      {stale?' · '+(en?'Cached':'缓存'):''}
     </time>
    </span>
   </button>
   {createPortal(
    <AnimatePresence>
     {open&&(
      <m.div key="resurgence-popover" ref={panel} id="resurgence-inventory" className="baroPopover baroPopoverMotion resurgencePopover" role="region" aria-label={en?'Prime Resurgence inventory':'Prime 重生内容'} style={position} {...popoverMotionProps(motion,'bottom')}>
       <div className="referenceResurgenceHeading">
        <strong>{en?'Prime Resurgence':'Prime 重生'}</strong>
        <span>{en?'Rotation in ':'轮换：'}{trader?rotationCountdown(Number(trader.Expiry.$date.$numberLong),now,en):'—'}</span>
       </div>
       <div className="referenceResurgenceRewards">
        {goods.map(row=>{
         const item=resolveVendorItem(lookup,row.ItemType,relics);
         const name=item?itemName(item,en):(row.id.split('/').at(-1)||row.id);
         const ownedCount=vendorOwnedCount(snapshot,row.ItemType,item?.id);
         const owned=(ownedCount??0)>0;
         return (
          <button key={row.key} className={owned?'owned is-owned':''} title={owned?`${name}\n${en?`Owned ×${ownedCount}`:`已拥有 ×${ownedCount}`}`:name} onClick={()=>{if(!item)return;setSelected(item);setOpen(false);}}>
           {owned&&<span className="vendorOwnedCheck" aria-label={en?'Owned':'已拥有'}>✓</span>}
           <Artwork item={item??{id:row.id}}/>
           <span>{name}</span>
           <div className="resurgencePrices">
            {row.RegularPrice!=null&&<span>{row.RegularPrice.toLocaleString()}<img src="/reference/ui/aya.webp" alt={en?'Aya':'阿耶精华'}/></span>}
            {row.PrimePrice!=null&&<span>{row.PrimePrice.toLocaleString()}<img src="/reference/ui/regalAya.webp" alt={en?'Regal Aya':'御品阿耶精华'}/></span>}
           </div>
          </button>
         );
        })}
       </div>
       {!goods.length&&<p className="baroEmpty">{en?'No current rotation data available.':'暂无当前轮换内容。'}</p>}
      </m.div>
     )}
    </AnimatePresence>,
    document.body,
   )}
   {selected&&(
    <Suspense fallback={null}>
     <ItemDetails item={selected} items={lookup} en={en} counts={snapshot?.counts??{}} complete={snapshot?.complete??false} favorites={snapshot?.favorites??[]} canFavorite={false} onFavorite={()=>{}} onClose={()=>setSelected(null)}/>
    </Suspense>
   )}
  </div>
 );
}
