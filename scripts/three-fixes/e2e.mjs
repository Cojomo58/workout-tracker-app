import { chromium } from 'playwright';

const block = {
  id: 1,
  name: 'Block 10',
  weeks: 4,
  template: {
    monday: {
      name: 'Pull',
      exercises: [
        { name: 'Rear Delt Flye Machine', sets: 3, reps: '12', percentage: 65 },
        { name: 'Squat', sets: 3, reps: '5', percentage: 70 },
      ],
    },
    tuesday: { name: '', exercises: [] },
    wednesday: {
      name: 'Posterior',
      exercises: [{ name: 'Reverse Hyper Extension', sets: 3, reps: '10' }],
    },
    thursday: { name: '', exercises: [] },
    friday: { name: 'Push', exercises: [{ name: 'Bench Press', sets: 3, reps: '5' }] },
  },
};

function storageSwappedNames() {
  return {
    'onboarding-complete': 'true',
    'current-block': '10',
    'current-week': JSON.stringify({ block: 10, week: 4 }),
    'workout-blocks': JSON.stringify([block]),
    'workout-logs': JSON.stringify({
      'block10-week4-monday': {
        date: '2026-11-20',
        exercises: [
          { name: 'DB Rear Delt Flye', type: 'strength', sets: [{ weight: '30', reps: '12', completed: true }] },
          { name: 'Squat', type: 'strength', sets: [{ weight: '315', reps: '5', completed: true }] },
        ],
        durationSeconds: 2400,
        prsHit: 0,
      },
    }),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      10: {
        name: 'Block 10',
        startDate: '2026-11-01',
        currentWeek: 4,
        plans: {
          'week4-wednesday': {
            savedAt: Date.now(),
            exercises: [{ name: 'Back Extension', type: 'strength', sets: [{ weight: '50', reps: '10' }] }],
          },
        },
      },
    }),
    'training-maxes': JSON.stringify({}),
  };
}

function storageNextUpPlan() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([block]),
    'workout-logs': JSON.stringify({}),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: {
        name: 'Cycle',
        startDate: '2026-11-01',
        currentWeek: 1,
        plans: {
          'week1-monday': {
            savedAt: Date.now(),
            exercises: [{ name: 'DB Rear Delt Flye', type: 'strength', sets: [{ weight: '25', reps: '12' }] }],
          },
        },
      },
    }),
    'training-maxes': JSON.stringify({}),
  };
}

function storageSavedDuration() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([block]),
    'workout-logs': JSON.stringify({
      'block1-week1-monday': {
        date: '2026-11-01',
        exercises: [{ name: 'Squat', type: 'strength', sets: [{ weight: '225', reps: '5', completed: true }] }],
        durationSeconds: 600,
        prsHit: 0,
      },
    }),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: { name: 'Cycle', startDate: '2026-11-01', currentWeek: 1 },
    }),
    'training-maxes': JSON.stringify({}),
  };
}

async function newPage(storage, { seedOnce = false } = {}) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  if (seedOnce) {
    // Seed only when localStorage is empty so page.reload() tests real persistence.
    await context.addInitScript((entries) => {
      if (localStorage.getItem('__e2e_seeded')) return;
      for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
      localStorage.setItem('__e2e_seeded', '1');
    }, storage);
  } else {
    await context.addInitScript((entries) => {
      for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    }, storage);
  }
  const page = await context.newPage();
  return { browser, page };
}

async function ready(page, baseURL) {
  await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.body?.innerText || '';
    return !el.includes('Syncing your workouts') && !el.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.waitForFunction(() => window.__wtTestHooks, { timeout: 10000 });
}

