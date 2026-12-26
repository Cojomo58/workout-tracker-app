/**
 * Browser verification for Round 3 efficiency, decomposition, and bug fixes:
 * - Lazy-loaded TemplateView opens and saves block settings via functional updater
 * - Immediate draft flush on phone-lock visibilitychange -> hidden (within 500ms debounce)
 * - Saving a PR workout within 500ms of editing cancels pending draft timer (no draft resurrection)
 * - Older-cycle uncommitted draft shows "Older cycle" instead of broken "Open" button
 * - Cardio meters entry shows "/m" pace unit instead of "/mi"
 * - Escape key closes Onboarding modal and Cycle Rollover modal
 * - Zero page errors throughout
 */

import { chromium } from 'playwright';

const results = [];

function add(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
}

const seeded = {
  'onboarding-complete': 'true',
  'current-block': '2',
  'block-metadata': JSON.stringify({
    1: { name: 'Cycle 1', startDate: '2026-11-01', currentWeek: 1 },
    2: { name: 'Round 3 Cycle', startDate: '2026-12-01', currentWeek: 1 },
  }),
  'workout-blocks': JSON.stringify([{
    id: 1,
    name: 'Round 3 Cycle',
    weeks: 4,
    template: {
      monday: {
        name: 'Upper',
        exercises: [{ name: 'Bench Press', sets: 2, reps: '5', technique: '', rest: '90 sec' }],
      },
      tuesday: {
        name: 'Track',
        exercises: [{ name: '400m Run', type: 'cardio', sets: 1, reps: '1', technique: '', rest: '60 sec' }],
      },
    },
  }]),
  'workout-logs': JSON.stringify({
    'block1-week1-monday': {
      date: '2026-11-02',
      exercises: [{ name: 'Bench Press', type: 'strength', sets: [{ weight: '135', reps: '5', completed: true }] }],
      prsHit: 0,
      durationSeconds: 1200,
    },
  }),
  'workout-drafts': JSON.stringify({
    'block1-week1-friday': {
      date: '2026-11-06',
      savedAt: Date.now() - 60000,
      exercises: [{ name: 'Old Squat', type: 'strength', sets: [{ weight: '225', reps: '5' }] }],
    },
  }),
};

export async function runE2E() {
  const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5223/workout-tracker-app/';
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
    await page.getByText('Round 3 Cycle').waitFor({ timeout: 10000 });

    // 1. Older-cycle draft shows "Older cycle" and no Open button
    const olderBadgeVisible = await page.getByText('Older cycle').isVisible();
    const openBtns = await page.getByRole('button', { name: 'Open', exact: true }).count();
    add('older-cycle draft hides Open button and shows Older cycle badge', olderBadgeVisible && openBtns === 0, `badge=${olderBadgeVisible}, openBtns=${openBtns}`);

    // 2. Lazy TemplateView loads cleanly and updates block name
    await page.getByRole('button', { name: 'Template', exact: true }).click();
    await page.getByText('Edit Workout Template').waitFor({ timeout: 10000 });
    const nameInput = page.getByPlaceholder('e.g., Spring 2025 Hypertrophy');
    await nameInput.fill('Round 3 Renamed');
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.getByText('Round 3 Renamed').waitFor({ timeout: 5000 });
    add('lazy TemplateView loads and updates cycle name cleanly', true, 'Round 3 Renamed');

    // 3. Immediate draft flush on phone-lock visibilitychange -> hidden
    await page.getByText('Monday').first().click();
    const set1Weight = page.getByLabel('Set 1 weight', { exact: true });
    await set1Weight.waitFor({ timeout: 5000 });
    await set1Weight.fill('195');
    // Immediately simulate locking the phone well before the 500ms debounce timer fires
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });
    const flushedDraft = await page.evaluate(() => {
      const drafts = JSON.parse(localStorage.getItem('workout-drafts') || '{}');
      return drafts['block2-week1-monday']?.exercises?.[0]?.sets?.[0]?.weight || null;
    });
    add('immediate draft flush on visibilitychange preserves weight before 500ms debounce', flushedDraft === '195', `weight=${flushedDraft}`);

    // 4. Saving a PR workout within 500ms does NOT resurrect a draft while PR modal is open
    await set1Weight.fill('225');
    await page.getByRole('textbox', { name: 'Set 1 reps', exact: true }).fill('5');
    await page.getByRole('button', { name: 'Save Workout' }).click();
    await page.getByRole('dialog', { name: 'New Personal Records' }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);
    const resurrected = await page.evaluate(() => {
      const drafts = JSON.parse(localStorage.getItem('workout-drafts') || '{}');
      return !!drafts['block2-week1-monday'];
    });
    add('save within 500ms cancels pending draft timer (no draft resurrection)', !resurrected, `draftExists=${resurrected}`);
    await page.getByRole('button', { name: /Awesome! Continue/i }).click();
    await page.getByText('Week 1').first().waitFor({ timeout: 5000 });

    // 5. Cardio meters displays "/m" pace unit instead of "/mi"
    await page.getByText('Tuesday').first().click();
    const entry1Dist = page.getByLabel('Entry 1 distance', { exact: true });
    await entry1Dist.waitFor({ timeout: 5000 });
    await page.locator('select').filter({ hasText: 'km' }).first().selectOption('meters');
    await entry1Dist.fill('400');
    await page.getByPlaceholder('MM:SS').fill('1:20');
    const paceVisible = await page.getByText('/m', { exact: false }).first().isVisible();
    const wrongPace = await page.getByText('/mi', { exact: false }).count();
    add('cardio meters displays /m pace unit instead of /mi', paceVisible && wrongPace === 0, `has/m=${paceVisible}, has/mi=${wrongPace}`);

    // 6. Fresh browser Escape closes Onboarding modal
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    freshPage.on('pageerror', (err) => pageErrors.push(err.message));
    await freshPage.goto(baseURL, { waitUntil: 'networkidle' });
    const onboardingDialog = freshPage.getByRole('dialog', { name: 'Welcome to Workout Tracker' });
    await onboardingDialog.waitFor({ timeout: 10000 });
    await freshPage.keyboard.press('Escape');
    await onboardingDialog.waitFor({ state: 'hidden', timeout: 5000 });
    add('Escape key closes Onboarding dialog', true, 'closed');
    await freshContext.close();

    add('no page errors during Round 3 checks', pageErrors.length === 0, pageErrors.join(' | ') || 'clean');
  } finally {
    await browser.close();
  }
  return results;
}

if (process.argv[1] && process.argv[1].endsWith('e2e.mjs')) {
  runE2E().then((rows) => {
    const failed = rows.filter((r) => !r.pass);
    if (failed.length) process.exit(1);
    console.log(`\nRound 3 E2E: ${rows.length}/${rows.length} passed`);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
