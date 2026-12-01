import { ArrowUpRight, Check, Copy, Globe, WifiOff } from 'lucide-react';
import { useState } from 'react';
import type { AssistantWebSearchCard } from '../../assistantConfigModel.ts';
import { isSupportedWikiUrl } from '../../wiki.ts';
import './ordisCards.css';

type WebSearchCardProps = {
  card: AssistantWebSearchCard;
  en: boolean;
  onOpenWiki: (url: string) => void;
};

export default function WebSearchCard({ card, en, onOpenWiki }: WebSearchCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const handleOpenOrCopy = (url: string) => {
    if (isSupportedWikiUrl(url)) {
      onOpenWiki(url);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url).then(() => {
        setCopiedUrl(url);
        setTimeout(() => setCopiedUrl(prev => (prev === url ? null : prev)), 1800);
      });
    }
  };

  const layerLabel =
    card.usedLayer === 'relay'
      ? L('中转源', 'Relay')
      : card.usedLayer === 'advanced'
        ? L('自定义源', 'Custom')
        : L('内置公开源', 'Public');

  return (
    <div className="ordisCardScope cmdBentoCard is-accent ordisWebSearchCard">
      <div className="cmdBentoStack">
        <div className="cmdBentoRow">
          <div className="cmdBentoTitleLine">
            <Globe size={13} className="cmdMintIcon" />
            <strong>{L(`联网检索：${card.query}`, `Web Search: ${card.query}`)}</strong>
          </div>
          <div className="cmdPillRow">
            <span className="cmdPillMicro is-slate">{layerLabel}</span>
            <span className="cmdPillMicro is-mint cmdTabular">
              {L(`${card.results.length} 条`, `${card.results.length} hits`)}
            </span>
          </div>
        </div>

        {card.results.length > 0 && (
          <div className="ordisSearchList">
            {card.results.slice(0, 6).map((item, idx) => {
              const isWiki = isSupportedWikiUrl(item.url);
              const isCopied = copiedUrl === item.url;
              return (
                <div key={`${item.url}-${idx}`} className="ordisSearchItem">
                  <div className="ordisSearchItemHead">
                    <span className="ordisSearchSource">{item.source}</span>
                    <strong className="ordisSearchTitle">{item.title}</strong>
                    <button
                      type="button"
                      className="cmdGhostCardBtn"
                      onClick={() => handleOpenOrCopy(item.url)}
                      title={item.url}
                    >
                      {isWiki ? (
                        <>
                          <span>{L('打开', 'Open')}</span>
                          <ArrowUpRight size={11} />
                        </>
                      ) : isCopied ? (
                        <>
                          <Check size={11} />
                          <span>{L('已复制', 'Copied')}</span>
                        </>
                      ) : (
                        <>
                          <Copy size={11} />
                          <span>{L('复制链接', 'Copy URL')}</span>
                        </>
                      )}
                    </button>
                  </div>
                  {item.snippet && <p className="ordisSearchSnippet">{item.snippet}</p>}
                </div>
              );
            })}
          </div>
        )}

        {card.proxyHint === 'international_unreachable' && (
          <div className="ordisProxyHintBanner">
            <WifiOff size={12} />
            <span>
              {en
                ? card.noticeEn ??
                  'International sources timed out; showing domestic results. Enable system proxy to unlock more international builds.'
                : card.noticeZh ??
                  '海外社区源超时，已返回国内源结果；开启系统代理后可自动扩展更多海外配卡来源。'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
