import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectRiveCanvasFrameReady } from '../src/ordisRiveModel.ts';
import { marketDisplayName } from '../src/marketModel.ts';
import { matchesRelic } from '../src/relicModel.ts';
import { localizeRelicBase } from '../src/dropLocation.ts';
import { reportImage } from '../src/arbitrationReportImage.ts';
import type { ArbitrationRun } from '../src/arbitrationRunModel.ts';

function readSrc(file: string): string {
  return readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
}

test('R2-UI-06: inspectRiveCanvasFrameReady blocks black/fading splash frames and unlocks transparent artboard frames', () => {
  const w = 100;
  const h = 100;

  // Empty transparent buffer -> blank
  const blank = new Uint8ClampedArray(w * h * 4);
  assert.equal(inspectRiveCanvasFrameReady(blank, w, h), 'blank');

  // Opaque black RiveCLIBootUp splash -> splash
  const blackSplash = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    blackSplash[i * 4 + 3] = 255;
  }
  assert.equal(inspectRiveCanvasFrameReady(blackSplash, w, h), 'splash');

  // Fading splash (corner alpha = 20) -> splash
  const fadingSplash = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    fadingSplash[i * 4 + 3] = 20;
  }
  assert.equal(inspectRiveCanvasFrameReady(fadingSplash, w, h), 'splash');

  // Companion artboard: transparent corners, opaque center silhouette -> ready
  const ready = new Uint8ClampedArray(w * h * 4);
  for (let y = 25; y < 75; y += 1) {
    for (let x = 25; x < 75; x += 1) {
      const offset = (y * w + x) * 4;
      ready[offset] = 56;
      ready[offset + 1] = 217;
      ready[offset + 2] = 255;
      ready[offset + 3] = 255;
    }
  }
  assert.equal(inspectRiveCanvasFrameReady(ready, w, h), 'ready');

  const riveAvatarSrc = readSrc('OrdisRiveAvatar.tsx');
  assert.match(riveAvatarSrc, /inspectRiveCanvasFrameReady/);
  assert.doesNotMatch(riveAvatarSrc, /setTimeout\(markDrawn,\s*120\)/);

  const rivenCss = readSrc('riven.css');
  assert.match(rivenCss, /\.rivenShade\{[^}]*z-index:var\(--z-modal,500\)/);
});

