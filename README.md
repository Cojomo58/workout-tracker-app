# Workout Tracker

A comprehensive periodized workout tracking application built with React. Track your strength training, cardio, Tabata, and bodyweight workouts, monitor personal records, visualize progression with charts, and fully customize your training templates.

## Features

### Core Tracking
- **Calendar View**: Weekly workout planning with customizable training blocks
- **Exercise Logging**: Track weight, reps, and sets for each exercise
- **Multi-Block Cycles**: Organize training into named cycles; browse historical blocks (read-only) with left/right navigation

### Workout Types
- **Strength Training**: Track weight and reps with volume calculations
- **Cardio**: Track distance, time, and pace
- **Tabata/HIIT**: Track rounds completed with customizable work/rest intervals (default 20s/10s)
- **Bodyweight**: Track reps and hold time for exercises like push-ups, planks, and pull-ups

### Training Max System
- **Per-Exercise Training Maxes**: Set a true 1RM and configure a training max percentage (default 90%)
- **Auto-Fill Weights**: Exercises with a `% of TM` set in the template get weights pre-filled when you open a workout
- **TM Linking**: Explicitly link a template exercise to any training max by name (bypasses name-matching)
- **Live % Display**: Weight input shows your current % of training max as you type
- **Epley 1RM Calculator**: Calculate estimated 1RM from any weight × reps combination
- **Set from PRs**: "Set as Training Max" button on estimated 1RM PR cards

### Progressive Overload System
- **Previous Session Display**: See your last workout data while logging
- **Real-time Volume Calculation**: Track total volume (weight × reps) per exercise and workout
- **Volume Comparison**: Percentage change vs previous session
- **Visual Indicators**: Improvement arrows and match indicators for each set

### Personal Records (PRs)
- **Automatic PR Detection**: System detects new PRs when you save a workout
- **Strength PRs**: Max weight, max volume, max reps at weight, estimated 1RM
- **Cardio PRs**: Max distance, fastest pace, longest duration
- **Tabata PRs**: Most rounds, most sets in a session
- **Bodyweight PRs**: Max reps, longest hold time
- **PR Celebration Modal**: Get notified when you hit new records
- **PR Dashboard**: View all your personal records in the Progress tab

### Progress Visualization
- **Interactive Charts**: View progression over time for any exercise
- **Exercise Search**: Fuzzy search to find any exercise and see its complete history
- **Chart Type Selector**: Switch between metrics based on exercise type
  - Strength: Weight, Volume, Reps
  - Cardio: Distance, Pace, Duration
  - Tabata: Rounds, Sets
- **Training Maxes Panel**: View and manage all training maxes in one place

### Template Editor
- **Full Customization**: Edit block name, weeks, and workout days
- **Add/Remove Days**: Configure which days you train
- **Exercise Templates**: Set up default exercises with sets, reps, technique, rest times, and % of training max
- **TM Linking**: Link any template exercise to a specific training max
- **Multiple Workout Types**: Support for strength, cardio, Tabata, and bodyweight exercises
- **Full Reset (Keep PRs)**: Clear all logs, template, and training maxes while preserving personal records

### Quick Actions
- **Copy Last Session**: One-click to copy previous workout data
- **Add/Remove Sets**: Easily adjust sets during workout
- **Add/Remove Exercises**: Modify workouts on the fly

### Data Management
- **Cloud Sync**: Optional Supabase integration to sync data across devices
- **Local Storage**: All data saved in browser (no account needed)
- **Export/Import**: Backup and restore your data as JSON
- **Offline Support**: Works without internet connection
- **Guest Mode**: Full functionality without signing in

### UI Features
- **Helpful Tooltips**: Hover over elements for quick explanations
- **Dark Theme**: Easy on the eyes during workouts

## Getting Started

### Prerequisites

- Node.js 20.19+ or 22.12+ (required by Vite 8 / Rolldown)
- npm (comes with Node.js)

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/Cojomo58/workout-tracker-app.git
   cd workout-tracker-app
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Start the development server**
   ```bash
   npm run dev
   ```

4. **Open your browser**
   - Navigate to `http://localhost:5173`

## How to Use

### Setting Up Your Template

1. Go to **Edit Template** tab
2. Set your block name and number of weeks
3. Add workout days (Monday–Sunday)
4. Add exercises to each day with sets, reps, rest times, and optionally a `% of TM`

### Setting Up Training Maxes

1. Go to **Progress** tab → **Training Maxes** panel
2. Click **+ Add Training Max**
3. Enter your true 1RM (or use the Epley calculator from a recent lift)
4. Set your training max percentage (default 90%)
5. In the template editor, set `% of TM` on any exercise to auto-fill weights when logging

