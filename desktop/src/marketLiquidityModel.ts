export const MIN_COMMODITY_VOLUME = 5;
export const HIGH_VALUE_COLLECTOR_MIN_BUY = 20;
export const HIGH_VALUE_COLLECTOR_MIN_SELL = 25;
export const HIGH_VALUE_COLLECTOR_MIN_VOLUME = 2;
export const UNRANKED_LOW_PRICE_NO_BUY_CAP = 5;

export type LiquidityReason = 'liquid' | 'low_volume' | 'no_buyers' | 'unpriced';

export type LiquidityInput = {
  sellPrice: number | null | undefined;
  buyPrice?: number | null;
  buyOrderCount?: number | null;
  volume?: number | null;
  rank?: number | null;
  category?: string | null;
};

export type LiquidityAssessment = {
  tradable: boolean;
  valuationPrice: number | null;
  referenceSellPrice: number | null;
  volume: number | null;
  reason: LiquidityReason;
};

function finiteNonNegative(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function finitePositive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function evaluateItemLiquidity(input: LiquidityInput): LiquidityAssessment {
  const volume = finiteNonNegative(input.volume);
  const sellPrice = finitePositive(input.sellPrice);

  if (sellPrice === null) {
    return {
      tradable: false,
      valuationPrice: null,
      referenceSellPrice: null,
      volume,
      reason: 'unpriced',
    };
  }

  const buyPrice = finitePositive(input.buyPrice);
  const buyOrderCount = finiteNonNegative(input.buyOrderCount);
  const rank =
    typeof input.rank === 'number' && Number.isFinite(input.rank) ? input.rank : null;
  const category =
    typeof input.category === 'string' ? input.category.trim().toLowerCase() : '';

  if (volume !== null) {
    if (volume >= MIN_COMMODITY_VOLUME) {
      return {
        tradable: true,
        valuationPrice: sellPrice,
        referenceSellPrice: sellPrice,
        volume,
        reason: 'liquid',
      };
    }

    const collectorLiquid =
      (buyPrice !== null && buyPrice >= HIGH_VALUE_COLLECTOR_MIN_BUY) ||
      (sellPrice >= HIGH_VALUE_COLLECTOR_MIN_SELL &&
        volume >= HIGH_VALUE_COLLECTOR_MIN_VOLUME);

    if (collectorLiquid) {
      return {
        tradable: true,
        valuationPrice: sellPrice,
        referenceSellPrice: sellPrice,
        volume,
        reason: 'liquid',
      };
    }

    return {
      tradable: false,
      valuationPrice: null,
      referenceSellPrice: sellPrice,
      volume,
      reason: 'low_volume',
    };
  }

  // Fallback when trade volume is unavailable: unranked low-price mods without active buyers are illiquid.
  if (
    category === 'mod' &&
    (rank === 0 || rank === null) &&
    sellPrice <= UNRANKED_LOW_PRICE_NO_BUY_CAP &&
    buyPrice === null &&
    (buyOrderCount === null || buyOrderCount === 0)
  ) {
    return {
      tradable: false,
      valuationPrice: null,
      referenceSellPrice: sellPrice,
      volume: null,
      reason: 'no_buyers',
    };
  }

  return {
    tradable: true,
    valuationPrice: sellPrice,
    referenceSellPrice: sellPrice,
    volume: null,
    reason: 'liquid',
  };
}

export function isIlliquidAssessment(assessment: LiquidityAssessment): boolean {
  return (
    !assessment.tradable &&
    (assessment.reason === 'low_volume' || assessment.reason === 'no_buyers')
  );
}

export function formatIlliquidTooltip(
  assessment: LiquidityAssessment,
  en: boolean,
): string {
  if (!isIlliquidAssessment(assessment)) return '';
  const askRef =
    assessment.referenceSellPrice !== null ? `${assessment.referenceSellPrice}p` : '—';
  if (assessment.reason === 'low_volume') {
    const volText = assessment.volume !== null ? String(assessment.volume) : '0';
    return en
      ? `Recent volume ${volText} (below liquidity threshold ${MIN_COMMODITY_VOLUME}) · Excluded from estimated value · Ask ref: ${askRef}`
      : `近期成交量 ${volText}（低于流通阈值 ${MIN_COMMODITY_VOLUME}）· 未计入预估价值 · 仅参考挂单价 ${askRef}`;
  }
  return en
    ? `No active buyers for low-price unranked mod · Excluded from estimated value · Ask ref: ${askRef}`
    : `低价未升级模组暂无活跃买单 · 未计入预估价值 · 仅参考挂单价 ${askRef}`;
}
