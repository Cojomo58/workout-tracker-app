import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import {
  storageOrphanTmFixture,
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

async function checkTmRenameDelete() {
  const { browser, page } = await newPageWithStorage(storageOrphanTmFixture());
  try {
    await waitForAppReady(page);
    await openProgressTrainingMaxes(page);
    const card = page.locator('[data-tm-name="Rack Pull "]');
    await card.waitFor({ timeout: 8000 });
    await card.getByTestId('tm-rename').click();
    const renameInput = card.locator('input[aria-label="Rename training max"]');
    await renameInput.fill('Rack Pull');
    await card.getByTestId('tm-rename-save').click();
    await page.waitForFunction(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return Boolean(tms['Rack Pull']) && !tms['Rack Pull '];
    }, { timeout: 8000 });
    const renamed = await page.evaluate(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return !!(tms['Rack Pull'] && !tms['Rack Pull ']);
    });
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await openProgressTrainingMaxes(page);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'e2e-tm-rename.png'), fullPage: true });
    const renamedCard = page.locator('[data-tm-name="Rack Pull"]');
    await renamedCard.waitFor({ timeout: 8000 });
    page.once('dialog', (d) => d.accept());
    await renamedCard.getByTestId('tm-delete').click();
    await page.waitForFunction(() => Object.keys(window.__wtTestHooks.getTrainingMaxes()).length === 0, { timeout: 8000 });
    const deleted = await page.evaluate(() => Object.keys(window.__wtTestHooks.getTrainingMaxes()).length === 0);
    await page.screenshot({ path: path.join(MEDIA_DIR, 'e2e-tm-delete.png'), fullPage: true });
    record(
      'tm-rename-delete-ui',
      renamed && deleted,
      'Progress TM section: rename orphan trailing-space TM, then delete',
      `renamed=${renamed}; deleted=${deleted}`,
    );
  } finally {
    await browser.close();
  }
}

async function checkRolloverLeaveAlone() {
  const { browser, page } = await newPageWithStorage(storageRolloverLeaveAloneFixture());
  try {
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'New Cycle' }).click();
    await page.waitForSelector('text=Roll Training Maxes Forward', { timeout: 8000 });
    await page.getByTestId('rollover-leave-alone-0').check();
    await page.getByRole('button', { name: /Apply/ }).click();
    await page.waitForTimeout(600);
    const tm = await page.evaluate(() => window.__wtTestHooks.getTrainingMaxes().Squat?.trainingMax);
    const block = await page.evaluate(() => window.__wtTestHooks.getCurrentBlock());
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'e2e-rollover-leave-alone.png'), fullPage: true });
    record(
      'rollover-leave-alone',
      tm === 270 && block === 2,
      'New Cycle modal: leave Squat alone, Apply & Start Cycle',
      `Squat TM=${tm} (want 270); block=${block} (want 2)`,
    );
  } finally {
    await browser.close();
  }
}

async function checkMergePlanTmLink() {
  const { browser, page } = await newPageWithStorage(storagePlanTmLinkMergeFixture());
  try {
    await waitForAppReady(page);
    await page.evaluate(() => {
      window.__wtTestHooks.mergeExercises(['db bench'], 'Dumbbell Bench Press');
    });
    await page.waitForTimeout(400);
    const plan = await page.evaluate(() => {
      const meta = window.__wtTestHooks.getBlockMetadata();
      const ex = meta[1].plans['week2-friday'].exercises[0];
      return {
        tmLink: ex.tmLink,
        linkedTM: ex.linkedTM,
        keys: Object.keys(meta[1].plans),
      };
    });
    await page.getByRole('button', { name: 'Calendar' }).click();
    await page.getByRole('button', { name: 'Next week' }).click();
    await page.getByRole('heading', { name: 'Friday' }).click();
    await page.waitForTimeout(500);
    const banner = await page.evaluate(() => document.body.innerText.includes('Loaded your plan'));
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await page.screenshot({ path: path.join(MEDIA_DIR, 'e2e-plan-after-merge.png'), fullPage: true });
    record(
      'merge-plan-tmlink',
      plan.tmLink === 'Dumbbell Bench Press'
        && plan.linkedTM === 'Dumbbell Bench Press'
        && plan.keys[0] === 'week2-friday'
        && banner,
      'mergeExercises then reopen saved plan from Calendar',
      JSON.stringify(plan) + `; planBanner=${banner}`,
    );
  } finally {
    await browser.close();
  }
}

export async function runE2E() {
  await checkTmRenameDelete();
  await checkRolloverLeaveAlone();
  await checkMergePlanTmLink();
  return results;
}