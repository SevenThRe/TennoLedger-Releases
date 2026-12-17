import {useRef} from 'react';
import {createPortal} from 'react-dom';
import {m} from 'motion/react';
import {useEscapeHandler} from './escapeStack';
import {useFocusTrap} from './useFocusTrap';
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
  version:'0.1.28',
  subtitle:{
   zh:'Tau 熔城赏金支持、佩里塔新任务类型翻译、遗物覆盖层价格查询与后台保鲜优化、交易覆盖层自动关闭及全模块安全与稳定性加固',
   en:'Tau Fornax bounties, Perita mission type localization, relic overlay live pricing & cache healing, trade overlay auto-close, and multi-module security/stability hardening',
  },
  sections:[
   {
    id:'tau-bounties-and-world-localization',
    title:{zh:'Tau 熔城赏金与新任务类型翻译',en:'Tau Fornax Bounties & Mission Localization'},
    items:[
     {
      zh:'新增 Tau 熔城三处赏金阵营（终绽休息室 / 万生巢 90-BF / 长者锈园）与核心掉落展示，补齐佩里塔玄武岩 `MT_CONVOY_DEFENSE`（护送）等新任务类型映射与节点回退兜底。',
      en:'Added Tau Fornax bounty syndicates (Lastbloom Lounge, Manifold 90-BF, Elder Rustgarden) with featured drops, and mapped MT_CONVOY_DEFENSE (Convoy) and additional mission codes with world-nodes fallback.',
     },
    ],
   },
   {
    id:'relic-pricing-and-overlay-ux',
    title:{zh:'遗物覆盖层行情查询、交易交互与安全加固',en:'Relic Pricing, Overlay UX & Security Hardening'},
    items:[
     {
      zh:'优化遗物奖励与整套价格查询：放宽 WFM 行情超时、避免 `/top` 超时后盲目回退全量接口、优先调度奖励卡查询、后台自动补齐官方快照未覆盖的过期遗物条目，并在覆盖层内补充渐进轮询刷新。',
      en:'Improved relic reward and set pricing: raised WFM quote timeout, prevented slow full-book fallbacks after /top timeouts, prioritized reward cards over set lookups, auto-healed stale relic entries missed by the static feed, and added progressive polling in the overlay.',
     },
     {
      zh:'完善交易完成覆盖层自动关闭、采集器 OCR 过滤、SQLite 全表备份恢复以及价格源 / Ordis 沙箱 / 发布校验等多模块安全与稳定性修复。',
      en:'Added trade overlay auto-close, collector OCR self-UI filtering, full-table SQLite backup/restore, and multi-module security and stability fixes across price feeds, Ordis sandbox, and release verification.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.27',
  subtitle:{
   zh:'库存杜卡德计算器与置顶「兑换助手」小窗、WM 实时推荐与虚空商人缺口联动、U45 图鉴/星图/赏金阶段概率更新及三层行情同步与订单价格锁',
   en:'Inventory Ducats Calculator & always-on-top Kiosk HUD, WM Ducanator & Baro deficit sync, U45 catalog/Tau nodes/bounty stage odds, 3-tier Market Edge sync, and order price locks',
  },
  sections:[
   {
    id:'ducats-calculator-and-kiosk-hud',
    title:{zh:'库存杜卡德计算器与置顶「兑换助手」小窗',en:'Inventory Ducats Calculator & Kiosk HUD'},
    items:[
     {
      zh:'库存页新增「杜卡德」分类，直连 Warframe Market 实时杜卡德推荐（近 1 小时 / 近 24 小时），结合制造预留、已挂单、完整套装、收藏与入库保护规则智能排序并按目标配单；低性价比部件支持一键联动右侧交易栏转售白金。',
      en:'Added an inline "Ducats" tab in Inventory powered by live Warframe Market Ducanator data (1h / 24h), smart reserve rules (crafting, listed orders, full sets, favorites, vaulted), optimal target allocation, and one-click WM trade sidebar linkage for high-plat parts.',
     },
     {
      zh:'新增联动虚空商人（Baro Ki’Teer）当期货单自动计算未拥有商品杜卡德缺口，以及全主题自适应的置顶「兑换助手」玻璃小窗（自动逐条复制游戏内中/英文搜索词、大号数量提示与实时库存差值自动核销）。',
      en:'Added live Baro Ki’Teer manifest deficit calculation and a 22-slot theme-adaptive always-on-top Kiosk HUD that auto-copies each item’s Chinese/English in-game search keyword step-by-step and auto-reconciles sold parts from live inventory snapshots.',
     },
    ],
   },
   {
    id:'u45-world-bounties-and-market',
    title:{zh:'U45 图鉴与星图同步、赏金长阶段概率及市场增强',en:'U45 Catalog & Tau Sync, Bounty Stage Odds & Market Upgrades'},
    items:[
     {
      zh:'同步 U45 新增 Prime 与装备/资源图鉴、Tau 星域全能裂缝节点与动态集团每日声望上限，并在赏金面板新增各任务阶段出现概率与长阶段风险评估。',
      en:'Synced Update 45 Prime/equipment/resource catalogs, Tau Omnia fissure nodes, and dynamic syndicate daily standing keys, plus added per-stage encounter probabilities and slow-stage risk indicators in Bounties.',
     },
     {
      zh:'市场模块新增自建 Market Edge 三层行情同步、订单单价锁与偏离保护、非阻塞堆叠式通知以及 Ordis Sentinel / Daklo Rive 伴侣视觉升级。',
      en:'Added 3-tier Market Edge price sync, per-order price locks and drop guards, non-blocking stacked toasts, and upgraded Ordis Sentinel & Cephalon Daklo Rive companion visuals.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.26',
  subtitle:{
   zh:'自动更新代理/直连自动分流与多链路容灾、自定义 AI 接口路径自动规范化与模型列表解析增强',
   en:'Updater Proxy/Direct auto-routing & multi-route failover, plus Custom AI Base URL normalization & broadened /models parsing',
  },
  sections:[
   {
    id:'updater-auto-routing',
    title:{zh:'增量更新自动分流与多链路容灾',en:'Updater Proxy/Direct Auto-Routing & Multi-Route Failover'},
    items:[
     {
      zh:'新增更新链路「自动分流（GitHub / GitLab × 代理 / 直连）」并统一 8 秒探测超时：并发竞速拉取更新清单，块下载支持多路线粘性故障转移，并提供安全白名单化的路由诊断信息。',
      en:'Added automatic Proxy/Direct routing across GitHub and GitLab mirrors with an 8s probe timeout, hedged concurrent manifest fetching, multi-route sticky chunk failover, and allowlisted route diagnostics.',
     },
     {
      zh:'「关于 → 检查更新」检测到新版本后按钮自动切换为「立即更新」，可直接下载、安装并重启，无需手动重新启动应用。',
      en:'About → Check for updates now turns into "Update now" when a new version is available, letting you download, install, and relaunch immediately without restarting manually.',
     },
    ],
   },
   {
    id:'custom-ai-endpoint-normalization',
    title:{zh:'自定义 AI 接口地址规范化与模型拉取兼容',en:'Custom AI Base URL Normalization & Model Fetching'},
    items:[
     {
      zh:'自动剥离粘贴到 API Base URL 中的完整端点后缀（如 `/chat/completions`、`/responses`、`/messages`、`/models`、`/embeddings` 与 Gemini `:generateContent`），并在设置页失焦/提交时自动清理回显，同时兼容已保存配置。',
      en:'Automatically strips pasted full endpoint suffixes (`/chat/completions`, `/responses`, `/messages`, `/models`, `/embeddings`, and Gemini `:generateContent`) from API Base URL across requests, stored profiles, and Settings UI inputs.',
     },
     {
      zh:'OpenAI 兼容接口支持裸域名自动回退探测 `/v1/models`，并扩展企业/MaaS 平台的嵌套 `/models` 响应包络与多种模型 ID 字段解析。',
      en:'Added automatic `/v1/models` fallback for bare-host OpenAI-compatible URLs and broadened `/models` response parsing for nested enterprise/MaaS envelopes and alternative model ID fields.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.24',
  subtitle:{
   zh:'刷取路线双视图（工作流 + 3D 星图导航）、MOD 离线刷取闭环与旧版/瑕变体全站治理、核心稳定性加固',
   en:'Dual-mode Farm Routes (Workflow + 3D Star Chart), MOD offline farm planning & Flawed/Legacy variant cleanup, and P0/P1 core stability fixes',
  },
  sections:[
   {
    id:'farm-routes-3d-starchart',
    title:{zh:'刷取路线双视图（工作流 + 3D 星图导航）',en:'Dual-Mode Farm Routes (Workflow + 3D Star Chart)'},
    items:[
     {
      zh:'重构「规划 → 刷取路线」为可自由切换的「工作流 | 3D 星图」双模式：工作流默认呈现「目标装备 → 缺口清单 → 刷取站点」三列联动，精准拆分游戏内商城星币总图、氏族道场实验室、集团/专属商店、系列任务/接合点与仲裁定位器途径，支持一键跨模式定位 3D 星球、撤销/重做（`Ctrl+Z` / `Ctrl+Y`）与待办 HUD 同步。',
      en:'Rebuilt Planner → Farm Routes with switchable Workflow and 3D Star Chart modes: Workflow delivers a 3-column Targets → Shortfalls → Farming Stops pipeline with accurate Market Credit BP / Clan Dojo Lab / Syndicate Vendor / Quest & Junction source classification, one-click jump to 3D planets, Ctrl+Z/Y undo/redo, and Todo HUD sync.',
     },
     {
      zh:'新增基于 Three.js 的 3D 始源星系星图导航，支持星球自转与星环、平滑 3D 飞入星球节点网络、青蓝呼吸未完成菱形与白点/金色悬停状态、接合点信息条，以及包含场景横幅、阵营徽章、官方敌人等级区间与克制伤害图标的游戏风格任务弹窗。',
      en:'Added a Three.js 3D Origin System Star Chart with rotating textured planets, smooth 3D fly-in camera transitions, breathing cyan target diamonds and white/gold hover states, Junction info bars, and authentic mission hover cards featuring tileset banners, faction emblems, real enemy level ranges, and recommended damage icons.',
     },
    ],
   },
   {
    id:'mod-planner-variants',
    title:{zh:'MOD 离线规划闭环与旧版 / 瑕变体全站治理',en:'MOD Offline Planning Bridge & Flawed / Legacy Variant Cleanup'},
    items:[
     {
      zh:'修复未同步游戏库存时「MOD 规划」点选「未拥有 / 尚未满级」变成 `0 MOD` 的问题，开启离线刷取规划模式并新增 5 类获取途径快捷筛选与卡片掉落预览；全面打通 `MOD 规划 ↔ 刷取路线` 一键送入与状态回显。',
      en:'Fixed MOD Planner returning 0 MODs for Not owned / Not maxed when inventory is unsynced by enabling offline planning mode, added 5 acquisition source filters and per-card drop previews, and bridged MOD Planner cards, ModDetails, and Upgrade Plan directly into Farm Routes.',
     },
     {
      zh:'全站区分并去重 258 条旧版及「瑕（破损）」重名 MOD 变体：全局命名自动标注 `（瑕）` / `（旧版）`，刷取路线、MOD 规划与配卡器默认屏蔽不可获取旧卡且不展示伪造掉落，市场交易按名解析永远优先匹配常规可交易 MOD。',
      en:'Classified and deduplicated 258 Flawed / Legacy duplicate MOD variants app-wide: added explicit (Flawed) / (Legacy) suffixes globally, filtered unobtainable variants out of Farm Routes, MOD Planner, and Loadout Builder, and hardened market name resolution to always prefer standard tradable MODs.',
     },
    ],
   },
   {
    id:'wave3-core-stability',
    title:{zh:'Ordis AI、市场交易与 Rust 后端稳定性加固',en:'Ordis AI, Market Trading & Rust Backend Hardening'},
    items:[
     {
      zh:'集中修复 Ordis AI 代理/会话/语音/记忆/MCP、市场批量改价与交易归因、紫卡库存与世界事件通知、待办 HUD 与前端主题动效一致性等多项 P0/P1 根因问题，并补齐 503 项全量资源索引与铸造项覆盖。',
      en:'Resolved P0/P1 root causes across Ordis AI proxy/sessions/voice/memory/MCP, market bulk pricing and trade attribution, riven inventory, world notifications, Todo HUD, and theme motion token compliance, alongside refreshing the 503-resource index.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.23',
  subtitle:{
   zh:'可管理动效主题系统与 11 套现代桌面主题、全站 UI/UX 统一治理、Ordis Gemini 语音引擎与 MOD 详情重构',
   en:'Manageable motion theme studio & 11 modern desktop themes, UI/UX unification, Ordis Gemini voice engine & redesigned MOD details',
  },
  sections:[
   {
    id:'theme-motion-studio',
    title:{zh:'可管理动效主题系统与现代桌面预设',en:'Manageable Motion Studio & Modern Desktop Themes'},
    items:[
     {
      zh:'推出全新「动效工作室」与三模式动效治理（跟随主题 / 全局自定义锁定 / 全局减少动效）：拆分为悬停浮起、数字滚动、页面转场、环境模糊与图表动画 5 条独立开关，支持 0.60x–1.50x 速率微调、系统减弱动效覆盖开关、悬浮实时预览台，并跨窗口同步且随本地 `.alecatheme` 预设无损保存。',
      en:'Introduced the Motion Studio with 3-mode governance (Follow Theme / Custom Lock / Reduced), 5 independent channels (hover lift, rolling numbers, page/modal transitions, ambient blur, chart animations), 0.60x–1.50x speed scaling, OS reduced-motion toggle, live hover preview stage, cross-window sync, and lossless Rust `.alecatheme` persistence.',
     },
     {
      zh:'重构内置主题为 11 套克制的现代桌面软件风格（8 深色：Aleca 原版、Discord 炭灰、Linear 线性石墨、GitHub 午夜蓝、Nord 北欧岩灰、Catppuccin 摩卡、Everforest 玉石森绿、OLED 纯黑高对比；3 浅色：羊皮纸浅色、GitHub 日间浅色、Discord 浅灰），全部通过 WCAG AA 对比度校验并配套专属动效曲线。',
      en:'Curated 11 WCAG AA modern desktop themes (8 dark: Aleca Default, Discord Ash, Linear Graphite, GitHub Midnight, Nord Slate, Catppuccin Mocha, Everforest Jade, OLED Obsidian HC; 3 light: Warm Paper, GitHub Daylight, Discord Light), each paired with a tailored motion profile.',
     },
     {
      zh:'修复自定义主题样式表懒加载导致冷启动与子窗口不生效的底层问题（同时保留透明游戏浮层保护），并修复导入浅色 `.alecatheme` 主题时边框与次级文本硬编码深色的显示缺陷。',
      en:'Fixed eager cold-start loading of custom theme stylesheets across main and overlay windows (preserving transparent overlay backgrounds) and derived light-compatible border/muted tokens when importing light `.alecatheme` files.',
     },
    ],
   },
   {
    id:'uiux-unification',
    title:{zh:'全站 UI/UX 一致性治理',en:'App-Wide UI/UX Consistency Overhaul'},
    items:[
     {
      zh:'清零遗留原生下拉框、设置页硬编码青色、极端 z-index 层级冲突，以及绕过动效开关的硬编码模糊与悬停位移规则；统一 42+ 弹窗/抽屉的响应式动效、Esc 关闭与焦点管理，并提升区域截图弹窗层级避免被桌宠遮挡。',
      en:'Eliminated remaining native select dropdowns, hardcoded cyan styles in Settings, extreme z-index literals, and un-tokenized blur/hover-lift rules; unified reactive motion, Escape handling, and focus management across 42+ modals/popovers and raised the region-snip overlay above companion widgets.',
     },
    ],
   },
   {
    id:'ordis-gemini-voice-and-mod-details',
    title:{zh:'Ordis Gemini 语音引擎与 MOD 详情重构',en:'Ordis Gemini Voice Engine & Redesigned MOD Details'},
    items:[
     {
      zh:'Ordis 语音设置新增 Google Gemini TTS（`gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts` 与多预置声线）及 `gemini-3.5-transcribe` 语音识别支持，可直接复用已配置的 Google API Key。',
      en:'Added Google Gemini TTS (`gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts` with prebuilt voices) and `gemini-3.5-transcribe` STT support in Ordis Voice Settings, reusing existing Google API keys.',
     },
     {
      zh:'重构 MOD 规划器详情弹窗：支持按等级滑动预览属性、实时展示升级内融核心与星币消耗、完整中文化分类/稀有度/掉落来源，并接入 WM 行情与问 Ordis 快捷入口；赏金页面统一为共享搜索框组件。',
      en:'Redesigned the MOD Planner detail modal with per-rank effect preview, live Endo/Credits upgrade costs, localized categories/rarities/drop locations, and quick Warframe.Market / Ask Ordis actions; unified Bounties onto the shared SearchInput component.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.22',
  subtitle:{
   zh:'批量上架与市场自动在线重构、遗物/交易价格统一取整与纪元 OCR 修复、多角色 Rive 伴侣及 Ordis 助手升级',
   en:'Bulk listing & auto-presence overhaul, unified integer relic/trade pricing & era OCR fix, multi-character Rive companions & Ordis upgrades',
  },
  sections:[
   {
    id:'bulk-listing-market-presence',
    title:{zh:'批量上架、市场改价与 WM 自动在线重构',en:'Bulk Listing, Market Repricing & WM Auto-Presence Overhaul'},
    items:[
     {
      zh:'重构「库存 → 批量上架」交互与风控：行内修改单价/数量不再失焦跳行或回落 1P；支持高价值优先排序、单品级库存守卫、原隐藏卖单更新时自动公开并提示；库存账号与市场账号同名时免除重复勾选确认，隐藏内部订单 ID，并在提交完成后实时刷新每条挂单状态、提供「重新核价下一批」快捷操作。',
      en:'Overhauled Inventory Bulk Listing with stable draft-backed inline editing (no blur/row jump or 1P fallback), value-first capping, per-item inventory guards, auto-unhiding of updated hidden sell orders, automatic same-account confirmation, clean status badges without raw ObjectIds, and live post-submit refresh with one-click next-batch re-quoting.',
     },
     {
      zh:'全面修复 Warframe.Market 自动在线/离线状态：自动指令超时/拒绝改为指数退避不再高频重试，系统休眠唤醒与游戏启停后立即重连，退出客户端前优雅切换为隐身并关闭连接；手动或通过 Ordis 切换在线状态同步持久化，并加入游戏进程退出防抖避免短暂重启误切离线。',
      en:'Fixed Warframe.Market Auto presence across reconnect, sleep/wake, and shutdown: exponential backoff on rejected/timed-out Auto commands, instant wake/game-change reconnect, graceful invisible+close on app exit, synced manual/Ordis status persistence, and 10s process-exit debounce.',
     },
     {
      zh:'统一市场竞争参考价引擎：「市场 → 批量改价」在中文与英文模式下一致启用深度卖墙与防低价钓鱼单过滤；「我的订单」对比与改价排除自身挂单并区分买/卖双侧行情；遗物与未开紫卡交易抽屉默认预填实时建议价且支持强制刷新；套装页面正确同步当前市场平台。',
      en:'Unified depth-aware competitive pricing across locales in Market Bulk, excluded own orders and separated buy/sell reference pricing in My Orders, auto-prefilled suggested prices with force-refresh in Relic/Veiled Riven trade drawers, and wired live account platform into Inventory Sets.',
     },
    ],
   },
   {
    id:'relic-ocr-pricing-integer',
    title:{zh:'遗物识别、价格校准与整数展示',en:'Relic Era OCR, Unified Pricing & Integer Display'},
    items:[
     {
      zh:'修复星图选遗物残留上一局纪元的问题并适配 Legacy / Custom 菜单缩放的标题 OCR 裁剪（补齐繁体纪元别名），保证无尽裂缝波次间与星图选核桃的推荐准确度。',
      en:'Fixed stale relic era carryover when picking relics from the Star Chart and added Legacy/Custom UI scale-aware title OCR cropping (including Traditional Chinese era aliases) while keeping endless fissure between-wave detection accurate.',
     },
     {
      zh:'统一 Ordis 裂隙推荐与悬浮遗物价格板的白金估价口径，修复悬浮遗物价格板偶发无法被外部截图工具捕获的问题，并将遗物卡片、升级表、交易侧栏与套装页白金单价统一取整，消除非整数小数显示。',
      en:'Aligned Ordis fissure recommendations with the relic overlay pricing model, fixed screenshot capture visibility for the relic overlay, and rounded platinum prices consistently across relic cards, upgrade tables, trade sidebars, and sets.',
     },
    ],
   },
   {
    id:'companions-ordis-loadout',
    title:{zh:'多角色 Rive 伴侣、Ordis 助手与配装/收集体验',en:'Multi-Character Rive Companions, Ordis Copilot & Loadout Builder'},
    items:[
     {
      zh:'新增多角色 Rive 桌宠切换与注册表，支持 Ordis Sentinel、中枢达克洛（Cephalon Daklo）、经典中枢 Ordis 与大飞鱼女仆（Dafeiyu Maid），并优化原版口吻的铸造厂完工轮换播报。',
      en:'Added multi-character Rive companion switching (Ordis Sentinel, Cephalon Daklo, Classic Cephalon Ordis, and Dafeiyu Maid) along with authentic rotating Foundry completion lines.',
     },
     {
      zh:'新增配装构建器（Loadout Builder）、Ordis 风格学习本（Style Book）、AgentNative 隔离沙箱与执行回执，并补全资源索引、铸造部件获取指引与多项安全及界面稳定性修复。',
      en:'Added the Loadout Builder, Ordis Style Book, AgentNative sandbox & action receipts, expanded resource/foundry acquisition indexing, and shipped broad security and UI stability fixes.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.20',
  subtitle:{
   zh:'Ordis Rive 修复与库存扫描校准、Gemini 错误诊断与重试修复、图鉴资源外置分包及 4 并发极速增量更新',
   en:'Ordis Rive CSP fix & inventory scan calibration, Gemini error diagnostics & retry fix, external reference artwork pack & 4-way parallel updater',
  },
  sections:[
   {
    id:'ordis-rive-csp-chatter',
    title:{zh:'Ordis Rive 修复与库存扫描校准',en:'Ordis Rive CSP Fix & Inventory Scan Calibration'},
    items:[
     {
      zh:'修复 Tauri CSP `img-src` 缺少 `blob:` 导致 Ordis Sentinel Rive 内嵌 11 张部件与货币贴图被拦截、回退至旧静态图的问题，正式安装包现可完整呈现全部 Rive 骨骼演出与道具杂耍/投篮动画。',
      en:'Added `blob:` to Tauri CSP `img-src` so all 11 embedded part & currency textures inside `ordis-sentinel.riv` decode cleanly in release builds instead of falling back to the legacy static avatar.',
     },
     {
      zh:'校准 Ordis 库存同步扫描播报：区分普通道具（蓝图/MOD/赋能/遗物/装备）与大宗资源及货币堆叠，不再将合金板、赤毒等资源增量误报为大量新增道具。',
      en:'Calibrated Ordis inventory scan chatter to separate discrete items (blueprints, mods, arcanes, relics, gear) from bulk resource/currency stacks so Alloy Plate or Kuva gains are not misreported as hundreds of new items.',
     },
     {
      zh:'修复铸造厂完工提醒偶尔只显示通用 `"Blueprint"` 或遗漏同批完成道具的问题：补充晶体/基因模板/武器部件的官方中英文命名解析，并支持一次汇总播报多件同时完工的道具。',
      en:'Fixed Foundry completion alerts showing generic `"Blueprint"` or dropping simultaneous completions: now resolves official EN/ZH names for Focus Lenses, templates, and weapon parts and summarizes multi-item completion batches.',
     },
    ],
   },
   {
    id:'ai-diagnostics-retry',
    title:{zh:'AI 助手与 Gemini 错误诊断 / 重试修复',en:'AI Copilot & Gemini Error Diagnostics / Retry Fix'},
    items:[
     {
      zh:'消除 Vercel AI SDK 内置重试与外层重试叠加导致的 6 倍请求放大风暴（改为单层精准退避，不对硬性配额不足重试），降低触发 Gemini 免费版 RPM/TPM 限流的概率。',
      en:'Eliminated the 6x double-retry amplification between AI SDK and outer stream handling (single backoff pass, skipping hard quota exhaustion) to avoid burning Gemini free-tier RPM/TPM limits.',
     },
     {
      zh:'完整解包 `AI_RetryError` 底层状态码与上游报错正文，准确区分 Gemini 配额用尽（`limit: 0` / `quota_exceeded`）与临时限流（`503/429`），并在对话错误卡片、悬浮窗快聊与设置页直接展示脱敏后的 HTTP 状态码和原始报错详情（支持一键复制详情）。',
      en:'Unwrapped underlying `AI_RetryError` status codes and upstream response bodies to distinguish Gemini quota exhaustion (`limit: 0`) from transient `503/429` limits, displaying sanitized HTTP status codes and raw error details with one-click copy.',
     },
    ],
   },
   {
    id:'reference-pack-parallel-updater',
    title:{zh:'图鉴资源外置分包与极速增量更新',en:'External Reference Pack & 4-Way Parallel Updater'},
    items:[
     {
      zh:'新增无锁索引打包格式 `helper/reference-assets.pak`（`TLPK0001`），将约 248 MB 不变 Warframe 图鉴与集团资源从主程序外置，大幅缩减 `myframe-desktop.exe` 体积及后续增量热更新下载量。',
      en:'Externalized ~248 MB of immutable Warframe reference and syndicate artwork into lock-free indexed `helper/reference-assets.pak` (`TLPK0001`), dramatically shrinking `myframe-desktop.exe` and future incremental update payloads.',
     },
     {
      zh:'增量更新下载器升级为 4 并发分片 Range 下载（4 MB/片 + 自动重试与主备镜像切换），并优化 GitHub/GitLab 镜像测速排序（GitHub 延迟 >= 800ms 且 GitLab 明显更快时自动优先使用 GitLab 镜像）。',
      en:'Upgraded the incremental updater to 4-way parallel 4 MB HTTP Range chunks with automatic retries/failover and smart GitLab mirror promotion whenever GitHub latency exceeds 800 ms.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.19',
  subtitle:{
   zh:'Ordis Rive 骨骼重制、自定义动作包与语音交互、AI 配卡与助手升级、市场安全加固及全栈性能优化',
   en:'Rebuilt Rive Ordis animations, custom choreography packs & voice interaction, upgraded AI copilot, market security hardening, and full-stack performance tuning',
  },
  sections:[
   {
    id:'ordis-rive-voice-choreo',
    title:{zh:'Ordis 骨骼演出、自定义动作包、语音交互与铸造提醒',en:'Ordis Rive Shows, Custom Choreography, Voice & Foundry Alerts'},
    items:[
     {
      zh:'重制 Ordis Sentinel Rive 骨骼演出：新增借用玩家真实白金/杜卡德/Endo/赤毒余额的 8 字杂耍与克隆尼装甲篮筐投篮、撞击屏幕、Nova 虫洞跃迁特效、闲置抽风/心情轮换及战斗阵亡嘲讽/安慰互动，并同步配套程序化音效。',
      en:'Upgraded Ordis Sentinel Rive shows with real-balance Figure-8 currency juggling, Grineer armored hoop dunking, screen bonk, Nova Worm Hole warp, idle glitch/mood rotation, and combat defeat taunt/comfort reactions with synced SFX.',
     },
     {
      zh:'上线三层解耦 AI 动作导演与自定义动作包协议（v1）：常规对话零工具 Schema 污染，支持一句话 AI 编排动作或复制协议给本地 AI 导入/导出 JSON，触发自定义多拍演出时自动防打断。',
      en:'Introduced the 3-layer decoupled AI Puppet Director and Choreography Pack Protocol v1 for zero-bloat normal chats, AI-generated or local-AI JSON choreography packs, and uninterrupted multi-beat playback.',
     },
     {
      zh:'新增语音交互与实时铸造厂完成提醒：支持 Whisper 兼容 API 语音转文字（内置一键预设、静音防回声与 60s 保护）以及按需启用的 OpenAI/硅基流动/本地 Fish Speech 神经语音回复与中枢通讯滤波；仅提醒打开软件后新完成的铸造道具，支持按种类过滤与白名单。',
      en:'Added voice interaction (Whisper-compatible STT with presets & safety cap + opt-in OpenAI/SiliconFlow/local Fish Speech TTS with Cephalon comms DSP filter) and live Foundry completion reminders with category filters and whitelist.',
     },
    ],
   },
   {
    id:'ai-copilot-expansion',
    title:{zh:'AI 助手工具扩展与体验升级',en:'AI Copilot Tools & Multi-Profile Enhancements'},
    items:[
     {
      zh:'新增 `manage_loadouts` 配装管理、按需挂载的 `ordis_perform` 表演工具，以及 `market_read` 紫卡检索与 `app_control` 市场在线状态控制，并完善多服务商 DPAPI 密钥隔离、滚动摘要与缺卡采购卡片。',
      en:'Added manage_loadouts CRUD, on-demand ordis_perform, Riven market search, and market status controls alongside multi-profile DPAPI key isolation, rolling summaries, and missing-purchase cards.',
     },
    ],
   },
   {
    id:'perf-market-stability',
    title:{zh:'全栈性能优化与市场 / 更新链路加固',en:'Full-Stack Performance & Market/Updater Hardening'},
    items:[
     {
      zh:'前端接入路由级懒加载、ECharts 按需拆包、上下文切片与按需性能监控 HUD；Rust 后端进一步异步化高频命令并引入目录与 HTTP 客户端缓存。',
      en:'Added route-level lazy loading, tree-shaken ECharts, sliced context providers, an opt-in performance monitor HUD, and further async Rust commands with cached catalog/HTTP clients.',
     },
     {
      zh:'加固 Warframe.market 凭据安全、令牌轮换、紫卡限流与多平台（含 mobile）交易回归修复，并修复增量更新器恢复/回滚路径规范化问题。',
      en:'Hardened Warframe.market credential handling, token rotation, Riven rate limiting, and mobile platform support, plus normalized root paths in the incremental updater rollback flow.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.18',
  subtitle:{
   zh:'全屏桌面独立悬浮 Ordis、中枢工作台升级、顶栏居中快捷搜索、日常周常建议、性能与卡死根因彻底修复',
   en:'Full-desktop floating Ordis window, upgraded Cephalon Workspace, centered titlebar quick jump, Routine Advisor, and startup freeze/performance overhaul',
  },
  sections:[
   {
    id:'ordis-desktop-workspace',
    title:{zh:'独立桌面悬浮 Ordis 与中枢工作台升级',en:'Full-Desktop Floating Ordis & Cephalon Workspace'},
    items:[
     {
      zh:'悬浮 Ordis 升级为独立的透明置顶桌面窗口，可在整个屏幕与多显示器工作区自由悬浮与拖拽，不再局限于主窗口范围内，并支持跨窗口外观实时同步。',
      en:'Upgraded floating Ordis to an independent transparent always-on-top desktop window that floats freely across the full desktop and multi-monitor setups with live cross-window appearance sync.',
     },
     {
      zh:'重构 Ordis 中枢工作台体验，补齐加载态与错误兜底边界，新增日常/周常智能规划建议面板，并统一样式图标与禁用带水印的临时 Rive 资源。',
      en:'Refined the Ordis Cephalon Workspace with loading and error boundaries, added Routine Advisor recommendations, unified icons across surfaces, and removed watermarked Rive fallback playback.',
     },
    ],
   },
   {
    id:'perf-deadlock-csp',
    title:{zh:'主线程死锁、加载卡顿与缩放显示彻底修复',en:'Deadlock, Startup Performance & Zoom Counter Fixes'},
    items:[
     {
      zh:'修复 `ordis_float_show` 同步创建 WebView2 子窗口引发的 Windows 主线程死锁，彻底解决启动后整窗卡死、IPC 超时及 Ordis 页面无限加载问题。',
      en:'Fixed a Windows WebView2 UI-thread deadlock when creating the floating Ordis window from a synchronous Tauri command, resolving app-wide freezes and hung lazy-loaded views.',
     },
     {
      zh:'全面优化首屏加载与稳态占用：后端异步化高频命令并引入目录缓存与 O(N) 制造就绪映射、移除 5 秒行情轮询风暴、将 Ordis 盖板与闲置 SVG 动效改为纯 GPU 合成，显著降低 CPU/GPU 占用。',
      en:'Overhauled startup and steady-state performance with async Rust commands, cached catalog and O(N) crafting readiness, throttled market push instead of 5s polling, cached Intl.Collator sorting, and GPU-composited Ordis idle motion.',
     },
     {
      zh:'修复因内联 `<style>` 触发 Tauri CSP nonce 注入导致顶部缩放数字显示异常（`0123456789...%`）及透明辅助窗口底色泄漏的问题。',
      en:'Removed inline HTML style injection that triggered Tauri CSP nonces and broke rolling zoom counters and transparent overlay backgrounds.',
     },
    ],
   },
   {
    id:'ui-foundry-inventory',
    title:{zh:'快捷搜索置顶居中、铸造厂与库存细节打磨',en:'Titlebar Quick Jump, Foundry & Inventory Polish'},
    items:[
     {
      zh:'将快捷搜索栏（`Ctrl+K`）移至顶部窗口栏正中，提升视觉平衡与触发效率；修复左侧导航栏选中高亮覆盖不全的问题。',
      en:'Moved Quick Jump (Ctrl+K) to the center of the top titlebar and fixed left navigation active highlight coverage.',
     },
     {
      zh:'新获取道具与遗物/库存展示补全具体武器部件名称（如具体枪托、枪管），清理 79 条 `<ARCHWING>` 原始标签与重复前缀，并升级铸造厂筛选、库存安全挂单与单实例切换体验。',
      en:'Qualified newly acquired weapon part names (barrels, stocks, etc.), cleaned 79 raw <ARCHWING> and duplicated prefix labels, and refined Foundry filtering, Inventory trade states, and single-instance switching.',
     },
    ],
   },
  ],
 },
 {
  version:'0.1.17',
  subtitle:{
   zh:'奥迪斯独立设置页、原版蓝晶菱形官方 2.5D 形态、10 类资源入账/消费独立动效、通讯气泡与自主交互动作',
   en:'Dedicated Ordis Settings tab, official Classic Diamond 2.5D rig, 10-kind resource economy reactions, Cephalon comms bubble, and autonomous companion behaviors',
  },
  sections:[
   {
    id:'ordis-dual-forms-settings',
    title:{zh:'奥迪斯双形态原画绑定与独立设置页',en:'Authentic Dual-Form Ordis & Dedicated Settings Tab'},
    items:[
     {
      zh:'新增独立的「设置 → Ordis」标签页，集中管理悬浮伴侣显示开关、位置重置、外观切换、10 类经济反应阈值与 AI 吐槽词库，界面清爽无调试干扰项。',
      en:'Added a dedicated Settings -> Ordis tab organizing companion visibility, position reset, dual-form switching, all 10 economy reaction thresholds, and AI quip pack controls.',
     },
     {
      zh:'原版蓝晶菱形形态基于 Warframe 官方原画重建 2.5D 动态骨骼，叠加实时脉冲光学核心、说话波动传讯环、扫描光束与奥丹·卡里斯绯红裂纹故障特效，与新纪之战猫头鹰守护形态一键切换。',
      en:'Rebuilt Classic Blue Diamond Ordis on official Warframe artwork with a 2.5D animated rig featuring a live pulsing optical core, Cephalon speech wave rings, scan sweeps, and crimson Ordan Karris fracture glitches alongside the New War Sentinel Owl form.',
     },
    ],
   },
   {
    id:'ordis-behaviors-comms',
    title:{zh:'3D 动态转向、自主动作与 Warframe 通讯气泡',en:'3D Dynamic Facing, Autonomous Behaviors & Comms Bubble'},
    items:[
     {
      zh:'悬浮奥迪斯支持随光标 3D 翻面转向（带防抖迟滞），并新增东张西望、微跳巡逻、扫描光束、说话点头、打盹惊醒、旋转撒花、三段戳击故障爆发与拖拽惯性倾斜等自主动作。',
      en:'Floating Ordis now smoothly turns in 3D toward the cursor with anti-jitter hysteresis and performs autonomous behaviors including look-around, patrol hop, scan beam, chatter bob, doze & startle wake, spin joy, 3-stage poke glitch, and drag inertia.',
     },
     {
      zh:'升级 Warframe 中枢通讯风格聊天气泡，内置实时 4 柱青色声波动画、高区分度双语吐槽词库以及滚动余额数字展示。',
      en:'Upgraded the chat bubble to a Warframe Cephalon transmission style with live 4-bar cyan voice waveforms, bilingual Ordis quips, and rolling balance counters.',
     },
    ],
   },
   {
    id:'ordis-economy-reactions',
    title:{zh:'10 类资源入账与消费高区分度动画',en:'High-Contrast 10-Kind Gain & Spend Economy Reactions'},
    items:[
     {
      zh:'完整覆盖白金、Endo、生息精华、赤毒的入账与消费，以及杜卡德支出与阿耶换遗物共 10 类反应，统一采用游戏原版资源图标与 GPU 合成动效，并完整支持减少动效模式。',
      en:'Expanded silent visual reactions to all 10 gain and spend events across Platinum, Endo, Vitus Essence, Kuva, Ducats, and Aya-to-Relic exchanges using authentic Warframe icons, GPU-composited motion, and full Reduce Motion compliance.',
     },
     {
      zh:'为每类消费打造独立动作与视觉语言：白金消费下沉心疼落币、Endo 消耗垂直电青聚变光柱、生息精华金白圣光升华、赤毒洗卡绯红高压旋涡、杜卡德侧向金潮倾泻、阿耶两拍虚空嬗变出原版遗物。',
      en:'Crafted distinct silhouettes and choreography per spend type: sinking Platinum coin drop, vertical cyan Endo fusion columns, ascending gold-white Vitus rays, scarlet Kuva vortex tornado, sideways Orokin Ducat fountain, and 2-beat Aya-to-Void-Relic transmutation.',
     },
    ],
   },
  ],
 },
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
 const motion = useMotion(); const {reduced} = motion;
 const root=useRef<HTMLElement>(null);
 useEscapeHandler(true,onClose);
 useFocusTrap(true,root);
 const activeVersion=version?.trim()||CHANGELOG_RELEASES[0]?.version||'0.1.15';
 return createPortal(
  <m.div className="changelogModalShade" {...modalBackdropProps(motion)} onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}>
   <m.section
    ref={root}
    tabIndex={-1}
    className="changelogModal"
    {...modalPanelProps(motion)}
    role="dialog"
    aria-modal="true"
    aria-labelledby="changelogModalTitle"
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
