import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BEHAVIOR_DURATIONS_MS,
  DEFAULT_ORDIS_APPEARANCE,
  DEFAULT_ORDIS_PET_SIZE,
  MAX_ORDIS_PET_SIZE,
  MIN_ORDIS_PET_SIZE,
  ORDIS_APPEARANCE_EVENT,
  ORDIS_IDLE_BEHAVIORS,
  ORDIS_STORAGE_KEY,
  ZERO_ORDIS_DRAG_INERTIA,
  clampOrdisPosition,
  computeOrdisDragInertia,
  computeOrdisEyeLook,
  computePatrolOffset,
  defaultOrdisState,
  normalizeOrdisPetSize,
  parseOrdisAppearance,
  parseOrdisState,
  pickNextIdleBehavior,
  pickOrdisQuip,
  positionToOrdisRatios,
  ratiosToOrdisPosition,
  resolveOrdisDockSnap,
  resolveOrdisFacing,
  resolveOrdisMood,
  resolvePokeReaction,
  serializeOrdisState,
  type OrdisQuipKind,
} from '../src/ordisModel.ts';

test('parseOrdisAppearance defaults to sentinel and preserves registered companion appearances', () => {
  assert.equal(DEFAULT_ORDIS_APPEARANCE, 'sentinel');
  assert.equal(ORDIS_APPEARANCE_EVENT, 'tennoledger-ordis-appearance');
  assert.equal(parseOrdisAppearance('sentinel'), 'sentinel');
  assert.equal(parseOrdisAppearance('daklo'), 'daklo');
  assert.equal(parseOrdisAppearance('cephalon'), 'cephalon');
  assert.equal(parseOrdisAppearance('dafeiyu'), 'dafeiyu');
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
    petSize: DEFAULT_ORDIS_PET_SIZE,
  });

  assert.deepEqual(parseOrdisState(null), defaults);
  assert.deepEqual(parseOrdisState(''), defaults);
  assert.deepEqual(parseOrdisState('{broken json'), defaults);
  assert.deepEqual(parseOrdisState('[]'), defaults);
  assert.deepEqual(parseOrdisState('"string"'), defaults);

  // Legacy stored JSON without `appearance` or `petSize` cleanly migrates to defaults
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
    petSize: DEFAULT_ORDIS_PET_SIZE,
  });

  // Clamping out-of-range ratios, petSize, and invalid dockedEdge/appearance
  const clamped = parseOrdisState(
    JSON.stringify({
      xRatio: 1.85,
      yRatio: -0.4,
      dockedEdge: 'top',
      hidden: true,
      appearance: 'unknown',
      petSize: 999,
    }),
  );
  assert.deepEqual(clamped, {
    xRatio: 1,
    yRatio: 0,
    dockedEdge: 'none',
    hidden: true,
    appearance: 'sentinel',
    petSize: MAX_ORDIS_PET_SIZE,
  });
  assert.equal(normalizeOrdisPetSize(12), MIN_ORDIS_PET_SIZE);
  assert.equal(normalizeOrdisPetSize('bad'), DEFAULT_ORDIS_PET_SIZE);
  assert.equal(normalizeOrdisPetSize(132.4), 132);

  // Non-finite numbers fall back to defaults while preserving `'cephalon'`
  const nonFinite = parseOrdisState(
    JSON.stringify({
      xRatio: null,
      yRatio: 'bad',
      dockedEdge: 'left',
      hidden: false,
      appearance: 'cephalon',
      petSize: Number.NaN,
    }),
  );
  assert.deepEqual(nonFinite, {
    xRatio: defaults.xRatio,
    yRatio: defaults.yRatio,
    dockedEdge: 'left',
    hidden: false,
    appearance: 'cephalon',
    petSize: DEFAULT_ORDIS_PET_SIZE,
  });

  // Round-trip serialization for both sentinel and cephalon appearances
  const roundTripCephalon = parseOrdisState(
    serializeOrdisState({
      xRatio: 0.256,
      yRatio: 0.744,
      dockedEdge: 'right',
      hidden: true,
      appearance: 'cephalon',
      petSize: 132,
    }),
  );
  assert.deepEqual(roundTripCephalon, {
    xRatio: 0.26,
    yRatio: 0.74,
    dockedEdge: 'right',
    hidden: true,
    appearance: 'cephalon',
    petSize: 132,
  });

  const roundTripSentinel = parseOrdisState(
    serializeOrdisState({
      xRatio: 0.512,
      yRatio: 0.304,
      dockedEdge: 'none',
      hidden: false,
      appearance: 'sentinel',
      petSize: 160,
    }),
  );
  assert.deepEqual(roundTripSentinel, {
    xRatio: 0.51,
    yRatio: 0.3,
    dockedEdge: 'none',
    hidden: false,
    appearance: 'sentinel',
    petSize: 160,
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

  // Expressive autonomous moods ('curious' / 'happy') break permanent 'ready' or 'docked' lock
  assert.equal(
    resolveOrdisMood({
      triggeredNowCount: 2,
      autonomousMood: 'curious',
    }),
    'curious',
  );
  assert.equal(
    resolveOrdisMood({
      triggeredNowCount: 2,
      autonomousMood: 'happy',
    }),
    'happy',
  );
  assert.equal(
    resolveOrdisMood({
      triggeredNowCount: 2,
      autonomousMood: 'idle',
    }),
    'ready',
  );
  assert.equal(
    resolveOrdisMood({
      docked: true,
      autonomousMood: 'happy',
    }),
    'happy',
  );
  assert.equal(
    resolveOrdisMood({
      docked: true,
      autonomousMood: 'idle',
    }),
    'docked',
  );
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
        assert.ok(
          typeof quip.afterGlitchText === 'string' && quip.afterGlitchText.trim().length > 0,
          `expected mid-sentence afterGlitchText for glitch quip (en=${en})`,
        );
      }
    }
  }

  const readyTitledZh = pickOrdisQuip('ready', false, { readyTitle: '地球夜晚抓夜灵', triggeredCount: 1 });
  assert.match(readyTitledZh.text, /地球夜晚抓夜灵/);

  const readyCountEn = pickOrdisQuip('ready', true, { triggeredCount: 3 });
  assert.match(readyCountEn.text, /3/);

  // Polished greet & happy lines retain authentic Ordis voice (no generic boilerplate)
  assert.notEqual(
    pickOrdisQuip('greet', false, undefined, 1).text,
    'Ordis 在线待命，随时为您规划刷图、遗物与市场交易。',
  );
  assert.notEqual(
    pickOrdisQuip('happy', false, undefined, 0).text,
    '战术简报已整理完毕，指挥官请过目！',
  );
});

