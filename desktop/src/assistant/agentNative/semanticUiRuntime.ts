/**
 * Live DOM/ARIA semantic introspector, React-19-compatible safe actuator,
 * monotonic stateRev tracker, and Main <-> OrdisFloatWindow RPC bridge.
 */

import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../../api.ts';
import {
  ORDIS_AGENT_NATIVE_EVENTS,
  type SemanticUiActRequest,
  type SemanticUiActResult,
  type SemanticUiControlRole,
  type SemanticUiNode,
  type SemanticUiSnapshot,
  type SemanticUiTablePreview,
  type SemanticUiUndoPatch,
} from './contractsModel.ts';
import {
  REDACTED_UI_VALUE,
  isDenylistedUiTarget,
  shouldDeferFocusStealingAction,
  validateUiActPreconditions,
  type SemanticUiTargetMeta,
} from './semanticUiModel.ts';

const DEFAULT_MAX_CONTROLS = 120;
const MAX_PREVIEW_TABLES = 3;
const MAX_SAMPLE_ROWS = 5;
const MAX_HEADINGS = 20;
const DEFAULT_RPC_TIMEOUT_MS = 4_000;
const DEFAULT_MUTATION_THROTTLE_MS = 80;

export const ORDIS_SEMANTIC_UI_ROUTE_CHANGE_EVENT = 'tennoledger-semantic-ui-route-change';

const INTERACTIVE_MUTATION_ATTRS = [
  'open',
  'hidden',
  'disabled',
  'inert',
  'aria-hidden',
  'aria-selected',
  'aria-checked',
  'aria-disabled',
  'aria-modal',
  'role',
  'data-active-page',
];

const STRUCTURAL_MUTATION_TAGS = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'a',
  'dialog',
  'form',
  'table',
]);

const STRUCTURAL_MUTATION_ROLES = new Set([
  'dialog',
  'alertdialog',
  'button',
  'tab',
  'tablist',
  'checkbox',
  'switch',
  'slider',
  'combobox',
  'listbox',
  'link',
  'menuitem',
  'option',
  'card_action',
]);

const SKIPPED_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'svg',
  'head',
]);

const ORDIS_OWN_INPUT_CLASSES = new Set([
  'cmdComposerTextarea',
  'ordisChatInput',
  'ordisHiddenFileInput',
]);

const FOCUS_STEALING_ACTION_HINT_RE =
  /(?:export|import|browse|upload|choose[-_ ]?file|open[-_ ]?window|导出|导入|浏览|上传|选择文件|打开窗口)/i;

type DomStyleLike = {
  display?: string;
  visibility?: string;
};

type DomOptionLike = {
  value?: string;
  text?: string;
  textContent?: string | null;
  selected?: boolean;
  disabled?: boolean;
};

type DomElementLike = {
  tagName?: string;
  nodeType?: number;
  id?: string;
  name?: string;
  type?: string;
  value?: string | number;
  checked?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  open?: boolean;
  selected?: boolean;
  placeholder?: string;
  title?: string;
  ariaLabel?: string | null;
  role?: string | null;
  className?: string;
  textContent?: string | null;
  dataset?: Record<string, string | undefined>;
  style?: DomStyleLike;
  parentElement?: DomElementLike | null;
  parentNode?: unknown;
  children?: ArrayLike<DomElementLike>;
  options?: ArrayLike<DomOptionLike>;
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
  hasAttribute?: (name: string) => boolean;
  classList?: { contains?: (token: string) => boolean };
  click?: () => void;
  focus?: () => void;
  dispatchEvent?: (event: Event) => boolean;
  querySelectorAll?: (selector: string) => ArrayLike<DomElementLike>;
  _valueTracker?: {
    getValue?: () => string;
    setValue?: (val: string) => void;
  };
};

type DomRootLike = {
  children?: ArrayLike<DomElementLike>;
  documentElement?: DomElementLike | null;
  body?: DomElementLike | null;
  querySelectorAll?: (selector: string) => ArrayLike<DomElementLike>;
  getElementById?: (id: string) => DomElementLike | null;
  addEventListener?: (
    type: string,
    listener: (ev: Event) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (ev: Event) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
};

let currentStateRev = 1;
let uidSequence = 0;
let actuationGuardDepth = 0;
let rpcSequence = 0;
const activeObserverDrainCallbacks = new Set<() => void>();

export function getSemanticUiStateRev(): number {
  return currentStateRev;
}

export function bumpSemanticUiStateRev(): number {
  currentStateRev += 1;
  return currentStateRev;
}

export function notifySemanticUiRouteChange(): number {
  if (actuationGuardDepth > 0) return currentStateRev;
  return bumpSemanticUiStateRev();
}

export function resetSemanticUiStateRevForTests(initialRev = 1): void {
  currentStateRev = Math.max(1, Math.floor(initialRev));
  uidSequence = 0;
  actuationGuardDepth = 0;
}

async function withActuationGuard<T>(fn: () => Promise<T> | T): Promise<T> {
  actuationGuardDepth += 1;
  try {
    return await fn();
  } finally {
    for (const drain of activeObserverDrainCallbacks) {
      try {
        drain();
      } catch {
        // Ignore observer drain failures.
      }
    }
    actuationGuardDepth = Math.max(0, actuationGuardDepth - 1);
  }
}

function getTag(el: DomElementLike): string {
  return typeof el.tagName === 'string' ? el.tagName.toLowerCase() : '';
}

function dataKeyToCamel(attrName: string): string {
  return attrName
    .slice(5)
    .replace(/-([a-z0-9])/gi, (_m, ch: string) => ch.toUpperCase());
}

function getAttr(el: DomElementLike, name: string): string | null {
  if (typeof el.getAttribute === 'function') {
    const val = el.getAttribute(name);
    if (val !== null && val !== undefined) return String(val);
  }
  const lower = name.toLowerCase();
  if (lower.startsWith('data-') && el.dataset) {
    const camel = dataKeyToCamel(lower);
    if (typeof el.dataset[camel] === 'string') {
      return el.dataset[camel]!;
    }
  }
  if (lower === 'id' && typeof el.id === 'string' && el.id) return el.id;
  if (lower === 'name' && typeof el.name === 'string' && el.name) return el.name;
  if (lower === 'type' && typeof el.type === 'string' && el.type) return el.type;
  if (lower === 'placeholder' && typeof el.placeholder === 'string' && el.placeholder) {
    return el.placeholder;
  }
  if (lower === 'title' && typeof el.title === 'string' && el.title) return el.title;
  if (lower === 'role' && typeof el.role === 'string' && el.role) return el.role;
  if (lower === 'aria-label' && typeof el.ariaLabel === 'string' && el.ariaLabel) {
    return el.ariaLabel;
  }
  if (lower === 'class' && typeof el.className === 'string' && el.className) {
    return el.className;
  }
  return null;
}

function hasAttr(el: DomElementLike, name: string): boolean {
  if (typeof el.hasAttribute === 'function') {
    return el.hasAttribute(name);
  }
  return getAttr(el, name) !== null;
}

function setAttr(el: DomElementLike, name: string, value: string): void {
  if (typeof el.setAttribute === 'function') {
    el.setAttribute(name, value);
  }
  if (name.toLowerCase().startsWith('data-') && el.dataset) {
    el.dataset[dataKeyToCamel(name.toLowerCase())] = value;
  }
}

function hasClass(el: DomElementLike, className: string): boolean {
  if (el.classList && typeof el.classList.contains === 'function') {
    return Boolean(el.classList.contains(className));
  }
  const raw = getAttr(el, 'class') ?? (typeof el.className === 'string' ? el.className : '');
  if (!raw) return false;
  return raw.split(/\s+/).includes(className);
}

function collapseWhitespace(raw: string | null | undefined, maxLen = 140): string {
  if (!raw) return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

function extractReadableText(el: DomElementLike, maxLen = 140): string {
  if (typeof el.textContent === 'string' && el.textContent.trim()) {
    return collapseWhitespace(el.textContent, maxLen);
  }
  if (el.children && el.children.length > 0) {
    const parts: string[] = [];
    for (let i = 0; i < el.children.length; i += 1) {
      const child = el.children[i];
      if (!child || isElementHiddenSelf(child)) continue;
      const t = extractReadableText(child, maxLen);
      if (t) parts.push(t);
    }
    return collapseWhitespace(parts.join(' '), maxLen);
  }
  return '';
}

function isElementHiddenSelf(el: DomElementLike): boolean {
  const tag = getTag(el);
  if (SKIPPED_SUBTREE_TAGS.has(tag)) return true;
  if (el.hidden === true || hasAttr(el, 'hidden')) return true;
  if ((getAttr(el, 'aria-hidden') ?? '').trim().toLowerCase() === 'true') return true;
  if (hasAttr(el, 'inert')) return true;
  if ((getAttr(el, 'data-ordis-ignore') ?? '').trim().toLowerCase() === 'true') return true;

  if (tag === 'dialog') {
    const isOpen = el.open === true || hasAttr(el, 'open');
    if (!isOpen) return true;
  }

  const display = el.style?.display?.trim().toLowerCase();
  const visibility = el.style?.visibility?.trim().toLowerCase();
  if (display === 'none' || visibility === 'hidden') return true;

  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    typeof Element !== 'undefined' &&
    el instanceof Element
  ) {
    try {
      const computed = window.getComputedStyle(el);
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        return true;
      }
    } catch {
      // Ignore detached or synthetic elements.
    }
  }

  return false;
}

