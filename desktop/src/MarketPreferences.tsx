import {useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import ThemeSelect from './ThemeSelect';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {native} from './api';
import {localizeBackendError} from './backendErrorModel';
import {useAppPreferences} from './useAppPreferences';
import {useMarketSession,sessionChanged} from './MarketAccount';
import {
 AUTO_TRADE_DELAY_OPTIONS,
 clampAutoTradeDelaySeconds,
 marketPreferenceEvent,
 marketPreferenceKey,
 parseMarketPreferences,
 type AutoOfflineStatus,
 type MarketPreferences,
} from './marketPreferencesModel';
import {
 REPRICE_INTERVAL_OPTIONS,
 REPRICE_MAX_DROP_OPTIONS,
 REPRICE_OFFSET_QUICK_VALUES,
 REPRICE_PRESETS,
 clampRepriceIntervalMinutes,
 clampRepriceMaxDropPercent,
 clampRepriceMinFloor,
 clampRepriceOffset,
 formatRepriceStrategySummary,
 matchingRepricePreset,
 type MarketRepriceStrategy,
 type RepriceReference,
 type RepriceSideScope,
} from './marketPricingStrategyModel';
import './marketBulk.css';

export function useMarketPreferences(){
 const {i18n}=useTranslation();
 const read=()=>{try{return parseMarketPreferences(localStorage.getItem(marketPreferenceKey));}catch{return parseMarketPreferences(null);}};
 const [preferences,setPreferences]=useState(read),[error,setError]=useState('');
 useEffect(()=>{const reload=()=>setPreferences(read()),storage=(e:StorageEvent)=>{if(e.key===marketPreferenceKey||e.key===null)reload();};window.addEventListener(marketPreferenceEvent,reload);window.addEventListener('storage',storage);return()=>{window.removeEventListener(marketPreferenceEvent,reload);window.removeEventListener('storage',storage);};},[]);
 function update(patch:Partial<MarketPreferences>){try{const cur=read();const next={...cur,...patch,reprice:patch.reprice?{...cur.reprice,...patch.reprice}:cur.reprice};localStorage.setItem(marketPreferenceKey,JSON.stringify(next));setPreferences(next);setError('');window.dispatchEvent(new Event(marketPreferenceEvent));}catch{setError(i18n?.language?.startsWith('en')?'Failed to save market preferences':'市场偏好保存失败');}}
 return {preferences,update,error};
}

type PriceFeedStatusDto={
 mode:string;
 customUrl:string;
 contributeEnabled:boolean;
 hasAuthKey:boolean;
 hasPinnedTlsCa?:boolean;
 pqcEnabled?:boolean;
 pqcKeyId?:string|null;
 activeSource:string;
 lastSyncedAt:string|null;
 lastRevision:number;
 syncedItemCount:number;
 lastError:string|null;
};

type PriceFeedProbeDto={
 ok:boolean;
 latencyMs:number;
 service:string;
 revision:number;
 itemCount:number;
 freshCount:number;
 readAuthRequired:boolean;
 contributeAuthRequired:boolean;
 canContribute:boolean;
 pollerEnabled:boolean;
 pqcEnabled?:boolean;
 pqcKeyId?:string|null;
};

type GeneratedFeedKeyDto={
 generatedKey:string;
 savedToVault:boolean;
 status:PriceFeedStatusDto;
};

function generateBrowserCsprngFeedKey():string{
 const bytes=new Uint8Array(32);
 globalThis.crypto.getRandomValues(bytes);
 let bin='';
 for(let i=0;i<bytes.length;i+=1)bin+=String.fromCharCode(bytes[i]);
 const b64url=btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 return `tlk_${b64url}`;
}

function buildMarketEdgeDockerCmd(key:string):string{
 return [
  'docker run -d \\',
  '  --name tennoledger-market-edge \\',
  '  --restart unless-stopped \\',
  '  --read-only --cap-drop ALL --security-opt no-new-privileges:true \\',
  '  --tmpfs /tmp --memory 128m \\',
  '  -p 127.0.0.1:8791:8791 \\',
  '  -e ENABLE_WFM_POLLER=true -e WFM_POLL_INTERVAL_MS=600 \\',
  `  -e MARKET_CONTRIBUTE_TOKEN=${key} \\`,
  '  -v market_edge_data:/data \\',
  '  ghcr.io/seventhre/tennoledger-market-edge:latest',
 ].join('\n');
}

export default function MarketPreferences(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const {preferences:p,update,error}=useMarketPreferences(),[app,setApp,appError,ready]=useAppPreferences(),session=useMarketSession(),[busy,setBusy]=useState(false),[actionError,setActionError]=useState('');
 const [feedStatus,setFeedStatus]=useState<PriceFeedStatusDto|null>(null);
 const [feedMode,setFeedMode]=useState<'official'|'custom'>('official');
 const [customUrlDraft,setCustomUrlDraft]=useState('');
 const [authKeyDraft,setAuthKeyDraft]=useState('');
 const [generatedKey,setGeneratedKey]=useState('');
 const [contributeDraft,setContributeDraft]=useState(false);
 const [feedBusy,setFeedBusy]=useState(false);
 const [feedMessage,setFeedMessage]=useState('');
 const [feedError,setFeedError]=useState('');

 useEffect(()=>{
  if(!native)return;
  let active=true;
  const loadStatus=()=>invoke<PriceFeedStatusDto>('market_price_feed_status')
   .then(st=>{
    if(!active)return;
    setFeedStatus(st);
   })
   .catch(()=>{});
  void invoke<PriceFeedStatusDto>('market_price_feed_status')
   .then(st=>{
    if(!active)return;
    setFeedStatus(st);
    setFeedMode(st.mode==='custom'?'custom':'official');
    setCustomUrlDraft(st.customUrl||'');
    setContributeDraft(st.contributeEnabled===true);
   })
   .catch(()=>{});
  const unlisten=listen('market-prices-updated',()=>{void loadStatus();});
  return()=>{
   active=false;
   void unlisten.then(fn=>fn()).catch(()=>{});
  };
 },[]);

 const formatErr=(e:unknown)=>localizeBackendError(e,en?'en':'zh');

 const handleModeSelect=async(nextMode:'official'|'custom')=>{
  const prevMode=feedMode;
  setFeedMode(nextMode);
  setFeedError('');
  setFeedMessage('');
  if(nextMode==='official'&&native){
   setFeedBusy(true);
   try{
    const st=await invoke<PriceFeedStatusDto>('market_price_feed_configure',{
     mode:'official',
     customUrl:customUrlDraft.trim(),
     contributeEnabled:contributeDraft,
    });
    setFeedStatus(st);
   }catch(e){
    setFeedMode(prevMode);
    setFeedError(formatErr(e));
   }finally{
    setFeedBusy(false);
   }
  }
 };

 const saveCustomFeed=async()=>{
  if(!native)return;
  setFeedBusy(true);
  setFeedError('');
  setFeedMessage('');
  try{
   const raw=customUrlDraft.trim();
   if(raw.startsWith('tlpair1_')){
    const st=await invoke<PriceFeedStatusDto>('market_price_feed_apply_pairing',{
     pairingCode:raw,
     contributeEnabled:contributeDraft,
    });
    setFeedStatus(st);
    setFeedMode('custom');
    setCustomUrlDraft(st.customUrl||'');
    setAuthKeyDraft('');
    setGeneratedKey('');
    setFeedMessage(L('配对码已应用（地址、密钥与专属 CA 已绑定）','Pairing applied (URL, key & dedicated CA pinned)'));
    return;
   }
   if(authKeyDraft.trim()){
    await invoke<PriceFeedStatusDto>('market_price_feed_save_key',{
     url:raw,
     authKey:authKeyDraft.trim(),
    });
    setAuthKeyDraft('');
    setGeneratedKey('');
   }
   const st=await invoke<PriceFeedStatusDto>('market_price_feed_configure',{
    mode:feedMode,
    customUrl:raw,
    contributeEnabled:contributeDraft,
   });
   setFeedStatus(st);
   setCustomUrlDraft(st.customUrl||raw);
   setFeedMessage(L('已保存','Saved'));
  }catch(e){
   setFeedError(formatErr(e));
  }finally{
   setFeedBusy(false);
  }
 };

 const clearFeedKey=async()=>{
  if(!native)return;
  setFeedBusy(true);
  setFeedError('');
  setFeedMessage('');
  try{
   const draft=customUrlDraft.trim();
   const clearUrl=(draft&&!draft.startsWith('tlpair1_')?draft:(feedStatus?.customUrl||'').trim())||null;
   const st=await invoke<PriceFeedStatusDto>('market_price_feed_clear_key',{
    url:clearUrl,
   });
   setFeedStatus(st);
   setAuthKeyDraft('');
   setGeneratedKey('');
   setFeedMessage(L('密钥与服务器指纹已清除','Key and server pin cleared'));
  }catch(e){
   setFeedError(formatErr(e));
  }finally{
   setFeedBusy(false);
  }
 };

 const generateOneClickKey=async()=>{
  setFeedBusy(true);
  setFeedError('');
  setFeedMessage('');
  try{
   if(native){
    const res=await invoke<GeneratedFeedKeyDto>('market_price_feed_generate_key',{
     url:customUrlDraft.trim()||null,
    });
    setGeneratedKey(res.generatedKey);
    setFeedStatus(res.status);
    if(res.savedToVault){
     setAuthKeyDraft('');
     setFeedMessage(L('已生成并加密保存','Generated & saved'));
    }else{
     setAuthKeyDraft(res.generatedKey);
     setFeedMessage(L('已生成 256 位随机密钥','256-bit key generated'));
    }
   }else{
    const fresh=generateBrowserCsprngFeedKey();
    setGeneratedKey(fresh);
    setAuthKeyDraft(fresh);
    setFeedMessage(L('已生成 256 位随机密钥','256-bit key generated'));
   }
  }catch(e){
   setFeedError(formatErr(e));
  }finally{
   setFeedBusy(false);
  }
 };

 const copyToClipboard=async(text:string,doneZh:string,doneEn:string)=>{
  try{
   await navigator.clipboard.writeText(text);
   setFeedMessage(L(doneZh,doneEn));
  }catch{
   setFeedError(L('剪贴板写入失败','Clipboard copy failed'));
  }
 };

 const probeCustomFeed=async()=>{
  if(!native)return;
  setFeedBusy(true);
  setFeedError('');
  setFeedMessage('');
  try{
   let targetUrl=customUrlDraft.trim();
   let inlineKey:string|null=authKeyDraft.trim()||null;
   if(targetUrl.startsWith('tlpair1_')){
    const st=await invoke<PriceFeedStatusDto>('market_price_feed_apply_pairing',{
     pairingCode:targetUrl,
     contributeEnabled:contributeDraft,
    });
    setFeedStatus(st);
    setFeedMode('custom');
    targetUrl=st.customUrl;
    setCustomUrlDraft(st.customUrl);
    setAuthKeyDraft('');
    setGeneratedKey('');
    inlineKey=null;
   }
   const res=await invoke<PriceFeedProbeDto>('market_price_feed_test',{
    url:targetUrl,
    authKey:inlineKey,
   });
   const writeTag=res.canContribute
    ?L('刷新提示已授权','Refresh hints OK')
    :L('只读同步','Read-only');
   const pqcTag=res.pqcEnabled?' · PQC':'';
   setFeedMessage(
    en
     ?`${res.latencyMs} ms · ${res.itemCount.toLocaleString()} items · ${writeTag}${pqcTag}`
     :`${res.latencyMs} ms · ${res.itemCount.toLocaleString()} 项 · ${writeTag}${pqcTag}`,
   );
  }catch(e){
   setFeedError(formatErr(e));
  }finally{
   setFeedBusy(false);
  }
 };

 const syncFeedNow=async()=>{
  if(!native)return;
  setFeedBusy(true);
  setFeedError('');
  setFeedMessage('');
  try{
   const st=await invoke<PriceFeedStatusDto>('market_price_feed_sync_now',{
    platform:session.platform??'pc',
   });
   setFeedStatus(st);
   setFeedMessage(
    en
     ?`Synced · ${st.syncedItemCount.toLocaleString()} items`
     :`已同步 · ${st.syncedItemCount.toLocaleString()} 项`,
   );
  }catch(e){
   setFeedError(formatErr(e));
  }finally{
   setFeedBusy(false);
  }
 };

 const feedBadgeText=(()=>{
  const src=feedStatus?.activeSource??'seed';
  const srcLabel=src.startsWith('custom')
   ?L('自建服','Custom')
   :src.startsWith('official')
    ?L('官方快照','Official')
    :L('本地种子','Seed');
  const count=feedStatus?.syncedItemCount??0;
  return count>0
   ?(en?`${srcLabel} · ${count.toLocaleString()} items`:`${srcLabel} · ${count.toLocaleString()} 项`)
   :srcLabel;
 })();
 const logout=async()=>{setBusy(true);setActionError('');try{await invoke('market_logout');sessionChanged();}catch(e){setActionError(formatErr(e));}finally{setBusy(false);}};
 const updateReprice=(patch:Partial<MarketRepriceStrategy>)=>update({reprice:{...p.reprice,...patch}});
 const delayOptions=AUTO_TRADE_DELAY_OPTIONS.map(sec=>[
  String(sec),
  sec===3?L(`${sec} 秒（推荐）`,`${sec}s (recommended)`):L(`${sec} 秒`,`${sec}s`),
 ] as [string,string]);
 const activePreset=matchingRepricePreset(p.reprice);
 const referenceOptions:[RepriceReference,string][]=[
  ['lowest-credible',L('合理最低价（避开钓鱼单）','Credible lowest (anti-bait)')],
  ['second-credible',L('合理次低价（更稳健）','Second credible (conservative)')],
  ['top5-average',L('前 5 有效均价','Top-5 credible average')],
  ['top5-median',L('前 5 有效中位价','Top-5 credible median')],
 ];
 const sideOptions:[RepriceSideScope,string][]=[
  ['sell',L('仅卖单（推荐）','Sell orders only (recommended)')],
  ['all',L('卖单 + 买单','Both sell & buy orders')],
  ['buy',L('仅买单','Buy orders only')],
 ];
 const maxDropOptions=REPRICE_MAX_DROP_OPTIONS.map(pct=>[
  String(pct),
  pct===0
   ?L('不限制','No limit')
   :pct===25
    ?L(`${pct}%（推荐）`,`${pct}% (recommended)`)
    :`${pct}%`,
 ] as [string,string]);
 const intervalOptions=REPRICE_INTERVAL_OPTIONS.map(mins=>[
  String(mins),
  mins===0
   ?L('关闭（仅手动或启动时）','Off (manual or startup only)')
   :mins===60
    ?L('每 60 分钟','Every 60 minutes')
    :mins===120
     ?L('每 2 小时','Every 2 hours')
     :L(`每 ${mins} 分钟`,`Every ${mins} minutes`),
 ] as [string,string]);

 return (
  <section className="settingGroup marketPreferences">
   <div className="settingsSectionHeader">
    <h2>Warframe.market</h2>
    {session.connected&&<button className="settingsLogout" disabled={!native||busy} onClick={()=>void logout()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4H4v16h5M10 12h10m-4-4 4 4-4 4"/></svg>{L('退出登录','Log out')}</button>}
   </div>
   <label className="settingRow"><span>{L('市场“缺少物品”检查计入 MOD 等级',"Take mod rank into account for the WFM 'missing items' check")}</span><input type="checkbox" role="switch" disabled={!ready} checked={app.takeRankIntoAccount} onChange={e=>void setApp({...app,takeRankIntoAccount:e.target.checked}).catch(()=>{})}/></label>
   <label className="settingRow"><span>{L('批量更新默认报价来源','Default bulk quote source')}</span><ThemeSelect label={L('批量改价来源','Bulk quote source')} value={p.bulkOrderPriceSource} onChange={value=>update({bulkOrderPriceSource:value==='snapshot-hybrid'?'snapshot-hybrid':value==='aleca-public'?'aleca-public':value==='local-cache'?'local-cache':'live'})} options={[['snapshot-hybrid',L('智能混合（快照秒筛 + WFM /top 精查）','Hybrid fast (snapshot + WFM /top verify)')],['live',L('warframe.market（全量实时盘口）','warframe.market (full live book)')],['aleca-public',L('AlecaFrame（极速缓存）','AlecaFrame (fast cache)')],...(p.bulkOrderPriceSource==='local-cache'?[['local-cache',L('本地缓存','Local cache')]]:[])]}/></label>
   <p className="settingsHint">{L('智能混合模式会先用最新快照跳过价格已最优的挂单，仅对需要调价或高阶等级物品直连 WFM /top 实时复核。','Hybrid mode skips orders already at optimal snapshot prices and verifies actual price changes via live WFM /top order books.')}</p>

   <div className="marketRepriceCard marketPriceFeedCard">
    <div className="marketRepriceCardHeader">
     <div className="marketRepriceCardTitle">
      <img src="/reference/ui/wfMarketIcon.png" alt=""/>
      <strong>{L('行情同步源与自建服务器','Price feed & self-hosted server')}</strong>
     </div>
     <div className="marketPriceFeedHeaderRight">
      {feedStatus?.pqcEnabled&&(
       <em className="marketPriceFeedKeyTag is-pqc" title={feedStatus.pqcKeyId??undefined}>
        PQC · ML-KEM-768
       </em>
      )}
      <span className="marketRepriceBadge">{feedBadgeText}</span>
      <button
       type="button"
       className="marketRepriceMiniBtn"
       disabled={!native||feedBusy}
       onClick={()=>void syncFeedNow()}
      >
       {L('立即同步','Sync now')}
      </button>
     </div>
    </div>

    <label className="settingRow">
     <span>{L('基准行情来源','Baseline price feed')}</span>
     <ThemeSelect
      label={L('基准行情来源','Baseline price feed')}
      value={feedMode}
      onChange={value=>void handleModeSelect(value==='custom'?'custom':'official')}
      options={[
       ['official',L('官方静态镜像（默认）','Official static mirrors (default)')],
       ['custom',L('自建 Market Edge 服务器','Self-hosted Market Edge server')],
      ]}
     />
    </label>

    {feedMode==='custom'&&(
     <div className="marketPriceFeedCustomFields">
      <label className="settingRow marketPriceFeedInputRow">
       <span>
        {L('服务器地址 / 配对码','Server URL / Pairing code')}
        {feedStatus?.hasPinnedTlsCa&&(
         <em className="marketPriceFeedKeyTag">{L('专属 CA 已钉扎','Pinned CA')}</em>
        )}
       </span>
       <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        className="marketPriceFeedTextInput"
        placeholder="https://market.example.com / tlpair1_..."
        aria-label={L('服务器地址或配对码','Server URL or pairing code')}
        value={customUrlDraft}
        onChange={e=>setCustomUrlDraft(e.target.value)}
       />
      </label>

      <div className="settingRow marketPriceFeedInputRow">
       <span>
        {L('访问 / 上报密钥','Access / contribute key')}
        {feedStatus?.hasAuthKey&&(
         <em className="marketPriceFeedKeyTag">{L('已加密保存','Saved')}</em>
        )}
       </span>
       <div className="marketPriceFeedKeyControls">
        <input
         type="password"
         className="marketPriceFeedTextInput"
         placeholder={feedStatus?.hasAuthKey?L('留空保持当前密钥','Leave blank to keep saved key'):L('留空或一键生成密钥','Optional or generate key')}
         aria-label={L('访问或上报密钥','Access or contribute key')}
         value={authKeyDraft}
         onChange={e=>setAuthKeyDraft(e.target.value)}
        />
        <button
         type="button"
         className="marketRepriceMiniBtn"
         disabled={feedBusy}
         onClick={()=>void generateOneClickKey()}
        >
         {L('一键生成','Generate')}
        </button>
        {(feedStatus?.hasAuthKey||feedStatus?.pqcEnabled||feedStatus?.hasPinnedTlsCa)&&(
         <button
          type="button"
          className="marketRepriceMiniBtn"
          disabled={!native||feedBusy}
          onClick={()=>void clearFeedKey()}
         >
          {feedStatus?.hasAuthKey?L('清除','Clear'):L('重置指纹','Reset pin')}
         </button>
        )}
       </div>
      </div>

      {generatedKey&&(
       <div className="marketPriceFeedGeneratedBar">
        <code className="marketPriceFeedKeyPreview">
         {`${generatedKey.slice(0,8)}••••${generatedKey.slice(-6)}`}
        </code>
        <div className="marketPriceFeedGeneratedBtns">
         <button
          type="button"
          className="marketRepriceMiniBtn"
          onClick={()=>void copyToClipboard(generatedKey,'密钥已复制','Key copied')}
         >
          {L('复制密钥','Copy key')}
         </button>
         <button
          type="button"
          className="marketRepriceMiniBtn"
          onClick={()=>void copyToClipboard(buildMarketEdgeDockerCmd(generatedKey),'Docker 命令已复制','Docker command copied')}
         >
          {L('复制 Docker 命令','Copy Docker cmd')}
         </button>
        </div>
       </div>
      )}

      <label className="settingRow">
       <span>{L('延迟发送公共物品刷新提示至自建服','Send delayed public slug refresh hints')}</span>
       <input
        type="checkbox"
        role="switch"
        checked={contributeDraft}
        onChange={e=>setContributeDraft(e.target.checked)}
       />
      </label>

      <div className="marketPriceFeedActions">
       <button
        type="button"
        className="marketRepriceChip"
        disabled={!native||feedBusy||!customUrlDraft.trim()}
        onClick={()=>void probeCustomFeed()}
       >
        {L('测试连接','Test connection')}
       </button>
       <button
        type="button"
        className="marketRepriceChip is-active"
        disabled={!native||feedBusy||!customUrlDraft.trim()}
        onClick={()=>void saveCustomFeed()}
       >
        {L('保存配置','Save config')}
       </button>
      </div>
     </div>
    )}

    {feedMessage&&<p className="marketPriceFeedStatusMsg">{feedMessage}</p>}
    {feedError&&<p className="marketPriceFeedErrorMsg" role="alert">{feedError}</p>}
   </div>

   <div className="marketRepriceCard">
    <div className="marketRepriceCardHeader">
     <div className="marketRepriceCardTitle">
      <img src="/reference/ui/platinum.png" alt=""/>
      <strong>{L('自动调价与批量改价策略','Auto-repricing & bulk pricing strategy')}</strong>
     </div>
     <span className="marketRepriceBadge">{formatRepriceStrategySummary(p.reprice,en)}</span>
    </div>

    <label className="settingRow">
     <span>{L('启动软件时自动调整 WM 挂单价格','Auto-adjust WFM order prices on app startup')}</span>
     <input type="checkbox" role="switch" checked={p.reprice.autoRepriceOnStartup} onChange={e=>updateReprice({autoRepriceOnStartup:e.target.checked})}/>
    </label>
    <p className="settingsHint">{L('开启后，每次启动软件并验证 WM 登录状态后，自动拉取当前挂单的实时盘口，按下方策略与防欺骗规则同步调整价格（已启用价格锁的订单会自动跳过）。','When enabled, TennoLedger checks live WFM books once per startup after verifying your WFM session and adjusts unlocked orders using the strategy below.')}</p>

    <label className="settingRow">
     <span>{L('挂机期间后台定时巡检调价','Periodic background auto-reprice')}</span>
     <ThemeSelect
      label={L('后台定时巡检调价','Periodic background auto-reprice')}
      value={String(p.reprice.autoRepriceIntervalMinutes??0)}
      onChange={value=>updateReprice({autoRepriceIntervalMinutes:clampRepriceIntervalMinutes(value,0)})}
      options={intervalOptions}
     />
    </label>

    <div className="marketRepricePresetRow" role="group" aria-label={L('快捷定价预设','Quick pricing presets')}>
     <span className="marketRepriceSubLabel">{L('快捷策略','Presets')}</span>
     <div className="marketRepricePresetChips">
      {REPRICE_PRESETS.map(preset=>(
       <button
        key={preset.id}
        type="button"
        className={'marketRepriceChip'+(activePreset===preset.id?' is-active':'')}
        aria-pressed={activePreset===preset.id}
        onClick={()=>updateReprice({reference:preset.reference,offsetPlatinum:preset.offsetPlatinum})}
       >
        {en?preset.labelEn:preset.labelZh}
       </button>
      ))}
     </div>
    </div>

    <label className="settingRow">
     <span>{L('定价参考基准','Pricing reference')}</span>
     <ThemeSelect
      label={L('定价参考基准','Pricing reference')}
      value={p.reprice.reference}
      onChange={value=>updateReprice({reference:value as RepriceReference})}
      options={referenceOptions}
     />
    </label>

    <div className="settingRow marketRepriceOffsetRow">
     <span>{L('价格偏移量（相对基准）','Price offset (vs. reference)')}</span>
     <div className="marketRepriceOffsetControls">
      <div className="marketRepriceQuickOffsets">
       {REPRICE_OFFSET_QUICK_VALUES.map(val=>(
        <button
         key={val}
         type="button"
         className={'marketRepriceMiniBtn'+(p.reprice.offsetPlatinum===val?' is-active':'')}
         aria-pressed={p.reprice.offsetPlatinum===val}
         onClick={()=>updateReprice({offsetPlatinum:val})}
        >
         {val===0?(en?'0p':'持平'):`${val>0?'+':''}${val}${en?'p':'P'}`}
        </button>
       ))}
      </div>
      <div className="marketRepriceNumField">
       <input
        type="number"
        min={-50}
        max={50}
        step={1}
        aria-label={L('自定义白金偏移','Custom platinum offset')}
        value={p.reprice.offsetPlatinum}
        onChange={e=>updateReprice({offsetPlatinum:clampRepriceOffset(e.target.value,p.reprice.offsetPlatinum)})}
       />
       <span>P</span>
      </div>
     </div>
    </div>

    <label className="settingRow">
     <span>{L('调价作用范围','Order side scope')}</span>
     <ThemeSelect
      label={L('调价作用范围','Order side scope')}
      value={p.reprice.sideScope}
      onChange={value=>updateReprice({sideScope:value as RepriceSideScope})}
      options={sideOptions}
     />
    </label>

    {p.reprice.sideScope!=='sell'&&(
     <label className="settingRow">
      <span>{L('买单自动镜像偏移方向（卖单 -1P 时买单 +1P）','Mirror offset for buy orders (-1p sell → +1p buy)')}</span>
      <input type="checkbox" role="switch" checked={p.reprice.mirrorBuyOffset} onChange={e=>updateReprice({mirrorBuyOffset:e.target.checked})}/>
     </label>
    )}

    <label className="settingRow">
     <span>{L('防特殊单 / 压价钓鱼单欺骗保护','Anti-spoof & bait-order protection')}</span>
     <input type="checkbox" role="switch" checked={p.reprice.antiSpoofProtection} onChange={e=>updateReprice({antiSpoofProtection:e.target.checked})}/>
    </label>
    <p className="settingsHint">{L('自动过滤负声誉、非游戏中、多号联合压价断层单、买卖盘倒挂单以及孤立异常挂单，并严格匹配等级/星数/光辉等特殊规格。','Filters negative-rep, offline, coordinated lowball/highball cliffs, inverted buy/sell books, and lone outliers while enforcing exact rank/subtype/star matching.')}</p>

    <label className="settingRow">
     <span>{L('单次最大变动幅度安全阀','Max single-run price swing guard')}</span>
     <ThemeSelect
      label={L('单次最大变动幅度安全阀','Max single-run price swing guard')}
      value={String(p.reprice.maxDropPercent)}
      onChange={value=>updateReprice({maxDropPercent:clampRepriceMaxDropPercent(value,p.reprice.maxDropPercent)})}
      options={maxDropOptions}
     />
    </label>
    <p className="settingsHint">{L('卖单降幅（或买单涨幅）超过该比例且价差 ≥ 3P 时自动跳过，防止被异常行情误调亏本。','Skips sell drops (or buy spikes) exceeding this percentage with at least a 3p delta to protect against sudden traps.')}</p>

    <div className="settingRow marketRepriceOffsetRow">
     <span>{L('最低保护底价（绝不低于）','Minimum platinum floor')}</span>
     <div className="marketRepriceNumField">
      <input
       type="number"
       min={1}
       max={10000}
       step={1}
       aria-label={L('最低保护底价','Minimum platinum floor')}
       value={p.reprice.minPlatinumFloor}
       onChange={e=>updateReprice({minPlatinumFloor:clampRepriceMinFloor(e.target.value,p.reprice.minPlatinumFloor)})}
      />
      <span>P</span>
     </div>
    </div>

    <label className="settingRow">
     <span>{L('跳过已隐藏的 WM 订单','Skip hidden WFM orders')}</span>
     <input type="checkbox" role="switch" checked={p.reprice.skipHiddenOrders} onChange={e=>updateReprice({skipHiddenOrders:e.target.checked})}/>
    </label>
   </div>

   <label className="settingRow"><span>{L('买入 / 卖出仅显示游戏中玩家','In-game traders only in Buy / Sell')}</span><input type="checkbox" role="switch" checked={p.marketInGameOnly} onChange={e=>update({marketInGameOnly:e.target.checked})}/></label>
   <p className="settingsHint">{L('关闭后同时显示在线与离线玩家','Turn off to also show Online and Offline traders')}</p>
   <label className="settingRow"><span>{L('交易挂牌包含全部语区卖家（不过滤非英语报价）','Include all language regions in trading quotes')}</span><input type="checkbox" role="switch" checked={p.marketAllLocales} onChange={e=>update({marketAllLocales:e.target.checked})}/></label>
   <label className="settingRow"><span>{L('启用跨平台存档共享市场池（Crossplay）','Enable WFM Crossplay shared order pool')}</span><input type="checkbox" role="switch" checked={p.crossplay} onChange={e=>update({crossplay:e.target.checked})}/></label>
   <label className="settingRow"><span>{L('成交后后台自动结算 WM 挂单','Auto-settle WFM orders in background after trades')}</span><input type="checkbox" role="switch" checked={p.autoCompleteTrades} onChange={e=>update({autoCompleteTrades:e.target.checked})}/></label>
   <p className="settingsHint">{L('不依赖游戏覆盖层；道场成交且唯一匹配挂单时，在倒计时结束后自动扣减或关闭对应 WM 订单。','Works even when the game overlay is closed or disabled; exact single-order matches automatically close after the countdown.')}</p>
   <label className="settingRow"><span>{L('购买成交后在悬浮窗自动提交 WM 好评','Auto-submit positive WFM review on purchases in overlay')}</span><input type="checkbox" role="switch" checked={p.autoPositiveReviewOnPurchase} onChange={e=>update({autoPositiveReviewOnPurchase:e.target.checked})}/></label>
   <p className="settingsHint">{L('仅对买入交易生效（卖出不自动好评）；悬浮窗显示倒计时，手动点击取消即放弃好评。','Purchases only (never on sales). The overlay shows a countdown with one-click cancellation before submitting.')}</p>
   <label className="settingRow"><span>{L('自动结算与好评倒计时','Auto-settle & review countdown')}</span><ThemeSelect label={L('自动结算与好评倒计时','Auto-settle and review countdown')} value={String(p.autoTradeDelaySeconds)} onChange={value=>update({autoTradeDelaySeconds:clampAutoTradeDelaySeconds(value)})} options={delayOptions}/></label>
   <p className="settingsHint">{L('同时控制自动结算 WM 订单与买入自动好评的等待时长，方便在需要时手动取消。','Controls the wait time before auto-settling WFM orders and auto-submitting purchase reviews.')}</p>
   <label className="settingRow"><span>{L('重启后记住市场 Auto 状态',"Remember WFM 'Auto' status when TennoLedger is restarted")}</span><input type="checkbox" role="switch" checked={p.autoKeepEnabled} onChange={e=>update({autoKeepEnabled:e.target.checked})}/></label>
   <label className="settingRow"><span>{L('游戏关闭时 Auto 状态','Auto status when Warframe is closed')}</span><ThemeSelect label={L('游戏关闭时 Auto 状态','Auto status when Warframe is closed')} value={p.autoOfflineStatus} onChange={value=>update({autoOfflineStatus:value as AutoOfflineStatus})} options={[['invisible',L('隐身（默认）','Invisible (default)')],['online',L('在线（接收网页私信）','Online (receive web DMs)')]]}/></label>
   <label className="settingRow"><span>{L('切换 Auto 模式时不再询问是否记住',`Don't show "remember Auto status" window when changing 'Auto' mode`)}</span><input type="checkbox" role="switch" checked={p.skipWarningAutoKeep} onChange={e=>update({skipWarningAutoKeep:e.target.checked})}/></label>
   {(error||appError||actionError)&&<p role="alert">{error||appError||actionError}</p>}
  </section>
 );
}
