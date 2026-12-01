import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_ORDIS_APPEARANCE,
  ORDIS_APPEARANCE_EVENT,
  ORDIS_STORAGE_KEY,
  clampOrdisPosition,
  computeOrdisEyeLook,
  defaultOrdisState,
  parseOrdisAppearance,
  parseOrdisState,
  pickOrdisQuip,
  positionToOrdisRatios,
  ratiosToOrdisPosition,
  resolveOrdisDockSnap,
  resolveOrdisMood,
  serializeOrdisState,
  type OrdisQuipKind,
} from '../src/ordisModel.ts';

test('parseOrdisAppearance defaults to sentinel and preserves cephalon', () => {
  assert.equal(DEFAULT_ORDIS_APPEARANCE, 'sentinel');
  assert.equal(ORDIS_APPEARANCE_EVENT, 'tennoledger-ordis-appearance');
  assert.equal(parseOrdisAppearance('sentinel'), 'sentinel');
  assert.equal(parseOrdisAppearance('cephalon'), 'cephalon');
  assert.equal(parseOrdisAppearance(undefined), 'sentinel');
  assert.equal(parseOrdisAppearance(null), 'sentinel');
  assert.equal(parseOrdisAppearance('cube'), 'sentinel');
  assert.equal(parseOrdisAppearance(42), 'sentinel');
  assert.equal(parseOrdisAppearance({}), 'sentinel');
});

test('parseOrdisState and serializeOrdisState handle defaults, clamping, legacy migration, and corrupted JSON', () => {
  assert.equal(ORDIS_STORAGE_KEY, 'tennoledger.ordis-companion.v1');

  const defaults = defaultOrdisState();
  assert.deepEqual(defaults, {
    xRatio: 0.96,
    yRatio: 0.84,
    dockedEdge: 'none',
    hidden: false,
    appearance: 'sentinel',
  });

  assert.deepEqual(parseOrdisState(null), defaults);
  assert.deepEqual(parseOrdisState(''), defaults);
  assert.deepEqual(parseOrdisState('{broken json'), defaults);
  assert.deepEqual(parseOrdisState('[]'), defaults);
  assert.deepEqual(parseOrdisState('"string"'), defaults);

  // Legacy stored JSON without `appearance` cleanly migrates to `'sentinel'`
  const legacy = parseOrdisState(
    JSON.stringify({
      xRatio: 0.4,
      yRatio: 0.6,
      dockedEdge: 'right',
      hidden: false,
    }),
  );
  assert.deepEqual(legacy, {
    xRatio: 0.4,
    yRatio: 0.6,
    dockedEdge: 'right',
    hidden: false,
    appearance: 'sentinel',
  });

  // Clamping out-of-range ratios and invalid dockedEdge/appearance
  const clamped = parseOrdisState(
    JSON.stringify({
      xRatio: 1.85,
      yRatio: -0.4,
      dockedEdge: 'top',
      hidden: true,
      appearance: 'unknown',
    }),
  );
  assert.deepEqual(clamped, {
    xRatio: 1,
    yRatio: 0,
    dockedEdge: 'none',
    hidden: true,
    appearance: 'sentinel',
  });

  // Non-finite numbers fall back to defaults while preserving `'cephalon'`
  const nonFinite = parseOrdisState(
    JSON.stringify({
      xRatio: null,
      yRatio: 'bad',
      dockedEdge: 'left',
      hidden: false,
      appearance: 'cephalon',
    }),
  );
  assert.deepEqual(nonFinite, {
    xRatio: defaults.xRatio,
    yRatio: defaults.yRatio,
    dockedEdge: 'left',
    hidden: false,
    appearance: 'cephalon',
  });

  // Round-trip serialization for both sentinel and cephalon appearances
  const roundTripCephalon = parseOrdisState(
    serializeOrdisState({
      xRatio: 0.256,
      yRatio: 0.744,
      dockedEdge: 'right',
      hidden: true,
      appearance: 'cephalon',
    }),
  );
  assert.deepEqual(roundTripCephalon, {
    xRatio: 0.26,
    yRatio: 0.74,
    dockedEdge: 'right',
    hidden: true,
    appearance: 'cephalon',
  });

  const roundTripSentinel = parseOrdisState(
    serializeOrdisState({
      xRatio: 0.512,
      yRatio: 0.304,
      dockedEdge: 'none',
      hidden: false,
      appearance: 'sentinel',
    }),
  );
  assert.deepEqual(roundTripSentinel, {
    xRatio: 0.51,
    yRatio: 0.3,
    dockedEdge: 'none',
    hidden: false,
    appearance: 'sentinel',
  });
});

