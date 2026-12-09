export const FORMA_BLUEPRINT_ID = '/Lotus/Types/Recipes/Components/FormaBlueprint';

export type RelicRewardRarity = 'gold' | 'silver' | 'bronze' | 'forma' | 'unknown';

export type RelicRewardCandidate = {
  index: number;
  itemId: string | null;
  label: string;
  quantity?: number;
  parentId?: string | null;
  parentName?: string | null;
  parentMaxRank?: number | null;
  parentRank?: number | null;
  ranksComplete?: boolean;
  parentOwnedCount?: number | null;
  parentInFoundry?: boolean;
  partOwnedCount?: number | null;
  partNeededCount?: number;
  favorite?: boolean;
  vaulted?: boolean;
  price?: number | null;
  ducats?: number | null;
  intactChance?: number | null;
};

export type EvaluatedRelicReward = {
  candidate: RelicRewardCandidate;
  index: number;
  itemId: string | null;
  label: string;
  isForma: boolean;
  rarity: RelicRewardRarity;
  rarityRank: number;
  parentMastered: boolean | null;
  partSufficient: boolean;
  needsForProgression: boolean;
  effectivePrice: number | null;
  effectiveDucats: number | null;
  vaulted: boolean;
  favorite: boolean;
  isRecommended: boolean;
  reasonTagsZh: string[];
  reasonTagsEn: string[];
};

export type RelicRewardAdvice = {
  bestIndex: number | null;
  best: EvaluatedRelicReward | null;
  anyNeedsProgression: boolean;
  bestReasonZh: string;
  bestReasonEn: string;
  ordisLineZh: string;
  ordisLineEn: string;
  ranked: EvaluatedRelicReward[];
};

export type RelicCatalogRewardLike = {
  id: string;
  chance: number;
};

export type RelicCatalogEntryLike = {
  refinement?: string | null;
  rewards?: readonly RelicCatalogRewardLike[] | null;
};

const OVERWHELMING_PRICE_DIFF = 25;
const PROGRESSION_VAULTED_BONUS_PLAT = 4;
const OWNED_VAULTED_TIE_BAND_PLAT = 3;
const OWNED_DUCATS_PLAT_WEIGHT = 0.02;
const OWNED_DUCATS_MAX_BONUS_PLAT = 1.5;

function ownedDucatAdjustedScore(price: number, ducats: number | null): number {
  const bonus =
    ducats !== null && ducats > 0
      ? Math.min(OWNED_DUCATS_MAX_BONUS_PLAT, ducats * OWNED_DUCATS_PLAT_WEIGHT)
      : 0;
  return price + bonus;
}

export type LiveRewardQuoteLike =
  | number
  | null
  | undefined
  | { price: number | null | undefined; fetchedAt?: string | null };

export function formatRelicRewardPrice(price: number): string {
  const rounded = Math.round(price * 100) / 100;
  return `${rounded}p`;
}

export function mergeRelicRewardPrices(
  referencePrices: Readonly<Record<string, number | null | undefined>>,
  liveQuotes: Readonly<Record<string, LiveRewardQuoteLike>>,
  referenceFetchedAt?: Readonly<Record<string, string | null | undefined>>,
): Record<string, number | null> {
  const merged: Record<string, number | null> = {};
  const ids = new Set([...Object.keys(referencePrices), ...Object.keys(liveQuotes)]);
  for (const id of ids) {
    const refPrice = finitePositiveNumber(referencePrices[id]);
    const rawLive = liveQuotes[id];
    const hasLiveObj = Boolean(rawLive && typeof rawLive === 'object');
    const livePrice = hasLiveObj
      ? finitePositiveNumber((rawLive as { price: number | null | undefined }).price)
      : finitePositiveNumber(rawLive as number | null | undefined);
    const refMs = Date.parse(referenceFetchedAt?.[id] ?? '');
    const liveMs = hasLiveObj
      ? Date.parse((rawLive as { fetchedAt?: string | null }).fetchedAt ?? '')
      : NaN;
    if (Number.isFinite(refMs) && Number.isFinite(liveMs)) {
      merged[id] = refMs > liveMs ? refPrice : livePrice;
    } else if (livePrice !== null) {
      merged[id] = livePrice;
    } else {
      merged[id] = refPrice ?? null;
    }
  }
  return merged;
}

function finitePositiveNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function finiteNonNegativeNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function inferRelicRewardRarity(
  itemId: string | null | undefined,
  ducats?: number | null,
  intactChance?: number | null,
): { rarity: RelicRewardRarity; rank: number } {
  if (itemId === FORMA_BLUEPRINT_ID) {
    return { rarity: 'forma', rank: 0 };
  }
  const d = finitePositiveNumber(ducats);
  const c = finitePositiveNumber(intactChance);
  if ((d !== null && d >= 90) || (c !== null && c <= 3.5)) {
    return { rarity: 'gold', rank: 3 };
  }
  if ((d !== null && d >= 40) || (c !== null && c <= 13)) {
    return { rarity: 'silver', rank: 2 };
  }
  if ((d !== null && d > 0) || (c !== null && c > 13)) {
    return { rarity: 'bronze', rank: 1 };
  }
  return { rarity: 'unknown', rank: 0 };
}

export function buildIntactChanceMap(
  relics: readonly RelicCatalogEntryLike[] | null | undefined,
): Record<string, number> {
  if (!Array.isArray(relics) || relics.length === 0) return {};
  const sums = new Map<string, { total: number; count: number }>();
  for (const relic of relics) {
    if (relic?.refinement !== 'Intact' || !Array.isArray(relic.rewards)) continue;
    for (const reward of relic.rewards) {
      if (!reward?.id || reward.id === FORMA_BLUEPRINT_ID) continue;
      if (typeof reward.chance !== 'number' || !Number.isFinite(reward.chance) || reward.chance <= 0) {
        continue;
      }
      const prev = sums.get(reward.id);
      if (prev) {
        prev.total += reward.chance;
        prev.count += 1;
      } else {
        sums.set(reward.id, { total: reward.chance, count: 1 });
      }
    }
  }
  const out: Record<string, number> = {};
  for (const [id, stat] of sums) {
    out[id] = Math.round((stat.total / stat.count) * 100) / 100;
  }
  return out;
}

export function collectParentBlueprintIds(
  parentRecipeParts?: readonly { itemId: string }[] | null,
  setSlug?: string | null,
  setParts?: readonly { itemId: string; slug?: string | null }[] | null,
): string[] {
  const ids = new Set<string>();
  if (Array.isArray(parentRecipeParts)) {
    for (const part of parentRecipeParts) {
      if (typeof part?.itemId === 'string' && part.itemId.endsWith('Blueprint')) {
        ids.add(part.itemId);
      }
    }
  }
  const expectedBpSlug =
    typeof setSlug === 'string' && setSlug.endsWith('_set')
      ? `${setSlug.slice(0, -4)}_blueprint`
      : null;
  if (expectedBpSlug && Array.isArray(setParts)) {
    for (const part of setParts) {
      if (part?.slug === expectedBpSlug && typeof part.itemId === 'string' && part.itemId) {
        ids.add(part.itemId);
      }
    }
  }
  return [...ids];
}

export function isRelicRewardInFoundry(
  pendingRecipes: Readonly<Record<string, number>> | null | undefined,
  ids: {
    parentId?: string | null;
    itemId?: string | null;
    parentBlueprintIds?: readonly string[] | null;
  },
): boolean {
  if (!pendingRecipes || typeof pendingRecipes !== 'object') return false;
  const check = (id: string | null | undefined): boolean => {
    if (!id) return false;
    const count = pendingRecipes[id];
    return typeof count === 'number' && Number.isFinite(count) && count > 0;
  };
  if (check(ids.parentId) || check(ids.itemId)) return true;
  if (Array.isArray(ids.parentBlueprintIds)) {
    for (const bpId of ids.parentBlueprintIds) {
      if (check(bpId)) return true;
    }
  }
  return false;
}

