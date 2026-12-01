import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emitTodoNotice,
  isTodoHudOpen,
  loadTodos,
  sanitizeTodoScope,
  saveTodos,
  subscribeTodoHudState,
  subscribeTodoUpdates,
  toggleTodoHud,
  type TodoUpdatePayload,
} from '../src/todoRuntime.ts';
import type { TodoItem } from '../src/todoModel.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function withBrowserGlobals(fn: (target: EventTarget, storage: Storage) => Promise<void> | void): Promise<void> {
  const target = new EventTarget();
  const storage = createMemoryStorage();
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'window', { value: target, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return Promise.resolve()
    .then(() => fn(target, storage))
    .finally(() => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
      }
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true, writable: true });
      }
    });
}

function sampleTodo(id: string, title: string): TodoItem {
  return {
    id,
    title,
    category: 'custom',
    completed: false,
    pinned: false,
    pinnedOrder: 0,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };
}

test('sanitizeTodoScope normalizes unsafe characters, empty strings, and max length', () => {
  assert.equal(sanitizeTodoScope(undefined), 'default');
  assert.equal(sanitizeTodoScope(null), 'default');
  assert.equal(sanitizeTodoScope('   !!!  '), 'default');
  assert.equal(sanitizeTodoScope('  acc_01-PC/../../etc  '), 'acc_01-PCetc');
  assert.equal(sanitizeTodoScope('a'.repeat(100)).length, 64);
});

test('saveTodos and loadTodos round-trip via localStorage and notify browser subscribers', async () => {
  await withBrowserGlobals(async (win, storage) => {
    const received: TodoUpdatePayload[] = [];
    const unsubscribe = subscribeTodoUpdates(payload => received.push(payload));

    const items = [sampleTodo('t-1', 'Crack Axi C12')];
    await saveTodos('acc/1', items);

    const loaded = await loadTodos('acc/1');
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].title, 'Crack Axi C12');
    assert.equal(received.length, 1);
    assert.equal(received[0].scope, 'acc1');
    assert.equal(received[0].todos.length, 1);

    // Corrupted JSON falls back cleanly to []
    storage.setItem('tennoledger.todos.v1:broken', '{not valid json');
    assert.deepEqual(await loadTodos('broken'), []);

    // Cross-tab storage event updates matching prefix and ignores unrelated keys
    const storageEvt = new Event('storage') as Event & { key: string | null; newValue: string | null };
    Object.defineProperty(storageEvt, 'key', { value: 'other.key' });
    Object.defineProperty(storageEvt, 'newValue', { value: '[]' });
    win.dispatchEvent(storageEvt);
    assert.equal(received.length, 1);

    const matchingEvt = new Event('storage') as Event & { key: string | null; newValue: string | null };
    Object.defineProperty(matchingEvt, 'key', { value: 'tennoledger.todos.v1:tab2' });
    Object.defineProperty(matchingEvt, 'newValue', { value: JSON.stringify([sampleTodo('t-2', 'Sortie')]) });
    win.dispatchEvent(matchingEvt);
    assert.equal(received.length, 2);
    assert.equal(received[1].scope, 'tab2');
    assert.equal(received[1].todos[0].title, 'Sortie');

    unsubscribe();
    await saveTodos('acc/1', []);
    assert.equal(received.length, 2);
  });
});

test('emitTodoNotice validates fields and dispatches browser notice events', async () => {
  await withBrowserGlobals(async win => {
    const notices: Array<{ id: string; title: string; body: string; kind: string }> = [];
    win.addEventListener('tennoledger-todo-notice', evt => {
      notices.push((evt as CustomEvent<{ id: string; title: string; body: string; kind: string }>).detail);
    });

    // Blank id/title/body are silently ignored
    await emitTodoNotice({ id: '', title: 'A', body: 'B' });
    await emitTodoNotice({ id: 'n1', title: '   ', body: 'B' });
    await emitTodoNotice({ id: 'n1', title: 'A', body: '  ' });
    assert.equal(notices.length, 0);

    await emitTodoNotice({ id: 'n1', title: '  Daily Reset  ', body: '  Check Sortie  ' });
    await emitTodoNotice({ noticeId: 'n2', title: 'Baro', body: 'Arrived' });
    assert.equal(notices.length, 2);
    assert.equal(notices[0].id, 'n1');
    assert.equal(notices[0].title, 'Daily Reset');
    assert.equal(notices[0].body, 'Check Sortie');
    assert.equal(notices[0].kind, 'todo');
    assert.equal(notices[1].id, 'n2');
  });
});

test('HUD state subscription and non-native HUD helpers behave safely', async () => {
  await withBrowserGlobals(async win => {
    assert.equal(await isTodoHudOpen(), false);
    assert.equal(await toggleTodoHud(), false);

    const states: boolean[] = [];
    const unsubscribe = subscribeTodoHudState(open => states.push(open));
    win.dispatchEvent(new CustomEvent('tennoledger-todo-hud-state', { detail: { open: true } }));
    win.dispatchEvent(new CustomEvent('tennoledger-todo-hud-state', { detail: { open: false } }));
    unsubscribe();
    win.dispatchEvent(new CustomEvent('tennoledger-todo-hud-state', { detail: { open: true } }));
    assert.deepEqual(states, [true, false]);
  });
});
