// Pure checks for backup files. Import applies the parsed object as-is after this
// passes, so nothing here rewrites plan keys, training-max numbers, or field order.

export const BACKUP_VERSION = '2.1';
export const PRE_IMPORT_BACKUP_KEY = 'pre-import-backup';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_SET = new Set(DAYS);
const PLAN_KEY = /^week([1-9]\d*)-(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;
const LOG_KEY = /^block([1-9]\d*)-week([1-9]\d*)-(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/;
const BLOCK_KEY = /^[1-9]\d*$/;
const BAD_KEY = /^(?:__proto__|constructor|prototype)$/;

const DATA_KEYS = ['workoutLogs', 'blocks', 'blockMetadata', 'personalRecords', 'trainingMaxes', 'currentBlock'];

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInt(n) {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1;
}

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

function badKey(obj) {
  return Object.keys(obj).find((key) => BAD_KEY.test(key)) || null;
}

function countLine(n, singular, plural) {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function parseBackupText(text) {
  try {
    const parsed = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
    return { parsed };
  } catch {
    return { error: 'Could not read that file as JSON.' };
  }
}

// Lines shown before a file is allowed to replace current data.
export function summarizeBackup(data) {
  const lines = [];
  if (data.workoutLogs !== undefined) {
    lines.push(countLine(Object.keys(data.workoutLogs).length, 'workout', 'workouts'));
  }
  if (data.blockMetadata !== undefined) {
    lines.push(countLine(Object.keys(data.blockMetadata).length, 'training cycle', 'training cycles'));
    let plans = 0;
    Object.values(data.blockMetadata).forEach((entry) => {
      plans += Object.keys(entry?.plans || {}).length;
    });
    lines.push(countLine(plans, 'plan', 'plans'));
  }
  if (data.blocks !== undefined) {
    let exercises = 0;
    data.blocks.forEach((block) => {
      Object.values(block?.template || {}).forEach((day) => {
        exercises += Array.isArray(day?.exercises) ? day.exercises.length : 0;
      });
    });
    const blocks = data.blocks.length;
    lines.push(`${countLine(blocks, 'template block', 'template blocks')}, ${countLine(exercises, 'exercise', 'exercises')}`);
  }
  if (data.trainingMaxes !== undefined) {
    lines.push(countLine(Object.keys(data.trainingMaxes).length, 'training max', 'training maxes'));
  }
  if (data.personalRecords !== undefined) {
    lines.push(countLine(Object.keys(data.personalRecords).length, 'personal record', 'personal records'));
  } else if (data.workoutLogs !== undefined) {
    lines.push('personal records will be recalculated from workouts');
  }
  if (data.currentBlock !== undefined) {
    lines.push(`current cycle ${data.currentBlock}`);
  }
  return lines;
}

function validatePerformedExercises(list, label) {
  for (let i = 0; i < list.length; i += 1) {
    const ex = list[i];
    if (!isPlainObject(ex)) return `Invalid backup: ${label} exercise ${i + 1} must be an object.`;
    if (ex.name !== undefined && typeof ex.name !== 'string') {
      return `Invalid backup: ${label} exercise ${i + 1} name must be text.`;
    }
    if (!Array.isArray(ex.sets)) return `Invalid backup: ${label} exercise ${i + 1} needs a sets list.`;
    for (let s = 0; s < ex.sets.length; s += 1) {
      if (!isPlainObject(ex.sets[s])) {
        return `Invalid backup: ${label} exercise ${i + 1} set ${s + 1} must be an object.`;
      }
    }
  }
  return null;
}

function validateLogs(logs) {
  if (!isPlainObject(logs)) return 'Invalid backup: workoutLogs must be an object.';
  if (badKey(logs)) return 'Invalid backup: workoutLogs contains a key that cannot be imported.';
  for (const [key, log] of Object.entries(logs)) {
    if (!LOG_KEY.test(key)) return `Invalid backup: workout log key "${key}" is not a block-week-day slot.`;
    if (!isPlainObject(log)) return `Invalid backup: workout "${key}" must be an object.`;
    if (!Array.isArray(log.exercises)) return `Invalid backup: workout "${key}" needs an exercises list.`;
    const exErr = validatePerformedExercises(log.exercises, `workout "${key}"`);
    if (exErr) return exErr;
    if (log.date !== undefined && typeof log.date !== 'string') {
      return `Invalid backup: workout "${key}" date must be text.`;
    }
    if (log.prsHit !== undefined && !isFiniteNumber(log.prsHit)) {
      return `Invalid backup: workout "${key}" prsHit must be a number.`;
    }
    if (log.durationSeconds !== undefined && !isFiniteNumber(log.durationSeconds)) {
      return `Invalid backup: workout "${key}" durationSeconds must be a number.`;
    }
  }
  return null;
}

function validateBlocks(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return 'Invalid backup: blocks must be a non-empty list.';
  }
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const label = `block ${i + 1}`;
    if (!isPlainObject(block)) return `Invalid backup: ${label} must be an object.`;
    if (!isPlainObject(block.template)) return `Invalid backup: ${label} needs a template object.`;
    if (block.weeks !== undefined && !isPositiveInt(block.weeks)) {
      return `Invalid backup: ${label} weeks must be a whole number of 1 or more.`;
    }
    if (block.name !== undefined && typeof block.name !== 'string') {
      return `Invalid backup: ${label} name must be text.`;
    }
    if (block.id !== undefined && !isFiniteNumber(block.id)) {
      return `Invalid backup: ${label} id must be a number.`;
    }
    if (badKey(block.template)) return 'Invalid backup: a template contains a key that cannot be imported.';
    for (const [day, dayData] of Object.entries(block.template)) {
      if (!DAY_SET.has(day)) return `Invalid backup: template day "${day}" is not a weekday.`;
      if (!isPlainObject(dayData)) return `Invalid backup: template ${day} must be an object.`;
      if (!Array.isArray(dayData.exercises)) return `Invalid backup: template ${day} needs an exercises list.`;
      if (dayData.name !== undefined && typeof dayData.name !== 'string') {
        return `Invalid backup: template ${day} name must be text.`;
      }
      for (let n = 0; n < dayData.exercises.length; n += 1) {
        const ex = dayData.exercises[n];
        if (!isPlainObject(ex)) return `Invalid backup: template ${day} exercise ${n + 1} must be an object.`;
        if (ex.name !== undefined && typeof ex.name !== 'string') {
          return `Invalid backup: template ${day} exercise ${n + 1} name must be text.`;
        }
        if (ex.weeklyProgression !== undefined && !Array.isArray(ex.weeklyProgression)) {
          return `Invalid backup: template ${day} exercise ${n + 1} weekly progression must be a list.`;
        }
      }
    }
  }
  return null;
}

function validateSnapshot(snap, cycleKey) {
  if (!isPlainObject(snap)) return `Invalid backup: cycle ${cycleKey} trainingMaxSnapshot must be an object.`;
  if (badKey(snap)) return `Invalid backup: cycle ${cycleKey} trainingMaxSnapshot contains a key that cannot be imported.`;
  for (const [name, row] of Object.entries(snap)) {
    if (!isPlainObject(row)) return `Invalid backup: cycle ${cycleKey} snapshot for "${name}" must be an object.`;
    for (const field of ['true1RM', 'trainingMax', 'trainingMaxPercent']) {
      if (row[field] !== undefined && !isFiniteNumber(row[field])) {
        return `Invalid backup: cycle ${cycleKey} snapshot for "${name}" has non-numeric ${field}.`;
      }
    }
  }
  return null;
}

function validatePlans(plans, cycleKey) {
  if (!isPlainObject(plans)) return `Invalid backup: cycle ${cycleKey} plans must be an object.`;
  if (badKey(plans)) return `Invalid backup: cycle ${cycleKey} plans contains a key that cannot be imported.`;
  for (const [key, plan] of Object.entries(plans)) {
    if (!PLAN_KEY.test(key)) {
      return `Invalid backup: plan key "${key}" on cycle ${cycleKey} is not a week-day slot.`;
    }
    if (!isPlainObject(plan)) return `Invalid backup: plan "${key}" on cycle ${cycleKey} must be an object.`;
    if (!Array.isArray(plan.exercises)) {
      return `Invalid backup: plan "${key}" on cycle ${cycleKey} needs an exercises list.`;
    }
    if (!isFiniteNumber(plan.savedAt)) {
      return `Invalid backup: plan "${key}" on cycle ${cycleKey} needs a savedAt time.`;
    }
    const exErr = validatePerformedExercises(plan.exercises, `plan "${key}"`);
    if (exErr) return exErr;
  }
  return null;
}

function validateBlockMetadata(meta) {
  if (!isPlainObject(meta)) return 'Invalid backup: blockMetadata must be an object.';
  if (badKey(meta)) return 'Invalid backup: blockMetadata contains a key that cannot be imported.';
  for (const [key, entry] of Object.entries(meta)) {
    if (!BLOCK_KEY.test(key)) return `Invalid backup: cycle key "${key}" must be a block number.`;
    if (!isPlainObject(entry)) return `Invalid backup: cycle ${key} must be an object.`;
    if (entry.name !== undefined && typeof entry.name !== 'string') {
      return `Invalid backup: cycle ${key} name must be text.`;
    }
    if (entry.startDate !== undefined && typeof entry.startDate !== 'string') {
      return `Invalid backup: cycle ${key} startDate must be text.`;
    }
    if (entry.currentWeek !== undefined && !isPositiveInt(entry.currentWeek)) {
      return `Invalid backup: cycle ${key} currentWeek must be a whole number of 1 or more.`;
    }
    if (entry.trainingMaxSnapshot !== undefined) {
      const snapErr = validateSnapshot(entry.trainingMaxSnapshot, key);
      if (snapErr) return snapErr;
    }
    if (entry.plans !== undefined) {
      const planErr = validatePlans(entry.plans, key);
      if (planErr) return planErr;
    }
  }
  return null;
}

function validateTrainingMaxes(tms) {
  if (!isPlainObject(tms)) return 'Invalid backup: trainingMaxes must be an object.';
  if (badKey(tms)) return 'Invalid backup: trainingMaxes contains a key that cannot be imported.';
  for (const [name, tm] of Object.entries(tms)) {
    if (!isPlainObject(tm)) return `Invalid backup: training max "${name}" must be an object.`;
    for (const field of ['true1RM', 'trainingMax', 'trainingMaxPercent']) {
      if (!isFiniteNumber(tm[field])) {
        return `Invalid backup: training max "${name}" needs a numeric ${field}.`;
      }
    }
    if (tm.auto !== undefined && typeof tm.auto !== 'boolean') {
      return `Invalid backup: training max "${name}" auto flag must be true or false.`;
    }
    if (tm.history !== undefined && !Array.isArray(tm.history)) {
      return `Invalid backup: training max "${name}" history must be a list.`;
    }
    if (tm.lastUpdated !== undefined && typeof tm.lastUpdated !== 'string') {
      return `Invalid backup: training max "${name}" lastUpdated must be text.`;
    }
  }
  return null;
}

function validatePersonalRecords(prs) {
  if (!isPlainObject(prs)) return 'Invalid backup: personalRecords must be an object.';
  if (badKey(prs)) return 'Invalid backup: personalRecords contains a key that cannot be imported.';
  for (const [name, pr] of Object.entries(prs)) {
    if (!isPlainObject(pr)) return `Invalid backup: personal record "${name}" must be an object.`;
    if (badKey(pr)) return `Invalid backup: personal record "${name}" contains a key that cannot be imported.`;
  }
  return null;
}

// Returns { ok: true, counts } or { ok: false, error }. Does not copy or modify `data`.
export function validateBackup(data) {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'Invalid backup: the file is not a JSON object.' };
  }
  if (data.version !== undefined && data.version !== BACKUP_VERSION) {
    return { ok: false, error: 'Invalid backup: this file is not a version 2.1 backup.' };
  }
  if (!DATA_KEYS.some((key) => data[key] !== undefined)) {
    return { ok: false, error: 'Invalid backup: the file has no workout data.' };
  }
  if (data.exportDate !== undefined && typeof data.exportDate !== 'string') {
    return { ok: false, error: 'Invalid backup: exportDate must be text.' };
  }

  const checks = [
    data.workoutLogs !== undefined ? validateLogs(data.workoutLogs) : null,
    data.blocks !== undefined ? validateBlocks(data.blocks) : null,
    data.blockMetadata !== undefined ? validateBlockMetadata(data.blockMetadata) : null,
    data.currentBlock !== undefined && !isPositiveInt(data.currentBlock)
      ? 'Invalid backup: currentBlock must be a whole number of 1 or more.'
      : null,
    data.trainingMaxes !== undefined ? validateTrainingMaxes(data.trainingMaxes) : null,
    data.personalRecords !== undefined ? validatePersonalRecords(data.personalRecords) : null,
  ];
  const error = checks.find(Boolean);
  if (error) return { ok: false, error };
  return { ok: true, counts: summarizeBackup(data) };
}

// Week stored on the active cycle. Restoring it keeps the week effect from rewriting metadata.
export function currentWeekFromBackup(data) {
  const week = data?.blockMetadata?.[data?.currentBlock]?.currentWeek;
  return isPositiveInt(week) ? week : null;
}

// Same object the Export button writes. `exportDate` is the only field that changes between saves.
export function buildExportPayload(state, exportDate) {
  return {
    workoutLogs: state.workoutLogs ?? {},
    blocks: state.blocks ?? [],
    personalRecords: state.personalRecords ?? {},
    currentBlock: state.currentBlock ?? 1,
    blockMetadata: state.blockMetadata ?? {},
    trainingMaxes: state.trainingMaxes ?? {},
    exportDate,
    version: BACKUP_VERSION,
  };
}
