import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BACKEND_ERROR_CATALOG,
  createLocalizedBackendError,
  isMarketSessionResetError,
  localizeBackendError,
  localizeBackendErrorIfStructured,
  unwrapMarketTraceError,
} from '../src/backendErrorModel.ts';
import { marketWriteDefinitelyRejected } from '../src/marketActions.ts';
import {
  MarketBulkRunner,
  buildBulkPlan,
  isGroupEndpointUnsupported,
  type BulkContext,
  type BulkOrder,
} from '../src/marketBulkModel.ts';
import {
  isUpdateRollbackError,
  safeUpdateError,
  updateDiagnostic,
  updateErrorSummary,
} from '../src/updateDiagnostics.ts';
import { runUpdate, type PackageUpdate, type UpdateState } from '../src/updateFlow.ts';

const CJK_RE = /[\u4e00-\u9fff]/;

function wrapTrace(detail: string, traceId = 'trace-w2'): string {
  return `ERR::MARKET_LOGIN_WITH_TRACE::${JSON.stringify({ detail, traceId })}`;
}

test('W2-2: marketWriteDefinitelyRejected unwraps MARKET_LOGIN_WITH_TRACE recursively', () => {
  const rejectedCases = [
    wrapTrace('ERR::MARKET_HTTP_INVALID_FIELDS::{"status":422,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_FORBIDDEN::{"status":403,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_NOT_VERIFIED::{"status":403,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":404,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":400,"detail":""}'),
    wrapTrace('ERR::MARKET_BUSINESS_REJECTED::{"detail":"invalid"}'),
    wrapTrace(wrapTrace('ERR::MARKET_HTTP_ORDER_LIMIT::{"status":400,"detail":""}', 'inner'), 'outer'),
    wrapTrace('Market HTTP 422: bad fields'),
    wrapTrace('市场 HTTP 404：not found'),
  ];

  for (const raw of rejectedCases) {
    assert.equal(marketWriteDefinitelyRejected(raw), true, `Raw rejected case failed: ${raw}`);
    assert.equal(
      marketWriteDefinitelyRejected(createLocalizedBackendError(raw, 'en')),
      true,
      `Wrapped EN rejected case failed: ${raw}`,
    );
    assert.equal(
      marketWriteDefinitelyRejected(createLocalizedBackendError(raw, 'zh')),
      true,
      `Wrapped ZH rejected case failed: ${raw}`,
    );
  }

  const uncertainCases = [
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":500,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":503,"detail":""}'),
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":408,"detail":""}'),
    wrapTrace('ERR::MARKET_WRITE_CONNECT_FAILED::{"traceId":"t-1"}'),
    wrapTrace('ERR::MARKET_ACCOUNT_CHANGED'),
    wrapTrace('network timeout'),
  ];

  for (const raw of uncertainCases) {
    assert.equal(marketWriteDefinitelyRejected(raw), false, `Raw uncertain case misclassified: ${raw}`);
    assert.equal(
      marketWriteDefinitelyRejected(createLocalizedBackendError(raw, 'en')),
      false,
      `Wrapped EN uncertain case misclassified: ${raw}`,
    );
  }
});

test('W2-2: isGroupEndpointUnsupported unwraps MARKET_LOGIN_WITH_TRACE for 404/405 fallback', () => {
  for (const status of [404, 405]) {
    const raw = wrapTrace(`ERR::MARKET_HTTP_FAILED::${JSON.stringify({ status, detail: '' })}`);
    assert.equal(isGroupEndpointUnsupported(raw), true);
    assert.equal(isGroupEndpointUnsupported(createLocalizedBackendError(raw, 'en')), true);
    assert.equal(isGroupEndpointUnsupported(createLocalizedBackendError(raw, 'zh')), true);
    assert.equal(isGroupEndpointUnsupported(wrapTrace(raw, 'outer')), true);
  }

  assert.equal(isGroupEndpointUnsupported(wrapTrace('Market HTTP 404: Not Found')), true);
  assert.equal(isGroupEndpointUnsupported(wrapTrace('市场 HTTP 405：Method Not Allowed')), true);

  for (const status of [400, 401, 403, 422, 429, 500]) {
    const raw = wrapTrace(`ERR::MARKET_HTTP_FAILED::${JSON.stringify({ status, detail: '' })}`);
    assert.equal(isGroupEndpointUnsupported(raw), false);
    assert.equal(isGroupEndpointUnsupported(createLocalizedBackendError(raw, 'en')), false);
  }
});

