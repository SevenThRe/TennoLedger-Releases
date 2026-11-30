import {searchText} from './searchText';
import {useState,useEffect,useMemo} from 'react';
import {useTranslation} from 'react-i18next';
import PanelIcon from './PanelIcon';
import SearchInput from './SearchInput';
import {useWorld,worldQA} from './WorldProvider';
import {defaultRewardPreferences,toggleValue,rewardDisplayName} from './worldModel';
import {native} from './api';
import './worldRewards.css';
export default function WorldRewardPreferences(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const world=useWorld(),p=world.status.subscriptions.rewardPreferences??defaultRewardPreferences(),[error,setError]=useState(''),[query,setQuery]=useState(''),[limit,setLimit]=useState(60),[choices,setChoices]=useState<{id:string;name:string;zh?:string}[]>([]);
 const disabled=world.busy||!world.loaded||!native&&!worldQA;
 useEffect(()=>{let alive=true;void fetch('/catalog.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{if(!alive)return;const rows=new Map<string,{id:string;name:string;zh?:string}>();const index=new Map<string,{name:string;zh?:string;category?:string}>((data.items??[]).map((item:{id:string;name:string;zh?:string;category?:string})=>[item.id,item]));for(const item of data.items??[]){for(const part of item.recipe?.parts??[]){if(part.itemId.startsWith('/Lotus/Types/Recipes/Weapons/'))rows.set(part.itemId,{id:part.itemId,name:rewardDisplayName({id:part.itemId,name:part.itemId.split('/').at(-1),category:'weapon'},index.get(part.itemId),[item],true),zh:rewardDisplayName({id:part.itemId,name:part.itemId.split('/').at(-1),category:'weapon'},index.get(part.itemId),[item],false)});}}setChoices([...rows.values()]);}).catch(()=>{if(alive)setError(L('奖励部件目录暂不可用','Reward part catalog unavailable'));});return()=>{alive=false;};},[]);
 const choiceById=useMemo(()=>new Map(choices.map(item=>[item.id,item])),[choices]);
 const partLabel=(id:string)=>{const item=choiceById.get(id);return item?(en?item.name:item.zh||item.name):id.split('/').at(-1)??id;};
 const update=async(patch:Partial<typeof p>)=>{try{await world.save({...world.status.subscriptions,rewardPreferences:{...p,...patch}});setError('');}catch(e){setError(String(e));}};
 return <section className="worldPreferences worldRewardPrefsV2">
  {error&&<p role="alert" className="railNotice">{error}</p>}
  <label className={'worldRewardMaster'+(p.enabled?' active':'')}><input type="checkbox" disabled={disabled} checked={p.enabled} onChange={()=>void update({enabled:!p.enabled})}/><span>{p.enabled?L('稀有奖励提醒已开启','Rare reward alerts on'):L('启用稀有奖励提醒','Notify me about selected rewards')}</span></label>
  <div className="worldRewardPillGrid">
   {([['catalyst',L('催化剂','Catalysts')],['reactor',L('反应堆','Reactors')],['exilus',L('功能槽','Exilus')]] as const).map(([key,label])=><label className={'worldRewardPill'+(p[key]?' active':'')} key={key}><input type="checkbox" disabled={disabled} checked={Boolean(p[key])} onChange={()=>void update({[key]:!p[key]})}/><span>{label}</span></label>)}
  </div>
  <label className={'worldRewardPill worldRewardAnyWeapon'+(p.anyWeaponPart?' active':'')}><input type="checkbox" disabled={disabled} checked={Boolean(p.anyWeaponPart)} onChange={()=>void update({anyWeaponPart:!p.anyWeaponPart})}/><span>{L('任意武器部件','Any weapon part')}</span></label>
  {(p.anyWeaponPart||p.weaponParts.length>0)&&<div className="worldChosenRewards">
   {p.anyWeaponPart&&<span className="worldChosenReward any"><span>{L('任意武器部件','Any weapon part')}</span><button type="button" disabled={disabled} aria-label={L('移除任意武器部件','Remove any weapon part')} onClick={()=>void update({anyWeaponPart:false})}><PanelIcon name="close"/></button></span>}
   {p.weaponParts.map(id=><span className="worldChosenReward" key={id}><span>{partLabel(id)}</span><button type="button" disabled={disabled} aria-label={L('移除 ','Remove ')+partLabel(id)} onClick={()=>void update({weaponParts:p.weaponParts.filter(item=>item!==id)})}><PanelIcon name="close"/></button></span>)}
  </div>}
  <details className="worldWeaponPicker"><summary>{L('添加指定武器部件','Pick specific weapon parts')}<span className="railCount">{p.anyWeaponPart?L('全部','Any'):p.weaponParts.length}</span></summary><SearchInput className="worldWeaponSearch" disabled={disabled} value={query} onChange={value=>{setQuery(value);setLimit(60);}} placeholder={L('搜索武器部件','Search weapon parts')} ariaLabel={L('筛选奖励部件','Filter reward parts')} clearLabel={L('清空筛选','Clear filter')}/><div className="worldWeaponChoices" onScroll={e=>{const element=e.currentTarget;if(element.scrollHeight-element.scrollTop-element.clientHeight<100)setLimit(n=>n+60);}}>{choices.filter(item=>searchText(query,item.name,item.zh??'',item.id)).slice(0,limit).map(item=>{const checked=p.weaponParts.includes(item.id);return <label className={'worldPreferenceRow'+(checked?' active':'')} key={item.id}><span>{en?item.name:item.zh||item.name}</span><input type="checkbox" disabled={disabled} checked={checked} onChange={()=>void update({weaponParts:toggleValue(p.weaponParts,item.id)})}/></label>;})}</div></details>
 </section>;
}