function rarityTag(rarity: RelicRewardRarity): { zh: string; en: string } | null {
  switch (rarity) {
    case 'gold':
      return { zh: '金档稀有', en: 'Gold Rare' };
    case 'silver':
      return { zh: '银档罕见', en: 'Silver Uncommon' };
    case 'bronze':
      return { zh: '铜档常见', en: 'Bronze Common' };
    default:
      return null;
  }
}

function evaluateCandidate(candidate: RelicRewardCandidate): EvaluatedRelicReward {
  const itemId = typeof candidate.itemId === 'string' && candidate.itemId.trim()
    ? candidate.itemId.trim()
    : null;
  const isForma = itemId === FORMA_BLUEPRINT_ID;
  const { rarity, rank: rarityRank } = inferRelicRewardRarity(
    itemId,
    candidate.ducats,
    candidate.intactChance,
  );

  const maxRank = finitePositiveNumber(candidate.parentMaxRank);
  const rank = finiteNonNegativeNumber(candidate.parentRank);
  let parentMastered: boolean | null = null;
  if (maxRank !== null) {
    if (rank !== null) {
      parentMastered = rank >= maxRank;
    } else if (candidate.ranksComplete === true) {
      parentMastered = false;
    }
  }

  const neededCount =
    typeof candidate.partNeededCount === 'number' &&
    Number.isFinite(candidate.partNeededCount) &&
    candidate.partNeededCount > 0
      ? Math.round(candidate.partNeededCount)
      : 1;
  const ownedPart = finiteNonNegativeNumber(candidate.partOwnedCount);
  const partSufficient = ownedPart !== null && ownedPart >= neededCount;
  const parentOwned = finiteNonNegativeNumber(candidate.parentOwnedCount);
  const parentInFoundry = candidate.parentInFoundry === true;

  const needsForProgression =
    !isForma &&
    Boolean(candidate.parentId) &&
    parentMastered === false &&
    (parentOwned ?? 0) === 0 &&
    !parentInFoundry &&
    !partSufficient;

  const effectivePrice = isForma ? null : finitePositiveNumber(candidate.price);
  const effectiveDucats = isForma ? null : finitePositiveNumber(candidate.ducats);

  return {
    candidate,
    index: candidate.index,
    itemId,
    label: candidate.label.trim() || itemId || '',
    isForma,
    rarity,
    rarityRank,
    parentMastered,
    partSufficient,
    needsForProgression,
    effectivePrice,
    effectiveDucats,
    vaulted: candidate.vaulted === true,
    favorite: candidate.favorite === true,
    isRecommended: false,
    reasonTagsZh: [],
    reasonTagsEn: [],
  };
}

function progressionTotalScore(item: EvaluatedRelicReward): number {
  return (
    (item.effectivePrice ?? 0) +
    (item.vaulted ? PROGRESSION_VAULTED_BONUS_PLAT : 0) +
    item.rarityRank * OVERWHELMING_PRICE_DIFF
  );
}

function ownedTotalScore(item: EvaluatedRelicReward): number {
  const base =
    item.effectivePrice !== null
      ? ownedDucatAdjustedScore(item.effectivePrice, item.effectiveDucats)
      : 0;
  return base + (item.vaulted ? OWNED_VAULTED_TIE_BAND_PLAT : 0);
}

