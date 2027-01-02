import {
  normalizeExerciseName,
  applyCycleRolloverRows,
  mergeTrainingMaxMapKeys,
  relabelBlockMetadata,
  foldTrainingMax,
  deriveTrainingMax,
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

run('normalizeExerciseName trims, collapses space, straightens apostrophes', () => {
  assert(normalizeExerciseName('  Rack Pull  ') === 'Rack Pull', 'trim/collapse');
  assert(normalizeExerciseName('Farmer\u2019s Walk') === "Farmer's Walk", 'curly apostrophe');
  return normalizeExerciseName('  a   b ');
});

run('applyCycleRolloverRows skips leave-alone indices', () => {
  const suggestions = [
    { targetKey: 'Bench', pct: 90, newTrue1RM: 250, newTrainingMax: 225 },
    { targetKey: 'Squat', pct: 90, newTrue1RM: 400, newTrainingMax: 360 },
  ];
  const rows = applyCycleRolloverRows(suggestions, { 0: true, 1: false }, {});
  assert(rows.length === 1, `expected 1 row, got ${rows.length}`);
  assert(rows[0].targetKey === 'Squat', rows[0].targetKey);
  return 'only Squat rolls';
});

run('applyCycleRolloverRows with every box leave-alone applies nothing', () => {
  const suggestions = [
    { targetKey: 'Bench', pct: 90, newTrue1RM: 250, newTrainingMax: 225 },
    { targetKey: 'Squat', pct: 90, newTrue1RM: 400, newTrainingMax: 360 },
  ];
  const rows = applyCycleRolloverRows(suggestions, { 0: true, 1: true }, {});
  assert(rows.length === 0, `expected 0 rows, got ${rows.length}`);
  return 'no TM bumps';
});

run('applyCycleRolloverRows honors edited TM', () => {
  const suggestions = [{ targetKey: 'Bench', pct: 90, newTrue1RM: 250, newTrainingMax: 230 }];
  const rows = applyCycleRolloverRows(suggestions, { 0: false }, { 0: '225' });
  assert(rows[0].newTrue1RM === 250, `expected 250 from 225@90%, got ${rows[0].newTrue1RM}`);
  return `newTrue1RM ${rows[0].newTrue1RM}`;
});

run('mergeTrainingMaxMapKeys keeps highest true1RM and merges history', () => {
  const map = {
    'Rack Pull ': { true1RM: 200, trainingMax: 180, trainingMaxPercent: 90, lastUpdated: '2026-01-01', history: [] },
    'Rack Pull': {
      true1RM: 220,
      trainingMax: 198,
      trainingMaxPercent: 90,
      lastUpdated: '2026-01-02',
      history: [{ true1RM: 210, trainingMax: 190, date: '2025-12-01', source: 'manual' }],
      auto: true,
    },
  };
  const merged = mergeTrainingMaxMapKeys(map, ['Rack Pull '], 'Rack Pull');
  assert(!merged['Rack Pull '], 'trailing key removed');
  assert(merged['Rack Pull'].true1RM === 220, `true1RM ${merged['Rack Pull'].true1RM}`);
  assert(merged['Rack Pull'].history.length === 1, 'history kept');
  return '220 lb winner';
});

run('relabelBlockMetadata rewrites tmLink and linkedTM in plans', () => {
  const sources = new Set(['db bench']);
  const meta = relabelBlockMetadata(
    {
      1: {
        plans: {
          'week2-friday': {
            exercises: [
              { name: 'Press', tmLink: 'db bench', linkedTM: 'db bench' },
            ],
            savedAt: 1,
          },
        },
      },
    },
    sources,
    'Dumbbell Bench Press',
  );
  const ex = meta[1].plans['week2-friday'].exercises[0];
  assert(ex.tmLink === 'Dumbbell Bench Press', ex.tmLink);
  assert(ex.linkedTM === 'Dumbbell Bench Press', ex.linkedTM);
  assert(meta[1].plans['week2-friday'].savedAt === 1, 'plan key untouched');
  return 'tmLink + linkedTM rewritten';
});

run('foldTrainingMax writes normalized keys', () => {
  const map = foldTrainingMax({}, '  Bench Press  ', 225, 90, '2026-01-02');
  assert(map['Bench Press'], 'normalized key');
  assert(!map['  Bench Press  '], 'raw key absent');
  assert(map['Bench Press'].trainingMax === deriveTrainingMax(225, 90), 'TM math');
  return `TM ${map['Bench Press'].trainingMax}`;
});

const failed = results.filter((r) => !r.pass).length;
console.log(`\nPure checks: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);