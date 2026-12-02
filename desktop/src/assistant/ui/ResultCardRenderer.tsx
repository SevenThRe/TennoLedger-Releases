import {
  ArrowUpRight,
  Award,
  Coins,
  ExternalLink,
  Flame,
  ListChecks,
  MapPin,
  Package,
  PictureInPicture2,
  Sparkles,
  Star,
  Store,
  Zap,
} from 'lucide-react';
import { memo } from 'react';
import type { AssistantResultCard } from '../../assistantConfigModel';
import type {
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
} from '../../assistantModel';
import MarketPlanCard from '../../MarketPlanCard';
import { marketSubtypeLabel } from '../../marketSpecial';
import BuildLoadoutCard from './BuildLoadoutCard';
import MissingPurchaseCard from './MissingPurchaseCard';
import WebSearchCard from './WebSearchCard';

export type ResultCardRendererProps = {
  card: AssistantResultCard;
  en: boolean;
  accountScope?: string;
  onCloseDrawer: () => void;
  onOpenWiki: (url: string) => void;
  onOpenTrade: (target: AssistantMarketTradeTarget) => void;
  onQuickNavigate: (target: AssistantNavigateTarget) => void;
  onFocusTodo: (todoId?: string, readyOnly?: boolean) => void;
  onOpenHud: () => void;
  onAddFavorites?: (itemIds: string[]) => Promise<void> | void;
  onCardStateChange?: (cardId: string, patch: Partial<AssistantResultCard>) => void;
};

