import type {ReactNode} from 'react';
import {
  projectStopsForFocusedGoal,
  type WorkflowNeedNode,
  type WorkflowResult,
  type WorkflowStopNode,
} from './farmWorkflowModel';
import {
  missionIconPath,
  normalizeStarChartPlanetKey,
  STAR_CHART_PLANET_BY_KEY,
} from './starChartModel';

type Props = {
  en: boolean;
  workflow: WorkflowResult;
  needByItemId: ReadonlyMap<string, WorkflowNeedNode>;
  focusedGoalId: string | null;
  pushingTodo: boolean;
  displayName: (id: string) => string;
  locationName: (raw: string) => string;
  artFor: (id: string, fallbackGoalId?: string) => ReactNode;
  onFocusGoal: (goalId: string | null) => void;
  onRemoveGoal: (itemId: string) => void;
  onToggleChecked: (itemId: string) => void;
  onToggleStopComplete: (stop: WorkflowStopNode) => void;
  onSetSourceOverride: (itemId: string, stationKey: string) => void;
  onMoveStop: (stationKey: string, delta: -1 | 1, visibleKeys?: readonly string[]) => void;
  onPushStopsToHud: (stops: readonly WorkflowStopNode[]) => void;
  onJumpToPlanet3D: (planetKey: string) => void;
  onShowAllMaterials?: () => void;
};

