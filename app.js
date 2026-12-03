'use strict';
/* Workout: offline-first tracker. Plain JS, no dependencies.

DATA (localStorage; every read is validated by clean*(); older shapes are migrated by migrate())
 workout:v1     { v:2, sessions:[Session], routines:[Routine], exercises:[CustomEx], weeks:{ "<Monday ISO>": { days:[ [PlanItem]*7 ] } },
                  kinds:{ "<exercise name, lower case>": 'muscle'|'cardio' } }   kinds = manual Muscle/Cardio overrides only
 workout:prefs  { v:2, week:[7 x 'rest'|'workout'|'r:<routineId>'], goal, unit, warm:{on,type,min,phase} }  (no timers anywhere)
 workout:active the Log screen's draft (new or an edit of a saved session), written on every change; resumed on open.

 Set       { w, r, t, d }  weight, reps, time in SECONDS, distance (null when unused). Fields used depend on the type.
 type      'wr' weight x reps | 'reps' | 'time' | 'dist' distance + time.   group: Chest|Back|Shoulders|Arms|Legs|Core|Cardio
           time is typed in minutes when group is Cardio, otherwise seconds.
 CustomEx  { name, group, type }
 Routine   { id, name, ex:[{ name, type, group, sets:[Set targets] }] }
 PlanItem  { id, kind:'workout'|'routine', rid?, name?, skip? }   an empty day = Rest. Week overrides (moves, skips,
           adds, "this week only" plans) copy the default week into weeks[monday]; "Reset week" deletes it.
 Session   { id, date, name, rid, planId:'<monday>:<itemId>'|'', start:ms, dur:sec (typed minutes, 0=unknown),
             warm:{type,min,dist,phase:'warm'|'cool'}|null, ex:[{ name, type, group, note, sets:[Set] }] }
           warm is the one warm-up OR cool-down per log (either, not both).
 Weekly goal counts each calendar day with at least one finished session once.
 Muscle / Cardio is derived, never stored on sessions or routines (see exKind / listKind), so edits reclassify by themselves. */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = { data: 'workout:v1', prefs: 'workout:prefs', active: 'workout:active' };
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Storage full'); } };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
const num = (v, d = 0) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
const nn = v => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const fmtN = n => String(Math.round(n * 100) / 100);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- dates ---------- */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return iso(d); };
const mondayOf = s => { const d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
const todayS = () => iso(new Date());
const dowOf = s => (parseD(s).getDay() + 6) % 7;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtShort = s => { const d = parseD(s); return `${MON[d.getMonth()]} ${d.getDate()}`; };
const fmtLong = s => `${DAYS[dowOf(s)]}, ${fmtShort(s)}`;
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parseD(s));
const mmss = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(t / 60)}:${pad(t % 60)}`; };
const hms = ms => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600); return h ? `${h}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}` : `${Math.floor(t / 60)}:${pad(t % 60)}`; };

/* ---------- exercise library ---------- */
const GROUPS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Core', 'Cardio'];
const TYPES = { wr: 'Weight × reps', reps: 'Reps only', time: 'Time', dist: 'Distance + time' };
const WARM_TYPES = ['Jump rope', 'Run', 'Walk', 'Bike', 'Row', 'Other'];
const PHASES = { warm: 'Warm-up', cool: 'Cool-down' };
const phaseOf = p => p === 'cool' ? 'cool' : 'warm';
const LIB = ('Bench press|Chest|barbell|wr;Incline bench press|Chest|barbell|wr;Dumbbell bench press|Chest|dumbbell|wr;Incline dumbbell press|Chest|dumbbell|wr;Dumbbell fly|Chest|dumbbell|wr;Chest press machine|Chest|machine|wr;Pec deck|Chest|machine|wr;Cable crossover|Chest|cable|wr;Push-up|Chest|bodyweight|reps;Dip|Chest|bodyweight|reps;'
  + 'Deadlift|Back|barbell|wr;Barbell row|Back|barbell|wr;Dumbbell row|Back|dumbbell|wr;Lat pulldown|Back|machine|wr;Seated cable row|Back|cable|wr;Pull-up|Back|bodyweight|reps;Chin-up|Back|bodyweight|reps;T-bar row|Back|machine|wr;Face pull|Back|cable|wr;Back extension|Back|bodyweight|reps;'
  + 'Overhead press|Shoulders|barbell|wr;Dumbbell shoulder press|Shoulders|dumbbell|wr;Arnold press|Shoulders|dumbbell|wr;Lateral raise|Shoulders|dumbbell|wr;Rear delt fly|Shoulders|dumbbell|wr;Cable lateral raise|Shoulders|cable|wr;Shoulder press machine|Shoulders|machine|wr;Barbell shrug|Shoulders|barbell|wr;'
  + 'Barbell curl|Arms|barbell|wr;Dumbbell curl|Arms|dumbbell|wr;Hammer curl|Arms|dumbbell|wr;Preacher curl|Arms|machine|wr;Cable curl|Arms|cable|wr;Triceps pushdown|Arms|cable|wr;Skullcrusher|Arms|barbell|wr;Overhead triceps extension|Arms|dumbbell|wr;Close-grip bench press|Arms|barbell|wr;'
  + 'Squat|Legs|barbell|wr;Front squat|Legs|barbell|wr;Goblet squat|Legs|dumbbell|wr;Leg press|Legs|machine|wr;Romanian deadlift|Legs|barbell|wr;Lunge|Legs|dumbbell|wr;Walking lunge|Legs|dumbbell|wr;Split squat|Legs|dumbbell|wr;Leg extension|Legs|machine|wr;Leg curl|Legs|machine|wr;Hip thrust|Legs|barbell|wr;Calf raise|Legs|machine|wr;'
  + 'Plank|Core|bodyweight|time;Side plank|Core|bodyweight|time;Crunch|Core|bodyweight|reps;Hanging knee raise|Core|bodyweight|reps;Hanging leg raise|Core|bodyweight|reps;Cable crunch|Core|cable|wr;Russian twist|Core|bodyweight|reps;Ab wheel|Core|bodyweight|reps;'
  + 'Run|Cardio|cardio|dist;Jump rope|Cardio|cardio|time;Bike|Cardio|cardio|dist;Rowing machine|Cardio|cardio|dist;Walk|Cardio|cardio|dist;Elliptical|Cardio|cardio|time;Stair climber|Cardio|cardio|time;Swim|Cardio|cardio|dist')
  .split(';').map(s => { const [name, group, equip, type] = s.split('|'); return { name, group, equip, type }; });
const libFind = n => LIB.find(x => x.name.toLowerCase() === String(n).toLowerCase());
const isMin = e => e.group === 'Cardio';
const tUnit = e => isMin(e) ? 'min' : 'sec';
const tToDisp = (sec, e) => sec == null ? '' : fmtN(isMin(e) ? sec / 60 : sec);
const dispToT = (v, e) => { const n = nn(v); return n == null ? null : Math.round(n * (isMin(e) ? 60 : 1)); };

/* ---------- cleaning ---------- */
const cleanSetT = x => isObj(x) ? { w: nn(x.w), r: nn(x.r), t: nn(x.t), d: nn(x.d) } : { w: null, r: null, t: null, d: null };
const cleanExDef = (e, keepNote) => {
  if (!isObj(e) || typeof e.name !== 'string' || !e.name.trim()) return null;
  const type = TYPES[e.type] ? e.type : e.timed ? 'time' : 'wr';
  const o = { name: e.name.trim().slice(0, 60), type, group: GROUPS.includes(e.group) ? e.group : '' };
  if (keepNote) o.note = String(e.note ?? '').slice(0, 500);
  return o;
};
const cleanRoutine = r => {
  if (!isObj(r) || typeof r.name !== 'string') return null;
  const ex = (Array.isArray(r.ex) ? r.ex : []).map(e => {
    const o = cleanExDef(e); if (!o) return null;
    let sets = (Array.isArray(e.sets) ? e.sets : []).slice(0, 12).map(cleanSetT);
    if (!sets.length) sets = [cleanSetT(null)];
    return { ...o, sets };
  }).filter(Boolean);
  return { id: String(r.id || uid()).slice(0, 24), name: r.name.trim().slice(0, 40) || 'Routine', ex };
};
const cleanCustom = c => isObj(c) && typeof c.name === 'string' && c.name.trim() ? { name: c.name.trim().slice(0, 60), group: GROUPS.includes(c.group) ? c.group : 'Arms', type: TYPES[c.type] ? c.type : 'wr' } : null;
const LEGACY_KIND = { upper: 'Upper', lower: 'Lower', cardio: 'Long cardio' };
function cleanItem(it, map) {
  if (!isObj(it)) return null;
  const id = String(it.id || uid()).slice(0, 24), sk = it.skip ? { skip: true } : {};
  if (it.kind === 'routine' && typeof it.rid === 'string') return { id, kind: 'routine', rid: it.rid, ...sk };
  if (it.kind === 'workout') return { id, kind: 'workout', ...(it.name ? { name: String(it.name).slice(0, 40) } : {}), ...sk };
  if (LEGACY_KIND[it.kind]) return map && map[it.kind] ? { id, kind: 'routine', rid: map[it.kind], ...sk } : { id, kind: 'workout', name: LEGACY_KIND[it.kind], ...sk };
  if (it.kind === 'custom') return { id, kind: 'workout', name: String(it.name || 'Workout').slice(0, 40), ...sk };
  return null;
}
function cleanSession(s) {
  if (!isObj(s) || !isDate(s.date)) return null;
  const ex = (Array.isArray(s.ex) ? s.ex : []).map(e => {
    const o = cleanExDef(e, true); if (!o) return null;
    const legacyTimed = e.timed === true && !e.type;
    const sets = (Array.isArray(e.sets) ? e.sets : []).filter(isObj).map(x => legacyTimed ? { w: null, r: null, t: nn(x.r), d: null } : cleanSetT(x));
    return { ...o, sets };
  }).filter(Boolean);
  const dur = Math.max(0, Math.round(num(s.dur, 0)));
  if (isObj(s.cardio)) ex.push({ name: String(s.cardio.type || 'Run').slice(0, 60), type: 'dist', group: 'Cardio', note: String(s.cardio.notes ?? '').slice(0, 500), sets: [{ w: null, r: null, t: dur || null, d: nn(s.cardio.dist) }] });
  let w = null;
  if (isObj(s.warm)) {
    const ty = WARM_TYPES.includes(s.warm.type) ? s.warm.type : 'Other';
    if ('min' in s.warm) { const m = num(s.warm.min, 0); if (m > 0) w = { type: ty, min: m, dist: nn(s.warm.dist), phase: phaseOf(s.warm.phase) }; }
    else if (!s.warm.skipped && num(s.warm.sec, 0) > 0) w = { type: ty, min: Math.max(1, Math.round(num(s.warm.sec, 0) / 60)), dist: null, phase: 'warm' }; // earlier timed warm-up
  }
  return { id: String(s.id || uid()), date: s.date, name: String(s.name || (LEGACY_KIND[s.kind]) || 'Workout').slice(0, 40), rid: typeof s.rid === 'string' ? s.rid : '', planId: typeof s.planId === 'string' ? s.planId : '', start: num(s.start, 0), dur, warm: w, ex };
}
function cleanData(d, map) {
  const out = { v: 2, sessions: [], routines: [], exercises: [], weeks: {}, kinds: {} };
  if (!isObj(d)) return out;
  if (isObj(d.kinds)) for (const [k, v] of Object.entries(d.kinds)) if (v === 'muscle' || v === 'cardio') out.kinds[k.toLowerCase().slice(0, 60)] = v;
  if (Array.isArray(d.sessions)) out.sessions = d.sessions.map(cleanSession).filter(Boolean);
  if (Array.isArray(d.routines)) out.routines = d.routines.map(cleanRoutine).filter(Boolean);
  if (Array.isArray(d.exercises)) out.exercises = d.exercises.map(cleanCustom).filter(Boolean);
  if (isObj(d.weeks)) for (const [k, w] of Object.entries(d.weeks)) {
    if (!isDate(k) || !isObj(w) || !Array.isArray(w.days) || w.days.length !== 7) continue;
    out.weeks[k] = { days: w.days.map(day => (Array.isArray(day) ? day : []).map(it => cleanItem(it, map)).filter(Boolean)) };
  }
  return out;
}
const defPrefs = () => ({ v: 2, week: ['workout', 'workout', 'workout', 'workout', 'workout', 'rest', 'rest'], goal: 5, unit: 'lb', warm: { on: true, type: 'Jump rope', min: 15, phase: 'warm' } });
const validChoice = c => c === 'rest' || c === 'workout' || (typeof c === 'string' && /^r:.+/.test(c));
function cleanPrefs(p) {
  const d = defPrefs();
  if (!isObj(p)) return d;
  if (Array.isArray(p.week) && p.week.length === 7) d.week = p.week.map((c, i) => validChoice(c) ? c : d.week[i]);
  d.goal = clamp(Math.round(num(p.goal, 5)), 1, 7);
  d.unit = p.unit === 'kg' ? 'kg' : 'lb';
  const w = isObj(p.warm) ? p.warm : { on: p.warm !== false, type: p.warmType }; // earlier shape: warm boolean + warmType
  d.warm = { on: w.on !== false, type: WARM_TYPES.includes(w.type) ? w.type : 'Jump rope', min: clamp(Math.round(num(w.min, 15)), 1, 600), phase: phaseOf(w.phase) };
  return d;
}

/* ---------- migration from the first version (seeded Upper / Lower / Long cardio) ---------- */
const S_ = (name, sets, reps, extra, timed) => [name, sets, reps, 0, extra ? 1 : 0, timed ? 1 : 0];
const OLD_SEED = {
  upper: [S_('Bench press', 3, 8), S_('Dumbbell row', 3, 10), S_('Overhead press', 3, 8), S_('Lat pulldown', 3, 10), S_('Dumbbell curl', 2, 12), S_('Triceps pushdown', 2, 12), S_('Incline dumbbell press', 3, 10, 1), S_('Face pull', 3, 15, 1), S_('Lateral raise', 3, 15, 1)],
  lower: [S_('Squat', 3, 6), S_('Romanian deadlift', 3, 8), S_('Split squat', 3, 10), S_('Leg curl', 2, 12), S_('Calf raise', 3, 12), S_('Plank', 3, 45, 0, 1), S_('Hip thrust', 3, 10, 1), S_('Walking lunge', 2, 12, 1), S_('Hanging knee raise', 3, 12, 1)],
};
const OLD_WEEKS = [['cardio', 'upper', 'rest', 'lower', 'rest', 'upper', 'lower'], ['rest', 'upper', 'rest', 'lower', 'cardio', 'upper', 'lower']];
const OLD_CARDIO_NAME = { Run: 'Run', 'Jump rope': 'Jump rope', Bike: 'Bike', Row: 'Rowing machine', Other: 'Cardio' };
function migrate(rd, rp) {
  const legacyPrefs = isObj(rp) && rp.v !== 2;
  const map = {}, routines = [];
  let prefs0 = cleanPrefs(rp);
  if (legacyPrefs) {
    const T = isObj(rp.templates) ? rp.templates : {};
    for (const k of ['upper', 'lower']) {
      const t = T[k]; if (!isObj(t) || !Array.isArray(t.ex)) continue;
      const cur = t.ex.map(e => { const o = isObj(e) ? e : {}; return [String(o.name || '').trim(), clamp(Math.round(num(o.sets, 3)), 1, 12), clamp(Math.round(num(o.reps, 10)), 1, 999), clamp(Math.round(num(o.rest, 0)), 0, 600), o.extra ? 1 : 0, o.timed ? 1 : 0]; }).filter(e => e[0]);
      if (same(cur, OLD_SEED[k]) || !cur.length) continue; // unchanged seed (or emptied): drop; anything edited is kept as a routine
      const id = 'm' + uid(); map[k] = id;
      routines.push({ id, name: LEGACY_KIND[k], ex: cur.map(([name, sets, reps, rest, , timed]) => {
        const lib = libFind(name), type = timed ? 'time' : lib ? lib.type : 'wr', one = type === 'time' ? { t: reps } : { r: reps };
        return { name, type, group: lib ? lib.group : '', sets: Array.from({ length: sets }, () => ({ w: null, r: null, t: null, d: null, ...one })) };
      }) });
    }
    const c = T.cardio;
    if (isObj(c) && (c.type !== 'Run' || num(c.min, 45) !== 45)) {
      const id = 'm' + uid(); map.cardio = id;
      routines.push({ id, name: 'Long cardio', ex: [{ name: OLD_CARDIO_NAME[c.type] || 'Cardio', type: 'dist', group: 'Cardio', sets: [{ w: null, r: null, t: clamp(Math.round(num(c.min, 45)), 1, 600) * 60, d: null }] }] });
    }
    const wk = Array.isArray(rp.week) && rp.week.length === 7 ? rp.week : null;
    if (wk && !OLD_WEEKS.some(o => same(o, wk))) prefs0.week = wk.map((k, i) => k === 'rest' ? 'rest' : map[k] ? 'r:' + map[k] : k === 'upper' || k === 'lower' || k === 'cardio' ? 'workout' : defPrefs().week[i]);
    else prefs0.week = defPrefs().week;
    const tw = num(rp.tWeights, 4), tc = num(rp.tCardio, 1);
    prefs0.goal = tw === 4 && tc === 1 ? 5 : clamp(Math.round(tw + tc), 1, 7);
    prefs0.warm.on = true;
  }
  const data0 = cleanData(rd, map);
  if (routines.length) data0.routines.push(...routines.map(cleanRoutine));
  return { data: data0, prefs: prefs0, migrated: legacyPrefs || (isObj(rd) && rd.v !== 2) };
}

let prefs, data, active;
{
  const m = migrate(lsGet(K.data), lsGet(K.prefs));
  data = m.data; prefs = m.prefs;
  if (m.migrated) { lsSet(K.data, data); lsSet(K.prefs, prefs); }
}
const savePrefs = () => { lsSet(K.prefs, prefs); schedPush(); };
const saveData = () => { lsSet(K.data, data); schedPush(); };
const saveActive = () => active ? lsSet(K.active, active) : localStorage.removeItem(K.active);

/* ---------- draft: the Log screen's working copy, kept in workout:active ---------- */
const cleanRow = x => { const o = isObj(x) ? x : {}; return { w: String(o.w ?? ''), r: String(o.r ?? ''), t: String(o.t ?? ''), d: String(o.d ?? ''), done: !!o.done }; };
function cleanActive(a) {
  if (!isObj(a) || !isDate(a.date) || !Array.isArray(a.ex)) return null;
  try {
    const legacy = 'kind' in a;
    const ex = a.ex.map(e => {
      const o = cleanExDef(e, true); if (!o || !isObj(e)) return null;
      const legacyTimed = legacy && e.timed;
      const rows = (Array.isArray(e.log) ? e.log : []).filter(isObj).slice(0, 12).map(x => legacyTimed ? cleanRow({ t: x.r, done: x.done }) : cleanRow(x));
      return { id: String(e.id || uid()), ...o, nOpen: !!e.nOpen, last: (Array.isArray(e.last) ? e.last : []).map(cleanSetT), log: rows.length ? rows : [cleanRow(null)] };
    }).filter(Boolean);
    if (legacy && a.kind === 'cardio' && isObj(a.cardio)) ex.push({ id: uid(), name: String(a.cardio.type || 'Run'), type: 'dist', group: 'Cardio', note: String(a.cardio.notes ?? ''), nOpen: false, last: [], log: [{ ...cleanRow({ d: a.cardio.dist, t: a.cardio.min }), done: true }] });
    const w = isObj(a.warm) ? a.warm : null;
    const timerVersion = w && 'state' in w; // the earlier timed warm-up: included unless skipped
    const warm = { on: w ? (timerVersion ? !w.skipped : w.on === true) : false, type: w && WARM_TYPES.includes(w.type) ? w.type : 'Jump rope', min: String(w && !timerVersion && w.min != null ? w.min : 15), dist: String(w && w.dist != null ? w.dist : ''), phase: phaseOf(w && w.phase) };
    return { id: String(a.id || uid()), edit: typeof a.edit === 'string' ? a.edit : '', date: a.date, name: String(a.name || 'Workout').slice(0, 40), rid: typeof a.rid === 'string' ? a.rid : '', planId: typeof a.planId === 'string' ? a.planId : '', startedAt: num(a.startedAt, Date.now()), dur: String(a.dur ?? ''), ex, warm, sig: typeof a.sig === 'string' ? a.sig : '' };
  } catch { return null; }
}
active = cleanActive(lsGet(K.active));

/* ---------- plan ---------- */
const itemFromChoice = (c, id) => c === 'rest' ? null : c === 'workout' ? { id, kind: 'workout' } : { id, kind: 'routine', rid: c.slice(2) };
const choiceOf = it => it.kind === 'routine' ? 'r:' + it.rid : 'workout';
const defaultDays = () => prefs.week.map((c, i) => { const it = itemFromChoice(c, 'd' + i); return it ? [it] : []; });
const getPlan = mon => data.weeks[mon] ? data.weeks[mon].days : defaultDays();
function editPlan(mon, fn) {
  if (!data.weeks[mon]) data.weeks[mon] = { days: defaultDays() };
  fn(data.weeks[mon].days); saveData();
}
const routineById = id => data.routines.find(r => r.id === id);
const itemName = it => it.kind === 'routine' ? (routineById(it.rid) || {}).name || 'Workout' : it.name || 'Workout';
const sesFor = (mon, it) => data.sessions.find(s => s.planId === mon + ':' + it.id);
const choiceName = c => c === 'rest' ? 'Rest' : c === 'workout' ? 'Workout' : (routineById(c.slice(2)) || {}).name || 'Workout';
function replaceDay(days, d, mon, choice) {
  days[d] = days[d].filter(x => sesFor(mon, x));
  const it = itemFromChoice(choice, 'p' + uid()); if (it) days[d].push(it);
}
function setPlan(d, choice, scope, mon) {
  if (scope === 'every') {
    const cur = mondayOf(todayS());
    for (const m of new Set(data.sessions.map(s => mondayOf(s.date)))) if ((m < cur || m === mon) && !data.weeks[m]) data.weeks[m] = { days: defaultDays() };
    prefs.week[d] = choice; savePrefs();
    if (data.weeks[mon]) replaceDay(data.weeks[mon].days, d, mon, choice);
    saveData();
  } else editPlan(mon, days => replaceDay(days, d, mon, choice));
}
/* ---------- history helpers ---------- */
const sortedSessions = () => data.sessions.slice().sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
function lastFor(name, exceptId) {
  const n = name.toLowerCase();
  for (const s of sortedSessions()) { if (s.id === exceptId) continue; const e = s.ex.find(x => x.name.toLowerCase() === n && x.sets.length); if (e) return e.sets; }
  return [];
}
const distU = () => prefs.unit === 'kg' ? 'km' : 'mi';
function fmtSet(s, e) {
  const tm = s.t != null ? fmtN(isMin(e) ? s.t / 60 : s.t) + (isMin(e) ? 'm' : 's') : '';
  if (e.type === 'wr') return s.r != null ? (s.w != null ? `${fmtN(s.w)} × ${s.r}` : String(s.r)) : s.w != null ? fmtN(s.w) : '';
  if (e.type === 'reps') return s.r != null ? String(s.r) : '';
  if (e.type === 'time') return tm;
  return [s.d != null ? fmtN(s.d) + distU() : '', tm].filter(Boolean).join(' ');
}
function fmtSets(sets, e) {
  const ok = sets.filter(s => fmtSet(s, e));
  if (!ok.length) return '';
  if (e.type === 'wr' && ok.every(s => s.w === ok[0].w && s.w != null)) return fmtN(ok[0].w) + ' × ' + ok.map(s => s.r ?? 0).join(', ');
  return ok.map(s => fmtSet(s, e)).join(', ');
}
function bestFor(name) {
  const n = name.toLowerCase(); let b = null, bs = '';
  for (const s of data.sessions) for (const e of s.ex) if (e.name.toLowerCase() === n) for (const x of e.sets) {
    if (e.type === 'wr') { if (x.w != null && x.r != null && (!b || x.w > b.w || (x.w === b.w && x.r > b.r))) { b = x; bs = fmtSet(x, e); } }
    else if (e.type === 'reps') { if (x.r != null && (!b || x.r > b.r)) { b = x; bs = fmtSet(x, e); } }
    else if (e.type === 'time') { if (x.t != null && (!b || x.t > b.t)) { b = x; bs = fmtSet(x, e); } }
    else if (x.d != null && (!b || x.d > b.d)) { b = x; bs = fmtSet(x, e); }
  }
  return bs ? 'Best ' + bs : '';
}
const allEx = () => { const m = new Map(); for (const c of data.exercises) m.set(c.name.toLowerCase(), { ...c, equip: 'custom' }); for (const l of LIB) if (!m.has(l.name.toLowerCase())) m.set(l.name.toLowerCase(), l); return [...m.values()]; };
function exDefOf(name) { return allEx().find(x => x.name.toLowerCase() === name.toLowerCase()); }
/* ---------- muscle / cardio ----------
 exercise: manual override (History > Exercises) > group Cardio > library group > custom group Cardio > cardio-sounding name > muscle
 session:  muscle if any exercise is muscle, else cardio if it has any exercise or a warm-up (a jump-rope-only log is cardio)
 routine / plan item: the same rule on the routine's exercises; empty ones fall back to the name ("Long cardio", "Jump rope"). */
const KIND_L = { muscle: 'Muscle', cardio: 'Cardio' };
const CARDIO_RX = /jump ?rope|skipping|\brun|\bjog|treadmill|\bbik(e|ing)|cycling|\bspin\b|rowing|rower|\bswim|elliptical|stair ?(climb|master|mill)|cardio|hiit|sprint/i;
function exKind(e, noOverride) {
  const n = String(e.name || '').toLowerCase();
  if (!noOverride && data.kinds[n]) return data.kinds[n];
  if (e.group === 'Cardio') return 'cardio';
  const lib = libFind(n);
  if (lib) return lib.group === 'Cardio' ? 'cardio' : 'muscle';
  const c = data.exercises.find(x => x.name.toLowerCase() === n);
  if (c && c.group === 'Cardio') return 'cardio';
  return CARDIO_RX.test(n) ? 'cardio' : 'muscle';
}
function nameKind(name) {
  const s = String(name || '').trim(); if (!s) return '';
  const d = exDefOf(s); if (d) return exKind(d);
  return CARDIO_RX.test(s) ? 'cardio' : '';
}
const listKind = (ex, warm, name) => ex.some(e => exKind(e) === 'muscle') ? 'muscle' : ex.length || warm ? 'cardio' : nameKind(name);
const sesKind = s => listKind(s.ex, s.warm, s.name);
const routineKind = r => r ? listKind(r.ex, null, r.name) : '';
const itemKind = it => it.kind === 'routine' ? routineKind(routineById(it.rid)) : nameKind(it.name);
const kindTag = k => k ? `<span class="kt ${k}">${KIND_L[k]}</span>` : '';
function recentEx() {
  const out = [], seen = new Set();
  for (const s of sortedSessions()) for (const e of s.ex) { const k = e.name.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(exDefOf(e.name) || { name: e.name, type: e.type, group: e.group, equip: '' }); if (out.length >= 8) return out; }
  return out;
}

/* ---------- ui state ---------- */
let view = { n: 'week' }, weekOff = 0, histTab = 'sessions', histKind = '';
const ICON = {
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  l: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>', ck: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>', dn: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>', x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M5 4h14v12l-5 4H5zM14 20v-4h5M8.5 9h7M8.5 12.5h4"/></svg>',
};
const sm = (svg, n = 18) => svg.replace('<svg', `<svg width="${n}" height="${n}"`);
const unitL = () => prefs.unit;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 1800);
}
/* sheet (dialog) with click delegation via data-s */
let sheetH = null;
function sheet(html, handlers) {
  const d = $('#sheet'); d.innerHTML = html; sheetH = handlers || {};
  if (!d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
}
function closeSheet() { const d = $('#sheet'); if (d.open) d.close(); sheetH = null; pk = null; }
function ask(msg, ok, cb, danger = true) {
  sheet(`<p class="sheet-p">${esc(msg)}</p><div class="two"><button class="sec-b" data-s="no">Cancel</button><button class="pri" data-s="ok" ${danger ? 'style="background:var(--bad);color:#fff"' : ''}>${esc(ok)}</button></div>`,
    { ok: () => { closeSheet(); cb(); }, no: closeSheet });
}
$('#sheet').addEventListener('click', e => {
  if (e.target === e.currentTarget) return closeSheet();
  const b = e.target.closest('[data-s]'); if (!b || !sheetH || b.disabled) return;
  const f = sheetH[b.dataset.s]; if (f) f(b);
});
$('#sheet').addEventListener('close', () => { sheetH = null; pk = null; });
const nameSheet = (title, val, cta, cb) => sheet(`<h2>${esc(title)}</h2><input class="txt" id="nm" placeholder="Name" maxlength="40" value="${esc(val)}"><div class="two" style="margin-top:.75rem"><button class="sec-b" data-s="no">Cancel</button><button class="pri" data-s="ok">${esc(cta)}</button></div>`,
  { no: closeSheet, ok: () => { const v = ($('#nm').value || '').trim(); closeSheet(); cb(v); } });

/* ---------- render ---------- */
const MAIN = ['week', 'routines', 'hist'];
function go(v) { view = v; render(); window.scrollTo(0, 0); }
function render() {
  const bar = $('#bar'), app = $('#app'), tabs = $('#tabs');
  const main = MAIN.includes(view.n);
  tabs.hidden = !main;
  app.className = 'wrap' + (view.n === 'log' ? ' sess' : main ? '' : ' nobar');
  tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-current', String(b.dataset.tab === view.n)));
  const R = { week: viewWeek, routines: viewRoutines, hist: viewHist, settings: viewSettings, routine: viewRoutine, log: viewLog }[view.n] || viewWeek;
  const out = R();
  bar.innerHTML = `<div class="bar-in">${out.bar}</div>`;
  app.innerHTML = out.html;
}
const back = to => `<button class="round" data-a="go" data-to="${to}" aria-label="Back">${ICON.l}</button>`;
const topbar = t => `<h1 class="wm">${esc(t)}</h1><button class="round" data-a="go" data-to="settings" aria-label="Settings">${ICON.gear}</button>`;

/* ----- Week ----- */
const dayOfItem = (mon, id) => getPlan(mon).findIndex(day => day.some(x => x.id === id));
function viewWeek() {
  const t = todayS(), mon = addDays(mondayOf(t), weekOff * 7), sun = addDays(mon, 6);
  const plan = getPlan(mon), wk = data.sessions.filter(s => s.date >= mon && s.date <= sun);
  const n = new Set(wk.map(s => s.date)).size, g = prefs.goal;
  const kc = { muscle: new Set(), cardio: new Set() };
  for (const s of wk) { const k = sesKind(s); if (kc[k]) kc[k].add(s.date); }
  const title = weekOff === 0 ? 'This week' : weekOff === -1 ? 'Last week' : weekOff === 1 ? 'Next week' : `${fmtShort(mon)} – ${fmtShort(sun)}`;
  let h = `<div class="wk-top"><h2 class="h">${title}</h2><button class="arr" data-a="wk" data-d="-1" aria-label="Previous week">${ICON.l}</button><button class="arr" data-a="wk" data-d="1" aria-label="Next week">${ICON.r}</button></div>
    <div class="sub" style="margin:0 .125rem">${weekOff === 0 ? fmtShort(mon) + ' – ' + fmtShort(sun) : ''}</div>
    <div class="prog"><div class="pg"><b>Workouts <span>${n} / ${g}</span>${n ? `<em class="kc"><i class="muscle">${kc.muscle.size} muscle</i> · <i class="cardio">${kc.cardio.size} cardio</i></em>` : ''}</b><div class="trk"><i style="width:${clamp(n / g, 0, 1) * 100}%"></i></div></div></div>`;
  if (active) h += `<button class="resume" data-a="resume"><span>${esc(active.name)}<br><small>Log in progress</small></span>${sm(ICON.r, 20)}</button>`;
  else h += `<button class="pri sw-start" data-a="logblank">Log workout</button>`;
  h += '<div class="days">';
  const linked = new Set(plan.flat().map(i => mon + ':' + i.id));
  for (let i = 0; i < 7; i++) {
    const date = addDays(mon, i), isT = date === t, past = date < t;
    let rows = '';
    for (const it of plan[i]) {
      const ses = sesFor(mon, it);
      const st = ses ? 'done' : it.skip ? 'skip' : isT ? 'today' : 'up';
      const tag = it.skip && !ses ? '<span class="tag">Skipped</span>' : '';
      const can = !ses && !it.skip && date <= t && it.kind === 'routine' && routineById(it.rid);
      rows += `<div class="it ${st}"><button class="it-m" data-a="item" data-d="${i}" data-id="${it.id}"><span class="it-t"><span class="it-n">${esc(ses && ses.name !== 'Workout' ? ses.name : itemName(it))}</span>${kindTag(ses ? sesKind(ses) : itemKind(it))}</span>${tag}${ses ? `<span class="chk">${ICON.ck}</span>` : ''}</button>${can ? `<button class="mini" data-a="done" data-d="${i}" data-id="${it.id}">Done</button>` : ''}</div>`;
      if (st === 'today') rows += `<button class="big" data-a="item" data-d="${i}" data-id="${it.id}">Log</button>`;
    }
    for (const s of wk.filter(s => s.date === date && !linked.has(s.planId)))
      rows += `<div class="it done"><button class="it-m" data-a="view" data-id="${s.id}"><span class="it-t"><span class="it-n">${esc(s.name)}</span>${kindTag(sesKind(s))}</span><span class="tag">Extra</span><span class="chk">${ICON.ck}</span></button></div>`;
    if (!plan[i].length && !rows) rows = `<div class="it rest"><button class="it-m" data-a="item" data-d="${i}" data-id=""><span class="it-n">Rest</span></button></div>`;
    h += `<div class="day ${isT ? 'today' : ''} ${past ? 'past' : ''}"><div class="dd"><b>${DAYS[i]}</b><span>${parseD(date).getDate()}</span></div><div class="its">${rows}</div><button class="plus" data-a="more" data-d="${i}" aria-label="Plan ${DAYS[i]}">${ICON.dots}</button></div>`;
  }
  h += '</div>';
  if (data.weeks[mon]) h += `<button class="reset" data-a="reset">Reset week</button>`;
  return { bar: topbar('Workout'), html: h };
}
const wkMon = () => addDays(mondayOf(todayS()), weekOff * 7);
function planChips(cur) {
  const opts = [['rest', 'Rest'], ['workout', 'Workout'], ...data.routines.map(r => ['r:' + r.id, r.name])];
  return opts.map(([c, n]) => `<button class="chip" data-s="plan" data-c="${esc(c)}" aria-pressed="${c === cur}">${esc(n)}</button>`).join('');
}
function daySheet(d) {
  const mon = wkMon(), plan = getPlan(mon), it = plan[d].find(x => !sesFor(mon, x));
  let scope = 'week';
  let h = `<h2>${DAYS[d]}</h2><div class="lab">Plan</div><div class="seg sm" id="scope"><button data-s="scope" data-v="week" aria-pressed="true">This week only</button><button data-s="scope" data-v="every" aria-pressed="false">Every week</button></div>
    <div class="chips" style="margin-top:.6rem">${planChips(it ? choiceOf(it) : 'rest')}</div>
    <div class="lab">Also add</div><div class="chips">${[['workout', 'Workout'], ...data.routines.map(r => ['r:' + r.id, r.name])].map(([c, n]) => `<button class="chip" data-s="addi" data-c="${esc(c)}">${esc(n)}</button>`).join('')}</div>`;
  if (it) h += `<div class="lab">Move to</div><div class="chips">${DAYS.map((n, j) => `<button class="chip" data-s="move" data-j="${j}" ${j === d ? 'disabled' : ''}>${n}</button>`).join('')}</div><button class="sec-b" data-s="skip">${it.skip ? 'Unskip' : 'Skip this week'}</button>`;
  sheet(h, {
    scope: b => { scope = b.dataset.v; document.querySelectorAll('#scope button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    plan: b => { closeSheet(); setPlan(d, b.dataset.c, scope, mon); render(); },
    addi: b => { closeSheet(); editPlan(mon, days => days[d].push(itemFromChoice(b.dataset.c, 'a' + uid()))); render(); },
    move: b => { closeSheet(); editPlan(mon, days => { const i = days[d].findIndex(x => x.id === it.id); const [m] = days[d].splice(i, 1); days[+b.dataset.j].push(m); }); render(); },
    skip: () => { closeSheet(); editPlan(mon, days => { const m = days[d].find(x => x.id === it.id); if (m.skip) delete m.skip; else m.skip = true; }); render(); },
  });
}

/* ----- Toast with actions ----- */
function toastA(msg, acts) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>` + acts.map((a, i) => `<button data-t="${i}">${esc(a[0])}</button>`).join('');
  toastA.fns = acts.map(a => a[1]); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 7000);
}
$('#toast').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; $('#toast').hidden = true; const f = toastA.fns[+b.dataset.t]; if (f) f(); });

