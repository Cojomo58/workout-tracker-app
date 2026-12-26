/**
 * Header sync chip: Guest, a stubbed failing upsert (Error), an offline save
 * (Pending, then Synced after reconnect), and the signed-out banner.
 * Requires a dev server started with VITE_TEST_HOOKS=1 and the stub Supabase URL.
 */

import { chromium } from 'playwright';
import { mkdir } from 'fs/promises';
import { artifactsDir } from '../lib/test-server.mjs';

const baseURL = process.env.VERIFY_BASE_URL || 'http://127.0.0.1:5213/workout-tracker-app/';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const shotDir = artifactsDir('sync-status');

const PLAN = {
  savedAt: 1764000000000,
  exercises: [{ name: 'Row', type: 'strength', sets: [{ weight: '50', reps: '10' }] }],
};

function session() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    expires_in: 60 * 60 * 24,
    expires_at: now + 60 * 60 * 24,
    token_type: 'bearer',
    user: {
      id: USER_ID,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'lifter@example.com',
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
      created_at: '2026-01-01T00:00:00.000Z',
    },
  };
}

function appStorage(signedIn) {
  const data = {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([{
      id: 1,
      name: 'Block',
      weeks: 4,
      template: {
        monday: { name: 'Upper', exercises: [{ name: 'Bench Press', sets: '1', reps: '' }] },
        tuesday: { name: '', exercises: [] },
        wednesday: { name: 'Pull', exercises: [{ name: 'Row', sets: '1', reps: '10' }] },
        thursday: { name: '', exercises: [] },
        friday: { name: '', exercises: [] },
        saturday: { name: '', exercises: [] },
        sunday: { name: '', exercises: [] },
      },
    }]),
    'workout-logs': JSON.stringify({}),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: {
        name: 'Cycle',
        startDate: '2026-11-01',
        currentWeek: 1,
        plans: { 'week1-wednesday': PLAN },
      },
    }),
    'training-maxes': JSON.stringify({}),
  };
  if (signedIn) data['sb-stub-auth-token'] = JSON.stringify(session());
  return data;
}

async function openPage(storage, { width = 1280, height = 800 } = {}) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, storage);
  const page = await context.newPage();
  const mode = { upsert: 'ok' };
  const counts = { ok: 0, fail: 0 };
  page.on('pageerror', (err) => console.error('PAGEERROR', err.message));
  await page.route('**/*stub.supabase.co/**', async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes('/auth/v1/logout')) {
      await route.fulfill({ status: 204, body: '' });
      return;
    }
    if (url.includes('/rest/v1/user_data')) {
      const prefer = req.headers()['prefer'] || '';
      const isUpsert = req.method() === 'POST' && prefer.includes('merge-duplicates');
      if (req.method() === 'GET') {
        await route.fulfill({
          status: 406,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'PGRST116',
            message: 'JSON object requested, multiple (or no) rows returned',
            details: 'The result contains 0 rows',
            hint: null,
          }),
        });
        return;
      }
      if (isUpsert && mode.upsert === 'offline') {
        await route.abort('internetdisconnected');
        return;
      }
      if (isUpsert && mode.upsert === 'fail') {
        counts.fail += 1;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            code: '57014',
            message: 'stubbed upsert failure',
            details: null,
            hint: null,
          }),
        });
        return;
      }
      if (isUpsert) counts.ok += 1;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: '[]',
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  return { browser, context, page, mode, counts };
}

async function waitForApp(page) {
  await page.goto(`${baseURL}?testhooks=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const text = document.body?.innerText || '';
    return !text.includes('Syncing your workouts') && !text.includes('Checking sign-in');
  }, { timeout: 15000 });
  await page.locator('[data-sync-status]').waitFor({ timeout: 10000 });
}

async function chipStatus(page) {
  return page.locator('[data-sync-status]').getAttribute('data-sync-status');
}

async function waitForStatus(page, expected, timeout = 8000) {
  await page.waitForFunction((value) => {
    return document.querySelector('[data-sync-status]')?.getAttribute('data-sync-status') === value;
  }, expected, { timeout });
}

async function waitForCount(counts, key, min, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (counts[key] >= min) return;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${key} upserts >= ${min}, saw ${counts[key]}`);
}

async function shot(page, name) {
  await mkdir(shotDir, { recursive: true });
  await page.screenshot({ path: `${shotDir}/${name}.png` });
}

function assertChipInside(box, viewport, label) {
  if (!box) throw new Error(`${label}: chip has no box`);
  if (box.x < 0 || box.y < 0 || box.x + box.width > viewport.width + 1) {
    throw new Error(`${label}: chip outside viewport ${JSON.stringify(box)} in ${viewport.width}px`);
  }
}

