import test from 'node:test';
import assert from 'node:assert/strict';
import { ZERO_ORDIS_DRAG_INERTIA, computeOrdisDragInertia } from '../src/ordisModel.ts';
import {
  ORDIS_RIVE_ARTBOARD,
  ORDIS_RIVE_STATE_MACHINE,
  ORDIS_RIVE_VIEW_MODEL,
  classifyOrdisBodyZone,
  computeOrdisSwoopFrame,
  computeSwoopTrajectory,
  detectHeadPatStroke,
  resolveOrdisPhysiology,
  resolveOrdisRiveTargets,
  resolveSwoopDurationMs,
} from '../src/ordisRiveModel.ts';

test('Rive ViewModel contract constants match OrdisSentinel / OrdisStateMachine / OrdisVM', () => {
  assert.equal(ORDIS_RIVE_ARTBOARD, 'OrdisSentinel');
  assert.equal(ORDIS_RIVE_STATE_MACHINE, 'OrdisStateMachine');
  assert.equal(ORDIS_RIVE_VIEW_MODEL, 'OrdisVM');
});

test('resolveOrdisRiveTargets maps symmetrical resting turnX, cursor look parallax, overrides, and clamps bounds', () => {
  const leftRest = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
  });
  assert.equal(leftRest.turnX, 0);
  assert.equal(leftRest.lookY, 0);
  assert.equal(leftRest.diveTilt, 0);

  const rightRest = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
  });
  assert.equal(rightRest.turnX, 0);

  // Cursor look parallax adds look.dx * 0.14 from upright zero baseline and lookY scales cleanly
  const parallax = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'left',
    look: { dx: 3.0, dy: 2.1 },
  });
  assert.ok(Math.abs(parallax.turnX - 3.0 * 0.14) < 0.002);
  assert.ok(Math.abs(parallax.lookY - 0.5) < 0.002);

  // Clamping extreme cursor look & override values
  const clampedRight = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    look: { dx: 12, dy: -20 },
  });
  assert.equal(clampedRight.turnX, 1);
  assert.equal(clampedRight.lookY, -1);

  const overridden = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    turnXOverride: 1.8,
    diveTiltOverride: -1.5,
  });
  assert.equal(overridden.turnX, 1);
  assert.equal(overridden.diveTilt, -1);

  // Non-finite inputs never produce NaN
  const nonFinite = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    look: { dx: Number.NaN, dy: Number.POSITIVE_INFINITY },
    flightVelocity: { vx: Number.NaN, vy: Number.NEGATIVE_INFINITY },
  });
  assert.equal(Number.isFinite(nonFinite.turnX), true);
  assert.equal(Number.isFinite(nonFinite.lookY), true);
  assert.equal(Number.isFinite(nonFinite.diveTilt), true);
});

test('resolveOrdisRiveTargets produces strong non-zero diveTilt for vertical-only and diagonal velocity', () => {
  // Vertical-only downward swoop while facing left -> strong left dive bank (fixes 0-deg vertical slide bug)
  const verticalDownLeft = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    flightVelocity: { vx: 0, vy: 11 },
  });
  assert.ok(verticalDownLeft.diveTilt <= -0.7, `expected strong negative diveTilt, got ${verticalDownLeft.diveTilt}`);

  // Vertical-only upward swoop while facing right -> strong right bank
  const verticalUpRight = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    flightVelocity: { vx: 0, vy: -10 },
  });
  assert.ok(verticalUpRight.diveTilt >= 0.65, `expected strong positive diveTilt, got ${verticalUpRight.diveTilt}`);

  // Diagonal velocity combines horizontal and vertical speed
  const diag = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'left',
    flightVelocity: { vx: 7, vy: 9 },
  });
  assert.ok(diag.diveTilt >= 0.75 && diag.diveTilt <= 1, `expected strong positive diagonal diveTilt, got ${diag.diveTilt}`);

  // Vertical-only dragInertia (where bodyTiltDeg is 0 and lidLagY is non-zero) also banks
  const verticalInertia = computeOrdisDragInertia(0, 14);
  assert.equal(verticalInertia.bodyTiltDeg, 0);
  const inertiaTarget = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'left',
    dragInertia: verticalInertia,
  });
  assert.ok(inertiaTarget.diveTilt <= -0.5, `expected non-zero diveTilt from vertical dragInertia, got ${inertiaTarget.diveTilt}`);

  // Resting zero inertia & zero velocity -> 0 diveTilt
  const idleTarget = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    dragInertia: ZERO_ORDIS_DRAG_INERTIA,
    flightVelocity: null,
  });
  assert.equal(idleTarget.diveTilt, 0);
});

