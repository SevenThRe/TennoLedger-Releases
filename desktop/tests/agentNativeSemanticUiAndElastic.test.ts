import test from 'node:test';
import assert from 'node:assert/strict';
import { ORDIS_AGENT_NATIVE_EVENTS } from '../src/assistant/agentNative/contractsModel.ts';
import {
  HUD_BANNER_MAX_CHARS,
  REDACTED_UI_VALUE,
  SPOKEN_DIGEST_MAX_CHARS,
  buildSurfaceAdaptiveProjection,
  isDenylistedCommand,
  isDenylistedUiTarget,
  shouldDeferFocusStealingAction,
  stripOrdisGlitchForSpeech,
  validateUiActPreconditions,
} from '../src/assistant/agentNative/semanticUiModel.ts';
import {
  captureSemanticUiSnapshot,
  executeSemanticUiAction,
  getSemanticUiStateRev,
  installMainWindowSemanticUiHost,
  requestMainWindowSemanticUiFromFloat,
  resetSemanticUiStateRevForTests,
  type SemanticUiRpcTransport,
} from '../src/assistant/agentNative/semanticUiRuntime.ts';
import {
  ELASTIC_PAGINATION_HINT,
  buildSubtaskSystemPrompt,
  compactPayloadElastic,
  resolveModelElasticProfile,
} from '../src/assistant/agentNative/modelElasticProfileModel.ts';

class MockDomNode {
  tagName: string;
  id = '';
  name = '';
  type = '';
  placeholder = '';
  title = '';
  className = '';
  hidden = false;
  disabled = false;
  open = false;
  selected = false;
  textContent: string | null = null;
  style: { display?: string; visibility?: string } = {};
  dataset: Record<string, string | undefined> = {};
  parentElement: MockDomNode | null = null;
  children: MockDomNode[] = [];
  options?: MockDomNode[];
  _valueTracker?: { getValue: () => string; setValue: (v: string) => void };

  protected rawValue = '';
  protected rawChecked = false;
  private attrs = new Map<string, string>();
  private listeners = new Map<string, Set<(ev: Event) => void>>();

  constructor(tagName: string, props?: Record<string, unknown>) {
    this.tagName = tagName.toUpperCase();
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'textContent') {
          this.textContent = String(v);
        } else if (k === 'value') {
          this.rawValue = String(v);
        } else if (k === 'checked') {
          this.rawChecked = Boolean(v);
        } else if (k === 'disabled') {
          this.disabled = Boolean(v);
        } else if (k === 'hidden') {
          this.hidden = Boolean(v);
        } else if (k === 'open') {
          this.open = Boolean(v);
        } else if (k === 'selected') {
          this.selected = Boolean(v);
        } else if (k === 'style' && v && typeof v === 'object') {
          this.style = { ...(v as { display?: string; visibility?: string }) };
        } else if (v !== undefined && v !== null) {
          this.setAttribute(k, String(v));
        }
      }
    }
  }

  get value(): string {
    return this.rawValue;
  }

  set value(next: string) {
    this.rawValue = String(next);
  }

  get checked(): boolean {
    return this.rawChecked;
  }

  set checked(next: boolean) {
    this.rawChecked = Boolean(next);
  }

  append(...kids: MockDomNode[]): this {
    for (const child of kids) {
      child.parentElement = this;
      this.children.push(child);
      if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
        if (!this.options) this.options = [];
        this.options.push(child);
      }
    }
    return this;
  }

  getAttribute(name: string): string | null {
    const key = name.toLowerCase();
    return this.attrs.has(key) ? this.attrs.get(key)! : null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }

  setAttribute(name: string, val: string): void {
    const key = name.toLowerCase();
    this.attrs.set(key, val);
    if (key === 'id') this.id = val;
    if (key === 'name') this.name = val;
    if (key === 'type') this.type = val;
    if (key === 'class') this.className = val;
    if (key === 'placeholder') this.placeholder = val;
    if (key === 'title') this.title = val;
    if (key === 'disabled') this.disabled = true;
    if (key === 'hidden') this.hidden = true;
    if (key === 'open') this.open = true;
    if (key.startsWith('data-')) {
      const camel = key
        .slice(5)
        .replace(/-([a-z0-9])/g, (_m, ch: string) => ch.toUpperCase());
      this.dataset[camel] = val;
    }
  }

  addEventListener(type: string, fn: (ev: Event) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: (ev: Event) => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(ev: Event): boolean {
    Object.defineProperty(ev, 'target', { value: this, configurable: true });
    let cur: MockDomNode | null = this;
    while (cur) {
      const handlers = cur.listeners.get(ev.type);
      if (handlers) {
        for (const fn of [...handlers]) {
          fn(ev);
        }
      }
      if (!ev.bubbles) break;
      cur = cur.parentElement;
    }
    return true;
  }

  click(): void {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.type.toLowerCase() === 'checkbox') {
      this.checked = !this.checked;
    }
    this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
  }

  asParentNode(): ParentNode {
    return this as unknown as ParentNode;
  }
}

