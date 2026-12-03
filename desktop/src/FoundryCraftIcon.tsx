import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { computeTooltipPosition } from './filterModel';
import {
  formatCraftCountdownClock,
  type FoundryCraftPhase,
} from './pendingFoundryModel';
import './foundryCraftIcon.css';

export type FoundryCraftIconProps = {
  phase: FoundryCraftPhase;
  isPart?: boolean;
  count?: number;
  completionMs?: number | null;
  totalSeconds?: number | null;
  percent?: number | null;
  partNames?: string | null;
  en: boolean;
  compact?: boolean;
};

const RING_RADIUS = 8.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function computeLivePercent(
  completionMs: number | null | undefined,
  totalSeconds: number | null | undefined,
  nowMs: number,
  fallbackPercent: number | null | undefined,
): number | null {
  if (typeof completionMs === 'number' && Number.isFinite(completionMs)) {
    const remainingMs = completionMs - nowMs;
    if (remainingMs <= 0) return 100;
    if (typeof totalSeconds === 'number' && Number.isFinite(totalSeconds) && totalSeconds > 0) {
      const ratio = Math.min(1, Math.max(0, (totalSeconds - remainingMs / 1000) / totalSeconds));
      return Math.min(99, Math.max(0, Math.floor(ratio * 100)));
    }
  }
  return typeof fallbackPercent === 'number' && Number.isFinite(fallbackPercent)
    ? Math.min(100, Math.max(0, Math.round(fallbackPercent)))
    : null;
}

