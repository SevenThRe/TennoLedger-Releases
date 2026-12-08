import { AnimatePresence, m } from 'motion/react';
import type { CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MOTION_DURATIONS, MOTION_EASE } from '../motionModel';
import Artwork from '../Artwork';
import { OrdisReactionCapsule } from '../OrdisReactionFx';
import { computeFoundryCardFan } from '../ordisFoundryModel';
import { getCompanionPetSpec } from '../companionPetRegistryModel';
import type { OrdisAppearance } from '../ordisModel';
import type { OrdisReactionEvent } from '../ordisReactionModel';
import type { OrdisWorldAlertItem } from '../ordisIdleChatterModel';
import type { BubbleState } from './useOrdisAutonomousDirector';
import './ordisCompanionIcons.css';

export type OrdisBubbleOverlayProps = {
  en: boolean;
  reduced: boolean;
  isDesktopMode: boolean;
  ordisAppearance: OrdisAppearance;
  isOnRightHalf: boolean;
  bubbleBelow: boolean;
  dragging: boolean;
  quickAskOpen: boolean;
  reaction: OrdisReactionEvent | null;
  reactionVisible: boolean;
  hasReaction: boolean;
  onDismissReaction: () => void;
  onReactionPauseChange: (paused: boolean) => void;
  activeAlert: OrdisWorldAlertItem | null;
  hasActiveAlert: boolean;
  alertQueueLength: number;
  onAlertPauseChange: (paused: boolean) => void;
  onOpenAlertTarget: (alert: OrdisWorldAlertItem) => void;
  onDismissCurrentAlert: () => void;
  bubble: BubbleState | null;
  bubbleCopied: boolean;
  onBubbleCopied: () => void;
  onBubblePauseChange: (paused: boolean) => void;
  onDismissBubble: () => void;
  onOpenQuickAsk: (fromBubble?: BubbleState | null) => void;
  onOpenAssistant: (
    tab?: 'copilot' | 'todo' | 'routine',
    prompt?: string,
    autoSend?: boolean,
    sessionId?: string,
  ) => void;
};

