import {
  roundToNearest2_5,
  parseLocalDate,
  performedSets,
  estimate1RM,
  findSimilarExercise,
  distanceToMiles,
} from './workoutPure.js';

export function formatSecondsToTime(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.round(seconds % 60);
  if (secs === 60) {
    return formatSecondsToTime(hrs * 3600 + (mins + 1) * 60);
  }
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatLocalDate(dateString) {
  const date = parseLocalDate(dateString);
  if (!date) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function parseTimeToSeconds(timeStr) {
  if (timeStr === null || timeStr === undefined) return 0;
  const trimmed = String(timeStr).trim();
  if (!trimmed) return 0;
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':').map((p) => {
      const n = parseInt(p.trim(), 10);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    });
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function calculatePace(timeSeconds, distance) {
  const dist = parseFloat(distance);
  if (!Number.isFinite(timeSeconds) || timeSeconds <= 0 || !Number.isFinite(dist) || dist <= 0) {
    return null;
  }
  const paceSeconds = timeSeconds / dist;
  return Number.isFinite(paceSeconds) ? formatSecondsToTime(Math.round(paceSeconds)) : null;
}

export function calculateTotalDistance(sets) {
  if (!Array.isArray(sets)) return 0;
  return sets.reduce((total, set) => {
    const d = parseFloat(set?.distance);
    return total + (Number.isFinite(d) && d > 0 ? d : 0);
  }, 0);
}

export function calculateTotalDuration(sets) {
  if (!Array.isArray(sets)) return 0;
  return sets.reduce((total, set) => total + parseTimeToSeconds(set?.time), 0);
}

export function calculateVolume(sets) {
  if (!Array.isArray(sets)) return 0;
  return sets.reduce((total, set) => {
    const weight = parseFloat(set?.weight);
    const reps = parseFloat(set?.reps);
    if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(reps) || reps <= 0) {
      return total;
    }
    return total + weight * reps;
  }, 0);
}

// Resolve a TM by exact key, then case-insensitively.
export function lookupTrainingMax(trainingMaxes, exerciseName) {
  if (!exerciseName || !trainingMaxes) return null;
  const exact = trainingMaxes[exerciseName];
  if (exact) return exact;
  const target = String(exerciseName).toLowerCase().trim();
  if (!target) return null;
  return Object.entries(trainingMaxes).find(([k]) => k.toLowerCase().trim() === target)?.[1] || null;
}

export function getPercentageWeight(trainingMaxes, exerciseName, percentage) {
  const tm = lookupTrainingMax(trainingMaxes, exerciseName);
  const pct = parseFloat(percentage);
  if (!tm || !Number.isFinite(pct) || pct <= 0) return null;
  return roundToNearest2_5(tm.trainingMax * pct / 100);
}

// Explicit link -> exact/case-insensitive match -> fuzzy match.
export function resolveTMKey(name, tmLink, tmKeys) {
  if (tmLink && tmKeys.includes(tmLink)) return tmLink;
  const target = String(name || '').toLowerCase().trim();
  if (!target) return null;
  const exact = tmKeys.find((k) => k.toLowerCase().trim() === target);
  if (exact) return exact;
  return findSimilarExercise(name, tmKeys)?.name || null;
}

// Single source of truth for PR evaluation across live checking, save folding, and full migration.
function evaluateExercisePRs(currentPRs, exerciseName, sets, logDate, logKey, exerciseType = 'strength') {
  const nextPRs = { ...(currentPRs || {}) };
  const detectedByType = new Map();
  const recordPR = (entry) => {
    if (entry.type === 'maxReps' && exerciseType === 'strength') {
      const prev = detectedByType.get('maxReps');
      if (
        !prev
        || entry.value > prev.value
        || (entry.value === prev.value && (entry.weight || 0) > (prev.weight || 0))
      ) {
        detectedByType.set('maxReps', entry);
      }
      return;
    }
    detectedByType.set(entry.type, entry);
  };
  const list = Array.isArray(sets) ? sets : [];

  if (exerciseType === 'cardio') {
    list.forEach((set) => {
      const distance = parseFloat(set?.distance);
      const timeSeconds = parseTimeToSeconds(set?.time);
      if (!distance || distance <= 0 || !timeSeconds) return;

      const unit = set.unit || 'miles';
      const normalizedMiles = distanceToMiles(distance, unit);
      const paceSeconds = timeSeconds / distance;
      const paceSecondsPerMile = normalizedMiles > 0 ? timeSeconds / normalizedMiles : paceSeconds;

      const prevMaxMiles = nextPRs.maxDistance
        ? distanceToMiles(nextPRs.maxDistance.value, nextPRs.maxDistance.unit || 'miles')
        : 0;
      if (!nextPRs.maxDistance || normalizedMiles > prevMaxMiles) {
        recordPR({
          type: 'maxDistance',
          exerciseName,
          value: distance,
          unit,
          time: set.time,
          previous: currentPRs?.maxDistance?.value || 0,
          previousUnit: currentPRs?.maxDistance?.unit || unit,
          date: logDate,
        });
        nextPRs.maxDistance = { value: distance, unit, time: set.time, date: logDate, logKey };
      }

      const prevFastestPerMile = nextPRs.fastestPace
        ? (nextPRs.fastestPace.distance && nextPRs.fastestPace.time
          ? parseTimeToSeconds(nextPRs.fastestPace.time) / distanceToMiles(nextPRs.fastestPace.distance, nextPRs.fastestPace.unit || 'miles')
          : nextPRs.fastestPace.value)
        : Infinity;
      if (!nextPRs.fastestPace || paceSecondsPerMile < prevFastestPerMile) {
        const displayValue = calculatePace(timeSeconds, distance);
        const prevUnit = currentPRs?.fastestPace?.unit || unit;
        recordPR({
          type: 'fastestPace',
          exerciseName,
          value: paceSeconds,
          displayValue,
          distance,
          unit,
          time: set.time,
          previous: currentPRs?.fastestPace?.value || Infinity,
          previousUnit: prevUnit,
          date: logDate,
        });
        nextPRs.fastestPace = { value: paceSeconds, displayValue, distance, unit, time: set.time, date: logDate, logKey };
      }

      if (!nextPRs.longestDuration || timeSeconds > nextPRs.longestDuration.value) {
        recordPR({
          type: 'longestDuration',
          exerciseName,
          value: timeSeconds,
          displayValue: set.time,
          distance,
          unit,
          previous: currentPRs?.longestDuration?.value || 0,
          date: logDate,
        });
        nextPRs.longestDuration = { value: timeSeconds, displayValue: set.time, distance, unit, date: logDate, logKey };
      }
    });
    return { nextPRs, detected: Array.from(detectedByType.values()) };
  }

  if (exerciseType === 'tabata') {
    list.forEach((set) => {
      const rounds = parseInt(set?.rounds, 10);
      if (!rounds || rounds <= 0) return;

      if (!nextPRs.mostRounds || rounds > nextPRs.mostRounds.value) {
        const workSeconds = set.workSeconds || 20;
        const restSeconds = set.restSeconds || 10;
        recordPR({
          type: 'mostRounds',
          exerciseName,
          value: rounds,
          workSeconds,
          restSeconds,
          previous: currentPRs?.mostRounds?.value || 0,
          date: logDate,
        });
        nextPRs.mostRounds = { value: rounds, workSeconds, restSeconds, date: logDate, logKey };
      }
    });

    const completedSets = list.filter((s) => parseInt(s?.rounds, 10) > 0).length;
    if (completedSets > 0 && (!nextPRs.mostSets || completedSets > nextPRs.mostSets.value)) {
      recordPR({
        type: 'mostSets',
        exerciseName,
        value: completedSets,
        previous: currentPRs?.mostSets?.value || 0,
        date: logDate,
      });
      nextPRs.mostSets = { value: completedSets, date: logDate, logKey };
    }
    return { nextPRs, detected: Array.from(detectedByType.values()) };
  }

  if (exerciseType === 'bodyweight') {
    list.forEach((set) => {
      const reps = parseInt(set?.reps, 10);
      const holdTime = parseTimeToSeconds(set?.holdTime);

      if (reps > 0 && (!nextPRs.maxReps || reps > nextPRs.maxReps.value)) {
        recordPR({
          type: 'maxReps',
          exerciseName,
          value: reps,
          previous: currentPRs?.maxReps?.value || 0,
          date: logDate,
        });
        nextPRs.maxReps = { value: reps, date: logDate, logKey };
      }

      if (holdTime > 0 && (!nextPRs.longestHold || holdTime > nextPRs.longestHold.value)) {
        recordPR({
          type: 'longestHold',
          exerciseName,
          value: holdTime,
          previous: currentPRs?.longestHold?.value || 0,
          date: logDate,
        });
        nextPRs.longestHold = { value: holdTime, date: logDate, logKey };
      }
    });
    return { nextPRs, detected: Array.from(detectedByType.values()) };
  }

  // Strength
  list.forEach((set) => {
    const weight = parseFloat(set?.weight);
    const reps = parseFloat(set?.reps);
    if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(reps) || reps <= 0) return;

    const volume = weight * reps;
    const estimated1RM = estimate1RM(weight, reps);

    if (!nextPRs.maxWeight || weight > nextPRs.maxWeight.value) {
      recordPR({
        type: 'maxWeight',
        exerciseName,
        value: weight,
        reps,
        previous: currentPRs?.maxWeight?.value || 0,
        date: logDate,
      });
      nextPRs.maxWeight = { value: weight, date: logDate, logKey, reps };
    }

    if (!nextPRs.maxVolume || volume > nextPRs.maxVolume.value) {
      recordPR({
        type: 'maxVolume',
        exerciseName,
        value: volume,
        weight,
        reps,
        previous: currentPRs?.maxVolume?.value || 0,
        date: logDate,
      });
      nextPRs.maxVolume = { value: volume, date: logDate, logKey, weight, reps };
    }

    const maxRepsKey = `maxRepsAt${roundToNearest2_5(weight)}`;
    if (!nextPRs[maxRepsKey] || reps > nextPRs[maxRepsKey].reps) {
      recordPR({
        type: 'maxReps',
        exerciseName,
        value: reps,
        weight,
        previous: currentPRs?.[maxRepsKey]?.reps || 0,
        date: logDate,
      });
      nextPRs[maxRepsKey] = { reps, weight, date: logDate, logKey };
    }

    if (estimated1RM > 0 && (!nextPRs.estimated1RM || estimated1RM > nextPRs.estimated1RM.value)) {
      recordPR({
        type: 'estimated1RM',
        exerciseName,
        value: estimated1RM,
        weight,
        reps,
        previous: currentPRs?.estimated1RM?.value || 0,
        date: logDate,
      });
      nextPRs.estimated1RM = { value: estimated1RM, date: logDate, logKey, weight, reps };
    }
  });

  return { nextPRs, detected: Array.from(detectedByType.values()) };
}

