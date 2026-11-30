'use strict';
/* Workout: offline-first tracker. Plain JS, no dependencies.

DATA (localStorage; every read is validated by clean*(); older shapes are migrated by migrate())
 workout:v1     { v:2, sessions:[Session], routines:[Routine], exercises:[CustomEx], weeks:{ "<Monday ISO>": { days:[ [PlanItem]*7 ] } } }
 workout:prefs  { v:2, week:[7 x 'rest'|'workout'|'r:<routineId>'], goal, rest, unit, warm, warmType }
 workout:active the in-progress session (see beginSession), written on every change; resumed on open.

 Set       { w, r, t, d }  weight, reps, time in SECONDS, distance (null when unused). Fields used depend on the type.
 type      'wr' weight x reps | 'reps' | 'time' | 'dist' distance + time.   group: Chest|Back|Shoulders|Arms|Legs|Core|Cardio
           time is typed in minutes when group is Cardio, otherwise seconds.
 CustomEx  { name, group, type }
 Routine   { id, name, ex:[{ name, type, group, rest(0=default), sets:[Set targets] }] }
 PlanItem  { id, kind:'workout'|'routine', rid?, name?, skip? }   an empty day = Rest. Week overrides (moves, skips,
           adds, "this week only" plans) copy the default week into weeks[monday]; "Reset week" deletes it.
 Session   { id, date, name, rid, planId:'<monday>:<itemId>'|'', start:ms, dur:sec, warm:{type,sec,skipped}|null,
             ex:[{ name, type, group, rest, note, sets:[Set] }] }
 Weekly goal counts each calendar day with at least one finished session once. */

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
const CARDIO_WARM = ['Jump rope', 'Run'];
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
  const o = { name: e.name.trim().slice(0, 60), type, group: GROUPS.includes(e.group) ? e.group : '', rest: clamp(Math.round(num(e.rest, 0)), 0, 600) };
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
  if (isObj(s.cardio)) ex.push({ name: String(s.cardio.type || 'Run').slice(0, 60), type: 'dist', group: 'Cardio', rest: 0, note: String(s.cardio.notes ?? '').slice(0, 500), sets: [{ w: null, r: null, t: dur || null, d: nn(s.cardio.dist) }] });
  const w = isObj(s.warm) ? { type: s.warm.type === 'Run' ? 'Run' : 'Jump rope', sec: Math.max(0, Math.round(num(s.warm.sec, 0))), skipped: !!s.warm.skipped } : null;
  return { id: String(s.id || uid()), date: s.date, name: String(s.name || (LEGACY_KIND[s.kind]) || 'Workout').slice(0, 40), rid: typeof s.rid === 'string' ? s.rid : '', planId: typeof s.planId === 'string' ? s.planId : '', start: num(s.start, 0), dur, warm: w, ex };
}
function cleanData(d, map) {
  const out = { v: 2, sessions: [], routines: [], exercises: [], weeks: {} };
  if (!isObj(d)) return out;
  if (Array.isArray(d.sessions)) out.sessions = d.sessions.map(cleanSession).filter(Boolean);
  if (Array.isArray(d.routines)) out.routines = d.routines.map(cleanRoutine).filter(Boolean);
  if (Array.isArray(d.exercises)) out.exercises = d.exercises.map(cleanCustom).filter(Boolean);
  if (isObj(d.weeks)) for (const [k, w] of Object.entries(d.weeks)) {
    if (!isDate(k) || !isObj(w) || !Array.isArray(w.days) || w.days.length !== 7) continue;
    out.weeks[k] = { days: w.days.map(day => (Array.isArray(day) ? day : []).map(it => cleanItem(it, map)).filter(Boolean)) };
  }
  return out;
}
const defPrefs = () => ({ v: 2, week: ['workout', 'workout', 'workout', 'workout', 'workout', 'rest', 'rest'], goal: 5, rest: 90, unit: 'lb', warm: true, warmType: 'Jump rope' });
const validChoice = c => c === 'rest' || c === 'workout' || (typeof c === 'string' && /^r:.+/.test(c));
function cleanPrefs(p) {
  const d = defPrefs();
  if (!isObj(p)) return d;
  if (Array.isArray(p.week) && p.week.length === 7) d.week = p.week.map((c, i) => validChoice(c) ? c : d.week[i]);
  d.goal = clamp(Math.round(num(p.goal, 5)), 1, 7);
  d.rest = clamp(Math.round(num(p.rest, 90)), 15, 600);
  d.unit = p.unit === 'kg' ? 'kg' : 'lb';
  d.warm = p.warm !== false;
  d.warmType = p.warmType === 'Run' ? 'Run' : 'Jump rope';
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
        return { name, type, group: lib ? lib.group : '', rest, sets: Array.from({ length: sets }, () => ({ w: null, r: null, t: null, d: null, ...one })) };
      }) });
    }
    const c = T.cardio;
    if (isObj(c) && (c.type !== 'Run' || num(c.min, 45) !== 45)) {
      const id = 'm' + uid(); map.cardio = id;
      routines.push({ id, name: 'Long cardio', ex: [{ name: OLD_CARDIO_NAME[c.type] || 'Cardio', type: 'dist', group: 'Cardio', rest: 0, sets: [{ w: null, r: null, t: clamp(Math.round(num(c.min, 45)), 1, 600) * 60, d: null }] }] });
    }
    const wk = Array.isArray(rp.week) && rp.week.length === 7 ? rp.week : null;
    if (wk && !OLD_WEEKS.some(o => same(o, wk))) prefs0.week = wk.map((k, i) => k === 'rest' ? 'rest' : map[k] ? 'r:' + map[k] : k === 'upper' || k === 'lower' || k === 'cardio' ? 'workout' : defPrefs().week[i]);
    else prefs0.week = defPrefs().week;
    const tw = num(rp.tWeights, 4), tc = num(rp.tCardio, 1);
    prefs0.goal = tw === 4 && tc === 1 ? 5 : clamp(Math.round(tw + tc), 1, 7);
    prefs0.warm = true;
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
const savePrefs = () => lsSet(K.prefs, prefs);
const saveData = () => lsSet(K.data, data);
const saveActive = () => active ? lsSet(K.active, active) : localStorage.removeItem(K.active);

