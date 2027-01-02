import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import {
  storageOrphanTmFixture,
  storageTmRenameMergeFixture,
  storageRolloverLeaveAloneFixture,
  storagePlanTmLinkMergeFixture,
} from './fixtures.mjs';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5201/workout-tracker-app/';
const MEDIA_DIR = process.env.TM_CYCLE_MEDIA_DIR || '/cursor/stores/self/media/tm-cycle-merge-jan2027';

const results = [];

function record(id, pass, run, observed) {
  results.push({ id, pass, run, observed });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${observed}`);
}

async function newPageWithStorage(storage) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) {
      localStorage.setItem(k, v);
    }
  }, storage);
  const page = await context.newPage();
  return { browser, page };
}

async function waitForAppReady(page) {
  await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.body?.innerText || '';
    return !el.includes('Syncing your workouts') && !el.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.waitForFunction(() => window.__wtTestHooks, { timeout: 10000 });
}

async function openProgressTrainingMaxes(page) {
  await page.getByRole('button', { name: 'Progress' }).click();
  const header = page.getByRole('button', { name: /Training Maxes/ });
  if ((await header.getAttribute('aria-expanded')) !== 'true') {
    await header.click();
  }
}

async function injectProofBanner(page, text) {
  await page.evaluate((msg) => {
    const existing = document.getElementById('e2e-proof-banner');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = 'e2e-proof-banner';
    el.setAttribute('data-testid', 'e2e-proof-banner');
    el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#1e1b4b;color:#e9d5ff;padding:12px 16px;font:14px monospace;border-bottom:2px solid #a855f7';
    el.textContent = msg;
    document.body.prepend(el);
  }, text);
}

/** Flow 1a: rename orphan TM into existing canonical name (merge). */
async function checkTmRenameMergeExisting() {
  const { browser, page } = await newPageWithStorage(storageTmRenameMergeFixture());
  try {
    await waitForAppReady(page);
    await openProgressTrainingMaxes(page);
    const card = page.locator('[data-tm-name="DB Row"]');
    await card.waitFor({ timeout: 8000 });
    await card.getByTestId('tm-rename').click();
    await card.locator('input[aria-label="Rename training max"]').fill('Dumbbell Row');
    await card.getByTestId('tm-rename-save').click();
    await page.waitForFunction(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return Boolean(tms['Dumbbell Row']) && !tms['DB Row'] && tms['Dumbbell Row'].true1RM === 250;
    }, { timeout: 8000 });
    const merged = await page.evaluate(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return {
        keys: Object.keys(tms).sort(),
        true1RM: tms['Dumbbell Row']?.true1RM,
        trainingMax: tms['Dumbbell Row']?.trainingMax,
      };
    });
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await injectProofBanner(
      page,
      `TM merge rename: keys=[${merged.keys.join(', ')}] true1RM=${merged.true1RM} TM=${merged.trainingMax} (kept higher)`,
    );
    await openProgressTrainingMaxes(page);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-1-tm-rename-merge-existing.png'), fullPage: true });
    const pass = merged.keys.length === 1
      && merged.keys[0] === 'Dumbbell Row'
      && merged.true1RM === 250
      && merged.trainingMax === 225;
    record('tm-rename-merge-existing', pass, 'Rename DB Row into existing Dumbbell Row', JSON.stringify(merged));
  } finally {
    await browser.close();
  }
}

/** Flow 1b: trim orphan key then delete. */
async function checkTmTrimRenameDelete() {
  const { browser, page } = await newPageWithStorage(storageOrphanTmFixture());
  try {
    await waitForAppReady(page);
    await openProgressTrainingMaxes(page);
    const card = page.locator('[data-tm-name="Rack Pull "]');
    await card.waitFor({ timeout: 8000 });
    await card.getByTestId('tm-rename').click();
    await card.locator('input[aria-label="Rename training max"]').fill('Rack Pull');
    await card.getByTestId('tm-rename-save').click();
    await page.waitForFunction(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return Boolean(tms['Rack Pull']) && !tms['Rack Pull '];
    }, { timeout: 8000 });
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await openProgressTrainingMaxes(page);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-1-tm-trim-rename.png'), fullPage: true });
    const renamedCard = page.locator('[data-tm-name="Rack Pull"]');
    await renamedCard.waitFor({ timeout: 8000 });
    page.once('dialog', (d) => d.accept());
    await renamedCard.getByTestId('tm-delete').click();
    await page.waitForFunction(() => Object.keys(window.__wtTestHooks.getTrainingMaxes()).length === 0, { timeout: 8000 });
    await injectProofBanner(page, 'Orphan TM deleted: training_maxes keys=[]');
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-1-tm-delete-orphan.png'), fullPage: true });
    record('tm-trim-delete-orphan', true, 'Trim rename Rack Pull then delete', 'renamed and deleted');
  } finally {
    await browser.close();
  }
}

/** Flow 2: every leave-alone box checked; TMs must not move. */
async function checkRolloverAllLeaveAlone() {
  const { browser, page } = await newPageWithStorage(storageRolloverLeaveAloneFixture());
  try {
    await waitForAppReady(page);
    const before = await page.evaluate(() => {
      const t = window.__wtTestHooks.getTrainingMaxes().Squat;
      return { true1RM: t.true1RM, trainingMax: t.trainingMax };
    });
    await page.getByRole('button', { name: 'New Cycle' }).click();
    await page.waitForSelector('text=Roll Training Maxes Forward', { timeout: 8000 });
    const boxes = page.locator('[data-testid^="rollover-leave-alone-"]');
    const n = await boxes.count();
    for (let i = 0; i < n; i++) {
      await page.getByTestId(`rollover-leave-alone-${i}`).check();
    }
    const allChecked = await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('[data-testid^="rollover-leave-alone-"]'));
      return inputs.length > 0 && inputs.every((el) => el.checked);
    });
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await injectProofBanner(page, `All ${n} leave-alone boxes checked before Apply`);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-2-rollover-modal-all-leave-alone.png'), fullPage: true });
    await page.getByRole('button', { name: /Apply/ }).click();
    await page.waitForFunction(() => window.__wtTestHooks.getCurrentBlock() === 2, { timeout: 8000 });
    const after = await page.evaluate(() => {
      const t = window.__wtTestHooks.getTrainingMaxes().Squat;
      return { true1RM: t.true1RM, trainingMax: t.trainingMax };
    });
    await openProgressTrainingMaxes(page);
    await injectProofBanner(
      page,
      `After Apply (all leave-alone): before TM=${before.trainingMax} after TM=${after.trainingMax} true1RM=${after.true1RM}`,
    );
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-2-progress-tms-unchanged.png'), fullPage: true });
    const pass = allChecked
      && before.trainingMax === 270
      && after.trainingMax === 270
      && after.true1RM === 300
      && before.trainingMax === after.trainingMax;
    record(
      'rollover-all-leave-alone',
      pass,
      'Check every leave-alone box, Apply & Start Cycle, Progress TMs unchanged',
      `before=${JSON.stringify(before)} after=${JSON.stringify(after)} allChecked=${allChecked}`,
    );
  } finally {
    await browser.close();
  }
}

/** Flow 3: plan tmLink/linkedTM in block-metadata after merge. */
async function checkMergePlanTmLink() {
  const { browser, page } = await newPageWithStorage(storagePlanTmLinkMergeFixture());
  try {
    await waitForAppReady(page);
    const beforePlan = await page.evaluate(() => {
      const meta = window.__wtTestHooks.getBlockMetadata();
      return JSON.parse(JSON.stringify(meta[1].plans['week2-friday']));
    });
    await page.evaluate(() => {
      window.__wtTestHooks.mergeExercises(['db bench'], 'Dumbbell Bench Press');
    });
    await page.waitForTimeout(500);
    const afterPlan = await page.evaluate(() => {
      const meta = window.__wtTestHooks.getBlockMetadata();
      const fromStorage = JSON.parse(localStorage.getItem('block-metadata') || '{}');
      return {
        hook: meta[1].plans['week2-friday'],
        storage: fromStorage[1]?.plans?.['week2-friday'],
      };
    });
    const planEx = afterPlan.hook.exercises[0];
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    const dump = {
      planKey: 'week2-friday',
      beforeExercise: beforePlan.exercises[0],
      afterExercise: planEx,
      afterFromLocalStorage: afterPlan.storage?.exercises?.[0],
    };
    fs.writeFileSync(path.join(MEDIA_DIR, 'flow-3-plan-metadata.json'), JSON.stringify(dump, null, 2));
    await injectProofBanner(
      page,
      `plan week2-friday: tmLink="${planEx.tmLink}" linkedTM="${planEx.linkedTM}" (was db bench)`,
    );
    await page.screenshot({ path: path.join(MEDIA_DIR, 'flow-3-plan-tmlink-after-merge.png'), fullPage: true });
    const pass = planEx.tmLink === 'Dumbbell Bench Press'
      && planEx.linkedTM === 'Dumbbell Bench Press'
      && afterPlan.storage.exercises[0].tmLink === 'Dumbbell Bench Press'
      && afterPlan.storage.exercises[0].linkedTM === 'Dumbbell Bench Press'
      && Object.keys(afterPlan.hook).includes('exercises');
    record(
      'merge-plan-tmlink',
      pass,
      'mergeExercises; assert plan tmLink/linkedTM in hooks + localStorage',
      JSON.stringify({ tmLink: planEx.tmLink, linkedTM: planEx.linkedTM }),
    );
  } finally {
    await browser.close();
  }
}

export async function runE2E() {
  await checkTmRenameMergeExisting();
  await checkTmTrimRenameDelete();
  await checkRolloverAllLeaveAlone();
  await checkMergePlanTmLink();
  return results;
}