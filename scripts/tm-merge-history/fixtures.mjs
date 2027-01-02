import { BASE_BLOCK } from '../later-plan-six/fixtures.mjs';

const snap = (true1RM, trainingMax) => ({
  true1RM,
  trainingMax,
  trainingMaxPercent: 90,
});

/** Rack Pull trailing-space TM merged into canonical: higher TM + multi-cycle snapshots. */
export function storageRackPullHistoryMergeFixture() {
  const blocks = {};
  for (let b = 8; b <= 12; b += 1) {
    const tm = 340 + (b - 8) * 7.5;
    const true1RM = Math.round((tm * 100) / 90);
    blocks[b] = {
      name: `Cycle ${b}`,
      startDate: `2026-0${Math.min(b - 7, 9)}-01`,
      currentWeek: 1,
      trainingMaxSnapshot: {
        ...(b <= 10 ? { 'Rack Pull ': snap(true1RM, tm) } : {}),
        ...(b >= 11 ? { 'Rack Pull': snap(true1RM - 20, tm - 15) } : {}),
      },
    };
  }
  return {
    'onboarding-complete': 'true',
    'current-block': '12',
    'current-week': JSON.stringify({ block: 12, week: 1 }),
    'workout-blocks': JSON.stringify([BASE_BLOCK]),
    'workout-logs': JSON.stringify({}),
    'personal-records': JSON.stringify({}),
    'block-metadata': JSON.stringify(blocks),
    'training-maxes': JSON.stringify({
      'Rack Pull ': {
        true1RM: 419,
        trainingMax: 377.5,
        trainingMaxPercent: 90,
        lastUpdated: '2026-12-15',
        history: [{ true1RM: 400, trainingMax: 360, date: '2026-10-01', source: 'manual' }],
        auto: false,
      },
      'Rack Pull': {
        true1RM: 392,
        trainingMax: 352.5,
        trainingMaxPercent: 90,
        lastUpdated: '2026-11-01',
        history: [{ true1RM: 380, trainingMax: 340, date: '2026-08-01', source: 'manual' }],
        auto: true,
      },
    }),
  };
}