function isElementOrAncestorHidden(el: DomElementLike): boolean {
  let cur: DomElementLike | null | undefined = el;
  let guard = 0;
  while (cur && guard < 64) {
    if (isElementHiddenSelf(cur)) return true;
    cur = cur.parentElement;
    guard += 1;
  }
  return false;
}

function hasDenylistFlag(el: DomElementLike): boolean {
  if (hasAttr(el, 'data-ordis-denylist')) {
    const raw = getAttr(el, 'data-ordis-denylist');
    if (raw === null) return false;
    const normalized = raw.trim().toLowerCase();
    return normalized !== 'false' && normalized !== '0';
  }
  const dsVal = el.dataset?.ordisDenylist;
  if (typeof dsVal === 'string') {
    const normalized = dsVal.trim().toLowerCase();
    return normalized !== 'false' && normalized !== '0';
  }
  return false;
}

function isAncestorDenylisted(el: DomElementLike): boolean {
  let cur: DomElementLike | null | undefined = el;
  let guard = 0;
  while (cur && guard < 64) {
    if (hasDenylistFlag(cur)) {
      return true;
    }
    cur = cur.parentElement;
    guard += 1;
  }
  return false;
}

function isPasswordInput(el: DomElementLike): boolean {
  if (getTag(el) !== 'input') return false;
  const attrType = (getAttr(el, 'type') ?? '').trim().toLowerCase();
  const propType = typeof el.type === 'string' ? el.type.trim().toLowerCase() : '';
  return attrType === 'password' || propType === 'password';
}

function isExcludedFromSemanticUiSnapshot(el: DomElementLike): boolean {
  return isPasswordInput(el) || isAncestorDenylisted(el);
}

function isOrdisOwnChatInput(el: DomElementLike): boolean {
  if ((getAttr(el, 'data-ordis-chat-input') ?? '').trim().toLowerCase() === 'true') {
    return true;
  }
  for (const cls of ORDIS_OWN_INPUT_CLASSES) {
    if (hasClass(el, cls)) return true;
  }
  return false;
}

function walkVisibleElements(root: DomRootLike): DomElementLike[] {
  const collected: DomElementLike[] = [];
  const visited = new Set<DomElementLike>();

  const visit = (node: DomElementLike) => {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (isElementHiddenSelf(node)) return;
    collected.push(node);
    const kids = node.children;
    if (kids && kids.length > 0) {
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (child) visit(child);
      }
    }
  };

  if (root.documentElement) {
    visit(root.documentElement);
  } else if (root.body) {
    visit(root.body);
  } else if (typeof (root as unknown as DomElementLike).tagName === 'string') {
    visit(root as unknown as DomElementLike);
  } else if (root.children && root.children.length > 0) {
    for (let i = 0; i < root.children.length; i += 1) {
      const child = root.children[i];
      if (child) visit(child);
    }
  } else if (typeof root.querySelectorAll === 'function') {
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i += 1) {
      const item = all[i];
      if (item && !visited.has(item) && !isElementOrAncestorHidden(item)) {
        visited.add(item);
        collected.push(item);
      }
    }
  }

  return collected;
}

function buildElementMaps(elements: readonly DomElementLike[]): {
  byId: Map<string, DomElementLike>;
  labelByFor: Map<string, string>;
} {
  const byId = new Map<string, DomElementLike>();
  const labelByFor = new Map<string, string>();

  for (const el of elements) {
    const id = getAttr(el, 'id')?.trim();
    if (id && !byId.has(id)) {
      byId.set(id, el);
    }
    if (getTag(el) === 'label') {
      const htmlFor = (getAttr(el, 'for') ?? getAttr(el, 'htmlFor'))?.trim();
      if (htmlFor) {
        const labelText = extractReadableText(el, 120);
        if (labelText) labelByFor.set(htmlFor, labelText);
      }
    }
  }

  return { byId, labelByFor };
}

function resolveControlRole(el: DomElementLike): SemanticUiControlRole | null {
  if (isOrdisOwnChatInput(el)) return null;

  const tag = getTag(el);
  const roleAttr = (getAttr(el, 'role') ?? '').trim().toLowerCase();
  const inputType = (getAttr(el, 'type') ?? el.type ?? 'text').trim().toLowerCase();

  if (tag === 'input' && inputType === 'hidden') return null;

  if (roleAttr === 'tab') return 'tab';
  if (roleAttr === 'checkbox' || roleAttr === 'switch') return 'checkbox';
  if (roleAttr === 'slider') return 'slider';
  if (roleAttr === 'combobox' || roleAttr === 'listbox') return 'select';
  if (roleAttr === 'link' && tag !== 'button') return 'link';
  if (hasAttr(el, 'data-ordis-card-action') || roleAttr === 'card_action') {
    return 'card_action';
  }

  if (tag === 'button') return 'button';
  if (tag === 'select') return 'select';
  if (tag === 'textarea') return 'input';

  if (tag === 'input') {
    if (inputType === 'checkbox' || inputType === 'radio') return 'checkbox';
    if (inputType === 'range') return 'slider';
    if (inputType === 'button' || inputType === 'submit' || inputType === 'reset') {
      return 'button';
    }
    return 'input';
  }

  if (roleAttr === 'button') return 'button';
  if (tag === 'a' && Boolean(getAttr(el, 'href'))) return 'link';

  return null;
}

function resolveElementLabel(
  el: DomElementLike,
  maps: { byId: Map<string, DomElementLike>; labelByFor: Map<string, string> },
): string {
  const ariaLabel = collapseWhitespace(getAttr(el, 'aria-label'), 120);
  if (ariaLabel) return ariaLabel;

  const labelledBy = getAttr(el, 'aria-labelledby')?.trim();
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map(id => {
        const refEl = maps.byId.get(id);
        return refEl ? extractReadableText(refEl, 100) : '';
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return collapseWhitespace(parts.join(' '), 120);
    }
  }

  const id = getAttr(el, 'id')?.trim();
  if (id && maps.labelByFor.has(id)) {
    return maps.labelByFor.get(id)!;
  }

  let ancestor = el.parentElement;
  let depth = 0;
  while (ancestor && depth < 5) {
    if (getTag(ancestor) === 'label') {
      const text = extractReadableText(ancestor, 120);
      if (text) return text;
      break;
    }
    ancestor = ancestor.parentElement;
    depth += 1;
  }

  const tag = getTag(el);
  if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') {
    const ownText = extractReadableText(el, 120);
    if (ownText) return ownText;
  }

  const placeholder = collapseWhitespace(getAttr(el, 'placeholder'), 120);
  if (placeholder) return placeholder;

  const title = collapseWhitespace(getAttr(el, 'title'), 120);
  if (title) return title;

  if (tag === 'input') {
    const inputType = (getAttr(el, 'type') ?? el.type ?? '').trim().toLowerCase();
    if (
      (inputType === 'button' || inputType === 'submit' || inputType === 'reset') &&
      el.value !== undefined
    ) {
      const valLabel = collapseWhitespace(String(el.value), 120);
      if (valLabel) return valLabel;
    }
  }

  return collapseWhitespace(getAttr(el, 'name') ?? id ?? tag, 80);
}

