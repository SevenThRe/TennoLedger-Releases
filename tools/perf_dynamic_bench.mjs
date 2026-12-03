#!/usr/bin/env node
/**
 * perf_dynamic_bench.mjs — Automated Chromium CDP Performance Profiler & Benchmark for TennoLedger.
 * Requires Node.js >= 22.6 (built-in fetch + WebSocket) and local Chrome or Edge.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(REPO_ROOT, 'desktop');

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function findBrowserExecutable() {
  const envPath = process.env.TENNOLEDGER_BROWSER_BIN;
  if (envPath && fs.existsSync(envPath)) return envPath;
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
          path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
          path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium-based browser (Chrome or Edge) found.');
}

function findFreePort(startPort) {
  return new Promise((resolve, reject) => {
    const tryPort = port => {
      const srv = net.createServer();
      srv.once('error', () => {
        if (port > startPort + 100) reject(new Error('No free port found'));
        else tryPort(port + 1);
      });
      srv.once('listening', () => {
        srv.close(() => resolve(port));
      });
      srv.listen(port, '127.0.0.1');
    };
    tryPort(startPort);
  });
}

function killPidTree(pid) {
  if (!pid || typeof pid !== 'number') return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
  }
}

async function waitForHttp(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url} (${lastErr})`);
}

async function getPageWsUrl(cdpPort) {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!res.ok) throw new Error(`CDP target list failed: HTTP ${res.status}`);
  const targets = await res.json();
  const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('No open CDP page target found');
  return page.webSocketDebuggerUrl;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 10_000);
      this.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.addEventListener('error', evt => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${evt.message || 'connect failed'}`));
      });
    });
    this.ws.addEventListener('message', evt => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method}`));
      }, 25_000);
      this.pending.set(id, {
        resolve: res => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: err => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

async function evalInPage(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) {
    const text =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      'Page evaluation error';
    throw new Error(text);
  }
  return res.result?.value;
}

function toMetricMap(metrics) {
  const out = {};
  for (const m of metrics || []) {
    out[m.name] = m.value;
  }
  return out;
}

function diffMetrics(before, after) {
  const num = key => Math.round(((after[key] ?? 0) - (before[key] ?? 0)) * 1000 * 100) / 100;
  return {
    scriptMs: num('ScriptDuration'),
    layoutMs: num('LayoutDuration'),
    recalcStyleMs: num('RecalcStyleDuration'),
    taskMs: num('TaskDuration'),
    endNodes: Math.round(after.Nodes ?? 0),
    endHeapMb: Math.round(((after.JSHeapUsedSize ?? 0) / (1024 * 1024)) * 100) / 100,
    endListeners: Math.round(after.JSEventListeners ?? 0),
  };
}

const INJECTED_TELEMETRY = `(() => {
  try {
    localStorage.setItem('myframe.welcome.seen.v1', '1');
  } catch {}

  const state = {
    fcpMs: null,
    longTasks: [],
    layoutShiftScore: 0,
    events: [],
    rafFrames: [],
    rafRunning: false,
    rafId: 0,
    lastRafTs: 0,
    mutations: 0,
    mutationObserver: null,
  };

  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint' && state.fcpMs === null) {
          state.fcpMs = entry.startTime;
        }
      }
    }).observe({ type: 'paint', buffered: true });
  } catch {}

  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        state.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {}

  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) state.layoutShiftScore += entry.value || 0;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}

  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        state.events.push({ name: entry.name, duration: entry.duration });
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  } catch {}

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return Math.round(sorted[idx] * 100) / 100;
  }

  window.__PERF_BENCH__ = {
    resetWindow() {
      state.longTasks = [];
      state.events = [];
      state.rafFrames = [];
      state.mutations = 0;
    },
    startRaf() {
      if (state.rafRunning) return;
      state.rafRunning = true;
      state.rafFrames = [];
      state.lastRafTs = performance.now();
      const step = ts => {
        if (!state.rafRunning) return;
        const dt = ts - state.lastRafTs;
        state.lastRafTs = ts;
        if (dt > 0 && dt < 2000) state.rafFrames.push(dt);
        state.rafId = requestAnimationFrame(step);
      };
      state.rafId = requestAnimationFrame(step);
    },
    stopRaf() {
      state.rafRunning = false;
      if (state.rafId) cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    },
    startMutations() {
      state.mutations = 0;
      if (state.mutationObserver) state.mutationObserver.disconnect();
      state.mutationObserver = new MutationObserver(records => {
        state.mutations += records.length;
      });
      if (document.documentElement) {
        state.mutationObserver.observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      }
    },
    stopMutations() {
      if (state.mutationObserver) {
        state.mutationObserver.disconnect();
        state.mutationObserver = null;
      }
    },
    readWindow() {
      const lt = state.longTasks;
      const tbtMs = lt.reduce((sum, x) => sum + Math.max(0, x.duration - 50), 0);
      const maxLt = lt.reduce((m, x) => Math.max(m, x.duration), 0);
      const sortedFrames = [...state.rafFrames].sort((a, b) => a - b);
      const avgFrameMs = sortedFrames.length
        ? sortedFrames.reduce((a, b) => a + b, 0) / sortedFrames.length
        : 0;
      const maxEventMs = state.events.reduce((m, e) => Math.max(m, e.duration), 0);
      const resources = performance.getEntriesByType('resource').map(r => ({
        name: r.name.replace(/^https?:\\/\\/[^/]+/, ''),
        type: r.initiatorType,
        durationMs: Math.round(r.duration * 100) / 100,
        encodedKb: Math.round(((r.encodedBodySize || 0) / 1024) * 10) / 10,
        decodedKb: Math.round(((r.decodedBodySize || 0) / 1024) * 10) / 10,
      }));
      return {
        fcpMs: state.fcpMs !== null ? Math.round(state.fcpMs * 100) / 100 : null,
        cls: Math.round(state.layoutShiftScore * 10000) / 10000,
        longTaskCount: lt.length,
        maxLongTaskMs: Math.round(maxLt * 100) / 100,
        tbtMs: Math.round(tbtMs * 100) / 100,
        maxEventMs: Math.round(maxEventMs * 100) / 100,
        mutations: state.mutations,
        frames: {
          count: sortedFrames.length,
          avgMs: Math.round(avgFrameMs * 100) / 100,
          fps: avgFrameMs > 0 ? Math.round((1000 / avgFrameMs) * 10) / 10 : 0,
          p50Ms: percentile(sortedFrames, 0.5),
          p95Ms: percentile(sortedFrames, 0.95),
          p99Ms: percentile(sortedFrames, 0.99),
          over20ms: sortedFrames.filter(d => d > 20).length,
          over50ms: sortedFrames.filter(d => d > 50).length,
        },
        resourceCount: resources.length,
        totalResourceDecodedKb: Math.round(resources.reduce((s, r) => s + r.decodedKb, 0) * 10) / 10,
        topSlowResources: [...resources].sort((a, b) => b.durationMs - a.durationMs).slice(0, 8),
      };
    },
  };
})();`;

async function waitForSelector(cdp, selector, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await evalInPage(cdp, `Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (ok) return true;
    await sleep(100);
  }
  return false;
}

async function runBench({ port, cdpPort }) {
  const distIndex = path.join(DESKTOP_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error(`desktop/dist/index.html not found. Run 'npm run build' in desktop/ first.`);
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tennoledger-perf-'));
  const profileDir = path.join(runDir, 'chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const browserBin = findBrowserExecutable();
  let serverProc = null;
  let browserProc = null;
  let cdp = null;

  try {
    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProc = spawn(
      npxBin,
      ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      {
        cwd: DESKTOP_DIR,
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const baseUrl = `http://127.0.0.1:${port}`;
    await waitForHttp(`${baseUrl}/`, 20_000);

    browserProc = spawn(
      browserBin,
      [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--no-proxy-server',
        '--remote-allow-origins=*',
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'ignore'] },
    );

    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
    const wsUrl = await getPageWsUrl(cdpPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Performance.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECTED_TELEMETRY });

    // Scenario 1: Startup
    const navStart = performance.now();
    await cdp.send('Page.navigate', { url: `${baseUrl}/` });
    const cardsMounted = await waitForSelector(cdp, '.itemGrid > .itemCard', 20_000);
    if (!cardsMounted) throw new Error('Timed out waiting for Foundry .itemCard elements to render');
    await sleep(600);
    const startupTotalMs = Math.round((performance.now() - navStart) * 100) / 100;
    const startupPerf = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    const startupWin = await evalInPage(cdp, 'window.__PERF_BENCH__.readWindow()');

    // Scenario 2: Idle 5s on Foundry
    await evalInPage(cdp, 'window.__PERF_BENCH__.resetWindow(); window.__PERF_BENCH__.startRaf(); window.__PERF_BENCH__.startMutations();');
    const idleBefore = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    await sleep(5000);
    const idleAfter = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    await evalInPage(cdp, 'window.__PERF_BENCH__.stopRaf(); window.__PERF_BENCH__.stopMutations();');
    const idleWin = await evalInPage(cdp, 'window.__PERF_BENCH__.readWindow()');

    // Scenario 3: Search typing latency ("prime", clear, "战甲")
    await evalInPage(cdp, `(() => {
      window.__PERF_BENCH__.resetWindow();
      window.__PERF_BENCH__.startRaf();
      const input = document.querySelector('.catalogSearch input');
      if (!input) throw new Error('Search input not found');
      input.focus();
    })()`);
    const searchBefore = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    const typeLatencies = [];

    const typeString = async text => {
      for (const ch of text) {
        const t0 = performance.now();
        await cdp.send('Input.insertText', { text: ch });
        await evalInPage(cdp, 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
        typeLatencies.push(Math.round((performance.now() - t0) * 100) / 100);
        await sleep(60);
      }
    };

    await typeString('prime');
    await sleep(250);
    // Clear input via clear button or keyboard
    await evalInPage(cdp, `(() => {
      const btn = document.querySelector('.catalogSearch button[aria-label]');
      if (btn) btn.click();
    })()`);
    await sleep(150);
    await typeString('战甲');
    await sleep(300);
    // Restore clean search state
    await evalInPage(cdp, `(() => {
      const btn = document.querySelector('.catalogSearch button[aria-label]');
      if (btn) btn.click();
    })()`);
    await sleep(200);
    const searchAfter = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    await evalInPage(cdp, 'window.__PERF_BENCH__.stopRaf();');
    const searchWin = await evalInPage(cdp, 'window.__PERF_BENCH__.readWindow()');
    const sortedKeyLat = [...typeLatencies].sort((a, b) => a - b);

    // Scenario 4: Page sweep across main navigation pages
    const sweepTargets = [
      { key: 'inventory', labels: ['库存', 'Inventory'] },
      { key: 'mastery', labels: ['精通助手', 'Mastery helper'] },
      { key: 'market', labels: ['Warframe Market'] },
      { key: 'rivens', labels: ['紫卡', 'Rivens'] },
      { key: 'relic', labels: ['遗物规划', 'Relic planner'] },
      { key: 'planner', labels: ['规划', 'Planner'] },
      { key: 'resources', labels: ['资源', 'Resources'] },
      { key: 'arbitrations', labels: ['仲裁', 'Arbitrations'] },
      { key: 'bounties', labels: ['赏金', 'Bounties'] },
      { key: 'analytics', labels: ['交易分析', 'Trading Analytics'] },
      { key: 'foundry', labels: ['铸造厂', 'Foundry'] },
    ];

    await evalInPage(cdp, 'window.__PERF_BENCH__.resetWindow(); window.__PERF_BENCH__.startRaf();');
    const sweepBefore = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    const pageTimings = [];
    let peakHeapMb = 0;
    let peakNodes = 0;

    for (const target of sweepTargets) {
      const t0 = performance.now();
      const clicked = await evalInPage(
        cdp,
        `(() => {
          const labels = ${JSON.stringify(target.labels)};
          const buttons = Array.from(document.querySelectorAll('aside.navigationV3 button.navItem'));
          const btn = buttons.find(b => {
            const title = (b.getAttribute('title') || '').trim();
            const text = (b.textContent || '').trim();
            return labels.some(l => title === l || text.includes(l));
          });
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
      );
      if (!clicked) {
        pageTimings.push({ page: target.key, skipped: true, ms: 0 });
        continue;
      }
      await evalInPage(cdp, 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      await sleep(180);
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      const snap = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
      const heapMb = Math.round(((snap.JSHeapUsedSize ?? 0) / (1024 * 1024)) * 100) / 100;
      const nodes = Math.round(snap.Nodes ?? 0);
      if (heapMb > peakHeapMb) peakHeapMb = heapMb;
      if (nodes > peakNodes) peakNodes = nodes;
      pageTimings.push({ page: target.key, skipped: false, ms, nodes, heapMb });
    }
    const sweepAfter = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    await evalInPage(cdp, 'window.__PERF_BENCH__.stopRaf();');
    const sweepWin = await evalInPage(cdp, 'window.__PERF_BENCH__.readWindow()');

    // Scenario 5: Grid scroll on Foundry
    await waitForSelector(cdp, '.itemGrid > .itemCard', 10_000);
    await sleep(200);
    await evalInPage(cdp, 'window.__PERF_BENCH__.resetWindow(); window.__PERF_BENCH__.startRaf();');
    const scrollBefore = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    for (let step = 0; step < 12; step++) {
      await evalInPage(
        cdp,
        `(() => {
          const el = document.querySelector('.collectionWorldMain') || document.querySelector('main');
          if (el) el.scrollTop += 400;
        })()`,
      );
      await sleep(90);
    }
    await sleep(250);
    const scrollAfter = toMetricMap((await cdp.send('Performance.getMetrics')).metrics);
    await evalInPage(cdp, 'window.__PERF_BENCH__.stopRaf();');
    const scrollWin = await evalInPage(cdp, 'window.__PERF_BENCH__.readWindow()');

    return {
      timestamp: new Date().toISOString(),
      browser: path.basename(browserBin),
      scenarios: {
        startup: {
          totalMs: startupTotalMs,
          fcpMs: startupWin.fcpMs,
          cls: startupWin.cls,
          longTaskCount: startupWin.longTaskCount,
          maxLongTaskMs: startupWin.maxLongTaskMs,
          tbtMs: startupWin.tbtMs,
          scriptMs: Math.round((startupPerf.ScriptDuration ?? 0) * 1000 * 100) / 100,
          layoutMs: Math.round((startupPerf.LayoutDuration ?? 0) * 1000 * 100) / 100,
          recalcStyleMs: Math.round((startupPerf.RecalcStyleDuration ?? 0) * 1000 * 100) / 100,
          nodes: Math.round(startupPerf.Nodes ?? 0),
          heapMb: Math.round(((startupPerf.JSHeapUsedSize ?? 0) / (1024 * 1024)) * 100) / 100,
          resourceCount: startupWin.resourceCount,
          totalResourceDecodedKb: startupWin.totalResourceDecodedKb,
          topSlowResources: startupWin.topSlowResources,
        },
        idle_5s: {
          ...diffMetrics(idleBefore, idleAfter),
          mutations: idleWin.mutations,
          longTaskCount: idleWin.longTaskCount,
          tbtMs: idleWin.tbtMs,
          frames: idleWin.frames,
        },
        search_typing: {
          ...diffMetrics(searchBefore, searchAfter),
          keystrokeCount: typeLatencies.length,
          avgKeystrokeMs: typeLatencies.length
            ? Math.round((typeLatencies.reduce((a, b) => a + b, 0) / typeLatencies.length) * 100) / 100
            : 0,
          p95KeystrokeMs: sortedKeyLat.length
            ? sortedKeyLat[Math.min(sortedKeyLat.length - 1, Math.floor((sortedKeyLat.length - 1) * 0.95))]
            : 0,
          maxKeystrokeMs: sortedKeyLat.length ? sortedKeyLat[sortedKeyLat.length - 1] : 0,
          longTaskCount: searchWin.longTaskCount,
          maxLongTaskMs: searchWin.maxLongTaskMs,
          tbtMs: searchWin.tbtMs,
          frames: searchWin.frames,
        },
        page_sweep: {
          ...diffMetrics(sweepBefore, sweepAfter),
          totalSwitchMs: Math.round(pageTimings.reduce((s, p) => s + p.ms, 0) * 100) / 100,
          peakHeapMb,
          peakNodes,
          longTaskCount: sweepWin.longTaskCount,
          maxLongTaskMs: sweepWin.maxLongTaskMs,
          tbtMs: sweepWin.tbtMs,
          pages: pageTimings,
        },
        grid_scroll: {
          ...diffMetrics(scrollBefore, scrollAfter),
          longTaskCount: scrollWin.longTaskCount,
          maxLongTaskMs: scrollWin.maxLongTaskMs,
          tbtMs: scrollWin.tbtMs,
          frames: scrollWin.frames,
        },
      },
    };
  } finally {
    if (cdp) cdp.close();
    if (browserProc?.pid) killPidTree(browserProc.pid);
    if (serverProc?.pid) killPidTree(serverProc.pid);
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors on Windows file locks
    }
  }
}

function fmtDelta(before, after, lowerIsBetter = true) {
  if (typeof before !== 'number' || typeof after !== 'number' || before === 0) return 'n/a';
  const pct = ((after - before) / before) * 100;
  const sign = pct > 0 ? '+' : '';
  const good = lowerIsBetter ? pct <= 0 : pct >= 0;
  return `${sign}${pct.toFixed(1)}% ${good ? '(better)' : '(worse)'}`;
}

function printSummary(result, baseline) {
  const s = result.scenarios;
  const rows = [
    ['startup.totalMs', baseline?.scenarios?.startup?.totalMs, s.startup.totalMs, true],
    ['startup.fcpMs', baseline?.scenarios?.startup?.fcpMs, s.startup.fcpMs, true],
    ['startup.tbtMs', baseline?.scenarios?.startup?.tbtMs, s.startup.tbtMs, true],
    ['startup.scriptMs', baseline?.scenarios?.startup?.scriptMs, s.startup.scriptMs, true],
    ['startup.resourceDecodedKb', baseline?.scenarios?.startup?.totalResourceDecodedKb, s.startup.totalResourceDecodedKb, true],
    ['idle_5s.scriptMs', baseline?.scenarios?.idle_5s?.scriptMs, s.idle_5s.scriptMs, true],
    ['idle_5s.mutations', baseline?.scenarios?.idle_5s?.mutations, s.idle_5s.mutations, true],
    ['idle_5s.frames.p95Ms', baseline?.scenarios?.idle_5s?.frames?.p95Ms, s.idle_5s.frames.p95Ms, true],
    ['search_typing.avgKeystrokeMs', baseline?.scenarios?.search_typing?.avgKeystrokeMs, s.search_typing.avgKeystrokeMs, true],
    ['search_typing.p95KeystrokeMs', baseline?.scenarios?.search_typing?.p95KeystrokeMs, s.search_typing.p95KeystrokeMs, true],
    ['search_typing.tbtMs', baseline?.scenarios?.search_typing?.tbtMs, s.search_typing.tbtMs, true],
    ['search_typing.scriptMs', baseline?.scenarios?.search_typing?.scriptMs, s.search_typing.scriptMs, true],
    ['page_sweep.totalSwitchMs', baseline?.scenarios?.page_sweep?.totalSwitchMs, s.page_sweep.totalSwitchMs, true],
    ['page_sweep.tbtMs', baseline?.scenarios?.page_sweep?.tbtMs, s.page_sweep.tbtMs, true],
    ['page_sweep.peakHeapMb', baseline?.scenarios?.page_sweep?.peakHeapMb, s.page_sweep.peakHeapMb, true],
    ['grid_scroll.frames.p95Ms', baseline?.scenarios?.grid_scroll?.frames?.p95Ms, s.grid_scroll.frames.p95Ms, true],
    ['grid_scroll.frames.over20ms', baseline?.scenarios?.grid_scroll?.frames?.over20ms, s.grid_scroll.frames.over20ms, true],
    ['grid_scroll.layoutMs', baseline?.scenarios?.grid_scroll?.layoutMs, s.grid_scroll.layoutMs, true],
  ];

  if (baseline) {
    console.log('\n| Metric | Before | After | Delta |');
    console.log('| --- | ---: | ---: | --- |');
    for (const [name, b, a, lowerBetter] of rows) {
      console.log(`| \`${name}\` | ${b ?? 'n/a'} | ${a ?? 'n/a'} | ${fmtDelta(b, a, lowerBetter)} |`);
    }
  } else {
    console.log('\n| Metric | Value |');
    console.log('| --- | ---: |');
    for (const [name, , a] of rows) {
      console.log(`| \`${name}\` | ${a ?? 'n/a'} |`);
    }
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const port = flags.port ? Number(flags.port) : await findFreePort(4390);
  const cdpPort = flags['cdp-port'] ? Number(flags['cdp-port']) : await findFreePort(9290);

  const result = await runBench({ port, cdpPort });

  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');
  }

  let baseline = null;
  if (flags.compare) {
    baseline = JSON.parse(fs.readFileSync(path.resolve(String(flags.compare)), 'utf8'));
  }

  printSummary(result, baseline);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