test('clampOrdisPosition keeps Ordis inside viewport and below titlebar', () => {
  const vw = 1280;
  const vh = 800;

  assert.deepEqual(clampOrdisPosition(-50, -20, vw, vh), { x: 16, y: 44 });
  assert.deepEqual(clampOrdisPosition(9999, 9999, vw, vh), {
    x: vw - 68 - 16,
    y: vh - 68 - 16,
  });
  assert.deepEqual(clampOrdisPosition(400, 320, vw, vh), { x: 400, y: 320 });
  assert.deepEqual(clampOrdisPosition(Number.NaN, Number.POSITIVE_INFINITY, vw, vh), {
    x: vw - 68 - 16,
    y: vh - 68 - 16,
  });
});

test('ratiosToOrdisPosition and positionToOrdisRatios round-trip cleanly across resizes', () => {
  const vw = 1440;
  const vh = 900;
  const initial = { xRatio: 0.5, yRatio: 0.25, dockedEdge: 'none' as const };
  const pos = ratiosToOrdisPosition(initial, vw, vh);
  const recovered = positionToOrdisRatios(pos.x, pos.y, vw, vh);

  assert.ok(Math.abs(recovered.xRatio - initial.xRatio) <= 0.01);
  assert.ok(Math.abs(recovered.yRatio - initial.yRatio) <= 0.01);

  // Docked edges pin directly to viewport edges while respecting vertical ratio
  const dockedLeft = ratiosToOrdisPosition({ xRatio: 0.8, yRatio: 0.5, dockedEdge: 'left' }, vw, vh);
  assert.equal(dockedLeft.x, 0);
  assert.ok(dockedLeft.y >= 44 && dockedLeft.y <= vh - 68 - 16);

  const dockedRight = ratiosToOrdisPosition(
    { xRatio: 0.1, yRatio: 0.5, dockedEdge: 'right' },
    vw,
    vh,
  );
  assert.equal(dockedRight.x, vw - 68);
});

test('resolveOrdisDockSnap snaps left/right edges and keeps center free-floating', () => {
  const vw = 1280;
  const vh = 800;

  const leftSnap = resolveOrdisDockSnap(28, 300, vw, vh);
  assert.deepEqual(leftSnap, { x: 0, y: 300, dockedEdge: 'left' });

  const rightSnap = resolveOrdisDockSnap(vw - 68 - 20, 420, vw, vh);
  assert.deepEqual(rightSnap, { x: vw - 68, y: 420, dockedEdge: 'right' });

  const center = resolveOrdisDockSnap(600, 350, vw, vh);
  assert.deepEqual(center, { x: 600, y: 350, dockedEdge: 'none' });

  // Vertical titlebar safety is preserved even when snapping
  const topLeftSnap = resolveOrdisDockSnap(5, 10, vw, vh);
  assert.deepEqual(topLeftSnap, { x: 0, y: 44, dockedEdge: 'left' });
});

test('computeOrdisEyeLook maps cursor direction within bounded radius and resets out of range', () => {
  const cx = 500;
  const cy = 500;
  const maxRadius = 4.2;

  // Right & down
  const rd = computeOrdisEyeLook(cx + 120, cy + 80, cx, cy, maxRadius, 420);
  assert.equal(rd.engaged, true);
  assert.ok(rd.dx > 0);
  assert.ok(rd.dy > 0);
  assert.ok(rd.tiltDeg > 0 && rd.tiltDeg <= 8);
  assert.ok(Math.hypot(rd.dx, rd.dy) <= maxRadius + 0.02);

  // Left & up
  const lu = computeOrdisEyeLook(cx - 100, cy - 100, cx, cy, maxRadius, 420);
  assert.equal(lu.engaged, true);
  assert.ok(lu.dx < 0);
  assert.ok(lu.dy < 0);
  assert.ok(lu.tiltDeg < 0 && lu.tiltDeg >= -8);
  assert.ok(Math.hypot(lu.dx, lu.dy) <= maxRadius + 0.02);

  // Beyond maxDistance -> disengaged zero vector
  const far = computeOrdisEyeLook(cx + 500, cy, cx, cy, maxRadius, 420);
  assert.deepEqual(far, { dx: 0, dy: 0, tiltDeg: 0, engaged: false });

  // Non-finite inputs -> safe reset
  assert.deepEqual(computeOrdisEyeLook(Number.NaN, cy, cx, cy), {
    dx: 0,
    dy: 0,
    tiltDeg: 0,
    engaged: false,
  });
});

