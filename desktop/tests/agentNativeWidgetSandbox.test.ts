import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import type {
  StagedUiOrAppAction,
  ToolVerificationReport,
  WidgetSandboxSpec,
} from '../src/assistant/agentNative/contractsModel.ts';
import {
  assertOpaqueWidgetSandboxAttr,
  buildWidgetSrcDoc,
  clampWidgetHeight,
  createWidgetBridgeToken,
  createWidgetHostActionGate,
  createWidgetInstanceNonce,
  isOpaqueWidgetSandboxAttr,
  parseAndValidateWidgetHostMessage,
  parseToolVerificationReportJson,
  resolveDirectStagedAction,
  resolveWidgetHostScriptUrl,
  sanitizeWidgetThemeVars,
  summarizeVerificationStages,
  validateWidgetHostMessageEvent,
  WIDGET_ACTIVATION_WINDOW_MS,
  WIDGET_BRIDGE_TOKEN_ATTR,
  WIDGET_CSP_CONTENT,
  WIDGET_HOST_BRIDGE_SCRIPT,
  WIDGET_HOST_SCRIPT_PATH,
  WIDGET_HOST_SCRIPT_SHA256,
  WIDGET_IFRAME_SANDBOX_ATTR,
  WIDGET_INIT_META_NAME,
  WIDGET_MAX_HEIGHT_PX,
  WIDGET_MAX_STRING_LEN,
  WIDGET_MIN_HEIGHT_PX,
  WIDGET_RPC_CHANNEL,
} from '../src/assistant/agentNative/widgetSandboxModel.ts';

const SAMPLE_SPEC: WidgetSandboxSpec = {
  id: 'w-endo-sim-1',
  titleZh: '镀层 MOD 升满收益模拟器',
  titleEn: 'Galvanized Mod Max-Rank Simulator',
  subtitleZh: '支持自定义内融核心成本与市价对比',
  subtitleEn: 'Interactive Endo cost & WFM spread calculator',
  html: '<div id="app"><span class="tabular-nums">30,690 Endo</span></div>',
  css: '.card { border: 1px solid var(--border); color: var(--cmd-mint); }',
  script: 'tennoWidget.reportHeight(310);',
  initialData: { endoCost: 30690, basePrice: 18, maxPrice: 125 },
  preferredHeight: 280,
  sourceToolName: 'endo_profit_sim',
  verified: true,
};

test('WIDGET_IFRAME_SANDBOX_ATTR enforces strict opaque null-origin and forbids allow-same-origin/popups/top-nav', () => {
  assert.equal(WIDGET_IFRAME_SANDBOX_ATTR, 'allow-scripts');
  assert.equal(WIDGET_IFRAME_SANDBOX_ATTR.includes('allow-same-origin'), false);
  assert.equal(WIDGET_IFRAME_SANDBOX_ATTR.includes('allow-top-navigation'), false);
  assert.equal(WIDGET_IFRAME_SANDBOX_ATTR.includes('allow-popups'), false);

  assert.equal(assertOpaqueWidgetSandboxAttr(), 'allow-scripts');
  assert.equal(isOpaqueWidgetSandboxAttr('allow-scripts'), true);
  assert.equal(isOpaqueWidgetSandboxAttr('  allow-scripts  '), true);

  for (const unsafeAttr of [
    '',
    'allow-same-origin',
    'allow-scripts allow-same-origin',
    'allow-scripts allow-top-navigation',
    'allow-scripts allow-top-navigation-by-user-activation',
    'allow-scripts allow-popups',
    'allow-scripts allow-popups-to-escape-sandbox',
    'allow-scripts allow-forms',
    'allow-scripts allow-modals',
  ]) {
    assert.equal(isOpaqueWidgetSandboxAttr(unsafeAttr), false, `Expected ${unsafeAttr} to be rejected`);
    assert.throws(() => assertOpaqueWidgetSandboxAttr(unsafeAttr));
  }
});