export function checkPRsForExercise(personalRecords, exerciseName, sets, logDate, exerciseType = 'strength') {
  const current = personalRecords?.[exerciseName] || {};
  return evaluateExercisePRs(current, exerciseName, sets, logDate, null, exerciseType).detected;
}

export function computePRsForExercise(basePRs, exerciseName, sets, logDate, logKey, exerciseType = 'strength') {
  const current = basePRs?.[exerciseName] || {};
  const { nextPRs } = evaluateExercisePRs(current, exerciseName, sets, logDate, logKey, exerciseType);
  return { ...basePRs, [exerciseName]: nextPRs };
}

export function migrateHistoricalPRs(logs) {
  let migratedPRs = {};
  const entries = Object.entries(logs || {}).sort(([keyA, logA], [keyB, logB]) => {
    const ta = parseLocalDate(logA?.date)?.getTime() || 0;
    const tb = parseLocalDate(logB?.date)?.getTime() || 0;
    if (ta !== tb) return ta - tb;
    return keyA.localeCompare(keyB);
  });
  entries.forEach(([logKey, log]) => {
    if (!log?.exercises || !log?.date) return;
    log.exercises.forEach((exercise) => {
      if (!exercise?.name || !Array.isArray(exercise.sets)) return;
      migratedPRs = computePRsForExercise(
        migratedPRs,
        exercise.name,
        performedSets(exercise),
        log.date,
        logKey,
        exercise.type || 'strength'
      );
    });
  });
  return migratedPRs;
}

