import { invoke } from '@tauri-apps/api/core';
import type { AgentTurnLogEntry } from './agentLogModel.ts';

const MEMORY_RING_LIMIT = 50;
const recentEntries: AgentTurnLogEntry[] = [];

function isTauriDesktop(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export function getRecentAgentTurnLogs(): readonly AgentTurnLogEntry[] {
  return recentEntries;
}

export function clearRecentAgentTurnLogsForTest(): void {
  recentEntries.length = 0;
}

export function recordAgentTurnLog(entry: AgentTurnLogEntry): void {
  recentEntries.push(entry);
  if (recentEntries.length > MEMORY_RING_LIMIT) {
    recentEntries.splice(0, recentEntries.length - MEMORY_RING_LIMIT);
  }
  if (!isTauriDesktop()) return;
  void invoke('assistant_log_append', { entry }).catch(() => {});
}

export async function readAgentLogTail(limit = 40): Promise<AgentTurnLogEntry[]> {
  if (!isTauriDesktop()) {
    return recentEntries.slice(-Math.max(1, limit));
  }
  try {
    const rows = await invoke<unknown[]>('assistant_log_tail', { limit });
    return Array.isArray(rows) ? (rows as AgentTurnLogEntry[]) : [];
  } catch {
    return recentEntries.slice(-Math.max(1, limit));
  }
}

export async function getAgentLogInfo(): Promise<{
  path: string;
  dir: string;
  exists: boolean;
  bytes: number;
} | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invoke('assistant_log_info');
  } catch {
    return null;
  }
}
