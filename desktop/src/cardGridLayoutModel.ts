export type CardGridKind =
  | 'foundry'
  | 'inventory'
  | 'inventoryCompact'
  | 'arcaneCollection'
  | 'relic';

export const DEFAULT_CARD_GRID_GAP = 12;

export const CARD_GRID_MIN_WIDTHS: Readonly<Record<CardGridKind, number>> = {
  foundry: 312,
  inventory: 276,
  inventoryCompact: Number.POSITIVE_INFINITY,
  arcaneCollection: 268,
  relic: 360,
};

export function computeCardGridColumns(
  containerWidth: number,
  kind: CardGridKind,
  gap: number = DEFAULT_CARD_GRID_GAP,
): number {
  if (kind === 'inventoryCompact') {
    return 1;
  }
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return 1;
  }
  const safeGap = Number.isFinite(gap) && gap >= 0 ? gap : DEFAULT_CARD_GRID_GAP;
  const minCardWidth = CARD_GRID_MIN_WIDTHS[kind];
  return Math.max(1, Math.floor((containerWidth + safeGap) / (minCardWidth + safeGap)));
}
