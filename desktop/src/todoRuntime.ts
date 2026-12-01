import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import {
  parseTodoList,
  serializeTodoList,
  type TodoItem,
  type TriggeredTodoNotice,
} from './todoModel.ts';

const STORAGE_PREFIX = 'tennoledger.todos.v1:';
const BROWSER_UPDATE_EVENT = 'tennoledger-todo-updated';
const BROWSER_HUD_EVENT = 'tennoledger-todo-hud-state';

export type TodoUpdatePayload = {
  scope: string;
  todos: TodoItem[];
};

export type TodoNoticePayload =
  | { id: string; title: string; body: string }
  | Pick<TriggeredTodoNotice, 'noticeId' | 'title' | 'body'>;

export function sanitizeTodoScope(scope?: string | null): string {
  if (!scope) return 'default';
  const cleaned = scope
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || 'default';
}

function browserStorageKey(scope?: string | null): string {
  return `${STORAGE_PREFIX}${sanitizeTodoScope(scope)}`;
}

export async function loadTodos(scope?: string | null): Promise<TodoItem[]> {
  const safeScope = sanitizeTodoScope(scope);
  if (native) {
    const raw = await invoke<string>('todo_load', { scope: safeScope });
    return parseTodoList(raw);
  }
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(browserStorageKey(safeScope));
    return parseTodoList(raw);
  } catch {
    return [];
  }
}

export async function saveTodos(
  scope: string | null | undefined,
  todos: readonly TodoItem[],
): Promise<void> {
  const safeScope = sanitizeTodoScope(scope);
  const payload = serializeTodoList(todos);
  if (native) {
    await invoke('todo_save', { scope: safeScope, payload });
    return;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(browserStorageKey(safeScope), payload);
    }
  } catch {
    // Ignore browser private-mode / quota errors in preview mode.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<TodoUpdatePayload>(BROWSER_UPDATE_EVENT, {
        detail: { scope: safeScope, todos: parseTodoList(payload) },
      }),
    );
  }
}

export async function emitTodoNotice(notice: TodoNoticePayload): Promise<void> {
  const id = 'id' in notice ? notice.id : notice.noticeId;
  const title = notice.title.trim();
  const body = notice.body.trim();
  if (!id || !title || !body) return;

  if (native) {
    await invoke('todo_emit_notice', { id, title, body });
    return;
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('tennoledger-todo-notice', {
        detail: {
          id,
          title,
          body,
          kind: 'todo',
          createdAt: new Date().toISOString(),
        },
      }),
    );
  }
}

export async function toggleTodoHud(): Promise<boolean> {
  if (!native) return false;
  return invoke<boolean>('todo_hud_toggle');
}

export async function openTodoHud(): Promise<void> {
  if (!native) return;
  await invoke('todo_hud_open');
}

export async function hideTodoHud(): Promise<void> {
  if (!native) return;
  await invoke('todo_hud_hide');
}

export async function isTodoHudOpen(): Promise<boolean> {
  if (!native) return false;
  return invoke<boolean>('todo_hud_is_open');
}

/**
 * Subscribes to cross-window TodoList updates (Tauri `todo-updated` event in desktop mode,
 * `CustomEvent` + `storage` event in browser preview mode). Returns an unsubscribe cleanup fn.
 */
export function subscribeTodoUpdates(
  cb: (update: TodoUpdatePayload) => void,
): () => void {
  if (native) {
    let active = true;
    let unlisten: (() => void) | null = null;
    void listen<{ scope?: string; payload?: string }>('todo-updated', event => {
      if (!active) return;
      const scope = sanitizeTodoScope(event.payload?.scope);
      const todos = parseTodoList(event.payload?.payload ?? '[]');
      cb({ scope, todos });
    }).then(fn => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }

  if (typeof window === 'undefined') {
    return () => {};
  }

  const onCustom = (evt: Event) => {
    const detail = (evt as CustomEvent<TodoUpdatePayload>).detail;
    if (detail) {
      cb({ scope: sanitizeTodoScope(detail.scope), todos: detail.todos });
    }
  };

  const onStorage = (evt: StorageEvent) => {
    if (!evt.key || !evt.key.startsWith(STORAGE_PREFIX)) return;
    const scope = sanitizeTodoScope(evt.key.slice(STORAGE_PREFIX.length));
    cb({ scope, todos: parseTodoList(evt.newValue) });
  };

  window.addEventListener(BROWSER_UPDATE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(BROWSER_UPDATE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Subscribes to Pinned Todo HUD visibility changes (including Alt+Shift+T global hotkey toggles).
 */
export function subscribeTodoHudState(cb: (open: boolean) => void): () => void {
  if (native) {
    let active = true;
    let unlisten: (() => void) | null = null;
    void listen<{ open?: boolean }>('todo-hud-state', event => {
      if (!active) return;
      cb(Boolean(event.payload?.open));
    }).then(fn => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }

  if (typeof window === 'undefined') {
    return () => {};
  }
  const onCustom = (evt: Event) => {
    const detail = (evt as CustomEvent<{ open?: boolean }>).detail;
    cb(Boolean(detail?.open));
  };
  window.addEventListener(BROWSER_HUD_EVENT, onCustom);
  return () => {
    window.removeEventListener(BROWSER_HUD_EVENT, onCustom);
  };
}
