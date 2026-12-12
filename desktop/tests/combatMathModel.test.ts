import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConditionOverloadDamageMult,
  computeCritTierProfile,
  computeEnemyArmorMitigation,
  computeStatusProcDistribution,
  computeWarframeEhp,
} from '../src/assistant/combatMathModel.ts';
import {
  computeLoadoutStatSummary,
  type ResolvedLoadoutSlot,
} from '../src/assistant/loadoutModel.ts';

function makeSlot(
  slotIndex: number,
  name: string,
  targetRank: number,
  maxRank: number,
  effectPreview?: string,
): ResolvedLoadoutSlot {
  return {
    slotIndex,
    slotKind: 'main',
    slotPolarity: 'none',
    itemId: `/Lotus/Upgrades/Mods/${slotIndex}`,
    targetRank,
    name,
    modPolarity: 'madurai',
    baseDrain: 4,
    maxRank,
    effectiveDrain: 4 + targetRank,
    polarityMatch: 'neutral',
    ...(effectPreview ? { effectPreview } : {}),
    status: 'owned_ready',
    ownedCount: 1,
    ownedHighestRank: maxRank,
    endoNeeded: 0,
    creditsNeeded: 0,
    tradable: true,
    marketSlug: null,
    estimatedPrice: null,
    favorite: false,
  };
}

test('computeCritTierProfile calculates Warframe multi-tier critical multipliers and tier labels', () => {
  const normal = computeCritTierProfile(25, 2.0);
  assert.equal(normal.guaranteedTier, 0);
  assert.equal(normal.nextTierChance, 0.25);
  assert.equal(normal.expectedMultiplier, 1.25);
  assert.equal(normal.dominantTierLabel, 'normal');

  const yellow = computeCritTierProfile(75, 4.4);
  assert.equal(yellow.guaranteedTier, 0);
  assert.equal(yellow.nextTierChance, 0.75);
  assert.equal(yellow.dominantTierLabel, 'yellow');
  assert.equal(yellow.expectedMultiplier, 3.55);

  const orange = computeCritTierProfile(210, 3.0);
  assert.equal(orange.guaranteedTier, 2);
  assert.equal(orange.nextTierChance, 0.1);
  assert.equal(orange.nextTierChancePct, 10);
  assert.equal(orange.dominantTierLabel, 'orange');
  assert.equal(orange.tierMultiplier(1), 3);
  assert.equal(orange.tierMultiplier(2), 5);
  assert.equal(orange.tierMultiplier(3), 7);
  assert.equal(orange.expectedMultiplier, 5.2);

  const red = computeCritTierProfile(300, 4.0);
  assert.equal(red.guaranteedTier, 3);
  assert.equal(red.nextTierChance, 0);
  assert.equal(red.dominantTierLabel, 'red');
  assert.equal(red.expectedMultiplier, 10);

  const redPlus = computeCritTierProfile(380, 3.5);
  assert.equal(redPlus.guaranteedTier, 3);
  assert.equal(redPlus.dominantTierLabel, 'red_plus');
  assert.equal(redPlus.tierMultipliers.redPlus, 11);
});

test('computeStatusProcDistribution weights IPS and elemental bonuses accurately for procs/shot and procs/sec', () => {
  const dist = computeStatusProcDistribution({
    ipsWeights: { impact: 20, puncture: 30, slash: 50 },
    elementalBonuses: [
      { element: 'Viral', pct: 120 },
      { element: 'Heat', pct: 80 },
    ],
    statusChancePct: 80,
    multishotMult: 3.3,
    fireRate: 5,
  });

  // Total weight = 100 (IPS) + 120 (Viral) + 80 (Heat) = 300
  assert.equal(dist.procSharePct.Slash, 16.67);
  assert.equal(dist.procSharePct.Viral, 40);
  assert.equal(dist.procSharePct.Heat, 26.67);
  assert.equal(dist.expectedProcsPerShot, 2.64);
  assert.equal(dist.expectedProcsPerSecond, 13.2);
  assert.equal(dist.slashBleedProcsPerSecond, 2.2);
  assert.equal(dist.viralProcsPerSecond, 5.28);
  assert.equal(dist.heatProcsPerSecond, 3.52);

  // Pure elemental beam weapon without IPS
  const pureElem = computeStatusProcDistribution({
    elementalBonuses: [
      { element: 'Corrosive', pct: 180 },
      { element: 'Heat', pct: 90 },
    ],
    statusChancePct: 120,
    multishotMult: 2.5,
    fireRate: 12,
  });
  assert.equal(pureElem.procSharePct.Corrosive, 66.67);
  assert.equal(pureElem.procSharePct.Heat, 33.33);
  assert.equal(pureElem.expectedProcsPerShot, 3);
  assert.equal(pureElem.expectedProcsPerSecond, 36);
  assert.equal(pureElem.corrosiveProcsPerSecond, 24);
});

test('computeConditionOverloadDamageMult clamps unique status count to 0..13 and double-dips faction Bane on DoTs', () => {
  const co = computeConditionOverloadDamageMult({
    additiveBaseDamagePct: 165,
    coPerStatusPct: 80,
    uniqueStatusCount: 5,
    factionBonusPct: 55,
  });
  assert.equal(co.uniqueStatusCount, 5);
  assert.equal(co.coBonusPct, 400);
  assert.equal(co.totalAdditiveDamagePct, 565);
  assert.equal(co.baseDamageMult, 6.65);
  assert.equal(co.factionDirectMult, 1.55);
  assert.equal(co.factionDoTMult, 2.4025);
  assert.equal(co.directHitMultiplier, 10.3075);
  assert.equal(co.dotTickMultiplier, 15.9766);

  const clamped = computeConditionOverloadDamageMult({
    additiveBaseDamagePct: 0,
    coPerStatusPct: 80,
    uniqueStatusCount: 25,
  });
  assert.equal(clamped.uniqueStatusCount, 13);
  assert.equal(clamped.coBonusPct, 1040);
});

