import {
  formatSecondsToTime,
  formatLocalDate,
  parseTimeToSeconds,
  calculatePace,
  calculateTotalDistance,
  calculateTotalDuration,
  calculateVolume,
  lookupTrainingMax,
  getPercentageWeight,
  resolveTMKey,
  checkPRsForExercise,
  computePRsForExercise,
  migrateHistoricalPRs,
  getAllExerciseHistoryFromLogs,
  getExerciseProgressionDataFromLogs,
  getTotalVolumeForBlock,
  getSessionsInLastNDays,
  getBlockWeeklyVolume,
} from '../../src/prEngine.js';
import { ALL_DAYS, DAY_LABELS, createEmptyBlock, STARTER_TEMPLATES } from '../../src/starterTemplates.js';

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

run('formatSecondsToTime handles rollover, hours, zero, and invalid inputs', () => {
  assert(formatSecondsToTime(0) === '0:00', 'zero');
  assert(formatSecondsToTime(-12) === '0:00', 'negative');
  assert(formatSecondsToTime(NaN) === '0:00', 'NaN');
  assert(formatSecondsToTime(59.6) === '1:00', `expected 1:00, got ${formatSecondsToTime(59.6)}`);
  assert(formatSecondsToTime(3661) === '1:01:01', formatSecondsToTime(3661));
  return '0:00 / 1:00 / 1:01:01';
});

run('formatLocalDate parses local YYYY-MM-DD and rejects malformed strings', () => {
  const formatted = formatLocalDate('2026-12-25');
  assert(formatted.includes('Dec') && formatted.includes('25') && formatted.includes('2026'), formatted);
  assert(formatLocalDate('not-a-date') === '', 'malformed should return empty string');
  assert(formatLocalDate('') === '', 'empty');
  return formatted;
});

run('parseTimeToSeconds parses HH:MM:SS, MM:SS, seconds, and rejects bad values', () => {
  assert(parseTimeToSeconds('1:02:03') === 3723, 'HH:MM:SS');
  assert(parseTimeToSeconds(' 28:30 ') === 1710, 'MM:SS with spaces');
  assert(parseTimeToSeconds('90') === 90, 'seconds');
  assert(parseTimeToSeconds(':') === 0, 'bare colon');
  assert(parseTimeToSeconds('-5:00') === 0, 'negative minute');
  assert(parseTimeToSeconds('1:abc') === 0, 'alpha part');
  assert(parseTimeToSeconds('1:2:3:4') === 0, 'too many parts');
  return '3723 / 1710 / 90 / invalid->0';
});

run('cardio and strength math ignore NaN and negative entries', () => {
  assert(calculatePace(1800, 3) === '10:00', 'pace');
  assert(calculatePace(1800, 0) === null, 'zero dist');
  assert(calculatePace(NaN, 3) === null, 'NaN time');
  assert(calculateTotalDistance([{ distance: '2.5' }, { distance: '-1' }, { distance: 'abc' }, { distance: '1.5' }]) === 4, 'total dist');
  assert(calculateTotalDuration([{ time: '10:00' }, { time: 'bad' }, { time: '5:30' }]) === 930, 'total dur');
  assert(calculateVolume([{ weight: '100', reps: '10' }, { weight: '-50', reps: '5' }, { weight: 'x', reps: '5' }]) === 1000, 'volume');
  return 'pace 10:00, dist 4, dur 930s, vol 1000';
});

run('lookupTrainingMax, getPercentageWeight, and resolveTMKey resolve links, case, and fuzzy names', () => {
  const tms = {
    'Bench Press': { true1RM: 250, trainingMax: 225, trainingMaxPercent: 90 },
    'Dumbbell Bench Press': { true1RM: 100, trainingMax: 90, trainingMaxPercent: 90 },
  };
  assert(lookupTrainingMax(tms, 'bench press')?.trainingMax === 225, 'case-insensitive');
  assert(getPercentageWeight(tms, 'bench press', 70) === 157.5, `pct weight ${getPercentageWeight(tms, 'bench press', 70)}`);
  assert(getPercentageWeight(tms, 'bench press', 0) === null, 'zero pct');
  assert(resolveTMKey('Press', 'Bench Press', Object.keys(tms)) === 'Bench Press', 'explicit link');
  assert(resolveTMKey('DB Bench Press', null, Object.keys(tms)) === 'Dumbbell Bench Press', 'fuzzy match');
  return 'case, link, fuzzy ok';
});

