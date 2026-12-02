import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import OrdisCompanion from './OrdisCompanion';
import { startMarketPrices } from './useMarketPrices';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import type { TodoSummaryCounts } from './useTodos';

type CompanionSyncPayload = {
  drawerOpen?: boolean;
  assistantBusy?: boolean;
  lastAssistantCompletedAt?: number;
  todoSummary?: TodoSummaryCounts;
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [lastAssistantCompletedAt, setLastAssistantCompletedAt] = useState(0);
  const [todoSummary, setTodoSummary] = useState<TodoSummaryCounts>(EMPTY_TODO_SUMMARY);

  useEffect(() => {
    document.documentElement.dataset.ordisFloat = 'true';
    return () => {
      delete document.documentElement.dataset.ordisFloat;
    };
  }, []);

  useEffect(startMarketPrices, []);

  useEffect(() => {
    if (!native) return;
    let alive = true;
    const offSync = listen<CompanionSyncPayload>('ordis-companion-sync', event => {
      if (!alive || !event.payload) return;
      const p = event.payload;
      if (typeof p.drawerOpen === 'boolean') setDrawerOpen(p.drawerOpen);
      if (typeof p.assistantBusy === 'boolean') setAssistantBusy(p.assistantBusy);
      if (typeof p.lastAssistantCompletedAt === 'number') {
        setLastAssistantCompletedAt(p.lastAssistantCompletedAt);
      }
      if (p.todoSummary && typeof p.todoSummary === 'object') {
        setTodoSummary(p.todoSummary);
      }
    });
    void emit('ordis-companion-request-sync', {}).catch(() => {});
    return () => {
      alive = false;
      void offSync.then(fn => fn()).catch(() => {});
    };
  }, []);

  const handleOpenAssistant = useCallback(
    (tab?: 'copilot' | 'todo' | 'routine', prompt?: string, autoSend = true) => {
      void invoke('ordis_open_assistant', {
        tab: tab ?? 'copilot',
        ...(prompt ? { prompt, autoSend } : {}),
      }).catch(() => {});
    },
    [],
  );

  const handleHiddenChange = useCallback((nextHidden: boolean) => {
    if (nextHidden) {
      void invoke('ordis_float_hide').catch(() => {});
    }
  }, []);

  return (
    <OrdisCompanion
      desktopWindow={true}
      hidden={false}
      onHiddenChange={handleHiddenChange}
      drawerOpen={drawerOpen}
      assistantBusy={assistantBusy}
      lastAssistantCompletedAt={lastAssistantCompletedAt}
      todoSummary={todoSummary}
      collection={collection}
      accountScope={scope}
      onOpenAssistant={handleOpenAssistant}
    />
  );
}