test('computeEnemyArmorMitigation enforces post-Jade Shadows 2700 armor 90% DR cap and computes strip gain', () => {
  const unstripped = computeEnemyArmorMitigation({ baseArmor: 5000 });
  assert.equal(unstripped.cappedBaseArmor, 2700);
  assert.equal(unstripped.effectiveArmor, 2700);
  assert.equal(unstripped.damageReductionPct, 90);
  assert.equal(unstripped.effectiveDamageMultiplier, 0.1);
  assert.equal(unstripped.armorStripGainMult, 1);

  // 10 Corrosive stacks (80% strip) + Heat (50% strip) -> 2700 * 0.2 * 0.5 = 270 armor
  const stripped = computeEnemyArmorMitigation({
    baseArmor: 2700,
    corrosiveStacks: 10,
    heatActive: true,
  });
  assert.equal(stripped.effectiveArmor, 270);
  assert.equal(stripped.damageReductionPct, 28.46);
  assert.equal(stripped.effectiveDamageMultiplier, 0.7154);
  assert.equal(stripped.armorStripGainMult, 7.154);

  // 14 Corrosive stacks (Emerald Shards full strip) -> 10x damage vs 2700 armor
  const fullStrip = computeEnemyArmorMitigation({
    baseArmor: 2700,
    corrosiveStacks: 14,
  });
  assert.equal(fullStrip.effectiveArmor, 0);
  assert.equal(fullStrip.damageReductionPct, 0);
  assert.equal(fullStrip.effectiveDamageMultiplier, 1);
  assert.equal(fullStrip.armorStripGainMult, 10);
});

test('computeWarframeEhp computes Tenno armor DR, 50% innate shield DR, and Adaptation scaling', () => {
  const base = computeWarframeEhp({
    health: 1000,
    armor: 300,
    shields: 500,
  });
  assert.equal(base.healthDrPct, 50);
  assert.equal(base.effectiveHealth, 2000);
  assert.equal(base.effectiveShields, 1000);
  assert.equal(base.totalEhp, 3000);

  const adapted = computeWarframeEhp({
    health: 1000,
    armor: 300,
    shields: 500,
    adaptationStacksPct: 90,
  });
  assert.equal(adapted.healthDrPct, 95);
  assert.equal(adapted.effectiveHealth, 20000);
  assert.equal(adapted.effectiveShields, 10000);
  assert.equal(adapted.totalEhp, 30000);
});

test('loadoutModel wires crit tiers, procs/sec, CO, armored DPS, and Warframe EHP into stat summaries', () => {
  const weaponSummary = computeLoadoutStatSummary(
    [
      makeSlot(0, 'Galvanized Chamber', 10, 10),
      makeSlot(1, 'Galvanized Aptitude', 10, 10),
      makeSlot(2, 'Critical Delay', 5, 5),
      makeSlot(3, 'Vital Sense', 5, 5),
      makeSlot(4, 'Malignant Force', 3, 3),
      makeSlot(5, 'High Voltage', 3, 3),
      makeSlot(6, 'Thermite Rounds', 3, 3),
    ],
    'gun',
  );
  assert.ok(weaponSummary && weaponSummary.kind === 'weapon');
  assert.equal(weaponSummary.critTierLabel, 'yellow');
  assert.equal(weaponSummary.guaranteedCritTier, 0);
  assert.equal(weaponSummary.nextTierCritChancePct, 75);
  assert.equal(weaponSummary.conditionOverloadActive, true);
  assert.ok((weaponSummary.procsPerSecond ?? 0) > 5);
  assert.ok((weaponSummary.vsArmoredDpsIndex ?? 0) > 0);
  assert.deepEqual(weaponSummary.activeElements, ['Corrosive', 'Heat']);

  const wfNoSurv = computeLoadoutStatSummary(
    [makeSlot(0, 'Blind Rage', 10, 10), makeSlot(1, 'Primed Continuity', 10, 10)],
    'warframe',
  );
  assert.ok(wfNoSurv && wfNoSurv.kind === 'warframe');
  assert.equal(wfNoSurv.estimatedEhp, undefined);

  const wfTank = computeLoadoutStatSummary(
    [
      makeSlot(0, 'Umbral Intensify', 10, 10),
      makeSlot(1, 'Umbral Vitality', 10, 10),
      makeSlot(2, 'Umbral Fiber', 10, 10),
      makeSlot(3, 'Adaptation', 10, 10),
    ],
    'warframe',
  );
  assert.ok(wfTank && wfTank.kind === 'warframe');
  assert.ok(wfTank.estimatedEhp);
  assert.ok(wfTank.estimatedEhp.totalEhp > 20000);
  assert.ok(wfTank.estimatedEhp.healthDrPct > 90);
});

test('computeStatusProcDistribution canonicalizes Update 45 Bind, Marrow, and Rend damage types', () => {
  const dist = computeStatusProcDistribution({
    elementalBonuses: [
      { element: 'bind', pct: 60 },
      { element: 'marrow', pct: 60 },
      { element: 'rend', pct: 60 },
      { element: 'tau', pct: 20 },
    ],
    statusChancePct: 100,
    multishotMult: 1,
    fireRate: 2,
  });
  assert.equal(dist.procSharePct.Bind, 30);
  assert.equal(dist.procSharePct.Marrow, 30);
  assert.equal(dist.procSharePct.Rend, 30);
  assert.equal(dist.procSharePct.Tau, 10);
});
