import {useEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {m} from 'motion/react';
import {useEscapeHandler} from './escapeStack';
import {modalBackdropProps,modalPanelProps,useMotion} from './MotionProvider';
import './changelogModal.css';

export type ChangelogCopy={zh:string;en:string};

export type ChangelogCategory={
 id:string;
 title:ChangelogCopy;
 items:readonly ChangelogCopy[];
};

export type ChangelogRelease={
 version:string;
 subtitle:ChangelogCopy;
 sections:readonly ChangelogCategory[];
};

export const CHANGELOG_RELEASES:readonly ChangelogRelease[]=[
 {
  version:'0.1.16',
  subtitle:{
   zh:'行情离群值抗污染与整套价加速、弓臂等 28 个 Prime 部件 OCR 识别修复、更新镜像加速、奥迪斯形态切换与通知中心',
   en:'Outlier-resistant pricing & set-price priority, bow limb & 28 Prime part OCR fixes, update mirror fallback, Ordis appearance toggle, and Notification Center',
  },
  sections:[
   {
    id:'relic-ocr-bow-limbs',
    title:{zh:'遗物奖励 OCR 识别与展示补全',en:'Relic Reward OCR & Display Name Fixes'},
    items:[
     {
      zh:'补齐上/下弓臂（布里斯提卡/大久和弓/帕里斯/西诺斯 Prime）、守护外壳/头部、战刃圆盘、凯旋之爪爪刃、握柄/护手/链条等 28 个 Prime 遗物部件的 OCR 词典与前端完整名称展示。',
      en:'Added OCR aliases and full display names for 28 previously missing Prime relic parts including Upper/Lower Limbs, Sentinel Carapace/Cerebrum, Disc, Blades, Hilt, Guard, and Chain.',
     },
     {
      zh:'禁止遗物卡片误匹配成品母体或非遗物单行碎片（修复「布里斯提卡 Prime 上弓臂」误匹配为非遗物「弓臂」的问题），并新增唯一截断前缀恢复，兼容换行尾字漏读场景。',
      en:'Restricted relic card matching strictly to valid relic rewards (preventing non-relic fragment hijacks such as bare "Limbs") and added unique truncated-prefix recovery for wrapped OCR lines.',
     },
    ],
   },
   {
    id:'price-outlier-advisor',
    title:{zh:'行情引擎抗离群值污染与推荐策略加固',en:'Outlier-Resistant Pricing & Relic Advisor'},
    items:[
     {
      zh:'价格引擎新增上尾离群值截断与 72 小时历史基线毛刺阻尼，根治薄流动性部件（如阿索代 Prime 蓝图）被高价机器人单拉高导致遗物推荐错误的问题。',
      en:'Added upper-tail outlier trimming and 72h historical spike damping to prevent 24/7 overpriced anchor listings from inflating thin-liquidity parts and skewing relic recommendations.',
     },
     {
      zh:'修复后台行情出队优先级并预热 Prime 整套报价，覆盖层整套价格不再长时间显示“—”；全员已有/已精通场景新增同价高杜卡德细分权重。',
      en:'Fixed on-demand priority queue ordering and background set warming so overlay set prices populate promptly, plus added a Ducat tie-break within close prices.',
     },
    ],
   },
   {
    id:'mirrors-ordis-notifications',
    title:{zh:'更新镜像源、奥迪斯外观与交互打磨',en:'Update Mirrors, Ordis Appearance & UI Polish'},
    items:[
     {
      zh:'新增 GitLab 更新镜像源与镜像连通性检测，提升更新下载成功率。',
      en:'Added GitLab release mirror support and mirror connectivity diagnostics for more reliable updates.',
     },
     {
      zh:'新增奥迪斯伴侣外观形态切换（守护 / 中枢）、应用内通知中心与弹窗焦点无障碍优化。',
      en:'Added Ordis Companion appearance switching (Sentinel / Cephalon), in-app Notification Center, and dialog focus-trap polish.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.15',
  subtitle:{
   zh:'便携版支持、AI 指挥台全面升级、战术待办与置顶 HUD、奥迪斯伴侣、命令面板与分层动效',
   en:'Portable edition, AI Command Center overhaul, Tactical TodoList & HUD, Ordis Companion, Command Palette, and Motion System',
  },
  sections:[
   {
    id:'portable-edition',
    title:{zh:'Windows 便携版支持',en:'Windows Portable Edition'},
    items:[
     {
      zh:'新增免安装便携版压缩包（TennoLedger_0.1.15_x64-portable.zip），通过同级 portable 标记或 --portable 参数启用自包含模式，所有数据库、日志、主题、通知组件与 WebView2 缓存均保存在同级 data/ 目录中，不写入 AppData。',
      en:'Added a self-contained portable archive (TennoLedger_0.1.15_x64-portable.zip) storing all databases, logs, themes, notification host, and WebView2 state under ./data without touching AppData.',
     },
     {
      zh:'便携版支持原地签名增量更新（自动保留 portable 标记与 data/ 数据）且禁用 NSIS 安装包回退，诊断区域新增「打开数据目录」快捷入口。',
      en:'Portable builds support in-place signed incremental updates while preserving ./data and disabling NSIS installer fallback, plus an "Open data folder" shortcut in Diagnostics.',
     },
    ],
   },
   {
    id:'ai-command-center',
    title:{zh:'AI 指挥台与多服务商支持',en:'AI Command Center & Multi-Provider Engine'},
    items:[
     {
      zh:'全面升级 AI 指挥台：支持 OpenAI / Anthropic / Google Gemini / DeepSeek / Ollama / LM Studio 等多服务商独立配置与 DPAPI 加密密钥隔离、流式输出与实时取消、持久化多会话管理及上下文窗口管理。',
      en:'Upgraded AI Command Center with isolated multi-provider profiles and DPAPI-encrypted keys (OpenAI, Anthropic, Gemini, DeepSeek, Ollama, LM Studio), cancellable streaming, persistent sessions, and context windowing.',
     },
     {
      zh:'内置本地战术工具调用（库存、铸造厂、遗物、市场规划、紫卡与待办联动）及结构化结果卡片展示。',
      en:'Integrated local tactical tools (inventory, foundry, relics, market planning, rivens, and todo management) with rich structured result cards.',
     },
    ],
   },
   {
    id:'todo-ordis-palette',
    title:{zh:'战术待办 HUD、奥迪斯伴侣与快捷命令面板',en:'Tactical Todo HUD, Ordis Companion & Command Palette'},
    items:[
     {
      zh:'新增战术待办列表与置顶透明 HUD 窗口（支持全局热键 Alt+Shift+T 呼出、世界状态触发提醒及每日/每周 UTC 自动重置）。',
      en:'Added Tactical TodoList with an always-on-top HUD (global Alt+Shift+T hotkey, world-state trigger alerts, and UTC daily/weekly auto-resets).',
     },
     {
      zh:'新增奥迪斯伴侣与经济/游戏事件反应系统、Ctrl+K 快捷命令面板（支持中文拼音搜索战甲/武器/MOD 与快捷操作），以及分层动效系统与减少动效模式。',
      en:'Added Ordis Companion with live economy reactions, Ctrl+K Command Palette with Pinyin search, and a tiered Motion System with Reduce Motion support.',
     },
    ],
   },
   {
    id:'details-stability',
    title:{zh:'中文化补全与稳定性加固',en:'Localization & Stability Hardening'},
    items:[
     {
      zh:'补全物品详情中文描述、被动与技能数据；强化仲裁实得生息精华自动对账、跨账号状态隔离、AI 代理防重定向与密钥脱敏等安全修复。',
      en:'Added Chinese item descriptions, passives, and abilities; hardened live Arbitration Vitus reconciliation, cross-account isolation, AI proxy redirect/redaction safety, and lock ordering.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.14',
  subtitle:{
   zh:'核心交互统一、库存与铸造厂筛选升级、覆盖层与提醒加固',
   en:'Unified UX primitives, Foundry/Inventory filtering, and overlay/notification hardening',
  },
  sections:[
   {
    id:'foundry-inventory',
    title:{zh:'铸造厂与库存','en':'Foundry & Inventory'},
    items:[
     {
      zh:'新增铸造厂筛选与排序，支持交互式遗物掉落提示浮层。',
      en:'Added Foundry filters, sorting, and interactive relic tooltips.',
     },
     {
      zh:'升级库存三态可挂售筛选（全部 / 可安全挂单 / 超额挂单），补全已装备 MOD 状态识别与挂单核实提示。',
      en:'Upgraded 3-state Inventory safe-listing filters (All / Safe to list / Overlisted), equipped mod detection, and market listing status hints.',
     },
    ],
   },
   {
    id:'relics-overlays',
    title:{zh:'遗物规划与游戏内覆盖层',en:'Relic planner & in-game overlays'},
    items:[
     {
      zh:'优化遗物奖励与推荐覆盖层同步体验，补全跨窗口状态同步与 OCR 控制通道。',
      en:'Improved relic reward and recommendation overlays with cross-window sync and an OCR control channel.',
     },
     {
      zh:'遗物规划支持按精炼等级、缺少物品与预期白金价值筛选，并可联动推荐覆盖层。',
      en:'Relic planner supports filtering by refinement, missing rewards, and expected platinum value, synced with recommendations.',
     },
    ],
   },
   {
    id:'world-notifications',
    title:{zh:'世界计时与通知系统',en:'World timers & notifications'},
    items:[
     {
      zh:'修复通知队列排队与提示行为，接入全局操作反馈提示（appToast）。',
      en:'Fixed toast queue handling and wired global action feedback notifications (appToast).',
     },
     {
      zh:'补充扎里曼轮换计时、裂缝筛选交互与任意武器部件（anyWeaponPart）提醒匹配。',
      en:'Added Zariman cycle tracking, fissure filter polish, and anyWeaponPart reward alert matching.',
     },
    ],
   },
   {
    id:'arbitrations-bounties-rivens',
    title:{zh:'仲裁、赏金与紫卡',en:'Arbitrations, Bounties & Rivens'},
    items:[
     {
      zh:'完善实时仲裁监控窗口、历史运行记录与赏金订阅提醒工作流。',
      en:'Refined live Arbitration monitoring, run history, and bounty subscription workflows.',
     },
     {
      zh:'优化紫卡市场、监控规则与交易面板操作体验，移除阻塞式原生弹窗。',
      en:'Streamlined Riven market, monitor rule management, and trading flows without blocking browser prompts.',
     },
    ],
   },
   {
    id:'core-ux-platform',
    title:{zh:'基础交互与更新加固',en:'Core UX & updater hardening'},
    items:[
     {
      zh:'全应用统一 LIFO Escape 关闭栈、支持中文输入法防误触的防抖搜索框与带键入定位的 ThemeSelect 下拉组件。',
      en:'Unified LIFO Escape stacking, IME-safe debounced SearchInput, and keyboard-typeahead ThemeSelect dropdowns.',
     },
     {
      zh:'加固增量更新校验与密钥轮换流程，确保版本升级更稳定。',
      en:'Hardened incremental update verification and signing key rotation.',
     },
    ],
   },
  ],
 },
];

export default function ChangelogModal({en,version,onClose}:{en:boolean;version?:string;onClose:()=>void}){
 const L=(zh:string,english:string)=>en?english:zh;
 const {reduced}=useMotion();
 const root=useRef<HTMLElement>(null);
 useEscapeHandler(true,onClose);
 useEffect(()=>{
  const before=document.activeElement as HTMLElement|null;
  root.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  return()=>{
   if(before?.isConnected)before.focus();
  };
 },[]);
 const activeVersion=version?.trim()||CHANGELOG_RELEASES[0]?.version||'0.1.15';
 return createPortal(
  <m.div className="changelogModalShade" {...modalBackdropProps(reduced)} onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}>
   <m.section
    ref={root}
    className="changelogModal"
    {...modalPanelProps(reduced)}
    role="dialog"
    aria-modal="true"
    aria-labelledby="changelogModalTitle"
    onKeyDown={event=>{
     if(event.key!=='Tab')return;
     const nodes=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],summary,[tabindex="0"]')].filter(n=>n.getClientRects().length);
     const first=nodes[0],last=nodes.at(-1);
     if(!first){event.preventDefault();return;}
     if(event.shiftKey&&(document.activeElement===first||!event.currentTarget.contains(document.activeElement))){
      event.preventDefault();
      last?.focus();
     }else if(!event.shiftKey&&document.activeElement===last){
      event.preventDefault();
      first.focus();
     }
    }}
   >
    <header className="changelogModalHeader">
     <div>
      <h2 id="changelogModalTitle">{L('更新日志','What\'s new')}</h2>
      <p className="changelogModalSub">{L(`TennoLedger v${activeVersion} · 离线版本说明`,`TennoLedger v${activeVersion} · Offline release notes`)}</p>
     </div>
     <button type="button" className="changelogModalClose" aria-label={L('关闭更新日志','Close changelog')} onClick={onClose}>×</button>
    </header>
    <div className="changelogModalBody">
     {CHANGELOG_RELEASES.map(release=><article className="changelogRelease" key={release.version}>
      <div className="changelogReleaseHead">
       <span className="changelogVersionBadge">v{release.version}</span>
       <p>{en?release.subtitle.en:release.subtitle.zh}</p>
      </div>
      <div className="changelogSections">
       {release.sections.map(section=><section className="changelogSection" key={section.id}>
        <h3>{en?section.title.en:section.title.zh}</h3>
        <ul>{section.items.map(item=><li key={item.en}>{en?item.en:item.zh}</li>)}</ul>
       </section>)}
      </div>
     </article>)}
    </div>
    <footer className="changelogModalFooter">
     <span>{L('内置离线更新说明 · 无需联网即可查阅','Built-in offline release notes · Available without network access')}</span>
     <button type="button" className="changelogModalDone" onClick={onClose}>{L('知道了','Close')}</button>
    </footer>
   </m.section>
  </m.div>,
  document.body,
 );
}