function resolveSectionName(
  el: DomElementLike,
  maps: { byId: Map<string, DomElementLike>; labelByFor: Map<string, string> },
): string | undefined {
  let cur = el.parentElement;
  let guard = 0;
  while (cur && guard < 24) {
    const tag = getTag(cur);
    const role = (getAttr(cur, 'role') ?? '').trim().toLowerCase();
    if (
      tag === 'section' ||
      tag === 'nav' ||
      tag === 'aside' ||
      tag === 'header' ||
      tag === 'dialog' ||
      role === 'dialog' ||
      role === 'alertdialog' ||
      role === 'region' ||
      role === 'tablist'
    ) {
      const ariaLabel = collapseWhitespace(getAttr(cur, 'aria-label'), 60);
      if (ariaLabel) return ariaLabel;
      const labelledBy = getAttr(cur, 'aria-labelledby')?.trim();
      if (labelledBy) {
        const refEl = maps.byId.get(labelledBy.split(/\s+/)[0] ?? '');
        const text = refEl ? extractReadableText(refEl, 60) : '';
        if (text) return text;
      }
      if (cur.children) {
        for (let i = 0; i < cur.children.length; i += 1) {
          const child = cur.children[i];
          const childTag = child ? getTag(child) : '';
          if (child && (childTag === 'h1' || childTag === 'h2' || childTag === 'h3')) {
            const heading = extractReadableText(child, 60);
            if (heading) return heading;
          }
        }
      }
    }
    cur = cur.parentElement;
    guard += 1;
  }
  return undefined;
}

function ensureElementUid(el: DomElementLike, usedUids: Set<string>): string {
  const existing = getAttr(el, 'data-ordis-uid')?.trim();
  if (existing && !usedUids.has(existing)) {
    usedUids.add(existing);
    return existing;
  }

  const rawId = getAttr(el, 'id')?.trim();
  if (rawId) {
    const sanitized = `uid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`;
    if (!usedUids.has(sanitized)) {
      setAttr(el, 'data-ordis-uid', sanitized);
      usedUids.add(sanitized);
      return sanitized;
    }
  }

  uidSequence += 1;
  let candidate = `ordis-ui-${uidSequence}`;
  while (usedUids.has(candidate)) {
    uidSequence += 1;
    candidate = `ordis-ui-${uidSequence}`;
  }
  setAttr(el, 'data-ordis-uid', candidate);
  usedUids.add(candidate);
  return candidate;
}

function buildTargetMeta(el: DomElementLike, label: string): SemanticUiTargetMeta {
  const tag = getTag(el);
  const inputType = isPasswordInput(el)
    ? 'password'
    : tag === 'input'
      ? (getAttr(el, 'type') ?? el.type ?? 'text')
      : null;
  return {
    inputType,
    label,
    id: getAttr(el, 'id'),
    name: getAttr(el, 'name'),
    placeholder: getAttr(el, 'placeholder'),
    ariaLabel: getAttr(el, 'aria-label'),
    dataOrdisDenylist: isAncestorDenylisted(el)
      ? 'true'
      : getAttr(el, 'data-ordis-denylist'),
    commandHint: getAttr(el, 'data-ordis-command'),
  };
}

function isElementDisabled(el: DomElementLike): boolean {
  if (el.disabled === true || hasAttr(el, 'disabled')) return true;
  if ((getAttr(el, 'aria-disabled') ?? '').trim().toLowerCase() === 'true') return true;
  return false;
}

function extractControlValue(
  el: DomElementLike,
  role: SemanticUiControlRole,
  denylisted: boolean,
): string | boolean | number | undefined {
  if (denylisted) {
    if (role === 'input' || role === 'select' || role === 'slider' || el.value !== undefined) {
      return REDACTED_UI_VALUE;
    }
    return undefined;
  }

  if (role === 'checkbox') {
    const tag = getTag(el);
    if (tag === 'input') {
      return Boolean(el.checked);
    }
    const ariaChecked = (getAttr(el, 'aria-checked') ?? '').trim().toLowerCase();
    if (ariaChecked === 'true') return true;
    if (ariaChecked === 'false') return false;
    return Boolean(el.checked);
  }

  if (role === 'slider') {
    const rawVal = el.value ?? getAttr(el, 'aria-valuenow');
    const parsed = Number(rawVal);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (role === 'select') {
    if (el.value !== undefined && el.value !== null) {
      return String(el.value);
    }
    if (el.options && el.options.length > 0) {
      for (let i = 0; i < el.options.length; i += 1) {
        const opt = el.options[i];
        if (opt?.selected) {
          return String(opt.value ?? opt.text ?? opt.textContent ?? '');
        }
      }
    }
    return '';
  }

  if (role === 'input') {
    return el.value !== undefined && el.value !== null ? String(el.value) : '';
  }

  return undefined;
}

function extractControlSelected(
  el: DomElementLike,
  role: SemanticUiControlRole,
): boolean | undefined {
  const ariaSelected = (getAttr(el, 'aria-selected') ?? '').trim().toLowerCase();
  if (ariaSelected === 'true') return true;
  if (ariaSelected === 'false') return false;

  const ariaPressed = (getAttr(el, 'aria-pressed') ?? '').trim().toLowerCase();
  if (ariaPressed === 'true') return true;
  if (ariaPressed === 'false') return false;

  if (role === 'tab') {
    if (hasClass(el, 'active') || hasClass(el, 'is-active') || hasClass(el, 'selected')) {
      return true;
    }
    return false;
  }

  return undefined;
}

function extractTableCellText(
  cell: DomElementLike,
  maps: { byId: Map<string, DomElementLike>; labelByFor: Map<string, string> },
): string {
  if (isAncestorDenylisted(cell)) {
    return REDACTED_UI_VALUE;
  }
  const queue: DomElementLike[] = [];
  if (cell.children && cell.children.length > 0) {
    for (let i = 0; i < cell.children.length; i += 1) {
      const child = cell.children[i];
      if (child) queue.push(child);
    }
  }
  let visited = 0;
  while (queue.length > 0 && visited < 64) {
    const node = queue.shift()!;
    visited += 1;
    if (isExcludedFromSemanticUiSnapshot(node)) {
      return REDACTED_UI_VALUE;
    }
    const role = resolveControlRole(node);
    if (role) {
      const lbl = resolveElementLabel(node, maps);
      if (isDenylistedUiTarget(buildTargetMeta(node, lbl))) {
        return REDACTED_UI_VALUE;
      }
    }
    if (node.children && node.children.length > 0) {
      for (let i = 0; i < node.children.length; i += 1) {
        const nextChild = node.children[i];
        if (nextChild) queue.push(nextChild);
      }
    }
  }
  return extractReadableText(cell, 80);
}

function extractTablePreview(
  tableEl: DomElementLike,
  maps: { byId: Map<string, DomElementLike>; labelByFor: Map<string, string> },
): SemanticUiTablePreview | null {
  let caption: string | undefined = collapseWhitespace(getAttr(tableEl, 'aria-label'), 80) || undefined;
  const headers: string[] = [];
  const sampleRows: string[][] = [];

  const collectCells = (tr: DomElementLike): { tags: string[]; texts: string[] } => {
    const tags: string[] = [];
    const texts: string[] = [];
    const cells = tr.children;
    if (!cells) return { tags, texts };
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (!cell || isElementHiddenSelf(cell)) continue;
      const cTag = getTag(cell);
      if (cTag === 'th' || cTag === 'td') {
        tags.push(cTag);
        texts.push(extractTableCellText(cell, maps));
      }
    }
    return { tags, texts };
  };

  const allRows: { inHead: boolean; row: DomElementLike }[] = [];
  const tableChildren = tableEl.children;
  if (tableChildren) {
    for (let i = 0; i < tableChildren.length; i += 1) {
      const section = tableChildren[i];
      if (!section || isElementHiddenSelf(section)) continue;
      const sTag = getTag(section);
      if (sTag === 'caption' && !caption) {
        const capText = extractReadableText(section, 80);
        if (capText) caption = capText;
      } else if (sTag === 'thead' || sTag === 'tbody' || sTag === 'tfoot') {
        const rows = section.children;
        if (rows) {
          for (let r = 0; r < rows.length; r += 1) {
            const tr = rows[r];
            if (tr && !isElementHiddenSelf(tr) && getTag(tr) === 'tr') {
              allRows.push({ inHead: sTag === 'thead', row: tr });
            }
          }
        }
      } else if (sTag === 'tr') {
        allRows.push({ inHead: false, row: section });
      }
    }
  }

  for (let idx = 0; idx < allRows.length; idx += 1) {
    const entry = allRows[idx]!;
    const { tags, texts } = collectCells(entry.row);
    if (texts.length === 0) continue;

    const allTh = tags.length > 0 && tags.every(t => t === 'th');
    if ((entry.inHead || (idx === 0 && allTh)) && headers.length === 0) {
      headers.push(...texts);
      continue;
    }

    if (sampleRows.length < MAX_SAMPLE_ROWS) {
      sampleRows.push(texts);
    }
  }

  if (headers.length === 0 && sampleRows.length === 0) {
    return null;
  }

  return {
    ...(caption ? { caption } : {}),
    headers,
    sampleRows,
  };
}