test('buildWidgetSrcDoc injects opaque null-origin SHA-256 CSP with a single hashed host script and strips guest meta/script breakouts', () => {
  const bridgeToken = createWidgetBridgeToken();
  const maliciousSpec: WidgetSandboxSpec = {
    ...SAMPLE_SPEC,
    html: '<meta http-equiv="Content-Security-Policy" content="default-src *"><meta name="tenno-widget-init" content="{}"><base href="https://evil.example/"><script>alert(1)</script><div data-tenno-bridge-token="spoofed">Safe Body</div>',
    css: 'body { color: var(--text); } </style><script>fetch("https://evil.example")</script>',
    script: 'const x = "</script><script>evil()</script>";',
    initialData: { payload: '</script><img src="https://evil.example/leak">' },
  };

  assert.equal(resolveWidgetHostScriptUrl('http://tauri.localhost'), 'http://tauri.localhost/ordis-widget-host.js');
  assert.equal(resolveWidgetHostScriptUrl('https://tauri.localhost/'), 'https://tauri.localhost/ordis-widget-host.js');
  assert.equal(resolveWidgetHostScriptUrl('tauri://localhost'), 'tauri://localhost/ordis-widget-host.js');
  assert.equal(resolveWidgetHostScriptUrl('null'), WIDGET_HOST_SCRIPT_PATH);
  assert.equal(resolveWidgetHostScriptUrl('javascript:alert(1)'), WIDGET_HOST_SCRIPT_PATH);
  assert.equal(resolveWidgetHostScriptUrl(undefined), WIDGET_HOST_SCRIPT_PATH);

  const diskHostScript = loadWidgetHostScriptSource().replace(/\r\n/g, '\n');
  assert.equal(
    WIDGET_HOST_BRIDGE_SCRIPT,
    diskHostScript,
    'Embedded WIDGET_HOST_BRIDGE_SCRIPT must stay byte-identical to desktop/public/ordis-widget-host.js',
  );

  const srcDoc = buildWidgetSrcDoc({
    spec: maliciousSpec,
    lang: 'zh',
    bridgeToken,
  });

  assert.ok(
    srcDoc.includes(
      `<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP_CONTENT}">`,
    ),
  );
  assert.ok(WIDGET_CSP_CONTENT.includes("default-src 'none'"));
  assert.equal(WIDGET_CSP_CONTENT.includes('connect-src'), false);
  assert.ok(WIDGET_CSP_CONTENT.includes(`script-src '${WIDGET_HOST_SCRIPT_SHA256}'`));
  assert.equal(WIDGET_CSP_CONTENT.includes("script-src 'self'"), false);
  assert.equal(WIDGET_CSP_CONTENT.includes("script-src 'unsafe-inline'"), false);
  assert.equal(WIDGET_CSP_CONTENT.includes("'unsafe-eval'"), false);
  assert.ok(WIDGET_CSP_CONTENT.includes("style-src 'unsafe-inline'"));
  assert.ok(WIDGET_CSP_CONTENT.includes('img-src data: blob:;'));

  const cspCount = (srcDoc.match(/http-equiv="Content-Security-Policy"/gi) ?? []).length;
  assert.equal(cspCount, 1);
  const initMetaCount = (srcDoc.match(new RegExp(`name="${WIDGET_INIT_META_NAME}"`, 'gi')) ?? []).length;
  assert.equal(initMetaCount, 1);
  assert.equal(/<base\b/i.test(srcDoc), false);
  assert.equal(srcDoc.includes('</script><img'), false);
  assert.equal(srcDoc.includes('</style><script>'), false);
  assert.equal(srcDoc.includes('alert(1)'), false);
  assert.equal(srcDoc.includes('spoofed'), false);

  assert.ok(
    srcDoc.includes(`<body ${WIDGET_BRIDGE_TOKEN_ATTR}="${bridgeToken}">`),
    'Bridge token must be passed via body data-tenno-bridge-token attribute',
  );
  const metaMatch = srcDoc.match(
    new RegExp(`<meta\\s+name="${WIDGET_INIT_META_NAME}"\\s+content="([^"]*)"\\s*>`),
  );
  assert.ok(metaMatch);
  assert.equal(
    decodeHtmlAttr(metaMatch[1]).includes(bridgeToken),
    false,
    'Bridge token should be passed on <body> rather than duplicated inside init meta',
  );

  const htmlWithoutStyleBlocks = srcDoc.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const scriptTags = [...htmlWithoutStyleBlocks.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, 1, 'Expected exactly one hashed inline host bridge script tag');
  assert.equal(scriptTags[0][1].trim(), '', 'Host script tag must not carry external src or extra attrs');
  const recomputedDigest =
    'sha256-' + crypto.createHash('sha256').update(scriptTags[0][2], 'utf8').digest('base64');
  assert.equal(
    recomputedDigest,
    WIDGET_HOST_SCRIPT_SHA256,
    'Inline host bridge script SHA-256 must match WIDGET_CSP_CONTENT hash exactly',
  );
});

