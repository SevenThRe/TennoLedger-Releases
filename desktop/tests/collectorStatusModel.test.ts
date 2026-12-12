import test from 'node:test';
import assert from 'node:assert/strict';
import {collectorScanStatus,collectorWorkerStatus,KNOWN_SCAN_CODES,KNOWN_WORKER_CODES} from '../src/collectorStatusModel.ts';

const REQUIRED_CODES=[
 'helper-fetching',
 'game-not-running',
 'helper-session-unavailable',
 'helper-network-failed',
 'helper-auth-failed',
 'helper-missing',
 'helper-invalid-inventory:core-structure',
 'helper-invalid-inventory:login-changed-during-read',
 'helper-current',
 'access-denied',
 'helper-timeout',
 'helper-start-failed',
 'helper-integrity-error',
 'helper-account-mismatch',
 'helper-failed',
 'helper-cancelled',
 'history-save-failed',
 'stopped',
 'safe-mode-ocr-only',
 'memory-scan-consent-required',
 'waiting-data',
];

test('maps every Rust scanCode to concise bilingual status and actionable hint',()=>{
 for(const code of REQUIRED_CODES){
  const zh=collectorScanStatus(code,false);
  const en=collectorScanStatus(code,true);
  assert.ok(zh.status.length>0,`missing zh status for ${code}`);
  assert.ok(zh.hint.length>0,`missing zh hint for ${code}`);
  assert.ok(en.status.length>0,`missing en status for ${code}`);
  assert.ok(en.hint.length>0,`missing en hint for ${code}`);
  assert.notEqual(zh.status,en.status,`status must be localized for ${code}`);
  assert.notEqual(zh.hint,en.hint,`hint must be localized for ${code}`);
 }
 assert.equal(KNOWN_SCAN_CODES.length,20);
 assert.equal(collectorScanStatus('safe-mode-ocr-only',true,true).status,'Safe mode (OCR only)');
});

test('waiting-data reflects fresh live state when already synced and falls back safely on unknown codes',()=>{
 assert.equal(collectorScanStatus('waiting-data',false,false).status,'等待游戏数据');
 assert.equal(collectorScanStatus('waiting-data',false,true).status,'游戏数据已同步');
 assert.equal(collectorScanStatus('waiting-data',true,false).status,'Waiting for game data');
 assert.equal(collectorScanStatus('waiting-data',true,true).status,'Game data synced');
 assert.equal(collectorScanStatus('unknown-code',true,false).status,'Waiting for game data');
 assert.equal(collectorScanStatus('unknown-code',false,true).status,'游戏数据已同步');
});

const DEGRADED_WORKER_CODES=[
 'worker-missing',
 'worker-start-failed',
 'worker-exited',
 'worker-protocol-error',
 'ocr-error',
];

const HEALTHY_WORKER_CODES=[
 'waiting-live-sync',
 'watching',
 'waiting-game',
 'waiting-log',
 'relic-detected',
 'stopped',
 'starting',
];

test('collectorWorkerStatus maps all degraded and healthy worker states in zh and en',()=>{
 for(const code of DEGRADED_WORKER_CODES){
  const zh=collectorWorkerStatus(code,'ready',true,false);
  const en=collectorWorkerStatus(code,'ready',true,true);
  assert.equal(zh.healthy,false,`expected unhealthy for ${code}`);
  assert.equal(zh.degraded,true,`expected degraded for ${code}`);
  assert.equal(en.healthy,false);
  assert.equal(en.degraded,true);
  assert.ok(zh.label.length>0&&zh.hint.length>0);
  assert.ok(en.label.length>0&&en.hint.length>0);
  assert.notEqual(zh.label,en.label);
  assert.notEqual(zh.hint,en.hint);
 }
 for(const code of HEALTHY_WORKER_CODES){
  const enabled=code!=='stopped';
  const gate=code==='waiting-live-sync'?'waiting-live-sync':'ready';
  const zh=collectorWorkerStatus(code,gate,enabled,false);
  const en=collectorWorkerStatus(code,gate,enabled,true);
  assert.equal(zh.healthy,true,`expected healthy for ${code}`);
  assert.equal(zh.degraded,false,`expected non-degraded for ${code}`);
  assert.equal(en.healthy,true);
  assert.equal(en.degraded,false);
  assert.ok(zh.label.length>0&&zh.hint.length>0);
  assert.ok(en.label.length>0&&en.hint.length>0);
  assert.notEqual(zh.label,en.label);
  assert.notEqual(zh.hint,en.hint);
 }
 assert.ok(KNOWN_WORKER_CODES.length>=12);
});

test('collectorWorkerStatus surfaces waiting-live-sync gate and prioritizes failure codes over gate',()=>{
 const gated=collectorWorkerStatus('watching','waiting-live-sync',true,true);
 assert.equal(gated.healthy,true);
 assert.equal(gated.degraded,false);
 assert.equal(gated.label,'Waiting for live account sync');

 const failedWhileGated=collectorWorkerStatus('worker-exited','waiting-live-sync',true,true);
 assert.equal(failedWhileGated.healthy,false);
 assert.equal(failedWhileGated.degraded,true);

 const disabled=collectorWorkerStatus('watching','ready',false,true);
 assert.equal(disabled.healthy,true);
 assert.equal(disabled.degraded,false);
 assert.equal(disabled.label,'Screen recognition paused');
});
