import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import Artwork from '../Artwork.tsx';
import { describeShard, shardColors } from '../archonModel.ts';
import type { CritTierLabel } from '../assistant/combatMathModel.ts';
import {
  buildLoadoutStatsPanelModel,
  type LoadoutStatRow,
} from '../assistant/loadoutBuilderModel.ts';
import type { ResolvedBuildLoadout } from '../assistant/loadoutModel.ts';
import { MotionNumber } from '../MotionProvider.tsx';
import {
  shardEffectDefinitions,
  shardEffectDescription,
  shardEffectName,
} from '../shardEffects.ts';
import { fetchJsonCached } from '../staticDataCache.ts';

export interface LoadoutStatsSidebarProps {
  resolved: ResolvedBuildLoadout;
  en: boolean;
  mobileCollapsed: boolean;
  onToggleMobileCollapsed: () => void;
}

const ELEMENT_LABELS: Readonly<Record<string, { zh: string; en: string; cls: string }>> = {
  heat: { zh: '火焰', en: 'Heat', cls: 'is-heat' },
  cold: { zh: '冰冻', en: 'Cold', cls: 'is-cold' },
  electricity: { zh: '电击', en: 'Electricity', cls: 'is-electricity' },
  toxin: { zh: '毒素', en: 'Toxin', cls: 'is-toxin' },
  viral: { zh: '病毒', en: 'Viral', cls: 'is-viral' },
  corrosive: { zh: '腐蚀', en: 'Corrosive', cls: 'is-corrosive' },
  radiation: { zh: '辐射', en: 'Radiation', cls: 'is-radiation' },
  magnetic: { zh: '磁力', en: 'Magnetic', cls: 'is-magnetic' },
  blast: { zh: '爆炸', en: 'Blast', cls: 'is-blast' },
  gas: { zh: '毒气', en: 'Gas', cls: 'is-gas' },
  slash: { zh: '切割', en: 'Slash', cls: 'is-slash' },
  impact: { zh: '冲击', en: 'Impact', cls: 'is-impact' },
  puncture: { zh: '穿刺', en: 'Puncture', cls: 'is-puncture' },
  void: { zh: '虚空', en: 'Void', cls: 'is-void' },
};

const CRIT_TIER_LABELS: Readonly<Record<CritTierLabel, { zh: string; en: string }>> = {
  normal: { zh: '白字', en: 'Normal' },
  yellow: { zh: '黄暴', en: 'Yellow Crit' },
  orange: { zh: '橙暴', en: 'Orange Crit' },
  red: { zh: '红暴', en: 'Red Crit' },
  red_plus: { zh: '超红暴', en: 'Red+ Crit' },
};

const SHARD_COLOR_HEX: Readonly<Record<string, string>> = {
  red: '#ef4444',
  yellow: '#f59e0b',
  blue: '#38bdf8',
  green: '#22c55e',
  orange: '#fb923c',
  purple: '#a855f7',
};

const SECTION_LABELS: Readonly<Record<LoadoutStatRow['section'], { zh: string; en: string }>> = {
  survivability: { zh: '生存与机动', en: 'Survivability' },
  ability: { zh: '技能属性', en: 'Abilities' },
  weapon_dps: { zh: '输出效率', en: 'Damage Output' },
  weapon_core: { zh: '武器面板', en: 'Weapon Stats' },
  composition: { zh: '装配概览', en: 'Loadout Overview' },
};

