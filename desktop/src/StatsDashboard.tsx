import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {AnimatePresence,m} from 'motion/react';
import * as echarts from './echartsLite';
import {MotionNumber,TabPill,modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import {chartAnimationConfig} from './motionModel';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useAccounts} from './AccountProvider';
import StatsSharing from './StatsSharing';
import MarketIcon from './MarketIcon';
import ThemeSelect from './ThemeSelect';
import {useEscapeHandler} from './escapeStack';
import {showErrorToast,showSuccessToast} from './appToast';
import {type Point,type Trade,type Exchange} from './api';
import TradeHistory from './TradeHistory';
import {activityDays,activitySummary,balanceFields,calendarMonths,calendarPeriods,dateKey,dateRange,inDateRange,presetRange,statsSeries,validAmount,dayMs,type ActivityDay,type CalendarGroup,type DateRange,type StatsField} from './statsModel';
import './assetHistory.css';
import './statsDashboard.css';

const labels:Record<StatsField,[string,string]>={played:['记录天数','Days recorded'],relicOpened:['开启遗物数','Relics opened'],trades:['交易总数','Total trades'],plat:['白金','Platinum'],ducats:['杜卡德','Ducats'],endo:['内融核心','Endo'],credits:['现金','Credits'],aya:['阿耶精华','Aya'],vitus:['生息精华','Vitus Essence']};
const icons:Record<StatsField,string>={played:'time.png',relicOpened:'axi-intact.png',trades:'trade.png',plat:'platinum.png',ducats:'ducats.png',endo:'endo.png',credits:'credits.png',aya:'aya.webp',vitus:'Elitium.png'};
function MetricIcon({field}:{field:StatsField}){return <img className="statsMetricIcon" src={'/reference/ui/'+icons[field]} alt=""/>;}

