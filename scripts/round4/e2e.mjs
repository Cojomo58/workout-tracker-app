/**
 * Browser verification for Round 4 deep cleanup, modularization, and hardening:
 * - Lazy-loaded LogView opens, logs a cardio meters entry, displays /m summary & pace
 * - ProgressView displays /m cardio PR and history units (no hardcoded /mi)
 * - ErrorBoundary catches lazy chunk-load failure for ProgressView and TemplateView, and Try again reloads the chunk
 * - Escape key dismisses PRCelebration modal and returns to Calendar
 * - Corrupt personal-records / training-maxes in localStorage do not crash boot
 * - Zero page errors throughout (outside intentional chunk-abort test)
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
    1: { name: 'Round 4 Cycle', startDate: '2026-12-01', currentWeek: 1 },
  }),
  'workout-blocks': JSON.stringify([{
    id: 1,
    name: 'Round 4 Cycle',
    weeks: 4,
    template: {
      monday: {
        name: 'Track & Strength',
        exercises: [
          { name: '400m Run', type: 'cardio', sets: 1, reps: '1', technique: '', rest: '60 sec' },
          { name: 'Bench Press', type: 'strength', sets: 1, reps: '5', technique: '', rest: '90 sec' },
        ],
      },
    },
  }]),
};

export async function runE2E() {
  const baseUrl = process.env.VERIFY_BASE_URL;
  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Corrupt localStorage resilience
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => {
        localStorage.clear();
        localStorage.setItem('onboarding-complete', 'true');
        localStorage.setItem('personal-records', '{not-valid-json');
        localStorage.setItem('training-maxes', '["not","an","object"]');
        localStorage.setItem('workout-logs', JSON.stringify({
          'block1-week1-monday': {
            date: '2026-12-01',
            exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '225', reps: '5', completed: true }] }],
            prsHit: 1,
          },
        }));
      });
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      const heading = await page.getByText('Workout Tracker').isVisible();
      const hasPR = await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('personal-records') || '{}');
        return !!raw?.Squat?.maxWeight;
      });
      add('corrupt personal-records & training-maxes recover cleanly', heading && hasPR && errors.length === 0,
        `heading=${heading}, rebuiltPR=${hasPR}, errors=${errors.length}`);
      await ctx.close();
    }

    // 2. Lazy LogView cardio meters flow + PR modal Escape + ProgressView /m labels
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((s) => {
        localStorage.clear();
        Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v));
      }, seeded);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByText('Track & Strength').click();
      await page.getByRole('button', { name: 'Save Workout' }).waitFor({ state: 'visible', timeout: 8000 });

      // Log 400m in 1:20 (meters)
      await page.getByRole('textbox', { name: 'Entry 1 distance', exact: true }).fill('400');
      await page.getByLabel('Entry 1 unit').selectOption('meters');
      await page.getByLabel('Entry 1 time').fill('1:20');
      await page.waitForTimeout(100);
      const bodyText = await page.locator('body').innerText();
      const hasMeterSummary = bodyText.includes('400.00 m') && bodyText.includes('/m');
      add('LogView cardio meters shows /m pace and summary', hasMeterSummary, `hasMeterSummary=${hasMeterSummary}`);

      // Save workout -> triggers PR Celebration modal -> press Escape -> lands back on Calendar
      await page.getByRole('button', { name: 'Save Workout' }).click();
      await page.getByRole('dialog', { name: 'New Personal Records' }).waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'New Personal Records' }).waitFor({ state: 'hidden', timeout: 5000 });
      await page.getByText('Track & Strength').waitFor({ state: 'visible', timeout: 5000 });
      add('Escape dismisses PR Celebration modal and returns to Calendar', true, 'modal closed, Calendar visible');

      // Open Progress tab -> select 400m Run -> confirm /m PR & history labels (no /mi)
      await page.getByRole('button', { name: 'Progress' }).click();
      await page.getByRole('button', { name: '400m Run' }).waitFor({ state: 'visible', timeout: 8000 });
      await page.getByRole('button', { name: '400m Run' }).click();
      await page.getByText('Personal Records').waitFor({ state: 'visible', timeout: 5000 });
      const progText = await page.locator('body').innerText();
      const hasMeterPR = progText.includes('400 m') && progText.includes('/m') && !progText.includes('/mi');
      add('ProgressView cardio meters PR & history use /m (no /mi)', hasMeterPR, `hasMeterPR=${hasMeterPR}`);

      add('zero page errors during LogView & ProgressView flows', errors.length === 0, errors.join('; ') || '0 errors');
      await ctx.close();
    }

    // 3. ErrorBoundary catches lazy chunk-load failure and Try again refetches the chunk
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await page.addInitScript((s) => {
        localStorage.clear();
        Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v));
      }, seeded);

      const failOnce = { ProgressView: true, TemplateView: true };
      await page.route(/ProgressView|TemplateView/, (route) => {
        const url = route.request().url();
        const key = url.includes('TemplateView') ? 'TemplateView' : 'ProgressView';
        if (failOnce[key]) {
          failOnce[key] = false;
          route.abort('failed');
        } else {
          route.continue();
        }
      });

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Progress' }).click();
      await page.getByTestId('chunk-error-fallback').waitFor({ state: 'visible', timeout: 8000 });
      const fallbackText = await page.getByTestId('chunk-error-fallback').innerText();
      const sawOfflineCopy = /could not load progress charts/i.test(fallbackText);
      add('ErrorBoundary shows offline chunk fallback for ProgressView', sawOfflineCopy, fallbackText.split('\n')[0]);

      await page.getByRole('button', { name: 'Try again' }).click();
      const progressRecovered = await page.getByRole('heading', { name: 'Progress Tracker' })
        .waitFor({ state: 'visible', timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      const progressFallbackGone = !(await page.getByTestId('chunk-error-fallback').isVisible().catch(() => false));
      add(
        'ErrorBoundary Try again reloads ProgressView after a chunk miss',
        progressRecovered && progressFallbackGone,
        `progressRecovered=${progressRecovered}, fallbackGone=${progressFallbackGone}`
      );

      await page.getByRole('button', { name: 'Template' }).click();
      await page.getByTestId('chunk-error-fallback').waitFor({ state: 'visible', timeout: 8000 });
      const templateFallback = await page.getByTestId('chunk-error-fallback').innerText();
      const sawTemplateCopy = /could not load template editor/i.test(templateFallback);
      add('ErrorBoundary shows offline chunk fallback for TemplateView', sawTemplateCopy, templateFallback.split('\n')[0]);

      await page.getByRole('button', { name: 'Try again' }).click();
      const templateRecovered = await page.getByRole('heading', { name: 'Edit Workout Template' })
        .waitFor({ state: 'visible', timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      const templateFallbackGone = !(await page.getByTestId('chunk-error-fallback').isVisible().catch(() => false));
      add(
        'ErrorBoundary Try again reloads TemplateView after a chunk miss',
        templateRecovered && templateFallbackGone,
        `templateRecovered=${templateRecovered}, fallbackGone=${templateFallbackGone}`
      );
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  return results;
}
