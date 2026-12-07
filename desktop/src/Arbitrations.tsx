import {useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {useTranslation} from 'react-i18next';
import {TabPill,modalBackdropProps,modalPanelProps,popoverMotionProps,useMotion} from './MotionProvider';
import ArbitrationHeader from './ArbitrationHeader';
import ThemeSelect from './ThemeSelect';
import SearchInput from './SearchInput';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
import {showErrorToast,showSuccessToast} from './appToast';
import {ArrowRightIcon,BellIcon,CalendarIcon,ClockIcon,Cross2Icon,CubeIcon,MixerHorizontalIcon,NoteIcon,StarIcon,StarFilledIcon} from './arbitrationIcons';
import {arbitrationDayGroups,arbitrationDayKey,arbitrationFactionZh,hasArbitrationPreferences,matchesArbitration,type ArbitrationFilter} from './arbitrationModel';
import {durationLabel,type ArbitrationView} from './arbitrationRunModel';
import {setPendingHistoryNodeFilter,summarizeNodeStats,type NodePersonalStats} from './arbitrationRunView';
import {useArbitrationLibrary} from './useArbitrationLibrary';
import {useArbitrationLiveWindow} from './useArbitrationLiveWindow';
import {useArbitrationNodeNotes} from './useArbitrationNodeNotes';
import {useArbitrations,useWorldNodes} from './useArbitrations';
import {active,countdown,missionZh,toggleValue,type WorldEvent} from './worldModel';
import {searchText} from './searchText';
import './arbitrations.css';

export default function Arbitrations({view,onView,onSettings}:{view:'schedule'|'preferences';onView:(v:ArbitrationView)=>void;onSettings:()=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const motion = useMotion(); const {reduced} = motion;
 const a=useArbitrations(),live=useArbitrationLiveWindow(),library=useArbitrationLibrary(),nodeNotesStore=useArbitrationNodeNotes(),nodes=useWorldNodes(),p=a.preferences,f=p.alertFilter;
 const storageKey='myframe.arbitrations.browse.v1';
 const [browse,setBrowse]=useState(()=>{try{const x=JSON.parse(localStorage.getItem(storageKey)||'{}');return {search:typeof x.search==='string'?x.search:'',day:typeof x.day==='string'?x.day:'',mission:typeof x.mission==='string'?x.mission:'',planet:typeof x.planet==='string'?x.planet:'',faction:typeof x.faction==='string'?x.faction:'',tier:typeof x.tier==='string'?x.tier:'',personal:typeof x.personal==='string'?x.personal:''};}catch{return {search:'',day:'',mission:'',planet:'',faction:'',tier:'',personal:''};}});
 const [filtersOpen,setFiltersOpen]=useState(false),[nodeSearch,setNodeSearch]=useState(''),[popKey,setPopKey]=useState('');
 const [noteTarget,setNoteTarget]=useState<{nodeId:string;label:string;mission:string}|null>(null);
 const [noteDraft,setNoteDraft]=useState('');
 const scroll=useRef<HTMLDivElement>(null),filterButton=useRef<HTMLButtonElement>(null),popTimer=useRef<number|null>(null),noteDialogRef=useRef<HTMLElement>(null);
 useEffect(()=>()=>{if(popTimer.current!==null)window.clearTimeout(popTimer.current);},[]);
 const triggerPop=(key:string)=>{setPopKey(key);if(popTimer.current!==null)window.clearTimeout(popTimer.current);popTimer.current=window.setTimeout(()=>setPopKey(''),320);};
 useEffect(()=>{try{localStorage.setItem(storageKey,JSON.stringify(browse));}catch{}},[browse]);
 useEffect(()=>{scroll.current?.scrollTo(0,0);setFiltersOpen(false);},[view]);
 useEscapeHandler(filtersOpen,()=>{setFiltersOpen(false);});
 useEscapeHandler(Boolean(noteTarget)&&!nodeNotesStore.saving,()=>{setNoteTarget(null);});
 useFocusTrap(Boolean(noteTarget),noteDialogRef,{autoFocus:false,restoreFocus:true});
 const nodeStats=useMemo(()=>summarizeNodeStats(library.runs),[library.runs]);
 const mission=(e:WorldEvent)=>en?e.missionType:missionZh[e.missionType]??e.missionType;
 const node=(e:WorldEvent)=>en?nodes[e.nodeId]?.name||e.node||e.nodeId:nodes[e.nodeId]?.zh||e.node||e.nodeId;
 const planet=(e:WorldEvent)=>en?e.planet:nodes[e.nodeId]?.planetZh||e.planet;
 const location=(e:WorldEvent)=>`${node(e)}, ${planet(e)}`;
 const faction=(value:string)=>en?value:arbitrationFactionZh(value);
 const time=(value:string)=>new Date(value).toLocaleTimeString(i18n.language,{hour:'2-digit',minute:'2-digit'});
 const dateTime=(value:string)=>new Date(value).toLocaleString(i18n.language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
 const favorite=(e:WorldEvent)=>p.favoriteNodeIds.includes(e.nodeId),reminded=(e:WorldEvent)=>p.reminderIds.includes(e.id);
 const canSave=(e:WorldEvent)=>a.canEdit&&!!nodes[e.nodeId];
 const openNodeHistory=(nodeId:string)=>{setPendingHistoryNodeFilter(nodeId);onView('history');};
 const openNoteEditor=(e:WorldEvent)=>{setNoteTarget({nodeId:e.nodeId,label:location(e),mission:mission(e)});setNoteDraft(nodeNotesStore.notes[e.nodeId]??'');};
 async function submitNodeNote(){
  if(!noteTarget||nodeNotesStore.saving)return;
  try{
   await nodeNotesStore.saveNote(noteTarget.nodeId,noteDraft);
   showSuccessToast(noteDraft.trim()?L('节点备注已保存','Node note saved'):L('节点备注已清空','Node note cleared'));
   setNoteTarget(null);
  }catch(err){
   showErrorToast(String(err));
  }
 }
 const personalRecordPill=(stats:NodePersonalStats|undefined,nodeId:string)=>{
  if(!stats)return null;
  const label=stats.avgActualVitusPerHour!=null
   ?`${L('实测','Actual')} ${stats.avgActualVitusPerHour.toFixed(1)} VE/h · ${stats.runCount}${L('局','')}`
   :stats.medianIntervalSeconds!=null
    ?`${L('中位','Med')} ${durationLabel(stats.medianIntervalSeconds)} · ${stats.runCount}${L('局','')}`
    :L(`已打 ${stats.runCount} 局`,`${stats.runCount} runs`);
  const detail=[
   L(`历史记录：${stats.runCount} 局`,`History: ${stats.runCount} runs`),
   stats.avgActualVitusPerHour!=null?L(`实测均效：${stats.avgActualVitusPerHour.toFixed(1)} VE/h（共 ${stats.totalActualVitus} VE）`,`Actual avg: ${stats.avgActualVitusPerHour.toFixed(1)} VE/h (${stats.totalActualVitus} VE total)`):null,
   stats.bestActualVitus!=null?L(`单局最高：${stats.bestActualVitus} VE`,`Best run: ${stats.bestActualVitus} VE`):null,
   stats.medianIntervalSeconds!=null?L(`中位区间：${durationLabel(stats.medianIntervalSeconds)}`,`Median interval: ${durationLabel(stats.medianIntervalSeconds)}`):null,
   stats.avgDroneRate!=null?L(`无人机均速：${stats.avgDroneRate.toFixed(1)} / 分`,`Avg drones: ${stats.avgDroneRate.toFixed(1)}/min`):null,
   L('点击查看该节点历史记录','Click to view history for this node'),
  ].filter(Boolean).join('\n');
  return <button type="button" className={'arbPersonalPill'+(stats.avgActualVitusPerHour!=null?' is-actual':'')} title={detail} onClick={()=>openNodeHistory(nodeId)}>{label}</button>;
 };
 const noteButton=(e:WorldEvent)=>{
  const existing=nodeNotesStore.notes[e.nodeId];
  return <button type="button" className={'arbIconButton'+(existing?' selected':'')} aria-label={(existing?L('编辑节点备注 ','Edit node note '):L('添加节点备注 ','Add node note '))+location(e)} title={existing?`${L('节点备注：','Node note: ')}${existing}`:L('为该节点记录配装或站位备注','Add loadout or positioning note for this node')} disabled={!nodeNotesStore.canEdit} onClick={()=>openNoteEditor(e)}><NoteIcon/></button>;
 };
 const star=(e:WorldEvent)=><button type="button" className={'arbIconButton'+(favorite(e)?' selected':'')} aria-label={(favorite(e)?L('取消收藏节点 ','Unfavorite node '):L('收藏节点 ','Favorite node '))+location(e)} aria-pressed={favorite(e)} disabled={!canSave(e)} onClick={()=>{if(!favorite(e))triggerPop('star:'+e.nodeId);void a.save({favoriteNodeIds:toggleValue(p.favoriteNodeIds,e.nodeId)});}}><span className={'arbIconWrap'+(popKey==='star:'+e.nodeId?' motionStarPop':'')}>{favorite(e)?<StarFilledIcon/>:<StarIcon/>}</span></button>;
 const bell=(e:WorldEvent)=><button type="button" className={'arbIconButton'+(reminded(e)?' selected':'')} aria-label={(reminded(e)?L('取消轮次提醒 ','Remove rotation reminder '):L('提醒此轮次 ','Remind this rotation '))+dateTime(e.activation)+' '+location(e)} aria-pressed={reminded(e)} title={active(e,a.now)?L('本轮已经开始','This rotation has started'):undefined} disabled={!canSave(e)||Date.parse(e.activation)<=a.now} onClick={()=>{if(!reminded(e))triggerPop('bell:'+e.id);void a.save({reminderIds:toggleValue(p.reminderIds.filter(id=>a.schedule.some(slot=>slot.id===id&&Date.parse(slot.activation)>a.now)),e.id)});}}><span className={'arbIconWrap'+(popKey==='bell:'+e.id?' motionStarPop':'')}><BellIcon/></span></button>;
 const tier=(e:WorldEvent,hero=false)=><span className={'arbTier tier'+(e.rating||'Unknown')} title={L('社区刷取评级','Community farming tier')}>{e.rating|| (hero?L('未评级','Unrated'):'—')}</span>;
 const configured=hasArbitrationPreferences(p,a.status.subscriptions.arbitrationEnabled);
 const hero=(slot:WorldEvent|undefined,kind:'current'|'next'|'match')=>{
  const stats=slot?nodeStats[slot.nodeId]:undefined;
  const note=slot?nodeNotesStore.notes[slot.nodeId]:undefined;
  return <article className={'arbHero '+(kind==='match'?'arbMatch':'')}><div className="arbEyebrow">{kind==='current'?<CubeIcon/>:kind==='next'?<ClockIcon/>:<StarIcon/>}<span>{kind==='current'?L('当前预测','Current forecast'):kind==='next'?L('下一场','Up next'):L('下一场匹配','Next match')}</span>{slot&&tier(slot,true)}</div>{slot?<><h3>{mission(slot)}</h3><p>{location(slot)}</p><p className="arbMuted">{faction(slot.faction)}</p>{(stats||note)&&<div className="arbHeroPersonal">{personalRecordPill(stats,slot.nodeId)}{note&&<button type="button" className="arbHeroNoteChip" title={note} onClick={()=>openNoteEditor(slot)}><NoteIcon/><span>{note}</span></button>}</div>}<div className="arbHeroBottom"><div><small>{kind==='current'?L('剩余入场时间','Time left to enter'):kind==='next'?L('开始于 ','Starts at ')+time(slot.activation):dateTime(slot.activation)}</small><strong>{kind==='current'?'':L('还有 ','In ')}{countdown(kind==='current'?slot.expiry:slot.activation,a.now,en)}</strong></div><div className="arbHeroActionIcons">{noteButton(slot)}{kind==='current'?star(slot):kind==='next'?bell(slot):<button className="arbIconButton" aria-label={L('编辑匹配偏好','Edit match preferences')} onClick={()=>onView('preferences')}><MixerHorizontalIcon/></button>}</div></div>{kind==='current'&&<div className="arbTimeTrack"><span style={{width:`${Math.max(0,Math.min(100,(a.now-Date.parse(slot.activation))/36000))}%`}}/></div>}</>:<div className="arbHeroEmpty"><h3>{kind==='match'?configured?L('暂无匹配轮次','No matching rotation'):L('尚未设置偏好','No preferences set'):L('暂无预测','Forecast unavailable')}</h3><p>{kind==='match'?configured?L('尝试减少筛选条件','Try fewer filters'):L('按任务、节点或收藏筛选','Filter by mission, node, or favorites'):L('排期更新后自动显示','The schedule updates automatically')}</p>{kind==='match'&&<button className="arbTextButton" onClick={()=>onView('preferences')}>{configured?L('编辑偏好','Edit preferences'):L('配置','Configure')}<ArrowRightIcon/></button>}</div>}</article>;
 };
 const days=arbitrationDayGroups(a.schedule),selectedDay=days.some(d=>d.key===browse.day)?browse.day:'';
 const filtered=a.schedule.filter(e=>(!browse.search||searchText(browse.search,e.node,e.planet,e.missionType,e.faction,node(e),planet(e),mission(e),nodeNotesStore.notes[e.nodeId]??''))&&(!browse.mission||e.missionType===browse.mission)&&(!browse.planet||e.planet===browse.planet)&&(!browse.faction||e.faction===browse.faction)&&(!browse.tier||(e.rating||'Unrated')===browse.tier)&&(!browse.personal||browse.personal==='favorites'&&favorite(e)||browse.personal==='matches'&&matchesArbitration(e,p)||browse.personal==='reminders'&&reminded(e)||browse.personal==='played'&&!!nodeStats[e.nodeId]||browse.personal==='noted'&&!!nodeNotesStore.notes[e.nodeId]));
 const groups=arbitrationDayGroups(filtered).filter(d=>!selectedDay||d.key===selectedDay);
 const today=arbitrationDayKey(a.now),tomorrow=new Date(a.now);tomorrow.setDate(tomorrow.getDate()+1);
 const dayLabel=(key:string)=>key===today?L('今天','Today'):key===arbitrationDayKey(tomorrow.getTime())?L('明天','Tomorrow'):new Date(key+'T12:00:00').toLocaleDateString(i18n.language,{weekday:'short'});
 const dayDate=(key:string)=>new Date(key+'T12:00:00').toLocaleDateString(i18n.language,{month:'short',day:'numeric'});
 const options=(key:'missionType'|'planet'|'faction'|'rating')=>[...new Set(a.schedule.map(e=>key==='rating'?e.rating||'Unrated':e[key]).filter(Boolean))].sort();
 const optionLabel=(field:string,value:string)=>field==='missionType'?en?value:missionZh[value]??value:field==='faction'?faction(value):field==='planet'&&!en?Object.values(nodes).find(n=>n.planet===value)?.planetZh||value:value==='Unrated'?L('未评级','Unrated'):value;
 const filterCount=['mission','planet','faction','tier','personal'].filter(k=>browse[k as keyof typeof browse]).length;
 const clear=()=>setBrowse({search:'',day:'',mission:'',planet:'',faction:'',tier:'',personal:''});
 const changeFilter=(key:keyof ArbitrationFilter,value:string)=>void a.save({matchPreferencesConfigured:true,alertFilter:{...f,[key]:toggleValue(f[key] as string[],value)}});
 const selectedNodes=Object.values(Object.fromEntries(a.schedule.map(e=>[e.nodeId,e])));
 const matches=a.schedule.filter(e=>Date.parse(e.activation)>a.now&&matchesArbitration(e,p));
 const mini=(e:WorldEvent,action?:'star'|'bell')=><div className="arbMini" key={e.id}>{tier(e)}<div><strong>{location(e)}</strong><span>{mission(e)}</span><small>{dateTime(e.activation)}</small></div>{action==='star'?star(e):action==='bell'?bell(e):null}</div>;
 const source=a.status.sources.find(s=>s.id==='arbitration-schedule');
 const modalStats=noteTarget?nodeStats[noteTarget.nodeId]:undefined;
 const noteModal=<AnimatePresence>{noteTarget&&<m.div key="arb-node-note-overlay" className="arbNodeNoteOverlay" style={{'--arb-accent':'var(--color-tab-lighter)','--arb-muted':'var(--color-navigation-hover)','--arb-warm':'#dcca97'} as CSSProperties} role="dialog" aria-modal="true" aria-label={L('节点常驻备注','Persistent node note')} onClick={e=>{if(e.target===e.currentTarget&&!nodeNotesStore.saving)setNoteTarget(null);}} {...modalBackdropProps(motion)}><m.section ref={noteDialogRef} tabIndex={-1} className="arbNodeNoteModal" {...modalPanelProps(motion)}><header><div><h3>{noteTarget.label}</h3><small>{noteTarget.mission} · {L('与历史报告共享','Shared with run history')}</small></div><button type="button" className="arbIconButton" disabled={nodeNotesStore.saving} aria-label={L('关闭','Close')} onClick={()=>setNoteTarget(null)}><Cross2Icon/></button></header>{modalStats&&<div className="arbNodeModalStats"><span>{L(`${modalStats.runCount} 局历史`,`${modalStats.runCount} runs`)}</span>{modalStats.avgActualVitusPerHour!=null&&<span className="is-actual">{L('实测','Actual')} {modalStats.avgActualVitusPerHour.toFixed(1)} VE/h</span>}{modalStats.medianIntervalSeconds!=null&&<span>{L('中位','Median')} {durationLabel(modalStats.medianIntervalSeconds)}</span>}<button type="button" className="arbTextButton" onClick={()=>{const id=noteTarget.nodeId;setNoteTarget(null);openNodeHistory(id);}}>{L('查看历史','View history')}<ArrowRightIcon/></button></div>}<textarea autoFocus rows={5} maxLength={4000} placeholder={L('记录该节点的推荐配装、刷怪站位、队伍分工或避坑要点…','Record recommended loadout, spawn positioning, squad roles, or tips for this node…')} value={noteDraft} onChange={e=>setNoteDraft(e.target.value)}/><footer><small>{L('留空保存即可清除备注','Save empty to clear note')}</small><div><button type="button" className="arbButton" disabled={nodeNotesStore.saving} onClick={()=>setNoteTarget(null)}>{L('取消','Cancel')}</button><button type="button" className="arbButton primary" disabled={nodeNotesStore.saving||!nodeNotesStore.canEdit} onClick={()=>void submitNodeNote()}>{nodeNotesStore.saving?L('保存中…','Saving…'):L('保存备注','Save note')}</button></div></footer></m.section></m.div>}</AnimatePresence>;
 return <section className="arbitrationWorkspace" aria-label={L('仲裁独立面板','Arbitrations panel')}><ArbitrationHeader view={view} onView={onView} en={en} live={live}/><div className="arbScroll" ref={scroll}>
  {(a.error||live.error||source?.error||nodeNotesStore.error)&&<p className="arbNotice" role="status">{a.error||live.error||source?.error||nodeNotesStore.error}</p>}
  {view==='schedule'?<>
   <div className="arbHeroGrid">{hero(a.current,'current')}{hero(a.next,'next')}{hero(a.nextMatch,'match')}</div>
   <h2 className="arbSectionHeading">{L('未来七日','Next seven days')}</h2>
   <div className="arbToolbar"><SearchInput className="arbSearch" ariaLabel={L('搜索仲裁排期','Search Arbitration schedule')} clearLabel={L('清空搜索','Clear search')} placeholder={L('搜索节点、星球、任务类型或节点备注','Search nodes, planets, mission types, or notes')} value={browse.search} onChange={value=>setBrowse(prev=>({...prev,search:value}))}/><button ref={filterButton} className="arbButton" aria-expanded={filtersOpen} aria-controls="arb-filters" onClick={()=>setFiltersOpen(!filtersOpen)}><MixerHorizontalIcon/>{L('筛选','Filters')}{filterCount>0&&<small>{filterCount}</small>}</button></div>
   <AnimatePresence>
    {filtersOpen&&<m.div key="arb-filters" id="arb-filters" className="arbBrowseFilters" {...popoverMotionProps(motion,'bottom')}><div className="arbBrowseFiltersHead"><strong>{L('寻找下一场仲裁','Find your next Arbitration')}</strong><button className="arbTextButton" onClick={clear}>{L('重置','Reset')}</button><button className="arbIconButton" aria-label={L('关闭筛选','Close filters')} onClick={()=>{setFiltersOpen(false);filterButton.current?.focus();}}><Cross2Icon/></button></div>{([['mission','missionType',L('任务类型','Mission type')],['planet','planet',L('星球','Planet')],['faction','faction',L('阵营','Faction')],['tier','rating',L('社区评级','Community tier')]] as const).map(([key,field,label])=><div className="arbFilterField" key={key}><span>{label}</span><ThemeSelect label={label} value={browse[key]} onChange={value=>setBrowse({...browse,[key]:value})} options={[['',L('全部','Any')],...options(field).map(value=>[value,optionLabel(field,value)])]}/></div>)}<div className="arbFilterField"><span>{L('个人偏好','Personal choices')}</span><ThemeSelect label={L('个人偏好','Personal choices')} value={browse.personal} onChange={value=>setBrowse({...browse,personal:value})} options={[['',L('全部','Any')],['favorites',L('收藏节点','Favorite nodes')],['matches',L('符合提醒偏好','Matches my alert preferences')],['reminders',L('已设置提醒','Reminders')],['played',L('有个人历史记录','Nodes with history')],['noted',L('有节点备注','Nodes with notes')]]}/></div></m.div>}
   </AnimatePresence>
   <div className="arbDays" aria-label={L('排期日期','Schedule days')}><button className={'motionTabBtn'+(!selectedDay?' selected':'')} aria-pressed={!selectedDay} onClick={()=>setBrowse({...browse,day:''})}>{!selectedDay&&<TabPill layoutId="arb-day-pill"/>}<strong>{L('全部日期','All days')}</strong><span>{L('七日预测','7-day forecast')}</span></button>{days.map(d=><button key={d.key} className={'motionTabBtn'+(selectedDay===d.key?' selected':'')} aria-pressed={selectedDay===d.key} onClick={()=>setBrowse({...browse,day:d.key})}>{selectedDay===d.key&&<TabPill layoutId="arb-day-pill"/>}<strong>{dayLabel(d.key)}</strong><span>{dayDate(d.key)}</span></button>)}</div>
   <div className="arbSchedule">{groups.map(group=><section className="arbDayGroup" key={group.key}><h3>{dayLabel(group.key)}, {dayDate(group.key)}</h3>{group.slots.map(e=>{const stats=nodeStats[e.nodeId];const note=nodeNotesStore.notes[e.nodeId];return <article className={'arbSlot'+(active(e,a.now)?' current':'')} key={e.id}><div className="arbSlotTime"><strong>{time(e.activation)}</strong><span>{active(e,a.now)?L('当前','Current'):time(e.expiry)}</span></div>{tier(e)}<div className="arbSlotIdentity"><strong>{mission(e)}</strong><span>{location(e)}</span>{(stats||note)&&<div className="arbSlotPersonal">{personalRecordPill(stats,e.nodeId)}{note&&<button type="button" className="arbSlotNotePreview" title={note} onClick={()=>openNoteEditor(e)}><NoteIcon/><span>{note}</span></button>}</div>}</div><span className="arbFaction">{faction(e.faction)}</span><div className="arbSlotActions">{noteButton(e)}{star(e)}{bell(e)}</div></article>;})}</section>)}</div>
   {!groups.length&&<div className="arbEmpty"><CalendarIcon/><h3>{a.schedule.length?L('没有符合条件的轮次','No rotations match these choices'):L('预测排期暂不可用','The forecast is unavailable')}</h3><p>{a.schedule.length?L('尝试其他日期或减少筛选条件','Try another day or fewer filters'):L('排期更新后自动显示，偏好会保留','Your preferences are kept while the schedule refreshes')}</p>{a.schedule.length>0&&<button className="arbButton" onClick={clear}>{L('清空搜索与筛选','Clear search and filters')}</button>}</div>}
  </>:<>
   {p.legacyMatch&&<p className="arbNotice">{L("已保留旧版的等级或节点提醒条件；修改下列筛选后使用新偏好。","Legacy tier-or-node alerts are preserved. Editing filters switches to the preferences below.")}</p>}<div className="arbAlertsLayout"><section className="arbPreferences"><div className="arbSectionHeading"><h2>{L('提醒偏好','Your alert preferences')}</h2><span>{a.status.subscriptions.arbitrationEnabled?L('已开启','Enabled'):L('关闭','Off')}</span></div><p className="arbMuted">{L('每组可多选，留空表示不限。更改自动保存。','Select multiple choices. Empty groups include everything. Changes save automatically.')}</p>
    <label className="arbToggle"><span>{L('提醒符合条件的任务','Notify me about matching missions')}</span><input role="switch" type="checkbox" disabled={!a.canEdit} checked={a.status.subscriptions.arbitrationEnabled} onChange={e=>void a.save({matchPreferencesConfigured:true},e.target.checked)}/></label>
    {([['missionTypes','missionType',L('任务类型','Mission types')],['planets','planet',L('星球','Planets')],['factions','faction',L('阵营','Factions')],['tiers','rating',L('社区评级','Community farming tiers')]] as const).map(([key,field,title])=><div className="arbPreferenceGroup" key={key}><div><h3>{title}</h3>{f[key].length>0?<button className="arbTextButton" disabled={!a.canEdit} onClick={()=>void a.save({matchPreferencesConfigured:true,alertFilter:{...f,[key]:[]}})}>{L('清空','Clear')}</button>:<span>{L('不限','Any')}</span>}</div><div className="arbChips">{options(field).map(value=><button disabled={!a.canEdit} key={value} aria-pressed={f[key].includes(value)} onClick={()=>changeFilter(key,value)}>{optionLabel(field,value)}</button>)}</div></div>)}
    <details className="arbNodePicker"><summary>{L('指定节点','Specific nodes')} · {f.nodeIds.length||L('不限','Any')}</summary><SearchInput ariaLabel={L('搜索指定节点','Find a node')} clearLabel={L('清空节点搜索','Clear node search')} placeholder={L('搜索节点','Find a node')} value={nodeSearch} onChange={setNodeSearch}/><div>{selectedNodes.filter(e=>searchText(nodeSearch,node(e),planet(e),mission(e))).map(e=><button key={e.nodeId} disabled={!canSave(e)} aria-pressed={f.nodeIds.includes(e.nodeId)} onClick={()=>changeFilter('nodeIds',e.nodeId)}>{location(e)}<small>{mission(e)}</small></button>)}</div></details>
    <label className="arbToggle"><span>{L('仅收藏节点','Only favorite nodes')}</span><input role="switch" type="checkbox" disabled={!a.canEdit} checked={f.favoritesOnly} onChange={e=>void a.save({matchPreferencesConfigured:true,alertFilter:{...f,favoritesOnly:e.target.checked}})}/></label>
    <div className="arbToggle"><span>{L('提前提醒','Advance notice')}</span><ThemeSelect label={L('提前提醒','Advance notice')} disabled={!a.canEdit} value={String(p.leadMinutes)} onChange={value=>void a.save({leadMinutes:Number(value)})} options={[0,5,10,15,30,60].map(m=>[String(m),m===0?L('开始时','At rotation start'):m+L(' 分钟前',' minutes before')])}/></div>
    <label className="arbToggle"><span>{L('开始时再次提醒','Also notify at rotation start')}</span><input type="checkbox" disabled={!a.canEdit||p.leadMinutes===0} checked={p.leadMinutes===0||p.notifyOnStart} onChange={e=>void a.save({notifyOnStart:e.target.checked})}/></label>
    <label className="arbToggle"><span>{L('在事件栏显示仲裁摘要','Show in Timers & Events')}</span><input role="switch" type="checkbox" disabled={!a.canEdit} checked={p.showInEvents} onChange={e=>void a.save({showInEvents:e.target.checked})}/></label>
    <label className="arbToggle" title={L('进入仲裁任务时自动弹出置顶监控小窗','Automatically open floating monitor when an Arbitration starts')}><span>{L('开局自动弹出小窗','Auto-open floating monitor')}</span><input role="switch" type="checkbox" disabled={!a.canEdit||live.busy} checked={live.autoOpen} onChange={e=>void live.setAutoOpen(e.target.checked)}/></label>
    <button className="arbTextButton" onClick={onSettings}>{L('通知设置','Notification settings')}<ArrowRightIcon/></button>
   </section><div className="arbPreferenceAside"><section><h2>{L('匹配预览','Preview your matches')}</h2><p className="arbMuted">{matches.length} {L('场未来轮次','upcoming rotations')}</p>{matches.slice(0,5).map(e=>mini(e))}{!matches.length&&<p className="arbMuted">{L('暂无匹配，尝试减少条件','No matches. Try fewer choices.')}</p>}</section><section><h2>{L('单次提醒','One-time reminders')}</h2>{a.schedule.filter(e=>Date.parse(e.activation)>a.now&&reminded(e)).map(e=>mini(e,'bell'))}{!p.reminderIds.length&&<p className="arbMuted">{L('点击排期旁的铃铛添加','Use the bell beside a future rotation')}</p>}</section><section><h2>{L('收藏节点','Favorite nodes')}</h2>{selectedNodes.filter(favorite).map(e=>mini(e,'star'))}{!p.favoriteNodeIds.length&&<p className="arbMuted">{L('在排期中点击星标收藏节点','Star a node on the schedule')}</p>}</section></div></div>
  </>}
  <div className="arbProvenance">{L('社区预测 · 排期来源','Community forecast · Schedule source')} <a href="https://browse.wf/arbitrations" target="_blank" rel="noreferrer">browse.wf</a>{source?.fetchedAt&&<time>{dateTime(source.fetchedAt)}</time>}</div>
 </div>{typeof document!=='undefined'?createPortal(noteModal,document.body):noteModal}</section>;
}