test('Ordis components obey TennoLedger motion and UI hygiene rules', () => {
  const companionSrc = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisBubbleOverlay.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisQuickAskPanel.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisContextMenu.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisQuickChat.ts', import.meta.url), 'utf8'),
  ].join('\n');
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
  assert.doesNotMatch(avatarSrc, /<svg[\s>]/i);
  assert.doesNotMatch(avatarSrc, /SentinelDroneSvg|CephalonCubeSvg/);
  assert.match(avatarSrc, /ordisAvatarStaticImg/);
});

test('resolveOrdisFacing defaults inward by screen half, respects cursor ±28px hysteresis, and tracks drag velocity', () => {
  const vw = 1280;

  // Parked on right half (default bottom-right) -> faces inward left
  assert.equal(resolveOrdisFacing({ centerX: 1180, viewportW: vw }), 'left');
  // Parked on left half -> faces inward right
  assert.equal(resolveOrdisFacing({ centerX: 120, viewportW: vw }), 'right');

  // Cursor clearly to the right of Ordis -> turns right; clearly to the left -> turns left
  assert.equal(
    resolveOrdisFacing({
      centerX: 900,
      viewportW: vw,
      prevFacing: 'left',
      pointerX: 960,
      pointerEngaged: true,
    }),
    'right',
  );
  assert.equal(
    resolveOrdisFacing({
      centerX: 300,
      viewportW: vw,
      prevFacing: 'right',
      pointerX: 220,
      pointerEngaged: true,
    }),
    'left',
  );

  // Inside ±28px horizontal deadzone -> holds prevFacing without jitter
  assert.equal(
    resolveOrdisFacing({
      centerX: 900,
      viewportW: vw,
      prevFacing: 'right',
      pointerX: 882,
      pointerEngaged: true,
    }),
    'right',
  );
  assert.equal(
    resolveOrdisFacing({
      centerX: 900,
      viewportW: vw,
      prevFacing: 'left',
      pointerX: 920,
      pointerEngaged: true,
    }),
    'left',
  );

  // Dragging turns in direction of drag velocity, holds on tiny jitters
  assert.equal(
    resolveOrdisFacing({ centerX: 900, viewportW: vw, prevFacing: 'left', dragging: true, dragVx: 6 }),
    'right',
  );
  assert.equal(
    resolveOrdisFacing({ centerX: 300, viewportW: vw, prevFacing: 'right', dragging: true, dragVx: -5 }),
    'left',
  );
  assert.equal(
    resolveOrdisFacing({ centerX: 900, viewportW: vw, prevFacing: 'right', dragging: true, dragVx: -0.8 }),
    'right',
  );

  // Explicit behavior override takes priority
  assert.equal(
    resolveOrdisFacing({
      centerX: 1180,
      viewportW: vw,
      pointerX: 1000,
      pointerEngaged: true,
      behaviorFacingOverride: 'right',
    }),
    'right',
  );
});