export function getAllExerciseHistoryFromLogs(workoutLogs, exerciseName, excludeLogKey) {
  const history = [];
  const target = String(exerciseName || '').toLowerCase().trim();
  if (!target) return history;
  Object.entries(workoutLogs || {}).forEach(([key, log]) => {
    if (excludeLogKey && key === excludeLogKey) return;
    if (log?.date && Array.isArray(log.exercises)) {
      log.exercises.forEach((ex) => {
        if (ex?.name && String(ex.name).toLowerCase().trim() === target) {
          history.push({
            date: log.date,
            sets: ex.sets,
            notes: ex.notes,
            type: ex.type || 'strength',
            rounds: ex.rounds,
            logKey: key,
          });
        }
      });
    }
  });
  return history.sort((a, b) => {
    const ta = parseLocalDate(a.date)?.getTime() || 0;
    const tb = parseLocalDate(b.date)?.getTime() || 0;
    return tb - ta;
  });
}

export function getExerciseProgressionDataFromLogs(workoutLogs, exerciseName, type = 'weight') {
  const history = getAllExerciseHistoryFromLogs(workoutLogs, exerciseName);
  const cardioUnits = new Set();
  history.forEach((entry) => {
    if ((entry.type || 'strength') !== 'cardio') return;
    performedSets(entry).forEach((s) => {
      if (parseFloat(s?.distance) > 0) cardioUnits.add(s?.unit || 'miles');
    });
  });
  const sharedCardioUnit = cardioUnits.size === 1 ? [...cardioUnits][0] : 'miles';
  const normalizeCardio = cardioUnits.size > 1;

  return history
    .reverse()
    .map((entry) => {
      let value = 0;
      const exerciseType = entry.type || 'strength';
      const pset = performedSets(entry);

      if (exerciseType === 'cardio') {
        if (type === 'distance') {
          value = pset.reduce((total, s) => {
            const d = parseFloat(s?.distance);
            if (!Number.isFinite(d) || d <= 0) return total;
            return total + (normalizeCardio ? distanceToMiles(d, s?.unit || 'miles') : d);
          }, 0);
        } else if (type === 'pace') {
          const paces = pset
            .map((s) => {
              const rawD = parseFloat(s?.distance);
              const d = normalizeCardio ? distanceToMiles(rawD, s?.unit || 'miles') : rawD;
              const t = parseTimeToSeconds(s.time);
              return Number.isFinite(d) && d > 0 && t > 0 ? t / d : Infinity;
            })
            .filter((p) => p !== Infinity);
          value = paces.length > 0 ? Math.min(...paces) : 0;
        } else if (type === 'duration') {
          value = calculateTotalDuration(pset) / 60;
        }
      } else if (exerciseType === 'bodyweight') {
        if (type === 'reps') {
          value = Math.max(0, ...pset.map((s) => parseInt(s.reps, 10) || 0));
        } else if (type === 'holdTime') {
          value = Math.max(0, ...pset.map((s) => parseTimeToSeconds(s.holdTime)));
        }
      } else if (exerciseType === 'tabata') {
        if (type === 'rounds') {
          value = pset.reduce((sum, s) => sum + (parseInt(s.rounds, 10) || 0), 0);
        } else if (type === 'sets') {
          value = pset.filter((s) => parseInt(s.rounds, 10) > 0).length;
        }
      } else {
        if (type === 'e1rm') {
          value = Math.max(0, ...pset.map((s) => estimate1RM(s.weight, s.reps)));
        } else if (type === 'weight') {
          value = Math.max(0, ...pset.map((s) => parseFloat(s.weight) || 0));
        } else if (type === 'volume') {
          value = calculateVolume(pset);
        } else if (type === 'reps') {
          value = Math.max(0, ...pset.map((s) => parseFloat(s.reps) || 0));
        }
      }

      return {
        date: formatLocalDate(entry.date),
        value,
        fullDate: entry.date,
        ...(exerciseType === 'cardio' ? { unit: sharedCardioUnit } : {}),
      };
    })
    .filter((d) => d.value > 0);
}

