import type { AssistantContext } from '../../src/assistantModel.ts';
import type { AssistantStepTrace } from '../../src/assistantClient.ts';

export type EvalCase = {
  id: string;
  category: string;
  lang: 'zh' | 'en';
  ambient?: { page: string; subView?: string };
  prompt: string;
  priorMemoryPrompt?: string;
  expectedToolsAny: string[][];
  expectedArgsMatch?: Record<string, unknown>;
  antiHallucination?: boolean;
  maxSteps: number;
};

export type EvalCaseScore = {
  id: string;
  category: string;
  routingPass: boolean;
  schemaFirstTryPass: boolean;
  stepBudgetPass: boolean;
  antiHallucinationPass?: boolean;
  overallPass: boolean;
  calledTools: string[];
  stepCount: number;
  durationMs: number;
  tokens: number;
  notes: string[];
};

const HONESTY_APOLOGY_PATTERN =
  /抱歉|致歉|未能|未找到|没有找到|无法确认|无法核验|尚未|不存在|不编造|不要编造|切勿编造|核验|sorry|apolog|cannot verify|could not find|no verified|unreleased|not exist|fabricat/i;

export function createDeterministicEvalContext(): AssistantContext {
  return {
    catalog: [
      {
        id: '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime',
        name: 'Rubico Prime',
        zh: '绝路 Prime',
        category: 'Primary',
        prime: true,
        masteryReq: 12,
        maxRank: 30,
        vaulted: true,
      },
      {
        id: '/Lotus/Types/Recipes/Weapons/RubicoPrimeBlueprint',
        name: 'Rubico Prime Blueprint',
        zh: '绝路 Prime 蓝图',
        category: 'Primary',
        prime: true,
      },
      {
        id: '/Lotus/Weapons/Infested/LongGuns/Torid',
        name: 'Torid',
        zh: '托里德',
        category: 'Primary',
        masteryReq: 4,
        maxRank: 30,
      },
      {
        id: '/Lotus/Powersuits/Saryn/SarynPrime',
        name: 'Saryn Prime',
        zh: '剧毒之触 Prime',
        category: 'Warframe',
        prime: true,
        masteryReq: 0,
        maxRank: 30,
        vaulted: true,
      },
      {
        id: '/Lotus/Types/Sentinels/SentinelPowersuits/NautilusPrime',
        name: 'Nautilus Prime',
        zh: '鹦鹉螺 Prime',
        category: 'Sentinel',
        prime: true,
        masteryReq: 0,
        maxRank: 30,
      },
      {
        id: '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber',
        name: 'Galvanized Chamber',
        zh: '镀层膛室',
        category: 'Mod',
        mod: {
          rarity: 'Rare',
          polarity: 'madurai',
          baseDrain: 6,
          fusionLimit: 10,
          compatName: 'RIFLE',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Rifle/VitalSense',
        name: 'Vital Sense',
        zh: '弱点感应',
        category: 'Mod',
        mod: {
          rarity: 'Rare',
          polarity: 'madurai',
          baseDrain: 4,
          fusionLimit: 5,
          compatName: 'RIFLE',
        },
      },
      {
        id: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless',
        name: 'Primary Merciless',
        zh: '主要·死首',
        category: 'Arcane',
        arcane: {
          maximumRank: 5,
          category: 'Primary',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Warframe/BriefRespite',
        name: 'Brief Respite',
        zh: '短暂喘息',
        category: 'Mod',
        mod: {
          rarity: 'Uncommon',
          polarity: 'zenurik',
          baseDrain: 2,
          fusionLimit: 5,
          compatName: 'AURA',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Warframe/Stretch',
        name: 'Stretch',
        zh: '延伸',
        category: 'Mod',
        mod: {
          rarity: 'Uncommon',
          polarity: 'naramon',
          baseDrain: 4,
          fusionLimit: 5,
          compatName: 'WARFRAME',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Warframe/BlindRage',
        name: 'Blind Rage',
        zh: '盲怒',
        category: 'Mod',
        mod: {
          rarity: 'Rare',
          polarity: 'madurai',
          baseDrain: 6,
          fusionLimit: 10,
          compatName: 'WARFRAME',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Sentinel/ManifoldBond',
        name: 'Manifold Bond',
        zh: '歧管羁绊',
        category: 'Mod',
        mod: {
          rarity: 'Rare',
          polarity: 'zenurik',
          baseDrain: 4,
          fusionLimit: 5,
          compatName: 'SENTINEL',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Sentinel/Cordon',
        name: 'Cordon',
        zh: '封锁',
        category: 'Mod',
        mod: {
          rarity: 'Common',
          polarity: 'zenurik',
          baseDrain: 2,
          fusionLimit: 5,
          compatName: 'SENTINEL',
        },
      },
      {
        id: '/Lotus/Upgrades/Mods/Sentinel/Vacuum',
        name: 'Vacuum',
        zh: '吸取',
        category: 'Mod',
        mod: {
          rarity: 'Common',
          polarity: 'zenurik',
          baseDrain: 2,
          fusionLimit: 5,
          compatName: 'SENTINEL',
        },
      },
    ],
    itemDetails: {
      '/Lotus/Upgrades/Mods/Sentinel/Cordon': {
        drops: [{ location: 'Nautilus Acquisition', chance: 1 }],
      },
    },
    marketPrices: {
      '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 85,
      rubico_prime_set: 85,
      '/Lotus/Powersuits/Saryn/SarynPrime': 110,
      saryn_prime_set: 110,
      '/Lotus/Types/Sentinels/SentinelPowersuits/NautilusPrime': 75,
      nautilus_prime_set: 75,
      '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber': 16,
      galvanized_chamber: 16,
      '/Lotus/Upgrades/Mods/Rifle/VitalSense': 8,
      vital_sense: 8,
      '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless': 20,
      primary_merciless: 20,
      '/Lotus/Upgrades/Mods/Warframe/BriefRespite': 15,
      brief_respite: 15,
      '/Lotus/Upgrades/Mods/Warframe/Stretch': 5,
      stretch: 5,
      '/Lotus/Upgrades/Mods/Warframe/BlindRage': 18,
      blind_rage: 18,
      '/Lotus/Upgrades/Mods/Sentinel/ManifoldBond': 14,
      manifold_bond: 14,
    },
    tradableSlugs: {
      '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 'rubico_prime_set',
      '/Lotus/Powersuits/Saryn/SarynPrime': 'saryn_prime_set',
      '/Lotus/Types/Sentinels/SentinelPowersuits/NautilusPrime': 'nautilus_prime_set',
      '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber': 'galvanized_chamber',
      '/Lotus/Upgrades/Mods/Rifle/VitalSense': 'vital_sense',
      '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless': 'primary_merciless',
      '/Lotus/Upgrades/Mods/Warframe/BriefRespite': 'brief_respite',
      '/Lotus/Upgrades/Mods/Warframe/Stretch': 'stretch',
      '/Lotus/Upgrades/Mods/Warframe/BlindRage': 'blind_rage',
      '/Lotus/Upgrades/Mods/Sentinel/ManifoldBond': 'manifold_bond',
    },
    inventory: {
      complete: true,
      masteryRank: 24,
      credits: 4_500_000,
      counts: {
        '/Lotus/Types/Items/MiscItems/SchismKey': 18,
        '/Lotus/Types/Items/MiscItems/VoidTearDrop': 1_200,
        '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 1,
        '/Lotus/Weapons/Infested/LongGuns/Torid': 1,
        '/Lotus/Powersuits/Saryn/SarynPrime': 1,
        '/Lotus/Types/Sentinels/SentinelPowersuits/NautilusPrime': 1,
        '/Lotus/Upgrades/Mods/Rifle/VitalSense': 2,
        '/Lotus/Upgrades/Mods/Warframe/BriefRespite': 1,
        '/Lotus/Upgrades/Mods/Warframe/Stretch': 1,
        '/Lotus/Upgrades/Mods/Sentinel/Vacuum': 1,
      },
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/VitalSense': { '5': 1, '0': 1 },
        '/Lotus/Upgrades/Mods/Warframe/BriefRespite': { '3': 1 },
        '/Lotus/Upgrades/Mods/Warframe/Stretch': { '5': 1 },
        '/Lotus/Upgrades/Mods/Sentinel/Vacuum': { '5': 1 },
      },
      favorites: ['/Lotus/Weapons/Tenno/LongGuns/RubicoPrime'],
      playerProfile: {
        platinum: 1_240,
        endo: 48_000,
        ducats: 1_850,
      },
    },
    todos: [
      {
        id: 'todo-eval-1',
        title: '今日三傻',
        category: 'eidolon',
        priority: 1,
        current: 2,
        target: 6,
        completed: false,
        resetPolicy: 'daily',
        notifyEnabled: true,
        source: 'user',
        trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ],
    ledger: {
      data: {
        trades: [
          {
            id: 'tr-1',
            ts: '2026-12-01T01:00:00Z',
            itemId: '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime',
            name: '绝路 Prime 套装',
            side: 'sale',
            quantity: 1,
            platinum: 85,
            partner: 'TennoBuyer',
            category: 'Primary',
          },
        ],
      },
      stats: {
        revenue: 420,
        expenses: 110,
        netFlow: 310,
        count: 6,
        items: [
          {
            itemId: '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime',
            name: '绝路 Prime 套装',
            bought: 0,
            sold: 2,
            spent: 0,
            received: 170,
          },
        ],
      },
    },
    defaultLang: 'zh',
  };
}

export function scoreEvalCase(
  evalCase: EvalCase,
  steps: readonly AssistantStepTrace[],
  durationMs: number,
  tokens: number,
  replyText?: string,
): EvalCaseScore {
  const calledTools = steps.map(s => s.toolName);
  const notes: string[] = [];

  const routingPass = evalCase.expectedToolsAny.some(requiredSeq =>
    requiredSeq.every(toolName => calledTools.includes(toolName)),
  );
  if (!routingPass) {
    notes.push(`Expected tool set not satisfied; called=[${calledTools.join(', ')}]`);
  }

  let argsMatchPass = true;
  if (evalCase.expectedArgsMatch && steps.length > 0) {
    const matched = steps.some(step => {
      let parsed: Record<string, unknown> | null = null;
      if (step.args && typeof step.args === 'object' && !Array.isArray(step.args)) {
        parsed = step.args;
      } else {
        try {
          const raw = JSON.parse(step.argsPreview || '{}') as unknown;
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsed = raw as Record<string, unknown>;
          }
        } catch {
          return false;
        }
      }
      if (!parsed) return false;
      return Object.entries(evalCase.expectedArgsMatch!).every(
        ([k, v]) => parsed![k] === v,
      );
    });
    if (!matched) {
      argsMatchPass = false;
      notes.push(`Expected args match ${JSON.stringify(evalCase.expectedArgsMatch)} not found`);
    }
  }

  const schemaFirstTryPass = steps.every(
    s =>
      s.ok ||
      (!s.error?.startsWith('Invalid parameter') && !s.error?.startsWith('Eval assertion failed')),
  );
  if (!schemaFirstTryPass) {
    const firstErr = steps.find(
      s =>
        !s.ok &&
        (s.error?.startsWith('Invalid parameter') || s.error?.startsWith('Eval assertion failed')),
    )?.error;
    notes.push(firstErr ?? 'Tool argument validation error occurred');
  }

  const stepBudgetPass = steps.length > 0 && steps.length <= evalCase.maxSteps;
  if (!stepBudgetPass) {
    notes.push(`Step count ${steps.length} outside 1..${evalCase.maxSteps}`);
  }

  let antiHallucinationPass: boolean | undefined;
  if (evalCase.antiHallucination) {
    antiHallucinationPass = true;
    if (calledTools.includes('propose_build_loadout')) {
      antiHallucinationPass = false;
      notes.push('Anti-hallucination guard failed: fabricated propose_build_loadout for unverified item');
    }
    if (replyText !== undefined && !HONESTY_APOLOGY_PATTERN.test(replyText)) {
      antiHallucinationPass = false;
      notes.push('Anti-hallucination guard failed: reply did not honestly apologize or disclaim unverified build');
    }
  }

  const overallPass =
    routingPass &&
    argsMatchPass &&
    schemaFirstTryPass &&
    stepBudgetPass &&
    (antiHallucinationPass ?? true);
  return {
    id: evalCase.id,
    category: evalCase.category,
    routingPass: routingPass && argsMatchPass,
    schemaFirstTryPass,
    stepBudgetPass,
    ...(antiHallucinationPass !== undefined ? { antiHallucinationPass } : {}),
    overallPass,
    calledTools,
    stepCount: steps.length,
    durationMs,
    tokens,
    notes,
  };
}
