import type {
  SandboxDatasetName,
  StagedActionRiskTier,
  StagedUiOrAppAction,
  ToolVerificationCaseOutcome,
  ToolVerificationReport,
  WidgetSandboxSpec,
} from './contractsModel.ts';

export const WIDGET_IFRAME_SANDBOX_ATTR = 'allow-scripts' as const;

export const FORBIDDEN_IFRAME_SANDBOX_TOKENS = [
  'allow-same-origin',
  'allow-top-navigation',
  'allow-top-navigation-by-user-activation',
  'allow-top-navigation-to-custom-protocols',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-modals',
  'allow-forms',
  'allow-pointer-lock',
  'allow-Downloads',
  'allow-downloads',
] as const;

export const WIDGET_RPC_CHANNEL = 'tenno-widget-v1' as const;

export const WIDGET_CSP_CONTENT =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;" as const;

export const WIDGET_MIN_HEIGHT_PX = 120 as const;
export const WIDGET_MAX_HEIGHT_PX = 680 as const;
export const WIDGET_DEFAULT_HEIGHT_PX = 280 as const;

export const WIDGET_MAX_STRING_LEN = 2048 as const;
export const WIDGET_MAX_ITEM_QUERY_LEN = 256 as const;
export const WIDGET_MAX_ROUTE_SEGMENT_LEN = 64 as const;
export const WIDGET_MAX_ACTION_ID_LEN = 128 as const;
export const WIDGET_MAX_ACTION_LABEL_LEN = 240 as const;
export const WIDGET_MAX_ACTION_PAYLOAD_BYTES = 16_384 as const;
export const WIDGET_MAX_PAYLOAD_DEPTH = 6 as const;

export const DEFAULT_WIDGET_THEME_VARS: Readonly<Record<string, string>> = {
  '--bg': '#101623',
  '--surface': '#171e30',
  '--surface-elevated': '#20283e',
  '--border': 'rgba(255, 255, 255, 0.12)',
  '--text': '#eef2f9',
  '--muted': '#b8c2d6',
  '--accent': '#5923cb',
  '--cmd-mint': '#48c796',
  '--cmd-gold': '#e5b869',
  '--cmd-crimson': '#dc6868',
};

const VALID_RISK_TIERS = new Set<StagedActionRiskTier>([
  'ui_ephemeral',
  'local_reversible',
  'external_side_effect',
  'destructive',
]);

const RE_NONCE = /^[A-Za-z0-9_-]{8,128}$/;
const RE_ROUTE_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const RE_CSS_VAR_NAME = /^--[A-Za-z0-9_-]{1,64}$/;
const RE_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const RE_DANGEROUS_CSS_VALUE = /[;{}<>\\\r\n]|url\s*\(|@import|expression\s*\(/i;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type BuildWidgetSrcDocParams = {
  spec: WidgetSandboxSpec;
  themeVars?: Record<string, string>;
  lang: 'zh' | 'en';
  instanceNonce: string;
};

export type ValidatedWidgetHostMessage =
  | { type: 'resize'; height: number }
  | { type: 'navigate'; page: string; view?: string }
  | { type: 'open_item'; itemIdOrQuery: string }
  | { type: 'stage_action'; action: StagedUiOrAppAction }
  | { type: 'ask_ordis'; prompt: string };

export type WidgetMessageRejectionReason =
  | 'invalid_envelope'
  | 'wrong_channel'
  | 'invalid_expected_nonce'
  | 'nonce_mismatch'
  | 'unknown_type'
  | 'oversized_payload'
  | 'invalid_payload';

export type WidgetHostMessageValidationResult =
  | { ok: true; message: ValidatedWidgetHostMessage }
  | { ok: false; reason: WidgetMessageRejectionReason };

export type VerificationStageStatus = 'passed' | 'failed' | 'blocked' | 'skipped';

export type VerificationStagesSummary = {
  staticSafety: {
    status: 'passed' | 'failed';
    violationCount: number;
  };
  taintGuard: {
    status: 'passed' | 'blocked';
    taintBlocked: boolean;
  };
  liveContext: {
    status: VerificationStageStatus;
    passedCount: number;
    totalCount: number;
    outcomes: ToolVerificationCaseOutcome[];
  };
  emptyAccountResilience: {
    status: VerificationStageStatus;
    passedCount: number;
    totalCount: number;
    outcomes: ToolVerificationCaseOutcome[];
  };
};

export function isOpaqueWidgetSandboxAttr(attr: string): boolean {
  if (typeof attr !== 'string') return false;
  const tokens = attr
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length !== 1 || tokens[0] !== 'allow-scripts') {
    return false;
  }
  const lowered = new Set(tokens.map(t => t.toLowerCase()));
  for (const forbidden of FORBIDDEN_IFRAME_SANDBOX_TOKENS) {
    if (lowered.has(forbidden.toLowerCase())) {
      return false;
    }
  }
  return true;
}

export function assertOpaqueWidgetSandboxAttr(
  attr: string = WIDGET_IFRAME_SANDBOX_ATTR,
): typeof WIDGET_IFRAME_SANDBOX_ATTR {
  if (!isOpaqueWidgetSandboxAttr(attr)) {
    throw new Error(
      `Invalid widget iframe sandbox attribute "${attr}": must strictly equal "allow-scripts" to preserve opaque null origin.`,
    );
  }
  return WIDGET_IFRAME_SANDBOX_ATTR;
}

export function createWidgetInstanceNonce(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `tw-${cryptoObj.randomUUID()}`;
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (const b of bytes) {
      hex += b.toString(16).padStart(2, '0');
    }
    return `tw-${hex}`;
  }
  const fallback = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `tw-${fallback}`;
}