### Logging a Workout

1. Go to **Calendar** tab
2. Select the current week
3. Click on a day to open the workout log
4. Previous session data will display automatically
5. Select exercise type (Strength, Cardio, Tabata, or Bodyweight)
6. Enter your data:
   - **Strength**: Weight and reps for each set
   - **Cardio**: Distance and time for each entry
   - **Tabata**: Rounds completed with work/rest intervals
   - **Bodyweight**: Reps and/or hold time
7. Click **Save Workout** when done

### Managing Training Cycles

- Click **+ New Block** in the Calendar header to start a fresh training cycle
- Use the **←** / **→** arrows to navigate between past and current blocks
- Historical blocks are read-only (shown with an amber banner)
- Each block can have its own name set in the Template editor

### Viewing Progress

1. Go to **Progress** tab
2. See workout stats and PR dashboard
3. Search for any exercise to see:
   - Progression charts
   - Complete session history
   - Personal records

### Cloud Sync (Optional)

To sync your workout data across devices:

1. Create a free account at [supabase.com](https://supabase.com)
2. Create a new project. The table, row level security policies, and `updated_at` trigger are in [`supabase/schema.sql`](supabase/schema.sql). Before you run that file, run the read-only catalog queries in its "Diff before you apply" comment and compare them with the file. A brand new project has an empty `public` schema, so the comparison is empty and the file is the setup. A project that already has `user_data` already has columns, policies, and an `updated_at` trigger: run the file only after that diff matches, or after you accept each difference. `CREATE TABLE IF NOT EXISTS` will not add a missing foreign key or change an existing column, and the policy and trigger blocks will not replace a wider policy or a trigger that already sets `updated_at`.
3. Enable Email auth in Authentication > Providers. Leave email confirmation off if you want `npm run verify:rls` to sign up its two check users.
4. Create a `.env.local` file in the project root:
   ```
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-key
   # VITE_ALLOW_SIGNUP=true
   ```
5. Restart the dev server. A **Login** button appears in the header when Supabase is configured.
6. Sign in with your email. Your data syncs automatically. **Forgot password?** emails you a reset link. After you open that link, the app asks for a new password.
7. Sign-up stays hidden unless `.env.local` contains `VITE_ALLOW_SIGNUP=true` and you restart the dev server. Leave that variable unset for the GitHub Pages build so the public site cannot create accounts.
8. Run `npm run verify:rls`. It uses only the anon key. It signs up two users and checks that user A reads 0 rows for user B and that user A's upsert of user B's id fails. Each run leaves those two auth users (email prefix `rls-verify-`) after it deletes their `user_data` rows. Remove the users in Authentication > Users. The auth API returns 405 for self-delete.

Without Supabase configured, the app works exactly as before with localStorage only.

### Backing Up Data

1. Click **Backup/Restore** button
2. Click **Export Data** to download JSON backup
3. To restore: Click **Import Data** and select backup file

Export/import works regardless of whether you're signed in.

## Tech Stack

- **React 19**: UI framework
- **Vite 8** (Rolldown): Build tool and dev server
- **Tailwind CSS 4.3**: Styling (Vite plugin, CSS-based config via `@theme`)
- **Recharts**: Progress visualization charts
- **Lucide React 1.x**: Icons
- **Fuse.js**: Fuzzy search for exercise names
- **Supabase**: Auth + PostgreSQL cloud sync (optional)
- **localStorage**: Offline data persistence

## Project Structure

```
workout-tracker-app/
├── src/
│   ├── App.jsx            # Main application component
│   ├── supabaseClient.js  # Supabase client singleton
│   ├── main.jsx           # Application entry point
│   └── index.css          # Tailwind import + @theme (custom colors/animations)
├── supabase/schema.sql    # user_data DDL, row level security, updated_at trigger
├── scripts/verify-rls.mjs # anon-key check: one user cannot read or upsert another's row
├── .env.local             # Supabase credentials (gitignored)
├── index.html             # HTML template
├── package.json           # Dependencies and scripts
└── vite.config.js         # Vite + @tailwindcss/vite plugin configuration
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_SUPABASE_URL` | No | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | No | Supabase anon/public API key |
| `VITE_ALLOW_SIGNUP` | No | Set to `true` to show sign-up. Off when unset. |

## Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run verify:rls` - Check row level security with the anon key (see Cloud Sync)

## License

MIT License - feel free to use this project for your own workout tracking!
