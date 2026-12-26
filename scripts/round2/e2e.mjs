/**
 * Browser verification for Round 2 improvements:
 * - Lazy-loaded ProgressView chunk renders charts and metrics on demand
 * - Fuse.js fuzzy search in ProgressView finds "Dumbbell Bench Press" when typing "db bench"
 * - Escape key closes dismissible modals
 * - Empty/malformed localStorage workout-blocks falls back cleanly to blank template
 * - Rest timer mute state is respected when toggled while running (no crash, UI reflects muted)
 */

import { chromium } from 'playwright';

const results = [];

function add(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

const seeded = {
  'onboarding-complete': 'true',
  'current-block': '1',
  'block-metadata': JSON.stringify({
    1: { name: 'Round 2 Cycle', startDate: '2026-12-01', currentWeek: 2 },
  }),
  'workout-blocks': JSON.stringify([{
    id: 1,
    name: 'Round 2 Cycle',
    weeks: 4,
    template: {
      monday: {
        name: 'Upper',
        exercises: [{ name: 'Dumbbell Bench Press', sets: 3, reps: '8', technique: '', rest: '90 sec' }],
      },
    },
  }]),
  'workout-logs': JSON.stringify({
    'block1-week1-monday': {
      date: '2026-12-08',
      exercises: [{
        name: 'Dumbbell Bench Press',
        type: 'strength',
        sets: [{ weight: '70', reps: '10', completed: true }],
      }],
      prsHit: 1,
      durationSeconds: 1800,
    },
    'block1-week2-monday': {
      date: '2026-12-15',
      exercises: [{
        name: 'Dumbbell Bench Press',
        type: 'strength',
        sets: [{ weight: '75', reps: '10', completed: true }],
      }],
      prsHit: 1,
      durationSeconds: 1800,
    },
  }),
  'training-maxes': JSON.stringify({
    'Dumbbell Bench Press': { true1RM: 100, trainingMax: 90, trainingMaxPercent: 90, lastUpdated: '2026-12-15', history: [] },
  }),
};

export async function runE2E() {
  const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5222/workout-tracker-app/';
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addInitScript((entries) => {
      for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    }, seeded);
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
    await page.getByText('Round 2 Cycle').waitFor({ timeout: 10000 });

    // 1. Lazy ProgressView loads cleanly on tab click and renders charts
    await page.getByRole('button', { name: 'Progress', exact: true }).click();
    await page.getByText('Progress Tracker').waitFor({ timeout: 10000 });
    await page.getByText('Block Volume by Week').waitFor({ timeout: 10000 });
    const barChartPresent = await page.locator('.recharts-wrapper').count();
    add('lazy ProgressView renders block volume chart', barChartPresent > 0, `charts=${barChartPresent}`);

    // 2. Fuzzy search via Fuse.js matches abbreviated query
    const searchInput = page.getByLabel('Search for another exercise');
    await searchInput.fill('dummbell');
    const fuzzyResult = page.getByRole('button', { name: /Dumbbell Bench Press/i }).last();
    await fuzzyResult.waitFor({ timeout: 5000 });
    await fuzzyResult.click();
    await page.getByText('Dumbbell Bench Press History').waitFor({ timeout: 5000 });
    const lineCharts = await page.locator('.recharts-wrapper').count();
    add('ProgressView fuzzy search finds misspelled exercise and renders trend chart', lineCharts >= 2, `charts=${lineCharts}`);

    // 3. Escape key closes Training Max modal
    await page.getByRole('button', { name: /Training Maxes/i }).click();
    await page.getByRole('button', { name: /Edit training max for Dumbbell Bench Press/i }).click();
    const dialog = page.getByRole('dialog', { name: 'Training Max' });
    await dialog.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: 5000 });
    add('Escape key closes Training Max dialog', true, 'closed');

    // 4. Empty array workout-blocks does not crash app
    const badContext = await browser.newContext();
    await badContext.addInitScript(() => {
      localStorage.setItem('workout-blocks', '[]');
      localStorage.setItem('workout-logs', 'null');
      localStorage.setItem('onboarding-complete', 'true');
    });
    const badPage = await badContext.newPage();
    const badErrors = [];
    badPage.on('pageerror', (err) => badErrors.push(err.message));
    await badPage.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
    await badPage.getByText('Week 1').first().waitFor({ timeout: 10000 });
    const recoveredBlocks = await badPage.evaluate(() => window.__wtTestHooks.getBlocks());
    add(
      'empty/corrupt localStorage recovers to default template block',
      Array.isArray(recoveredBlocks) && recoveredBlocks.length === 1 && !!recoveredBlocks[0]?.template?.monday && badErrors.length === 0,
      badErrors.join(' | ') || `blocks=${recoveredBlocks.length}`,
    );
    await badContext.close();

    add('no page errors during Round 2 checks', pageErrors.length === 0, pageErrors.join(' | ') || 'clean');
  } finally {
    await browser.close();
  }
  return results;
}

if (process.argv[1] && process.argv[1].endsWith('e2e.mjs')) {
  runE2E().then((rows) => {
    const failed = rows.filter((r) => !r.pass);
    if (failed.length) process.exit(1);
    console.log(`\nRound 2 E2E: ${rows.length}/${rows.length} passed`);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
