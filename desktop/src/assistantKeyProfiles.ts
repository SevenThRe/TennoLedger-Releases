import { invoke } from '@tauri-apps/api/core';
import { native } from './api.ts';

export async function saveAssistantApiKey(key: string): Promise<void> {
  if (!native) {
    throw new Error('安全密钥存储仅在桌面客户端中可用（浏览器预览可直接临时填入当前会话使用）');
  }
  await invoke('assistant_save_api_key', { key });
}

export async function hasSavedAssistantApiKey(): Promise<boolean> {
  if (!native) return false;
  return invoke<boolean>('assistant_has_api_key');
}

export async function clearAssistantApiKey(): Promise<void> {
  if (!native) return;
  await invoke('assistant_clear_api_key');
}

export async function saveAssistantProfileKey(profileId: string, key: string): Promise<void> {
  if (!native) {
    throw new Error('安全密钥存储仅在桌面客户端中可用（浏览器预览可直接临时填入当前会话使用）');
  }
  await invoke('assistant_save_profile_key', { profileId, key });
}

export async function clearAssistantProfileKey(profileId: string): Promise<void> {
  if (!native) return;
  await invoke('assistant_clear_profile_key', { profileId });
}

export async function listSavedAssistantKeyProfiles(): Promise<string[]> {
  if (!native) return [];
  return invoke<string[]>('assistant_list_saved_key_profiles');
}

export async function listEnvAssistantKeyProfiles(): Promise<Record<string, string>> {
  if (!native) return {};
  try {
    return await invoke<Record<string, string>>('assistant_list_env_key_profiles');
  } catch {
    return {};
  }
}

export async function migrateLegacyAssistantKey(profileId: string): Promise<boolean> {
  if (!native) return false;
  return invoke<boolean>('assistant_migrate_legacy_key', { profileId });
}
