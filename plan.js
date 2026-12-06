// =====================================================================
// THE TRAINING PLAN: edit this file when the coach sends this year's plan.
//
// PLACEHOLDER: last year's 4 weeks, shifted to this year's dates.
//
// Targets = days per week. Scoring:
//   +1 per day done, capped at the target.
//   Target 7 (every day): each missed past day is -1 right after midnight.
//   Target < 7: shortfall counts as -1 each once the week (Mon-Sun) is over.
//   Workouts: +1 each when done; -1 each not done once the week is over.
//
// Item keys: run, core, drills, strides, lifting, xt   (0 = not in plan)
// Workout ids: lowercase letters/numbers/dashes, unique across the season.
//   Don't change an id after people have logged it (their logs would vanish).
// =====================================================================

window.PLAN = {
  season: 'Winter Break 2026',

  // Used for every week unless the week overrides it.
  defaultTargets: { run: 7, core: 7, drills: 3, strides: 3, lifting: 3, xt: 0 },

  weeks: [
    {
      id: 'wk1', label: 'Week 1', start: '2026-12-07', // must be a Monday
      targets: {},
      workouts: [
        { id: 'wk1-long',  name: 'Long run: 11–13 mi, steady easy progression' },
        { id: 'wk1-hills', name: '10–12 × 300m hills' },
        { id: 'wk1-tempo', name: '25–30 min tempo' },
      ],
    },
    {
      id: 'wk2', label: 'Week 2', start: '2026-12-14',
      targets: {},
      workouts: [
        { id: 'wk2-long',    name: 'Long run: 12–14 mi steady + 3 × 100m strides' },
        { id: 'wk2-fartlek', name: 'Fartlek (5,5,5,4,4,3,3), rest to 6 min' },
        { id: 'wk2-tempo',   name: '20–35 min stationary tempo' },
      ],
    },
    {
      id: 'wk3', label: 'Week 3', start: '2026-12-21',
      targets: {},
      workouts: [
        { id: 'wk3-long', name: 'Long run: 12–14 mi progression to threshold' },
        { id: 'wk3-3min', name: '5–8 × 3 min @ 5k (2 min rest)' },
      ],
    },
    {
      id: 'wk4', label: 'Week 4', start: '2026-12-28',
      targets: { run: 6, xt: 1 },
      notes: 'No long run this week. 6 days run + 1 day cross-training.',
      workouts: [
        { id: 'wk4-3min',  name: '6–8 × 3 min @ 5k effort (2 min rest)' },
        { id: 'wk4-hills', name: '5 × 30 s hills + 3 × 150s on an easy run' },
      ],
    },
  ],

  // Per-person differences, if the coach gives someone different supplements.
  // Use the person's id from supabase/setup.sql. Examples:
  //   runner3: { all: { lifting: 2 } },           // every week
  //   runner4: { wk2: { strides: 2, drills: 2 } }, // just week 2
  overrides: {
  },
};
