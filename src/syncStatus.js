// Header cloud-sync chip. Kept pure so the offline-vs-error split can be checked
// without rendering the app. The chip is one of: guest, synced, pending, error, signed-out.

export function syncMarkerFor(userId, marker) {
  return !!(userId && typeof marker === 'string' && marker.startsWith(`${userId}|`));
}

// postgrest-js turns a failed fetch into { message: "TypeError: Failed to fetch", code: "" }.
// A real rejection from PostgREST includes a code (PGRST116, 23505, 57014, ...).
// Offline stays Pending so a reconnect can retry. A code is Error.
export function isOfflineSyncError(error, onLine = true) {
  if (onLine === false) return true;
  const code = error && error.code;
  if (typeof code === 'string' && code.length > 0) return false;
  if (typeof code === 'number') return false;
  const name = String((error && error.name) || '');
  const message = String((error && error.message) || '');
  if (name === 'TypeError' || name === 'AbortError' || name === 'NetworkError') return true;
  return /failed to fetch|networkerror|load failed|offline|internet disconnected|network request failed/i.test(message);
}

export function syncChipStatus({ userId, sessionEnded, phase, marker }) {
  if (!userId) return sessionEnded ? 'signed-out' : 'guest';
  if (phase === 'error') return 'error';
  if (phase === 'pending' || syncMarkerFor(userId, marker)) return 'pending';
  return 'synced';
}
