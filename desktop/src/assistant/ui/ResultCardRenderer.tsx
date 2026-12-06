import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  PictureInPicture2,
  Plus,
} from 'lucide-react';
import { memo, useId, useState } from 'react';
import type { AssistantResultCard, RivenRollEvaluation } from '../../assistantConfigModel';
import type {
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
} from '../../assistantModel';
import MarketPlanCard from '../../MarketPlanCard';
import { marketSubtypeLabel } from '../../marketSpecial';
import AppActionProposalCard from './AppActionProposalCard';
import BuildLoadoutCard from './BuildLoadoutCard';
import MissingPurchaseCard from './MissingPurchaseCard';
import ToolForgeVerificationCard from './ToolForgeVerificationCard';
import WebSearchCard from './WebSearchCard';
import WidgetSandboxCard from './WidgetSandboxCard';
import {
  APP_OPEN_ITEM_DETAIL_EVENT,
  buildAppActionProposalPlan,
} from '../appCapabilitiesModel';
import { createAppCapabilitiesHooks } from '../appHooksRuntime';
import { executeSemanticUiAction } from '../agentNative/semanticUiRuntime';
import {
  reverifyCustomTool,
  reverifyStandingWatcher,
  setCustomToolFlags,
  verifyAndSaveCustomTool,
  verifyAndSaveStandingWatcher,
} from '../agentNative/toolForgeRuntime';
import { resolveDirectStagedAction } from '../agentNative/widgetSandboxModel';
import type {
  StagedUiOrAppAction,
  StandingWatcherEventKind,
  ToolVerificationCase,
} from '../agentNative/contractsModel';

export type ResultCardRendererProps = {
  card: AssistantResultCard;
  en: boolean;
  accountScope?: string;
  onCloseDrawer: () => void;
  onOpenWiki: (url: string) => void;
  onOpenExternal?: (url: string) => void;
  onOpenTrade: (target: AssistantMarketTradeTarget) => void;
  onQuickNavigate: (target: AssistantNavigateTarget) => void;
  onFocusTodo: (todoId?: string, readyOnly?: boolean) => void;
  onOpenHud: () => void;
  onAddFavorites?: (itemIds: string[]) => Promise<void> | void;
  onExecuteStagedAction?: (action: StagedUiOrAppAction) => Promise<boolean | void> | boolean | void;
  onQuickPrompt?: (prompt: string) => void;
  onAskFollowUp?: (prompt: string) => void;
  onCardStateChange?: (cardId: string, patch: Partial<AssistantResultCard>) => void;
};