/* ---------- active session ---------- */
const newWarm = skipped => ({ type: prefs.warmType, total: 900000, remain: 900000, endAt: null, state: skipped ? 'done' : 'idle', skipped: !!skipped, open: true });
const cleanRow = x => { const o = isObj(x) ? x : {}; return { w: String(o.w ?? ''), r: String(o.r ?? ''), t: String(o.t ?? ''), d: String(o.d ?? ''), done: !!o.done }; };
function cleanActive(a) {
  if (!isObj(a) || !isDate(a.date) || !Array.isArray(a.ex)) return null;
  try {
    const legacy = 'kind' in a;
    const ex = a.ex.map(e => {
      const o = cleanExDef(e, true); if (!o || !isObj(e)) return null;
      const legacyTimed = legacy && e.timed;
      const rows = (Array.isArray(e.log) ? e.log : []).filter(isObj).slice(0, 12).map(x => legacyTimed ? cleanRow({ t: x.r, done: x.done }) : cleanRow(x));
      return { id: String(e.id || uid()), ...o, rest: o.rest || prefs.rest, nOpen: !!e.nOpen, last: (Array.isArray(e.last) ? e.last : []).map(cleanSetT), log: rows.length ? rows : [cleanRow(null)] };
    }).filter(Boolean);
    if (legacy && a.kind === 'cardio' && isObj(a.cardio)) ex.push({ id: uid(), name: String(a.cardio.type || 'Run'), type: 'dist', group: 'Cardio', rest: prefs.rest, note: String(a.cardio.notes ?? ''), nOpen: false, last: [], log: [cleanRow({ d: a.cardio.dist, t: a.cardio.min })] });
    const w = isObj(a.warm) ? a.warm : {};
    const warm = { type: w.type === 'Run' ? 'Run' : 'Jump rope', total: 900000, remain: clamp(num(w.remain, 900000), 0, 900000), endAt: w.endAt ? num(w.endAt, null) : null, state: ['idle', 'run', 'pause', 'done'].includes(w.state) ? w.state : 'idle', skipped: !!w.skipped, open: w.open !== false };
    const rest = isObj(a.rest) && num(a.rest.endAt, 0) > Date.now() ? { endAt: num(a.rest.endAt), total: num(a.rest.total, 90000) } : null;
    return { id: String(a.id || uid()), date: a.date, name: String(a.name || 'Workout').slice(0, 40), rid: typeof a.rid === 'string' ? a.rid : '', planId: typeof a.planId === 'string' ? a.planId : '', startedAt: num(a.startedAt, Date.now()), ex, warm, rest, sig: typeof a.sig === 'string' ? a.sig : '' };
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
/* link a started workout to today's unfinished plan item (same routine first, then an open "Workout") */
function autoLink(rid) {
  const t = todayS(), mon = mondayOf(t), items = getPlan(mon)[dowOf(t)].filter(x => !x.skip && !sesFor(mon, x));
  const it = (rid && items.find(x => x.kind === 'routine' && x.rid === rid)) || items.find(x => x.kind === 'workout');
  return it ? mon + ':' + it.id : '';
}

/* ---------- history helpers ---------- */
const sortedSessions = () => data.sessions.slice().sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
function lastFor(name) {
  const n = name.toLowerCase();
  for (const s of sortedSessions()) { const e = s.ex.find(x => x.name.toLowerCase() === n && x.sets.length); if (e) return e.sets; }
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
function recentEx() {
  const out = [], seen = new Set();
  for (const s of sortedSessions()) for (const e of s.ex) { const k = e.name.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(exDefOf(e.name) || { name: e.name, type: e.type, group: e.group, equip: '' }); if (out.length >= 8) return out; }
  return out;
}

/* ---------- ui state ---------- */
let view = { n: 'week' }, weekOff = 0, histTab = 'sessions', ticker = null;
const ICON = {
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  l: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>', ck: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>', dn: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>', x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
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

/* ---------- audio / wake lock ---------- */
let ac = null;
function audio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { } }
function beep() {
  audio();
  try { if (ac) [0, .22, .44].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ac.destination); const n = ac.currentTime + t; g.gain.setValueAtTime(.0001, n); g.gain.exponentialRampToValueAtTime(.35, n + .02); g.gain.exponentialRampToValueAtTime(.0001, n + .16); o.start(n); o.stop(n + .18); }); } catch { }
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { }
}
let wl = null;
async function wake() { try { if (navigator.wakeLock && !wl && document.visibilityState === 'visible') { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch { } }
function unwake() { try { wl && wl.release(); } catch { } wl = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (view.n === 'session') wake(); tick(); } });

/* ---------- render ---------- */
const MAIN = ['week', 'routines', 'hist'];
function go(v) { view = v; render(); window.scrollTo(0, 0); }
function render() {
  const bar = $('#bar'), app = $('#app'), tabs = $('#tabs');
  const main = MAIN.includes(view.n);
  tabs.hidden = !main;
  app.className = 'wrap' + (view.n === 'session' ? ' sess' : main ? '' : ' nobar');
  tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-current', String(b.dataset.tab === view.n)));
  if (view.n !== 'session') unwake();
  const R = { week: viewWeek, routines: viewRoutines, hist: viewHist, settings: viewSettings, routine: viewRoutine, session: viewSession, sdetail: viewDetail }[view.n] || viewWeek;
  const out = R();
  bar.innerHTML = `<div class="bar-in">${out.bar}</div>`;
  app.innerHTML = out.html;
  if (view.n === 'session') wake();
  tick();
}
const back = to => `<button class="round" data-a="go" data-to="${to}" aria-label="Back">${ICON.l}</button>`;
const topbar = t => `<h1 class="wm">${esc(t)}</h1><button class="round" data-a="go" data-to="settings" aria-label="Settings">${ICON.gear}</button>`;