export default function StatsDashboard({points,trades,exchanges=[]}:{points:readonly Point[];trades:readonly Trade[];exchanges?:readonly Exchange[]}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,english:string)=>en?english:zh;
 const [preset,setPreset]=useState('0'),[custom,setCustom]=useState<{start:string;end:string}|null>(null),[field,setField]=useState<StatsField>('plat'),[mode,setMode]=useState<'balance'|'change'>('balance');
 const [group,setGroup]=useState<CalendarGroup>('daily'),[year,setYear]=useState<number|null>(null),[showTrades,setShowTrades]=useState(true),[expanded,setExpanded]=useState(false),[details,setDetails]=useState<DateRange|null>(null);
 const [sharing,setSharing]=useState<'export'|'share'|null>(null),[compactPanel,setCompactPanel]=useState<'charts'|'trades'>('charts');const metricChosen=useRef(false);
 const days=useMemo(()=>activityDays(points,trades,exchanges),[points,trades,exchanges]);
 useEffect(()=>{if(!metricChosen.current)setField(days.length>5?'played':'plat');},[days.length]);
 const suggested=presetRange(days.map(d=>({ts:new Date(d.time).toISOString()})),Number(preset)||0,Date.now());
 const start=custom?.start??dateKey(suggested.start),end=custom?.end??dateKey(suggested.end);
 const range=useMemo(()=>dateRange(start,end),[start,end]);
 const summary=useMemo(()=>range?activitySummary(days,range):null,[days,range]);
 const availableYears=useMemo(()=>{if(!range)return [];const first=new Date(range.start).getUTCFullYear(),last=new Date(range.end).getUTCFullYear();return Array.from({length:last-first+1},(_,n)=>first+n);},[range]);
 const shownYear=year!==null&&availableYears.includes(year)?year:availableYears.at(-1)??new Date().getUTCFullYear();
 const visiblePoints=useMemo(()=>range?points.filter(p=>inDateRange(p.ts,range)):[],[points,range]);
 const visibleTrades=useMemo(()=>range?trades.filter(t=>inDateRange(t.ts,range)):[],[trades,range]);
 const visibleExchanges=useMemo(()=>range?exchanges.filter(t=>inDateRange(t.ts,range)):[],[exchanges,range]);
 const format=(n:number|null)=>n===null?'—':n.toLocaleString(i18n.language);
 const label=(key:StatsField)=>labels[key][en?1:0];
 const balance=balanceFields.includes(field as typeof balanceFields[number]);
 const series=useMemo(()=>range?statsSeries(points,days,field,range,mode):[],[points,days,field,range,mode]);
 const amount=field==='played'?summary?.days??0:field==='relicOpened'?summary?.relics.value??null:field==='trades'?summary?.trades.value??null:mode==='balance'?series.at(-1)?.[1]??null:series.length&&series.every(([,n])=>n!==null)?series.reduce((sum,[,n])=>sum+(n??0),0):null;
 const partial=field==='relicOpened'?summary?.relics.partial:field==='trades'?summary?.trades.partial:false;
 const metricValue=(key:StatsField)=>key==='played'?format(summary?.days??0):key==='relicOpened'?`${summary?.relics.partial&&summary.relics.value!==null?'≥ ':''}${format(summary?.relics.value??null)}`:`${summary?.trades.partial&&summary.trades.value!==null?'≥ ':''}${format(summary?.trades.value??null)}`;
 function selectMetric(key:StatsField){metricChosen.current=true;setField(key);setDetails(null);}
 function updateDate(which:'start'|'end',value:string){setPreset('custom');setCustom({...{start,end},[which]:value});setDetails(null);}
 function selectPreset(value:string){setPreset(value);if(value!=='custom')setCustom(null);else setCustom({start,end});setDetails(null);}
 function openDetails(period:DateRange){if(range)setDetails({start:Math.max(period.start,range.start),end:Math.min(period.end,range.end)});}
 const caption=balance?(mode==='balance'?L('所选区间最后余额','Last balance in selected range'):L('已知记录的余额变化','Change across known observations')):field==='played'?L('所选区间内有记录的天数','Recorded days in selected range'):L('所选区间已记录的活动','Recorded activity in selected range');
 const renderDetail=(inDialog:boolean)=><section className={'statsDetail statsDetailChart'+(field==='played'?' calendar':'')} aria-label={label(field)}><header className="statsChartTop"><h2><MetricIcon field={field}/>{label(field)}</h2><button className="statsExpand" aria-label={expanded?L('还原图表大小','Restore chart size'):L('放大图表','Expand chart')} onClick={()=>setExpanded(!expanded)}><span style={{maskImage:`url('/reference/ui/${expanded?'minimize':'expand'}.png')`}}/></button></header>
 <div className="statsDetailToolbar"><div className="statsDetailSummary statsDetailValue"><strong>{amount!==null&&Number.isFinite(amount)?<MotionNumber value={amount} prefix={partial?'≥ ':undefined} locales={i18n.language}/>:'—'}</strong><span>{caption}</span></div>
 {balance?<div className="statsChartModes">{(['balance','change'] as const).map(value=><button className="motionTabBtn" key={value} aria-pressed={mode===value} onClick={()=>setMode(value)}>{mode===value&&<TabPill layoutId={inDialog?'stats-chart-modes-expanded':'stats-chart-modes'}/>}<svg viewBox="0 0 24 24" aria-hidden="true"><path d={value==='balance'?'M3 4v16h18M6 15l5-5 4 3 5-7':'M3 12h18M6 12V5h4v7M14 12v7h4v-7'}/></svg><span className="motionTabLabel">{value==='balance'?L('余额','Balance'):L('变化','Change')}</span></button>)}</div>:field==='played'&&<div className="statsCalendarControls"><label>{L('分组','Group by')} <ThemeSelect label={L('活动分组','Activity grouping')} value={group} onChange={value=>{setGroup(value as CalendarGroup);setDetails(null);}} options={(['daily','weekly','monthly','yearly'] as const).map((value,n)=>[value,(en?['Daily','Weekly','Monthly','Yearly']:['按日','按周','按月','按年'])[n]])}/></label>{group!=='yearly'&&availableYears.length>1&&<label>{L('年份','Year')} <ThemeSelect label={L('日历年份','Calendar year')} value={String(shownYear)} onChange={value=>setYear(Number(value))} options={availableYears.map(y=>[String(y),String(y)])}/></label>}</div>}
 </div>
 {range?(field==='played'?<ActivityCalendar days={days} range={range} year={shownYear} group={group} en={en} onOpen={openDetails}/>:<StatsChart series={series} field={field} mode={mode} range={range} label={label(field)}/>):<p className="statsRangeError" role="alert">{L('请选择有效的日期范围','Choose a valid date range')}</p>}
 {field==='played'&&range&&<footer className="statsCalendarFooter"><span>{summary?.days??0} {L('天有记录','recorded days')}{summary?.days?` · ${L('最后记录','Last record')}: ${dateKey(days.filter(d=>d.time>=range.start&&d.time<=range.end).at(-1)!.time)}`:''}</span><span><i/>{L('有记录','Recorded')} <i className="noRecordSwatch"/>{L('无记录','No record')}</span></footer>}
 </section>;
 return <section className="statsV3"><header className="statsHeading"><h1>{L('我的统计','Your stats')}</h1><div className="statsHeaderActions">{!showTrades&&<button className="statsHistoryToggle" onClick={()=>{setShowTrades(true);setCompactPanel('trades');}}><MarketIcon name="refresh"/>{L('显示交易','Show trades')}</button>}<button className="statsCreateLink" onClick={()=>setSharing('export')}><img src="/reference/ui/download.png" alt=""/>{L('数据导出与 API','Data export & API')}</button><button className="statsCreateLink" onClick={()=>setSharing('share')}><img src="/reference/ui/link.png" alt=""/>{L('创建公开链接','Create public link')}</button></div></header><div className="statsCompactSwitch"><button className={compactPanel==='charts'?'selected':''} onClick={()=>setCompactPanel('charts')}><svg viewBox="0 0 24 24"><path d="M3 4v16h18M6 15l5-5 4 3 5-7"/></svg>{L('图表','Charts')}</button><button className={compactPanel==='trades'?'selected':''} onClick={()=>{setShowTrades(true);setCompactPanel('trades');}}><svg viewBox="0 0 24 24"><path d="M3 10a9 9 0 1 1 2.6 8.4M3 4v6h6M12 7v5l3 2"/></svg>{L('交易历史','Trade history')}</button></div><div className={'statsBody'+(!showTrades?' noTrades':'')+(compactPanel==='trades'?' showTrades':'')}><div className="statsCharts"><section className="statsRange statsRangePanel"><div><b>{L('日期范围','Date range')}</b><span>{summary?.days??0} {L('天有记录','recorded days')}</span></div><div className="statsRangeInputs statsRangePickers"><ThemeSelect label={L('历史时间范围','History timeframe')} value={preset} onChange={selectPreset} options={['7','30','90','0','custom'].map(value=>[value,value==='custom'?L('自定义','Custom'):value==='0'?L('全部时间','All time'):`${value} ${L('天','days')}`])}/><input aria-label={L('开始日期','Start date')} type="date" value={start} max={end||undefined} onInput={e=>updateDate('start',e.currentTarget.value)} onChange={e=>updateDate('start',e.target.value)}/><span>–</span><input aria-label={L('结束日期','End date')} type="date" value={end} min={start||undefined} onInput={e=>updateDate('end',e.currentTarget.value)} onChange={e=>updateDate('end',e.target.value)}/></div>{!range&&<p className="statsRangeError" role="alert">{L('请选择有效的日期范围','Choose a valid date range')}</p>}</section>
 <section className="statsMetricGroup"><div className="statsGroupHeading statsMetricGroupHeading"><h3>{L('记录活动','Recorded activity')}</h3><span>{L('所选区间合计','Totals in selected range')}</span></div><div className="statsMetricGrid">{(['played','relicOpened','trades'] as const).map(key=><button key={key} className="statsMetricCard" aria-pressed={field===key} onClick={()=>selectMetric(key)} title={key==='played'?L('按UTC日期去重','Unique UTC dates'):L('仅统计已确认数据；—表示未采集，≥表示不完整','Confirmed records only; — unavailable, ≥ incomplete')}><span><MetricIcon field={key}/>{label(key)}</span><strong>{range?metricValue(key):'—'}</strong></button>)}</div></section>
 <section className="statsMetricGroup"><div className="statsGroupHeading statsMetricGroupHeading"><h3>{L('余额历史','Balance history')}</h3><span>{L('选择图表','Choose a graph')}</span></div><div className="statsMetricGrid statsBalanceGrid">{balanceFields.map(key=><button key={key} className="statsMetricCard" aria-pressed={field===key} onClick={()=>selectMetric(key)}><span><MetricIcon field={key}/>{label(key)}</span></button>)}</div></section>
 {!expanded&&renderDetail(false)}</div>{showTrades&&<TradeHistory trades={visibleTrades} exchanges={visibleExchanges} onClose={()=>{setShowTrades(false);setCompactPanel('charts');}}/>}</div><AnimatePresence>{expanded&&<StatsDialog key="stats-expanded" label={label(field)} onClose={()=>setExpanded(false)} expanded>{renderDetail(true)}</StatsDialog>}</AnimatePresence><AnimatePresence>{sharing&&<StatsDialog key="stats-sharing" label={sharing==='export'?L('数据导出与 API','Data export & API'):L('创建公开链接','Create public link')} onClose={()=>setSharing(null)}><div className="statsSharingDialog">{sharing==='export'&&<StatsExport/>}<StatsSharing/></div></StatsDialog>}</AnimatePresence><AnimatePresence>{details&&<StatsDialog key="stats-details" label={L('活动明细','Activity details')} onClose={()=>setDetails(null)}><ActivityDetails range={details} days={days} en={en}/></StatsDialog>}</AnimatePresence></section>;
}

