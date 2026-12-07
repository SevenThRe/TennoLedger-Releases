import {Suspense,lazy,useEffect,useMemo,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {useVendorPopover} from './useVendorPopover';
import {createPortal} from 'react-dom';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import './baro.css';
import {activeResurgence,resurgenceOffers,rotationCountdown,type ResurgenceTrader} from './resurgenceModel';
import type {DetailItem} from './ItemDetails';
const ItemDetails=lazy(()=>import('./ItemDetails'));
export default function ResurgencePanel({traders,now,en,stale}:{traders:ResurgenceTrader[];now:number;en:boolean;stale:boolean}){
 const snapshot=useCollectionSnapshot(); const motion = useMotion(), { reduced } = motion,[items,setItems]=useState<(DetailItem & {maxRank?:number})[]>([]);
 const [selected,setSelected]=useState<DetailItem|null>(null);
 const {open,setOpen,position,trigger,panel,toggle}=useVendorPopover('resurgence');
 useEffect(()=>{if(!open||items.length>0)return;let alive=true;void Promise.all(['/vendor-catalog.json','/catalog.json'].map(url=>fetchJsonCached<{items:DetailItem[]}>(url,'catalog'))).then(c=>{if(alive)setItems([...new Map(c.flatMap(d=>d.items).map((i:DetailItem)=>[i.id,i])).values()] as (DetailItem & {maxRank?:number})[]);}).catch(()=>{});return()=>{alive=false;};},[open,items.length]);

 const trader=activeResurgence(traders,now),goods=resurgenceOffers(trader);
 const lookup=useMemo(()=>new Map(items.map(i=>[i.id,i])),[items]);
 return <div className="baroPanel resurgencePanel"><button ref={trigger} className="baroTrigger resurgenceTrigger" aria-expanded={open} aria-controls="resurgence-inventory" onClick={toggle}><img src="/reference/ui/aya.webp" alt=""/><span className="railVendorCopy"><strong>{en?'Prime Resurgence':'Prime 重生'}</strong><time>{trader?(en?'Rotation, ':'轮换，')+rotationCountdown(Number(trader.Expiry.$date.$numberLong),now,en):(en?'Unavailable':'暂无排期')}{stale?' · '+(en?'Cached':'缓存'):''}</time></span></button>{createPortal(<AnimatePresence>{open&&<m.div key="resurgence-popover" ref={panel} id="resurgence-inventory" className="baroPopover baroPopoverMotion resurgencePopover" role="region" aria-label={en?'Prime Resurgence inventory':'Prime 重生内容'} style={position} {...popoverMotionProps(motion,'bottom')}><div className="referenceResurgenceHeading"><strong>{en?'Prime Resurgence':'Prime 重生'}</strong><span>{en?'Rotation in ':'轮换：'}{trader?rotationCountdown(Number(trader.Expiry.$date.$numberLong),now,en):'—'}</span></div><div className="referenceResurgenceRewards">{goods.map(row=>{const item=lookup.get(row.id),name=item?(en?item.name:item.zh||item.name):row.id.split('/').at(-1)||row.id;const mastered=!!item&&(item.maxRank??0)>0&&(snapshot?.ranks?.[item.id]??-1)>=(item.maxRank??30),owned=(snapshot?.counts[row.id]??0)>0;return <button key={row.key} className={mastered||owned?'owned':''} title={name} onClick={()=>{if(!item)return;setSelected(item);setOpen(false);}}><Artwork item={item}/><span>{name}</span><div className="resurgencePrices">{row.RegularPrice!=null&&<span>{row.RegularPrice.toLocaleString()}<img src="/reference/ui/aya.webp" alt={en?'Aya':'阿耶精华'}/></span>}{row.PrimePrice!=null&&<span>{row.PrimePrice.toLocaleString()}<img src="/reference/ui/regalAya.webp" alt={en?'Regal Aya':'御品阿耶精华'}/></span>}</div>{(mastered||owned)&&<small>{mastered?(en?'Mastered':'已精通'):(en?'Owned':'已拥有')}</small>}</button>;})}</div>{!goods.length&&<p className="baroEmpty">{en?'No current rotation data available.':'暂无当前轮换内容。'}</p>}</m.div>}</AnimatePresence>,document.body)}{selected&&<Suspense fallback={null}><ItemDetails item={selected} items={lookup} en={en} counts={snapshot?.counts??{}} complete={snapshot?.complete??false} favorites={snapshot?.favorites??[]} canFavorite={false} onFavorite={()=>{}} onClose={()=>setSelected(null)}/></Suspense>}</div>;
}