test('W2-2: MarketBulkRunner marks definite wrapped 4xx write rejections as failed instead of uncertain', async () => {
  const ctx: BulkContext = { accountId: 'acc-1', platform: 'pc' };
  const rows: BulkOrder[] = [
    { id: 'ord-1', itemId: 'item-1', type: 'sell', platinum: 30, quantity: 2, visible: true, rank: 0 },
    { id: 'ord-2', itemId: 'item-2', type: 'sell', platinum: 40, quantity: 1, visible: true, rank: 0 },
  ];
  const plan = buildBulkPlan('delete', rows, rows, ctx, {
    id: 'bulk-w2',
    createdAt: '2026-12-04T00:00:00Z',
    label: o => o.id,
  });

  const rejectedErr = createLocalizedBackendError(
    wrapTrace('ERR::MARKET_HTTP_INVALID_FIELDS::{"status":422,"detail":""}'),
    'en',
  );
  const rejectedRes = await new MarketBulkRunner().run(plan, {
    context: () => ctx,
    wait: async () => {},
    read: async () => rows,
    write: async () => {
      throw rejectedErr;
    },
    publish: () => {},
  });
  assert.deepEqual(
    rejectedRes.map(r => r.status),
    ['failed', 'cancelled'],
  );

  const serverErr = createLocalizedBackendError(
    wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":502,"detail":""}'),
    'en',
  );
  const uncertainRes = await new MarketBulkRunner().run(plan, {
    context: () => ctx,
    wait: async () => {},
    read: async () => rows,
    write: async () => {
      throw serverErr;
    },
    publish: () => {},
  });
  assert.deepEqual(
    uncertainRes.map(r => r.status),
    ['uncertain', 'cancelled'],
  );
});

test('W2-6: isMarketSessionResetError checks inner 401 after unwrapping MARKET_LOGIN_WITH_TRACE and registers new Rust codes', () => {
  const wrapped401 = wrapTrace('ERR::MARKET_HTTP_FAILED::{"status":401,"detail":""}');
  assert.equal(unwrapMarketTraceError(wrapped401).parsed?.code, 'MARKET_HTTP_FAILED');
  assert.equal(isMarketSessionResetError(wrapped401), true);
  assert.equal(isMarketSessionResetError(createLocalizedBackendError(wrapped401, 'en')), true);
  assert.equal(isMarketSessionResetError(createLocalizedBackendError(wrapped401, 'zh')), true);
  assert.equal(isMarketSessionResetError(wrapTrace(wrapped401, 'outer')), true);

  const wrappedWaf401 = wrapTrace('ERR::MARKET_HTTP_WAF_BLOCKED::{"status":401}');
  assert.equal(isMarketSessionResetError(wrappedWaf401), false);
  assert.equal(isMarketSessionResetError(createLocalizedBackendError(wrappedWaf401, 'en')), false);

  const wrapped429 = wrapTrace('ERR::MARKET_HTTP_RATE_LIMITED::{"status":429,"detail":""}');
  assert.equal(isMarketSessionResetError(wrapped429), false);

  const newCodes = [
    'MARKET_SESSION_EXPIRED',
    'MARKET_SAVED_SESSION_EXPIRED',
    'MARKET_SESSION_RESTORE_FAILED',
    'MARKET_SESSION_ACCOUNT_CHANGED',
    'INC_UPDATE_CHUNK_DOWNLOAD_FAILED',
    'ARB_GAME_EXITED',
  ] as const;

  for (const code of newCodes) {
    assert.ok(code in BACKEND_ERROR_CATALOG, `Missing catalog entry for ${code}`);
    const enText = localizeBackendError(`ERR::${code}::{"detail":"timeout"}`, 'en');
    const zhText = localizeBackendError(`ERR::${code}::{"detail":"timeout"}`, 'zh');
    assert.equal(CJK_RE.test(enText), false, `EN leaked CJK for ${code}: ${enText}`);
    assert.equal(enText.includes('ERR::'), false);
    assert.equal(zhText.includes('ERR::'), false);
  }

  for (const resetCode of [
    'ERR::MARKET_SESSION_EXPIRED',
    'ERR::MARKET_SAVED_SESSION_EXPIRED',
    'ERR::MARKET_SESSION_ACCOUNT_CHANGED',
  ]) {
    assert.equal(isMarketSessionResetError(resetCode), true);
    assert.equal(isMarketSessionResetError(wrapTrace(resetCode)), true);
  }
  assert.equal(
    isMarketSessionResetError('ERR::MARKET_SESSION_RESTORE_FAILED::{"detail":"network"}'),
    false,
  );
});

test('W2-5: Market.tsx and RivenMarket.tsx gate sessionChanged() behind isMarketSessionResetError', () => {
  const marketSrc = fs.readFileSync(new URL('../src/Market.tsx', import.meta.url), 'utf8');
  const rivenSrc = fs.readFileSync(new URL('../src/RivenMarket.tsx', import.meta.url), 'utf8');

  assert.match(marketSrc, /catch\(e\)\{if\(isMarketSessionResetError\(e\)\)sessionChanged\(\);throw e;\}/);
  assert.doesNotMatch(marketSrc, /catch\(e\)\{sessionChanged\(\);throw e;\}/);

  assert.match(rivenSrc, /catch\(e\)\{if\(isCurrent\(\)&&isMarketSessionResetError\(e\)\)sessionChanged\(\);throw e;\}/);
  assert.doesNotMatch(rivenSrc, /catch\(e\)\{if\(isCurrent\(\)\)sessionChanged\(\);throw e;\}/);
});