function resolveDefaultRoot(explicitRoot?: ParentNode): DomRootLike | null {
  if (explicitRoot) return explicitRoot as unknown as DomRootLike;
  if (typeof document !== 'undefined') return document as unknown as DomRootLike;
  return null;
}

export function captureSemanticUiSnapshot(options?: {
  root?: ParentNode;
  activePage?: string;
  activeSubView?: string;
  accountScope?: string;
  maxControls?: number;
}): SemanticUiSnapshot {
  const capturedAtMs = Date.now();
  const accountScope = (options?.accountScope ?? '').trim() || 'default';
  const maxControls = Math.max(1, Math.floor(options?.maxControls ?? DEFAULT_MAX_CONTROLS));
  const root = resolveDefaultRoot(options?.root);

  if (!root) {
    return {
      stateRev: currentStateRev,
      accountScope,
      activePage: options?.activePage?.trim() || 'unknown',
      ...(options?.activeSubView ? { activeSubView: options.activeSubView } : {}),
      openModals: [],
      headings: [],
      controls: [],
      tablesPreview: [],
      capturedAtMs,
    };
  }

  const visibleElements = walkVisibleElements(root);
  const maps = buildElementMaps(visibleElements);
  const usedUids = new Set<string>();

  const headings: string[] = [];
  const headingSet = new Set<string>();
  const openModals: string[] = [];
  const controls: SemanticUiNode[] = [];
  const tablesPreview: SemanticUiTablePreview[] = [];
  let inferredPage: string | undefined;
  let inferredSubView: string | undefined;

  for (const el of visibleElements) {
    if (isExcludedFromSemanticUiSnapshot(el)) {
      continue;
    }
    const tag = getTag(el);
    const roleAttr = (getAttr(el, 'role') ?? '').trim().toLowerCase();

    if (!inferredPage) {
      const pageAttr = getAttr(el, 'data-active-page')?.trim();
      if (pageAttr) inferredPage = pageAttr;
      else if ((getAttr(el, 'aria-current') ?? '').trim().toLowerCase() === 'page') {
        const navLabel = resolveElementLabel(el, maps);
        if (navLabel) inferredPage = navLabel;
      }
    }

    if (
      (tag === 'h1' || tag === 'h2' || tag === 'h3') &&
      headings.length < MAX_HEADINGS
    ) {
      const hText = extractReadableText(el, 120);
      if (hText && !headingSet.has(hText)) {
        headingSet.add(hText);
        headings.push(hText);
      }
    }

    if (roleAttr === 'dialog' || roleAttr === 'alertdialog' || tag === 'dialog') {
      const modalTitle =
        collapseWhitespace(getAttr(el, 'aria-label'), 100) ||
        (() => {
          const lb = getAttr(el, 'aria-labelledby')?.trim();
          if (lb) {
            const refEl = maps.byId.get(lb.split(/\s+/)[0] ?? '');
            if (refEl) return extractReadableText(refEl, 100);
          }
          if (el.children) {
            for (let i = 0; i < el.children.length; i += 1) {
              const ch = el.children[i];
              const chTag = ch ? getTag(ch) : '';
              if (ch && (chTag === 'h1' || chTag === 'h2' || chTag === 'h3')) {
                const t = extractReadableText(ch, 100);
                if (t) return t;
              }
            }
          }
          return 'Dialog';
        })();
      if (modalTitle && !openModals.includes(modalTitle)) {
        openModals.push(modalTitle);
      }
    }

    if (tag === 'table' && tablesPreview.length < MAX_PREVIEW_TABLES) {
      const preview = extractTablePreview(el, maps);
      if (preview) {
        tablesPreview.push(preview);
      }
    }

    if (controls.length < maxControls) {
      const controlRole = resolveControlRole(el);
      if (controlRole) {
        const uid = ensureElementUid(el, usedUids);
        const label = resolveElementLabel(el, maps);
        const meta = buildTargetMeta(el, label);
        const denylisted = isDenylistedUiTarget(meta);
        const value = extractControlValue(el, controlRole, denylisted);
        const selected = extractControlSelected(el, controlRole);
        const disabled = isElementDisabled(el);
        const section = resolveSectionName(el, maps);

        if (controlRole === 'tab' && selected === true && !inferredSubView && label) {
          inferredSubView = label;
        }

        controls.push({
          uid,
          role: controlRole,
          label,
          ...(value !== undefined ? { value } : {}),
          ...(selected !== undefined ? { selected } : {}),
          ...(disabled ? { disabled: true } : {}),
          ...(section ? { section } : {}),
        });
      }
    }
  }

  const activePage = options?.activePage?.trim() || inferredPage || 'workspace';
  const activeSubView = options?.activeSubView?.trim() || inferredSubView;

  return {
    stateRev: currentStateRev,
    accountScope,
    activePage,
    ...(activeSubView ? { activeSubView } : {}),
    openModals,
    headings,
    controls,
    tablesPreview,
    capturedAtMs,
  };
}

function findTargetControl(
  root: DomRootLike,
  req: Pick<SemanticUiActRequest, 'targetUid' | 'labelMatch'>,
): {
  element: DomElementLike;
  uid: string;
  role: SemanticUiControlRole;
  label: string;
  meta: SemanticUiTargetMeta;
} | null {
  const visible = walkVisibleElements(root);
  const maps = buildElementMaps(visible);
  const usedUids = new Set<string>();

  const candidates: {
    element: DomElementLike;
    uid: string;
    role: SemanticUiControlRole;
    label: string;
    meta: SemanticUiTargetMeta;
  }[] = [];

  for (const el of visible) {
    const role = resolveControlRole(el);
    if (!role) continue;
    let uid: string;
    if (isExcludedFromSemanticUiSnapshot(el)) {
      const existingUid = getAttr(el, 'data-ordis-uid')?.trim();
      const rawId = getAttr(el, 'id')?.trim();
      uid = existingUid || (rawId ? `uid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}` : '');
    } else {
      uid = ensureElementUid(el, usedUids);
    }
    const label = resolveElementLabel(el, maps);
    const meta = buildTargetMeta(el, label);
    candidates.push({ element: el, uid, role, label, meta });
  }

  const targetUid = req.targetUid?.trim();
  if (targetUid) {
    const byUid = candidates.find(c => c.uid === targetUid);
    if (byUid) return byUid;
    const byDomId = candidates.find(c => getAttr(c.element, 'id')?.trim() === targetUid);
    if (byDomId) return byDomId;
  }

  const labelQuery = req.labelMatch?.trim().toLowerCase();
  if (labelQuery) {
    const exact = candidates.find(c => c.label.toLowerCase() === labelQuery);
    if (exact) return exact;
    const partial = candidates.find(c => c.label.toLowerCase().includes(labelQuery));
    if (partial) return partial;
  }

  return null;
}

