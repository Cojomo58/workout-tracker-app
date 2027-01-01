# Workout Tracker App

## Project Overview
React-based workout tracking application for logging strength training, cardio, and Tabata/HIIT workouts with progression analytics and personal record tracking. Supports cloud sync via Supabase with offline-first localStorage fallback. Organizes workouts into named training cycles (blocks) with multi-week navigation. Supports percentage-based programming via per-exercise training maxes.

## Tech Stack
- **Frontend**: React 19 (single-page application)
- **Build Tool**: Vite 8 (uses Rolldown bundler: ~3x faster builds)
- **Styling**: Tailwind CSS 4.3 (Vite plugin, no postcss.config.js or tailwind.config.js)
- **Charts**: Recharts 3.7
- **Icons**: Lucide React 1.x
- **Search**: Fuse.js (fuzzy search)
- **Backend**: Supabase (PostgreSQL + Auth) -- optional, app works without it
- **Storage**: Dual -- localStorage (always) + Supabase cloud (when logged in)

## Project Structure
```
workout-tracker-app/
├── .github/workflows/     # PR Check (pure checks + build) and GitHub Pages deploy
├── docs/diagrams/         # Standalone SVG architecture and workout flow diagrams
├── public/                # Web manifest and PWA icons
├── src/
│   ├── App.jsx            # Main shell (state, sync, draft flush, memoized lookups, ErrorBoundary + lazy routes)
│   ├── components/
│   │   ├── CalendarView.jsx  # Calendar tab (cycle header, week nav, uncommitted drafts, day cards)
│   │   ├── LogView.jsx       # Eager-loaded Log tab (offline-safe at the gym; accordion, set grids, timers, Save/Plan bar)
│   │   ├── TemplateView.jsx  # Lazy-loaded Template editor tab (block settings, waves, backup/reset)
│   │   ├── ProgressView.jsx  # Lazy-loaded Progress tab (Recharts, Fuse.js search, TM & cleanup)
│   │   ├── WorkoutModals.jsx # Exit, PR, TM suggestion, rollover, TM, auth, import, onboarding modals
│   │   └── SharedUI.jsx      # SyncStatusChip, ExerciseTypeBadge, ModalHeader, AuthFeedback, NumberField, RestTimerBar, SessionClockDisplay, DraftStatusLabel
│   ├── storage.js         # localStorage helpers (week mirror, monotonic sync-pending tokens, drafts, chunk error detection)
│   ├── prEngine.js        # Unified PR engine (cross-unit cardio), history, progression, volume, pace, TM lookup, date/time formatters
│   ├── workoutPure.js     # Pure training-max, prescription, session clock, date/slot helpers, previous-session map, metadata cascades, similarity helpers
│   ├── prefillWeek.js     # Pure new-week set prefill rules
│   ├── backupImport.js    # Pure backup v2.1 validation and export payload builder
│   ├── starterTemplates.js # ALL_DAYS, DAY_LABELS, createEmptyBlock, STARTER_TEMPLATES
│   ├── syncStatus.js      # Pure sync-status chip state machine
│   ├── ErrorBoundary.jsx  # Top-level and lazy-route crash/chunk-load recovery fallback
│   ├── supabaseClient.js  # Optional Supabase client singleton
│   ├── main.jsx           # React entry point
│   └── index.css          # @import "tailwindcss" + @theme block (custom colors/animations)
├── supabase/schema.sql    # user_data DDL, row level security, updated_at trigger
├── scripts/               # Pure unit checks, Playwright E2E suites, shared test-server.mjs, verify-rls.mjs
├── .env.local             # Supabase credentials (gitignored)
├── index.html             # HTML template
├── package.json           # Dependencies and check/verify scripts
└── vite.config.js         # Vite 8 + @tailwindcss/vite + Rolldown vendor splitting (base: /workout-tracker-app/)
```
Note: `tailwind.config.js` and `postcss.config.js` were removed in the Tailwind 4 migration.
Custom theme tokens (gold/volume colors, pr-bounce/timer-pulse animations) live in `src/index.css` under `@theme`.

## Key Data Structures

### Training Cycle Metadata
```javascript
blockMetadata = {
  1: { name: "Spring 2025 Hypertrophy", startDate: "2025-01-15", currentWeek: 3,
       trainingMaxSnapshot: { "Bench Press": { true1RM: 236, trainingMax: 212.5, trainingMaxPercent: 90 } },
       plans: { "week4-friday": { exercises: [...], savedAt: 1737000000000 } } },
  2: { name: "Summer Cut", startDate: "2025-04-01", currentWeek: 1, trainingMaxSnapshot: { ... } }
}
// currentBlock: integer: which block is active (1-N)
// plans: exercises set up for a future day that hasn't been trained yet (see Planning ahead v3.1): not a log
```

### Workout Log Entry
```javascript
workoutLogs = {
  "block1-week1-monday": {
    date: "2024-01-15",
    exercises: [{ name, type, sets, notes }],
    prsHit: 2,
    durationSeconds: 3852   // total session length; omitted on logs saved before v2.7
  }
}
// Keys always use the pattern: block${currentBlock}-week${weekNum}-${day}
```

### Exercise Set Structures
```javascript
// Strength
{ weight: "185", reps: "8" }

// Cardio
{ distance: "3.5", time: "28:30", unit: "miles" | "km" }

// Tabata
{ rounds: "8", workSeconds: "20", restSeconds: "10", calories: "150" }

// Bodyweight
{ reps: "25", holdTime: "60" }  // holdTime in seconds
```

### Personal Records
```javascript
personalRecords = {
  "Bench Press": {
    maxWeight: { value, date, reps },
    maxVolume: { value, weight, reps },
    estimated1RM: { value, weight, reps }
  },
  "Running": {
    maxDistance: { value, unit },
    fastestPace: { value, displayValue }
  },
  "Bike Tabata": {
    mostRounds: { value, workSeconds, restSeconds },
    mostSets: { value }
  },
  "Push-ups": {
    maxReps: { value, date },
    longestHold: { value, date }
  }
}
// PRs are standalone: NOT tied to any block. They accumulate globally across all cycles.
```