function StatsChart({series,field,mode,range,label}:{series:[number,number|null][];field:StatsField;mode:'balance'|'change';range:DateRange;label:string}){
 const root=useRef<HTMLDivElement>(null),chartRef=useRef<echarts.ECharts|null>(null),balance=balanceFields.includes(field as typeof balanceFields[number]);
 const motion=useMotion();
 useEffect(()=>{
  const el=root.current;
  if(!el)return;
  const chart=echarts.init(el);
  chartRef.current=chart;
  const observer=new ResizeObserver(()=>{if(!chart.isDisposed())chart.resize();});
  observer.observe(el);
  return()=>{
   observer.disconnect();
   chartRef.current=null;
   if(!chart.isDisposed())chart.dispose();
  };
 },[]);
 useEffect(()=>{
  const el=root.current,chart=chartRef.current;
  if(!el||!chart||chart.isDisposed())return;
  const accent=getComputedStyle(el).getPropertyValue('--color-tab-lighter').trim()||'#aa87ec';
  const opt:echarts.EChartsOption={
   ...chartAnimationConfig(motion),
   tooltip:{trigger:'axis',confine:true},
   grid:{left:55,right:20,top:25,bottom:42},
   xAxis:{type:'time',min:range.start,max:range.end+dayMs-1,axisLabel:{color:'#b3bdd1'},splitLine:{show:false}},
   yAxis:{type:'value',...(mode==='balance'||!balance?{min:0}:{}),axisLabel:{color:'#b3bdd1'},splitLine:{lineStyle:{color:'#2d3445'}}},
   series:[{name:label,type:balance&&mode==='balance'?'line':'bar',connectNulls:false,showSymbol:true,symbolSize:5,data:series,itemStyle:{color:accent},lineStyle:{width:2},areaStyle:balance&&mode==='balance'?{color:accent,opacity:0.14}:undefined}],
  };
  chart.setOption(opt,{notMerge:true});
 },[series,field,mode,range,label,balance,motion.reduced,motion.config.chartAnimations,motion.config.speed]);
 return <div className="statsChartHost"><div ref={root} className="statsSingleChart" role="img" aria-label={label}/>{!series.some(([,n])=>n!==null)&&<p className="statsChartEmpty">—</p>}</div>;
}

