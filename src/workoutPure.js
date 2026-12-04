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
