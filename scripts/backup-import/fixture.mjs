// Shared version 2.1 backup used by the pure checks and the browser pass.
// Plan keys stay in the week-day form the app already writes. Training-max
// numbers are stored as-is, including a trainingMax that is not 90% of the 1RM,
// so a test can prove import does not redo that math.

export function realisticBackup() {
  const benchWaves = [
    { week: 1, sets: '3', reps: '5', percentage: 72 },
    { week: 2, sets: '3', reps: '3', percentage: 76 },
    { week: 3, sets: '1', reps: '5', percentage: 80 },
    { week: 4, sets: '3', reps: '5', percentage: 65 },
  ];
  const emptyDay = { name: '', exercises: [] };
  return {
    workoutLogs: {
      'block2-week1-monday': {
        date: '2026-03-02',
        coachNote: 'keep me',
        exercises: [
          {
            name: 'Bench Press',
            type: 'strength',
            notes: 'paused',
            sets: [
              { weight: '185', reps: '5', completed: true },
              { weight: '185', reps: '5', completed: true },
            ],
          },
          {
            name: 'Squat',
            type: 'strength',
            sets: [{ weight: '225', reps: '5', completed: true }],
          },
        ],
        prsHit: 1,
        durationSeconds: 1800,
      },
    },
    blocks: [{
      id: 1,
      name: 'My Training Block',
      weeks: 4,
      template: {
        monday: {
          name: 'Upper',
          exercises: [{
            name: 'Bench Press',
            sets: '3',
            reps: '5',
            percentage: 72,
            technique: '',
            rest: '2-3 min',
            tmLink: 'Bench Press',
            weeklyProgression: benchWaves,
          }],
        },
        tuesday: {
          name: 'Lower',
          exercises: [{
            name: 'Squat',
            sets: '3',
            reps: '5',
            percentage: 76,
            technique: '',
            rest: '3 min',
          }],
        },
        wednesday: emptyDay,
        thursday: emptyDay,
        friday: emptyDay,
      },
    }],
    personalRecords: {
      'Bench Press': {
        maxWeight: { value: 185, date: '2026-03-02', reps: 5 },
        estimated1RM: { value: 216, date: '2026-03-02', weight: 185, reps: 5 },
      },
    },
    currentBlock: 2,
    blockMetadata: {
      1: { name: 'Old Cycle', startDate: '2026-01-01', currentWeek: 1 },
      2: {
        name: 'Spring Strength',
        startDate: '2026-03-01',
        currentWeek: 1,
        trainingMaxSnapshot: {
          'Bench Press': { true1RM: 300, trainingMax: 111, trainingMaxPercent: 90 },
        },
        plans: {
          'week1-tuesday': {
            savedAt: 1764000000000,
            exercises: [{
              name: 'Squat',
              type: 'strength',
              notes: 'hand-fixed-plan',
              templatePercentage: 76,
              tmLink: 'Squat',
              sets: [
                { weight: '200', reps: '5' },
                { weight: '200', reps: '5' },
                { weight: '200', reps: '5' },
              ],
            }],
          },
          'week6-saturday': {
            savedAt: 1764000001000,
            exercises: [{
              name: 'Bench Press',
              type: 'strength',
              sets: [{ weight: '160', reps: '8' }],
            }],
          },
        },
      },
    },
    trainingMaxes: {
      'Bench Press': {
        true1RM: 300,
        trainingMaxPercent: 90,
        trainingMax: 111,
        lastUpdated: '2026-03-01',
        history: [{ true1RM: 280, trainingMax: 252.5, date: '2026-01-15', source: 'manual' }],
      },
    },
    exportDate: '2026-03-02T15:00:00.000Z',
    version: '2.1',
  };
}

export function legacyBackup() {
  return {
    version: '2.1',
    workoutLogs: {
      'block1-week1-monday': {
        date: '2026-03-02',
        exercises: [{
          name: 'Bench Press',
          type: 'strength',
          sets: [{ weight: '185', reps: '5' }],
        }],
        prsHit: 0,
      },
    },
    blocks: [{
      id: 1,
      name: 'Legacy Block',
      weeks: 4,
      template: {
        monday: { name: 'Upper', exercises: [{ name: 'Bench Press', sets: '3', reps: '5' }] },
      },
    }],
    currentBlock: 1,
    blockMetadata: {
      1: { name: 'Legacy', startDate: '2026-03-01', currentWeek: 1, plans: {} },
    },
  };
}

export function storageFor(data) {
  const week = data.blockMetadata?.[data.currentBlock]?.currentWeek || 1;
  return {
    'onboarding-complete': 'true',
    'current-block': JSON.stringify(data.currentBlock),
    'current-week': JSON.stringify({ block: data.currentBlock, week }),
    'workout-blocks': JSON.stringify(data.blocks),
    'workout-logs': JSON.stringify(data.workoutLogs || {}),
    'personal-records': JSON.stringify(data.personalRecords || {}),
    'block-metadata': JSON.stringify(data.blockMetadata || {}),
    'training-maxes': JSON.stringify(data.trainingMaxes || {}),
  };
}

export function canon(payload) {
  const copy = JSON.parse(JSON.stringify(payload));
  delete copy.exportDate;
  return JSON.stringify(copy);
}

export function planKeys(payload) {
  return Object.entries(payload.blockMetadata || {}).flatMap(([block, meta]) =>
    Object.keys(meta?.plans || {}).map((key) => `${block}/${key}`)
  );
}
