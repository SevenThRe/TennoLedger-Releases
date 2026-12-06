import { m } from 'motion/react';
import type {
  CSSProperties,
  DragEvent as ReactDragEvent,
  MutableRefObject,
  RefObject,
} from 'react';
import {
  ORDIS_CHAT_COMPACT_H,
  ORDIS_CHAT_COMPACT_W,
  ORDIS_CHAT_EXPANDED_H,
  ORDIS_CHAT_EXPANDED_W,
  type OrdisFloatWindowFrame,
} from '../ordisFloatModel';
import { MOTION_DURATIONS, MOTION_EASE } from '../motionModel';
import type { OrdisPosition } from '../ordisModel';
import type { OrdisWorldAlertItem } from '../ordisIdleChatterModel';
import type { DesktopEnvironmentPrefs } from '../desktopEnvironmentModel';
import type { OrdisVoicePrefs } from '../ordisVoiceModel';
import type { AssistantImageAttachment } from '../assistantClient';
import {
  filterStreamingVisibleCards,
  isLikelyTextOnlyModel,
  type AssistantResultCard,
} from '../assistantConfigModel';
import type { AssistantMarketTradeTarget, AssistantNavigateTarget } from '../assistantModel';
import type { AssistantSessionSummary } from '../assistant/sessionRuntime';
import ResultCardRenderer from '../assistant/ui/ResultCardRenderer';
import { ReasoningAccordion, ToolSummaryPill } from '../assistant/ui/TraceInspector';
import MarkdownMessage from '../MarkdownMessage';
import { TOP_OFFSET } from './useOrdisFloatSync';
import type {
  AiDisabledBannerInfo,
  DesktopChatMessage,
  ReplyingToBubbleState,
} from './useOrdisQuickChat';
import './ordisCompanionIcons.css';

export type OrdisQuickAskPanelProps = {
  en: boolean;
  reduced: boolean;
  accountScope: string;
  isOnRightHalf: boolean;
  isDragOverImage: boolean;
  renderedDesktopFrame: OrdisFloatWindowFrame | null;
  activePos: OrdisPosition;
  petSize: number;
  viewport: { width: number; height: number };
  quickAskRef: RefObject<HTMLDivElement | null>;
  chatThreadRef: RefObject<HTMLDivElement | null>;
  quickAskFileInputRef: RefObject<HTMLInputElement | null>;
  quickAskInputRef: MutableRefObject<HTMLTextAreaElement | null>;
  activeSessionId: string | null;
  chatMessages: readonly DesktopChatMessage[];
  hasChatHistory: boolean;
  chatBusy: boolean;
  chatStreaming: boolean;
  quickSessionsOpen: boolean;
  quickRecentSessions: readonly AssistantSessionSummary[];
  activeAlert: OrdisWorldAlertItem | null;
  aiDisabledNoKey: boolean;
  aiDisabledBanner: AiDisabledBannerInfo | null;
  activeAiModel: string;
  quickAskDiscardConfirm: boolean;
  voiceErrorText: string;
  quickAskNotice: string;
  setQuickAskNotice: (notice: string) => void;
  quickQueuedFollowUp: string;
  replyingToBubble: ReplyingToBubbleState | null;
  onDismissReplyContext: () => void;
  pendingImages: readonly AssistantImageAttachment[];
  onCropImage: (img: AssistantImageAttachment) => void;
  onRemoveImage: (imgId: string) => void;
  quickAskText: string;
  onChangeQuickAskText: (text: string) => void;
  capturingQuickScreen: boolean;
  envPrefs: DesktopEnvironmentPrefs;
  voicePrefs: OrdisVoicePrefs;
  voiceCaptureState: 'idle' | 'listening' | 'transcribing';
  voiceSpeaking: boolean;
  speakingMsgId: string | null;
  onImageDragEnter: (e: ReactDragEvent<HTMLElement>) => void;
  onImageDragOver: (e: ReactDragEvent<HTMLElement>) => void;
  onImageDragLeave: (e: ReactDragEvent<HTMLElement>) => void;
  onImageDrop: (e: ReactDragEvent<HTMLElement>) => void;
  onClearDesktopChat: () => void;
  onToggleQuickSessions: () => void;
  onSelectQuickSession: (sessionId: string) => void;
  onExpandFullOrdis: () => void;
  onRequestCloseQuickAsk: () => void;
  onCloseQuickAsk: () => void;
  onOpenAlertTarget: (alert: OrdisWorldAlertItem) => void;
  onDismissCurrentAlert: () => void;
  onRetryDesktopMsg: (msg: DesktopChatMessage) => void;
  onOpenAiSettings: () => void;
  onRunInlineQuickAsk: (prompt: string) => void;
  onQuickFeedback: (msgId: string, kind: 'up' | 'down') => void;
  onToggleSpeakDesktopMsg: (msgId: string, content: string) => void;
  onCopyDesktopMsg: (msgId: string, content: string) => void;
  onRegenerateQuickMsg: (msg: DesktopChatMessage) => void;
  onKeepEditingQuickAsk: () => void;
  onConfirmDiscardQuickAsk: () => void;
  onSteerQuickAsk: () => void;
  onClearQueuedFollowUp: () => void;
  onAttachQuickImages: (files: FileList | File[]) => void;
  onCaptureQuickScreen: () => void;
  onToggleQuickVoice: () => void;
  onSubmitQuickAsk: () => void;
  onStopQuickReply: () => void;
  onCardOpenWiki: (url: string) => void;
  onCardOpenExternal: (url: string) => void;
  onCardOpenTrade: (target: AssistantMarketTradeTarget) => void;
  onCardNavigate: (target: AssistantNavigateTarget) => void;
  onCardFocusTodo: () => void;
  onCardOpenHud: () => void;
  onCardAddFavorites: (itemIds: string[]) => Promise<void>;
  onQuickAskFollowUp: (prompt: string) => void;
  onUpdateDesktopCard: (
    messageId: string,
    isStreamingMsg: boolean,
    cardId: string,
    patch: Partial<AssistantResultCard>,
  ) => void;
};

