import UpdateFailureNotice from './UpdateFailureNotice';
import {mirrorLabel,mirrorProbeSummary,networkCheckSummary,safeUpdateError,type NetworkCheckReport} from './updateDiagnostics';
import DiagnosticTools from './DiagnosticTools';
import {connectionChecks,inventoryFailureText} from './connectionDiagnostics';
import LocalGuide,{type GuideTopic} from './LocalGuide';
import {useState,useEffect,useRef,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,m} from 'motion/react';
import {useTranslation} from 'react-i18next';
import {TabPill,modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import {MOTION_EASE} from './motionModel';
import {invoke} from '@tauri-apps/api/core';
import {getVersion} from '@tauri-apps/api/app';
import {checkApplicationUpdate,checkUpdateNetwork,type UpdateConfiguration} from './applicationUpdate';
import {native} from './api';
import {useCollector} from './Collector';
import {collectorWorkerStatus} from './collectorStatusModel';
import {requestGameSync} from './collectorSync';
import {freshAccount} from './dataFreshness';
import MarketIcon from './MarketIcon';
import ChangelogModal from './ChangelogModal';
import {useEscapeHandler} from './escapeStack';
import metadata from '../package.json';
import {communityThemes} from './themeCatalog';
import './help.css';

const THEME_STORAGE_KEY='myframe.theme.v1';
const APPEARANCE_STORAGE_KEY='myframe.appearance.v1';
const LANGUAGE_STORAGE_KEY='myframe.language.v1';

type WelcomeThemeOption={
 name:string;
 author:string;
 bg:string;
 accent:string;
 raw:unknown;
};

function useDialogFocusTrap(containerRef:RefObject<HTMLElement|null>){
 useEffect(()=>{
  const prev=document.activeElement as HTMLElement|null;
  const node=containerRef.current;
  if(!node)return;
  const selector='a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';
  const focusables=()=>Array.from(node.querySelectorAll<HTMLElement>(selector)).filter(el=>!el.hidden&&el.offsetParent!==null);
  (focusables()[0]??node).focus();
  const onKeyDown=(e:KeyboardEvent)=>{
   if(e.key==='Tab'&&!e.defaultPrevented){
    const items=focusables();
    if(!items.length){e.preventDefault();node.focus();return;}
    const first=items[0],last=items[items.length-1],active=document.activeElement as HTMLElement|null;
    if(e.shiftKey){if(!active||active===first||!node.contains(active)){e.preventDefault();last.focus();}}
    else if(!active||active===last||!node.contains(active)){e.preventDefault();first.focus();}
   }
  };
  document.addEventListener('keydown',onKeyDown);
  return()=>{document.removeEventListener('keydown',onKeyDown);if(prev&&prev.isConnected)prev.focus();};
 },[containerRef]);
}

const tourKey='myframe.welcome.seen.v1';
export function replayWelcome(){window.dispatchEvent(new Event('myframe-welcome'));}
const ui=(file:string)=>'/reference/ui/'+file;

const welcomeStepVariants={
 enter:(dir:number)=>({opacity:0,x:dir*16}),
 center:{opacity:1,x:0},
 exit:(dir:number)=>({opacity:0,x:dir*-16}),
};
const welcomeStepReducedVariants={
 enter:{opacity:0},
 center:{opacity:1},
 exit:{opacity:0},
};

export function WelcomeTour({onNavigate}:{onNavigate:(page:string)=>void}){
 const [step,setStep]=useState<number|null>(()=>{try{return localStorage.getItem(tourKey)?null:0;}catch{return null;}});
 const [direction,setDirection]=useState<1|-1>(1);
 const goStep=(next:number)=>{setDirection(prev=>step===null?prev:next>=step?1:-1);setStep(next);};
 const finish=()=>{try{localStorage.setItem(tourKey,'true');}catch{}setStep(null);};
 useEffect(()=>{const start=()=>{setDirection(1);setStep(0);};window.addEventListener('myframe-welcome',start);return()=>window.removeEventListener('myframe-welcome',start);},[]);
 return createPortal(<AnimatePresence>{step!==null&&<WelcomeContent key="welcome-tour" step={step} direction={direction} setStep={goStep} onClose={finish} onNavigate={onNavigate}/>}</AnimatePresence>,document.body);
}

function WelcomeContent({step,direction,setStep,onClose,onNavigate}:{step:number;direction:1|-1;setStep:(step:number)=>void;onClose:()=>void;onNavigate:(page:string)=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a; const motion = useMotion(), { reduced } = motion;
 const ref=useRef<HTMLElement>(null),body=useRef<HTMLDivElement>(null);
 const collector=useCollector();
 const [langPref,setLangPref]=useState(()=>{try{return localStorage.getItem(LANGUAGE_STORAGE_KEY)||'auto';}catch{return 'auto';}});
 const [selectedThemeName,setSelectedThemeName]=useState<string|null>(()=>{try{const raw=localStorage.getItem(THEME_STORAGE_KEY);const parsed=raw?JSON.parse(raw) as {name?:string}:null;return typeof parsed?.name==='string'?parsed.name:null;}catch{return null;}});
 const [reducedMotionPref,setReducedMotionPref]=useState<boolean>(()=>{try{const raw=localStorage.getItem(APPEARANCE_STORAGE_KEY);const parsed=raw?JSON.parse(raw) as {reducedMotion?:boolean}:null;return Boolean(parsed?.reducedMotion);}catch{return false;}});
 const [quickThemes]=useState<WelcomeThemeOption[]>(()=>communityThemes.filter(t=>['Midnight Abyss','Orokin','High Contrast','WFMarket Light','Discord Light'].includes(t.name)).slice(0,5).map(t=>({name:t.name,author:t.author,bg:t.palette['color-bg-1'],accent:t.palette['color-tab-active'],raw:t})));
 const [syncBusy,setSyncBusy]=useState(false);
 const [syncMsg,setSyncMsg]=useState('');

 useEscapeHandler(true,onClose);
 useDialogFocusTrap(ref);
 useEffect(()=>{body.current?.scrollTo({top:0});},[step]);

 const ready=freshAccount(collector.status,Date.now());

 const handleLanguage=async(next:string)=>{
  setLangPref(next);
  try{
   const mod=await import('./i18n');
   await mod.changeUiLanguage(next);
  }catch{
   try{localStorage.setItem(LANGUAGE_STORAGE_KEY,next);}catch{}
   await i18n.changeLanguage(next==='en'?'en':'zh-CN');
  }
 };

 const applyQuickTheme=(option:WelcomeThemeOption|null)=>{
  try{
   if(!option){
    localStorage.removeItem(THEME_STORAGE_KEY);
    setSelectedThemeName(null);
   }else{
    localStorage.setItem(THEME_STORAGE_KEY,JSON.stringify(option.raw));
    setSelectedThemeName(option.name);
   }
   window.dispatchEvent(new Event(THEME_STORAGE_KEY));
  }catch{}
 };

 const toggleReducedMotion=()=>{
  const next=!reducedMotionPref;
  setReducedMotionPref(next);
  try{
   const raw=localStorage.getItem(APPEARANCE_STORAGE_KEY);
   const prev=raw?JSON.parse(raw) as Record<string,unknown>:{accent:'violet'};
   localStorage.setItem(APPEARANCE_STORAGE_KEY,JSON.stringify({...prev,reducedMotion:next}));
   window.dispatchEvent(new Event(APPEARANCE_STORAGE_KEY));
  }catch{}
 };

 const handleEnableSync=async()=>{
  if(!native||syncBusy)return;
  setSyncBusy(true);setSyncMsg('');
  try{
   collector.setStatus(await invoke('collector_set_enabled',{enabled:true}));
   await requestGameSync(invoke);
   setSyncMsg(L('已开启自动同步并请求首次读取','Auto-sync enabled and initial sync requested'));
  }catch(e){
   setSyncMsg(String(e));
  }finally{
   setSyncBusy(false);
  }
 };

 const handleSyncNow=async()=>{
  if(!native||syncBusy)return;
  setSyncBusy(true);setSyncMsg('');
  try{
   await requestGameSync(invoke);
   setSyncMsg(L('已请求刷新游戏数据','Game data sync requested'));
  }catch(e){
   setSyncMsg(String(e));
  }finally{
   setSyncBusy(false);
  }
 };

 const next=()=>{if(step>=2){onClose();return;}setStep(step+1);};
 const back=()=>{setStep(Math.max(0,step-1));};

 return <m.div className="welcomeRoot" {...modalBackdropProps(motion)}>
  <m.section ref={ref} tabIndex={-1} onKeyDown={e=>{if(e.key==='Tab'&&!ref.current)e.preventDefault();}} className="welcomeTour modalFULLSize" role="dialog" aria-modal="true" aria-label={L('欢迎使用 TennoLedger','Welcome to TennoLedger')} {...modalPanelProps(motion)}>
   <div className="welcomeHeader">
    <div className="welcomeSteps">
     {[L('1. 语言与主题','1. Language & Theme'),L('2. 自动同步检查','2. Auto-Sync Check'),L('3. 快捷导航上手','3. Shortcuts & Go')].map((name,n)=>(
      <button key={name} type="button" className={'motionTabBtn'+(step===n?' selected':'')} onClick={()=>setStep(n)}>
       {step===n&&<TabPill layoutId="welcome-step-pill" className="motionTabPill"/>}
       <span className="motionTabLabel">{name}</span>
      </button>
     ))}
    </div>
    <button type="button" className="welcomeQuiet" onClick={onClose}>{L('跳过引导','Skip setup')}<MarketIcon name="close"/></button>
   </div>
   <div className="welcomeBody" ref={body}>
    <AnimatePresence mode="wait" initial={false} custom={direction}>
     <m.div key={`welcome-step-${step}`} className="welcomeStepPane" custom={direction} variants={reduced?welcomeStepReducedVariants:welcomeStepVariants} initial="enter" animate="center" exit="exit" transition={reduced?{duration:0.09,ease:'easeOut'}:{duration:0.2,ease:MOTION_EASE.outExpo}}>
      {step===0&&(
       <div className="welcomeSetupStep">
        <div className="welcomeSectionHeading">
         <h1>{L('欢迎使用 TennoLedger','Welcome to TennoLedger')}</h1>
         <p>{L('30 秒完成界面语言、配色主题与动效偏好配置，随时可在设置中更改。','Set up your language, theme, and motion preferences in 30 seconds — changeable anytime in Settings.')}</p>
        </div>
        <div className="welcomeSetupCards">
         <section className="welcomeSetupCard">
          <h3>{L('界面语言','Interface Language')}</h3>
          <div className="welcomeOptionRow" role="group" aria-label={L('界面语言','Interface Language')}>
           {([['auto',L('跟随 Warframe','Follow Warframe')],['zh-CN','简体中文'],['en','English']] as const).map(([id,label])=>(
            <button key={id} type="button" className={'motionTabBtn welcomeChoiceBtn'+(langPref===id?' selected':'')} aria-pressed={langPref===id} onClick={()=>void handleLanguage(id)}>
             {langPref===id&&<TabPill layoutId="welcome-lang-pill" className="motionTabPill"/>}
             <span className="motionTabLabel">{label}</span>
            </button>
           ))}
          </div>
         </section>
         <section className="welcomeSetupCard">
          <h3>{L('主题风格（全部符合 WCAG AA 对比度）','Theme (All WCAG AA Verified)')}</h3>
          <div className="welcomeThemeGrid">
           <button type="button" className={'welcomeThemeCard'+(!selectedThemeName?' selected':'')} aria-pressed={!selectedThemeName} onClick={()=>applyQuickTheme(null)}>
            <span className="welcomeThemeSwatch" style={{background:'#101623',borderColor:'#5923cb'}}/>
            <span><strong>{L('默认暗夜','Default Dark')}</strong><small>TennoLedger</small></span>
           </button>
           {quickThemes.map(theme=>{
            const isSelected=selectedThemeName===theme.name;
            return <button key={theme.name} type="button" className={'welcomeThemeCard'+(isSelected?' selected':'')} aria-pressed={isSelected} onClick={()=>applyQuickTheme(theme)}>
             <span className="welcomeThemeSwatch" style={{background:theme.bg,borderColor:theme.accent}}/>
             <span><strong>{theme.name}</strong><small>{theme.author}</small></span>
            </button>;
           })}
          </div>
         </section>
         <section className="welcomeSetupCard">
          <h3>{L('动效偏好','Motion Preference')}</h3>
          <label className="welcomeToggleRow">
           <input type="checkbox" role="switch" checked={reducedMotionPref} onChange={toggleReducedMotion}/>
           <span><strong>{L('开启「减少动效」','Enable Reduce Motion')}</strong><small>{L('关闭页面滑动与数字滚动等表现型动效，保留清晰的基础状态淡入','Disables expressive slides and rolling counters while preserving subtle functional fades')}</small></span>
          </label>
         </section>
        </div>
       </div>
      )}
      {step===1&&(
       <div className="welcomeSetupStep">
        <div className="welcomeSectionHeading">
         <h2>{L('本地自动同步检查','Local Auto-Sync Check')}</h2>
         <p>{L('游玩 Warframe 时保持本应用开启，自动读取库存、蓝图与段位进度，无需输入游戏密码。','Keep TennoLedger open while playing Warframe to sync inventory, Foundry, and Mastery locally — no game password required.')}</p>
        </div>
        <div className="welcomeConnectColumns">
         <div className="welcomeSetupCard">
          <div className={'welcomeSyncBanner'+(ready?' is-ready':collector.status.enabled?' is-enabled':'')}>
           <MarketIcon name={ready?'check':'refresh'}/>
           <div>
            <strong>{ready?L('游戏数据已就绪','Game data is up to date'):collector.status.enabled?L('自动同步已开启，等待游戏会话','Auto-sync enabled — waiting for Warframe'):L('自动同步尚未开启','Auto-sync is currently off')}</strong>
            <p>{native?L('本机采集器仅在本地读取，数据安全保存在你的电脑。','The local collector runs strictly on your PC with local storage.'):L('浏览器预览模式下无法读取本地游戏进程，请在桌面端使用。','Browser preview cannot read local game data. Use the desktop app.')}</p>
           </div>
          </div>
          <div className="welcomeSyncActions">
           {!collector.status.enabled?(
            <button type="button" className="welcomeButton welcomePrimary" disabled={!native||syncBusy} onClick={()=>void handleEnableSync()}>{syncBusy?L('启用中…','Enabling…'):L('一键启用自动同步','Enable Auto-Sync')}</button>
           ):(
            <button type="button" className="welcomeButton welcomePrimary" disabled={!native||syncBusy} onClick={()=>void handleSyncNow()}>{syncBusy?L('同步中…','Syncing…'):L('立即同步一次','Sync Now')}</button>
           )}
           <button type="button" className="welcomeButton" onClick={()=>{try{sessionStorage.setItem('myframe.openConnectionHelp','true');}catch{}onClose();onNavigate('help');requestAnimationFrame(()=>window.dispatchEvent(new Event('myframe-connection-help')));}}>{L('打开连接诊断','Open Diagnostics')}</button>
          </div>
          {syncMsg&&<p className="welcomeSyncFeedback" role="status">{syncMsg}</p>}
         </div>
         <div className="welcomeSetupNotes">
          <div className="welcomeOverwolf">
           <strong>{L('隐私与账号分离','Privacy & Account Separation')}</strong>
           <p>{L('• 无需提供任何 Warframe 账号或密码','• Never asks for your Warframe email or password')}</p>
           <p>{L('• warframe.market 登录完全独立且可选','• warframe.market sign-in is completely separate and optional')}</p>
           <p>{L('• 可在「设置 → 数据」随时切换同步或导出完整备份','• Manage sync, profiles, and full backups anytime in Settings → Data')}</p>
          </div>
         </div>
        </div>
       </div>
      )}
      {step===2&&(
       <div className="welcomeSetupStep">
        <div className="welcomeSectionHeading">
         <h2>{L('键盘优先 · 极速上手','Keyboard-First Orientation')}</h2>
         <p>{L('掌握这几个核心快捷键，随时一键跳往任意装备、挂单或 Ordis AI 助手。','Master these core shortcuts to jump to any item, listing, or Ordis AI in one keystroke.')}</p>
        </div>
        <div className="welcomeShortcutGrid">
         {[
          ['Ctrl + K',L('全局命令面板','Command Palette'),L('输入 > 操作、@ 物品、# 待办、? 设置，支持中文拼音搜索','Prefix > actions, @ items, # todos, ? settings')],
          ['G → 字母',L('极速页面跳转','Go-To Chords'),L('按 G 后按 F 铸造厂 / I 库存 / R 遗物 / T 市场 / V 紫卡 / O Ordis','Press G then F Foundry / I Inventory / R Relics / T Market / O Ordis')],
          ['/',L('聚焦当前搜索','Focus Search'),L('任意页面按下 / 直接定位搜索栏，Alt+←/→ 历史后退前进','Press / to focus search, Alt+←/→ to navigate history')],
          ['?',L('快捷键一览','Shortcuts Help'),L('随时按下 ? 查看完整快捷键表，Ctrl+B 折叠侧栏','Press ? anytime for all shortcuts, Ctrl+B to collapse rails')],
         ].map(([key,title,desc])=>(
          <div key={key} className="welcomeShortcutCard">
           <kbd>{key}</kbd>
           <strong>{title}</strong>
           <p>{desc}</p>
          </div>
         ))}
        </div>
        <div className="welcomeQuickStartRow">
         <span>{L('天诺手账页面预览：','TennoLedger preview: ')}</span>
         {([['foundry',L('铸造厂','Foundry')],['inventory',L('库存','Inventory')],['relic',L('遗物规划','Relic Planner')],['ordis',L('Ordis 工作台','Ordis Workspace')]] as const).map(([pageId,label])=>(
          <button key={pageId} type="button" className="welcomeButton" onClick={()=>{onClose();onNavigate(pageId);}}>{label}</button>
         ))}
        </div>
       </div>
      )}
     </m.div>
    </AnimatePresence>
   </div>
   <div className="welcomeFooter">
    <span className="welcomeReplayHint">{L('可在「设置 → 通用」随时重播此引导','Replay this setup anytime in Settings → General')}</span>
    <div className="welcomeFooterActions">
     <button type="button" className="welcomeButton" disabled={step===0} onClick={back}>{L('上一步','Back')}</button>
     <button type="button" className="welcomeButton welcomePrimary" onClick={next}>{step===2?L('开始使用','Get Started'):L('下一步','Next')}<MarketIcon name={step===2?'check':'arrow'}/></button>
    </div>
   </div>
  </m.section>
 </m.div>;
}

export default function Help({onNavigate}:{onNavigate:(page:string)=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a;
 const [diagnosticOpen,setDiagnosticOpen]=useState(()=>{try{return sessionStorage.getItem('myframe.openConnectionHelp')==='true';}catch{return false;}}),[changelogOpen,setChangelogOpen]=useState(false),[version,setVersion]=useState(metadata.version),[portable,setPortable]=useState(false),[checking,setChecking]=useState(false),[networkChecking,setNetworkChecking]=useState(false),[networkReport,setNetworkReport]=useState<NetworkCheckReport|null>(null),[networkError,setNetworkError]=useState(''),[updateText,setUpdateText]=useState(''),[updateError,setUpdateError]=useState(''),[guide,setGuide]=useState<GuideTopic|null>(null);
 useEffect(()=>{let alive=true;if(native){void getVersion().then(v=>{if(alive)setVersion(v);}).catch(()=>{});void invoke<UpdateConfiguration>('update_configuration').then(c=>{if(alive)setPortable(Boolean(c.portable));}).catch(()=>{});}const open=()=>{try{sessionStorage.removeItem('myframe.openConnectionHelp');}catch{}setDiagnosticOpen(true);};if(diagnosticOpen)try{sessionStorage.removeItem('myframe.openConnectionHelp');}catch{}window.addEventListener('myframe-connection-help',open);return()=>{alive=false;window.removeEventListener('myframe-connection-help',open);};},[]);

 async function inspectNetwork(){setNetworkChecking(true);setNetworkError('');try{const report=await checkUpdateNetwork();setNetworkReport(report);}catch(e){setNetworkError(e instanceof Error?e.message:String(e));}finally{setNetworkChecking(false);}}
 async function inspectUpdate(){setChecking(true);setUpdateText('');setUpdateError('');try{const config=await invoke<UpdateConfiguration>('update_configuration');setPortable(Boolean(config.portable));if(!config.configured){setUpdateText(L('更新源未配置','Update source is not configured'));return;}const update=await checkApplicationUpdate({portable:Boolean(config.portable)});try{setUpdateText(update?L('可用版本：','Available version: ')+update.version:L('已是最新版本','Up to date'));}finally{await update?.close();}}catch(e){setUpdateError(safeUpdateError(e));}finally{setChecking(false);}}
 return <section className="helpPage aboutTab"><div className="aboutIntro"><div><h2>TennoLedger</h2><p>{L('Warframe 桌面助手','Warframe desktop companion')}</p></div><img className="aboutBrand" src={'/tenno-ledger.svg'} alt=""/></div><div className="aboutMainLinkContainerOuter"><div className="aboutMainLinkContainer">{([['guide','wiki',L('使用指南','User guide'),L('TennoLedger 功能与使用方法','Using TennoLedger')],['faq','faq',L('常见问题','Frequently asked questions'),L('TennoLedger 问题解答','TennoLedger questions and answers')],['data','wiki',L('数据接入指南','Data connection guide'),L('游戏同步与市场连接','Game sync and market connection')]] as const).map(([topic,icon,title,subtitle])=><button key={topic} className="aboutMainLinkItem" onClick={()=>setGuide(topic)}><span className={'aboutMainLinkItemImage '+icon}/><div className="aboutMainLinkText"><strong>{title}</strong><span>{subtitle}</span></div></button>)}<button className="aboutMainLinkItem aboutSupportCard" onClick={()=>setDiagnosticOpen(true)}><svg className="aboutMainLinkItemImage patreon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" strokeLinejoin="round"/></svg><div className="aboutMainLinkText"><strong>{L('游戏数据','Warframe data')}</strong><span>{L('账户、库存与进度连接诊断','Troubleshoot account, inventory and progress')}</span></div></button></div></div><div className="aboutSection helpReplay"><h3>{L('探索 TennoLedger','Explore TennoLedger')}</h3><p>{L('快速配置语言、主题、自动同步与快捷键','Quick setup for language, themes, auto-sync and shortcuts')}</p><div><button onClick={replayWelcome}>{L('重播欢迎引导','Replay welcome tour')}</button><button onClick={()=>onNavigate('settings')}>{L('设置','Settings')}</button></div></div><DiagnosticTools/><div className="aboutFooter"><div className="aboutSection credits small"><div>TennoLedger · MIT</div><div>{L('第三方 Warframe 应用，与 Digital Extremes 无隶属关系','A third-party Warframe app, not affiliated with Digital Extremes.')}</div></div><div className="aboutUpdateColumn"><div className="aboutVersionLabel">{L('版本','Version')} <span>{version}</span>{portable&&<span> · {L('便携版','Portable')}</span>}</div><div className="aboutUpdateActions"><button type="button" className="buttonChangelog" onClick={()=>setChangelogOpen(true)}>{L('更新日志','What\'s new')}</button><button type="button" className="buttonNetwork" disabled={!native||networkChecking} onClick={()=>void inspectNetwork()}>{networkChecking?L('测速中…','Checking…'):L('网络检查','Check network')}</button><button className="buttonUpdate" disabled={!native||checking} onClick={()=>void inspectUpdate()}>{checking?L('检查中…','Checking…'):L('检查更新','Check for updates')}</button></div>{networkError&&<small role="alert">{networkError}</small>}{networkReport&&<div className="aboutNetworkReport" role="status"><div className="aboutNetworkSummary">{networkCheckSummary(networkReport,en)}</div><div className="aboutNetworkList">{networkReport.mirrors.map(m=><div key={m.id} className={'aboutNetworkRow'+(m.reachable?' ok':' fail')}><span className="aboutNetworkName">{mirrorLabel(m.id,en)}{networkReport.recommended===m.id&&<em className="aboutNetworkBadge">{L('推荐','Recommended')}</em>}</span><span className="aboutNetworkStatus">{mirrorProbeSummary(m,en)}</span><a href={m.releaseUrl} target="_blank" rel="noopener noreferrer">{L('下载页','Download')}</a></div>)}</div></div>}{updateText&&<small role="status">{updateText}</small>}{updateError&&<UpdateFailureNotice error={updateError} en={en}/>}</div></div>{createPortal(<AnimatePresence>{diagnosticOpen&&<ConnectionHelp key="connection-help" onClose={()=>setDiagnosticOpen(false)} onGuide={()=>{setDiagnosticOpen(false);setGuide('data');}}/>}</AnimatePresence>,document.body)}<AnimatePresence>{guide&&<LocalGuide key="local-guide" topic={guide} en={en} onClose={()=>setGuide(null)} onNavigate={onNavigate} onDiagnostics={()=>{setGuide(null);setDiagnosticOpen(true);}}/>}</AnimatePresence><AnimatePresence>{changelogOpen&&<ChangelogModal key="changelog-modal" en={en} version={version} onClose={()=>setChangelogOpen(false)}/>}</AnimatePresence></section>;
}

function ConnectionHelp({onClose,onGuide}:{onClose:()=>void;onGuide:()=>void}){
 const {i18n}=useTranslation(),en=i18n.language.startsWith('en'),L=(a:string,b:string)=>en?b:a; const motion = useMotion(), { reduced } = motion;
 const {status}=useCollector(),ref=useRef<HTMLElement>(null),[diagnostics,setDiagnostics]=useState<Record<string,unknown>|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEscapeHandler(true,onClose);
 useDialogFocusTrap(ref);
 const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function retrySync(){if(!native||busy)return;setBusy(true);setError('');try{await requestGameSync(invoke);const data=await invoke<Record<string,unknown>>('app_diagnostics');if(alive.current)setDiagnostics(data);}catch(e){if(alive.current)setError(String(e));}finally{if(alive.current)setBusy(false);}}
 async function inspect(){if(!native)return;setBusy(true);setError('');try{const data=await invoke<Record<string,unknown>>('app_diagnostics');if(alive.current)setDiagnostics(data);}catch(e){if(alive.current)setError(String(e));}finally{if(alive.current)setBusy(false);}}useEffect(()=>{void inspect();},[]);
 const ready=freshAccount(status,Date.now()),test=(key:string):boolean|null=>typeof diagnostics?.[key]==='boolean'?diagnostics[key] as boolean:null;const {game,inventory}=connectionChecks(status.scanCode,diagnostics),failure=inventoryFailureText(status.scanCode,en);const ocrAvailable=test('ocrAvailable'),ocrHealthyDiag=test('ocrHealthy'),diagCode=typeof diagnostics?.collectorCode==='string'?diagnostics.collectorCode:status.code,diagGate=typeof diagnostics?.ocrGate==='string'?diagnostics.ocrGate:status.ocrGate,diagEnabled=typeof diagnostics?.collectorEnabled==='boolean'?diagnostics.collectorEnabled:status.enabled,workerDiag=collectorWorkerStatus(diagCode,diagGate,diagEnabled,en),ocrOk=ocrHealthyDiag!==null?ocrHealthyDiag:ocrAvailable===null?null:ocrAvailable&&(!diagEnabled||!workerDiag.degraded),ocrDescription=workerDiag.degraded?`${workerDiag.label}${en?': ':'：'}${workerDiag.hint}`:ocrAvailable===false?L('保留完整安装包中的 collector 目录','Retain the complete collector directory from the application package'):L('画面识别进程未运行，请重新启用自动同步或重启应用','Screen recognition worker is not running; re-enable automatic sync or restart the app');const checks=[{title:L('Warframe 正在运行','Warframe is running'),ok:game,description:L('在这台电脑上打开 Warframe','Open Warframe on this PC')},{title:L('已启用自动同步','Automatic sync enabled'),ok:test('collectorEnabled'),description:L('点击重新同步以启用','Choose Retry sync to enable it')},{title:L('库存采集组件可用','Inventory collector available'),ok:test('helperAvailable'),description:L('保留完整安装包中的 helper 目录','Retain the complete helper directory from the application package')},{title:L('库存数据可用','Inventory data available'),ok:inventory,description:failure??L('登录游戏后请求同步，保留上次数据直至成功','Request a sync after signing in; previous data remains until it succeeds')},{title:L('画面识别组件可用','Screen recognition available'),ok:ocrOk,description:ocrDescription}];
 return <m.div className="connectionHelpShade" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}} {...modalBackdropProps(motion)}><m.section ref={ref} tabIndex={-1} className="connectionHelpDialog" role="dialog" aria-modal="true" aria-labelledby="connectionHelpTitle" {...modalPanelProps(motion)}><header><h2 id="connectionHelpTitle">{L('游戏数据','Warframe data')}</h2><button aria-label={L('关闭','Close')} onClick={onClose}><img src={ui('close.png')} alt=""/></button></header><div className="connectionHelpBody"><div className="helpModalContainer"><div className={'connectionHelpSummary'+(ready?' ready':'')}><MarketIcon name={ready?'check':'warning'}/><div><strong>{ready?L('游戏数据已更新','Your data is up to date'):native&&!status.enabled?L('同步已暂停','Sync paused'):L('等待游戏数据','Waiting for game data')}</strong><p>{L('程序会在你游玩时检测账户、库存与进度','The app detects your account, inventory and progress as you play')}</p></div></div>{!ready&&<p className="helpLocalRequirement"><strong>{L('Warframe 必须与应用运行在同一台电脑上。','Warframe must run locally on the same PC as the app.')}</strong> {L('云游戏或其他设备中的游戏数据不可用','Cloud gaming or playing on another device will not provide local game data.')}</p>}<div className="helpDataUpdate"><MarketIcon name="refresh"/><div><strong>{L('触发数据更新','Trigger a data update')}</strong><p>{L('登录游戏后，通过账户面板立即同步。也可点击下方重新同步','After signing in, choose Sync now in the account panel, or Retry sync below.')}</p><div className="helpDiagnosticActions"><button disabled={!native||busy} onClick={()=>void retrySync()}>{L('重新同步','Retry sync')}</button><button disabled={!native||busy} onClick={()=>void inspect()}>{busy?L('检查中…','Checking…'):L('重新检查','Check again')}</button></div></div></div><div className="helpModalChecklistGlobalContainer"><div className="helpChecklistHeading"><strong>{L('设置检查','Setup checklist')}</strong><span>{busy?L('检查中…','Checking…'):L(checks.filter(c=>c.ok===true).length+' / 5 通过',checks.filter(c=>c.ok===true).length+' / 5 passed')}</span></div>{error&&<p className="connectionCheckError" role="alert">{error}</p>}{failure&&<p className="connectionCheckError" role="alert">{failure}</p>}<div className="modalHelpChecklistContainer">{checks.map(item=><div key={item.title} className={'modalHelpChecklistItem '+(item.ok===true?'ok':item.ok===false?'error':'na')}><span className="helpCheckMark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={item.ok===true?'m5 12 4 4L19 6':item.ok===false?'M12 6v7m0 4v.5':'M7 12h10'}/></svg></span><div className="helpCheckContent"><div className="helpCheckHeading"><strong>{item.title}</strong><span className="helpCheckStatus">{item.ok===true?L('通过','Passed'):item.ok===false?L('需要处理','Needs attention'):busy?L('检查中…','Checking…'):L('未检查','Not checked')}</span></div>{item.ok===false&&<p>{item.description}</p>}</div></div>)}</div>{!native&&<p className="helpChecklistDescription">{L('自动检查在桌面版中可用','Automatic checks are available in the desktop app')}</p>}</div></div></div><footer className="connectionHelpFooter"><button onClick={onGuide}>{L('查看 TennoLedger 接入指南','View TennoLedger data guide')}</button>{diagnostics&&<button onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(diagnostics,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='tennoledger-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>{L('导出摘要','Export summary')}</button>}<button onClick={onClose}>{ready?L('完成','Done'):L('关闭','Close')}</button></footer></m.section></m.div>;
}