function CraftGlyph({
  effectivePhase,
  isPart,
  percent,
}: {
  effectivePhase: FoundryCraftPhase;
  isPart: boolean;
  percent: number | null;
}) {
  if (effectivePhase === 'claimable') {
    return (
      <svg className="foundryCraftSvg is-claimable" viewBox="0 0 22 22" aria-hidden="true">
        {isPart ? (
          <circle
            cx="11"
            cy="11"
            r="9.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeDasharray="3.2 2.2"
            opacity="0.72"
          />
        ) : (
          <polygon
            points="11,1.6 19.4,6.4 19.4,15.6 11,20.4 2.6,15.6 2.6,6.4"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
        )}
        <path
          d="M6.8 11.2 9.7 14.1 15.5 8.1"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  const displayPercent = percent !== null ? Math.max(6, Math.min(99, percent)) : 32;
  const dashOffset = RING_CIRCUMFERENCE * (1 - displayPercent / 100);

  return (
    <svg className={'foundryCraftSvg is-' + effectivePhase} viewBox="0 0 22 22" aria-hidden="true">
      <circle
        cx="11"
        cy="11"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        opacity="0.22"
        strokeDasharray={isPart ? '2.6 2' : undefined}
      />
      {effectivePhase === 'crafting' && (
        <circle
          cx="11"
          cy="11"
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 11 11)"
        />
      )}
      <path
        d="M8.1 6.7h5.8M8.1 15.3h5.8M9 6.7v1.7c0 1.1 2 1.8 2 2.6s-2 1.5-2 2.6v1.7M13 6.7v1.7c0 1.1-2 1.8-2 2.6s2 1.5 2 2.6v1.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FoundryOrbCraftIcon({
  phase,
  percent,
}: {
  phase: FoundryCraftPhase;
  percent?: number | null;
}) {
  return (
    <span className={'orbCraftTag is-icon ' + phase} aria-hidden="true">
      <CraftGlyph effectivePhase={phase} isPart={false} percent={percent ?? null} />
    </span>
  );
}

export default function FoundryCraftIcon({
  phase,
  isPart = false,
  count = 1,
  completionMs = null,
  totalSeconds = null,
  percent = null,
  partNames = null,
  en,
  compact = false,
}: FoundryCraftIconProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom' }>({
    left: 0,
    top: 0,
    placement: 'top',
  });

  const effectivePhase: FoundryCraftPhase =
    phase === 'crafting' && typeof completionMs === 'number' && completionMs <= tickNow
      ? 'claimable'
      : phase;

  const liveCountdown =
    effectivePhase === 'crafting' && typeof completionMs === 'number'
      ? formatCraftCountdownClock(completionMs, tickNow, en)
      : null;

  const livePercent =
    effectivePhase === 'claimable'
      ? 100
      : computeLivePercent(completionMs, totalSeconds, tickNow, percent);

  // Tick once per second ONLY while this icon's tooltip is hovered/focused and actively counting down.
  useEffect(() => {
    if (!open) return;
    setTickNow(Date.now());
    if (phase !== 'crafting' || typeof completionMs !== 'number') return;
    if (completionMs <= Date.now()) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTickNow(now);
      if (completionMs <= now) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, phase, completionMs]);

  const placePopover = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor || !anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    const pop = popoverRef.current;
    const width = pop?.offsetWidth || 206;
    const height = pop?.offsetHeight || 72;
    setPos(
      computeTooltipPosition(
        { left: rect.left, top: rect.top, width: rect.width, height: rect.height, bottom: rect.bottom },
        { width, height },
        { width: window.innerWidth, height: window.innerHeight },
        8,
        8,
      ),
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    placePopover();
  }, [open, liveCountdown, effectivePhase, placePopover]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const statusClass = isPart
    ? effectivePhase === 'claimable'
      ? 'partClaimable'
      : 'partCrafting'
    : effectivePhase;

  const accessibleLabel =
    effectivePhase === 'claimable'
      ? isPart
        ? L('部件锻造完成，待领取', 'Part ready to claim')
        : L('锻造完成，待领取', 'Ready to claim')
      : effectivePhase === 'crafting'
        ? liveCountdown
          ? L(
              `${isPart ? '部件正在锻造' : '正在锻造'}，剩余 ${liveCountdown}`,
              `${isPart ? 'Part crafting' : 'Crafting'}, ${liveCountdown} left`,
            )
          : isPart
            ? L('部件正在锻造', 'Part crafting')
            : L('正在锻造', 'Crafting in Foundry')
        : isPart
          ? L('部件在铸造台队列中', 'Part in Foundry queue')
          : L('铸造台队列中', 'In Foundry queue');

  return (
    <>
      <span
        ref={triggerRef}
        className={
          'foundryCraftIconBadge ' +
          statusClass +
          (compact ? ' is-compact' : '') +
          (open ? ' is-open' : '')
        }
        tabIndex={0}
        role="img"
        aria-label={accessibleLabel}
        onMouseEnter={() => {
          setTickNow(Date.now());
          setOpen(true);
        }}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => {
          setTickNow(Date.now());
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={e => e.stopPropagation()}
      >
        <CraftGlyph effectivePhase={effectivePhase} isPart={isPart} percent={livePercent} />
        {count > 1 && <span className="foundryCraftIconCount">×{count}</span>}
      </span>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className={'foundryCraftPopover is-' + effectivePhase}
            role="tooltip"
            data-placement={pos.placement}
            style={{ left: pos.left, top: pos.top }}
          >
            <div className="foundryCraftPopoverHeader">
              <CraftGlyph effectivePhase={effectivePhase} isPart={isPart} percent={livePercent} />
              <strong>
                {effectivePhase === 'claimable'
                  ? isPart
                    ? L('部件已锻造完成 · 待领取', 'Part Ready to Claim')
                    : L('锻造完成 · 待领取', 'Ready to Claim')
                  : effectivePhase === 'crafting'
                    ? isPart
                      ? L('部件正在锻造', 'Part Crafting')
                      : L('正在锻造', 'Crafting in Foundry')
                    : isPart
                      ? L('部件在铸造台队列中', 'Part in Foundry')
                      : L('铸造台队列中', 'In Foundry Queue')}
              </strong>
              {count > 1 && <span className="foundryCraftPopoverCount">×{count}</span>}
            </div>

            {effectivePhase === 'crafting' && liveCountdown && (
              <div className="foundryCraftPopoverCountdownRow">
                <span className="foundryCraftPopoverClock">{liveCountdown}</span>
                {livePercent !== null && (
                  <span className="foundryCraftPopoverPercent">{livePercent}%</span>
                )}
              </div>
            )}

            {effectivePhase === 'crafting' && livePercent !== null && (
              <div className="foundryCraftPopoverTrack" aria-hidden="true">
                <span
                  className="foundryCraftPopoverFill"
                  style={{ width: `${livePercent}%` }}
                />
              </div>
            )}

            {effectivePhase === 'claimable' && (
              <div className="foundryCraftPopoverSub">
                {L('可在游戏内铸造台直接领取', 'Finished in Foundry and ready to claim')}
              </div>
            )}

            {partNames && (
              <div className="foundryCraftPopoverParts">
                {isPart
                  ? `${L('部件：', 'Parts: ')}${partNames}`
                  : partNames}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
