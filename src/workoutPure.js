export const roundToNearest2_5 = (w) => Math.round(w / 2.5) * 2.5;

export const deriveTrainingMax = (true1RM, pct) =>
  roundToNearest2_5(parseFloat(true1RM) * parseFloat(pct) / 100);

export const foldTrainingMax = (prevMap, exerciseName, true1RM, pct, today, opts = {}) => {
  const { recordHistory = true, historySource = 'manual' } = opts;
  const existing = prevMap[exerciseName];
  const prevHistory = existing?.history || [];
  const newTrue = parseFloat(true1RM);
  const newPct = parseFloat(pct);
  const newTM = deriveTrainingMax(true1RM, pct);
  const sameNumbers = !!existing
    && Number(existing.true1RM) === newTrue
    && Number(existing.trainingMaxPercent) === newPct
    && Number(existing.trainingMax) === newTM;
  const claimManualControl = historySource === 'manual' && !!existing?.auto;

  if (sameNumbers && !claimManualControl) return prevMap;

  let newHistory = prevHistory;
  if (existing && recordHistory && !sameNumbers) {
    const prior = {
      true1RM: existing.true1RM,
      trainingMax: existing.trainingMax,
      date: existing.lastUpdated || today,
      source: historySource
    };
    if (historySource === 'manual') {
      const last = prevHistory[prevHistory.length - 1];
      const priorLogged = last
        && Number(last.true1RM) === Number(prior.true1RM)
        && Number(last.trainingMax) === Number(prior.trainingMax)
        && last.date === prior.date;
      const withPrior = priorLogged ? prevHistory : [...prevHistory, prior];
      newHistory = [...withPrior, {
        true1RM: newTrue,
        trainingMax: newTM,
        date: today,
        source: 'manual'
      }];
    } else {
      newHistory = [...prevHistory, prior];
    }
  }

  return {
    ...prevMap,
    [exerciseName]: {
      true1RM: newTrue,
      trainingMaxPercent: newPct,
      trainingMax: newTM,
      lastUpdated: today,
      history: newHistory
    }
  };
};

export function elapsedSessionMs(timer, now) {
  if (!timer) return 0;
  const accumulated = Number(timer.accumulatedMs) || 0;
  if (timer.running && timer.startedAt) return accumulated + Math.max(0, now - timer.startedAt);
  return accumulated;
}

export function durationSecondsForLog(timer, logKey, now, existingSeconds) {
  const owns = timer && timer.logKey === logKey;
  if (!owns) {
    return typeof existingSeconds === 'number' && existingSeconds > 0 ? Math.round(existingSeconds) : 0;
  }
  return Math.max(0, Math.round(elapsedSessionMs(timer, now) / 1000));
}

export function sessionClockAction({ isAhead, hasSavedLog, draftHasCompletedSets }) {
  if (hasSavedLog) return 'seed';
  if (isAhead && !draftHasCompletedSets) return 'skip';
  return 'start';
}

export function exercisesForDayCard(templateExercises, savedExercises) {
  const templateList = Array.isArray(templateExercises) ? templateExercises : [];
  const saved = (Array.isArray(savedExercises) ? savedExercises : [])
    .filter(ex => ex && String(ex.name || '').trim());
  const keyOf = (name) => String(name || '').trim().toLowerCase();
  if (saved.length === 0) {
    return templateList.map(ex => ({
      name: String(ex?.name || '').trim() || 'Exercise',
      templateExercise: ex,
    }));
  }
  const byName = new Map();
  templateList.forEach(ex => {
    const key = keyOf(ex?.name);
    if (key && !byName.has(key)) byName.set(key, ex);
  });
  return saved.map(ex => {
    const name = String(ex.name || '').trim() || 'Exercise';
    return { name, templateExercise: byName.get(keyOf(name)) || null };
  });
}

export const DEFAULT_TM_PERCENT = 90;

// Epley is only reliable in low rep ranges; above this a set produces no e1RM estimate at all.
const E1RM_MAX_REPS = 12;