test('buildWidgetSrcDoc injects TennoLedger theme CSS variables and sanitizes malicious CSS overrides', () => {
  const nonce = createWidgetInstanceNonce();
  const sanitized = sanitizeWidgetThemeVars({
    '--bg': '#0c1220',
    '--accent': '#ffaa33',
    '--cmd-mint': 'color-mix(in srgb, #11a64f 62%, #7de2b8)',
    '--evil-inject': 'red; } body { background: url(https://evil.example/pwn)',
    'not-a-var': '#ffffff',
  });

  assert.equal(sanitized['--bg'], '#0c1220');
  assert.equal(sanitized['--accent'], '#ffaa33');
  assert.equal(sanitized['--evil-inject'], undefined);
  assert.equal(sanitized['not-a-var'], undefined);
  assert.ok(sanitized['--surface']);
  assert.ok(sanitized['--border']);
  assert.ok(sanitized['--text']);
  assert.ok(sanitized['--muted']);
  assert.ok(sanitized['--cmd-gold']);

  const srcDoc = buildWidgetSrcDoc({
    spec: SAMPLE_SPEC,
    themeVars: {
      '--bg': '#0c1220',
      '--accent': '#ffaa33',
      '--evil': 'red; } * { display: none',
    },
    lang: 'en',
    instanceNonce: nonce,
  });

  assert.ok(srcDoc.includes('--bg: #0c1220;'));
  assert.ok(srcDoc.includes('--accent: #ffaa33;'));
  assert.ok(srcDoc.includes('--surface:'));
  assert.ok(srcDoc.includes('--border:'));
  assert.ok(srcDoc.includes('--text:'));
  assert.ok(srcDoc.includes('--muted:'));
  assert.ok(srcDoc.includes('--cmd-mint:'));
  assert.ok(srcDoc.includes('--cmd-gold:'));
  assert.ok(srcDoc.includes('font-variant-numeric: tabular-nums'));
  assert.equal(srcDoc.includes('--evil'), false);
});

test('clampWidgetHeight strictly clamps between 120px and 680px and handles non-finite inputs', () => {
  assert.equal(WIDGET_MIN_HEIGHT_PX, 120);
  assert.equal(WIDGET_MAX_HEIGHT_PX, 680);
  assert.equal(clampWidgetHeight(20), 120);
  assert.equal(clampWidgetHeight(-500), 120);
  assert.equal(clampWidgetHeight(320.4), 320);
  assert.equal(clampWidgetHeight(9999), 680);
  assert.equal(clampWidgetHeight(Number.NaN, 260), 260);
  assert.equal(clampWidgetHeight(Number.POSITIVE_INFINITY, 900), 680);
  assert.equal(clampWidgetHeight(undefined, 80), 120);
});

function decodeHtmlAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function loadWidgetHostScriptSource(): string {
  const hostPath = path.resolve(import.meta.dirname, '../public/ordis-widget-host.js');
  return fs.readFileSync(hostPath, 'utf8');
}

