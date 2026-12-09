import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import Artwork from '../Artwork.tsx';
import { describeShard, shardColors } from '../archonModel.ts';
import type { CritTierLabel } from '../assistant/combatMathModel.ts';
import {
  buildLoadoutStatsPanelModel,
  type HoverLoadoutDiff,
  type LoadoutStatRow,
} from '../assistant/loadoutBuilderModel.ts';
import {
  HELMINTH_SUBSUME_ABILITIES,
  type LoadoutCustomShard,
  type LoadoutDraft,
  type LoadoutHelminthConfig,
  type LoadoutValenceBonus,
  type ResolvedBuildLoadout,
  type ValenceElementKind,
} from '../assistant/loadoutModel.ts';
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
  hoverDiff?: HoverLoadoutDiff | null;
  onToggleMobileCollapsed: () => void;
  onUpdateDraftOptions?: (updater: (prev: LoadoutDraft) => LoadoutDraft) => void;
  onJumpToEquipmentId?: (equipmentId: string) => void;
}

const VALENCE_ELEMENTS: readonly { id: ValenceElementKind; zh: string; en: string }[] = [
  { id: 'toxin', zh: '毒素', en: 'Toxin' },
  { id: 'heat', zh: '火焰', en: 'Heat' },
  { id: 'cold', zh: '冰冻', en: 'Cold' },
  { id: 'electricity', zh: '电击', en: 'Electricity' },
  { id: 'magnetic', zh: '磁力', en: 'Magnetic' },
  { id: 'radiation', zh: '辐射', en: 'Radiation' },
  { id: 'impact', zh: '冲击', en: 'Impact' },
];

const CUSTOM_SHARD_PRESETS: readonly {
  color: LoadoutCustomShard['color'];
  effectKey: string;
  zh: string;
  en: string;
}[] = [
  { color: 'red', effectKey: 'strength', zh: '红 · 强度', en: 'Red · Str' },
  { color: 'red', effectKey: 'duration', zh: '红 · 持续', en: 'Red · Dur' },
  { color: 'yellow', effectKey: 'cast_speed', zh: '黄 · 施法', en: 'Yel · Cast' },
  { color: 'blue', effectKey: 'max_energy', zh: '蓝 · 能量', en: 'Blue · Energy' },
  { color: 'blue', effectKey: 'max_armor', zh: '蓝 · 护甲', en: 'Blue · Armor' },
  { color: 'blue', effectKey: 'max_health', zh: '蓝 · 生命', en: 'Blue · HP' },
  { color: 'blue', effectKey: 'max_shield', zh: '蓝 · 护盾', en: 'Blue · Shield' },
  { color: 'green', effectKey: 'corrosive', zh: '绿 · 腐蚀+2', en: 'Grn · Corr+2' },
  { color: 'purple', effectKey: 'melee_cd', zh: '紫 · 近战暴伤', en: 'Prp · Melee CD' },
];