test('resolveOrdisMood enforces deterministic priority order', () => {
  assert.equal(
    resolveOrdisMood({
      glitchActive: true,
      assistantBusy: true,
      happyActive: true,
      dragging: true,
      hovered: true,
      triggeredNowCount: 3,
      docked: true,
    }),
    'glitch',
  );

  assert.equal(
    resolveOrdisMood({
      assistantBusy: true,
      happyActive: true,
      hovered: true,
      triggeredNowCount: 2,
      docked: true,
    }),
    'thinking',
  );

  assert.equal(
    resolveOrdisMood({
      happyActive: true,
      hovered: true,
      triggeredNowCount: 2,
      docked: true,
    }),
    'happy',
  );

  assert.equal(
    resolveOrdisMood({
      dragging: true,
      triggeredNowCount: 2,
      docked: true,
    }),
    'curious',
  );

  assert.equal(
    resolveOrdisMood({
      hovered: true,
      triggeredNowCount: 2,
      docked: true,
    }),
    'curious',
  );

  assert.equal(
    resolveOrdisMood({
      triggeredNowCount: 1,
      docked: true,
    }),
    'ready',
  );

  assert.equal(
    resolveOrdisMood({
      docked: true,
      readyNowCount: 4,
    }),
    'docked',
  );

  assert.equal(resolveOrdisMood({}), 'idle');
});

test('pickOrdisQuip returns authentic non-empty ZH and EN lines for all kinds', () => {
  const kinds: readonly OrdisQuipKind[] = ['poke', 'glitch', 'ready', 'greet', 'thinking', 'happy'];
  for (const kind of kinds) {
    for (const en of [false, true]) {
      const quip = pickOrdisQuip(kind, en, undefined, 1);
      assert.ok(quip.text.trim().length > 0, `expected non-empty text for ${kind} (en=${en})`);
      if (kind === 'glitch') {
        assert.ok(
          typeof quip.glitchText === 'string' && quip.glitchText.trim().length > 0,
          `expected glitchText for glitch quip (en=${en})`,
        );
      }
    }
  }

  const readyTitledZh = pickOrdisQuip('ready', false, { readyTitle: '地球夜晚抓夜灵', triggeredCount: 1 });
  assert.match(readyTitledZh.text, /地球夜晚抓夜灵/);

  const readyCountEn = pickOrdisQuip('ready', true, { triggeredCount: 3 });
  assert.match(readyCountEn.text, /3/);
});

test('Ordis components obey TennoLedger motion and UI hygiene rules', () => {
  const companionSrc = readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8');
  const avatarSrc = readFileSync(new URL('../src/OrdisAvatar.tsx', import.meta.url), 'utf8');
  const settingsSrc = readFileSync(new URL('../src/OrdisReactionSettings.tsx', import.meta.url), 'utf8');

  // Strict LazyMotion: use `m`, never full `motion`
  assert.equal(/\bimport\s*\{[^}]*\bmotion\b[^}]*\}\s*from\s*['"]motion\/react['"]/.test(companionSrc), false);
  assert.equal(/\bimport\s*\{[^}]*\bmotion\b[^}]*\}\s*from\s*['"]motion\/react['"]/.test(avatarSrc), false);
  assert.match(companionSrc, /\buseEscapeHandler\(/);
  assert.equal(/===\s*['"]Escape['"]/.test(companionSrc), false);
  assert.equal(/<select[\s>]/.test(companionSrc), false);
  assert.equal(/<select[\s>]/.test(avatarSrc), false);
  assert.equal(/<select[\s>]/.test(settingsSrc), false);
  assert.match(avatarSrc, /\buseId\(/);
  assert.match(avatarSrc, /SentinelDroneSvg/);
  assert.match(avatarSrc, /CephalonCubeSvg/);
});
