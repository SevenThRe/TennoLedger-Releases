import { m } from 'motion/react';
import { MOTION_DURATIONS, MOTION_EASE } from '../motionModel';
import {
  isTodoWindowUrgent,
  resolveTodoTriggerIcon,
  resolveTodoWindowProgressRatio,
  splitTodoTitle,
  stripDuplicateTriggerPrefix,
  type PeekTodoSelection,
} from '../todoHudDisplayModel';
import type { EvaluatedTodo } from '../todoModel';

type Props = {
  en: boolean;
  reduced: boolean;
  isOnRightHalf: boolean;
  openBelow: boolean;
  nowMs: number;
  selection: PeekTodoSelection;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onQuickAction: (entry: EvaluatedTodo) => void;
  onOpenHud: () => void;
};

export function OrdisTodoPeekCard({
  en,
  reduced,
  isOnRightHalf,
  openBelow,
  nowMs,
  selection,
  onMouseEnter,
  onMouseLeave,
  onQuickAction,
  onOpenHud,
}: Props) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { items, liveTriggered, totalActiveCount } = selection;
  const hiddenCount = Math.max(0, totalActiveCount - items.length);
  const isLiveMode = liveTriggered.length > 0;

  return (
    <m.section
      key="ordis-todo-peek"
      className={
        'ordisTodoPeekCard ' +
        (isOnRightHalf ? 'is-left' : 'is-right') +
        (openBelow ? ' is-below' : ' is-above')
      }
      aria-label={L('触发目标速览', 'Live goals peek')}
      initial={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, x: isOnRightHalf ? 8 : -8, scale: 0.96 }
      }
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, x: isOnRightHalf ? 6 : -6, scale: 0.97 }
      }
      transition={
        reduced
          ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
          : { duration: 0.16, ease: MOTION_EASE.outExpo }
      }
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onPointerDown={e => e.stopPropagation()}
    >
      <header className="ordisPeekHeader">
        <div className="ordisPeekTitleWrap">
          <i
            className={'ordisPeekDot ' + (isLiveMode ? 'is-live' : 'is-ready')}
            aria-hidden="true"
          />
          <span className="ordisPeekHeading">
            {isLiveMode ? L('触发中', 'Live') : L('可进行', 'Ready')}
          </span>
          <span className="ordisPeekCount cmdTabular">{totalActiveCount}</span>
        </div>
        <button
          type="button"
          className="ordisPeekHeadBtn"
          aria-label={L('展开目标 HUD', 'Open Todo HUD')}
          title={L('展开目标 HUD', 'Open Todo HUD')}
          onClick={e => {
            e.stopPropagation();
            onOpenHud();
          }}
        >
          <img
            src="/reference/ui/expand.png"
            alt=""
            className="ordisUiIcon is-xs"
            aria-hidden="true"
          />
        </button>
      </header>

      <div className="ordisPeekList">
        {items.map(entry => {
          const { todo, eval: ev } = entry;
          const icon = resolveTodoTriggerIcon(todo.trigger, todo.title);
          const { primary, subtitle } = splitTodoTitle(todo.title);
          const urgent = ev.isTriggeredWindow && isTodoWindowUrgent(ev.expiresAt, nowMs);
          const timeLeft = en ? ev.countdownEn : ev.countdownZh;
          const rawBadge = en ? ev.badgeEn : ev.badgeZh;
          const dedupBadge = stripDuplicateTriggerPrefix(rawBadge, primary);
          const subLabel =
            subtitle ?? (dedupBadge && dedupBadge !== primary ? dedupBadge : null);
          const progressRatio = resolveTodoWindowProgressRatio(entry, undefined, nowMs);
          const isCounter = todo.target > 1;

          return (
            <div
              key={todo.id}
              className={'ordisPeekRow' + (urgent ? ' is-urgent' : ev.isTriggeredWindow ? ' is-live' : '')}
            >
              <span className="ordisPeekIconWrap" aria-hidden="true">
                <img src={icon.primary} alt="" className="ordisPeekGameIcon" />
                {icon.subBadge && (
                  <img src={icon.subBadge} alt="" className="ordisPeekSubBadge" />
                )}
              </span>

              <div className="ordisPeekRowMain">
                <span className="ordisPeekRowTitle">{primary}</span>
                {(subLabel || timeLeft || isCounter) && (
                  <div className="ordisPeekRowMeta">
                    {subLabel && <span className="ordisPeekRowSub">{subLabel}</span>}
                    {isCounter && (
                      <span className="ordisPeekRowTime cmdTabular">
                        {todo.current}/{todo.target}
                      </span>
                    )}
                    {timeLeft && (
                      <span className={'ordisPeekRowTime cmdTabular' + (urgent ? ' is-urgent' : '')}>
                        {timeLeft}
                      </span>
                    )}
                  </div>
                )}
                {progressRatio !== null && (
                  <div className="ordisPeekProgressTrack" aria-hidden="true">
                    <div
                      className="ordisPeekProgressFill"
                      style={{ transform: `scaleX(${progressRatio})` }}
                    />
                  </div>
                )}
              </div>

              <button
                type="button"
                className="ordisPeekHitBtn"
                aria-label={
                  isCounter
                    ? L(`${primary} 进度加一`, `Increment ${primary}`)
                    : L(`完成 ${primary}`, `Complete ${primary}`)
                }
                title={isCounter ? L('进度 +1', '+1') : L('标记完成', 'Complete')}
                onClick={e => {
                  e.stopPropagation();
                  onQuickAction(entry);
                }}
              >
                {isCounter ? (
                  '+1'
                ) : (
                  <img
                    src="/reference/ui/tick.png"
                    alt=""
                    className="ordisUiIcon is-xs"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {hiddenCount > 0 && (
        <button
          type="button"
          className="ordisPeekFooterBtn"
          onClick={e => {
            e.stopPropagation();
            onOpenHud();
          }}
        >
          <span className="cmdTabular">
            {L(`还有 ${hiddenCount} 项 · 打开目标浮窗`, `+${hiddenCount} more · Open HUD`)}
          </span>
        </button>
      )}
    </m.section>
  );
}
