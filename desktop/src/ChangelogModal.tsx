import {useEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {useEscapeHandler} from './escapeStack';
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
 const root=useRef<HTMLElement>(null);
 useEscapeHandler(true,onClose);
 useEffect(()=>{
  const before=document.activeElement as HTMLElement|null;
  root.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  return()=>{
   if(before?.isConnected)before.focus();
  };
 },[]);
 const activeVersion=version?.trim()||CHANGELOG_RELEASES[0]?.version||'0.1.14';
 return createPortal(
  <div className="changelogModalShade" onMouseDown={event=>{if(event.target===event.currentTarget)onClose();}}>
   <section
    ref={root}
    className="changelogModal"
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
   </section>
  </div>,
  document.body,
 );
}