test('resolveOrdisRiveTargets maps mood numbers, reaction overrides, behavior flags, and reducedMotion', () => {
  const moods = [
    ['idle', 0],
    ['curious', 1],
    ['ready', 2],
    ['thinking', 3],
    ['glitch', 4],
    ['happy', 5],
    ['docked', 6],
    ['smug', 8],
    ['comfort', 9],
  ] as const;

  for (const [mood, expectedNum] of moods) {
    const out = resolveOrdisRiveTargets({ mood, facing: 'right' });
    assert.equal(out.moodNum, expectedNum);
  }

  // propKind mapping & fallback
  assert.equal(resolveOrdisRiveTargets({ mood: 'idle', facing: 'right' }).propKind, 0);
  assert.equal(resolveOrdisRiveTargets({ mood: 'idle', facing: 'right', propKind: 1 }).propKind, 1);
  assert.equal(resolveOrdisRiveTargets({ mood: 'idle', facing: 'right', propKind: 2 }).propKind, 2);
  assert.equal(resolveOrdisRiveTargets({ mood: 'idle', facing: 'right', propKind: 3 }).propKind, 3);

  // Behavior & reaction overrides
  assert.equal(
    resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', behavior: 'doze' }).moodNum,
    7,
  );
  assert.equal(
    resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', reactionKind: 'kuva_spend' }).moodNum,
    4,
  );
  for (const gain of [
    'plat_gain',
    'endo_gain',
    'vitus_gain',
    'steel_essence_gain',
    'aya_gain',
    'kuva_gain',
  ] as const) {
    assert.equal(
      resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', reactionKind: gain }).moodNum,
      5,
    );
  }

  const alert = resolveOrdisRiveTargets({
    mood: 'ready',
    facing: 'left',
    behavior: 'alert_pulse',
    reduced: false,
  });
  assert.equal(alert.alertActive, true);
  assert.equal(alert.scanActive, false);
  assert.equal(alert.voidOut, false);
  assert.equal(alert.reducedMotion, false);

  const scan = resolveOrdisRiveTargets({
    mood: 'thinking',
    facing: 'right',
    behavior: 'scan_beam',
    reduced: true,
  });
  assert.equal(scan.scanActive, true);
  assert.equal(scan.alertActive, false);
  assert.equal(scan.voidOut, false);
  assert.equal(scan.reducedMotion, true);

  const voidOut = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    behavior: 'void_portal_out',
  });
  assert.equal(voidOut.voidOut, true);
});

