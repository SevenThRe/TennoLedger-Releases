import { Check } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import Artwork from './Artwork';
import {
  circuitIncarnonProgress,
  circuitWarframeProgress,
  resolveCircuitCatalogItem,
  type CircuitCatalogItem,
} from './circuitStatus';
import { progenitorElementMeta } from './InventoryCard';
import { itemName } from './itemNames';
import { buildFoundryCraftIndex } from './pendingFoundryModel';
import type { RoutineTask, RoutineWorldNodeMap } from './routineModel';
import { assetCount } from './standingModel';
import { fetchJsonCached } from './staticDataCache';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import {
  formatValencePercent,
  mergeVendorCatalogs,
  resolveValenceWeaponStatus,
  resolveVendorItem,
  type VendorRelicRef,
} from './vendorCatalogModel';
import { currencyIds, vendorExpired, type VendorOffer } from './vendorModel';
import {
  buildArchonBriefing,
  buildConquestBriefings,
  buildNightwaveRows,
  buildSteelPathBriefing,
  formatShortRefreshCountdown,
  selectAcrithisWeeklyOffers,
  VALENCE_RECOMMEND_THRESHOLD,
  type NightwaveChallengeCatalog,
} from './weeklyBriefingModel';
import type { WorldStatus } from './worldModel';
import { worldResetTimes } from './worldRailModel';

type CatalogItem = CircuitCatalogItem & {
  imageUrl?: string;
};

type LooseCatalogItem = Omit<CatalogItem, 'maxRank'> & {
  maxRank?: number;
};

type WeeklyBriefingBoardProps = {
  status: WorldStatus;
  nodes: RoutineWorldNodeMap;
  tasks: readonly RoutineTask[];
  now: number;
  en: boolean;
  onToggleTaskCheck: (taskId: string, resetKey: string) => void;
};

const TESHIN_WEEKLY_FALLBACK: Readonly<Record<string, [string, string, string]>> = {
  EvergreenLoginRewardFusionBundle: ['30,000 Endo', '30,000 内融核心', 'endo.png'],
  RawModularPistolRandomMod: ['Kitgun Riven Mod', '组合枪紫卡', 'rivenIcon.png'],
  RawModularMeleeRandomMod: ['Zaw Riven Mod', 'Zaw 紫卡', 'rivenIcon.png'],
  RawRifleRandomMod: ['Rifle Riven Mod', '步枪紫卡', 'rivenIcon.png'],
  RawShotgunRandomMod: ['Shotgun Riven Mod', '霰弹枪紫卡', 'rivenIcon.png'],
};

