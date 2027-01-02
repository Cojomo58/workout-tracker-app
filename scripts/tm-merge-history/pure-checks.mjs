import {
  mergeTrainingMaxMapKeys,
  mergeTrainingMaxHistories,
  pickBestTrainingMaxEntry,
  relabelBlockMetadata,
  trainingMaxCycleGroupKey,
} from '../../src/workoutPure.js';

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

run('mergeTrainingMaxMapKeys keeps higher true1RM and merges histories', () => {
  const map = {
    'Rack Pull ': {
      true1RM: 419,
      trainingMax: 377.5,
      trainingMaxPercent: 90,
      lastUpdated: '2026-12-15',
      history: [{ true1RM: 400, trainingMax: 360, date: '2026-10-01', source: 'manual' }],
    },
    'Rack Pull': {
      true1RM: 392,
      trainingMax: 352.5,
      trainingMaxPercent: 90,
      lastUpdated: '2026-11-01',
      history: [{ true1RM: 380, trainingMax: 340, date: '2026-08-01', source: 'manual' }],
      auto: true,
    },
  };
  const merged = mergeTrainingMaxMapKeys(map, ['Rack Pull '], 'Rack Pull');
  const tm = merged['Rack Pull'];
  assert(!merged['Rack Pull '], 'alias key removed');
  assert(tm.true1RM === 419 && tm.trainingMax === 377.5, `TM ${tm.trainingMax}`);
  assert(tm.history.length === 2, `history len ${tm.history.length}`);
  assert(tm.history[0].date === '2026-08-01', 'oldest history preserved');
  assert(!tm.auto, 'manual handoff when any side manual');
  return `377.5 lb, ${tm.history.length} history points`;
});

run('pickBestTrainingMaxEntry tie-breaks on trainingMax when true1RM matches', () => {
  const best = pickBestTrainingMaxEntry([
    { true1RM: 300, trainingMax: 270, trainingMaxPercent: 90, lastUpdated: '2026-01-01', history: [] },
    { true1RM: 300, trainingMax: 280, trainingMaxPercent: 90, lastUpdated: '2026-01-02', history: [] },
  ]);
  assert(best.trainingMax === 280, best.trainingMax);
  return 'higher TM wins tie';
});

run('relabelBlockMetadata folds normalized alias snapshot keys per block', () => {
  const meta = {
    8: {
      trainingMaxSnapshot: {
        'Rack Pull ': { true1RM: 419, trainingMax: 377.5, trainingMaxPercent: 90 },
        'Rack Pull': { true1RM: 392, trainingMax: 352.5, trainingMaxPercent: 90 },
      },
    },
    9: {
      trainingMaxSnapshot: {
        'Rack Pull ': { true1RM: 400, trainingMax: 360, trainingMaxPercent: 90 },
      },
    },
  };
  const next = relabelBlockMetadata(meta, new Set(['Rack Pull ']), 'Rack Pull');
  const snap8 = next[8].trainingMaxSnapshot['Rack Pull'];
  assert(snap8.trainingMax === 377.5, `block 8 TM ${snap8.trainingMax}`);
  assert(!next[8].trainingMaxSnapshot['Rack Pull '], 'alias key gone block 8');
  assert(next[9].trainingMaxSnapshot['Rack Pull'].trainingMax === 360, 'block 9 preserved');
  return 'per-block higher snapshot kept';
});

run('trainingMaxCycleGroupKey groups trailing-space spellings', () => {
  assert(
    trainingMaxCycleGroupKey('Rack Pull ') === trainingMaxCycleGroupKey('Rack Pull'),
    'norm match',
  );
  return 'aliases share cycle key';
});

run('mergeTrainingMaxHistories dedupes identical points', () => {
  const merged = mergeTrainingMaxHistories([
    { history: [{ true1RM: 1, trainingMax: 1, date: '2026-01-01', source: 'manual' }] },
    { history: [{ true1RM: 1, trainingMax: 1, date: '2026-01-01', source: 'manual' }] },
  ]);
  assert(merged.length === 1, merged.length);
  return 'deduped';
});

const failed = results.filter((r) => !r.pass).length;
console.log(`\nPure checks: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);