/**
 * performedSets decides which sets count for volume, PRs, auto TMs, and cycle rollover.
 * Imports the real helper. Run: node scripts/performed-sets/pure-checks.mjs
 */

import { performedSets, buildAutoTrainingMaxes, estimate1RM } from '../../src/workoutPure.js';

const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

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

const weights = (sets) => sets.map(s => s.weight).join(',');

run('older logs with no completed flags still count every working set', () => {
  const sets = performedSets({
    sets: [
      { weight: '135', reps: '5', warmup: true },
      { weight: '185', reps: '5' },
      { weight: '185', reps: '5' },
    ],
  });
  assert(weights(sets) === '185,185', JSON.stringify(sets));
  return 'warmup dropped, both working sets kept';
});

run('checking only a warmup still counts unchecked working sets', () => {
  const sets = performedSets({
    sets: [
      { weight: '135', reps: '5', warmup: true, completed: true },
      { weight: '185', reps: '5' },
      { weight: '185', reps: '5' },
    ],
  });
  assert(sets.length === 2, `expected 2 working sets, got ${sets.length}`);
  assert(weights(sets) === '185,185', JSON.stringify(sets));
  assert(sets.every(s => !s.warmup), 'warmup leaked into performed sets');
  return '185,185 after warmup-only check';
});

run('once a working set is checked, unchecked working sets drop', () => {
  const sets = performedSets({
    sets: [
      { weight: '135', reps: '5', warmup: true, completed: true },
      { weight: '185', reps: '5', completed: true },
      { weight: '185', reps: '5' },
    ],
  });
  assert(sets.length === 1, `expected 1 completed working set, got ${sets.length}`);
  assert(sets[0].weight === '185' && sets[0].completed, JSON.stringify(sets));
  return 'only the checked working set';
});

run('a completed warmup never counts even when working sets are checked', () => {
  const sets = performedSets({
    sets: [
      { weight: '225', reps: '5', warmup: true, completed: true },
      { weight: '185', reps: '5', completed: true },
    ],
  });
  assert(weights(sets) === '185', JSON.stringify(sets));
  return 'warmup 225 excluded';
});

run('auto TM uses working sets after only the warmup is checked', () => {
  const logs = {
    'block1-week1-monday': {
      date: '2026-12-01',
      exercises: [{
        name: 'Bench Press',
        type: 'strength',
        sets: [
          { weight: '135', reps: '5', warmup: true, completed: true },
          { weight: '185', reps: '5' },
        ],
      }],
    },
  };
  const { map, changed } = buildAutoTrainingMaxes(logs, {}, '2026-12-23');
  const expected = estimate1RM('185', '5');
  assert(changed.length === 1, `expected a new TM, got ${JSON.stringify(changed)}`);
  assert(map['Bench Press']?.true1RM === expected, `true1RM ${map['Bench Press']?.true1RM}, expected ${expected}`);
  assert(map['Bench Press']?.auto === true, 'expected auto TM');
  return `Bench Press auto TM from e1RM ${expected}`;
});

const failed = results.filter(r => !r.pass);
console.log(`\nPerformed-sets pure checks: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