function templateLabel(resolved: ResolvedBuildLoadout, en: boolean): string {
  const counts = {
    top: resolved.slots.filter(s => s.slotKind !== 'main' && s.slotKind !== 'arcane').length,
    main: resolved.slots.filter(s => s.slotKind === 'main').length,
    arcane: resolved.slots.filter(s => s.slotKind === 'arcane').length,
  };
  const slotShape =
    counts.arcane > 0
      ? `${counts.top}+${counts.main}+${counts.arcane}`
      : counts.top > 0
        ? `${counts.top}+${counts.main}`
        : `${counts.main}`;
  const catMap: Record<string, { zh: string; en: string }> = {
    warframe: { zh: '战甲', en: 'Warframe' },
    primary: { zh: '主武器', en: 'Primary' },
    secondary: { zh: '副武器', en: 'Secondary' },
    melee: { zh: '近战', en: 'Melee' },
    sentinel: { zh: '守护', en: 'Sentinel' },
    pet: { zh: '同伴', en: 'Companion' },
    sentinelweapon: { zh: '守护武器', en: 'Sentinel Weapon' },
    archwing: { zh: '曲翼', en: 'Archwing' },
    archgun: { zh: '曲翼枪械', en: 'Archgun' },
    archmelee: { zh: '曲翼近战', en: 'Archmelee' },
  };
  const cat = catMap[resolved.equipment.category.toLowerCase()] ?? {
    zh: resolved.equipment.category,
    en: resolved.equipment.category,
  };
  return `${en ? cat.en : cat.zh} · ${slotShape}`;
}

