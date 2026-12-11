import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localizeBackendError } from '../src/backendErrorModel.ts';

const DESKTOP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel: string) => readFileSync(path.join(DESKTOP_DIR, 'src', rel), 'utf8');

test('MarketPreferences localizes save errors, reverts mode on failure, uses formatErr on logout, and shows pin reset when PQC/TLS pinned', () => {
  const src = readSrc('MarketPreferences.tsx');

  // Preference save error uses active i18n language rather than unconditional hardcoded Chinese
  assert.match(src, /function useMarketPreferences\(\)[\s\S]*useTranslation\(\)/);
  assert.match(src, /i18n\?\.language\?\.startsWith\('en'\)\?'Failed to save market preferences':'市场偏好保存失败'/);

  // handleModeSelect restores previous mode if official configure invoke fails
  assert.match(src, /const prevMode=feedMode;[\s\S]*catch\(e\)\{\s*setFeedMode\(prevMode\);/);

  // Clear / Reset pin button renders even when only pqcEnabled or hasPinnedTlsCa is active
  assert.match(src, /\(feedStatus\?\.hasAuthKey\|\|feedStatus\?\.pqcEnabled\|\|feedStatus\?\.hasPinnedTlsCa\)/);
  assert.match(src, /clearUrl=\(draft&&!draft\.startsWith\('tlpair1_'\)\?draft:\(feedStatus\?\.customUrl\|\|''\)\.trim\(\)\)\|\|null/);

  // Logout formats structured backend errors instead of raw String(e)
  assert.doesNotMatch(src, /setActionError\(String\(e\)\)/);
  assert.match(src, /catch\(e\)\{setActionError\(formatErr\(e\)\);\}/);
});

test('localizeBackendError formats reused structured market/price-feed codes cleanly', () => {
  const enPlatform = localizeBackendError('ERR::MARKET_PLATFORM_UNSUPPORTED', 'en');
  const zhPlatform = localizeBackendError('ERR::MARKET_PLATFORM_UNSUPPORTED', 'zh');
  assert.match(enPlatform, /Unsupported market platform/i);
  assert.match(zhPlatform, /不支持/);

  const enTooLarge = localizeBackendError('ERR::MARKET_RESPONSE_TOO_LARGE', 'en');
  assert.match(enTooLarge, /exceeds size limit/i);

  const zhRateLimit = localizeBackendError(
    'ERR::MARKET_HTTP_RATE_LIMITED::{"status":429,"detail":" (retry after 12s)"}',
    'zh',
  );
  assert.match(zhRateLimit, /429/);
  assert.match(zhRateLimit, /retry after 12s/);
});