test('computeOrdisSwoopFrame executes 4-beat aerodynamic swoop choreography', () => {
  const start = { x: 1180, y: 120 };
  const target = { x: 1180, y: 660 };
  // On right edge, inward arc points left (-1, 0)
  const arcDirX = -1;
  const arcDirY = 0;

  // Beat 0: Start
  const f0 = computeOrdisSwoopFrame(0, start, target, arcDirX, arcDirY);
  assert.equal(f0.x, start.x);
  assert.equal(f0.y, start.y);
  assert.equal(f0.diveTilt, 0);
  assert.equal(f0.vx, 0);
  assert.equal(f0.vy, 0);

  // Beat 1 (t=0.08): Anticipation Coil — pulls upward (-7px along -delta) and outward (+7px opposite arc) & banks back (+0.24)
  const fCoil = computeOrdisSwoopFrame(0.08, start, target, arcDirX, arcDirY);
  assert.ok(fCoil.y < start.y - 5, `expected upward coil pull before diving down, got y=${fCoil.y}`);
  assert.ok(fCoil.x > start.x + 5, `expected outward coil opposite inward arc, got x=${fCoil.x}`);
  assert.ok(fCoil.diveTilt > 0.18, `expected anticipation counter-bank > 0.18, got ${fCoil.diveTilt}`);

  // Beat 2 (t=0.45): High-Speed Swoop Arc — inward arc >= 40px, strong dive bank (negative for left bank), tangent turnX
  const fSwoop = computeOrdisSwoopFrame(0.45, start, target, arcDirX, arcDirY);
  const inwardOffset = start.x - fSwoop.x;
  assert.ok(inwardOffset >= 40, `expected >= 40px inward arc offset, got ${inwardOffset}`);
  assert.ok(fSwoop.diveTilt <= -0.82, `expected strong dive bank <= -0.82, got ${fSwoop.diveTilt}`);
  assert.ok(fSwoop.turnX <= -0.8, `expected tangent turnX <= -0.8, got ${fSwoop.turnX}`);
  assert.ok(Math.hypot(fSwoop.vx, fSwoop.vy) > 4, `expected brisk swoop velocity`);

  // Beat 3 (t=0.84): Counter-Flare Braking — diveTilt reverses sign (> +0.25) & overshoots target slightly
  const fFlare = computeOrdisSwoopFrame(0.84, start, target, arcDirX, arcDirY);
  assert.ok(fFlare.diveTilt >= 0.25, `expected counter-flare reversal >= 0.25, got ${fFlare.diveTilt}`);
  assert.ok(fFlare.y > target.y, `expected subtle braking overshoot past target.y, got ${fFlare.y}`);

  // Beat 4 (t=1.0): Damped Settle — exact target, zero velocity, level diveTilt, symmetrical upright turnX
  const fEnd = computeOrdisSwoopFrame(1, start, target, arcDirX, arcDirY);
  assert.equal(fEnd.x, target.x);
  assert.equal(fEnd.y, target.y);
  assert.equal(fEnd.vx, 0);
  assert.equal(fEnd.vy, 0);
  assert.equal(fEnd.diveTilt, 0);
  assert.equal(fEnd.turnX, 0);
  assert.equal(fEnd.facing, 'left');

  // Horizontal swoop & zero-distance safety
  const hSwoop = computeOrdisSwoopFrame(0.45, { x: 100, y: 60 }, { x: 460, y: 60 }, 0, 1);
  assert.ok(hSwoop.y - 60 >= 40, `expected >= 40px downward inward arc on top edge`);
  assert.ok(hSwoop.diveTilt >= 0.82);
  assert.equal(hSwoop.facing, 'right');

  const zeroDist = computeOrdisSwoopFrame(0.5, { x: 200, y: 200 }, { x: 200, y: 200 }, 0, 0);
  assert.equal(Number.isFinite(zeroDist.x), true);
  assert.equal(Number.isFinite(zeroDist.y), true);
  assert.equal(Number.isFinite(zeroDist.diveTilt), true);
});

test('resolveOrdisRiveTargets lets active glitch, reaction, or talking override doze while keeping quiet doze asleep', () => {
  const active = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    talking: true,
    reduced: false,
  });
  assert.equal(active.talking, true);

  const reduced = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    talking: true,
    reduced: true,
  });
  assert.equal(reduced.talking, false);

  // Quiet doze still puts eyes to sleep (moodNum 7) with talking off
  const quietDoze = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'doze',
    facing: 'right',
    talking: false,
    reduced: false,
  });
  assert.equal(quietDoze.moodNum, 7);
  assert.equal(quietDoze.talking, false);

  // Active talking wakes Rive eyes out of doze and pulses vocal layer
  const talkingWhileDozing = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'doze',
    facing: 'right',
    talking: true,
    reduced: false,
  });
  assert.equal(talkingWhileDozing.moodNum, 0);
  assert.equal(talkingWhileDozing.talking, true);

  // Reduced motion keeps talking off even when talking=true during doze
  const reducedTalkingDoze = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'doze',
    facing: 'right',
    talking: true,
    reduced: true,
  });
  assert.equal(reducedTalkingDoze.moodNum, 7);
  assert.equal(reducedTalkingDoze.talking, false);

  // Active glitch overrides doze
  const glitchWhileDozing = resolveOrdisRiveTargets({
    mood: 'glitch',
    behavior: 'doze',
    facing: 'left',
  });
  assert.equal(glitchWhileDozing.moodNum, 4);

  // Active reactions (both gain and spend) override doze
  for (const gainKind of ['plat_gain', 'steel_essence_gain', 'aya_gain'] as const) {
    const gainWhileDozing = resolveOrdisRiveTargets({
      mood: 'idle',
      behavior: 'doze',
      reactionKind: gainKind,
      facing: 'left',
    });
    assert.equal(gainWhileDozing.moodNum, 5);
  }

  const spendWhileDozing = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'doze',
    reactionKind: 'plat_spend',
    facing: 'left',
  });
  assert.equal(spendWhileDozing.moodNum, 0);

  const silent = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
  });
  assert.equal(silent.talking, false);
});

