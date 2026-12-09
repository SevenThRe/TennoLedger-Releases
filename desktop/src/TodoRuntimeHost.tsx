import { useEffect, useRef } from 'react';
import { emit } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import { showInfoToast } from './appToast';
import { ORDIS_TRIGGERED_EVENT } from './ordisModel';
import { collectTriggeredTodoNotices } from './todoModel';
import { emitTodoNotice, sanitizeTodoScope } from './todoRuntime';
import { useRoutineAdvisor } from './useRoutineAdvisor';
import { useTodos, type TodoSummaryCounts } from './useTodos';
import { useWorld } from './WorldProvider';
import { useWorldNodes } from './useArbitrations';

const SEEN_STORAGE_PREFIX = 'tennoledger.todo.seenNotices.v1:';
const MAX_SEEN_KEYS = 200;

function seenStorageKey(scope: string): string {
  return `${SEEN_STORAGE_PREFIX}${sanitizeTodoScope(scope)}`;
}

function loadSeenKeys(scope: string): string[] {
  try {
    const raw = localStorage.getItem(seenStorageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(-MAX_SEEN_KEYS);
  } catch {
    return [];
  }
}

function saveSeenKeys(scope: string, keys: readonly string[]): void {
  try {
    const bounded = keys.slice(-MAX_SEEN_KEYS);
    localStorage.setItem(seenStorageKey(scope), JSON.stringify(bounded));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

/**
 * Mounted ONCE inside main <App /> (never in ?todoHud=1 or ?arbitrationLive=1)
 * so world-condition triggers deliver notifications exactly once per window.
 */
export default function TodoRuntimeHost({
  onSummaryChange,
}: {
  onSummaryChange?: (counts: TodoSummaryCounts) => void;
}) {
  const { scope } = useAccounts();
  const safeScope = sanitizeTodoScope(scope);
  const { status: world } = useWorld();
  const worldNodes = useWorldNodes();
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');

  const todoState = useTodos(safeScope);
  const hasActiveRoutineTodos =
    todoState.loaded && todoState.todos.some(todo => Boolean(todo.routineKey) && !todo.completed);
  const { recommendation: routineRec } = useRoutineAdvisor(en, { enabled: hasActiveRoutineTodos });
  const seenOrderRef = useRef<string[]>([]);
  const seenSetRef = useRef<Set<string>>(new Set());
  const loadedScopeRef = useRef<string>('');

  // Load persisted seenWindowKeys whenever scope changes.
  useEffect(() => {
    const list = loadSeenKeys(safeScope);
    seenOrderRef.current = list;
    seenSetRef.current = new Set(list);
    loadedScopeRef.current = safeScope;
  }, [safeScope]);

  // Publish live summary counts to App / Navigation badge.
  useEffect(() => {
    onSummaryChange?.(todoState.counts);
  }, [todoState.counts, onSummaryChange]);

  // Reconcile active routine-linked Todos against live inventory / EE.log progress.
  useEffect(() => {
    if (!todoState.loaded) return;
    if (loadedScopeRef.current !== safeScope) return;
    if (todoState.todos.length === 0 || routineRec.tasks.length === 0) return;

    const byId = new Map(routineRec.tasks.map(t => [t.id, t]));
    for (const todo of todoState.todos) {
      if (!todo.routineKey || todo.completed) continue;
      const task = byId.get(todo.routineKey);
      if (!task) continue;
      if (task.source !== 'inventory' && task.source !== 'session_log') continue;

      const nextCompleted = task.status === 'done';
      const nextCurrent =
        nextCompleted
          ? todo.target
          : task.target === todo.target
            ? Math.max(todo.current, Math.min(todo.target, task.current))
            : todo.current;

      if (nextCompleted !== todo.completed || nextCurrent !== todo.current) {
        todoState.updateTodo(todo.id, {
          current: nextCurrent,
          completed: nextCompleted,
        });
      }
    }
  }, [todoState.loaded, todoState.todos, todoState.updateTodo, routineRec.tasks, safeScope]);

  // Evaluate world triggers and fire notices for newly opened windows.
  useEffect(() => {
    if (!todoState.loaded) return;
    if (loadedScopeRef.current !== safeScope) return;
    if (todoState.todos.length === 0) return;

    const notices = collectTriggeredTodoNotices(
      todoState.todos,
      world,
      seenSetRef.current,
      todoState.nowMs,
      en,
      { worldNodes },
    );
    if (notices.length === 0) return;

    let added = false;
    let triggeredCount = 0;
    let firstTitle = '';
    for (const notice of notices) {
      if (seenSetRef.current.has(notice.windowKey)) continue;
      seenSetRef.current.add(notice.windowKey);
      seenOrderRef.current.push(notice.windowKey);
      added = true;
      triggeredCount += 1;
      if (!firstTitle) firstTitle = notice.title;

      void emitTodoNotice(notice).catch(() => {});
      if (!native) {
        showInfoToast(notice.body, notice.title, 6500, { persistHistory: true });
      }
    }

    if (added) {
      if (seenOrderRef.current.length > MAX_SEEN_KEYS) {
        const trimmed = seenOrderRef.current.slice(-MAX_SEEN_KEYS);
        seenOrderRef.current = trimmed;
        seenSetRef.current = new Set(trimmed);
      }
      saveSeenKeys(safeScope, seenOrderRef.current);
      if (typeof window !== 'undefined' && triggeredCount > 0) {
        const detail = { count: triggeredCount, title: firstTitle };
        window.dispatchEvent(new CustomEvent(ORDIS_TRIGGERED_EVENT, { detail }));
        if (native) {
          void emit('ordis-todo-triggered', detail).catch(() => {});
        }
      }
    }
  }, [todoState.loaded, todoState.todos, todoState.nowMs, world, worldNodes, safeScope, en]);

  return null;
}
