// localStorage helpers kept outside App.jsx so draft, sync-pending, and week-mirror
// storage rules stay single-sourced and testable.

export const SYNC_PENDING_KEY = 'cloud-sync-pending';
export const DRAFT_RETENTION_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

// Scalar mirror of the active week, so the week survives even if block metadata is lost.
export const readWeekMirror = (blockNum) => {
  try {
    const raw = JSON.parse(localStorage.getItem('current-week') || 'null');
    return raw && raw.block === blockNum ? raw.week : null;
  } catch {
    return null;
  }
};

// Marker for "this device committed something the cloud hasn't confirmed yet". Set when a
// logged-in user saves a workout, plan, import, rename, merge, delete, or cycle reset,
// cleared only after a successful upsert. Value is `${userId}|${timestamp}` so one
// account's marker never applies to another.
export const readSyncPending = () => {
  try {
    return localStorage.getItem(SYNC_PENDING_KEY);
  } catch {
    return null;
  }
};

export const markSyncPending = (userId) => {
  if (!userId) return;
  try {
    localStorage.setItem(SYNC_PENDING_KEY, nextSyncToken(userId));
  } catch {
    /* ignore quota errors */
  }
};

// Clear only if the marker is still the one that was current when the upload started: a save
// made while that request was in flight must keep its own marker.
export const clearSyncPending = (token) => {
  try {
    if (token && localStorage.getItem(SYNC_PENDING_KEY) === token) {
      localStorage.removeItem(SYNC_PENDING_KEY);
    }
  } catch {
    /* ignore */
  }
};

// Monotonic per-call sequence suffix so two saves in the same millisecond still produce distinct tokens.
let syncSeq = 0;
export const nextSyncToken = (userId, now = Date.now()) => {
  syncSeq += 1;
  return `${userId}|${now}|${syncSeq}`;
};

// Draft storage helpers (workout-drafts).
export const readDrafts = () => {
  try {
    const raw = localStorage.getItem('workout-drafts');
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

// Drop drafts older than 60 days while ignoring malformed entries safely.
export const pruneOldDrafts = (drafts, now = Date.now()) => {
  const cutoff = now - DRAFT_RETENTION_MS;
  const next = {};
  Object.entries(drafts || {}).forEach(([k, v]) => {
    if (v && typeof v === 'object' && typeof v.savedAt === 'number' && v.savedAt >= cutoff) {
      next[k] = v;
    }
  });
  return next;
};

export const writeDraftsSafe = (drafts) => {
  try {
    localStorage.setItem('workout-drafts', JSON.stringify(drafts));
    return true;
  } catch {
    return false;
  }
};

const isPlainObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

// Returns true when a Supabase user_data row contains any real user data (logs, template
// exercises or named days, training maxes, PRs, or block metadata beyond an empty default).
export const hasNonEmptyCloudData = (data) => {
  if (!isPlainObj(data)) return false;

  if (isPlainObj(data.workout_logs) && Object.keys(data.workout_logs).length > 0) return true;

  if (Array.isArray(data.blocks)) {
    const hasTemplateContent = data.blocks.some((block) =>
      isPlainObj(block?.template) && Object.values(block.template).some((day) =>
        isPlainObj(day) && (
          (Array.isArray(day.exercises) && day.exercises.length > 0) ||
          (typeof day.name === 'string' && day.name.trim().length > 0)
        )
      )
    );
    if (hasTemplateContent) return true;
  }

  if (isPlainObj(data.training_maxes) && Object.keys(data.training_maxes).length > 0) return true;
  if (isPlainObj(data.personal_records) && Object.keys(data.personal_records).length > 0) return true;

  if (isPlainObj(data.block_metadata)) {
    const hasNonDefaultMeta = Object.entries(data.block_metadata).some(([key, meta]) => {
      if (!isPlainObj(meta)) return false;
      if (key !== '1') return true;
      const name = typeof meta.name === 'string' ? meta.name.trim() : '';
      const hasCustomName = name.length > 0 && name !== 'Block 1' && name !== 'Cycle 1';
      const hasPlans = isPlainObj(meta.plans) && Object.keys(meta.plans).length > 0;
      const hasSnapshot = isPlainObj(meta.trainingMaxSnapshot) && Object.keys(meta.trainingMaxSnapshot).length > 0;
      const advancedWeek = Number(meta.currentWeek) > 1;
      return hasCustomName || hasPlans || hasSnapshot || advancedWeek;
    });
    if (hasNonDefaultMeta) return true;
  }

  return false;
};

// Detects dynamic ES module chunk-load failures (offline at the gym, stale deploy hash, etc.)
export function isChunkLoadError(error) {
  const msg = String(error?.message || error || '');
  const name = String(error?.name || '');
  return name === 'ChunkLoadError'
    || /failed to fetch dynamically imported module|loading chunk \d+ failed|importing a module script failed|error loading dynamically imported module|unable to preload css/i.test(msg);
}

export const downloadJsonFile = (jsonString, filename) => {
  try {
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
};