### Training Maxes
```javascript
trainingMaxes = {
  "Bench Press": {
    true1RM: 225,
    trainingMaxPercent: 90,
    trainingMax: 202.5,   // roundToNearest2_5(true1RM * trainingMaxPercent / 100)
    lastUpdated: "2025-01-15",
    auto: true,           // optional, set by auto-TM effect (v3.2); absent = manual TM
    history: [{ true1RM, trainingMax, date, source }]  // append-only, history[0] is oldest
  }
}
// A manual edit appends the saved value dated that day. Auto-raise appends only the displaced value.
// Global (not block-specific). Used to auto-fill set weights from template % of TM.
// roundToNearest2_5(): rounds to nearest 2.5 lb increment
// getPercentageWeight(exerciseName, pct): returns tm.trainingMax * pct / 100, rounded
// saveTrainingMax(exerciseName, true1RM, pct): sets or updates entry
```

### Template Exercise (with TM support)
```javascript
// blocks[0].template[dayKey].exercises[n]
{ name, sets, reps, technique, rest, percentage, tmLink }
// percentage (optional): % of training max used to auto-fill set weights
// tmLink (optional): explicit training max key to use instead of matching by exercise name
// Live lb preview shown in template editor when a matching TM exists
```

## Key Functions (App.jsx)
- `exportData()`: JSON backup export (version 2.1): includes currentBlock, blockMetadata, trainingMaxes
- `importData()`: JSON restore with shape validation; backward compatible (v1.x recalculates PRs from logs)
- `migrateHistoricalPRs()`: Recalculate PRs from workout logs
- `checkForPRs()`: Detect new PRs during save
- `computePRsForExercise(basePRs, name, sets, date, logKey, type)`: Returns a NEW PR map with one exercise folded in: reduce it over a session's exercises (was `updatePRs()`, which called `setPersonalRecords` off a stale closure)
- `handleSaveWorkout()`: The only path that commits a workout log; verifies the localStorage write before discarding the draft
- `handleSavePlan()`: Saves a future day's exercises as a plan (`blockMetadata[block].plans`) without logging a workout: see Planning ahead (v3.1)
- `getPlan(block, week, day)` / `savePlan(block, week, day, exercises)` / `deletePlan(block, week, day)`: Read/write/remove a single plan, all via functional `setBlockMetadata` updates
- `todayLocalISO()`: Today's LOCAL `YYYY-MM-DD`: use instead of `toISOString().split('T')[0]`, which is UTC
- `resolveStartWeek()` / `parseLogKey()` / `earliestDateForBlock()` / `readWeekMirror()`: module-level helpers next to `getNextUpSlot`
- `readSyncPending()` / `markSyncPending(userId)` / `clearSyncPending(token)`: module-level helpers next to `readWeekMirror` for the `cloud-sync-pending` marker (see Unsynced-save marker v3.3)
- `getAllExerciseHistory()`: Get all-time exercise history across all blocks
- `getAllExerciseNames()`: Get unique exercise names for fuzzy search
- `handleAuth()`: Email/password sign-in via Supabase. Sign-up runs only when `VITE_ALLOW_SIGNUP` is the string `true`. Forgot password calls `resetPasswordForEmail`. The login form uses `name` plus `autocomplete="username"` / `autocomplete="current-password"` and `method="post"`, and submit reads the DOM fields so a password manager fill is what gets sent.
- `handleLogout()`: Sign out, revert to guest mode
- `saveToSupabase()`: Debounced (1s) cloud save of all data
- `loadFromLocalStorage()`: Load all data from localStorage (seeds blockMetadata for existing users)
- `loadFromCloud()`: Load all data from Supabase + cache to localStorage
- `roundToNearest2_5()`: Round weight to nearest 2.5 lb increment
- `estimate1RM(weight, reps)`: `src/workoutPure.js`. Epley formula estimate (used by the auto-TM effect and many other places)
- `deriveTrainingMax(true1RM, pct)`: Calculate training max from 1RM and percentage
- `getPercentageWeight(exerciseName, percentage)`: Get auto-fill weight for a given TM%
- `saveTrainingMax(exerciseName, true1RM, pct)`: Save/update a training max entry (wraps `foldTrainingMax`)
- `foldTrainingMax(prevMap, name, true1RM, pct, today)`: Module-level, pure: returns a NEW TM map with one entry folded in; lets the cycle rollover build a whole map synchronously
- `buildAutoTrainingMaxes(logs, tmMap, today)`: `src/workoutPure.js`. Auto-create and auto-raise TMs; returns `{ map, changed }` or the original reference if unchanged (stops the effect loop)
- `lookupTrainingMax(name)` / `resolveTMKey(name, tmLink, tmKeys)`: Tolerant TM lookup (exact → case-insensitive) and full resolution (`tmLink` → exact → case-insensitive → fuzzy)
- `buildCycleRolloverSuggestions(blockNum)`: What every trained exercise's TM should become next cycle: `{ rows, untrained }`, writes nothing
- `startNewCycle(rowsToApply)`: The only path that advances a cycle; applies confirmed TMs and snapshots both cycles
- `cycleIncrementFor(name)`: `src/workoutPure.js`. +10 lb lower body / +5 lb upper body standard cycle bump
- `snapshotTrainingMaxes(tmMap)`: Strip a TM map down to the per-cycle record stored on `blockMetadata`