test('resolveOrdisRiveTargets drives subtle lookY, diveTilt, and talking micro-motion for chatter_bob', () => {
  const step0Right = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    behavior: 'chatter_bob',
    reduced: false,
  });
  assert.equal(step0Right.talking, true);
  assert.ok(step0Right.lookY < 0, `expected upward perk lookY < 0, got ${step0Right.lookY}`);
  assert.ok(step0Right.diveTilt > 0, `expected subtle positive tilt when facing right, got ${step0Right.diveTilt}`);

  const step0Left = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    behavior: 'chatter_bob',
    reduced: false,
  });
  assert.equal(step0Left.talking, true);
  assert.ok(step0Left.diveTilt < 0, `expected subtle negative tilt when facing left, got ${step0Left.diveTilt}`);

  // Step 1 nods down and counter-tilts for visible multi-beat bobbing
  const step1Right = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    behavior: 'chatter_bob',
    chatterBobStep: 1,
    reduced: false,
  });
  assert.equal(step1Right.talking, true);
  assert.ok(step1Right.lookY > 0, `expected downward nod lookY > 0 on step 1, got ${step1Right.lookY}`);
  assert.ok(step1Right.diveTilt < 0, `expected counter-tilt on step 1, got ${step1Right.diveTilt}`);

  // Explicit diveTiltOverride takes precedence over chatter_bob micro-tilt
  const overridden = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    behavior: 'chatter_bob',
    diveTiltOverride: 0.75,
    reduced: false,
  });
  assert.equal(overridden.diveTilt, 0.75);

  // Reduced motion disables chatter_bob expressive tilt, lookY offset, and talking pulse
  const reduced = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    behavior: 'chatter_bob',
    reduced: true,
  });
  assert.equal(reduced.lookY, 0);
  assert.equal(reduced.diveTilt, 0);
  assert.equal(reduced.talking, false);
});

test('resolveOrdisRiveTargets resolves audio-reactive voiceLevel and glitchVoice safely', () => {
  const active = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    talking: true,
    voiceLevel: 0.7345,
    glitchVoice: false,
    reduced: false,
  });
  assert.equal(active.talking, true);
  assert.equal(active.voiceLevel, 0.735);
  assert.equal(active.glitchVoice, false);

  const glitchAudio = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    talking: true,
    voiceLevel: 1.8,
    glitchVoice: true,
    reduced: false,
  });
  assert.equal(glitchAudio.voiceLevel, 1);
  assert.equal(glitchAudio.glitchVoice, true);

  // Mood=glitch while talking automatically flags glitchVoice
  const glitchMood = resolveOrdisRiveTargets({
    mood: 'glitch',
    facing: 'left',
    talking: true,
    voiceLevel: 0.5,
  });
  assert.equal(glitchMood.glitchVoice, true);

  // Silent, dozing, or reduced motion clamps voiceLevel to 0 and glitchVoice to false
  const silent = resolveOrdisRiveTargets({
    mood: 'glitch',
    facing: 'left',
    talking: false,
    voiceLevel: 0.9,
    glitchVoice: true,
  });
  assert.equal(silent.voiceLevel, 0);
  assert.equal(silent.glitchVoice, false);

  const reduced = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'right',
    talking: true,
    voiceLevel: 0.8,
    glitchVoice: true,
    reduced: true,
  });
  assert.equal(reduced.voiceLevel, 0);
  assert.equal(reduced.glitchVoice, false);
});

test('resolveOrdisRiveTargets incorporates dragInertia lidLagX and cloakSwayDeg and maps doze mood cleanly', () => {
  const rightRest = resolveOrdisRiveTargets({ mood: 'idle', facing: 'right' });
  const draggedRight = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'right',
    dragInertia: computeOrdisDragInertia(14, 0),
  });
  assert.ok(draggedRight.turnX > rightRest.turnX);
  assert.ok(draggedRight.diveTilt > 0);

  const cloakOnly = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'left',
    dragInertia: { bodyTiltDeg: 0, lidLagX: 10, lidLagY: 0, cloakSwayDeg: 8 },
  });
  assert.ok(cloakOnly.turnX < -0.2);
  assert.ok(cloakOnly.diveTilt < 0);

  const sleepyDoze = resolveOrdisRiveTargets({ mood: 'doze', facing: 'left', talking: false });
  assert.equal(sleepyDoze.moodNum, 7);
  const wakingSpeech = resolveOrdisRiveTargets({ mood: 'doze', facing: 'left', talking: true });
  assert.equal(wakingSpeech.moodNum, 0);
});