test('R2-UI-08: WorldRail collapse toggle reserves right clearance on trading pages', () => {
  const strictCss = readSrc('strictParity.css');
  const tradingCss = readSrc('tradingParity.css');
  assert.match(
    strictCss,
    /\.windowContent \.unifiedWorldRail:not\(\.is-collapsed\) \.collectionTradeTabs[^{]*\{padding-right:38px\}/,
  );
  assert.match(
    tradingCss,
    /\.windowContent \.tradingPage \.unifiedWorldRail:not\(\.is-collapsed\) \.collectionTradeTabs\{padding-right:38px\}/,
  );
});

test('R2-UI-07: Relic display names localize cleanly in zh-CN across Market, RelicPlanner, RelicOverview, and Overlay', () => {
  assert.equal(
    marketDisplayName({ slug: 'meso_y1_relic', i18n: { en: { name: 'Meso Y1 Relic' } } }, undefined, 'zh-CN'),
    '前纪 Y1 遗物',
  );
  assert.equal(
    marketDisplayName({ slug: 'meso_y1_relic', i18n: { en: { name: 'Meso Y1 Relic' } } }, undefined, 'en'),
    'Meso Y1 Relic',
  );
  assert.equal(localizeRelicBase('Axi A1', false), '后纪 A1');
  assert.equal(localizeRelicBase('Axi A1', true), 'Axi A1');

  const sampleRelic = {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionA1Bronze',
    base: 'Axi A1',
    name: 'Axi A1 Relic',
    era: 'Axi',
    code: 'A1',
    refinement: 'Intact' as const,
    vaulted: false,
    rewards: [],
  };
  assert.equal(matchesRelic(sampleRelic, '后纪 A1'), true);
  assert.equal(matchesRelic(sampleRelic, 'Axi A1'), true);

  for (const file of [
    'RelicPlanner.tsx',
    'RelicOverview.tsx',
    'RelicRecommendationsOverlay.tsx',
    'Market.tsx',
  ]) {
    const src = readSrc(file);
    assert.match(src, /localizeRelicBase/, `${file} must use localizeRelicBase`);
  }
});

test('R2-UI-03: Light Theme WCAG contrast overrides cover Rivens, FarmWorkflow, Market WorldRail, Analytics, and active pills', () => {
  const themeCss = readSrc('theme.css');
  const rivenCss = readSrc('riven.css');
  const itemDetailsCss = readSrc('itemDetails.css');

  // Rivens: Perfect grade under .tradingPage & .rivenDialog, weapon/capacity labels, polarity icon inversion
  assert.match(rivenCss, /html\[data-theme-scheme=light\] \.windowContent \.tradingPage \.rivenGrade\.Perfect/);
  assert.match(rivenCss, /html\[data-theme-scheme=light\] [^{]*\.rivenCardWeapon/);
  assert.match(rivenCss, /html\[data-theme-scheme=light\] [^{]*\.rivenCardHeading \.rivenCapacity/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] img\[src\*="\/reference\/polarities\/"\]/);

  // FarmWorkflowView: alt chips, checked catalog rows, stop order & drop metadata
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.fwWorkspace\.is-workflow \.fwAltChip\{/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.fwWorkspace\.is-workflow \.fwCatalogRow\.is-checked\{/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.fwWorkspace\.is-workflow :is\([^)]*\.wfStopOrder[^)]*\.wfMissionLine em/);

  // Market WorldRail: aside.collectionTradeSidebar gets full light overrides
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.unifiedWorldRail,\.collectionTradeSidebar\) \.worldRailContent/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.unifiedWorldRail,\.collectionTradeSidebar\) :is\([^)]*\.railPanelTitle/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.unifiedWorldRail,\.collectionTradeSidebar\) :is\([^)]*\.railBountySummary/);

  // Analytics: sort button, unallocated note, KPI subtitles
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.analyticsTable th button\[aria-pressed=true\]/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.app \.analyticsWorkspace :is\([^)]*\.analyticsMetrics small[^)]*\.analyticsUnallocated/);

  // Active accent pills, detailTradeButton, Foundry ability icons
  assert.match(themeCss, /html\[data-theme-scheme=light\] [^{]*\.rivenTabs[^{]*\{color:var\(--color-text-bg,#fff\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] [^{]*\.plannerTabs button\.motionTabBtn\[aria-selected=true\][^{]*\{color:var\(--color-text-bg,#fff\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] [^{]*\.inventoryCategoriesV3>\.inventoryCategory\.selected[^{]*\{color:var\(--color-text-bg,#fff\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] [^{]*\.welcomeSteps button\.selected[^{]*\{color:var\(--color-text-bg,#fff\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.foundryAbilityIcon img\{filter:invert\(1\)/);
  assert.match(itemDetailsCss, /\.detailTradeButton\{[^}]*color:var\(--color-text-bg,#fff\)/);
});

test('R2-WORLD-02: arbitrationReportImage localizes qualityNotes[0] for EN PNG exports', () => {
  const drawnTexts: string[] = [];
  const fakeCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    fillRect() {},
    fillText(value: string) {
      drawnTexts.push(value);
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fill() {},
  };
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext() {
      return fakeCtx;
    },
    toDataURL() {
      return 'data:image/png;base64,stub';
    },
  };
  const originalDocument = globalThis.document;
  (globalThis as Record<string, unknown>).document = {
    createElement() {
      return fakeCanvas;
    },
  };
  try {
    const run: ArbitrationRun = {
      id: 'run-1',
      node: 'Casta',
      nodeId: 'SolNode1',
      planet: 'Ceres',
      missionType: 'Defense',
      faction: 'Grineer',
      status: 'completed',
      source: 'ee.log',
      startUtc: '2026-01-01T00:00:00Z',
      startLogSeconds: 0,
      lastLogSeconds: 600,
      gameplayStart: 10,
      gameplayEnd: 600,
      isHost: true,
      startObserved: true,
      hasGap: false,
      droneTelemetry: true,
      wavesCompleted: 10,
      rewardCycles: 2,
      enemySpawns: 120,
      droneSpawns: 12,
      intervals: [],
      timeline: [],
      samples: [],
      droneTimes: [],
      qualityNotes: ['半途开始采集，缺少任务起点'],
      retainedLog: undefined,
      logTruncated: false,
      metadata: { notes: '', role: '', favorite: false, manualVitus: null },
    };
    const url = reportImage(run, 'intervals', true);
    assert.equal(url, 'data:image/png;base64,stub');
    const qualityLine = drawnTexts.find(t => t.includes('Observed spawn events'));
    assert.ok(qualityLine, 'Expected quality note line to be drawn');
    assert.match(qualityLine, /Capture started mid-mission; mission start is missing/);
    assert.equal(/[\u4e00-\u9fff]/.test(qualityLine), false, `EN PNG export leaked CJK: ${qualityLine}`);
  } finally {
    (globalThis as Record<string, unknown>).document = originalDocument;
  }
});