export default function WeeklyBriefingBoard({
  status,
  nodes,
  tasks,
  now,
  en,
  onToggleTaskCheck,
}: WeeklyBriefingBoardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const snapshot = useCollectionSnapshot();

  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [vendorLookup, setVendorLookup] = useState<Map<string, LooseCatalogItem>>(() => new Map());
  const [relics, setRelics] = useState<Map<string, VendorRelicRef>>(() => new Map());
  const [nightwaveCatalog, setNightwaveCatalog] = useState<NightwaveChallengeCatalog>({});

  useEffect(() => {
    let live = true;
    void Promise.all([
      fetchJsonCached<{ items: CatalogItem[] }>('/catalog.json', 'catalog').catch(() => ({
        items: [],
      })),
      fetchJsonCached<{ items: CatalogItem[] }>('/vendor-catalog.json', 'catalog').catch(() => ({
        items: [],
      })),
      fetchJsonCached<{ items: VendorRelicRef[] }>('/relic-catalog.json', 'catalog').catch(() => ({
        items: [],
      })),
      fetchJsonCached<{ challenges: NightwaveChallengeCatalog }>(
        '/nightwave-challenges.json',
        'catalog',
      ).catch(() => ({ challenges: {} })),
    ]).then(([catDoc, vendorDoc, relicDoc, nwDoc]) => {
      if (!live) return;
      const catList = catDoc.items ?? [];
      setCatalogItems(catList);
      setVendorLookup(mergeVendorCatalogs(vendorDoc.items ?? [], catList));
      setRelics(new Map((relicDoc.items ?? []).map(r => [r.id, r])));
      setNightwaveCatalog(nwDoc.challenges ?? {});
    });
    return () => {
      live = false;
    };
  }, []);

  const taskById = useMemo(() => {
    const map = new Map<string, RoutineTask>();
    for (const t of tasks) map.set(t.id, t);
    return map;
  }, [tasks]);

  const weeklyResetIso = useMemo(
    () => new Date(worldResetTimes(now).weekly).toISOString(),
    [now],
  );

  // Active Circuit schedule
  const currentCircuit = useMemo(() => {
    const list = status.circuit ?? [];
    return (
      list.find(s => {
        const exp = Number(s.Expiry?.$date?.$numberLong ?? 0);
        return exp > now;
      }) ?? list[0]
    );
  }, [status.circuit, now]);

  const circuitExpiryIso = useMemo(() => {
    const ms = Number(currentCircuit?.Expiry?.$date?.$numberLong ?? 0);
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : weeklyResetIso;
  }, [currentCircuit, weeklyResetIso]);

  const warframeChoices = useMemo(
    () =>
      currentCircuit?.CategoryChoices.find(c => /NORMAL/i.test(c.Category))?.Choices ?? [],
    [currentCircuit],
  );

  const incarnonChoices = useMemo(
    () =>
      currentCircuit?.CategoryChoices.find(c => /HARD/i.test(c.Category))?.Choices ?? [],
    [currentCircuit],
  );

  const catalogById = useMemo(
    () => new Map(catalogItems.map(i => [i.id, i])),
    [catalogItems],
  );

  const foundryIndex = useMemo(
    () => buildFoundryCraftIndex(catalogItems, snapshot, now),
    [catalogItems, snapshot, now],
  );

  const archon = useMemo(
    () => buildArchonBriefing(status.archonHunt, nodes, en),
    [status.archonHunt, nodes, en],
  );

  const steelPath = useMemo(() => buildSteelPathBriefing(now, en), [now, en]);

  const conquests = useMemo(
    () => buildConquestBriefings(status.conquests, now, en),
    [status.conquests, now, en],
  );

  const completedNwIds = useMemo(
    () => new Set(snapshot?.activity?.completedSeasonChallengeIds ?? []),
    [snapshot?.activity?.completedSeasonChallengeIds],
  );
  const completedNwTags = useMemo(
    () => new Set(snapshot?.activity?.completedSeasonChallenges ?? []),
    [snapshot?.activity?.completedSeasonChallenges],
  );

  const nightwave = useMemo(
    () =>
      buildNightwaveRows(
        status.nightwave,
        nightwaveCatalog,
        completedNwIds,
        completedNwTags,
        now,
        en,
      ),
    [status.nightwave, nightwaveCatalog, completedNwIds, completedNwTags, now, en],
  );

  const acrithisVendor = useMemo(
    () => snapshot?.vendors?.find(v => v.id === 'acrithis'),
    [snapshot?.vendors],
  );
  const acrithis = useMemo(
    () => selectAcrithisWeeklyOffers(acrithisVendor, now),
    [acrithisVendor, now],
  );

  const codaVendor = useMemo(
    () => snapshot?.vendors?.find(v => v.id === 'coda'),
    [snapshot?.vendors],
  );
  const tenetVendor = useMemo(
    () => snapshot?.vendors?.find(v => v.id === 'tenet'),
    [snapshot?.vendors],
  );

  const resolveItem = (id: string): LooseCatalogItem => {
    const leaf = id.split('/').at(-1) ?? '';
    const fallback = TESHIN_WEEKLY_FALLBACK[leaf];
    if (fallback) {
      return {
        id,
        name: fallback[0],
        zh: fallback[1],
        category: 'other',
        image: '/reference/ui/' + fallback[2],
      };
    }
    return (
      resolveVendorItem(vendorLookup, id, relics) ?? {
        id,
        name: leaf || id,
        zh: '',
        category: 'other',
        image: '',
      }
    );
  };

  const renderSectionCheckBtn = (taskId: string) => {
    const task = taskById.get(taskId);
    if (!task) return null;
    const isVerifiedDone = task.source === 'inventory' && task.status === 'done';
    const isDone = task.status === 'done';
    if (isVerifiedDone) {
      return (
        <span
          className="wbCheckPill is-done is-verified"
          title={L('已由库存同步确认为完成', 'Verified complete via inventory sync')}
        >
          <Check size={11} aria-hidden="true" />
          <span>{L('已完成', 'Done')}</span>
        </span>
      );
    }
    return (
      <button
        type="button"
        className={'wbCheckPill' + (isDone ? ' is-done' : '')}
        aria-pressed={isDone}
        onClick={() => onToggleTaskCheck(task.id, task.resetKey)}
        title={isDone ? L('点击取消打卡', 'Click to undo') : L('点击标记完成', 'Mark done')}
      >
        <Check size={11} aria-hidden="true" />
        <span>{isDone ? L('已打卡', 'Done') : L('打卡', 'Check')}</span>
      </button>
    );
  };

  const renderValenceVendorCard = (
    vendorKey: 'coda' | 'tenet',
    title: string,
    currencyId: string,
    currencyLabel: string,
    vendor: typeof codaVendor,
  ) => {
    const expired = vendorExpired(vendor, now);
    const ownedCurrency = assetCount(snapshot, currencyId);
    const offers: readonly VendorOffer[] = vendor?.offers ?? [];
    const hasShopValence = offers.some(o => o.element && o.bonusPercent != null);

    return (
      <section className="wbCard">
        <div className="wbCardHead">
          <div className="wbCardTitleWrap">
            <span className="wbTitleBar" aria-hidden="true" />
            <h2>{title}</h2>
            {ownedCurrency != null && (
              <span className="wbCurrencyTag cmdTabular">
                {currencyLabel} {ownedCurrency.toLocaleString()}
              </span>
            )}
          </div>
          {vendor?.expiry && (
            <span className="wbRefreshTimer cmdTabular">
              {expired
                ? L('待刷新', 'Awaiting refresh')
                : formatShortRefreshCountdown(vendor.expiry, now, en)}
            </span>
          )}
        </div>

        {offers.length > 0 ? (
          <div className="wbWeaponList">
            {offers.map(offer => {
              const item = resolveItem(offer.itemId);
              const displayName = itemName(item, en);
              const weaponStatus = resolveValenceWeaponStatus(
                snapshot,
                offer.itemId,
                item.id,
                item.maxRank ?? 40,
              );
              const shopMeta = offer.element ? progenitorElementMeta(offer.element, en) : null;
              const isRecommended =
                offer.bonusPercent != null && offer.bonusPercent >= VALENCE_RECOMMEND_THRESHOLD;
              const ownBonus = weaponStatus?.topBonus ?? null;
              const ownMeta = ownBonus ? progenitorElementMeta(ownBonus.element, en) : null;
              const cost = offer.prices[0]?.quantity;

              return (
                <div
                  key={offer.itemId + offer.expiry}
                  className={
                    'wbWeaponRow' +
                    (isRecommended ? ' is-recommended' : '') +
                    (weaponStatus?.mastered ? ' is-mastered' : '')
                  }
                >
                  <div className="wbWeaponThumb">
                    <Artwork item={item} />
                  </div>
                  <div className="wbWeaponNameWrap">
                    <span className="wbWeaponName">{displayName}</span>
                    {weaponStatus?.mastered && (
                      <img
                        className="wbMiniLaurel"
                        src="/reference/ui/mastered_laurel.png"
                        alt={L('已精通', 'Mastered')}
                        title={L('已精通', 'Mastered')}
                      />
                    )}
                  </div>
                  <div className="wbWeaponBadges">
                    {isRecommended && (
                      <span className="wbRecBadge">{L('推荐', 'Pick')}</span>
                    )}
                    {shopMeta && offer.bonusPercent != null ? (
                      <span
                        className="wbElementPill cmdTabular"
                        style={{ '--el-color': shopMeta.color } as CSSProperties}
                      >
                        {shopMeta.icon && <img src={shopMeta.icon} alt="" />}
                        <span>{shopMeta.label}</span>
                        <b>{formatValencePercent(offer.bonusPercent)}</b>
                      </span>
                    ) : ownMeta && ownBonus ? (
                      <span
                        className="wbElementPill is-owned cmdTabular"
                        style={{ '--el-color': ownMeta.color } as CSSProperties}
                        title={L('仓库持有效价', 'Owned valence bonus')}
                      >
                        {ownMeta.icon && <img src={ownMeta.icon} alt="" />}
                        <span>{L('持有', 'Own')}</span>
                        <b>{formatValencePercent(ownBonus.percent)}</b>
                      </span>
                    ) : cost != null ? (
                      <span className="wbPricePill cmdTabular">
                        {cost} {currencyLabel}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
            <p className="wbCardFootNote">
              {hasShopValence
                ? L('52.8% 以上单次融合即可满 60%', '≥ 52.8% reaches 60% in one fusion')
                : L('游戏采集已同步轮换武器列表', 'Live rotation synced from game')}
            </p>
          </div>
        ) : (
          <div className="wbEmptyInline">
            {L('启动游戏采集后自动同步当前商店轮换', 'Start game sync to load current vendor rotation')}
          </div>
        )}
      </section>
    );
  };

  const steelArtItem = steelPath.itemId ? resolveItem(steelPath.itemId) : null;
  const steelEssenceOwned = assetCount(snapshot, currencyIds.steel);
  const pathosClampOwned = assetCount(snapshot, currencyIds.pathosClamp);
  const archonShardItem = archon ? resolveItem(archon.shardItemId) : null;

  const nightwaveVisible = [...nightwave.weekly, ...nightwave.daily];
  const nightwaveDoneCount = nightwaveVisible.filter(r => r.completed).length;

  return (
    <div className="wbGrid">
      {/* 1. 回廊战甲 (Circuit Warframes) */}
      <section className="wbCard">
        <div className="wbCardHead">
          <div className="wbCardTitleWrap">
            <span className="wbTitleBar" aria-hidden="true" />
            <h2>{L('回廊战甲', 'Circuit Warframes')}</h2>
            {renderSectionCheckBtn('weekly:circuit')}
          </div>
          <span className="wbRefreshTimer cmdTabular">
            {formatShortRefreshCountdown(circuitExpiryIso, now, en)}
          </span>
        </div>

        {warframeChoices.length > 0 ? (
          <div className="wbFrameGrid">
            {warframeChoices.map(raw => {
              const item = resolveCircuitCatalogItem(catalogItems, raw, false);
              const displayName = item ? itemName(item, en) : raw;
              const progress = snapshot
                ? circuitWarframeProgress(
                    snapshot,
                    item,
                    catalogById,
                    foundryIndex,
                    now,
                    en,
                  )
                : null;
              const isComplete = Boolean(progress?.mastered || progress?.subsumed);
              const badgeText = progress
                ? progress.mastered
                  ? L('已精通', 'Mastered')
                  : progress.owned
                    ? L('已拥有', 'Owned')
                    : progress.craftPhase === 'crafting'
                      ? L('锻造中', 'Crafting')
                      : progress.ownedPartsCount > 0
                        ? `${progress.ownedPartsCount}/${progress.totalPartsCount}`
                        : null
                : null;

              return (
                <article
                  key={raw}
                  className={
                    'wbFrameTile' +
                    (isComplete ? ' is-complete' : progress?.owned ? ' is-owned' : '')
                  }
                >
                  {progress && progress.fillPercent > 0 && (
                    <span
                      className={'wbTileFill is-' + progress.tone}
                      style={{ transform: `scaleX(${Math.min(1, progress.fillPercent / 100)})` }}
                      aria-hidden="true"
                    />
                  )}
                  <div className="wbFrameArt">
                    <Artwork item={item} />
                  </div>
                  <div className="wbFrameInfo">
                    <strong>{displayName}</strong>
                    {badgeText && (
                      <span className={'wbStateTag is-' + (progress?.tone ?? 'none')}>
                        {progress?.mastered && (
                          <img src="/reference/ui/mastered_laurel.png" alt="" />
                        )}
                        {badgeText}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="wbEmptyInline">
            {L('正在等待世界状态同步回廊轮换…', 'Waiting for Circuit rotation…')}
          </div>
        )}
      </section>

      {/* 2. 回廊武器 (Circuit Incarnon Weapons) */}
      <section className="wbCard">
        <div className="wbCardHead">
          <div className="wbCardTitleWrap">
            <span className="wbTitleBar" aria-hidden="true" />
            <h2>{L('回廊武器', 'Circuit Incarnons')}</h2>
          </div>
          <span className="wbRefreshTimer cmdTabular">
            {formatShortRefreshCountdown(circuitExpiryIso, now, en)}
          </span>
        </div>

        {incarnonChoices.length > 0 ? (
          <div className="wbIncarnonGrid">
            {incarnonChoices.map(raw => {
              const item = resolveCircuitCatalogItem(catalogItems, raw, true);
              const displayName = item ? itemName(item, en) : raw;
              const progress = snapshot
                ? circuitIncarnonProgress(snapshot, raw, catalogItems, foundryIndex, now, en)
                : null;
              const stateLabel = progress?.installed
                ? L('已灵化', 'Installed')
                : progress?.adapterOwned
                  ? L('有灵化源', 'Adapter')
                  : null;

              return (
                <article
                  key={raw}
                  className={
                    'wbIncarnonTile' +
                    (progress?.installed
                      ? ' is-complete'
                      : progress?.adapterOwned
                        ? ' is-owned'
                        : '')
                  }
                >
                  <div className="wbIncarnonArt">
                    <Artwork item={item} />
                  </div>
                  <span className="wbIncarnonName">{displayName}</span>
                  {stateLabel && (
                    <span className={'wbStateTag is-' + (progress?.tone ?? 'none')}>
                      {stateLabel}
                    </span>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="wbEmptyInline">
            {L('正在等待世界状态同步灵化轮换…', 'Waiting for Incarnon rotation…')}
          </div>
        )}
      </section>

      {/* 3. 执行官猎杀 + 钢铁之路 */}
      <div className="wbTwoCol is-archon-split">
        <section className="wbCard">
          <div className="wbCardHead">
            <div className="wbCardTitleWrap">
              <span className="wbTitleBar" aria-hidden="true" />
              <h2>{L('执行官猎杀', 'Archon Hunt')}</h2>
              {renderSectionCheckBtn('weekly:archon')}
            </div>
            <span className="wbRefreshTimer cmdTabular">
              {formatShortRefreshCountdown(archon?.expiry ?? weeklyResetIso, now, en)}
            </span>
          </div>

          {archon ? (
            <div className="wbArchonBody">
              <div className="wbMissionRows">
                {archon.missions.map((m, idx) => (
                  <div key={`${m.nodeLabel}-${idx}`} className="wbMissionRow">
                    <span className="wbMissionType">{m.missionType}</span>
                    <span className="wbMissionNode">{m.nodeLabel}</span>
                    <span className="wbMissionPlanet">{m.planetLabel}</span>
                  </div>
                ))}
              </div>
              <div
                className="wbArchonAside"
                style={{ '--shard-accent': archon.accentHex } as CSSProperties}
              >
                <strong className="wbArchonBoss">{archon.bossName}</strong>
                <div className="wbShardArt">
                  <Artwork item={archonShardItem ?? undefined} />
                </div>
                <span className="wbShardName">{archon.shardName}</span>
              </div>
            </div>
          ) : (
            <div className="wbEmptyInline">
              {L('暂无执刑官猎杀数据', 'Archon Hunt unavailable')}
            </div>
          )}
        </section>

        <section className="wbCard">
          <div className="wbCardHead">
            <div className="wbCardTitleWrap">
              <span className="wbTitleBar" aria-hidden="true" />
              <h2>{L('钢铁之路', 'Steel Path')}</h2>
            </div>
            <span className="wbRefreshTimer cmdTabular">
              {formatShortRefreshCountdown(steelPath.expiry, now, en)}
            </span>
          </div>

          <div className="wbSteelBody">
            <div className="wbSteelArt">
              {steelArtItem ? (
                <Artwork item={steelArtItem} />
              ) : (
                <img src={steelPath.icon ?? '/reference/ui/SteelEssence.webp'} alt="" />
              )}
            </div>
            <strong className="wbSteelName">{steelPath.rewardName}</strong>
            <div className="wbSteelCost cmdTabular">
              <img src="/reference/ui/SteelEssence.webp" alt="" />
              <span>
                {steelPath.cost} {L('钢铁精华', 'Steel Essence')}
              </span>
              {steelEssenceOwned != null && (
                <small className="wbOwnedSub">
                  ({L('持有', 'Own')} {steelEssenceOwned.toLocaleString()})
                </small>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 4. 深层科研 + 时光科研 */}
      <div className="wbTwoCol">
        {[
          {
            key: 'deep',
            data: conquests.deep,
            fallbackTitle: L('深层科研', 'Deep Archimedea'),
          },
          {
            key: 'temporal',
            data: conquests.temporal,
            fallbackTitle: L('时光科研', 'Temporal Archimedea'),
          },
        ].map(({ key, data, fallbackTitle }) => (
          <section key={key} className="wbCard">
            <div className="wbCardHead">
              <div className="wbCardTitleWrap">
                <span className="wbTitleBar" aria-hidden="true" />
                <h2>{data?.title ?? fallbackTitle}</h2>
              </div>
              <span className="wbRefreshTimer cmdTabular">
                {formatShortRefreshCountdown(data?.expiry ?? weeklyResetIso, now, en)}
              </span>
            </div>

            {data ? (
              <div className="wbConquestBody">
                <div className="wbMissionRows">
                  {data.missions.map((m, idx) => (
                    <div key={`${m.missionType}-${idx}`} className="wbMissionRow is-two">
                      <span className="wbMissionType">{m.missionType}</span>
                      <span className="wbMissionFaction">{m.faction}</span>
                    </div>
                  ))}
                </div>
                {data.variables.length > 0 && (
                  <div className="wbVarPills">
                    {data.variables.map(v => (
                      <span key={v} className="wbVarPill">
                        {v}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="wbEmptyInline">
                {L('等待世界状态同步科研轮换', 'Waiting for Archimedea rotation')}
              </div>
            )}
          </section>
        ))}
      </div>

      {/* 5. 午夜电波 (Nightwave) */}
      <section className="wbCard">
        <div className="wbCardHead">
          <div className="wbCardTitleWrap">
            <span className="wbTitleBar" aria-hidden="true" />
            <h2>{L('午夜电波', 'Nightwave')}</h2>
            {nightwaveVisible.length > 0 && (
              <span className="wbCountTag cmdTabular">
                {nightwaveDoneCount}/{nightwaveVisible.length}
              </span>
            )}
            {renderSectionCheckBtn('weekly:nightwave')}
          </div>
          <span className="wbRefreshTimer cmdTabular">
            {formatShortRefreshCountdown(nightwave.expiry ?? weeklyResetIso, now, en)}
          </span>
        </div>

        {nightwaveVisible.length > 0 ? (
          <div className="wbNightwaveGrid">
            {nightwaveVisible.map(act => (
              <div
                key={act.id}
                className={
                  'wbNightwaveRow is-' + act.tier + (act.completed ? ' is-done' : '')
                }
                title={act.title !== act.label ? `${act.title} — ${act.label}` : act.label}
              >
                <span className={'wbStandingBadge is-' + act.tier + ' cmdTabular'}>
                  {act.standing}
                </span>
                <span className="wbNightwaveText">{act.label}</span>
                {act.completed && (
                  <Check size={13} className="wbNightwaveCheck" aria-label={L('已完成', 'Done')} />
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="wbEmptyInline">
            {L('当前无活跃午夜电波课题', 'No active Nightwave acts')}
          </div>
        )}
      </section>

      {/* 6. 言录使 (Acrithis) */}
      <section className="wbCard">
        <div className="wbCardHead">
          <div className="wbCardTitleWrap">
            <span className="wbTitleBar" aria-hidden="true" />
            <h2>{L('言录使', 'Acrithis')}</h2>
            {pathosClampOwned != null && (
              <span className="wbCurrencyTag cmdTabular">
                <img src="/reference/ui/PathosClamp.webp" alt="" />
                {pathosClampOwned.toLocaleString()}
              </span>
            )}
          </div>
          <span className="wbRefreshTimer cmdTabular">
            {acrithis.expiry
              ? acrithis.expired
                ? L('待刷新', 'Awaiting refresh')
                : formatShortRefreshCountdown(acrithis.expiry, now, en)
              : formatShortRefreshCountdown(weeklyResetIso, now, en)}
          </span>
        </div>

        {acrithis.offers.length > 0 ? (
          <div className="wbAcrithisGrid">
            {acrithis.offers.slice(0, 10).map(offer => {
              const item = resolveItem(offer.itemId);
              const displayName = itemName(item, en);
              const clampPrice = offer.prices.find(
                p => p.itemId === currencyIds.pathosClamp,
              )?.quantity;
              return (
                <article key={offer.itemId + offer.quantity} className="wbAcrithisTile">
                  <div className="wbAcrithisArt">
                    <Artwork item={item} />
                  </div>
                  <span className="wbAcrithisName">
                    {displayName}
                    {offer.quantity > 1 ? ` ×${offer.quantity.toLocaleString()}` : ''}
                  </span>
                  {clampPrice != null && (
                    <span className="wbClampCost cmdTabular">
                      <img src="/reference/ui/PathosClamp.webp" alt="" />
                      <b>{clampPrice}</b>
                    </span>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="wbEmptyInline">
            {L('启动游戏采集后自动同步言录使本周苦栓兑换', 'Start game sync to load Acrithis weekly Pathos Clamp wares')}
          </div>
        )}
      </section>

      {/* 7. 终幕武器 + 信条武器 */}
      <div className="wbTwoCol">
        {renderValenceVendorCard(
          'coda',
          L('终幕武器', 'Coda Weapons'),
          currencyIds.coda,
          L('心肌', 'Heartcells'),
          codaVendor,
        )}
        {renderValenceVendorCard(
          'tenet',
          L('信条武器', 'Tenet Weapons'),
          currencyIds.holokey,
          L('密钥', 'Holokeys'),
          tenetVendor,
        )}
      </div>
    </div>
  );
}