test('W2-8: updateDiagnostic and updateErrorSummary surface structured backend errors and localize separators', async () => {
  const rawRollback = 'ERR::INC_UPDATE_ROLLED_BACK';
  const diag = updateDiagnostic(rawRollback, 'install');
  assert.equal(diag.kind, 'rollback');
  assert.equal(diag.code, 'INC_UPDATE_ROLLED_BACK');
  assert.equal(diag.stage, 'install');
  assert.equal(isUpdateRollbackError(rawRollback), true);
  assert.equal(isUpdateRollbackError(createLocalizedBackendError(rawRollback, 'en')), true);

  const serialized = safeUpdateError(rawRollback, 'install');
  assert.equal(isUpdateRollbackError(serialized), true);
  assert.deepEqual(updateDiagnostic(serialized), diag);

  const summaryEn = updateErrorSummary(serialized, true);
  const summaryZh = updateErrorSummary(serialized, false);
  assert.ok(summaryEn.startsWith('Installing update: '), `Expected EN colon separator: ${summaryEn}`);
  assert.equal(summaryEn.includes('：'), false, `EN summary must not contain Chinese colon: ${summaryEn}`);
  assert.equal(CJK_RE.test(summaryEn), false, `EN summary must not contain CJK: ${summaryEn}`);
  assert.ok(summaryEn.includes('rolled back to the prior version'));
  assert.ok(summaryZh.startsWith('安装更新：'), `Expected ZH full-width colon: ${summaryZh}`);
  assert.ok(summaryZh.includes('已恢复旧版'));

  // Untrusted detail params attached to a structured code must never leak into safe diagnostics
  const tainted = 'ERR::INC_UPDATE_ROLLED_BACK::{"detail":"https://user:pass@evil.invalid?token=secret"}';
  const safeTainted = safeUpdateError(tainted, 'install');
  assert.equal(safeTainted.includes('evil.invalid'), false);
  assert.equal(safeTainted.includes('secret'), false);
  assert.equal(JSON.parse(safeTainted).code, 'INC_UPDATE_ROLLED_BACK');

  // runUpdate preserves structured backend codes across download failure and recovery failure
  const states: UpdateState[] = [];
  const update: PackageUpdate = {
    version: '0.2.1',
    download: async () => {
      throw createLocalizedBackendError('ERR::INC_UPDATE_CHUNK_DOWNLOAD_FAILED', 'en');
    },
    install: async () => {},
    close: async () => {},
  };
  await runUpdate(
    {
      check: async () => update,
      prepare: async () => {},
      resume: async () => {},
    },
    s => states.push(s),
  );
  const lastErr = states.at(-1);
  assert.equal(lastErr?.phase, 'error');
  assert.equal(updateDiagnostic(lastErr?.error).code, 'INC_UPDATE_CHUNK_DOWNLOAD_FAILED');
  const dlSummaryEn = updateErrorSummary(lastErr?.error, true);
  assert.equal(dlSummaryEn, 'Downloading update: Update chunk download failed');
  assert.equal(CJK_RE.test(dlSummaryEn), false);
});

test('W2-9: MarketBulk.tsx and TradeInbox.tsx localize error strings and ARB_GAME_EXITED localizes cleanly', () => {
  const bulkSrc = fs.readFileSync(new URL('../src/MarketBulk.tsx', import.meta.url), 'utf8');
  const inboxSrc = fs.readFileSync(new URL('../src/TradeInbox.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(bulkSrc, /'库存或账号已变化，请重新预览':null/);
  assert.doesNotMatch(bulkSrc, /setError\('任务已停止；刷新订单失败：'/);
  assert.doesNotMatch(bulkSrc, /throw Error\('没有可显示的本账号任务结果'\)/);

  assert.doesNotMatch(inboxSrc, /setError\('待确认记录保存失败'\)/);
  assert.doesNotMatch(inboxSrc, /setError\('此笔已由游戏日志确认并入账，请核对现有交易记录。'\)/);
  assert.doesNotMatch(inboxSrc, /setError\('忽略状态保存失败'\)/);

  assert.equal(localizeBackendErrorIfStructured('ERR::ARB_GAME_EXITED', 'en'), 'Game exited');
  assert.equal(localizeBackendErrorIfStructured('ERR::ARB_GAME_EXITED', 'zh'), '游戏已退出');
});