test('hashed ordis-widget-host.js reads body bridgeToken & init meta, emits ready + clamped resize + RPC messages, and handles declarative interactions', () => {
  const nonce = createWidgetInstanceNonce();
  const srcDoc = buildWidgetSrcDoc({
    spec: {
      ...SAMPLE_SPEC,
      script: undefined,
    },
    lang: 'zh',
    bridgeToken: nonce,
  });

  const metaMatch = srcDoc.match(
    new RegExp(`<meta\\s+name="${WIDGET_INIT_META_NAME}"\\s+content="([^"]*)"\\s*>`),
  );
  assert.ok(metaMatch, 'Expected tenno-widget-init meta tag in srcDoc');
  const initMetaContent = decodeHtmlAttr(metaMatch[1]);
  const bodyTokenMatch = srcDoc.match(
    new RegExp(`<body\\s+${WIDGET_BRIDGE_TOKEN_ATTR}="([^"]*)"`),
  );
  assert.ok(bodyTokenMatch, 'Expected data-tenno-bridge-token attribute on <body>');
  assert.equal(decodeHtmlAttr(bodyTokenMatch[1]), nonce);

  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  let resizeCallback: (() => void) | null = null;
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();

  type MockEl = {
    tagName: string;
    attrs: Record<string, string>;
    textContent: string;
    value?: string;
    hidden: boolean;
    parentElement: MockEl | null;
    children: MockEl[];
    classes: Set<string>;
    cellIndex?: number;
    tBodies?: MockEl[];
    classList: { toggle: (name: string, force?: boolean) => boolean };
    hasAttribute: (name: string) => boolean;
    getAttribute: (name: string) => string | null;
    setAttribute: (name: string, val: string) => void;
    removeAttribute: (name: string) => void;
    appendChild: (child: MockEl) => MockEl;
    querySelector: (sel: string) => MockEl | null;
    querySelectorAll: (sel: string) => MockEl[];
  };

  const makeEl = (
    tagName: string,
    attrs: Record<string, string> = {},
    textContent = '',
    children: MockEl[] = [],
  ): MockEl => {
    const classes = new Set<string>();
    const el: MockEl = {
      tagName: tagName.toUpperCase(),
      attrs: { ...attrs },
      textContent,
      hidden: false,
      parentElement: null,
      children: [],
      classes,
      classList: {
        toggle(name: string, force?: boolean) {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
      },
      hasAttribute: name => Object.prototype.hasOwnProperty.call(el.attrs, name),
      getAttribute: name => (Object.prototype.hasOwnProperty.call(el.attrs, name) ? el.attrs[name] : null),
      setAttribute: (name, val) => {
        el.attrs[name] = String(val);
      },
      removeAttribute: name => {
        delete el.attrs[name];
      },
      appendChild(child: MockEl) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        child.parentElement = el;
        el.children.push(child);
        return child;
      },
      querySelector: sel => el.querySelectorAll(sel)[0] ?? null,
      querySelectorAll(sel: string) {
        const out: MockEl[] = [];
        const walk = (node: MockEl) => {
          for (const child of node.children) {
            if (matchesSimpleSelector(child, sel)) out.push(child);
            walk(child);
          }
        };
        walk(el);
        return out;
      },
    };
    for (const c of children) el.appendChild(c);
    return el;
  };

  const matchesSimpleSelector = (el: MockEl, selectorList: string): boolean => {
    for (const rawPart of selectorList.split(',')) {
      const sel = rawPart.trim();
      if (!sel) continue;
      if (sel === '[data-tenno-tab]') {
        if (el.hasAttribute('data-tenno-tab')) return true;
        continue;
      }
      if (sel === '[data-tenno-tab-panel]') {
        if (el.hasAttribute('data-tenno-tab-panel')) return true;
        continue;
      }
      if (sel === '[data-tenno-filter-item]') {
        if (el.hasAttribute('data-tenno-filter-item')) return true;
        continue;
      }
      if (sel === '[data-tenno-filter][data-tenno-filter-value]') {
        if (el.hasAttribute('data-tenno-filter') && el.hasAttribute('data-tenno-filter-value')) return true;
        continue;
      }
      if (sel === '[data-tenno-sort]') {
        if (el.hasAttribute('data-tenno-sort')) return true;
        continue;
      }
      if (sel === 'input[name]' || sel === 'select[name]' || sel === 'textarea[name]') {
        const tag = sel.slice(0, sel.indexOf('[')).toUpperCase();
        if (el.tagName === tag && el.hasAttribute('name')) return true;
        continue;
      }
      if (sel === '[data-tenno-sort-list]') {
        if (el.hasAttribute('data-tenno-sort-list')) return true;
        continue;
      }
      if (sel === 'tbody') {
        if (el.tagName === 'TBODY') return true;
        continue;
      }
      if (sel.startsWith('#')) {
        if (el.getAttribute('id') === sel.slice(1)) return true;
        continue;
      }
    }
    return false;
  };

  const tabBtnA = makeEl('button', { 'data-tenno-tab': 'overview' }, 'Overview');
  const tabBtnB = makeEl('button', { 'data-tenno-tab': 'spread' }, 'Spread');
  const panelA = makeEl('div', { 'data-tenno-tab-panel': 'overview' }, 'Panel A');
  const panelB = makeEl('div', { 'data-tenno-tab-panel': 'spread' }, 'Panel B');
  panelB.hidden = true;

  const filterInput = makeEl('input', { 'data-tenno-filter': '#mod-list' });
  const itemRow1 = makeEl('div', { 'data-tenno-filter-item': '' }, 'Galvanized Chamber 125p');
  const itemRow2 = makeEl('div', { 'data-tenno-filter-item': '' }, 'Primed Flow 90p');
  const modList = makeEl('div', { id: 'mod-list' }, '', [itemRow1, itemRow2]);

  const sortBtn = makeEl('button', {
    'data-tenno-sort': 'price',
    'data-tenno-sort-target': '#price-rows',
  }, 'Sort Price');
  const sortRowHigh = makeEl('div', { 'data-sort-price': '125p' }, 'High');
  const sortRowLow = makeEl('div', { 'data-sort-price': '18p' }, 'Low');
  const sortList = makeEl('div', { id: 'price-rows' }, '', [sortRowHigh, sortRowLow]);

  const actionBtn = makeEl('button', {
    'data-tenno-action': 'stage-endo-btn',
    'data-tenno-label-zh': '加入升级待办',
    'data-tenno-label-en': 'Stage Endo Todo',
    'data-tenno-risk': 'local_reversible',
    'data-tenno-payload': '{"item":"Galvanized Chamber"}',
  });
  const askBtn = makeEl('button', { 'data-tenno-ask': 'Compare rank 0 vs rank 10 profit' });
  const copyBtn = makeEl('button', { 'data-tenno-copy': '/w Tenno Hi! Buy Galvanized Chamber' });

  const formInput = makeEl('input', { name: 'targetRank', type: 'number' });
  formInput.value = '10';
  const formSubmitBtn = makeEl('button', { type: 'submit' }, 'Submit Form');
  const actionForm = makeEl(
    'form',
    {
      'data-tenno-action': 'calc-submit',
      'data-tenno-label-zh': '提交模拟',
      'data-tenno-label-en': 'Submit Simulation',
    },
    '',
    [formInput, formSubmitBtn],
  );

  const rootBody = makeEl('body', { [WIDGET_BRIDGE_TOKEN_ATTR]: nonce }, '', [
    tabBtnA,
    tabBtnB,
    panelA,
    panelB,
    filterInput,
    modList,
    sortBtn,
    sortList,
    actionBtn,
    askBtn,
    copyBtn,
    actionForm,
  ]) as MockEl & {
    scrollHeight: number;
    offsetHeight: number;
    getBoundingClientRect: () => { height: number };
  };
  rootBody.scrollHeight = 920;
  rootBody.offsetHeight = 920;
  rootBody.getBoundingClientRect = () => ({ height: 920 });

  const initMetaEl = makeEl('meta', { name: WIDGET_INIT_META_NAME, content: initMetaContent });

  const mockDocument = {
    body: rootBody,
    documentElement: { scrollHeight: 920 },
    querySelector(sel: string) {
      if (sel === `meta[name="${WIDGET_INIT_META_NAME}"]`) return initMetaEl;
      return rootBody.querySelector(sel);
    },
    querySelectorAll(sel: string) {
      return rootBody.querySelectorAll(sel);
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  const dispatchDoc = (type: string, target: unknown) => {
    for (const fn of docListeners.get(type) ?? []) {
      fn({ target, preventDefault() {} });
    }
  };

  const sandboxGlobal: Record<string, unknown> = {
    Number,
    Math,
    Object,
    String,
    Array,
    Boolean,
    JSON,
    RegExp,
    setTimeout: () => 0,
    parent: {
      postMessage(message: unknown, targetOrigin: string) {
        posted.push({ message, targetOrigin });
      },
    },
    document: mockDocument,
    ResizeObserver: class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
    },
    addEventListener() {},
    removeEventListener() {},
  };
  sandboxGlobal.globalThis = sandboxGlobal;
  sandboxGlobal.window = sandboxGlobal;

  vm.runInNewContext(loadWidgetHostScriptSource(), sandboxGlobal);

  const guestApi = sandboxGlobal.tennoWidget as {
    initialData: { endoCost: number };
    lang: string;
    navigate: (page: string, view?: string) => void;
    openItem: (itemIdOrQuery: string) => void;
    stageAction: (action: StagedUiOrAppAction) => void;
    askOrdis: (prompt: string) => void;
    copyText: (text: string) => void;
    reportHeight: (h?: number) => number;
  };

  assert.ok(guestApi);
  assert.equal(Object.isFrozen(guestApi), true);
  assert.equal(guestApi.initialData.endoCost, 30690);
  assert.equal(guestApi.lang, 'zh');

  assert.equal(posted.length, 2);
  assert.equal(posted[0].targetOrigin, '*');
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[0].message, nonce), {
    ok: true,
    message: { type: 'ready' },
  });
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[1].message, nonce), {
    ok: true,
    message: { type: 'resize', height: 680 },
  });

  // Shrink body below 120px and trigger ResizeObserver -> clamped to 120px
  rootBody.scrollHeight = 48;
  rootBody.offsetHeight = 48;
  rootBody.getBoundingClientRect = () => ({ height: 48 });
  assert.ok(resizeCallback);
  (resizeCallback as () => void)();

  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'resize', height: 120 },
  });

  guestApi.navigate('planner', 'mods');
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'navigate', page: 'planner', view: 'mods' },
  });

  guestApi.openItem('Galvanized Chamber');
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'open_item', itemIdOrQuery: 'Galvanized Chamber' },
  });

  const action: StagedUiOrAppAction = {
    actionId: 'stage-endo-todo',
    labelZh: '加入镀层膛室升满待办',
    labelEn: 'Add Galvanized Chamber max-rank todo',
    riskTier: 'local_reversible',
    payload: { itemName: 'Galvanized Chamber', targetRank: 10 },
    expectedStateRev: 4,
  };
  guestApi.stageAction(action);
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'stage_action', action },
  });

  guestApi.askOrdis('帮我对比卖满级和卖0级的白金净收益');
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'ask_ordis', prompt: '帮我对比卖满级和卖0级的白金净收益' },
  });

  guestApi.copyText('Torid Riven 950p');
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'copy_text', text: 'Torid Riven 950p' },
  });

  // Declarative tabs
  dispatchDoc('click', tabBtnB);
  assert.equal(panelA.hidden, true);
  assert.equal(panelB.hidden, false);
  assert.equal(tabBtnB.getAttribute('aria-selected'), 'true');

  // Declarative filter
  filterInput.value = 'galvanized';
  dispatchDoc('input', filterInput);
  assert.equal(itemRow1.hidden, false);
  assert.equal(itemRow2.hidden, true);

  // Declarative sort (asc then desc)
  dispatchDoc('click', sortBtn);
  assert.deepEqual(sortList.children.map(r => r.textContent), ['Low', 'High']);
  assert.equal(sortBtn.getAttribute('aria-sort'), 'ascending');
  dispatchDoc('click', sortBtn);
  assert.deepEqual(sortList.children.map(r => r.textContent), ['High', 'Low']);
  assert.equal(sortBtn.getAttribute('aria-sort'), 'descending');

  // Declarative button & form RPCs
  dispatchDoc('click', actionBtn);
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: {
      type: 'stage_action',
      action: {
        actionId: 'stage-endo-btn',
        labelZh: '加入升级待办',
        labelEn: 'Stage Endo Todo',
        riskTier: 'local_reversible',
        payload: { item: 'Galvanized Chamber' },
      },
    },
  });

  dispatchDoc('click', askBtn);
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'ask_ordis', prompt: 'Compare rank 0 vs rank 10 profit' },
  });

  dispatchDoc('click', copyBtn);
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: { type: 'copy_text', text: '/w Tenno Hi! Buy Galvanized Chamber' },
  });

  dispatchDoc('click', formSubmitBtn);
  assert.deepEqual(parseAndValidateWidgetHostMessage(posted[posted.length - 1].message, nonce), {
    ok: true,
    message: {
      type: 'stage_action',
      action: {
        actionId: 'calc-submit',
        labelZh: '提交模拟',
        labelEn: 'Submit Simulation',
        riskTier: 'local_reversible',
        payload: { targetRank: 10 },
      },
    },
  });
});

