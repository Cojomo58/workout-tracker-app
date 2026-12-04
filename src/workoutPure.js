// Pure helpers shared by the app and the regression scripts.
// This revision still matches the buggy behavior. The checks in
// scripts/three-fixes/pure-checks.mjs are the contract.

export const roundToNearest2_5 = (w) => Math.round(w / 2.5) * 2.5;

export const deriveTrainingMax = (true1RM, pct) =>
  roundToNearest2_5(parseFloat(true1RM) * parseFloat(pct) / 100);

export const foldTrainingMax = (prevMap, exerciseName, true1RM, pct, today, opts = {}) => {
  const { recordHistory = true, historySource = 'manual' } = opts;
  const existing = prevMap[exerciseName];
  const prevHistory = existing?.history || [];
  const newHistory = existing && recordHistory
    ? [...prevHistory, {
        true1RM: existing.true1RM,
        trainingMax: existing.trainingMax,
        date: existing.lastUpdated || today,
        source: historySource
      }]
    : prevHistory;
  return {
    ...prevMap,
    [exerciseName]: {
      true1RM: parseFloat(true1RM),
      trainingMaxPercent: parseFloat(pct),
      trainingMax: deriveTrainingMax(true1RM, pct),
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

// Current save path: no timer for this day writes 0, even when the log already has a duration.
export function durationSecondsForLog(timer, logKey, now, existingSeconds) {
  if (!timer || timer.logKey !== logKey) return 0;
  return Math.max(0, Math.round(elapsedSessionMs(timer, now) / 1000));
}

// Current open path: a saved log does not seed a clock, and an ahead day never starts one.
export function sessionClockAction({ isAhead, hasSavedLog }) {
  if (hasSavedLog) return 'skip';
  if (isAhead) return 'skip';
  return 'start';
}

// Current calendar card: template names, ignoring the saved plan or log.
export function exercisesForDayCard(templateExercises) {
  const templateList = Array.isArray(templateExercises) ? templateExercises : [];
  return templateList.map(ex => ({
    name: String(ex?.name || '').trim() || 'Exercise',
    templateExercise: ex,
  }));
}
