import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import {
  COMPANION_APPEARANCE_IDS,
  COMPANION_PET_LIST,
  COMPANION_PET_REGISTRY,
  COMPANION_RIVE_CONTRACT_VERSION,
  COMPANION_RIVE_VM_INPUTS,
  COMPANION_SHOWCASE_ACTIONS,
  DEFAULT_COMPANION_APPEARANCE,
  type OrdisAppearance,
  companionHasBuiltInPortal,
  cycleNextCompanionAppearance,
  getCompanionBehaviorProfile,
  getCompanionPetSpec,
  getCompanionShowcaseActions,
  isCompanionAppearance,
  isRiveCompanionAppearance,
  parseCompanionAppearance,
  pickCompanionMicroIdleBehavior,
} from '../src/companionPetRegistryModel.ts';
import {
  classifyOrdisBodyZone,
  detectHeadPatStroke,
  type OrdisPointerSample,
} from '../src/ordisRiveModel.ts';

function assertZeroRmlConflictsAndDuplicateIds(rml: string, label: string) {
  const idCounts = new Map<string, number>();
  for (const m of rml.matchAll(/\bid="([^"]+)"/g)) {
    idCounts.set(m[1], (idCounts.get(m[1]) ?? 0) + 1);
  }
  const duplicateIds = [...idCounts.entries()].filter(([, count]) => count > 1);
  assert.deepEqual(duplicateIds, [], `${label} contains duplicate RML IDs`);

  const animProps = new Map<string, Set<string>>();
  for (const m of rml.matchAll(/<LinearAnimation\b([^>]*)>([\s\S]*?)<\/LinearAnimation>/g)) {
    const idMatch = m[1].match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    const props = new Set<string>();
    for (const obj of m[2].matchAll(/<KeyedObject\b[^>]*\bobjectId="([^"]+)"[^>]*>([\s\S]*?)<\/KeyedObject>/g)) {
      for (const kp of obj[2].matchAll(/<KeyedProperty\b[^>]*\bproperty="([^"]+)"/g)) {
        props.add(`${obj[1]}|${kp[1]}`);
      }
    }
    animProps.set(idMatch[1], props);
  }

  const propDrivers = new Map<string, Set<string>>();
  const recordDriver = (propKey: string, driverName: string) => {
    let set = propDrivers.get(propKey);
    if (!set) {
      set = new Set<string>();
      propDrivers.set(propKey, set);
    }
    set.add(driverName);
  };

  for (const jm of rml.matchAll(/<Joystick\b([^>]*)>/g)) {
    const nameMatch = jm[1].match(/\bname="([^"]+)"/);
    const driver = `Joystick:${nameMatch ? nameMatch[1] : 'unknown'}`;
    for (const axisAttr of ['xId', 'yId']) {
      const am = jm[1].match(new RegExp(`\\b${axisAttr}="([^"]+)"`));
      const set = am ? animProps.get(am[1]) : undefined;
      if (set) {
        for (const p of set) recordDriver(p, driver);
      }
    }
  }

  for (const lm of rml.matchAll(/<StateMachineLayer\b([^>]*)>([\s\S]*?)<\/StateMachineLayer>/g)) {
    const nameMatch = lm[1].match(/\bname="([^"]+)"/);
    const driver = `Layer:${nameMatch ? nameMatch[1] : 'unknown'}`;
    for (const am of lm[2].matchAll(/\banimationId="([^"]+)"/g)) {
      const set = animProps.get(am[1]);
      if (set) {
        for (const p of set) recordDriver(p, driver);
      }
    }
  }

  const conflicts = [...propDrivers.entries()]
    .filter(([, drivers]) => drivers.size > 1)
    .map(([prop, drivers]) => `${prop} -> ${[...drivers].join(', ')}`);
  assert.deepEqual(conflicts, [], `${label} contains multi-driver property conflicts`);
}