function computeActionFocusCharacteristics(
  action: SemanticUiActRequest['action'],
  el: DomElementLike | null,
  label: string,
): { stealsFocus: boolean; opensNativeDialog: boolean } {
  if (action === 'navigate') {
    return { stealsFocus: true, opensNativeDialog: false };
  }
  if (action === 'fill' || action === 'select') {
    return { stealsFocus: true, opensNativeDialog: action === 'select' };
  }
  if (!el) {
    return { stealsFocus: false, opensNativeDialog: false };
  }

  const tag = getTag(el);
  const inputType = (getAttr(el, 'type') ?? el.type ?? '').trim().toLowerCase();
  const opensDialog =
    (tag === 'input' && (inputType === 'file' || inputType === 'color' || inputType === 'date')) ||
    (getAttr(el, 'data-ordis-native-dialog') ?? '').trim().toLowerCase() === 'true' ||
    (getAttr(el, 'aria-haspopup') ?? '').trim().toLowerCase() === 'dialog' ||
    (tag === 'a' && (getAttr(el, 'target') ?? '').trim().toLowerCase() === '_blank') ||
    FOCUS_STEALING_ACTION_HINT_RE.test(label) ||
    FOCUS_STEALING_ACTION_HINT_RE.test(getAttr(el, 'id') ?? '');

  const stealsFocus =
    opensDialog ||
    (getAttr(el, 'data-ordis-focus-stealing') ?? '').trim().toLowerCase() === 'true';

  return { stealsFocus, opensNativeDialog: opensDialog };
}

function findPrototypePropertySetter(
  el: DomElementLike,
  prop: 'value' | 'checked',
): ((value: unknown) => void) | null {
  const tag = getTag(el);
  if (prop === 'value') {
    if (
      tag === 'input' &&
      typeof HTMLInputElement !== 'undefined' &&
      el instanceof HTMLInputElement
    ) {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      if (desc?.set) return val => desc.set!.call(el, val);
    }
    if (
      tag === 'textarea' &&
      typeof HTMLTextAreaElement !== 'undefined' &&
      el instanceof HTMLTextAreaElement
    ) {
      const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      if (desc?.set) return val => desc.set!.call(el, val);
    }
    if (
      tag === 'select' &&
      typeof HTMLSelectElement !== 'undefined' &&
      el instanceof HTMLSelectElement
    ) {
      const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
      if (desc?.set) return val => desc.set!.call(el, val);
    }
  } else if (
    prop === 'checked' &&
    tag === 'input' &&
    typeof HTMLInputElement !== 'undefined' &&
    el instanceof HTMLInputElement
  ) {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
    if (desc?.set) return val => desc.set!.call(el, val);
  }

  let proto = Object.getPrototypeOf(el);
  let guard = 0;
  while (proto && proto !== Object.prototype && guard < 8) {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (desc?.set) {
      return val => desc.set!.call(el, val);
    }
    proto = Object.getPrototypeOf(proto);
    guard += 1;
  }

  return null;
}

function dispatchBubblingDomEvent(el: DomElementLike, eventType: string): void {
  const ev = new Event(eventType, { bubbles: true, cancelable: true });
  if (typeof el.dispatchEvent === 'function') {
    el.dispatchEvent(ev);
    return;
  }
  let cur: DomElementLike | null | undefined = el;
  let guard = 0;
  while (cur && guard < 32) {
    if (typeof cur.dispatchEvent === 'function') {
      cur.dispatchEvent(ev);
      break;
    }
    cur = cur.parentElement;
    guard += 1;
  }
}

function setReactCompatibleInputValue(el: DomElementLike, nextValue: string): void {
  const previous = el.value !== undefined && el.value !== null ? String(el.value) : '';
  if (el._valueTracker && typeof el._valueTracker.setValue === 'function') {
    el._valueTracker.setValue(previous);
  }
  const setter = findPrototypePropertySetter(el, 'value');
  if (setter) {
    setter(nextValue);
  } else {
    el.value = nextValue;
  }
  dispatchBubblingDomEvent(el, 'input');
  dispatchBubblingDomEvent(el, 'change');
}

function setReactCompatibleChecked(el: DomElementLike, nextChecked: boolean): void {
  const previous = Boolean(el.checked);
  if (el._valueTracker && typeof el._valueTracker.setValue === 'function') {
    el._valueTracker.setValue(String(previous));
  }
  const setter = findPrototypePropertySetter(el, 'checked');
  if (setter) {
    setter(nextChecked);
  } else {
    el.checked = nextChecked;
  }
  dispatchBubblingDomEvent(el, 'click');
  dispatchBubblingDomEvent(el, 'input');
  dispatchBubblingDomEvent(el, 'change');
}