run('prEngine live checks and migrateHistoricalPRs stay in exact parity across all 4 types', () => {
  const logs = {
    'block1-week1-monday': {
      date: '2026-12-01',
      exercises: [
        { name: 'Bench Press', type: 'strength', sets: [{ weight: '200', reps: '5', completed: true }, { weight: '100', reps: '15', warmup: true }] },
        { name: 'Running', type: 'cardio', sets: [{ distance: '3', time: '24:00', unit: 'miles' }] },
        { name: 'Bike Tabata', type: 'tabata', sets: [{ rounds: '8', workSeconds: '20', restSeconds: '10' }] },
        { name: 'Plank', type: 'bodyweight', sets: [{ reps: '20', holdTime: '60' }] },
      ],
    },
    'block1-week1-tuesday': {
      date: '2026-12-02',
      exercises: [
        // High-rep set (>12 reps) must NOT create a new estimated1RM PR.
        { name: 'Bench Press', type: 'strength', sets: [{ weight: '135', reps: '20', completed: true }] },
      ],
    },
  };

  const liveBenchPRs = checkPRsForExercise({}, 'Bench Press', [{ weight: '200', reps: '5' }], '2026-12-01', 'strength');
  assert(liveBenchPRs.some((p) => p.type === 'estimated1RM' && p.value === 233), 'live e1RM 233');
  const highRepCheck = checkPRsForExercise({}, 'High Rep Curl', [{ weight: '20', reps: '15' }], '2026-12-01', 'strength');
  assert(!highRepCheck.some((p) => p.type === 'estimated1RM'), 'high-rep set skipped for e1RM');

  const migrated = migrateHistoricalPRs(logs);
  assert(migrated['Bench Press'].maxWeight.value === 200, 'bench maxWeight');
  assert(migrated['Bench Press'].estimated1RM.value === 233, `bench e1RM ${migrated['Bench Press'].estimated1RM.value}`);
  assert(migrated['Bench Press'].maxVolume.value === 2700, `bench maxVolume ${migrated['Bench Press'].maxVolume.value}`);
  assert(migrated.Running.maxDistance.value === 3, 'running dist');
  assert(migrated.Running.fastestPace.displayValue === '8:00', 'running pace');
  assert(migrated['Bike Tabata'].mostRounds.value === 8, 'tabata rounds');
  assert(migrated['Bike Tabata'].mostSets.value === 1, 'tabata sets');
  assert(migrated.Plank.maxReps.value === 20 && migrated.Plank.longestHold.value === 60, 'bodyweight');

  const folded = computePRsForExercise({}, 'Bench Press', [{ weight: '200', reps: '5' }], '2026-12-01', 'k', 'strength');
  assert(folded['Bench Press'].estimated1RM.value === 233, 'computePRsForExercise');
  return 'all 4 types parity verified';
});

run('history, progression, block volume, and 7-day session queries compute accurately', () => {
  const logs = {
    'block2-week1-monday': {
      date: '2026-12-10',
      exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '200', reps: '5' }, { weight: '135', reps: '5', warmup: true }] }],
    },
    'block2-week2-monday': {
      date: '2026-12-17',
      exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '215', reps: '5' }] }],
    },
    'block1-week1-monday': {
      date: '2026-11-01',
      exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '185', reps: '5' }] }],
    },
  };
  const hist = getAllExerciseHistoryFromLogs(logs, 'squat');
  assert(hist.length === 3 && hist[0].date === '2026-12-17', 'sorted newest first');
  const prog = getExerciseProgressionDataFromLogs(logs, 'Squat', 'e1rm');
  assert(prog.length === 3 && prog[0].fullDate === '2026-11-01' && prog[2].value === 251, JSON.stringify(prog));
  assert(getTotalVolumeForBlock(logs, 2) === 2075, `expected 2075, got ${getTotalVolumeForBlock(logs, 2)}`);
  const weekly = getBlockWeeklyVolume(logs, 2);
  assert(weekly.length === 2 && weekly[0].volume === 1000 && weekly[1].volume === 1075, JSON.stringify(weekly));
  assert(getSessionsInLastNDays(logs, 7, new Date(2026, 11, 20)) === 1, '7d count');
  return 'hist 3, block2 vol 2075, 7d 1';
});

run('starter templates and empty block use valid ALL_DAYS keys', () => {
  const empty = createEmptyBlock();
  assert(empty.id === 1 && Object.keys(empty.template).every((d) => ALL_DAYS.includes(d) && DAY_LABELS[d]), 'empty block');
  assert(STARTER_TEMPLATES.length === 3, '3 templates');
  STARTER_TEMPLATES.forEach((t) => {
    const built = t.build();
    Object.keys(built).forEach((d) => assert(ALL_DAYS.includes(d), `${t.key} day ${d}`));
  });
  return '3 starter templates + empty block valid';
});

const failed = results.filter((r) => !r.pass);
console.log(`\nRound 2 pure checks: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
