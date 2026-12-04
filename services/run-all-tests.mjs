#!/usr/bin/env node
/**
 * Unified Node 24 test runner for all TennoLedger JS backend & edge services.
 * Discovers every `services/<name>/test.mjs`, runs `node --test` sequentially,
 * and prints a clean pass/fail summary table.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const servicesRoot = dirname(fileURLToPath(import.meta.url));
const entries = readdirSync(servicesRoot, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => d.name)
  .filter(name => existsSync(join(servicesRoot, name, 'test.mjs')))
  .sort();

if (entries.length === 0) {
  console.error('[run-all-tests] No services/*/test.mjs found.');
  process.exit(1);
}

console.log(`[run-all-tests] Running ${entries.length} service test suites with Node ${process.version}\n`);

const results = [];
let failed = 0;

for (const name of entries) {
  const testFile = join(servicesRoot, name, 'test.mjs');
  const startedAt = Date.now();
  console.log(`=== [${name}] node --test services/${name}/test.mjs ===`);
  const run = spawnSync(process.execPath, ['--test', testFile], {
    stdio: 'inherit',
    env: process.env,
  });
  const durationMs = Date.now() - startedAt;
  const passed = run.status === 0;
  if (!passed) failed += 1;
  results.push({ name, passed, status: run.status ?? 1, durationMs });
  console.log('');
}

console.log('================ Service Test Summary ================');
for (const r of results) {
  const badge = r.passed ? 'PASS' : 'FAIL';
  console.log(`  [${badge}] ${r.name.padEnd(20)} ${String(r.durationMs).padStart(6)} ms`);
}
console.log('======================================================');
console.log(
  `Total: ${results.length} services | Passed: ${results.length - failed} | Failed: ${failed}`,
);

process.exit(failed === 0 ? 0 : 1);