function ResultCardRenderer({
  card,
  en,
  accountScope,
  onCloseDrawer,
  onOpenWiki,
  onOpenTrade,
  onQuickNavigate,
  onFocusTodo,
  onOpenHud,
  onAddFavorites,
  onCardStateChange,
}: ResultCardRendererProps) {
  const L = (zh: string, english: string) => (en ? english : zh);

  if (card.kind === 'todo_action') {
    const isReady = card.status === 'ready';
    const tone = isReady ? 'is-mint' : card.status === 'completed' ? 'is-muted' : 'is-gold';
    const badge = en ? card.badgeEn : card.badgeZh;
    return (
      <div className={`cmdBentoCard ${tone}`}>
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <ListChecks size={14} className={isReady ? 'cmdMintIcon' : 'cmdGoldIcon'} />
              <strong>{card.title}</strong>
              {badge && (
                <span className={`cmdPillMicro ${isReady ? 'is-mint' : 'is-gold'}`}>{badge}</span>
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
              className="cmdGhostCardBtn is-gold"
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
    const accentTone =
      card.prime || card.favorite ? 'is-gold' : card.owned && card.owned > 0 ? 'is-mint' : 'is-slate';
    const displayName =
      card.zh && card.zh !== card.name
        ? en
          ? `${card.name} · ${card.zh}`
          : `${card.zh} · ${card.name}`
        : card.zh || card.name;
    return (
      <div className={`cmdBentoCard ${accentTone}`}>
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              {card.favorite && <Star size={13} className="cmdGoldIcon" />}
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
              {card.tradeTarget && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-gold"
                  onClick={() => onOpenTrade(card.tradeTarget!)}
                >
                  <Store size={12} />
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
              <MapPin size={13} className={card.suggested ? 'cmdMintIcon' : 'cmdMutedIcon'} />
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
        </div>
      </div>
    );
  }

  if (card.kind === 'relic_plan') {
    return (
      <div className={'cmdBentoCard ' + (card.favoriteMatch ? 'is-gold' : 'is-accent')}>
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <Flame size={13} className="cmdGoldIcon" />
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
        </div>
      </div>
    );
  }

  if (card.kind === 'mastery_summary') {
    const pct = card.percent !== null ? Math.max(0, Math.min(100, card.percent)) : null;
    return (
      <div className="cmdBentoCard is-gold">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <Award size={14} className="cmdGoldIcon" />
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
      <div className="cmdBentoCard is-gold">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <Coins size={14} className="cmdGoldIcon" />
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
    const tone = card.urgency === 'high' ? 'is-gold' : 'is-mint';
    return (
      <div className={`cmdBentoCard ${tone}`}>
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <Zap size={13} className={card.urgency === 'high' ? 'cmdGoldIcon' : 'cmdMintIcon'} />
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
      />
    );
  }

  if (card.kind === 'market_book') {
    const displayName =
      card.nameZh && card.nameZh !== card.nameEn
        ? en
          ? `${card.nameEn} · ${card.nameZh}`
          : `${card.nameZh} · ${card.nameEn}`
        : card.nameZh || card.nameEn;
    return (
      <div className="cmdBentoCard is-gold">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <Store size={13} className="cmdGoldIcon" />
              <strong>{displayName}</strong>
              {card.rank !== undefined && (
                <span className="cmdPillMicro is-slate cmdTabular">R{card.rank}</span>
              )}
              {card.subtype && (
                <span className="cmdPillMicro is-slate">
                  {en ? card.subtype : marketSubtypeLabel(card.subtype)}
                </span>
              )}
              <span className="cmdPillMicro is-muted">{card.platform.toUpperCase()}</span>
            </div>
            <div className="cmdBentoActions">
              {card.tradeTarget && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-gold"
                  onClick={() => onOpenTrade(card.tradeTarget!)}
                >
                  <Store size={12} />
                  <span>{L('打开盘口', 'Open Book')}</span>
                </button>
              )}
            </div>
          </div>
          <div className="cmdChipWrap cmdTabular">
            <span className="cmdPillMicro is-gold">
              {L('最低卖价', 'Lowest Sell')}:{' '}
              {card.lowestIngameSell !== null ? `${card.lowestIngameSell}p` : '—'}
            </span>
            <span className="cmdPillMicro is-mint">
              {L('最高买价', 'Highest Buy')}:{' '}
              {card.highestIngameBuy !== null ? `${card.highestIngameBuy}p` : '—'}
            </span>
            {card.spread !== null && (
              <span className="cmdPillMicro is-slate">
                {L('价差', 'Spread')}: {card.spread}p
              </span>
            )}
            {card.suggestedCompetitiveSell !== null && (
              <span className="cmdPillMicro is-accent">
                {L('建议卖价', 'Suggested')}: {card.suggestedCompetitiveSell}p
              </span>
            )}
            {card.owned !== null && (
              <span className="cmdPillMicro is-slate">
                {L('库存', 'Stock')} ×{card.owned}
              </span>
            )}
          </div>
          <p className="cmdBentoSub cmdTabular">
            {L(
              `游戏中卖家 ${card.totalIngameSellers} 位 · 游戏中买家 ${card.totalIngameBuyers} 位`,
              `${card.totalIngameSellers} in-game sellers · ${card.totalIngameBuyers} in-game buyers`,
            )}
          </p>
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
    return (
      <div className="cmdBentoCard is-gold">
        <div className="cmdBentoStack">
          <div className="cmdBentoRow">
            <div className="cmdBentoTitleLine">
              <Sparkles size={14} className="cmdGoldIcon" />
              <strong>{L('阿耶 → Prime 重生收益测算', 'Aya → Prime Resurgence Plan')}</strong>
              <span className="cmdPillMicro is-slate cmdTabular">
                {L(`轮换 ${card.rotationCountdown}`, `Ends ${card.rotationCountdown}`)}
              </span>
            </div>
            <div className="cmdPillRow">
              {card.totalAya !== null && (
                <span className="cmdPillMicro is-gold cmdTabular">
                  {L(`阿耶 ${card.totalAya}`, `${card.totalAya} Aya`)}
                </span>
              )}
              {card.maxRefinableRadiants !== null && (
                <span className="cmdPillMicro is-mint cmdTabular">
                  {L(`可精炼 ${card.maxRefinableRadiants} 颗`, `${card.maxRefinableRadiants} Rad`)}
                </span>
              )}
              {card.bestTotalEstimatedPlatinum !== null && (
                <span className="cmdPillMicro is-accent cmdTabular">
                  ≈{Math.round(card.bestTotalEstimatedPlatinum)}p
                </span>
              )}
            </div>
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
      <div className="cmdBentoCard is-mint">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              {card.actionKind === 'favorites' ? (
                <Star size={13} className="cmdGoldIcon" />
              ) : (
                <Package size={13} className="cmdMintIcon" />
              )}
              <strong>{card.title}</strong>
            </div>
            {card.detail && <p className="cmdBentoSub">{card.detail}</p>}
          </div>
          <div className="cmdBentoActions">
            {card.tradeTarget && (
              <button
                type="button"
                className="cmdGhostCardBtn is-gold"
                onClick={() => onOpenTrade(card.tradeTarget!)}
              >
                <Store size={12} />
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
    return <WebSearchCard card={card} en={en} onOpenWiki={onOpenWiki} />;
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

  return null;
}

export default memo(ResultCardRenderer);
