import {
  APP_ACTION_PROPOSAL_KINDS,
  type AppActionProposalOpKind,
} from '../appCapabilitiesModel.ts';
import type {
  SandboxDatasetName,
  SemanticUiActRequest,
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

export const WIDGET_HOST_SCRIPT_PATH = '/ordis-widget-host.js' as const;
export const WIDGET_INIT_META_NAME = 'tenno-widget-init' as const;
export const WIDGET_BRIDGE_TOKEN_ATTR = 'data-tenno-bridge-token' as const;

export const WIDGET_HOST_SCRIPT_SHA256 =
  'sha256-sX9Jh1y1KFhOQZHodfpIuviZMc+UUFs86PkWwWINLEI=' as const;

export const WIDGET_CSP_CONTENT =
  `default-src 'none'; script-src '${WIDGET_HOST_SCRIPT_SHA256}'; style-src 'unsafe-inline'; img-src data: blob:;` as const;

export const WIDGET_HOST_BRIDGE_SCRIPT = [
  "(function (g) {",
  "  'use strict';",
  "",
  "  var DEFAULT_CHANNEL = 'tenno-widget-v1';",
  "  var META_NAME = 'tenno-widget-init';",
  "  var TOKEN_ATTR = 'data-tenno-bridge-token';",
  "  var doc = g.document;",
  "  var parentWin = g.parent;",
  "",
  "  function readMetaConfig() {",
  "    if (!doc || typeof doc.querySelector !== 'function') return null;",
  "    var meta = doc.querySelector('meta[name=\"' + META_NAME + '\"]');",
  "    if (!meta || typeof meta.getAttribute !== 'function') return null;",
  "    var raw = meta.getAttribute('content');",
  "    if (!raw) return null;",
  "    try {",
  "      var parsed = JSON.parse(raw);",
  "      return parsed && typeof parsed === 'object' ? parsed : null;",
  "    } catch (_) {",
  "      return null;",
  "    }",
  "  }",
  "",
  "  var initCfg = readMetaConfig() || {};",
  "",
  "  function readBridgeToken() {",
  "    if (doc && doc.body && typeof doc.body.getAttribute === 'function') {",
  "      var fromBody = doc.body.getAttribute(TOKEN_ATTR);",
  "      if (typeof fromBody === 'string' && fromBody.trim()) {",
  "        return fromBody.trim();",
  "      }",
  "    }",
  "    if (typeof initCfg.bridgeToken === 'string' && initCfg.bridgeToken) {",
  "      return initCfg.bridgeToken;",
  "    }",
  "    if (typeof initCfg.instanceNonce === 'string' && initCfg.instanceNonce) {",
  "      return initCfg.instanceNonce;",
  "    }",
  "    return '';",
  "  }",
  "",
  "  var CHANNEL = typeof initCfg.channel === 'string' && initCfg.channel ? initCfg.channel : DEFAULT_CHANNEL;",
  "  var BRIDGE_TOKEN = readBridgeToken();",
  "  var INITIAL_DATA = Object.prototype.hasOwnProperty.call(initCfg, 'initialData') ? initCfg.initialData : null;",
  "  var LANG = initCfg.lang === 'en' ? 'en' : 'zh';",
  "  var MIN_H = typeof initCfg.minHeight === 'number' && Number.isFinite(initCfg.minHeight) ? initCfg.minHeight : 120;",
  "  var MAX_H = typeof initCfg.maxHeight === 'number' && Number.isFinite(initCfg.maxHeight) ? initCfg.maxHeight : 680;",
  "  var DEFAULT_H = typeof initCfg.defaultHeight === 'number' && Number.isFinite(initCfg.defaultHeight) ? initCfg.defaultHeight : 280;",
  "",
  "  var readyPosted = false;",
  "  var lastHeight = 0;",
  "",
  "  function clampHeight(value) {",
  "    var num = typeof value === 'number' && Number.isFinite(value) ? Math.ceil(value) : DEFAULT_H;",
  "    return Math.min(MAX_H, Math.max(MIN_H, num));",
  "  }",
  "",
  "  function postToHost(type, payload) {",
  "    if (!BRIDGE_TOKEN || !parentWin || typeof parentWin.postMessage !== 'function') return;",
  "    parentWin.postMessage(",
  "      {",
  "        channel: CHANNEL,",
  "        bridgeToken: BRIDGE_TOKEN,",
  "        instanceNonce: BRIDGE_TOKEN,",
  "        type: type,",
  "        payload: payload,",
  "      },",
  "      '*',",
  "    );",
  "  }",
  "",
  "  function postReadyOnce() {",
  "    if (readyPosted || !BRIDGE_TOKEN) return;",
  "    readyPosted = true;",
  "    postToHost('ready', { lang: LANG });",
  "  }",
  "",
  "  function reportHeight(explicitHeight) {",
  "    var measured = explicitHeight;",
  "    if (typeof measured !== 'number' || !Number.isFinite(measured)) {",
  "      var bodyEl = doc ? doc.body : null;",
  "      var rootEl = doc ? doc.documentElement : null;",
  "      if (bodyEl) {",
  "        var rectH =",
  "          typeof bodyEl.getBoundingClientRect === 'function'",
  "            ? Math.ceil(bodyEl.getBoundingClientRect().height)",
  "            : 0;",
  "        measured = Math.max(bodyEl.scrollHeight || 0, bodyEl.offsetHeight || 0, rectH);",
  "      } else if (rootEl) {",
  "        measured = rootEl.scrollHeight || DEFAULT_H;",
  "      } else {",
  "        measured = DEFAULT_H;",
  "      }",
  "    }",
  "    var clamped = clampHeight(measured);",
  "    if (clamped !== lastHeight) {",
  "      lastHeight = clamped;",
  "      postToHost('resize', { height: clamped });",
  "    }",
  "    return clamped;",
  "  }",
  "",
  "  var api = Object.freeze({",
  "    get initialData() {",
  "      return INITIAL_DATA;",
  "    },",
  "    get lang() {",
  "      return LANG;",
  "    },",
  "    navigate: function (page, view) {",
  "      var payload =",
  "        view === undefined",
  "          ? { page: String(page == null ? '' : page) }",
  "          : { page: String(page == null ? '' : page), view: String(view) };",
  "      postToHost('navigate', payload);",
  "    },",
  "    openItem: function (itemIdOrQuery) {",
  "      postToHost('open_item', {",
  "        itemIdOrQuery: String(itemIdOrQuery == null ? '' : itemIdOrQuery),",
  "      });",
  "    },",
  "    stageAction: function (action) {",
  "      postToHost('stage_action', action);",
  "    },",
  "    askOrdis: function (prompt) {",
  "      postToHost('ask_ordis', { prompt: String(prompt == null ? '' : prompt) });",
  "    },",
  "    copyText: function (text) {",
  "      postToHost('copy_text', { text: String(text == null ? '' : text) });",
  "    },",
  "    reportHeight: reportHeight,",
  "  });",
  "",
  "  if (!Object.prototype.hasOwnProperty.call(g, 'tennoWidget')) {",
  "    Object.defineProperty(g, 'tennoWidget', {",
  "      value: api,",
  "      writable: false,",
  "      configurable: false,",
  "      enumerable: true,",
  "    });",
  "  }",
  "",
  "  function hasAttr(el, name) {",
  "    return Boolean(el && typeof el.hasAttribute === 'function' && el.hasAttribute(name));",
  "  }",
  "",
  "  function getAttr(el, name) {",
  "    if (!el || typeof el.getAttribute !== 'function') return null;",
  "    return el.getAttribute(name);",
  "  }",
  "",
  "  function closestWithAttr(node, attr) {",
  "    var cur = node;",
  "    while (cur && cur !== doc) {",
  "      if (hasAttr(cur, attr)) return cur;",
  "      cur = cur.parentElement || cur.parentNode || null;",
  "    }",
  "    return null;",
  "  }",
  "",
  "  function closestTag(node, tagName) {",
  "    var target = tagName.toUpperCase();",
  "    var cur = node;",
  "    while (cur && cur !== doc) {",
  "      if (typeof cur.tagName === 'string' && cur.tagName.toUpperCase() === target) {",
  "        return cur;",
  "      }",
  "      cur = cur.parentElement || cur.parentNode || null;",
  "    }",
  "    return null;",
  "  }",
  "",
  "  function safeQueryAll(root, selector) {",
  "    if (!root || typeof root.querySelectorAll !== 'function') return [];",
  "    try {",
  "      return Array.prototype.slice.call(root.querySelectorAll(selector));",
  "    } catch (_) {",
  "      return [];",
  "    }",
  "  }",
  "",
  "  function safeQueryOne(root, selector) {",
  "    if (!root || typeof root.querySelector !== 'function') return null;",
  "    try {",
  "      return root.querySelector(selector);",
  "    } catch (_) {",
  "      return null;",
  "    }",
  "  }",
  "",
  "  function collectFormValues(formEl) {",
  "    var values = {};",
  "    if (!formEl) return values;",
  "    var fields = safeQueryAll(formEl, 'input[name], select[name], textarea[name]');",
  "    for (var i = 0; i < fields.length; i += 1) {",
  "      var field = fields[i];",
  "      var name = getAttr(field, 'name');",
  "      if (!name || field.disabled) continue;",
  "      var type = String(field.type || getAttr(field, 'type') || '').toLowerCase();",
  "      if (type === 'checkbox') {",
  "        values[name] = Boolean(field.checked);",
  "      } else if (type === 'radio') {",
  "        if (field.checked) values[name] = field.value;",
  "      } else if (type === 'number' || type === 'range') {",
  "        var num = Number(field.value);",
  "        values[name] = field.value !== '' && Number.isFinite(num) ? num : field.value;",
  "      } else {",
  "        values[name] = field.value;",
  "      }",
  "    }",
  "    return values;",
  "  }",
  "",
  "  function parseJsonObject(raw) {",
  "    if (!raw || typeof raw !== 'string') return null;",
  "    try {",
  "      var parsed = JSON.parse(raw);",
  "      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {",
  "        return parsed;",
  "      }",
  "    } catch (_) {",
  "      return null;",
  "    }",
  "    return null;",
  "  }",
  "",
  "  function triggerDeclarativeAction(el, formEl) {",
  "    var raw = (getAttr(el, 'data-tenno-action') || '').trim();",
  "    if (!raw) return false;",
  "    var formValues = formEl ? collectFormValues(formEl) : null;",
  "    var parsedAction = raw.charAt(0) === '{' ? parseJsonObject(raw) : null;",
  "    if (parsedAction) {",
  "      var mergedPayload =",
  "        parsedAction.payload && typeof parsedAction.payload === 'object' && !Array.isArray(parsedAction.payload)",
  "          ? Object.assign({}, parsedAction.payload, formValues || {})",
  "          : Object.assign({}, formValues || {});",
  "      api.stageAction(Object.assign({}, parsedAction, { payload: mergedPayload }));",
  "      return true;",
  "    }",
  "",
  "    var textLabel = String(el.textContent || '').replace(/\\s+/g, ' ').trim();",
  "    var sharedLabel = (getAttr(el, 'data-tenno-label') || '').trim();",
  "    var labelZh = (getAttr(el, 'data-tenno-label-zh') || sharedLabel || textLabel || raw).trim();",
  "    var labelEn = (getAttr(el, 'data-tenno-label-en') || sharedLabel || textLabel || labelZh || raw).trim();",
  "    var riskTier = (getAttr(el, 'data-tenno-risk') || 'local_reversible').trim();",
  "    var payloadObj = parseJsonObject(getAttr(el, 'data-tenno-payload') || '') || {};",
  "    if (formValues) {",
  "      payloadObj = Object.assign({}, payloadObj, formValues);",
  "    }",
  "    var action = {",
  "      actionId: raw,",
  "      labelZh: labelZh,",
  "      labelEn: labelEn,",
  "      riskTier: riskTier,",
  "      payload: payloadObj,",
  "    };",
  "    var revRaw = getAttr(el, 'data-tenno-state-rev');",
  "    if (revRaw !== null && revRaw !== '') {",
  "      var revNum = Number(revRaw);",
  "      if (Number.isInteger(revNum) && revNum >= 0) {",
  "        action.expectedStateRev = revNum;",
  "      }",
  "    }",
  "    api.stageAction(action);",
  "    return true;",
  "  }",
  "",
  "  function triggerDeclarativeAsk(el, formEl) {",
  "    var prompt = (getAttr(el, 'data-tenno-ask') || '').trim();",
  "    var formValues = formEl ? collectFormValues(formEl) : null;",
  "    if (prompt && formValues) {",
  "      prompt = prompt.replace(/\\{\\{([A-Za-z0-9_-]+)\\}\\}/g, function (_, key) {",
  "        return Object.prototype.hasOwnProperty.call(formValues, key) ? String(formValues[key]) : '';",
  "      });",
  "    }",
  "    if (!prompt) {",
  "      var sourceSel = (getAttr(el, 'data-tenno-ask-source') || '').trim();",
  "      var sourceEl = sourceSel ? safeQueryOne(doc, sourceSel) : null;",
  "      if (!sourceEl && formEl) {",
  "        sourceEl =",
  "          safeQueryOne(formEl, '[name=\"prompt\"]') ||",
  "          safeQueryOne(formEl, 'textarea') ||",
  "          safeQueryOne(formEl, 'input[type=\"text\"], input:not([type])');",
  "      }",
  "      if (sourceEl) {",
  "        prompt = String(sourceEl.value !== undefined ? sourceEl.value : sourceEl.textContent || '').trim();",
  "      }",
  "    }",
  "    if (!prompt) return false;",
  "    api.askOrdis(prompt);",
  "    return true;",
  "  }",
  "",
  "  function triggerDeclarativeCopy(el) {",
  "    var text = getAttr(el, 'data-tenno-copy');",
  "    if (!text) {",
  "      var targetSel = (getAttr(el, 'data-tenno-copy-target') || '').trim();",
  "      var targetEl = targetSel ? safeQueryOne(doc, targetSel) : null;",
  "      if (targetEl) {",
  "        text = String(targetEl.value !== undefined ? targetEl.value : targetEl.textContent || '');",
  "      } else {",
  "        text = String(el.textContent || '');",
  "      }",
  "    }",
  "    var trimmed = String(text || '').trim();",
  "    if (!trimmed) return false;",
  "    api.copyText(trimmed);",
  "    return true;",
  "  }",
  "",
  "  function handleTabClick(el) {",
  "    var tabId = getAttr(el, 'data-tenno-tab');",
  "    if (tabId === null) return;",
  "    var group = getAttr(el, 'data-tenno-tab-group') || '';",
  "    var triggers = safeQueryAll(doc, '[data-tenno-tab]');",
  "    for (var i = 0; i < triggers.length; i += 1) {",
  "      var btn = triggers[i];",
  "      if ((getAttr(btn, 'data-tenno-tab-group') || '') !== group) continue;",
  "      var active = getAttr(btn, 'data-tenno-tab') === tabId;",
  "      if (typeof btn.setAttribute === 'function') {",
  "        btn.setAttribute('aria-selected', active ? 'true' : 'false');",
  "      }",
  "      if (btn.classList && typeof btn.classList.toggle === 'function') {",
  "        btn.classList.toggle('is-active', active);",
  "      }",
  "    }",
  "    var panels = safeQueryAll(doc, '[data-tenno-tab-panel]');",
  "    for (var j = 0; j < panels.length; j += 1) {",
  "      var panel = panels[j];",
  "      if ((getAttr(panel, 'data-tenno-tab-group') || '') !== group) continue;",
  "      var visible = getAttr(panel, 'data-tenno-tab-panel') === tabId;",
  "      panel.hidden = !visible;",
  "      if (panel.classList && typeof panel.classList.toggle === 'function') {",
  "        panel.classList.toggle('is-active', visible);",
  "      }",
  "    }",
  "    reportHeight();",
  "  }",
  "",
  "  function resolveFilterItems(filterKey) {",
  "    if (filterKey && (filterKey.charAt(0) === '#' || filterKey.charAt(0) === '.')) {",
  "      var container = safeQueryOne(doc, filterKey);",
  "      if (!container) return [];",
  "      var tagged = safeQueryAll(container, '[data-tenno-filter-item]');",
  "      if (tagged.length > 0) return tagged;",
  "      var rows = safeQueryAll(container, 'tbody tr');",
  "      if (rows.length > 0) return rows;",
  "      return container.children ? Array.prototype.slice.call(container.children) : [];",
  "    }",
  "    if (filterKey) {",
  "      var grouped = safeQueryAll(doc, '[data-tenno-filter-group=\"' + filterKey + '\"] [data-tenno-filter-item]');",
  "      if (grouped.length > 0) return grouped;",
  "      var named = safeQueryAll(doc, '[data-tenno-filter-item=\"' + filterKey + '\"]');",
  "      if (named.length > 0) return named;",
  "    }",
  "    return safeQueryAll(doc, '[data-tenno-filter-item]');",
  "  }",
  "",
  "  function applyDeclarativeFilter(triggerEl) {",
  "    var filterKey = (getAttr(triggerEl, 'data-tenno-filter') || '').trim();",
  "    var hasFixedVal = hasAttr(triggerEl, 'data-tenno-filter-value');",
  "    var rawQuery = hasFixedVal",
  "      ? getAttr(triggerEl, 'data-tenno-filter-value') || ''",
  "      : String(triggerEl.value !== undefined ? triggerEl.value : '');",
  "    var needle = rawQuery.trim().toLowerCase();",
  "    var items = resolveFilterItems(filterKey);",
  "    for (var i = 0; i < items.length; i += 1) {",
  "      var item = items[i];",
  "      var hay = String(getAttr(item, 'data-tenno-filter-text') || item.textContent || '').toLowerCase();",
  "      item.hidden = needle.length > 0 && hay.indexOf(needle) === -1;",
  "    }",
  "    if (hasFixedVal) {",
  "      var peers = safeQueryAll(doc, '[data-tenno-filter][data-tenno-filter-value]');",
  "      for (var j = 0; j < peers.length; j += 1) {",
  "        var peer = peers[j];",
  "        if ((getAttr(peer, 'data-tenno-filter') || '').trim() !== filterKey) continue;",
  "        var isMatch = peer === triggerEl;",
  "        if (typeof peer.setAttribute === 'function') {",
  "          peer.setAttribute('aria-pressed', isMatch ? 'true' : 'false');",
  "        }",
  "        if (peer.classList && typeof peer.classList.toggle === 'function') {",
  "          peer.classList.toggle('is-active', isMatch);",
  "        }",
  "      }",
  "    }",
  "    reportHeight();",
  "  }",
  "",
  "  function parseSortableNumber(raw) {",
  "    var cleaned = String(raw || '').trim();",
  "    if (!cleaned) return null;",
  "    if (!/^-?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:%|p|pt|plat|endo|cr))?$/i.test(cleaned)) {",
  "      return null;",
  "    }",
  "    var numericPart = cleaned.replace(/,/g, '').replace(/\\s*(?:%|p|pt|plat|endo|cr)$/i, '');",
  "    var num = Number(numericPart);",
  "    return Number.isFinite(num) ? num : null;",
  "  }",
  "",
  "  function extractRowSortValue(row, sortKey, triggerEl) {",
  "    if (sortKey) {",
  "      var explicit = getAttr(row, 'data-sort-' + sortKey);",
  "      if (explicit !== null) return explicit;",
  "    }",
  "    var colIdx = /^\\d+$/.test(sortKey)",
  "      ? Number(sortKey)",
  "      : triggerEl && typeof triggerEl.cellIndex === 'number' && triggerEl.cellIndex >= 0",
  "        ? triggerEl.cellIndex",
  "        : -1;",
  "    if (colIdx >= 0 && row.children && row.children[colIdx]) {",
  "      var cell = row.children[colIdx];",
  "      var cellVal = getAttr(cell, 'data-sort-value');",
  "      return cellVal !== null ? cellVal : String(cell.textContent || '');",
  "    }",
  "    if (sortKey) {",
  "      var keyed = safeQueryOne(row, '[data-sort-key=\"' + sortKey + '\"]');",
  "      if (keyed) {",
  "        var keyedVal = getAttr(keyed, 'data-sort-value');",
  "        return keyedVal !== null ? keyedVal : String(keyed.textContent || '');",
  "      }",
  "    }",
  "    return String(row.textContent || '');",
  "  }",
  "",
  "  function applyDeclarativeSort(triggerEl) {",
  "    var sortKey = (getAttr(triggerEl, 'data-tenno-sort') || '').trim();",
  "    var targetSel = (getAttr(triggerEl, 'data-tenno-sort-target') || '').trim();",
  "    var listEl = null;",
  "    if (targetSel) {",
  "      var found = safeQueryOne(doc, targetSel);",
  "      if (found) {",
  "        listEl =",
  "          typeof found.tagName === 'string' && found.tagName.toUpperCase() === 'TABLE'",
  "            ? (found.tBodies && found.tBodies[0]) || safeQueryOne(found, 'tbody') || found",
  "            : found;",
  "      }",
  "    }",
  "    if (!listEl) {",
  "      var tableEl = closestTag(triggerEl, 'TABLE');",
  "      if (tableEl) {",
  "        listEl = (tableEl.tBodies && tableEl.tBodies[0]) || safeQueryOne(tableEl, 'tbody');",
  "      }",
  "    }",
  "    if (!listEl) {",
  "      listEl = safeQueryOne(doc, '[data-tenno-sort-list]');",
  "    }",
  "    if (!listEl || !listEl.children) return;",
  "",
  "    var prevDir = getAttr(triggerEl, 'data-tenno-sort-dir');",
  "    var defaultDir = getAttr(triggerEl, 'data-tenno-sort-default') === 'desc' ? 'desc' : 'asc';",
  "    var nextDir = prevDir === 'asc' ? 'desc' : prevDir === 'desc' ? 'asc' : defaultDir;",
  "    var rows = Array.prototype.slice.call(listEl.children);",
  "",
  "    rows.sort(function (a, b) {",
  "      var rawA = extractRowSortValue(a, sortKey, triggerEl);",
  "      var rawB = extractRowSortValue(b, sortKey, triggerEl);",
  "      var numA = parseSortableNumber(rawA);",
  "      var numB = parseSortableNumber(rawB);",
  "      var cmp =",
  "        numA !== null && numB !== null",
  "          ? numA - numB",
  "          : String(rawA).trim().localeCompare(String(rawB).trim(), undefined, {",
  "              numeric: true,",
  "              sensitivity: 'base',",
  "            });",
  "      return nextDir === 'desc' ? -cmp : cmp;",
  "    });",
  "",
  "    for (var i = 0; i < rows.length; i += 1) {",
  "      if (typeof listEl.appendChild === 'function') {",
  "        listEl.appendChild(rows[i]);",
  "      }",
  "    }",
  "",
  "    var scope = closestTag(triggerEl, 'TABLE') || triggerEl.parentElement || doc;",
  "    var peers = safeQueryAll(scope, '[data-tenno-sort]');",
  "    for (var j = 0; j < peers.length; j += 1) {",
  "      var peer = peers[j];",
  "      if (peer === triggerEl) {",
  "        if (typeof peer.setAttribute === 'function') {",
  "          peer.setAttribute('data-tenno-sort-dir', nextDir);",
  "          peer.setAttribute('aria-sort', nextDir === 'asc' ? 'ascending' : 'descending');",
  "        }",
  "      } else if (typeof peer.removeAttribute === 'function') {",
  "        peer.removeAttribute('data-tenno-sort-dir');",
  "        peer.removeAttribute('aria-sort');",
  "      }",
  "    }",
  "    reportHeight();",
  "  }",
  "",
  "  function isFormSubmitButton(el) {",
  "    if (!el || typeof el.tagName !== 'string') return false;",
  "    var tag = el.tagName.toUpperCase();",
  "    if (tag === 'BUTTON') {",
  "      var btnType = (getAttr(el, 'type') || 'submit').toLowerCase();",
  "      return btnType === 'submit';",
  "    }",
  "    if (tag === 'INPUT') {",
  "      return (getAttr(el, 'type') || '').toLowerCase() === 'submit';",
  "    }",
  "    return false;",
  "  }",
  "",
  "  function attachDeclarativeHandlers() {",
  "    if (!doc || typeof doc.addEventListener !== 'function') return;",
  "",
  "    doc.addEventListener('click', function (ev) {",
  "      var target = ev && ev.target ? ev.target : null;",
  "      if (!target) return;",
  "",
  "      var tabEl = closestWithAttr(target, 'data-tenno-tab');",
  "      if (tabEl) {",
  "        handleTabClick(tabEl);",
  "        return;",
  "      }",
  "",
  "      var sortEl = closestWithAttr(target, 'data-tenno-sort');",
  "      if (sortEl) {",
  "        applyDeclarativeSort(sortEl);",
  "        return;",
  "      }",
  "",
  "      var filterBtn = closestWithAttr(target, 'data-tenno-filter-value');",
  "      if (filterBtn && hasAttr(filterBtn, 'data-tenno-filter')) {",
  "        applyDeclarativeFilter(filterBtn);",
  "        return;",
  "      }",
  "",
  "      var copyEl = closestWithAttr(target, 'data-tenno-copy');",
  "      if (copyEl) {",
  "        triggerDeclarativeCopy(copyEl);",
  "        return;",
  "      }",
  "",
  "      var navEl = closestWithAttr(target, 'data-tenno-navigate');",
  "      if (navEl) {",
  "        var page = (getAttr(navEl, 'data-tenno-navigate') || '').trim();",
  "        var view = getAttr(navEl, 'data-tenno-view');",
  "        if (page) {",
  "          api.navigate(page, view !== null && view !== '' ? view : undefined);",
  "        }",
  "        return;",
  "      }",
  "",
  "      var openItemEl = closestWithAttr(target, 'data-tenno-open-item');",
  "      if (openItemEl) {",
  "        var itemQuery = (getAttr(openItemEl, 'data-tenno-open-item') || '').trim();",
  "        if (itemQuery) {",
  "          api.openItem(itemQuery);",
  "        }",
  "        return;",
  "      }",
  "",
  "      var actionEl = closestWithAttr(target, 'data-tenno-action');",
  "      if (actionEl && String(actionEl.tagName || '').toUpperCase() !== 'FORM') {",
  "        if (typeof ev.preventDefault === 'function') ev.preventDefault();",
  "        triggerDeclarativeAction(actionEl, closestTag(actionEl, 'FORM'));",
  "        return;",
  "      }",
  "",
  "      var askEl = closestWithAttr(target, 'data-tenno-ask');",
  "      if (askEl && String(askEl.tagName || '').toUpperCase() !== 'FORM') {",
  "        if (typeof ev.preventDefault === 'function') ev.preventDefault();",
  "        triggerDeclarativeAsk(askEl, closestTag(askEl, 'FORM'));",
  "        return;",
  "      }",
  "",
  "      var buttonEl = closestTag(target, 'BUTTON') || closestTag(target, 'INPUT');",
  "      if (buttonEl && isFormSubmitButton(buttonEl)) {",
  "        var formEl = closestTag(buttonEl, 'FORM');",
  "        if (formEl && (hasAttr(formEl, 'data-tenno-action') || hasAttr(formEl, 'data-tenno-ask'))) {",
  "          if (typeof ev.preventDefault === 'function') ev.preventDefault();",
  "          if (hasAttr(formEl, 'data-tenno-action')) {",
  "            triggerDeclarativeAction(formEl, formEl);",
  "          } else {",
  "            triggerDeclarativeAsk(formEl, formEl);",
  "          }",
  "        }",
  "      }",
  "    });",
  "",
  "    var onFilterInput = function (ev) {",
  "      var target = ev && ev.target ? ev.target : null;",
  "      if (!target || !hasAttr(target, 'data-tenno-filter') || hasAttr(target, 'data-tenno-filter-value')) {",
  "        return;",
  "      }",
  "      applyDeclarativeFilter(target);",
  "    };",
  "    doc.addEventListener('input', onFilterInput);",
  "    doc.addEventListener('change', onFilterInput);",
  "",
  "    doc.addEventListener('submit', function (ev) {",
  "      var formEl = ev && ev.target ? closestTag(ev.target, 'FORM') : null;",
  "      if (!formEl) return;",
  "      if (hasAttr(formEl, 'data-tenno-action')) {",
  "        if (typeof ev.preventDefault === 'function') ev.preventDefault();",
  "        triggerDeclarativeAction(formEl, formEl);",
  "      } else if (hasAttr(formEl, 'data-tenno-ask')) {",
  "        if (typeof ev.preventDefault === 'function') ev.preventDefault();",
  "        triggerDeclarativeAsk(formEl, formEl);",
  "      }",
  "    });",
  "  }",
  "",
  "  function attachAutoResize() {",
  "    if (!doc) return;",
  "    if (!BRIDGE_TOKEN) {",
  "      BRIDGE_TOKEN = readBridgeToken();",
  "    }",
  "    if (typeof g.ResizeObserver === 'function') {",
  "      var observer = new g.ResizeObserver(function () {",
  "        reportHeight();",
  "      });",
  "      if (doc.body) observer.observe(doc.body);",
  "      else if (doc.documentElement) observer.observe(doc.documentElement);",
  "    }",
  "    postReadyOnce();",
  "    reportHeight();",
  "  }",
  "",
  "  if (!BRIDGE_TOKEN && typeof g.addEventListener === 'function') {",
  "    var onInitMessage = function (ev) {",
  "      if (BRIDGE_TOKEN || !ev || ev.source !== parentWin || !ev.data || typeof ev.data !== 'object') return;",
  "      if (ev.data.channel !== CHANNEL || ev.data.type !== 'init') return;",
  "      var incomingToken =",
  "        typeof ev.data.bridgeToken === 'string' && ev.data.bridgeToken",
  "          ? ev.data.bridgeToken",
  "          : typeof ev.data.instanceNonce === 'string' && ev.data.instanceNonce",
  "            ? ev.data.instanceNonce",
  "            : '';",
  "      if (!incomingToken) return;",
  "      BRIDGE_TOKEN = incomingToken;",
  "      if (Object.prototype.hasOwnProperty.call(ev.data, 'initialData')) {",
  "        INITIAL_DATA = ev.data.initialData;",
  "      }",
  "      if (ev.data.lang === 'en' || ev.data.lang === 'zh') {",
  "        LANG = ev.data.lang;",
  "      }",
  "      if (typeof g.removeEventListener === 'function') {",
  "        g.removeEventListener('message', onInitMessage);",
  "      }",
  "      postReadyOnce();",
  "      reportHeight();",
  "    };",
  "    g.addEventListener('message', onInitMessage);",
  "  }",
  "",
  "  attachDeclarativeHandlers();",
  "",
  "  if (doc && doc.body) {",
  "    attachAutoResize();",
  "  } else if (typeof g.addEventListener === 'function') {",
  "    g.addEventListener('DOMContentLoaded', attachAutoResize);",
  "  }",
  "  if (typeof g.addEventListener === 'function') {",
  "    g.addEventListener('load', function () {",
  "      postReadyOnce();",
  "      reportHeight();",
  "    });",
  "  }",
  "})(globalThis);",
  ""
].join('\n');

export const WIDGET_ACTIVATION_WINDOW_MS = 5_000 as const;
export const WIDGET_GATED_ACTION_WINDOW_MS = 5_000 as const;
export const WIDGET_GATED_ACTION_MAX_BURST = 3 as const;
export const WIDGET_CONFIRM_RPC_WINDOW_MS = 10_000 as const;
export const WIDGET_CONFIRM_RPC_MAX_BURST = 5 as const;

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

const RE_ALLOWED_HOST_ORIGIN = /^(?:https?|tauri):\/\/[^\s/"'<>\\]+$/i;

export type BuildWidgetSrcDocParams = {
  spec: WidgetSandboxSpec;
  themeVars?: Record<string, string>;
  lang: 'zh' | 'en';
  bridgeToken?: string;
  instanceNonce?: string;
  hostOrigin?: string;
};

export type ValidatedWidgetHostMessage =
  | { type: 'ready' }
  | { type: 'resize'; height: number }
  | { type: 'navigate'; page: string; view?: string }
  | { type: 'open_item'; itemIdOrQuery: string }
  | { type: 'stage_action'; action: StagedUiOrAppAction }
  | { type: 'ask_ordis'; prompt: string }
  | { type: 'copy_text'; text: string };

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

export type WidgetHostEventRejectionReason =
  | WidgetMessageRejectionReason
  | 'source_mismatch'
  | 'missing_user_activation'
  | 'rate_limited';

export type WidgetHostEventValidationResult =
  | { ok: true; message: ValidatedWidgetHostMessage }
  | { ok: false; reason: WidgetHostEventRejectionReason };

export type WidgetHostActionGateOptions = {
  activationWindowMs?: number;
  gatedWindowMs?: number;
  gatedMaxBurst?: number;
  confirmWindowMs?: number;
  confirmMaxBurst?: number;
};

export type WidgetHostActionGate = {
  recordActivation: (nowMs?: number) => void;
  hasActiveUserGesture: (nowMs?: number, navigatorUserActivationActive?: boolean) => boolean;
  checkAndConsume: (
    msgType: ValidatedWidgetHostMessage['type'],
    options?: { nowMs?: number; navigatorUserActivationActive?: boolean },
  ) => { ok: true } | { ok: false; reason: 'missing_user_activation' | 'rate_limited' };
  reset: () => void;
};

export type DirectStagedActionPlan =
  | { kind: 'navigate'; page: string; view?: string }
  | { kind: 'open_item'; itemId?: string; query: string }
  | { kind: 'add_favorites'; itemIds: string[] }
  | { kind: 'focus_todo'; todoId?: string; readyOnly?: boolean }
  | { kind: 'open_hud' }
  | { kind: 'semantic_ui'; request: SemanticUiActRequest }
  | {
      kind: 'app_proposal';
      opKind: AppActionProposalOpKind;
      targetId?: string;
      payload: Record<string, unknown>;
    }
  | { kind: 'fallback_prompt' };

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

export const createWidgetBridgeToken = createWidgetInstanceNonce;
export const isValidBridgeToken = isValidInstanceNonce;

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

export function resolveWidgetHostScriptUrl(hostOrigin?: string): string {
  if (typeof hostOrigin === 'string') {
    const trimmed = hostOrigin.trim().replace(/\/+$/, '');
    if (trimmed && trimmed !== 'null' && !RE_CONTROL_CHARS.test(trimmed) && RE_ALLOWED_HOST_ORIGIN.test(trimmed)) {
      return `${trimmed}${WIDGET_HOST_SCRIPT_PATH}`;
    }
  }
  return WIDGET_HOST_SCRIPT_PATH;
}

function sanitizeGuestHtmlBody(html: string): string {
  let current = html;
  const pairedOrUnclosedRawTags = ['script', 'style', 'title', 'xmp', 'iframe', 'object', 'embed'] as const;
  for (let pass = 0; pass < 16; pass += 1) {
    let next = current.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    for (const tag of pairedOrUnclosedRawTags) {
      next = next
        .replace(new RegExp(`<${tag}(?![a-z0-9_-])[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '')
        .replace(new RegExp(`<${tag}(?![a-z0-9_-])[\\s\\S]*$`, 'gi'), '')
        .replace(new RegExp(`<\\/?${tag}(?![a-z0-9_-])[^>]*>`, 'gi'), '');
    }
    next = next
      .replace(/<\/?meta(?![a-z0-9_-])[^>]*>/gi, '')
      .replace(/<\/?base(?![a-z0-9_-])[^>]*>/gi, '')
      .replace(/\sdata-tenno-bridge-token\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    if (next === current) break;
    current = next;
  }
  return current;
}

export function buildWidgetSrcDoc(params: BuildWidgetSrcDocParams): string {
  const { spec, themeVars, lang } = params;
  const resolvedBridgeToken = params.bridgeToken ?? params.instanceNonce ?? '';
  if (!isValidInstanceNonce(resolvedBridgeToken)) {
    throw new Error('buildWidgetSrcDoc requires a valid bridgeToken.');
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
  const defaultHeight = clampWidgetHeight(spec.preferredHeight);
  const initPayload = serializeSafeInlineJson({
    channel: WIDGET_RPC_CHANNEL,
    initialData: spec.initialData ?? null,
    lang: lang === 'en' ? 'en' : 'zh',
    minHeight: WIDGET_MIN_HEIGHT_PX,
    maxHeight: WIDGET_MAX_HEIGHT_PX,
    defaultHeight,
  });
  const safeTitle = escapeHtmlAttr(lang === 'en' ? spec.titleEn || spec.titleZh : spec.titleZh || spec.titleEn);
  const safeBodyHtml = sanitizeGuestHtmlBody(spec.html || '');

  return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP_CONTENT}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="${WIDGET_INIT_META_NAME}" content="${escapeHtmlAttr(initPayload)}">
<title>${safeTitle}</title>
<style id="tenno-widget-theme">
${escapeInlineStyleContent(baseCss)}${customCss}
</style>
<script>${WIDGET_HOST_BRIDGE_SCRIPT}</script>
</head>
<body ${WIDGET_BRIDGE_TOKEN_ATTR}="${escapeHtmlAttr(resolvedBridgeToken)}">
${safeBodyHtml}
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
  const hasBridgeToken = rawEventData.bridgeToken !== undefined;
  const hasInstanceNonce = rawEventData.instanceNonce !== undefined;
  if (!hasBridgeToken && !hasInstanceNonce) {
    return { ok: false, reason: 'nonce_mismatch' };
  }
  if (
    hasBridgeToken &&
    (typeof rawEventData.bridgeToken !== 'string' ||
      rawEventData.bridgeToken !== expectedInstanceNonce)
  ) {
    return { ok: false, reason: 'nonce_mismatch' };
  }
  if (
    hasInstanceNonce &&
    (typeof rawEventData.instanceNonce !== 'string' ||
      rawEventData.instanceNonce !== expectedInstanceNonce)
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

  if (msgType === 'ready') {
    if (payload !== undefined && payload !== null && !isPlainRecord(payload)) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return {
      ok: true,
      message: { type: 'ready' },
    };
  }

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

  if (msgType === 'copy_text') {
    if (!isPlainRecord(payload) || typeof payload.text !== 'string') {
      return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.text.length > WIDGET_MAX_STRING_LEN) {
      return { ok: false, reason: 'oversized_payload' };
    }
    const text = payload.text.trim();
    if (!text || text.includes('\u0000')) {
      return { ok: false, reason: 'invalid_payload' };
    }
    return { ok: true, message: { type: 'copy_text', text } };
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

const ACTIVATION_GATED_TYPES = new Set<ValidatedWidgetHostMessage['type']>([
  'navigate',
  'open_item',
  'copy_text',
]);

const CONFIRM_GATED_TYPES = new Set<ValidatedWidgetHostMessage['type']>([
  'stage_action',
  'ask_ordis',
]);

export function createWidgetHostActionGate(
  options?: WidgetHostActionGateOptions,
): WidgetHostActionGate {
  const activationWindowMs = options?.activationWindowMs ?? WIDGET_ACTIVATION_WINDOW_MS;
  const gatedWindowMs = options?.gatedWindowMs ?? WIDGET_GATED_ACTION_WINDOW_MS;
  const gatedMaxBurst = options?.gatedMaxBurst ?? WIDGET_GATED_ACTION_MAX_BURST;
  const confirmWindowMs = options?.confirmWindowMs ?? WIDGET_CONFIRM_RPC_WINDOW_MS;
  const confirmMaxBurst = options?.confirmMaxBurst ?? WIDGET_CONFIRM_RPC_MAX_BURST;

  let lastActivationAtMs = 0;
  const gatedTimestamps: number[] = [];
  const confirmTimestamps: number[] = [];

  const prune = (arr: number[], cutoff: number) => {
    while (arr.length > 0 && arr[0] <= cutoff) {
      arr.shift();
    }
  };

  const hasActiveUserGesture = (
    nowMs = Date.now(),
    navigatorUserActivationActive = false,
  ): boolean => {
    if (navigatorUserActivationActive === true) return true;
    return lastActivationAtMs > 0 && nowMs >= lastActivationAtMs && nowMs - lastActivationAtMs <= activationWindowMs;
  };

  return {
    recordActivation(nowMs = Date.now()) {
      lastActivationAtMs = nowMs;
    },
    hasActiveUserGesture,
    checkAndConsume(msgType, checkOpts) {
      const nowMs = checkOpts?.nowMs ?? Date.now();
      if (ACTIVATION_GATED_TYPES.has(msgType)) {
        if (!hasActiveUserGesture(nowMs, checkOpts?.navigatorUserActivationActive)) {
          return { ok: false, reason: 'missing_user_activation' };
        }
        prune(gatedTimestamps, nowMs - gatedWindowMs);
        if (gatedTimestamps.length >= gatedMaxBurst) {
          return { ok: false, reason: 'rate_limited' };
        }
        gatedTimestamps.push(nowMs);
        return { ok: true };
      }
      if (CONFIRM_GATED_TYPES.has(msgType)) {
        if (!hasActiveUserGesture(nowMs, checkOpts?.navigatorUserActivationActive)) {
          return { ok: false, reason: 'missing_user_activation' };
        }
        prune(confirmTimestamps, nowMs - confirmWindowMs);
        if (confirmTimestamps.length >= confirmMaxBurst) {
          return { ok: false, reason: 'rate_limited' };
        }
        confirmTimestamps.push(nowMs);
        return { ok: true };
      }
      return { ok: true };
    },
    reset() {
      lastActivationAtMs = 0;
      gatedTimestamps.length = 0;
      confirmTimestamps.length = 0;
    },
  };
}

export function validateWidgetHostMessageEvent(params: {
  eventSource: unknown;
  expectedSource: unknown;
  eventOrigin: string;
  rawEventData: unknown;
  expectedBridgeToken: string;
  gate: WidgetHostActionGate;
  nowMs?: number;
  navigatorUserActivationActive?: boolean;
}): WidgetHostEventValidationResult {
  if (!params.expectedSource || params.eventSource !== params.expectedSource) {
    return { ok: false, reason: 'source_mismatch' };
  }
  if (params.eventOrigin !== 'null') {
    return { ok: false, reason: 'source_mismatch' };
  }
  const parsed = parseAndValidateWidgetHostMessage(params.rawEventData, params.expectedBridgeToken);
  if (!parsed.ok) {
    return parsed;
  }
  const gateCheck = params.gate.checkAndConsume(parsed.message.type, {
    nowMs: params.nowMs,
    navigatorUserActivationActive: params.navigatorUserActivationActive,
  });
  if (!gateCheck.ok) {
    return gateCheck;
  }
  return parsed;
}

const VALID_SEMANTIC_UI_ACT_ACTIONS = new Set<SemanticUiActRequest['action']>([
  'click',
  'fill',
  'select',
  'toggle',
  'navigate',
]);

const APP_PROPOSAL_KIND_SET: ReadonlySet<string> = new Set<string>(APP_ACTION_PROPOSAL_KINDS);

export function resolveDirectStagedAction(action: StagedUiOrAppAction): DirectStagedActionPlan {
  const id = action.actionId.trim();
  const idLower = id.toLowerCase();
  const payload = isPlainRecord(action.payload) ? action.payload : {};

  if (
    (idLower === 'navigate' || idLower.startsWith('nav-') || idLower.startsWith('navigate-')) &&
    typeof payload.page === 'string'
  ) {
    const page = payload.page.trim();
    if (RE_ROUTE_SEGMENT.test(page)) {
      const rawView =
        typeof payload.view === 'string'
          ? payload.view.trim()
          : typeof payload.tab === 'string'
            ? payload.tab.trim()
            : '';
      return {
        kind: 'navigate',
        page,
        ...(rawView && RE_ROUTE_SEGMENT.test(rawView) ? { view: rawView } : {}),
      };
    }
  }

  if (idLower === 'open_item' || idLower === 'open_item_detail') {
    const itemId = typeof payload.itemId === 'string' ? payload.itemId.trim() : '';
    const query =
      typeof payload.query === 'string'
        ? payload.query.trim()
        : typeof payload.itemIdOrQuery === 'string'
          ? payload.itemIdOrQuery.trim()
          : itemId;
    if (query) {
      return {
        kind: 'open_item',
        ...(itemId ? { itemId } : {}),
        query,
      };
    }
  }

  if (idLower === 'add_favorites' || idLower === 'add_favorite') {
    const rawIds = Array.isArray(payload.itemIds)
      ? payload.itemIds
      : typeof payload.itemId === 'string'
        ? [payload.itemId]
        : [];
    const itemIds = rawIds
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map(x => x.trim());
    if (itemIds.length > 0) {
      return { kind: 'add_favorites', itemIds };
    }
  }

  if (idLower === 'focus_todo') {
    const todoId = typeof payload.todoId === 'string' && payload.todoId.trim() ? payload.todoId.trim() : undefined;
    const readyOnly = typeof payload.readyOnly === 'boolean' ? payload.readyOnly : undefined;
    return { kind: 'focus_todo', ...(todoId ? { todoId } : {}), ...(readyOnly !== undefined ? { readyOnly } : {}) };
  }

  if (idLower === 'open_hud') {
    return { kind: 'open_hud' };
  }

  const semanticPayload = isPlainRecord(payload.semanticUi)
    ? payload.semanticUi
    : idLower === 'semantic_ui'
      ? payload
      : null;
  if (
    semanticPayload &&
    typeof semanticPayload.action === 'string' &&
    VALID_SEMANTIC_UI_ACT_ACTIONS.has(semanticPayload.action as SemanticUiActRequest['action'])
  ) {
    const req: SemanticUiActRequest = {
      action: semanticPayload.action as SemanticUiActRequest['action'],
      ...(typeof semanticPayload.targetUid === 'string' && semanticPayload.targetUid.trim()
        ? { targetUid: semanticPayload.targetUid.trim() }
        : {}),
      ...(typeof semanticPayload.labelMatch === 'string' && semanticPayload.labelMatch.trim()
        ? { labelMatch: semanticPayload.labelMatch.trim() }
        : {}),
      ...(typeof semanticPayload.value === 'string' ||
      typeof semanticPayload.value === 'boolean' ||
      typeof semanticPayload.value === 'number'
        ? { value: semanticPayload.value }
        : {}),
      ...(isPlainRecord(semanticPayload.route) && typeof semanticPayload.route.page === 'string'
        ? {
            route: {
              page: semanticPayload.route.page.trim(),
              ...(typeof semanticPayload.route.view === 'string' && semanticPayload.route.view.trim()
                ? { view: semanticPayload.route.view.trim() }
                : {}),
            },
          }
        : {}),
      ...(typeof semanticPayload.expectedStateRev === 'number' &&
      Number.isInteger(semanticPayload.expectedStateRev)
        ? { expectedStateRev: semanticPayload.expectedStateRev }
        : action.expectedStateRev !== undefined
          ? { expectedStateRev: action.expectedStateRev }
          : {}),
    };
    return { kind: 'semantic_ui', request: req };
  }

  const proposalKind =
    typeof payload.kind === 'string' && APP_PROPOSAL_KIND_SET.has(payload.kind)
      ? (payload.kind as AppActionProposalOpKind)
      : APP_PROPOSAL_KIND_SET.has(id)
        ? (id as AppActionProposalOpKind)
        : null;
  if (proposalKind) {
    const targetId =
      typeof payload.targetId === 'string' && payload.targetId.trim()
        ? payload.targetId.trim()
        : undefined;
    return {
      kind: 'app_proposal',
      opKind: proposalKind,
      ...(targetId ? { targetId } : {}),
      payload,
    };
  }

  return { kind: 'fallback_prompt' };
}