test('companionPetRegistryModel exposes pure-Rive descriptors and cycling across sentinel, daklo, cephalon, and dafeiyu', () => {
  assert.deepEqual(COMPANION_APPEARANCE_IDS, ['sentinel', 'daklo', 'cephalon', 'dafeiyu']);
  assert.equal(DEFAULT_COMPANION_APPEARANCE, 'sentinel');
  assert.equal(COMPANION_PET_LIST.length, 4);

  assert.equal(isCompanionAppearance('sentinel'), true);
  assert.equal(isCompanionAppearance('daklo'), true);
  assert.equal(isCompanionAppearance('cephalon'), true);
  assert.equal(isCompanionAppearance('dafeiyu'), true);
  assert.equal(isCompanionAppearance('unknown'), false);
  assert.equal(isCompanionAppearance(null), false);

  assert.equal(parseCompanionAppearance('daklo'), 'daklo');
  assert.equal(parseCompanionAppearance('cephalon'), 'cephalon');
  assert.equal(parseCompanionAppearance('dafeiyu'), 'dafeiyu');
  assert.equal(parseCompanionAppearance('invalid'), 'sentinel');

  for (const id of COMPANION_APPEARANCE_IDS) {
    assert.equal(isRiveCompanionAppearance(id), true);
    assert.equal(companionHasBuiltInPortal(id), true);
    const spec = getCompanionPetSpec(id);
    assert.equal('droneFallback' in spec, false);
    assert.equal(spec.rive.contractVersion, COMPANION_RIVE_CONTRACT_VERSION);
    assert.equal(spec.rive.hasBuiltInPortal, true);
    assert.ok(spec.bubbleTag.length > 0);
    assert.ok(spec.partInteractions.headpat.zh.length > 0);
    assert.ok(spec.partInteractions.optic_eye.en.length > 0);
  }

  assert.equal(cycleNextCompanionAppearance('sentinel'), 'daklo');
  assert.equal(cycleNextCompanionAppearance('daklo'), 'cephalon');
  assert.equal(cycleNextCompanionAppearance('cephalon'), 'dafeiyu');
  assert.equal(cycleNextCompanionAppearance('dafeiyu'), 'sentinel');

  const sentinelSpec = getCompanionPetSpec('sentinel');
  assert.equal(sentinelSpec.rive.assetKey, 'ordis-sentinel');
  assert.equal(sentinelSpec.rive.artboard, 'OrdisSentinel');
  assert.equal(sentinelSpec.rive.stateMachine, 'OrdisStateMachine');
  assert.equal(sentinelSpec.rive.viewModel, 'OrdisVM');

  const dakloSpec = getCompanionPetSpec('daklo');
  assert.equal(dakloSpec.titleZh, '中枢达克洛');
  assert.equal(dakloSpec.titleEn, 'Cephalon Daklo');
  assert.equal(dakloSpec.rive.assetKey, 'cephalon-daklo');
  assert.equal(dakloSpec.rive.artboard, 'CephalonDaklo');
  assert.equal(dakloSpec.rive.stateMachine, 'CompanionStateMachine');
  assert.equal(dakloSpec.rive.viewModel, 'CompanionVM');

  const cephalonSpec = getCompanionPetSpec('cephalon');
  assert.equal(cephalonSpec.titleZh, '经典蓝方块');
  assert.equal(cephalonSpec.titleEn, 'Classic Cephalon');
  assert.equal(cephalonSpec.rive.assetKey, 'ordis-cephalon');
  assert.equal(cephalonSpec.rive.artboard, 'OrdisCephalon');
  assert.equal(cephalonSpec.rive.stateMachine, 'CompanionStateMachine');
  assert.equal(cephalonSpec.rive.viewModel, 'CompanionVM');

  const dafeiyuSpec = getCompanionPetSpec('dafeiyu');
  assert.equal(dafeiyuSpec.titleZh, '大肥鱼');
  assert.equal(dafeiyuSpec.titleEn, 'DaFeiYu');
  assert.equal(dafeiyuSpec.bubbleTag, 'DAFEIYU');
  assert.equal(dafeiyuSpec.rive.assetKey, 'dafeiyu-maid');
  assert.equal(dafeiyuSpec.rive.artboard, 'DaFeiYuMaid');
  assert.equal(dafeiyuSpec.rive.stateMachine, 'CompanionStateMachine');
  assert.equal(dafeiyuSpec.rive.viewModel, 'CompanionVM');
  assert.equal(dafeiyuSpec.behaviorProfile.audioProfile, 'dafeiyu');
  assert.equal(dafeiyuSpec.behaviorProfile.audioPitchMultiplier, 1.24);
  assert.equal(dafeiyuSpec.partInteractions.optic_eye.opticPokeMood, 'curious');

  const dafeiyuActions = getCompanionShowcaseActions('dafeiyu');
  assert.equal(dafeiyuActions.length, COMPANION_SHOWCASE_ACTIONS.length);
  assert.equal(dafeiyuActions.find(a => a.id === 'idle_glitch')?.shortZh, '铁锅扣头');
  assert.equal(dafeiyuActions.find(a => a.id === 'prop_juggle')?.shortZh, '2000Token');
  assert.deepEqual(getCompanionShowcaseActions('sentinel'), COMPANION_SHOWCASE_ACTIONS);
});