test('parseAndValidateWidgetHostMessage rejects nonce spoofing, wrong channel, oversized strings, and unsafe payloads', () => {
  const validNonce = createWidgetInstanceNonce();
  const spoofedNonce = createWidgetInstanceNonce();

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: WIDGET_RPC_CHANNEL,
        instanceNonce: spoofedNonce,
        type: 'navigate',
        payload: { page: 'market' },
      },
      validNonce,
    ),
    { ok: false, reason: 'nonce_mismatch' },
  );

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: 'other-channel',
        instanceNonce: validNonce,
        type: 'navigate',
        payload: { page: 'market' },
      },
      validNonce,
    ),
    { ok: false, reason: 'wrong_channel' },
  );

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: WIDGET_RPC_CHANNEL,
        instanceNonce: validNonce,
        type: 'eval_host_tauri',
        payload: {},
      },
      validNonce,
    ),
    { ok: false, reason: 'unknown_type' },
  );

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: WIDGET_RPC_CHANNEL,
        instanceNonce: validNonce,
        type: 'ask_ordis',
        payload: { prompt: 'x'.repeat(WIDGET_MAX_STRING_LEN + 1) },
      },
      validNonce,
    ),
    { ok: false, reason: 'oversized_payload' },
  );

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: WIDGET_RPC_CHANNEL,
        instanceNonce: validNonce,
        type: 'navigate',
        payload: { page: 'javascript:alert(1)' },
      },
      validNonce,
    ),
    { ok: false, reason: 'invalid_payload' },
  );

  assert.deepEqual(
    parseAndValidateWidgetHostMessage(
      {
        channel: WIDGET_RPC_CHANNEL,
        instanceNonce: validNonce,
        type: 'stage_action',
        payload: {
          actionId: 'a1',
          labelZh: '测试',
          labelEn: 'Test',
          riskTier: 'unknown_risk',
          payload: {},
        },
      },
      validNonce,
    ),
    { ok: false, reason: 'invalid_payload' },
  );
});

