import { foldTrainingMax, roundToNearest2_5, deriveTrainingMax, prescriptionForWeek } from '../../src/workoutPure.js';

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

const today = '2026-11-08';

run('outcome-3 manual TM history source', () => {
  let map = { 'Bench Press': { true1RM: 200, trainingMax: 180, trainingMaxPercent: 90, lastUpdated: '2026-01-01', history: [] } };
  map = foldTrainingMax(map, 'Bench Press', 220, 90, today, { historySource: 'manual' });
  const history = map['Bench Press'].history;
  assert(history.length === 2, `expected prior plus the edit, got ${history.length}`);
  assert(history[0].source === 'manual', 'expected manual source');
  assert(history[0].trainingMax === 180, 'history should store prior TM');
  assert(history[1].date === today, `edit date ${history[1].date}`);
  assert(history[1].trainingMax === map['Bench Press'].trainingMax, 'edit row should be the saved TM');
  assert(history[1].source === 'manual', 'edit source');
  return `prior TM 180, edit ${history[1].trainingMax} on ${today}`;
});

run('outcome-3 cycle rollover skips TM history', () => {
  let map = { 'Bench Press': { true1RM: 200, trainingMax: 180, trainingMaxPercent: 90, lastUpdated: '2026-01-01', history: [{ source: 'manual', trainingMax: 170, date: '2025-06-01' }] } };
  map = foldTrainingMax(map, 'Bench Press', 230, 90, today, { recordHistory: false });
  assert(map['Bench Press'].history.length === 1, 'history length unchanged');
  assert(map['Bench Press'].trainingMax === deriveTrainingMax(230, 90), 'TM updated');
  return `history length still 1, TM=${map['Bench Press'].trainingMax}`;
});

run('outcome-3 auto-raise tags auto history', () => {
  let map = { Squat: { true1RM: 300, trainingMax: 270, trainingMaxPercent: 90, lastUpdated: today, history: [], auto: true } };
  map = foldTrainingMax(map, 'Squat', 320, 90, today, { historySource: 'auto' });
  assert(map.Squat.history[0].source === 'auto', 'auto source');
  return 'auto history source';
});

run('outcome-4 rounded load preview math', () => {
  const tm = 230;
  const pct = 65;
  const w = roundToNearest2_5(tm * pct / 100);
  assert(w === 150, `expected 150 got ${w}`);
  return `230 @ 65% => ${w} lb`;
});

run('golden training-max wave loads', () => {
  const tm = deriveTrainingMax(367, 90);
  const bench76 = roundToNearest2_5(tm * 76 / 100);
  const incline76 = roundToNearest2_5(105 * 76 / 100);
  const legPress76 = roundToNearest2_5(775 * 76 / 100);
  const bench72 = roundToNearest2_5(tm * 72 / 100);
  assert(tm === 330, `TM from 367 @ 90% expected 330, got ${tm}`);
  assert(bench76 === 250, `bench 76% expected 250, got ${bench76}`);
  assert(incline76 === 80, `incline TM 105 @ 76% expected 80, got ${incline76}`);
  assert(legPress76 === 590, `leg press TM 775 @ 76% expected 590, got ${legPress76}`);
  assert(bench72 === 237.5, `bench 72% expected 237.5, got ${bench72}`);
  return `TM ${tm}; 76% bench ${bench76}, incline ${incline76}, leg press ${legPress76}; 72% bench ${bench72}`;
});

run('outcome-6 prescriptionForWeek week override', () => {
  const ex = {
    sets: 3,
    reps: '5',
    percentage: 65,
    weeklyProgression: [{ week: 3, sets: 5, reps: '3', percentage: 75 }],
  };
  const w1 = prescriptionForWeek(ex, 1);
  const w3 = prescriptionForWeek(ex, 3);
  assert(w1.label === '3×5 @ 65%', `week1 label ${w1.label}`);
  assert(w3.label === '5×3 @ 75%', `week3 label ${w3.label}`);
  return `w1=${w1.label}, w3=${w3.label}`;
});

// Simulate merge metadata + drafts rewrite (same logic as mergeExercises in App.jsx)
run('outcome-6 merge preserves plans drafts snapshots', () => {
  const sources = new Set(['db bench']);
  const toName = 'Dumbbell Bench Press';
  const blockMetadata = {
    1: {
      plans: { 'week2-friday': { exercises: [{ name: 'db bench', sets: [] }], savedAt: 1 } },
      trainingMaxSnapshot: { 'db bench': { trainingMax: 135, true1RM: 150, trainingMaxPercent: 90 } },
    },
  };
  const drafts = { 'block1-week1-monday': { exercises: [{ name: 'db bench', notes: 'draft ok' }] } };
  const logs = { k: { exercises: [{ name: 'db bench' }, { name: 'Squat' }] } };

  const newLogs = {};
  Object.entries(logs).forEach(([key, log]) => {
    newLogs[key] = {
      ...log,
      exercises: (log.exercises || []).map(ex => (sources.has(ex.name) ? { ...ex, name: toName } : ex)),
    };
  });
  assert(newLogs.k.exercises[0].name === toName, 'log relabel');

  const updated = { ...blockMetadata };
  Object.entries(updated).forEach(([blockKey, meta]) => {
    let nextMeta = meta;
    const plans = meta.plans;
    if (plans) {
      const newPlans = {};
      Object.entries(plans).forEach(([pk, plan]) => {
        newPlans[pk] = {
          ...plan,
          exercises: (plan.exercises || []).map(ex => (sources.has(ex.name) ? { ...ex, name: toName } : ex)),
        };
      });
      nextMeta = { ...nextMeta, plans: newPlans };
    }
    const snap = meta.trainingMaxSnapshot;
    if (snap) {
      const newSnap = { ...snap };
      sources.forEach(src => {
        if (newSnap[src]) {
          newSnap[toName] = { ...newSnap[src], ...(newSnap[toName] || {}) };
          delete newSnap[src];
        }
      });
      nextMeta = { ...nextMeta, trainingMaxSnapshot: newSnap };
    }
    updated[blockKey] = nextMeta;
  });
  assert(updated[1].plans['week2-friday'].exercises[0].name === toName, 'plan relabel');
  assert(updated[1].trainingMaxSnapshot[toName], 'snapshot key moved');
  assert(!updated[1].trainingMaxSnapshot['db bench'], 'old snapshot key removed');

  Object.values(drafts).forEach(draft => {
    (draft.exercises || []).forEach(ex => {
      if (sources.has(ex.name)) ex.name = toName;
    });
  });
  assert(drafts['block1-week1-monday'].exercises[0].name === toName, 'draft relabel');
  assert(drafts['block1-week1-monday'].exercises[0].notes === 'draft ok', 'draft notes kept');

  return 'logs/plans/drafts/snapshot keys rewritten; draft notes preserved';
});

const failed = results.filter(r => !r.pass).length;
console.log(`\nPure checks: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