function compareProgressionNeeded(
  a: EvaluatedRelicReward,
  b: EvaluatedRelicReward,
  allowPriceOverride = a.effectivePrice !== null && b.effectivePrice !== null,
): number {
  if (allowPriceOverride && a.effectivePrice !== null && b.effectivePrice !== null) {
    const scoreA = progressionTotalScore(a);
    const scoreB = progressionTotalScore(b);
    if (Math.abs(scoreA - scoreB) > 1e-9) return scoreB - scoreA;
  }

  if (a.rarityRank !== b.rarityRank) {
    return b.rarityRank - a.rarityRank;
  }

  if (a.vaulted !== b.vaulted) return a.vaulted ? -1 : 1;

  const pA = a.effectivePrice;
  const pB = b.effectivePrice;
  if ((pA !== null) !== (pB !== null)) {
    return pA !== null ? -1 : 1;
  }
  if (pA !== null && pB !== null && pA !== pB) {
    return pB - pA;
  }

  const dA = a.effectiveDucats ?? 0;
  const dB = b.effectiveDucats ?? 0;
  if (dA !== dB) return dB - dA;
  if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
  return a.index - b.index;
}

function compareOwnedOrFallback(a: EvaluatedRelicReward, b: EvaluatedRelicReward): number {
  const pA = a.effectivePrice;
  const pB = b.effectivePrice;
  if ((pA !== null) !== (pB !== null)) {
    return pA !== null ? -1 : 1;
  }
  if (pA !== null && pB !== null) {
    const scoreA = ownedTotalScore(a);
    const scoreB = ownedTotalScore(b);
    if (Math.abs(scoreA - scoreB) > 1e-9) return scoreB - scoreA;
    if (a.vaulted !== b.vaulted) return a.vaulted ? -1 : 1;
    const dA = a.effectiveDucats ?? 0;
    const dB = b.effectiveDucats ?? 0;
    if (dA !== dB) return dB - dA;
    if (pA !== pB) return pB - pA;
  }

  if (a.vaulted !== b.vaulted) return a.vaulted ? -1 : 1;

  const dA = a.effectiveDucats ?? 0;
  const dB = b.effectiveDucats ?? 0;
  if (dA !== dB) return dB - dA;

  if (a.rarityRank !== b.rarityRank) return b.rarityRank - a.rarityRank;
  if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
  return a.index - b.index;
}

export function compareEvaluatedRelicRewards(
  a: EvaluatedRelicReward,
  b: EvaluatedRelicReward,
  allowProgressionPriceOverride?: boolean,
): number {
  const aResolved = a.itemId !== null;
  const bResolved = b.itemId !== null;
  if (aResolved !== bResolved) return aResolved ? -1 : 1;

  if (a.needsForProgression !== b.needsForProgression) {
    return a.needsForProgression ? -1 : 1;
  }

  if (a.needsForProgression && b.needsForProgression) {
    return compareProgressionNeeded(a, b, allowProgressionPriceOverride);
  }

  return compareOwnedOrFallback(a, b);
}