function ActivityCalendar({days,range,year,group,en,onOpen}:{days:ActivityDay[];range:DateRange;year:number;group:CalendarGroup;en:boolean;onOpen:(range:DateRange)=>void}){
 const months=calendarMonths(year,range,days),L=(zh:string,english:string)=>en?english:zh;
 const title=(start:number,end:number)=>{const s=activitySummary(days,{start:Math.max(start,range.start),end:Math.min(end,range.end)});return `${dateKey(start)}${end!==start?' – '+dateKey(end):''} UTC\n${L('记录天数','Recorded days')}: ${s.days}\n${L('开启遗物','Relics opened')}: ${s.relics.partial&&s.relics.value!==null?'≥ ':''}${s.relics.value??'—'}\n${L('交易','Trades')}: ${s.trades.partial&&s.trades.value!==null?'≥ ':''}${s.trades.value??'—'}`;};
 const monthLabel=(time:number)=>new Intl.DateTimeFormat(en?'en-US':'zh-CN',{year:'numeric',month:'long',timeZone:'UTC'}).format(time);
 return <><p className="statsCalendarHint">{L('悬停查看摘要，点击查看活动明细。日期使用 UTC。','Hover for a summary, click for activity details. Dates use UTC.')}</p><div className="statsCalendarScroll">{group==='monthly'||group==='yearly'?<div className="statsCalendarPeriods">{calendarPeriods(group,year,range,days).map(period=><button key={period.start} className={period.count?'recorded':''} title={title(period.start,period.end)} onClick={()=>onOpen(period)}><b>{group==='yearly'?new Date(period.start).getUTCFullYear():monthLabel(period.start)}</b><span>{period.count} {L('天有记录','recorded days')}</span></button>)}</div>:<div className="statsCalendarMonths">{months.map(month=><section className="statsCalendarMonth" key={month.month}><header><b>{monthLabel(month.start)}</b><span>{month.count} {L('天有记录','recorded')}</span></header><div className="statsCalendarWeekdays">{(en?['M','T','W','T','F','S','S']:['一','二','三','四','五','六','日']).map((d,n)=><span key={n}>{d}</span>)}</div>{group==='daily'?<div className="statsCalendarDays">{Array.from({length:month.offset},(_,n)=><span key={'blank'+n}/>)}{month.cells.map(day=><button key={day.time} className={day.recorded?'recorded':''} disabled={!day.inRange} aria-label={dateKey(day.time)+(day.recorded?L(' 有记录',' Recorded'):L(' 无记录',' No record'))} title={title(day.time,day.time)} onClick={()=>onOpen({start:day.time,end:day.time})}>{day.day}</button>)}</div>:<div className="statsCalendarWeeks">{month.weeks.map(week=><button key={week.start} disabled={week.end<range.start||week.start>range.end} className={week.recorded?'recorded':''} title={title(week.start,week.end)} onClick={()=>onOpen({start:week.start,end:week.end})}>{week.days.map(day=><span key={day.time} className={!day.inMonth||!day.inRange?'outside':''}>{day.day}</span>)}</button>)}</div>}</section>)}</div>}</div></>;
}

