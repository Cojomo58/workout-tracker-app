/**
 * Browser verification for Round 5 maintenance-mode cleanup & Inline Barbell Plate Breakdown:
 * - Mobile 375x812 viewport throughout
 * - Inline Barbell Plate Breakdown toggle & per-side readout (hidden by default, 205/237.5/45 lb)
 * - Editing exercise name in LogView preserves user-typed notes (no mid-typing erasure)
 * - Tabata Work/Rest inputs can be cleared while typing without snapping back
 * - Leave & Keep Draft flushes recent edits (<500ms) immediately to localStorage
 * - TemplateView mobile Up/Down reorder buttons & clearable Block Weeks input
 * - CalendarView keyboard Enter opens LogView, ProgressView tmFilter empty state, zero page errors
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
    1: { name: 'Maintenance Cycle', startDate: '2027-01-01', currentWeek: 1 },
  }),
  'training-maxes': JSON.stringify({
    'Bench Press': { true1RM: 250, trainingMaxPercent: 90, trainingMax: 225, lastUpdated: '2027-01-01', history: [] },
  }),
  'workout-blocks': JSON.stringify([{
    id: 1,
    name: 'Maintenance Cycle',
    weeks: 4,
    template: {
      monday: {
        name: 'Upper Push',
        exercises: [
          { name: 'Bench Press', type: 'strength', sets: 3, reps: '5', technique: '', rest: '2 min' },
          { name: 'Bike Tabata', type: 'tabata', sets: 1, reps: '8', technique: '', rest: '60 sec' },
        ],
      },
    },
  }]),
};

export async function runE2E() {
  const baseUrl = process.env.VERIFY_BASE_URL;
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.addInitScript((s) => {
      localStorage.clear();
      Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v));
    }, seeded);

    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    // 1. Keyboard Enter on Calendar day card opens LogView
    const mondayCard = page.locator('[role="button"]', { hasText: 'Upper Push' }).first();
    await mondayCard.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Save Workout' }).waitFor({ state: 'visible', timeout: 8000 });
    add('Calendar day card opens LogView via keyboard Enter', true, 'LogView visible');

    // 2. Inline Barbell Plate Breakdown (hidden by default, toggle on -> accurate per-side math)
    const initialPlateCount = await page.getByTestId('plate-breakdown').count();
    await page.getByRole('textbox', { name: 'Set 1 weight', exact: true }).fill('205');
    await page.getByRole('textbox', { name: 'Set 2 weight', exact: true }).fill('237.5');
    await page.getByRole('textbox', { name: 'Set 3 weight', exact: true }).fill('45');

    const toggleBtn = page.getByTestId('toggle-plates').first();
    await toggleBtn.click();
    const plateTexts = await page.getByTestId('plate-breakdown').allInnerTexts();
    const platesOk = initialPlateCount === 0
      && plateTexts.some((t) => t.includes('45 + 35 /side'))
      && plateTexts.some((t) => t.includes('45 + 45 + 5 /side') && t.includes('+1.25'))
      && plateTexts.some((t) => /bar only/i.test(t));
    add('Inline Barbell Plate Breakdown shows accurate per-side plates on toggle', platesOk,
      `initial=${initialPlateCount}, texts=${JSON.stringify(plateTexts)}`);

    await toggleBtn.click();
    const collapsedCount = await page.getByTestId('plate-breakdown').count();
    add('Inline Barbell Plate Breakdown collapses cleanly on second tap', collapsedCount === 0, `count=${collapsedCount}`);

    // 3. Mid-typing exercise rename preserves user-typed notes
    await page.getByRole('button', { name: /\+ Add note/i }).click();
    const noteBox = page.locator('textarea').first();
    await noteBox.fill('Paused 1s on chest');
    const nameInput = page.locator('input[value="Bench Press"]').first();
    await nameInput.fill('Bench Press (Paused)');
    const noteAfterRename = await noteBox.inputValue();
    add('Mid-typing exercise rename keeps user notes intact', noteAfterRename === 'Paused 1s on chest', `note="${noteAfterRename}"`);

    // 4. Tabata Work/Rest inputs can be cleared while typing
    await page.getByText('Bike Tabata').click();
    const workInput = page.getByRole('textbox', { name: /work/i }).first();
    await workInput.fill('');
    const clearedWork = await workInput.inputValue();
    await workInput.fill('30');
    const updatedWork = await workInput.inputValue();
    add('Tabata Work(s) input clears without snapping back to 20', clearedWork === '' && updatedWork === '30',
      `cleared="${clearedWork}", updated="${updatedWork}"`);

    // 5. Leave & Keep Draft flushes immediate edit (<500ms debounce window)
    const set1Reps = page.getByRole('textbox', { name: 'Set 1 reps', exact: true });
    await page.getByText('Bench Press (Paused)').click();
    await set1Reps.fill('7');
    // Immediately click Close button (header X) and Leave & Keep Draft before 500ms debounce fires
    await page.locator('button[title="Close workout"], button[aria-label*="Close"], button[title*="Back"]').first().click().catch(async () => {
      // Fallback: find the top-left X button in log header
      await page.locator('header button, .sticky button').first().click();
    });
    const keepBtn = page.getByRole('button', { name: /Leave \(keep draft\)/i });
    const modalVisible = await keepBtn.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false);
    if (modalVisible) {
      await keepBtn.click();
      await page.getByText('Upper Push').waitFor({ state: 'visible', timeout: 5000 });
    }
    const savedDraftReps = await page.evaluate(() => {
      const drafts = JSON.parse(localStorage.getItem('workout-drafts') || '{}');
      const d = drafts['block1-week1-monday'];
      return d?.exercises?.[0]?.sets?.[0]?.reps ?? null;
    });
    add('Leave & Keep Draft flushes edit within 500ms debounce window', modalVisible && savedDraftReps === '7',
      `modal=${modalVisible}, draftReps=${savedDraftReps}`);

    // 6. TemplateView mobile reorder + clearable Block Weeks
    await page.getByRole('button', { name: 'Template' }).click();
    await page.getByRole('heading', { name: 'Edit Workout Template' }).waitFor({ state: 'visible', timeout: 8000 });
    const weeksInput = page.locator('input[aria-label*="week" i], input[type="number"]').first();
    await weeksInput.fill('');
    const weeksCleared = await weeksInput.inputValue();
    await weeksInput.fill('6');
    await weeksInput.blur();
    const weeksAfterBlur = await weeksInput.inputValue();
    add('TemplateView Block Weeks clears during typing and commits on blur', weeksCleared === '' && weeksAfterBlur === '6',
      `cleared="${weeksCleared}", afterBlur="${weeksAfterBlur}"`);

    const moveDownBtn = page.getByRole('button', { name: /Move Bench Press down/i }).first();
    const hasMoveDown = await moveDownBtn.isVisible().catch(() => false);
    let reorderedOk = false;
    if (hasMoveDown) {
      await moveDownBtn.click();
      const firstExVal = await page.getByRole('textbox', { name: 'Exercise 1 name', exact: true }).inputValue();
      reorderedOk = firstExVal === 'Bike Tabata';
    }
    add('TemplateView mobile reorder swaps exercise order', hasMoveDown && reorderedOk,
      `hasMoveDown=${hasMoveDown}, reorderedOk=${reorderedOk}`);

    // 7. ProgressView Training Maxes empty filter state
    await page.getByRole('button', { name: 'Progress' }).click();
    await page.getByRole('heading', { name: 'Progress Tracker' }).waitFor({ state: 'visible', timeout: 8000 });
    await page.getByRole('button', { name: /Training Maxes/i }).click();
    const tmSearch = page.getByPlaceholder(/Filter training maxes|Search training maxes/i).first();
    await tmSearch.fill('zzzz-no-match');
    const emptyVisible = await page.getByText(/No training maxes match/i).isVisible();
    add('ProgressView Training Maxes shows empty state on unmatched filter', emptyVisible, `emptyVisible=${emptyVisible}`);

    add('zero page errors across Round 5 mobile 375px flows', errors.length === 0, errors.join('; ') || '0 errors');
    await ctx.close();
  } finally {
    await browser.close();
  }

  return results;
}
