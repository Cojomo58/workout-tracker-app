import {
  isChunkLoadError,
  nextSyncToken,
  pruneOldDrafts,
  DRAFT_RETENTION_MS,
} from '../../src/storage.js';
import { validateBackup } from '../../src/backupImport.js';
import { checkPRsForExercise, computePRsForExercise } from '../../src/prEngine.js';
import { paceUnitLabel } from '../../src/workoutPure.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const results = [];

function run(name, fn) {
  try {
    const detail = fn();
    results.push({ name, pass: true, detail });
    console.log(`PASS ${name}${detail ? `: ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, pass: false, detail: e.message });
    console.error(`FAIL ${name}: ${e.message}`);
  }
}

run('isChunkLoadError identifies offline/dynamic import failures and ignores normal errors', () => {
  assert(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.com/assets/ProgressView.js')), 'vite dynamic import error');
  assert(isChunkLoadError(new Error('Importing a module script failed.')), 'safari module error');
  assert(isChunkLoadError(Object.assign(new Error('boom'), { name: 'ChunkLoadError' })), 'ChunkLoadError name');
  assert(isChunkLoadError(new Error('Unable to preload CSS for /assets/foo.css')), 'css preload error');
  assert(!isChunkLoadError(new TypeError('Cannot read properties of undefined')), 'unrelated TypeError rejected');
  return '4 chunk errors matched, unrelated rejected';
});

run('nextSyncToken generates distinct monotonic tokens even within the same millisecond', () => {
  const t1 = nextSyncToken('user-1', 1700000000000);
  const t2 = nextSyncToken('user-1', 1700000000000);
  assert(t1 !== t2, `expected distinct tokens, got ${t1}`);
  assert(t1.startsWith('user-1|1700000000000|') && t2.startsWith('user-1|1700000000000|'), 'prefix preserved');
  return `${t1} != ${t2}`;
});

run('pruneOldDrafts keeps fresh drafts and drops expired or corrupt entries', () => {
  const now = 1_800_000_000_000;
  const fresh = now - 1000;
  const expired = now - DRAFT_RETENTION_MS - 1;
  const pruned = pruneOldDrafts({
    keep: { savedAt: fresh, exercises: [] },
    old: { savedAt: expired, exercises: [] },
    corruptNull: null,
    corruptStr: 'bad',
    corruptTs: { savedAt: 'not-a-number' },
  }, now);
  assert(Object.keys(pruned).length === 1 && pruned.keep, JSON.stringify(pruned));
  return 'kept 1 fresh, dropped 4 expired/corrupt';
});

run('validateBackup rejects prototype-pollution keys and non-numeric fields in trainingMaxSnapshot', () => {
  const badKeyObj = JSON.parse('{"blockMetadata":{"1":{"trainingMaxSnapshot":{"__proto__":{"trainingMax":100}}}}}');
  const r1 = validateBackup(badKeyObj);
  assert(!r1.ok, 'prototype key in snapshot should fail');

  const badNum = {
    blockMetadata: {
      1: {
        trainingMaxSnapshot: {
          Squat: { true1RM: '315', trainingMax: 282.5, trainingMaxPercent: 90 },
        },
      },
    },
  };
  const r2 = validateBackup(badNum);
  assert(!r2.ok && /non-numeric true1RM/.test(r2.error), JSON.stringify(r2));

  const valid = {
    blockMetadata: {
      1: {
        trainingMaxSnapshot: {
          Squat: { true1RM: 315, trainingMax: 282.5, trainingMaxPercent: 90 },
        },
      },
    },
  };
  assert(validateBackup(valid).ok, 'valid snapshot accepted');
  return 'bad key & non-numeric rejected, valid accepted';
});

run('fastestPace PR carries previousUnit when beating a PR logged in another unit', () => {
  const base = computePRsForExercise(
    {},
    'Run',
    [{ distance: '1', time: '8:00', unit: 'miles' }],
    '2026-12-01',
    'k1',
    'cardio'
  );
  const faster = checkPRsForExercise(
    base,
    'Run',
    [{ distance: '400', time: '1:30', unit: 'meters' }],
    '2026-12-02',
    'cardio'
  );
  const pacePR = faster.find((p) => p.type === 'fastestPace');
  assert(pacePR, 'expected fastestPace PR');
  assert(pacePR.unit === 'meters' && pacePR.previousUnit === 'miles', JSON.stringify(pacePR));
  assert(paceUnitLabel(pacePR.unit) === 'm' && paceUnitLabel(pacePR.previousUnit) === 'mi', 'unit labels match');
  return 'meters vs miles previousUnit preserved';
});

const failed = results.filter((r) => !r.pass);
console.log(`\nRound 4 pure checks: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