test('summarizeVerificationStages and parseToolVerificationReportJson model 4-stage Tool Forge audit and taint gate', () => {
  const report: ToolVerificationReport = {
    passed: true,
    verifiedAtMs: 1_760_000_000_000,
    sdkVersion: '1.0',
    staticCheckPassed: true,
    staticViolations: [],
    taintBlocked: true,
    caseOutcomes: [
      {
        caseName: 'default_ducat_efficiency',
        environment: 'live_context',
        passed: true,
        durationMs: 3.4,
        outputPreview: '[{"slug":"braton_prime_blueprint","ducatsPerPlat":15}]',
      },
      {
        caseName: 'default_ducat_efficiency',
        environment: 'empty_account_resilience',
        passed: true,
        durationMs: 1.2,
        outputPreview: '[]',
      },
    ],
  };

  const stages = summarizeVerificationStages(report);
  assert.equal(stages.staticSafety.status, 'passed');
  assert.equal(stages.taintGuard.status, 'blocked');
  assert.equal(stages.taintGuard.taintBlocked, true);
  assert.equal(stages.liveContext.status, 'passed');
  assert.equal(stages.liveContext.passedCount, 1);
  assert.equal(stages.emptyAccountResilience.status, 'passed');
  assert.equal(stages.emptyAccountResilience.passedCount, 1);

  const roundTripped = parseToolVerificationReportJson(JSON.stringify(report));
  assert.deepEqual(roundTripped, report);
  assert.equal(parseToolVerificationReportJson('{broken-json'), null);
});