test('classifyOrdisBodyZone partitions crown, central optic eye, wings, and core cleanly', () => {
  assert.equal(classifyOrdisBodyZone(0.5, 0.18), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.25, 0.29), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.75, 0.05), 'crown_headpat');

  assert.equal(classifyOrdisBodyZone(0.5, 0.44), 'optic_eye');
  assert.equal(classifyOrdisBodyZone(0.34, 0.30), 'optic_eye');
  assert.equal(classifyOrdisBodyZone(0.66, 0.58), 'optic_eye');

  assert.equal(classifyOrdisBodyZone(0.18, 0.5), 'left_wing');
  assert.equal(classifyOrdisBodyZone(0.15, 0.15), 'left_wing');
  assert.equal(classifyOrdisBodyZone(0.82, 0.5), 'right_wing');
  assert.equal(classifyOrdisBodyZone(0.85, 0.15), 'right_wing');

  assert.equal(classifyOrdisBodyZone(0.5, 0.72), 'core');
  assert.equal(classifyOrdisBodyZone(Number.NaN, 0.5), 'left_wing');
});

test('detectHeadPatStroke recognizes multi-reversal crown strokes and rejects jitter, belly rubs, or slow passes', () => {
  const validPat = [
    { normX: 0.32, normY: 0.2, atMs: 100 },
    { normX: 0.56, normY: 0.21, atMs: 360 },
    { normX: 0.34, normY: 0.19, atMs: 640 },
    { normX: 0.58, normY: 0.22, atMs: 920 },
  ];
  assert.equal(detectHeadPatStroke(validPat), true);

  // Entering from lower body before stroking the crown still detects the crown stroke
  const enteredFromBottom = [
    { normX: 0.5, normY: 0.78, atMs: 20 },
    ...validPat,
  ];
  assert.equal(detectHeadPatStroke(enteredFromBottom), true);

  // Micro-jitter in place does not false-trigger
  const jitter = [
    { normX: 0.5, normY: 0.2, atMs: 0 },
    { normX: 0.52, normY: 0.2, atMs: 100 },
    { normX: 0.49, normY: 0.2, atMs: 200 },
    { normX: 0.52, normY: 0.2, atMs: 300 },
    { normX: 0.49, normY: 0.2, atMs: 400 },
  ];
  assert.equal(detectHeadPatStroke(jitter), false);

  // Single pass across crown without reversals is rejected
  const singlePass = [
    { normX: 0.2, normY: 0.2, atMs: 0 },
    { normX: 0.4, normY: 0.2, atMs: 200 },
    { normX: 0.6, normY: 0.2, atMs: 400 },
    { normX: 0.8, normY: 0.2, atMs: 600 },
  ];
  assert.equal(detectHeadPatStroke(singlePass), false);

  // Lower-body horizontal motion (normY > 0.42) is rejected
  const lowerBody = validPat.map(s => ({ ...s, normY: 0.65 }));
  assert.equal(detectHeadPatStroke(lowerBody), false);

  // Too slow (> 1400ms across reversals) is rejected
  const tooSlow = [
    { normX: 0.32, normY: 0.2, atMs: 0 },
    { normX: 0.58, normY: 0.2, atMs: 800 },
    { normX: 0.32, normY: 0.2, atMs: 1600 },
    { normX: 0.58, normY: 0.2, atMs: 2400 },
  ];
  assert.equal(detectHeadPatStroke(tooSlow), false);
});

test('resolveOrdisPhysiology smoothly scales blink interval, hover speed/amplitude, and wing pulse boost', () => {
  const sleepy = resolveOrdisPhysiology(-0.2, 0.1);
  const neutral = resolveOrdisPhysiology(0, 0.5);
  const lively = resolveOrdisPhysiology(0.85, 0.92);

  assert.ok(sleepy.blinkIntervalMs > neutral.blinkIntervalMs);
  assert.ok(neutral.blinkIntervalMs > lively.blinkIntervalMs);
  assert.ok(lively.hoverSpeedScale > neutral.hoverSpeedScale);
  assert.ok(neutral.hoverSpeedScale > sleepy.hoverSpeedScale);
  assert.ok(lively.hoverAmpScale > sleepy.hoverAmpScale);
  assert.ok(lively.wingPulseBoost > sleepy.wingPulseBoost);

  const clamped = resolveOrdisPhysiology(Number.NaN, Number.POSITIVE_INFINITY);
  assert.equal(Number.isFinite(clamped.blinkIntervalMs), true);
  assert.equal(Number.isFinite(clamped.hoverSpeedScale), true);
  assert.equal(Number.isFinite(clamped.hoverAmpScale), true);
  assert.equal(Number.isFinite(clamped.wingPulseBoost), true);
});

