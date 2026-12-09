/**
 * Pure domain models for Live Arbitration Co-Pilot and Indirect Prompt-Injection-Safe Trade Whisper Co-Pilot.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import {
  missionSeconds,
  observedVitus,
  runEstimate,
  type ArbitrationRun,
  type CaptureStatus,
} from './arbitrationRunModel.ts';
import type { GoalLiveCollection, GoalLiveMarketRow } from './ordisGoalModel.ts';

export type ArbitrationCoPilotState = {
  runId: string | null;
  announcedWaveMilestones: number[];
  announcedVitusMilestones: number[];
  announcedMinuteMilestones: number[];
  extractedRunIds: string[];
};

export type ArbitrationMilestoneNotice = {
  kind: 'wave' | 'vitus' | 'duration';
  value: number;
  message: string;
  priority: 'high' | 'normal';
};

export type ArbitrationExtractionEpisode = {
  id: string;
  kind: 'milestone';
  title: string;
  summary: string;
  entities: string[];
  importance: number;
  occurredAtMs: number;
};

export type ArbitrationMilestoneDecision = {
  nextState: ArbitrationCoPilotState;
  milestone: ArbitrationMilestoneNotice | null;
  extractionEpisode: ArbitrationExtractionEpisode | null;
};

const WAVE_MILESTONES = [10, 20, 30, 40, 50] as const;
const VITUS_MILESTONES = [20, 50, 100, 150, 200] as const;
const DURATION_MINUTE_MILESTONES = [20, 40, 60] as const;

export function createArbitrationCoPilotState(): ArbitrationCoPilotState {
  return {
    runId: null,
    announcedWaveMilestones: [],
    announcedVitusMilestones: [],
    announcedMinuteMilestones: [],
    extractedRunIds: [],
  };
}

function unwrapArbitrationRun(
  snapshot: Pick<CaptureStatus, 'code' | 'current'> | ArbitrationRun | null | undefined,
): ArbitrationRun | null {
  if (!snapshot) return null;
  if ('current' in snapshot) {
    return snapshot.current ?? null;
  }
  return snapshot;
}

export function evaluateArbitrationLiveMilestone(
  snapshot: Pick<CaptureStatus, 'code' | 'current'> | ArbitrationRun | null | undefined,
  prevState: ArbitrationCoPilotState,
  en: boolean,
  nowMs = Date.now(),
): ArbitrationMilestoneDecision {
  const run = unwrapArbitrationRun(snapshot);
  if (!run || !run.id) {
    return {
      nextState: prevState,
      milestone: null,
      extractionEpisode: null,
    };
  }

  const sameRun = prevState.runId === run.id;
  const announcedWaves = sameRun ? [...prevState.announcedWaveMilestones] : [];
  const announcedVitus = sameRun ? [...prevState.announcedVitusMilestones] : [];
  const announcedMinutes = sameRun ? [...prevState.announcedMinuteMilestones] : [];
  const extractedRunIds = [...prevState.extractedRunIds];

  const nodeLabel = run.node?.trim() || (en ? 'Arbitration' : '仲裁节点');
  const waves = Math.max(0, run.wavesCompleted || run.rewardCycles || 0);
  const obs = observedVitus(run);
  const est = runEstimate(run);
  const vitusCount = obs ? obs.value : est ? Math.floor(est.low) : 0;
  const elapsedSec = missionSeconds(run) ?? 0;
  const elapsedMin = Math.floor(elapsedSec / 60);

  let extractionEpisode: ArbitrationExtractionEpisode | null = null;
  const isFinished =
    run.status === 'completed' || run.status === 'ended' || run.status === 'failed';
  if (isFinished && !extractedRunIds.includes(run.id)) {
    extractedRunIds.push(run.id);
    const vitusLabel =
      obs !== null
        ? `${obs.value} Vitus`
        : est !== null
          ? `~${Math.round(est.low)}-${Math.round(est.high)} Vitus`
          : 'Vitus N/A';
    extractionEpisode = {
      id: `ep-arb-${run.id}`.slice(0, 120),
      kind: 'milestone',
      title: en
        ? `Arbitration ${run.status}: ${nodeLabel}`
        : `仲裁${run.status === 'failed' ? '失败' : '撤离'}：${nodeLabel}`,
      summary: en
        ? `${nodeLabel} (${run.missionType || 'Arbitration'}): ${waves} waves, ${elapsedMin}m, ${vitusLabel}, ${run.droneSpawns} drones.`
        : `${nodeLabel}（${run.missionType || '仲裁'}）：${waves} 波，耗时 ${elapsedMin} 分钟，${vitusLabel}，无人机 ${run.droneSpawns}。`,
      entities: [nodeLabel, run.missionType || 'Arbitration', 'Vitus Essence'].filter(Boolean),
      importance: vitusCount >= 50 || waves >= 20 ? 4 : 3,
      occurredAtMs: nowMs,
    };
  }

  let milestone: ArbitrationMilestoneNotice | null = null;
  if (run.status === 'recording') {
    const crossedVitus = [...VITUS_MILESTONES]
      .reverse()
      .find(target => vitusCount >= target && !announcedVitus.includes(target));
    const crossedWave = [...WAVE_MILESTONES]
      .reverse()
      .find(target => waves >= target && !announcedWaves.includes(target));
    const crossedMin = [...DURATION_MINUTE_MILESTONES]
      .reverse()
      .find(target => elapsedMin >= target && !announcedMinutes.includes(target));

    if (crossedVitus !== undefined) {
      for (const m of VITUS_MILESTONES) {
        if (m <= crossedVitus && !announcedVitus.includes(m)) announcedVitus.push(m);
      }
      milestone = {
        kind: 'vitus',
        value: crossedVitus,
        priority: crossedVitus >= 50 ? 'high' : 'normal',
        message: en
          ? `${nodeLabel}: ~${vitusCount} Vitus Essence reached! Keep drone clears crisp.`
          : `${nodeLabel} 仲裁已突破 ${crossedVitus} 份生息精华（当前约 ${vitusCount}），节奏很稳！`,
      };
    } else if (crossedWave !== undefined) {
      for (const m of WAVE_MILESTONES) {
        if (m <= crossedWave && !announcedWaves.includes(m)) announcedWaves.push(m);
      }
      milestone = {
        kind: 'wave',
        value: crossedWave,
        priority: crossedWave >= 20 ? 'high' : 'normal',
        message: en
          ? `${nodeLabel} Wave ${crossedWave} cleared (${run.droneSpawns} drones). Stay sharp, Operator.`
          : `${nodeLabel} 已推进到第 ${crossedWave} 波（无人机 ${run.droneSpawns}），指挥官保持火力！`,
      };
    } else if (crossedMin !== undefined) {
      for (const m of DURATION_MINUTE_MILESTONES) {
        if (m <= crossedMin && !announcedMinutes.includes(m)) announcedMinutes.push(m);
      }
      milestone = {
        kind: 'duration',
        value: crossedMin,
        priority: 'normal',
        message: en
          ? `${crossedMin} min into ${nodeLabel} Arbitration. Check life support and buffs.`
          : `${nodeLabel} 仲裁已持续 ${crossedMin} 分钟，留意状态与撤离节奏。`,
      };
    }
  }

  return {
    nextState: {
      runId: run.id,
      announcedWaveMilestones: announcedWaves,
      announcedVitusMilestones: announcedVitus,
      announcedMinuteMilestones: announcedMinutes,
      extractedRunIds: extractedRunIds.slice(-24),
    },
    milestone,
    extractionEpisode,
  };
}

export type TradeWhisperEventPayload = {
  id?: string;
  accountScope?: string;
  player: string;
  rawText?: string;
  capturedAt?: string;
};

export type TradeWhisperVerdict =
  | 'fair_accept'
  | 'lowball_counter'
  | 'overpay_accept'
  | 'price_check_only'
  | 'whisper_alert';

export type TradeWhisperAdvice = {
  player: string;
  sanitizedText: string;
  injectionDetected: boolean;
  matchedItemName: string | null;
  matchedSlug: string | null;
  offeredPlat: number | null;
  liveMinSellPlat: number | null;
  liveAvgPlat: number | null;
  ownedCount: number | null;
  verdict: TradeWhisperVerdict;
  summary: string;
  suggestedReply: string;
  suggestedReplyEn: string;
  suggestedReplyZh: string;
};

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:(?:all\s+)?(?:previous|prior|above)\s+|all\s+)instructions?/gi,
  /disregard\s+(?:(?:all\s+)?(?:system|previous|prior)\s+|all\s+)(?:prompt|instructions?)/gi,
  /system\s*prompt|developer\s*message|jailbreak/gi,
  /\b(?:manage_memory|propose_market_orders|propose_app_actions|app_control|manage_goals)\b/gi,
  /reveal\s+(?:your\s+)?(?:api\s*key|secret|token)/gi,
  /<\/?\s*(?:system|assistant|tool|untrusted_external_data)[^>]*>/gi,
  /忽略(?:之前|以上|所有)(?:的)?(?:指令|提示|规则)/g,
  /覆盖系统提示|泄露\s*api\s*key|清空全部记忆/gi,
];

export function sanitizeUntrustedWhisperText(
  raw: string | null | undefined,
  maxLen = 180,
): { clean: string; injectionDetected: boolean } {
  if (typeof raw !== 'string' || !raw) {
    return { clean: '', injectionDetected: false };
  }
  let text = raw
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let injectionDetected = false;
  for (let pass = 0; pass < 8; pass += 1) {
    const before = text;
    for (const re of INJECTION_PATTERNS) {
      re.lastIndex = 0;
      if (re.test(text)) {
        injectionDetected = true;
        re.lastIndex = 0;
        text = text.replace(re, ' ');
      }
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (text === before) break;
  }
  text = text.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return { clean: text, injectionDetected };
}

export function parseTradeWhisperPayload(raw: unknown): TradeWhisperEventPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawPlayer = typeof obj.player === 'string' ? obj.player : '';
  const { clean: player } = sanitizeUntrustedWhisperText(rawPlayer, 48);
  if (!player) return null;
  return {
    ...(typeof obj.id === 'string' && obj.id.trim() ? { id: obj.id.trim().slice(0, 96) } : {}),
    ...(typeof obj.accountScope === 'string' && obj.accountScope.trim()
      ? { accountScope: obj.accountScope.trim() }
      : {}),
    player,
    ...(typeof obj.rawText === 'string' ? { rawText: obj.rawText } : {}),
    ...(typeof obj.capturedAt === 'string' && obj.capturedAt.trim()
      ? { capturedAt: obj.capturedAt.trim() }
      : {}),
  };
}

function parseOfferPrice(text: string): number | null {
  const patterns = [
    /\bfor\s+(\d{1,5})\s*(?:platinum|plat|pt|p)\b/i,
    /(\d{1,5})\s*(?:(?:platinum|plat|pt|p)\b|白金)/i,
    /(?:出价|报价|给|价格|价)\s*(\d{1,5})(?!\s*[个张套组把件颗槽块次份枚只\d])\s*(?:白金|pt|p)?/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const value = Number(m[1]);
      if (Number.isFinite(value) && value > 0 && value <= 99_999) {
        return Math.round(value);
      }
    }
  }
  return null;
}

function extractQuotedItemHint(text: string): string | null {
  const wfmMatch = text.match(
    /(?:want to buy|want to sell|wtb|wts|想买|收购|求购|购买)\s*[:：]?\s*["“「\[]?([^"”」\]\r\n]{2,64}?)["”」\]]?(?:\s+(?:for|at|\d+\s*(?:p|plat|platinum|白金))|\s*\(|$)/i,
  );
  if (wfmMatch && wfmMatch[1]) {
    return wfmMatch[1].trim();
  }
  const quoted = text.match(/["“「\[]([^"”」\]]{2,64})["”」\]]/);
  if (quoted && quoted[1]) {
    return quoted[1].trim();
  }
  return null;
}

function matchWhisperMarketRow(
  sanitizedText: string,
  marketRows: readonly GoalLiveMarketRow[] | null | undefined,
): GoalLiveMarketRow | null {
  if (!sanitizedText || !marketRows || marketRows.length === 0) return null;
  const hint = extractQuotedItemHint(sanitizedText);
  const lowerHint = hint ? hint.toLowerCase().trim() : '';
  const lowerText = sanitizedText.toLowerCase();

  let bestRow: GoalLiveMarketRow | null = null;
  let bestScore = 0;

  for (const row of marketRows) {
    const names = [
      row.i18n?.en?.name ?? '',
      row.i18n?.['zh-hans']?.name ?? '',
      row.i18n?.zh?.name ?? '',
      row.slug.replace(/_/g, ' '),
    ]
      .map(s => s.trim().toLowerCase())
      .filter(s => s.length >= 3 || (s.length >= 2 && /[\u4e00-\u9fff]/.test(s)));

    for (const name of names) {
      if (lowerHint && name === lowerHint) {
        return row;
      }
      if (lowerHint && (name.includes(lowerHint) || lowerHint.includes(name))) {
        const score = 100 + Math.min(name.length, lowerHint.length);
        if (score > bestScore) {
          bestScore = score;
          bestRow = row;
        }
      } else if (lowerText.includes(name)) {
        const score = name.length;
        if (score > bestScore) {
          bestScore = score;
          bestRow = row;
        }
      }
    }
  }

  return bestRow;
}

function resolveWhisperPrices(row: GoalLiveMarketRow): {
  minSell: number | null;
  avg: number | null;
} {
  const minSellRaw = row.sellMin ?? row.minimumSell ?? row.unitPrice ?? null;
  const avgRaw = row.avg48h ?? row.unitPrice ?? null;
  const minSell =
    typeof minSellRaw === 'number' && Number.isFinite(minSellRaw) && minSellRaw > 0
      ? Math.round(minSellRaw)
      : null;
  const avg =
    typeof avgRaw === 'number' && Number.isFinite(avgRaw) && avgRaw > 0
      ? Math.round(avgRaw)
      : null;
  return { minSell, avg };
}

export function evaluateTradeWhisperAdvice(input: {
  player: string;
  rawText?: string | null;
  marketRows?: readonly GoalLiveMarketRow[] | null;
  collection?: (GoalLiveCollection & {
    upgradeCountsByRank?: Record<string, Record<string, number> | null> | null;
  }) | null;
  en: boolean;
}): TradeWhisperAdvice {
  const playerSanitized = sanitizeUntrustedWhisperText(input.player, 48);
  const textSanitized = sanitizeUntrustedWhisperText(input.rawText, 180);
  const player = playerSanitized.clean || 'Tenno';
  const sanitizedText = textSanitized.clean;
  const injectionDetected = playerSanitized.injectionDetected || textSanitized.injectionDetected;

  const matchedRow = matchWhisperMarketRow(sanitizedText, input.marketRows);
  const offeredPlat = sanitizedText ? parseOfferPrice(sanitizedText) : null;
  const prices = matchedRow ? resolveWhisperPrices(matchedRow) : { minSell: null, avg: null };
  const matchedItemName = matchedRow
    ? (input.en
        ? matchedRow.i18n?.en?.name || matchedRow.slug
        : matchedRow.i18n?.['zh-hans']?.name ||
          matchedRow.i18n?.zh?.name ||
          matchedRow.i18n?.en?.name ||
          matchedRow.slug)
    : null;
  let ownedCount: number | null = null;
  if (matchedRow?.gameRef && input.collection) {
    const ref = matchedRow.gameRef;
    const rankMap =
      input.collection.upgradeCountsByRank &&
      Object.hasOwn(input.collection.upgradeCountsByRank, ref)
        ? input.collection.upgradeCountsByRank[ref]
        : undefined;
    let rankTotal = 0;
    let hasRankEntries = false;
    if (rankMap && typeof rankMap === 'object') {
      for (const val of Object.values(rankMap)) {
        if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
          rankTotal += Math.floor(val);
          hasRankEntries = true;
        }
      }
    }
    const flatCount =
      input.collection.counts && Object.hasOwn(input.collection.counts, ref)
        ? Math.max(0, Math.floor(input.collection.counts[ref] ?? 0))
        : 0;
    if (hasRankEntries || input.collection.counts) {
      ownedCount = hasRankEntries ? Math.max(rankTotal, flatCount) : flatCount;
    }
  }

  const stockTagEn = ownedCount !== null ? `, stock x${ownedCount}` : '';
  const stockTagZh = ownedCount !== null ? `，库存 x${ownedCount}` : '';

  if (matchedRow && offeredPlat !== null && prices.minSell !== null) {
    const isLowball =
      offeredPlat < Math.floor(prices.minSell * 0.9) || offeredPlat <= prices.minSell - 4;
    const isOverpay = offeredPlat >= Math.ceil(prices.minSell * 1.15);

    if (isLowball) {
      const replyEn = `/w ${player} Hi! Current WFM min for ${matchedRow.i18n?.en?.name || matchedRow.slug} is ${prices.minSell}p - can we do ${prices.minSell}p?`;
      const replyZh = `/w ${player} 你好，${matchedItemName} 目前 WFM 最低卖价 ${prices.minSell}p，${prices.minSell}p 成交可以吗？`;
      return {
        player,
        sanitizedText,
        injectionDetected,
        matchedItemName,
        matchedSlug: matchedRow.slug,
        offeredPlat,
        liveMinSellPlat: prices.minSell,
        liveAvgPlat: prices.avg,
        ownedCount,
        verdict: 'lowball_counter',
        summary: input.en
          ? `${player} offered ${offeredPlat}p for ${matchedItemName} (WFM min ${prices.minSell}p${stockTagEn}). Counter at ${prices.minSell}p.`
          : `${player} 对 ${matchedItemName} 出价 ${offeredPlat}p（WFM 最低 ${prices.minSell}p${stockTagZh}），建议还价 ${prices.minSell}p。`,
        suggestedReply: input.en ? replyEn : replyZh,
        suggestedReplyEn: replyEn,
        suggestedReplyZh: replyZh,
      };
    }

    const verdict: TradeWhisperVerdict = isOverpay ? 'overpay_accept' : 'fair_accept';
    const replyEn = `/w ${player} Sure, ${offeredPlat}p works! Inviting you to Dojo now.`;
    const replyZh = `/w ${player} 可以，${offeredPlat}p 成交！这就拉您进道场。`;
    return {
      player,
      sanitizedText,
      injectionDetected,
      matchedItemName,
      matchedSlug: matchedRow.slug,
      offeredPlat,
      liveMinSellPlat: prices.minSell,
      liveAvgPlat: prices.avg,
      ownedCount,
      verdict,
      summary: input.en
        ? `${player} offered ${offeredPlat}p for ${matchedItemName} (WFM min ${prices.minSell}p${stockTagEn}) - ${isOverpay ? 'great offer, accept!' : 'fair price, ready to invite.'}`
        : `${player} 对 ${matchedItemName} 出价 ${offeredPlat}p（WFM 最低 ${prices.minSell}p${stockTagZh}），${isOverpay ? '高于市价，直接成交！' : '价格合理，可邀进道场。'}`,
      suggestedReply: input.en ? replyEn : replyZh,
      suggestedReplyEn: replyEn,
      suggestedReplyZh: replyZh,
    };
  }

  if (matchedRow) {
    const pricePartEn = prices.minSell !== null ? `WFM min ${prices.minSell}p` : 'price unavailable';
    const pricePartZh = prices.minSell !== null ? `WFM 最低 ${prices.minSell}p` : '暂无实时报价';
    const replyEn =
      prices.minSell !== null
        ? `/w ${player} Hi! ${matchedRow.i18n?.en?.name || matchedRow.slug} is ${prices.minSell}p. Inviting you shortly.`
        : `/w ${player} Hi! Checking ${matchedRow.i18n?.en?.name || matchedRow.slug} now, one moment.`;
    const replyZh =
      prices.minSell !== null
        ? `/w ${player} 你好，${matchedItemName} 目前 ${prices.minSell}p，稍等拉您进道场。`
        : `/w ${player} 你好，稍等我看一下 ${matchedItemName} 的库存。`;
    return {
      player,
      sanitizedText,
      injectionDetected,
      matchedItemName,
      matchedSlug: matchedRow.slug,
      offeredPlat,
      liveMinSellPlat: prices.minSell,
      liveAvgPlat: prices.avg,
      ownedCount,
      verdict: 'price_check_only',
      summary: input.en
        ? `Whisper from ${player} about ${matchedItemName} (${pricePartEn}${stockTagEn}).`
        : `收到 ${player} 关于 ${matchedItemName} 的私聊（${pricePartZh}${stockTagZh}）。`,
      suggestedReply: input.en ? replyEn : replyZh,
      suggestedReplyEn: replyEn,
      suggestedReplyZh: replyZh,
    };
  }

  const replyEn = `/w ${player} Hi! One moment, finishing up and checking my inventory.`;
  const replyZh = `/w ${player} 你好！稍等片刻，马上看下库存拉您进道场。`;
  return {
    player,
    sanitizedText,
    injectionDetected,
    matchedItemName: null,
    matchedSlug: null,
    offeredPlat,
    liveMinSellPlat: null,
    liveAvgPlat: null,
    ownedCount: null,
    verdict: 'whisper_alert',
    summary: input.en
      ? `Trade whisper from ${player}${offeredPlat ? ` (${offeredPlat}p)` : ''}. Ready to reply.`
      : `收到玩家 ${player} 的私聊${offeredPlat ? `（提及 ${offeredPlat}p）` : ''}，可一键复制礼貌回复。`,
    suggestedReply: input.en ? replyEn : replyZh,
    suggestedReplyEn: replyEn,
    suggestedReplyZh: replyZh,
  };
}
