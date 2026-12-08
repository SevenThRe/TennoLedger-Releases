import { emit, listen } from '@tauri-apps/api/event';
import { AnimatePresence, m } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { native } from './api.ts';
import { useEscapeHandler } from './escapeStack.ts';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel.ts';
import { useMotion } from './MotionProvider.tsx';
import {
  ORDIS_UI_SPOTLIGHT_EVENT,
  ORDIS_UI_SPOTLIGHT_TAURI_EVENT,
} from './assistant/appCapabilitiesModel.ts';

export { ORDIS_UI_SPOTLIGHT_EVENT, ORDIS_UI_SPOTLIGHT_TAURI_EVENT };
export const NATIVE_ORDIS_UI_SPOTLIGHT_EVENT = ORDIS_UI_SPOTLIGHT_TAURI_EVENT;

export type OrdisUiSpotlightRequest = {
  targetSelector?: string;
  page?: string;
  labelZh?: string;
  labelEn?: string;
  durationMs?: number;
};

const UNSAFE_SELECTOR_RE = /[<>{};`\\\0]|javascript:/i;
const SIMPLE_ID_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
const SIMPLE_CLASS_KEY_RE = /^[A-Za-z_-][A-Za-z0-9_-]*$/;
const EXPLICIT_HASH_OR_DOT_RE = /^([#.])([A-Za-z_-][A-Za-z0-9_-]*)$/;
const DATA_ORDIS_TARGET_ATTR_RE = /^\[data-ordis-target=['"]?([^'"\]]+)['"]?\]$/;
const SAFE_ATTR_SELECTOR_RE =
  /^\[[A-Za-z][A-Za-z0-9_-]*(?:[*^$|~]?=(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z0-9_:/.-]+))?\]$/;
const SAFE_PAGE_KEY_RE = /^[A-Za-z0-9_/-]+$/;

function sanitizeAttrValue(raw: string): string {
  return raw.replace(/["\r\n\0]/g, '').trim();
}

export function resolveSpotlightTargetSelector(req: OrdisUiSpotlightRequest): string[] {
  const candidates: string[] = [];
  const pushUnique = (selector: string) => {
    if (selector && !candidates.includes(selector)) {
      candidates.push(selector);
    }
  };

  const rawTarget = typeof req.targetSelector === 'string' ? req.targetSelector.trim() : '';
  if (rawTarget && rawTarget.length <= 160 && rawTarget !== '*' && !UNSAFE_SELECTOR_RE.test(rawTarget)) {
    const dataTargetMatch = DATA_ORDIS_TARGET_ATTR_RE.exec(rawTarget);
    const hashOrDotMatch = EXPLICIT_HASH_OR_DOT_RE.exec(rawTarget);

    if (dataTargetMatch) {
      const key = sanitizeAttrValue(dataTargetMatch[1]);
      if (key) {
        pushUnique(`[data-ordis-target="${key}"]`);
        pushUnique(`[aria-label*="${key}"]`);
        if (SIMPLE_ID_KEY_RE.test(key)) pushUnique(`#${key}`);
        if (SIMPLE_CLASS_KEY_RE.test(key)) pushUnique(`.${key}`);
      }
    } else if (hashOrDotMatch) {
      const prefix = hashOrDotMatch[1];
      const key = hashOrDotMatch[2];
      const validExplicit = prefix === '#' ? SIMPLE_ID_KEY_RE.test(key) : SIMPLE_CLASS_KEY_RE.test(key);
      pushUnique(`[data-ordis-target="${key}"]`);
      if (validExplicit) {
        pushUnique(`${prefix}${key}`);
      }
      pushUnique(`[aria-label*="${key}"]`);
    } else if (SAFE_ATTR_SELECTOR_RE.test(rawTarget)) {
      pushUnique(rawTarget);
    } else if (!rawTarget.startsWith('#') && !rawTarget.startsWith('.') && !rawTarget.startsWith('[')) {
      const key = sanitizeAttrValue(rawTarget);
      if (key) {
        pushUnique(`[data-ordis-target="${key}"]`);
        pushUnique(`[aria-label*="${key}"]`);
        if (SIMPLE_ID_KEY_RE.test(key)) pushUnique(`#${key}`);
        if (SIMPLE_CLASS_KEY_RE.test(key)) pushUnique(`.${key}`);
      }
    }
  }

  const rawPage = typeof req.page === 'string' ? req.page.trim() : '';
  if (rawPage && rawPage.length <= 80 && !UNSAFE_SELECTOR_RE.test(rawPage) && SAFE_PAGE_KEY_RE.test(rawPage)) {
    pushUnique(`[data-page="${rawPage}"]`);
    pushUnique(`[data-ordis-target="${rawPage}"]`);
    pushUnique(`[aria-label*="${rawPage}"]`);
  }

  return candidates;
}