/* ----- Log (after the fact by default; tick sets as you go if you like) ----- */
const rowFromSet = (s, e) => ({ w: s.w != null ? fmtN(s.w) : '', r: s.r != null ? String(s.r) : '', t: s.t != null ? tToDisp(s.t, e) : '', d: s.d != null ? fmtN(s.d) : '', done: false });
const setFromRow = (x, e) => ({ w: nn(x.w), r: nn(x.r), t: dispToT(x.t, e), d: nn(x.d) });
const defSets = e => e.group === 'Cardio' || e.type === 'dist' ? 1 : 3;
const hasVal = s => s.w != null || s.r != null || s.t != null || s.d != null;
const rowHas = (x, e) => hasVal(setFromRow(x, e));
function buildEx(def, exceptId) {
  const last = lastFor(def.name, exceptId), n = def.sets && def.sets.length ? def.sets.length : defSets(def);
  const e = { id: uid(), name: def.name, type: def.type, group: def.group || '', note: '', nOpen: false, last };
  e.log = Array.from({ length: n }, (_, i) => {
    const h = last[i] || last[last.length - 1], tg = def.sets && def.sets[i], src = h && hasVal(h) ? h : tg || {};
    return { ...rowFromSet(src, e), done: hasVal(src) };
  });
  return e;
}
const sigOf = a => a.ex.map(e => e.name + ':' + e.log.length).join('|');
const newWarm = () => ({ on: prefs.warm.on, type: prefs.warm.type, min: String(prefs.warm.min), dist: '', phase: prefs.warm.phase });
function makeDraft(o) {
  const r = o.rid ? routineById(o.rid) : null;
  const a = { id: uid(), edit: '', date: o.date || todayS(), name: r ? r.name : o.name || 'Workout', rid: r ? r.id : '', planId: o.planId || '', startedAt: Date.now(), dur: '', ex: r ? r.ex.map(e => buildEx(e)) : [], warm: newWarm(), sig: '' };
  a.sig = sigOf(a); return a;
}
function draftFromSession(s) {
  return { id: s.id, edit: s.id, date: s.date, name: s.name, rid: s.rid, planId: s.planId, startedAt: s.start, dur: s.dur ? String(Math.round(s.dur / 60)) : '', sig: '',
    warm: s.warm ? { on: true, type: s.warm.type, min: String(s.warm.min), dist: s.warm.dist != null ? String(s.warm.dist) : '', phase: phaseOf(s.warm.phase) } : { on: false, type: prefs.warm.type, min: String(prefs.warm.min), dist: '', phase: prefs.warm.phase },
    ex: s.ex.map(e => ({ id: uid(), name: e.name, type: e.type, group: e.group, note: e.note || '', nOpen: false, last: lastFor(e.name, s.id), log: e.sets.map(x => ({ ...rowFromSet(x, e), done: true })) })) };
}
function openDraft(make) { const f = () => { active = make(); saveActive(); go({ n: 'log' }); }; if (active) ask('Replace the log in progress?', 'Replace', f); else f(); }
/* the unfinished plan item on a date (same routine first, then an open "Workout") */
function plannedFor(date, rid, exceptId) {
  const mon = mondayOf(date), items = getPlan(mon)[dowOf(date)].filter(x => !x.skip && !data.sessions.some(s => s.planId === mon + ':' + x.id && s.id !== exceptId));
  const it = (rid && items.find(x => x.kind === 'routine' && x.rid === rid)) || items.find(x => x.kind === 'routine' && routineById(x.rid)) || items.find(x => x.kind === 'workout');
  return it ? { mon, it } : null;
}
function logFor(date, it, mon) {
  openDraft(() => makeDraft(it ? { date, rid: it.kind === 'routine' ? it.rid : '', name: it.kind === 'workout' ? it.name : '', planId: mon + ':' + it.id } : { date }));
}
function logBlank() { const t = todayS(), p = plannedFor(t); logFor(t, p && p.it, p && p.mon); }
function openEdit(id) { const s = data.sessions.find(x => x.id === id); if (s) openDraft(() => draftFromSession(s)); }
function sessionFromDraft(a) {
  const ex = a.ex.map(e => ({ name: e.name, type: e.type, group: e.group, note: e.note, sets: e.log.filter(s => s.done && rowHas(s, e)).map(s => setFromRow(s, e)) })).filter(e => e.sets.length);
  const wm = nn(a.warm.min), warm = a.warm.on && wm > 0 ? { type: a.warm.type, min: wm, dist: nn(a.warm.dist), phase: phaseOf(a.warm.phase) } : null;
  return { id: a.id, date: a.date, name: a.name, rid: a.rid, planId: a.planId, start: a.startedAt, dur: Math.round((nn(a.dur) || 0) * 60), warm, ex };
}
function planLink(a) { // keep the link if the date still matches its plan item, else find today's/that day's open item
  if (a.planId) { const [m, id] = a.planId.split(':'), i = dayOfItem(m, id); if (i >= 0 && addDays(m, i) === a.date) return a.planId; }
  const p = plannedFor(a.date, a.rid, a.edit); return p ? p.mon + ':' + p.it.id : '';
}
function saveLog(force) {
  const a = active, ses = sessionFromDraft(a);
  if (!ses.ex.length && !ses.warm && !force) return ask('Nothing logged. Save anyway?', 'Save', () => saveLog(true), false);
  const r = !a.edit && a.rid && routineById(a.rid);
  if (r && sigOf(a) !== a.sig) {
    sheet(`<h2>Save</h2><p class="sheet-p">Routine changed</p><button class="pri" data-s="upd">Update routine</button><button class="sec-b" data-s="keep">Keep routine as is</button><button class="sec-b" data-s="no" style="box-shadow:none;color:var(--muted)">Back</button>`,
      { no: closeSheet, keep: () => commitLog(ses), upd: () => commitLog(ses, true) });
  } else commitLog(ses, true);
}
function commitLog(ses, refresh) {
  const a = active; closeSheet();
  ses.planId = planLink(a);
  const wm = nn(a.warm.min);
  prefs.warm = { on: !!a.warm.on, type: a.warm.type, min: wm > 0 ? Math.round(wm) : prefs.warm.min, phase: phaseOf(a.warm.phase) }; savePrefs();
  const r = !a.edit && a.rid && routineById(a.rid);
  if (r && refresh) r.ex = cleanRoutine({ name: r.name, ex: a.ex.map(routineExFromActive) }).ex;
  const c = cleanSession(ses);
  const i = data.sessions.findIndex(s => s.id === c.id);
  if (i >= 0) data.sessions[i] = c; else data.sessions.push(c);
  saveData(); active = null; saveActive();
  weekOff = Math.round((parseD(mondayOf(c.date)) - parseD(mondayOf(todayS()))) / 6048e5);
  toast('Saved'); go({ n: 'week' });
}
function routineExFromActive(e) { const o = { name: e.name, type: e.type, group: e.group, sets: e.log.map(s => setFromRow(s, e)) }; return o; } // all planned sets, values as targets
function doneItem(mon, it) {
  const i = dayOfItem(mon, it.id), date = addDays(mon, i), r = routineById(it.rid); if (!r) return;
  const a = makeDraft({ date, rid: r.id, planId: mon + ':' + it.id }), s = sessionFromDraft(a);
  if (!s.ex.length && !s.warm) { logFor(date, it, mon); return; }
  data.sessions.push(cleanSession(s)); saveData(); render();
  toastA('Logged ' + r.name, [['Undo', () => { data.sessions = data.sessions.filter(x => x.id !== a.id); saveData(); render(); }], ['Edit', () => openEdit(a.id)]]);
}
function viewLog() {
  const a = active;
  if (!a) return { bar: topbar('Workout'), html: '' };
  const bar = `<button class="round" data-a="lback" aria-label="Back">${ICON.l}</button><h1 class="wm">${a.edit ? 'Edit' : 'Log'}</h1>${kindTag(listKind(a.ex, a.warm.on && nn(a.warm.min) > 0, a.name))}`;
  let h = `<div class="card"><div class="fld"><input class="txt" type="date" data-in="ldate" value="${a.date}" aria-label="Date"><input class="txt" inputmode="numeric" data-in="ldur" placeholder="Minutes" value="${esc(a.dur)}" aria-label="Minutes"></div>
    <input class="txt" data-in="lname" value="${esc(a.name)}" maxlength="40" aria-label="Name" style="margin-top:.5rem"></div>`;
  if (!a.edit && data.routines.length) h += `<div class="chips rts"><button class="chip" data-a="lrid" data-id="" aria-pressed="${!a.rid}">Blank</button>${data.routines.map(r => `<button class="chip" data-a="lrid" data-id="${r.id}" aria-pressed="${a.rid === r.id}">${esc(r.name)}</button>`).join('')}</div>`;
  h += warmCard(a.warm);
  a.ex.forEach((e, i) => { h += exCard(e, i); });
  h += `<button class="dashed" data-a="addex">${sm(ICON.plus)}&nbsp;Exercise</button>`;
  h += `<div class="s-foot">${a.ex.length && (a.edit || !a.rid) ? `<button class="sec-b" data-a="lroutine">Save as routine</button>` : ''}<button class="sec-b warn" data-a="ldiscard">${a.edit ? 'Delete' : 'Discard'}</button></div>`;
  h += `<div class="log-foot"><button class="pri" data-a="lsave">Save</button></div>`;
  return { bar, html: h };
}
function warmCard(w) {
  if (!w.on) return `<div class="card warm-s"><span class="lab">Warm-up / cool-down</span><span class="sub"></span><button class="mini" data-a="wadd">Add</button></div>`;
  return `<div class="card"><div class="warm-s" style="padding:0 0 .6rem"><span class="lab">${PHASES[phaseOf(w.phase)]}</span><span class="sub"></span><button class="mini" data-a="wrm">Remove</button></div>
    <div class="seg sm" style="margin-bottom:.6rem">${Object.entries(PHASES).map(([k, v]) => `<button data-a="wphase" data-v="${k}" aria-pressed="${phaseOf(w.phase) === k}">${v}</button>`).join('')}</div>
    <div class="chips">${WARM_TYPES.map(t => `<button class="chip" data-a="wtype" data-t="${t}" aria-pressed="${w.type === t}">${t}</button>`).join('')}</div>
    <div class="tgt"><span class="sub">Minutes</span><span class="step lg"><button data-a="wstep" data-d="-5" aria-label="Less">−</button><input class="stin" inputmode="numeric" data-in="wmin" value="${esc(w.min)}" aria-label="Minutes"><button data-a="wstep" data-d="5" aria-label="More">+</button></span></div>
    <div class="tgt"><span class="sub">Distance</span><input class="txt dist" inputmode="decimal" data-in="wdist" placeholder="${distU()}" value="${esc(w.dist)}" aria-label="Distance"></div></div>`;
}
const fieldsOf = e => e.type === 'wr' ? ['w', 'r'] : e.type === 'reps' ? ['r'] : e.type === 'time' ? ['t'] : ['d', 't'];
const fieldLab = (f, e) => f === 'w' ? prefs.unit : f === 'r' ? 'reps' : f === 't' ? tUnit(e) : distU();
const fieldMode = f => f === 'r' ? 'numeric' : 'decimal';
const stepFor = f => f === 'w' ? (prefs.unit === 'kg' ? 2.5 : 5) : f === 'd' ? 0.5 : f === 't' ? 5 : 1;
function exCard(e, i) {
  const fs = fieldsOf(e), cls = fs.length === 1 ? 'c4' : '';
  const head = `<div class="set sh ${cls}"><span>Set</span><span>Previous</span>${fs.map(f => `<span class="c">${fieldLab(f, e)}</span>`).join('')}<span></span></div>`;
  const rows = e.log.map((s, j) => {
    const p = e.last[j] || e.last[e.last.length - 1], ps = p ? fmtSet(p, e) : '';
    return `<div class="set ${cls} ${s.done ? 'd' : ''}"><span class="n">${j + 1}</span><button class="pv" data-a="prev" data-e="${i}" data-s="${j}" ${ps ? '' : 'disabled'}>${esc(ps || '–')}</button>`
      + fs.map(f => `<input inputmode="${fieldMode(f)}" data-in="log" data-e="${i}" data-s="${j}" data-k="${f}" value="${esc(s[f])}" aria-label="${fieldLab(f, e)}">`).join('')
      + `<button class="ck" data-a="ck" data-e="${i}" data-s="${j}" aria-label="Done">${ICON.ck}</button></div>`;
  }).join('');
  const steps = fs.map(f => `<div class="stp"><span class="l">${fieldLab(f, e)}</span><button data-a="estep" data-e="${i}" data-f="${f}" data-d="-1" aria-label="Less ${fieldLab(f, e)}">−</button><button data-a="estep" data-e="${i}" data-f="${f}" data-d="1" aria-label="More ${fieldLab(f, e)}">+</button></div>`).join('');
  return `<section class="card"><div class="ex-h"><h3>${esc(e.name)}</h3><button class="chip" data-a="same" data-e="${i}" ${e.last.length ? '' : 'disabled'}>Same as last time</button></div>
    ${head}${rows}<div class="stps">${steps}</div>${e.nOpen || e.note ? `<textarea class="txt note" data-in="note" data-e="${i}" placeholder="Note" maxlength="500">${esc(e.note)}</textarea>` : ''}
    <div class="ex-f"><button class="mini" data-a="addset" data-e="${i}">+ Set</button><button class="mini" data-a="rmset" data-e="${i}">− Set</button>
    <button class="ico" data-a="exup" data-e="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button><button class="ico" data-a="exdn" data-e="${i}" ${i === active.ex.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.dn}</button>
    <button class="ico" data-a="exnote" data-e="${i}" aria-label="Note">${ICON.note}</button><button class="ico" data-a="rmex" data-e="${i}" aria-label="Remove">${ICON.x}</button></div></section>`;
}
function routineFromRows(name, exs) { const r = cleanRoutine({ id: 'r' + uid(), name, ex: exs }); data.routines.push(r); saveData(); return r; }

