/**
 * Browser check: checking only a warmup must not zero the exercise volume.
 * Usage: VERIFY_BASE_URL=http://127.0.0.1:4173/workout-tracker-app/ node scripts/performed-sets/e2e.mjs
 */

import { chromium } from 'playwright';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:4173/workout-tracker-app/';

const storage = {
  'onboarding-complete': 'true',
  'current-block': '1',
  'current-week': JSON.stringify({ block: 1, week: 1 }),
  'workout-blocks': JSON.stringify([{
    id: 1,
    name: 'Cycle',
    weeks: 4,
    template: {
      monday: { name: 'Push', exercises: [{ name: 'Bench Press', sets: 3, reps: '5' }] },
      tuesday: { name: '', exercises: [] },
      wednesday: { name: '', exercises: [] },
      thursday: { name: '', exercises: [] },
      friday: { name: '', exercises: [] },
    },
  }]),
  'workout-logs': JSON.stringify({}),
  'personal-records': JSON.stringify({}),
  'block-metadata': JSON.stringify({
    1: { name: 'Cycle', startDate: '2026-12-01', currentWeek: 1 },
  }),
  'training-maxes': JSON.stringify({}),
};

async function fillSet(page, n, weight, reps) {
  await page.getByRole('textbox', { name: `Set ${n} weight` }).fill(String(weight));
  await page.getByRole('textbox', { name: `Set ${n} reps` }).fill(String(reps));
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript((entries) => {
  for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
}, storage);
const page = await context.newPage();

let failed = false;
try {
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.body?.innerText || '';
    return !el.includes('Syncing your workouts') && !el.includes('Checking sign-in');
  }, { timeout: 15000 });

  await page.getByText('Monday', { exact: false }).first().click();
  await page.getByRole('textbox', { name: 'Set 1 weight' }).waitFor({ timeout: 10000 });

  await fillSet(page, 1, 135, 5);
  await page.getByTitle('Mark as warmup set (excluded from volume and PRs)').first().click();
  await fillSet(page, 2, 185, 5);
  await fillSet(page, 3, 185, 5);
  await page.getByTitle('Mark set complete').first().click();

  const volumeVisible = await page.getByText('1,850 lb').waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  const logText = await page.evaluate(() => document.body.innerText);
  const volumeOk = volumeVisible && logText.includes('Current Volume:') && logText.includes('1,850 lb');
  console.log(`${volumeOk ? 'PASS' : 'FAIL'} log-volume-after-warmup-check: ${volumeOk ? '1850 lb' : logText.slice(0, 400)}`);
  if (!volumeOk) failed = true;

  await page.getByRole('button', { name: 'Save Workout' }).click();
  const continueBtn = page.getByRole('button', { name: 'Awesome! Continue' });
  await continueBtn.waitFor({ timeout: 5000 });
  await continueBtn.click();
  await page.getByRole('button', { name: 'Progress' }).click();
  await page.getByText('Volume (Block)').waitFor({ timeout: 5000 });
  const progressText = await page.evaluate(() => document.body.innerText);
  const blockVolumeOk = /Volume \(Block\)[\s\S]*1,850/.test(progressText);
  console.log(`${blockVolumeOk ? 'PASS' : 'FAIL'} progress-block-volume: ${blockVolumeOk ? '1850' : progressText.slice(0, 400)}`);
  if (!blockVolumeOk) failed = true;

  const logs = await page.evaluate(() => JSON.parse(localStorage.getItem('workout-logs') || '{}'));
  const saved = logs['block1-week1-monday'];
  const warmupSaved = saved?.exercises?.[0]?.sets?.[0]?.warmup === true
    && saved?.exercises?.[0]?.sets?.[0]?.completed === true;
  const workingUnchecked = saved?.exercises?.[0]?.sets?.[1]?.completed !== true;
  console.log(`${warmupSaved && workingUnchecked ? 'PASS' : 'FAIL'} saved-log-shape: warmupCompleted=${warmupSaved} workingUnchecked=${workingUnchecked}`);
  if (!warmupSaved || !workingUnchecked) failed = true;
} catch (err) {
  failed = true;
  console.error(`FAIL e2e: ${err.message}`);
} finally {
  await browser.close();
}

process.exit(failed ? 1 : 0);