export function triggerOrdisUiSpotlight(detail: OrdisUiSpotlightRequest): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<OrdisUiSpotlightRequest>(ORDIS_UI_SPOTLIGHT_EVENT, { detail }),
      );
    } catch {
      // Ignore non-DOM environments
    }
  }
  if (native) {
    void emit(ORDIS_UI_SPOTLIGHT_TAURI_EVENT, detail).catch(() => {});
  }
}

type SpotlightBox = {
  top: number;
  left: number;
  width: number;
  height: number;
};

type ActiveSpotlightState = {
  request: OrdisUiSpotlightRequest;
  box: SpotlightBox;
};

function findMatchingElement(selectors: readonly string[]): Element | null {
  if (typeof document === 'undefined') return null;
  let fallback: Element | null = null;
  for (const selector of selectors) {
    let matches: NodeListOf<Element>;
    try {
      matches = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (let i = 0; i < matches.length; i += 1) {
      const el = matches[i];
      if (!fallback) fallback = el;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
  }
  return fallback;
}

export function clampSpotlightDurationMs(durationMs?: number): number {
  const raw = typeof durationMs === 'number' && Number.isFinite(durationMs) ? durationMs : 6500;
  return Math.min(60_000, Math.max(800, Math.round(raw)));
}

export function computeSpotlightBoxFromRect(
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number },
  vw: number,
  vh: number,
): SpotlightBox | null {
  if (
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) {
    return null;
  }
  const pad = 6;
  const left = Math.max(4, rect.left - pad);
  const top = Math.max(4, rect.top - pad);
  const right = Math.min(vw - 4, rect.right + pad);
  const bottom = Math.min(vh - 4, rect.bottom + pad);
  if (right <= left || bottom <= top) {
    return null;
  }
  return {
    left,
    top,
    width: Math.max(16, right - left),
    height: Math.max(16, bottom - top),
  };
}

function measureSpotlightBox(el: Element): SpotlightBox | null {
  const rect = el.getBoundingClientRect();
  const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
  return computeSpotlightBoxFromRect(rect, vw, vh);
}

export function OrdisUiSpotlight() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const { reduced } = useMotion();

  const [active, setActive] = useState<ActiveSpotlightState | null>(null);
  const targetElementRef = useRef<Element | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFingerprintRef = useRef<{ key: string; atMs: number }>({ key: '', atMs: 0 });

  const clearPendingTimers = useCallback(() => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearPendingTimers();
    targetElementRef.current = null;
    setActive(null);
  }, [clearPendingTimers]);

  useEscapeHandler(Boolean(active), dismiss);

  const activateRequest = useCallback(
    (req: OrdisUiSpotlightRequest) => {
      if (!req || typeof document === 'undefined') return;
      const fingerprint = `${req.targetSelector ?? ''}|${req.page ?? ''}|${req.labelZh ?? ''}|${req.labelEn ?? ''}`;
      const now = Date.now();
      if (
        lastFingerprintRef.current.key === fingerprint &&
        now - lastFingerprintRef.current.atMs < 60
      ) {
        return;
      }
      lastFingerprintRef.current = { key: fingerprint, atMs: now };

      const selectors = resolveSpotlightTargetSelector(req);
      if (selectors.length === 0) return;

      clearPendingTimers();

      const maxAttempts = 6;
      const retryIntervalMs = 60;
      let attempt = 0;

      const tryResolve = () => {
        attempt += 1;
        const found = findMatchingElement(selectors);
        if (found) {
          targetElementRef.current = found;
          if (typeof found.scrollIntoView === 'function') {
            try {
              found.scrollIntoView({
                block: 'nearest',
                inline: 'nearest',
                behavior: reduced ? 'auto' : 'smooth',
              });
            } catch {
              found.scrollIntoView();
            }
          }
          const initialBox = measureSpotlightBox(found);
          if (initialBox) {
            setActive({ request: req, box: initialBox });
            if (!reduced) {
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                if (!targetElementRef.current) return;
                const settled = measureSpotlightBox(targetElementRef.current);
                if (settled) {
                  setActive(curr => (curr ? { ...curr, box: settled } : null));
                }
              }, 220);
            }
            const ttl = clampSpotlightDurationMs(req.durationMs);
            hideTimerRef.current = setTimeout(() => {
              hideTimerRef.current = null;
              targetElementRef.current = null;
              setActive(null);
            }, ttl);
            return;
          }
        }

        if (attempt <= maxAttempts) {
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (typeof requestAnimationFrame === 'function') {
              rafIdRef.current = requestAnimationFrame(() => {
                rafIdRef.current = null;
                tryResolve();
              });
            } else {
              tryResolve();
            }
          }, retryIntervalMs);
        } else {
          targetElementRef.current = null;
          setActive(null);
        }
      };

      if (typeof requestAnimationFrame === 'function') {
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          tryResolve();
        });
      } else {
        tryResolve();
      }
    },
    [clearPendingTimers, reduced],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onWindowEvent = (event: Event) => {
      const detail = (event as CustomEvent<OrdisUiSpotlightRequest | undefined>).detail;
      if (detail && typeof detail === 'object') {
        activateRequest(detail);
      }
    };
    window.addEventListener(ORDIS_UI_SPOTLIGHT_EVENT, onWindowEvent);

    let disposed = false;
    let unlistenNative: (() => void) | null = null;
    if (native) {
      void listen<OrdisUiSpotlightRequest>(ORDIS_UI_SPOTLIGHT_TAURI_EVENT, event => {
        if (!disposed && event.payload && typeof event.payload === 'object') {
          activateRequest(event.payload);
        }
      })
        .then(fn => {
          if (disposed) fn();
          else unlistenNative = fn;
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_UI_SPOTLIGHT_EVENT, onWindowEvent);
      unlistenNative?.();
      clearPendingTimers();
    };
  }, [activateRequest, clearPendingTimers]);

  const isActive = Boolean(active);

  useEffect(() => {
    if (!isActive || typeof window === 'undefined') return undefined;
    const syncPosition = () => {
      const el = targetElementRef.current;
      if (!el || !el.isConnected) {
        dismiss();
        return;
      }
      const nextBox = measureSpotlightBox(el);
      if (nextBox) {
        setActive(curr => (curr ? { ...curr, box: nextBox } : null));
      } else {
        dismiss();
      }
    };
    const onGlobalPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-ordis-spotlight-callout="true"]')) {
        return;
      }
      dismiss();
    };
    window.addEventListener('resize', syncPosition);
    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('pointerdown', onGlobalPointerDown, true);
    return () => {
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
    };
  }, [isActive, dismiss]);

  if (typeof document === 'undefined' || !document.body) {
    return null;
  }

  const label = active
    ? (en ? active.request.labelEn || active.request.labelZh : active.request.labelZh || active.request.labelEn) ||
      (en ? 'Ordis Spotlight' : 'Ordis 界面指引')
    : '';

  const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
  const placeBelow = active ? active.box.top < 54 : false;
  const calloutTop = active
    ? placeBelow
      ? Math.min((typeof window !== 'undefined' ? window.innerHeight || 720 : 720) - 44, active.box.top + active.box.height + 8)
      : Math.max(8, active.box.top - 40)
    : 0;
  const calloutLeft = active ? Math.min(Math.max(12, active.box.left), Math.max(12, vw - 280)) : 0;

  return createPortal(
    <AnimatePresence>
      {active && (
        <div
          key="ordis-ui-spotlight-layer"
          data-ordis-spotlight="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9998,
            pointerEvents: 'none',
          }}
        >
          <m.div
            aria-hidden="true"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reduced ? MOTION_DURATIONS.t1Fade : 0.18,
              ease: MOTION_EASE.outExpo,
            }}
            style={{
              position: 'fixed',
              top: active.box.top,
              left: active.box.left,
              width: active.box.width,
              height: active.box.height,
              borderRadius: 10,
              border: '2px solid #38bdf8',
              boxShadow:
                '0 0 0 1px rgba(56, 189, 248, 0.36), 0 0 18px rgba(56, 189, 248, 0.28), inset 0 0 10px rgba(56, 189, 248, 0.14)',
              pointerEvents: 'none',
            }}
          />
          <m.div
            role="status"
            aria-live="polite"
            data-ordis-spotlight-callout="true"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: placeBelow ? -4 : 4 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16,
              ease: MOTION_EASE.outExpo,
            }}
            style={{
              position: 'fixed',
              top: calloutTop,
              left: calloutLeft,
              maxWidth: 340,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 10px',
              borderRadius: 999,
              background: 'rgba(8, 15, 28, 0.94)',
              border: '1px solid rgba(56, 189, 248, 0.65)',
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
              color: '#e2f4ff',
              fontSize: 12,
              lineHeight: 1.35,
              pointerEvents: 'auto',
            }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
              style={{ flexShrink: 0 }}
            >
              <path
                d="M8 1.2 14.8 8 8 14.8 1.2 8 8 1.2Z"
                stroke="#38bdf8"
                strokeWidth="1.6"
                fill="rgba(56, 189, 248, 0.24)"
              />
            </svg>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {label}
            </span>
            <button
              type="button"
              aria-label={en ? 'Dismiss spotlight' : '关闭指引'}
              onClick={e => {
                e.stopPropagation();
                dismiss();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 18,
                height: 18,
                padding: 0,
                border: 'none',
                borderRadius: 999,
                background: 'transparent',
                color: '#94a3b8',
                cursor: 'pointer',
                fontSize: 14,
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              ×
            </button>
          </m.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export default OrdisUiSpotlight;