class ReactControlledInputMock extends MockDomNode {
  prototypeSetterCalls = 0;

  override get value(): string {
    return this.rawValue;
  }

  override set value(next: string) {
    this.prototypeSetterCalls += 1;
    this.rawValue = String(next);
  }
}

function attachReact19ValueTracker(
  input: ReactControlledInputMock,
  onReactChange: (nextVal: string) => void,
): void {
  let trackedValue = input.value;
  // Simulate React overriding instance `value` property while keeping native setter on prototype.
  Object.defineProperty(input, 'value', {
    configurable: true,
    enumerable: true,
    get() {
      return Object.getOwnPropertyDescriptor(ReactControlledInputMock.prototype, 'value')!.get!.call(
        input,
      );
    },
    set(v: string) {
      trackedValue = String(v);
      Object.getOwnPropertyDescriptor(ReactControlledInputMock.prototype, 'value')!.set!.call(
        input,
        v,
      );
    },
  });

  input._valueTracker = {
    getValue: () => trackedValue,
    setValue: (v: string) => {
      trackedValue = String(v);
    },
  };

  input.addEventListener('input', () => {
    const liveVal = input.value;
    if (liveVal !== trackedValue) {
      trackedValue = liveVal;
      onReactChange(liveVal);
    }
  });
}

test('semanticUiModel: hard security denylist blocks secret controls and privileged Tauri commands', () => {
  assert.equal(isDenylistedUiTarget({ inputType: 'password', label: 'Login' }), true);
  assert.equal(isDenylistedUiTarget({ label: 'DeepSeek API Key' }), true);
  assert.equal(isDenylistedUiTarget({ placeholder: '请输入 API 密钥' }), true);
  assert.equal(isDenylistedUiTarget({ ariaLabel: '授权截屏范围设置' }), true);
  assert.equal(isDenylistedUiTarget({ id: 'wm-bearer-token-field' }), true);
  assert.equal(isDenylistedUiTarget({ name: 'mcp_server_endpoint' }), true);
  assert.equal(isDenylistedUiTarget({ dataOrdisDenylist: 'true', label: 'Normal Button' }), true);
  assert.equal(
    isDenylistedUiTarget({ commandHint: 'assistant_save_profile_key', label: 'Save' }),
    true,
  );

  assert.equal(isDenylistedUiTarget({ inputType: 'text', label: '搜索圣装部件' }), false);
  assert.equal(isDenylistedUiTarget({ label: '切换至裂罅页签' }), false);

  const blockedCommands = [
    'assistant_save_api_key',
    'ASSISTANT_SAVE_PROFILE_KEY',
    'set_vision_consent',
    'mcp_server_start',
    'incremental_install',
    'stats_share_save_token',
    'market_login',
  ];
  for (const cmd of blockedCommands) {
    assert.equal(isDenylistedCommand(cmd), true, `expected ${cmd} to be denylisted`);
  }
  assert.equal(isDenylistedCommand('ordis_custom_tool_list'), false);
  assert.equal(isDenylistedCommand('load_ledger'), false);
});