export async function executeSemanticUiAction(
  req: SemanticUiActRequest,
  env?: {
    root?: ParentNode;
    accountScope?: string;
    navigate?: (route: { page: string; view?: string }) => void;
    interruptibility?: { gameForeground?: boolean; exclusiveFullscreen?: boolean };
  },
): Promise<SemanticUiActResult> {
  const liveAccountScope = (env?.accountScope ?? '').trim() || 'default';
  const root = resolveDefaultRoot(env?.root);

  const precondition = validateUiActPreconditions({
    request: req,
    liveStateRev: currentStateRev,
    liveAccountScope,
  });
  if (!precondition.ok) {
    return {
      ok: false,
      blockedReason: precondition.blockedReason,
      summaryZh: precondition.summaryZh,
      summaryEn: precondition.summaryEn,
      nextSnapshot: captureSemanticUiSnapshot({
        root: env?.root,
        accountScope: liveAccountScope,
      }),
    };
  }

  if (req.action === 'navigate') {
    const targetPage = req.route?.page?.trim();
    if (!targetPage || typeof env?.navigate !== 'function') {
      return {
        ok: false,
        blockedReason: 'invalid_action',
        summaryZh: '缺少有效的导航目标页面或导航处理器。',
        summaryEn: 'Missing valid navigation route or navigate handler.',
      };
    }

    if (
      isDenylistedUiTarget({
        label: targetPage,
        commandHint: req.route?.view ?? targetPage,
      })
    ) {
      return {
        ok: false,
        blockedReason: 'security_denylist',
        summaryZh: '目标路由涉及安全受限区域，已拦截。',
        summaryEn: 'Target route falls under the security denylist; blocked.',
      };
    }

    const navFocusMeta = computeActionFocusCharacteristics('navigate', null, targetPage);
    if (
      env.interruptibility?.exclusiveFullscreen ||
      shouldDeferFocusStealingAction(env.interruptibility, navFocusMeta)
    ) {
      return {
        ok: false,
        blockedReason: 'game_fullscreen_focus_guard',
        summaryZh: '检测到 Warframe 处于前台或独占全屏，已推迟可能抢占焦点的界面跳转。',
        summaryEn: 'Warframe is active in foreground or exclusive fullscreen; deferred focus-sensitive navigation.',
      };
    }

    const targetView = req.route?.view?.trim();
    await withActuationGuard(() => {
      env.navigate!({
        page: targetPage,
        ...(targetView ? { view: targetView } : {}),
      });
    });
    bumpSemanticUiStateRev();
    const nextSnapshot = captureSemanticUiSnapshot({
      root: env?.root,
      accountScope: liveAccountScope,
      activePage: targetPage,
      activeSubView: targetView,
    });

    return {
      ok: true,
      summaryZh: `已导航至 ${targetPage}${targetView ? ` / ${targetView}` : ''}。`,
      summaryEn: `Navigated to ${targetPage}${targetView ? ` / ${targetView}` : ''}.`,
      nextSnapshot,
    };
  }

  if (!req.targetUid?.trim() && !req.labelMatch?.trim()) {
    return {
      ok: false,
      blockedReason: 'invalid_action',
      summaryZh: '未指定目标控件的 targetUid 或 labelMatch。',
      summaryEn: 'Neither targetUid nor labelMatch was provided.',
    };
  }

  if (!root) {
    if (isDenylistedUiTarget({ id: req.targetUid, label: req.labelMatch })) {
      return {
        ok: false,
        blockedReason: 'security_denylist',
        summaryZh: '目标控件属于安全禁止操控项，已拦截。',
        summaryEn: 'Target control matches the security denylist; blocked.',
      };
    }
    return {
      ok: false,
      blockedReason: 'element_not_found',
      summaryZh: '当前环境不存在可操作的界面根节点。',
      summaryEn: 'No semantic UI root is mounted in the current environment.',
    };
  }

  const found = findTargetControl(root, req);
  if (!found) {
    if (isDenylistedUiTarget({ id: req.targetUid, label: req.labelMatch })) {
      return {
        ok: false,
        blockedReason: 'security_denylist',
        summaryZh: '目标控件属于密钥或权限敏感项，禁止自动操控。',
        summaryEn: 'Target control matches the security denylist and cannot be actuated.',
      };
    }
    return {
      ok: false,
      blockedReason: 'element_not_found',
      summaryZh: `未找到匹配的可见控件：${req.targetUid ?? req.labelMatch ?? ''}。`,
      summaryEn: `Visible control not found: ${req.targetUid ?? req.labelMatch ?? ''}.`,
      nextSnapshot: captureSemanticUiSnapshot({
        root: env?.root,
        accountScope: liveAccountScope,
      }),
    };
  }

  if (
    isPasswordInput(found.element) ||
    isAncestorDenylisted(found.element) ||
    isDenylistedUiTarget(found.meta)
  ) {
    return {
      ok: false,
      blockedReason: 'security_denylist',
      summaryZh: `控件「${found.label || found.uid}」属于敏感凭据或系统授权项，已拦截操作。`,
      summaryEn: `Control "${found.label || found.uid}" is protected by the security denylist; action blocked.`,
      nextSnapshot: captureSemanticUiSnapshot({
        root: env?.root,
        accountScope: liveAccountScope,
      }),
    };
  }

  const focusMeta = computeActionFocusCharacteristics(req.action, found.element, found.label);
  if (
    env?.interruptibility?.exclusiveFullscreen ||
    shouldDeferFocusStealingAction(env?.interruptibility, focusMeta)
  ) {
    return {
      ok: false,
      blockedReason: 'game_fullscreen_focus_guard',
      summaryZh: `检测到 Warframe 处于前台或独占全屏，已拦截可能抢占焦点的操作「${found.label || found.uid}」。`,
      summaryEn: `Warframe is active in foreground/fullscreen; deferred focus-stealing action on "${found.label || found.uid}".`,
      nextSnapshot: captureSemanticUiSnapshot({
        root: env?.root,
        accountScope: liveAccountScope,
      }),
    };
  }

  if (isElementDisabled(found.element)) {
    return {
      ok: false,
      blockedReason: 'disabled',
      summaryZh: `控件「${found.label || found.uid}」当前处于禁用状态。`,
      summaryEn: `Control "${found.label || found.uid}" is currently disabled.`,
      nextSnapshot: captureSemanticUiSnapshot({
        root: env?.root,
        accountScope: liveAccountScope,
      }),
    };
  }

  const { element, uid, role, label } = found;
  let undoPatch: SemanticUiUndoPatch | undefined;

  if (req.action === 'fill') {
    if ((role !== 'input' && role !== 'slider') || req.value === undefined) {
      return {
        ok: false,
        blockedReason: 'invalid_action',
        summaryZh: `控件「${label || uid}」不支持 fill 输入操作或未提供输入值。`,
        summaryEn: `Control "${label || uid}" does not support fill or value is missing.`,
      };
    }

    const prevValue =
      role === 'slider'
        ? Number(element.value ?? 0)
        : String(element.value ?? '');
    const nextStr = String(req.value);

    await withActuationGuard(() => {
      setReactCompatibleInputValue(element, nextStr);
    });
    const stateRevAfter = bumpSemanticUiStateRev();
    undoPatch = {
      targetUid: uid,
      previousValue: prevValue,
      createdAtMs: Date.now(),
      stateRevAfter,
    };
  } else if (req.action === 'select') {
    if (req.value === undefined) {
      return {
        ok: false,
        blockedReason: 'invalid_action',
        summaryZh: `未提供下拉选择控件「${label || uid}」的目标选项值。`,
        summaryEn: `Missing option value for select control "${label || uid}".`,
      };
    }

    if (role !== 'select') {
      return {
        ok: false,
        blockedReason: 'invalid_action',
        summaryZh: `控件「${label || uid}」不是可选择下拉控件。`,
        summaryEn: `Control "${label || uid}" is not a select control.`,
      };
    }

    const prevValue = String(element.value ?? '');
    const targetValStr = String(req.value);
    let resolvedOptionValue = targetValStr;

    if (element.options && element.options.length > 0) {
      let matchedIndex = -1;
      for (let i = 0; i < element.options.length; i += 1) {
        const opt = element.options[i];
        if (!opt || opt.disabled) continue;
        const optVal = String(opt.value ?? '');
        const optLabel = collapseWhitespace(opt.text ?? opt.textContent ?? '', 120);
        if (
          optVal === targetValStr ||
          optLabel.toLowerCase() === targetValStr.toLowerCase()
        ) {
          matchedIndex = i;
          resolvedOptionValue = optVal;
          break;
        }
      }
      if (matchedIndex === -1) {
        return {
          ok: false,
          blockedReason: 'invalid_action',
          summaryZh: `下拉控件「${label || uid}」中不存在选项「${targetValStr}」。`,
          summaryEn: `Option "${targetValStr}" was not found in select "${label || uid}".`,
        };
      }
      for (let i = 0; i < element.options.length; i += 1) {
        const opt = element.options[i];
        if (opt) opt.selected = i === matchedIndex;
      }
    }

    await withActuationGuard(() => {
      setReactCompatibleInputValue(element, resolvedOptionValue);
    });
    const stateRevAfter = bumpSemanticUiStateRev();
    undoPatch = {
      targetUid: uid,
      previousValue: prevValue,
      createdAtMs: Date.now(),
      stateRevAfter,
    };
  } else if (req.action === 'toggle') {
    if (role !== 'checkbox') {
      return {
        ok: false,
        blockedReason: 'invalid_action',
        summaryZh: `控件「${label || uid}」不是复选框或开关控件。`,
        summaryEn: `Control "${label || uid}" is not a checkbox or switch.`,
      };
    }

    const isNativeInput = getTag(element) === 'input';
    const previousChecked = isNativeInput
      ? Boolean(element.checked)
      : (getAttr(element, 'aria-checked') ?? '').trim().toLowerCase() === 'true';
    const desiredChecked =
      typeof req.value === 'boolean' ? req.value : !previousChecked;

    await withActuationGuard(() => {
      if (desiredChecked !== previousChecked) {
        if (isNativeInput) {
          if (typeof element.click === 'function') {
            element.click();
          }
          if (Boolean(element.checked) !== desiredChecked) {
            setReactCompatibleChecked(element, desiredChecked);
          }
        } else {
          if (typeof element.click === 'function') {
            element.click();
          } else {
            dispatchBubblingDomEvent(element, 'click');
          }
          if (getAttr(element, 'aria-checked') !== null) {
            setAttr(element, 'aria-checked', String(desiredChecked));
          }
        }
      }
    });

    const stateRevAfter = bumpSemanticUiStateRev();
    undoPatch = {
      targetUid: uid,
      previousValue: previousChecked,
      createdAtMs: Date.now(),
      stateRevAfter,
    };
  } else if (req.action === 'click') {
    const prevSelected = extractControlSelected(element, role);
    await withActuationGuard(() => {
      if (typeof element.click === 'function') {
        element.click();
      } else {
        dispatchBubblingDomEvent(element, 'click');
      }
    });
    const stateRevAfter = bumpSemanticUiStateRev();
    if (prevSelected !== undefined) {
      undoPatch = {
        targetUid: uid,
        previousValue: prevSelected,
        createdAtMs: Date.now(),
        stateRevAfter,
      };
    }
  } else {
    return {
      ok: false,
      blockedReason: 'invalid_action',
      summaryZh: '未知的界面动作类型。',
      summaryEn: 'Unsupported semantic UI action type.',
    };
  }

  const nextSnapshot = captureSemanticUiSnapshot({
    root: env?.root,
    accountScope: liveAccountScope,
  });

  return {
    ok: true,
    summaryZh: `已执行控件「${label || uid}」的 ${req.action} 操作。`,
    summaryEn: `Executed ${req.action} on "${label || uid}".`,
    nextSnapshot,
    ...(undoPatch ? { undoPatch } : {}),
  };
}