test('companionPetRegistryModel rejects Object.prototype keys and eliminates procedural fallback branches', () => {
  for (const protoKey of ['toString', 'constructor', '__proto__', 'valueOf']) {
    assert.equal(isCompanionAppearance(protoKey), false);
    assert.equal(parseCompanionAppearance(protoKey), 'sentinel');
    assert.equal(getCompanionPetSpec(protoKey as OrdisAppearance).id, 'sentinel');
    assert.equal(cycleNextCompanionAppearance(protoKey as OrdisAppearance), 'sentinel');
  }

  const registrySource = readFileSync(new URL('../src/companionPetRegistryModel.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(registrySource, /droneFallback|CompanionRendererKind|'procedural'/);
});

test('all 3 Rive companion projects satisfy CompanionRiveContract v1, maintain zero RML conflicts, and ship synced .riv and RGBA preview PNGs', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const rmlTargets = [
    {
      spec: COMPANION_PET_REGISTRY.sentinel,
      slug: 'ordis-sentinel',
    },
    {
      spec: COMPANION_PET_REGISTRY.daklo,
      slug: 'cephalon-daklo',
    },
    {
      spec: COMPANION_PET_REGISTRY.cephalon,
      slug: 'ordis-cephalon',
    },
  ] as const;

  for (const target of rmlTargets) {
    assert.equal(target.spec.rive.assetKey, target.slug);
    const rmlUrl = new URL(`../rive/${target.slug}/scene.rml`, import.meta.url);
    const buildRivUrl = new URL(`../rive/${target.slug}/build/${target.slug}.riv`, import.meta.url);
    const assetRivUrl = new URL(`../src/assets/${target.slug}.riv`, import.meta.url);
    const previewPngUrl = new URL(`../src/assets/${target.slug}-preview.png`, import.meta.url);

    const rml = readFileSync(rmlUrl, 'utf8');
    assert.match(rml, new RegExp(`<Artboard[^>]*\\bname="${target.spec.rive.artboard}"`));
    assert.match(rml, new RegExp(`<StateMachine[^>]*\\bname="${target.spec.rive.stateMachine}"`));
    assert.match(rml, new RegExp(`<ViewModel[^>]*\\bname="${target.spec.rive.viewModel}"`));

    for (const numName of COMPANION_RIVE_VM_INPUTS.numbers) {
      assert.match(
        rml,
        new RegExp(`<ViewModelPropertyNumber[^>]*\\bname="${numName}"`),
        `${target.spec.id} missing ViewModelPropertyNumber '${numName}'`,
      );
    }

    for (const boolName of COMPANION_RIVE_VM_INPUTS.booleans) {
      assert.match(
        rml,
        new RegExp(`<ViewModelPropertyBoolean[^>]*\\bname="${boolName}"`),
        `${target.spec.id} missing ViewModelPropertyBoolean '${boolName}'`,
      );
    }

    for (const trigName of COMPANION_RIVE_VM_INPUTS.triggers) {
      assert.match(
        rml,
        new RegExp(`<ViewModelPropertyTrigger[^>]*\\bname="${trigName}"`),
        `${target.spec.id} missing ViewModelPropertyTrigger '${trigName}'`,
      );
    }

    assertZeroRmlConflictsAndDuplicateIds(rml, target.slug);

    const rivBytes = readFileSync(assetRivUrl);
    assert.ok(rivBytes.byteLength > 10_000, `${target.slug}.riv unexpectedly small`);
    assert.equal(rivBytes.subarray(0, 4).toString('ascii'), 'RIVE');
    if (existsSync(buildRivUrl)) {
      const assetSha = createHash('sha256').update(rivBytes).digest('hex');
      const buildSha = createHash('sha256').update(readFileSync(buildRivUrl)).digest('hex');
      assert.equal(assetSha, buildSha, `${target.slug}.riv SHA-256 differs from build/${target.slug}.riv`);
    }

    const pngBytes = readFileSync(previewPngUrl);
    assert.ok(pngBytes.byteLength > 5_000 && pngBytes.byteLength < 250_000, `${target.slug}-preview.png size out of bounds`);
    assert.equal(Buffer.compare(pngBytes.subarray(0, 8), pngMagic), 0, `${target.slug}-preview.png invalid PNG signature`);
    assert.equal(pngBytes.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(pngBytes.readUInt32BE(16), 256, `${target.slug}-preview.png expected width 256`);
    assert.equal(pngBytes.readUInt32BE(20), 256, `${target.slug}-preview.png expected height 256`);
    assert.equal(pngBytes[24], 8, `${target.slug}-preview.png expected 8-bit depth`);
    assert.equal(pngBytes[25], 6, `${target.slug}-preview.png expected RGBA colorType 6`);
  }

  const obsoletePngs = [
    'ordis-sentinel-body.png',
    'ordis-sentinel-lid.png',
    'daklo-sentinel-body.png',
    'daklo-sentinel-lid.png',
    'daklo-sentinel-brow.png',
    'ordis-classic-diamond.png',
  ];
  for (const obsolete of obsoletePngs) {
    assert.equal(
      existsSync(new URL(`../src/assets/${obsolete}`, import.meta.url)),
      false,
      `obsolete sprite ${obsolete} should be removed from desktop/src/assets`,
    );
  }
});

test('cephalon-daklo and ordis-cephalon RML rigs preserve draw-order, portal parking, and embedded asset invariants', () => {
  const dakloRml = readFileSync(new URL('../rive/cephalon-daklo/scene.rml', import.meta.url), 'utf8');
  const browIdx = dakloRml.indexOf('name="LidBrowOverhangWrap" id="0:1400"');
  const lipIdx = dakloRml.indexOf('name="LidScrollWrap" id="0:1100"');
  assert.ok(browIdx > 0 && lipIdx > 0 && browIdx < lipIdx);
  assert.match(dakloRml, /<Shape[^>]*name="NovaBackRingStroke"[\s\S]*?<Ellipse width="168" height="504"/);
  assert.match(dakloRml, /<Shape[^>]*name="VoidAbyssDisc"[\s\S]*?<Ellipse width="504" height="504"/);
  assert.doesNotMatch(dakloRml, /0072F7E8/i);
  assert.match(dakloRml, /objectId="0:1405"/);
  assert.match(dakloRml, /objectId="0:1410"/);
  assert.match(dakloRml, /objectId="0:1411"/);
  assert.match(dakloRml, /objectId="0:1414"/);

  const cephalonRml = readFileSync(new URL('../rive/ordis-cephalon/scene.rml', import.meta.url), 'utf8');
  assert.match(cephalonRml, /<Shape[^>]*x="600"[^>]*name="VoidClipMask"/);
  assert.match(cephalonRml, /<ImageAsset[^>]*file="ordis-classic-diamond\.png"/);
  for (const propFile of ['prop-platinum.png', 'prop-ducats.png', 'prop-endo.png', 'prop-kuva.png']) {
    assert.match(cephalonRml, new RegExp(`<ImageAsset[^>]*file="${propFile}"`));
  }
});

test('classifyOrdisBodyZone and detectHeadPatStroke honor per-pet anatomical hit zones across sentinel, daklo, and cephalon', () => {
  assert.equal(classifyOrdisBodyZone(0.5, 0.12, 'daklo'), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.5, 0.22, 'daklo'), 'optic_eye');
  assert.equal(classifyOrdisBodyZone(0.2, 0.5, 'daklo'), 'left_wing');
  assert.equal(classifyOrdisBodyZone(0.8, 0.5, 'daklo'), 'right_wing');
  assert.equal(classifyOrdisBodyZone(0.5, 0.52, 'daklo'), 'core');

  assert.equal(classifyOrdisBodyZone(0.5, 0.22, 'sentinel'), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.5, 0.42, 'sentinel'), 'optic_eye');

  assert.equal(classifyOrdisBodyZone(0.5, 0.2, 'cephalon'), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.5, 0.45, 'cephalon'), 'optic_eye');
  assert.equal(classifyOrdisBodyZone(0.2, 0.5, 'cephalon'), 'left_wing');
  assert.equal(classifyOrdisBodyZone(0.8, 0.5, 'cephalon'), 'right_wing');
  assert.equal(classifyOrdisBodyZone(0.5, 0.72, 'cephalon'), 'core');

  const dakloHornStroke: OrdisPointerSample[] = [
    { normX: 0.3, normY: 0.14, atMs: 100 },
    { normX: 0.68, normY: 0.15, atMs: 320 },
    { normX: 0.32, normY: 0.16, atMs: 560 },
    { normX: 0.66, normY: 0.14, atMs: 820 },
  ];
  assert.equal(detectHeadPatStroke(dakloHornStroke, 'daklo'), true);

  const cephalonApexStroke: OrdisPointerSample[] = [
    { normX: 0.32, normY: 0.22, atMs: 100 },
    { normX: 0.68, normY: 0.24, atMs: 320 },
    { normX: 0.34, normY: 0.21, atMs: 560 },
    { normX: 0.66, normY: 0.23, atMs: 820 },
  ];
  assert.equal(detectHeadPatStroke(cephalonApexStroke, 'cephalon'), true);

  const lowBellyStroke: OrdisPointerSample[] = [
    { normX: 0.3, normY: 0.52, atMs: 100 },
    { normX: 0.68, normY: 0.54, atMs: 320 },
    { normX: 0.32, normY: 0.53, atMs: 560 },
    { normX: 0.66, normY: 0.52, atMs: 820 },
  ];
  assert.equal(detectHeadPatStroke(lowBellyStroke, 'daklo'), false);
  assert.equal(detectHeadPatStroke(lowBellyStroke, 'cephalon'), false);

  assert.equal(classifyOrdisBodyZone(0.5, 0.18, 'dafeiyu'), 'crown_headpat');
  assert.equal(classifyOrdisBodyZone(0.5, 0.38, 'dafeiyu'), 'optic_eye');
  assert.equal(classifyOrdisBodyZone(0.2, 0.5, 'dafeiyu'), 'left_wing');
  assert.equal(classifyOrdisBodyZone(0.8, 0.5, 'dafeiyu'), 'right_wing');
  assert.equal(classifyOrdisBodyZone(0.5, 0.65, 'dafeiyu'), 'core');
  assert.equal(detectHeadPatStroke(cephalonApexStroke, 'dafeiyu'), true);
  assert.equal(detectHeadPatStroke(lowBellyStroke, 'dafeiyu'), false);
});

