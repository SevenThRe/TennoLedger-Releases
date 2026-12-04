import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BACKEND_ERROR_CATALOG,
  BACKEND_ERROR_PREFIX,
  createLocalizedBackendError,
  hasBackendErrorCode,
  isMarketSessionResetError,
  localizeBackendError,
  localizeBackendErrorIfStructured,
  parseBackendError,
} from '../src/backendErrorModel.ts';
import { classifyAssistantError, isAbortError } from '../src/assistant/errorModel.ts';
import { presenceErrorText } from '../src/marketPresenceModel.ts';
import { isOrderSessionAbortError } from '../src/marketOrderQueueModel.ts';

const CJK_RE = /[\u4e00-\u9fff]/;

function walkRustFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'target') continue;
      out.push(...walkRustFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.rs')) {
      out.push(full);
    }
  }
  return out;
}

test('parseBackendError parses bare codes, JSON params, wrapped Error strings, and nested objects', () => {
  const bare = parseBackendError('ERR::AI_REQUEST_ABORTED');
  assert.deepEqual(bare, {
    code: 'AI_REQUEST_ABORTED',
    params: {},
    raw: 'ERR::AI_REQUEST_ABORTED',
  });

  const withJson = parseBackendError(
    'ERR::AI_OFFICIAL_HOST_MISMATCH::{"profile":"openai","allowed":"openai.com","host":"evil.example"}',
  );
  assert.equal(withJson?.code, 'AI_OFFICIAL_HOST_MISMATCH');
  assert.deepEqual(withJson?.params, {
    profile: 'openai',
    allowed: 'openai.com',
    host: 'evil.example',
  });

  const wrappedError = parseBackendError(
    new Error('Error: ERR::AI_CLIENT_INIT_FAILED::{"detail":"tls handshake failed"} (invoke failed)'),
  );
  assert.equal(wrappedError?.code, 'AI_CLIENT_INIT_FAILED');
  assert.deepEqual(wrappedError?.params, { detail: 'tls handshake failed' });

  const nestedObj = parseBackendError({ cause: { message: 'ERR::UPDATER_DISABLED_IN_PRE' } });
  assert.equal(nestedObj?.code, 'UPDATER_DISABLED_IN_PRE');

  assert.equal(parseBackendError('Plain network error'), null);
  assert.equal(parseBackendError(null), null);
});

test('hasBackendErrorCode matches exact codes across strings and Error objects', () => {
  assert.equal(hasBackendErrorCode('ERR::AI_REQUEST_ABORTED', 'AI_REQUEST_ABORTED'), true);
  assert.equal(hasBackendErrorCode(new Error('ERR::DB_BUSY'), 'DB_BUSY'), true);
  assert.equal(hasBackendErrorCode('ERR::DB_BUSY', 'AI_REQUEST_ABORTED'), false);
  assert.equal(hasBackendErrorCode('ordinary error', 'AI_REQUEST_ABORTED'), false);
});