test('pickNextIdleBehavior avoids immediate repeats, excludes silent chatter_bob, and computePatrolOffset clamps safely inside viewport', () => {
  assert.equal((ORDIS_IDLE_BEHAVIORS as readonly string[]).includes('chatter_bob'), false);
  assert.ok(BEHAVIOR_DURATIONS_MS.chatter_bob > 0);
  for (const prev of ORDIS_IDLE_BEHAVIORS) {
    for (let seed = 0; seed < 8; seed += 1) {
      const next = pickNextIdleBehavior(prev, seed);
      assert.notEqual(next, prev, `expected non-repeating behavior after ${prev}`);
      assert.ok(ORDIS_IDLE_BEHAVIORS.includes(next));
      assert.ok(BEHAVIOR_DURATIONS_MS[next] > 0);
    }
  }

  // Right-side perch glides inward left (~-32px) within viewport
  const rightPatrol = computePatrolOffset(1180, 650, 1280, 800);
  assert.equal(rightPatrol.facing, 'left');
  assert.ok(rightPatrol.dx < 0 && rightPatrol.dx >= -32);
  assert.ok(1180 + rightPatrol.dx >= 16);

  // Left-side perch glides inward right (~+32px) within viewport
  const leftPatrol = computePatrolOffset(20, 650, 1280, 800);
  assert.equal(leftPatrol.facing, 'right');
  assert.ok(leftPatrol.dx > 0 && leftPatrol.dx <= 32);

  // Top edge perch stays safely below TOP_OFFSET (44px)
  const topPatrol = computePatrolOffset(1180, 44, 1280, 800);
  assert.ok(44 + topPatrol.dy >= 44);
});

test('computeOrdisDragInertia bounds follow-through lag and handles non-finite input safely', () => {
  assert.deepEqual(computeOrdisDragInertia(0, 0), ZERO_ORDIS_DRAG_INERTIA);
  assert.deepEqual(computeOrdisDragInertia(Number.NaN, Number.POSITIVE_INFINITY), ZERO_ORDIS_DRAG_INERTIA);

  // Dragging right (+vx) & down (+vy): body tilts right, lid lags left (-lidLagX) & up (-lidLagY)
  const rightDown = computeOrdisDragInertia(12, 10);
  assert.ok(rightDown.bodyTiltDeg > 0 && rightDown.bodyTiltDeg <= 14);
  assert.ok(rightDown.lidLagX < 0 && rightDown.lidLagX >= -18);
  assert.ok(rightDown.lidLagY < 0 && rightDown.lidLagY >= -16);
  assert.ok(rightDown.cloakSwayDeg < 0 && rightDown.cloakSwayDeg >= -10);

  // Extreme velocity clamps strictly within bounds
  const extreme = computeOrdisDragInertia(-500, -500);
  assert.equal(extreme.bodyTiltDeg, -14);
  assert.equal(extreme.lidLagX, 18);
  assert.equal(extreme.lidLagY, 16);
  assert.equal(extreme.cloakSwayDeg, 10);
});

test('resolvePokeReaction escalates cleanly across poke 1, 2, and 3+', () => {
  const p1 = resolvePokeReaction(1);
  assert.equal(p1.level, 1);
  assert.equal(p1.behavior, 'startle_wake');
  assert.equal(p1.moodOverride, 'curious');

  const p2 = resolvePokeReaction(2);
  assert.equal(p2.level, 2);
  assert.equal(p2.behavior, 'spin_joy');
  assert.equal(p2.moodOverride, 'happy');

  const p3 = resolvePokeReaction(3);
  assert.equal(p3.level, 3);
  assert.equal(p3.behavior, 'none');
  assert.equal(p3.moodOverride, 'glitch');
  assert.equal(p3.quipKind, 'glitch');

  assert.equal(resolvePokeReaction(9).level, 3);
});