/* ----- Week ----- */
function viewWeek() {
  const t = todayS(), mon = addDays(mondayOf(t), weekOff * 7), sun = addDays(mon, 6);
  const plan = getPlan(mon), wk = data.sessions.filter(s => s.date >= mon && s.date <= sun);
  const n = new Set(wk.map(s => s.date)).size, g = prefs.goal;
  const title = weekOff === 0 ? 'This week' : weekOff === -1 ? 'Last week' : weekOff === 1 ? 'Next week' : `${fmtShort(mon)} – ${fmtShort(sun)}`;
  let h = `<div class="wk-top"><h2 class="h">${title}</h2><button class="arr" data-a="wk" data-d="-1" aria-label="Previous week">${ICON.l}</button><button class="arr" data-a="wk" data-d="1" aria-label="Next week">${ICON.r}</button></div>
    <div class="sub" style="margin:0 .125rem">${weekOff === 0 ? fmtShort(mon) + ' – ' + fmtShort(sun) : ''}</div>
    <div class="prog"><div class="pg ${n >= g ? 'full' : ''}"><b>Workouts <span>${n} / ${g}</span></b><div class="trk"><i style="width:${clamp(n / g, 0, 1) * 100}%"></i></div></div></div>`;
  if (active) h += `<button class="resume" data-a="resume"><span>${esc(active.name)}<br><small>In progress</small></span>${sm(ICON.r, 20)}</button>`;
  else h += `<button class="pri sw-start" data-a="startblank">Start workout</button>`;
  h += '<div class="days">';
  const linked = new Set(plan.flat().map(i => mon + ':' + i.id));
  for (let i = 0; i < 7; i++) {
    const date = addDays(mon, i), isT = date === t, past = date < t;
    let rows = '';
    for (const it of plan[i]) {
      const ses = sesFor(mon, it);
      const st = ses ? 'done' : it.skip ? 'skip' : past ? 'missed' : isT ? 'today' : 'up';
      const tag = { done: '', skip: '<span class="tag">Skipped</span>', missed: '<span class="tag bad">Missed</span>', today: '', up: '' }[st];
      rows += `<div class="it ${st}"><button class="it-m" data-a="item" data-d="${i}" data-id="${it.id}"><span class="it-n">${esc(itemName(it))}</span>${tag}${ses ? `<span class="chk">${ICON.ck}</span>` : ''}</button></div>`
        + (st === 'missed' && weekOff === 0 ? `<button class="mini" data-a="dotoday" data-d="${i}" data-id="${it.id}">Do today</button>` : '');
      if (st === 'today') rows += `<button class="big" data-a="start" data-d="${i}" data-id="${it.id}">Start</button>`;
    }
    for (const s of wk.filter(s => s.date === date && !linked.has(s.planId)))
      rows += `<div class="it done"><button class="it-m" data-a="view" data-id="${s.id}"><span class="it-n">${esc(s.name)}</span><span class="tag">Extra</span><span class="chk">${ICON.ck}</span></button></div>`;
    if (!plan[i].length) rows = `<div class="it rest"><button class="it-m" data-a="item" data-d="${i}" data-id=""><span class="it-n">Rest</span></button></div>` + rows;
    h += `<div class="day ${isT ? 'today' : ''} ${past ? 'past' : ''}"><div class="dd"><b>${DAYS[i]}</b><span>${parseD(date).getDate()}</span></div><div class="its">${rows}</div><button class="plus" data-a="add" data-d="${i}" aria-label="Add workout">${ICON.plus}</button></div>`;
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
function daySheet(d, id) {
  const mon = wkMon(), plan = getPlan(mon), it = id ? plan[d].find(x => x.id === id) : null, ses = it && sesFor(mon, it);
  let scope = 'week';
  let h = `<h2>${DAYS[d]} · ${esc(it ? itemName(it) : 'Rest')}</h2>`;
  if (ses) h += `<button class="pri" data-s="view">View</button>`;
  else {
    if (it && !it.skip) h += `<button class="pri" data-s="start">Start</button>`;
    h += `<div class="lab">Plan</div><div class="seg sm" id="scope"><button data-s="scope" data-v="week" aria-pressed="true">This week only</button><button data-s="scope" data-v="every" aria-pressed="false">Every week</button></div>
      <div class="chips" style="margin-top:.6rem">${planChips(it ? choiceOf(it) : 'rest')}</div>`;
    if (it) h += `<div class="lab">Move to</div><div class="chips">${DAYS.map((n, j) => `<button class="chip" data-s="move" data-j="${j}" ${j === d ? 'disabled' : ''}>${n}</button>`).join('')}</div><button class="sec-b" data-s="skip">${it.skip ? 'Unskip' : 'Skip this week'}</button>`;
  }
  sheet(h, {
    start: () => { closeSheet(); startItem(mon, it); },
    view: () => { closeSheet(); go({ n: 'sdetail', id: ses.id, from: 'week' }); },
    scope: b => { scope = b.dataset.v; document.querySelectorAll('#scope button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    plan: b => { closeSheet(); setPlan(d, b.dataset.c, scope, mon); render(); },
    move: b => { closeSheet(); editPlan(mon, days => { const i = days[d].findIndex(x => x.id === id); const [m] = days[d].splice(i, 1); days[+b.dataset.j].push(m); }); render(); },
    skip: () => { closeSheet(); editPlan(mon, days => { const m = days[d].find(x => x.id === id); if (m.skip) delete m.skip; else m.skip = true; }); render(); },
  });
}
function addSheet(d) {
  const mon = wkMon();
  const opts = [['workout', 'Workout'], ...data.routines.map(r => ['r:' + r.id, r.name])];
  sheet(`<h2>Add · ${DAYS[d]}</h2><div class="chips">${opts.map(([c, n]) => `<button class="chip" data-s="k" data-c="${esc(c)}">${esc(n)}</button>`).join('')}</div>`, {
    k: b => { closeSheet(); editPlan(mon, days => days[d].push(itemFromChoice(b.dataset.c, 'a' + uid()))); render(); },
  });
}
function startItem(mon, it) {
  const go_ = () => beginSession({ rid: it.kind === 'routine' ? it.rid : '', name: it.kind === 'workout' ? it.name : '', planId: mon + ':' + it.id });
  if (active) ask('Replace the session in progress?', 'Replace', go_); else go_();
}
const startNew = o => { if (active) ask('Replace the session in progress?', 'Replace', () => beginSession(o)); else beginSession(o); };

/* ----- Session ----- */
const rowFromSet = (s, e) => ({ w: s.w != null ? fmtN(s.w) : '', r: s.r != null ? String(s.r) : '', t: s.t != null ? tToDisp(s.t, e) : '', d: s.d != null ? fmtN(s.d) : '', done: false });
const setFromRow = (x, e) => ({ w: nn(x.w), r: nn(x.r), t: dispToT(x.t, e), d: nn(x.d) });
const defSets = e => e.group === 'Cardio' || e.type === 'dist' ? 1 : 3;
const hasVal = s => s.w != null || s.r != null || s.t != null || s.d != null;
function buildEx(def) {
  const last = lastFor(def.name), n = def.sets && def.sets.length ? def.sets.length : defSets(def);
  const e = { id: uid(), name: def.name, type: def.type, group: def.group || '', rest: def.rest || prefs.rest, note: '', nOpen: false, last };
  e.log = Array.from({ length: n }, (_, i) => {
    const tg = def.sets && def.sets[i] ? def.sets[i] : {}, h = last[i] || last[last.length - 1] || {};
    return rowFromSet(hasVal(tg) ? tg : h, e);
  });
  return e;
}
const sigOf = a => a.ex.map(e => e.name + ':' + e.log.length).join('|');
function beginSession({ rid = '', name = '', planId } = {}) {
  const r = rid ? routineById(rid) : null;
  const a = { id: uid(), date: todayS(), name: r ? r.name : name || 'Workout', rid: r ? r.id : '', planId: planId ?? autoLink(r ? r.id : ''), startedAt: Date.now(), ex: r ? r.ex.map(buildEx) : [], warm: newWarm(!prefs.warm), rest: null, sig: '' };
  a.sig = sigOf(a);
  active = a; saveActive(); audio(); go({ n: 'session' });
}
const elapsed = () => Date.now() - active.startedAt;
function warmCard(w) {
  if (w.skipped) return `<div class="card warm-s"><span class="lab">Warm-up</span><span class="sub">Skipped</span><button class="mini" data-a="wadd">Add</button></div>`;
  const lab = w.state === 'idle' ? 'Start' : w.state === 'run' ? 'Pause' : 'Resume';
  return `<div class="card warm ${w.state === 'done' ? 'done' : ''}"><button class="warm-h" data-a="wopen" aria-expanded="${w.open}"><span class="lab">Warm-up</span><span class="sub" id="wsum">${w.state === 'done' ? 'Done' : ''}</span>${w.open ? ICON.up : ICON.dn}</button>
    ${w.open ? `<div class="seg sm">${CARDIO_WARM.map(t => `<button data-a="wtype" data-t="${t}" aria-pressed="${w.type === t}" ${w.state === 'idle' || w.state === 'pause' ? '' : 'disabled'}>${t}</button>`).join('')}</div>
      <div class="clock" id="wc">15:00</div>
      ${w.state === 'done' ? '' : `<div class="btns"><button class="pri" data-a="wgo">${lab}</button><button class="sec-b" data-a="wskip" style="margin-top:0">Skip</button></div>`}` : ''}</div>`;
}
function viewSession() {
  const a = active;
  if (!a) return { bar: topbar('Workout'), html: '' };
  const bar = `${back('week')}<h1 class="wm">${esc(a.name)}</h1><span class="el" id="el">0:00</span>`;
  let h = warmCard(a.warm);
  a.ex.forEach((e, i) => { h += exCard(e, i); });
  h += `<button class="dashed" data-a="addex">${sm(ICON.plus)}&nbsp;Exercise</button>`;
  h += `<div class="s-foot"><button class="pri" data-a="finish">Finish</button>${a.ex.length && !a.rid ? `<button class="sec-b" data-a="sroutine">Save as routine</button>` : ''}<button class="sec-b warn" data-a="discard">Discard</button></div>`;
  return { bar, html: h };
}
const fieldsOf = e => e.type === 'wr' ? ['w', 'r'] : e.type === 'reps' ? ['r'] : e.type === 'time' ? ['t'] : ['d', 't'];
const fieldLab = (f, e) => f === 'w' ? unitL() : f === 'r' ? 'reps' : f === 't' ? tUnit(e) : distU();
const fieldMode = f => f === 'r' ? 'numeric' : 'decimal';
function exCard(e, i) {
  const fs = fieldsOf(e), cls = fs.length === 1 ? 'c4' : '';
  const head = `<div class="set sh ${cls}"><span>Set</span><span>Previous</span>${fs.map(f => `<span class="c">${fieldLab(f, e)}</span>`).join('')}<span></span></div>`;
  const rows = e.log.map((s, j) => {
    const p = e.last[j] || e.last[e.last.length - 1], ps = p ? fmtSet(p, e) : '';
    return `<div class="set ${cls} ${s.done ? 'd' : ''}"><span class="n">${j + 1}</span><button class="pv" data-a="prev" data-e="${i}" data-s="${j}" ${ps ? '' : 'disabled'}>${esc(ps || '–')}</button>`
      + fs.map(f => `<input inputmode="${fieldMode(f)}" data-in="log" data-e="${i}" data-s="${j}" data-k="${f}" value="${esc(s[f])}" aria-label="${fieldLab(f, e)}">`).join('')
      + `<button class="ck" data-a="ck" data-e="${i}" data-s="${j}" aria-label="Done">${ICON.ck}</button></div>`;
  }).join('');
  return `<section class="card"><div class="ex-h"><h3>${esc(e.name)}</h3><button class="chip" data-a="exrest" data-e="${i}">${e.rest}s</button></div>
    ${head}${rows}${e.nOpen || e.note ? `<textarea class="txt note" data-in="note" data-e="${i}" placeholder="Note" maxlength="500">${esc(e.note)}</textarea>` : ''}
    <div class="ex-f"><button class="mini" data-a="addset" data-e="${i}">+ Set</button><button class="mini" data-a="rmset" data-e="${i}">− Set</button>
    <button class="ico" data-a="exup" data-e="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${ICON.up}</button><button class="ico" data-a="exdn" data-e="${i}" ${i === active.ex.length - 1 ? 'disabled' : ''} aria-label="Move down">${ICON.dn}</button>
    <button class="ico" data-a="exnote" data-e="${i}" aria-label="Note">${ICON.note}</button><button class="ico" data-a="rmex" data-e="${i}" aria-label="Remove">${ICON.x}</button></div></section>`;
}
function startRest(sec) { active.rest = { endAt: Date.now() + sec * 1000, total: sec * 1000 }; saveActive(); }
function tick() {
  clearTimeout(ticker);
  const pill = $('#pill');
  if (!active || view.n !== 'session') { pill.hidden = true; pill.dataset.on = ''; if (!active) return; }
  const now = Date.now(); let dirty = false;
  if (active.rest && now >= active.rest.endAt) { active.rest = null; dirty = true; beep(); }
  const w = active.warm;
  if (w.state === 'run' && now >= w.endAt) { w.state = 'done'; w.remain = 0; w.endAt = null; dirty = true; beep(); if (dirty) saveActive(); if (view.n === 'session') { render(); return; } }
  if (dirty) saveActive();
  if (view.n === 'session') {
    const el = $('#el'); if (el) el.textContent = hms(elapsed());
    const wc = $('#wc');
    if (wc) wc.textContent = mmss(w.state === 'run' ? w.endAt - now : w.state === 'done' ? 0 : w.remain);
    const ws = $('#wsum'); if (ws && w.state !== 'done') ws.textContent = w.state === 'idle' ? '' : mmss(w.state === 'run' ? w.endAt - now : w.remain);
    const r = active.rest;
    if (r) {
      if (pill.hidden || !pill.dataset.on) { pill.innerHTML = `<b id="pt"></b><button data-a="radd">+15s</button><button data-a="rskip">Skip</button>`; pill.dataset.on = '1'; pill.hidden = false; }
      $('#pt').textContent = mmss(r.endAt - now);
    } else { pill.hidden = true; pill.dataset.on = ''; }
  }
  if (view.n === 'session' || active.rest) ticker = setTimeout(tick, 250);
}
function sessionEx(e, onlyDone) {
  const rows = onlyDone ? e.log.filter(s => s.done) : e.log;
  return { name: e.name, type: e.type, group: e.group, rest: e.rest === prefs.rest ? 0 : e.rest, note: e.note, sets: rows.map(s => setFromRow(s, e)) };
}
function routineExFromActive(e) { const o = sessionEx(e, false); delete o.note; return o; } // all planned sets, with their values as targets
function finishSession(force) {
  const a = active;
  if (!a.ex.some(e => e.log.some(s => s.done)) && !force) return ask('No sets checked off. Save anyway?', 'Save', () => finishSession(true), false);
  const r = a.rid && routineById(a.rid), changed = r && sigOf(a) !== a.sig;
  let h = '<h2>Finish</h2>';
  if (changed) h += `<p class="sheet-p">Routine changed</p><button class="pri" data-s="upd">Update routine</button><button class="sec-b" data-s="keep">Keep routine as is</button>`;
  else if (!r && a.ex.length) h += `<input class="txt" id="rn" placeholder="Routine name (optional)" maxlength="40"><button class="pri" data-s="mk" style="margin-top:.6rem">Save as routine</button><button class="sec-b" data-s="save">Save workout only</button>`;
  else h += `<button class="pri" data-s="save">Save</button>`;
  h += `<button class="sec-b" data-s="no" style="box-shadow:none;color:var(--muted)">Back</button>`;
  sheet(h, {
    no: closeSheet,
    save: () => commitSession(),
    keep: () => commitSession(),
    upd: () => commitSession({ upd: true }),
    mk: () => { const nm = ($('#rn').value || '').trim() || `Workout ${fmtShort(a.date)}`; commitSession({ mk: nm }); },
  });
}
function commitSession(o = {}) {
  const a = active, now = Date.now(); closeSheet();
  const w = a.warm, left = w.state === 'run' ? Math.max(0, w.endAt - now) : w.remain;
  const ses = { id: a.id, date: a.date, name: a.name, rid: a.rid, planId: a.planId, start: a.startedAt, dur: Math.round((now - a.startedAt) / 1000),
    warm: { type: w.type, sec: w.skipped ? 0 : Math.round((w.total - left) / 1000), skipped: w.skipped }, ex: a.ex.map(e => sessionEx(e, true)).filter(e => e.sets.length) };
  if (o.mk) { const r = cleanRoutine({ id: 'r' + uid(), name: o.mk, ex: a.ex.map(routineExFromActive) }); data.routines.push(r); ses.rid = r.id; ses.name = a.name === 'Workout' ? r.name : a.name; }
  const r = a.rid && routineById(a.rid);
  if (r && (o.upd || sigOf(a) === a.sig)) r.ex = cleanRoutine({ name: r.name, ex: a.ex.map(routineExFromActive) }).ex; // unchanged: refresh targets; "Update routine": take the new structure
  data.sessions.push(cleanSession(ses)); saveData();
  prefs.warm = !w.skipped; savePrefs();
  active = null; saveActive(); unwake(); weekOff = 0; toast('Saved'); go({ n: 'week' });
}
function routineFromRows(name, exs) { const r = cleanRoutine({ id: 'r' + uid(), name, ex: exs }); data.routines.push(r); saveData(); return r; }

/* ----- Exercise picker ----- */
let pk = null;
const pRow = (x, sel) => `<button class="prow" data-s="pick" data-n="${esc(x.name)}" aria-pressed="${sel}"><span class="g"><b>${esc(x.name)}</b><small>${esc(x.group)}${x.equip ? ' · ' + esc(x.equip) : ''}</small></span><span class="pc">${ICON.ck}</span></button>`;
function drawPicker() {
  const q = pk.q.trim().toLowerCase(), all = allEx();
  let h = '';
  if (!q) {
    const rc = recentEx();
    if (rc.length) h += `<div class="lab">Recent</div>` + rc.map(x => pRow(x, pk.sel.has(x.name.toLowerCase()))).join('');
    h += `<div class="lab">All</div>`;
  }
  const list = (q ? all.filter(x => q.split(/\s+/).every(t => (x.name + ' ' + x.group + ' ' + (x.equip || '')).toLowerCase().includes(t))) : all).sort((a, b) => a.name.localeCompare(b.name));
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
    create: b => createForm(b.dataset.n || ''),
  });
  drawPicker();
}
function createForm(name, group = 'Arms', type = 'wr') {
  pk.form = { group, type };
  sheet(`<h2>New exercise</h2><input class="txt" id="cn" placeholder="Name" maxlength="60" value="${esc(name)}">
    <div class="lab">Group</div><div class="chips" id="cg">${GROUPS.map(g => `<button class="chip" data-s="cgrp" data-v="${g}" aria-pressed="${g === group}">${g}</button>`).join('')}</div>
    <div class="lab">Type</div><div class="chips" id="ct">${Object.entries(TYPES).map(([k, v]) => `<button class="chip" data-s="ctyp" data-v="${k}" aria-pressed="${k === type}">${v}</button>`).join('')}</div>
    <div class="two" style="margin-top:1rem"><button class="sec-b" data-s="cback">Cancel</button><button class="pri" data-s="csave">Save</button></div>`, {
    cgrp: b => { pk.form.group = b.dataset.v; document.querySelectorAll('#cg button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    ctyp: b => { pk.form.type = b.dataset.v; document.querySelectorAll('#ct button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); },
    cback: () => { showPicker(); },
    csave: () => {
      const n = ($('#cn').value || '').trim().slice(0, 60); if (!n) { $('#cn').focus(); return; }
      let x = exDefOf(n);
      if (!x) { x = { name: n, group: pk.form.group, type: pk.form.type, equip: 'custom' }; data.exercises.push({ name: n, group: x.group, type: x.type }); saveData(); }
      pk.sel.set(x.name.toLowerCase(), x); pk.q = ''; showPicker();
    },
  });
}
function pickExercises(cb) { pk = { q: '', sel: new Map(), cb }; showPicker(); }

/* ----- History ----- */
function viewHist() {
  let h = `<div class="seg" style="margin:.25rem 0 1rem"><button data-a="htab" data-t="sessions" aria-pressed="${histTab === 'sessions'}">Sessions</button><button data-a="htab" data-t="ex" aria-pressed="${histTab === 'ex'}">Exercises</button></div>`;
  if (histTab === 'sessions') {
    const ss = sortedSessions();
    h += ss.length ? '<ul class="list">' + ss.map(s => {
      const sets = s.ex.reduce((n, e) => n + e.sets.length, 0);
      return `<li><button class="row go" data-a="view" data-id="${s.id}"><span class="g"><b>${esc(s.name)}</b><small>${fmtLong(s.date)}</small></span><span class="r">${s.dur < 60 ? s.dur + 's' : Math.round(s.dur / 60) + ' min'}${sets ? ' · ' + sets + (sets === 1 ? ' set' : ' sets') : ''}</span></button></li>`;
    }).join('') + '</ul>' : '<p class="empty">No sessions yet</p>';
  } else {
    const names = new Map();
    for (const s of sortedSessions()) for (const e of s.ex) if (!names.has(e.name.toLowerCase())) names.set(e.name.toLowerCase(), e);
    h += names.size ? '<ul class="list">' + [...names.values()].sort((a, b) => a.name.localeCompare(b.name)).map(e => {
      const l = fmtSets(lastFor(e.name), e);
      return `<li><button class="row go" data-a="exhist" data-n="${esc(e.name)}"><span class="g"><b>${esc(e.name)}</b><small>Last ${esc(l || '–')}</small></span><span class="r">${esc(bestFor(e.name))}</span></button></li>`;
    }).join('') + '</ul>' : '<p class="empty">No exercises yet</p>';
  }
  return { bar: topbar('History'), html: h };
}
function exHistSheet(name) {
  const rows = [];
  for (const s of sortedSessions()) { const e = s.ex.find(x => x.name === name); if (e) rows.push(`<li class="row"><span class="g"><b>${fmtShort(s.date)}</b></span><span class="r">${esc(fmtSets(e.sets, e))}</span></li>`); if (rows.length >= 10) break; }
  sheet(`<h2>${esc(name)}</h2><ul class="list" style="margin:0">${rows.join('')}</ul>`, {});
}
function viewDetail() {
  const s = data.sessions.find(x => x.id === view.id);
  if (!s) return { bar: back(view.from || 'hist'), html: '' };
  const hist = view.from === 'hist' || !view.from;
  let h = `<div class="card"><div class="fld"><input class="txt" type="date" data-in="hdate" value="${s.date}"><input class="txt" data-in="hname" value="${esc(s.name)}" maxlength="40"></div>
    <div class="sub" style="margin-top:.6rem">${Math.round(s.dur / 60)} min${s.warm ? ` · Warm-up ${s.warm.skipped ? 'skipped' : Math.round(s.warm.sec / 60) + ' min ' + s.warm.type.toLowerCase()}` : ''}</div></div>`;
  s.ex.forEach((e, i) => {
    const fs = fieldsOf(e);
    h += `<section class="card"><div class="ex-h"><h3>${esc(e.name)}</h3></div><div style="margin-top:.6rem">` + e.sets.map((x, j) =>
      `<div class="hs"><span>${j + 1}</span>${fs.map(f => `<input inputmode="${fieldMode(f)}" data-in="hset" data-e="${i}" data-s="${j}" data-k="${f}" value="${f === 't' ? tToDisp(x.t, e) : x[f] ?? ''}" placeholder="${fieldLab(f, e)}" aria-label="${fieldLab(f, e)}">`).join('')}</div>`).join('') + '</div>'
      + (e.note ? `<div class="sub" style="margin-top:.4rem">${esc(e.note)}</div>` : '') + '</section>';
  });
  if (s.ex.length) h += `<button class="sec-b" data-a="hroutine">Save as routine</button>`;
  h += `<button class="sec-b warn" data-a="hdel">Delete</button>`;
  return { bar: `${back(hist ? 'hist' : 'week')}<h1 class="wm">${esc(fmtLong(s.date))}</h1>`, html: h };
}

/* ----- Routines ----- */
const rSummary = r => { const n = r.ex.length, st = r.ex.reduce((a, e) => a + e.sets.length, 0); return n ? `${n} ${n === 1 ? 'exercise' : 'exercises'} · ${st} ${st === 1 ? 'set' : 'sets'}` : 'Empty'; };
function viewRoutines() {
  let h = `<button class="pri" data-a="rnew" style="margin:.25rem 0 1rem">New routine</button>`;
  h += data.routines.length ? '<ul class="list">' + data.routines.map(r => `<li class="rrow"><button class="row go" data-a="redit" data-id="${r.id}"><span class="g"><b>${esc(r.name)}</b><small>${esc(rSummary(r))}</small></span></button><button class="mini" data-a="rstart" data-id="${r.id}">Start</button></li>`).join('') + '</ul>' : '<p class="empty">No routines yet</p>';
  return { bar: topbar('Routines'), html: h };
}
function viewRoutine() {
  const r = routineById(view.id);
  if (!r) return { bar: back('routines'), html: '' };
  const st = (lab, a, i, v, d, suf = '') => `<div><span class="l">${lab}</span><span class="step"><button data-a="${a}" data-i="${i}" data-d="-${d}" aria-label="Less">−</button><b>${v}${suf}</b><button data-a="${a}" data-i="${i}" data-d="${d}" aria-label="More">+</button></span></div>`;
  let h = `<input class="txt rname" data-in="rname" value="${esc(r.name)}" maxlength="40" aria-label="Name">`;
  h += r.ex.map((e, i) => `<section class="card tpl-ex"><div class="ex-h"><h3>${esc(e.name)}</h3><span class="ico-row"><button class="ico" data-a="rmv" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Up">${ICON.up}</button><button class="ico" data-a="rmv" data-i="${i}" data-d="1" ${i === r.ex.length - 1 ? 'disabled' : ''} aria-label="Down">${ICON.dn}</button><button class="ico" data-a="rrm" data-i="${i}" aria-label="Remove">${ICON.x}</button></span></div>
    <div class="tpl-r">${st('Sets', 'rsets', i, e.sets.length, 1)}${e.type === 'wr' || e.type === 'reps' ? st('Reps', 'rreps', i, e.sets[0].r ?? '–', 1) : ''}${st('Rest', 'rrest', i, e.rest || prefs.rest, 15, 's')}</div></section>`).join('');
  h += `<button class="dashed" data-a="raddex">${sm(ICON.plus)}&nbsp;Exercise</button>
    <button class="pri" data-a="rstart" data-id="${r.id}">Start</button><button class="sec-b" data-a="rdup">Duplicate</button><button class="sec-b warn" data-a="rdel">Delete</button>`;
  return { bar: `${back('routines')}<h1 class="wm">${esc(r.name)}</h1>`, html: h };
}

/* ----- Settings ----- */
function viewSettings() {
  const step = (lab, f, v, d, suf = '') => `<li class="sr"><span>${lab}</span><span class="step"><button data-a="pstep" data-f="${f}" data-d="-${d}" aria-label="Less">−</button><b>${v}${suf}</b><button data-a="pstep" data-f="${f}" data-d="${d}" aria-label="More">+</button></span></li>`;
  const seg = (lab, a, opts, cur) => `<li class="sr"><span>${lab}</span><div class="seg sm">${opts.map(([v, n]) => `<button data-a="${a}" data-v="${v}" aria-pressed="${String(cur) === String(v)}">${n}</button>`).join('')}</div></li>`;
  const h = `<div class="lab">Goal</div><ul class="list">${step('Workouts per week', 'goal', prefs.goal, 1)}</ul>
  <div class="lab">Workout</div><ul class="list">${step('Rest', 'rest', prefs.rest, 15, 's')}${seg('Warm-up', 'pwarmon', [[1, 'On'], [0, 'Off']], prefs.warm ? 1 : 0)}${seg('Warm-up type', 'pwarm', [['Jump rope', 'Jump rope'], ['Run', 'Run']], prefs.warmType)}${seg('Unit', 'punit', [['lb', 'lb'], ['kg', 'kg']], prefs.unit)}</ul>
  <div class="lab">Data</div><ul class="list"><li><button class="row" data-a="export"><span class="g"><b>Export backup</b></span></button></li><li><button class="row" data-a="import"><span class="g"><b>Import backup</b></span></button></li><li><button class="row warn" data-a="erase"><span class="g"><b>Erase all</b></span></button></li></ul>
  <input type="file" id="file" accept="application/json,.json" hidden>`;
  return { bar: `${back('week')}<h1 class="wm">Settings</h1>`, html: h };
}

/* ---------- events ---------- */
const rtn = () => routineById(view.id);
const A = {
  go: b => go({ n: b.dataset.to }),
  wk: b => { weekOff += +b.dataset.d; render(); },
  item: b => daySheet(+b.dataset.d, b.dataset.id),
  add: b => addSheet(+b.dataset.d),
  start: b => { const mon = wkMon(), it = getPlan(mon)[+b.dataset.d].find(x => x.id === b.dataset.id); if (it) startItem(mon, it); },
  startblank: () => startNew({}),
  dotoday: b => { const mon = wkMon(), d = +b.dataset.d, td = dowOf(todayS()); editPlan(mon, days => { const i = days[d].findIndex(x => x.id === b.dataset.id); const [m] = days[d].splice(i, 1); days[td].push(m); }); render(); },
  reset: () => ask('Reset this week to the default?', 'Reset', () => { delete data.weeks[wkMon()]; saveData(); render(); }),
  resume: () => go({ n: 'session' }),
  view: b => go({ n: 'sdetail', id: b.dataset.id, from: view.n === 'hist' ? 'hist' : 'week' }),
  htab: b => { histTab = b.dataset.t; render(); },
  exhist: b => exHistSheet(b.dataset.n),
  hdel: () => ask('Delete this session?', 'Delete', () => { data.sessions = data.sessions.filter(s => s.id !== view.id); saveData(); go({ n: view.from === 'week' ? 'week' : 'hist' }); }),
  hroutine: () => { const s = data.sessions.find(x => x.id === view.id); if (s) nameSheet('Save as routine', s.name, 'Save', v => { routineFromRows(v || s.name, s.ex.map(e => ({ name: e.name, type: e.type, group: e.group, rest: e.rest, sets: e.sets }))); toast('Routine saved'); }); },
  /* session */
  ck: b => {
    const e = active.ex[+b.dataset.e], s = e.log[+b.dataset.s]; s.done = !s.done; audio();
    if (s.done) startRest(e.rest); else saveActive();
    render();
  },
  prev: b => { const e = active.ex[+b.dataset.e], j = +b.dataset.s, p = e.last[j] || e.last[e.last.length - 1]; if (!p) return; const d = e.log[j].done; e.log[j] = { ...rowFromSet(p, e), done: d }; saveActive(); render(); },
  addset: b => { const e = active.ex[+b.dataset.e], l = e.log[e.log.length - 1]; if (e.log.length < 12) e.log.push({ ...l, done: false }); saveActive(); render(); },
  rmset: b => { const e = active.ex[+b.dataset.e]; if (e.log.length > 1) { e.log.pop(); saveActive(); render(); } },
  rmex: b => ask('Remove this exercise?', 'Remove', () => { active.ex.splice(+b.dataset.e, 1); saveActive(); render(); }),
  exup: b => { const l = active.ex, i = +b.dataset.e; if (i > 0) { [l[i - 1], l[i]] = [l[i], l[i - 1]]; saveActive(); render(); } },
  exdn: b => { const l = active.ex, i = +b.dataset.e; if (i < l.length - 1) { [l[i + 1], l[i]] = [l[i], l[i + 1]]; saveActive(); render(); } },
  exnote: b => { const e = active.ex[+b.dataset.e]; e.nOpen = !e.nOpen; saveActive(); render(); if (e.nOpen) setTimeout(() => { const t = document.querySelector(`textarea[data-e="${b.dataset.e}"]`); if (t) t.focus(); }, 0); },
  exrest: b => { const e = active.ex[+b.dataset.e]; e.rest = e.rest >= 300 ? 30 : e.rest + 15; saveActive(); render(); },
  addex: () => pickExercises(l => { active.ex.push(...l.map(x => buildEx({ name: x.name, type: x.type, group: x.group }))); saveActive(); render(); }),
  sroutine: () => nameSheet('Save as routine', active.name === 'Workout' ? '' : active.name, 'Save', v => { const r = routineFromRows(v || `Workout ${fmtShort(active.date)}`, active.ex.map(routineExFromActive)); active.rid = r.id; active.name = r.name; active.sig = sigOf(active); saveActive(); toast('Routine saved'); render(); }),
  radd: () => { if (active.rest) { active.rest.endAt += 15000; active.rest.total += 15000; saveActive(); tick(); } },
  rskip: () => { active.rest = null; saveActive(); tick(); },
  wtype: b => { active.warm.type = b.dataset.t; prefs.warmType = b.dataset.t; savePrefs(); saveActive(); render(); },
  wopen: () => { active.warm.open = !active.warm.open; saveActive(); render(); },
  wadd: () => { Object.assign(active.warm, newWarm(false)); saveActive(); render(); },
  wgo: () => {
    const w = active.warm; audio();
    if (w.state === 'run') { w.remain = Math.max(0, w.endAt - Date.now()); w.endAt = null; w.state = 'pause'; }
    else { w.endAt = Date.now() + w.remain; w.state = 'run'; }
    saveActive(); render();
  },
  wskip: () => { const w = active.warm; w.endAt = null; w.state = 'done'; w.skipped = true; saveActive(); render(); },
  finish: () => finishSession(false),
  discard: () => ask('Discard this session?', 'Discard', () => { active = null; saveActive(); go({ n: 'week' }); }),
  /* settings */
  pstep: b => { const f = b.dataset.f; prefs[f] = clamp(prefs[f] + +b.dataset.d, f === 'rest' ? 15 : 1, f === 'rest' ? 600 : 7); savePrefs(); render(); },
  pwarmon: b => { prefs.warm = b.dataset.v === '1'; savePrefs(); render(); },
  pwarm: b => { prefs.warmType = b.dataset.v; savePrefs(); render(); },
  punit: b => { prefs.unit = b.dataset.v; savePrefs(); render(); },
  export: () => {
    const blob = new Blob([JSON.stringify({ app: 'workout', v: 2, exported: new Date().toISOString(), data, prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workout-backup-${todayS()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import: () => $('#file').click(),
  erase: () => ask('Erase all workout data?', 'Erase all', () => { data = cleanData(null); prefs = defPrefs(); active = null; ['data', 'prefs', 'active'].forEach(k => localStorage.removeItem(K[k])); weekOff = 0; toast('Erased'); go({ n: 'settings' }); }),
  /* routines */
  rnew: () => nameSheet('New routine', '', 'Create', v => { const r = routineFromRows(v || 'New routine', []); go({ n: 'routine', id: r.id }); }),
  redit: b => go({ n: 'routine', id: b.dataset.id }),
  rstart: b => startNew({ rid: b.dataset.id }),
  rdup: () => { const r = rtn(); if (!r) return; const c = cleanRoutine({ ...JSON.parse(JSON.stringify(r)), id: 'r' + uid(), name: (r.name + ' copy').slice(0, 40) }); data.routines.push(c); saveData(); toast('Duplicated'); go({ n: 'routine', id: c.id }); },
  rdel: () => ask('Delete this routine?', 'Delete', () => { const id = view.id; data.routines = data.routines.filter(r => r.id !== id); prefs.week = prefs.week.map(c => c === 'r:' + id ? 'workout' : c); saveData(); savePrefs(); go({ n: 'routines' }); }),
  raddex: () => pickExercises(l => { rtn().ex.push(...l.map(x => cleanRoutine({ name: 'x', ex: [{ name: x.name, type: x.type, group: x.group, rest: 0, sets: Array.from({ length: defSets(x) }, () => ({})) }] }).ex[0])); saveData(); render(); }),
  rsets: b => { const e = rtn().ex[+b.dataset.i], d = +b.dataset.d; if (d > 0 && e.sets.length < 12) e.sets.push({ ...e.sets[e.sets.length - 1] }); else if (d < 0 && e.sets.length > 1) e.sets.pop(); saveData(); render(); },
  rreps: b => { const e = rtn().ex[+b.dataset.i], v = clamp((e.sets[0].r ?? 10) + +b.dataset.d, 1, 999); e.sets.forEach(s => { s.r = v; }); saveData(); render(); },
  rrest: b => { const e = rtn().ex[+b.dataset.i], v = clamp((e.rest || prefs.rest) + +b.dataset.d, 15, 600); e.rest = v === prefs.rest ? 0 : v; saveData(); render(); },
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
  if (k === 'log') { active.ex[+t.dataset.e].log[+t.dataset.s][t.dataset.k] = v; saveActive(); }
  else if (k === 'note') { active.ex[+t.dataset.e].note = v; saveActive(); }
  else if (k === 'pq') { if (pk) { pk.q = v; drawPicker(); } }
  else if (k === 'rname') { const r = rtn(); if (r) { r.name = v.slice(0, 40) || 'Routine'; saveData(); } }
  else if (k === 'hdate') { const s = data.sessions.find(x => x.id === view.id); if (s && isDate(v)) { s.date = v; saveData(); } }
  else if (k === 'hname') { const s = data.sessions.find(x => x.id === view.id); if (s) { s.name = v.slice(0, 40) || s.name; saveData(); } }
  else if (k === 'hset') { const s = data.sessions.find(x => x.id === view.id); if (s) { const e = s.ex[+t.dataset.e], f = t.dataset.k; e.sets[+t.dataset.s][f] = f === 't' ? dispToT(v, e) : nn(v); saveData(); } }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'file' || !e.target.files[0]) return;
  const f = e.target.files[0]; e.target.value = '';
  f.text().then(txt => {
    const j = JSON.parse(txt);
    if (!isObj(j) || !isObj(j.data)) throw 0;
    const m = migrate(j.data, j.prefs);
    ask(`Replace everything with this backup (${m.data.sessions.length} sessions)?`, 'Import', () => { data = m.data; prefs = m.prefs; saveData(); savePrefs(); toast('Imported'); render(); }, false);
  }).catch(() => toast('Not a valid backup'));
});

/* ---------- boot ---------- */
if (active) view = { n: 'session' };
render();
window.__w = { get data() { return data; }, get prefs() { return prefs; }, get active() { return active; } }; // debugging aid
