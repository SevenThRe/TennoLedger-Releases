import { AnimatePresence, m } from 'motion/react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { AssistantImageAttachment } from './assistantClient.ts';
import { useEscapeHandler } from './escapeStack.ts';
import { useFocusTrap } from './useFocusTrap.ts';
import { modalBackdropProps, modalPanelProps, useMotion } from './MotionProvider.tsx';

export type OrdisRegionSnipModalProps = {
  open: boolean;
  sourceImage: AssistantImageAttachment | null;
  en?: boolean;
  onCancel: () => void;
  onConfirmCrop: (cropped: AssistantImageAttachment) => void;
};

export type CropPoint = {
  x: number;
  y: number;
};

export type CropBounds = {
  width: number;
  height: number;
  naturalWidth?: number;
  naturalHeight?: number;
};

export type NormalizedCropRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  meetsMinSize: boolean;
  naturalX: number;
  naturalY: number;
  naturalWidth: number;
  naturalHeight: number;
};

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeCropSelectionRect(
  start: CropPoint,
  end: CropPoint,
  bounds: CropBounds,
  minSizePx = 16,
): NormalizedCropRect {
  const boundW = Number.isFinite(bounds.width) ? Math.max(0, bounds.width) : 0;
  const boundH = Number.isFinite(bounds.height) ? Math.max(0, bounds.height) : 0;
  if (boundW <= 0 || boundH <= 0) {
    return {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      meetsMinSize: false,
      naturalX: 0,
      naturalY: 0,
      naturalWidth: 0,
      naturalHeight: 0,
    };
  }

  const sx = clampNumber(start.x, 0, boundW);
  const sy = clampNumber(start.y, 0, boundH);
  const ex = clampNumber(end.x, 0, boundW);
  const ey = clampNumber(end.y, 0, boundH);

  let x = Math.min(sx, ex);
  let y = Math.min(sy, ey);
  let width = Math.max(sx, ex) - x;
  let height = Math.max(sy, ey) - y;

  const minFloor = Math.max(1, Number.isFinite(minSizePx) ? minSizePx : 16);
  const effMinW = Math.min(minFloor, boundW);
  const effMinH = Math.min(minFloor, boundH);
  const meetsMinSize = width >= effMinW && height >= effMinH;

  if (width < effMinW) {
    width = effMinW;
    x = Math.min(x, boundW - effMinW);
  }
  if (height < effMinH) {
    height = effMinH;
    y = Math.min(y, boundH - effMinH);
  }

  const natBoundW =
    typeof bounds.naturalWidth === 'number' && Number.isFinite(bounds.naturalWidth) && bounds.naturalWidth > 0
      ? bounds.naturalWidth
      : boundW;
  const natBoundH =
    typeof bounds.naturalHeight === 'number' && Number.isFinite(bounds.naturalHeight) && bounds.naturalHeight > 0
      ? bounds.naturalHeight
      : boundH;

  const scaleX = natBoundW / boundW;
  const scaleY = natBoundH / boundH;

  const rawNatX = Math.round(x * scaleX);
  const rawNatY = Math.round(y * scaleY);
  const naturalX = clampNumber(rawNatX, 0, Math.max(0, Math.round(natBoundW) - 1));
  const naturalY = clampNumber(rawNatY, 0, Math.max(0, Math.round(natBoundH) - 1));
  const maxNatW = Math.max(1, Math.round(natBoundW) - naturalX);
  const maxNatH = Math.max(1, Math.round(natBoundH) - naturalY);
  const naturalWidth = clampNumber(Math.round(width * scaleX), 1, maxNatW);
  const naturalHeight = clampNumber(Math.round(height * scaleY), 1, maxNatH);

  return {
    x,
    y,
    width,
    height,
    meetsMinSize,
    naturalX,
    naturalY,
    naturalWidth,
    naturalHeight,
  };
}

