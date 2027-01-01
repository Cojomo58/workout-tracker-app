import {
  calculateBarbellPlates,
  estimate1RM,
  foldTrainingMax,
  parseRestSeconds,
  parseLocalDate,
  getNextUpSlot,
} from '../../src/workoutPure.js';
import {
  checkPRsForExercise,
  migrateHistoricalPRs,
  getExerciseProgressionDataFromLogs,
} from '../../src/prEngine.js';
import { setsForNewWeek } from '../../src/prefillWeek.js';
import { hasNonEmptyCloudData } from '../../src/storage.js';
import { validateBackup } from '../../src/backupImport.js';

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

run('calculateBarbellPlates computes per-side plates, bar-only, remainders, and rejects light or extreme weights', () => {
  assert(calculateBarbellPlates(40) === null, 'under bar returns null');
  assert(calculateBarbellPlates('') === null, 'empty returns null');
  assert(calculateBarbellPlates(99999999) === null, 'extreme weight capped to null');

  const barOnly = calculateBarbellPlates(45);
  assert(barOnly && barOnly.barOnly === true && barOnly.perSide.length === 0 && barOnly.remainder === 0, JSON.stringify(barOnly));

  const p205 = calculateBarbellPlates(205);
  assert(p205 && JSON.stringify(p205.perSide) === '[45,35]' && p205.remainder === 0, JSON.stringify(p205));

  const p237_5 = calculateBarbellPlates(237.5);
  assert(p237_5 && JSON.stringify(p237_5.perSide) === '[45,45,5]' && p237_5.remainder === 1.25, JSON.stringify(p237_5));

  const p315 = calculateBarbellPlates(315);
  assert(p315 && JSON.stringify(p315.perSide) === '[45,45,45]' && p315.remainder === 0, JSON.stringify(p315));
  return '45=bar only, 205=[45,35], 237.5=[45,45,5]+1.25, 315=[45,45,45]';
});

run('estimate1RM returns exact weight for singles and rejects invalid inputs', () => {
  assert(estimate1RM(225, 1) === 225, `expected 225 for single, got ${estimate1RM(225, 1)}`);
  assert(estimate1RM('225', '5') === 263, `expected 263 for 225x5, got ${estimate1RM('225', '5')}`);
  assert(estimate1RM('abc', 5) === 0, 'NaN weight rejected');
  assert(estimate1RM(-100, 5) === 0, 'negative weight rejected');
  assert(estimate1RM(185, 0) === 0, 'zero reps rejected');
  assert(estimate1RM(185, 15) === 0, 'reps > 12 rejected');
  return '225x1=225, 225x5=263, invalid->0';
});

run('foldTrainingMax rejects invalid numbers and avoids duplicate history on auto raise', () => {
  const base = {
    Bench: {
      true1RM: 225,
      trainingMaxPercent: 90,
      trainingMax: 202.5,
      lastUpdated: '2026-12-01',
      history: [{ true1RM: 225, trainingMax: 202.5, date: '2026-12-01', source: 'manual' }],
    },
  };
  assert(foldTrainingMax(base, 'Bench', NaN, 90, '2026-12-02') === base, 'NaN true1RM ignored');
  assert(foldTrainingMax(base, 'Bench', 235, 0, '2026-12-02') === base, 'zero pct ignored');

  const raised = foldTrainingMax(base, 'Bench', 240, 90, '2026-12-10', { historySource: 'auto' });
  assert(raised.Bench.history.length === 1, `expected no duplicate prior entry, got ${JSON.stringify(raised.Bench.history)}`);
  return 'invalid ignored, prior history deduplicated';
});

run('parseRestSeconds handles compound min+sec and parseLocalDate rejects rollover dates', () => {
  assert(parseRestSeconds('1 min 30 sec') === 90, `got ${parseRestSeconds('1 min 30 sec')}`);
  assert(parseRestSeconds('1m 30s') === 90, `got ${parseRestSeconds('1m 30s')}`);
  assert(parseRestSeconds('2m15s') === 135, `got ${parseRestSeconds('2m15s')}`);
  assert(parseLocalDate('2026-02-31') === null, 'Feb 31 must be null');
  assert(parseLocalDate('2026-02-28') !== null, 'Feb 28 valid');
  const slot = getNextUpSlot(1, {}, null);
  assert(slot.week === 1 && slot.day === 'monday', JSON.stringify(slot));
  return 'compound rest=90/135s, Feb 31 rejected, null template safe';
});

run('evaluateExercisePRs deduplicates multi-set PRs and parses MM:SS bodyweight holds', () => {
  const basePRs = {
    Bench: { maxWeight: { value: 200, reps: 5, date: '2026-12-01' } },
  };
  const detected = checkPRsForExercise(
    basePRs,
    'Bench',
    [
      { weight: '205', reps: '5', completed: true },
      { weight: '215', reps: '5', completed: true },
    ],
    '2026-12-10',
    'strength'
  );
  const maxWeightPRs = detected.filter((p) => p.type === 'maxWeight');
  assert(maxWeightPRs.length === 1, `expected 1 maxWeight PR, got ${maxWeightPRs.length}`);
  assert(maxWeightPRs[0].value === 215 && maxWeightPRs[0].previous === 200, JSON.stringify(maxWeightPRs[0]));

  const holdDetected = checkPRsForExercise(
    {},
    'Plank',
    [{ reps: '', holdTime: '1:30', completed: true }],
    '2026-12-10',
    'bodyweight'
  );
  const holdPR = holdDetected.find((p) => p.type === 'longestHold');
  assert(holdPR && holdPR.value === 90, JSON.stringify(holdPR));
  return 'single best maxWeight (215 vs 200), Plank 1:30=90s';
});