export async function runE2E() {
  const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5199/workout-tracker-app/';
  const results = [];
  const record = (id, pass, observed) => {
    results.push({ id, pass, observed });
    console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${observed}`);
  };

  async function checkCalendarNames() {
    const { browser, page } = await newPage(storageSwappedNames());
    try {
      await ready(page, baseURL);
      const text = await page.evaluate(() => document.body.innerText);
      const monday = text.includes('DB Rear Delt Flye') && !text.includes('Rear Delt Flye Machine') && !text.includes('3×12 @ 65%');
      const squatLabel = text.includes('Squat') && text.includes('3×5 @ 70%');
      const wednesday = text.includes('Back Extension') && !text.includes('Reverse Hyper Extension');
      record(
        'calendar-swapped-names',
        monday && squatLabel && wednesday,
        `monday swapped=${monday}; squat prescription=${squatLabel}; wednesday plan name=${wednesday}`,
      );
    } finally {
      await browser.close();
    }
  }

  async function checkNextUpPlanStartsClock() {
    const { browser, page } = await newPage(storageNextUpPlan());
    try {
      await ready(page, baseURL);
      // Real calendar click on Monday (which has a plan and is Next up).
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      const timer = await page.evaluate(() => window.__wtTestHooks.getSessionTimer());
      const pass = timer?.logKey === 'block1-week1-monday' && timer.running === true && timer.seeded === false;
      record('plan-on-training-day-starts-clock', pass, JSON.stringify(timer));
    } finally {
      await browser.close();
    }
  }

  async function checkSavedLogSeedsPausedClock() {
    const { browser, page } = await newPage(storageSavedDuration());
    try {
      await ready(page, baseURL);
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      const timer = await page.evaluate(() => window.__wtTestHooks.getSessionTimer());
      const clockState = await page.locator('[data-session-clock-state]').getAttribute('data-session-clock-state');
      const display = (await page.getByTestId('session-clock-display').innerText()).trim();
      const label = await page.evaluate(() => document.body.innerText.includes('Recorded time'));
      const pass = timer?.logKey === 'block1-week1-monday'
        && timer.running === false
        && timer.seeded === true
        && timer.accumulatedMs === 600000
        && clockState === 'recorded-paused'
        && display === '10:00'
        && label;
      record('saved-log-paused-clock', pass, `label=${label}; state=${clockState}; display=${display}`);
    } finally {
      await browser.close();
    }
  }

  async function checkSavedLogPausedResumeReloadClock() {
    const { browser, page } = await newPage(storageSavedDuration(), { seedOnce: true });
    try {
      await ready(page, baseURL);
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      // Resume the seeded paused clock.
      await page.getByRole('button', { name: 'Resume' }).click();
      await page.locator('[data-session-clock-state="running"]').waitFor({ timeout: 5000 });

      // Simulate phone lock for 90s while the page reloads (shift wall-clock startedAt back 90s).
      await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('workout-session-timer'));
        raw.startedAt -= 90_000;
        localStorage.setItem('workout-session-timer', JSON.stringify(raw));
      });
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__wtTestHooks, { timeout: 10000 });
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });

      const afterLockDisplay = (await page.getByTestId('session-clock-display').innerText()).trim();
      const lockMatched = /^11:3[0-4]$/.test(afterLockDisplay);

      // Pause, reload again, wait 1.5s, reopen Monday: paused time must stay frozen.
      await page.getByRole('button', { name: 'Pause' }).click();
      await page.locator('[data-session-clock-state="paused"]').waitFor({ timeout: 5000 });
      const pausedDisplayBeforeReload = (await page.getByTestId('session-clock-display').innerText()).trim();
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__wtTestHooks, { timeout: 10000 });
      await page.waitForTimeout(1500);
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      const pausedDisplayAfterReload = (await page.getByTestId('session-clock-display').innerText()).trim();
      const pausedFrozen = pausedDisplayAfterReload === pausedDisplayBeforeReload;

      // Save Workout (dismiss PR modal if shown because fixture starts with empty PRs)
      // and verify persisted durationSeconds + Calendar badge.
      await page.getByRole('button', { name: 'Save Workout' }).click();
      const continueBtn = page.getByRole('button', { name: 'Awesome! Continue' });
      const weekHeading = page.getByRole('heading', { name: 'Week 1' });
      await Promise.race([
        continueBtn.waitFor({ timeout: 8000 }).catch(() => {}),
        weekHeading.waitFor({ timeout: 8000 }).catch(() => {}),
      ]);
      if (await continueBtn.isVisible().catch(() => false)) {
        await continueBtn.click();
      }
      await weekHeading.waitFor({ timeout: 8000 });
      const savedSeconds = await page.evaluate(() => {
        return JSON.parse(localStorage.getItem('workout-logs') || '{}')['block1-week1-monday']?.durationSeconds;
      });
      const mondayCardText = await page.getByRole('heading', { name: 'Monday' }).locator('xpath=../..').innerText();
      const calendarShowsUpdated = /11:3[0-5]/.test(mondayCardText);
      const savedOk = typeof savedSeconds === 'number' && savedSeconds >= 690 && savedSeconds <= 696 && calendarShowsUpdated;
      record(
        'saved-log-lock-reload-pause-save',
        lockMatched && pausedFrozen && savedOk,
        `afterLock=${afterLockDisplay}; beforeReload=${pausedDisplayBeforeReload}; afterReload=${pausedDisplayAfterReload}; savedSeconds=${savedSeconds}; calendarCard=${calendarShowsUpdated}`,
      );
    } finally {
      await browser.close();
    }
  }

  async function checkPausedSaveKeepsTime() {
    const { browser, page } = await newPage(storageNextUpPlan());
    try {
      await ready(page, baseURL);
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Pause' }).click();
      await page.getByRole('button', { name: 'Save Workout' }).click();
      await page.waitForTimeout(400);
      const saved = await page.evaluate(() => {
        const log = window.__wtTestHooks.getWorkoutLogs()['block1-week1-monday'];
        return log?.durationSeconds;
      });
      const pass = typeof saved === 'number' && saved >= 1;
      record('paused-save-keeps-seconds', pass, `durationSeconds=${saved}`);
    } finally {
      await browser.close();
    }
  }

  async function checkAheadPlanViaCalendarNav() {
    const storage = {
      'onboarding-complete': 'true',
      'current-block': '1',
      'current-week': JSON.stringify({ block: 1, week: 1 }),
      'workout-blocks': JSON.stringify([block]),
      'workout-logs': JSON.stringify({}),
      'personal-records': JSON.stringify({}),
      'block-metadata': JSON.stringify({
        1: {
          name: 'Cycle',
          startDate: '2026-11-01',
          currentWeek: 1,
          plans: {
            'week2-friday': {
              savedAt: Date.now(),
              exercises: [{ name: 'Back Extension', type: 'strength', sets: [{ weight: '40', reps: '10' }] }],
            },
          },
        },
      }),
      'training-maxes': JSON.stringify({}),
    };
    const { browser, page } = await newPage(storage);
    try {
      await ready(page, baseURL);
      // Start a real session on Week 1 Monday so a running clock exists.
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      await page.locator('[data-session-clock-state="running"]').waitFor({ timeout: 5000 });

      // Return to Calendar, navigate to Week 2 via Next week button, open Friday's plan.
      await page.getByRole('button', { name: 'Calendar' }).click();
      await page.getByRole('button', { name: 'Next week' }).click();
      await page.getByRole('heading', { name: 'Week 2' }).waitFor({ timeout: 8000 });
      await page.getByRole('heading', { name: 'Friday' }).click();
      await page.getByText('Week 2 - Friday').waitFor({ timeout: 8000 });

      // Future planning day must NOT show Monday's running clock or start its own.
      const clockRenderedOnPlanDay = await page.locator('[data-session-clock-state]').count();
      await page.getByRole('button', { name: 'Save Plan' }).click();
      await page.getByRole('heading', { name: 'Week 2' }).waitFor({ timeout: 8000 });

      const timerAfterPlanSave = await page.evaluate(() => window.__wtTestHooks.getSessionTimer());
      const mondayClockIntact = timerAfterPlanSave?.logKey === 'block1-week1-monday'
        && timerAfterPlanSave.running === true;
      record(
        'ahead-plan-via-calendar-nav-isolates-clock',
        clockRenderedOnPlanDay === 0 && mondayClockIntact,
        `clockOnPlanDay=${clockRenderedOnPlanDay}; mondayClockIntact=${mondayClockIntact}`,
      );
    } finally {
      await browser.close();
    }
  }

  async function checkBodyweightMaxRepsNoNaN() {
    const storage = {
      'onboarding-complete': 'true',
      'current-block': '1',
      'current-week': JSON.stringify({ block: 1, week: 1 }),
      'workout-blocks': JSON.stringify([{
        id: 1,
        name: 'BW Cycle',
        weeks: 4,
        template: {
          monday: {
            name: 'Bodyweight',
            exercises: [{ name: 'Push-ups', type: 'bodyweight', sets: 1, reps: '20' }],
          },
          tuesday: { name: '', exercises: [] },
          wednesday: { name: '', exercises: [] },
          thursday: { name: '', exercises: [] },
          friday: { name: '', exercises: [] },
        },
      }]),
      'workout-logs': JSON.stringify({}),
      'personal-records': JSON.stringify({}),
      'block-metadata': JSON.stringify({
        1: { name: 'BW Cycle', startDate: '2026-11-01', currentWeek: 1 },
      }),
      'training-maxes': JSON.stringify({}),
    };
    const { browser, page } = await newPage(storage);
    try {
      await ready(page, baseURL);
      await page.getByRole('heading', { name: 'Monday' }).click();
      await page.getByText('Week 1 - Monday').waitFor({ timeout: 8000 });
      await page.getByRole('button', { name: 'Save Workout' }).click();
      await page.getByText('New Personal Record').waitFor({ timeout: 8000 });
      const modalBody = await page.evaluate(() => document.body.innerText);
      const modalClean = modalBody.includes('Most Reps!') && !modalBody.includes('NaN');
      await page.getByRole('button', { name: 'Awesome! Continue' }).click();

      await page.getByRole('button', { name: 'Progress' }).click();
      await page.getByRole('button', { name: 'Push-ups' }).click();
      await page.getByText('Personal Records').waitFor({ timeout: 5000 });
      const maxRepsCount = await page.getByText('Max Reps', { exact: true }).count();
      const progressBody = await page.evaluate(() => document.body.innerText);
      const progressClean = maxRepsCount === 1 && !progressBody.includes('@  lb');
      record(
        'bodyweight-maxreps-pr-no-nan-or-dup',
        modalClean && progressClean,
        `modalClean=${modalClean}; maxRepsCards=${maxRepsCount}; progressClean=${progressClean}`,
      );
    } finally {
      await browser.close();
    }
  }

  for (const fn of [
    checkCalendarNames,
    checkNextUpPlanStartsClock,
    checkSavedLogSeedsPausedClock,
    checkSavedLogPausedResumeReloadClock,
    checkPausedSaveKeepsTime,
    checkAheadPlanViaCalendarNav,
    checkBodyweightMaxRepsNoNaN,
  ]) {
    try {
      await fn();
    } catch (e) {
      record(fn.name, false, e.message);
    }
  }

  return results;
}

if (process.argv[1] && process.argv[1].endsWith('e2e.mjs')) {
  runE2E().then((rows) => {
    const failed = rows.filter((r) => !r.pass);
    console.log(`\n${rows.length - failed.length}/${rows.length} passed`);
    process.exit(failed.length === 0 ? 0 : 1);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