test('WidgetSandboxCard, ToolForgeVerificationCard, and ResultCardRenderer enforce confirmation gates, honest verification status, and per-card re-verify', () => {
  const uiDir = path.resolve(import.meta.dirname, '../src/assistant/ui');
  const widgetCardSrc = fs.readFileSync(path.join(uiDir, 'WidgetSandboxCard.tsx'), 'utf8');
  const forgeCardSrc = fs.readFileSync(path.join(uiDir, 'ToolForgeVerificationCard.tsx'), 'utf8');
  const rendererSrc = fs.readFileSync(path.join(uiDir, 'ResultCardRenderer.tsx'), 'utf8');

  assert.ok(widgetCardSrc.includes('assertOpaqueWidgetSandboxAttr(WIDGET_IFRAME_SANDBOX_ATTR)'));
  assert.ok(widgetCardSrc.includes('validateWidgetHostMessageEvent'));
  assert.ok(widgetCardSrc.includes('createWidgetHostActionGate'));
  assert.ok(widgetCardSrc.includes('createWidgetBridgeToken'));
  assert.ok(widgetCardSrc.includes('userActivation'));
  assert.ok(widgetCardSrc.includes('?.isActive'));
  assert.equal(
    widgetCardSrc.includes('spec.script'),
    false,
    'WidgetSandboxCard must not expose dead spec.script UI fallback',
  );

  // Host-side confirmation banner gates stage_action and ask_ordis outside the iframe
  assert.ok(widgetCardSrc.includes('data-widget-confirm-banner={pendingRpc.kind}'));
  assert.ok(widgetCardSrc.includes('data-widget-rpc-confirm="true"'));
  assert.ok(widgetCardSrc.includes('data-widget-rpc-dismiss="true"'));
  assert.ok(widgetCardSrc.includes("setPendingRpc({ kind: 'stage_action', action: msg.action })"));
  assert.ok(widgetCardSrc.includes("setPendingRpc({ kind: 'ask_ordis', prompt: msg.prompt })"));
  const msgHandlerMatch = widgetCardSrc.match(/const handleMessage = [\s\S]*?window\.addEventListener\('message', handleMessage\);/);
  assert.ok(msgHandlerMatch, 'Expected handleMessage block in WidgetSandboxCard.tsx');
  assert.equal(
    msgHandlerMatch[0].includes('onAskFollowUp?.('),
    false,
    'handleMessage must never auto-invoke onAskFollowUp without host user confirmation',
  );
  assert.equal(
    msgHandlerMatch[0].includes('onStageAction('),
    false,
    'handleMessage must never auto-invoke onStageAction without host user confirmation',
  );

  assert.ok(rendererSrc.includes('resolveDirectStagedAction'));
  assert.ok(rendererSrc.includes('onExecuteStagedAction'));

  assert.ok(forgeCardSrc.includes('Approve & Persist Verified Tool'));
  assert.ok(forgeCardSrc.includes('onApproveTaintedSave'));
  assert.ok(forgeCardSrc.includes('onTogglePin'));
  assert.ok(forgeCardSrc.includes('onRunTool'));
  assert.ok(forgeCardSrc.includes('onReverify'));
  assert.ok(
    forgeCardSrc.includes('const isVerifiedReady = !isTaintBlocked && Boolean(effectiveReport?.passed);'),
    'ToolForgeVerificationCard must require Boolean(effectiveReport?.passed) before displaying Verified',
  );
  assert.ok(
    forgeCardSrc.includes('if (result !== false)'),
    'ToolForgeVerificationCard must not mark local approval on failed action result',
  );

  // ResultCardRenderer must not swallow save/reverify rejections and must wire per-card reverify
  const forgeBlockStart = rendererSrc.indexOf("if (card.kind === 'tool_forge_verification')");
  assert.ok(forgeBlockStart > 0);
  const forgeBlock = rendererSrc.slice(forgeBlockStart);
  assert.equal(
    forgeBlock.includes('.catch(() => null)'),
    false,
    'ResultCardRenderer tool_forge_verification handlers must never swallow errors via .catch(() => null)',
  );
  assert.ok(forgeBlock.includes('reverifyCustomTool'));
  assert.ok(forgeBlock.includes('reverifyStandingWatcher'));
  assert.ok(forgeBlock.includes('onCardStateChange?.(card.id,'));
});