test('resolveOrdisRiveTargets mutes ambient look and inertia under reducedMotion or quiet doze, animates look_around and patrol_hop, and normalizes -0', () => {
  const heavyInertia = computeOrdisDragInertia(16, 12);

  const reducedMuted = resolveOrdisRiveTargets({
    mood: 'curious',
    facing: 'right',
    look: { dx: 3.5, dy: 2.4 },
    dragInertia: heavyInertia,
    flightVelocity: { vx: 9, vy: 8 },
    reduced: true,
  });
  assert.equal(Object.is(reducedMuted.turnX, 0), true);
  assert.equal(Object.is(reducedMuted.lookY, 0), true);
  assert.equal(Object.is(reducedMuted.diveTilt, 0), true);

  const quietDozeMuted = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'doze',
    facing: 'left',
    talking: false,
    look: { dx: -3.5, dy: 2.0 },
    dragInertia: heavyInertia,
    flightVelocity: { vx: -8, vy: 7 },
    reduced: false,
  });
  assert.equal(quietDozeMuted.moodNum, 7);
  assert.equal(Object.is(quietDozeMuted.turnX, 0), true);
  assert.equal(Object.is(quietDozeMuted.lookY, 0), true);
  assert.equal(Object.is(quietDozeMuted.diveTilt, 0), true);

  const lookAroundRight = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'look_around',
    facing: 'right',
    reduced: false,
  });
  assert.equal(lookAroundRight.moodNum, 1);
  assert.ok(lookAroundRight.turnX > 0.25);
  assert.ok(lookAroundRight.lookY < 0);

  const lookAroundLeft = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'look_around',
    facing: 'left',
    reduced: false,
  });
  assert.equal(lookAroundLeft.moodNum, 1);
  assert.ok(lookAroundLeft.turnX < -0.25);

  const patrolHopRight = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'patrol_hop',
    facing: 'right',
    reduced: false,
  });
  assert.equal(patrolHopRight.moodNum, 1);
  assert.ok(patrolHopRight.diveTilt > 0.15);

  const patrolHopLeft = resolveOrdisRiveTargets({
    mood: 'idle',
    behavior: 'patrol_hop',
    facing: 'left',
    reduced: false,
  });
  assert.equal(patrolHopLeft.moodNum, 1);
  assert.ok(patrolHopLeft.diveTilt < -0.15);

  const nearNegZero = resolveOrdisRiveTargets({
    mood: 'idle',
    facing: 'left',
    turnXOverride: -0.0001,
    diveTiltOverride: -0.0001,
    look: { dx: 0, dy: -0.0001 },
  });
  assert.equal(Object.is(nearNegZero.turnX, 0), true);
  assert.equal(Object.is(nearNegZero.lookY, 0), true);
  assert.equal(Object.is(nearNegZero.diveTilt, 0), true);
});

test('detectHeadPatStroke discards out-of-bounds pointer samples outside avatar frame', () => {
  const outOfBoundsStroke = [
    { normX: -0.4, normY: 0.16, atMs: 100 },
    { normX: 1.4, normY: 0.16, atMs: 320 },
    { normX: -0.35, normY: 0.15, atMs: 560 },
    { normX: 1.35, normY: 0.15, atMs: 800 },
  ];
  assert.equal(detectHeadPatStroke(outOfBoundsStroke), false);

  const aboveCrownFrame = [
    { normX: 0.3, normY: -0.25, atMs: 100 },
    { normX: 0.68, normY: -0.25, atMs: 320 },
    { normX: 0.32, normY: -0.25, atMs: 560 },
    { normX: 0.66, normY: -0.25, atMs: 800 },
  ];
  assert.equal(detectHeadPatStroke(aboveCrownFrame, 'daklo'), false);
});