function compactNumber(n: number): string {
  if (n >= 100000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
}

function prepStopIcon(stationKey: string): string {
  if (stationKey === 'prep:market' || stationKey === 'prep:weapon-bp') return '/reference/ui/market.png';
  if (stationKey === 'prep:dojo') return '/reference/ui/build.png';
  if (stationKey === 'prep:vendor') return '/reference/ui/standing.svg';
  if (stationKey === 'prep:quest') return '/reference/ui/book.png';
  if (stationKey === 'prep:arbitration') return '/reference/ui/SteelEssence.webp';
  return '/reference/ui/miscGame.png';
}
function formatChance(chance: number | null | undefined): string {
  if (chance === null || chance === undefined) return '';
  if (chance < 0.01) return '<0.01%';
  return `${chance % 1 === 0 ? chance.toFixed(0) : chance.toFixed(1)}%`;
}

export default function FarmWorkflowView({
  en,
  workflow,
  needByItemId,
  focusedGoalId,
  pushingTodo,
  displayName,
  locationName,
  artFor,
  onFocusGoal,
  onRemoveGoal,
  onToggleChecked,
  onToggleStopComplete,
  onSetSourceOverride,
  onMoveStop,
  onPushStopsToHud,
  onJumpToPlanet3D,
  onShowAllMaterials,
}: Props) {
  const L = (zh: string, english: string) => (en ? english : zh);

  const visibleNeeds = focusedGoalId
    ? workflow.needs.filter(n => n.usedByGoalIds.includes(focusedGoalId))
    : workflow.needs;

  const visibleStops = projectStopsForFocusedGoal(workflow.stops, needByItemId, focusedGoalId);

  const farmStops = visibleStops.filter(s => s.kind !== 'prep');
  const farmStopKeys = farmStops.map(s => s.stationKey);
  const prepStops = visibleStops.filter(s => s.kind === 'prep');
  const hasHiddenCommonMats = (focusedGoalId
    ? workflow.goals.filter(g => g.itemId === focusedGoalId)
    : workflow.goals
  ).some(g => g.hiddenMissingCount > 0);

  if (workflow.goals.length === 0) {
    return (
      <div className="wfEmptyCanvas">
        <img src="/reference/ui/warframe.png" alt="" />
        <strong>{L('尚未选择刷取目标', 'No farming targets selected')}</strong>
        <span>{L('在左侧目标池勾选战甲、武器或 MOD，或使用顶部快捷预设', 'Pick frames, weapons, or MODs from the left rail or use a quick preset')}</span>
      </div>
    );
  }

  return (
    <div className="wfPipelineGrid">
      {/* STAGE 1: SELECTED GOALS */}
      <div className="wfColumn is-goals">
        <div className="wfColHead">
          <span className="wfColStep">01</span>
          <strong>{L('目标装备', 'Targets')}</strong>
          <em>{workflow.goals.length}</em>
          {focusedGoalId && (
            <button type="button" className="wfColClearBtn" onClick={() => onFocusGoal(null)}>
              {L('显示全部', 'Show all')}
            </button>
          )}
        </div>
        <div className="wfColList">
          {workflow.goals.map(goal => {
            const focused = focusedGoalId === goal.itemId;
            const ratio = goal.totalParts > 0 ? Math.min(1, goal.readyParts / goal.totalParts) : 0;
            return (
              <div
                key={goal.id}
                role="button"
                tabIndex={0}
                className={'wfGoalCard' + (focused ? ' is-focused' : '') + (goal.done ? ' is-done' : '')}
                onClick={() => onFocusGoal(focused ? null : goal.itemId)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onFocusGoal(focused ? null : goal.itemId);
                  }
                }}
              >
                <span className="wfGoalArt">{artFor(goal.itemId)}</span>
                <div className="wfGoalBody">
                  <div className="wfGoalTitleRow">
                    <strong title={displayName(goal.itemId)}>{displayName(goal.itemId)}</strong>
                    <button
                      type="button"
                      className="wfRemoveIcon"
                      aria-label={L('移除目标', 'Remove target')}
                      onClick={e => {
                        e.stopPropagation();
                        onRemoveGoal(goal.itemId);
                      }}
                    >
                      <img src="/reference/ui/close.png" alt="" />
                    </button>
                  </div>
                  <div className="wfGoalMeta">
                    <span>
                      {goal.waiting
                        ? L('锻造中', 'Crafting')
                        : goal.done
                          ? L('材料已齐备', 'Ready to craft')
                          : goal.missingNeedIds.length === 0 && goal.hiddenMissingCount > 0
                            ? L(`仅缺常见资源 (${goal.hiddenMissingCount})`, `Common mats only (${goal.hiddenMissingCount})`)
                            : `${L('尚缺', 'Missing')} ${goal.missingNeedIds.length}`}
                    </span>
                    <em>
                      {goal.readyParts}/{goal.totalParts}
                    </em>
                  </div>
                  <div className="wfGoalProg">
                    <i style={{ transform: `scaleX(${ratio})` }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* STAGE 2: DEDUPLICATED MISSING BLUEPRINTS & MATERIALS */}
      <div className="wfColumn is-needs">
        <div className="wfColHead">
          <span className="wfColStep">02</span>
          <strong>{L('缺口清单', 'Shortfalls')}</strong>
          <em>
            {visibleNeeds.filter(n => !n.checked).length}/{visibleNeeds.length}
          </em>
        </div>
        <div className="wfColList">
          {visibleNeeds.length === 0 ? (
            <div className="fwSideEmpty">
              <span>{L('当前筛选下无缺失项', 'No missing items under current filter')}</span>
              {hasHiddenCommonMats && onShowAllMaterials && (
                <button type="button" className="wfColClearBtn" onClick={onShowAllMaterials}>
                  {L('显示全部材料', 'Show all materials')}
                </button>
              )}
            </div>
          ) : (
            visibleNeeds.map(need => {
              const fallbackGoal = need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
              const srcStation =
                need.assignedSource.stationKind === 'prep'
                  ? en
                    ? need.assignedSource.nodeRaw
                    : need.assignedSource.nodeRawZh ?? need.assignedSource.stationNameZh
                  : en
                    ? need.assignedSource.stationNameEn
                    : need.assignedSource.stationNameZh;
              return (
                <div
                  key={need.id}
                  className={'wfNeedCard' + (need.checked ? ' is-checked' : '')}
                >
                  <div className="wfNeedTop">
                    <button
                      type="button"
                      className="fwRowCheckBtn"
                      onClick={() => onToggleChecked(need.itemId)}
                    >
                      <span className={'fwCheckBox' + (need.checked ? ' is-checked' : '')} />
                    </button>
                    <span className="fwDropThumb">{artFor(need.itemId, fallbackGoal)}</span>
                    <div className="wfNeedMeta">
                      <strong title={displayName(need.itemId)}>{displayName(need.itemId)}</strong>
                      <small>
                        {compactNumber(need.owned)}/{compactNumber(need.needed)} · {srcStation}
                        {need.assignedSource.rotation ? ` (${need.assignedSource.rotation})` : ''}
                        {formatChance(need.assignedSource.chance) ? ` ${formatChance(need.assignedSource.chance)}` : ''}
                      </small>
                    </div>
                    <span className="fwShortageVal">−{compactNumber(need.missing)}</span>
                  </div>

                  {need.alternatives.length > 1 && (
                    <div className="wfAltRow">
                      {need.alternatives.slice(0, 5).map(alt => {
                        const picked = alt.stationKey === need.assignedSource.stationKey;
                        return (
                          <button
                            key={alt.stationKey}
                            type="button"
                            className={'fwAltChip' + (picked ? ' is-selected' : '')}
                            onClick={() => onSetSourceOverride(need.itemId, alt.stationKey)}
                          >
                            {en ? alt.stationNameEn : alt.stationNameZh}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* STAGE 3: OPTIMIZED FARMING STOPS (PREP + STAR CHART PLANETS + SPECIAL) */}
      <div className="wfColumn is-stops">
        <div className="wfColHead">
          <span className="wfColStep">03</span>
          <strong>{L('刷取路线站点', 'Farming Stops')}</strong>
          <em>{visibleStops.length}</em>
        </div>
        <div className="wfColList">
          {/* Non-Drop Acquisition Stops (Market Credit BPs / Dojo Labs / Vendors / Quests) */}
          {prepStops.map(stop => (
            <div key={stop.id} className={'wfStopCard is-prep' + (stop.allChecked ? ' is-done' : '')}>
              <div className="wfStopHead">
                <img src={prepStopIcon(stop.stationKey)} alt="" className="wfStopIcon" />
                <div className="wfStopTitle">
                  <strong>{en ? stop.nameEn : stop.nameZh}</strong>
                  <small>
                    {stop.checkedCount}/{stop.itemIds.length} ·{' '}
                    {stop.goalIds.slice(0, 3).map(displayName).join(' / ')}
                  </small>
                </div>
                <button
                  type="button"
                  className="wfStopAction"
                  aria-pressed={stop.allChecked}
                  onClick={() => onToggleStopComplete(stop)}
                >
                  <img src="/reference/ui/tick.png" alt="" />
                  <span>{stop.allChecked ? L('已完成', 'Done') : L('完成', 'Mark done')}</span>
                </button>
              </div>
              <div className="wfStopMissions">
                {stop.missions.map(m => {
                  const subLabel = en ? m.nodeRaw : m.nodeRawZh ?? m.nodeRaw;
                  const showSubHead =
                    stop.missions.length > 1 ||
                    (subLabel && subLabel !== (en ? stop.nameEn : stop.nameZh));
                  return (
                    <div key={m.key} className="wfMissionBlock">
                      {showSubHead && (
                        <div className="wfMissionLine">
                          <span className="wfMissionName" title={subLabel}>
                            {subLabel}
                          </span>
                        </div>
                      )}
                      <div className="wfStopItems">
                        {m.itemIds.map(id => {
                          const need = needByItemId.get(id);
                          if (!need) return null;
                          const fallbackGoal =
                            need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
                          return (
                            <div key={id} className={'wfStopItemRow' + (need.checked ? ' is-checked' : '')}>
                              <button
                                type="button"
                                className="fwRowCheckBtn"
                                onClick={() => onToggleChecked(id)}
                              >
                                <span className={'fwCheckBox' + (need.checked ? ' is-checked' : '')} />
                              </button>
                              <span className="wfMiniThumb">{artFor(id, fallbackGoal)}</span>
                              <span className="wfStopItemName" title={displayName(id)}>
                                {displayName(id)}
                              </span>
                              <span className="wfStopItemMiss">−{compactNumber(need.missing)}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Planet & Special Farming Stops */}
          {farmStops.map((stop, idx) => {
            const normPlanetKey = normalizeStarChartPlanetKey(stop.planetKey);
            const has3DPlanet = Boolean(normPlanetKey && STAR_CHART_PLANET_BY_KEY.has(normPlanetKey));
            return (
              <div key={stop.id} className={'wfStopCard' + (stop.allChecked ? ' is-done' : '')}>
                <div className="wfStopHead">
                  <span className="wfStopOrder">{String(idx + 1).padStart(2, '0')}</span>
                  <div className="wfStopTitle">
                    <strong>{en ? stop.nameEn : stop.nameZh}</strong>
                    <small>
                      {stop.checkedCount}/{stop.itemIds.length} ·{' '}
                      {stop.goalIds.slice(0, 3).map(displayName).join(' / ')}
                    </small>
                  </div>
                  <div className="wfStopOps">
                    {farmStops.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="wfIconMini"
                          disabled={idx === 0}
                          title={L('上移站点', 'Move up')}
                          onClick={() => onMoveStop(stop.stationKey, -1, farmStopKeys)}
                        >
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m18 15-6-6-6 6" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="wfIconMini"
                          disabled={idx === farmStops.length - 1}
                          title={L('下移站点', 'Move down')}
                          onClick={() => onMoveStop(stop.stationKey, 1, farmStopKeys)}
                        >
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m6 9 6 6 6-6" />
                          </svg>
                        </button>
                      </>
                    )}
                    {has3DPlanet && normPlanetKey && (
                      <button
                        type="button"
                        className="wfStopAction"
                        title={L('在 3D 星图中定位该星球', 'Locate planet in 3D Star Chart')}
                        onClick={() => onJumpToPlanet3D(normPlanetKey)}
                      >
                        <img src="/reference/ui/fissure.webp" alt="" />
                        <span>{L('星图', 'Map')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="wfStopAction"
                      aria-pressed={stop.allChecked}
                      onClick={() => onToggleStopComplete(stop)}
                    >
                      <img src="/reference/ui/tick.png" alt="" />
                      <span>{stop.allChecked ? L('已完成', 'Done') : L('完成', 'Mark done')}</span>
                    </button>
                    <button
                      type="button"
                      className="wfStopAction"
                      disabled={pushingTodo || stop.allChecked}
                      onClick={() => onPushStopsToHud([stop])}
                    >
                      <img src="/reference/ui/notification.png" alt="" />
                      <span>{L('HUD', 'HUD')}</span>
                    </button>
                  </div>
                </div>

                <div className="wfStopMissions">
                  {stop.missions.map(m => {
                    const mIcon = m.isPlanetPool
                      ? '/reference/ui/sugar-cubes.png'
                      : missionIconPath(m.relicName ? 'relic' : 'mission', m.nodeRaw);
                    const mLabel = m.isPlanetPool
                      ? L('星球常规资源掉落', 'Planet resource pool')
                      : locationName(m.nodeRaw);
                    return (
                      <div key={m.key} className="wfMissionBlock">
                        <div className="wfMissionLine">
                          {mIcon && <img src={mIcon} alt="" className="wfMissionMiniIcon" />}
                          <span className="wfMissionName" title={mLabel}>
                            {mLabel}
                          </span>
                          {(m.rotation || m.bestChance !== null) && (
                            <em>
                              {[
                                m.rotation ? `${L('轮次', 'Rot')} ${m.rotation}` : '',
                                formatChance(m.bestChance),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </em>
                          )}
                        </div>
                        <div className="wfStopItems">
                          {m.itemIds.map(id => {
                            const need = needByItemId.get(id);
                            if (!need) return null;
                            const fallbackGoal =
                              need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
                            return (
                              <div key={id} className={'wfStopItemRow' + (need.checked ? ' is-checked' : '')}>
                                <button
                                  type="button"
                                  className="fwRowCheckBtn"
                                  onClick={() => onToggleChecked(id)}
                                >
                                  <span className={'fwCheckBox' + (need.checked ? ' is-checked' : '')} />
                                </button>
                                <span className="wfMiniThumb">{artFor(id, fallbackGoal)}</span>
                                <span className="wfStopItemName" title={displayName(id)}>
                                  {displayName(id)}
                                </span>
                                <span className="wfStopItemMiss">−{compactNumber(need.missing)}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
