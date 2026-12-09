import {useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import ThemeSelect from './ThemeSelect';
import {invoke} from '@tauri-apps/api/core';
import {native} from './api';
import {useAppPreferences} from './useAppPreferences';
import {useMarketSession,sessionChanged} from './MarketAccount';
import {
 AUTO_TRADE_DELAY_OPTIONS,
 clampAutoTradeDelaySeconds,
 marketPreferenceEvent,
 marketPreferenceKey,
 parseMarketPreferences,
 type MarketPreferences,
} from './marketPreferencesModel';
import {
 REPRICE_MAX_DROP_OPTIONS,
 REPRICE_OFFSET_QUICK_VALUES,
 REPRICE_PRESETS,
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
 const read=()=>{try{return parseMarketPreferences(localStorage.getItem(marketPreferenceKey));}catch{return parseMarketPreferences(null);}};
 const [preferences,setPreferences]=useState(read),[error,setError]=useState('');
 useEffect(()=>{const reload=()=>setPreferences(read()),storage=(e:StorageEvent)=>{if(e.key===marketPreferenceKey||e.key===null)reload();};window.addEventListener(marketPreferenceEvent,reload);window.addEventListener('storage',storage);return()=>{window.removeEventListener(marketPreferenceEvent,reload);window.removeEventListener('storage',storage);};},[]);
 function update(patch:Partial<MarketPreferences>){try{const cur=read();const next={...cur,...patch,reprice:patch.reprice?{...cur.reprice,...patch.reprice}:cur.reprice};localStorage.setItem(marketPreferenceKey,JSON.stringify(next));setPreferences(next);setError('');window.dispatchEvent(new Event(marketPreferenceEvent));}catch{setError('市场偏好保存失败');}}
 return {preferences,update,error};
}

export default function MarketPreferences(){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(zh:string,eng:string)=>en?eng:zh;
 const {preferences:p,update,error}=useMarketPreferences(),[app,setApp,appError,ready]=useAppPreferences(),session=useMarketSession(),[busy,setBusy]=useState(false),[actionError,setActionError]=useState('');
 const logout=async()=>{setBusy(true);setActionError('');try{await invoke('market_logout');sessionChanged();}catch(e){setActionError(String(e));}finally{setBusy(false);}};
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

 return (
  <section className="settingGroup marketPreferences">
   <div className="settingsSectionHeader">
    <h2>Warframe.market</h2>
    {session.connected&&<button className="settingsLogout" disabled={!native||busy} onClick={()=>void logout()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4H4v16h5M10 12h10m-4-4 4 4-4 4"/></svg>{L('退出登录','Log out')}</button>}
   </div>
   <label className="settingRow"><span>{L('市场“缺少物品”检查计入 MOD 等级',"Take mod rank into account for the WFM 'missing items' check")}</span><input type="checkbox" role="switch" disabled={!ready} checked={app.takeRankIntoAccount} onChange={e=>void setApp({...app,takeRankIntoAccount:e.target.checked}).catch(()=>{})}/></label>
   <label className="settingRow"><span>{L('批量更新默认报价来源','Default bulk quote source')}</span><ThemeSelect label={L('批量改价来源','Bulk quote source')} value={p.bulkOrderPriceSource} onChange={value=>update({bulkOrderPriceSource:value==='aleca-public'?'aleca-public':value==='local-cache'?'local-cache':'live'})} options={[['live',L('warframe.market（实时盘口，支持均价与防欺骗）','warframe.market (live book, avg & anti-spoof)')],['aleca-public',L('AlecaFrame（极速缓存）','AlecaFrame (fast cache)')],...(p.bulkOrderPriceSource==='local-cache'?[['local-cache',L('本地缓存','Local cache')]]:[])]}/></label>
   <p className="settingsHint">{L('启动自动调价始终使用 warframe.market 实时盘口以过滤压价特殊单；手动批量改价可在弹窗内随时切换来源与策略。','Startup auto-repricing always inspects live warframe.market order books to filter spoof orders; manual bulk repricing lets you switch source and strategy per run.')}</p>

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
    <p className="settingsHint">{L('开启后，每次启动软件并验证 WM 登录状态后，自动拉取当前挂单的实时盘口，按下方策略与防欺骗规则同步调整价格。','When enabled, TennoLedger checks live WFM books once per startup after verifying your WFM session and adjusts eligible orders using the strategy below.')}</p>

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
   <label className="settingRow"><span>{L('成交后后台自动结算 WM 挂单','Auto-settle WFM orders in background after trades')}</span><input type="checkbox" role="switch" checked={p.autoCompleteTrades} onChange={e=>update({autoCompleteTrades:e.target.checked})}/></label>
   <p className="settingsHint">{L('不依赖游戏覆盖层；道场成交且唯一匹配挂单时，在倒计时结束后自动扣减或关闭对应 WM 订单。','Works even when the game overlay is closed or disabled; exact single-order matches automatically close after the countdown.')}</p>
   <label className="settingRow"><span>{L('购买成交后在悬浮窗自动提交 WM 好评','Auto-submit positive WFM review on purchases in overlay')}</span><input type="checkbox" role="switch" checked={p.autoPositiveReviewOnPurchase} onChange={e=>update({autoPositiveReviewOnPurchase:e.target.checked})}/></label>
   <p className="settingsHint">{L('仅对买入交易生效（卖出不自动好评）；悬浮窗显示倒计时，手动点击取消即放弃好评。','Purchases only (never on sales). The overlay shows a countdown with one-click cancellation before submitting.')}</p>
   <label className="settingRow"><span>{L('自动结算与好评倒计时','Auto-settle & review countdown')}</span><ThemeSelect label={L('自动结算与好评倒计时','Auto-settle and review countdown')} value={String(p.autoTradeDelaySeconds)} onChange={value=>update({autoTradeDelaySeconds:clampAutoTradeDelaySeconds(value)})} options={delayOptions}/></label>
   <p className="settingsHint">{L('同时控制自动结算 WM 订单与买入自动好评的等待时长，方便在需要时手动取消。','Controls the wait time before auto-settling WFM orders and auto-submitting purchase reviews.')}</p>
   <label className="settingRow"><span>{L('重启后记住市场 Auto 状态',"Remember WFM 'Auto' status when TennoLedger is restarted")}</span><input type="checkbox" role="switch" checked={p.autoKeepEnabled} onChange={e=>update({autoKeepEnabled:e.target.checked})}/></label>
   <label className="settingRow"><span>{L('切换 Auto 模式时不再询问是否记住',`Don't show "remember Auto status" window when changing 'Auto' mode`)}</span><input type="checkbox" role="switch" checked={p.skipWarningAutoKeep} onChange={e=>update({skipWarningAutoKeep:e.target.checked})}/></label>
   {(error||appError||actionError)&&<p role="alert">{error||appError||actionError}</p>}
  </section>
 );
}
