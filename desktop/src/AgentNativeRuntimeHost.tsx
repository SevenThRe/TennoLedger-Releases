import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { native, type Ledger } from './api';
import { showInfoToast } from './appToast';
import type { AssistantAppPage, AssistantNavigateTarget } from './assistantModel';
import {
  buildLiveAssistantContext,
  createTauriAssistantHooks,
  loadAssistantStaticData,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from './assistantRuntime';
import { bindLiveContextToDefaultSandboxExecutor } from './assistant/agentNative/agentNativeBridgeRuntime';
import { installMainWindowSemanticUiHost } from './assistant/agentNative/semanticUiRuntime';
import { createStandingWatcherLoop } from './assistant/agentNative/standingWatcherRuntime';
import {
  runStartupSdkCheckOnce,
  subscribeCustomTools,
} from './assistant/agentNative/toolForgeRuntime';
import { useMarketPrices } from './useMarketPrices';
import { useTodos } from './useTodos';
import { useWorld } from './WorldProvider';
import type { WikiLanguage } from './wiki';

export default function AgentNativeRuntimeHost({
  accountScope,
  activePage,
  activeSubView,
  collection,
  ledger,
  onNavigate,
  onOpenOrdisPrompt,
}: {
  accountScope: string;
  activePage: string;
  activeSubView?: string;
  collection: LiveCollectionWithUpgrades | null | undefined;
  ledger?: Ledger | null;
  onNavigate: (target: AssistantNavigateTarget) => void;
  onOpenOrdisPrompt: (prompt: string) => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: WikiLanguage = en ? 'en' : 'zh';
  const { status: worldStatus } = useWorld();
  const { todos } = useTodos();
  const { snapshot: marketPriceSnapshot } = useMarketPrices();
  const marketPriceRows = marketPriceSnapshot?.rows ?? null;
  const [hydrationRevision, setHydrationRevision] = useState(0);

  const latestRef = useRef({
    accountScope,
    activePage,
    activeSubView,
    collection,
    worldStatus,
    marketPriceRows,
    ledger,
    todos,
    lang,
    en,
    onNavigate,
    onOpenOrdisPrompt,
  });
  latestRef.current = {
    accountScope,
    activePage,
    activeSubView,
    collection,
    worldStatus,
    marketPriceRows,
    ledger,
    todos,
    lang,
    en,
    onNavigate,
    onOpenOrdisPrompt,
  };

  const staticDataRef = useRef<AssistantStaticData | null>(null);
  const sdkCheckedKeysRef = useRef<Set<string>>(new Set());
  const interruptibilityRef = useRef<
    { gameForeground?: boolean; exclusiveFullscreen?: boolean } | undefined
  >(undefined);

  useEffect(() => {
    if (!native) return;
    let active = true;
    const syncInterruptibility = () => {
      void invoke<{ gameForeground?: boolean; exclusiveFullscreen?: boolean }>(
        'ordis_desktop_interruptibility',
      )
        .then(res => {
          if (active && res) interruptibilityRef.current = res;
        })
        .catch(() => {});
    };
    syncInterruptibility();
    window.addEventListener('focus', syncInterruptibility);
    window.addEventListener('blur', syncInterruptibility);
    return () => {
      active = false;
      window.removeEventListener('focus', syncInterruptibility);
      window.removeEventListener('blur', syncInterruptibility);
    };
  }, []);

  useEffect(() => {
    const bump = () => setHydrationRevision(rev => rev + 1);
    const offCustomTools = subscribeCustomTools({
      accountScope,
      onChange: bump,
    });
    const onMarketUpdated = () => bump();
    window.addEventListener('market-prices-updated', onMarketUpdated);
    return () => {
      offCustomTools();
      window.removeEventListener('market-prices-updated', onMarketUpdated);
    };
  }, [accountScope]);

  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      const staticData =
        staticDataRef.current ?? (await loadAssistantStaticData().catch(() => null));
      if (cancelled || !staticData) return;
      staticDataRef.current = staticData;
      const cur = latestRef.current;
      const liveCtx = buildLiveAssistantContext(
        staticData,
        cur.collection ?? null,
        cur.worldStatus ?? null,
        cur.lang,
        cur.marketPriceRows,
        cur.todos,
        cur.ledger ?? null,
      );
      const hooks = createTauriAssistantHooks({
        accountScope: cur.accountScope,
        onNavigate: cur.onNavigate,
      });
      const sandboxExecutor = bindLiveContextToDefaultSandboxExecutor(liveCtx, hooks);
      if (!cancelled) {
        void runStartupSdkCheckOnce({
          checkedKeys: sdkCheckedKeysRef.current,
          accountScope: cur.accountScope,
          sandboxExecutor,
        });
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [accountScope, collection, worldStatus, marketPriceRows, ledger, todos, lang, hydrationRevision]);

  // Install Main Window Semantic UI Host for `stateRev` tracking & OrdisFloatWindow cross-window UI RPC.
  useEffect(() => {
    return installMainWindowSemanticUiHost({
      getAccountScope: () => latestRef.current.accountScope,
      getActiveRoute: () => ({
        page: latestRef.current.activePage,
        subView: latestRef.current.activeSubView,
      }),
      getInterruptibility: () => interruptibilityRef.current,
      navigate: route => {
        latestRef.current.onNavigate({
          page: route.page as AssistantAppPage,
          ...(route.view ? { view: route.view } : {}),
        });
      },
    });
  }, []);

  // Run 0-token event-driven Standing Watchers in the background.
  useEffect(() => {
    const controller = createStandingWatcherLoop({
      accountScope: () => latestRef.current.accountScope,
      onWatcherFired: payload => {
        const cur = latestRef.current;
        const title = cur.en
          ? payload.evaluation.titleEn || payload.watcher.titleEn
          : payload.evaluation.titleZh || payload.watcher.titleZh;
        const summary = cur.en
          ? payload.evaluation.summaryEn || payload.watcher.description
          : payload.evaluation.summaryZh || payload.watcher.description;
        const followUp = payload.evaluation.suggestedFollowUpPrompt;
        showInfoToast(
          summary,
          title,
          undefined,
          {
            persistHistory: true,
            ...(followUp
              ? {
                  action: {
                    label: cur.en ? 'Ask Ordis' : '交给 Ordis 处理',
                    onClick: () => cur.onOpenOrdisPrompt(followUp),
                  },
                }
              : {}),
          },
        );
      },
    });
    controller.start();
    return () => {
      controller.stop();
    };
  }, []);

  return null;
}
