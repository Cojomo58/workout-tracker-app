import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { storageRackPullHistoryMergeFixture } from './fixtures.mjs';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5202/workout-tracker-app/';
const MEDIA_DIR = process.env.TM_MERGE_HISTORY_MEDIA_DIR
  || '/cursor/stores/self/media/tm-merge-history-jan2027';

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

async function checkRackPullMergeHistory() {
  const { browser, page } = await newPageWithStorage(storageRackPullHistoryMergeFixture());
  try {
    await waitForAppReady(page);
    await openProgressTrainingMaxes(page);
    const trailingCard = page.locator('[data-tm-name="Rack Pull "]');
    await trailingCard.waitFor({ timeout: 8000 });
    await trailingCard.getByTestId('tm-rename').click();
    await trailingCard.locator('input[aria-label="Rename training max"]').fill('Rack Pull');
    await trailingCard.getByTestId('tm-rename-save').click();
    await page.waitForFunction(() => {
      const tms = window.__wtTestHooks.getTrainingMaxes();
      return Boolean(tms['Rack Pull']) && !tms['Rack Pull '] && tms['Rack Pull'].trainingMax === 377.5;
    }, { timeout: 8000 });

    const state = await page.evaluate(() => ({
      tm: window.__wtTestHooks.getTrainingMaxes()['Rack Pull'],
      meta: window.__wtTestHooks.getBlockMetadata(),
    }));

    const card = page.locator('[data-tm-name="Rack Pull"]');
    await card.waitFor({ timeout: 5000 });
    const cycleLine = await card.locator('p[title="Training max by cycle"]').textContent();

    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    await injectProofBanner(
      page,
      `Rack Pull merge: TM=${state.tm?.trainingMax} history=${state.tm?.history?.length} cycle="${cycleLine?.trim()}"`,
    );
    await openProgressTrainingMaxes(page);
    await page.screenshot({
      path: path.join(MEDIA_DIR, 'rack-pull-merge-cycle-history.png'),
      fullPage: true,
    });

    const snapKeys = Object.entries(state.meta || {})
      .flatMap(([b, m]) => Object.keys(m.trainingMaxSnapshot || {}).map((k) => `${b}:${k}`));
    const pass = state.tm?.trainingMax === 377.5
      && state.tm?.true1RM === 419
      && (state.tm?.history?.length || 0) >= 2
      && cycleLine?.includes('C8')
      && cycleLine?.includes('C12')
      && !snapKeys.some((k) => k.includes('Rack Pull '));
    record(
      'rack-pull-merge-history',
      pass,
      'Rename Rack Pull into Rack Pull preserves TM and cycle line',
      JSON.stringify({ tm: state.tm, cycleLine: cycleLine?.trim(), snapKeys }),
    );
  } finally {
    await browser.close();
  }
}

export async function runE2E() {
  await checkRackPullMergeHistory();
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runE2E().then((r) => process.exit(r.some((x) => !x.pass) ? 1 : 0));
}