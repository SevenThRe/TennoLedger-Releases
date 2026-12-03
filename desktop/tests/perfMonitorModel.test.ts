import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendRingBuffer,
  classifyPerfHealth,
  computeFrameStats,
  computePercentile,
  emptyPerfSnapshot,
  formatPerfReportJson,
  upsertCommitStat,
  upsertResourceStat,
} from '../src/perfMonitorModel.ts';

test('appendRingBuffer bounds length and drops oldest entries', () => {
  let buf: number[] = [];
  for (let i = 1; i <= 5; i++) {
    buf = appendRingBuffer(buf, i, 3);
  }
  assert.deepEqual(buf, [3, 4, 5]);
  assert.deepEqual(appendRingBuffer([1, 2], 3, 0), []);
});

test('computePercentile and computeFrameStats summarize frame timings', () => {
  assert.equal(computePercentile([], 0.95), 0);
  const samples = [8, 10, 12, 16, 25, 60].map((frameMs, idx) => ({ ts: idx * 16, frameMs }));
  const stats = computeFrameStats(samples);
  assert.equal(stats.sampleCount, 6);
  assert.equal(stats.over20ms, 2);
  assert.equal(stats.over50ms, 1);
  assert.ok(stats.fps > 40 && stats.fps < 50);
  assert.equal(stats.p95Ms, 25);
  assert.equal(stats.p99Ms, 25);
});

test('classifyPerfHealth distinguishes good, warn, and jank', () => {
  const base = emptyPerfSnapshot(true, 1000);
  assert.equal(classifyPerfHealth(base), 'good');
  assert.equal(
    classifyPerfHealth({
      frames: { ...base.frames, p95Ms: 24 },
      maxLongTaskMs: 0,
      maxInteractionMs: 0,
    }),
    'warn',
  );
  assert.equal(
    classifyPerfHealth({
      frames: { ...base.frames, p95Ms: 12 },
      maxLongTaskMs: 180,
      maxInteractionMs: 0,
    }),
    'jank',
  );
});

test('upsertCommitStat and upsertResourceStat aggregate and sort descending', () => {
  let commits = upsertCommitStat([], 'App', 12.345);
  commits = upsertCommitStat(commits, 'Collection', 45.6);
  commits = upsertCommitStat(commits, 'App', 50);
  assert.equal(commits[0].id, 'App');
  assert.equal(commits[0].commits, 2);
  assert.equal(commits[0].maxMs, 50);
  assert.equal(commits[0].totalMs, 62.35);

  let resources = upsertResourceStat([], '/catalog.json', 120);
  resources = upsertResourceStat(resources, '/vendor-catalog.json', 210);
  resources = upsertResourceStat(resources, '/catalog.json', 80);
  assert.equal(resources[0].url, '/vendor-catalog.json');
  assert.equal(resources.find(r => r.url === '/catalog.json')?.count, 2);
  assert.equal(resources.find(r => r.url === '/catalog.json')?.maxMs, 120);

  const parsed = JSON.parse(formatPerfReportJson(baseSnapshotWith(commits)));
  assert.equal(parsed.reactCommits[0].id, 'App');
});

function baseSnapshotWith(reactCommits: ReturnType<typeof upsertCommitStat>) {
  return { ...emptyPerfSnapshot(true, 123), reactCommits };
}
