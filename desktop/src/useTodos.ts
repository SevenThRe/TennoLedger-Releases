import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  applyTodoScheduledResets,
  createTodoItem,
  evaluateTodoAvailability,
  normalizeTodoPriorities,
  reorderTodos,
  sanitizeTodoTrigger,
  sortTodosForHud,
  stepTodoProgress,
  todoResetKeyForPolicy,
  toggleTodoComplete,
  type CreateTodoInput,
  type EvaluatedTodo,
  type TodoItem,
} from './todoModel';
import {
  loadTodos,
  sanitizeTodoScope,
  saveTodos,
  subscribeTodoUpdates,
} from './todoRuntime';
import { useWorld } from './WorldProvider';
import { useWorldNodes } from './useArbitrations';

export type TodoSummaryCounts = {
  totalCount: number;
  readyNowCount: number;
  triggeredNowCount: number;
  anytimeCount: number;
  waitingCount: number;
  completedCount: number;
};

export type TodoUpdatePatch = Partial<
  Pick<
    TodoItem,
    | 'title'
    | 'notes'
    | 'category'
    | 'target'
    | 'current'
    | 'completed'
    | 'resetPolicy'
    | 'notifyEnabled'
    | 'linkedItemId'
    | 'trigger'
  >
>;

export type UseTodosResult = {
  scope: string;
  todos: TodoItem[];
  evaluatedTodos: EvaluatedTodo[];
  sortedForHud: EvaluatedTodo[];
  counts: TodoSummaryCounts;
  loaded: boolean;
  nowMs: number;
  error: string;
  addTodo: (input: CreateTodoInput) => TodoItem;
  updateTodo: (id: string, patch: TodoUpdatePatch) => void;
  removeTodo: (id: string) => void;
  stepTodo: (id: string, delta: number) => void;
  toggleTodo: (id: string, completed?: boolean) => void;
  reorderTodoList: (activeId: string, overId: string) => void;
  clearCompleted: () => void;
  replaceTodos: (next: TodoItem[], options?: { persist?: boolean; expectedScope?: string }) => void;
};

const CLOCK_TICK_MS = 15_000;
const RESET_CHECK_MS = 60_000;