export function rescaleCropSelectionRect(
  crop: NormalizedCropRect,
  nextBounds: CropBounds,
): NormalizedCropRect | null {
  const boundW = Number.isFinite(nextBounds.width) ? Math.max(0, nextBounds.width) : 0;
  const boundH = Number.isFinite(nextBounds.height) ? Math.max(0, nextBounds.height) : 0;
  if (boundW <= 0 || boundH <= 0) return null;
  const natW =
    typeof nextBounds.naturalWidth === 'number' &&
    Number.isFinite(nextBounds.naturalWidth) &&
    nextBounds.naturalWidth > 0
      ? nextBounds.naturalWidth
      : boundW;
  const natH =
    typeof nextBounds.naturalHeight === 'number' &&
    Number.isFinite(nextBounds.naturalHeight) &&
    nextBounds.naturalHeight > 0
      ? nextBounds.naturalHeight
      : boundH;
  const x = clampNumber((crop.naturalX / natW) * boundW, 0, boundW);
  const y = clampNumber((crop.naturalY / natH) * boundH, 0, boundH);
  const width = clampNumber((crop.naturalWidth / natW) * boundW, 0, boundW - x);
  const height = clampNumber((crop.naturalHeight / natH) * boundH, 0, boundH - y);
  return {
    ...crop,
    x,
    y,
    width,
    height,
  };
}