test('all 3 Rive rigs expose 11 VM triggers, 3 new action timelines with frame-0 opacity resets, and genuine Daklo vs Sentinel pose divergence', () => {
  assert.equal(COMPANION_RIVE_VM_INPUTS.triggers.length, 11);
  for (const trig of ['relicCrack', 'scannerSweep', 'shawzinJam'] as const) {
    assert.ok(COMPANION_RIVE_VM_INPUTS.triggers.includes(trig));
  }
  assert.equal(COMPANION_SHOWCASE_ACTIONS.length, 8);

  const slugs = ['ordis-sentinel', 'cephalon-daklo', 'ordis-cephalon'] as const;
  for (const slug of slugs) {
    const rml = readFileSync(new URL(`../rive/${slug}/scene.rml`, import.meta.url), 'utf8');

    for (const trig of ['relicCrack', 'scannerSweep', 'shawzinJam']) {
      const propMatch =
        rml.match(new RegExp(`<ViewModelPropertyTrigger[^>]*\\bname="${trig}"[^>]*\\bid="([^"]+)"`)) ??
        rml.match(new RegExp(`<ViewModelPropertyTrigger[^>]*\\bid="([^"]+)"[^>]*\\bname="${trig}"`));
      assert.ok(propMatch, `${slug} missing ViewModelPropertyTrigger ${trig}`);
      const propId = propMatch[1];
      assert.match(
        rml,
        new RegExp(`<ViewModelInstanceTrigger[^>]*\\bviewModelPropertyId="${propId}"`),
        `${slug} missing ViewModelInstanceTrigger for ${trig} (${propId})`,
      );
    }

    for (const [animName, dur] of [
      ['RelicCrackAnim', '144'],
      ['ScannerSweepAnim', '132'],
      ['ShawzinJamAnim', '150'],
    ] as const) {
      const animTag = rml.match(new RegExp(`<LinearAnimation\\b[^>]*\\bname="${animName}"[^>]*>`));
      assert.ok(animTag, `${slug} missing ${animName}`);
      assert.match(animTag[0], new RegExp(`\\bduration="${dur}"`));
      assert.match(animTag[0], /\bfps="60"/);
    }

    for (const propPng of ['prop-relic.png', 'prop-forma.png']) {
      const pngUrl = new URL(`../rive/${slug}/${propPng}`, import.meta.url);
      assert.equal(existsSync(pngUrl), true, `${slug} missing ${propPng}`);
      assert.ok(readFileSync(pngUrl).byteLength > 500, `${slug}/${propPng} unexpectedly tiny`);
      assert.match(rml, new RegExp(`<ImageAsset[^>]*file="${propPng}"`));
    }

    const triggerIdleMatch = rml.match(
      /<LinearAnimation\b[^>]*\bname="TriggerIdle"[^>]*>([\s\S]*?)<\/LinearAnimation>/,
    );
    assert.ok(triggerIdleMatch, `${slug} missing TriggerIdle`);
    const triggerLayerMatch = rml.match(
      /<StateMachineLayer\b[^>]*\bname="TriggerActionLayer"[^>]*>([\s\S]*?)<\/StateMachineLayer>/,
    );
    assert.ok(triggerLayerMatch, `${slug} missing TriggerActionLayer`);
    const layerAnimIds = [...triggerLayerMatch[1].matchAll(/\banimationId="([^"]+)"/g)].map(m => m[1]);
    assert.ok(layerAnimIds.length >= 9, `${slug} expected >= 9 TriggerActionLayer animations`);

    for (const fxName of ['RelicCrackFxWrap', 'ScannerFxWrap', 'ShawzinFxWrap']) {
      const fxMatch =
        rml.match(new RegExp(`name="${fxName}"[^>]*\\bid="([^"]+)"`)) ??
        rml.match(new RegExp(`\\bid="([^"]+)"[^>]*\\bname="${fxName}"`));
      assert.ok(fxMatch, `${slug} missing ${fxName}`);
      const fxId = fxMatch[1];

      const idleObj = triggerIdleMatch[1].match(
        new RegExp(`<KeyedObject\\b[^>]*\\bobjectId="${fxId}"[^>]*>([\\s\\S]*?)<\\/KeyedObject>`),
      );
      assert.ok(idleObj && /property="opacity"[\s\S]*?value="0"/.test(idleObj[1]), `${slug} TriggerIdle must reset ${fxName} opacity=0`);

      for (const animId of new Set(layerAnimIds)) {
        const animMatch = rml.match(
          new RegExp(`<LinearAnimation\\b[^>]*\\bid="${animId}"[^>]*>([\\s\\S]*?)<\\/LinearAnimation>`),
        );
        assert.ok(animMatch, `${slug} missing animation ${animId}`);
        const actObj = animMatch[1].match(
          new RegExp(`<KeyedObject\\b[^>]*\\bobjectId="${fxId}"[^>]*>([\\s\\S]*?)<\\/KeyedObject>`),
        );
        assert.ok(
          actObj &&
            /property="opacity"[\s\S]*?(?:frame="0"[^>]*value="0"|value="0"[^>]*frame="0")/.test(actObj[1]),
          `${slug} animation ${animId} must reset ${fxName} opacity=0 at frame=0`,
        );
      }
    }
  }

  // Verify Daklo's owl poses genuinely diverge from Sentinel's aerial drone poses
  const sentinelRml = readFileSync(new URL('../rive/ordis-sentinel/scene.rml', import.meta.url), 'utf8');
  const dakloRml = readFileSync(new URL('../rive/cephalon-daklo/scene.rml', import.meta.url), 'utf8');
  for (const [animId, expectedSentinelDur, expectedDakloDur] of [
    ['0:310', '168', '240'],
    ['0:311', '132', '180'],
    ['0:317', '240', '300'],
    ['0:321', '10', '16'],
    ['0:351', '40', '48'],
  ] as const) {
    const sAnim = sentinelRml.match(
      new RegExp(`<LinearAnimation\\b[^>]*\\bid="${animId}"[^>]*>[\\s\\S]*?<\\/LinearAnimation>`),
    );
    const dAnim = dakloRml.match(
      new RegExp(`<LinearAnimation\\b[^>]*\\bid="${animId}"[^>]*>[\\s\\S]*?<\\/LinearAnimation>`),
    );
    assert.ok(sAnim && dAnim, `expected ${animId} in both sentinel and daklo`);
    assert.notEqual(dAnim[0], sAnim[0], `Daklo ${animId} must not clone Sentinel`);
    assert.match(sAnim[0], new RegExp(`\\bduration="${expectedSentinelDur}"`));
    assert.match(dAnim[0], new RegExp(`\\bduration="${expectedDakloDur}"`));
  }
});