// --- Exercise-name normalization & similarity (for duplicate detection) ---
// Common gym abbreviations expanded so "DB Bench Press" matches "Dumbbell Bench Press".
const EXERCISE_ABBREV = {
  db: 'dumbbell', dbs: 'dumbbell', bb: 'barbell', kb: 'kettlebell',
  ohp: 'overhead press', rdl: 'romanian deadlift', sldl: 'stiff leg deadlift',
  bp: 'bench press', dl: 'deadlift', sq: 'squat', cg: 'close grip',
  ez: 'ez bar', bw: 'bodyweight', ext: 'extension', exts: 'extension',
  incl: 'incline', lat: 'lateral', lats: 'lateral', pulldown: 'pull down',
  ohd: 'overhead',
};
// Words that add no distinguishing meaning when comparing names.
const EXERCISE_STOP_WORDS = new Set(['the', 'a', 'with', 'and', 'of']);

// Reduce a name to a set of comparable, order-independent tokens.
export const normalizeExerciseTokens = (name) => {
  const cleaned = String(name || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = [];
  cleaned.split(/\s+/).filter(Boolean).forEach((word) => {
    const expanded = EXERCISE_ABBREV[word] || word;
    expanded.split(' ').forEach((t) => {
      if (!t || EXERCISE_STOP_WORDS.has(t)) return;
      // Crude singularization so "curls" === "curl".
      const singular = t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t;
      tokens.push(singular);
    });
  });
  return tokens;
};

// Jaccard similarity over normalized token sets. 1 = identical meaning, 0 = nothing shared.
export const exerciseSimilarity = (a, b) => {
  const sa = new Set(normalizeExerciseTokens(a));
  const sb = new Set(normalizeExerciseTokens(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  sa.forEach((t) => { if (sb.has(t)) inter++; });
  return inter / (sa.size + sb.size - inter);
};

// Best existing name similar to `name` but not spelled identically. Returns { name, score } or null.
export const findSimilarExercise = (name, candidates, threshold = 0.6) => {
  const target = String(name || '').toLowerCase().trim();
  if (!target) return null;
  let best = null;
  candidates.forEach((candidate) => {
    if (!candidate) return;
    if (candidate.toLowerCase().trim() === target) return; // identical spelling — not a "duplicate variation"
    const score = exerciseSimilarity(name, candidate);
    if (score >= threshold && (!best || score > best.score)) {
      best = { name: candidate, score };
    }
  });
  return best;
};

// A set counts unless it's explicitly excluded. Warmups never count. Completion only filters
// once a working set has been marked complete, so older logs (nothing checked) still count in
// full, and checking only a warmup does not drop the working sets.
export const performedSets = (exercise) => {
  const sets = exercise?.sets || [];
  const anyWorkingCompleted = sets.some(s => s.completed && !s.warmup);
  return sets.filter(s => !s.warmup && (!anyWorkingCompleted || s.completed));
};

// Sets/reps/% for a template exercise on a given week (weeklyProgression overrides base fields).
export const prescriptionForWeek = (ex, week) => {
  if (!ex) return { sets: null, reps: null, pct: null, label: null };
  const weekOverride = (ex.weeklyProgression || []).find(w => w.week === week) ?? null;
  const sets = weekOverride?.sets ?? ex.sets;
  const reps = weekOverride?.reps ?? ex.reps;
  const pct = weekOverride?.percentage ?? ex.percentage;
  let label = null;
  if (sets && reps) label = `${sets}×${reps}`;
  if (pct) label = label ? `${label} @ ${pct}%` : `${pct}% TM`;
  return { sets, reps, pct, label };
};

// Standard cycle increment for an exercise that produced no new e1RM. Lower body moves in bigger
// jumps than upper body -- the usual 5/3/1 convention. Matched against normalized tokens so
// "BB Squats" and "rdl" (-> romanian deadlift) both classify.
const LOWER_BODY_KEYWORDS = new Set([
  'squat', 'deadlift', 'lunge', 'thrust', 'calf', 'calve', 'leg', 'hamstring',
  'glute', 'hip', 'step', 'morning'
]);
export const cycleIncrementFor = (name) =>
  normalizeExerciseTokens(name).some(t => LOWER_BODY_KEYWORDS.has(t)) ? 10 : 5;

// Estimate 1RM via Epley formula: 1RM = weight × (1 + reps/30).
// Returns 0 if reps > E1RM_MAX_REPS (formula unreliable at high reps) or inputs invalid.
export const estimate1RM = (weight, reps) => {
  if (!weight || !reps || reps < 1) return 0;
  if (reps > E1RM_MAX_REPS) return 0;
  return Math.round(parseFloat(weight) * (1 + parseFloat(reps) / 30));
};

// Fuzzy matching alone says "Bench Press" ~ "Dumbbell Bench Press" (Jaccard 0.67). Fine for a
// suggestion the user confirms, wrong for a silent write — a barbell 1RM would raise the dumbbell TM.
// The auto path therefore also requires the same equipment tokens (none counts as its own kind).
const EQUIPMENT_TOKENS = new Set(['dumbbell', 'barbell', 'kettlebell', 'cable', 'machine', 'smith', 'band', 'ez', 'trap', 'landmine']);
const sameEquipment = (a, b) => {
  const eq = (n) => normalizeExerciseTokens(n).filter(t => EQUIPMENT_TOKENS.has(t)).sort().join(' ');
  return eq(a) === eq(b);
};

// Give every logged strength exercise a TM (auto-create), and let auto TMs follow new e1RMs
// (auto-raise). TMs without `auto: true` are the user's and are never touched here. Returns
// { map, changed }; `map` is the ORIGINAL tmMap reference when nothing changed, which is what
// keeps the effect that calls this from looping.
export const buildAutoTrainingMaxes = (logs, tmMap, today) => {
  // Best e1RM per spelling, plus how often it was logged so the most-used spelling claims the key.
  const groups = {};
  Object.values(logs || {}).forEach(log => {
    (log.exercises || []).forEach(ex => {
      if ((ex.type || 'strength') !== 'strength' || !ex.name) return;
      const k = ex.name.toLowerCase().trim();
      if (!k) return;
      if (!groups[k]) groups[k] = { name: ex.name.trim(), tmLink: null, sessions: 0, best: 0 };
      if (ex.tmLink && !groups[k].tmLink) groups[k].tmLink = ex.tmLink;
      groups[k].sessions += 1;
      performedSets(ex).forEach(set => {
        const e1rm = estimate1RM(set.weight, set.reps);
        if (e1rm > groups[k].best) groups[k].best = e1rm;
      });
    });
  });

  const map = { ...tmMap };
  const createdNow = new Set();
  const changed = [];

  Object.values(groups)
    .filter(g => g.best > 0)
    .sort((a, b) => b.sessions - a.sessions)
    .forEach(group => {
      // Resolve against the map as it's being built, so "DB Bench" lands on the
      // "Dumbbell Bench Press" TM created a moment ago instead of becoming a second one.
      const keys = Object.keys(map);
      const lower = group.name.toLowerCase();
      const key = (group.tmLink && keys.includes(group.tmLink) && group.tmLink)
        || keys.find(k => k === group.name)
        || keys.find(k => k.toLowerCase().trim() === lower)
        || findSimilarExercise(group.name, keys.filter(k => sameEquipment(k, group.name)))?.name
        || null;

      if (!key) {
        map[group.name] = {
          true1RM: group.best,
          trainingMaxPercent: DEFAULT_TM_PERCENT,
          trainingMax: deriveTrainingMax(group.best, DEFAULT_TM_PERCENT),
          lastUpdated: today,
          history: [],
          auto: true
        };
        createdNow.add(group.name);
        changed.push({ name: group.name, isNew: true, true1RM: group.best });
        return;
      }

      const existing = map[key];
      if (!existing?.auto || group.best <= existing.true1RM) return;
      if (createdNow.has(key)) {
        // A second spelling of a TM made in this same pass: just take the better number. Folding
        // would push a same-day history entry and show a bogus "+X lb since today" delta.
        map[key] = { ...existing, true1RM: group.best, trainingMax: deriveTrainingMax(group.best, existing.trainingMaxPercent) };
      } else {
        const folded = foldTrainingMax(map, key, group.best, existing.trainingMaxPercent, today, { historySource: 'auto' })[key];
        map[key] = { ...folded, auto: true }; // foldTrainingMax writes a fresh entry without the flag
      }
      changed.push({ name: key, isNew: false, true1RM: group.best });
    });

  return { map: changed.length === 0 ? tmMap : map, changed };
};
