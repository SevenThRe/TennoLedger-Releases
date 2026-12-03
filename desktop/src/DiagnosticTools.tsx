import {useMarketPrices} from './useMarketPrices';
import {useEffect,useState,useSyncExternalStore} from 'react';
import {useTranslation} from 'react-i18next';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {isPerfMonitorEnabled,setPerfMonitorEnabled,subscribePerfMonitor} from './perfMonitor';
import './diagnostics.css';
export default function DiagnosticTools(){const priceState=useMarketPrices(),coverage=priceState.snapshot?.coverage;
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a;
 const [status,setStatus]=useState<{enabled:boolean;writeFailures:number}|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const perfEnabled=useSyncExternalStore(subscribePerfMonitor,isPerfMonitorEnabled,isPerfMonitorEnabled);
 useEffect(()=>{let live=true;if(native)void invoke<{enabled:boolean;writeFailures:number}>('diagnostics_log_status').then(s=>{if(live)setStatus(s);}).catch(()=>{});return()=>{live=false;};},[]);
 async function exportReport(){if(busy)return;setBusy(true);setMessage('');try{const path=await invoke<string|null>('diagnostics_export_report');if(path)setMessage(L('诊断报告已保存：','Report saved: ')+path);}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 return <div className="aboutSection diagnosticsTools"><h3>{L('诊断与日志','Diagnostics & logs')}</h3><p>{L('记录错误编号、请求状态和异常。报告不包含密码、令牌或库存内容。','Record request status, error IDs and exceptions. Reports exclude passwords, tokens and inventory contents.')}</p>
 {coverage&&<p title={priceState.snapshot?.source}>{L('遗物行情','Relic prices')}：{coverage.fresh}/{coverage.required} {L('15分钟内已采集','checked within 15m')} · {coverage.priced} {L('项有价','priced')} · {coverage.noOrders} {L('项无在线卖单','without online sells')} · {coverage.failed} {L('项失败','failed')}</p>}<div><button disabled={!native||busy} onClick={()=>void exportReport()}>{busy?L('导出中…','Exporting…'):L('导出诊断报告','Export diagnostic report')}</button><button disabled={!native||busy} onClick={()=>void invoke('diagnostics_open_logs').catch(e=>setMessage(String(e)))}>{L('打开日志目录','Open log folder')}</button><button disabled={!native||busy} onClick={()=>void invoke('app_open_data_dir').catch(e=>setMessage(String(e)))}>{L('打开数据目录','Open data folder')}</button><button type="button" aria-pressed={perfEnabled} onClick={()=>setPerfMonitorEnabled(!perfEnabled)}>{perfEnabled?L('关闭性能监控悬浮窗','Hide Performance HUD'):L('开启性能监控悬浮窗','Show Performance HUD')}</button><span>{status?(status.enabled&&status.writeFailures===0?L('本地日志已开启','Local logging enabled'):L('日志写入异常','Logging unavailable')):''}</span></div>{message&&<small role="status">{message}</small>}</div>;
}
