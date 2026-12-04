/**
 * App-wide localized Tauri core shim.
 * Vite redirects `@tauri-apps/api/core` imports (except from this module itself) here
 * so every `invoke(...)` call rejects with a localized `LocalizedBackendError` whose
 * `.message` is user-friendly EN/ZH while preserving `backendErrorCode` & `backendErrorParams`.
 */
import {
  invoke as rawInvoke,
  type InvokeArgs,
  type InvokeOptions,
} from '@tauri-apps/api/core';
import {
  createLocalizedBackendError,
  type BackendErrorLang,
} from './backendErrorModel.ts';

export * from '@tauri-apps/api/core';

let uiLangResolver: (() => BackendErrorLang) | null = null;

export function registerTauriCoreLangResolver(resolver: () => BackendErrorLang): void {
  uiLangResolver = resolver;
}

function resolveUiLang(): BackendErrorLang {
  if (uiLangResolver) {
    try {
      return uiLangResolver();
    } catch {
      // Fallback to document language below.
    }
  }
  try {
    if (
      typeof document !== 'undefined' &&
      String(document.documentElement?.lang || '').toLowerCase().startsWith('zh')
    ) {
      return 'zh';
    }
  } catch {
    // Ignore non-DOM runtimes.
  }
  return 'en';
}

export async function invoke<T>(
  cmd: string,
  args?: InvokeArgs,
  options?: InvokeOptions,
): Promise<T> {
  try {
    return await rawInvoke<T>(cmd, args, options);
  } catch (err) {
    throw createLocalizedBackendError(err, resolveUiLang());
  }
}