export function OrdisQuickAskPanel(props: OrdisQuickAskPanelProps) {
  const {
    en,
    reduced,
    accountScope,
    isOnRightHalf,
    isDragOverImage,
    renderedDesktopFrame,
    activePos,
    petSize,
    viewport,
    quickAskRef,
    chatThreadRef,
    quickAskFileInputRef,
    quickAskInputRef,
    activeSessionId,
    chatMessages,
    hasChatHistory,
    chatBusy,
    chatStreaming,
    quickSessionsOpen,
    quickRecentSessions,
    activeAlert,
    aiDisabledNoKey,
    aiDisabledBanner,
    activeAiModel,
    quickAskDiscardConfirm,
    voiceErrorText,
    quickAskNotice,
    setQuickAskNotice,
    quickQueuedFollowUp,
    replyingToBubble,
    onDismissReplyContext,
    pendingImages,
    onCropImage,
    onRemoveImage,
    quickAskText,
    onChangeQuickAskText,
    capturingQuickScreen,
    envPrefs,
    voicePrefs,
    voiceCaptureState,
    voiceSpeaking,
    speakingMsgId,
    onImageDragEnter,
    onImageDragOver,
    onImageDragLeave,
    onImageDrop,
    onClearDesktopChat,
    onToggleQuickSessions,
    onSelectQuickSession,
    onExpandFullOrdis,
    onRequestCloseQuickAsk,
    onCloseQuickAsk,
    onOpenAlertTarget,
    onDismissCurrentAlert,
    onRetryDesktopMsg,
    onOpenAiSettings,
    onRunInlineQuickAsk,
    onQuickFeedback,
    onToggleSpeakDesktopMsg,
    onCopyDesktopMsg,
    onRegenerateQuickMsg,
    onKeepEditingQuickAsk,
    onConfirmDiscardQuickAsk,
    onSteerQuickAsk,
    onClearQueuedFollowUp,
    onAttachQuickImages,
    onCaptureQuickScreen,
    onToggleQuickVoice,
    onSubmitQuickAsk,
    onStopQuickReply,
    onCardOpenWiki,
    onCardOpenExternal,
    onCardOpenTrade,
    onCardNavigate,
    onCardFocusTodo,
    onCardOpenHud,
    onCardAddFavorites,
    onQuickAskFollowUp,
    onUpdateDesktopCard,
  } = props;

  const L = (zh: string, english: string) => (en ? english : zh);

  const panelStyle: CSSProperties = renderedDesktopFrame
    ? {
        left: renderedDesktopFrame.quickAskLocalPos.x,
        top: renderedDesktopFrame.quickAskLocalPos.y,
      }
    : (() => {
        const qaW = hasChatHistory ? ORDIS_CHAT_EXPANDED_W : ORDIS_CHAT_COMPACT_W;
        const qaH = hasChatHistory
          ? ORDIS_CHAT_EXPANDED_H
          : quickAskDiscardConfirm || replyingToBubble !== null || aiDisabledNoKey
            ? 212
            : ORDIS_CHAT_COMPACT_H;
        const openDown = activePos.y + petSize - qaH < TOP_OFFSET;
        return {
          left: Math.max(
            12,
            Math.min(
              isOnRightHalf ? activePos.x - qaW - 12 : activePos.x + petSize + 12,
              viewport.width - qaW - 12,
            ),
          ),
          top: Math.max(
            TOP_OFFSET,
            Math.min(
              openDown ? activePos.y : activePos.y + petSize - qaH,
              viewport.height - qaH - 12,
            ),
          ),
        };
      })();

  const lastAsstIdx = [...chatMessages].reverse().findIndex(item => item.role === 'assistant');
  const lastAsstMsgId =
    lastAsstIdx >= 0 ? chatMessages[chatMessages.length - 1 - lastAsstIdx]?.id : null;

  return (
    <m.div
      key="ordis-quick-ask"
      ref={quickAskRef}
      className={
        'ordisQuickAsk' +
        (hasChatHistory ? ' is-conversational' : '') +
        (isOnRightHalf ? ' is-left-of-pet' : ' is-right-of-pet') +
        (isDragOverImage ? ' is-image-drag-over' : '')
      }
      role="dialog"
      aria-label={L('Ordis 桌面对话', 'Chat with Ordis')}
      onDragEnter={onImageDragEnter}
      onDragOver={onImageDragOver}
      onDragLeave={onImageDragLeave}
      onDrop={onImageDrop}
      style={panelStyle}
      initial={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, x: isOnRightHalf ? 8 : -8, scale: 0.97 }
      }
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, x: isOnRightHalf ? 6 : -6, scale: 0.98 }
      }
      transition={
        reduced
          ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
          : { duration: 0.16, ease: MOTION_EASE.outExpo }
      }
    >
      <div className="ordisChatHeader">
        <div className="ordisChatTitleWrap">
          <i className={'ordisChatDot' + (chatBusy ? ' is-busy' : '')} aria-hidden="true" />
          <span className="ordisChatTitle">Ordis</span>
          {chatBusy && (
            <span className="ordisChatLiveHint">
              {chatStreaming ? L('正在回复…', 'Replying…') : L('思考中…', 'Thinking…')}
            </span>
          )}
        </div>
        <div className="ordisQuickAskActions">
          {hasChatHistory && (
            <button
              type="button"
              className="ordisChatHeaderBtn"
              onClick={onClearDesktopChat}
              title={L('开始新对话', 'New desktop chat')}
              aria-label={L('开始新对话', 'New desktop chat')}
            >
              <img src="/reference/ui/plus.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
              <span>{L('新对话', 'New')}</span>
            </button>
          )}
          <button
            type="button"
            className={'ordisChatIconBtn' + (quickSessionsOpen ? ' is-active' : '')}
            onClick={onToggleQuickSessions}
            title={L('切换近期会话', 'Recent conversations')}
            aria-label={L('切换近期会话', 'Recent conversations')}
          >
            <img src="/reference/ui/time.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ordisChatIconBtn"
            onClick={onExpandFullOrdis}
            title={L('在主界面打开完整工作台', 'Open full workspace')}
            aria-label={L('在主界面打开完整工作台', 'Open full workspace')}
          >
            <img src="/reference/ui/expand.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ordisQuickAskCloseBtn"
            aria-label={L('收起对话气泡', 'Minimize chat bubble')}
            title={L('收起对话气泡', 'Minimize')}
            onClick={onRequestCloseQuickAsk}
          >
            <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
          </button>
        </div>
      </div>

      {quickSessionsOpen && (
        <div
          className="ordisQuickSessionDrawer"
          role="listbox"
          aria-label={L('近期会话列表', 'Recent sessions')}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            padding: '6px 8px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            maxHeight: 150,
            overflowY: 'auto',
          }}
        >
          {quickRecentSessions.length === 0 ? (
            <span style={{ fontSize: 11, opacity: 0.65, padding: '2px 4px' }}>
              {L('暂无历史会话记录', 'No saved sessions yet')}
            </span>
          ) : (
            quickRecentSessions.map(item => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={activeSessionId === item.id}
                className="ordisChatInlineBtn"
                style={{
                  justifyContent: 'space-between',
                  textAlign: 'left',
                  width: '100%',
                  padding: '4px 8px',
                }}
                onClick={() => onSelectQuickSession(item.id)}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.title || L('未命名对话', 'Untitled chat')}
                </span>
                <span style={{ opacity: 0.55, fontSize: 10, flexShrink: 0 }}>
                  {item.messageCount}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {activeAlert && (
        <div
          className={`ordisQuickAskAlertStrip is-accent-${activeAlert.accent}`}
          role="status"
          aria-live="polite"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '6px 10px',
            fontSize: 12,
            background: 'rgba(245, 215, 140, 0.12)',
            borderBottom: '1px solid rgba(245, 215, 140, 0.25)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (activeAlert.clickable) onOpenAlertTarget(activeAlert);
            }}
            style={{
              all: 'unset',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flex: 1,
              minWidth: 0,
              cursor: activeAlert.clickable ? 'pointer' : 'default',
            }}
          >
            <img src="/reference/ui/notification.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
            <strong style={{ whiteSpace: 'nowrap' }}>{activeAlert.tag}</strong>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeAlert.title}
            </span>
          </button>
          <button
            type="button"
            className="ordisBubbleClose"
            aria-label={L('关闭通知播报', 'Dismiss alert')}
            onClick={onDismissCurrentAlert}
          >
            <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
          </button>
        </div>
      )}

      {hasChatHistory ? (
        <div ref={chatThreadRef} className="ordisChatThread">
          {chatMessages.map(msg => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="ordisChatUserRow">
                  <div className="ordisChatUserMsg">{msg.content}</div>
                </div>
              );
            }
            const msgBusy = msg.status === 'thinking' || msg.status === 'streaming';
            const visibleCards = msg.cards
              ? msgBusy
                ? filterStreamingVisibleCards(msg.cards)
                : msg.cards
              : [];
            const hasCards = visibleCards.length > 0;
            const isLatestAssistant = msg.id === lastAsstMsgId;
            return (
              <div key={msg.id} className="ordisChatAsstMsg">
                {msg.toolLabel && (
                  <div className="ordisChatToolLine">
                    <span className="ordisChatToolDot" aria-hidden="true" />
                    <span>{msg.toolLabel}</span>
                  </div>
                )}
                {msg.status === 'error' ? (
                  <div className="ordisChatErrorBox" role="alert">
                    {msg.errorTitle && <strong>{msg.errorTitle}</strong>}
                    {msg.errorDetail && <p>{msg.errorDetail}</p>}
                    <div className="ordisChatErrorActions">
                      {(msg.retryPrompt || (msg.retryImages && msg.retryImages.length > 0)) && (
                        <button
                          type="button"
                          className="ordisChatInlineBtn is-primary"
                          onClick={() => onRetryDesktopMsg(msg)}
                        >
                          <img src="/reference/ui/repeat.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                          <span>{L('重试', 'Retry')}</span>
                        </button>
                      )}
                      {msg.errorAction === 'open_settings' && (
                        <button
                          type="button"
                          className="ordisChatInlineBtn"
                          onClick={onOpenAiSettings}
                        >
                          <img src="/reference/ui/settings.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                          <span>{L('前往设置', 'Settings')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : msg.content || hasCards || msg.reasoning || (msg.tools && msg.tools.length > 0) ? (
                  <>
                    {((msg.tools && msg.tools.length > 0) || (!msgBusy && msg.telemetry)) && (
                      <ToolSummaryPill
                        tools={msg.tools}
                        elapsedMs={msg.elapsedMs}
                        telemetry={msg.telemetry}
                        showDeveloperTrace={false}
                        en={en}
                      />
                    )}
                    {msg.reasoning && (
                      <ReasoningAccordion
                        reasoning={msg.reasoning}
                        streaming={msgBusy && !msg.content}
                        en={en}
                      />
                    )}
                    {msg.content && (
                      <div className="ordisChatAsstBody">
                        <MarkdownMessage
                          content={msg.content}
                          onOpenWiki={onCardOpenWiki}
                          onLinkBlocked={url =>
                            setQuickAskNotice(
                              L(`已复制外部链接：${url}`, `Copied external link: ${url}`),
                            )
                          }
                        />
                        {msgBusy && <span className="ordisChatCursor" aria-hidden="true" />}
                      </div>
                    )}
                    {hasCards && (
                      <div className="ordisQuickCardHost">
                        {visibleCards.map(card => (
                          <ResultCardRenderer
                            key={card.id}
                            card={card}
                            en={en}
                            accountScope={accountScope}
                            onCloseDrawer={onCloseQuickAsk}
                            onOpenWiki={onCardOpenWiki}
                            onOpenExternal={onCardOpenExternal}
                            onOpenTrade={onCardOpenTrade}
                            onQuickNavigate={onCardNavigate}
                            onFocusTodo={onCardFocusTodo}
                            onOpenHud={onCardOpenHud}
                            onAddFavorites={onCardAddFavorites}
                            onQuickPrompt={onQuickAskFollowUp}
                            onAskFollowUp={onQuickAskFollowUp}
                            onCardStateChange={(cardId, patch) =>
                              onUpdateDesktopCard(msg.id, msgBusy, cardId, patch)
                            }
                          />
                        ))}
                      </div>
                    )}
                    {isLatestAssistant && !chatBusy && !msgBusy && msg.hitStepLimit && (
                      <div className="cmdStepLimitRow">
                        <button
                          type="button"
                          className="cmdStepLimitBtn"
                          disabled={aiDisabledNoKey}
                          onClick={() =>
                            onRunInlineQuickAsk(
                              L(
                                '请接着上一步继续完成剩余分析并给出最终结论。',
                                'Please continue from the previous step and finish the remaining analysis.',
                              ),
                            )
                          }
                        >
                          <img src="/reference/ui/expand.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                          <span>{L('继续生成', 'Continue')}</span>
                        </button>
                      </div>
                    )}
                    {isLatestAssistant &&
                      !chatBusy &&
                      !msgBusy &&
                      msg.followUps &&
                      msg.followUps.length > 0 && (
                        <div
                          className="ordisQuickFollowUpRow"
                          role="group"
                          aria-label={L('快捷追问', 'Quick follow-ups')}
                        >
                          {msg.followUps.map(chip => (
                            <button
                              key={chip.id}
                              type="button"
                              className="ordisQuickFollowUpChip"
                              onClick={() => onRunInlineQuickAsk(chip.prompt)}
                            >
                              <img src="/reference/ui/star2.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                              <span>{chip.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    {!msgBusy && msg.content && (
                      <div className="ordisChatMsgActions">
                        <button
                          type="button"
                          className="ordisChatCopyBtn"
                          disabled={Boolean(msg.feedback)}
                          aria-pressed={msg.feedback === 'up'}
                          aria-label={L('赞', 'Thumbs up')}
                          title={L('赞（让 Ordis 更有干劲）', 'Helpful')}
                          onClick={() => onQuickFeedback(msg.id, 'up')}
                        >
                          <img src="/reference/ui/star2.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="ordisChatCopyBtn"
                          disabled={Boolean(msg.feedback)}
                          aria-pressed={msg.feedback === 'down'}
                          aria-label={L('踩', 'Thumbs down')}
                          title={L('踩（提醒 Ordis 调整）', 'Not helpful')}
                          onClick={() => onQuickFeedback(msg.id, 'down')}
                        >
                          <img src="/reference/ui/warning.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="ordisChatCopyBtn"
                          title={
                            voiceSpeaking && speakingMsgId === msg.id
                              ? L('停止朗读', 'Stop speaking')
                              : L('朗读回复', 'Speak reply')
                          }
                          onClick={() => onToggleSpeakDesktopMsg(msg.id, msg.content)}
                        >
                          <img
                            src={
                              voiceSpeaking && speakingMsgId === msg.id
                                ? '/reference/ui/close.png'
                                : '/reference/ui/notification.png'
                            }
                            alt=""
                            className="ordisUiIcon is-xs"
                            aria-hidden="true"
                          />
                          <span>
                            {voiceSpeaking && speakingMsgId === msg.id
                              ? L('停止', 'Stop')
                              : L('朗读', 'Speak')}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="ordisChatCopyBtn"
                          onClick={() => onCopyDesktopMsg(msg.id, msg.content)}
                        >
                          <img
                            src={msg.copied ? '/reference/ui/tick.png' : '/reference/ui/copy.png'}
                            alt=""
                            className="ordisUiIcon is-xs"
                            aria-hidden="true"
                          />
                          <span>{msg.copied ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
                        </button>
                        {isLatestAssistant && !chatBusy && (
                          <button
                            type="button"
                            className="ordisChatCopyBtn"
                            aria-label={L('重新生成', 'Regenerate')}
                            title={L('重新生成本条回复', 'Regenerate reply')}
                            onClick={() => onRegenerateQuickMsg(msg)}
                          >
                            <img src="/reference/ui/repeat.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                            <span>{L('重写', 'Redo')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="ordisChatWaiting">
                    <span className="ordisChatDots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>
                      {msg.toolLabel
                        ? L('正在调取本地数据…', 'Querying local data…')
                        : L('正在思考…', 'Thinking…')}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : !aiDisabledNoKey ? (
        <div className="ordisChatEmptyHint">
          {L('指挥官，有什么需要帮忙的？', 'How can I help, Operator?')}
        </div>
      ) : null}

      {aiDisabledBanner && (
        <div className="ordisAiDisabledCard" role="status">
          <strong className="ordisAiDisabledTitle">{aiDisabledBanner.title}</strong>
          <p className="ordisAiDisabledDesc">{aiDisabledBanner.desc}</p>
          <button
            type="button"
            className="ordisAiDisabledPrimaryBtn"
            onClick={onOpenAiSettings}
          >
            <span>{aiDisabledBanner.cta}</span>
            <img src="/reference/ui/settings.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
          </button>
        </div>
      )}

      {quickAskDiscardConfirm && (
        <div
          className="ordisQuickAskConfirm"
          role="alertdialog"
          aria-label={L('放弃输入确认', 'Discard draft confirmation')}
        >
          <span className="ordisQuickAskConfirmText">
            {L('是否放弃本次键入内容？', 'Discard your unsent input?')}
          </span>
          <div className="ordisQuickAskConfirmBtns">
            <button
              type="button"
              className="ordisQuickAskKeepBtn"
              onClick={onKeepEditingQuickAsk}
            >
              {L('继续编辑', 'Keep')}
            </button>
            <button
              type="button"
              className="ordisQuickAskDiscardBtn"
              onClick={onConfirmDiscardQuickAsk}
            >
              {L('放弃', 'Discard')}
            </button>
          </div>
        </div>
      )}

      {(voiceErrorText || quickAskNotice) && (
        <div className="ordisQuickAskVoiceError" role="alert">
          {voiceErrorText || quickAskNotice}
        </div>
      )}

      {pendingImages.length > 0 && isLikelyTextOnlyModel(activeAiModel) && (
        <div className="ordisQuickAskVoiceError" role="status">
          {L(
            `当前模型（${activeAiModel}）可能不支持识图，建议切换多模态模型或直接粘贴配卡文字。`,
            `Model "${activeAiModel}" is likely text-only. Switch to a vision model or paste build text instead.`,
          )}
        </div>
      )}

      {quickQueuedFollowUp && (
        <div
          className="ordisQueuedFollowUpBar"
          role="status"
          aria-live="polite"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '5px 8px',
            margin: '0 8px 4px',
            borderRadius: 8,
            background: 'rgba(120, 190, 255, 0.12)',
            border: '1px solid rgba(120, 190, 255, 0.25)',
            fontSize: 11,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1 }}>
            <img src="/reference/ui/time.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {quickQueuedFollowUp}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="ordisChatInlineBtn is-primary"
              onClick={onSteerQuickAsk}
            >
              <img src="/reference/ui/fissure.webp" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
              <span>{L('立即改问', 'Steer')}</span>
            </button>
            <button
              type="button"
              className="ordisChatInlineBtn"
              onClick={onClearQueuedFollowUp}
            >
              <span>{L('取消', 'Cancel')}</span>
            </button>
          </div>
        </div>
      )}

      <div className="ordisChatComposerBox">
        {replyingToBubble && (
          <div className="ordisReplyContextChip" role="status">
            <span className="ordisReplyContextText">
              {L(
                `刚刚 Ordis 说：「${replyingToBubble.text}」`,
                `Ordis just said: "${replyingToBubble.text}"`,
              )}
            </span>
            <button
              type="button"
              className="ordisReplyContextDismiss"
              aria-label={L('移除引用上下文', 'Dismiss bubble context')}
              onClick={onDismissReplyContext}
            >
              <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
            </button>
          </div>
        )}
        {pendingImages.length > 0 && (
          <div className="ordisQuickImages">
            {pendingImages.map(img => (
              <div key={img.id} className="ordisQuickImgChip">
                <img src={img.dataUrl} alt={img.name} className="ordisQuickImgThumb" />
                <button
                  type="button"
                  className="ordisQuickImgSnip"
                  aria-label={L('框选裁剪截图区域', 'Crop image region')}
                  title={L('框选裁剪关键区域', 'Crop region')}
                  onClick={() => onCropImage(img)}
                >
                  <img src="/reference/ui/filter.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ordisQuickImgRemove"
                  aria-label={L('移除截图', 'Remove image')}
                  onClick={() => onRemoveImage(img.id)}
                >
                  <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        <input
          ref={quickAskFileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="ordisHiddenFileInput"
          onChange={e => {
            if (e.target.files && e.target.files.length > 0) {
              onAttachQuickImages(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <div className="ordisChatComposer">
          <button
            type="button"
            className="ordisQuickAskImgBtn"
            disabled={aiDisabledNoKey || chatBusy || pendingImages.length >= 2}
            aria-label={L('附带配卡截图', 'Attach build screenshot')}
            title={L('上传或 Ctrl+V 粘贴配卡截图', 'Attach or Ctrl+V paste build screenshot')}
            onClick={() => quickAskFileInputRef.current?.click()}
          >
            <img src="/reference/ui/plus.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ordisQuickAskImgBtn"
            disabled={aiDisabledNoKey || chatBusy || capturingQuickScreen || pendingImages.length >= 2}
            aria-label={
              envPrefs.visionConsent === 'active_window'
                ? L('截取当前活动窗口画面', 'Capture active foreground window')
                : L('截取 Warframe 游戏画面', 'Capture Warframe screen')
            }
            title={
              envPrefs.visionConsent === 'active_window'
                ? L('一键截取当前活动窗口画面', 'One-click capture active foreground window')
                : L('一键截取当前 Warframe 窗口画面', 'One-click capture active Warframe window')
            }
            onClick={onCaptureQuickScreen}
          >
            <img
              src={capturingQuickScreen ? '/reference/ui/repeat.png' : '/reference/ui/eye.png'}
              alt=""
              className={`ordisUiIcon is-md${capturingQuickScreen ? ' ordisSpin' : ''}`}
              aria-hidden="true"
            />
          </button>
          <textarea
            ref={quickAskInputRef}
            rows={1}
            className="ordisChatInput"
            disabled={aiDisabledNoKey}
            placeholder={
              aiDisabledBanner
                ? aiDisabledBanner.placeholder
                : voiceCaptureState === 'listening'
                  ? L('正在聆听，请说话…（再次点击麦克风结束）', 'Listening… click mic to finish')
                  : voiceCaptureState === 'transcribing'
                    ? L('正在转写语音…', 'Transcribing voice…')
                    : hasChatHistory
                      ? L('继续回复 Ordis…（支持 Ctrl+V 贴图）', 'Reply to Ordis… (Ctrl+V image)')
                      : L('问 Ordis 配卡、行情、日常规划，或 Ctrl+V 贴图…', 'Ask Ordis or Ctrl+V paste screenshot…')
            }
            value={quickAskText}
            onChange={e => onChangeQuickAskText(e.target.value)}
            onPaste={e => {
              const items = e.clipboardData?.items;
              if (!items) return;
              const imgFiles: File[] = [];
              for (let i = 0; i < items.length; i++) {
                const it = items[i];
                if (it.kind === 'file' && it.type.startsWith('image/')) {
                  const f = it.getAsFile();
                  if (f) imgFiles.push(f);
                }
              }
              if (imgFiles.length > 0) {
                e.preventDefault();
                onAttachQuickImages(imgFiles);
              }
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSubmitQuickAsk();
              }
            }}
          />
          {voicePrefs.sttEnabled && (
            <button
              type="button"
              disabled={aiDisabledNoKey}
              className={
                'ordisQuickAskMicBtn' +
                (voiceCaptureState === 'listening'
                  ? ' is-listening'
                  : voiceCaptureState === 'transcribing'
                    ? ' is-transcribing'
                    : '')
              }
              aria-label={
                voiceCaptureState === 'listening'
                  ? L('停止语音输入', 'Stop voice input')
                  : chatBusy || voiceSpeaking
                    ? L('打断当前回复并语音输入', 'Interrupt and start voice input')
                    : L('语音输入', 'Voice input')
              }
              title={
                voiceCaptureState === 'listening'
                  ? L('点击结束录音并转写', 'Stop recording & transcribe')
                  : chatBusy || voiceSpeaking
                    ? L('立即打断播报/生成并开始说话', 'Interrupt current reply and speak')
                    : L('点击开始语音输入', 'Start voice input')
              }
              onClick={onToggleQuickVoice}
            >
              <img
                src={
                  voiceCaptureState === 'listening'
                    ? '/reference/ui/close.png'
                    : '/reference/ui/notification.png'
                }
                alt=""
                className="ordisUiIcon is-md"
                aria-hidden="true"
              />
            </button>
          )}
          {chatBusy ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {quickAskText.trim().length > 0 && (
                <button
                  type="button"
                  className="ordisChatInlineBtn is-primary"
                  aria-label={L('排队追问', 'Queue follow-up')}
                  title={L('排队追问（当前回复完成后自动发送）', 'Queue follow-up')}
                  onClick={onSubmitQuickAsk}
                >
                  <img src="/reference/ui/time.png" alt="" className="ordisUiIcon is-xs" aria-hidden="true" />
                  <span>{L('排队', 'Queue')}</span>
                </button>
              )}
              <button
                type="button"
                className="ordisQuickAskSendBtn is-stop"
                aria-label={L('停止生成', 'Stop generating')}
                title={L('停止生成', 'Stop generating')}
                onClick={onStopQuickReply}
              >
                <img src="/reference/ui/close.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ordisQuickAskSendBtn"
              disabled={
                aiDisabledNoKey || (!quickAskText.trim() && pendingImages.length === 0)
              }
              aria-label={L('发送给 Ordis', 'Send to Ordis')}
              title={L('发送 (Enter)', 'Send (Enter)')}
              onClick={onSubmitQuickAsk}
            >
              <img src="/reference/ui/expand.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </m.div>
  );
}
