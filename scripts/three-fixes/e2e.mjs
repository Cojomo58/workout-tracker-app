import { chromium } from 'playwright';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5199/workout-tracker-app/';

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

const results = [];
function record(id, pass, observed) {
  results.push({ id, pass, observed });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${observed}`);
}

async function newPage(storage) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, storage);
  const page = await context.newPage();
  return { browser, page };
}

async function ready(page) {
  await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.body?.innerText || '';
    return !el.includes('Syncing your workouts') && !el.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.waitForFunction(() => window.__wtTestHooks, { timeout: 10000 });
}

async function checkCalendarNames() {
  const { browser, page } = await newPage(storageSwappedNames());
  try {
    await ready(page);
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
    await ready(page);
    await page.evaluate(() => {
      window.__wtTestHooks.loadDayIntoLogView('monday', { week: 1, skipDraft: true });
    });
    await page.waitForTimeout(400);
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
    await ready(page);
    await page.getByText('Monday', { exact: false }).first().click();
    await page.waitForTimeout(500);
    const timer = await page.evaluate(() => window.__wtTestHooks.getSessionTimer());
    const label = await page.evaluate(() => document.body.innerText.includes('Recorded time'));
    const pass = timer?.logKey === 'block1-week1-monday'
      && timer.running === false
      && timer.seeded === true
      && timer.accumulatedMs === 600000
      && label;
    record('saved-log-paused-clock', pass, `label=${label}; timer=${JSON.stringify(timer)}`);
  } finally {
    await browser.close();
  }
}

async function checkPausedSaveKeepsTime() {
  const { browser, page } = await newPage(storageNextUpPlan());
  try {
    await ready(page);
    await page.evaluate(() => {
      window.__wtTestHooks.loadDayIntoLogView('monday', { week: 1, skipDraft: true });
    });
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

async function checkAheadPlanDoesNotStartClock() {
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
          'week1-friday': {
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
    await ready(page);
    await page.evaluate(() => {
      window.__wtTestHooks.loadDayIntoLogView('friday', { week: 1, skipDraft: true });
    });
    await page.waitForTimeout(400);
    const timer = await page.evaluate(() => window.__wtTestHooks.getSessionTimer());
    const running = timer?.logKey === 'block1-week1-friday' && timer.running;
    record('ahead-plan-does-not-start-clock', !running, JSON.stringify(timer));
  } finally {
    await browser.close();
  }
}

for (const fn of [
  checkCalendarNames,
  checkNextUpPlanStartsClock,
  checkSavedLogSeedsPausedClock,
  checkPausedSaveKeepsTime,
  checkAheadPlanDoesNotStartClock,
]) {
  try {
    await fn();
  } catch (e) {
    record(fn.name, false, e.message);
  }
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
