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
  planetIconPath,
  relicEraIconPath,
  STAR_CHART_PLANET_BY_KEY,
  stationIconPath,
} from './starChartModel';

export type WorkflowSourceFilter = 'all' | 'planet' | 'live' | 'prep';

type Props = {
  en: boolean;
  workflow: WorkflowResult;
  needByItemId: ReadonlyMap<string, WorkflowNeedNode>;
  focusedGoalId: string | null;
  sourceFilter?: WorkflowSourceFilter;
  hideChecked?: boolean;
  hideVaulted?: boolean;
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
  onResetFilters?: () => void;
};

function compactNumber(n: number): string {
  if (n >= 100000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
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
  sourceFilter = 'all',
  hideChecked = false,
  hideVaulted = false,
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
  onResetFilters,
}: Props) {
  const L = (zh: string, english: string) => (en ? english : zh);

  const matchesSourceNeed = (need: WorkflowNeedNode) => {
    const src = need.assignedSource;
    if (hideVaulted && src.stationKind === 'vaulted') return false;
    if (hideChecked && need.checked) return false;
    if (sourceFilter === 'planet') return src.stationKind === 'planet';
    if (sourceFilter === 'live') {
      return Boolean(src.liveKind) || src.stationKind === 'resurgence' || src.stationKind === 'relic';
    }
    if (sourceFilter === 'prep') return src.stationKind === 'prep';
    return true;
  };

  const visibleNeeds = workflow.needs.filter(
    n => (!focusedGoalId || n.usedByGoalIds.includes(focusedGoalId)) && matchesSourceNeed(n),
  );

  const visibleNeedIdSet = new Set(visibleNeeds.map(n => n.itemId));

  const visibleStops = projectStopsForFocusedGoal(workflow.stops, needByItemId, focusedGoalId)
    .filter(s => !hideVaulted || s.kind !== 'vaulted')
    .filter(s => !hideChecked || !s.allChecked)
    .filter(s => {
      if (sourceFilter === 'planet') return s.kind === 'planet';
      if (sourceFilter === 'live') {
        return (
          s.kind === 'resurgence' ||
          s.kind === 'relic' ||
          s.missions.some(m => Boolean(m.liveKind))
        );
      }
      if (sourceFilter === 'prep') return s.kind === 'prep';
      return true;
    })
    .filter(s => s.itemIds.some(id => visibleNeedIdSet.has(id)));

  const hasExtraFilters = sourceFilter !== 'all' || hideChecked || hideVaulted;

  const farmStops = visibleStops.filter(s => s.kind !== 'prep' && s.kind !== 'vaulted');
  const farmStopKeys = farmStops.map(s => s.stationKey);
  const prepStops = visibleStops.filter(s => s.kind === 'prep');
  const vaultedStops = visibleStops.filter(s => s.kind === 'vaulted');
  const hasHiddenCommonMats = (focusedGoalId
    ? workflow.goals.filter(g => g.itemId === focusedGoalId)
    : workflow.goals
  ).some(g => g.hiddenMissingCount > 0);

  if (workflow.goals.length === 0) {
    return (
      <div className="wfEmptyCanvas">
        <img src="/reference/ui/warframe.png" alt="" />
        <strong>{L('尚未选择刷取目标', 'No farming targets selected')}</strong>
        <span>{L('在左侧目标池勾选战甲、武器或 MOD 开始规划', 'Pick frames, weapons, or MODs from the target pool to start')}</span>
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
              {L('全部', 'All')}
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
              <span>{L('当前筛选下无匹配项', 'No items match current filters')}</span>
              {hasHiddenCommonMats && onShowAllMaterials && (
                <button type="button" className="wfColClearBtn" onClick={onShowAllMaterials}>
                  {L('显示全部材料', 'Show all materials')}
                </button>
              )}
              {hasExtraFilters && onResetFilters && (
                <button type="button" className="wfResetInlineBtn" onClick={onResetFilters}>
                  {L('重置筛选', 'Reset filters')}
                </button>
              )}
            </div>
          ) : (
            visibleNeeds.map(need => {
              const fallbackGoal = need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
              const src = need.assignedSource;
              const isFissureSrc = src.stationKind === 'relic' || src.liveKind === 'fissure';
              const pIcon = planetIconPath(src.planetKey);
              const srcIcon = isFissureSrc
                ? '/starchart/nodes/fissure.png'
                : pIcon ?? stationIconPath(src.stationKey, src.liveKind);
              const srcLabel = isFissureSrc
                ? src.liveMeta?.nodeRaw
                  ? locationName(src.liveMeta.nodeRaw)
                  : en
                    ? 'Void Fissure'
                    : '虚空裂缝'
                : src.planetKey
                  ? src.isPlanetPool
                    ? en
                      ? src.stationNameEn
                      : src.stationNameZh
                    : en
                      ? locationName(src.nodeRaw)
                      : src.nodeRawZh ?? locationName(src.nodeRaw)
                  : src.stationKind === 'prep'
                    ? en
                      ? src.nodeRaw
                      : src.nodeRawZh ?? src.stationNameZh
                    : en
                      ? src.stationNameEn
                      : src.stationNameZh;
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
                      <small className="wfNeedSourceLine">
                        <span className="wfNeedRatio">
                          {compactNumber(need.owned)}/{compactNumber(need.needed)}
                        </span>
                        <span
                          className={'wfSourceChip' + (isFissureSrc ? ' is-fissure' : '')}
                          title={srcLabel}
                        >
                          <img src={srcIcon} alt="" />
                          <span>{srcLabel}</span>
                          {src.rotation ? <em>{src.rotation}</em> : null}
                          {formatChance(src.chance) ? <em>{formatChance(src.chance)}</em> : null}
                        </span>
                        {src.ayaPrice ? (
                          <span className="fwAyaTag">
                            <img src="/reference/ui/aya.webp" alt="" />
                            <span>{src.ayaPrice}</span>
                          </span>
                        ) : src.relicName ? (
                          <span className="fwRelicTag">
                            <img src={relicEraIconPath(src.relicEra ?? src.relicName)} alt="" />
                            <span>{locationName(src.relicName)}</span>
                          </span>
                        ) : null}
                        {src.liveKind === 'invasion' && (
                          <span className="fwLiveTag is-invasion">
                            <img src="/reference/ui/warning.png" alt="" />
                            <span>
                              {L('入侵', 'Invasion')}
                              {typeof src.liveMeta?.progressPercent === 'number'
                                ? ` ${Math.round(src.liveMeta.progressPercent)}%`
                                : ''}
                            </span>
                          </span>
                        )}
                        {src.liveKind === 'bounty' && (
                          <span className="fwLiveTag is-bounty">
                            <img src="/reference/bounties/bounty.png" alt="" />
                            <span>{L('当期赏金', 'Live Bounty')}</span>
                          </span>
                        )}
                        {src.liveKind === 'baro' && (
                          <span className="fwLiveTag is-baro">
                            <img src="/reference/ui/ducats.png" alt="" />
                            <span>{L('当期在售', 'In Stock')}</span>
                          </span>
                        )}
                      </small>
                    </div>
                    <span className="fwShortageVal">−{compactNumber(need.missing)}</span>
                  </div>

                  {need.alternatives.length > 1 && (
                    <div className="wfAltRow">
                      {need.alternatives.slice(0, 5).map(alt => {
                        const picked = alt.stationKey === src.stationKey;
                        const altIcon =
                          alt.stationKind === 'relic' || alt.liveKind === 'fissure'
                            ? '/starchart/nodes/fissure.png'
                            : planetIconPath(alt.planetKey) ?? stationIconPath(alt.stationKey, alt.liveKind);
                        return (
                          <button
                            key={alt.stationKey}
                            type="button"
                            className={'fwAltChip' + (picked ? ' is-selected' : '')}
                            onClick={() => onSetSourceOverride(need.itemId, alt.stationKey)}
                          >
                            <img src={altIcon} alt="" />
                            <span>{en ? alt.stationNameEn : alt.stationNameZh}</span>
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
                <img src={stationIconPath(stop.stationKey, stop.missions[0]?.liveKind)} alt="" className="wfStopIcon" />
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
                  const visibleIds = m.itemIds.filter(id => visibleNeedIdSet.has(id));
                  if (!visibleIds.length) return null;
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
                        {visibleIds.map(id => {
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

          {/* Planet, Aya Resurgence, Owned Relic Fissure & Special Farming Stops */}
          {farmStops.map((stop, idx) => {
            const normPlanetKey = normalizeStarChartPlanetKey(stop.planetKey);
            const has3DPlanet = Boolean(normPlanetKey && STAR_CHART_PLANET_BY_KEY.has(normPlanetKey));
            const isAyaStop = stop.kind === 'resurgence';
            const isRelicStop = stop.kind === 'relic';
            const stopPlanetIcon = planetIconPath(stop.planetKey);
            const headIcon = isAyaStop || isRelicStop
              ? stationIconPath(stop.stationKey, stop.missions[0]?.liveKind)
              : stopPlanetIcon;
            return (
              <div
                key={stop.id}
                className={
                  'wfStopCard' +
                  (isAyaStop ? ' is-aya' : '') +
                  (isRelicStop ? ' is-relic' : '') +
                  (stop.allChecked ? ' is-done' : '')
                }
              >
                <div className="wfStopHead">
                  {headIcon ? (
                    <img
                      src={headIcon}
                      alt=""
                      className={stopPlanetIcon && !isRelicStop && !isAyaStop ? 'wfStopPlanetThumb' : 'wfStopIcon'}
                    />
                  ) : (
                    <span className="wfStopOrder">{String(idx + 1).padStart(2, '0')}</span>
                  )}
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
                    const visibleIds = m.itemIds.filter(id => visibleNeedIdSet.has(id));
                    if (!visibleIds.length) return null;
                    const isFissureMission = stop.kind === 'relic' || m.liveKind === 'fissure';
                    const mIcon = m.ayaPrice
                      ? '/reference/ui/aya.webp'
                      : isFissureMission
                        ? '/starchart/nodes/fissure.png'
                        : m.liveKind === 'invasion'
                          ? '/reference/ui/warning.png'
                          : m.liveKind === 'bounty'
                            ? '/reference/bounties/bounty.png'
                            : m.isPlanetPool
                              ? stopPlanetIcon ?? '/reference/ui/sugar-cubes.png'
                              : missionIconPath('mission', m.nodeRaw) ?? stopPlanetIcon;
                    const mLabel = m.isPlanetPool
                      ? en
                        ? stop.nameEn
                        : stop.nameZh
                      : isFissureMission && m.liveMeta?.nodeRaw
                        ? locationName(m.liveMeta.nodeRaw)
                        : en
                          ? locationName(m.nodeRaw)
                          : m.nodeRawZh ?? locationName(m.nodeRaw);
                    return (
                      <div key={m.key} className="wfMissionBlock">
                        <div className="wfMissionLine">
                          {mIcon && <img src={mIcon} alt="" className="wfMissionMiniIcon" />}
                          <span className="wfMissionName" title={mLabel}>
                            {mLabel}
                          </span>
                          {m.ayaPrice ? (
                            <span className="fwAyaTag">
                              <img src="/reference/ui/aya.webp" alt="" />
                              <span>{m.ayaPrice}</span>
                            </span>
                          ) : m.relicName && (stop.kind === 'planet' || (isFissureMission && m.liveMeta?.nodeRaw)) ? (
                            <span className="fwRelicTag">
                              <img src={relicEraIconPath(m.relicEra ?? m.relicName)} alt="" />
                              <span>{locationName(m.relicName)}</span>
                            </span>
                          ) : null}
                          {m.liveKind === 'invasion' && (
                            <span className="fwLiveTag is-invasion">
                              <span>
                                {L('入侵', 'Invasion')}
                                {typeof m.liveMeta?.progressPercent === 'number'
                                  ? ` ${Math.round(m.liveMeta.progressPercent)}%`
                                  : ''}
                              </span>
                            </span>
                          )}
                          {m.liveKind === 'bounty' && (
                            <span className="fwLiveTag is-bounty">
                              <span>{L('当期赏金', 'Live')}</span>
                            </span>
                          )}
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
                          {visibleIds.map(id => {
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
          {/* Vaulted Prime Stops (honest trade / waiting for Resurgence bucket) */}
          {vaultedStops.map(stop => (
            <div key={stop.id} className={'wfStopCard is-vaulted' + (stop.allChecked ? ' is-done' : '')}>
              <div className="wfStopHead">
                <img src={stationIconPath(stop.stationKey)} alt="" className="wfStopIcon" />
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
                  onClick={() => onToggleStopComplete(stop)}
                >
                  <img src="/reference/ui/tick.png" alt="" />
                  <span>{stop.allChecked ? L('已完成', 'Done') : L('完成', 'Done')}</span>
                </button>
              </div>
              <div className="wfStopMissions">
                {stop.missions.map(m => (
                  <div key={m.key} className="wfMissionBlock">
                    <div className="wfMissionLine">
                      <span className="wfMissionName">{en ? m.nodeRaw : m.nodeRawZh ?? m.nodeRaw}</span>
                      {m.relicName && (
                        <span className="fwRelicTag">
                          <img src={relicEraIconPath(m.relicEra ?? m.relicName)} alt="" />
                          <span>{locationName(m.relicName)}</span>
                        </span>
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
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
