/**
 * Runtime layer for Overframe-style Mod Loadouts:
 * - Account-scoped persistence via SQLite (`assistant-sessions.sqlite3` / `assistant_loadouts` table)
 *   with browser preview `localStorage` fallback.
 * - Cross-component event bus (`LOADOUT_OPEN_BUILDER_EVENT`) so chat cards can open any adopted
 *   loadout directly in the standalone ModLoadoutBuilder tab.
 * - Live Warframe.market missing-card quote fetcher (zero login required; top 5 in-game sellers
 *   with exact `/w` buy whispers + 1.5x overprice guard).
 */
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import { summarizeMarketBook } from '../assistantMarketModel.ts';
import { createTauriMarketProvider } from '../assistantMarketRuntime.ts';
import { mapWithConcurrency } from '../assistantModel.ts';
import {
  buildMissingPurchaseWhisper,
  evaluateOverpriceGuard,
  type LiveSellerOffer,
  type LoadoutDraft,
  type MissingPurchaseItemPlan,
} from './loadoutModel.ts';

export const LOADOUT_OPEN_BUILDER_EVENT = 'tennoledger-open-loadout-builder';
export const LOADOUT_SAVED_EVENT = 'tennoledger-loadout-saved';
export const NATIVE_LOADOUT_OPEN_BUILDER_EVENT = 'ordis-float-open-loadout';
export const NATIVE_LOADOUT_SAVED_EVENT = 'loadout-saved';
const BROWSER_LOADOUTS_PREFIX = 'tennoledger.loadouts.v1:';

export type SavedLoadoutEntry = {
  id: string;
  accountScope: string;
  equipmentId: string;
  title: string;
  sourceLabel?: string;
  sourceUrl?: string;
  draft: LoadoutDraft;
  createdAtMs: number;
  updatedAtMs: number;
};

type RawRustLoadoutRecord = {
  id: string;
  accountScope: string;
  equipmentId: string;
  title: string;
  sourceLabel?: string | null;
  sourceUrl?: string | null;
  loadoutJson: string;
  createdAtMs: number;
  updatedAtMs: number;
};

function sanitizeScope(scope?: string | null): string {
  if (!scope) return 'default';
  const cleaned = scope.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 96);
  return cleaned || 'default';
}

function browserKey(scope?: string | null): string {
  return `${BROWSER_LOADOUTS_PREFIX}${sanitizeScope(scope)}`;
}

export function createLoadoutId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ld-${crypto.randomUUID()}`;
  }
  return `ld-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function readBrowserLoadouts(scope?: string | null): SavedLoadoutEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(browserKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedLoadoutEntry[]) : [];
  } catch {
    return [];
  }
}

function writeBrowserLoadouts(scope: string | null | undefined, list: SavedLoadoutEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(browserKey(scope), JSON.stringify(list.slice(0, 100)));
  } catch {
    // Ignore preview storage failures
  }
}

export async function listSavedLoadouts(scope?: string | null): Promise<SavedLoadoutEntry[]> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    const rows = await invoke<RawRustLoadoutRecord[]>('assistant_loadout_list', {
      scope: safeScope,
      limit: 100,
    });
    const out: SavedLoadoutEntry[] = [];
    for (const row of rows) {
      try {
        const draft = JSON.parse(row.loadoutJson) as LoadoutDraft;
        out.push({
          id: row.id,
          accountScope: row.accountScope,
          equipmentId: row.equipmentId,
          title: row.title,
          ...(row.sourceLabel ? { sourceLabel: row.sourceLabel } : {}),
          ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
          draft: { ...draft, id: row.id },
          createdAtMs: row.createdAtMs,
          updatedAtMs: row.updatedAtMs,
        });
      } catch {
        // Skip malformed row
      }
    }
    return out;
  }
  return readBrowserLoadouts(safeScope).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export async function saveAdoptedLoadout(
  scope: string | null | undefined,
  draft: LoadoutDraft,
): Promise<SavedLoadoutEntry> {
  const safeScope = sanitizeScope(scope);
  const nowMs = Date.now();
  const id = draft.id && draft.id.trim() ? draft.id.trim() : createLoadoutId();
  const normalizedDraft: LoadoutDraft = {
    ...draft,
    id,
  };
  const entry: SavedLoadoutEntry = {
    id,
    accountScope: safeScope,
    equipmentId: normalizedDraft.equipmentId,
    title: normalizedDraft.title.trim() || normalizedDraft.equipmentName || 'Untitled Loadout',
    ...(normalizedDraft.sourceLabel ? { sourceLabel: normalizedDraft.sourceLabel } : {}),
    ...(normalizedDraft.sourceUrl ? { sourceUrl: normalizedDraft.sourceUrl } : {}),
    draft: normalizedDraft,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  if (native) {
    await invoke('assistant_loadout_save', {
      scope: safeScope,
      loadout: {
        id: entry.id,
        equipmentId: entry.equipmentId,
        title: entry.title,
        sourceLabel: entry.sourceLabel ?? null,
        sourceUrl: entry.sourceUrl ?? null,
        loadoutJson: JSON.stringify(entry.draft),
        createdAtMs: entry.createdAtMs,
        updatedAtMs: entry.updatedAtMs,
      },
    });
  } else {
    const existing = readBrowserLoadouts(safeScope).filter(x => x.id !== entry.id);
    existing.unshift(entry);
    writeBrowserLoadouts(safeScope, existing);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOADOUT_SAVED_EVENT, { detail: entry }));
  }
  if (native) {
    void emit(NATIVE_LOADOUT_SAVED_EVENT, entry).catch(() => {});
  }
  return entry;
}

