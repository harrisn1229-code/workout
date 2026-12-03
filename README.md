# Workout

Offline-first workout tracker (PWA). Starts blank: build workouts as you do them, save them as routines, and decide which day does what.

## Features
No timers, no keep-awake, no sounds, no notifications: it is a notebook you fill in after the fact (or tick through in the gym if you like).
- **Week:** Mon-Fri open "Workout" days, Sat/Sun Rest by default. Tap a day to open the Log screen dated that day (past days work); the "..." button sets its plan (Rest, Workout, or a routine) for this week only or every week, adds extras, moves or skips. Quiet "Workouts 3 / 5" goal line.
- **Done:** on a day with a routine planned (today or earlier) one tap logs it with last time's values (Undo / Edit in the toast).
- **Log screen:** date, optional minutes, routine chips (planned one preselected, or Blank). Exercises come prefilled with last time's values. Per exercise: "Same as last time", big - / + steppers for every set at once, per-set keypad inputs, add/remove sets, reorder, note. Add exercises from the picker (search, recent first, ~65 built-in, create your own). Set types: weight x reps, reps, time, distance + time. Drafts survive a reload; editing a saved session uses the same screen.
- **Warm-up / cool-down:** one per log, either a warm-up or a cool-down (toggle), as a typed amount (Jump rope, Run, Walk, Bike, Row, Other + minutes + optional distance). The last one is remembered and prefilled; Remove/Add per log.
- **Muscle / Cardio:** every workout is tagged automatically from what's in it: any strength exercise makes it Muscle; only cardio exercises or just a warm-up (e.g. a jump-rope-only log) makes it Cardio. Shown on Week rows (with a "1 muscle · 1 cardio" count under the goal), History (All / Muscle / Cardio filter), Routines, the exercise picker and the Log screen. New exercises pick Muscle or Cardio first. If an exercise lands in the wrong one, flip it in History > Exercises > tap it.
- **Routines:** save from the Log screen (new or editing), build directly, rename, reorder, sets/reps, duplicate, delete. If a log started from a routine changes its exercises or set counts, Save asks to update the routine or keep it as is.
- History (sessions, per-exercise), light/dark, lb/kg, export/import backup, erase all.
- **Add workouts from text** (Settings): paste `{ "app":"workout", "add":{ "sessions":[Session] } }` (e.g. a workout Claude wrote out) to add sessions without replacing anything; already-added ids are skipped, and each links to that day's open plan item. Import backup accepts the same file.

## Sync (optional)
Settings > Sync with GitHub: a private repo (default `<owner>/workout-data`) and a fine-grained token with Contents read/write on only that repo, saved on the device.
- `workout.json` in that repo: backup of data + prefs, written a few seconds after changes (skipped when nothing changed).
- `inbox/*.json`: workouts dropped in from elsewhere (e.g. Claude logging one for you), same shape as "Add workouts from text". Picked up on open and on return to the app, added (ids already taken are skipped), then deleted from the inbox. A file can also hold `{ "app":"workout", "update":{ "sessions":[{ id, ...fields }] } }` to fill in or correct saved sessions by id.
- Keys: `workout:ghToken`, `workout:ghRepo`, `workout:ghSeen`, `workout:ghLast`, `workout:ghStat`.

Updates apply on their own: the service worker is network first (cache when offline or slow), checks for a new version on open and on return, and the page reloads once a new one takes over.

## Data
Everything stays on the device in `localStorage`. Export backup (Settings) gives a JSON copy including routines and custom exercises.
- `workout:v1` data `{ v:2, sessions, routines, exercises, weeks }`
  - Set `{ w, r, t, d }` weight, reps, time (seconds), distance. Exercise type `wr | reps | time | dist`; time is entered in minutes for Cardio group, seconds otherwise.
  - Session `{ id, date, name, rid, planId, start, dur (typed minutes as seconds, 0 = unknown), warm:{type,min,dist,phase:'warm'|'cool'}|null, ex:[{ name, type, group, note, sets }] }`
  - Routine `{ id, name, ex:[{ name, type, group, sets:[Set targets] }] }`
  - `kinds` `{ "<exercise name, lower case>": 'muscle'|'cardio' }` manual overrides only; Muscle/Cardio is otherwise worked out from exercise groups (Cardio group = cardio) and never stored on sessions.
  - `exercises` custom `{ name, group, type }`; `weeks["<Monday>"] = { days:[[PlanItem] x 7] }` overrides, PlanItem `{ id, kind:'workout'|'routine', rid?, name?, skip? }` (empty day = Rest)
- `workout:prefs` `{ v:2, week:[7 x 'rest'|'workout'|'r:<routineId>'], goal, unit, warm:{on,type,min,phase} }`
- `workout:active` the Log screen draft (new, or an edit of a saved session).

Older data is migrated on load (rest times dropped, timed warm-ups become typed minutes, an in-progress session opens in the Log screen with its sets). Version 1 data: unchanged seeded Upper / Lower / Long cardio templates are removed, edited ones become routines, sessions and history are kept and converted, the Mon/Fri cardio setting is dropped.

## Publish
GitHub Pages, from `main`, root folder. All paths are relative, so it works under `/workout/`. Raise `VERSION` in `sw.js` on every change.