/* ----- Exercise picker ----- */
let pk = null;
const pRow = (x, sel) => { const k = exKind(x); return `<button class="prow" data-s="pick" data-n="${esc(x.name)}" aria-pressed="${sel}"><span class="g"><b>${esc(x.name)}</b><small><span class="kt ${k}">${k === 'cardio' ? 'Cardio' : esc(x.group && x.group !== 'Cardio' ? x.group : 'Muscle')}</span>${x.equip && x.equip !== 'cardio' ? ' · ' + esc(x.equip) : ''}</small></span><span class="pc">${ICON.ck}</span></button>`; };
function drawPicker() {
  const q = pk.q.trim().toLowerCase(), all = allEx();
  let h = '';
  if (!q) {
    const rc = recentEx();
    if (rc.length) h += `<div class="lab">Recent</div>` + rc.map(x => pRow(x, pk.sel.has(x.name.toLowerCase()))).join('');
    h += `<div class="lab">All</div>`;
  }
  const list = (q ? all.filter(x => q.split(/\s+/).every(t => (x.name + ' ' + x.group + ' ' + (x.equip || '') + ' ' + exKind(x)).toLowerCase().includes(t))) : all).sort((a, b) => a.name.localeCompare(b.name));
  h += list.map(x => pRow(x, pk.sel.has(x.name.toLowerCase()))).join('');
  if (q && !list.some(x => x.name.toLowerCase() === q)) h += `<button class="prow" data-s="create" data-n="${esc(pk.q.trim())}"><span class="g"><b>Create “${esc(pk.q.trim())}”</b></span><span class="pc plus-c">${ICON.plus}</span></button>`;
  $('#pl').innerHTML = h;
  const b = $('#pa'); if (b) { b.disabled = !pk.sel.size; b.textContent = pk.sel.size ? `Add ${pk.sel.size}` : 'Add'; }
}
function showPicker() {
  sheet(`<h2>Exercise</h2><input class="txt" id="pq" data-in="pq" placeholder="Search" autocomplete="off" value="${esc(pk.q)}"><div class="plist" id="pl"></div>
    <div class="two" style="margin-top:.75rem"><button class="sec-b" data-s="create">Create exercise</button><button class="pri" id="pa" data-s="add" disabled>Add</button></div>`, {
    pick: b => { const n = b.dataset.n.toLowerCase(), x = exDefOf(b.dataset.n); if (pk.sel.has(n)) pk.sel.delete(n); else pk.sel.set(n, x); drawPicker(); },
    add: () => { const l = [...pk.sel.values()], cb = pk.cb; closeSheet(); cb(l); },
    create: b => { pk.form = null; createForm(b.dataset.n || ''); },
  });
  drawPicker();
}
const MUSCLE_GROUPS = GROUPS.filter(g => g !== 'Cardio');
function createForm(name, f) {
  f = pk.form = f || { kind: CARDIO_RX.test(name) ? 'cardio' : 'muscle', group: 'Arms', type: CARDIO_RX.test(name) ? 'time' : 'wr' };
  sheet(`<h2>New exercise</h2><input class="txt" id="cn" placeholder="Name" maxlength="60" value="${esc(name)}">
    <div class="lab">Kind</div><div class="seg sm" id="ck">${Object.entries(KIND_L).map(([k, v]) => `<button data-s="ckind" data-v="${k}" aria-pressed="${k === f.kind}">${v}</button>`).join('')}</div>
    ${f.kind === 'muscle' ? `<div class="lab">Group</div><div class="chips" id="cg">${MUSCLE_GROUPS.map(g => `<button class="chip" data-s="cgrp" data-v="${g}" aria-pressed="${g === f.group}">${g}</button>`).join('')}</div>` : ''}
    <div class="lab">Type</div><div class="chips" id="ct">${Object.entries(TYPES).map(([k, v]) => `<button class="chip" data-s="ctyp" data-v="${k}" aria-pressed="${k === f.type}">${v}</button>`).join('')}</div>
    <div class="two" style="margin-top:1rem"><button class="sec-b" data-s="cback">Cancel</button><button class="pri" data-s="csave">Save</button></div>`, {
    ckind: b => {
      const k = b.dataset.v; if (k === f.kind) return;
      const type = k === 'cardio' ? (f.type === 'wr' || f.type === 'reps' ? 'time' : f.type) : (f.type === 'time' || f.type === 'dist' ? 'wr' : f.type);
      createForm($('#cn').value || '', { ...f, kind: k, type });
    },
    cgrp: b => { pk.form.group = b.dataset.v; document.querySelectorAll('#cg button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    ctyp: b => { pk.form.type = b.dataset.v; document.querySelectorAll('#ct button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    cback: () => { showPicker(); },
    csave: () => {
      const n = ($('#cn').value || '').trim().slice(0, 60); if (!n) { $('#cn').focus(); return; }
      let x = exDefOf(n);
      if (!x) {
        const fm = pk.form, group = fm.kind === 'cardio' ? 'Cardio' : fm.group;
        x = { name: n, group, type: fm.type, equip: 'custom' }; data.exercises.push({ name: n, group, type: fm.type });
        if (exKind(x, true) !== fm.kind) data.kinds[n.toLowerCase()] = fm.kind; // e.g. a muscle move whose name sounds like cardio
        else delete data.kinds[n.toLowerCase()];
        saveData();
      }
      pk.sel.set(x.name.toLowerCase(), x); pk.q = ''; showPicker();
    },
  });
}
function pickExercises(cb) { pk = { q: '', sel: new Map(), cb }; showPicker(); }

/* ----- History ----- */
function viewHist() {
  let h = `<div class="seg" style="margin:.25rem 0 .6rem"><button data-a="htab" data-t="sessions" aria-pressed="${histTab === 'sessions'}">Sessions</button><button data-a="htab" data-t="ex" aria-pressed="${histTab === 'ex'}">Exercises</button></div>`;
  if (data.sessions.length) h += `<div class="chips hk">${[['', 'All'], ...Object.entries(KIND_L)].map(([k, v]) => `<button class="chip" data-a="hkind" data-k="${k}" aria-pressed="${histKind === k}">${v}</button>`).join('')}</div>`;
  const none = what => `<p class="empty">No ${histKind ? histKind + ' ' : ''}${what}${histKind ? '' : ' yet'}</p>`;
  if (histTab === 'sessions') {
    const ss = sortedSessions().map(s => [s, sesKind(s)]).filter(([, k]) => !histKind || k === histKind);
    h += ss.length ? '<ul class="list">' + ss.map(([s, k]) => {
      const sets = s.ex.reduce((n, e) => n + e.sets.length, 0);
      return `<li><button class="row go" data-a="view" data-id="${s.id}"><span class="g"><b>${esc(s.name)}</b><small>${k ? kindTag(k) + ' · ' : ''}${fmtLong(s.date)}</small></span><span class="r">${s.dur < 60 ? s.dur + 's' : Math.round(s.dur / 60) + ' min'}${sets ? ' · ' + sets + (sets === 1 ? ' set' : ' sets') : ''}</span></button></li>`;
    }).join('') + '</ul>' : none('sessions');
  } else {
    const names = new Map();
    for (const s of sortedSessions()) for (const e of s.ex) if (!names.has(e.name.toLowerCase())) names.set(e.name.toLowerCase(), e);
    const list = [...names.values()].map(e => [e, exKind(e)]).filter(([, k]) => !histKind || k === histKind).sort((a, b) => a[0].name.localeCompare(b[0].name));
    h += list.length ? '<ul class="list">' + list.map(([e, k]) => {
      const l = fmtSets(lastFor(e.name), e);
      return `<li><button class="row go" data-a="exhist" data-n="${esc(e.name)}"><span class="g"><b>${esc(e.name)}</b><small>${kindTag(k)} · Last ${esc(l || '–')}</small></span><span class="r">${esc(bestFor(e.name))}</span></button></li>`;
    }).join('') + '</ul>' : none('exercises');
  }
  return { bar: topbar('History'), html: h };
}
function exHistSheet(name) {
  const rows = []; let ex = null;
  for (const s of sortedSessions()) { const e = s.ex.find(x => x.name === name); if (e) { ex = ex || e; rows.push(`<li class="row"><span class="g"><b>${fmtShort(s.date)}</b></span><span class="r">${esc(fmtSets(e.sets, e))}</span></li>`); } if (rows.length >= 10) break; }
  const k = exKind(ex || { name });
  sheet(`<h2>${esc(name)}</h2><div class="seg sm ek">${Object.entries(KIND_L).map(([v, l]) => `<button data-s="kind" data-v="${v}" aria-pressed="${k === v}">${l}</button>`).join('')}</div><ul class="list" style="margin:0">${rows.join('')}</ul>`, {
    kind: b => { // a manual override, kept only when it differs from what the app would work out on its own
      const n = name.toLowerCase(), v = b.dataset.v;
      if (exKind(ex || { name }, true) === v) delete data.kinds[n]; else data.kinds[n] = v;
      saveData(); exHistSheet(name); render();
    },
  });
}
/* ----- Routines ----- */
const rSummary = r => { const n = r.ex.length, st = r.ex.reduce((a, e) => a + e.sets.length, 0); return n ? `${n} ${n === 1 ? 'exercise' : 'exercises'} · ${st} ${st === 1 ? 'set' : 'sets'}` : 'Empty'; };
function viewRoutines() {
  let h = `<button class="pri" data-a="rnew" style="margin:.25rem 0 1rem">New routine</button>`;
  h += data.routines.length ? '<ul class="list">' + data.routines.map(r => `<li class="rrow"><button class="row go" data-a="redit" data-id="${r.id}"><span class="g"><b>${esc(r.name)}</b><small>${r.ex.length ? kindTag(routineKind(r)) + ' · ' : ''}${esc(rSummary(r))}</small></span></button><button class="mini" data-a="rstart" data-id="${r.id}">Log</button></li>`).join('') + '</ul>' : '<p class="empty">No routines yet</p>';
  return { bar: topbar('Routines'), html: h };
}
function viewRoutine() {
  const r = routineById(view.id);
  if (!r) return { bar: back('routines'), html: '' };
  const st = (lab, a, i, v, d, suf = '') => `<div><span class="l">${lab}</span><span class="step"><button data-a="${a}" data-i="${i}" data-d="-${d}" aria-label="Less">−</button><b>${v}${suf}</b><button data-a="${a}" data-i="${i}" data-d="${d}" aria-label="More">+</button></span></div>`;
  let h = `<input class="txt rname" data-in="rname" value="${esc(r.name)}" maxlength="40" aria-label="Name">`;
  h += r.ex.map((e, i) => `<section class="card tpl-ex"><div class="ex-h"><h3>${esc(e.name)}</h3><span class="ico-row"><button class="ico" data-a="rmv" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Up">${ICON.up}</button><button class="ico" data-a="rmv" data-i="${i}" data-d="1" ${i === r.ex.length - 1 ? 'disabled' : ''} aria-label="Down">${ICON.dn}</button><button class="ico" data-a="rrm" data-i="${i}" aria-label="Remove">${ICON.x}</button></span></div>
    <div class="tpl-r">${st('Sets', 'rsets', i, e.sets.length, 1)}${e.type === 'wr' || e.type === 'reps' ? st('Reps', 'rreps', i, e.sets[0].r ?? '–', 1) : ''}</div></section>`).join('');
  h += `<button class="dashed" data-a="raddex">${sm(ICON.plus)}&nbsp;Exercise</button>
    <button class="pri" data-a="rstart" data-id="${r.id}">Log</button><button class="sec-b" data-a="rdup">Duplicate</button><button class="sec-b warn" data-a="rdel">Delete</button>`;
  return { bar: `${back('routines')}<h1 class="wm">${esc(r.name)}</h1>`, html: h };
}

/* ----- Settings ----- */
function viewSettings() {
  const step = (lab, f, v, d, suf = '') => `<li class="sr"><span>${lab}</span><span class="step"><button data-a="pstep" data-f="${f}" data-d="-${d}" aria-label="Less">−</button><b>${v}${suf}</b><button data-a="pstep" data-f="${f}" data-d="${d}" aria-label="More">+</button></span></li>`;
  const seg = (lab, a, opts, cur) => `<li class="sr"><span>${lab}</span><div class="seg sm">${opts.map(([v, n]) => `<button data-a="${a}" data-v="${v}" aria-pressed="${String(cur) === String(v)}">${n}</button>`).join('')}</div></li>`;
  const h = `<div class="lab">Goal</div><ul class="list">${step('Workouts per week', 'goal', prefs.goal, 1)}</ul>
  <div class="lab">Workout</div><ul class="list">${seg('Warm-up / cool-down', 'pwarmon', [[1, 'On'], [0, 'Off']], prefs.warm.on ? 1 : 0)}${seg('Unit', 'punit', [['lb', 'lb'], ['kg', 'kg']], prefs.unit)}</ul>
  <div class="lab">Sync</div><ul class="list">${syncRow()}</ul>
  <div class="lab">Data</div><ul class="list"><li><button class="row" data-a="export"><span class="g"><b>Export backup</b></span></button></li><li><button class="row" data-a="import"><span class="g"><b>Import backup</b></span></button></li><li><button class="row" data-a="paste"><span class="g"><b>Add workouts from text</b><small>Paste a workout Claude wrote for you</small></span></button></li><li><button class="row warn" data-a="erase"><span class="g"><b>Erase all</b></span></button></li></ul>
  <input type="file" id="file" accept="application/json,.json" hidden>`;
  return { bar: `${back('week')}<h1 class="wm">Settings</h1>`, html: h };
}

/* ---------- add sessions (paste or file): { app:'workout', add:{ sessions:[Session] } }; never replaces anything ---------- */
function addList(j) {
  if (!isObj(j)) return null;
  const a = isObj(j.add) ? j.add : j;
  return Array.isArray(a.sessions) ? a.sessions : isDate(a.date) ? [a] : null;
}
function addSessions(list, quiet) {
  const out = [];
  for (const raw of list) {
    const c = cleanSession(raw); if (!c) continue;
    if (data.sessions.some(s => s.id === c.id)) continue; // already added
    if (!c.start) c.start = parseD(c.date).getTime() + 12 * 36e5;
    if (!c.planId) { const p = plannedFor(c.date, c.rid); if (p) c.planId = p.mon + ':' + p.it.id; }
    data.sessions.push(c); out.push(c);
  }
  if (out.length) {
    saveData(); toast(out.length === 1 ? 'Added ' + out[0].name : `Added ${out.length} workouts`);
    if (quiet) { if (view.n !== 'log') render(); }
    else { weekOff = Math.round((parseD(mondayOf(out[0].date)) - parseD(mondayOf(todayS()))) / 6048e5); go({ n: 'week' }); }
  }
  return out.length;
}
/* { app:'workout', update:{ sessions:[{ id, ...fields to change }] } } fills in or corrects saved sessions by id */
const updList = j => isObj(j) && isObj(j.update) && Array.isArray(j.update.sessions) ? j.update.sessions.filter(x => isObj(x) && x.id) : null;
function updateSessions(list, quiet) {
  let n = 0;
  for (const x of list) {
    const i = data.sessions.findIndex(s => s.id === String(x.id)); if (i < 0) continue;
    const c = cleanSession({ ...data.sessions[i], ...x, id: data.sessions[i].id }); if (!c) continue;
    data.sessions[i] = c; n++;
  }
  if (n) { saveData(); toast(n === 1 ? 'Updated a workout' : `Updated ${n} workouts`); if (!quiet || view.n !== 'log') render(); }
  return n;
}
function addFromText(txt) {
  let j = null;
  try { j = JSON.parse(txt); } catch { const m = txt.match(/\{[\s\S]*\}/); if (m) try { j = JSON.parse(m[0]); } catch {} }
  const l = addList(j), u = updList(j);
  return (l ? addSessions(l) : 0) + (u ? updateSessions(u) : 0);
}

/* ---------- GitHub sync (optional) ----------
 A private repo (default <owner>/workout-data) with a fine-grained token that can only read and write its contents.
   workout.json  backup of this device's data + prefs, written after changes (only when something changed)
   inbox/*.json  workouts dropped in from elsewhere (e.g. Claude logging one for you), same shape as "Add workouts
                 from text"; picked up on open / return to the app, added, then deleted from the inbox.
 Keys: workout:ghToken, workout:ghRepo, workout:ghSeen (inbox ids already taken), workout:ghLast (last pushed copy), workout:ghStat */
const GH = { token: 'workout:ghToken', repo: 'workout:ghRepo', seen: 'workout:ghSeen', last: 'workout:ghLast', stat: 'workout:ghStat' };
const lsRaw = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsPut = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} };
const ghOwner = () => (location.hostname.match(/^([^.]+)\.github\.io$/i) || [])[1] || '';
const ghDefRepo = () => ghOwner() ? ghOwner() + '/workout-data' : '';
const ghRepo = () => lsRaw(GH.repo) || ghDefRepo();
const ghTok = () => lsRaw(GH.token);
const ghPath = p => p.split('/').map(encodeURIComponent).join('/');
async function gh(path, opt = {}) {
  const r = await fetch('https://api.github.com/repos/' + ghRepo() + path, { ...opt, cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + ghTok(), ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (r.status === 404) return null;
  if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch {} const e = new Error('GitHub ' + r.status + (m ? ': ' + m : '')); e.status = r.status; e.gh = m; throw e; }
  return r.status === 204 ? {} : r.json();
}
const b64e = str => { const b = new TextEncoder().encode(str); let o = ''; for (let i = 0; i < b.length; i += 0x8000) o += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(o); };
const b64d = str => new TextDecoder().decode(Uint8Array.from(atob(String(str).replace(/\s/g, '')), c => c.charCodeAt(0)));
async function pullInbox() {
  const list = await gh('/contents/inbox'); if (!Array.isArray(list)) return 0;
  const seen = new Set(lsGet(GH.seen) || []), got = [], upd = [];
  for (const f of list) {
    if (f.type !== 'file' || !/\.json$/i.test(f.name)) continue;
    const j = await gh('/contents/' + ghPath(f.path)); let l = null, u = null;
    try { const o = JSON.parse(b64d(j.content)); l = addList(o); u = updList(o); } catch {}
    if (u && !seen.has('u:' + f.sha)) { seen.add('u:' + f.sha); upd.push(...u); }
    for (const x of l || []) { if (!isObj(x)) continue; const id = String(x.id || ''); if (id && seen.has(id)) continue; if (id) seen.add(id); got.push(x); }
    if (l || u) try { await gh('/contents/' + ghPath(f.path), { method: 'DELETE', body: JSON.stringify({ message: 'Workout: picked up ' + f.name, sha: f.sha }) }); } catch {}
  }
  lsSet(GH.seen, [...seen].slice(-500));
  return (got.length ? addSessions(got, true) : 0) + (upd.length ? updateSessions(upd, true) : 0);
}
let ghSha = null;
async function pushBackup() {
  const body = JSON.stringify({ app: 'workout', v: 2, data, prefs }, null, 1);
  if (body === lsRaw(GH.last)) return;
  const put = sha => gh('/contents/workout.json', { method: 'PUT', body: JSON.stringify({ message: 'Workout backup', content: b64e(body), ...(sha ? { sha } : {}) }) });
  if (ghSha == null) { const cur = await gh('/contents/workout.json'); ghSha = cur ? cur.sha : ''; }
  let r;
  try { r = await put(ghSha); }
  catch (e) { if (e.status !== 409 && e.status !== 422) throw e; const cur = await gh('/contents/workout.json'); ghSha = cur ? cur.sha : ''; r = await put(ghSha); }
  ghSha = r && r.content ? r.content.sha : null; lsPut(GH.last, body);
}
let ghBusy = false, ghAgain = false, ghTimer = 0, ghPulled = 0;
async function syncNow(pull = true) {
  if (!ghTok() || !ghRepo()) return;
  if (ghBusy) { ghAgain = true; return; }
  ghBusy = true;
  try { if (pull) { ghPulled = Date.now(); await pullInbox(); } await pushBackup(); lsSet(GH.stat, { at: Date.now(), err: '' }); }
  catch (e) { lsSet(GH.stat, { at: Date.now(), err: e.status === 401 ? 'Token not accepted' : e.status === 403 ? 'Token needs Contents: Read and write (GitHub 403)' : navigator.onLine === false ? 'Offline' : String(e.message || 'Failed') }); }
  ghBusy = false;
  if (view.n === 'settings') render();
  if (ghAgain) { ghAgain = false; syncNow(false); }
}
function schedPush() { if (!ghTok()) return; clearTimeout(ghTimer); ghTimer = setTimeout(() => syncNow(false), 3000); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - ghPulled > 30000) syncNow(); });
addEventListener('online', () => syncNow());
function syncRow() {
  if (!ghTok()) return `<li><button class="row" data-a="ghcon"><span class="g"><b>Sync with GitHub</b><small>Backup, and lets Claude log workouts for you</small></span></button></li>`;
  const st = lsGet(GH.stat) || {}, ago = st.at ? Math.round((Date.now() - st.at) / 60000) : null;
  const msg = st.err ? st.err : ago == null ? 'Not synced yet' : ago < 1 ? 'Synced just now' : ago < 60 ? `Synced ${ago} min ago` : `Synced ${fmtShort(iso(new Date(st.at)))}`;
  return `<li><button class="row" data-a="ghnow"><span class="g"><b>Sync now</b><small>${esc(ghRepo())} · ${esc(msg)}</small></span></button></li><li><button class="row warn" data-a="ghoff"><span class="g"><b>Turn off sync</b></span></button></li>`;
}
async function ghUserFetch(path, tok) { // /user endpoints, to tell a bad token apart from a repo the token can't see
  const r = await fetch('https://api.github.com' + path, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tok } });
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body: r.ok ? body : null, msg: body && body.message || '' };
}
function ghConnectSheet() {
  sheet(`<h2>Sync with GitHub</h2><p class="sheet-p" style="font-size:.875rem">A private repo plus a fine-grained token with Contents read and write on just that repo.</p>
    <input class="txt" id="ghr" placeholder="owner/repo" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" value="${esc(ghRepo())}">
    <input class="txt" id="ght" placeholder="Token (github_pat_…)" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" style="margin-top:.5rem">
    <p class="sheet-p gh-msg" id="ghm" role="status" hidden></p>
    <div class="two" style="margin-top:.75rem"><button class="sec-b" data-s="no">Cancel</button><button class="pri" data-s="ok">Connect</button></div>`, {
    no: closeSheet,
    ok: async b => {
      const msg = (t, bad) => { const m = $('#ghm'); if (!m) return; m.hidden = !t; m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
      let repo = ($('#ghr').value || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$|\/+$/g, '');
      const tok = ($('#ght').value || '').replace(/[^A-Za-z0-9_]/g, ''); // tokens are only letters, digits and _ (drops pasted spaces and invisible characters)
      if (!tok) return msg('Paste the token first.', true);
      if (/^github_pat_/.test(tok) && tok.length !== 93) return msg(`That token is ${tok.length} characters, but GitHub's are 93, so part of it didn't copy. Use the copy button next to the token on GitHub (regenerate it if it's no longer shown).`, true);
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return msg('Repo should look like owner/name.', true);
      b.disabled = true; msg('Checking…');
      const oldR = lsRaw(GH.repo), oldT = ghTok(), fail = t => { lsPut(GH.repo, oldR || null); lsPut(GH.token, oldT || null); b.disabled = false; msg(t, true); };
      try {
        lsPut(GH.repo, repo); lsPut(GH.token, tok);
        let ok = !!(await gh(''));
        if (!ok) {
          const u = await ghUserFetch('/user', tok);
          if (u.status === 401 || u.status === 403) return fail(`GitHub didn't accept that token (${u.status}${u.msg ? ': ' + u.msg : ''}). Copy it again (it starts with github_pat_) and paste it here.`);
          // the token works but can't see that repo: use the repo it can see, if that's clear
          const l = await ghUserFetch('/user/repos?per_page=100&sort=updated', tok), all = Array.isArray(l.body) ? l.body : [];
          const pick = all.filter(r => r.private && r.full_name.toLowerCase() !== (ghOwner() + '/workout').toLowerCase());
          const best = pick.length === 1 ? pick[0] : pick.find(r => /workout/i.test(r.name));
          if (best) { repo = best.full_name; $('#ghr').value = repo; lsPut(GH.repo, repo); ok = !!(await gh('')); }
          if (!ok) return fail(`The token works, but it can't see ${repo}. On GitHub, edit the token: Repository access › Only select repositories › add your private workout-data repo, and give it Contents: Read and write.`);
        }
      } catch (e) {
        if (e.status === 401) return fail(`GitHub says this token isn't valid (${e.gh || 'Bad credentials'}). Usually it was regenerated after you copied it, or one character is off. Make a new token and copy it with the copy button.`);
        return fail(e.status ? `GitHub said ${e.status}${e.gh ? ': ' + e.gh : ''} (checking ${repo}, token ${tok.length} characters).` : `Couldn't reach GitHub (${e.message || e}). Check your connection and try again.`);
      }
      ghSha = null; lsPut(GH.last, null); msg('Connected. Syncing…');
      await syncNow();
      const st = lsGet(GH.stat) || {};
      if (st.err) { b.disabled = false; return msg('Connected, but the first sync failed: ' + st.err + '. Fix it on GitHub, then tap Sync now in Settings.', true); }
      closeSheet(); toast('Connected'); render();
    },
  });
}

/* ---------- events ---------- */
const rtn = () => routineById(view.id);
const A = {
  go: b => go({ n: b.dataset.to }),
  wk: b => { weekOff += +b.dataset.d; render(); },
  reset: () => ask('Reset this week to the default?', 'Reset', () => { delete data.weeks[wkMon()]; saveData(); render(); }),
  resume: () => go({ n: 'log' }),
  view: b => openEdit(b.dataset.id),
  htab: b => { histTab = b.dataset.t; render(); },
  hkind: b => { histKind = b.dataset.k; render(); },
  exhist: b => exHistSheet(b.dataset.n),
  /* log */
  item: b => { const mon = wkMon(), d = +b.dataset.d, it = b.dataset.id ? getPlan(mon)[d].find(x => x.id === b.dataset.id) : null, ses = it && sesFor(mon, it); if (ses) openEdit(ses.id); else logFor(addDays(mon, d), it, mon); },
  done: b => { const mon = wkMon(), it = getPlan(mon)[+b.dataset.d].find(x => x.id === b.dataset.id); if (it) doneItem(mon, it); },
  more: b => daySheet(+b.dataset.d),
  logblank: () => logBlank(),
  lrid: b => { const a = active, r = b.dataset.id ? routineById(b.dataset.id) : null; a.rid = r ? r.id : ''; a.name = r ? r.name : 'Workout'; a.ex = r ? r.ex.map(e => buildEx(e)) : []; a.sig = sigOf(a); a.planId = ''; saveActive(); render(); },
  lback: () => { const ed = active.edit; if (ed || (!active.ex.length && !active.dur)) { active = null; saveActive(); } go({ n: ed ? 'hist' : 'week' }); },
  lsave: () => saveLog(false),
  ldiscard: () => ask(active.edit ? 'Delete this session?' : 'Discard this log?', active.edit ? 'Delete' : 'Discard', () => { if (active.edit) { data.sessions = data.sessions.filter(s => s.id !== active.edit); saveData(); } const ed = active.edit; active = null; saveActive(); go({ n: ed ? 'hist' : 'week' }); }),
  lroutine: () => nameSheet('Save as routine', active.rid ? '' : active.name === 'Workout' ? '' : active.name, 'Save', v => { const r = routineFromRows(v || `Workout ${fmtShort(active.date)}`, active.ex.map(routineExFromActive)); if (!active.edit) { active.rid = r.id; active.name = r.name; active.sig = sigOf(active); saveActive(); } toast('Routine saved'); render(); }),
  ck: b => { const s = active.ex[+b.dataset.e].log[+b.dataset.s]; s.done = !s.done; saveActive(); render(); },
  prev: b => { const e = active.ex[+b.dataset.e], j = +b.dataset.s, p = e.last[j] || e.last[e.last.length - 1]; if (!p) return; e.log[j] = { ...rowFromSet(p, e), done: true }; saveActive(); render(); },
  same: b => { const e = active.ex[+b.dataset.e]; if (!e.last.length) return; e.log = e.last.map(p => ({ ...rowFromSet(p, e), done: true })); saveActive(); render(); },
  estep: b => { const e = active.ex[+b.dataset.e], f = b.dataset.f, d = +b.dataset.d * stepFor(f); const any = e.log.some(r => nn(r[f]) != null); e.log.forEach(r => { const c = nn(r[f]); if (any && c == null) return; if (c == null && d < 0) return; r[f] = fmtN(Math.max(0, (c || 0) + d)); r.done = true; }); saveActive(); render(); },
  addset: b => { const e = active.ex[+b.dataset.e], l = e.log[e.log.length - 1]; if (e.log.length < 12) e.log.push({ ...l, done: rowHas(l, e) }); saveActive(); render(); },
  rmset: b => { const e = active.ex[+b.dataset.e]; if (e.log.length > 1) { e.log.pop(); saveActive(); render(); } },
  rmex: b => ask('Remove this exercise?', 'Remove', () => { active.ex.splice(+b.dataset.e, 1); saveActive(); render(); }),
  exup: b => { const l = active.ex, i = +b.dataset.e; if (i > 0) { [l[i - 1], l[i]] = [l[i], l[i - 1]]; saveActive(); render(); } },
  exdn: b => { const l = active.ex, i = +b.dataset.e; if (i < l.length - 1) { [l[i + 1], l[i]] = [l[i], l[i + 1]]; saveActive(); render(); } },
  exnote: b => { const e = active.ex[+b.dataset.e]; e.nOpen = !e.nOpen; saveActive(); render(); if (e.nOpen) setTimeout(() => { const t = document.querySelector(`textarea[data-e="${b.dataset.e}"]`); if (t) t.focus(); }, 0); },
  addex: () => pickExercises(l => { active.ex.push(...l.map(x => buildEx({ name: x.name, type: x.type, group: x.group }, active.edit))); saveActive(); render(); }),
  wadd: () => { active.warm.on = true; saveActive(); render(); },
  wrm: () => { active.warm.on = false; saveActive(); render(); },
  wtype: b => { active.warm.type = b.dataset.t; saveActive(); render(); },
  wphase: b => { active.warm.phase = phaseOf(b.dataset.v); saveActive(); render(); },
  wstep: b => { const w = active.warm; w.min = String(Math.max(0, (nn(w.min) || 0) + +b.dataset.d)); saveActive(); render(); },
  /* settings */
  pstep: b => { const f = b.dataset.f; prefs[f] = clamp(prefs[f] + +b.dataset.d, 1, 7); savePrefs(); render(); },
  pwarmon: b => { prefs.warm.on = b.dataset.v === '1'; savePrefs(); render(); },
  punit: b => { prefs.unit = b.dataset.v; savePrefs(); render(); },
  export: () => {
    const blob = new Blob([JSON.stringify({ app: 'workout', v: 2, exported: new Date().toISOString(), data, prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workout-backup-${todayS()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import: () => $('#file').click(),
  ghcon: () => ghConnectSheet(),
  ghnow: () => { toast('Syncing…'); syncNow(); },
  ghoff: () => ask('Turn off GitHub sync on this device? Nothing is deleted.', 'Turn off', () => { [GH.token, GH.last, GH.stat].forEach(k => lsPut(k, null)); ghSha = null; render(); }),
  paste: () => sheet(`<h2>Add workouts</h2><textarea class="txt" id="pt" placeholder="Paste here" style="height:9rem"></textarea><div class="two" style="margin-top:.75rem"><button class="sec-b" data-s="no">Cancel</button><button class="pri" data-s="ok">Add</button></div>`,
    { no: closeSheet, ok: () => { const v = ($('#pt').value || '').trim(); closeSheet(); if (!addFromText(v)) toast('Nothing to add'); } }),
  erase: () => ask('Erase all workout data?', 'Erase all', () => { data = cleanData(null); prefs = defPrefs(); active = null; ['data', 'prefs', 'active'].forEach(k => localStorage.removeItem(K[k])); weekOff = 0; toast('Erased'); go({ n: 'settings' }); }),
  /* routines */
  rnew: () => nameSheet('New routine', '', 'Create', v => { const r = routineFromRows(v || 'New routine', []); go({ n: 'routine', id: r.id }); }),
  redit: b => go({ n: 'routine', id: b.dataset.id }),
  rstart: b => openDraft(() => makeDraft({ rid: b.dataset.id })),
  rdup: () => { const r = rtn(); if (!r) return; const c = cleanRoutine({ ...JSON.parse(JSON.stringify(r)), id: 'r' + uid(), name: (r.name + ' copy').slice(0, 40) }); data.routines.push(c); saveData(); toast('Duplicated'); go({ n: 'routine', id: c.id }); },
  rdel: () => ask('Delete this routine?', 'Delete', () => { const id = view.id; data.routines = data.routines.filter(r => r.id !== id); prefs.week = prefs.week.map(c => c === 'r:' + id ? 'workout' : c); saveData(); savePrefs(); go({ n: 'routines' }); }),
  raddex: () => pickExercises(l => { rtn().ex.push(...l.map(x => cleanRoutine({ name: 'x', ex: [{ name: x.name, type: x.type, group: x.group, sets: Array.from({ length: defSets(x) }, () => ({})) }] }).ex[0])); saveData(); render(); }),
  rsets: b => { const e = rtn().ex[+b.dataset.i], d = +b.dataset.d; if (d > 0 && e.sets.length < 12) e.sets.push({ ...e.sets[e.sets.length - 1] }); else if (d < 0 && e.sets.length > 1) e.sets.pop(); saveData(); render(); },
  rreps: b => { const e = rtn().ex[+b.dataset.i], v = clamp((e.sets[0].r ?? 10) + +b.dataset.d, 1, 999); e.sets.forEach(s => { s.r = v; }); saveData(); render(); },
  rmv: b => { const l = rtn().ex, i = +b.dataset.i, j = i + +b.dataset.d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; saveData(); render(); },
  rrm: b => { rtn().ex.splice(+b.dataset.i, 1); saveData(); render(); },
};
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) { go({ n: t.dataset.tab }); return; }
  const b = e.target.closest('[data-a]');
  if (b && !b.disabled && A[b.dataset.a]) A[b.dataset.a](b);
});
document.addEventListener('input', e => {
  const t = e.target, k = t.dataset && t.dataset.in; if (!k) return;
  const v = t.value;
  if (k === 'log') { const r = active.ex[+t.dataset.e].log[+t.dataset.s]; r[t.dataset.k] = v; if (v !== '') { r.done = true; t.closest('.set').classList.add('d'); } saveActive(); }
  else if (k === 'ldate') { if (isDate(v)) { active.date = v; saveActive(); } }
  else if (k === 'ldur') { active.dur = v; saveActive(); }
  else if (k === 'lname') { active.name = v.slice(0, 40); saveActive(); }
  else if (k === 'wmin') { active.warm.min = v; saveActive(); }
  else if (k === 'wdist') { active.warm.dist = v; saveActive(); }
  else if (k === 'note') { active.ex[+t.dataset.e].note = v; saveActive(); }
  else if (k === 'pq') { if (pk) { pk.q = v; drawPicker(); } }
  else if (k === 'rname') { const r = rtn(); if (r) { r.name = v.slice(0, 40) || 'Routine'; saveData(); } }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'file' || !e.target.files[0]) return;
  const f = e.target.files[0]; e.target.value = '';
  f.text().then(txt => {
    const j = JSON.parse(txt);
    if (isObj(j) && !isObj(j.data) && addList(j)) { if (!addSessions(addList(j))) toast('Already added'); return; }
    if (!isObj(j) || !isObj(j.data)) throw 0;
    const m = migrate(j.data, j.prefs);
    ask(`Replace everything with this backup (${m.data.sessions.length} sessions)?`, 'Import', () => { data = m.data; prefs = m.prefs; saveData(); savePrefs(); toast('Imported'); render(); }, false);
  }).catch(() => toast('Not a valid backup'));
});

/* ---------- boot ---------- */
if (active) view = { n: 'log' };
render();
syncNow();
window.__w = { get data() { return data; }, get prefs() { return prefs; }, get active() { return active; } }; // debugging aid