export async function renameSavedLoadout(
  scope: string | null | undefined,
  id: string,
  nextTitle: string,
): Promise<SavedLoadoutEntry | null> {
  const safeScope = sanitizeScope(scope);
  const trimmedTitle = nextTitle.trim().slice(0, 120);
  if (!trimmedTitle) {
    throw new Error('配卡名称不能为空');
  }
  const existingList = await listSavedLoadouts(safeScope);
  const existing = existingList.find(x => x.id === id.trim());
  if (!existing) {
    return null;
  }
  const nowMs = Date.now();
  const updatedDraft: LoadoutDraft = {
    ...existing.draft,
    id: existing.id,
    title: trimmedTitle,
  };
  const updatedEntry: SavedLoadoutEntry = {
    ...existing,
    title: trimmedTitle,
    draft: updatedDraft,
    updatedAtMs: nowMs,
  };

  if (native) {
    await invoke('assistant_loadout_save', {
      scope: safeScope,
      loadout: {
        id: updatedEntry.id,
        equipmentId: updatedEntry.equipmentId,
        title: updatedEntry.title,
        sourceLabel: updatedEntry.sourceLabel ?? null,
        sourceUrl: updatedEntry.sourceUrl ?? null,
        loadoutJson: JSON.stringify(updatedEntry.draft),
        createdAtMs: updatedEntry.createdAtMs,
        updatedAtMs: updatedEntry.updatedAtMs,
      },
    });
  } else {
    const rest = existingList.filter(x => x.id !== updatedEntry.id);
    rest.unshift(updatedEntry);
    writeBrowserLoadouts(safeScope, rest);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOADOUT_SAVED_EVENT, { detail: updatedEntry }));
  }
  if (native) {
    void emit(NATIVE_LOADOUT_SAVED_EVENT, updatedEntry).catch(() => {});
  }
  return updatedEntry;
}

export async function deleteSavedLoadout(
  scope: string | null | undefined,
  id: string,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_loadout_delete', { scope: safeScope, id });
  } else {
    writeBrowserLoadouts(
      safeScope,
      readBrowserLoadouts(safeScope).filter(x => x.id !== id),
    );
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOADOUT_SAVED_EVENT, { detail: { id, deleted: true } }));
  }
  if (native) {
    void emit(NATIVE_LOADOUT_SAVED_EVENT, { id, deleted: true }).catch(() => {});
  }
}

export function openLoadoutInBuilder(draft: LoadoutDraft): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<LoadoutDraft>(LOADOUT_OPEN_BUILDER_EVENT, { detail: draft }),
    );
  }
  if (native) {
    void emit(NATIVE_LOADOUT_OPEN_BUILDER_EVENT, draft).catch(() => {});
    void invoke('ordis_open_assistant', { tab: 'reveal' }).catch(() => {});
  }
}

function createLoadoutAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Request aborted', 'AbortError');
  }
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function raceLoadoutWithAbort<T>(promise: Promise<T>, abortSignal?: AbortSignal): Promise<T> {
  if (!abortSignal) return promise;
  if (abortSignal.aborted) return Promise.reject(createLoadoutAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createLoadoutAbortError());
    abortSignal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        abortSignal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      err => {
        abortSignal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Fetches live Warframe.market top-5 in-game sell offers for each missing tradable item.
 * Works WITHOUT logging into Warframe.market.
 */
export async function fetchMissingPurchaseQuotes(params: {
  items: readonly {
    itemId: string;
    nameEn: string;
    nameZh: string;
    slug: string;
    category: 'mod' | 'arcane';
    targetRank: number;
    maxRank: number;
    referencePrice: number | null;
    rankMode?: 'r0' | 'max';
  }[];
  defaultRankMode?: 'r0' | 'max';
  abortSignal?: AbortSignal;
}): Promise<MissingPurchaseItemPlan[]> {
  if (params.abortSignal?.aborted) {
    throw createLoadoutAbortError();
  }
  const provider = createTauriMarketProvider();
  const session = await raceLoadoutWithAbort(
    provider.getSession().catch(() => ({ connected: false, platform: 'pc' })),
    params.abortSignal,
  ).catch(err => {
    if (params.abortSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw createLoadoutAbortError();
    }
    return { connected: false, platform: 'pc' };
  });
  if (params.abortSignal?.aborted) {
    throw createLoadoutAbortError();
  }
  const defaultRankMode = params.defaultRankMode ?? 'r0';

  const rawResults = await mapWithConcurrency<
    (typeof params.items)[number],
    MissingPurchaseItemPlan | null
  >(params.items, 3, async (item): Promise<MissingPurchaseItemPlan | null> => {
    if (params.abortSignal?.aborted) throw createLoadoutAbortError();
    const rankMode = item.rankMode ?? defaultRankMode;
    const desiredRank = rankMode === 'max' ? item.maxRank : 0;

    if (!native) {
      // Browser preview fallback using static reference price
      const ref = item.referencePrice ?? 20;
      const sampleOffer: LiveSellerOffer = {
        orderId: `preview-${item.slug}`,
        ingameName: 'PreviewTenno',
        platinum: ref,
        quantity: 1,
        rank: desiredRank,
        status: 'ingame',
        whisper: buildMissingPurchaseWhisper({
          sellerIngameName: 'PreviewTenno',
          itemNameEn: item.nameEn,
          platinum: ref,
          rank: desiredRank,
        }),
      };
      return {
        itemId: item.itemId,
        nameEn: item.nameEn,
        nameZh: item.nameZh,
        slug: item.slug,
        category: item.category,
        targetRank: item.targetRank,
        maxRank: item.maxRank,
        rankMode,
        referencePrice: item.referencePrice,
        offers: [sampleOffer],
        selectedOfferIndex: 0,
        overpriced: false,
        overpriceRatio: null,
        ownedNow: false,
      } satisfies MissingPurchaseItemPlan;
    }

    try {
      const rawOrders = await raceLoadoutWithAbort(
        provider.getBook(session, item.slug),
        params.abortSignal,
      );
      if (params.abortSignal?.aborted) throw createLoadoutAbortError();
      const summary = summarizeMarketBook(rawOrders, { rank: desiredRank });
      const rawSells =
        summary.topIngameSells.length > 0
          ? summary.topIngameSells
          : summary.topOnlineSells;
      const offers: LiveSellerOffer[] = rawSells.slice(0, 5).map(q => ({
        orderId: q.orderId,
        ingameName: q.ingameName,
        platinum: q.platinum,
        quantity: q.quantity,
        ...(q.rank !== undefined ? { rank: q.rank } : {}),
        status: q.status,
        whisper: buildMissingPurchaseWhisper({
          sellerIngameName: q.ingameName,
          itemNameEn: item.nameEn,
          platinum: q.platinum,
          rank: q.rank ?? (rankMode === 'max' ? item.maxRank : undefined),
        }),
      }));

      const firstPrice = offers[0]?.platinum ?? null;
      const guard = evaluateOverpriceGuard(firstPrice, item.referencePrice);

      return {
        itemId: item.itemId,
        nameEn: item.nameEn,
        nameZh: item.nameZh,
        slug: item.slug,
        category: item.category,
        targetRank: item.targetRank,
        maxRank: item.maxRank,
        rankMode,
        referencePrice: item.referencePrice,
        offers,
        selectedOfferIndex: 0,
        overpriced: guard.overpriced,
        overpriceRatio: guard.ratio,
        ownedNow: false,
      } satisfies MissingPurchaseItemPlan;
    } catch (err) {
      if (params.abortSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw createLoadoutAbortError();
      }
      return {
        itemId: item.itemId,
        nameEn: item.nameEn,
        nameZh: item.nameZh,
        slug: item.slug,
        category: item.category,
        targetRank: item.targetRank,
        maxRank: item.maxRank,
        rankMode,
        referencePrice: item.referencePrice,
        offers: [],
        selectedOfferIndex: 0,
        overpriced: false,
        overpriceRatio: null,
        ownedNow: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies MissingPurchaseItemPlan;
    }
  });

  if (params.abortSignal?.aborted) {
    throw createLoadoutAbortError();
  }

  return rawResults.filter((r): r is MissingPurchaseItemPlan => r !== null);
}
