/**
 * Shape checks for backup import. Run: node scripts/backup-import/pure-checks.mjs
 */

import {
  buildExportPayload,
  currentWeekFromBackup,
  parseBackupText,
  summarizeBackup,
  validateBackup,
} from '../../src/backupImport.js';
import { canon, planKeys, realisticBackup } from './fixture.mjs';

const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function run(name, fn) {
  try {
    const detail = fn();
    results.push({ name, pass: true, detail: detail || '' });
    console.log(`PASS ${name}${detail ? `: ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, pass: false, detail: e.message });
    console.error(`FAIL ${name}: ${e.message}`);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const base = realisticBackup();

run('accepts a version 2.1 backup and counts what is in it', () => {
  const result = validateBackup(base);
  assert(result.ok, result.error || 'expected ok');
  assert(result.counts.includes('1 workout'), result.counts.join(' | '));
  assert(result.counts.includes('2 training cycles'), result.counts.join(' | '));
  assert(result.counts.includes('2 plans'), result.counts.join(' | '));
  assert(result.counts.includes('1 template block, 2 exercises'), result.counts.join(' | '));
  assert(result.counts.includes('1 training max'), result.counts.join(' | '));
  assert(result.counts.includes('1 personal record'), result.counts.join(' | '));
  assert(result.counts.includes('current cycle 2'), result.counts.join(' | '));
  return result.counts.join(', ');
});

run('does not mutate the file or its plan keys', () => {
  const data = clone(base);
  const before = JSON.stringify(data);
  const keysBefore = planKeys(data);
  validateBackup(data);
  assert(JSON.stringify(data) === before, 'validateBackup changed the object');
  assert(JSON.stringify(planKeys(data)) === JSON.stringify(keysBefore), 'plan keys changed');
  assert(keysBefore.includes('2/week1-tuesday') && keysBefore.includes('2/week6-saturday'), keysBefore.join(','));
  return keysBefore.join(', ');
});

run('leaves a training max that is not 90 percent of the 1RM alone', () => {
  const data = clone(base);
  const result = validateBackup(data);
  assert(result.ok, result.error || 'expected ok');
  assert(data.trainingMaxes['Bench Press'].true1RM === 300, 'true1RM changed');
  assert(data.trainingMaxes['Bench Press'].trainingMax === 111, 'trainingMax was recomputed');
  assert(data.trainingMaxes['Bench Press'].trainingMaxPercent === 90, 'percent changed');
  const waves = data.blocks[0].template.monday.exercises[0].weeklyProgression.map((row) => row.percentage);
  assert(JSON.stringify(waves) === JSON.stringify([72, 76, 80, 65]), JSON.stringify(waves));
  return 'TM 300 -> 111 kept, waves 72/76/80/65 kept';
});

run('round-trips a backup apart from exportDate', () => {
  const state = {
    workoutLogs: base.workoutLogs,
    blocks: base.blocks,
    personalRecords: base.personalRecords,
    currentBlock: base.currentBlock,
    blockMetadata: base.blockMetadata,
    trainingMaxes: base.trainingMaxes,
  };
  const first = buildExportPayload(state, '2026-03-02T15:00:00.000Z');
  const parsed = JSON.parse(JSON.stringify(first));
  const result = validateBackup(parsed);
  assert(result.ok, result.error || 're-parsed backup was rejected');
  const week = currentWeekFromBackup(parsed);
  assert(week === 1, `expected week 1, got ${week}`);
  let metadata = parsed.blockMetadata;
  const entry = metadata[parsed.currentBlock];
  if (entry.currentWeek !== week) {
    metadata = { ...metadata, [parsed.currentBlock]: { ...entry, currentWeek: week } };
  }
  const second = buildExportPayload({
    workoutLogs: parsed.workoutLogs,
    blocks: parsed.blocks,
    personalRecords: parsed.personalRecords,
    currentBlock: parsed.currentBlock,
    blockMetadata: metadata,
    trainingMaxes: parsed.trainingMaxes,
  }, '2026-12-13T18:00:00.000Z');
  assert(first.exportDate !== second.exportDate, 'export dates should differ');
  assert(canon(first) === canon(second), 'payloads differ after dropping exportDate');
  assert(second.version === '2.1', second.version);
  assert(JSON.stringify(planKeys(first)) === JSON.stringify(planKeys(second)), 'plan keys changed on round trip');
  return 'identical apart from exportDate';
});

run('accepts a missing version and says personal records will be recalculated', () => {
  const data = clone(base);
  delete data.version;
  delete data.personalRecords;
  delete data.exportDate;
  const result = validateBackup(data);
  assert(result.ok, result.error || 'expected ok');
  assert(result.counts.includes('personal records will be recalculated from workouts'), result.counts.join(' | '));
  return 'legacy file accepted';
});

run('strips a BOM before parsing', () => {
  const parsed = parseBackupText(`\uFEFF${JSON.stringify({ workoutLogs: {}, version: '2.1' })}`);
  assert(!parsed.error, parsed.error || 'parse failed');
  const result = validateBackup(parsed.parsed);
  assert(result.ok, result.error || 'expected ok');
  return 'BOM accepted';
});

const rejected = [
  ['not json', '{', 'Could not read that file as JSON.'],
  ['array root', '[]', 'not a JSON object'],
  ['null root', 'null', 'not a JSON object'],
  ['empty object', '{}', 'no workout data'],
  ['wrong version', JSON.stringify({ version: '9', workoutLogs: {} }), 'not a version 2.1 backup'],
  ['workoutLogs array', JSON.stringify({ workoutLogs: [] }), 'workoutLogs must be an object'],
  ['bad log key', JSON.stringify({ workoutLogs: { monday: { exercises: [] } } }), 'not a block-week-day slot'],
  ['log exercises not a list', JSON.stringify({ workoutLogs: { 'block1-week1-monday': { exercises: {} } } }), 'exercises list'],
  ['blocks object', JSON.stringify({ blocks: {} }), 'blocks must be a non-empty list'],
  ['blocks empty', JSON.stringify({ blocks: [] }), 'blocks must be a non-empty list'],
  ['block missing template', JSON.stringify({ blocks: [{ name: 'X' }] }), 'template object'],
  ['template exercises not a list', JSON.stringify({ blocks: [{ template: { monday: { exercises: {} } } }] }), 'exercises list'],
  ['unknown template day', JSON.stringify({ blocks: [{ template: { funday: { name: '', exercises: [] } } }] }), 'not a weekday'],
  ['blockMetadata array', JSON.stringify({ blockMetadata: [] }), 'blockMetadata must be an object'],
  ['cycle key', JSON.stringify({ blockMetadata: { abc: {} } }), 'cycle key'],
  ['cycle entry not an object', JSON.stringify({ blockMetadata: { 1: 'nope' } }), 'must be an object'],
  ['plans array', JSON.stringify({ blockMetadata: { 1: { plans: [] } } }), 'plans must be an object'],
  ['plan key', JSON.stringify({ blockMetadata: { 1: { plans: { monday: { exercises: [], savedAt: 1 } } } } }), 'not a week-day slot'],
  ['plan exercises', JSON.stringify({ blockMetadata: { 1: { plans: { 'week1-monday': { exercises: 'x', savedAt: 1 } } } } }), 'exercises list'],
  ['plan savedAt', JSON.stringify({ blockMetadata: { 1: { plans: { 'week1-monday': { exercises: [], savedAt: 'today' } } } } }), 'savedAt'],
  ['currentBlock zero', JSON.stringify({ currentBlock: 0, workoutLogs: {} }), 'currentBlock'],
  ['currentBlock fraction', JSON.stringify({ currentBlock: 1.5, workoutLogs: {} }), 'currentBlock'],
  ['currentBlock string', JSON.stringify({ currentBlock: '2', workoutLogs: {} }), 'currentBlock'],
  ['trainingMaxes array', JSON.stringify({ trainingMaxes: [] }), 'trainingMaxes must be an object'],
  ['training max string', JSON.stringify({ trainingMaxes: { Bench: { true1RM: '300', trainingMax: 270, trainingMaxPercent: 90 } } }), 'numeric true1RM'],
  ['personalRecords array', JSON.stringify({ personalRecords: [] }), 'personalRecords must be an object'],
  ['personal record number', JSON.stringify({ personalRecords: { Bench: 100 } }), 'must be an object'],
  ['currentWeek zero', JSON.stringify({ blockMetadata: { 1: { currentWeek: 0 } } }), 'currentWeek'],
];

for (const [name, text, snippet] of rejected) {
  run(`rejects ${name}`, () => {
    const parsed = parseBackupText(text);
    const result = parsed.error
      ? { ok: false, error: parsed.error }
      : validateBackup(parsed.parsed);
    assert(!result.ok, 'malformed file was accepted');
    assert(!result.counts, 'rejected file still produced counts');
    assert(String(result.error).includes(snippet), `expected "${snippet}" in "${result.error}"`);
    return result.error;
  });
}

run('summarizeBackup matches validateBackup counts', () => {
  const result = validateBackup(base);
  assert(JSON.stringify(result.counts) === JSON.stringify(summarizeBackup(base)), 'counts diverged');
  return 'counts match';
});

const failed = results.filter((r) => !r.pass);
if (failed.length) {
  console.error(`\n${failed.length} pure check(s) failed.`);
  process.exit(1);
}
console.log(`\n${results.length} pure checks passed.`);
