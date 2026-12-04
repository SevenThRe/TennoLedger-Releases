import { Check, Copy } from 'lucide-react';
import { isValidElement, memo, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { native } from './api';
import { isSupportedWikiUrl } from './wiki';

function extractTextFromReactNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromReactNode).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextFromReactNode(node.props.children);
  }
  return '';
}

function CopyableCodePre({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    const raw = extractTextFromReactNode(children).replace(/\n$/, '');
    if (!raw || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(raw)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  return (
    <div className="ordisCodeBlockWrap">
      <button
        type="button"
        className="ordisCodeCopyBtn"
        aria-label={copied ? 'Copied code' : 'Copy code'}
        title={copied ? 'Copied' : 'Copy'}
        onClick={handleCopy}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        <span>{copied ? 'Copied' : 'Copy'}</span>
      </button>
      <pre>{children}</pre>
    </div>
  );
}

type MarkdownMessageProps = {
  content: string;
  onOpenWiki?: (url: string) => void;
  onLinkBlocked?: (url: string) => void;
};

function sanitizeHref(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function MarkdownMessage({
  content,
  onOpenWiki,
  onLinkBlocked,
}: MarkdownMessageProps) {
  const components = useMemo<Components>(
    () => ({
      table: ({ children, ...props }) => (
        <div className="cmdTableWrap">
          <table {...props}>{children}</table>
        </div>
      ),
      a: ({ href, children, ...props }) => {
        const safeHref = sanitizeHref(href);
        if (!safeHref) {
          return <span className="cmdMdPlainLink">{children}</span>;
        }
        const wikiSupported = isSupportedWikiUrl(safeHref);
        const activateLink = () => {
          if (wikiSupported && onOpenWiki) {
            onOpenWiki(safeHref);
            return;
          }
          if (!native && typeof window !== 'undefined') {
            window.open(safeHref, '_blank', 'noopener,noreferrer');
            return;
          }
          // In Tauri desktop, never navigate the webview directly to arbitrary external hosts.
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(safeHref).catch(() => {});
          }
          onLinkBlocked?.(safeHref);
        };
        if (native && !wikiSupported) {
          return (
            <button
              type="button"
              className="cmdMdLink"
              title={safeHref}
              onClick={activateLink}
            >
              {children}
            </button>
          );
        }
        return (
          <a
            {...props}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="cmdMdLink"
            onClick={event => {
              event.preventDefault();
              activateLink();
            }}
            onAuxClick={event => {
              if (native) {
                event.preventDefault();
                activateLink();
              }
            }}
          >
            {children}
          </a>
        );
      },
      img: ({ alt }) => <span className="cmdMdPlainLink">{alt || ''}</span>,
      pre: ({ children }) => <CopyableCodePre>{children}</CopyableCodePre>,
      code: ({ className, children, ...props }) => {
        const isBlock = typeof className === 'string' && className.includes('language-');
        if (isBlock) {
          return (
            <code className={className} {...props}>
              {children}
            </code>
          );
        }
        return (
          <code className="cmdMdInlineCode" {...props}>
            {children}
          </code>
        );
      },
    }),
    [onOpenWiki, onLinkBlocked],
  );

  return (
    <div className="cmdMarkdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default memo(MarkdownMessage);