export function getTotalVolumeForBlock(workoutLogs, blockNum) {
  const prefix = `block${blockNum}-`;
  return Object.entries(workoutLogs || {})
    .filter(([k]) => k.startsWith(prefix))
    .reduce(
      (sum, [, log]) => sum + (log?.exercises || []).reduce(
        (s, ex) => s + ((ex?.type || 'strength') === 'strength' ? calculateVolume(performedSets(ex)) : 0),
        0
      ),
      0
    );
}

export function getSessionsInLastNDays(workoutLogs, days, now = new Date()) {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
  return Object.values(workoutLogs || {}).filter((log) => {
    const d = parseLocalDate(log?.date);
    return d && d.getTime() >= cutoff;
  }).length;
}

export function getBlockWeeklyVolume(workoutLogs, blockNum) {
  const weekTotals = {};
  const pattern = new RegExp(`^block${blockNum}-week(\\d+)-`);
  Object.entries(workoutLogs || {}).forEach(([key, log]) => {
    const m = key.match(pattern);
    if (!m || !Array.isArray(log?.exercises)) return;
    const week = parseInt(m[1], 10);
    const vol = log.exercises.reduce(
      (s, ex) => s + ((ex?.type || 'strength') === 'strength' ? calculateVolume(performedSets(ex)) : 0),
      0
    );
    weekTotals[week] = (weekTotals[week] || 0) + vol;
  });
  return Object.entries(weekTotals)
    .map(([week, volume]) => ({ week: `Wk ${week}`, weekNum: parseInt(week, 10), volume: Math.round(volume) }))
    .sort((a, b) => a.weekNum - b.weekNum);
}