test('validateWidgetHostMessageEvent and createWidgetHostActionGate reject spoofed source, wrong token, missing activation, and automated bursts', () => {
  const token = createWidgetBridgeToken();
  const wrongToken = createWidgetBridgeToken();
  const frameWindow = { id: 'widget-frame-1' };
  const otherWindow = { id: 'other-frame' };
  const gate = createWidgetHostActionGate({
    activationWindowMs: WIDGET_ACTIVATION_WINDOW_MS,
    gatedWindowMs: 4_000,
    gatedMaxBurst: 3,
    confirmWindowMs: 5_000,
    confirmMaxBurst: 2,
  });

  const makeMsg = (type: string, payload: Record<string, unknown>, bridgeToken = token) => ({
    channel: WIDGET_RPC_CHANNEL,
    bridgeToken,
    type,
    payload,
  });

  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: otherWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('navigate', { page: 'market' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 1_000,
      navigatorUserActivationActive: true,
    }),
    { ok: false, reason: 'source_mismatch' },
  );

  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'https://evil.example',
      rawEventData: makeMsg('navigate', { page: 'market' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 1_000,
      navigatorUserActivationActive: true,
    }),
    { ok: false, reason: 'source_mismatch' },
  );

  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('navigate', { page: 'market' }, wrongToken),
      expectedBridgeToken: token,
      gate,
      nowMs: 1_000,
      navigatorUserActivationActive: true,
    }),
    { ok: false, reason: 'nonce_mismatch' },
  );

  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('ready', {}),
      expectedBridgeToken: token,
      gate,
      nowMs: 1_000,
      navigatorUserActivationActive: false,
    }),
    { ok: true, message: { type: 'ready' } },
  );

  for (const gated of [
    makeMsg('navigate', { page: 'market' }),
    makeMsg('open_item', { itemIdOrQuery: 'Torid' }),
    makeMsg('copy_text', { text: '/w Tenno hi' }),
  ]) {
    assert.deepEqual(
      validateWidgetHostMessageEvent({
        eventSource: frameWindow,
        expectedSource: frameWindow,
        eventOrigin: 'null',
        rawEventData: gated,
        expectedBridgeToken: token,
        gate,
        nowMs: 1_000,
        navigatorUserActivationActive: false,
      }),
      { ok: false, reason: 'missing_user_activation' },
    );
  }

  gate.recordActivation(2_000);
  assert.equal(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('navigate', { page: 'market' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 2_100,
    }).ok,
    true,
  );
  assert.equal(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('open_item', { itemIdOrQuery: 'Torid' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 2_200,
    }).ok,
    true,
  );
  assert.equal(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('copy_text', { text: '125p' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 2_300,
    }).ok,
    true,
  );
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('copy_text', { text: 'burst-4' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 2_400,
    }),
    { ok: false, reason: 'rate_limited' },
  );

  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('navigate', { page: 'foundry' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 2_000 + WIDGET_ACTIVATION_WINDOW_MS + 100,
    }),
    { ok: false, reason: 'missing_user_activation' },
  );

  const stagePayload = {
    actionId: 'navigate',
    labelZh: '跳转',
    labelEn: 'Navigate',
    riskTier: 'local_reversible',
    payload: { page: 'market' },
  };
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('ask_ordis', { prompt: 'Unactivated prompt' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 10_000,
    }),
    { ok: false, reason: 'missing_user_activation' },
  );
  gate.recordActivation(10_000);
  assert.equal(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('stage_action', stagePayload),
      expectedBridgeToken: token,
      gate,
      nowMs: 10_000,
    }).ok,
    true,
  );
  assert.equal(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('ask_ordis', { prompt: 'Summarize spread' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 10_100,
    }).ok,
    true,
  );
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWindow,
      expectedSource: frameWindow,
      eventOrigin: 'null',
      rawEventData: makeMsg('ask_ordis', { prompt: 'Automated spam 3' }),
      expectedBridgeToken: token,
      gate,
      nowMs: 10_200,
    }),
    { ok: false, reason: 'rate_limited' },
  );
});

test('resolveDirectStagedAction routes typed staged actions directly instead of LLM prompt round-tripping', () => {
  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'navigate',
      labelZh: '前往市场',
      labelEn: 'Open Market',
      riskTier: 'local_reversible',
      payload: { page: 'market', view: 'orders' },
    }),
    { kind: 'navigate', page: 'market', view: 'orders' },
  );

  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'open_item',
      labelZh: '查看物品',
      labelEn: 'Open Item',
      riskTier: 'local_reversible',
      payload: { itemId: '/Lotus/Weapons/Torid', query: 'Torid' },
    }),
    { kind: 'open_item', itemId: '/Lotus/Weapons/Torid', query: 'Torid' },
  );

  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'add_favorites',
      labelZh: '加入收藏',
      labelEn: 'Favorite',
      riskTier: 'local_reversible',
      payload: { itemIds: ['/Lotus/Powersuits/Wisp/WispPrime'] },
    }),
    { kind: 'add_favorites', itemIds: ['/Lotus/Powersuits/Wisp/WispPrime'] },
  );

  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'semantic_ui',
      labelZh: '点击筛选',
      labelEn: 'Click Filter',
      riskTier: 'local_reversible',
      payload: { action: 'click', targetUid: 'btn-filter' },
      expectedStateRev: 7,
    }),
    {
      kind: 'semantic_ui',
      request: { action: 'click', targetUid: 'btn-filter', expectedStateRev: 7 },
    },
  );

  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'stage-loadout-delete',
      labelZh: '删除配装',
      labelEn: 'Delete Loadout',
      riskTier: 'local_reversible',
      payload: { kind: 'delete_loadout', targetId: 'loadout-1' },
    }),
    {
      kind: 'app_proposal',
      opKind: 'delete_loadout',
      targetId: 'loadout-1',
      payload: { kind: 'delete_loadout', targetId: 'loadout-1' },
    },
  );

  assert.deepEqual(
    resolveDirectStagedAction({
      actionId: 'custom-unmapped',
      labelZh: '自定义动作',
      labelEn: 'Custom Action',
      riskTier: 'local_reversible',
      payload: { arbitrary: 1 },
    }),
    { kind: 'fallback_prompt' },
  );
});