test('per-pet appearance kinematics differentiate turnX, diveTilt, swoop trajectories, physiology, and new behavior moods', () => {
  // 1. Same cursor look & flight velocity produce stronger owl head-turn and calmer body bank on Daklo vs Sentinel
  const sentinelKin = resolveOrdisRiveTargets({
    appearance: 'sentinel',
    mood: 'idle',
    facing: 'right',
    behavior: 'look_around',
    flightVelocity: { vx: 8, vy: 4 },
  });
  const dakloKin = resolveOrdisRiveTargets({
    appearance: 'daklo',
    mood: 'idle',
    facing: 'right',
    behavior: 'look_around',
    flightVelocity: { vx: 8, vy: 4 },
  });
  const cephalonKin = resolveOrdisRiveTargets({
    appearance: 'cephalon',
    mood: 'idle',
    facing: 'right',
    behavior: 'look_around',
    flightVelocity: { vx: 8, vy: 4 },
  });
  assert.ok(dakloKin.turnX > sentinelKin.turnX, 'Daklo owl head-turn should exceed Sentinel');
  assert.ok(dakloKin.lookY < sentinelKin.lookY, 'Daklo owl gaze perk should lift more during look_around');
  assert.ok(dakloKin.diveTilt < sentinelKin.diveTilt, 'Daklo regal bank should be gentler than Sentinel');
  assert.ok(cephalonKin.diveTilt < dakloKin.diveTilt, 'Cephalon hologram bank should stay flattest');

  // 2. New action behaviors map to appropriate underlying Rive mood postures in idle
  assert.equal(
    resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', behavior: 'relic_crack' }).moodNum,
    5,
  );
  assert.equal(
    resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', behavior: 'shawzin_jam' }).moodNum,
    5,
  );
  assert.equal(
    resolveOrdisRiveTargets({ mood: 'idle', facing: 'left', behavior: 'scanner_sweep' }).moodNum,
    1,
  );

  // 3. Swoop duration & trajectory arc differentiate Daklo (stately high owl glide) vs Sentinel vs Cephalon (brisk flat zip)
  assert.ok(resolveSwoopDurationMs('daklo') > resolveSwoopDurationMs('sentinel'));
  assert.ok(resolveSwoopDurationMs('sentinel') > resolveSwoopDurationMs('cephalon'));

  const start = { x: 120, y: 200 };
  const target = { x: 520, y: 200 };
  const trajSentinel = computeSwoopTrajectory({
    start,
    target,
    arcDirX: 0,
    arcDirY: -1,
    appearance: 'sentinel',
    sampleCount: 20,
  });
  const trajDaklo = computeSwoopTrajectory({
    start,
    target,
    arcDirX: 0,
    arcDirY: -1,
    appearance: 'daklo',
    sampleCount: 20,
  });
  const trajCephalon = computeSwoopTrajectory({
    start,
    target,
    arcDirX: 0,
    arcDirY: -1,
    appearance: 'cephalon',
    sampleCount: 20,
  });
  assert.ok(trajDaklo.arcLiftPx > trajSentinel.arcLiftPx);
  assert.ok(trajSentinel.arcLiftPx > trajCephalon.arcLiftPx);
  assert.equal(trajDaklo.frames.at(-1)?.x, target.x);
  assert.equal(trajCephalon.frames.at(-1)?.x, target.x);

  // 4. Physiology scales blink interval & hover calmness per pet
  const physSentinel = resolveOrdisPhysiology(0, 0.5, 'sentinel');
  const physDaklo = resolveOrdisPhysiology(0, 0.5, 'daklo');
  const physDaFeiYu = resolveOrdisPhysiology(0, 0.5, 'dafeiyu');
  assert.ok(physDaklo.blinkIntervalMs > physSentinel.blinkIntervalMs);
  assert.ok(physDaklo.hoverSpeedScale < physSentinel.hoverSpeedScale);
  assert.ok(physDaklo.hoverAmpScale < physSentinel.hoverAmpScale);
  assert.ok(physDaFeiYu.hoverSpeedScale < physSentinel.hoverSpeedScale);
  assert.ok(physDaFeiYu.hoverAmpScale < physSentinel.hoverAmpScale);

  const dafeiyuKin = resolveOrdisRiveTargets({
    appearance: 'dafeiyu',
    mood: 'idle',
    facing: 'right',
    behavior: 'look_around',
  });
  assert.equal(dafeiyuKin.lookY, -0.1);
});
