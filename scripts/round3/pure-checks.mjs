import {
  todayLocalISO,
  parseLogKey,
  earliestDateForBlock,
  getNextUpSlot,
  resolveStartWeek,
  paceUnitLabel,
  distanceToMiles,
  buildPreviousSessionMap,
  relabelBlockMetadata,
  removeExerciseFromBlockMetadata,
} from '../../src/workoutPure.js';
import { checkPRsForExercise, computePRsForExercise } from '../../src/prEngine.js';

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

run('todayLocalISO formats local YYYY-MM-DD without UTC rollover', () => {
  const lateNightLocal = new Date(2026, 11, 25, 23, 55, 0);
  assert(todayLocalISO(lateNightLocal) === '2026-12-25', todayLocalISO(lateNightLocal));
  const newYears = new Date(2027, 0, 1, 0, 5, 0);
  assert(todayLocalISO(newYears) === '2027-01-01', todayLocalISO(newYears));
  return '2026-12-25 / 2027-01-01';
});

run('parseLogKey validates weekdays and rejects malformed keys', () => {
  const ok = parseLogKey('block2-week4-wednesday');
  assert(ok && ok.block === 2 && ok.week === 4 && ok.day === 'wednesday', JSON.stringify(ok));
  assert(parseLogKey('block1-week1-funday') === null, 'invalid weekday rejected');
  assert(parseLogKey('block1-weekx-monday') === null, 'bad week rejected');
  assert(parseLogKey('') === null, 'empty rejected');
  return 'valid parsed, invalid->null';
});

run('getNextUpSlot ignores malformed day keys and advances cleanly across weeks', () => {
  const template = {
    monday: { name: 'Upper', exercises: [{ name: 'Bench' }] },
    wednesday: { name: 'Lower', exercises: [{ name: 'Squat' }] },
    friday: { name: 'Full', exercises: [{ name: 'Deadlift' }] },
  };
  const logs = {
    'block1-week1-monday': { date: '2026-12-07', exercises: [] },
    'block1-week1-wednesday': { date: '2026-12-09', exercises: [] },
    'block1-week1-friday': { date: '2026-12-11', exercises: [] },
    'block1-week9-invalid': { date: '2026-12-12', exercises: [] },
  };
  const slot = getNextUpSlot(1, logs, template);
  assert(slot.week === 2 && slot.day === 'monday', JSON.stringify(slot));
  assert(earliestDateForBlock(logs, 1) === '2026-12-07', 'earliest date');
  return 'week 2 monday, earliest 2026-12-07';
});

run('resolveStartWeek keeps stored week without logs and trusts logs once present', () => {
  const template = { monday: { exercises: [{ name: 'Squat' }] } };
  assert(resolveStartWeek(1, {}, template, 3, 4) === 3, 'no logs keeps stored week 3');
  assert(resolveStartWeek(1, { 'block1-week1-monday': { date: '2026-12-01' } }, template, 4, 4) === 2, 'logs override peeked future week');
  return '3 without logs / 2 with logs';
});

run('paceUnitLabel and distanceToMiles normalize cardio units', () => {
  assert(paceUnitLabel('miles') === 'mi', 'miles->mi');
  assert(paceUnitLabel('km') === 'km', 'km->km');
  assert(paceUnitLabel('meters') === 'm', 'meters->m');
  assert(Math.abs(distanceToMiles(1609.344, 'meters') - 1) < 1e-6, '1609.344m ~= 1mi');
  assert(Math.abs(distanceToMiles(5, 'km') - 3.106856) < 1e-4, '5km ~= 3.11mi');
  return 'mi / km / m normalized';
});