## Training Cycle (Block) Management
- `currentBlock` (int): Active block number, starts at 1, increments when user starts a new cycle
- `blockMetadata`: Named cycles with start dates, stored separately from the workout template
- `highestBlockWithData`: Computed: max block number with any logs or metadata. Only used to pick the next block number in "New Cycle".
- Template (`blocks[0]`): Single shared template used across all cycles; users edit it for the next cycle
- Starting a new block: increments `currentBlock`, resets `currentWeek` to 1, copies no data
- **Every cycle always has a metadata entry.** Both load paths *merge* seeds into `blockMetadata` rather than replacing it, and an effect creates a missing entry for `currentBlock` (start date inferred from that block's earliest log via `earliestDateForBlock()`). This is load-bearing: see below.

### `isViewingCurrentBlock` was removed (v2.9)
- It gated both the Save Workout button and calendar-card clickability. Whenever `currentBlock` ran ahead of `highestBlockWithData` the Save button was **not rendered at all**, and since saving is the only way to give a block data, the state was a permanent deadlock: no save → no logs → still hidden.
- The way in was `loadFromCloud`: it set `currentBlock` from `data.current_block` with no clamp, and when `block_metadata` came back empty it *replaced* the metadata map with a block-1-only seed, deleting the active cycle's entry. The guarded autosave effect then wrote that truncated map back to Supabase.
- Both are fixed (clamp + merge), but the gate itself is gone: past cycles aren't browsable anyway, so it had nothing left to protect. The Save button is always rendered, `disabled` only when no named exercise exists.

### Past cycles are not browsable (v2.8)
- The block navigation row (prev/next chevrons + "Block N" pill) and the amber read-only history banner were **removed**: the Calendar always shows the newest cycle, and only its name is displayed. Week navigation is unaffected.
- Old blocks' logs are **not deleted**: they remain in localStorage/Supabase and in every export, and PRs still aggregate across all cycles via `getAllExerciseHistory()`. They are simply unreachable in the UI.
- On load, `currentBlock` is clamped forward to the highest block with data in **both** paths, so a stored `current-block` pointing at an old cycle self-corrects.
- `getLastPopulatedWeek()` was deleted with the chevrons that were its only caller.

### "Next up" landing (v2.8)
- `getNextUpSlot(blockNum, logs, template)` (module-level, next to `ALL_DAYS`) returns `{ week, day }` for the training slot **immediately after** the most recently saved workout: it walks forward from the day after the last logged one and returns the first slot that is both unlogged and actually planned in the template, rolling into the next week when a week is finished (last save Friday → next Monday). Falls back to plain weekday order when the template is empty, and caps the scan at 4 weeks so a fully-logged cycle can't spin. No logs in the cycle → `{ week: 1, first planned day }`.
- A `nextUpSlot` memo drives a green **"Next up"** badge + emerald ring on that day's Calendar card. It's derived from `workoutLogs`, so it advances on its own as soon as a workout is saved. The app deliberately does **not** auto-open the log view: that would start the session clock on every app launch. One exception (v3.3): after a page reload, if a session clock is still **running** for a day in the current cycle whose draft has completed sets and was written in the last 3 hours, a once-per-load effect (`autoResumeTriedRef`) calls `loadDayIntoLogView` for it. It never starts a clock: `startSessionFor` leaves a timer with the same `logKey` untouched.

### Week tracking (v2.9)
- `getNextUpSlot` alone is **not** enough to pick the opening week: it returns week 1 for any cycle with zero logs, so a cycle that hadn't been saved to reopened on Week 1 every time. The week is now persisted.
- **Where it's stored:** `blockMetadata[blockNum].currentWeek`, so it rides the existing `block_metadata` JSONB column: **no Supabase migration**. A scalar `current-week` localStorage key (`{ block, week }`) mirrors it in case the metadata map is lost. An effect on `[currentBlock, currentWeek, dataLoaded]` writes both; its functional `setBlockMetadata` updater is what keeps it from looping, and it doubles as the self-heal that guarantees an entry for the active cycle.
- **`resolveStartWeek(blockNum, logs, template, storedWeek, blockWeeks)`** (module-level) is what both load paths call. The stored week only wins while the block has **no logs at all**: that's the "hadn't been saved to in a while" case it exists for. Once the block has any logs, a stored week ahead of them is ignored and `getNextUpSlot(...).week` alone decides; otherwise merely navigating forward to plan a future week (v3.1) would strand the app on that week at every launch even though nothing was ever trained there. Capped at `Math.max(blockWeeks, nextUp)` either way.
- `handleSaveWorkout` bumps `currentWeek` to `getNextUpSlot(...)`'s week when a save finishes the week: the header and the "Next up" badge are driven by the same function and can't disagree.
- The forward chevron caps at `Math.max(blocks[0].weeks || 4, nextUpSlot.week)`, not at the block length alone. The old cap stranded anyone on week 4 of a 4-week block.

### Saving a workout (v2.9)
- `handleSaveWorkout()` (near `loadDayIntoLogView`) replaced the inline `onClick`. It is still the **only** path that turns a session into a log entry: the autosaved draft is not a save.
- It **writes `workout-logs` to localStorage and reads it back to verify before deleting the draft.** The old order deleted the draft first and left persistence to a `useEffect` whose `setItem` swallows quota errors, so a failed save destroyed the session while the UI navigated away as if it worked. On failure it re-saves the draft, shows a red notice, and stays in the log view with both timers running.
- Refuses to save with no named exercise (the button is `disabled` too): that used to write `exercises: []` and mark the day complete.
- `updatePRs` became **`computePRsForExercise(basePRs, …)`**, returning a new map instead of calling `setPersonalRecords`. The old version spread the render-time `personalRecords` on every call, and the save handler called it once per exercise in a `forEach`: so **only the last exercise's PRs survived**. The handler now folds it over an accumulator inside one functional `setPersonalRecords`.
- All dates use module-level **`todayLocalISO()`**, never `toISOString().split('T')[0]`: the latter is UTC, so west of Greenwich an evening workout was stamped the next day while `formatDate()` read it back in local time.

## Training Max System (v2.3)
- Set per-exercise training max: enter true 1RM directly or calculate via Epley formula (weight × reps)
- Configurable TM% per exercise (default 90%); stored as `trainingMaxPercent` + derived `trainingMax`
- Training Maxes panel in Progress view with add/edit buttons
- "Set as Training Max" button on Est. 1RM PR card in exercise history
- "Use as Training Max" button in PR celebration modal for estimated1RM PRs
- Template editor has `% of TM` field per exercise with live lb preview
- Template editor has `Linked TM` dropdown per exercise: explicitly links to a TM by name, bypassing name-match lookup; stored as `tmLink` on the template exercise
- Auto-fill: when opening a fresh workout from template, exercises with `percentage` + a TM (via `tmLink` or name match) get weights pre-filled
- Live `%TM` display next to weight input while logging: shows `weight ÷ trainingMax × 100`, updates as you type; uses `tmLink` if set, then case-insensitive name fallback
- `getBest1RM(exerciseName)`: returns `true1RM` from trainingMaxes if set, else estimated1RM from PRs
- Weekly progression / 5/3/1 scheme removed: simple single `% of TM` per exercise only
- **Manual TM suggestions (suggest, don't auto-apply):** on Save Workout, `buildTMSuggestions()` now only proposes raising **manual** TMs (created/edited by the user) when a higher e1RM appears. Auto TMs are raised silently by the effect, so the modal never suggests those. Suggestions surface in a purple confirmation modal (after the PR modal, if any) with per-item checkboxes; nothing is written until the user clicks "Apply Selected". A suggestion resolves to an existing TM via exact name match, then `findSimilarExercise()` against TM keys: so logging "DB Bench" updates the "Dumbbell Bench Press" TM instead of creating a duplicate.

### Auto training maxes (v3.2)
- **The problem it solves:** a TM only existed if the user confirmed the per-save suggestion modal or created one by hand, so building a template meant setting up TMs first or `% of TM` auto-filled nothing. Now every logged strength exercise gets one automatically, and auto TMs follow new e1RMs in the background.
- **Rules:**
  1. **Auto-create**: any strength exercise with at least one valid Epley e1RM (performed sets, reps ≤ 12) in ANY log, and with no TM it resolves to, gets one: `true1RM` = all-time best e1RM, `trainingMaxPercent` = 90 (default), `trainingMax` = `deriveTrainingMax(...)`, `lastUpdated` = today, `history: []`, **`auto: true`**.
  2. **Auto-raise**: an existing TM with `auto: true` is silently raised when a higher e1RM appears (fold through `foldTrainingMax`, keep its `trainingMaxPercent`, then re-add `auto: true` because `foldTrainingMax` returns an entry without it). Exception: when two spellings merge into a TM created in the *same pass*, the entry is overwritten instead of folded: folding would push a same-day history entry and a bogus "+X lb since today" delta.
  3. **Manual TMs are never touched automatically:** a TM without `auto: true` (created/edited by the user via the TM modal, `saveTrainingMax`, or the cycle rollover) keeps today's behaviour: raises are only *suggested* in the modal.
  4. **No duplicates**: resolve against the TM map exactly like `resolveTMKey` does (logged `tmLink` → exact → case-insensitive → `findSimilarExercise`), and resolve against the map **as it is being built**, so "DB Bench" and "Dumbbell Bench Press" in the logs produce ONE TM. The fuzzy step additionally requires `sameEquipment()` (matching dumbbell/barbell/cable/machine/… tokens, none counting as its own kind): plain Jaccard says "Bench Press" ≈ "Dumbbell Bench Press", which is tolerable in a confirm modal but would silently raise a dumbbell TM with a barbell 1RM. Exercise groups are processed sorted by session count descending so the most-used spelling becomes the key.
- **Implementation:** `buildAutoTrainingMaxes(logs, tmMap, today)` (module-level, pure, called by effect on `workoutLogs` change) returns `{ map, changed }` (`changed` lists new/raised TMs; nothing consumes it yet: the effect only uses `map`). `mergeExercises` keeps the merged TM `auto` only if every merged entry was auto: one manual TM in the cluster makes the result manual. Returns the original `tmMap` reference when nothing changed (stops the effect from looping). This backfills existing users on first load and handles every later save, import, merge and rename. Cloud sync / localStorage pick it up through the existing effects: **no Supabase migration**.
- **UI:** Progress → Training Maxes cards show a small purple **"Auto"** badge next to auto TMs, with title explaining they auto-raise on new e1RMs but can be edited to take manual control. Template editor `% of TM` preview uses `lookupTrainingMax()` (case-insensitive) instead of exact-key lookup, and shows a "Similar TM: {key}" **Link** button (sets the exercise's `tmLink`) when only a fuzzy match exists. With no `% of TM` entered it still shows `TM X lb`, so you can see which exercises are ready to program by percentage.
- **Backward compatible:** existing users with manual TMs continue as-is; those TMs never get the `auto` flag. Export/import carry the flag for free.

### Cycle Rollover (v3.0)
- **The problem it solves:** template weights are derived from `trainingMax`, so a cycle programmed at 65% kept auto-filling the same 212 lb forever. `buildTMSuggestions()` only fires per-save and only on a new 1RM, so an exercise trained hard without a PR never moved. Starting a new cycle now rolls the training maxes forward, which is what makes each cycle heavier than the last.
- **"New Cycle" now goes through `handleNewCycleClick()`** (near `startNewCycle`), not an inline `onClick`. It builds the rollover rows first: if there are any, the purple **Roll Training Maxes Forward** modal replaces the old `window.confirm`; if there are none (an untrained cycle), the plain confirm still applies.
- **`buildCycleRolloverSuggestions(blockNum)`** returns `{ rows, untrained }` and never writes state. Per strength exercise trained in the finishing cycle (`getCycleTrainedExercises()`, which scans `block{N}-week*` keys through `performedSets`):
  - best cycle e1RM beats the stored `true1RM` → `reason: 'pr'`, TM follows the new 1RM;
  - trained but no new e1RM → `reason: 'increment'`, TM moves by `cycleIncrementFor(name)` (**+10 lb lower body / +5 lb upper**, matched against `normalizeExerciseTokens` so "BB Squats" and "rdl" classify), with `newTrue1RM` back-derived from the target TM so the stored pair stays consistent;
  - no TM yet **and** the template programs that exercise by a percentage → `reason: 'new'`.
  - A TM with **no logged work in the cycle is left alone** and only counted in `untrained`: bumping a lift you did not train is not progression. `E1RM_MAX_REPS = 12` means a pure hypertrophy cycle yields mostly `'increment'` rows; that is correct, not a bug.
- **`startNewCycle(rowsToApply)`** is the only path that advances a cycle. It folds every confirmed row through the module-level **`foldTrainingMax()`** into one `nextTMs` map and writes it with a single `setTrainingMaxes`: a loop of `saveTrainingMax` calls could not be snapshotted, since those values only exist inside React's updater queue.
- **Per-cycle snapshots:** the same `setBlockMetadata` update stores `trainingMaxSnapshot` (via `snapshotTrainingMaxes()`, which drops `history`) on both the finishing block (pre-apply values, never overwriting an existing snapshot) and the new one (post-apply). Rides the existing `block_metadata` JSONB column: **no migration**, and export/import carry it for free. The `trainingMaxByCycle` memo reads them back into a `C1 212.5 → C2 230` line on each Progress → Training Maxes card (consecutive equal values collapse).
- **Modal:** clone of the TM-suggestion modal with per-row checkboxes *and* an editable New TM field per row; an edited TM is back-derived into a 1RM on apply. **Skip** starts the cycle changing nothing.
- **Shared resolution:** `resolveTMKey(name, tmLink, tmKeys)` (`tmLink` → exact → case-insensitive → `findSimilarExercise`) is now used by both `buildTMSuggestions()` and the rollover, so the per-save and per-cycle paths agree. `lookupTrainingMax()` gives `getPercentageWeight()`/`getBest1RM()` the same case-insensitive fallback the log-view %TM badge always had: without it a template exercise spelled "bench press" silently auto-filled nothing against a "Bench Press" TM.
- `estimate1RM`, `roundToNearest2_5`, `deriveTrainingMax`, `foldTrainingMax`, `buildAutoTrainingMaxes`, `cycleIncrementFor`, `prescriptionForWeek`, `performedSets`, and the exercise-name similarity helpers live in `src/workoutPure.js`. `snapshotTrainingMaxes` stays in App.jsx. `saveTrainingMax` is a one-line wrapper over `foldTrainingMax`.

### Planning ahead (v3.1)
- **The problem it solves:** setting up a future day's weights required Save Workout, which writes a real log: hijacking `getNextUpSlot`/"Next up" (it jumps past the planned day), the opening week (a stored week ahead of the logs used to win, so peeking at a future week stuck the app there), PRs and TM suggestions (recorded from weights never actually lifted), "last session" (the planned day shows up as history), and the session clock (planning time got stamped as `durationSeconds`). A **plan** is a separate concept: exercises saved for a day, without any of that.
- **Storage:** `blockMetadata[block].plans = { [\`week${w}-${day}\`]: { exercises, savedAt } }`, same precedent as `currentWeek`/`trainingMaxSnapshot`: rides the existing `block_metadata` JSONB column, **no Supabase migration**, and export/import/cloud sync carry it for free. `getPlan(block, week, day)` / `savePlan(block, week, day, exercises)` / `deletePlan(block, week, day)` (near the draft helpers) are the only ways it's read or written, all via functional `setBlockMetadata` updates so they can't drop a sibling key (`currentWeek`, `trainingMaxSnapshot`) already on that block's entry.
- **`isPlanningDay`** (memo): true when the open day has no saved log, sits after `nextUpSlot` (a later week, or the same week at a later `ALL_DAYS` position), and no set on it has `completed: true`. Marking any set complete flips it back to a normal logging day: skipping ahead and actually training a later day still works.
- **Save Plan** (`handleSavePlan`, next to `handleSaveWorkout`) writes only to `blockMetadata[...].plans`. It never touches `workoutLogs`, `personalRecords`, TM suggestions, or `currentWeek`. It strips `completed` (a plan hasn't been performed) but keeps template fields (`templateTarget`/`templatePercentage`/`tmLink`/etc.) so the TM/target UI still renders when the plan is reopened.
- **Sticky footer:** when `isPlanningDay`, the primary button is purple **Save Plan** with a secondary text link **"Log as completed workout"** (calls `handleSaveWorkout`). Otherwise it's the normal emerald **Save Workout**, plus a secondary **"Save as plan"** link shown only while the day has no saved log. The exit-guard modal (X button) makes the same swap: Save Plan first, with copy explaining a plan doesn't count as a workout.
- **Load order in `loadDayIntoLogView`:** draft → saved log → **plan** → previous-week prefill → template. A plan always opens dated **today** (`todayLocalISO()`), never the day it was planned on, with a purple "Loaded your plan" banner and a **"Reset to template"** link (`deletePlan` + reload with `skipDraft`). `handleSaveWorkout` deletes the plan for that slot on a successful save: it's a log now, the plan is redundant. Previous-week prefill (`setsForNewWeek`) takes set count and reps from that week's `prescriptionForWeek` row and grows or trims the set list to match. Starting load is the week's percentage × training max when that resolves, otherwise the weight from the same set last week. Saved plans and saved logs are loaded as stored and are not rewritten to match the template.
- **Draft date fix:** a draft restored for a slot with **no saved log** and **no completed sets** is dated today, not `draft.date`: a draft written while planning a future day used to carry that day's date, so opening it later (once it's actually trained) silently backdated the workout. A draft that already has completed sets keeps its stored date, since that's a real in-progress session.
- **Session clock:** `sessionClockAction` picks `seed` (paused, from the saved log's `durationSeconds`), `start` (a day that is being trained, including a plan or draft that is not ahead of `nextUpSlot`, and an ahead day whose draft already has a completed set), or `skip` (a future day still being planned). Planning time is never written into a log's `durationSeconds`. Completing a set starts the clock when this day does not have one. Save reads the timer at click time (`durationSecondsForLog`): a paused clock keeps `accumulatedMs`, a running clock includes time since `startedAt`, and a save with no timer for that day keeps a `durationSeconds` the log already stored. A stored 0 stays 0.
- **Calendar:** a small purple **"Planned"** badge (`getPlan(currentBlock, currentWeek, day)` truthy, no log) shows next to the day name. It's informational only: `isNextUp` still wins the emerald ring when both are true. Exercise lines come from the saved log, else the saved plan, else the template (`exercisesForDayCard`). A saved name that is not the template exercise does not keep the template name. The template prescription label stays only when the saved name is that template exercise.

## First-Run Onboarding (v2.5)
- The default template is blank: `createEmptyBlock()` (module-level, defined above `WorkoutTracker`) returns a single block with all 5 weekdays present but empty (`name: '', exercises: []`). This is the initial `blocks` state, and what "Reset to Default Template" / "Full Reset" restore: nothing in the app ships with any individual's personal workout data baked in.
- **First-run detection:** `hasStoredData()` checks whether `workout-logs`/`workout-blocks` already exist in localStorage; combined with a cloud check (`workout_logs` non-empty) inside the load effect, this produces `hadData`. If `!hadData && !localStorage.getItem('onboarding-complete')`, `showOnboarding` is set true. This only fires for a browser/account that has truly never had any data: existing users (local or cloud) never see it, regardless of the `onboarding-complete` flag.
- **Onboarding modal** (rendered near the other modals, gated on `showOnboarding`) offers: 3 generic `STARTER_TEMPLATES` presets (Upper/Lower, Push/Pull/Legs, Full Body: module-level constants, each a `build()` function returning a full `template` object), "Build my own" (closes the modal and jumps to the Template view with the empty template), and "Import a backup" (wires the previously-unused `importData()` to a file input; `importData` now takes an optional `onSuccess` callback so the modal only closes after a successful parse).
- Dismissing the modal any way (X, picking an option) sets the `onboarding-complete` localStorage flag so it never reappears for that browser.
- Empty-state UI: Calendar day cards show "No workout planned" + a "Set up in Template →" link when a day has no exercises; the Template editor shows "No exercises yet: add your first exercise below." per empty day; the log view header falls back to "Workout" when the day has no name.

## Progress Tab (v2.6)
- Order top to bottom: 4 stat tiles (workouts this block, current week, total strength volume this block via `getTotalVolumeForBlock()`, sessions in the last 7 days via `getSessionsInLastNDays()`) → **Exercise Trend** (the hero) → **Block Volume by Week** bar chart → **Training Maxes** (collapsed by default) → **Manage Exercises** (collapsed by default, moved to the bottom: it's admin, not progress).
- **Exercise Trend**: chips for the 6 most-frequently-logged exercises (`topExerciseNames` memo, sorted by log count) plus a fuzzy search input for anything else; both drive the existing `selectedExerciseHistory` state. Search result rows show `N sessions · e1RM X → Y` when the exercise is strength and has 2+ e1RM points.
- Strength exercises default to an **e1RM** chart (`chartType` state defaults to `'e1rm'` now, not `'weight'`); the metric toggle is e1RM / Top Set (renamed from "Weight") / Volume: "Reps" was dropped from this toggle. `getExerciseProgressionData(name, 'e1rm')` takes the best `calculateEstimated1RM(weight, reps)` across each session's sets. Cardio/tabata/bodyweight keep their existing per-type toggles unchanged.
- **Block Volume by Week**: `getBlockWeeklyVolume(blockNum)` sums strength-only volume per week from `workoutLogs` keys matching `block{N}-week{W}-*`, rendered as a Recharts `BarChart`. Needs 2+ weeks of data or shows an empty-state message.
- **Training Maxes** section: `tmSectionOpen` state (default closed), its own `tmFilter` search (separate from Manage Exercises' `exFilter`: don't reuse one for both), `grid md:grid-cols-2` cards. Each card shows a delta line (`+15 lb since 2026-03-03`) computed from `tm.history[0].trainingMax` vs current `tm.trainingMax`, only when non-zero.
- **Manage Exercises** section: `manageExOpen` state (default closed); content (duplicate-merge tool + rename/delete list) unchanged, just relocated and collapsed.

## Duplicate Exercise Detection (v2.4)
- Exercise-name helpers in `src/workoutPure.js`: `EXERCISE_ABBREV` (db→dumbbell, bb→barbell, ohp→overhead press, etc.), `normalizeExerciseTokens()` (lowercase, expand abbreviations, strip stop-words, crude singularize), `exerciseSimilarity()` (Jaccard over normalized token sets), `findSimilarExercise(name, candidates, threshold=0.6)`.
- `allKnownExerciseNames` memo: dedup pool of every name across logs + training maxes + template: the candidate set for detection.
- **Inline warning while logging:** each exercise card shows an amber "Similar to existing '<name>'" banner when `findSimilarExercise` matches, with a one-click button that renames the in-progress exercise to the canonical name (no history merge: the workout isn't saved yet).
- **Merge tool in Manage Exercises:** `duplicateClusters` memo (union-find over `allKnownExerciseNames` at similarity ≥ 0.6) lists "Possible duplicates". User picks the keeper (defaults to a TM entry if one exists, else the longest name) and merges; `mergeExercises(fromNames, toName)` relabels logs, recomputes PRs from the merged logs via `migrateHistoricalPRs()`, folds TMs keeping the highest `true1RM`, and relabels template `name`/`tmLink`.

## Data Flow
```
Guest mode:  React State ←→ localStorage (auto-save on state change)
Logged in:   React State ←→ localStorage (cache) + Supabase (cloud, debounced 1s)
```

### Unsynced-save marker (v3.3)
`upsertToSupabase` swallows failures, and the load path prefers the cloud row: so a workout saved with no signal used to be overwritten by the stale cloud copy on the next launch. `handleSaveWorkout` / `handleSavePlan` now call `markSyncPending(user.id)` (logged-in only), writing localStorage key `cloud-sync-pending` = `` `${userId}|${timestamp}` ``. `upsertToSupabase` captures the marker before the request and `clearSyncPending(token)` removes it only on success and only if it is unchanged. While the marker belongs to the signed-in user, `loadData` calls `loadFromLocalStorage()` instead of `loadFromCloud()`; the post-load autosave then pushes local up and clears it. `handleLogout` retries the upload (capped at 5s) and asks for confirmation before wiping an unsynced save. Never set the marker in guest mode or from the upsert's catch: an offline launch would then let a device that changed nothing overwrite the cloud.

## UI Conventions
- Dark theme (gray-900 background)
- Color coding:
  - **Emerald (green)**: Strength, improvements, success, new block button
  - **Blue**: Cardio, matched performance, cloud sync
  - **Orange**: Tabata/HIIT
  - **Purple**: Training maxes, TM% badges, TM modal
  - **Violet/Purple**: Bodyweight exercises
  - **Red**: Deletions, decreases
  - **Gold/Yellow**: PRs and celebrations
  - **Amber**: Historical block banners, read-only indicators
- All interactive elements have `title` attributes for tooltips
- `inputMode="decimal"` on all numeric inputs for mobile keypad
- Notes field is collapsible in log view (shows `+ Add note` when empty)

## Logging Screen (mobile-first, v2.5)
- Exercise cards in the log view are an **accordion** (`expandedExIdx` state, single index, `null` = all collapsed). Opening a day's log expands the first exercise that still has an unchecked set (falls back to the first exercise): so returning mid-workout lands on the exercise in progress. Adding an exercise expands it; removing one re-targets `expandedExIdx` to stay valid.
- Collapsed card = one row: reorder arrows (mobile only, `moveExercise(idx, direction)` swaps neighbors since HTML5 drag doesn't work on touch) / `GripVertical` drag handle (desktop only, `md:` breakpoint), name, `ExerciseTypeBadge`, template target, `completed/total` set count, chevron. Tap the row to expand/collapse.
- Set rows are a CSS grid (`grid-cols-[2.25rem_1fr_1fr_2rem]` for strength/bodyweight; wider variants for cardio/tabata), not `flex flex-wrap`: this is what keeps one set to one row on a 375px screen.
- `NumberField` (module-level component, alongside `ExerciseTypeBadge`/`ModalHeader`) is the `− [input] +` stepper used for every numeric set field; the `%TM` badge and the improved/matched comparison arrow moved out of the input row into a sub-line beneath it.
- Strength exercises include an opt-in `Plates` toggle (`calculateBarbellPlates` in `src/workoutPure.js`, off by default to avoid clutter on dumbbell/machine lifts) that displays live per-side 45 lb barbell plate loading (plus any micro-plate remainder) under each set >= 45 lb.
- The Save Workout button lives in a `sticky bottom-0` footer bar at the bottom of the log view, alongside a `completed/total` sets readout and the draft-save status text (see below).

### Set completion (v2.6)
- Each set object carries an optional `completed` boolean (undefined/false = not done); it's real session data and is persisted in the saved log (only `weightSource` is stripped from sets before saving, `completed` passes through).
- The set-number chip (round button, left column of every set row) toggles `completed`; the icon swaps to a checkmark, the row dims (`opacity-60`) and gets an emerald left border, but every field stays editable.
- `toggleSetCompleted(exIdx, setIdx)` (defined near `moveExercise`) handles the toggle: on completion it fills empty fields via `prefillSetOnComplete()` (previous set in the same exercise → template target/%TM → last session's matching set, first non-empty wins), auto-starts the rest timer, and: once every set in the card is done: auto-advances `expandedExIdx` to the next exercise with an incomplete set (skipped if a text input is currently focused).
- The old "matched previous session" `✓`/`↑` markers still exist but as labeled text (`↑ improved` / `✓ matched`) in the sub-line under the weight field: kept visually distinct from the new completion checkmark.

### Rest timer (v2.7, global + persistent, per-set anchored)
- One rest timer per session, not per exercise. State shape: `{ exIdx, setIdx, exName, endsAt, running, remainingMs }`: timestamp-based (`endsAt`), not tick-decremented, so backgrounding the tab doesn't cause drift; a 1s interval (`restTick` state) just forces a re-render, and the displayed remaining time is always computed fresh from `endsAt - Date.now()`.
- Persisted to localStorage key `rest-timer` (written with a `_savedAt` stamp on every change); restored on mount and dropped if `_savedAt` is more than 10 minutes old. Mute preference persisted separately as `rest-timer-muted`.
- **Per-set placement (v2.7):** `RestTimerBar` (module-level, alongside `formatSecondsToTime`) renders inline directly under the specific set row that started it (`restTimer.exIdx === exIdx && restTimer.setIdx === setIdx`), not as a single global bar. `setIdx` is `null` only for a timer started via the manual "Start Rest" control (not anchored to a set). A fallback chip in the sticky action bar above Save Workout covers the case where the owning set row isn't on screen: the timer belongs to a collapsed exercise card, or has `setIdx == null`: and is suppressed whenever the inline placement is already visible, so the two never show at once. Not cleared when leaving the log view (only `Save Workout` calls `stopRestTimer()`).
- `parseRestSeconds(restStr)` parses a template `rest` string ("2-3 min", "90 sec") into seconds for auto-start; `templateRest` is threaded through every exercise-construction site (template prefill, last-week prefill, "Use Template", "Load Last Week") alongside the existing `templateReps`/`templateTarget` and is stripped (UI-only) before saving.
- Completion plays `navigator.vibrate` and a short WebAudio beep (`ensureRestAudioCtx()`/`playRestBeep()`); the AudioContext is created/resumed inside the same click handler that starts the timer (a user gesture) since iOS Safari blocks audio otherwise.

### Session clock (v2.7, wall-clock anchored, auto start/stop)
- Tracks total time spent on a workout day, separate from the rest timer. State shape: `{ logKey, startedAt, accumulatedMs, running, seeded }`, mirroring the rest timer's wall-clock-anchored approach: elapsed is always `accumulatedMs + (running ? Date.now() - startedAt : 0)`, computed at render, never decremented; a 1s `sessionTick` just forces a re-render, and the rest timer's existing `visibilitychange` listener bumps it too instead of a second listener.
- **Auto start/stop:** `applySessionClock` runs inside `loadDayIntoLogView` for the draft path and again for the log, plan, and template paths. `startSessionFor(logKey, savedDurationSeconds)` restores an in-progress timer untouched if one already exists for the same `logKey` (so navigating to Progress/History and back doesn't restart or double-count), else seeds a paused clock from `savedDurationSeconds` when the action is `seed`, else starts a fresh running clock. Save Workout writes `durationSeconds` from `durationSecondsForLog` and clears the timer (`setSessionTimer(null)`) alongside `deleteDraft()`/`stopRestTimer()`. Deliberately keeps running across view changes (Progress, History, etc.): only `view !== 'log'` does NOT stop it.
- Manual `pauseResumeSession()` / `resetSession()` controls sit in the Session Info card (log view) next to the Workout Date field. `seeded` marks a timer created paused-with-a-recorded-duration rather than a live session; it's cleared the moment the user actually pauses, resumes, or resets, so the label only reads "Recorded time" (muted gray) for an untouched reopen of a saved workout: otherwise it reads "Session Time" (live emerald).
- Persisted to localStorage key `workout-session-timer` on every change, restored on mount. Unlike the rest timer's 10-minute stale-drop, a restored *running* timer whose elapsed already exceeds 6 hours is restored **paused** rather than discarded: a real session can legitimately run over an hour.
- Not shown on calendar day cards or in Progress stats: display is limited to the Session Info card in the log view, by design.

### Draft autosave (v2.6)
- `loadDayIntoLogView(day, { skipDraft })` (near `moveExercise`) is the single entry point for opening a day's log: replaces what used to be an inline calendar-card `onClick`. It checks for an unsaved draft first (unless `skipDraft`), else falls back to the existing saved log, then last-week prefill, then the template.
- Drafts live in one localStorage key `workout-drafts`: `{ [logKey]: { date, exercises, savedAt } }`. Written on a 500ms debounce from a `useEffect` on `[exercises, logDate]`, but only once the current state actually differs from `openedSnapshotRef` (a JSON snapshot taken when the day was opened): so opening and immediately closing a day writes nothing. Flushed immediately on `visibilitychange → hidden` / `pagehide`; a `beforeunload` prompt only fires during the brief window a debounced write hasn't landed yet. Pruned (14-day cutoff) once on mount.
- Opening a day with a newer draft shows a blue "Restored unsaved draft from Ns ago" banner with a **Start fresh** link (`deleteDraft` + reload via `loadDayIntoLogView(day, { skipDraft: true })`).
- The sticky footer's left slot shows `completed/total sets` and `Saving…` / `Saved Ns ago` (`timeAgo()`, refreshed every 30s via `footerTick`).
- The log view's X button opens an exit-guard modal (Save Workout / Leave-keep-draft / Discard-draft) only when the current state differs from `openedSnapshotRef`; switching to Calendar/Progress/Template never prompts.
- `Save Workout` deletes the draft for that `logKey` and stops the rest timer on success: the draft only represents *unsaved* state.

## Storage

### localStorage Keys (always used as cache)
- `workout-logs`: All workout session data (all blocks)
- `workout-blocks`: Training block template (single shared template)
- `personal-records`: All personal records (global, not block-specific)
- `current-block`: Active block number (integer)
- `current-week`: Scalar mirror of the active week: `{ block, week }`; fallback for when `block-metadata` is lost
- `block-metadata`: Named cycle metadata `{ [blockNum]: { name, startDate, currentWeek, trainingMaxSnapshot, plans } }`: `currentWeek`, `trainingMaxSnapshot`, and `plans` (`{ "week${w}-${day}": { exercises, savedAt } }`, see Planning ahead v3.1) all ride this map so none of them needs a Supabase migration
- `training-maxes`: Training max weights `{ [exerciseName]: { true1RM, trainingMaxPercent, trainingMax, lastUpdated } }`
- `workout-drafts`: In-progress (unsaved) log edits, keyed by logKey: `{ [logKey]: { date, exercises, savedAt } }`; deleted per-key on Save Workout, pruned after 60 days (was 14: a draft is the only copy of an unsaved session). Surfaced on the Calendar as an amber "You have N unsaved workouts" banner listing every draft with no matching log, each with an Open button that jumps to that draft's week
- `rest-timer`: The single active rest timer, if any: `{ exIdx, setIdx, exName, endsAt, running, remainingMs, _savedAt }`; dropped on restore if `_savedAt` is over 10 minutes old
- `rest-timer-muted`: `"true"` / `"false"`: rest timer completion sound preference
- `workout-session-timer`: The active per-day session clock, if any: `{ logKey, startedAt, accumulatedMs, running, seeded }`; cleared on Save Workout; a restored *running* timer over 6 hours elapsed is paused, not dropped
- `cloud-sync-pending`: `"<userId>|<timestamp>"` while a logged-in save hasn't been confirmed by Supabase; makes the next load prefer localStorage over the cloud row. Removed on successful upsert and on logout.

### Supabase `user_data` Table (when logged in)
One row per auth user. The source of truth is `supabase/schema.sql` (table, row level security, and the `updated_at` trigger).

Live column shape, read back on 2026-12-13 by inserting `{ id }` with the anon key and a signed-in user:

| Column | Type | Null | Default | Purpose |
|--------|------|------|---------|---------|
| id | uuid primary key | no | | Auth user id. `schema.sql` also declares `references auth.users (id) on delete cascade`. That foreign key is not visible with the anon key. Compare `pg_constraint` before applying. |
| workout_logs | jsonb | yes | `{}` | All workout sessions (all blocks) |
| weekly_metrics | jsonb | yes | `{}` | Legacy body-weight stats. The app no longer reads or writes this column. It is still on the live table. |
| blocks | jsonb | yes | `[]` | Training template (shared) |
| personal_records | jsonb | yes | `{}` | PR tracking (global) |
| updated_at | timestamptz | yes | `now()` | Omitted on insert, stores `now()`. An update stores `now()` even when the write sends null or another timestamp. |
| current_block | integer | yes | `1` | Active block number |
| block_metadata | jsonb | yes | `{}` | Named cycle info `{ blockNum: { name, startDate, currentWeek, trainingMaxSnapshot, plans } }` |
| training_maxes | jsonb | no | `{}` | Training max weights (global, not block-specific) |

Row level security is enabled. A signed-in user can read and upsert only the row whose `id` is `auth.uid()`. With the anon key and no user session, selects return 0 rows and writes fail with SQLSTATE 42501. `scripts/verify-rls.mjs` signs up two users with that anon key and checks both sides: user A reads 0 rows for user B, and user A's upsert of user B's id fails.

`training_maxes` is `NOT NULL` on the live table. The other JSON columns and `updated_at` and `current_block` accept null. `ADD COLUMN IF NOT EXISTS` in `schema.sql` does not change nullability of a column that already exists.

**Diff before you apply.** Do not paste `supabase/schema.sql` into the live SQL editor until you have compared it with the catalog. The file's header has the read-only queries (`information_schema.columns`, `pg_constraint`, `pg_policy`, `pg_trigger`, `role_table_grants`) and how to read them. `CREATE TABLE IF NOT EXISTS` will not add a missing foreign key or change an existing column. The policy and trigger blocks skip themselves when a policy for that command, or a trigger whose definition mentions `updated_at`, is already there. They will not drop a policy wider than `auth.uid() = id`. If the catalog matches the table above and those policies and the trigger are already in place, running the file adds nothing. Confirm that with the queries.

## Environment Variables
- `VITE_SUPABASE_URL`: Supabase project URL (optional -- app works without it)
- `VITE_SUPABASE_ANON_KEY`: Supabase anon/public key (optional)
- `VITE_ALLOW_SIGNUP`: set to the string `true` to show the sign-up form. Unset or any other value keeps sign-up closed. The GitHub Pages workflow does not set it, so the public site stays sign-in only.

Set in `.env.local` for local dev. For GitHub Pages deployment, set as GitHub repository variables (Settings > Secrets and variables > Actions > Variables).

## Development Commands
```bash
npm install       # Install dependencies
npm run dev       # Start dev server (localhost:5173)
npm run build     # Production build
npm run preview   # Preview production build
npm run check:pure # All 10 pure unit suites (including check:round5)
npm run verify:round5 # Round 5 pure + Playwright E2E (maintenance-mode cleanup & plate breakdown)
npm run verify:rls # Anon-key RLS check (needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY)
```

## Deployment
- GitHub Pages via GitHub Actions
- Build output: `dist/` folder
- Base URL: `/workout-tracker-app/`
- Supabase env vars injected during CI build via GitHub repository variables

## Notes
- UI lives in App.jsx plus CalendarView.jsx, LogView.jsx (eager so offline logging always works), WorkoutModals.jsx, SharedUI.jsx, and lazy-loaded TemplateView.jsx and ProgressView.jsx (wrapped in ErrorBoundary for offline chunk-load recovery). Pure helpers live in src/storage.js, src/prEngine.js, src/workoutPure.js, src/prefillWeek.js, src/backupImport.js, src/starterTemplates.js, and src/syncStatus.js. Supabase client is src/supabaseClient.js.
- Cloud sync via Supabase when logged in, localStorage-only guest mode when not
- Export/import works regardless of login state (reads from React state); export version 2.1 (unchanged)
- "Full Reset (Keep PRs)" button in template editor: clears logs, template, metrics, training maxes, resets block to 1: preserves personalRecords
- Previous session data shown inline while logging (blue banner per exercise with last session date + sets)
- Fuzzy search enabled for exercise name matching
- Auth supports email/password only (Google OAuth removed)
- Training max weights are rounded to nearest 2.5 lb (`roundToNearest2_5`)
- Internal set fields (`weightSource`, `_notesOpen`, `templateTarget`) are stripped before saving logs