test('semanticUiModel: CAS stateRev and accountScope preconditions reject stale mutations', () => {
  const scopeConflict = validateUiActPreconditions({
    request: { expectedAccountScope: 'acct-alpha', expectedStateRev: 5 },
    liveStateRev: 5,
    liveAccountScope: 'acct-beta',
  });
  assert.equal(scopeConflict.ok, false);
  if (!scopeConflict.ok) {
    assert.equal(scopeConflict.blockedReason, 'account_scope_mismatch');
  }

  const revConflict = validateUiActPreconditions({
    request: { expectedAccountScope: 'acct-alpha', expectedStateRev: 4 },
    liveStateRev: 5,
    liveAccountScope: 'acct-alpha',
  });
  assert.equal(revConflict.ok, false);
  if (!revConflict.ok) {
    assert.equal(revConflict.blockedReason, 'state_rev_conflict');
  }

  const valid = validateUiActPreconditions({
    request: { expectedAccountScope: 'acct-alpha', expectedStateRev: 5 },
    liveStateRev: 5,
    liveAccountScope: 'acct-alpha',
  });
  assert.deepEqual(valid, { ok: true });
});

test('semanticUiModel: fullscreen focus guard and surface-adaptive projection strip glitches cleanly', () => {
  assert.equal(shouldDeferFocusStealingAction({ exclusiveFullscreen: true }), true);
  assert.equal(shouldDeferFocusStealingAction({ gameForeground: true }), true);
  assert.equal(
    shouldDeferFocusStealingAction({ exclusiveFullscreen: false, gameForeground: false }),
    false,
  );

  const glitchReply =
    '[em:smug] 指挥官，这套圣装交易均价 85 白金——【快把多余的破铜烂铁全卖了】——建议挂单 84 白金快速出货，同时留意虚空裂缝古纪轮换以补充库存部件与杜卡德金币储备。';

  const cleanSpeech = stripOrdisGlitchForSpeech(glitchReply);
  assert.equal(cleanSpeech.includes('破铜烂铁'), false);
  assert.equal(cleanSpeech.includes('[em:'), false);
  assert.equal(cleanSpeech.includes('85 白金'), true);

  const hudProj = buildSurfaceAdaptiveProjection({
    text: glitchReply,
    surface: 'floating',
    interruptibility: { gameForeground: true, inCombat: true },
    pttTriggered: true,
  });
  assert.equal(hudProj.surface, 'ingame_voice_hud');
  assert.ok(hudProj.spokenDigest.length <= SPOKEN_DIGEST_MAX_CHARS);
  assert.ok(hudProj.hudBannerText !== undefined);
  assert.ok(hudProj.hudBannerText!.length <= HUD_BANNER_MAX_CHARS);
  assert.equal(hudProj.allowInteractiveWidget, false);
  assert.equal(hudProj.deferHeavyModalsUntilOutOfCombat, true);

  const desktopProj = buildSurfaceAdaptiveProjection({
    text: 'Market check —[SELL THE SPARES]— complete: Glaive Prime Set lowest sell is 320p.',
    surface: 'desktop_drawer',
    interruptibility: { gameForeground: false, exclusiveFullscreen: false },
  });
  assert.equal(desktopProj.surface, 'desktop_drawer');
  assert.equal(desktopProj.spokenDigest.includes('SELL THE SPARES'), false);
  assert.equal(desktopProj.hudBannerText, undefined);
  assert.equal(desktopProj.allowInteractiveWidget, true);
  assert.equal(desktopProj.deferHeavyModalsUntilOutOfCombat, false);
});