function ActivityDetails({range,days,en}:{range:DateRange;days:ActivityDay[];en:boolean}){
 const selected=days.filter(d=>d.time>=range.start&&d.time<=range.end),L=(zh:string,english:string)=>en?english:zh;
 return <div className="statsActivityDetails"><h2>{L('活动明细','Activity details')}</h2><p>{dateKey(range.start)}{range.end!==range.start?' – '+dateKey(range.end):''} · UTC</p>{!selected.length&&<p>{L('此区间没有记录','No records in this period')}</p>}{selected.map(day=>{const last=day.points.at(-1);return <section key={day.time}><h3>{dateKey(day.time)}</h3><div className="statsDayAmounts">{balanceFields.map(field=><span key={field}><MetricIcon field={field}/>{labels[field][en?1:0]} <b>{last&&validAmount(last[field])?last[field].toLocaleString():'—'}</b></span>)}</div><p>{L('开启遗物','Relics opened')}: {day.relics??'—'} · {L('交易','Trades')}: {day.tradesPartial&&day.trades!==null?'≥ ':''}{day.trades??'—'}</p>{day.events.map(event=><div className="statsDayEvent" key={event.id}><time>{new Date(event.ts).toISOString().slice(11,19)}</time><span>{event.partner||'—'}</span><b>{'name' in event?event.name:L('物品交换','Item exchange')}</b>{'platinum' in event&&<span>{event.platinum} {L('白金','Platinum')}</span>}</div>)}</section>;})}</div>;
}

