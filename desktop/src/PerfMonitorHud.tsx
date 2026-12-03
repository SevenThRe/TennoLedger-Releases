import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { formatPerfReportJson } from './perfMonitorModel';
import {
  getPerfSnapshot,
  resetPerfMonitor,
  setPerfMonitorEnabled,
  subscribePerfMonitor,
} from './perfMonitor';
import './perfMonitor.css';

export default function PerfMonitorHud() {
  const snapshot = useSyncExternalStore(subscribePerfMonitor, getPerfSnapshot, getPerfSnapshot);
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const [collapsed, setCollapsed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!snapshot.enabled || typeof document === 'undefined') return null;

  const healthLabel =
    snapshot.health === 'good'
      ? L('流畅', 'Smooth')
      : snapshot.health === 'warn'
        ? L('轻微波动', 'Warm')
        : L('卡顿', 'Jank');

  const copyJson = () => {
    const text = formatPerfReportJson(snapshot);
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  };

  return createPortal(
    <aside
      className={`perfMonitorHud is-${snapshot.health}${collapsed ? ' is-collapsed' : ''}`}
      aria-label={L('实时性能监控', 'Performance Monitor HUD')}
    >
      <header className="perfMonitorHeader">
        <span className={`perfMonitorBadge is-${snapshot.health}`}>{healthLabel}</span>
        <strong>
          {snapshot.frames.fps > 0 ? `${snapshot.frames.fps} FPS` : '— FPS'} · p95 {snapshot.frames.p95Ms}ms
        </strong>
        <div className="perfMonitorActions">
          <button
            type="button"
            title={collapsed ? L('展开详情', 'Expand') : L('收起', 'Collapse')}
            onClick={() => setCollapsed(v => !v)}
          >
            {collapsed ? '▾' : '▴'}
          </button>
          <button
            type="button"
            title={L('关闭性能悬浮窗', 'Close monitor')}
            aria-label={L('关闭性能悬浮窗', 'Close monitor')}
            onClick={() => setPerfMonitorEnabled(false)}
          >
            ×
          </button>
        </div>
      </header>
      {!collapsed && (
        <div className="perfMonitorBody">
          <div className="perfMonitorGrid">
            <div>
              <span>{L('长任务 (>50ms)', 'Long Tasks')}</span>
              <b>
                {snapshot.longTaskCount} (max {snapshot.maxLongTaskMs}ms)
              </b>
            </div>
            <div>
              <span>{L('掉帧 (>20ms)', 'Frames >20ms')}</span>
              <b>
                {snapshot.frames.over20ms}/{snapshot.frames.sampleCount}
              </b>
            </div>
            <div>
              <span>{L('交互延迟峰值', 'Max INP')}</span>
              <b>{snapshot.maxInteractionMs}ms</b>
            </div>
            <div>
              <span>{L('DOM / 内存', 'DOM / Heap')}</span>
              <b>
                {snapshot.domNodes}
                {snapshot.jsHeapUsedMb !== null ? ` · ${snapshot.jsHeapUsedMb}MB` : ''}
              </b>
            </div>
          </div>

          {snapshot.reactCommits.length > 0 && (
            <div className="perfMonitorSection">
              <div className="perfMonitorSectionTitle">{L('React 渲染热点', 'React Commits')}</div>
              <ul>
                {snapshot.reactCommits.slice(0, 4).map(item => (
                  <li key={item.id}>
                    <span>{item.id}</span>
                    <b>
                      {item.commits}× · max {item.maxMs}ms
                    </b>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {snapshot.resourceLoads.length > 0 && (
            <div className="perfMonitorSection">
              <div className="perfMonitorSectionTitle">{L('静态数据加载', 'Static JSON')}</div>
              <ul>
                {snapshot.resourceLoads.slice(0, 4).map(item => (
                  <li key={item.url}>
                    <span>{item.url}</span>
                    <b>{item.maxMs}ms</b>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {snapshot.ipcStats.length > 0 && (
            <div className="perfMonitorSection">
              <div className="perfMonitorSectionTitle">{L('Rust IPC 耗时', 'Rust IPC')}</div>
              <ul>
                {snapshot.ipcStats.slice(0, 4).map(item => (
                  <li key={item.command}>
                    <span>{item.command}</span>
                    <b>
                      avg {item.avgMs}ms · max {item.maxMs}ms
                    </b>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <footer className="perfMonitorFooter">
            <button type="button" onClick={resetPerfMonitor}>
              {L('重置', 'Reset')}
            </button>
            <button type="button" onClick={copyJson}>
              {copied ? L('已复制 JSON', 'Copied') : L('复制报告', 'Copy JSON')}
            </button>
          </footer>
        </div>
      )}
    </aside>,
    document.body,
  );
}
