// All days the Calendar/Template can show, and their display labels.
export const ALL_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export const DAY_LABELS = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

// A blank starting block: every new install (and every reset) begins here, not with any
// specific person's programming. `template` keys must stay a subset of `ALL_DAYS`.
export const createEmptyBlock = () => ({
  id: 1,
  name: 'My Training Block',
  weeks: 4,
  template: {
    monday: { name: '', exercises: [] },
    tuesday: { name: '', exercises: [] },
    wednesday: { name: '', exercises: [] },
    thursday: { name: '', exercises: [] },
    friday: { name: '', exercises: [] },
  },
});

// Generic starter programs offered during first-run onboarding.
export const STARTER_TEMPLATES = [
  {
    key: 'upper-lower',
    label: 'Upper / Lower',
    description: '4 days: upper and lower body alternating',
    build: () => ({
      monday: { name: 'Upper Body', exercises: [
        { name: 'Bench Press', sets: 4, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Barbell Row', sets: 4, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Overhead Press', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Lat Pulldown', sets: 3, reps: '10-12', technique: '', rest: '90 sec' },
      ] },
      tuesday: { name: 'Lower Body', exercises: [
        { name: 'Squat', sets: 4, reps: '5-8', technique: '', rest: '3 min' },
        { name: 'Romanian Deadlift', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Leg Press', sets: 3, reps: '10-12', technique: '', rest: '2 min' },
        { name: 'Calf Raise', sets: 3, reps: '12-15', technique: '', rest: '90 sec' },
      ] },
      wednesday: { name: '', exercises: [] },
      thursday: { name: 'Upper Body', exercises: [
        { name: 'Incline Dumbbell Press', sets: 4, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Pull-Up', sets: 4, reps: '6-10', technique: '', rest: '2 min' },
        { name: 'Dumbbell Shoulder Press', sets: 3, reps: '8-10', technique: '', rest: '90 sec' },
        { name: 'Cable Row', sets: 3, reps: '10-12', technique: '', rest: '90 sec' },
      ] },
      friday: { name: 'Lower Body', exercises: [
        { name: 'Deadlift', sets: 3, reps: '5', technique: '', rest: '3 min' },
        { name: 'Front Squat', sets: 3, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Walking Lunge', sets: 3, reps: '10-12', technique: '', rest: '90 sec' },
      ] },
    }),
  },
  {
    key: 'push-pull-legs',
    label: 'Push / Pull / Legs',
    description: '5 days: push, pull, and legs across the week',
    build: () => ({
      monday: { name: 'Push', exercises: [
        { name: 'Bench Press', sets: 4, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Overhead Press', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Incline Dumbbell Press', sets: 3, reps: '8-12', technique: '', rest: '90 sec' },
        { name: 'Triceps Pushdown', sets: 3, reps: '10-15', technique: '', rest: '60 sec' },
      ] },
      tuesday: { name: 'Pull', exercises: [
        { name: 'Deadlift', sets: 3, reps: '5', technique: '', rest: '3 min' },
        { name: 'Pull-Up', sets: 4, reps: '6-10', technique: '', rest: '2 min' },
        { name: 'Barbell Row', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Barbell Curl', sets: 3, reps: '10-12', technique: '', rest: '60 sec' },
      ] },
      wednesday: { name: 'Legs', exercises: [
        { name: 'Squat', sets: 4, reps: '5-8', technique: '', rest: '3 min' },
        { name: 'Romanian Deadlift', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Leg Press', sets: 3, reps: '10-12', technique: '', rest: '2 min' },
        { name: 'Calf Raise', sets: 3, reps: '12-15', technique: '', rest: '60 sec' },
      ] },
      thursday: { name: 'Push', exercises: [
        { name: 'Overhead Press', sets: 4, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Incline Bench Press', sets: 3, reps: '8-10', technique: '', rest: '2 min' },
        { name: 'Lateral Raise', sets: 3, reps: '12-15', technique: '', rest: '60 sec' },
        { name: 'Dips', sets: 3, reps: '8-12', technique: '', rest: '90 sec' },
      ] },
      friday: { name: 'Pull', exercises: [
        { name: 'Barbell Row', sets: 4, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Lat Pulldown', sets: 3, reps: '10-12', technique: '', rest: '90 sec' },
        { name: 'Face Pull', sets: 3, reps: '12-15', technique: '', rest: '60 sec' },
        { name: 'Dumbbell Curl', sets: 3, reps: '10-12', technique: '', rest: '60 sec' },
      ] },
    }),
  },
  {
    key: 'full-body',
    label: 'Full Body',
    description: '3 days: whole body each session, one rest day between',
    build: () => ({
      monday: { name: 'Full Body A', exercises: [
        { name: 'Squat', sets: 3, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Bench Press', sets: 3, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Barbell Row', sets: 3, reps: '8-10', technique: '', rest: '90 sec' },
      ] },
      tuesday: { name: '', exercises: [] },
      wednesday: { name: 'Full Body B', exercises: [
        { name: 'Deadlift', sets: 3, reps: '5', technique: '', rest: '3 min' },
        { name: 'Overhead Press', sets: 3, reps: '6-8', technique: '', rest: '2 min' },
        { name: 'Lat Pulldown', sets: 3, reps: '10-12', technique: '', rest: '90 sec' },
      ] },
      thursday: { name: '', exercises: [] },
      friday: { name: 'Full Body C', exercises: [
        { name: 'Front Squat', sets: 3, reps: '6-8', technique: '', rest: '2-3 min' },
        { name: 'Incline Dumbbell Press', sets: 3, reps: '8-10', technique: '', rest: '90 sec' },
        { name: 'Pull-Up', sets: 3, reps: '6-10', technique: '', rest: '2 min' },
      ] },
    }),
  },
];