test('semanticUiRuntime: snapshot masks secrets, skips hidden/Ordis inputs, and previews up to 3 tables', () => {
  resetSemanticUiStateRevForTests(1);

  const root = new MockDomNode('div', { 'data-active-page': 'market' });
  const section = new MockDomNode('section', { 'aria-label': '市场筛选区' });
  const heading = new MockDomNode('h2', { textContent: 'Warframe.market 实时行情' });
  const searchInput = new MockDomNode('input', {
    id: 'market-search',
    type: 'text',
    placeholder: '搜索物品名称',
    value: 'Glaive Prime',
  });
  const secretKeyInput = new MockDomNode('input', {
    id: 'openai-api-key',
    type: 'password',
    'aria-label': 'OpenAI API Key',
    value: 'sk-live-super-secret-value',
  });
  const ordisOwnTextarea = new MockDomNode('textarea', {
    class: 'cmdComposerTextarea',
    placeholder: '问 Ordis…',
    value: 'user draft prompt',
  });
  const hiddenBtn = new MockDomNode('button', {
    hidden: true,
    textContent: '隐藏调试按钮',
  });
  const tabRelics = new MockDomNode('button', {
    role: 'tab',
    'aria-selected': 'true',
    textContent: '在售挂单',
  });
  section.append(heading, searchInput, secretKeyInput, ordisOwnTextarea, hiddenBtn, tabRelics);

  const modal = new MockDomNode('div', {
    role: 'dialog',
    'aria-label': '批量改价确认',
  });
  modal.append(new MockDomNode('button', { textContent: '确认改价' }));

  root.append(section, modal);

  for (let t = 1; t <= 4; t += 1) {
    const table = new MockDomNode('table', { 'aria-label': `订单表 ${t}` });
    const thead = new MockDomNode('thead');
    const headRow = new MockDomNode('tr');
    headRow.append(
      new MockDomNode('th', { textContent: '卖家' }),
      new MockDomNode('th', { textContent: '白金' }),
    );
    thead.append(headRow);

    const tbody = new MockDomNode('tbody');
    for (let r = 1; r <= 7; r += 1) {
      const tr = new MockDomNode('tr');
      tr.append(
        new MockDomNode('td', { textContent: `Tenno_${r}` }),
        new MockDomNode('td', { textContent: `${80 + r}p` }),
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    root.append(table);
  }

  const snap = captureSemanticUiSnapshot({
    root: root.asParentNode(),
    accountScope: 'tenno-main',
  });

  assert.equal(snap.accountScope, 'tenno-main');
  assert.equal(snap.activePage, 'market');
  assert.equal(snap.activeSubView, '在售挂单');
  assert.deepEqual(snap.headings, ['Warframe.market 实时行情']);
  assert.deepEqual(snap.openModals, ['批量改价确认']);

  assert.equal(snap.tablesPreview.length, 3);
  assert.equal(snap.tablesPreview[0]!.caption, '订单表 1');
  assert.deepEqual(snap.tablesPreview[0]!.headers, ['卖家', '白金']);
  assert.equal(snap.tablesPreview[0]!.sampleRows.length, 5);
  assert.deepEqual(snap.tablesPreview[0]!.sampleRows[0], ['Tenno_1', '81p']);

  const labels = snap.controls.map(c => c.label);
  assert.equal(labels.includes('问 Ordis…'), false);
  assert.equal(labels.includes('隐藏调试按钮'), false);

  const secretNode = snap.controls.find(c => c.label === 'OpenAI API Key');
  assert.ok(secretNode);
  assert.equal(secretNode!.value, REDACTED_UI_VALUE);

  const searchNode = snap.controls.find(c => c.label === '搜索物品名称');
  assert.ok(searchNode);
  assert.equal(searchNode!.value, 'Glaive Prime');
  assert.equal(searchNode!.section, '市场筛选区');
  assert.equal(searchNode!.uid, 'uid-market-search');
});

test('semanticUiRuntime: React-19 controlled input setter, toggle, select, navigate, denylist, CAS, and focus guard', async () => {
  resetSemanticUiStateRevForTests(10);

  const root = new MockDomNode('div');
  let reactSearchState = 'initial';
  const searchInput = new ReactControlledInputMock('input', {
    id: 'filter-query',
    type: 'text',
    'aria-label': '筛选关键词',
    value: reactSearchState,
  });
  attachReact19ValueTracker(searchInput, nextVal => {
    reactSearchState = nextVal;
  });

  const onlyVaultedCheckbox = new MockDomNode('input', {
    id: 'only-vaulted',
    type: 'checkbox',
    'aria-label': '仅显示入库',
    checked: false,
  });

  const eraSelect = new MockDomNode('select', {
    id: 'era-select',
    'aria-label': '纪元筛选',
    value: 'all',
  });
  eraSelect.append(
    new MockDomNode('option', { value: 'all', textContent: '全部纪元', selected: true }),
    new MockDomNode('option', { value: 'axi', textContent: '后纪 Axi' }),
  );

  const apiKeyInput = new ReactControlledInputMock('input', {
    id: 'profile-secret-token',
    type: 'password',
    'aria-label': 'API Token',
    value: 'secret-123',
  });

  let refreshClicked = 0;
  const refreshBtn = new MockDomNode('button', { textContent: '刷新报价' });
  refreshBtn.addEventListener('click', () => {
    refreshClicked += 1;
  });

  root.append(searchInput, onlyVaultedCheckbox, eraSelect, apiKeyInput, refreshBtn);

  // 1. React-19 controlled input fill updates React state via prototype setter + bubbling input/change
  const fillRes = await executeSemanticUiAction(
    {
      action: 'fill',
      targetUid: 'uid-filter-query',
      value: ' Rubico Prime ',
      expectedStateRev: 10,
      expectedAccountScope: 'acct-1',
    },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(fillRes.ok, true);
  assert.equal(reactSearchState, ' Rubico Prime ');
  assert.ok(searchInput.prototypeSetterCalls >= 1);
  assert.equal(fillRes.undoPatch?.previousValue, 'initial');
  assert.equal(fillRes.undoPatch?.stateRevAfter, 11);
  assert.equal(getSemanticUiStateRev(), 11);

  // 2. Stale expectedStateRev rejected with CAS conflict without touching DOM
  const staleRes = await executeSemanticUiAction(
    {
      action: 'click',
      labelMatch: '刷新报价',
      expectedStateRev: 10,
    },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.blockedReason, 'state_rev_conflict');
  assert.equal(refreshClicked, 0);

  // 3. Denylisted control blocked even with valid rev
  const denyRes = await executeSemanticUiAction(
    {
      action: 'fill',
      targetUid: 'uid-profile-secret-token',
      value: 'injected-key',
      expectedStateRev: 11,
    },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(denyRes.ok, false);
  assert.equal(denyRes.blockedReason, 'security_denylist');
  assert.equal(apiKeyInput.value, 'secret-123');

  // 4. Fullscreen focus guard blocks focus-stealing actions when Warframe is active
  const guardRes = await executeSemanticUiAction(
    {
      action: 'fill',
      targetUid: 'uid-filter-query',
      value: 'Blocked during combat',
      expectedStateRev: 11,
    },
    {
      root: root.asParentNode(),
      accountScope: 'acct-1',
      interruptibility: { gameForeground: true, exclusiveFullscreen: true },
    },
  );
  assert.equal(guardRes.ok, false);
  assert.equal(guardRes.blockedReason, 'game_fullscreen_focus_guard');
  assert.equal(reactSearchState, ' Rubico Prime ');

  // 5. Checkbox toggle, select option change, button click, and route navigate
  const toggleRes = await executeSemanticUiAction(
    { action: 'toggle', labelMatch: '仅显示入库', expectedStateRev: 11 },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(toggleRes.ok, true);
  assert.equal(onlyVaultedCheckbox.checked, true);
  assert.equal(toggleRes.undoPatch?.previousValue, false);

  const selectRes = await executeSemanticUiAction(
    { action: 'select', labelMatch: '纪元筛选', value: '后纪 Axi', expectedStateRev: 12 },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(selectRes.ok, true);
  assert.equal(eraSelect.value, 'axi');
  assert.equal(selectRes.undoPatch?.previousValue, 'all');

  const clickRes = await executeSemanticUiAction(
    { action: 'click', labelMatch: '刷新报价', expectedStateRev: 13 },
    { root: root.asParentNode(), accountScope: 'acct-1' },
  );
  assert.equal(clickRes.ok, true);
  assert.equal(refreshClicked, 1);

  let navigatedRoute: { page: string; view?: string } | null = null;
  const navRes = await executeSemanticUiAction(
    {
      action: 'navigate',
      route: { page: 'relics', view: 'planner' },
      expectedStateRev: 14,
    },
    {
      root: root.asParentNode(),
      accountScope: 'acct-1',
      navigate: r => {
        navigatedRoute = r;
      },
    },
  );
  assert.equal(navRes.ok, true);
  assert.deepEqual(navigatedRoute, { page: 'relics', view: 'planner' });
  assert.equal(navRes.nextSnapshot?.activePage, 'relics');
  assert.equal(navRes.nextSnapshot?.activeSubView, 'planner');
});

test('semanticUiRuntime: cross-window RPC bridges OrdisFloatWindow <-> Main Window and tracks passive user clicks', async () => {
  resetSemanticUiStateRevForTests(1);

  const root = new MockDomNode('div');
  let claimClicks = 0;
  const claimBtn = new MockDomNode('button', { id: 'btn-claim', textContent: '同步铸造厂' });
  claimBtn.addEventListener('click', () => {
    claimClicks += 1;
  });
  root.append(claimBtn);

  const bus = new Map<string, Set<(payload: unknown) => void>>();
  const seenEvents: string[] = [];
  const mockTransport: SemanticUiRpcTransport = {
    async emit(event, payload) {
      seenEvents.push(event);
      for (const fn of [...(bus.get(event) ?? [])]) {
        fn(payload);
      }
    },
    async listen<T>(event: string, handler: (payload: T) => void) {
      let set = bus.get(event);
      if (!set) {
        set = new Set();
        bus.set(event, set);
      }
      const wrapped = (p: unknown) => handler(p as T);
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },
  };

  const cleanup = installMainWindowSemanticUiHost({
    root: root.asParentNode(),
    getAccountScope: () => 'tenno-float-sync',
    getActiveRoute: () => ({ page: 'foundry', subView: 'pending' }),
    transport: mockTransport,
  });

  try {
    const snap = await requestMainWindowSemanticUiFromFloat(
      { kind: 'snapshot' },
      { transport: mockTransport, timeoutMs: 1_000 },
    );
    assert.equal(snap.accountScope, 'tenno-float-sync');
    assert.equal(snap.activePage, 'foundry');
    assert.equal(snap.stateRev, 1);
    assert.ok(seenEvents.includes(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcRequest));
    assert.ok(seenEvents.includes(ORDIS_AGENT_NATIVE_EVENTS.semanticUiRpcResponse));

    const actResult = await requestMainWindowSemanticUiFromFloat(
      {
        kind: 'act',
        request: {
          action: 'click',
          targetUid: 'uid-btn-claim',
          expectedStateRev: 1,
          expectedAccountScope: 'tenno-float-sync',
        },
      },
      { transport: mockTransport, timeoutMs: 1_000 },
    );
    assert.equal(actResult.ok, true);
    assert.equal(claimClicks, 1);
    assert.equal(actResult.nextSnapshot?.stateRev, 2);

    // Human directly clicks the button in Main Window -> passive listener advances stateRev to 3
    claimBtn.click();
    assert.equal(getSemanticUiStateRev(), 3);
  } finally {
    cleanup();
  }
});

test('modelElasticProfileModel: resolves frontier, standard, and compact capability budgets accurately', () => {
  const frontierModels = [
    'claude-sonnet-4-20250514',
    'claude-opus-4-1',
    'claude-3-7-sonnet-latest',
    'gpt-5',
    'gpt-4.1',
    'o3',
    'o4-mini',
    'gemini-2.5-pro',
    'gemini-3-pro',
    'deepseek-r1',
    'deepseek-v3',
    'deepseek-reasoner',
    'qwen3-235b-a22b',
    'qwen-max',
    'kimi-k2-0711-preview',
    'glm-4.5',
  ];

  for (const modelId of frontierModels) {
    const p = resolveModelElasticProfile({ modelId, surface: 'floating' });
    assert.equal(p.tier, 'frontier_agentic', `expected ${modelId} to be frontier_agentic`);
    assert.equal(p.maxToolPayloadChars, 96_000);
    assert.equal(p.preserveFullArraysBelowItems, 250);
    assert.equal(p.maxAgentSteps, 28);
    assert.equal(p.floatingMaxOutputTokens, undefined);
    assert.equal(p.memoryPromptBudgetChars, 6_400);
    assert.equal(p.preferCodeModeAndForge, true);
    assert.equal(p.enableSubtaskDelegation, true);
  }

  const byContext128k = resolveModelElasticProfile({
    modelId: 'custom-enterprise-llm',
    contextLength: 128_000,
  });
  assert.equal(byContext128k.tier, 'frontier_agentic');

  const standardProfile = resolveModelElasticProfile({
    modelId: 'gpt-4o',
    contextLength: 64_000,
    surface: 'floating',
  });
  assert.equal(standardProfile.tier, 'standard');
  assert.equal(standardProfile.maxToolPayloadChars, 32_000);
  assert.equal(standardProfile.preserveFullArraysBelowItems, 60);
  assert.equal(standardProfile.maxAgentSteps, 18);
  assert.equal(standardProfile.floatingMaxOutputTokens, undefined);
  assert.equal(standardProfile.memoryPromptBudgetChars, 2_800);
  assert.equal(standardProfile.preferCodeModeAndForge, true);
  assert.equal(standardProfile.enableSubtaskDelegation, false);

  const compactProfile = resolveModelElasticProfile({
    modelId: 'qwen2.5:7b',
    contextLength: 32_000,
    surface: 'floating',
  });
  assert.equal(compactProfile.tier, 'compact');
  assert.equal(compactProfile.maxToolPayloadChars, 8_400);
  assert.equal(compactProfile.preserveFullArraysBelowItems, 12);
  assert.equal(compactProfile.maxAgentSteps, 12);
  assert.equal(compactProfile.floatingMaxOutputTokens, 800);
  assert.equal(compactProfile.memoryPromptBudgetChars, 1_380);
  assert.equal(compactProfile.preferCodeModeAndForge, false);
  assert.equal(compactProfile.enableSubtaskDelegation, false);
});

test('modelElasticProfileModel: compactPayloadElastic preserves 200-item arrays and paginates >96KB tables without 3-item mutilation', () => {
  const frontier = resolveModelElasticProfile({ modelId: 'claude-sonnet-4-20250514' });

  const mediumRows = Array.from({ length: 200 }, (_, idx) => ({
    id: `/Lotus/Items/PrimePart_${idx}`,
    name: `Prime Component ${idx}`,
    owned: (idx % 5) + 1,
    ducats: 45,
    platinum: 12,
  }));
  const untouched = compactPayloadElastic({ ok: true, items: mediumRows }, frontier);
  assert.equal(untouched.truncated, false);
  assert.equal(
    (untouched.payload as { items: unknown[] }).items.length,
    200,
  );

  const hugeRows = Array.from({ length: 2_000 }, (_, idx) => ({
    id: `/Lotus/Types/Items/PrimeItem_${idx}`,
    slug: `prime_item_component_${idx}`,
    nameZh: `圣装测试部件 ${idx}`,
    nameEn: `Prime Benchmark Component ${idx}`,
    owned: idx % 9,
    lowestSell: 25 + (idx % 40),
  }));
  const paginated = compactPayloadElastic({ ok: true, items: hugeRows }, frontier);
  assert.equal(paginated.truncated, true);
  assert.ok(paginated.originalBytes > 96_000);
  assert.ok(paginated.compactedBytes <= 96_000);

  const payloadObj = paginated.payload as {
    ok: boolean;
    items: unknown[];
    _pagination: { totalItems: number; returnedItems: number; hint: string };
  };
  assert.equal(payloadObj.ok, true);
  assert.ok(payloadObj.items.length > 250, `expected >250 items retained, got ${payloadObj.items.length}`);
  assert.deepEqual(payloadObj._pagination, {
    totalItems: 2_000,
    returnedItems: payloadObj.items.length,
    hint: ELASTIC_PAGINATION_HINT,
  });
});

test('modelElasticProfileModel: buildSubtaskSystemPrompt omits theatrical glitch persona tags', () => {
  const zhPrompt = buildSubtaskSystemPrompt('zh');
  const enPrompt = buildSubtaskSystemPrompt('en');

  for (const prompt of [zhPrompt, enPrompt]) {
    assert.ok(prompt.length > 80);
    assert.equal(prompt.includes('——【'), false);
    assert.equal(prompt.includes('[em:'), false);
    assert.equal(prompt.includes('[ordis:'), false);
    assert.equal(prompt.includes('<glitch'), false);
    assert.equal(prompt.includes('sandbox_exec'), true);
  }
});