test('localizeBackendError interpolates params, translates nested codes, and handles unknown codes without CJK leakage in EN', () => {
  assert.equal(localizeBackendError('ERR::AI_REQUEST_ABORTED', 'en'), 'AI request cancelled');
  assert.equal(localizeBackendError('ERR::AI_REQUEST_ABORTED', 'zh'), 'AI 请求已取消');

  const mismatch =
    'ERR::AI_OFFICIAL_HOST_MISMATCH::{"profile":"openai","allowed":"openai.com","host":"relay.evil.test"}';
  const mismatchEn = localizeBackendError(mismatch, 'en');
  const mismatchZh = localizeBackendError(mismatch, 'zh');
  assert.ok(mismatchEn.includes('openai'));
  assert.ok(mismatchEn.includes('openai.com'));
  assert.ok(mismatchEn.includes('relay.evil.test'));
  assert.equal(CJK_RE.test(mismatchEn), false, `EN output must not leak CJK: ${mismatchEn}`);
  assert.ok(mismatchZh.includes('relay.evil.test'));

  // Nested ERR:: code inside detail recursively localizes
  const nested =
    'ERR::MARKET_LOGIN_WITH_TRACE::{"detail":"ERR::MARKET_HTTP_SESSION_EXPIRED::{\\"status\\":401,\\"detail\\":\\"\\"}","traceId":"t-99"}';
  const nestedEn = localizeBackendError(nested, 'en');
  const nestedZh = localizeBackendError(nested, 'zh');
  assert.ok(nestedEn.includes('401') && nestedEn.includes('t-99'));
  assert.equal(nestedEn.includes(BACKEND_ERROR_PREFIX), false);
  assert.equal(CJK_RE.test(nestedEn), false, `Nested EN must not leak CJK: ${nestedEn}`);
  assert.ok(nestedZh.includes('t-99') && !nestedZh.includes(BACKEND_ERROR_PREFIX));

  // Known field label translation
  const fieldErr = 'ERR::ASSISTANT_SESSION_FIELD_TOO_LARGE::{"field":"reasoning"}';
  assert.ok(localizeBackendError(fieldErr, 'en').includes('reasoning trace'));
  assert.ok(localizeBackendError(fieldErr, 'zh').includes('思考过程'));

  // Code used both with and without detail (pre-isolation toast codes)
  assert.equal(
    localizeBackendError('ERR::TOAST_SEND_FAILED', 'en'),
    'Failed to send system notification',
  );
  assert.equal(
    localizeBackendError('ERR::TOAST_SEND_FAILED::{"detail":"pipe closed"}', 'en'),
    'Failed to send system notification: pipe closed',
  );
  assert.equal(
    localizeBackendError('ERR::TOAST_SEND_FAILED::{"detail":"pipe closed"}', 'zh'),
    '系统通知发送失败：pipe closed',
  );

  // Unknown future code fallback
  assert.equal(
    localizeBackendError('ERR::FUTURE_UNREGISTERED_CODE', 'en'),
    'Backend error (FUTURE_UNREGISTERED_CODE)',
  );
  assert.equal(
    localizeBackendError('ERR::FUTURE_UNREGISTERED_CODE', 'zh'),
    '后端错误（FUTURE_UNREGISTERED_CODE）',
  );
  assert.equal(
    localizeBackendError('ERR::FUTURE_UNREGISTERED_CODE::{"detail":"disk full"}', 'en'),
    'Backend error (FUTURE_UNREGISTERED_CODE): disk full',
  );

  // Unstructured error helper returns null for localizeBackendErrorIfStructured
  assert.equal(localizeBackendErrorIfStructured('raw text', 'en'), null);
  assert.equal(localizeBackendError('raw text', 'en'), 'raw text');
});

test('BACKEND_ERROR_CATALOG: every registered code has non-empty ZH and EN templates and EN has zero CJK characters', () => {
  const codes = Object.keys(BACKEND_ERROR_CATALOG);
  assert.ok(codes.length >= 200, `Expected comprehensive error catalog, got ${codes.length}`);

  const preIsolationExpected = [
    'APP_DATA_DIR_UNAVAILABLE',
    'AUTOSTART_UPDATE_FAILED',
    'UPDATER_DISABLED_IN_PRE',
    'SINGLE_INSTANCE_LOCK_FAILED',
    'TOAST_INIT_FAILED',
    'TOAST_SEND_FAILED',
    'DB_BUSY',
  ];
  for (const code of preIsolationExpected) {
    assert.ok(code in BACKEND_ERROR_CATALOG, `Missing required pre-isolation code: ${code}`);
  }

  for (const [code, entry] of Object.entries(BACKEND_ERROR_CATALOG)) {
    assert.ok(entry.zh.trim().length > 0, `Empty zh template for ${code}`);
    assert.ok(entry.en.trim().length > 0, `Empty en template for ${code}`);
    assert.equal(
      CJK_RE.test(entry.en),
      false,
      `CJK character leaked in EN template for ${code}: "${entry.en}"`,
    );
  }
});

