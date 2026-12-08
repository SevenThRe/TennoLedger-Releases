import {useEffect,useMemo,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {useVendorPopover} from './useVendorPopover';
import {createPortal} from 'react-dom';
import {countdown,type VoidTrader} from './worldModel';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {useWorldNodes} from './useArbitrations';
import {
 mergeVendorCatalogs,
 resolveVendorItem,
 vendorGroup,
 vendorId,
 vendorOwnedCount,
 type VendorItem,
 type VendorRelicRef,
} from './vendorCatalogModel';
import {itemName} from './itemNames';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import './baro.css';

export default function BaroPanel({traders,now,en,stale}:{traders:VoidTrader[];now:number;en:boolean;stale:boolean}){
 const snapshot=useCollectionSnapshot();
 const nodes=useWorldNodes();
 const motion=useMotion();
 const [lookup,setLookup]=useState<Map<string,VendorItem>>(()=>new Map());
 const [relics,setRelics]=useState<Map<string,VendorRelicRef>>(()=>new Map());
 const {open,position,trigger,panel,toggle}=useVendorPopover('baro');

 useEffect(()=>{
  if(!open||lookup.size>0)return;
  let alive=true;
  void Promise.all([
   fetchJsonCached<{items:VendorItem[]}>('/vendor-catalog.json','catalog'),
   fetchJsonCached<{items:VendorItem[]}>('/catalog.json','catalog'),
   fetchJsonCached<{items:VendorRelicRef[]}>('/relic-catalog.json','catalog').catch(()=>({items:[]})),
  ]).then(([vendorDoc,catalogDoc,relicDoc])=>{
   if(!alive)return;
   setLookup(mergeVendorCatalogs(vendorDoc.items??[],catalogDoc.items??[]));
   setRelics(new Map((relicDoc.items??[]).map(r=>[r.id,r])));
  }).catch(()=>{});
  return()=>{alive=false;};
 },[open,lookup.size]);

 const time=(v:VoidTrader['Activation'])=>{
  const raw=v?.$date?.$numberLong;
  if(raw===undefined||raw===null||String(raw).trim()==='')return NaN;
  const ms=Number(raw);
  return Number.isFinite(ms)?ms:NaN;
 };
 const trader=traders
  .filter(t=>{
   const exp=time(t.Expiry),act=time(t.Activation);
   return Number.isFinite(exp)&&exp>now&&Number.isFinite(act);
  })
  .sort((a,b)=>time(a.Activation)-time(b.Activation))[0];
 const present=!!trader&&time(trader.Activation)<=now;
 const targetMs=trader?time(present?trader.Expiry:trader.Activation):NaN;
  const targetIso=Number.isFinite(targetMs)?new Date(targetMs).toISOString():null;
 const relayLabel=trader?.Node?(en?nodes[trader.Node]?.name:nodes[trader.Node]?.zh)||trader.Node:'';
 const manifest=present?trader.Manifest??[]:[];
 const labels:Record<string,string>=useMemo(()=>({
  mods:en?'Mods':'MOD',
  weapons:en?'Weapons':'武器',
  cosmetics:en?'Cosmetics':'外观',
  other:en?'Other':'其他',
 }),[en]);

 return (
  <div className="baroPanel">
   <button ref={trigger} className={'baroTrigger'+(present?' present':'')} aria-expanded={open} aria-controls="baro-inventory" onClick={toggle}>
    <img src="/reference/ui/ducats.png" alt=""/>
    <span className="railVendorCopy">
     <strong>{en?"Baro Ki’Teer":"虚空商人"}{present&&<i aria-label={en?'Present':'已抵达'}/>}</strong>
     <time>
      {trader&&targetIso?(present?(en?'Leaves in ':'离开时间：'):(en?'Arrives in ':'抵达时间：'))+countdown(targetIso,now,en):(en?'Unavailable':'暂无排期')}
      {stale?' · '+(en?'Cached':'缓存'):''}
     </time>
    </span>
   </button>
   {createPortal(
    <AnimatePresence>
     {open&&(
      <m.div key="baro-popover" ref={panel} id="baro-inventory" className="baroPopover baroPopoverMotion" role="region" aria-label={en?'Baro inventory':'奸商货物'} style={position} {...popoverMotionProps(motion,'bottom')}>
       <div className="baroLocation">
        <strong>{trader&&targetIso?(present?(en?"Leaves in ":"距离离开："):(en?"Arrives in ":"距离抵达："))+countdown(targetIso,now,en):(en?"Unavailable":"暂无排期")}</strong>
        <br/>
        {en?"Baro Ki’Teer":"虚空商人"}{relayLabel?' · '+relayLabel:''}
       </div>
       {['mods','weapons','cosmetics','other'].map(group=>{
        const rows=manifest.filter(r=>{
         const id=vendorId(r.ItemType);
         const item=resolveVendorItem(lookup,r.ItemType,relics);
         return vendorGroup(item,item?.id??id)===group;
        });
        return rows.length>0&&(
         <section className="baroCategory" key={group}>
          <h3>{labels[group]}</h3>
          <div className="baroGoods">
           {rows.map((row,index)=>{
            const id=vendorId(row.ItemType);
            const item=resolveVendorItem(lookup,row.ItemType,relics);
            const ownedCount=vendorOwnedCount(snapshot,row.ItemType,item?.id);
            const owned=(ownedCount??0)>0;
            const name=item?itemName(item,en):(id.split('/').at(-1)||id);
            return (
             <article key={row.ItemType+index} className={owned?'is-owned':undefined} tabIndex={0} title={`${name}\n${row.PrimePrice?.toLocaleString()} ${en?'Ducats':'杜卡德'} · ${row.RegularPrice?.toLocaleString()} ${en?'Credits':'现金'}${owned?'\n'+(en?`Owned ×${ownedCount}`:`已拥有 ×${ownedCount}`):''}`}>
              {owned&&<span className="vendorOwnedCheck" aria-label={en?'Owned':'已拥有'}>✓</span>}
              <div className="baroArt">
               <Artwork item={item??{id}}/>
               <span className="baroPrice">
                {row.PrimePrice?.toLocaleString()??'—'}
                <img src="/reference/ui/ducats.png" alt={en?'Ducats':'杜卡德'}/>
               </span>
              </div>
              <strong>{name}</strong>
             </article>
            );
           })}
          </div>
         </section>
        );
       })}
       {!manifest.length&&(
        <p className="baroEmpty">{present?(en?'Inventory has not been published.':'货物列表尚未公布。'):(en?'Inventory appears when Baro arrives.':'抵达后显示本次携带货物。')}</p>
       )}
      </m.div>
     )}
    </AnimatePresence>,
    document.body,
   )}
  </div>
 );
}