export default function LoadoutStatsSidebar({
  resolved,
  en,
  mobileCollapsed,
  onToggleMobileCollapsed,
}: LoadoutStatsSidebarProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const model = useMemo(() => buildLoadoutStatsPanelModel(resolved, en), [resolved, en]);

  const equipPrimary = en
    ? resolved.equipment.name
    : resolved.equipment.zh || resolved.equipment.name;
  const equipSecondary = en
    ? resolved.equipment.zh || ''
    : resolved.equipment.zh && resolved.equipment.zh !== resolved.equipment.name
      ? resolved.equipment.name
      : '';

  const [shardEffects, setShardEffects] = useState<Readonly<Record<string, string>>>({});
  const hasShardSlots = (resolved.archonShardFrame?.slots?.length ?? 0) > 0;

  useEffect(() => {
    if (!hasShardSlots) return;
    let active = true;
    void fetchJsonCached<{ effects?: Record<string, string> }>('/shard-effects.json')
      .then(data => {
        if (active && data?.effects) setShardEffects(data.effects);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hasShardSlots]);

  const installedShards = useMemo(() => {
    const slots = resolved.archonShardFrame?.slots ?? [];
    return slots
      .map((sl, idx) => {
        const desc = describeShard(sl);
        if (!desc.installed) return null;
        const meta = shardColors.find(c => c.key === desc.color);
        const colorKey = desc.color ?? '';
        const baseEffectId = desc.effectId
          ? desc.effectId.replace(/^.*\/ArchonCrystalUpgrade/, '').replace(/Mythic$/, '')
          : '';
        const definition = baseEffectId
          ? shardEffectDefinitions.find(d => d.id === baseEffectId)
          : undefined;
        const localizedEffect = desc.effectId
          ? shardEffectDescription(desc.effectId, shardEffects[desc.effectId], en) ??
            (definition ? shardEffectName(definition, en) : '')
          : '';
        return {
          idx,
          tau: desc.tau,
          colorHex: SHARD_COLOR_HEX[colorKey] ?? '#c084fc',
          label: en ? (meta?.name || colorKey) : (meta?.zh || colorKey),
          effect: localizedEffect,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [resolved.archonShardFrame, shardEffects, en]);

  const groupedRows = useMemo(() => {
    const order: LoadoutStatRow['section'][] = [
      'weapon_dps',
      'weapon_core',
      'ability',
      'survivability',
      'composition',
    ];
    return order
      .map(section => ({
        section,
        rows: model.rows.filter(r => r.section === section),
      }))
      .filter(g => g.rows.length > 0);
  }, [model.rows]);

  const warframeEffCapped =
    resolved.statSummary?.kind === 'warframe' && resolved.statSummary.rawEfficiencyPct > 175;

  const primaryHero = model.heroMetrics[0];
  const secondaryHero = model.heroMetrics[1];

  return (
    <div
      className={`mlbStatsPanel ${mobileCollapsed ? 'is-collapsed' : ''}`}
      role="region"
      aria-label={L('实时面板属性', 'Live Build Stats')}
    >
      <button
        type="button"
        className="mlbStatsMobileBar"
        aria-expanded={!mobileCollapsed}
        onClick={onToggleMobileCollapsed}
      >
        <span>
          {equipPrimary}
          {primaryHero ? ` · ${en ? primaryHero.labelEn : primaryHero.labelZh} ${primaryHero.value}` : ''}
        </span>
        {mobileCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
      </button>

      <div className="mlbStatsScroll">
        <div className="mlbEquipHero">
          {(resolved.equipment.image || resolved.equipment.imageUrl) && (
            <Artwork
              item={resolved.equipment}
              alt={equipPrimary}
              className="mlbEquipHeroArt"
            />
          )}
          <div className="mlbEquipHeroMeta">
            <h3 title={equipPrimary}>{equipPrimary}</h3>
            {equipSecondary && <span className="mlbEquipSub">{equipSecondary}</span>}
            <span className="mlbTemplateBadge">
              {model.kind === 'weapon' ? (
                <img className="mlbAssetIcon is-xs" src="/reference/ui/melee.png" alt="" />
              ) : model.kind === 'warframe' ? (
                <img className="mlbAssetIcon is-xs" src="/reference/ui/warframe.png" alt="" />
              ) : (
                <img className="mlbAssetIcon is-xs" src="/reference/ui/Modular.png" alt="" />
              )}
              <span>{templateLabel(resolved, en)}</span>
            </span>
          </div>
        </div>

        {installedShards.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('执刑官源力石', 'Archon Shards')}</span>
              <span>{installedShards.length}/5</span>
            </div>
            <div className="mlbShardsRow">
              {installedShards.map(sh => (
                <span
                  key={sh.idx}
                  className="mlbShardPip"
                  title={sh.effect ? `${sh.label} · ${sh.effect}` : sh.label}
                >
                  <i className="mlbShardDiamond" style={{ background: sh.colorHex }} />
                  <span>
                    {sh.tau ? '★ ' : ''}
                    {sh.label}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {model.heroMetrics.length > 0 && (
          <div className="mlbDpsBanner">
            <div className="mlbDpsGrid">
              {primaryHero && (
                <div className={`mlbDpsMetric is-${primaryHero.tone}`}>
                  <span>{en ? primaryHero.labelEn : primaryHero.labelZh}</span>
                  <strong>
                    {resolved.statSummary?.kind === 'weapon' ? (
                      <MotionNumber value={Math.round(resolved.statSummary.burstDpsIndex)} />
                    ) : resolved.statSummary?.kind === 'warframe' &&
                      resolved.statSummary.estimatedEhp ? (
                      <MotionNumber
                        value={Math.round(resolved.statSummary.estimatedEhp.totalEhp)}
                      />
                    ) : (
                      primaryHero.value
                    )}
                  </strong>
                </div>
              )}
              {secondaryHero && (
                <div className={`mlbDpsMetric is-${secondaryHero.tone}`}>
                  <span>{en ? secondaryHero.labelEn : secondaryHero.labelZh}</span>
                  <strong>
                    {resolved.statSummary?.kind === 'weapon' ? (
                      <MotionNumber value={Math.round(resolved.statSummary.sustainedDpsIndex)} />
                    ) : (
                      secondaryHero.value
                    )}
                  </strong>
                </div>
              )}
            </div>

            {(primaryHero?.sublabel ||
              secondaryHero?.sublabel ||
              model.critTierLabel ||
              model.conditionOverloadActive) && (
              <div className="mlbDpsSubRow">
                <span>{secondaryHero?.sublabel || primaryHero?.sublabel || ''}</span>
                <div className="mlbHeaderGroup">
                  {model.critTierLabel && (
                    <span className={`mlbCritBadge is-${model.critTierLabel}`}>
                      {en
                        ? CRIT_TIER_LABELS[model.critTierLabel].en
                        : CRIT_TIER_LABELS[model.critTierLabel].zh}
                    </span>
                  )}
                  {model.conditionOverloadActive && (
                    <span className="mlbCritBadge is-yellow">CO</span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {model.activeElements.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('激活元素', 'Active Elements')}</span>
            </div>
            <div className="mlbElementsRow">
              {model.activeElements.map(el => {
                const key = el.trim().toLowerCase();
                const meta = ELEMENT_LABELS[key];
                return (
                  <span
                    key={el}
                    className={`mlbElementChip ${meta ? meta.cls : ''}`}
                  >
                    {meta ? (en ? meta.en : meta.zh) : el}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {groupedRows.map(group => (
          <div key={group.section} className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>
                {en ? SECTION_LABELS[group.section].en : SECTION_LABELS[group.section].zh}
              </span>
              {group.section === 'ability' && warframeEffCapped && (
                <span className="mlbStatDelta is-cap">{L('效率上限 175%', '175% Cap')}</span>
              )}
            </div>
            <div className="mlbStatTable">
              {group.rows.map(row => {
                const showBase =
                  row.baseDisplay !== '—' && row.baseDisplay !== row.moddedDisplay;
                const barCls =
                  row.tone === 'positive'
                    ? 'is-pos'
                    : row.tone === 'negative'
                      ? 'is-neg'
                      : '';
                const baselineMarkPct =
                  row.section === 'ability'
                    ? row.key === 'efficiency'
                      ? Math.round((100 / 175) * 100)
                      : row.key === 'range'
                        ? Math.round((100 / 280) * 100)
                        : Math.round((100 / 300) * 100)
                    : null;

                return (
                  <div key={row.key} className="mlbStatRow">
                    <div className="mlbStatRowMain">
                      <span className="mlbStatLabel">{en ? row.labelEn : row.labelZh}</span>
                      <span className="mlbStatValues">
                        {showBase && <span className="mlbStatBase">{row.baseDisplay} →</span>}
                        <strong className="mlbStatFinal">{row.moddedDisplay}</strong>
                        {row.deltaDisplay && (
                          <span
                            className={`mlbStatDelta ${
                              row.tone === 'positive'
                                ? 'is-pos'
                                : row.tone === 'negative'
                                  ? 'is-neg'
                                  : ''
                            }`}
                          >
                            {row.deltaDisplay}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="mlbStatBar">
                      <div
                        className={`mlbStatBarFill ${barCls}`}
                        style={{ transform: `scaleX(${Math.min(1, Math.max(0.04, row.fillRatio))})` }}
                      />
                      {baselineMarkPct !== null && (
                        <i className="mlbStatBarMark" style={{ left: `${baselineMarkPct}%` }} />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {model.archonShardBonuses.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('源力石加成', 'Shard Bonuses')}</span>
            </div>
            <div className="mlbElementsRow">
              {model.archonShardBonuses.map((bonus, idx) => (
                <span key={idx} className="mlbElementChip">
                  <img className="mlbAssetIcon is-xs" src="/reference/shards/red_mythic.webp" alt="" /> {bonus}
                </span>
              ))}
            </div>
          </div>
        )}

        {model.activeSets.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('套装加成', 'Set Bonuses')}</span>
            </div>
            <div className="mlbSetList">
              {model.activeSets.map(setBonus => (
                <div
                  key={setBonus.setId}
                  className="mlbSetRow"
                  title={en ? setBonus.bonusSummaryEn : setBonus.bonusSummaryZh}
                >
                  <span>
                    {en ? setBonus.nameEn : setBonus.nameZh} ({setBonus.equippedCount}/
                    {setBonus.maxCount})
                  </span>
                  <span className="mlbSetPips" aria-hidden="true">
                    {Array.from({ length: setBonus.maxCount }, (_, i) => (
                      <i
                        key={i}
                        className={`mlbSetPip ${i < setBonus.equippedCount ? 'is-filled' : ''}`}
                      />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {!model.baseStatsKnown && (
          <div className="mlbStatsFallback">
            <strong>{L('容量与极性核对模式', 'Capacity & Polarity Mode')}</strong>
            <span>
              {L(
                '当前装备暂未提供完整基础面板数值，已为你实时追踪容量、极性与套装效果。',
                'Full base stat math is unavailable for this gear type; live capacity, polarity, and set tracking remain active.',
              )}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
