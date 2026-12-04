import React from 'react';
import { reportClientFault } from './clientDiagnostics';

export type AppErrorBoundaryVariant = 'root' | 'page' | 'subwindow';

export type AppErrorBoundaryProps = {
  scope: string;
  en?: boolean;
  variant?: AppErrorBoundaryVariant;
  resetKey?: string | number;
  onReturnBack?: () => void;
  children: React.ReactNode;
};

type AppErrorBoundaryState = {
  error: Error | null;
  componentStack: string;
  retryKey: number;
  copied: boolean;
};

function detectEnglish(propEn?: boolean): boolean {
  if (typeof propEn === 'boolean') return propEn;
  if (typeof document !== 'undefined') {
    const lang = (document.documentElement.lang || '').toLowerCase();
    if (lang) return lang.startsWith('en');
  }
  return false;
}

export default class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  state: AppErrorBoundaryState = {
    error: null,
    componentStack: '',
    retryKey: 0,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const stack = info.componentStack ?? '';
    this.setState({ componentStack: stack });
    reportClientFault('handled_error', error);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, componentStack: '', copied: false });
    }
  }

  componentWillUnmount(): void {
    if (this.copyTimer !== null) {
      clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({
      error: null,
      componentStack: '',
      retryKey: prev.retryKey + 1,
      copied: false,
    }));
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleCopyDiagnostic = (): void => {
    const { error, componentStack } = this.state;
    const payload = [
      `TennoLedger Error Diagnostic`,
      `Scope: ${this.props.scope} (${this.props.variant ?? 'page'})`,
      `Time: ${new Date().toISOString()}`,
      `Location: ${typeof location !== 'undefined' ? location.pathname + location.search : 'unknown'}`,
      `Error: ${error?.name || 'Error'}: ${error?.message || 'Unknown error'}`,
      error?.stack ? `Stack:\n${error.stack}` : '',
      componentStack ? `Component Stack:${componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(payload)
        .then(() => {
          this.setState({ copied: true });
          if (this.copyTimer !== null) clearTimeout(this.copyTimer);
          this.copyTimer = setTimeout(() => {
            this.copyTimer = null;
            this.setState({ copied: false });
          }, 1800);
        })
        .catch(() => {});
    }
  };

  render(): React.ReactNode {
    const { error, retryKey, copied } = this.state;
    if (!error) {
      return <React.Fragment key={retryKey}>{this.props.children}</React.Fragment>;
    }

    const en = detectEnglish(this.props.en);
    const L = (zh: string, english: string) => (en ? english : zh);
    const variant = this.props.variant ?? 'page';
    const title =
      variant === 'root'
        ? L('应用界面遇到意外错误', 'Application encountered an unexpected error')
        : variant === 'subwindow'
          ? L('浮窗组件渲染异常', 'Window widget encountered an error')
          : L('当前页面加载异常', 'This view encountered an error');

    return (
      <div
        className={`appErrorBoundary is-${variant}`}
        role="alert"
        aria-live="assertive"
        data-error-scope={this.props.scope}
      >
        <div className="appErrorBoundaryCard">
          <div className="appErrorBoundaryBadge">{this.props.scope}</div>
          <h2>{title}</h2>
          <p className="appErrorBoundaryMessage">
            {error.message || L('发生了未知渲染异常，你可以重试或复制诊断信息。', 'An unexpected rendering error occurred. You can retry or copy diagnostics.')}
          </p>
          <div className="appErrorBoundaryActions">
            <button type="button" className="primary" onClick={this.handleRetry}>
              {L('重试', 'Retry')}
            </button>
            <button type="button" onClick={this.handleReload}>
              {L('重新加载', 'Reload')}
            </button>
            <button
              type="button"
              className={'motionCopyBtn' + (copied ? ' is-copied' : '')}
              onClick={this.handleCopyDiagnostic}
            >
              {copied ? L('已复制诊断信息', 'Diagnostic copied') : L('复制诊断信息', 'Copy diagnostic')}
            </button>
            {this.props.onReturnBack && (
              <button type="button" onClick={this.props.onReturnBack}>
                {L('返回上一页', 'Go back')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