export type SemanticUiRpcTransport = {
  emit: (event: string, payload: unknown) => Promise<void>;
  listen: <T>(event: string, handler: (payload: T) => void) => Promise<() => void>;
};

const inMemoryRpcListeners = new Map<string, Set<(payload: unknown) => void>>();

const fallbackInMemoryTransport: SemanticUiRpcTransport = {
  async emit(event: string, payload: unknown): Promise<void> {
    const set = inMemoryRpcListeners.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      listener(payload);
    }
  },
  async listen<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
    let set = inMemoryRpcListeners.get(event);
    if (!set) {
      set = new Set();
      inMemoryRpcListeners.set(event, set);
    }
    const wrapped = (raw: unknown) => handler(raw as T);
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  },
};

const tauriNativeTransport: SemanticUiRpcTransport = {
  async emit(event: string, payload: unknown): Promise<void> {
    await emit(event, payload);
  },
  async listen<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
    const unlisten = await listen<T>(event, ev => {
      handler(ev.payload);
    });
    return () => {
      unlisten();
    };
  },
};

function resolveRpcTransport(custom?: SemanticUiRpcTransport): SemanticUiRpcTransport {
  if (custom) return custom;
  if (native) return tauriNativeTransport;
  return fallbackInMemoryTransport;
}

export type SemanticUiRpcRequestWire =
  | {
      requestId: string;
      kind: 'snapshot';
      maxControls?: number;
    }
  | {
      requestId: string;
      kind: 'act';
      request?: SemanticUiActRequest;
      actRequest?: SemanticUiActRequest;
    };

export type SemanticUiRpcResponseWire =
  | {
      requestId: string;
      ok: true;
      kind: 'snapshot';
      snapshot: SemanticUiSnapshot;
    }
  | {
      requestId: string;
      ok: true;
      kind: 'act';
      result: SemanticUiActResult;
    }
  | {
      requestId: string;
      ok: false;
      error: string;
    };

export type SemanticUiMutationRecordLike = {
  type: string;
  target?: unknown;
  attributeName?: string | null;
  addedNodes?: ArrayLike<unknown>;
  removedNodes?: ArrayLike<unknown>;
};

export type SemanticUiMutationObserverLike = {
  observe: (target: unknown, options?: MutationObserverInit) => void;
  disconnect: () => void;
  takeRecords?: () => SemanticUiMutationRecordLike[];
};

export type SemanticUiMutationObserverCtor = new (
  callback: (records: readonly SemanticUiMutationRecordLike[]) => void,
) => SemanticUiMutationObserverLike;

function nodeContainsInteractiveSubtree(rawNode: unknown): boolean {
  if (!rawNode || typeof rawNode !== 'object') return false;
  const start = rawNode as DomElementLike;
  const queue: DomElementLike[] = [start];
  let visited = 0;
  while (queue.length > 0 && visited < 64) {
    const node = queue.shift()!;
    visited += 1;
    const tag = getTag(node);
    if (!tag || SKIPPED_SUBTREE_TAGS.has(tag)) continue;
    if (isOrdisOwnChatInput(node)) continue;
    if (STRUCTURAL_MUTATION_TAGS.has(tag)) return true;
    const roleAttr = (getAttr(node, 'role') ?? '').trim().toLowerCase();
    if (roleAttr && STRUCTURAL_MUTATION_ROLES.has(roleAttr)) return true;
    if (hasAttr(node, 'data-active-page') || hasAttr(node, 'data-ordis-card-action')) {
      return true;
    }
    if (node.children && node.children.length > 0) {
      for (let i = 0; i < node.children.length; i += 1) {
        const child = node.children[i];
        if (child) queue.push(child);
      }
    }
  }
  return false;
}

function hasInteractiveMutationRecords(
  records: readonly SemanticUiMutationRecordLike[],
): boolean {
  for (const record of records) {
    if (!record) continue;
    if (record.type === 'attributes') {
      if (record.attributeName === 'data-ordis-uid') continue;
      const target =
        record.target && typeof record.target === 'object'
          ? (record.target as DomElementLike)
          : null;
      if (target && isOrdisOwnChatInput(target)) continue;
      return true;
    }
    if (record.type === 'childList') {
      const added = record.addedNodes;
      if (added) {
        for (let i = 0; i < added.length; i += 1) {
          if (nodeContainsInteractiveSubtree(added[i])) return true;
        }
      }
      const removed = record.removedNodes;
      if (removed) {
        for (let i = 0; i < removed.length; i += 1) {
          if (nodeContainsInteractiveSubtree(removed[i])) return true;
        }
      }
    }
  }
  return false;
}

export type MainWindowSemanticUiHostOptions = {
  root?: ParentNode;
  getAccountScope?: () => string;
  getActiveRoute?: () => { page: string; subView?: string };
  navigate?: (route: { page: string; view?: string }) => void;
  getInterruptibility?: () =>
    | { gameForeground?: boolean; exclusiveFullscreen?: boolean }
    | undefined;
  transport?: SemanticUiRpcTransport;
  mutationThrottleMs?: number;
  MutationObserverImpl?: SemanticUiMutationObserverCtor;
};