test('COMPANION_PET_REGISTRY defines distinct per-pet behaviorProfiles and weighted micro-idle selection', () => {
  const sentinel = getCompanionBehaviorProfile('sentinel');
  const daklo = getCompanionBehaviorProfile('daklo');
  const cephalon = getCompanionBehaviorProfile('cephalon');

  // Swoop flight duration & arc lift: Daklo stately & high, Sentinel balanced, Cephalon brisk & flat
  assert.ok(daklo.swoopDurationFrames > sentinel.swoopDurationFrames);
  assert.ok(sentinel.swoopDurationFrames > cephalon.swoopDurationFrames);
  assert.ok(daklo.swoopArcLiftScale > sentinel.swoopArcLiftScale);
  assert.ok(sentinel.swoopArcLiftScale > cephalon.swoopArcLiftScale);

  // Banking & head-turn kinematics + damper smoothness
  assert.ok(daklo.turnSensitivity > sentinel.turnSensitivity);
  assert.ok(daklo.bankSensitivity < sentinel.bankSensitivity);
  assert.ok(cephalon.bankSensitivity < sentinel.bankSensitivity);
  assert.ok(daklo.damperRate < sentinel.damperRate && sentinel.damperRate < cephalon.damperRate);

  // Blink, roam, portal bias, and audio pitch timbre differentiation
  assert.ok(daklo.blinkIntervalMs[0] > sentinel.blinkIntervalMs[0]);
  assert.ok(daklo.roamIntervalMs[0] > sentinel.roamIntervalMs[0]);
  assert.ok(cephalon.portalRoamBias > sentinel.portalRoamBias && sentinel.portalRoamBias > daklo.portalRoamBias);
  assert.equal(sentinel.audioProfile, 'sentinel');
  assert.equal(daklo.audioProfile, 'daklo');
  assert.equal(cephalon.audioProfile, 'cephalon');
  const dafeiyu = getCompanionBehaviorProfile('dafeiyu');
  assert.equal(dafeiyu.audioProfile, 'dafeiyu');
  assert.ok(daklo.audioPitchMultiplier < sentinel.audioPitchMultiplier);
  assert.ok(cephalon.audioPitchMultiplier > sentinel.audioPitchMultiplier);
  assert.ok(dafeiyu.audioPitchMultiplier > cephalon.audioPitchMultiplier);
  assert.equal(dafeiyu.lookAroundYOffset, -0.1);
  assert.equal(dafeiyu.holdPoseMs, 120);

  // Micro-idle behavior selection avoids immediate repeats and respects anchored=true
  assert.notEqual(pickCompanionMicroIdleBehavior('daklo', 'look_around', 1), 'look_around');
  for (let i = 0; i < 12; i += 1) {
    assert.notEqual(
      pickCompanionMicroIdleBehavior('sentinel', 'none', i, { anchored: true, roll: i / 12 }),
      'patrol_hop',
    );
  }
});