run('cardio PR comparison compares normalized distance and pace across units', () => {
  const base = computePRsForExercise({}, 'Run', [{ distance: '3', time: '24:00', unit: 'miles' }], '2026-12-01', 'k1', 'cardio');
  const shorterMeters = checkPRsForExercise(base, 'Run', [{ distance: '400', time: '2:00', unit: 'meters' }], '2026-12-02', 'cardio');
  assert(!shorterMeters.some((p) => p.type === 'maxDistance'), '400m must NOT beat 3 miles maxDistance');
  assert(!shorterMeters.some((p) => p.type === 'fastestPace'), '2:00/400m (8:03/mi) must NOT beat 8:00/mi fastestPace');

  const fasterMeters = checkPRsForExercise(base, 'Run', [{ distance: '400', time: '1:30', unit: 'meters' }], '2026-12-02', 'cardio');
  assert(fasterMeters.some((p) => p.type === 'fastestPace'), '1:30/400m (~6:02/mi) MUST beat 8:00/mi');
  assert(!fasterMeters.some((p) => p.type === 'maxDistance'), '400m still must NOT beat 3 miles');
  return 'cross-unit distance & pace PRs accurate';
});

run('buildPreviousSessionMap returns newest matching entry in O(N_logs) and respects excludeLogKey', () => {
  const logs = {
    'block1-week1-monday': { date: '2026-12-01', exercises: [{ name: 'Bench Press', sets: [{ weight: '185', reps: '5' }] }] },
    'block1-week2-monday': { date: '2026-12-08', exercises: [{ name: 'bench press', sets: [{ weight: '195', reps: '5' }] }] },
    'block1-week3-monday': { date: '2026-12-15', exercises: [{ name: 'Bench Press', sets: [{ weight: '205', reps: '5' }] }] },
  };
  const map = buildPreviousSessionMap(logs, 'block1-week3-monday');
  const prev = map.get('bench press');
  assert(prev && prev.date === '2026-12-08' && prev.sets[0].weight === '195', JSON.stringify(prev));
  return 'excluded current log, returned 2026-12-08 (195 lb)';
});

run('relabelBlockMetadata updates plan names, plan tmLinks, and keeps higher true1RM snapshot', () => {
  const meta = {
    1: {
      plans: {
        'week2-monday': {
          savedAt: 1000,
          exercises: [
            { name: 'DB Bench', sets: [] },
            { name: 'Incline DB Bench', tmLink: 'DB Bench', sets: [] },
          ],
        },
      },
      trainingMaxSnapshot: {
        'DB Bench': { true1RM: 110, trainingMax: 100, trainingMaxPercent: 90 },
        'Dumbbell Bench Press': { true1RM: 95, trainingMax: 85, trainingMaxPercent: 90 },
      },
    },
  };
  const next = relabelBlockMetadata(meta, new Set(['DB Bench']), 'Dumbbell Bench Press');
  const exs = next[1].plans['week2-monday'].exercises;
  assert(exs[0].name === 'Dumbbell Bench Press', 'plan ex name relabeled');
  assert(exs[1].tmLink === 'Dumbbell Bench Press', 'plan ex tmLink relabeled');
  assert(!next[1].trainingMaxSnapshot['DB Bench'], 'old snapshot removed');
  assert(next[1].trainingMaxSnapshot['Dumbbell Bench Press'].true1RM === 110, 'higher true1RM snapshot preserved');
  return 'plan name, tmLink, and higher snapshot ok';
});

run('removeExerciseFromBlockMetadata removes deleted exercise from plans, tmLinks, and snapshots', () => {
  const meta = {
    1: {
      plans: {
        'week2-monday': {
          savedAt: 1000,
          exercises: [
            { name: 'Squat', sets: [] },
            { name: 'Paused Squat', tmLink: 'Squat', sets: [] },
          ],
        },
      },
      trainingMaxSnapshot: {
        Squat: { true1RM: 315, trainingMax: 282.5, trainingMaxPercent: 90 },
        Bench: { true1RM: 225, trainingMax: 202.5, trainingMaxPercent: 90 },
      },
    },
  };
  const next = removeExerciseFromBlockMetadata(meta, 'Squat');
  const exs = next[1].plans['week2-monday'].exercises;
  assert(exs.length === 1 && exs[0].name === 'Paused Squat' && exs[0].tmLink === undefined, JSON.stringify(exs));
  assert(!next[1].trainingMaxSnapshot.Squat && !!next[1].trainingMaxSnapshot.Bench, 'snapshot cleaned');
  return 'plan, dangling tmLink, and snapshot cleaned';
});

const failed = results.filter((r) => !r.pass);
console.log(`\nRound 3 pure checks: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
