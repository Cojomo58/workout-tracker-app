# Workout Tracker

A phone-first, local-first periodized workout tracker built with React 19, Vite 8, and Tailwind CSS 4. Log strength, cardio, Tabata/HIIT, and bodyweight sessions, program percentage waves from per-exercise training maxes, plan future days without polluting your logs, and optionally sync across devices with Supabase.

**Live App (GitHub Pages):** [https://cojomo58.github.io/workout-tracker-app/](https://cojomo58.github.io/workout-tracker-app/)

## Architecture

![Workout Tracker Architecture](docs/diagrams/architecture.svg)

## Logging & Planning Flow

![Workout Logging and Planning Flow](docs/diagrams/workout-flow.svg)

## Key Features

### Phone-First Logging & Lock-Safe Timers
- **Accordion Exercise Cards:** Opens directly to the first exercise with an unchecked set, with one-row set grids sized for phone screens and `+/-` numeric steppers (`inputMode="decimal"`).
- **Timestamp-Based Session Clock:** Elapsed session time is derived from persisted wall-clock timestamps (`startedAt`, `accumulatedMs`, `running`, `seeded`), never from a background tick counter. Locking your phone between sets or reloading the page stays accurate. Opening a saved log seeds a paused clock from its recorded duration that can be resumed, paused, or saved without drift.
- **Per-Set Rest Timer:** Wall-clock `endsAt` countdown anchored inline under the set that triggered it, with a compact sticky-footer chip when that card is collapsed. No screen wake locks are used.
- **Draft Autosave & Verified Saves:** Edits autosave to `workout-drafts` (500ms debounce plus `visibilitychange` / `pagehide` flush). Pressing **Save Workout** verifies the `localStorage` write before discarding the draft.

### Planning Ahead vs. Logging
- **Planning a Future Day Is Not a Workout:** Navigating ahead in the Calendar opens future unlogged days in **Planning Mode** (`Save Plan`), saving exercises under `blockMetadata[block].plans` without creating a log, moving the **Next up** slot, recording PRs, or starting a session clock.
- **Automatic Flip to Training:** Checking any set complete on a planned day flips it cleanly into live logging mode.

### Training Maxes, Waves & Cycle Rollover
- **Auto & Manual Training Maxes:** Logged strength exercises (working sets of 12 reps or fewer) automatically get an Epley-based auto TM. Editing a TM switches it to manual control so future raises are suggested in a confirmation modal instead of applied silently.
- **Weekly Wave Programming:** Per-exercise `weeklyProgression` overrides sets, reps, and `% of TM` by week. New-week prefill aligns set counts and reps to the open week's prescription while computing rounded 2.5 lb working loads.
- **Cycle Rollover:** Clicking **New Cycle** opens the **Roll Training Maxes Forward** modal (+10 lb lower body / +5 lb upper body, or a new cycle PR), keeps per-cycle TM snapshots, and advances to Week 1.

### Progress, PRs & Exercise Cleanup
- **Lazy-Loaded Secondary Views & Chunk Recovery:** `ProgressView` (including Recharts) and `TemplateView` are code-split via `React.lazy`, while `LogView` stays eagerly bundled so you can always open and log a workout offline at the gym. Each tab sits inside a compact `ErrorBoundary` that detects offline/stale-deploy chunk-load errors and offers a **Try again** / **Reload app** recovery UI instead of a white screen.
- **Fuzzy Exercise Search:** Search in Progress combines substring matching with Fuse.js so typos and shorthand still match logged lifts.
- **Warmup Exclusion:** Warmup sets (`W`) are excluded from volume, PRs, and auto TMs. Checking only a warmup never drops unchecked working sets.
- **Duplicate Detection & Merge:** Fuzzy token similarity catches spelling variations inline while logging and lets you merge duplicates across logs, PRs, TMs, plans, snapshots, templates, and drafts.

### Data Management & Optional Cloud Sync
- **Guest Mode by Default:** Works 100% offline with `localStorage` when Supabase is not configured.
- **Optional Supabase Sync:** Debounced 1s cloud upserts to a single `user_data` JSONB row per user protected by Row Level Security (`auth.uid() = id`), with a header status chip (`Guest`, `Synced`, `Pending`, `Error`, `Signed out`) and an offline pending marker so stale cloud rows never overwrite unsynced phone saves.
- **Safe Backup & Restore (v2.1):** Validates JSON shape before replacing data and saves a pre-import backup automatically.

## Phone-First Design Rules

1. **No screen wake locks or locked-screen interval assumptions:** Cory locks his phone between sets. Both the session clock and rest timer persist timestamps in `localStorage` and compute elapsed/remaining time from `Date.now()` on render and unlock.
2. **Planning is separate from logging:** Future-day plans live in `blockMetadata[block].plans` and never touch `workoutLogs`, `personalRecords`, or `nextUpSlot`.
3. **Local-first durability:** Writes verify `localStorage` first; cloud sync runs asynchronously behind a pending-sync guard.

## Data Model Overview

| Storage Key | Scope | Purpose |
| --- | --- | --- |
| `workout-logs` | All cycles | Committed sessions keyed by `block{N}-week{W}-{day}`, including `durationSeconds` and `prsHit` |
| `workout-blocks` | Shared template | Active training template (`blocks[0]`) with per-day exercises and `weeklyProgression` rows |
| `block-metadata` | Per cycle | Cycle names, `startDate`, `currentWeek`, `trainingMaxSnapshot`, and future-day `plans` |
| `training-maxes` | Global | Per-exercise `true1RM`, `trainingMaxPercent`, rounded `trainingMax`, `auto` flag, and `history` |
| `personal-records` | Global | All-time PRs across strength, cardio, Tabata, and bodyweight |
| `workout-drafts` | Device local | Unsaved in-progress edits keyed by log key (pruned after 60 days) |
| `workout-session-timer` | Device local | Wall-clock session timer `{ logKey, startedAt, accumulatedMs, running, seeded }` |
| `rest-timer` / `rest-timer-muted` | Device local | Wall-clock rest countdown `{ exIdx, setIdx, exName, endsAt, running, remainingMs }` and mute flag |
| `cloud-sync-pending` | Device local | `<userId>|<timestamp>` marker protecting unsynced local saves from stale cloud overwrites |

## Local Development, Tests & Build

### Prerequisites
- Node.js 20.19+ or 22.12+ (Vite 8 / Rolldown)
- npm

### Install & Run
```bash
git clone https://github.com/Cojomo58/workout-tracker-app.git
cd workout-tracker-app
npm ci
npm run dev
```
Open `http://localhost:5173/workout-tracker-app/`.

### Test & Build Commands

| Command | What It Runs |
| --- | --- |
| `npm run check:pure` | All 8 pure domain suites (`later-plan-six`, `three-fixes`, `week-prefill`, `performed-sets`, `backup-import`, `sync-status`, `round2`, `round3`) |
| `npm run verify:round3` | Pure + Playwright E2E for lazy `TemplateView`, immediate draft flush on lock, PR-save draft race guard, older-cycle draft guard, cardio meters pace unit, and Escape dialog dismissal |
| `npm run verify:round2` | Pure + Playwright E2E for lazy `ProgressView`, Fuse.js fuzzy search, Escape modal dismissal, PR engine parity, and corrupt localStorage recovery |
| `npm run verify:three-fixes` | Pure + Playwright E2E for calendar names, paused/resumed lock-safe session clock, calendar plan isolation, and bodyweight PRs |
| `npm run verify:later-plan-six` | Pure + Playwright E2E for copy-last notes, real calendar week navigation on plans, template TM flags, rollover preview, and merges |
| `npm run verify:week-prefill` | Pure + Playwright E2E for weekly progression set/rep/load prefill |
| `npm run verify:performed-sets` | Pure + Playwright E2E for warmup exclusion and working-set volume |
| `npm run verify:backup-import` | Pure + Playwright E2E for backup validation, pre-import backup, and v2.1 round-trip |
| `npm run verify:sync-status` | Pure + Playwright E2E for Guest, Synced, Pending, Error, and Signed-out states |
| `npm run verify:auth-form` | Playwright E2E for password-manager attributes, sign-up gating, and password reset |
| `npm run verify:rls` | Live Supabase anon-key Row Level Security check (requires `.env.local`) |
| `npm run build` | Production build to `dist/` with chunked vendor bundles |
| `npm run preview` | Preview the production build locally |

Playwright browser tests require Chromium installed once (`npx playwright install chromium`).

## Optional Cloud Sync Setup (Supabase)

1. Create a project at [supabase.com](https://supabase.com) and inspect [`supabase/schema.sql`](supabase/schema.sql). Run the read-only catalog diff queries in its header before applying to an existing database.
2. Enable Email auth under **Authentication > Providers**.
3. Create `.env.local` in the repo root (gitignored):
   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-key
   # VITE_ALLOW_SIGNUP=true
   ```
4. Restart `npm run dev`. Leave `VITE_ALLOW_SIGNUP` unset on public builds so GitHub Pages stays sign-in only.
5. Run `npm run verify:rls` to verify two users cannot read or overwrite each other's `user_data` rows (then remove the two `rls-verify-` users in **Authentication > Users**).

## GitHub Pages Deployment

This app deploys exclusively to **GitHub Pages** via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):

1. Every pull request targeting `main` runs [`.github/workflows/pr-check.yml`](.github/workflows/pr-check.yml): `npm ci`, `npm run check:pure`, `npm audit` report, and `npm run build`.
2. Every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml): `npm run check:pure`, builds `dist/` with `base: '/workout-tracker-app/'`, injects optional repository variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), uploads the Pages artifact, and deploys to [https://cojomo58.github.io/workout-tracker-app/](https://cojomo58.github.io/workout-tracker-app/).

## Project Structure

```
workout-tracker-app/
├── .github/workflows/     # PR Check (pure checks + build) and GitHub Pages deploy
├── docs/diagrams/         # Standalone SVG architecture and workout flow diagrams
├── public/                # Web manifest and PWA icons
├── scripts/               # Pure unit checks, Playwright E2E suites, shared test-server helper, RLS check
├── src/
│   ├── App.jsx            # Main application shell, log view, state, and sync orchestration
│   ├── components/
│   │   ├── CalendarView.jsx  # Calendar tab (cycle header, week nav, uncommitted drafts, day cards)
│   │   ├── TemplateView.jsx  # Lazy-loaded Template editor tab (block settings, waves, backup/reset)
│   │   ├── ProgressView.jsx  # Lazy-loaded Progress tab (Recharts, fuzzy search, TM & cleanup panels)
│   │   ├── WorkoutModals.jsx # Exit, PR celebration, TM suggestion, rollover, TM, auth, import, onboarding modals
│   │   └── SharedUI.jsx      # Badges, modal header, steppers, self-ticking clocks/rest bar, draft status, sync chip
│   ├── prEngine.js        # Pure PR evaluation/migration (cross-unit cardio), history, volume, pace, and TM lookup
│   ├── workoutPure.js     # Pure TM, e1RM, session clock, date/slot helpers, previous-session map, metadata cascades
│   ├── prefillWeek.js     # Pure new-week set prefill rules
│   ├── backupImport.js    # Pure backup v2.1 validation and export payload builder
│   ├── starterTemplates.js # Day constants, blank block factory, and onboarding starter splits
│   ├── syncStatus.js      # Pure sync-status chip state machine
│   ├── supabaseClient.js  # Optional Supabase client singleton
│   ├── ErrorBoundary.jsx  # Top-level crash fallback
│   ├── main.jsx           # React entry point
│   └── index.css          # Tailwind CSS 4 import + @theme tokens
├── supabase/schema.sql    # user_data DDL, RLS policies, and updated_at trigger
└── vite.config.js         # Vite 8 + Tailwind 4 + Rolldown chunk splitting
```

## License

MIT