test('OrdisCompanion idle scheduler prevents edge-roam stall, bounds doze naps, and avoids desktop drawer/dock freeze', () => {
  const companionSrc = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
  ].join('\n');

  // Doze idle threshold is 3 minutes (180s) with bounded autonomous nap duration
  assert.match(companionSrc, /DOZE_IDLE_THRESHOLD_MS\s*=\s*180_000/);
  assert.match(companionSrc, /DOZE_NAP_MIN_MS\s*=\s*35_000/);
  assert.match(companionSrc, /DOZE_NAP_MAX_MS\s*=\s*55_000/);

  // startEdgeRoam & void portal completion re-arm the scheduler via idleCycleTick / bumpIdleCycle
  assert.match(companionSrc, /const \[idleCycleTick,\s*setIdleCycleTick\]\s*=\s*useState\(0\)/);
  assert.match(companionSrc, /bumpIdleCycle\(\)/);
  assert.match(companionSrc, /idleCycleTick,/);

  // Desktop floating pet is not frozen by main-window drawerOpen
  assert.match(companionSrc, /const blockedByDrawer\s*=\s*!isDesktopMode\s*&&\s*drawerOpen/);

  // Non-idle autonomous mood decays cleanly back to upright idle posture
  assert.match(companionSrc, /setAutonomousMood\('idle'\);\s*\},\s*4_500/);

  // Director cues are deduplicated by cue.id and SFX is gated against hidden/echoing windows
  assert.match(companionSrc, /seenDirectorCueIdsRef/);
  assert.match(companionSrc, /if\s*\(seen\.has\(cue\.id\)\)\s*return/);
  assert.match(companionSrc, /if\s*\(step\.sound\s*&&\s*isWindowVisible\s*&&\s*!drawerOpenRef\.current\)/);
});

test('parseOrdisState round-trips daklo appearance, normalizes -0 ratios, and pickOrdisQuip handles unknown runtime kinds', () => {
  const serializedDaklo = serializeOrdisState({
    xRatio: -0.001,
    yRatio: 0.426,
    dockedEdge: 'left',
    hidden: false,
    appearance: 'daklo',
    petSize: 112,
  });
  assert.equal(serializedDaklo.includes('-0'), false);

  const parsedDaklo = parseOrdisState(serializedDaklo);
  assert.deepEqual(parsedDaklo, {
    xRatio: 0,
    yRatio: 0.43,
    dockedEdge: 'left',
    hidden: false,
    appearance: 'daklo',
    petSize: 112,
  });
  assert.equal(Object.is(parsedDaklo.xRatio, 0), true);

  for (const en of [false, true]) {
    const fallbackQuip = pickOrdisQuip('unknown_runtime_kind' as OrdisQuipKind, en, undefined, 0);
    assert.ok(fallbackQuip.text.trim().length > 0);
  }
});

test('dafeiyu appearance round-trips, escalates poke without Ordis glitch, and emits zero Ordis leakage across all quip kinds', () => {
  const serialized = serializeOrdisState({
    xRatio: 0.4,
    yRatio: 0.5,
    dockedEdge: 'none',
    hidden: false,
    appearance: 'dafeiyu',
    petSize: 104,
  });
  assert.equal(parseOrdisState(serialized).appearance, 'dafeiyu');

  const p3 = resolvePokeReaction(3, 'dafeiyu');
  assert.equal(p3.behavior, 'idle_glitch');
  assert.equal(p3.moodOverride, 'happy');

  const ordisLeakRe = /\b(?:Ordis|Cephalon|Operator)\b|奥迪斯|中枢|指挥官/i;
  const kinds: readonly OrdisQuipKind[] = ['poke', 'glitch', 'ready', 'greet', 'thinking', 'happy'];
  for (const kind of kinds) {
    for (const en of [false, true]) {
      for (let seed = 0; seed < 3; seed += 1) {
        const quip = pickOrdisQuip(kind, en, { readyTitle: 'Sortie', triggeredCount: 2 }, seed, 'dafeiyu');
        assert.ok(quip.text.trim().length > 0);
        assert.equal(quip.glitchText, undefined);
        assert.doesNotMatch(quip.text, ordisLeakRe);
      }
    }
  }
});