run('migrateHistoricalPRs sorts chronologically and cardio progression normalizes mixed units', () => {
  const logs = {
    'block1-week2-monday': {
      date: '2026-12-15',
      exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '315', reps: '5' }] }],
    },
    'block1-week1-monday': {
      date: '2026-12-01',
      exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '315', reps: '5' }] }],
    },
  };
  const prs = migrateHistoricalPRs(logs);
  assert(prs.Squat.maxWeight.date === '2026-12-01', `expected earliest tie date 2026-12-01, got ${prs.Squat.maxWeight.date}`);

  const cardioLogs = {
    'block1-week1-tuesday': {
      date: '2026-12-02',
      exercises: [{ name: 'Run', type: 'cardio', sets: [{ distance: '1', time: '8:00', unit: 'miles' }] }],
    },
    'block1-week2-tuesday': {
      date: '2026-12-09',
      exercises: [{ name: 'Run', type: 'cardio', sets: [{ distance: '1.60934', time: '8:00', unit: 'km' }] }],
    },
  };
  const distSeries = getExerciseProgressionDataFromLogs(cardioLogs, 'Run', 'distance');
  assert(distSeries.length === 2, JSON.stringify(distSeries));
  assert(Math.abs(distSeries[0].value - 1) < 0.01 && Math.abs(distSeries[1].value - 1) < 0.01, JSON.stringify(distSeries));
  assert(distSeries[0].unit === 'miles' && distSeries[1].unit === 'miles', 'mixed cardio units tag miles');

  const kmOnlyLogs = {
    'block1-week1-wednesday': {
      date: '2026-12-03',
      exercises: [{ name: '5K Run', type: 'cardio', sets: [{ distance: '5', time: '25:00', unit: 'km' }] }],
    },
  };
  const kmSeries = getExerciseProgressionDataFromLogs(kmOnlyLogs, '5K Run', 'distance');
  assert(kmSeries.length === 1 && kmSeries[0].value === 5 && kmSeries[0].unit === 'km', JSON.stringify(kmSeries));
  return 'tied PR keeps 2026-12-01, mixed->mi, single-unit km preserved';
});

run('setsForNewWeek excludes warmup sets from positional working-set prefill', () => {
  const lastSets = [
    { weight: '135', reps: '5', warmup: true, completed: true },
    { weight: '225', reps: '5', completed: true },
    { weight: '235', reps: '5', completed: true },
  ];
  const withRx = setsForNewWeek(lastSets, { type: 'strength', prescription: { sets: 2, reps: '5' } });
  assert(withRx.length === 2 && withRx[0].weight === '225' && withRx[1].weight === '235', JSON.stringify(withRx));
  assert(!withRx[0].warmup && !withRx[1].warmup, 'prefilled working sets not warmup');

  const withoutRx = setsForNewWeek(lastSets, { type: 'strength', prescription: null });
  assert(withoutRx.length === 3 && withoutRx[0].warmup === true && withoutRx[1].weight === '225', JSON.stringify(withoutRx));
  return 'warmup skipped with prescription, preserved without';
});

run('hasNonEmptyCloudData detects template, TM, plan, and PR rows even without logs', () => {
  const empty = {
    workout_logs: {},
    blocks: [{ id: 1, name: 'Cycle 1', weeks: 4, template: { monday: { name: '', exercises: [] } } }],
    training_maxes: {},
    personal_records: {},
    block_metadata: { 1: { name: 'Cycle 1', startDate: '2026-12-01', currentWeek: 1 } },
  };
  assert(!hasNonEmptyCloudData(empty), 'empty row should be false');
  assert(hasNonEmptyCloudData({ ...empty, training_maxes: { Bench: { true1RM: 225 } } }), 'TM-only row true');
  assert(hasNonEmptyCloudData({
    ...empty,
    blocks: [{ id: 1, name: 'Cycle 1', weeks: 4, template: { monday: { name: 'Upper', exercises: [{ name: 'Bench' }] } } }],
  }), 'template-only row true');
  assert(hasNonEmptyCloudData({
    ...empty,
    block_metadata: { 1: { name: 'Cycle 1', currentWeek: 1, plans: { 'week1-monday': { exercises: [] } } } },
  }), 'plan-only row true');
  return 'empty=false, TM/template/plan=true';
});

run('validateBackup rejects prototype-pollution keys inside personalRecords exercise entries', () => {
  const bad = JSON.parse('{"personalRecords":{"Bench":{"__proto__":{"value":999}}}}');
  const res = validateBackup(bad);
  assert(!res.ok, 'expected nested __proto__ in personalRecords to fail');
  return 'nested personalRecords __proto__ rejected';
});

const failed = results.filter((r) => !r.pass);
console.log(`\nRound 5 pure checks: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
