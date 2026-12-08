import {createContext,useContext,useEffect,useRef,useState,useCallback,type ReactNode} from 'react';
import {AnimatePresence,m} from 'motion/react';
import {invoke} from '@tauri-apps/api/core';import {listen} from '@tauri-apps/api/event';import {useTranslation} from 'react-i18next';import {useAccounts} from './AccountProvider';import {native} from './api';import {useMotion} from './MotionProvider';import {useCopyFeedback} from './useCopyFeedback';import {StatsShareSession,type ShareOperation} from './statsShareSession.ts';
type Grant={id:string;title:string;fields:string[];expiresAt:string;updatedAt:string;revoked:boolean;syncAuthorized?:boolean};type Connection={url:string;token:string};type Created=Grant&{readToken:string;link:string};
type ShareState={connected:boolean;serviceUrl:string;grants:Grant[];created:Created|null;error:string;busy:boolean;lastSync:string;connect:(url:string,token:string)=>Promise<void>;disconnect:()=>void;create:(fields:string[],title:string,days:number)=>Promise<void>;refresh:()=>Promise<void>;revoke:(id:string)=>Promise<void>;update:()=>Promise<void>};
const Context=createContext<ShareState|null>(null);
export function StatsShareProvider({children}:{children:ReactNode}){
 const {scope}=useAccounts(),session=useRef(new StatsShareSession()),latestScope=useRef(scope),activeUrlRef=useRef('');latestScope.current=scope;
 const [connected,setConnected]=useState(false),[serviceUrl,setServiceUrl]=useState(''),[grants,setGrants]=useState<Grant[]>([]),[created,setCreated]=useState<Created|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[lastSync,setLastSync]=useState('');
 const clear=useCallback((fallbackUrl?:string)=>{const targetUrl=(typeof fallbackUrl==='string'?fallbackUrl.trim():'')||activeUrlRef.current||serviceUrl;activeUrlRef.current='';session.current.disconnect();setConnected(false);setServiceUrl('');setGrants([]);setCreated(null);setLastSync('');setBusy(false);setError('');if(native&&targetUrl)void invoke('stats_share_clear_token',{url:targetUrl}).catch(()=>{});},[serviceUrl]);
 useEffect(()=>{if(session.current.switchScope(scope))clear();},[scope,clear]);
 useEffect(()=>()=>{const targetUrl=activeUrlRef.current;activeUrlRef.current='';session.current.disconnect();if(native&&targetUrl)void invoke('stats_share_clear_token',{url:targetUrl}).catch(()=>{});},[]);
 const execute=useCallback(async<T,>(fn:(operation:ShareOperation,raw:(action:string,extra?:Record<string,unknown>)=>Promise<any>)=>Promise<T>,connection?:Connection)=>{
  const gate=session.current,operation=gate.begin(scope,connection);setBusy(true);setError('');
  const raw=(action:string,extra:Record<string,unknown>={})=>{
   if(!gate.current(operation)||latestScope.current!==operation.connection.scope)throw Error('统计操作已取消');
   const c=operation.connection;
   return invoke<any>('stats_share',{action,url:c.url,adminToken:c.token||null,expectedScope:c.scope,id:null,fields:null,expiresDays:null,title:null,...extra});
  };
  try{return await fn(operation,raw);}catch(e){if(gate.current(operation)&&latestScope.current===operation.connection.scope)setError(String(e));throw e;}
  finally{if(gate.current(operation)&&latestScope.current===operation.connection.scope)setBusy(false);gate.finish(operation);}
 },[scope]);
 const update=useCallback(()=>execute(async(operation,raw)=>{await raw('update');if((session.current.current(operation)&&latestScope.current===operation.connection.scope)){const result=await raw('list');if((session.current.current(operation)&&latestScope.current===operation.connection.scope)){setLastSync(new Date().toISOString());setGrants(result.shares);}}}),[execute]);
 useEffect(()=>{if(!native||!connected)return;let live=true;let timer:ReturnType<typeof setTimeout>|undefined;const flush=()=>{if(!live)return;if(session.current.busy){timer=setTimeout(flush,500);return;}void update().catch(()=>{});};const off=listen('ledger-updated',()=>{if(live){clearTimeout(timer);timer=setTimeout(flush,1000);}});return()=>{live=false;clearTimeout(timer);void off.then(f=>f());};},[update,connected]);
 const value:ShareState={connected,serviceUrl,grants,created,error,busy,lastSync,
  connect:async(url,token)=>{
   const trimmedUrl=url.trim(),trimmedToken=token.trim();
   return execute(async(operation,raw)=>{
    try{
     const result=await raw('list',{adminToken:trimmedToken||null});
     if(!(session.current.current(operation)&&latestScope.current===operation.connection.scope)){
      if(native&&trimmedUrl)void invoke('stats_share_clear_token',{url:trimmedUrl}).catch(()=>{});
      return;
     }
     if(native&&trimmedToken){
      await invoke('stats_share_save_token',{url:operation.connection.url,adminToken:trimmedToken});
      if(!(session.current.current(operation)&&latestScope.current===operation.connection.scope)){
       void invoke('stats_share_clear_token',{url:operation.connection.url}).catch(()=>{});
       return;
      }
     }
     activeUrlRef.current=operation.connection.url;
     setGrants(result.shares);setServiceUrl(operation.connection.url);setConnected(true);
    }catch(e){
     if(native&&trimmedUrl)void invoke('stats_share_clear_token',{url:trimmedUrl}).catch(()=>{});
     if(session.current.current(operation)&&latestScope.current===operation.connection.scope){clear(trimmedUrl);setError(String(e));}
     throw e;
    }
   },{url:trimmedUrl,token:''});
  },
  disconnect:()=>clear(),
  refresh:()=>execute(async(operation,raw)=>{const result=await raw('list');if((session.current.current(operation)&&latestScope.current===operation.connection.scope))setGrants(result.shares);}),
  create:(fields,title,days)=>execute(async(operation,raw)=>{const result=await raw('create',{fields,title,expiresDays:days});if(!(session.current.current(operation)&&latestScope.current===operation.connection.scope))return;setCreated(result);const list=await raw('list');if((session.current.current(operation)&&latestScope.current===operation.connection.scope))setGrants(list.shares);}),
  revoke:id=>execute(async(operation,raw)=>{await raw('revoke',{id});if(!(session.current.current(operation)&&latestScope.current===operation.connection.scope))return;setCreated(old=>old?.id===id?null:old);const list=await raw('list');if((session.current.current(operation)&&latestScope.current===operation.connection.scope))setGrants(list.shares);}),update};
 return <Context.Provider value={value}>{children}</Context.Provider>;
}
export default function StatsSharing(){const share=useContext(Context),{i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a;const {reduced}=useMotion(),{isCopied,markCopied}=useCopyFeedback();const [url,setUrl]=useState('http://127.0.0.1:4389'),[token,setToken]=useState(''),[title,setTitle]=useState('TennoLedger'),[days,setDays]=useState(30),[fields,setFields]=useState<string[]>(['played']),[message,setMessage]=useState('');if(!share)return null;const baseUrl=share.connected?share.serviceUrl:url;
 const names:Record<string,[string,string]>={played:['记录天数','Recorded days'],relicOpened:['开启遗物','Relics opened'],trades:['交易总数','Total trades'],plat:['白金','Platinum'],ducats:['杜卡德','Ducats'],endo:['内融核心','Endo'],credits:['现金','Credits'],aya:['阿耶精华','Aya'],vitus:['生息精华','Vitus Essence']};
 const action=(promise:Promise<unknown>)=>void promise.catch(()=>{});
 return <section className="settingGroup statsSharing"><h2>{L('统计分享与只读 API','Statistics sharing & read-only API')}</h2><p>{L('连接自有统计服务后，仅上传勾选字段。链接可设置有效期并随时撤销。','Connect your statistics service to publish only selected fields. Links expire and can be revoked.')}</p>
 {!share.connected?<><div className="settingRow"><label>{L('服务地址','Service URL')}</label><input aria-label={L('统计服务地址','Statistics service URL')} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://stats.example.com"/></div><div className="settingRow"><label>{L('管理密钥','Admin key')}</label><input type="password" autoComplete="off" aria-label={L('统计管理密钥','Statistics admin key')} value={token} onChange={e=>setToken(e.target.value)}/></div><small>{L('管理密钥仅保留在当前会话。使用本机地址时，链接只能在本机访问。','The admin key stays in this session. Loopback links are accessible only on this computer.')}</small><div className="settingsActions"><button disabled={!native||share.busy||!token} onClick={()=>action(share.connect(url,token).then(()=>setToken('')))}>{L('连接','Connect')}</button></div></>:<><div className="settingsActions"><span>{L('已连接','Connected')} · {baseUrl}</span><button onClick={share.disconnect}>{L('断开','Disconnect')}</button></div><div className="shareFields">{Object.entries(names).map(([key,label])=><label key={key}><input type="checkbox" checked={fields.includes(key)} onChange={e=>setFields(v=>e.target.checked?[...v,key]:v.filter(f=>f!==key))}/>{L(...label)}</label>)}</div><div className="settingRow"><label>{L('分享名称','Share title')}</label><input maxLength={64} value={title} onChange={e=>setTitle(e.target.value)}/></div><div className="settingRow"><label>{L('有效天数','Expires in days')}</label><input type="number" min="1" max="365" value={days} onChange={e=>setDays(Number(e.target.value))}/></div><div className="settingsActions"><button disabled={share.busy||!fields.length} onClick={()=>action(share.create(fields,title,days))}>{L('创建只读链接','Create read-only link')}</button><button disabled={share.busy} onClick={()=>action(share.update())}>{L('更新已分享数据','Update shared data')}</button><button disabled={share.busy} onClick={()=>action(share.refresh())}>{L('刷新列表','Refresh list')}</button></div>{share.created&&<div className="shareCreated"><p>{L('密钥仅在本次创建后显示，请保存需要的链接。','The read key is shown only after creation; save the link you need.')}</p><input readOnly aria-label={L('统计只读链接','Statistics read-only link')} value={share.created.link.startsWith('/')?baseUrl.replace(/\/$/,'')+share.created.link:share.created.link}/><button type="button" className={'motionCopyBtn'+(isCopied('link')?' is-copied':'')} onClick={()=>void navigator.clipboard.writeText(share.created!.link.startsWith('/')?baseUrl.replace(/\/$/,'')+share.created!.link:share.created!.link).then(()=>{markCopied('link');setMessage(L('链接已复制','Link copied'));}).catch(e=>setMessage(String(e)))}><AnimatePresence mode="wait" initial={false}>{isCopied('link')?<m.span key="copied" style={{display:'inline-flex',alignItems:'center',gap:4}} initial={reduced?{opacity:0}:{opacity:0,scale:0.86}} animate={{opacity:1,scale:1}} exit={{opacity:0}} transition={{duration:reduced?0.09:0.14}}>✓ {L('已复制','Copied')}</m.span>:<m.span key="idle" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?0.09:0.12}}>{L('复制链接','Copy link')}</m.span>}</AnimatePresence></button><button type="button" className={'motionCopyBtn'+(isCopied('token')?' is-copied':'')} onClick={()=>void navigator.clipboard.writeText(share.created!.readToken).then(()=>{markCopied('token');setMessage(L('API 只读密钥已复制','Read-only API key copied'));}).catch(e=>setMessage(String(e)))}><AnimatePresence mode="wait" initial={false}>{isCopied('token')?<m.span key="copied" style={{display:'inline-flex',alignItems:'center',gap:4}} initial={reduced?{opacity:0}:{opacity:0,scale:0.86}} animate={{opacity:1,scale:1}} exit={{opacity:0}} transition={{duration:reduced?0.09:0.14}}>✓ {L('已复制','Copied')}</m.span>:<m.span key="idle" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?0.09:0.12}}>{L('复制 API 密钥','Copy API key')}</m.span>}</AnimatePresence></button></div>}
 <div className="shareList">{share.grants.map(g=><article key={g.id}><div><strong>{g.title}</strong><small>{g.fields.map(f=>names[f]?L(...names[f]):f).join(' · ')}</small><time>{new Date(g.expiresAt).toLocaleString()}</time>{g.syncAuthorized===false&&<small>{L('本机无字段授权，请重新创建以启用同步','No local field consent; recreate to enable sync')}</small>}</div><button disabled={share.busy||g.revoked} onClick={()=>action(share.revoke(g.id))}>{g.revoked?L('已撤销','Revoked'):L('撤销','Revoke')}</button></article>)}</div>{share.lastSync&&<small>{L('最后同步：','Last sync: ')}{new Date(share.lastSync).toLocaleString()}</small>}<details><summary>{L('API 用法','API usage')}</summary><code>GET {baseUrl.replace(/\/$/,'')}/api/stats</code><p>Authorization: Bearer &lt;{L('只读密钥','read key')}&gt;</p></details></>}{(share.error||message)&&<p role="status">{share.error||message}</p>}
 </section>;
}
