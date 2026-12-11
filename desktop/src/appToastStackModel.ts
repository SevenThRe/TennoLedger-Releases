export const DEFAULT_TOAST_CARD_HEIGHT = 60;
export const TOAST_EXPANDED_GAP_PX = 8;
export const TOAST_COLLAPSED_PEEK_PX = 9;
export const TOAST_COLLAPSED_SCALE_STEP = 0.045;
export const TOAST_MAX_COLLAPSED_LAYERS = 5;

export type AppToastCardPose = {
  stackIndex: number;
  depth: number;
  y: number;
  scale: number;
  opacity: number;
  contentOpacity: number;
  clipTopPx: number;
  zIndex: number;
  isFront: boolean;
};

export type AppToastStackLayout = {
  cards: AppToastCardPose[];
  containerHeight: number;
  isCollapsible: boolean;
  isCollapsed: boolean;
};

export type ComputeAppToastStackParams = {
  heights: readonly number[];
  expanded: boolean;
  gapPx?: number;
  peekPx?: number;
  scaleStep?: number;
  maxCollapsedLayers?: number;
};

export function orderToastsNewestFirst<T>(items: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    out.push(items[i]);
  }
  return out;
}

function normalizeHeight(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_TOAST_CARD_HEIGHT;
}

export function computeAppToastStackLayout(
  params: ComputeAppToastStackParams,
): AppToastStackLayout {
  const count = params.heights.length;
  if (count === 0) {
    return {
      cards: [],
      containerHeight: 0,
      isCollapsible: false,
      isCollapsed: false,
    };
  }

  const gapPx = params.gapPx ?? TOAST_EXPANDED_GAP_PX;
  const peekPx = params.peekPx ?? TOAST_COLLAPSED_PEEK_PX;
  const scaleStep = params.scaleStep ?? TOAST_COLLAPSED_SCALE_STEP;
  const maxCollapsedLayers = Math.max(2, params.maxCollapsedLayers ?? TOAST_MAX_COLLAPSED_LAYERS);

  const isCollapsible = count > 1;
  const isCollapsed = isCollapsible && !params.expanded;

  if (!isCollapsed) {
    const cards: AppToastCardPose[] = [];
    let cursorY = 0;
    for (let i = 0; i < count; i += 1) {
      const h = normalizeHeight(params.heights[i]);
      cards.push({
        stackIndex: i,
        depth: 0,
        y: Number(cursorY.toFixed(2)),
        scale: 1,
        opacity: 1,
        contentOpacity: 1,
        clipTopPx: 0,
        zIndex: count - i,
        isFront: i === 0,
      });
      cursorY += h + (i < count - 1 ? gapPx : 0);
    }
    return {
      cards,
      containerHeight: Math.ceil(cursorY),
      isCollapsible,
      isCollapsed: false,
    };
  }

  const frontHeight = normalizeHeight(params.heights[0]);
  const cards: AppToastCardPose[] = [
    {
      stackIndex: 0,
      depth: 0,
      y: 0,
      scale: 1,
      opacity: 1,
      contentOpacity: 1,
      clipTopPx: 0,
      zIndex: count,
      isFront: true,
    },
  ];

  for (let i = 1; i < count; i += 1) {
    const h = normalizeHeight(params.heights[i]);
    const depth = Math.min(i, maxCollapsedLayers - 1);
    const scale = Number(Math.max(0.7, 1 - depth * scaleStep).toFixed(4));
    const targetBottom = frontHeight + depth * peekPx;
    const scaledHeight = h * scale;
    const y = Number((targetBottom - scaledHeight).toFixed(2));
    const clipTopPx =
      y < 0
        ? Math.min(Math.max(0, Math.floor(h - 14)), Math.ceil((-y + 1) / scale))
        : 0;
    cards.push({
      stackIndex: i,
      depth,
      y,
      scale,
      opacity: i >= maxCollapsedLayers ? 0 : 1,
      contentOpacity: 0,
      clipTopPx,
      zIndex: count - i,
      isFront: false,
    });
  }

  const visibleBehind = Math.min(count - 1, maxCollapsedLayers - 1);
  return {
    cards,
    containerHeight: Math.ceil(frontHeight + visibleBehind * peekPx),
    isCollapsible,
    isCollapsed: true,
  };
}
