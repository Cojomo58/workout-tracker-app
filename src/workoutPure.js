export const roundToNearest2_5 = (w) => Math.round(w / 2.5) * 2.5;

export const deriveTrainingMax = (true1RM, pct) =>
  roundToNearest2_5(parseFloat(true1RM) * parseFloat(pct) / 100);

// Display/canonical exercise name: trim, collapse whitespace, straighten apostrophes.
export const normalizeExerciseName = (name) =>
  String(name || '')
    .replace(/[\u2018\u2019\u201B`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

export const foldTrainingMax = (prevMap, exerciseName, true1RM, pct, today, opts = {}) => {
  const key = normalizeExerciseName(exerciseName);
  if (!key) return prevMap;
  const { recordHistory = true, historySource = 'manual' } = opts;
  const newTrue = parseFloat(true1RM);
  const newPct = parseFloat(pct);
  if (!Number.isFinite(newTrue) || newTrue <= 0 || !Number.isFinite(newPct) || newPct <= 0) {
    return prevMap;
  }
  const existing = prevMap[key] ?? prevMap[exerciseName];
  const prevHistory = existing?.history || [];
  const newTM = deriveTrainingMax(newTrue, newPct);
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
    const last = prevHistory[prevHistory.length - 1];
    const priorLogged = last
      && Number(last.true1RM) === Number(prior.true1RM)
      && Number(last.trainingMax) === Number(prior.trainingMax)
      && last.date === prior.date;
    const withPrior = priorLogged ? prevHistory : [...prevHistory, prior];
    if (historySource === 'manual') {
      newHistory = [...withPrior, {
        true1RM: newTrue,
        trainingMax: newTM,
        date: today,
        source: 'manual'
      }];
    } else {
      newHistory = withPrior;
    }
  }

  const next = { ...prevMap };
  if (key !== exerciseName && exerciseName in next) delete next[exerciseName];
  next[key] = {
    true1RM: newTrue,
    trainingMaxPercent: newPct,
    trainingMax: newTM,
    lastUpdated: today,
    history: newHistory
  };
  return next;
};

// Rows to apply on "Apply & Start Cycle". leaveAloneByIndex[idx] true keeps that TM unchanged.
export const applyCycleRolloverRows = (suggestions, leaveAloneByIndex, edits = {}) =>
  (suggestions || []).reduce((acc, r, idx) => {
    if (leaveAloneByIndex?.[idx]) return acc;
    const editedTM = parseFloat(edits[idx]);
    acc.push(editedTM > 0 ? { ...r, newTrue1RM: Math.round(editedTM * 100 / r.pct) } : r);
    return acc;
  }, []);

// Dedupe and sort TM history points from one or more entries (oldest first).
export const mergeTrainingMaxHistories = (entries) => {
  const seen = new Set();
  const merged = [];
  (entries || []).forEach((entry) => {
    (entry?.history || []).forEach((h) => {
      if (!h) return;
      const sig = `${h.date || ''}|${Number(h.true1RM)}|${Number(h.trainingMax)}|${h.source || ''}`;
      if (seen.has(sig)) return;
      seen.add(sig);
      merged.push(h);
    });
  });
  merged.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  return merged;
};

// Same rule as mergeExercises / relabelBlockMetadata snapshots: highest true1RM wins; tie on TM then lastUpdated.
export const compareTrainingMaxEntries = (a, b) => {
  if (!a) return b ? 1 : 0;
  if (!b) return -1;
  const trueDiff = Number(b.true1RM || 0) - Number(a.true1RM || 0);
  if (trueDiff !== 0) return trueDiff;
  const tmDiff = Number(b.trainingMax || 0) - Number(a.trainingMax || 0);
  if (tmDiff !== 0) return tmDiff;
  return String(b.lastUpdated || '').localeCompare(String(a.lastUpdated || ''));
};

export const pickBestTrainingMaxEntry = (entries) => {
  const list = (entries || []).filter(Boolean);
  if (list.length === 0) return null;
  const sorted = [...list].sort(compareTrainingMaxEntries);
  const best = sorted[0];
  const history = mergeTrainingMaxHistories(list);
  const allAuto = list.every((e) => !!e.auto);
  const { auto: _auto, ...rest } = best;
  return {
    ...rest,
    history,
    ...(allAuto ? { auto: true } : {}),
  };
};

// Fold cluster of TM keys into one canonical key (highest true1RM wins; histories combined).
export const mergeTrainingMaxMapKeys = (tmMap, fromNames, toName) => {
  const cleanTarget = normalizeExerciseName(toName);
  if (!cleanTarget) return tmMap;
  const foldNorms = new Set(
    (Array.isArray(fromNames) ? fromNames : [fromNames])
      .map((n) => normalizeExerciseName(n))
      .filter(Boolean)
  );
  foldNorms.add(cleanTarget);
  if (foldNorms.size === 0) return tmMap;
  const updated = { ...tmMap };
  const folded = [];
  Object.keys(updated).forEach((k) => {
    const normK = normalizeExerciseName(k);
    if (!foldNorms.has(normK)) return;
    folded.push(updated[k]);
    if (k !== cleanTarget) delete updated[k];
  });
  const merged = pickBestTrainingMaxEntry(folded);
  if (merged) updated[cleanTarget] = merged;
  else delete updated[cleanTarget];
  return updated;
};

export const trainingMaxCycleGroupKey = (name) => normalizeExerciseName(name).toLowerCase();

export const MAX_RUNNING_SESSION_MS = 6 * 60 * 60 * 1000;

export function elapsedSessionMs(timer, now) {
  if (!timer) return 0;
  const accumulated = Math.max(0, Number(timer.accumulatedMs) || 0);
  if (timer.running && typeof timer.startedAt === 'number' && Number.isFinite(timer.startedAt)) {
    return accumulated + Math.max(0, now - timer.startedAt);
  }
  return accumulated;
}

export function createSessionTimer(logKey, { savedDurationSeconds = null, now = Date.now() } = {}) {
  if (savedDurationSeconds != null) {
    const secs = Math.max(0, Math.round(Number(savedDurationSeconds) || 0));
    return {
      logKey,
      startedAt: null,
      accumulatedMs: secs * 1000,
      running: false,
      seeded: true,
    };
  }
  return {
    logKey,
    startedAt: now,
    accumulatedMs: 0,
    running: true,
    seeded: false,
  };
}

export function pauseSessionTimer(timer, now = Date.now()) {
  if (!timer) return timer;
  return {
    ...timer,
    running: false,
    seeded: false,
    accumulatedMs: elapsedSessionMs(timer, now),
    startedAt: null,
  };
}

export function resumeSessionTimer(timer, now = Date.now()) {
  if (!timer) return timer;
  if (timer.running && typeof timer.startedAt === 'number' && Number.isFinite(timer.startedAt)) {
    return { ...timer, seeded: false };
  }
  return {
    ...timer,
    running: true,
    seeded: false,
    accumulatedMs: Math.max(0, Number(timer.accumulatedMs) || 0),
    startedAt: now,
  };
}

export function toggleSessionTimer(timer, now = Date.now()) {
  if (!timer) return timer;
  return timer.running ? pauseSessionTimer(timer, now) : resumeSessionTimer(timer, now);
}

export function resetSessionTimer(timer, now = Date.now()) {
  if (!timer) return timer;
  return {
    ...timer,
    startedAt: now,
    accumulatedMs: 0,
    running: true,
    seeded: false,
  };
}

// Rehydrate a persisted session clock from storage without relying on background intervals.
// Elapsed time is derived strictly from wall-clock timestamps, so locking or reloading the phone
// stays accurate. A running clock over 6 hours is restored paused so an abandoned tab cannot climb
// indefinitely.
export function restoreSessionTimer(parsed, now = Date.now(), maxRunningMs = MAX_RUNNING_SESSION_MS) {
  if (!parsed || typeof parsed !== 'object' || typeof parsed.logKey !== 'string' || !parsed.logKey.trim()) {
    return null;
  }
  const accumulatedMs = Math.max(0, Number(parsed.accumulatedMs) || 0);
  const running = !!parsed.running;
  const startedAt = typeof parsed.startedAt === 'number' && Number.isFinite(parsed.startedAt)
    ? parsed.startedAt
    : null;

  if (running && startedAt !== null) {
    const elapsed = accumulatedMs + Math.max(0, now - startedAt);
    if (elapsed > maxRunningMs) {
      return {
        logKey: parsed.logKey,
        startedAt: null,
        accumulatedMs: elapsed,
        running: false,
        seeded: false,
      };
    }
    return {
      logKey: parsed.logKey,
      startedAt,
      accumulatedMs,
      running: true,
      seeded: false,
    };
  }

  return {
    logKey: parsed.logKey,
    startedAt: null,
    accumulatedMs,
    running: false,
    seeded: !!parsed.seeded,
  };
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

// Parse a template rest string like "2-3 min", "1 min 30 sec", "90 sec", or "45s" into seconds.
export function parseRestSeconds(restStr) {
  if (!restStr) return null;
  const s = String(restStr).toLowerCase().trim();
  const compound = s.match(/(\d+(?:\.\d+)?)\s*m(?:in(?:s|utes?)?)?\s*,?\s*(\d+(?:\.\d+)?)\s*s(?:ec(?:s|onds?)?)?\b/);
  if (compound) {
    const mins = parseFloat(compound[1]);
    const secs = parseFloat(compound[2]);
    if (Number.isFinite(mins) && Number.isFinite(secs) && (mins > 0 || secs > 0)) {
      return Math.round(mins * 60 + secs);
    }
  }
  const match = s.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (/\d\s*s(?:ec|ecs|econds?)?\b/.test(s) || /\bsec(?:s|onds?)?\b/.test(s)) {
    return Math.round(num);
  }
  return Math.round(num * 60);
}

// Parse a YYYY-MM-DD date string as local midnight to avoid UTC off-by-one shifts.
export function parseLocalDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const part = dateStr.split('T')[0];
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(part);
  if (!m) return null;
  const y = Number(m[1]);
  const mIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(y, mIdx, day);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== y || d.getMonth() !== mIdx || d.getDate() !== day) return null;
  return d;
}

export function highestBlockNumber(logs, blockMetadata) {
  const fromLogs = Object.keys(logs || {})
    .map(k => parseInt(k.match(/^block(\d+)-/)?.[1], 10))
    .filter(Number.isFinite);
  const fromMeta = Object.keys(blockMetadata || {})
    .map(Number)
    .filter(n => Number.isFinite(n) && n >= 1);
  return Math.max(1, ...fromLogs, ...fromMeta);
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
  const cleaned = normalizeExerciseName(name).toLowerCase().replace(/[^a-z0-9\s']/g, ' ');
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
  const target = normalizeExerciseName(name).toLowerCase();
  if (!target) return null;
  let best = null;
  candidates.forEach((candidate) => {
    if (!candidate) return;
    if (normalizeExerciseName(candidate).toLowerCase() === target) return; // identical spelling, not a duplicate variation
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

// Estimate 1RM via Epley formula: 1RM = weight x (1 + reps/30).
// Returns 0 if reps > E1RM_MAX_REPS (formula unreliable at high reps) or inputs invalid.
export const estimate1RM = (weight, reps) => {
  const w = parseFloat(weight);
  const r = parseFloat(reps);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || r < 1 || r > E1RM_MAX_REPS) {
    return 0;
  }
  if (r === 1) return Math.round(w);
  return Math.round(w * (1 + r / 30));
};

const STANDARD_BARBELL_PLATES = [45, 35, 25, 10, 5, 2.5];
const MAX_BARBELL_LOAD = 2000;

// Decompose a total barbell load into plates per side for a standard bar.
export function calculateBarbellPlates(weight, barWeight = 45) {
  const w = parseFloat(weight);
  const bar = parseFloat(barWeight);
  if (!Number.isFinite(w) || !Number.isFinite(bar) || bar <= 0 || w < bar || w > MAX_BARBELL_LOAD) return null;
  if (w === bar) {
    return { barWeight: bar, perSide: [], remainder: 0, barOnly: true };
  }
  let rem = Math.round(((w - bar) / 2) * 1000) / 1000;
  const perSide = [];
  for (const plate of STANDARD_BARBELL_PLATES) {
    const count = Math.floor((rem + 1e-9) / plate);
    if (count > 0) {
      for (let i = 0; i < count; i += 1) perSide.push(plate);
      rem = Math.round((rem - count * plate) * 1000) / 1000;
    }
  }
  return {
    barWeight: bar,
    perSide,
    remainder: Math.round(rem * 100) / 100,
    barOnly: false,
  };
}

// Fuzzy matching alone says "Bench Press" ~ "Dumbbell Bench Press" (Jaccard 0.67). Fine for a
// suggestion the user confirms, wrong for a silent write: a barbell 1RM would raise the dumbbell TM.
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
    (log?.exercises || []).forEach(ex => {
      if (!ex || (ex.type || 'strength') !== 'strength' || !ex.name) return;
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

export const VALID_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// Today's LOCAL calendar date as YYYY-MM-DD (avoids UTC off-by-one shifts west of Greenwich).
export const todayLocalISO = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// Split a workout log/draft key back into its parts. Returns null for malformed keys or days.
export const parseLogKey = (key) => {
  const m = /^block(\d+)-week(\d+)-(\w+)$/.exec(key || '');
  if (!m || !VALID_DAYS.includes(m[3])) return null;
  return { block: parseInt(m[1], 10), week: parseInt(m[2], 10), day: m[3] };
};

// Earliest workout date recorded in a block, used to seed a missing metadata entry.
export const earliestDateForBlock = (logs, blockNum) => Object.entries(logs || {})
  .filter(([k]) => k.startsWith(`block${blockNum}-`))
  .map(([, v]) => v?.date)
  .filter(Boolean)
  .sort()[0] || null;

// Training slot immediately after the most recently saved workout in a cycle.
export const getNextUpSlot = (blockNum, logs, template = {}, allDays = VALID_DAYS) => {
  const tpl = template || {};
  const planned = allDays.filter((d) => tpl[d]?.exercises?.length > 0);
  const search = planned.length > 0 ? planned : allDays;
  const hasLog = (w, d) => !!logs?.[`block${blockNum}-week${w}-${d}`];
  const pattern = new RegExp(`^block${blockNum}-week(\\d+)-(\\w+)$`);

  const logged = Object.keys(logs || {})
    .map((k) => {
      const m = pattern.exec(k);
      if (!m || !allDays.includes(m[2])) return null;
      return { week: parseInt(m[1], 10), day: m[2] };
    })
    .filter(Boolean);

  if (logged.length === 0) return { week: 1, day: search[0] };

  const lastWeek = Math.max(...logged.map((e) => e.week));
  const lastDayIdx = Math.max(
    ...logged.filter((e) => e.week === lastWeek).map((e) => allDays.indexOf(e.day))
  );

  // Cap scan at 4 weeks out so a fully-logged cycle cannot spin.
  for (let w = lastWeek; w <= lastWeek + 4; w++) {
    for (const d of search) {
      if (w === lastWeek && allDays.indexOf(d) <= lastDayIdx) continue;
      if (!hasLog(w, d)) return { week: w, day: d };
    }
  }
  return { week: lastWeek + 1, day: search[0] };
};

// Opening week for a cycle. Stored week wins only when the block has no logs yet.
export const resolveStartWeek = (blockNum, logs, template, storedWeek, blockWeeks, allDays = VALID_DAYS) => {
  const next = getNextUpSlot(blockNum, logs, template, allDays).week;
  const stored = parseInt(storedWeek, 10);
  const hasLogs = Object.keys(logs || {}).some((k) => k.startsWith(`block${blockNum}-`));
  const week = (!hasLogs && Number.isFinite(stored) && stored >= 1) ? Math.max(stored, next) : next;
  const cap = Math.max(1, parseInt(blockWeeks, 10) || 4, next);
  return Math.min(Math.max(1, week), cap);
};

// Short unit label for cardio distance and pace badges.
export const paceUnitLabel = (unit) => {
  if (unit === 'km') return 'km';
  if (unit === 'meters') return 'm';
  return 'mi';
};

// Convert cardio distance to miles for cross-unit PR comparisons.
export const distanceToMiles = (distance, unit = 'miles') => {
  const d = parseFloat(distance);
  if (!Number.isFinite(d) || d <= 0) return 0;
  if (unit === 'km') return d / 1.609344;
  if (unit === 'meters') return d / 1609.344;
  return d;
};

// Single-pass map of lowercase exercise name -> most recent logged entry (excluding one logKey).
export const buildPreviousSessionMap = (workoutLogs, excludeLogKey = null) => {
  const map = new Map();
  Object.entries(workoutLogs || {}).forEach(([key, log]) => {
    if (excludeLogKey && key === excludeLogKey) return;
    if (!log?.date || !Array.isArray(log.exercises)) return;
    const ts = parseLocalDate(log.date)?.getTime() || 0;
    log.exercises.forEach((ex) => {
      const k = String(ex?.name || '').toLowerCase().trim();
      if (!k) return;
      const existing = map.get(k);
      if (!existing || ts > existing._ts) {
        map.set(k, {
          date: log.date,
          sets: ex.sets,
          notes: ex.notes,
          type: ex.type || 'strength',
          rounds: ex.rounds,
          logKey: key,
          _ts: ts,
        });
      }
    });
  });
  return map;
};

const PLAN_TM_LINK_FIELDS = ['tmLink', 'linkedTM'];

const relabelPlanExercise = (ex, sources, toName) => {
  const renameName = sources.has(String(ex?.name || '').trim());
  let next = ex;
  let changed = false;
  if (renameName) {
    next = { ...next, name: toName };
    changed = true;
  }
  PLAN_TM_LINK_FIELDS.forEach((field) => {
    if (sources.has(String(ex?.[field] || '').trim())) {
      next = { ...next, [field]: toName };
      changed = true;
    }
  });
  return changed ? next : ex;
};

// Relabel plans (exercise name, tmLink, linkedTM) and trainingMaxSnapshot entries when renaming/merging.
export const relabelBlockMetadata = (blockMetadata, sources, toName) => {
  let touched = false;
  const updated = { ...(blockMetadata || {}) };
  Object.entries(updated).forEach(([blockKey, meta]) => {
    if (!meta) return;
    let nextMeta = meta;
    if (meta.plans) {
      let plansChanged = false;
      const newPlans = {};
      Object.entries(meta.plans).forEach(([pk, plan]) => {
        let exChanged = false;
        const nextExercises = (plan.exercises || []).map((ex) => {
          const before = ex;
          const after = relabelPlanExercise(ex, sources, toName);
          if (after !== before) exChanged = true;
          return after;
        });
        if (exChanged) {
          plansChanged = true;
          newPlans[pk] = { ...plan, exercises: nextExercises };
        } else {
          newPlans[pk] = plan;
        }
      });
      if (plansChanged) nextMeta = { ...nextMeta, plans: newPlans };
    }
    if (meta.trainingMaxSnapshot) {
      let snapChanged = false;
      const newSnap = { ...meta.trainingMaxSnapshot };
      const toNorm = normalizeExerciseName(toName);
      const sourceNorms = new Set(
        [...sources].map((s) => normalizeExerciseName(s)).filter(Boolean)
      );
      sourceNorms.add(toNorm);
      const keysToFold = Object.keys(newSnap).filter((k) => sourceNorms.has(normalizeExerciseName(k)));
      if (keysToFold.length > 0) {
        snapChanged = true;
        const snaps = keysToFold.map((k) => newSnap[k]).filter(Boolean);
        keysToFold.forEach((k) => { delete newSnap[k]; });
        let bestSnap = null;
        snaps.forEach((snap) => {
          if (!snap) return;
          if (!bestSnap || compareTrainingMaxEntries(bestSnap, snap) > 0) bestSnap = snap;
        });
        if (bestSnap) newSnap[toName] = { ...bestSnap };
      }
      if (snapChanged) nextMeta = { ...nextMeta, trainingMaxSnapshot: newSnap };
    }
    if (nextMeta !== meta) {
      touched = true;
      updated[blockKey] = nextMeta;
    }
  });
  return touched ? updated : blockMetadata;
};

// Cascade-remove a deleted exercise from plans and TM snapshots in blockMetadata.
export const removeExerciseFromBlockMetadata = (blockMetadata, name) => {
  let touched = false;
  const updated = { ...(blockMetadata || {}) };
  Object.entries(updated).forEach(([blockKey, meta]) => {
    if (!meta) return;
    let nextMeta = meta;
    if (meta.plans) {
      let plansChanged = false;
      const newPlans = {};
      Object.entries(meta.plans).forEach(([pk, plan]) => {
        const list = plan.exercises || [];
        const matchesName = (ex) => String(ex?.name || '').trim() === name;
        const filtered = list
          .filter((ex) => !matchesName(ex))
          .map((ex) => {
            let next = ex;
            PLAN_TM_LINK_FIELDS.forEach((field) => {
              if (String(ex?.[field] || '').trim() === name) {
                next = { ...next, [field]: undefined };
              }
            });
            return next;
          });
        const linkCleared = filtered.some((ex, i) => ex !== list[i]);
        if (filtered.length !== list.length || linkCleared) {
          plansChanged = true;
          newPlans[pk] = { ...plan, exercises: filtered };
        } else {
          newPlans[pk] = plan;
        }
      });
      if (plansChanged) nextMeta = { ...nextMeta, plans: newPlans };
    }
    if (meta.trainingMaxSnapshot?.[name]) {
      const newSnap = { ...meta.trainingMaxSnapshot };
      delete newSnap[name];
      nextMeta = { ...nextMeta, trainingMaxSnapshot: newSnap };
    }
    if (nextMeta !== meta) {
      touched = true;
      updated[blockKey] = nextMeta;
    }
  });
  return touched ? updated : blockMetadata;
};