export function installMainWindowSemanticUiHost(
  options?: MainWindowSemanticUiHostOptions,
): () => void {
  const root = resolveDefaultRoot(options?.root);
  const transport = resolveRpcTransport(options?.transport);
  let disposed = false;
  let unlistenRpc: (() => void) | null = null;

  const readRouteKey = (): string | null => {
    const route = options?.getActiveRoute?.();
    if (!route) return null;
    return `${route.page ?? ''}::${route.subView ?? ''}`;
  };
  let lastObservedRouteKey = readRouteKey();

  const syncObservedRoute = (): boolean => {
    if (disposed || actuationGuardDepth > 0) return false;
    const nextKey = readRouteKey();
    if (nextKey === null) return false;
    if (lastObservedRouteKey !== null && nextKey !== lastObservedRouteKey) {
      lastObservedRouteKey = nextKey;
      bumpSemanticUiStateRev();
      return true;
    }
    lastObservedRouteKey = nextKey;
    return false;
  };

  const throttleMs = Math.max(
    0,
    Math.floor(options?.mutationThrottleMs ?? DEFAULT_MUTATION_THROTTLE_MS),
  );
  let lastMutationBumpAtMs = -Infinity;
  let trailingMutationTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleThrottledRevBump = () => {
    if (disposed || actuationGuardDepth > 0) return;
    const now = Date.now();
    const elapsed = now - lastMutationBumpAtMs;
    if (throttleMs <= 0 || elapsed >= throttleMs) {
      if (trailingMutationTimer !== null) {
        clearTimeout(trailingMutationTimer);
        trailingMutationTimer = null;
      }
      lastMutationBumpAtMs = now;
      bumpSemanticUiStateRev();
      return;
    }
    if (trailingMutationTimer === null) {
      const waitMs = Math.max(1, throttleMs - elapsed);
      trailingMutationTimer = setTimeout(() => {
        trailingMutationTimer = null;
        if (disposed || actuationGuardDepth > 0) return;
        lastMutationBumpAtMs = Date.now();
        bumpSemanticUiStateRev();
      }, waitMs);
    }
  };

  const onPassiveMutationEvent = (ev: Event) => {
    if (actuationGuardDepth > 0) return;
    const target = (ev as { target?: DomElementLike | null }).target ?? null;
    if (target && isOrdisOwnChatInput(target)) return;
    bumpSemanticUiStateRev();
  };

  const domEvents = ['click', 'input', 'change'] as const;
  const listenerOpts: AddEventListenerOptions = { capture: true, passive: true };

  if (root && typeof root.addEventListener === 'function') {
    for (const evtName of domEvents) {
      root.addEventListener(evtName, onPassiveMutationEvent, listenerOpts);
    }
  }

  const winTarget =
    typeof window !== 'undefined' && typeof window.addEventListener === 'function'
      ? window
      : null;
  const onRoutePop = () => {
    if (actuationGuardDepth > 0) return;
    lastObservedRouteKey = readRouteKey();
    bumpSemanticUiStateRev();
  };
  if (winTarget) {
    winTarget.addEventListener('popstate', onRoutePop, { passive: true });
    winTarget.addEventListener('hashchange', onRoutePop, { passive: true });
    winTarget.addEventListener(ORDIS_SEMANTIC_UI_ROUTE_CHANGE_EVENT, onRoutePop, {
      passive: true,
    });
  }

  const observeTarget = root?.body ?? root?.documentElement ?? root;
  const ObserverCtor =
    options?.MutationObserverImpl ??
    (typeof MutationObserver === 'function'
      ? (MutationObserver as unknown as SemanticUiMutationObserverCtor)
      : null);
  let mutationObserver: SemanticUiMutationObserverLike | null = null;
  let observerDrainCallback: (() => void) | null = null;
  if (ObserverCtor && observeTarget) {
    try {
      mutationObserver = new ObserverCtor(records => {
        if (disposed || actuationGuardDepth > 0) return;
        if (syncObservedRoute()) return;
        if (hasInteractiveMutationRecords(records)) {
          scheduleThrottledRevBump();
        }
      });
      mutationObserver.observe(observeTarget, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: INTERACTIVE_MUTATION_ATTRS,
      });
      if (typeof mutationObserver.takeRecords === 'function') {
        const obs = mutationObserver;
        observerDrainCallback = () => {
          obs.takeRecords?.();
        };
        activeObserverDrainCallbacks.add(observerDrainCallback);
      }
    } catch {
      mutationObserver = null;
    }
  }

  void transport
    .listen<SemanticUiRpcRequestWire>(
      ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcRequest,
      payload => {
        if (disposed || !payload || typeof payload.requestId !== 'string') return;
        const requestId = payload.requestId;
        const scope = options?.getAccountScope?.() ?? 'default';
        syncObservedRoute();
        const activeRoute = options?.getActiveRoute?.();

        if (payload.kind === 'snapshot') {
          try {
            const snapshot = captureSemanticUiSnapshot({
              root: options?.root,
              accountScope: scope,
              activePage: activeRoute?.page,
              activeSubView: activeRoute?.subView,
              maxControls: payload.maxControls,
            });
            const resp: SemanticUiRpcResponseWire = {
              requestId,
              ok: true,
              kind: 'snapshot',
              snapshot,
            };
            void transport
              .emit(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse, resp)
              .catch(() => {});
          } catch (err) {
            const resp: SemanticUiRpcResponseWire = {
              requestId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
            void transport
              .emit(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse, resp)
              .catch(() => {});
          }
          return;
        }

        const actReq = payload.kind === 'act' ? (payload.request ?? payload.actRequest) : undefined;
        if (payload.kind === 'act' && actReq) {
          void executeSemanticUiAction(actReq, {
            root: options?.root,
            accountScope: scope,
            navigate: options?.navigate,
            interruptibility: options?.getInterruptibility?.(),
          })
            .then(result => {
              lastObservedRouteKey = readRouteKey();
              const resp: SemanticUiRpcResponseWire = {
                requestId,
                ok: true,
                kind: 'act',
                result,
              };
              return transport.emit(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse, resp);
            })
            .catch(err => {
              const resp: SemanticUiRpcResponseWire = {
                requestId,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              };
              return transport.emit(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse, resp);
            })
            .catch(() => {});
        }
      },
    )
    .then(off => {
      if (disposed) {
        off();
      } else {
        unlistenRpc = off;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (trailingMutationTimer !== null) {
      clearTimeout(trailingMutationTimer);
      trailingMutationTimer = null;
    }
    if (observerDrainCallback) {
      activeObserverDrainCallbacks.delete(observerDrainCallback);
      observerDrainCallback = null;
    }
    if (mutationObserver) {
      try {
        mutationObserver.disconnect();
      } catch {
        // Ignore observer disconnect failures.
      }
      mutationObserver = null;
    }
    if (unlistenRpc) {
      unlistenRpc();
      unlistenRpc = null;
    }
    if (root && typeof root.removeEventListener === 'function') {
      for (const evtName of domEvents) {
        root.removeEventListener(evtName, onPassiveMutationEvent, { capture: true });
      }
    }
    if (winTarget) {
      winTarget.removeEventListener('popstate', onRoutePop);
      winTarget.removeEventListener('hashchange', onRoutePop);
      winTarget.removeEventListener(ORDIS_SEMANTIC_UI_ROUTE_CHANGE_EVENT, onRoutePop);
    }
  };
}

export type FloatSemanticUiRpcCall =
  | {
      kind: 'snapshot';
      maxControls?: number;
    }
  | {
      kind: 'act';
      request: SemanticUiActRequest;
    }
  | {
      kind: 'act';
      actRequest: SemanticUiActRequest;
    };

export type SemanticUiRpcClientOptions = {
  timeoutMs?: number;
  transport?: SemanticUiRpcTransport;
};

export function requestMainWindowSemanticUiFromFloat(
  call: { kind: 'snapshot'; maxControls?: number },
  options?: SemanticUiRpcClientOptions,
): Promise<SemanticUiSnapshot>;
export function requestMainWindowSemanticUiFromFloat(
  call:
    | { kind: 'act'; request: SemanticUiActRequest }
    | { kind: 'act'; actRequest: SemanticUiActRequest },
  options?: SemanticUiRpcClientOptions,
): Promise<SemanticUiActResult>;
export async function requestMainWindowSemanticUiFromFloat(
  call: FloatSemanticUiRpcCall,
  options?: SemanticUiRpcClientOptions,
): Promise<SemanticUiSnapshot | SemanticUiActResult> {
  const transport = resolveRpcTransport(options?.transport);
  const timeoutMs = Math.max(100, Math.floor(options?.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS));
  rpcSequence += 1;
  const requestId = `ordis-ui-rpc-${Date.now()}-${rpcSequence}`;

  const cleanup: {
    unlisten: (() => void) | null;
    timer: ReturnType<typeof setTimeout> | null;
  } = {
    unlisten: null,
    timer: null,
  };
  let settled = false;

  try {
    return await new Promise<SemanticUiSnapshot | SemanticUiActResult>((resolve, reject) => {
      const finishResolve = (value: SemanticUiSnapshot | SemanticUiActResult) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      cleanup.timer = setTimeout(() => {
        finishReject(new Error(`Semantic UI RPC timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      transport
        .listen<SemanticUiRpcResponseWire>(
          ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse,
          payload => {
            if (settled || !payload || payload.requestId !== requestId) return;
            if (!payload.ok) {
              finishReject(new Error(payload.error || 'Semantic UI RPC failed'));
              return;
            }
            if (payload.kind === 'snapshot') {
              finishResolve(payload.snapshot);
            } else {
              finishResolve(payload.result);
            }
          },
        )
        .then(off => {
          if (settled) {
            try {
              off();
            } catch {
              // Ignore late cleanup failure
            }
            return;
          }
          cleanup.unlisten = off;
          const actPayload =
            call.kind === 'act'
              ? ('request' in call ? call.request : call.actRequest)
              : undefined;
          const wire: SemanticUiRpcRequestWire =
            call.kind === 'snapshot'
              ? { requestId, kind: 'snapshot', maxControls: call.maxControls }
              : { requestId, kind: 'act', request: actPayload };
          return transport.emit(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcRequest, wire);
        })
        .catch(err => {
          finishReject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  } finally {
    settled = true;
    if (cleanup.timer !== null) clearTimeout(cleanup.timer);
    if (cleanup.unlisten) {
      const off = cleanup.unlisten;
      cleanup.unlisten = null;
      off();
    }
  }
}