export function isValidInstanceNonce(value: unknown): value is string {
  return typeof value === 'string' && RE_NONCE.test(value);
}

export function clampWidgetHeight(
  heightPx: unknown,
  fallbackPx: number = WIDGET_DEFAULT_HEIGHT_PX,
): number {
  const safeFallback =
    typeof fallbackPx === 'number' && Number.isFinite(fallbackPx)
      ? Math.min(WIDGET_MAX_HEIGHT_PX, Math.max(WIDGET_MIN_HEIGHT_PX, Math.round(fallbackPx)))
      : WIDGET_DEFAULT_HEIGHT_PX;
  if (typeof heightPx !== 'number' || !Number.isFinite(heightPx)) {
    return safeFallback;
  }
  return Math.min(WIDGET_MAX_HEIGHT_PX, Math.max(WIDGET_MIN_HEIGHT_PX, Math.round(heightPx)));
}

export function sanitizeWidgetThemeVars(
  themeVars?: Record<string, string>,
): Record<string, string> {
  const resolved: Record<string, string> = { ...DEFAULT_WIDGET_THEME_VARS };
  if (!themeVars || typeof themeVars !== 'object') {
    return resolved;
  }
  for (const [rawKey, rawValue] of Object.entries(themeVars)) {
    if (!RE_CSS_VAR_NAME.test(rawKey)) continue;
    if (typeof rawValue !== 'string') continue;
    const trimmed = rawValue.trim();
    if (!trimmed || trimmed.length > 160) continue;
    if (RE_CONTROL_CHARS.test(trimmed) || RE_DANGEROUS_CSS_VALUE.test(trimmed)) continue;
    resolved[rawKey] = trimmed;
  }
  return resolved;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeInlineStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeInlineScriptContent(script: string): string {
  return script.replace(/<\/script/gi, '<\\/script');
}

function serializeSafeInlineJson(value: unknown): string {
  let raw = 'null';
  try {
    const serialized = JSON.stringify(value ?? null);
    if (typeof serialized === 'string') {
      raw = serialized;
    }
  } catch {
    raw = 'null';
  }
  return raw
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function sanitizeGuestHtmlBody(html: string): string {
  return html
    .replace(/<meta\b[^>]*http-equiv\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');
}

export function buildWidgetSrcDoc(params: BuildWidgetSrcDocParams): string {
  const { spec, themeVars, lang, instanceNonce } = params;
  if (!isValidInstanceNonce(instanceNonce)) {
    throw new Error('buildWidgetSrcDoc requires a valid instanceNonce.');
  }

  const resolvedVars = sanitizeWidgetThemeVars(themeVars);
  const cssCustomPropsLines = Object.entries(resolvedVars)
    .map(([key, val]) => `  ${key}: ${val};`)
    .join('\n');

  const baseCss = `:root {
${cssCustomPropsLines}
  --cmd-surface-base: var(--bg);
  --cmd-surface-panel: var(--surface);
  --cmd-line: var(--border);
  --cmd-text: var(--text);
  --cmd-text-secondary: var(--muted);
  --cmd-accent: var(--accent);
}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
  height: auto;
  background: transparent;
  color: var(--text);
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  font-size: 12.5px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
body {
  padding: 10px 12px;
  overflow-x: hidden;
}
.tabular-nums, .cmdTabular, table, input[type="number"], output {
  font-variant-numeric: tabular-nums;
}
button, input, select, textarea {
  font: inherit;
  color: var(--text);
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  cursor: pointer;
}
button:hover:not(:disabled) {
  border-color: var(--accent);
}
button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), select, textarea {
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg);
}
table {
  width: 100%;
  border-collapse: collapse;
}
th, td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
}
th {
  color: var(--muted);
  font-weight: 600;
  font-size: 11px;
}
code, pre {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
}`;

  const customCss = spec.css ? `\n${escapeInlineStyleContent(spec.css)}` : '';
  const safeNonceJson = serializeSafeInlineJson(instanceNonce);
  const safeInitialDataJson = serializeSafeInlineJson(spec.initialData ?? null);
  const safeLangJson = serializeSafeInlineJson(lang === 'en' ? 'en' : 'zh');
  const defaultHeight = clampWidgetHeight(spec.preferredHeight);

  const bridgeScript = `(function(g) {
  'use strict';
  var CHANNEL = '${WIDGET_RPC_CHANNEL}';
  var NONCE = ${safeNonceJson};
  var INITIAL_DATA = ${safeInitialDataJson};
  var LANG = ${safeLangJson};
  var MIN_H = ${WIDGET_MIN_HEIGHT_PX};
  var MAX_H = ${WIDGET_MAX_HEIGHT_PX};
  var DEFAULT_H = ${defaultHeight};
  var doc = g['document'];
  var parentWin = g['parent'];

  function clampHeight(value) {
    var num = typeof value === 'number' && Number.isFinite(value) ? Math.ceil(value) : DEFAULT_H;
    return Math.min(MAX_H, Math.max(MIN_H, num));
  }

  function postToHost(type, payload) {
    if (!parentWin || typeof parentWin.postMessage !== 'function') return;
    parentWin.postMessage({
      channel: CHANNEL,
      instanceNonce: NONCE,
      type: type,
      payload: payload
    }, '*');
  }

  var lastHeight = 0;
  function reportHeight(explicitHeight) {
    var measured = explicitHeight;
    if (typeof measured !== 'number' || !Number.isFinite(measured)) {
      var bodyEl = doc ? doc.body : null;
      var rootEl = doc ? doc.documentElement : null;
      if (bodyEl) {
        var rectH = typeof bodyEl.getBoundingClientRect === 'function'
          ? Math.ceil(bodyEl.getBoundingClientRect().height)
          : 0;
        measured = Math.max(bodyEl.scrollHeight || 0, bodyEl.offsetHeight || 0, rectH);
      } else if (rootEl) {
        measured = rootEl.scrollHeight || DEFAULT_H;
      } else {
        measured = DEFAULT_H;
      }
    }
    var clamped = clampHeight(measured);
    if (clamped !== lastHeight) {
      lastHeight = clamped;
      postToHost('resize', { height: clamped });
    }
    return clamped;
  }

  var api = Object.freeze({
    initialData: INITIAL_DATA,
    lang: LANG,
    navigate: function(page, view) {
      var payload = view === undefined
        ? { page: String(page == null ? '' : page) }
        : { page: String(page == null ? '' : page), view: String(view) };
      postToHost('navigate', payload);
    },
    openItem: function(itemIdOrQuery) {
      postToHost('open_item', { itemIdOrQuery: String(itemIdOrQuery == null ? '' : itemIdOrQuery) });
    },
    stageAction: function(action) {
      postToHost('stage_action', action);
    },
    askOrdis: function(prompt) {
      postToHost('ask_ordis', { prompt: String(prompt == null ? '' : prompt) });
    },
    reportHeight: reportHeight
  });

  Object.defineProperty(g, 'tennoWidget', {
    value: api,
    writable: false,
    configurable: false,
    enumerable: true
  });

  function attachAutoResize() {
    if (!doc) return;
    if (typeof g.ResizeObserver === 'function') {
      var observer = new g.ResizeObserver(function() {
        reportHeight();
      });
      if (doc.body) observer.observe(doc.body);
      else if (doc.documentElement) observer.observe(doc.documentElement);
    }
    reportHeight();
  }

  if (doc && doc.body) {
    attachAutoResize();
  } else if (typeof g.addEventListener === 'function') {
    g.addEventListener('DOMContentLoaded', attachAutoResize);
  }
  if (typeof g.addEventListener === 'function') {
    g.addEventListener('load', function() { reportHeight(); });
  }
})(globalThis);`;

  const guestScriptTag = spec.script
    ? `\n<script>\n${escapeInlineScriptContent(spec.script)}\n</script>`
    : '';
  const safeTitle = escapeHtmlAttr(lang === 'en' ? spec.titleEn || spec.titleZh : spec.titleZh || spec.titleEn);
  const safeBodyHtml = sanitizeGuestHtmlBody(spec.html || '');

  return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP_CONTENT}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<style id="tenno-widget-theme">
${escapeInlineStyleContent(baseCss)}${customCss}
</style>
<script>
${bridgeScript}
</script>
</head>
<body>
${safeBodyHtml}${guestScriptTag}
</body>
</html>`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (Object.prototype.toString.call(value) !== '[object Object]') {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function validateJsonValueBounds(
  value: unknown,
  depth: number,
): 'ok' | 'oversized' | 'invalid' {
  if (depth > WIDGET_MAX_PAYLOAD_DEPTH) {
    return 'oversized';
  }
  if (value === null || typeof value === 'boolean') {
    return 'ok';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? 'ok' : 'invalid';
  }
  if (typeof value === 'string') {
    if (value.length > WIDGET_MAX_STRING_LEN) return 'oversized';
    if (value.includes('\u0000')) return 'invalid';
    return 'ok';
  }
  if (Array.isArray(value)) {
    if (value.length > 200) return 'oversized';
    for (const item of value) {
      const check = validateJsonValueBounds(item, depth + 1);
      if (check !== 'ok') return check;
    }
    return 'ok';
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length > 64) return 'oversized';
    for (const key of keys) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) return 'invalid';
      if (key.length > 128) return 'oversized';
      const check = validateJsonValueBounds(value[key], depth + 1);
      if (check !== 'ok') return check;
    }
    return 'ok';
  }
  return 'invalid';
}

export function parseAndValidateWidgetHostMessage(
  rawEventData: unknown,
  expectedInstanceNonce: string,
): WidgetHostMessageValidationResult {
  if (!isValidInstanceNonce(expectedInstanceNonce)) {
    return { ok: false, reason: 'invalid_expected_nonce' };
  }
  if (!isPlainRecord(rawEventData)) {
    return { ok: false, reason: 'invalid_envelope' };
  }
  if (rawEventData.channel !== WIDGET_RPC_CHANNEL) {
    return { ok: false, reason: 'wrong_channel' };
  }
  if (
    typeof rawEventData.instanceNonce !== 'string' ||
    rawEventData.instanceNonce !== expectedInstanceNonce
  ) {
    return { ok: false, reason: 'nonce_mismatch' };
  }
  if (typeof rawEventData.type !== 'string') {
    return { ok: false, reason: 'unknown_type' };
  }
  if (rawEventData.type.length > 64) {
    return { ok: false, reason: 'oversized_payload' };
  }

  const msgType = rawEventData.type;
  const payload = rawEventData.payload;

  if (msgType === 'resize') {
    if (!isPlainRecord(payload)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (typeof payload.height !== 'number' || !Number.isFinite(payload.height)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return {
      ok: true,
      message: {
        type: 'resize',
        height: clampWidgetHeight(payload.height),
      },
    };
  }

  if (msgType === 'navigate') {
    if (!isPlainRecord(payload) || typeof payload.page !== 'string') {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.page.length > WIDGET_MAX_ROUTE_SEGMENT_LEN) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const page = payload.page.trim();
    if (!RE_ROUTE_SEGMENT.test(page)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.view === undefined || payload.view === null || payload.view === '') {
      return { ok: true, message: { type: 'navigate', page } };
    }
    if (typeof payload.view !== 'string') {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.view.length > WIDGET_MAX_ROUTE_SEGMENT_LEN) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const view = payload.view.trim();
    if (!RE_ROUTE_SEGMENT.test(view)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return { ok: true, message: { type: 'navigate', page, view } };
  }

  if (msgType === 'open_item') {
    if (!isPlainRecord(payload) || typeof payload.itemIdOrQuery !== 'string') {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.itemIdOrQuery.length > WIDGET_MAX_ITEM_QUERY_LEN) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const itemIdOrQuery = payload.itemIdOrQuery.trim();
    if (!itemIdOrQuery || RE_CONTROL_CHARS.test(itemIdOrQuery)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return { ok: true, message: { type: 'open_item', itemIdOrQuery } };
  }

  if (msgType === 'ask_ordis') {
    if (!isPlainRecord(payload) || typeof payload.prompt !== 'string') {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.prompt.length > WIDGET_MAX_STRING_LEN) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const prompt = payload.prompt.trim();
    if (!prompt || prompt.includes('\u0000')) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return { ok: true, message: { type: 'ask_ordis', prompt } };
  }

  if (msgType === 'stage_action') {
    if (!isPlainRecord(payload)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    const { actionId, labelZh, labelEn, riskTier, payload: actionPayload, expectedStateRev } =
      payload;
    if (
      typeof actionId !== 'string' ||
      typeof labelZh !== 'string' ||
      typeof labelEn !== 'string' ||
      typeof riskTier !== 'string'
    ) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (
      actionId.length > WIDGET_MAX_ACTION_ID_LEN ||
      labelZh.length > WIDGET_MAX_ACTION_LABEL_LEN ||
      labelEn.length > WIDGET_MAX_ACTION_LABEL_LEN
    ) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const cleanActionId = actionId.trim();
    const cleanLabelZh = labelZh.trim();
    const cleanLabelEn = labelEn.trim();
    if (
      !cleanActionId ||
      !cleanLabelZh ||
      !cleanLabelEn ||
      RE_CONTROL_CHARS.test(cleanActionId) ||
      RE_CONTROL_CHARS.test(cleanLabelZh) ||
      RE_CONTROL_CHARS.test(cleanLabelEn)
    ) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (!VALID_RISK_TIERS.has(riskTier as StagedActionRiskTier)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (!isPlainRecord(actionPayload)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    const bounds = validateJsonValueBounds(actionPayload, 0);
    if (bounds === 'oversized') {
      return { ok: false, reason: 'oversized_payload' };
    }
    if (bounds === 'invalid') {
      return { ok: false, reason: 'invalid_payload' };
    }
    let serializedPayload = '';
    try {
      serializedPayload = JSON.stringify(actionPayload);
    } catch {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (serializedPayload.length > WIDGET_MAX_ACTION_PAYLOAD_BYTES) {
      return { ok: false, reason: 'oversized_payload' };
    }
    if (expectedStateRev !== undefined) {
      if (
        typeof expectedStateRev !== 'number' ||
        !Number.isInteger(expectedStateRev) ||
        expectedStateRev < 0
      ) {
        return { ok: false, reason: 'invalid_payload' };
      }
    }
    const cleanPayloadCopy = JSON.parse(serializedPayload) as Record<string, unknown>;
    return {
      ok: true,
      message: {
        type: 'stage_action',
        action: {
          actionId: cleanActionId,
          labelZh: cleanLabelZh,
          labelEn: cleanLabelEn,
          riskTier: riskTier as StagedActionRiskTier,
          payload: cleanPayloadCopy,
          ...(expectedStateRev !== undefined ? { expectedStateRev } : {}),
        },
      },
    };
  }

  return { ok: false, reason: 'unknown_type' };
}

export function summarizeVerificationStages(
  report: ToolVerificationReport,
): VerificationStagesSummary {
  const liveOutcomes = report.caseOutcomes.filter(c => c.environment === 'live_context');
  const emptyOutcomes = report.caseOutcomes.filter(
    c => c.environment === 'empty_account_resilience',
  );

  const livePassed = liveOutcomes.filter(c => c.passed).length;
  const emptyPassed = emptyOutcomes.filter(c => c.passed).length;

  const liveStatus: VerificationStageStatus =
    liveOutcomes.length === 0
      ? 'skipped'
      : livePassed === liveOutcomes.length
        ? 'passed'
        : 'failed';

  const emptyStatus: VerificationStageStatus =
    emptyOutcomes.length === 0
      ? 'skipped'
      : emptyPassed === emptyOutcomes.length
        ? 'passed'
        : 'failed';

  return {
    staticSafety: {
      status: report.staticCheckPassed ? 'passed' : 'failed',
      violationCount: report.staticViolations.length,
    },
    taintGuard: {
      status: report.taintBlocked ? 'blocked' : 'passed',
      taintBlocked: report.taintBlocked,
    },
    liveContext: {
      status: liveStatus,
      passedCount: livePassed,
      totalCount: liveOutcomes.length,
      outcomes: liveOutcomes,
    },
    emptyAccountResilience: {
      status: emptyStatus,
      passedCount: emptyPassed,
      totalCount: emptyOutcomes.length,
      outcomes: emptyOutcomes,
    },
  };
}

export function parseToolVerificationReportJson(
  rawJson?: string | null,
): ToolVerificationReport | null {
  if (!rawJson || typeof rawJson !== 'string' || !rawJson.trim()) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isPlainRecord(parsed)) return null;
    if (
      typeof parsed.passed !== 'boolean' ||
      typeof parsed.verifiedAtMs !== 'number' ||
      typeof parsed.sdkVersion !== 'string' ||
      typeof parsed.staticCheckPassed !== 'boolean' ||
      typeof parsed.taintBlocked !== 'boolean' ||
      !Array.isArray(parsed.caseOutcomes)
    ) {
      return null;
    }
    const staticViolations = Array.isArray(parsed.staticViolations)
      ? parsed.staticViolations.filter((v): v is string => typeof v === 'string')
      : [];
    const caseOutcomes: ToolVerificationCaseOutcome[] = [];
    for (const item of parsed.caseOutcomes) {
      if (!isPlainRecord(item)) continue;
      if (
        typeof item.caseName !== 'string' ||
        (item.environment !== 'live_context' &&
          item.environment !== 'empty_account_resilience') ||
        typeof item.passed !== 'boolean' ||
        typeof item.durationMs !== 'number'
      ) {
        continue;
      }
      caseOutcomes.push({
        caseName: item.caseName,
        environment: item.environment,
        passed: item.passed,
        durationMs: item.durationMs,
        ...(typeof item.outputPreview === 'string' ? { outputPreview: item.outputPreview } : {}),
        ...(typeof item.failureReason === 'string' ? { failureReason: item.failureReason } : {}),
        ...(typeof item.errorLine === 'number' ? { errorLine: item.errorLine } : {}),
      });
    }
    return {
      passed: parsed.passed,
      verifiedAtMs: parsed.verifiedAtMs,
      sdkVersion: parsed.sdkVersion,
      staticCheckPassed: parsed.staticCheckPassed,
      staticViolations,
      taintBlocked: parsed.taintBlocked,
      caseOutcomes,
      ...(typeof parsed.repairGuidance === 'string'
        ? { repairGuidance: parsed.repairGuidance }
        : {}),
    };
  } catch {
    return null;
  }
}

export function formatDatasetBadgeList(datasets: readonly SandboxDatasetName[]): string {
  if (datasets.length === 0) return '—';
  return datasets.join(', ');
}
