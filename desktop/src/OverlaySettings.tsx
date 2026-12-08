import MenuScaleSettings from './MenuScaleSettings';
import ThemeSelect from './ThemeSelect';
import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {useTranslation} from 'react-i18next';
import {native} from './api';
import {overlayDefaults,overlayKind,parseOverlayPreferences,type OverlayPreferences,type OverlayKind} from './overlayModel';
type OverlayPositions=Partial<Record<OverlayKind,[number,number]>>;
type OverlaySettingsState=OverlayPreferences&{positions?:OverlayPositions};
const ALL_KINDS:OverlayKind[]=['relic-rewards','relic-recommendations','trade-whisper','trade-finished','riven-chat','riven-reroll','game-notification'];
function parsePositions(raw:unknown):OverlayPositions{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return {};
 const next:OverlayPositions={};
 for(const [key,value] of Object.entries(raw as Record<string,unknown>)){
  const kind=overlayKind(key);
  if(!kind||!Array.isArray(value)||value.length!==2)continue;
  const [x,y]=value;
  if(typeof x==='number'&&Number.isInteger(x)&&x>=-32768&&x<=32768&&typeof y==='number'&&Number.isInteger(y)&&y>=-32768&&y<=32768)next[kind]=[x,y];
 }
 return next;
}
function parseState(raw:unknown):OverlaySettingsState{
 const base=parseOverlayPreferences(raw);
 const positions=raw&&typeof raw==='object'&&!Array.isArray(raw)?parsePositions((raw as Record<string,unknown>).positions):{};
 return {...base,positions};
}
export default function OverlaySettings(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a;
 const [preferences,setPreferences]=useState<OverlaySettingsState>(()=>({...overlayDefaults,positions:{}})),[loaded,setLoaded]=useState(!native),[busy,setBusy]=useState(false),[error,setError]=useState(''),[statusError,setStatusError]=useState('');
 useEffect(()=>{let live=true;if(native)void invoke<OverlaySettingsState>('overlay_preferences').then(v=>{if(live){setPreferences(parseState(v));setLoaded(true);}}).catch(e=>{if(live)setError(String(e));});return()=>{live=false;};},[]);
 async function save(next:OverlaySettingsState){setBusy(true);setError('');try{setPreferences(parseState(await invoke<OverlaySettingsState>('overlay_set_preferences',{preferences:next})));}catch(e){setError(String(e));}finally{setBusy(false);}}
 useEffect(()=>{if(!native)return;let live=true;const poll=()=>void invoke<Record<string,string>>('overlay_status').then(errors=>{if(!live)return;const entries=Object.entries(errors??{});setStatusError(entries.length?entries.map(([kind,message])=>kind+': '+message).join(' · '):'');}).catch(()=>{});poll();const timer=setInterval(poll,1500);return()=>{live=false;clearInterval(timer);};},[]);
 const row=(key:keyof Omit<OverlayPreferences,'scale'|'relicTimeoutSeconds'>,zh:string,eng:string)=><label className="settingRow"><span>{L(zh,eng)}</span><input type="checkbox" role="switch" checked={preferences[key]} disabled={!native||!loaded||busy} onChange={e=>void save({...preferences,[key]:e.target.checked})}/></label>;
 const customCount=Object.keys(preferences.positions??{}).length;
 return <>
  <section className="settingGroup" data-setting-section="overlay-master"><h2>{L('覆盖层总控','Overlay controls')}</h2>
   {row('enabled','启用游戏覆盖层','Enable game overlays')}
   {row('gameNotifications','游戏内通知','In-game notifications')}
   {row('clickThrough','鼠标穿透','Pass mouse input through')}
  </section>
  <section className="settingGroup" data-setting-section="overlay-relic"><h2>{L('遗物','Relics')}</h2>
   {row('relicRewards','启用遗物奖励覆盖层','Enable relic rewards overlay')}
   {row('relicRecommendations','启用遗物推荐覆盖层','Enable relic recommendations overlay')}
   <div className="settingRow"><span>{L('遗物覆盖层自动隐藏','Relic overlay auto-hide')}</span><ThemeSelect label={L('遗物覆盖层自动隐藏','Relic overlay auto-hide')} value={String(preferences.relicTimeoutSeconds)} disabled={!native||!loaded||busy} options={Array.from({length:60},(_,i)=>i+1).map(n=>[String(n),`${n} ${L('秒','s')}`] as const)} onChange={v=>void save({...preferences,relicTimeoutSeconds:Number(v)})}/></div>
   {row('showBalances','在遗物覆盖层中显示账户杜卡德与白金','Show account ducats and platinum on relic overlay')}
   {row('copyRewards','打开遗物后复制奖励数据到剪贴板','Copy relic reward data to clipboard when a relic is opened')}
  </section>
  <section className="settingGroup" data-setting-section="overlay-trade-riven"><h2>{L('交易、紫卡与缩放','Trading, rivens & scale')}</h2>
   {row('tradeWhisper','启用 WM 交易私聊悬浮窗（翻译 + 一键复制搜索名）','Enable WFM trade whisper overlay (translate & copy item)')}
   {row('tradeFinished','启用交易完成检测与覆盖层','Enable trade finished detection/overlay')}
   {row('rivenChat','启用聊天紫卡覆盖层','Enable chat Riven overlay')}
   {row('rivenReroll','启用洗练对比覆盖层','Enable reroll comparison overlay')}
   <div className="settingRow"><span>{L('覆盖层缩放','Overlay scale')}</span><ThemeSelect label={L('覆盖层缩放','Overlay scale')} value={String(preferences.scale)} disabled={!native||!loaded||busy} options={Array.from({length:9},(_,i)=>70+i*10).map(n=>[String(n),`${n}%`] as const)} onChange={v=>void save({...preferences,scale:Number(v)})}/></div>
  </section>
  <div data-setting-section="overlay-menu-scale"><MenuScaleSettings/></div>
  <details className="settingsMaintenance"><summary>{L('位置重置与预览','Positions & previews')}</summary><section className="settingGroup">
   <div className="settingRow"><span>{L('自定义覆盖层位置','Custom overlay positions')}{customCount>0?` (${customCount})`:''}</span><button type="button" disabled={!native||!loaded||busy||customCount===0} onClick={()=>void save({...preferences,positions:{}})}>{L('重置覆盖层位置','Reset overlay positions')}</button></div>
   <div className="settingsActions">{ALL_KINDS.map((kind,index)=><button key={kind} disabled={!native||busy} onClick={()=>void invoke('overlay_preview',{kind}).catch(e=>setError(String(e)))}>{L(['奖励预览','推荐预览','私聊预览','成交预览','紫卡预览','洗练预览','通知预览'][index],['Rewards preview','Recommendation preview','Whisper preview','Trade preview','Riven preview','Reroll preview','Notification preview'][index])}</button>)}</div>
  </section></details>
  {error&&<p role="alert">{error}</p>}
  {statusError&&statusError!==error&&<p role="alert">{statusError}</p>}
 </>;
}
