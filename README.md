# Workout

Offline-first workout tracker (PWA). Starts blank: build workouts as you do them, save them as routines, and decide which day does what.

## Features
- **Week:** Mon-Fri open "Workout" days, Sat/Sun Rest by default. Tap a day to set its plan (Rest, Workout, or a routine) for this week only or every week (edits the default week). Per-week move, skip, add, "Do today", Reset week.
- **Start workout** on any day starts an empty session; Start on today's card starts its routine.
- **Session:** exercise picker (search, recent first, ~65 built-in exercises, create your own), sets by type (weight x reps, reps, time, distance + time), Previous hint per set (tap to copy), check a set to start the rest timer, add/remove sets, reorder/remove exercises, notes. Optional 15 min cardio warm-up block (jump rope / run) that is remembered between sessions. Wake lock, beep/vibrate, resume after reload.
- **Routines:** save from a finished or in-progress session or from History; build directly; rename, reorder, sets, rest; duplicate, delete. If a session started from a routine changed its exercises or sets, finishing asks to update the routine or keep it as is.
- **Goal:** workouts per week (default 5); each day with a finished session counts once.
- History (sessions, per-exercise), light/dark, lb/kg, export/import backup, erase all.

## Data
Everything stays on the device in `localStorage`. Export backup (Settings) gives a JSON copy including routines and custom exercises.
- `workout:v1` data `{ v:2, sessions, routines, exercises, weeks }`
  - Set `{ w, r, t, d }` weight, reps, time (seconds), distance. Exercise type `wr | reps | time | dist`; time is entered in minutes for Cardio group, seconds otherwise.
  - Session `{ id, date, name, rid, planId, start, dur, warm, ex:[{ name, type, group, rest, note, sets }] }`
  - Routine `{ id, name, ex:[{ name, type, group, rest, sets:[Set targets] }] }`
  - `exercises` custom `{ name, group, type }`; `weeks["<Monday>"] = { days:[[PlanItem] x 7] }` overrides, PlanItem `{ id, kind:'workout'|'routine', rid?, name?, skip? }` (empty day = Rest)
- `workout:prefs` `{ v:2, week:[7 x 'rest'|'workout'|'r:<routineId>'], goal, rest, unit, warm, warmType }`
- `workout:active` the in-progress session.

Version 1 data is migrated on load: unchanged seeded Upper / Lower / Long cardio templates are removed, edited ones become routines, sessions and history are kept and converted, the Mon/Fri cardio setting is dropped.

## Publish
GitHub Pages, from `main`, root folder. All paths are relative, so it works under `/workout/`. Raise `VERSION` in `sw.js` on every change.