const BUILD_TAG_PRESETS: readonly { id: string; zh: string; en: string }[] = [
  { id: 'Steel Path', zh: '钢铁之路', en: 'Steel Path' },
  { id: 'Level Cap', zh: '9999', en: 'Level Cap' },
  { id: '0 Forma', zh: '0 Forma', en: '0 Forma' },
  { id: 'Endurance', zh: '长久生存', en: 'Endurance' },
  { id: 'Nuke', zh: '地图炮', en: 'Nuke' },
  { id: 'Solo', zh: '单刷', en: 'Solo' },
];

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
  hoverDiff,
  onToggleMobileCollapsed,
  onUpdateDraftOptions,
  onJumpToEquipmentId,
}: LoadoutStatsSidebarProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const model = useMemo(() => buildLoadoutStatsPanelModel(resolved, en), [resolved, en]);
  const [helminthOpenSlot, setHelminthOpenSlot] = useState<0 | 1 | 2 | 3 | null>(null);
  const [shardEditorOpen, setShardEditorOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);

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

        {onUpdateDraftOptions && (model.kind === 'weapon' || model.kind === 'warframe') && (
          <div className="mlbSimBar">
            <div className="mlbSimRow">
              <button
                type="button"
                role="switch"
                aria-checked={resolved.draft.applyConditionals !== false}
                className={`mlbSimToggle ${resolved.draft.applyConditionals !== false ? 'is-active' : ''}`}
                onClick={() =>
                  onUpdateDraftOptions(prev => ({
                    ...prev,
                    applyConditionals: prev.applyConditionals === false ? true : false,
                  }))
                }
              >
                <span className="mlbToggleTrack" aria-hidden="true">
                  <span className="mlbToggleThumb" />
                </span>
                <span>{L('条件触发', 'Conditionals')}</span>
              </button>

              {resolved.statSummary?.kind === 'weapon' && resolved.statSummary.disposition !== undefined && (
                <span className="mlbMetaChip" title={L('紫卡倾向性', 'Riven Disposition')}>
                  {L('倾向', 'Disp')} {resolved.statSummary.disposition.toFixed(2)}
                </span>
              )}
            </div>

            {resolved.statSummary?.kind === 'weapon' &&
              resolved.statSummary.fireModeNames &&
              resolved.statSummary.fireModeNames.length > 1 && (
                <div className="mlbSimChips">
                  {resolved.statSummary.fireModeNames.map((fm, idx) => {
                    const active = (resolved.statSummary?.kind === 'weapon' ? resolved.statSummary.activeFireModeIndex ?? 0 : 0) === idx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={`mlbMiniChip ${active ? 'is-active' : ''}`}
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({ ...prev, fireModeIndex: idx }))
                        }
                      >
                        {en ? fm.name : fm.nameZh || fm.name}
                      </button>
                    );
                  })}
                </div>
              )}

            {resolved.equipment.isValenceWeapon && (
              <div className="mlbValenceBox">
                <div className="mlbSimRow">
                  <span className="mlbSimLabel">{L('固有元素加成', 'Valence Bonus')}</span>
                  <span className="mlbSimVal">
                    {resolved.draft.valenceBonus
                      ? `${resolved.draft.valenceBonus.pct}%`
                      : L('未设', 'None')}
                  </span>
                </div>
                <div className="mlbSimChips">
                  <button
                    type="button"
                    className={`mlbMiniChip ${!resolved.draft.valenceBonus ? 'is-active' : ''}`}
                    onClick={() =>
                      onUpdateDraftOptions(prev => ({ ...prev, valenceBonus: null }))
                    }
                  >
                    {L('无', 'Off')}
                  </button>
                  {VALENCE_ELEMENTS.map(el => {
                    const active = resolved.draft.valenceBonus?.element === el.id;
                    return (
                      <button
                        key={el.id}
                        type="button"
                        className={`mlbMiniChip ${active ? 'is-active' : ''}`}
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({
                            ...prev,
                            valenceBonus: {
                              element: el.id,
                              pct: prev.valenceBonus?.pct ?? 60,
                            } as LoadoutValenceBonus,
                          }))
                        }
                      >
                        {en ? el.en : el.zh}
                      </button>
                    );
                  })}
                </div>
                {resolved.draft.valenceBonus && (
                  <input
                    type="range"
                    className="mlbRangeSlider"
                    min={25}
                    max={60}
                    step={1}
                    value={resolved.draft.valenceBonus.pct}
                    aria-label={L('固有元素百分比', 'Valence percentage')}
                    onChange={e => {
                      const pct = Number(e.target.value);
                      onUpdateDraftOptions(prev =>
                        prev.valenceBonus
                          ? { ...prev, valenceBonus: { ...prev.valenceBonus, pct } }
                          : prev,
                      );
                    }}
                  />
                )}
              </div>
            )}

            {resolved.statSummary?.kind === 'weapon' && (
              <div className="mlbSimParams">
                {resolved.templateId === 'melee' && (
                  <label className="mlbSimParam">
                    <span>{L('连击', 'Combo')}</span>
                    <div className="mlbStepper">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({
                            ...prev,
                            comboMultiplier: Math.max(1, (prev.comboMultiplier ?? 12) - 1),
                          }))
                        }
                      >
                        −
                      </button>
                      <strong>{resolved.statSummary.comboMultiplier ?? 12}×</strong>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({
                            ...prev,
                            comboMultiplier: Math.min(12, (prev.comboMultiplier ?? 12) + 1),
                          }))
                        }
                      >
                        +
                      </button>
                    </div>
                  </label>
                )}

                {resolved.statSummary.conditionOverloadActive && (
                  <label className="mlbSimParam">
                    <span>{L('异常数', 'Statuses')}</span>
                    <div className="mlbStepper">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({
                            ...prev,
                            conditionStatusCount: Math.max(
                              0,
                              (prev.conditionStatusCount ??
                                (resolved.statSummary?.kind === 'weapon'
                                  ? resolved.statSummary.conditionStatusCount ?? 4
                                  : 4)) - 1,
                            ),
                          }))
                        }
                      >
                        −
                      </button>
                      <strong>{resolved.statSummary.conditionStatusCount ?? 4}</strong>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDraftOptions(prev => ({
                            ...prev,
                            conditionStatusCount: Math.min(
                              13,
                              (prev.conditionStatusCount ??
                                (resolved.statSummary?.kind === 'weapon'
                                  ? resolved.statSummary.conditionStatusCount ?? 4
                                  : 4)) + 1,
                            ),
                          }))
                        }
                      >
                        +
                      </button>
                    </div>
                  </label>
                )}

                <div className="mlbSimParam">
                  <span>{L('敌甲', 'Armor')}</span>
                  <div className="mlbSimChips">
                    {[0, 1000, 2700].map(val => {
                      const active =
                        (resolved.statSummary?.kind === 'weapon'
                          ? resolved.statSummary.enemyArmor ?? 2700
                          : 2700) === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          className={`mlbMiniChip ${active ? 'is-active' : ''}`}
                          onClick={() =>
                            onUpdateDraftOptions(prev => ({ ...prev, enemyArmor: val }))
                          }
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {hoverDiff && hoverDiff.items.length > 0 && (
          <div className="mlbHoverDiffCard" role="status">
            <div className="mlbHoverDiffHead">
              <span>{L('悬停预演', 'Preview')}</span>
              <strong>{hoverDiff.modName}</strong>
            </div>
            <div className="mlbHoverDiffGrid">
              {hoverDiff.items.slice(0, 4).map(item => (
                <div key={item.key} className={`mlbHoverDiffRow is-${item.tone}`}>
                  <span>{en ? item.labelEn : item.labelZh}</span>
                  <strong>
                    {item.deltaText}
                    {item.pctText ? ` (${item.pctText})` : ''}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}

        {(installedShards.length > 0 ||
          (resolved.draft.customShards && resolved.draft.customShards.length > 0) ||
          (model.kind === 'warframe' && onUpdateDraftOptions)) && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('执刑官源力石', 'Archon Shards')}</span>
              <div className="mlbHeaderGroup">
                <span>
                  {resolved.draft.customShards
                    ? `${resolved.draft.customShards.length}/5`
                    : `${installedShards.length}/5`}
                </span>
                {onUpdateDraftOptions && model.kind === 'warframe' && (
                  <button
                    type="button"
                    className="mlbMiniChip"
                    onClick={() => setShardEditorOpen(v => !v)}
                  >
                    {shardEditorOpen ? L('完成', 'Done') : L('编辑', 'Edit')}
                  </button>
                )}
              </div>
            </div>

            {resolved.draft.customShards && resolved.draft.customShards.length > 0 ? (
              <div className="mlbShardsRow">
                {resolved.draft.customShards.map((sh, idx) => {
                  const preset = CUSTOM_SHARD_PRESETS.find(
                    p => p.color === sh.color && p.effectKey === sh.effectKey,
                  );
                  return (
                    <span key={idx} className="mlbShardPip">
                      <i
                        className="mlbShardDiamond"
                        style={{ background: SHARD_COLOR_HEX[sh.color] ?? '#c084fc' }}
                      />
                      <span>
                        {sh.tau ? '★ ' : ''}
                        {preset ? (en ? preset.en : preset.zh) : sh.effectKey}
                      </span>
                      {shardEditorOpen && onUpdateDraftOptions && (
                        <>
                          <button
                            type="button"
                            className="mlbTinyBtn"
                            title={L('切换陶融', 'Toggle Tauforged')}
                            onClick={() =>
                              onUpdateDraftOptions(prev => ({
                                ...prev,
                                customShards: (prev.customShards ?? []).map((s, i) =>
                                  i === idx ? { ...s, tau: !s.tau } : s,
                                ),
                              }))
                            }
                          >
                            ★
                          </button>
                          <button
                            type="button"
                            className="mlbTinyBtn"
                            aria-label={L('移除', 'Remove')}
                            onClick={() =>
                              onUpdateDraftOptions(prev => ({
                                ...prev,
                                customShards: (prev.customShards ?? []).filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            <X size={10} />
                          </button>
                        </>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : installedShards.length > 0 ? (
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
            ) : null}

            {shardEditorOpen && onUpdateDraftOptions && (
              <div className="mlbShardPicker">
                {(resolved.draft.customShards?.length ?? 0) < 5 && (
                  <div className="mlbSimChips">
                    {CUSTOM_SHARD_PRESETS.map(p => (
                      <button
                        key={`${p.color}-${p.effectKey}`}
                        type="button"
                        className="mlbMiniChip"
                        onClick={() =>
                          onUpdateDraftOptions(prev => {
                            const list = prev.customShards ?? [];
                            if (list.length >= 5) return prev;
                            return {
                              ...prev,
                              customShards: [
                                ...list,
                                { color: p.color, tau: true, effectKey: p.effectKey },
                              ],
                            };
                          })
                        }
                      >
                        <Plus size={9} /> {en ? p.en : p.zh}
                      </button>
                    ))}
                  </div>
                )}
                {resolved.draft.customShards && resolved.draft.customShards.length > 0 && (
                  <button
                    type="button"
                    className="mlbMiniChip"
                    onClick={() =>
                      onUpdateDraftOptions(prev => ({ ...prev, customShards: null }))
                    }
                  >
                    {L('恢复快照源力石', 'Use Snapshot Shards')}
                  </button>
                )}
              </div>
            )}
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
                <span>
                  {secondaryHero?.sublabel || primaryHero?.sublabel || ''}
                  {model.dotDpsIndex && model.dotDpsIndex > 0
                    ? ` · DoT ${Math.round(model.dotDpsIndex).toLocaleString('en-US')}`
                    : ''}
                </span>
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

        {model.damageBreakdown && model.damageBreakdown.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('伤害构成与触发', 'Damage & Proc Breakdown')}</span>
            </div>
            <div className="mlbBreakdownList">
              {model.damageBreakdown.slice(0, 6).map(slice => {
                const key = slice.type.trim().toLowerCase();
                const meta = ELEMENT_LABELS[key];
                return (
                  <div key={slice.type} className="mlbBreakdownRow">
                    <div className="mlbBreakdownHead">
                      <span className={`mlbBreakdownType ${meta ? meta.cls : ''}`}>
                        {meta ? (en ? meta.en : meta.zh) : slice.type}
                      </span>
                      <span className="mlbBreakdownNums">
                        <strong>{slice.damage.toLocaleString('en-US')}</strong>
                        <small>{slice.sharePct}%</small>
                        {slice.procsPerSecond > 0 && (
                          <small className="is-proc">{slice.procsPerSecond}/s</small>
                        )}
                      </span>
                    </div>
                    <div className="mlbStatBar">
                      <div
                        className={`mlbStatBarFill mlbBreakdownFill ${meta ? meta.cls : ''}`}
                        style={{
                          transform: `scaleX(${Math.min(1, Math.max(0.03, slice.sharePct / 100))})`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {model.abilities && model.abilities.length > 0 && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('技能与 Helminth 移植', 'Abilities & Helminth')}</span>
              {resolved.equipment.exalted && resolved.equipment.exalted.length > 0 && onJumpToEquipmentId && (
                <button
                  type="button"
                  className="mlbMiniChip is-active"
                  onClick={() => onJumpToEquipmentId(resolved.equipment.exalted![0])}
                >
                  {L('显赫武器', 'Exalted')}
                </button>
              )}
            </div>
            <div className="mlbAbilityList">
              {model.abilities.map(ab => {
                const slotIdx = ab.slotIndex as 0 | 1 | 2 | 3;
                const displayName = ab.replacedByHelminth
                  ? en
                    ? ab.helminthName || ab.name
                    : ab.helminthNameZh || ab.helminthName || ab.name
                  : ab.name;
                return (
                  <div
                    key={ab.slotIndex}
                    className={`mlbAbilityRow ${ab.replacedByHelminth ? 'is-helminth' : ''}`}
                  >
                    <div className="mlbAbilityMain">
                      <span className="mlbAbilityIdx">{ab.slotIndex + 1}</span>
                      <div className="mlbAbilityInfo">
                        <strong>
                          {displayName}
                          {ab.replacedByHelminth && (
                            <em className="mlbHelminthTag">Helminth</em>
                          )}
                        </strong>
                        {ab.moddedEnergyCost !== undefined && (
                          <small>
                            {ab.baseEnergyCost !== undefined && ab.baseEnergyCost !== ab.moddedEnergyCost
                              ? `${ab.baseEnergyCost} → ${ab.moddedEnergyCost}`
                              : ab.moddedEnergyCost}{' '}
                            {L('能量', 'Energy')}
                          </small>
                        )}
                      </div>
                      {onUpdateDraftOptions && (
                        <button
                          type="button"
                          className="mlbMiniChip"
                          onClick={() =>
                            setHelminthOpenSlot(prev => (prev === slotIdx ? null : slotIdx))
                          }
                        >
                          {ab.replacedByHelminth ? L('更换', 'Swap') : L('移植', 'Subsume')}
                        </button>
                      )}
                    </div>
                    {helminthOpenSlot === slotIdx && onUpdateDraftOptions && (
                      <div className="mlbHelminthPicker">
                        {ab.replacedByHelminth && (
                          <button
                            type="button"
                            className="mlbMiniChip"
                            onClick={() => {
                              onUpdateDraftOptions(prev => ({ ...prev, helminth: null }));
                              setHelminthOpenSlot(null);
                            }}
                          >
                            {L('还原原技能', 'Restore Original')}
                          </button>
                        )}
                        {HELMINTH_SUBSUME_ABILITIES.map(h => (
                          <button
                            key={h.name}
                            type="button"
                            className={`mlbMiniChip ${ab.helminthName === h.name ? 'is-active' : ''}`}
                            onClick={() => {
                              const nextHelminth: LoadoutHelminthConfig = {
                                replacedSlot: slotIdx,
                                abilityName: h.name,
                                abilityNameZh: h.zh,
                              };
                              onUpdateDraftOptions(prev => ({ ...prev, helminth: nextHelminth }));
                              setHelminthOpenSlot(null);
                            }}
                          >
                            {en ? h.name : h.zh}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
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

        {onUpdateDraftOptions && (
          <div className="mlbStatSection">
            <div className="mlbStatSectionHead">
              <span>{L('标签与配卡说明', 'Tags & Guide')}</span>
              <button
                type="button"
                className="mlbMiniChip"
                onClick={() => setNotesOpen(v => !v)}
              >
                {notesOpen ? L('收起', 'Hide') : L('展开', 'Edit')}
              </button>
            </div>
            {(resolved.draft.tags?.length ?? 0) > 0 && !notesOpen && (
              <div className="mlbSimChips">
                {resolved.draft.tags!.map(tag => (
                  <span key={tag} className="mlbMetaChip">
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {notesOpen && (
              <div className="mlbNotesBox">
                <div className="mlbSimChips">
                  {BUILD_TAG_PRESETS.map(t => {
                    const active = Boolean(resolved.draft.tags?.includes(t.id));
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`mlbMiniChip ${active ? 'is-active' : ''}`}
                        onClick={() =>
                          onUpdateDraftOptions(prev => {
                            const cur = prev.tags ?? [];
                            const next = cur.includes(t.id)
                              ? cur.filter(x => x !== t.id)
                              : [...cur, t.id];
                            return { ...prev, tags: next };
                          })
                        }
                      >
                        {en ? t.en : t.zh}
                      </button>
                    );
                  })}
                </div>
                <textarea
                  className="mlbNotesTextarea"
                  rows={3}
                  value={resolved.draft.notes ?? ''}
                  placeholder={L('记录手法、配卡思路或适用场景…', 'Rotation, synergies, or usage notes…')}
                  onChange={e =>
                    onUpdateDraftOptions(prev => ({ ...prev, notes: e.target.value }))
                  }
                />
              </div>
            )}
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
