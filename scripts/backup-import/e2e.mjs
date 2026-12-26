/**
 * Browser pass for safe backup import.
 * Requires a dev server with VITE_TEST_HOOKS=1. VERIFY_BASE_URL sets the origin.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium } from 'playwright';
import { artifactsDir } from '../lib/test-server.mjs';
import { canon, legacyBackup, planKeys, realisticBackup, storageFor } from './fixture.mjs';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5219/workout-tracker-app/';
const artifacts = artifactsDir('backup-import');

function writeJson(name, value) {
  const file = path.join(os.tmpdir(), name);
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  fs.writeFileSync(file, text);
  return file;
}

function fingerprint(fp) {
  const payload = JSON.parse(JSON.stringify(fp.payload));
  delete payload.exportDate;
  return JSON.stringify({ ...fp, payload });
}

async function newPage(storage) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  if (storage) {
    await context.addInitScript((entries) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, storage);
  }
  const page = await context.newPage();
  const dialogs = [];
  const pageErrors = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    dialog.dismiss();
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  return { browser, page, dialogs, pageErrors };
}

async function waitForApp(page) {
  await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const text = document.body?.innerText || '';
    return !text.includes('Syncing your workouts') && !text.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.waitForFunction(() => window.__wtTestHooks?.getExportPayload, { timeout: 10000 });
}

async function stableFingerprint(page) {
  let last = '';
  let same = 0;
  let latest = null;
  for (let i = 0; i < 25; i += 1) {
    latest = await page.evaluate(() => ({
      payload: window.__wtTestHooks.getExportPayload(),
      pre: window.__wtTestHooks.readPreImportBackup(),
      logs: localStorage.getItem('workout-logs'),
      blocks: localStorage.getItem('workout-blocks'),
      meta: localStorage.getItem('block-metadata'),
      tms: localStorage.getItem('training-maxes'),
      prs: localStorage.getItem('personal-records'),
      block: localStorage.getItem('current-block'),
      week: localStorage.getItem('current-week'),
    }));
    const text = fingerprint(latest);
    if (text === last) {
      same += 1;
      if (same >= 2) return latest;
    } else {
      same = 0;
      last = text;
    }
    await page.waitForTimeout(200);
  }
  throw new Error('app data did not settle');
}

async function openTemplateImport(page) {
  await page.getByRole('button', { name: 'Template', exact: true }).click();
  const input = page.locator('label', { hasText: 'Import Backup' }).locator('input[type="file"]');
  await input.waitFor({ state: 'attached' });
  return input;
}

const results = [];

function add(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

export async function runE2E() {
  fs.mkdirSync(artifacts, { recursive: true });
  await runSeeded();
  await runOnboarding();
  return results;
}

async function runSeeded() {
  const { browser, page, dialogs, pageErrors } = await newPage(storageFor(realisticBackup()));
  try {
    await waitForApp(page);
    await page.getByText('Spring Strength').waitFor({ timeout: 10000 });
    const before = await stableFingerprint(page);
    const beforeCanon = canon(before.payload);
    add('seeded app settles with the spring cycle', beforeCanon.includes('Spring Strength'), 'cycle present');

    const malformed = [
      ['not-json.json', '{', 'Could not read that file as JSON.'],
      ['array.json', '[]', 'not a JSON object'],
      ['logs-array.json', JSON.stringify({ workoutLogs: [] }), 'workoutLogs must be an object'],
      ['bad-plan-key.json', JSON.stringify({
        blockMetadata: { 1: { plans: { monday: { exercises: [], savedAt: 1 } } } },
      }), 'not a week-day slot'],
      ['bad-block.json', JSON.stringify({ blocks: {} }), 'blocks must be a non-empty list'],
      ['bad-current-block.json', JSON.stringify({ currentBlock: '2', workoutLogs: {} }), 'currentBlock'],
      ['empty-plans.json', JSON.stringify({
        blockMetadata: { 1: { plans: { 'week1-monday': { exercises: 'nope', savedAt: 1 } } } },
      }), 'exercises list'],
    ];

    const input = await openTemplateImport(page);
    for (const [name, body, snippet] of malformed) {
      const file = writeJson(name, body);
      await input.setInputFiles(file);
      const alert = page.getByRole('alert').filter({ hasText: snippet });
      await alert.waitFor({ timeout: 5000 });
      const message = await alert.innerText();
      const after = await stableFingerprint(page);
      const reviewOpen = await page.getByTestId('import-review').count();
      const ok = message.includes(snippet)
        && fingerprint(after) === fingerprint(before)
        && after.pre == null
        && reviewOpen === 0;
      add(`rejects ${name} without touching data`, ok, ok ? message.replace(/\s+/g, ' ') : `msg=${message} review=${reviewOpen} pre=${after.pre} same=${fingerprint(after) === fingerprint(before)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'import-rejected.png') });

    const cancelFile = writeJson('cancel-me.json', {
      ...realisticBackup(),
      blockMetadata: {
        ...realisticBackup().blockMetadata,
        2: { ...realisticBackup().blockMetadata[2], name: 'Should Not Apply' },
      },
    });
    await input.setInputFiles(cancelFile);
    await page.getByTestId('import-review').waitFor({ timeout: 5000 });
    await page.getByTestId('import-cancel').click();
    await page.getByTestId('import-review').waitFor({ state: 'hidden', timeout: 5000 });
    const afterCancel = await stableFingerprint(page);
    add(
      'cancel leaves current data in place',
      fingerprint(afterCancel) === fingerprint(before) && afterCancel.pre == null,
      afterCancel.pre ? 'pre-import backup was written' : 'no backup written',
    );

    const roundTripFile = writeJson('round-trip-backup.json', before.payload);
    await input.setInputFiles(roundTripFile);
    const review = page.getByTestId('import-review');
    await review.waitFor({ timeout: 5000 });
    const reviewText = await review.innerText();
    const countsOk = ['workout', 'training cycle', 'plan', 'template block', 'training max', 'personal record', 'current cycle']
      .every((bit) => reviewText.toLowerCase().includes(bit));
    add('confirm dialog lists counts', countsOk, reviewText.replace(/\s+/g, ' ').slice(0, 240));
    await page.screenshot({ path: path.join(artifacts, 'import-confirm.png') });

    const downloadPromise = page.waitForEvent('download', { timeout: 8000 });
    await page.getByTestId('import-confirm').click();
    const download = await downloadPromise;
    const downloadName = download.suggestedFilename();
    const downloadPath = path.join(os.tmpdir(), downloadName);
    await download.saveAs(downloadPath);
    const downloaded = JSON.parse(fs.readFileSync(downloadPath, 'utf8'));
    await page.getByRole('status').getByText('Backup imported').waitFor({ timeout: 5000 });
    const afterImport = await stableFingerprint(page);

    const stored = JSON.parse(afterImport.pre);
    const backupMatches = canon(downloaded) === beforeCanon && canon(stored) === beforeCanon;
    const roundTrip = canon(afterImport.payload) === beforeCanon;
    const keys = planKeys(afterImport.payload).join(',');
    const waves = JSON.stringify(
      afterImport.payload.blocks[0].template.monday.exercises[0].weeklyProgression.map((row) => row.percentage),
    );
    const bench = afterImport.payload.trainingMaxes['Bench Press'];
    const mathUntouched = bench.true1RM === 300 && bench.trainingMax === 111 && bench.trainingMaxPercent === 90 && !bench.auto;
    add(
      'pre-import backup matches the data that was replaced',
      backupMatches && downloadName.startsWith('workout-tracker-pre-import-') && downloaded.version === '2.1',
      downloadName,
    );
    add(
      'real backup round-trips identical apart from exportDate',
      roundTrip && keys.includes('2/week1-tuesday') && keys.includes('2/week6-saturday') && waves === '[72,76,80,65]' && mathUntouched && afterImport.payload.version === '2.1',
      `keys=${keys} waves=${waves} tm=${bench.trainingMax} version=${afterImport.payload.version}`,
    );

    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    const planned = await page.getByText('Planned', { exact: true }).count();
    const cycleVisible = await page.getByText('Spring Strength').count();
    add('planned tag and cycle name still render after import', planned > 0 && cycleVisible > 0, `planned=${planned}`);
    await page.screenshot({ path: path.join(artifacts, 'import-after-calendar.png') });

    const lingering = page.getByTestId('import-notice').getByTitle('Dismiss');
    if (await lingering.count()) await lingering.click();

    const legacyFile = writeJson('legacy-backup.json', legacyBackup());
    const legacyInput = await openTemplateImport(page);
    await legacyInput.setInputFiles(legacyFile);
    await page.getByTestId('import-review').getByText('personal records will be recalculated from workouts').waitFor({ timeout: 5000 });
    const legacyDownload = page.waitForEvent('download', { timeout: 8000 });
    await page.getByTestId('import-confirm').click();
    await legacyDownload;
    await page.getByRole('status').getByText('Backup imported').waitFor({ timeout: 5000 });
    await page.waitForFunction(() => window.__wtTestHooks.getPersonalRecords()?.['Bench Press'], { timeout: 5000 });
    const legacyPayload = await page.evaluate(() => window.__wtTestHooks.getExportPayload());
    add(
      'older backup without personal records rebuilds them',
      !!legacyPayload.personalRecords['Bench Press'] && legacyPayload.blockMetadata['1']?.name === 'Legacy',
      legacyPayload.blockMetadata['1']?.name || 'missing cycle',
    );

    add('no browser alert or page error', dialogs.length === 0 && pageErrors.length === 0, [...dialogs, ...pageErrors].join(' | ') || 'clean');
  } finally {
    await browser.close();
  }
}

async function runOnboarding() {
  const { browser, page, dialogs, pageErrors } = await newPage(null);
  try {
    await waitForApp(page);
    await page.getByText('Welcome to Workout Tracker').waitFor({ timeout: 10000 });
    const before = await stableFingerprint(page);
    const input = page.locator('label', { hasText: 'Import a backup' }).locator('input[type="file"]');
    await input.setInputFiles(writeJson('onboarding-bad.json', '{'));
    const alert = page.getByRole('alert');
    await alert.waitFor({ timeout: 5000 });
    const message = await alert.innerText();
    const afterBad = await stableFingerprint(page);
    const stillWelcome = await page.getByText('Welcome to Workout Tracker').count();
    add(
      'onboarding rejects a bad file and stays open',
      message.includes('Could not read that file as JSON.') && fingerprint(afterBad) === fingerprint(before) && stillWelcome > 0 && afterBad.pre == null,
      message.replace(/\s+/g, ' '),
    );

    await input.setInputFiles(writeJson('onboarding-good.json', realisticBackup()));
    await page.getByTestId('import-review').waitFor({ timeout: 5000 });
    await page.getByText('2 plans').waitFor();
    const downloadPromise = page.waitForEvent('download', { timeout: 8000 });
    await page.getByTestId('import-confirm').click();
    await downloadPromise;
    await page.getByRole('status').getByText('Backup imported').waitFor({ timeout: 5000 });
    await page.getByText('Welcome to Workout Tracker').waitFor({ state: 'hidden', timeout: 5000 });
    const after = await stableFingerprint(page);
    const keys = planKeys(after.payload);
    add(
      'onboarding import applies the file and backs up the empty app first',
      keys.includes('2/week1-tuesday')
        && keys.includes('2/week6-saturday')
        && after.payload.blockMetadata['2']?.name === 'Spring Strength'
        && Object.keys(JSON.parse(after.pre).workoutLogs || {}).length === 0,
      keys.join(','),
    );
    add('onboarding path uses no browser alert', dialogs.length === 0 && pageErrors.length === 0, [...dialogs, ...pageErrors].join(' | ') || 'clean');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith('e2e.mjs')) {
  runE2E().then((rows) => {
    const failed = rows.filter((row) => !row.pass);
    if (failed.length) process.exit(1);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