function buildReasonTags(
  item: EvaluatedRelicReward,
  allEvaluated: readonly EvaluatedRelicReward[],
  anyNeedsProgression: boolean,
  isRecommended: boolean,
): { zh: string[]; en: string[] } {
  const zh: string[] = [];
  const en: string[] = [];

  if (item.needsForProgression) {
    zh.push('未精通且未在制造');
    en.push('Unmastered & needed');
  } else if (!anyNeedsProgression) {
    const nonFormaResolved = allEvaluated.filter(e => e.itemId !== null && !e.isForma);
    const hasConfirmedCoverage =
      nonFormaResolved.length > 0 &&
      nonFormaResolved.every(
        e =>
          e.parentMastered === true ||
          (finiteNonNegativeNumber(e.candidate.parentOwnedCount) ?? 0) > 0 ||
          e.candidate.parentInFoundry === true ||
          e.partSufficient,
      );
    if (hasConfirmedCoverage) {
      zh.push('全员已有/已精通');
      en.push('All owned/mastered');
    }
    if (item.effectivePrice !== null) {
      const topPrice = Math.max(
        ...allEvaluated.map(e => e.effectivePrice ?? 0),
      );
      const diff = topPrice - item.effectivePrice;
      if (item.effectivePrice === topPrice) {
        zh.push('最高价');
        en.push('Top price');
      } else if (isRecommended && diff > 0) {
        const maxCombinedBand = OWNED_VAULTED_TIE_BAND_PLAT + OWNED_DUCATS_MAX_BONUS_PLAT;
        if (item.vaulted && diff <= maxCombinedBand) {
          zh.push('同价入库优先');
          en.push('Vaulted tie-break');
          if (diff > OWNED_VAULTED_TIE_BAND_PLAT) {
            zh.push('同价高杜卡德');
            en.push('Ducat tie-break');
          }
        } else if (diff <= OWNED_DUCATS_MAX_BONUS_PLAT) {
          zh.push('同价高杜卡德');
          en.push('Ducat tie-break');
        }
      }
    } else if (item.effectiveDucats !== null) {
      const topDucats = Math.max(
        ...allEvaluated.map(e => e.effectiveDucats ?? 0),
      );
      if (topDucats > 0 && item.effectiveDucats === topDucats) {
        zh.push('高杜卡德');
        en.push('Top Ducats');
      }
    }
  }

  const rTag = rarityTag(item.rarity);
  if (rTag && (item.needsForProgression || item.rarity === 'gold')) {
    zh.push(rTag.zh);
    en.push(rTag.en);
  }

  if (item.vaulted) {
    zh.push('已入库');
    en.push('Vaulted');
  }

  if (item.effectivePrice !== null) {
    const priceLabel = formatRelicRewardPrice(item.effectivePrice);
    zh.push(priceLabel);
    en.push(priceLabel);
  } else if (item.effectiveDucats !== null) {
    const d = Math.round(item.effectiveDucats);
    zh.push(`${d} 杜卡德`);
    en.push(`${d} Ducats`);
  } else if (item.isForma) {
    zh.push('福马蓝图');
    en.push('Forma BP');
  }

  return { zh, en };
}

export function rankRelicRewardChoices(
  candidates: readonly RelicRewardCandidate[],
  _en = false,
): RelicRewardAdvice {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return {
      bestIndex: null,
      best: null,
      anyNeedsProgression: false,
      bestReasonZh: '',
      bestReasonEn: '',
      ordisLineZh: '',
      ordisLineEn: '',
      ranked: [],
    };
  }

  const evaluated = candidates.map(evaluateCandidate);
  const anyNeedsProgression = evaluated.some(e => e.needsForProgression);
  const allProgressionPriced = evaluated
    .filter(e => e.needsForProgression)
    .every(e => e.effectivePrice !== null);
  const sorted = [...evaluated].sort((a, b) =>
    compareEvaluatedRelicRewards(a, b, allProgressionPriced),
  );
  const top = sorted[0] ?? null;

  const hasValidPick =
    top !== null &&
    (top.itemId !== null || top.effectivePrice !== null || top.effectiveDucats !== null);

  if (!hasValidPick || !top) {
    return {
      bestIndex: null,
      best: null,
      anyNeedsProgression,
      bestReasonZh: '',
      bestReasonEn: '',
      ordisLineZh: '',
      ordisLineEn: '',
      ranked: sorted,
    };
  }

  const ranked = sorted.map((entry, idx) => {
    const tags = buildReasonTags(entry, sorted, anyNeedsProgression, idx === 0);
    return {
      ...entry,
      isRecommended: idx === 0,
      reasonTagsZh: tags.zh,
      reasonTagsEn: tags.en,
    };
  });

  const best = ranked[0];
  const bestReasonZh = best.reasonTagsZh.join(' · ');
  const bestReasonEn = best.reasonTagsEn.join(' · ');

  const ordisLineZh = bestReasonZh
    ? `推荐【${best.label}】— ${bestReasonZh}`
    : `推荐【${best.label}】`;
  const ordisLineEn = bestReasonEn
    ? `Pick [${best.label}] — ${bestReasonEn}`
    : `Pick [${best.label}]`;

  return {
    bestIndex: best.index,
    best,
    anyNeedsProgression,
    bestReasonZh,
    bestReasonEn,
    ordisLineZh,
    ordisLineEn,
    ranked,
  };
}
