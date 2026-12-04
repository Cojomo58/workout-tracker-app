/**
 * Calendar names, session duration, and manual training-max history.
 * Run: node scripts/three-fixes/pure-checks.mjs
 */

import {
  foldTrainingMax,
  deriveTrainingMax,
  exercisesForDayCard,
  durationSecondsForLog,
  elapsedSessionMs,
  sessionClockAction,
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

const template = [
  { name: 'Rear Delt Flye Machine', sets: 3, reps: '12', percentage: 65 },
  { name: 'Squat', sets: 3, reps: '5', percentage: 70 },
];

run('calendar uses the saved exercise name', () => {
  const lines = exercisesForDayCard(template, [
    { name: 'DB Rear Delt Flye' },
    { name: 'squat' },
  ]);
  assert(lines.length === 2, `expected 2 lines, got ${lines.length}`);
  assert(lines[0].name === 'DB Rear Delt Flye', `got ${lines[0].name}`);
  assert(lines[0].templateExercise == null, 'swapped name should not keep the template prescription');
  assert(lines[1].name === 'squat', `got ${lines[1].name}`);
  assert(lines[1].templateExercise?.name === 'Squat', 'same exercise keeps its template row');
  assert(!lines.some(l => l.name === 'Rear Delt Flye Machine'), 'template name leaked onto the card');
  return 'DB Rear Delt Flye, squat keeps Squat row';
});

run('calendar falls back to the template when nothing is saved', () => {
  const lines = exercisesForDayCard(template, []);
  assert(lines[0].name === 'Rear Delt Flye Machine', lines[0].name);
  assert(lines[1].name === 'Squat', lines[1].name);
  return 'template names';
});

run('paused clock saves its accumulated time', () => {
  const seconds = durationSecondsForLog(
    { logKey: 'block10-week4-monday', accumulatedMs: 90_000, running: false, startedAt: null },
    'block10-week4-monday',
    1_000_000,
    0,
  );
  assert(seconds === 90, `expected 90, got ${seconds}`);
  return '90s';
});

run('running clock includes time since startedAt', () => {
  const now = 1_700_000_000_000;
  const seconds = durationSecondsForLog(
    { logKey: 'k', accumulatedMs: 10_000, running: true, startedAt: now - 50_000 },
    'k',
    now,
    0,
  );
  assert(seconds === 60, `expected 60, got ${seconds}`);
  assert(elapsedSessionMs({ accumulatedMs: 10_000, running: true, startedAt: now - 50_000 }, now) === 60_000, 'elapsed');
  return '60s';
});

run('save without a timer keeps a duration already on the log', () => {
  const seconds = durationSecondsForLog(null, 'block10-week3-friday', 0, 600);
  assert(seconds === 600, `expected 600, got ${seconds}`);
  const fresh = durationSecondsForLog(null, 'block10-week3-friday', 0, 0);
  assert(fresh === 0, `expected 0 for a log that was already 0, got ${fresh}`);
  return 'kept 600, left 0 alone';
});

run('saved log opens a paused clock, ahead training still starts', () => {
  assert(sessionClockAction({ isAhead: false, hasSavedLog: true, draftHasCompletedSets: false }) === 'seed', 'saved log');
  assert(sessionClockAction({ isAhead: true, hasSavedLog: false, draftHasCompletedSets: false }) === 'skip', 'planning');
  assert(sessionClockAction({ isAhead: false, hasSavedLog: false, draftHasCompletedSets: false }) === 'start', 'training day');
  assert(sessionClockAction({ isAhead: true, hasSavedLog: false, draftHasCompletedSets: true }) === 'start', 'ahead but sets done');
  return 'seed / skip / start / start';
});

run('manual TM edit appends the new value on the edit date', () => {
  const before = {
    'Bench Press': {
      true1RM: 367,
      trainingMax: 330,
      trainingMaxPercent: 90,
      lastUpdated: '2026-10-10',
      history: [{ true1RM: 300, trainingMax: 270, date: '2026-06-01', source: 'manual' }],
    },
  };
  const map = foldTrainingMax(before, 'Bench Press', 356, 90, '2026-10-26', { historySource: 'manual' });
  const bench = map['Bench Press'];
  assert(bench.trainingMax === deriveTrainingMax(356, 90), `TM ${bench.trainingMax}`);
  assert(bench.trainingMax === 320, `expected 320, got ${bench.trainingMax}`);
  assert(bench.true1RM === 356, `true1RM ${bench.true1RM}`);
  assert(bench.lastUpdated === '2026-10-26', bench.lastUpdated);
  const edited = bench.history.filter(h => h.date === '2026-10-26' && h.trainingMax === 320 && h.true1RM === 356);
  assert(edited.length === 1, `missing Oct 26 row: ${JSON.stringify(bench.history)}`);
  assert(edited[0].source === 'manual', edited[0].source);
  assert(bench.history[0].trainingMax === 270, 'oldest baseline moved');
  assert(bench.history.some(h => h.trainingMax === 330 && h.date === '2026-10-10'), 'prior 330 dropped');
  return 'history ends with 320 on 2026-10-26';
});

run('second manual edit does not duplicate the current row', () => {
  let map = {
    'Bench Press': {
      true1RM: 356,
      trainingMax: 320,
      trainingMaxPercent: 90,
      lastUpdated: '2026-10-26',
      history: [
        { true1RM: 367, trainingMax: 330, date: '2026-10-10', source: 'manual' },
        { true1RM: 356, trainingMax: 320, date: '2026-10-26', source: 'manual' },
      ],
    },
  };
  map = foldTrainingMax(map, 'Bench Press', 367, 90, '2026-12-04', { historySource: 'manual' });
  const history = map['Bench Press'].history;
  const oct26 = history.filter(h => h.date === '2026-10-26' && h.trainingMax === 320);
  assert(oct26.length === 1, `Oct 26 duplicated: ${JSON.stringify(history)}`);
  const today = history[history.length - 1];
  assert(today.date === '2026-12-04', today.date);
  assert(today.trainingMax === deriveTrainingMax(367, 90), `today TM ${today.trainingMax}`);
  return `last row ${today.trainingMax} on ${today.date}`;
});

run('unchanged manual save does not append history', () => {
  const before = {
    Bench: { true1RM: 356, trainingMax: 320, trainingMaxPercent: 90, lastUpdated: '2026-10-26', history: [{ trainingMax: 330, date: '2026-10-10' }] },
  };
  const map = foldTrainingMax(before, 'Bench', 356, 90, '2026-12-04', { historySource: 'manual' });
  assert(map.Bench.history.length === 1, `history grew to ${map.Bench.history.length}`);
  return 'history length 1';
});

run('cycle rollover still skips the dated history', () => {
  const before = {
    Bench: { true1RM: 356, trainingMax: 320, trainingMaxPercent: 90, lastUpdated: '2026-10-26', history: [{ trainingMax: 330, date: '2026-10-10', source: 'manual' }] },
  };
  const map = foldTrainingMax(before, 'Bench', 367, 90, '2026-12-04', { recordHistory: false });
  assert(map.Bench.history.length === 1, `history length ${map.Bench.history.length}`);
  assert(map.Bench.trainingMax === deriveTrainingMax(367, 90), 'TM updated');
  return 'history length 1';
});

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
