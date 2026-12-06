(function (g) {
  'use strict';

  var DEFAULT_CHANNEL = 'tenno-widget-v1';
  var META_NAME = 'tenno-widget-init';
  var TOKEN_ATTR = 'data-tenno-bridge-token';
  var doc = g.document;
  var parentWin = g.parent;

  function readMetaConfig() {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    var meta = doc.querySelector('meta[name="' + META_NAME + '"]');
    if (!meta || typeof meta.getAttribute !== 'function') return null;
    var raw = meta.getAttribute('content');
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  var initCfg = readMetaConfig() || {};

  function readBridgeToken() {
    if (doc && doc.body && typeof doc.body.getAttribute === 'function') {
      var fromBody = doc.body.getAttribute(TOKEN_ATTR);
      if (typeof fromBody === 'string' && fromBody.trim()) {
        return fromBody.trim();
      }
    }
    if (typeof initCfg.bridgeToken === 'string' && initCfg.bridgeToken) {
      return initCfg.bridgeToken;
    }
    if (typeof initCfg.instanceNonce === 'string' && initCfg.instanceNonce) {
      return initCfg.instanceNonce;
    }
    return '';
  }

  var CHANNEL = typeof initCfg.channel === 'string' && initCfg.channel ? initCfg.channel : DEFAULT_CHANNEL;
  var BRIDGE_TOKEN = readBridgeToken();
  var INITIAL_DATA = Object.prototype.hasOwnProperty.call(initCfg, 'initialData') ? initCfg.initialData : null;
  var LANG = initCfg.lang === 'en' ? 'en' : 'zh';
  var MIN_H = typeof initCfg.minHeight === 'number' && Number.isFinite(initCfg.minHeight) ? initCfg.minHeight : 120;
  var MAX_H = typeof initCfg.maxHeight === 'number' && Number.isFinite(initCfg.maxHeight) ? initCfg.maxHeight : 680;
  var DEFAULT_H = typeof initCfg.defaultHeight === 'number' && Number.isFinite(initCfg.defaultHeight) ? initCfg.defaultHeight : 280;

  var readyPosted = false;
  var lastHeight = 0;

  function clampHeight(value) {
    var num = typeof value === 'number' && Number.isFinite(value) ? Math.ceil(value) : DEFAULT_H;
    return Math.min(MAX_H, Math.max(MIN_H, num));
  }

  function postToHost(type, payload) {
    if (!BRIDGE_TOKEN || !parentWin || typeof parentWin.postMessage !== 'function') return;
    parentWin.postMessage(
      {
        channel: CHANNEL,
        bridgeToken: BRIDGE_TOKEN,
        instanceNonce: BRIDGE_TOKEN,
        type: type,
        payload: payload,
      },
      '*',
    );
  }

  function postReadyOnce() {
    if (readyPosted || !BRIDGE_TOKEN) return;
    readyPosted = true;
    postToHost('ready', { lang: LANG });
  }

  function reportHeight(explicitHeight) {
    var measured = explicitHeight;
    if (typeof measured !== 'number' || !Number.isFinite(measured)) {
      var bodyEl = doc ? doc.body : null;
      var rootEl = doc ? doc.documentElement : null;
      if (bodyEl) {
        var rectH =
          typeof bodyEl.getBoundingClientRect === 'function'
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
    get initialData() {
      return INITIAL_DATA;
    },
    get lang() {
      return LANG;
    },
    navigate: function (page, view) {
      var payload =
        view === undefined
          ? { page: String(page == null ? '' : page) }
          : { page: String(page == null ? '' : page), view: String(view) };
      postToHost('navigate', payload);
    },
    openItem: function (itemIdOrQuery) {
      postToHost('open_item', {
        itemIdOrQuery: String(itemIdOrQuery == null ? '' : itemIdOrQuery),
      });
    },
    stageAction: function (action) {
      postToHost('stage_action', action);
    },
    askOrdis: function (prompt) {
      postToHost('ask_ordis', { prompt: String(prompt == null ? '' : prompt) });
    },
    copyText: function (text) {
      postToHost('copy_text', { text: String(text == null ? '' : text) });
    },
    reportHeight: reportHeight,
  });

  if (!Object.prototype.hasOwnProperty.call(g, 'tennoWidget')) {
    Object.defineProperty(g, 'tennoWidget', {
      value: api,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  }

  function hasAttr(el, name) {
    return Boolean(el && typeof el.hasAttribute === 'function' && el.hasAttribute(name));
  }

  function getAttr(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    return el.getAttribute(name);
  }

  function closestWithAttr(node, attr) {
    var cur = node;
    while (cur && cur !== doc) {
      if (hasAttr(cur, attr)) return cur;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return null;
  }

  function closestTag(node, tagName) {
    var target = tagName.toUpperCase();
    var cur = node;
    while (cur && cur !== doc) {
      if (typeof cur.tagName === 'string' && cur.tagName.toUpperCase() === target) {
        return cur;
      }
      cur = cur.parentElement || cur.parentNode || null;
    }
    return null;
  }

  function safeQueryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try {
      return Array.prototype.slice.call(root.querySelectorAll(selector));
    } catch (_) {
      return [];
    }
  }

  function safeQueryOne(root, selector) {
    if (!root || typeof root.querySelector !== 'function') return null;
    try {
      return root.querySelector(selector);
    } catch (_) {
      return null;
    }
  }

  function collectFormValues(formEl) {
    var values = {};
    if (!formEl) return values;
    var fields = safeQueryAll(formEl, 'input[name], select[name], textarea[name]');
    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i];
      var name = getAttr(field, 'name');
      if (!name || field.disabled) continue;
      var type = String(field.type || getAttr(field, 'type') || '').toLowerCase();
      if (type === 'checkbox') {
        values[name] = Boolean(field.checked);
      } else if (type === 'radio') {
        if (field.checked) values[name] = field.value;
      } else if (type === 'number' || type === 'range') {
        var num = Number(field.value);
        values[name] = field.value !== '' && Number.isFinite(num) ? num : field.value;
      } else {
        values[name] = field.value;
      }
    }
    return values;
  }

  function parseJsonObject(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function triggerDeclarativeAction(el, formEl) {
    var raw = (getAttr(el, 'data-tenno-action') || '').trim();
    if (!raw) return false;
    var formValues = formEl ? collectFormValues(formEl) : null;
    var parsedAction = raw.charAt(0) === '{' ? parseJsonObject(raw) : null;
    if (parsedAction) {
      var mergedPayload =
        parsedAction.payload && typeof parsedAction.payload === 'object' && !Array.isArray(parsedAction.payload)
          ? Object.assign({}, parsedAction.payload, formValues || {})
          : Object.assign({}, formValues || {});
      api.stageAction(Object.assign({}, parsedAction, { payload: mergedPayload }));
      return true;
    }

    var textLabel = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    var sharedLabel = (getAttr(el, 'data-tenno-label') || '').trim();
    var labelZh = (getAttr(el, 'data-tenno-label-zh') || sharedLabel || textLabel || raw).trim();
    var labelEn = (getAttr(el, 'data-tenno-label-en') || sharedLabel || textLabel || labelZh || raw).trim();
    var riskTier = (getAttr(el, 'data-tenno-risk') || 'local_reversible').trim();
    var payloadObj = parseJsonObject(getAttr(el, 'data-tenno-payload') || '') || {};
    if (formValues) {
      payloadObj = Object.assign({}, payloadObj, formValues);
    }
    var action = {
      actionId: raw,
      labelZh: labelZh,
      labelEn: labelEn,
      riskTier: riskTier,
      payload: payloadObj,
    };
    var revRaw = getAttr(el, 'data-tenno-state-rev');
    if (revRaw !== null && revRaw !== '') {
      var revNum = Number(revRaw);
      if (Number.isInteger(revNum) && revNum >= 0) {
        action.expectedStateRev = revNum;
      }
    }
    api.stageAction(action);
    return true;
  }

  function triggerDeclarativeAsk(el, formEl) {
    var prompt = (getAttr(el, 'data-tenno-ask') || '').trim();
    var formValues = formEl ? collectFormValues(formEl) : null;
    if (prompt && formValues) {
      prompt = prompt.replace(/\{\{([A-Za-z0-9_-]+)\}\}/g, function (_, key) {
        return Object.prototype.hasOwnProperty.call(formValues, key) ? String(formValues[key]) : '';
      });
    }
    if (!prompt) {
      var sourceSel = (getAttr(el, 'data-tenno-ask-source') || '').trim();
      var sourceEl = sourceSel ? safeQueryOne(doc, sourceSel) : null;
      if (!sourceEl && formEl) {
        sourceEl =
          safeQueryOne(formEl, '[name="prompt"]') ||
          safeQueryOne(formEl, 'textarea') ||
          safeQueryOne(formEl, 'input[type="text"], input:not([type])');
      }
      if (sourceEl) {
        prompt = String(sourceEl.value !== undefined ? sourceEl.value : sourceEl.textContent || '').trim();
      }
    }
    if (!prompt) return false;
    api.askOrdis(prompt);
    return true;
  }

  function triggerDeclarativeCopy(el) {
    var text = getAttr(el, 'data-tenno-copy');
    if (!text) {
      var targetSel = (getAttr(el, 'data-tenno-copy-target') || '').trim();
      var targetEl = targetSel ? safeQueryOne(doc, targetSel) : null;
      if (targetEl) {
        text = String(targetEl.value !== undefined ? targetEl.value : targetEl.textContent || '');
      } else {
        text = String(el.textContent || '');
      }
    }
    var trimmed = String(text || '').trim();
    if (!trimmed) return false;
    api.copyText(trimmed);
    return true;
  }

  function handleTabClick(el) {
    var tabId = getAttr(el, 'data-tenno-tab');
    if (tabId === null) return;
    var group = getAttr(el, 'data-tenno-tab-group') || '';
    var triggers = safeQueryAll(doc, '[data-tenno-tab]');
    for (var i = 0; i < triggers.length; i += 1) {
      var btn = triggers[i];
      if ((getAttr(btn, 'data-tenno-tab-group') || '') !== group) continue;
      var active = getAttr(btn, 'data-tenno-tab') === tabId;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      }
      if (btn.classList && typeof btn.classList.toggle === 'function') {
        btn.classList.toggle('is-active', active);
      }
    }
    var panels = safeQueryAll(doc, '[data-tenno-tab-panel]');
    for (var j = 0; j < panels.length; j += 1) {
      var panel = panels[j];
      if ((getAttr(panel, 'data-tenno-tab-group') || '') !== group) continue;
      var visible = getAttr(panel, 'data-tenno-tab-panel') === tabId;
      panel.hidden = !visible;
      if (panel.classList && typeof panel.classList.toggle === 'function') {
        panel.classList.toggle('is-active', visible);
      }
    }
    reportHeight();
  }

  function resolveFilterItems(filterKey) {
    if (filterKey && (filterKey.charAt(0) === '#' || filterKey.charAt(0) === '.')) {
      var container = safeQueryOne(doc, filterKey);
      if (!container) return [];
      var tagged = safeQueryAll(container, '[data-tenno-filter-item]');
      if (tagged.length > 0) return tagged;
      var rows = safeQueryAll(container, 'tbody tr');
      if (rows.length > 0) return rows;
      return container.children ? Array.prototype.slice.call(container.children) : [];
    }
    if (filterKey) {
      var grouped = safeQueryAll(doc, '[data-tenno-filter-group="' + filterKey + '"] [data-tenno-filter-item]');
      if (grouped.length > 0) return grouped;
      var named = safeQueryAll(doc, '[data-tenno-filter-item="' + filterKey + '"]');
      if (named.length > 0) return named;
    }
    return safeQueryAll(doc, '[data-tenno-filter-item]');
  }

  function applyDeclarativeFilter(triggerEl) {
    var filterKey = (getAttr(triggerEl, 'data-tenno-filter') || '').trim();
    var hasFixedVal = hasAttr(triggerEl, 'data-tenno-filter-value');
    var rawQuery = hasFixedVal
      ? getAttr(triggerEl, 'data-tenno-filter-value') || ''
      : String(triggerEl.value !== undefined ? triggerEl.value : '');
    var needle = rawQuery.trim().toLowerCase();
    var items = resolveFilterItems(filterKey);
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      var hay = String(getAttr(item, 'data-tenno-filter-text') || item.textContent || '').toLowerCase();
      item.hidden = needle.length > 0 && hay.indexOf(needle) === -1;
    }
    if (hasFixedVal) {
      var peers = safeQueryAll(doc, '[data-tenno-filter][data-tenno-filter-value]');
      for (var j = 0; j < peers.length; j += 1) {
        var peer = peers[j];
        if ((getAttr(peer, 'data-tenno-filter') || '').trim() !== filterKey) continue;
        var isMatch = peer === triggerEl;
        if (typeof peer.setAttribute === 'function') {
          peer.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        }
        if (peer.classList && typeof peer.classList.toggle === 'function') {
          peer.classList.toggle('is-active', isMatch);
        }
      }
    }
    reportHeight();
  }

  function parseSortableNumber(raw) {
    var cleaned = String(raw || '').trim();
    if (!cleaned) return null;
    if (!/^-?\d[\d,]*(?:\.\d+)?(?:\s*(?:%|p|pt|plat|endo|cr))?$/i.test(cleaned)) {
      return null;
    }
    var numericPart = cleaned.replace(/,/g, '').replace(/\s*(?:%|p|pt|plat|endo|cr)$/i, '');
    var num = Number(numericPart);
    return Number.isFinite(num) ? num : null;
  }

  function extractRowSortValue(row, sortKey, triggerEl) {
    if (sortKey) {
      var explicit = getAttr(row, 'data-sort-' + sortKey);
      if (explicit !== null) return explicit;
    }
    var colIdx = /^\d+$/.test(sortKey)
      ? Number(sortKey)
      : triggerEl && typeof triggerEl.cellIndex === 'number' && triggerEl.cellIndex >= 0
        ? triggerEl.cellIndex
        : -1;
    if (colIdx >= 0 && row.children && row.children[colIdx]) {
      var cell = row.children[colIdx];
      var cellVal = getAttr(cell, 'data-sort-value');
      return cellVal !== null ? cellVal : String(cell.textContent || '');
    }
    if (sortKey) {
      var keyed = safeQueryOne(row, '[data-sort-key="' + sortKey + '"]');
      if (keyed) {
        var keyedVal = getAttr(keyed, 'data-sort-value');
        return keyedVal !== null ? keyedVal : String(keyed.textContent || '');
      }
    }
    return String(row.textContent || '');
  }

  function applyDeclarativeSort(triggerEl) {
    var sortKey = (getAttr(triggerEl, 'data-tenno-sort') || '').trim();
    var targetSel = (getAttr(triggerEl, 'data-tenno-sort-target') || '').trim();
    var listEl = null;
    if (targetSel) {
      var found = safeQueryOne(doc, targetSel);
      if (found) {
        listEl =
          typeof found.tagName === 'string' && found.tagName.toUpperCase() === 'TABLE'
            ? (found.tBodies && found.tBodies[0]) || safeQueryOne(found, 'tbody') || found
            : found;
      }
    }
    if (!listEl) {
      var tableEl = closestTag(triggerEl, 'TABLE');
      if (tableEl) {
        listEl = (tableEl.tBodies && tableEl.tBodies[0]) || safeQueryOne(tableEl, 'tbody');
      }
    }
    if (!listEl) {
      listEl = safeQueryOne(doc, '[data-tenno-sort-list]');
    }
    if (!listEl || !listEl.children) return;

    var prevDir = getAttr(triggerEl, 'data-tenno-sort-dir');
    var defaultDir = getAttr(triggerEl, 'data-tenno-sort-default') === 'desc' ? 'desc' : 'asc';
    var nextDir = prevDir === 'asc' ? 'desc' : prevDir === 'desc' ? 'asc' : defaultDir;
    var rows = Array.prototype.slice.call(listEl.children);

    rows.sort(function (a, b) {
      var rawA = extractRowSortValue(a, sortKey, triggerEl);
      var rawB = extractRowSortValue(b, sortKey, triggerEl);
      var numA = parseSortableNumber(rawA);
      var numB = parseSortableNumber(rawB);
      var cmp =
        numA !== null && numB !== null
          ? numA - numB
          : String(rawA).trim().localeCompare(String(rawB).trim(), undefined, {
              numeric: true,
              sensitivity: 'base',
            });
      return nextDir === 'desc' ? -cmp : cmp;
    });

    for (var i = 0; i < rows.length; i += 1) {
      if (typeof listEl.appendChild === 'function') {
        listEl.appendChild(rows[i]);
      }
    }

    var scope = closestTag(triggerEl, 'TABLE') || triggerEl.parentElement || doc;
    var peers = safeQueryAll(scope, '[data-tenno-sort]');
    for (var j = 0; j < peers.length; j += 1) {
      var peer = peers[j];
      if (peer === triggerEl) {
        if (typeof peer.setAttribute === 'function') {
          peer.setAttribute('data-tenno-sort-dir', nextDir);
          peer.setAttribute('aria-sort', nextDir === 'asc' ? 'ascending' : 'descending');
        }
      } else if (typeof peer.removeAttribute === 'function') {
        peer.removeAttribute('data-tenno-sort-dir');
        peer.removeAttribute('aria-sort');
      }
    }
    reportHeight();
  }

  function isFormSubmitButton(el) {
    if (!el || typeof el.tagName !== 'string') return false;
    var tag = el.tagName.toUpperCase();
    if (tag === 'BUTTON') {
      var btnType = (getAttr(el, 'type') || 'submit').toLowerCase();
      return btnType === 'submit';
    }
    if (tag === 'INPUT') {
      return (getAttr(el, 'type') || '').toLowerCase() === 'submit';
    }
    return false;
  }

  function attachDeclarativeHandlers() {
    if (!doc || typeof doc.addEventListener !== 'function') return;

    doc.addEventListener('click', function (ev) {
      var target = ev && ev.target ? ev.target : null;
      if (!target) return;

      var tabEl = closestWithAttr(target, 'data-tenno-tab');
      if (tabEl) {
        handleTabClick(tabEl);
        return;
      }

      var sortEl = closestWithAttr(target, 'data-tenno-sort');
      if (sortEl) {
        applyDeclarativeSort(sortEl);
        return;
      }

      var filterBtn = closestWithAttr(target, 'data-tenno-filter-value');
      if (filterBtn && hasAttr(filterBtn, 'data-tenno-filter')) {
        applyDeclarativeFilter(filterBtn);
        return;
      }

      var copyEl = closestWithAttr(target, 'data-tenno-copy');
      if (copyEl) {
        triggerDeclarativeCopy(copyEl);
        return;
      }

      var navEl = closestWithAttr(target, 'data-tenno-navigate');
      if (navEl) {
        var page = (getAttr(navEl, 'data-tenno-navigate') || '').trim();
        var view = getAttr(navEl, 'data-tenno-view');
        if (page) {
          api.navigate(page, view !== null && view !== '' ? view : undefined);
        }
        return;
      }

      var openItemEl = closestWithAttr(target, 'data-tenno-open-item');
      if (openItemEl) {
        var itemQuery = (getAttr(openItemEl, 'data-tenno-open-item') || '').trim();
        if (itemQuery) {
          api.openItem(itemQuery);
        }
        return;
      }

      var actionEl = closestWithAttr(target, 'data-tenno-action');
      if (actionEl && String(actionEl.tagName || '').toUpperCase() !== 'FORM') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        triggerDeclarativeAction(actionEl, closestTag(actionEl, 'FORM'));
        return;
      }

      var askEl = closestWithAttr(target, 'data-tenno-ask');
      if (askEl && String(askEl.tagName || '').toUpperCase() !== 'FORM') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        triggerDeclarativeAsk(askEl, closestTag(askEl, 'FORM'));
        return;
      }

      var buttonEl = closestTag(target, 'BUTTON') || closestTag(target, 'INPUT');
      if (buttonEl && isFormSubmitButton(buttonEl)) {
        var formEl = closestTag(buttonEl, 'FORM');
        if (formEl && (hasAttr(formEl, 'data-tenno-action') || hasAttr(formEl, 'data-tenno-ask'))) {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (hasAttr(formEl, 'data-tenno-action')) {
            triggerDeclarativeAction(formEl, formEl);
          } else {
            triggerDeclarativeAsk(formEl, formEl);
          }
        }
      }
    });

    var onFilterInput = function (ev) {
      var target = ev && ev.target ? ev.target : null;
      if (!target || !hasAttr(target, 'data-tenno-filter') || hasAttr(target, 'data-tenno-filter-value')) {
        return;
      }
      applyDeclarativeFilter(target);
    };
    doc.addEventListener('input', onFilterInput);
    doc.addEventListener('change', onFilterInput);

    doc.addEventListener('submit', function (ev) {
      var formEl = ev && ev.target ? closestTag(ev.target, 'FORM') : null;
      if (!formEl) return;
      if (hasAttr(formEl, 'data-tenno-action')) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        triggerDeclarativeAction(formEl, formEl);
      } else if (hasAttr(formEl, 'data-tenno-ask')) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        triggerDeclarativeAsk(formEl, formEl);
      }
    });
  }

  function attachAutoResize() {
    if (!doc) return;
    if (!BRIDGE_TOKEN) {
      BRIDGE_TOKEN = readBridgeToken();
    }
    if (typeof g.ResizeObserver === 'function') {
      var observer = new g.ResizeObserver(function () {
        reportHeight();
      });
      if (doc.body) observer.observe(doc.body);
      else if (doc.documentElement) observer.observe(doc.documentElement);
    }
    postReadyOnce();
    reportHeight();
  }

  if (!BRIDGE_TOKEN && typeof g.addEventListener === 'function') {
    var onInitMessage = function (ev) {
      if (BRIDGE_TOKEN || !ev || ev.source !== parentWin || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.channel !== CHANNEL || ev.data.type !== 'init') return;
      var incomingToken =
        typeof ev.data.bridgeToken === 'string' && ev.data.bridgeToken
          ? ev.data.bridgeToken
          : typeof ev.data.instanceNonce === 'string' && ev.data.instanceNonce
            ? ev.data.instanceNonce
            : '';
      if (!incomingToken) return;
      BRIDGE_TOKEN = incomingToken;
      if (Object.prototype.hasOwnProperty.call(ev.data, 'initialData')) {
        INITIAL_DATA = ev.data.initialData;
      }
      if (ev.data.lang === 'en' || ev.data.lang === 'zh') {
        LANG = ev.data.lang;
      }
      if (typeof g.removeEventListener === 'function') {
        g.removeEventListener('message', onInitMessage);
      }
      postReadyOnce();
      reportHeight();
    };
    g.addEventListener('message', onInitMessage);
  }

  attachDeclarativeHandlers();

  if (doc && doc.body) {
    attachAutoResize();
  } else if (typeof g.addEventListener === 'function') {
    g.addEventListener('DOMContentLoaded', attachAutoResize);
  }
  if (typeof g.addEventListener === 'function') {
    g.addEventListener('load', function () {
      postReadyOnce();
      reportHeight();
    });
  }
})(globalThis);
