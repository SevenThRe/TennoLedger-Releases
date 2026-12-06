import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import type { AssistantAppPage } from './assistantModel';
import type { AssistantActivityPhase, OrdisDirectorMood } from './ordisDirectorModel';
import OrdisCompanion from './OrdisCompanion';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import type { TodoSummaryCounts } from './useTodos';

type CompanionSyncPayload = {
  drawerOpen?: boolean;
  assistantBusy?: boolean;
  assistantPhase?: AssistantActivityPhase;
  assistantMood?: OrdisDirectorMood | null;
  lastAssistantCompletedAt?: number;
  todoSummary?: TodoSummaryCounts;
  activePage?: AssistantAppPage;
};

const EMPTY_TODO_SUMMARY: TodoSummaryCounts = {
  totalCount: 0,
  readyNowCount: 0,
  triggeredNowCount: 0,
  anytimeCount: 0,
  waitingCount: 0,
  completedCount: 0,
};

export default function OrdisFloatWindow() {
  const { scope } = useAccounts();
  const collection = useCollectionSnapshot();
  const [hidden, setHidden] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantPhase, setAssistantPhase] = useState<AssistantActivityPhase>('idle');
  const [assistantMood, setAssistantMood] = useState<OrdisDirectorMood | null>(null);
  const [lastAssistantCompletedAt, setLastAssistantCompletedAt] = useState(0);
  const [todoSummary, setTodoSummary] = useState<TodoSummaryCounts>(EMPTY_TODO_SUMMARY);
  const [activePage, setActivePage] = useState<AssistantAppPage>('foundry');

  useEffect(() => {
    document.documentElement.dataset.ordisFloat = 'true';
    return () => {
      delete document.documentElement.dataset.ordisFloat;
      delete document.documentElement.dataset.windowInactive;
    };
  }, []);

  useEffect(() => {
    const syncActivity = () => {
      const inactive = document.hidden || hidden;
      document.documentElement.dataset.windowInactive = inactive ? 'true' : 'false';
    };
    syncActivity();
    document.addEventListener('visibilitychange', syncActivity);
    return () => {
      document.removeEventListener('visibilitychange', syncActivity);
    };
  }, [hidden]);

  useEffect(() => {
    if (!native) return;
    let alive = true;
    const offSync = listen<CompanionSyncPayload>('ordis-companion-sync', event => {
      if (!alive || !event.payload) return;
      const p = event.payload;
      if (typeof p.drawerOpen === 'boolean') setDrawerOpen(p.drawerOpen);
      if (typeof p.assistantBusy === 'boolean') setAssistantBusy(p.assistantBusy);
      if (
        p.assistantPhase === 'idle' ||
        p.assistantPhase === 'thinking' ||
        p.assistantPhase === 'tooling' ||
        p.assistantPhase === 'streaming'
      ) {
        setAssistantPhase(p.assistantPhase);
      } else if (typeof p.assistantBusy === 'boolean') {
        setAssistantPhase(p.assistantBusy ? 'thinking' : 'idle');
      }
      if ('assistantMood' in p) {
        setAssistantMood(p.assistantMood ?? null);
      }
      if (typeof p.lastAssistantCompletedAt === 'number') {
        setLastAssistantCompletedAt(p.lastAssistantCompletedAt);
      }
      if (p.todoSummary && typeof p.todoSummary === 'object') {
        setTodoSummary(p.todoSummary);
      }
      if (typeof p.activePage === 'string' && p.activePage) {
        setActivePage(p.activePage);
      }
    });
    const offState = listen<{ hidden?: boolean }>('ordis-float-state', event => {
      if (!alive || !event.payload) return;
      if (typeof event.payload.hidden === 'boolean') {
        setHidden(event.payload.hidden);
      }
    });
    void emit('ordis-companion-request-sync', {}).catch(() => {});
    return () => {
      alive = false;
      void offSync.then(fn => fn()).catch(() => {});
      void offState.then(fn => fn()).catch(() => {});
    };
  }, []);

  const handleOpenAssistant = useCallback(
    (
      tab?: 'copilot' | 'todo' | 'routine',
      prompt?: string,
      autoSend = true,
      sessionId?: string,
    ) => {
      void invoke('ordis_open_assistant', {
        tab: tab ?? 'copilot',
        ...(prompt ? { prompt, autoSend } : {}),
        ...(sessionId ? { sessionId } : {}),
      }).catch(() => {});
    },
    [],
  );

  const handleHiddenChange = useCallback((nextHidden: boolean) => {
    setHidden(nextHidden);
    if (!native) return;
    if (nextHidden) {
      void invoke('ordis_float_hide').catch(() => {});
    } else {
      void invoke('ordis_float_show').catch(() => {});
    }
  }, []);

  return (
    <OrdisCompanion
      desktopWindow={true}
      hidden={hidden}
      onHiddenChange={handleHiddenChange}
      drawerOpen={drawerOpen}
      assistantBusy={assistantBusy}
      assistantPhase={assistantPhase}
      assistantMood={assistantMood}
      lastAssistantCompletedAt={lastAssistantCompletedAt}
      todoSummary={todoSummary}
      activePage={activePage}
      collection={collection}
      accountScope={scope}
      onOpenAssistant={handleOpenAssistant}
    />
  );
}