export async function runE2E() {
  const results = [];
  const record = (name, errors, observed) => {
    const pass = errors.length === 0;
    results.push({ name, pass, observed: pass ? observed : errors.join('; ') });
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? `: ${observed}` : `: ${errors.join('; ')}`}`);
  };

  const guest = await openPage(appStorage(false), { width: 390, height: 844 });
  try {
    await waitForApp(guest.page);
    const errors = [];
    const status = await chipStatus(guest.page);
    const label = (await guest.page.locator('[data-sync-status]').innerText()).trim();
    if (status !== 'guest' || label !== 'Guest') errors.push(`status=${status} label=${label}`);
    if (await guest.page.locator('[data-signed-out-banner]').count()) errors.push('guest showed the signed-out banner');
    assertChipInside(
      await guest.page.locator('[data-sync-status]').boundingBox(),
      guest.page.viewportSize(),
      'guest',
    );
    await shot(guest.page, 'sync-guest-mobile');
    record('guest chip with no banner', errors, 'Guest on a phone-width header');
  } catch (err) {
    record('guest chip with no banner', [err.message], '');
  } finally {
    await guest.browser.close();
  }

  const failing = await openPage(appStorage(true));
  try {
    failing.mode.upsert = 'fail';
    await waitForApp(failing.page);
    await waitForStatus(failing.page, 'error', 10000);
    await waitForCount(failing.counts, 'fail', 1);
    const errors = [];
    const label = (await failing.page.locator('[data-sync-status]').innerText()).trim();
    const title = await failing.page.locator('[data-sync-status]').getAttribute('title');
    if (label !== 'Error') errors.push(`label=${label}`);
    if (!title || !title.includes('stubbed upsert failure')) errors.push(`title=${title}`);
    if (await failing.page.locator('[data-signed-out-banner]').count()) errors.push('error state showed the signed-out banner');
    await shot(failing.page, 'sync-error');
    failing.mode.upsert = 'ok';
    const okBefore = failing.counts.ok;
    await failing.page.locator('[data-sync-status="error"]').click();
    await waitForCount(failing.counts, 'ok', okBefore + 1);
    await waitForStatus(failing.page, 'synced');
    await shot(failing.page, 'sync-synced');
    record('stubbed failing upsert shows Error', errors, 'Error, then tap retries to Synced');
  } catch (err) {
    await shot(failing.page, 'sync-error-failed').catch(() => {});
    record('stubbed failing upsert shows Error', [err.message], '');
  } finally {
    await failing.browser.close();
  }

  const offline = await openPage(appStorage(true));
  try {
    await waitForApp(offline.page);
    await waitForCount(offline.counts, 'ok', 1);
    await waitForStatus(offline.page, 'synced');
    await offline.page.waitForFunction(() => window.__wtTestHooks?.getBlockMetadata, { timeout: 8000 });
    const planBefore = await offline.page.evaluate(() => {
      return window.__wtTestHooks.getBlockMetadata()?.[1]?.plans?.['week1-wednesday'] || null;
    });
    if (!planBefore) throw new Error('fixture plan was not loaded');
    offline.mode.upsert = 'offline';
    await offline.context.setOffline(true);
    await offline.page.getByRole('heading', { name: 'Monday' }).click();
    await offline.page.getByRole('button', { name: 'Save Workout' }).click();
    await waitForStatus(offline.page, 'pending', 8000);
    await offline.page.evaluate(() => window.scrollTo(0, 0));
    await shot(offline.page, 'sync-pending');
    await offline.page.waitForTimeout(2500);
    const mid = await chipStatus(offline.page);
    const errors = [];
    if (mid !== 'pending') errors.push(`after offline save, status stayed ${mid}`);
    offline.mode.upsert = 'ok';
    await offline.context.setOffline(false);
    await waitForStatus(offline.page, 'synced', 10000);
    const planAfter = await offline.page.evaluate(() => {
      return window.__wtTestHooks.getBlockMetadata()?.[1]?.plans?.['week1-wednesday'] || null;
    });
    if (JSON.stringify(planAfter) !== JSON.stringify(planBefore)) {
      errors.push(`wednesday plan changed: ${JSON.stringify(planAfter)}`);
    }
    const body = await offline.page.locator('body').innerText();
    if (!body.includes('Planned')) errors.push('Planned tag missing after the save');
    await offline.page.evaluate(() => window.scrollTo(0, 0));
    await shot(offline.page, 'sync-reconnected');
    record('offline save shows Pending then Synced', errors, 'Pending while offline, Synced after reconnect, plan untouched');
  } catch (err) {
    await shot(offline.page, 'sync-offline-failed').catch(() => {});
    record('offline save shows Pending then Synced', [err.message], '');
  } finally {
    await offline.browser.close();
  }

  const signedOut = await openPage(appStorage(true), { width: 390, height: 844 });
  try {
    await waitForApp(signedOut.page);
    await waitForCount(signedOut.counts, 'ok', 1);
    await waitForStatus(signedOut.page, 'synced');
    await signedOut.page.locator('button[title="Sign out of cloud sync"]').click();
    await signedOut.page.locator('[data-signed-out-banner]').waitFor({ timeout: 8000 });
    await waitForStatus(signedOut.page, 'signed-out');
    const errors = [];
    const banner = (await signedOut.page.locator('[data-signed-out-banner]').innerText()).replace(/\s+/g, ' ').trim();
    if (!banner.includes('Signed out. Cloud sync is off until you sign in again.')) {
      errors.push(`banner=${banner}`);
    }
    const label = (await signedOut.page.locator('[data-sync-status]').innerText()).trim();
    if (label !== 'Signed out') errors.push(`label=${label}`);
    assertChipInside(
      await signedOut.page.locator('[data-sync-status]').boundingBox(),
      signedOut.page.viewportSize(),
      'signed-out',
    );
    await shot(signedOut.page, 'sync-signed-out-mobile');
    await signedOut.page.getByRole('button', { name: 'Dismiss signed out notice' }).click();
    if (await signedOut.page.locator('[data-signed-out-banner]').count()) errors.push('banner stayed after dismiss');
    if (await chipStatus(signedOut.page) !== 'signed-out') errors.push('chip left Signed out when the banner was dismissed');
    record('signed-out banner and chip', errors, 'banner on SIGNED_OUT, chip stays after dismiss');
  } catch (err) {
    await shot(signedOut.page, 'sync-signed-out-failed').catch(() => {});
    record('signed-out banner and chip', [err.message], '');
  } finally {
    await signedOut.browser.close();
  }

  return results;
}
