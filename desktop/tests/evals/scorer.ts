import type { AssistantContext } from '../../src/assistantModel.ts';
import type { AssistantStepTrace } from '../../src/assistantClient.ts';

export type EvalCase = {
  id: string;
  category: string;
  lang: 'zh' | 'en';
  ambient?: { page: string; subView?: string };
  prompt: string;
  expectedToolsAny: string[][];
  expectedArgsMatch?: Record<string, unknown>;
  maxSteps: number;
};

export type EvalCaseScore = {
  id: string;
  category: string;
  routingPass: boolean;
  schemaFirstTryPass: boolean;
  stepBudgetPass: boolean;
  overallPass: boolean;
  calledTools: string[];
  stepCount: number;
  durationMs: number;
  tokens: number;
  notes: string[];
};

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
    ],
    marketPrices: {
      '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 85,
      rubico_prime_set: 85,
    },
    tradableSlugs: {
      '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 'rubico_prime_set',
    },
    inventory: {
      complete: true,
      masteryRank: 24,
      credits: 4_500_000,
      counts: {
        '/Lotus/Types/Items/MiscItems/SchismKey': 18,
        '/Lotus/Types/Items/MiscItems/VoidTearDrop': 1_200,
        '/Lotus/Weapons/Tenno/LongGuns/RubicoPrime': 1,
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
      try {
        const parsed = JSON.parse(step.argsPreview || '{}') as Record<string, unknown>;
        return Object.entries(evalCase.expectedArgsMatch!).every(
          ([k, v]) => parsed[k] === v,
        );
      } catch {
        return false;
      }
    });
    if (!matched) {
      argsMatchPass = false;
      notes.push(`Expected args match ${JSON.stringify(evalCase.expectedArgsMatch)} not found`);
    }
  }

  const schemaFirstTryPass = steps.every(s => s.ok || !s.error?.startsWith('Invalid parameter'));
  if (!schemaFirstTryPass) {
    notes.push('Tool argument validation error occurred');
  }

  const stepBudgetPass = steps.length > 0 && steps.length <= evalCase.maxSteps;
  if (!stepBudgetPass) {
    notes.push(`Step count ${steps.length} outside 1..${evalCase.maxSteps}`);
  }

  const overallPass = routingPass && argsMatchPass && schemaFirstTryPass && stepBudgetPass;
  return {
    id: evalCase.id,
    category: evalCase.category,
    routingPass: routingPass && argsMatchPass,
    schemaFirstTryPass,
    stepBudgetPass,
    overallPass,
    calledTools,
    stepCount: steps.length,
    durationMs,
    tokens,
    notes,
  };
}