function maskRustStringsForBraces(line: string): string {
  return line
    .replace(/\/\/.*$/, '')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\u\{[0-9a-fA-F]+\}|\\x[0-9a-fA-F]{2}|\\.|[^'\\])'/g, "''");
}

function stripRustCfgTestBlocks(text: string): string {
  // Strip raw string literals (e.g. r#"..."#) while preserving line count.
  const withoutRaw = text.replace(/b?r(#*)"[\s\S]*?"\1/g, m => m.replace(/[^\n]/g, ' '));
  const lines = withoutRaw.split(/\r?\n/);
  const out: string[] = [];
  let inTest = false;
  let pending = false;
  let testDepth = 0;
  let depth = 0;
  for (const line of lines) {
    const code = maskRustStringsForBraces(line);
    const ob = (code.match(/\{/g) ?? []).length;
    const cb = (code.match(/\}/g) ?? []).length;
    const cfgMatches = [...code.matchAll(/#\[cfg\(([^\]]*)\)\]/g)];
    if (
      cfgMatches.some(m => {
        let expr = m[1];
        while (/\bnot\s*\([^()]*\)/.test(expr)) {
          expr = expr.replace(/\bnot\s*\([^()]*\)/g, '');
        }
        return /\btest\b/.test(expr);
      })
    ) {
      pending = true;
    }
    let lineIsTest = inTest;
    if (pending) {
      if (ob > 0) {
        inTest = true;
        testDepth = depth;
        pending = false;
        lineIsTest = true;
      } else if (code.includes(';')) {
        pending = false;
      }
    }
    depth += ob - cb;
    if (inTest && depth <= testDepth && (ob > 0 || cb > 0)) {
      inTest = false;
    }
    if (!lineIsTest) out.push(line);
  }
  return out.join('\n');
}

test('Rust-to-TS contract sync: every production crate::i18n_error code in desktop/src-tauri/src/**/*.rs is registered in BACKEND_ERROR_CATALOG', () => {
  const rustRoot = path.resolve(import.meta.dirname, '..', 'src-tauri', 'src');
  const files = walkRustFiles(rustRoot);
  assert.ok(files.length > 20, 'Expected Rust source files under desktop/src-tauri/src');

  const callRe = /i18n_error::(?:code|with_detail|with_params)\(\s*"([A-Z0-9_]+)"/g;
  const missing: string[] = [];

  for (const file of files) {
    if (path.basename(file) === 'i18n_error.rs') continue;
    const text = stripRustCfgTestBlocks(fs.readFileSync(file, 'utf-8'));
    let match: RegExpExecArray | null;
    while ((match = callRe.exec(text)) !== null) {
      const code = match[1];
      if (!(code in BACKEND_ERROR_CATALOG)) {
        missing.push(`${path.basename(file)}: ${code}`);
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Unregistered Rust error codes found (missing EN/ZH catalog entries): ${missing.join(', ')}`,
  );
});

test('assistant/errorModel.ts handles ERR::AI_* codes structurally with zero CJK leakage in titleEn/detailEn', () => {
  // 1. Abort code
  assert.equal(isAbortError('ERR::AI_REQUEST_ABORTED'), true);
  assert.equal(isAbortError(new Error('ERR::AI_REQUEST_ABORTED')), true);
  const aborted = classifyAssistantError('ERR::AI_REQUEST_ABORTED');
  assert.equal(aborted.category, 'aborted');
  assert.equal(aborted.titleEn, 'Generation stopped');
  assert.equal(aborted.titleZh, '已停止生成');
  assert.equal(CJK_RE.test(aborted.titleEn), false);
  assert.equal(CJK_RE.test(aborted.detailEn), false);

  // 2. Official host mismatch
  const mismatch = classifyAssistantError(
    'ERR::AI_OFFICIAL_HOST_MISMATCH::{"profile":"openai","allowed":"openai.com","host":"proxy.evil.test"}',
  );
  assert.equal(mismatch.category, 'auth_invalid');
  assert.equal(mismatch.action, 'open_settings');
  assert.equal(CJK_RE.test(mismatch.titleEn), false);
  assert.equal(CJK_RE.test(mismatch.detailEn), false);

  // 3. Missing/corrupted key codes
  for (const keyCode of ['ERR::AI_KEY_NOT_SAVED', 'ERR::AI_KEY_VAULT_CORRUPTED', 'ERR::AI_KEY_DPAPI_FAILED']) {
    const classified = classifyAssistantError(keyCode);
    assert.equal(classified.category, 'auth_invalid', `Expected auth_invalid for ${keyCode}`);
    assert.equal(classified.action, 'open_settings');
    assert.equal(CJK_RE.test(classified.titleEn), false);
    assert.equal(CJK_RE.test(classified.detailEn), false);
    assert.equal(classified.detailEn.includes(BACKEND_ERROR_PREFIX), false);
  }

  // 4. Stream timeout
  const timedOut = classifyAssistantError('ERR::AI_STREAM_TIMEOUT');
  assert.equal(timedOut.category, 'timeout');
  assert.equal(CJK_RE.test(timedOut.titleEn), false);
  assert.equal(CJK_RE.test(timedOut.detailEn), false);

  // 5. Unknown fallback localizes ERR::<code> cleanly and still redacts secrets
  const secret = 'sk-secret-value-1234567890';
  const fallback = classifyAssistantError(
    `ERR::AI_CLIENT_INIT_FAILED::{"detail":"tls error with ${secret}"}`,
    { redactTokens: [secret] },
  );
  assert.equal(fallback.category, 'unknown');
  assert.equal(fallback.detailEn, 'Failed to initialize AI HTTP client: tls error with [REDACTED]');
  assert.equal(fallback.detailZh, '无法初始化异步 AI HTTP 客户端：tls error with [REDACTED]');
  assert.equal(CJK_RE.test(fallback.titleEn), false);
  assert.equal(CJK_RE.test(fallback.detailEn), false);
  assert.equal(fallback.detailEn.includes(secret), false);
  assert.equal(fallback.detailZh.includes(secret), false);
});

test('createLocalizedBackendError preserves machine metadata across localized Error wrapping and assistant classification', () => {
  const wrappedAbortEn = createLocalizedBackendError('ERR::AI_REQUEST_ABORTED', 'en');
  assert.equal(wrappedAbortEn.message, 'AI request cancelled');
  assert.equal(wrappedAbortEn.backendErrorCode, 'AI_REQUEST_ABORTED');
  assert.equal(hasBackendErrorCode(wrappedAbortEn, 'AI_REQUEST_ABORTED'), true);
  assert.equal(isAbortError(wrappedAbortEn), true);
  assert.equal(classifyAssistantError(wrappedAbortEn).category, 'aborted');

  // Even when wrapped in ZH mode, classifyAssistantError must still emit ZERO-CJK EN detailEn!
  const wrappedClientZh = createLocalizedBackendError(
    'ERR::AI_CLIENT_INIT_FAILED::{"detail":"tls failure"}',
    'zh',
  );
  assert.equal(wrappedClientZh.message, '无法初始化异步 AI HTTP 客户端：tls failure');
  assert.equal(wrappedClientZh.backendErrorCode, 'AI_CLIENT_INIT_FAILED');
  assert.deepEqual(wrappedClientZh.backendErrorParams, { detail: 'tls failure' });
  const classified = classifyAssistantError(wrappedClientZh);
  assert.equal(classified.detailEn, 'Failed to initialize AI HTTP client: tls failure');
  assert.equal(classified.detailZh, '无法初始化异步 AI HTTP 客户端：tls failure');
  assert.equal(CJK_RE.test(classified.detailEn), false);

  // Wrapped host mismatch still routes to auth_invalid / open_settings
  const wrappedMismatch = createLocalizedBackendError(
    'ERR::AI_OFFICIAL_HOST_MISMATCH::{"profile":"openai","allowed":"openai.com","host":"evil.example"}',
    'en',
  );
  assert.equal(classifyAssistantError(wrappedMismatch).category, 'auth_invalid');
  assert.equal(classifyAssistantError(wrappedMismatch).action, 'open_settings');
});

test('isMarketSessionResetError and isOrderSessionAbortError detect structured market codes and wrapped errors', () => {
  for (const code of [
    'ERR::MARKET_LOGIN_REQUIRED',
    'ERR::MARKET_SESSION_CHANGED_PREVIEW',
    'ERR::MARKET_PLATFORM_MISMATCH',
    'ERR::MARKET_HTTP_SESSION_EXPIRED::{"status":401,"detail":""}',
    'ERR::MARKET_SESSION_EXPIRED_TRACE::{"traceId":"t-1"}',
    'ERR::MARKET_ACCOUNT_CHANGED',
    'ERR::MARKET_LOGIN_WITH_TRACE::{"detail":"ERR::MARKET_HTTP_SESSION_EXPIRED::{\\"status\\":401,\\"detail\\":\\"\\"}","traceId":"t-2"}',
  ]) {
    assert.equal(isMarketSessionResetError(code), true, `Expected reset for raw ${code}`);
    assert.equal(isOrderSessionAbortError(code), true, `Expected order abort for raw ${code}`);
    const wrappedEn = createLocalizedBackendError(code, 'en');
    assert.equal(isMarketSessionResetError(wrappedEn), true, `Expected reset for wrapped EN ${code}`);
    assert.equal(isOrderSessionAbortError(wrappedEn), true, `Expected order abort for wrapped EN ${code}`);
  }

  // HTML 401 WAF challenge must NOT trigger session wipe
  const waf = 'ERR::MARKET_HTTP_WAF_BLOCKED::{"status":401}';
  assert.equal(isMarketSessionResetError(waf), false);
  assert.equal(isMarketSessionResetError(createLocalizedBackendError(waf, 'en')), false);
  assert.equal(isMarketSessionResetError('ERR::MARKET_RESPONSE_TOO_LARGE'), false);
});

test('presenceErrorText localizes all structured ERR::PRESENCE_* codes cleanly in EN and ZH', () => {
  for (const code of [
    'ERR::PRESENCE_AUTH_FAILED',
    'ERR::PRESENCE_STATUS_REJECTED',
    'ERR::PRESENCE_SEND_UNKNOWN',
    'ERR::PRESENCE_AUTO_SEND_UNKNOWN',
    'ERR::PRESENCE_ACK_TIMEOUT',
    'ERR::PRESENCE_DISCONNECTED',
    'ERR::PRESENCE_DNS_FAILED',
    'ERR::PRESENCE_HANDSHAKE_CF_CHALLENGE',
    'ERR::PRESENCE_HANDSHAKE_HTTP_REJECTED::{"status":502}',
  ]) {
    const en = presenceErrorText(code, true);
    const zh = presenceErrorText(code, false);
    assert.equal(en.includes(BACKEND_ERROR_PREFIX), false, `Raw prefix leaked in EN: ${en}`);
    assert.equal(zh.includes(BACKEND_ERROR_PREFIX), false, `Raw prefix leaked in ZH: ${zh}`);
    assert.equal(CJK_RE.test(en), false, `CJK leaked in EN presenceErrorText: ${en}`);
    assert.ok(zh.length > 0 && en.length > 0);
  }
  assert.ok('LEDGER_ENTRY_NOT_FOUND' in BACKEND_ERROR_CATALOG);
});

test('createLocalizedBackendError String(e) returns bare localized message without English Error: prefix', () => {
  const zhErr = createLocalizedBackendError('ERR::ACCOUNT_SWITCHED', 'zh');
  assert.equal(String(zhErr), '账户已切换，请在当前账户重新操作');
  assert.equal(String(zhErr).startsWith('Error:'), false);

  const enErr = createLocalizedBackendError('ERR::ACCOUNT_SWITCHED', 'en');
  assert.equal(String(enErr), 'Active account changed; please retry under the current account');
  assert.equal(String(enErr).startsWith('Error:'), false);
  assert.equal(hasBackendErrorCode(zhErr, 'ACCOUNT_SWITCHED'), true);
});

test('all ordis_tool_store.rs ORDIS_* error codes (including dynamic validate_identifier codes) localize cleanly in EN/ZH', () => {
  const ordisToolCodes = [
    'ORDIS_CUSTOM_TOOL_LIMIT_REACHED',
    'ORDIS_STANDING_WATCHER_LIMIT_REACHED',
    'ORDIS_TOOL_CODE_EMPTY',
    'ORDIS_TOOL_DB_DIR_FAILED',
    'ORDIS_TOOL_DB_INIT_FAILED',
    'ORDIS_TOOL_DB_LOCK_FAILED',
    'ORDIS_TOOL_DB_OPEN_FAILED',
    'ORDIS_TOOL_DB_READ_FAILED',
    'ORDIS_TOOL_DB_TX_FAILED',
    'ORDIS_TOOL_DB_WRITE_FAILED',
    'ORDIS_TOOL_ID_INVALID',
    'ORDIS_TOOL_IDENTIFIER_INVALID',
    'ORDIS_TOOL_NAME_INVALID',
    'ORDIS_TOOL_PAYLOAD_TOO_LARGE',
    'ORDIS_TOOL_SCOPE_INVALID',
    'ORDIS_TOOL_SCOPE_MISMATCH',
    'ORDIS_TOOL_SDK_VERSION_INVALID',
    'ORDIS_TOOL_TASK_FAILED',
    'ORDIS_TOOL_VERIFY_STATUS_INVALID',
    'ORDIS_WATCHER_CODE_EMPTY',
    'ORDIS_WATCHER_IDENTIFIER_INVALID',
    'ORDIS_WATCHER_NAME_INVALID',
  ];
  for (const code of ordisToolCodes) {
    assert.ok(code in BACKEND_ERROR_CATALOG, `Missing catalog entry for ${code}`);
    const en = localizeBackendError(`ERR::${code}`, 'en');
    const zh = localizeBackendError(`ERR::${code}`, 'zh');
    assert.equal(en.includes(BACKEND_ERROR_PREFIX), false);
    assert.equal(zh.includes(BACKEND_ERROR_PREFIX), false);
    assert.equal(CJK_RE.test(en), false, `EN template leaked CJK for ${code}: ${en}`);
    assert.ok(zh.length > 0 && en.length > 0);
  }

  const payloadErr =
    'ERR::ORDIS_TOOL_PAYLOAD_TOO_LARGE::{"field":"sandboxCode","maxBytes":131072}';
  assert.equal(
    localizeBackendError(payloadErr, 'en'),
    'Custom tool field (sandbox code) exceeds maximum size (131072 bytes)',
  );
  assert.equal(
    localizeBackendError(payloadErr, 'zh'),
    '自定义工具字段（沙箱代码）超过最大长度限制（131072 字节）',
  );

  assert.equal(
    localizeBackendError('ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED', 'en'),
    'Failed to download local offline voice pack',
  );
  assert.equal(
    localizeBackendError('ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED::{"detail":"HTTP 404"}', 'en'),
    'Failed to download local offline voice pack: HTTP 404',
  );
});
