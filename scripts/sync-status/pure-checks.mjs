/**
 * Offline vs API-error split for the header sync chip.
 * Run: node scripts/sync-status/pure-checks.mjs
 */

import { isOfflineSyncError, syncChipStatus, syncMarkerFor } from '../../src/syncStatus.js';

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

const userId = '11111111-1111-4111-8111-111111111111';
const marker = `${userId}|1700000000000`;

run('guest when nobody is signed in', () => {
  assert(syncChipStatus({ userId: null, sessionEnded: false, phase: 'idle', marker: null }) === 'guest', 'expected guest');
  return 'guest';
});

run('signed out wins over a stale error phase', () => {
  const status = syncChipStatus({ userId: null, sessionEnded: true, phase: 'error', marker });
  assert(status === 'signed-out', status);
  return status;
});

run('synced when the last upsert landed and nothing is waiting', () => {
  const status = syncChipStatus({ userId, sessionEnded: false, phase: 'synced', marker: null });
  assert(status === 'synced', status);
  return status;
});

run('pending from a committed save marker', () => {
  assert(syncMarkerFor(userId, marker), 'marker should match this user');
  assert(!syncMarkerFor('other-user', marker), 'another account must not see this marker');
  const status = syncChipStatus({ userId, sessionEnded: false, phase: 'idle', marker });
  assert(status === 'pending', status);
  return status;
});

run('error wins while a marker is still set', () => {
  const status = syncChipStatus({ userId, sessionEnded: false, phase: 'error', marker });
  assert(status === 'error', status);
  return status;
});

run('a failed fetch is offline, a PostgREST code is not', () => {
  const fetchError = { message: 'TypeError: Failed to fetch', code: '', details: '', hint: '' };
  assert(isOfflineSyncError(fetchError, true), 'empty code + Failed to fetch should stay pending');
  assert(isOfflineSyncError({ message: 'stubbed upsert failure' }, false), 'navigator offline stays pending');
  assert(!isOfflineSyncError({ code: '57014', message: 'stubbed upsert failure' }, true), 'API code is Error');
  assert(!isOfflineSyncError({ code: 'PGRST116', message: '0 rows' }, true), 'PGRST116 is not offline');
  return 'fetch pending, 57014 error';
});

const failed = results.filter(r => !r.pass);
if (failed.length) {
  console.error(`\n${failed.length} pure check(s) failed`);
  process.exit(1);
}
console.log(`\n${results.length} pure checks passed`);