export function OrdisRegionSnipModal({
  open,
  sourceImage,
  en = false,
  onCancel,
  onConfirmCrop,
}: OrdisRegionSnipModalProps) {
  const motion = useMotion();
  const L = (zh: string, english: string) => (en ? english : zh);

  const dialogRef = useRef<HTMLElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragOriginNormRef = useRef<{ nx: number; ny: number } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const prevCommittedCropRef = useRef<NormalizedCropRect | null>(null);
  const [imgMetrics, setImgMetrics] = useState<CropBounds>({ width: 0, height: 0 });
  const [liveCrop, setLiveCrop] = useState<NormalizedCropRect | null>(null);
  const [dragging, setDragging] = useState(false);
  const [encoding, setEncoding] = useState(false);

  const activeOpen = open && Boolean(sourceImage);
  useEscapeHandler(activeOpen, onCancel);
  useFocusTrap(activeOpen, dialogRef, { autoFocus: true, restoreFocus: true });

  const refreshMetrics = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nextBounds: CropBounds = {
        width: rect.width,
        height: rect.height,
        naturalWidth: img.naturalWidth || rect.width,
        naturalHeight: img.naturalHeight || rect.height,
      };
      setImgMetrics(nextBounds);
      setLiveCrop(prev => (prev ? rescaleCropSelectionRect(prev, nextBounds) : null));
    }
  }, []);

  useEffect(() => {
    dragOriginNormRef.current = null;
    activePointerIdRef.current = null;
    prevCommittedCropRef.current = null;
    setLiveCrop(null);
    setDragging(false);
    setEncoding(false);
  }, [activeOpen, sourceImage?.id, sourceImage?.dataUrl]);

  useEffect(() => {
    if (!activeOpen || typeof window === 'undefined') return undefined;
    window.addEventListener('resize', refreshMetrics);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function' && imgRef.current) {
      observer = new ResizeObserver(refreshMetrics);
      observer.observe(imgRef.current);
    }
    return () => {
      window.removeEventListener('resize', refreshMetrics);
      observer?.disconnect();
    };
  }, [activeOpen, refreshMetrics, sourceImage?.id]);

  const localPointFromEvent = (event: ReactPointerEvent<HTMLDivElement>): CropPoint | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  const resolveCurrentBounds = (): CropBounds | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      width: rect.width,
      height: rect.height,
      naturalWidth: img.naturalWidth || rect.width,
      naturalHeight: img.naturalHeight || rect.height,
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || encoding) return;
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const bounds: CropBounds = {
      width: rect.width,
      height: rect.height,
      naturalWidth: img.naturalWidth || rect.width,
      naturalHeight: img.naturalHeight || rect.height,
    };
    setImgMetrics(bounds);

    const pt: CropPoint = {
      x: clampNumber(event.clientX - rect.left, 0, rect.width),
      y: clampNumber(event.clientY - rect.top, 0, rect.height),
    };
    prevCommittedCropRef.current = liveCrop;
    activePointerIdRef.current = event.pointerId;
    dragOriginNormRef.current = {
      nx: pt.x / rect.width,
      ny: pt.y / rect.height,
    };
    setDragging(true);
    setLiveCrop(normalizeCropSelectionRect(pt, pt, bounds, 16));
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
    }
  };

  const cancelPointerDrag = (event?: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging && !dragOriginNormRef.current) return;
    if (event && activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) {
      return;
    }
    dragOriginNormRef.current = null;
    activePointerIdRef.current = null;
    setDragging(false);
    const bounds = resolveCurrentBounds();
    const restored = prevCommittedCropRef.current;
    setLiveCrop(restored && bounds ? rescaleCropSelectionRect(restored, bounds) : restored);
    if (event && typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragOriginNormRef.current) return;
    if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) {
      return;
    }
    if ((event.buttons & 1) === 0) {
      cancelPointerDrag(event);
      return;
    }
    const bounds = resolveCurrentBounds() ?? imgMetrics;
    const pt = localPointFromEvent(event);
    if (!pt || bounds.width <= 0 || bounds.height <= 0) return;
    const origin: CropPoint = {
      x: dragOriginNormRef.current.nx * bounds.width,
      y: dragOriginNormRef.current.ny * bounds.height,
    };
    setLiveCrop(normalizeCropSelectionRect(origin, pt, bounds, 16));
  };

  const finishPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (
      event.button !== 0 ||
      (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current)
    ) {
      return;
    }
    const originNorm = dragOriginNormRef.current;
    const bounds = resolveCurrentBounds() ?? imgMetrics;
    const pt = localPointFromEvent(event);
    dragOriginNormRef.current = null;
    activePointerIdRef.current = null;
    setDragging(false);
    if (typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
    if (!originNorm || !pt || bounds.width <= 0 || bounds.height <= 0) {
      prevCommittedCropRef.current = null;
      setLiveCrop(null);
      return;
    }
    const origin: CropPoint = {
      x: originNorm.nx * bounds.width,
      y: originNorm.ny * bounds.height,
    };
    const finalRect = normalizeCropSelectionRect(origin, pt, bounds, 16);
    if (!finalRect.meetsMinSize) {
      prevCommittedCropRef.current = null;
      setLiveCrop(null);
      return;
    }
    prevCommittedCropRef.current = finalRect;
    setLiveCrop(finalRect);
  };

  const handleConfirmSnip = () => {
    if (!sourceImage || !liveCrop || !imgRef.current || encoding) return;
    setEncoding(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = liveCrop.naturalWidth;
      canvas.height = liveCrop.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setEncoding(false);
        onConfirmCrop(sourceImage);
        return;
      }
      ctx.drawImage(
        imgRef.current,
        liveCrop.naturalX,
        liveCrop.naturalY,
        liveCrop.naturalWidth,
        liveCrop.naturalHeight,
        0,
        0,
        liveCrop.naturalWidth,
        liveCrop.naturalHeight,
      );
      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      const stem = sourceImage.name.replace(/\.[a-z0-9]+$/i, '') || 'capture';
      onConfirmCrop({
        id: `${sourceImage.id}-snip-${Date.now().toString(36)}`,
        name: `${stem}-snip.jpg`,
        mimeType: 'image/jpeg',
        dataUrl,
      });
    } catch {
      onConfirmCrop(sourceImage);
    } finally {
      setEncoding(false);
    }
  };

  if (typeof document === 'undefined' || !document.body) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {activeOpen && sourceImage && (
        <m.div
          key="ordis-region-snip-backdrop"
          {...modalBackdropProps(motion)}
          onMouseDown={e => {
            if (e.target === e.currentTarget && !encoding) onCancel();
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 'var(--z-confirm, 1400)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            background: 'rgba(5, 9, 18, 0.86)',
          }}
        >
          <m.section
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={L('截取识别区域', 'Snip Region for Ordis Vision')}
            {...modalPanelProps(motion)}
            style={{
              width: 'min(960px, 94vw)',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              padding: 16,
              borderRadius: 14,
              background: 'var(--color-bg-2, #0b1220)',
              border: '1px solid var(--ui-accent-border, rgba(181, 157, 255, 0.42))',
              boxShadow: 'var(--ui-shadow-lg, 0 24px 64px rgba(0, 0, 0, 0.65))',
              color: 'var(--color-text, #e2e8f0)',
            }}
          >
            <header
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div>
                <strong style={{ fontSize: 14 }}>
                  {L('拖拽框选识别区域', 'Drag to Snip Target Region')}
                </strong>
                <div style={{ fontSize: 12, opacity: 0.72, marginTop: 2 }}>
                  {L(
                    '框选单张紫卡、MOD 槽位或遗物奖励框，可显著提升 Ordis 视觉识别精度',
                    'Crop an exact Riven card, Mod slot, or reward box for sharper Ordis Vision accuracy',
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label={L('关闭截图裁剪', 'Close region snip')}
                disabled={encoding}
                onClick={onCancel}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  border: '1px solid rgba(148, 163, 184, 0.25)',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  fontSize: 16,
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </header>

            <div
              style={{
                position: 'relative',
                flex: '1 1 auto',
                minHeight: 220,
                maxHeight: 'calc(90vh - 140px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                borderRadius: 10,
                background: '#050811',
                userSelect: 'none',
              }}
            >
              <div
                data-ordis-snip-stage="true"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishPointerDrag}
                onPointerCancel={cancelPointerDrag}
                onLostPointerCapture={cancelPointerDrag}
                style={{
                  position: 'relative',
                  display: 'inline-block',
                  maxWidth: '100%',
                  maxHeight: 'calc(90vh - 148px)',
                  cursor: 'crosshair',
                  touchAction: 'none',
                }}
              >
                <img
                  ref={imgRef}
                  src={sourceImage.dataUrl}
                  alt={sourceImage.name}
                  draggable={false}
                  onLoad={refreshMetrics}
                  style={{
                    display: 'block',
                    maxWidth: '100%',
                    maxHeight: 'calc(90vh - 148px)',
                    objectFit: 'contain',
                    pointerEvents: 'none',
                  }}
                />
                {liveCrop && (
                  <div
                    data-ordis-snip-box="true"
                    style={{
                      position: 'absolute',
                      left: liveCrop.x,
                      top: liveCrop.y,
                      width: liveCrop.width,
                      height: liveCrop.height,
                      border: '2px solid #38bdf8',
                      boxShadow: '0 0 0 9999px rgba(3, 7, 15, 0.62)',
                      pointerEvents: 'none',
                    }}
                  >
                    <span
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: liveCrop.y >= 26 ? -24 : 4,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(8, 15, 28, 0.92)',
                        border: '1px solid rgba(56, 189, 248, 0.55)',
                        color: '#7dd3fc',
                        fontSize: 11,
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {liveCrop.naturalWidth} × {liveCrop.naturalHeight}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <footer
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12, opacity: 0.72 }}>
                {liveCrop
                  ? L(
                      `已选区域：${liveCrop.naturalWidth} × ${liveCrop.naturalHeight} px`,
                      `Selected: ${liveCrop.naturalWidth} × ${liveCrop.naturalHeight} px`,
                    )
                  : L('未框选区域（可直接发送整图）', 'No region selected yet')}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  disabled={encoding}
                  onClick={onCancel}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid rgba(148, 163, 184, 0.28)',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  {L('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={encoding}
                  onClick={() => onConfirmCrop(sourceImage)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 8,
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    background: 'rgba(56, 189, 248, 0.1)',
                    color: '#bae6fd',
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  {L('使用整图', 'Use Full Image')}
                </button>
                <button
                  type="button"
                  disabled={!liveCrop || !liveCrop.meetsMinSize || encoding}
                  onClick={handleConfirmSnip}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 8,
                    border: '1px solid #38bdf8',
                    background:
                      !liveCrop || !liveCrop.meetsMinSize || encoding
                        ? 'rgba(56, 189, 248, 0.22)'
                        : '#0284c7',
                    color: '#f8fafc',
                    cursor: !liveCrop || !liveCrop.meetsMinSize || encoding ? 'not-allowed' : 'pointer',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  {L('确认截取', 'Confirm Snip')}
                </button>
              </div>
            </footer>
          </m.section>
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export default OrdisRegionSnipModal;
