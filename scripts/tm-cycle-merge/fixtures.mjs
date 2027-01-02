import { BASE_BLOCK } from '../later-plan-six/fixtures.mjs';

export function storageOrphanTmFixture() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([BASE_BLOCK]),
    'workout-logs': JSON.stringify({}),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: { name: 'TM Fixture', startDate: '2026-11-01', currentWeek: 1 },
    }),
    'training-maxes': JSON.stringify({
      'Rack Pull ': {
        true1RM: 200,
        trainingMax: 180,
        trainingMaxPercent: 90,
        lastUpdated: '2026-01-01',
        history: [],
        auto: true,
      },
    }),
  };
}

/** Two TM-only keys: rename lower into existing canonical name. */
export function storageTmRenameMergeFixture() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([BASE_BLOCK]),
    'workout-logs': JSON.stringify({}),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: { name: 'TM merge rename', startDate: '2026-11-01', currentWeek: 1 },
    }),
    'training-maxes': JSON.stringify({
      'DB Row': {
        true1RM: 200,
        trainingMax: 180,
        trainingMaxPercent: 90,
        lastUpdated: '2026-01-01',
        history: [],
      },
      'Dumbbell Row': {
        true1RM: 250,
        trainingMax: 225,
        trainingMaxPercent: 90,
        lastUpdated: '2026-01-01',
        history: [{ true1RM: 240, trainingMax: 215, date: '2025-06-01', source: 'manual' }],
      },
    }),
  };
}

export function storageRolloverLeaveAloneFixture() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 1 }),
    'workout-blocks': JSON.stringify([BASE_BLOCK]),
    'workout-logs': JSON.stringify({
      'block1-week1-monday': {
        date: '2026-11-01',
        exercises: [
          {
            name: 'Squat',
            type: 'strength',
            sets: [{ weight: '225', reps: '5', completed: true }],
          },
        ],
        durationSeconds: 500,
        prsHit: 0,
      },
    }),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: { name: 'Rollover', startDate: '2026-11-01', currentWeek: 1 },
    }),
    'training-maxes': JSON.stringify({
      Squat: {
        true1RM: 300,
        trainingMax: 270,
        trainingMaxPercent: 90,
        lastUpdated: '2026-11-01',
        history: [],
      },
    }),
  };
}

export function storagePlanTmLinkMergeFixture() {
  return {
    'onboarding-complete': 'true',
    'current-block': '1',
    'current-week': JSON.stringify({ block: 1, week: 2 }),
    'workout-blocks': JSON.stringify([BASE_BLOCK]),
    'workout-logs': JSON.stringify({
      'block1-week1-monday': {
        date: '2026-11-01',
        exercises: [
          { name: 'db bench', type: 'strength', sets: [{ weight: '100', reps: '8', completed: true }] },
        ],
        prsHit: 0,
      },
    }),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify({
      1: {
        name: 'Plan merge',
        startDate: '2026-11-01',
        currentWeek: 2,
        plans: {
          'week2-friday': {
            savedAt: 1,
            exercises: [
              {
                name: 'Dumbbell Bench Press',
                type: 'strength',
                tmLink: 'db bench',
                linkedTM: 'db bench',
                sets: [{ weight: '95', reps: '8' }],
              },
            ],
          },
        },
      },
    }),
    'training-maxes': JSON.stringify({
      'db bench': { true1RM: 150, trainingMax: 135, trainingMaxPercent: 90, lastUpdated: '2026-11-01', history: [] },
    }),
  };
}