function StatsDialog({children,label,onClose,expanded=false}:{children:ReactNode;label:string;onClose:()=>void;expanded?:boolean}){
 const ref=useRef<HTMLDivElement>(null);
 const motion=useMotion();
 useEscapeHandler(true,()=>{if(ref.current?.inert)return false;onClose();});
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null,background=Array.from(document.body.children).filter((el):el is HTMLElement=>el instanceof HTMLElement&&el!==ref.current).map(el=>({el,inert:el.inert}));background.forEach(({el})=>{el.inert=true;});ref.current?.querySelector<HTMLButtonElement>('button')?.focus();const key=(event:KeyboardEvent)=>{if(ref.current?.inert)return;if(event.key==='Tab'){const list=Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),select,input,[tabindex="0"]')??[]).filter(el=>el.getClientRects().length>0),first=list[0],last=list.at(-1);if(event.shiftKey&&(document.activeElement===first||!ref.current?.contains(document.activeElement))){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};window.addEventListener('keydown',key,true);return()=>{window.removeEventListener('keydown',key,true);background.forEach(({el,inert})=>{el.inert=inert;});if(previous?.isConnected)previous.focus();};},[]);
 return createPortal(<m.div className="statsDialogShade" ref={ref} {...modalBackdropProps(motion)} onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><m.div role="dialog" tabIndex={-1} aria-modal="true" aria-label={label} className={'statsDialog statsV3'+(expanded?' expanded':'')} {...modalPanelProps(motion)}><button className="statsDialogClose" aria-label="Close / 关闭" onClick={onClose}><img src="/reference/ui/close.png" alt=""/></button>{children}</m.div></m.div>,document.body);
}

function StatsExport(){const {scope}=useAccounts(),{i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;const [busy,setBusy]=useState(false),[message,setMessage]=useState('');async function save(kind:'stats-csv'|'trades-csv'){setBusy(true);setMessage('');try{const file=await invoke<string|null>('export_data',{kind,expectedScope:scope});if(file){setMessage(file);showSuccessToast(L('已导出：','Exported: ')+file);}}catch(e){const err=String(e);setMessage(err);showErrorToast(err);}finally{setBusy(false);}}return <section className="settingGroup"><h2>{L('数据导出','Data export')}</h2><div className="statsExportActions"><button disabled={!native||busy} onClick={()=>void save('stats-csv')}>{L('导出统计 CSV','Export stats CSV')}</button><button disabled={!native||busy} onClick={()=>void save('trades-csv')}>{L('导出交易 CSV','Export trades CSV')}</button></div>{message&&<p role="status">{message}</p>}</section>;}