export function useTodos(rawScope?: string | null): UseTodosResult {
  const scope = sanitizeTodoScope(rawScope);
  const { status: world } = useWorld();
  const worldNodes = useWorldNodes();
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');

  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loaded = loadedScope === scope;

  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const loadedScopeRef = useRef<string | null>(loadedScope);
  loadedScopeRef.current = loadedScope;
  const todosRef = useRef(todos);
  todosRef.current = todos;
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSavesRef = useRef(0);

  const persist = useCallback((targetScope: string, next: TodoItem[]) => {
    pendingSavesRef.current += 1;
    saveChainRef.current = saveChainRef.current
      .then(() => saveTodos(targetScope, next))
      .catch(err => {
        if (scopeRef.current === targetScope) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
      });
  }, []);

  // Load scoped todos and apply scheduled daily/weekly resets.
  useEffect(() => {
    let alive = true;
    todosRef.current = [];
    setTodos([]);
    setError('');

    void loadTodos(scope)
      .then(items => {
        if (!alive || scopeRef.current !== scope) return;
        const resetResult = applyTodoScheduledResets(items, Date.now());
        const normalized = normalizeTodoPriorities(resetResult.todos);
        todosRef.current = normalized;
        loadedScopeRef.current = scope;
        setTodos(normalized);
        setLoadedScope(scope);
        if (resetResult.changed) {
          persist(scope, normalized);
        }
      })
      .catch(err => {
        if (!alive || scopeRef.current !== scope) return;
        setError(err instanceof Error ? err.message : String(err));
        loadedScopeRef.current = scope;
        setLoadedScope(scope);
      });

    return () => {
      alive = false;
    };
  }, [scope, persist]);

  // Subscribe to cross-window updates (main <-> Todo HUD <-> AI manage_todos).
  useEffect(() => {
    return subscribeTodoUpdates(update => {
      if (sanitizeTodoScope(update.scope) !== scopeRef.current) return;
      // Ignore stale self-echoes while newer optimistic saves are still draining in order.
      if (pendingSavesRef.current > 0) return;
      const resetResult = applyTodoScheduledResets(update.todos, Date.now());
      const normalized = normalizeTodoPriorities(resetResult.todos);
      todosRef.current = normalized;
      loadedScopeRef.current = scopeRef.current;
      setTodos(normalized);
      setLoadedScope(scopeRef.current);
    });
  }, []);

  // Periodic live clock tick so countdown labels stay fresh.
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // Periodic scheduled UTC daily/weekly reset check.
  useEffect(() => {
    const timer = setInterval(() => {
      if (loadedScopeRef.current !== scopeRef.current) return;
      const current = todosRef.current;
      if (current.length === 0) return;
      const resetResult = applyTodoScheduledResets(current, Date.now());
      if (resetResult.changed) {
        const normalized = normalizeTodoPriorities(resetResult.todos);
        todosRef.current = normalized;
        setTodos(normalized);
        persist(scopeRef.current, normalized);
      }
    }, RESET_CHECK_MS);
    return () => clearInterval(timer);
  }, [persist]);

  const mutate = useCallback(
    (updater: (prev: TodoItem[]) => TodoItem[]) => {
      if (loadedScopeRef.current !== scopeRef.current) return;
      setError('');
      const next = normalizeTodoPriorities(updater(todosRef.current));
      todosRef.current = next;
      setTodos(next);
      persist(scopeRef.current, next);
    },
    [persist],
  );

  const addTodo = useCallback(
    (input: CreateTodoInput): TodoItem => {
      const created = createTodoItem(input, todosRef.current.length, new Date().toISOString());
      mutate(prev => [...prev, created]);
      return created;
    },
    [mutate],
  );

  const updateTodo = useCallback(
    (id: string, patch: TodoUpdatePatch) => {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      mutate(prev =>
        prev.map(item => {
          if (item.id !== id) return item;
          const nextTitle =
            typeof patch.title === 'string' && patch.title.trim()
              ? patch.title.trim().slice(0, 120)
              : item.title;
          const nextTarget =
            typeof patch.target === 'number' && Number.isFinite(patch.target)
              ? Math.max(1, Math.min(9999, Math.floor(patch.target)))
              : item.target;
          const rawCurrent =
            typeof patch.current === 'number' && Number.isFinite(patch.current)
              ? Math.max(0, Math.min(nextTarget, Math.floor(patch.current)))
              : Math.min(item.current, nextTarget);
          const nextCompleted =
            typeof patch.completed === 'boolean' ? patch.completed : rawCurrent >= nextTarget;
          const nextCurrent = nextCompleted && rawCurrent < nextTarget ? nextTarget : rawCurrent;
          const nextNotes =
            patch.notes !== undefined ? (patch.notes.trim().slice(0, 400) || undefined) : item.notes;
          const nextTrigger =
            patch.trigger !== undefined ? sanitizeTodoTrigger(patch.trigger) : item.trigger;
          const nextResetPolicy = patch.resetPolicy ?? item.resetPolicy;
          const nextLastResetKey =
            patch.resetPolicy !== undefined && patch.resetPolicy !== item.resetPolicy
              ? todoResetKeyForPolicy(nextResetPolicy, now)
              : item.lastResetKey;

          return {
            ...item,
            title: nextTitle,
            ...(nextNotes ? { notes: nextNotes } : { notes: undefined }),
            category: patch.category ?? item.category,
            target: nextTarget,
            current: nextCurrent,
            completed: nextCompleted,
            resetPolicy: nextResetPolicy,
            lastResetKey: nextLastResetKey,
            notifyEnabled: patch.notifyEnabled ?? item.notifyEnabled,
            linkedItemId: patch.linkedItemId ?? item.linkedItemId,
            trigger: nextTrigger,
            updatedAt: nowIso,
          };
        }),
      );
    },
    [mutate],
  );

  const removeTodo = useCallback(
    (id: string) => {
      mutate(prev => prev.filter(item => item.id !== id));
    },
    [mutate],
  );

  const stepTodo = useCallback(
    (id: string, delta: number) => {
      const nowIso = new Date().toISOString();
      mutate(prev => prev.map(item => (item.id === id ? stepTodoProgress(item, delta, nowIso) : item)));
    },
    [mutate],
  );

  const toggleTodo = useCallback(
    (id: string, completed?: boolean) => {
      const nowIso = new Date().toISOString();
      mutate(prev =>
        prev.map(item => {
          if (item.id !== id) return item;
          const nextDone = completed !== undefined ? completed : !item.completed;
          return toggleTodoComplete(item, nextDone, nowIso);
        }),
      );
    },
    [mutate],
  );

  const reorderTodoList = useCallback(
    (activeId: string, overId: string) => {
      if (!activeId || !overId || activeId === overId) return;
      mutate(prev => reorderTodos(prev, activeId, overId));
    },
    [mutate],
  );

  const clearCompleted = useCallback(() => {
    mutate(prev => prev.filter(item => !item.completed));
  }, [mutate]);

  const replaceTodos = useCallback(
    (next: TodoItem[], options?: { persist?: boolean; expectedScope?: string }) => {
      if (
        options?.expectedScope !== undefined &&
        sanitizeTodoScope(options.expectedScope) !== scopeRef.current
      ) {
        return;
      }
      const normalized = normalizeTodoPriorities(next);
      todosRef.current = normalized;
      setTodos(normalized);
      if (options?.persist !== false) {
        persist(scopeRef.current, normalized);
      }
    },
    [persist],
  );

  const evalContext = useMemo(() => ({ worldNodes }), [worldNodes]);

  const evaluatedTodos = useMemo<EvaluatedTodo[]>(
    () =>
      todos.map(todo => ({
        todo,
        eval: evaluateTodoAvailability(todo, world, nowMs, en, evalContext),
      })),
    [todos, world, nowMs, en, evalContext],
  );

  const sortedForHud = useMemo(() => sortTodosForHud(evaluatedTodos), [evaluatedTodos]);

  const counts = useMemo<TodoSummaryCounts>(() => {
    let readyNowCount = 0;
    let triggeredNowCount = 0;
    let anytimeCount = 0;
    let waitingCount = 0;
    let completedCount = 0;

    for (const entry of evaluatedTodos) {
      if (entry.eval.status === 'completed') {
        completedCount++;
      } else if (entry.eval.status === 'ready') {
        readyNowCount++;
        if (entry.eval.isTriggeredWindow) {
          triggeredNowCount++;
        } else {
          anytimeCount++;
        }
      } else {
        waitingCount++;
      }
    }

    return {
      totalCount: evaluatedTodos.length,
      readyNowCount,
      triggeredNowCount,
      anytimeCount,
      waitingCount,
      completedCount,
    };
  }, [evaluatedTodos]);

  return {
    scope,
    todos,
    evaluatedTodos,
    sortedForHud,
    counts,
    loaded,
    nowMs,
    error,
    addTodo,
    updateTodo,
    removeTodo,
    stepTodo,
    toggleTodo,
    reorderTodoList,
    clearCompleted,
    replaceTodos,
  };
}