export function OrdisBubbleOverlay(props: OrdisBubbleOverlayProps) {
  const {
    en,
    reduced,
    isDesktopMode,
    ordisAppearance,
    isOnRightHalf,
    bubbleBelow,
    dragging,
    quickAskOpen,
    reaction,
    reactionVisible,
    hasReaction,
    onDismissReaction,
    onReactionPauseChange,
    activeAlert,
    hasActiveAlert,
    alertQueueLength,
    onAlertPauseChange,
    onOpenAlertTarget,
    onDismissCurrentAlert,
    bubble,
    bubbleCopied,
    onBubbleCopied,
    onBubblePauseChange,
    onDismissBubble,
    onOpenQuickAsk,
    onOpenAssistant,
  } = props;

  const L = (zh: string, english: string) => (en ? english : zh);
  const petTag = getCompanionPetSpec(ordisAppearance).bubbleTag;

  const foundryPreviewItems = bubble
    ? bubble.foundryPreview && bubble.foundryPreview.items.length > 0
      ? bubble.foundryPreview.items
      : bubble.foundryNotice
        ? [bubble.foundryNotice]
        : []
    : [];
  const foundryOverflowCount = bubble?.foundryPreview?.overflowCount ?? 0;
  const foundryTotalCount = bubble?.foundryPreview?.totalCount ?? foundryPreviewItems.length;
  const fanPoses =
    foundryPreviewItems.length >= 2 ? computeFoundryCardFan(foundryPreviewItems.length) : [];
  const singleNotice = foundryPreviewItems[0] ?? null;

  return (
    <>
      <OrdisReactionCapsule
        reaction={reactionVisible && !quickAskOpen ? reaction : null}
        en={en}
        reduced={reduced}
        alignRight={isOnRightHalf}
        below={bubbleBelow}
        onDismiss={onDismissReaction}
        onPauseChange={onReactionPauseChange}
        onOpenPrompt={
          isDesktopMode
            ? (prompt, autoSend) => onOpenAssistant('copilot', prompt, autoSend)
            : undefined
        }
      />

      <AnimatePresence>
        {activeAlert && !dragging && !quickAskOpen && (
          <m.div
            key={`alert-${activeAlert.id}`}
            className={
              `ordisBubble ordisAlertBubble is-accent-${activeAlert.accent}` +
              (isOnRightHalf ? ' is-align-right' : ' is-align-left') +
              (bubbleBelow ? ' is-below' : '') +
              (activeAlert.clickable ? ' is-clickable' : '')
            }
            role="status"
            aria-live="polite"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -8 : 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -4 : 4, scale: 0.97 }}
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.18, ease: MOTION_EASE.outExpo }
            }
            onMouseEnter={() => onAlertPauseChange(true)}
            onMouseLeave={() => onAlertPauseChange(false)}
            onClick={() => {
              if (activeAlert.clickable) {
                onOpenAlertTarget(activeAlert);
              }
            }}
          >
            <div className="ordisBubbleHeader">
              <span className="ordisCommsHeaderLeft">
                <img
                  src="/reference/ui/notification.png"
                  alt=""
                  className="ordisUiIcon is-sm ordisAlertIcon"
                  aria-hidden="true"
                />
                <span className="ordisVoiceBars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span className="ordisBubbleTag">{activeAlert.tag}</span>
              </span>
              <button
                type="button"
                className="ordisBubbleClose"
                aria-label={L('关闭通知播报', 'Dismiss alert')}
                onClick={e => {
                  e.stopPropagation();
                  onDismissCurrentAlert();
                }}
              >
                <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
              </button>
            </div>
            {activeAlert.title && <div className="ordisAlertTitle">{activeAlert.title}</div>}
            {activeAlert.body && <p className="ordisBubbleBody">{activeAlert.body}</p>}
            {(activeAlert.clickable || alertQueueLength > 1) && (
              <div className="ordisAlertFooter">
                {activeAlert.clickable && (
                  <span className="ordisBubbleActionHint">
                    {L('点击查看详情 →', 'Click to view →')}
                  </span>
                )}
                {alertQueueLength > 1 && (
                  <span className="ordisAlertQueueControls">
                    <span className="ordisAlertQueueCount">
                      {L(`另有 ${alertQueueLength - 1} 条`, `${alertQueueLength - 1} more`)}
                    </span>
                    <button
                      type="button"
                      className="ordisAlertNextBtn"
                      onClick={e => {
                        e.stopPropagation();
                        onDismissCurrentAlert();
                      }}
                    >
                      {L('下一条', 'Next')}
                    </button>
                  </span>
                )}
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {bubble && !dragging && !hasReaction && !hasActiveAlert && !quickAskOpen && (
          <m.div
            key={bubble.id}
            className={
              'ordisBubble' +
              (isOnRightHalf ? ' is-align-right' : ' is-align-left') +
              (bubbleBelow ? ' is-below' : '') +
              (bubble.kind === 'ready' || bubble.kind === 'relic' ? ' is-ready' : '') +
              (bubble.kind === 'scan' ? ' is-scan' : '') +
              (bubble.kind === 'farm' ? ' is-farm' : '') +
              (bubble.kind === 'lore' ? ' is-lore' : '') +
              (bubble.kind === 'foundry' ? ' is-foundry' : '') +
              (bubble.kind === 'glitch' || bubble.heavyGlitch ? ' is-glitch' : '') +
              (bubble.clickableTodo || bubble.actionKind || bubble.suggestedPrompt
                ? ' is-clickable'
                : '')
            }
            role="status"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -6 : 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -4 : 4, scale: 0.98 }}
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.18, ease: MOTION_EASE.outExpo }
            }
            onMouseEnter={() => onBubblePauseChange(true)}
            onMouseLeave={() => onBubblePauseChange(false)}
            onClick={() => {
              if (bubble.suggestedPrompt) {
                onOpenQuickAsk(bubble);
              } else if (bubble.actionKind === 'routine') {
                onDismissBubble();
                onOpenAssistant('routine');
              } else if (bubble.actionKind === 'foundry') {
                onDismissBubble();
                if (isDesktopMode) {
                  void invoke('ordis_open_notice_target', { kind: 'foundry' }).catch(() => {});
                } else {
                  window.dispatchEvent(
                    new CustomEvent('tennoledger-world-notice-open', { detail: { kind: 'foundry' } }),
                  );
                }
              } else if (bubble.clickableTodo || bubble.actionKind === 'todo') {
                onDismissBubble();
                onOpenAssistant('todo');
              }
            }}
          >
            <div className="ordisBubbleHeader">
              <span className="ordisCommsHeaderLeft">
                <span className="ordisVoiceBars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span className="ordisBubbleTag">
                  {bubble.kind === 'relic'
                    ? `${petTag} · ${L('开核桃推荐', 'RELIC PICK')}`
                    : bubble.kind === 'foundry'
                      ? `${petTag} · ${L('铸造厂完工', 'FOUNDRY READY')}`
                      : bubble.kind === 'goal'
                        ? `${petTag} · ${L('目标触发', 'GOAL ALERT')}`
                        : bubble.kind === 'whisper'
                          ? `${petTag} · ${L('交易私聊参谋', 'TRADE WHISPER')}`
                          : bubble.kind === 'copilot'
                            ? `${petTag} · ${L('实时战术参谋', 'LIVE CO-PILOT')}`
                            : bubble.kind === 'ready'
                              ? `${petTag} · ${L('互动回应', 'COMPANION')}`
                              : petTag}
                </span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="ordisBubbleAskBtn"
                  onClick={e => {
                    e.stopPropagation();
                    onOpenQuickAsk(bubble);
                  }}
                >
                  {L('追问', 'Ask')}
                </button>
                <button
                  type="button"
                  className="ordisBubbleClose"
                  aria-label={L('关闭气泡', 'Dismiss message')}
                  onClick={e => {
                    e.stopPropagation();
                    onDismissBubble();
                  }}
                >
                  <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                </button>
              </span>
            </div>

            {foundryPreviewItems.length === 0 ? (
              <p className="ordisBubbleBody">
                {bubble.quip.text}
                {bubble.quip.glitchText && (
                  <span className="ordisGlitchInline">{bubble.quip.glitchText}</span>
                )}
                {bubble.quip.afterGlitchText}
              </p>
            ) : (
              <div className="ordisFoundryShowcase">
                {foundryPreviewItems.length === 1 && singleNotice ? (
                  <span
                    className="ordisFoundryThumb"
                    style={{ position: 'relative' }}
                    title={L(singleNotice.nameZh || singleNotice.nameEn, singleNotice.nameEn)}
                  >
                    <Artwork
                      item={{
                        id: singleNotice.itemId,
                        category: singleNotice.catalogCategory,
                        image: singleNotice.image,
                        imageUrl: singleNotice.imageUrl,
                      }}
                    />
                    {foundryOverflowCount > 0 && (
                      <span
                        className="ordisFoundryFanOverflow"
                        title={L(
                          `另有 ${foundryOverflowCount} 件已完工`,
                          `+${foundryOverflowCount} more ready`,
                        )}
                      >
                        +{foundryOverflowCount}
                      </span>
                    )}
                  </span>
                ) : (
                  <div
                    className={`ordisFoundryCardFan ${foundryPreviewItems.length >= 3 ? 'is-fan-3' : 'is-fan-2'}`}
                    aria-label={L(
                      `${foundryTotalCount} 件铸造厂完工物品`,
                      `${foundryTotalCount} Foundry items ready`,
                    )}
                  >
                    {foundryPreviewItems.slice(0, 3).map((notice, idx) => {
                      const pose = fanPoses[idx];
                      if (!pose) return null;
                      const isHero = foundryPreviewItems.length >= 3 ? idx === 0 : idx === 1;
                      const cardStyle = {
                        '--fan-tx': `${pose.tx}px`,
                        '--fan-ty': `${pose.ty}px`,
                        '--fan-rot': `${pose.rotDeg}deg`,
                        '--fan-scale': String(pose.scale),
                        '--fan-hover-tx': `${pose.hoverTx}px`,
                        '--fan-hover-ty': `${pose.hoverTy}px`,
                        '--fan-hover-rot': `${pose.hoverRotDeg}deg`,
                        zIndex: pose.zIndex,
                      } as CSSProperties;
                      return (
                        <span
                          key={notice.id || `${notice.itemId}-${idx}`}
                          className={`ordisFoundryFanCard${isHero ? ' is-hero' : ''}`}
                          style={cardStyle}
                          title={L(notice.nameZh || notice.nameEn, notice.nameEn)}
                        >
                          <Artwork
                            item={{
                              id: notice.itemId,
                              category: notice.catalogCategory,
                              image: notice.image,
                              imageUrl: notice.imageUrl,
                            }}
                          />
                        </span>
                      );
                    })}
                    {foundryOverflowCount > 0 && (
                      <span
                        className="ordisFoundryFanOverflow"
                        title={L(
                          `另有 ${foundryOverflowCount} 件已完工`,
                          `+${foundryOverflowCount} more ready`,
                        )}
                      >
                        +{foundryOverflowCount}
                      </span>
                    )}
                  </div>
                )}
                <p className="ordisBubbleBody">
                  {bubble.quip.text}
                  {bubble.quip.glitchText && (
                    <span className="ordisGlitchInline">{bubble.quip.glitchText}</span>
                  )}
                  {bubble.quip.afterGlitchText}
                </p>
              </div>
            )}

            {bubble.copyText && (
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="ordisAiActionBtn is-cyan"
                  onClick={e => {
                    e.stopPropagation();
                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(bubble.copyText!).catch(() => {});
                    }
                    onBubbleCopied();
                  }}
                >
                  <img
                    src={bubbleCopied ? '/reference/ui/tick.png' : '/reference/ui/copy.png'}
                    alt=""
                    className="ordisUiIcon is-xs"
                    aria-hidden="true"
                  />
                  <span>
                    {bubbleCopied
                      ? L('已复制回复', 'Reply copied')
                      : bubble.copyLabel ?? L('复制回复', 'Copy reply')}
                  </span>
                </button>
              </div>
            )}

            {(bubble.actionLabel || bubble.clickableTodo) && (
              <div className="ordisBubbleActionHint">
                {bubble.actionLabel ?? L('点击查看目标清单 →', 'Click to open Todo →')}
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}