function InlinePriceSparkline({
  points,
  label,
}: {
  points: readonly number[];
  label: string;
}) {
  const gradId = useId();
  if (points.length < 2) return null;
  const w = 112;
  const h = 28;
  const pad = 3;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1, max - min);
  const coords = points.map((val, idx) => {
    const x = pad + (idx / Math.max(1, points.length - 1)) * (w - pad * 2);
    const y = h - pad - ((val - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const linePath = coords.join(' ');
  const areaPath = `${pad},${h - pad} ${linePath} ${w - pad},${h - pad}`;
  const trendUp = points[points.length - 1] >= points[0];
  const strokeColor = trendUp ? 'var(--cmd-mint, #34d399)' : 'var(--cmd-gold, #e5b869)';

  return (
    <svg
      className="ordisSparklineSvg"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon points={areaPath} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePath}
      />
    </svg>
  );
}

function renderRivenColumn(roll: RivenRollEvaluation, isWinner: boolean, en: boolean) {
  return (
    <div className={`ordisRivenCol${isWinner ? ' is-winner' : ''}`}>
      <div className="ordisRivenColHead">
        <strong>{roll.label}</strong>
        <div className="cmdPillRow">
          <span className={`cmdPillMicro cmdTabular ${isWinner ? 'is-mint' : 'is-gold'}`}>
            {roll.grade} · {roll.score}
          </span>
          {roll.harmlessNegative && (
            <span className="cmdPillMicro is-mint">
              {en ? 'Harmless Neg' : '无伤负'}
            </span>
          )}
        </div>
      </div>
      <div className="ordisRivenStatList">
        {roll.breakdown.map((s, idx) => (
          <div key={`${s.stat}-${idx}`} className={`ordisRivenStatRow is-${s.verdict} cmdTabular`}>
            <span>
              {s.value > 0 ? `+${s.value}` : s.value}% {s.stat}
            </span>
            <span className="ordisRivenStatImpact">
              {s.impact >= 0 ? `+${s.impact}` : s.impact}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ResultCardRenderer({
  card,
  en,
  accountScope,
  onCloseDrawer,
  onOpenWiki,
  onOpenExternal,
  onOpenTrade,
  onQuickNavigate,
  onFocusTodo,
  onOpenHud,
  onAddFavorites,
  onExecuteStagedAction,
  onQuickPrompt,
  onAskFollowUp,
  onCardStateChange,
}: ResultCardRendererProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [favoritedLocal, setFavoritedLocal] = useState(false);

  const handleCopyText = (key: string, text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(curr => (curr === key ? null : curr)), 1500);
      })
      .catch(() => {});
  };

  if (card.kind === 'todo_action') {
    const isReady = card.status === 'ready';
    const badge = en ? card.badgeEn : card.badgeZh;
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/tick.png" alt="" />
              <strong>{card.title}</strong>
              {badge && (
                <span className={`cmdPillMicro ${isReady ? 'is-mint' : 'is-slate'}`}>{badge}</span>
              )}
            </div>
            {card.detail && <p className="cmdBentoSub">{card.detail}</p>}
          </div>
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => onFocusTodo(card.todoId, false)}
            >
              {L('查看清单', 'View Todo')}
            </button>
            <button
              type="button"
              className="cmdGhostCardBtn is-accent"
              onClick={onOpenHud}
            >
              <PictureInPicture2 size={12} />
              <span>{L('置顶 HUD', 'Pin HUD')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'wiki') {
    return (
      <div className="cmdBentoCard is-accent">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <ExternalLink size={13} className="cmdMintIcon" />
              <strong>{card.title}</strong>
              {card.opened && (
                <span className="cmdPillMicro is-mint">{L('已打开', 'Opened')}</span>
              )}
            </div>
            {card.subtitle && <p className="cmdBentoSub">{card.subtitle}</p>}
          </div>
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => onOpenWiki(card.url)}
            >
              <span>{card.provider === 'huiji' ? L('灰机 Wiki', 'Huiji') : 'Wiki'}</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'item_inspect') {
    const displayName = en
      ? card.name || card.zh || card.itemId
      : card.zh && card.zh !== card.name
        ? `${card.zh} · ${card.name}`
        : card.zh || card.name;
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              {card.favorite && <img className="cmdAssetIcon is-xs" src="/reference/ui/star2.png" alt="" />}
              <strong>{displayName}</strong>
            </div>
            <div className="cmdPillRow">
              {card.price !== null && (
                <span className="cmdPillMicro is-gold cmdTabular">{card.price}p</span>
              )}
              {card.owned !== null && (
                <span className="cmdPillMicro is-slate cmdTabular">×{card.owned}</span>
              )}
              {card.mastered === true && (
                <span className="cmdPillMicro is-mint">{L('已精通', 'Mastered')}</span>
              )}
              {card.vaulted === true && (
                <span className="cmdPillMicro is-muted">{L('入库', 'Vaulted')}</span>
              )}
            </div>
          </div>
          <div className="cmdBentoRow">
            <span className="cmdBentoSub cmdTabular">
              {[
                card.category,
                card.relicCount > 0
                  ? L(`${card.relicCount} 个关联遗物`, `${card.relicCount} relics`)
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <div className="cmdBentoActions">
              {onAddFavorites && !(card.favorite || favoritedLocal) && (
                <button
                  type="button"
                  className="cmdGhostCardBtn"
                  onClick={() => {
                    void Promise.resolve(onAddFavorites([card.itemId]))
                      .then(() => setFavoritedLocal(true))
                      .catch(() => {});
                  }}
                >
                  <img className="cmdAssetIcon is-xs" src="/reference/ui/star2.png" alt="" />
                  <span>{L('收藏', 'Favorite')}</span>
                </button>
              )}
              {onQuickPrompt && (
                <button
                  type="button"
                  className="cmdGhostCardBtn"
                  onClick={() =>
                    onQuickPrompt(
                      L(
                        `帮我把「${card.zh || card.name}」加入战术待办清单`,
                        `Add "${card.name}" to my tactical TodoList`,
                      ),
                    )
                  }
                >
                  <Plus size={12} />
                  <span>{L('加待办', 'Todo')}</span>
                </button>
              )}
              <button
                type="button"
                className="cmdGhostCardBtn"
                title={L('复制物品名称', 'Copy item name')}
                onClick={() => handleCopyText(`item:${card.itemId}`, en ? card.name : card.zh || card.name)}
              >
                {copiedKey === `item:${card.itemId}` ? <Check size={12} className="cmdMintIcon" /> : <Copy size={12} />}
                <span>{copiedKey === `item:${card.itemId}` ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
              </button>
              {card.tradeTarget && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-accent"
                  onClick={() => onOpenTrade(card.tradeTarget!)}
                >
                  <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
                  <span>{L('交易', 'Trade')}</span>
                </button>
              )}
              {card.wikiUrl && (
                <button
                  type="button"
                  className="cmdGhostCardBtn"
                  onClick={() => onOpenWiki(card.wikiUrl!)}
                >
                  <span>Wiki</span>
                  <ArrowUpRight size={12} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'farm_route') {
    return (
      <div className={'cmdBentoCard ' + (card.suggested ? 'is-mint' : 'is-slate')}>
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/galaxy.png" alt="" />
              <strong>{card.location}</strong>
              {card.rotation && <span className="cmdPillMicro is-slate">{card.rotation}</span>}
            </div>
            <div className="cmdPillRow">
              {card.combinedChance !== null && (
                <span className="cmdPillMicro is-mint cmdTabular">
                  {(card.combinedChance * 100).toFixed(1)}%
                </span>
              )}
              <span className="cmdPillMicro is-gold cmdTabular">
                {L(`覆盖 ${card.targetCount} 项`, `${card.targetCount} targets`)}
              </span>
            </div>
          </div>
          {card.rewards.length > 0 && (
            <div className="cmdChipWrap">
              {card.rewards.map(r => (
                <span key={r.itemId} className="cmdRewardChip cmdTabular">
                  {en ? r.name : r.zh || r.name}
                  {r.missing > 0 ? ` ×${r.missing}` : ''}
                  {r.bestChance !== null ? ` (${(r.bestChance * 100).toFixed(1)}%)` : ''}
                </span>
              ))}
            </div>
          )}
          <div className="cmdBentoActions">
            {onQuickPrompt && (
              <button
                type="button"
                className="cmdGhostCardBtn"
                onClick={() =>
                  onQuickPrompt(
                    L(
                      `帮我把刷取路线「${card.location}」加入战术待办清单`,
                      `Add farming route "${card.location}" to my TodoList`,
                    ),
                  )
                }
              >
                <Plus size={12} />
                <span>{L('加入待办', 'Add Todo')}</span>
              </button>
            )}
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => handleCopyText(`route:${card.id}`, card.location)}
            >
              {copiedKey === `route:${card.id}` ? <Check size={12} className="cmdMintIcon" /> : <Copy size={12} />}
              <span>{copiedKey === `route:${card.id}` ? L('已复制', 'Copied') : L('复制节点', 'Copy Node')}</span>
            </button>
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => onQuickNavigate({ page: 'planner', view: 'farm-routes' })}
            >
              <span>{L('刷图规划', 'Planner')}</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'relic_plan') {
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/fissure.webp" alt="" />
              <strong>{card.name}</strong>
              {card.vaulted === true && (
                <span className="cmdPillMicro is-muted">{L('入库', 'Vaulted')}</span>
              )}
            </div>
            <div className="cmdPillRow">
              {card.owned !== null && (
                <span className="cmdPillMicro is-slate cmdTabular">×{card.owned}</span>
              )}
              {card.expectedPlatinum != null && (
                <span className="cmdPillMicro is-gold cmdTabular">
                  {card.expectedPlatinum.toFixed(1)}p
                </span>
              )}
              {card.expectedDucats != null && (
                <span className="cmdPillMicro is-mint cmdTabular">
                  {Math.round(card.expectedDucats)}D
                </span>
              )}
            </div>
          </div>
          {card.rewards.length > 0 && (
            <div className="cmdChipWrap">
              {card.rewards.map(r => (
                <span key={r.itemId} className="cmdRewardChip cmdTabular">
                  {en ? r.name : r.zh || r.name} · {r.chanceLabel}
                  {r.price != null ? ` · ${r.price}p` : ''}
                </span>
              ))}
            </div>
          )}
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => handleCopyText(`relic:${card.id}`, card.name)}
            >
              {copiedKey === `relic:${card.id}` ? <Check size={12} className="cmdMintIcon" /> : <Copy size={12} />}
              <span>{copiedKey === `relic:${card.id}` ? L('已复制', 'Copied') : L('复制遗物名', 'Copy Name')}</span>
            </button>
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => onQuickNavigate({ page: 'relic' })}
            >
              <span>{L('前往遗物页', 'Open Relics')}</span>
              <ArrowUpRight size={12} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'mastery_summary') {
    const pct = card.percent !== null ? Math.max(0, Math.min(100, card.percent)) : null;
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/mastered_laurel.png" alt="" />
              <strong className="cmdTabular">
                {card.masteryRank !== null
                  ? `MR ${card.masteryRank}`
                  : L('精通段位分析', 'Mastery Analysis')}
              </strong>
              {pct !== null && (
                <span className="cmdPillMicro is-mint cmdTabular">{pct.toFixed(1)}%</span>
              )}
            </div>
            {card.remainingXp !== null && (
              <span className="cmdBentoSub cmdTabular">
                {L(
                  `距下段 ${card.remainingXp.toLocaleString()} XP`,
                  `${card.remainingXp.toLocaleString()} XP left`,
                )}
              </span>
            )}
          </div>
          {pct !== null && (
            <div className="cmdKpiTrack" aria-hidden="true">
              <div className="cmdKpiFill" style={{ width: `${pct}%` }} />
            </div>
          )}
          {card.highlights.length > 0 && (
            <div className="cmdChipWrap">
              {card.highlights.map(h => (
                <span key={`${h.group}:${h.itemId}`} className="cmdRewardChip cmdTabular">
                  {en ? h.name : h.zh || h.name} · {h.detail}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (card.kind === 'valuation_summary') {
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/platinum.png" alt="" />
              <strong>{L('库存估值快照', 'Inventory Valuation')}</strong>
            </div>
            <div className="cmdPillRow">
              {card.completeSetsTotal !== null && (
                <span className="cmdPillMicro is-gold cmdTabular">
                  {L(`齐套 ${card.completeSetsTotal}p`, `Sets ${card.completeSetsTotal}p`)}
                </span>
              )}
              {card.duplicatesOnlyTotal !== null && (
                <span className="cmdPillMicro is-mint cmdTabular">
                  {L(`多余 ${card.duplicatesOnlyTotal}p`, `Dupes ${card.duplicatesOnlyTotal}p`)}
                </span>
              )}
            </div>
          </div>
          {card.topHighlights.length > 0 && (
            <div className="cmdChipWrap">
              {card.topHighlights.map((h, i) => (
                <span key={`${h.label}-${i}`} className="cmdRewardChip cmdTabular">
                  {h.label} · {h.valueLabel}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (card.kind === 'daily_priority') {
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/Sortie_b.webp" alt="" />
              <strong>{card.title}</strong>
            </div>
            {card.detail && <p className="cmdBentoSub">{card.detail}</p>}
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'market_plan') {
    return (
      <MarketPlanCard
        card={card}
        en={en}
        onCloseDrawer={onCloseDrawer}
        onCardStateChange={
          onCardStateChange ? patch => onCardStateChange(card.id, patch) : undefined
        }
        onAskFollowUp={onAskFollowUp}
      />
    );
  }

  if (card.kind === 'market_book') {
    const displayName = en
      ? card.nameEn || card.slug
      : card.nameZh && card.nameZh !== card.nameEn
        ? `${card.nameZh} · ${card.nameEn}`
        : card.nameZh || card.nameEn;
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
              <strong>{displayName}</strong>
              {card.rank !== undefined && (
                <span className="cmdPillMicro is-muted cmdTabular">R{card.rank}</span>
              )}
              {card.subtype && (
                <span className="cmdPillMicro is-muted">
                  {en ? card.subtype : marketSubtypeLabel(card.subtype)}
                </span>
              )}
              <span className="cmdBentoSub">
                {card.platform.toUpperCase()} · {L(`卖 ${card.totalIngameSellers} / 买 ${card.totalIngameBuyers}`, `${card.totalIngameSellers}S / ${card.totalIngameBuyers}B`)}
              </span>
            </div>
            <div className="cmdBentoActions">
              {card.priceSparkline && card.priceSparkline.length >= 2 && (
                <InlinePriceSparkline
                  points={card.priceSparkline}
                  label={L(`${displayName} 盘口价位曲线`, `${displayName} orderbook price sparkline`)}
                />
              )}
              {onQuickPrompt && card.suggestedCompetitiveSell !== null && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-gold"
                  onClick={() =>
                    onQuickPrompt(
                      L(
                        `帮我为「${card.nameZh || card.nameEn}」(${card.slug}) 生成一条 ${card.suggestedCompetitiveSell}p 的 WM 卖单草稿确认卡`,
                        `Draft a Warframe.market sell order confirmation card for "${card.nameEn}" (${card.slug}) at ${card.suggestedCompetitiveSell}p`,
                      ),
                    )
                  }
                >
                  <img className="cmdAssetIcon is-xs" src="/reference/ui/platinum.png" alt="" />
                  <span>{L('草拟卖单', 'Draft Sell')}</span>
                </button>
              )}
              <button
                type="button"
                className="cmdGhostCardBtn"
                onClick={() => handleCopyText(`book:${card.id}`, en ? card.nameEn : card.nameZh || card.nameEn)}
              >
                {copiedKey === `book:${card.id}` ? <Check size={12} className="cmdMintIcon" /> : <Copy size={12} />}
                <span>{copiedKey === `book:${card.id}` ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
              </button>
              {card.tradeTarget && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-accent"
                  onClick={() => onOpenTrade(card.tradeTarget!)}
                >
                  <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
                  <span>{L('打开盘口', 'Open Book')}</span>
                </button>
              )}
            </div>
          </div>
          <div className="cmdMetricStrip cmdTabular">
            <div className="cmdMetricItem">
              <span className="cmdMetricLabel">{L('最低卖价', 'Lowest Sell')}</span>
              <span className="cmdMetricVal">
                {card.lowestIngameSell !== null ? `${card.lowestIngameSell}p` : '—'}
              </span>
            </div>
            <div className="cmdMetricItem">
              <span className="cmdMetricLabel">{L('最高买价', 'Highest Buy')}</span>
              <span className="cmdMetricVal is-mint">
                {card.highestIngameBuy !== null ? `${card.highestIngameBuy}p` : '—'}
              </span>
            </div>
            {card.spread !== null && (
              <div className="cmdMetricItem">
                <span className="cmdMetricLabel">{L('价差', 'Spread')}</span>
                <span className="cmdMetricVal">{card.spread}p</span>
              </div>
            )}
            {card.suggestedCompetitiveSell !== null && (
              <div className="cmdMetricItem">
                <span className="cmdMetricLabel">{L('建议卖价', 'Suggested')}</span>
                <span className="cmdMetricVal is-accent">{card.suggestedCompetitiveSell}p</span>
              </div>
            )}
            {card.owned !== null && (
              <div className="cmdMetricItem">
                <span className="cmdMetricLabel">{L('库存', 'Stock')}</span>
                <span className="cmdMetricVal">×{card.owned}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'aya_exchange') {
    const strategyLabel = (s: (typeof card.topPicks)[number]['bestStrategy']) =>
      s === 'radshare'
        ? L('4人光辉车', '4-man Radshare')
        : s === 'direct_sell'
          ? L('直卖核桃', 'Direct Sell')
          : s === 'intact_share'
            ? L('4人完整车', '4-man Intact')
            : L('留阿耶观望', 'Hold Aya');
    const summaryParts = [
      card.totalAya !== null ? L(`阿耶 ${card.totalAya}`, `${card.totalAya} Aya`) : null,
      card.maxRefinableRadiants !== null
        ? L(`可精炼 ${card.maxRefinableRadiants} 颗`, `${card.maxRefinableRadiants} Rad`)
        : null,
      card.bestTotalEstimatedPlatinum !== null
        ? `≈${Math.round(card.bestTotalEstimatedPlatinum)}p`
        : null,
    ].filter(Boolean);
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/prime.png" alt="" />
              <strong>{L('阿耶 → Prime 重生收益测算', 'Aya → Prime Resurgence Plan')}</strong>
              <span className="cmdBentoSub cmdTabular">
                {L(`剩余 ${card.rotationCountdown}`, `Ends ${card.rotationCountdown}`)}
              </span>
            </div>
            {summaryParts.length > 0 && (
              <div className="cmdInlineMetaRow cmdTabular">
                {summaryParts.join(' · ')}
              </div>
            )}
          </div>
          {card.topPicks.length > 0 && (
            <div className="cmdChipWrap">
              {card.topPicks.map(p => (
                <span key={p.relicBase} className="cmdRewardChip cmdTabular">
                  {p.relicBase} · {p.bestPlatPerAya.toFixed(1)}p/{L('阿耶', 'Aya')} ·{' '}
                  {strategyLabel(p.bestStrategy)}
                  {p.missingFavoriteCount > 0 ? ` · ★${p.missingFavoriteCount}` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (card.kind === 'action_notice') {
    return (
      <div className="cmdBentoCard">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              {card.actionKind === 'favorites' ? (
                <img className="cmdAssetIcon is-xs" src="/reference/ui/star2.png" alt="" />
              ) : (
                <img className="cmdAssetIcon is-xs" src="/reference/ui/misc.png" alt="" />
              )}
              <strong>{card.title}</strong>
            </div>
            {card.detail && <p className="cmdBentoSub">{card.detail}</p>}
          </div>
          <div className="cmdBentoActions">
            {card.tradeTarget && (
              <button
                type="button"
                className="cmdGhostCardBtn is-accent"
                onClick={() => onOpenTrade(card.tradeTarget!)}
              >
                <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
                <span>{L('交易', 'Trade')}</span>
              </button>
            )}
            {card.navigateTarget && (
              <button
                type="button"
                className="cmdGhostCardBtn"
                onClick={() => onQuickNavigate(card.navigateTarget!)}
              >
                <span>{L('前往', 'Go')}</span>
                <ArrowUpRight size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (card.kind === 'web_search') {
    return (
      <WebSearchCard
        card={card}
        en={en}
        onOpenWiki={onOpenWiki}
        onOpenExternal={onOpenExternal}
      />
    );
  }

  if (card.kind === 'build_loadout') {
    return (
      <BuildLoadoutCard
        loadout={card.loadout}
        warnings={card.warnings}
        accountScope={accountScope}
        initialAdopted={card.adopted}
        initialAdoptedDraftId={card.adoptedDraftId}
        onAdoptedChange={
          onCardStateChange
            ? (adopted, adoptedDraftId) =>
                onCardStateChange(card.id, {
                  adopted,
                  ...(adoptedDraftId ? { adoptedDraftId } : {}),
                })
            : undefined
        }
        en={en}
        onCloseDrawer={onCloseDrawer}
        onAddFavorites={onAddFavorites}
      />
    );
  }

  if (card.kind === 'missing_purchase') {
    return (
      <MissingPurchaseCard
        title={card.title}
        initialItems={card.items}
        initialPlayerPlatinum={card.playerPlatinum}
        en={en}
      />
    );
  }

  if (card.kind === 'app_action_proposal') {
    return (
      <AppActionProposalCard
        card={card}
        en={en}
        accountScope={accountScope}
        onCardStateChange={onCardStateChange}
        onAskFollowUp={onAskFollowUp}
      />
    );
  }

  if (card.kind === 'riven_compare') {
    const cmp = card.comparison;
    return (
      <div className="ordisCardScope cmdBentoCard is-gold">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/rivenIcon2.png" alt="" />
              <strong>
                {cmp.weapon} · {L('紫卡两洗对比评分', 'Riven Roll A/B Comparison')}
              </strong>
              {cmp.disposition !== undefined && (
                <span className="cmdPillMicro is-slate cmdTabular">
                  {L(`倾向 ${cmp.disposition.toFixed(2)}`, `Dispo ${cmp.disposition.toFixed(2)}`)}
                </span>
              )}
            </div>
            <span className="cmdPillMicro is-mint">
              {cmp.winner === 'tie'
                ? L('势均力敌', 'Close Tie')
                : cmp.winner === 'A'
                  ? L(`胜出：${cmp.rollA.label} (+${cmp.margin})`, `Winner: ${cmp.rollA.label} (+${cmp.margin})`)
                  : L(`胜出：${cmp.rollB.label} (+${cmp.margin})`, `Winner: ${cmp.rollB.label} (+${cmp.margin})`)}
            </span>
          </div>

          <div className="ordisRivenCompareGrid">
            {renderRivenColumn(cmp.rollA, cmp.winner === 'A', en)}
            {renderRivenColumn(cmp.rollB, cmp.winner === 'B', en)}
          </div>

          <p className="cmdBentoSub">{en ? cmp.summaryEn : cmp.summaryZh}</p>
        </div>
      </div>
    );
  }

  if (card.kind === 'widget_sandbox') {
    const promptHandler = onAskFollowUp ?? onQuickPrompt;
    return (
      <WidgetSandboxCard
        spec={card.spec}
        en={en}
        auditTrace={card.auditTrace}
        pinnedToPalette={card.pinnedToPalette}
        onNavigate={(page, view) =>
          onQuickNavigate({
            page: page as AssistantNavigateTarget['page'],
            ...(view ? { view } : {}),
          })
        }
        onOpenItemDetail={itemIdOrQuery => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent(APP_OPEN_ITEM_DETAIL_EVENT, {
                detail: { itemId: itemIdOrQuery, query: itemIdOrQuery },
              }),
            );
          }
        }}
        onStageAction={async action => {
          if (onExecuteStagedAction) {
            const handled = await onExecuteStagedAction(action);
            if (handled !== false) return;
          }
          const direct = resolveDirectStagedAction(action);
          if (direct.kind === 'navigate') {
            onQuickNavigate({
              page: direct.page as AssistantNavigateTarget['page'],
              ...(direct.view ? { view: direct.view } : {}),
            });
            return;
          }
          if (direct.kind === 'open_item') {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent(APP_OPEN_ITEM_DETAIL_EVENT, {
                  detail: {
                    ...(direct.itemId ? { itemId: direct.itemId } : {}),
                    query: direct.query,
                  },
                }),
              );
            }
            return;
          }
          if (direct.kind === 'add_favorites' && onAddFavorites) {
            await onAddFavorites(direct.itemIds);
            return;
          }
          if (direct.kind === 'focus_todo') {
            onFocusTodo(direct.todoId, direct.readyOnly);
            return;
          }
          if (direct.kind === 'open_hud') {
            onOpenHud();
            return;
          }
          if (direct.kind === 'semantic_ui') {
            const actRes = await executeSemanticUiAction(direct.request, {
              accountScope,
              navigate: route =>
                onQuickNavigate({
                  page: route.page as AssistantNavigateTarget['page'],
                  ...(route.view ? { view: route.view } : {}),
                }),
            });
            if (!actRes.ok) {
              throw new Error(en ? actRes.summaryEn : actRes.summaryZh);
            }
            return;
          }
          if (direct.kind === 'app_proposal') {
            const built = buildAppActionProposalPlan({
              accountScope,
              en,
              operations: [
                {
                  kind: direct.opKind,
                  ...(direct.targetId ? { targetId: direct.targetId } : {}),
                  label: en ? action.labelEn : action.labelZh,
                  payload: direct.payload,
                },
              ],
            });
            if (!built.ok || built.plan.operations.length === 0) {
              throw new Error(
                !built.ok
                  ? built.error
                  : en
                    ? `Unsupported staged action "${action.actionId}".`
                    : `不支持的暂存动作「${action.actionId}」。`,
              );
            }
            const capHooks = createAppCapabilitiesHooks({ accountScope });
            if (!capHooks.executeAppProposalOp) {
              throw new Error(
                en ? 'Direct action executor is unavailable.' : '当前上下文无法直接执行该操作。',
              );
            }
            const receipt = await capHooks.executeAppProposalOp(built.plan.operations[0]);
            if (!receipt.ok) {
              throw new Error(en ? receipt.messageEn : receipt.messageZh);
            }
            return;
          }
          if (!promptHandler) {
            throw new Error(
              en
                ? `No direct action handler registered for "${action.actionId}".`
                : `未注册动作「${action.actionId}」的直接执行器。`,
            );
          }
          promptHandler(
            en
              ? `Execute or propose staged action "${action.labelEn}" (${action.actionId})`
              : `请执行或发起确认暂存动作「${action.labelZh}」（${action.actionId}）`,
          );
        }}
        onAskFollowUp={promptHandler}
        onSaveAsTool={spec => {
          promptHandler?.(
            en
              ? `Forge and verify "${spec.titleEn}" via tool_forge and pin it to Ctrl+K.`
              : `请用 tool_forge 将「${spec.titleZh}」自验证并保存为 Ctrl+K 快捷工具。`,
          );
        }}
      />
    );
  }

  if (card.kind === 'tool_forge_verification') {
    const promptHandler = onAskFollowUp ?? onQuickPrompt;
    const rawCandidate = card.rawCandidateArgs;
    const forgeTarget = card.target;
    return (
      <ToolForgeVerificationCard
        target={forgeTarget}
        report={card.report}
        auditTrace={card.auditTrace}
        en={en}
        pinnedToPalette={card.pinnedToPalette}
        onRunTool={
          forgeTarget.kind === 'tool'
            ? () => {
                const name = forgeTarget.record.toolName;
                promptHandler?.(
                  en
                    ? `Run ${name} now and summarize the output.`
                    : `请立即调用 ${name} 并展示最新计算结果。`,
                );
              }
            : undefined
        }
        onTogglePin={
          forgeTarget.kind === 'tool'
            ? async nextPinned => {
                const updated = await setCustomToolFlags({
                  accountScope,
                  id: forgeTarget.record.id,
                  pinnedToPalette: nextPinned,
                });
                if (!updated) {
                  throw new Error(
                    en
                      ? `Custom tool "${forgeTarget.record.toolName}" could not be updated.`
                      : `未能更新自创工具「${forgeTarget.record.toolName}」的固定状态。`,
                  );
                }
                onCardStateChange?.(card.id, {
                  target: { kind: 'tool', record: updated },
                  pinnedToPalette: updated.pinnedToPalette,
                });
              }
            : undefined
        }
        onApproveTaintedSave={
          rawCandidate && card.report?.taintBlocked
            ? async () => {
                if (forgeTarget.kind === 'tool') {
                  const res = await verifyAndSaveCustomTool({
                    accountScope,
                    toolName: String(rawCandidate.toolName ?? forgeTarget.record.toolName),
                    titleZh: String(rawCandidate.titleZh ?? forgeTarget.record.titleZh),
                    titleEn: String(rawCandidate.titleEn ?? forgeTarget.record.titleEn),
                    description: String(rawCandidate.description ?? forgeTarget.record.description),
                    inputSchema:
                      rawCandidate.inputSchema && typeof rawCandidate.inputSchema === 'object'
                        ? rawCandidate.inputSchema
                        : { type: 'object', properties: {} },
                    sandboxCode: String(rawCandidate.sandboxCode ?? forgeTarget.record.sandboxCode),
                    verificationCases: Array.isArray(rawCandidate.verificationCases)
                      ? (rawCandidate.verificationCases as ToolVerificationCase[])
                      : [],
                    pinnedToPalette:
                      typeof rawCandidate.pinnedToPalette === 'boolean'
                        ? rawCandidate.pinnedToPalette
                        : true,
                    taintedByExternalData: true,
                    explicitUserApproval: true,
                  });
                  if (res.saved && res.record) {
                    onCardStateChange?.(card.id, {
                      target: { kind: 'tool', record: res.record },
                      report: res.report,
                      pinnedToPalette: res.record.pinnedToPalette,
                    });
                    return true;
                  }
                  onCardStateChange?.(card.id, { report: res.report });
                  throw new Error(
                    res.report.repairGuidance ||
                      (en
                        ? 'Custom tool verification failed and was not saved.'
                        : '自创工具核验未通过，未保存。'),
                  );
                } else {
                  const res = await verifyAndSaveStandingWatcher({
                    accountScope,
                    watcherName: String(rawCandidate.watcherName ?? forgeTarget.record.watcherName),
                    titleZh: String(rawCandidate.titleZh ?? forgeTarget.record.titleZh),
                    titleEn: String(rawCandidate.titleEn ?? forgeTarget.record.titleEn),
                    description: String(rawCandidate.description ?? forgeTarget.record.description),
                    triggerEvents: Array.isArray(rawCandidate.triggerEvents)
                      ? (rawCandidate.triggerEvents as StandingWatcherEventKind[])
                      : ['world_tick'],
                    conditionCode: String(rawCandidate.conditionCode ?? forgeTarget.record.conditionCode),
                    cooldownMs:
                      typeof rawCandidate.cooldownMs === 'number'
                        ? rawCandidate.cooldownMs
                        : forgeTarget.record.cooldownMs,
                    verificationCases: Array.isArray(rawCandidate.verificationCases)
                      ? (rawCandidate.verificationCases as ToolVerificationCase[])
                      : [],
                    taintedByExternalData: true,
                    explicitUserApproval: true,
                  });
                  if (res.saved && res.record) {
                    onCardStateChange?.(card.id, {
                      target: { kind: 'watcher', record: res.record },
                      report: res.report,
                    });
                    return true;
                  }
                  onCardStateChange?.(card.id, { report: res.report });
                  throw new Error(
                    res.report.repairGuidance ||
                      (en
                        ? 'Standing watcher verification failed and was not saved.'
                        : '常驻观察器核验未通过，未保存。'),
                  );
                }
              }
            : undefined
        }
        onReverify={async () => {
          if (forgeTarget.kind === 'tool') {
            const res = await reverifyCustomTool({
              accountScope,
              tool: forgeTarget.record,
            });
            onCardStateChange?.(card.id, {
              target: { kind: 'tool', record: res.record },
              report: res.report,
              pinnedToPalette: res.record.pinnedToPalette,
            });
          } else {
            const res = await reverifyStandingWatcher({
              accountScope,
              watcher: forgeTarget.record,
            });
            onCardStateChange?.(card.id, {
              target: { kind: 'watcher', record: res.record },
              report: res.report,
            });
          }
        }}
      />
    );
  }

  return null;
}

export default memo(ResultCardRenderer);
