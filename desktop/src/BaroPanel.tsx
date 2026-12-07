import {useEffect,useMemo,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {useVendorPopover} from './useVendorPopover';
import {createPortal} from 'react-dom';
import {countdown,type VoidTrader} from './worldModel';
import {useCollectionSnapshot} from './useCollectionSnapshot';
import {vendorId,vendorGroup,type VendorItem} from './vendorCatalogModel';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import './baro.css';
export default function BaroPanel({traders,now,en,stale}:{traders:VoidTrader[];now:number;en:boolean;stale:boolean}){
 const snapshot=useCollectionSnapshot(); const motion = useMotion(), { reduced } = motion,[items,setItems]=useState<VendorItem[]>([]);
 const {open,position,trigger,panel,toggle}=useVendorPopover('baro');
 useEffect(()=>{if(!open||items.length>0)return;let alive=true;void fetchJsonCached<{items:VendorItem[]}>('/vendor-catalog.json','catalog').then(c=>{if(alive)setItems(c.items);}).catch(()=>{});return()=>{alive=false;};},[open,items.length]);

 const time=(v:VoidTrader['Activation'])=>Number(v?.$date?.$numberLong),trader=traders.filter(t=>time(t.Expiry)>now).sort((a,b)=>time(a.Activation)-time(b.Activation))[0],present=!!trader&&time(trader.Activation)<=now,manifest=present?trader.Manifest??[]:[];
 const lookup=useMemo(()=>new Map(items.map(i=>[i.id,i])),[items]);
 const labels:Record<string,string>={mods:en?'Mods':'MOD',weapons:en?'Weapons':'武器',cosmetics:en?'Cosmetics':'外观',other:en?'Other':'其他'};
 return <div className="baroPanel"><button ref={trigger} className={'baroTrigger'+(present?' present':'')} aria-expanded={open} aria-controls="baro-inventory" onClick={toggle}><img src="/reference/ui/ducats.png" alt=""/><span className="railVendorCopy"><strong>{en?"Baro Ki’Teer":"虚空商人"}{present&&<i aria-label={en?'Present':'已抵达'}/>}</strong><time>{trader?(present?(en?'Leaves in ':'离开时间：'):(en?'Arrives in ':'抵达时间：'))+countdown(new Date(time(present?trader.Expiry:trader.Activation)).toISOString(),now,en):(en?'Unavailable':'暂无排期')}{stale?' · '+(en?'Cached':'缓存'):''}</time></span></button>{createPortal(<AnimatePresence>{open&&<m.div key="baro-popover" ref={panel} id="baro-inventory" className="baroPopover baroPopoverMotion" role="region" aria-label={en?'Baro inventory':'奸商货物'} style={position} {...popoverMotionProps(motion,'bottom')}><div className="baroLocation"><strong>{trader?(present?(en?"Leaves in ":"距离离开："):(en?"Arrives in ":"距离抵达："))+countdown(new Date(time(present?trader.Expiry:trader.Activation)).toISOString(),now,en):(en?"Unavailable":"暂无排期")}</strong><br/>Baro Ki’Teer{trader?.Node?' · '+trader.Node:''}</div>{['mods','weapons','cosmetics','other'].map(group=>{const rows=manifest.filter(r=>vendorGroup(lookup.get(vendorId(r.ItemType)),vendorId(r.ItemType))===group);return rows.length>0&&<section className="baroCategory" key={group}><h3>{labels[group]}</h3><div className="baroGoods">{rows.map((row,index)=>{const id=vendorId(row.ItemType),item=lookup.get(id),owned=(snapshot?.counts[id]??0)>0,name=item?(en?item.name:item.zh||item.name):id.split('/').at(-1);return <article key={row.ItemType+index} tabIndex={0} title={`${name}\n${row.PrimePrice?.toLocaleString()} ${en?'Ducats':'杜卡德'} · ${row.RegularPrice?.toLocaleString()} ${en?'Credits':'现金'}${owned?'\n'+(en?'Owned':'已拥有'):''}`}><div className="baroArt"><Artwork item={item}/>{owned&&<span className="baroOwned" aria-label={en?'Owned':'已拥有'}>✓</span>}<span className="baroPrice">{row.PrimePrice?.toLocaleString()??'—'}<img src="/reference/ui/ducats.png" alt={en?'Ducats':'杜卡德'}/></span></div><strong>{name}</strong></article>;})}</div></section>;})}{!manifest.length&&<p className="baroEmpty">{present?(en?'Inventory has not been published.':'货物列表尚未公布。'):(en?'Inventory appears when Baro arrives.':'抵达后显示本次携带货物。')}</p>}</m.div>}</AnimatePresence>,document.body)}</div>;
}
