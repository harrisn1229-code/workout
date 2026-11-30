'use strict';
/* Workout: offline-first tracker. Plain JS, no dependencies.

DATA (localStorage; every read is validated by clean*()):
 workout:v1     { v:1, sessions:[Session], weeks:{ "<Monday ISO>": { days:[ [PlanItem]*7 ] } } }
 workout:prefs  { week:[7 kinds], rest, unit, warmType, tWeights, tCardio, templates:{upper,lower,cardio} }
 workout:active the in-progress session (see newSession), written on every change; resumed on open.

 kind      'upper' | 'lower' | 'cardio' | 'custom'
 PlanItem  { id, kind, name?, skip? }       one planned workout on a weekday. Week overrides (moves, skips,
           adds) copy the default week into weeks[monday] on first change; the default (prefs.week) is untouched.
           "Reset week" deletes weeks[monday]. Default items have ids d0..d6.
 Session   { id, date:'YYYY-MM-DD', kind, name, planId:'<monday>:<itemId>'|'', start:ms, dur:sec, long:bool,
             warm:{type,sec,skipped}|null, ex:[{name,timed,sets:[{w,r}]}], cardio:{type,dist,notes}|null }
 Template  upper/lower: {name, ex:[{name,sets,reps,rest(0=default),extra,timed}]}  cardio: {name,type,min}
 Weekly progress counts completed sessions by kind in Mon..Sun, whether or not they were planned that day. */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = { data: 'workout:v1', prefs: 'workout:prefs', active: 'workout:active' };
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Storage full'); } };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
const num = (v, d = 0) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : d; };
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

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

/* ---------- defaults & cleaning ---------- */
const KINDS = ['rest', 'upper', 'lower', 'cardio'];
const KIND_NAME = { upper: 'Upper', lower: 'Lower', cardio: 'Long cardio', rest: 'Rest' };
const CARDIO_TYPES = ['Run', 'Jump rope', 'Bike', 'Row', 'Other'];
const X = (name, sets, reps, extra, timed) => ({ name, sets, reps, rest: 0, extra: !!extra, timed: !!timed });
const defPrefs = () => ({
  week: ['cardio', 'upper', 'rest', 'lower', 'rest', 'upper', 'lower'],
  rest: 90, unit: 'lb', warmType: 'Jump rope', tWeights: 4, tCardio: 1,
  templates: {
    upper: { name: 'Upper', ex: [X('Bench press', 3, 8), X('Dumbbell row', 3, 10), X('Overhead press', 3, 8), X('Lat pulldown', 3, 10), X('Dumbbell curl', 2, 12), X('Triceps pushdown', 2, 12), X('Incline dumbbell press', 3, 10, 1), X('Face pull', 3, 15, 1), X('Lateral raise', 3, 15, 1)] },
    lower: { name: 'Lower', ex: [X('Squat', 3, 6), X('Romanian deadlift', 3, 8), X('Split squat', 3, 10), X('Leg curl', 2, 12), X('Calf raise', 3, 12), X('Plank', 3, 45, 0, 1), X('Hip thrust', 3, 10, 1), X('Walking lunge', 2, 12, 1), X('Hanging knee raise', 3, 12, 1)] },
    cardio: { name: 'Long cardio', type: 'Run', min: 45 },
  },
});
const cleanEx = e => isObj(e) && typeof e.name === 'string' && e.name.trim()
  ? { name: e.name.trim().slice(0, 60), sets: clamp(Math.round(num(e.sets, 3)), 1, 12), reps: clamp(Math.round(num(e.reps, 10)), 1, 999), rest: clamp(Math.round(num(e.rest, 0)), 0, 600), extra: !!e.extra, timed: !!e.timed } : null;
function cleanPrefs(p) {
  const d = defPrefs();
  if (!isObj(p)) return d;
  const out = d;
  if (Array.isArray(p.week) && p.week.length === 7) out.week = p.week.map((k, i) => KINDS.includes(k) ? k : d.week[i]);
  out.rest = clamp(Math.round(num(p.rest, 90)), 15, 600);
  out.unit = p.unit === 'kg' ? 'kg' : 'lb';
  out.warmType = p.warmType === 'Run' ? 'Run' : 'Jump rope';
  out.tWeights = clamp(Math.round(num(p.tWeights, 4)), 0, 7);
  out.tCardio = clamp(Math.round(num(p.tCardio, 1)), 0, 7);
  if (isObj(p.templates)) {
    for (const k of ['upper', 'lower']) {
      const t = p.templates[k];
      if (isObj(t) && Array.isArray(t.ex)) out.templates[k].ex = t.ex.map(cleanEx).filter(Boolean);
    }
    const c = p.templates.cardio;
    if (isObj(c)) { if (CARDIO_TYPES.includes(c.type)) out.templates.cardio.type = c.type; out.templates.cardio.min = clamp(Math.round(num(c.min, 45)), 1, 600); }
  }
  return out;
}
const cleanItem = it => isObj(it) && ['upper', 'lower', 'cardio', 'custom'].includes(it.kind)
  ? { id: String(it.id || uid()).slice(0, 24), kind: it.kind, ...(it.kind === 'custom' ? { name: String(it.name || 'Workout').slice(0, 40) } : {}), ...(it.skip ? { skip: true } : {}) } : null;
function cleanSession(s) {
  if (!isObj(s) || !isDate(s.date)) return null;
  const kind = ['upper', 'lower', 'cardio', 'custom'].includes(s.kind) ? s.kind : 'custom';
  const ex = (Array.isArray(s.ex) ? s.ex : []).filter(e => isObj(e) && typeof e.name === 'string').map(e => ({
    name: e.name.slice(0, 60), timed: !!e.timed,
    sets: (Array.isArray(e.sets) ? e.sets : []).filter(isObj).map(x => ({ w: x.w === '' || x.w == null ? null : num(x.w, null), r: x.r === '' || x.r == null ? null : num(x.r, null) })),
  }));
  const c = isObj(s.cardio) ? { type: String(s.cardio.type || 'Run').slice(0, 20), dist: String(s.cardio.dist ?? '').slice(0, 12), notes: String(s.cardio.notes ?? '').slice(0, 500) } : null;
  const w = isObj(s.warm) ? { type: s.warm.type === 'Run' ? 'Run' : 'Jump rope', sec: Math.max(0, Math.round(num(s.warm.sec, 0))), skipped: !!s.warm.skipped } : null;
  return { id: String(s.id || uid()), date: s.date, kind, name: String(s.name || KIND_NAME[kind] || 'Workout').slice(0, 40), planId: typeof s.planId === 'string' ? s.planId : '', start: num(s.start, 0), dur: Math.max(0, Math.round(num(s.dur, 0))), long: !!s.long, warm: w, ex, cardio: c };
}
function cleanData(d) {
  const out = { v: 1, sessions: [], weeks: {} };
  if (!isObj(d)) return out;
  if (Array.isArray(d.sessions)) out.sessions = d.sessions.map(cleanSession).filter(Boolean);
  if (isObj(d.weeks)) for (const [k, w] of Object.entries(d.weeks)) {
    if (!isDate(k) || !isObj(w) || !Array.isArray(w.days) || w.days.length !== 7) continue;
    out.weeks[k] = { days: w.days.map(day => (Array.isArray(day) ? day : []).map(cleanItem).filter(Boolean)) };
  }
  return out;
}

let prefs = cleanPrefs(lsGet(K.prefs));
let data = cleanData(lsGet(K.data));
let active = cleanActive(lsGet(K.active));
const savePrefs = () => lsSet(K.prefs, prefs);
const saveData = () => lsSet(K.data, data);
const saveActive = () => active ? lsSet(K.active, active) : localStorage.removeItem(K.active);

function cleanActive(a) {
  if (!isObj(a) || !isDate(a.date) || !Array.isArray(a.ex)) return null;
  try {
    a.ex = a.ex.filter(e => isObj(e) && typeof e.name === 'string').map(e => ({
      id: String(e.id || uid()), name: e.name, sets: num(e.sets, 3), reps: num(e.reps, 10), rest: clamp(num(e.rest, 90), 15, 600), timed: !!e.timed, extra: !!e.extra,
      last: Array.isArray(e.last) ? e.last : [],
      log: (Array.isArray(e.log) ? e.log : []).filter(isObj).map(x => ({ w: x.w ?? '', r: x.r ?? '', done: !!x.done })),
    }));
    if (!['upper', 'lower', 'cardio', 'custom'].includes(a.kind)) return null;
    a.startedAt = num(a.startedAt, Date.now());
    if (a.kind === 'cardio') { const c = isObj(a.cardio) ? a.cardio : {}; a.cardio = { type: String(c.type || 'Run'), min: num(c.min, 45), dist: String(c.dist ?? ''), notes: String(c.notes ?? ''), acc: num(c.acc, 0), at: c.at ? num(c.at, null) : null }; }
    else { const w = isObj(a.warm) ? a.warm : {}; a.warm = { type: w.type === 'Run' ? 'Run' : 'Jump rope', total: 900000, remain: clamp(num(w.remain, 900000), 0, 900000), endAt: w.endAt ? num(w.endAt, null) : null, state: ['idle', 'run', 'pause', 'done'].includes(w.state) ? w.state : 'idle', skipped: !!w.skipped }; }
    a.rest = isObj(a.rest) && num(a.rest.endAt, 0) > Date.now() ? { endAt: num(a.rest.endAt), total: num(a.rest.total, 90000) } : null;
    return a;
  } catch { return null; }
}

/* ---------- plan ---------- */
function defaultDays() { return prefs.week.map((k, i) => k === 'rest' ? [] : [{ id: 'd' + i, kind: k }]); }
const getPlan = mon => data.weeks[mon] ? data.weeks[mon].days : defaultDays();
function editPlan(mon, fn) {
  if (!data.weeks[mon]) data.weeks[mon] = { days: defaultDays() };
  fn(data.weeks[mon].days); saveData();
}
const itemName = it => it.kind === 'custom' ? it.name : (prefs.templates[it.kind] || {}).name || KIND_NAME[it.kind];
const sesFor = (mon, it) => data.sessions.find(s => s.planId === mon + ':' + it.id);
const isWeights = s => s.kind !== 'cardio';

/* ---------- history helpers ---------- */
const sortedSessions = () => data.sessions.slice().sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
function lastFor(name) {
  const n = name.toLowerCase();
  for (const s of sortedSessions()) {
    const e = s.ex.find(x => x.name.toLowerCase() === n && x.sets.length);
    if (e) return e.sets;
  }
  return [];
}
function fmtSets(sets, timed) {
  const ok = sets.filter(s => s.r != null || s.w != null);
  if (!ok.length) return '';
  if (timed) return ok.map(s => (s.r ?? 0) + 's').join(', ');
  const w0 = ok[0].w;
  if (ok.every(s => s.w === w0)) return (w0 ? w0 + ' x ' : '') + ok.map(s => s.r ?? 0).join(', ');
  return ok.map(s => `${s.w ?? 0} x ${s.r ?? 0}`).join(', ');
}
function bestFor(name) {
  let b = null; const n = name.toLowerCase();
  for (const s of data.sessions) for (const e of s.ex) if (e.name.toLowerCase() === n) for (const x of e.sets) {
    if (x.r == null) continue;
    if (e.timed) { if (!b || x.r > b.r) b = { w: null, r: x.r, timed: true }; }
    else if (x.w != null && (!b || x.w > b.w || (x.w === b.w && x.r > b.r))) b = { w: x.w, r: x.r };
  }
  return b;
}

/* ---------- ui state ---------- */
let view = { n: 'week' }, weekOff = 0, histTab = 'sessions', ticker = null;
const ICON = {
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  l: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>', r: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>', ck: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>', dn: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>', x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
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
function closeSheet() { const d = $('#sheet'); if (d.open) d.close(); sheetH = null; }
function ask(msg, ok, cb, danger = true) {
  sheet(`<p class="sheet-p">${esc(msg)}</p><div class="two"><button class="sec-b" data-s="no">Cancel</button><button class="pri ${danger ? '' : ''}" data-s="ok" ${danger ? 'style="background:var(--bad);color:#fff"' : ''}>${esc(ok)}</button></div>`,
    { ok: () => { closeSheet(); cb(); }, no: closeSheet });
}
$('#sheet').addEventListener('click', e => {
  if (e.target === e.currentTarget) return closeSheet();
  const b = e.target.closest('[data-s]'); if (!b || !sheetH) return;
  const f = sheetH[b.dataset.s]; if (f) f(b);
});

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
function go(v) { view = v; render(); window.scrollTo(0, 0); }
function render() {
  const bar = $('#bar'), app = $('#app'), tabs = $('#tabs');
  const main = ['week', 'hist'].includes(view.n);
  tabs.hidden = !main;
  app.className = 'wrap' + (view.n === 'session' ? ' sess' : main ? '' : ' nobar');
  tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-current', String(b.dataset.tab === view.n)));
  if (view.n !== 'session') unwake();
  const R = { week: viewWeek, hist: viewHist, settings: viewSettings, tpl: viewTpl, session: viewSession, sdetail: viewDetail }[view.n] || viewWeek;
  const out = R();
  bar.innerHTML = `<div class="bar-in">${out.bar}</div>`;
  app.innerHTML = out.html;
  if (view.n === 'session') wake();
  tick();
}
const back = (to) => `<button class="round" data-a="go" data-to="${to}" aria-label="Back">${ICON.l}</button>`;
const topbar = t => `<h1 class="wm">${esc(t)}</h1><button class="round" data-a="go" data-to="settings" aria-label="Settings">${ICON.gear}</button>`;

/* ----- Week ----- */
function viewWeek() {
  const t = todayS(), mon = addDays(mondayOf(t), weekOff * 7), sun = addDays(mon, 6);
  const plan = getPlan(mon), wk = data.sessions.filter(s => s.date >= mon && s.date <= sun);
  const w = wk.filter(isWeights).length, c = wk.length - w;
  const title = weekOff === 0 ? 'This week' : weekOff === -1 ? 'Last week' : weekOff === 1 ? 'Next week' : `${fmtShort(mon)} – ${fmtShort(sun)}`;
  const pg = (n, v, tg) => `<div class="pg ${tg && v >= tg ? 'full' : ''}"><b>${n} ${v}/${tg}</b><div class="trk"><i style="width:${tg ? clamp(v / tg, 0, 1) * 100 : 0}%"></i></div></div>`;
  let h = `<div class="wk-top"><h2 class="h">${title}</h2><button class="arr" data-a="wk" data-d="-1" aria-label="Previous week">${ICON.l}</button><button class="arr" data-a="wk" data-d="1" aria-label="Next week">${ICON.r}</button></div>
    <div class="sub" style="margin:0 .125rem">${weekOff === 0 ? fmtShort(mon) + ' – ' + fmtShort(sun) : ''}</div>
    <div class="prog">${pg('Weights', w, prefs.tWeights)}${pg('Cardio', c, prefs.tCardio)}</div>`;
  if (active) h += `<button class="resume" data-a="resume"><span>${esc(active.name)}<br><small>In progress</small></span>${ICON.r.replace('<svg', '<svg width="20" height="20"')}</button>`;
  h += '<div class="days">';
  const linked = new Set(plan.flat().map(i => mon + ':' + i.id));
  for (let i = 0; i < 7; i++) {
    const date = addDays(mon, i), isT = date === t, past = date < t;
    let rows = '';
    for (const it of plan[i]) {
      const ses = sesFor(mon, it);
      const st = ses ? 'done' : it.skip ? 'skip' : past ? 'missed' : isT ? 'today' : 'up';
      const tag = { done: '', skip: '<span class="tag">Skipped</span>', missed: '<span class="tag bad">Missed</span>', today: '', up: '' }[st];
      rows += `<div class="it ${st}"><button class="it-m" data-a="item" data-d="${i}" data-id="${it.id}"><span class="it-n">${esc(itemName(it))}</span>${tag}${ses ? `<span class="chk">${ICON.ck}</span>` : ''}</button>`
        + '</div>' + (st === 'missed' && weekOff === 0 ? `<button class="mini" data-a="dotoday" data-d="${i}" data-id="${it.id}">Do today</button>` : '');
      if (st === 'today') rows += `<button class="big" data-a="start" data-d="${i}" data-id="${it.id}">Start</button>`;
    }
    for (const s of wk.filter(s => s.date === date && !linked.has(s.planId)))
      rows += `<div class="it done"><button class="it-m" data-a="view" data-id="${s.id}"><span class="it-n">${esc(s.name)}</span><span class="tag">Extra</span><span class="chk">${ICON.ck}</span></button></div>`;
    if (!rows) rows = `<div class="it rest"><span class="it-m"><span class="it-n">Rest</span></span></div>`;
    h += `<div class="day ${isT ? 'today' : ''} ${past ? 'past' : ''}"><div class="dd"><b>${DAYS[i]}</b><span>${parseD(date).getDate()}</span></div><div class="its">${rows}</div><button class="plus" data-a="add" data-d="${i}" aria-label="Add workout">${ICON.plus}</button></div>`;
  }
  h += '</div>';
  if (data.weeks[mon]) h += `<button class="reset" data-a="reset">Reset week</button>`;
  return { bar: topbar('Workout'), html: h };
}
const wkMon = () => addDays(mondayOf(todayS()), weekOff * 7);
function itemSheet(d, id) {
  const mon = wkMon(), plan = getPlan(mon), it = plan[d].find(x => x.id === id); if (!it) return;
  const ses = sesFor(mon, it);
  let h = `<h2>${esc(itemName(it))} · ${DAYS[d]}</h2>`;
  if (ses) h += `<button class="pri" data-s="view">View</button>`;
  else {
    if (!it.skip) h += `<button class="pri" data-s="start">Start</button>`;
    h += `<div class="lab">Move to</div><div class="chips">${DAYS.map((n, j) => `<button class="chip" data-s="move" data-j="${j}" ${j === d ? 'disabled' : ''}>${n}</button>`).join('')}</div>`;
    h += `<button class="sec-b" data-s="skip">${it.skip ? 'Unskip' : 'Skip this week'}</button>`;
  }
  sheet(h, {
    start: () => { closeSheet(); startItem(mon, it); },
    view: () => { closeSheet(); go({ n: 'sdetail', id: ses.id, from: 'week' }); },
    move: b => { closeSheet(); editPlan(mon, days => { const i = days[d].findIndex(x => x.id === id); const [m] = days[d].splice(i, 1); days[+b.dataset.j].push(m); }); render(); },
    skip: () => { closeSheet(); editPlan(mon, days => { const m = days[d].find(x => x.id === id); if (m.skip) delete m.skip; else m.skip = true; }); render(); },
  });
}
function addSheet(d) {
  const mon = wkMon();
  const put = (kind, name) => { closeSheet(); editPlan(mon, days => days[d].push({ id: 'a' + uid(), kind, ...(name ? { name } : {}) })); render(); };
  sheet(`<h2>Add · ${DAYS[d]}</h2><div class="chips"><button class="chip" data-s="k" data-k="upper">Upper</button><button class="chip" data-s="k" data-k="lower">Lower</button><button class="chip" data-s="k" data-k="cardio">Long cardio</button><button class="chip" data-s="k" data-k="custom">Custom</button></div><div id="cust" hidden style="margin-top:.8rem"><input class="txt" id="cn" placeholder="Name" maxlength="40"><button class="pri" data-s="addc" style="margin-top:.5rem">Add</button></div>`, {
    k: b => b.dataset.k === 'custom' ? ($('#cust').hidden = false, $('#cn').focus()) : put(b.dataset.k),
    addc: () => put('custom', ($('#cn').value || '').trim() || 'Workout'),
  });
}
function startItem(mon, it) {
  const go_ = () => beginSession(it.kind, { planId: mon + ':' + it.id, name: itemName(it) });
  if (active) ask('Replace the session in progress?', 'Replace', go_);
  else go_();
}

/* ----- Session ----- */
function buildEx(e, extra) {
  const last = lastFor(e.name);
  return { id: uid(), name: e.name, sets: e.sets, reps: e.reps, rest: e.rest || prefs.rest, timed: !!e.timed, extra: !!extra, last,
    log: Array.from({ length: e.sets }, (_, i) => { const l = last[i] || last[last.length - 1]; return { w: l && l.w != null ? String(l.w) : '', r: l && l.r != null ? String(l.r) : String(e.reps), done: false }; }) };
}
function beginSession(kind, { planId = '', name = '' } = {}) {
  const date = todayS(), long = dowOf(date) >= 5, t = prefs.templates[kind];
  const s = { id: uid(), kind, name: name || (t && t.name) || 'Workout', planId, date, startedAt: Date.now(), long, ex: [], rest: null };
  if (kind === 'cardio') s.cardio = { type: t.type, min: t.min, dist: '', notes: '', acc: 0, at: null };
  else {
    s.warm = { type: prefs.warmType, total: 900000, remain: 900000, endAt: null, state: 'idle', skipped: false };
    if (t) s.ex = t.ex.filter(e => !e.extra || long).map(e => buildEx(e, e.extra));
  }
  active = s; saveActive(); audio(); go({ n: 'session' });
}
const elapsed = () => Date.now() - active.startedAt;
const swMs = c => c.acc + (c.at ? Date.now() - c.at : 0);
function viewSession() {
  const a = active;
  if (!a) return { bar: topbar('Workout'), html: '' };
  const bar = `${back('week')}<h1 class="wm">${esc(a.name)}</h1><span class="el" id="el">0:00</span>`;
  let h = '';
  if (a.kind === 'cardio') {
    const c = a.cardio;
    h += `<div class="card"><div class="chips">${CARDIO_TYPES.map(t => `<button class="chip" data-a="ctype" data-t="${t}" aria-pressed="${c.type === t}">${t}</button>`).join('')}</div>
      <div class="tgt"><span class="sub">Target</span><span class="step"><button data-a="cmin" data-d="-5">−</button><b>${c.min} min</b><button data-a="cmin" data-d="5">+</button></span></div></div>
      <div class="card sw"><div class="clock" id="sw">0:00</div><div class="two"><button class="pri" data-a="swt" id="swb">Start</button><button class="sec-b" data-a="swr" style="margin-top:0">Reset</button></div></div>
      <div class="card"><div class="fld"><input class="txt" data-in="cdist" inputmode="decimal" placeholder="Distance" value="${esc(c.dist)}"><span class="sub" style="align-self:center">${unitL() === 'kg' ? 'km' : 'mi'}</span></div><textarea class="txt" data-in="cnotes" placeholder="Notes" style="margin-top:.5rem">${esc(c.notes)}</textarea></div>`;
  } else {
    const w = a.warm, lab = w.state === 'idle' ? 'Start' : w.state === 'run' ? 'Pause' : 'Resume';
    h += `<div class="card warm ${w.state === 'done' ? 'done' : ''}"><div class="lab">Warm-up</div>
      <div class="seg sm">${['Jump rope', 'Run'].map(t => `<button data-a="wtype" data-t="${t}" aria-pressed="${w.type === t}" ${w.state === 'idle' || w.state === 'pause' ? '' : 'disabled'}>${t}</button>`).join('')}</div>
      <div class="clock" id="wc">15:00</div>
      ${w.state === 'done' ? `<div class="sub">${w.skipped ? 'Skipped' : 'Done'}</div>` : `<div class="btns"><button class="pri" data-a="wgo">${lab}</button><button class="sec-b" data-a="wskip" style="margin-top:0">Skip</button></div>`}</div>`;
    a.ex.forEach((e, i) => { h += exCard(e, i); });
    h += `<button class="dashed" data-a="addex">${ICON.plus.replace('<svg', '<svg width="18" height="18"')}&nbsp;Exercise</button>`;
  }
  h += `<div class="s-foot"><button class="pri" data-a="finish">Finish</button><button class="sec-b warn" data-a="discard">Discard</button></div>`;
  return { bar, html: h };
}
function exCard(e, i) {
  const last = fmtSets(e.last, e.timed);
  const rows = e.log.map((s, j) => e.timed
    ? `<div class="set t ${s.done ? 'd' : ''}"><span class="n">${j + 1}</span><input inputmode="numeric" data-in="log" data-e="${i}" data-s="${j}" data-k="r" value="${esc(s.r)}" placeholder="sec"><button class="ck" data-a="ck" data-e="${i}" data-s="${j}" aria-label="Done">${ICON.ck}</button></div>`
    : `<div class="set ${s.done ? 'd' : ''}"><span class="n">${j + 1}</span><input inputmode="decimal" data-in="log" data-e="${i}" data-s="${j}" data-k="w" value="${esc(s.w)}" placeholder="${unitL()}"><span class="x">×</span><input inputmode="numeric" data-in="log" data-e="${i}" data-s="${j}" data-k="r" value="${esc(s.r)}" placeholder="reps"><button class="ck" data-a="ck" data-e="${i}" data-s="${j}" aria-label="Done">${ICON.ck}</button></div>`).join('');
  return `<section class="card"><div class="ex-h"><h3>${esc(e.name)}</h3><button class="chip" data-a="exrest" data-e="${i}">${e.rest}s</button></div>
    <div class="ex-t"><b>${e.sets} × ${e.reps}${e.timed ? 's' : ''}</b>${last ? ` · Last: ${esc(last)}` : ''}</div>${rows}
    <div class="ex-f"><button class="mini" data-a="addset" data-e="${i}">+ Set</button><button class="mini" data-a="rmset" data-e="${i}">− Set</button><button class="mini" data-a="rmex" data-e="${i}">Remove</button></div></section>`;
}
function startRest(sec) { active.rest = { endAt: Date.now() + sec * 1000, total: sec * 1000 }; saveActive(); }
function tick() {
  clearTimeout(ticker);
  const pill = $('#pill');
  if (!active || view.n !== 'session') { pill.hidden = true; if (!active) return; }
  const now = Date.now(); let dirty = false;
  if (active) {
    if (active.rest && now >= active.rest.endAt) { active.rest = null; dirty = true; beep(); }
    const w = active.warm;
    if (w && w.state === 'run' && now >= w.endAt) { w.state = 'done'; w.remain = 0; w.endAt = null; dirty = true; beep(); if (view.n === 'session') { render(); return; } }
    if (dirty) saveActive();
  }
  if (view.n === 'session') {
    const el = $('#el'); if (el) el.textContent = hms(elapsed());
    const w = active.warm, wc = $('#wc');
    if (wc && w) wc.textContent = mmss(w.state === 'run' ? w.endAt - now : w.state === 'done' ? (w.skipped ? w.remain : 0) : w.remain);
    if (active.cardio) { const s = $('#sw'); if (s) s.textContent = hms(swMs(active.cardio)); const b = $('#swb'); if (b) b.textContent = active.cardio.at ? 'Pause' : swMs(active.cardio) ? 'Resume' : 'Start'; }
    const r = active.rest;
    if (r) {
      if (pill.hidden || !pill.dataset.on) { pill.innerHTML = `<b id="pt"></b><button data-a="radd">+15s</button><button data-a="rskip">Skip</button>`; pill.dataset.on = '1'; pill.hidden = false; }
      $('#pt').textContent = mmss(r.endAt - now);
    } else { pill.hidden = true; pill.dataset.on = ''; }
  }
  if (active && (view.n === 'session' || active.rest)) ticker = setTimeout(tick, 250);
}
function finishSession(force) {
  const a = active, now = Date.now();
  let ses = { id: a.id, date: a.date, kind: a.kind, name: a.name, planId: a.planId || '', start: a.startedAt, long: a.long, warm: null, ex: [], cardio: null };
  if (a.kind === 'cardio') {
    const c = a.cardio, ms = swMs(c);
    ses.dur = Math.round((ms || now - a.startedAt) / 1000);
    ses.cardio = { type: c.type, dist: c.dist, notes: c.notes };
  } else {
    ses.dur = Math.round((now - a.startedAt) / 1000);
    const w = a.warm; ses.warm = { type: w.type, sec: Math.round((w.total - (w.state === 'run' ? Math.max(0, w.endAt - now) : w.remain)) / 1000), skipped: w.skipped };
    ses.ex = a.ex.map(e => ({ name: e.name, timed: e.timed, sets: e.log.filter(s => s.done).map(s => ({ w: e.timed ? null : (s.w === '' ? null : num(s.w, null)), r: s.r === '' ? null : num(s.r, null) })) })).filter(e => e.sets.length);
    if (!ses.ex.length && !force) return ask('No sets checked off. Save anyway?', 'Save', () => finishSession(true), false);
  }
  data.sessions.push(cleanSession(ses)); saveData();
  active = null; saveActive(); unwake(); weekOff = 0; toast('Saved'); go({ n: 'week' });
}

/* ----- History ----- */
function viewHist() {
  let h = `<div class="seg" style="margin:.25rem 0 1rem"><button data-a="htab" data-t="sessions" aria-pressed="${histTab === 'sessions'}">Sessions</button><button data-a="htab" data-t="ex" aria-pressed="${histTab === 'ex'}">Exercises</button></div>`;
  if (histTab === 'sessions') {
    const ss = sortedSessions();
    h += ss.length ? '<ul class="list">' + ss.map(s => {
      const sets = s.ex.reduce((n, e) => n + e.sets.length, 0);
      return `<li><button class="row go" data-a="view" data-id="${s.id}"><span class="g"><b>${esc(s.name)}</b><small>${fmtLong(s.date)}</small></span><span class="r">${s.dur < 60 ? s.dur + 's' : Math.round(s.dur / 60) + ' min'}${isWeights(s) ? ' · ' + sets + (sets === 1 ? ' set' : ' sets') : ''}</span></button></li>`;
    }).join('') + '</ul>' : '<p class="empty">No sessions yet</p>';
  } else {
    const names = new Map();
    for (const s of sortedSessions()) for (const e of s.ex) if (!names.has(e.name.toLowerCase())) names.set(e.name.toLowerCase(), e.name);
    h += names.size ? '<ul class="list">' + [...names.values()].sort().map(n => {
      const l = fmtSets(lastFor(n), false), b = bestFor(n);
      return `<li><button class="row go" data-a="exhist" data-n="${esc(n)}"><span class="g"><b>${esc(n)}</b><small>Last ${esc(l || '–')}</small></span><span class="r">${b ? (b.timed ? b.r + 's' : `Best ${b.w} x ${b.r}`) : ''}</span></button></li>`;
    }).join('') + '</ul>' : '<p class="empty">No exercises yet</p>';
  }
  return { bar: topbar('History'), html: h };
}
function exHistSheet(name) {
  const rows = [];
  for (const s of sortedSessions()) { const e = s.ex.find(x => x.name === name); if (e) rows.push(`<li class="row"><span class="g"><b>${fmtShort(s.date)}</b></span><span class="r">${esc(fmtSets(e.sets, e.timed))}</span></li>`); if (rows.length >= 10) break; }
  sheet(`<h2>${esc(name)}</h2><ul class="list" style="margin:0">${rows.join('')}</ul>`, {});
}
function viewDetail() {
  const s = data.sessions.find(x => x.id === view.id);
  if (!s) return { bar: back(view.from || 'hist'), html: '' };
  const hist = view.from === 'hist' || !view.from;
  let h = `<div class="card"><div class="fld"><input class="txt" type="date" data-in="hdate" value="${s.date}"><input class="txt" data-in="hname" value="${esc(s.name)}" maxlength="40"></div>
    <div class="sub" style="margin-top:.6rem">${Math.round(s.dur / 60)} min${s.warm ? ` · Warm-up ${s.warm.skipped ? 'skipped' : Math.round(s.warm.sec / 60) + ' min ' + s.warm.type.toLowerCase()}` : ''}</div></div>`;
  if (s.cardio) h += `<div class="card"><b>${esc(s.cardio.type)}</b>${s.cardio.dist ? ` · ${esc(s.cardio.dist)} ${unitL() === 'kg' ? 'km' : 'mi'}` : ''}${s.cardio.notes ? `<div class="sub" style="margin-top:.4rem">${esc(s.cardio.notes)}</div>` : ''}</div>`;
  s.ex.forEach((e, i) => {
    h += `<section class="card"><div class="ex-h"><h3>${esc(e.name)}</h3></div><div style="margin-top:.6rem">` + e.sets.map((x, j) => e.timed
      ? `<div class="hs"><span>${j + 1}</span><input inputmode="numeric" data-in="hset" data-e="${i}" data-s="${j}" data-k="r" value="${x.r ?? ''}"></div>`
      : `<div class="hs"><span>${j + 1}</span><input inputmode="decimal" data-in="hset" data-e="${i}" data-s="${j}" data-k="w" value="${x.w ?? ''}" placeholder="${unitL()}"><span>×</span><input inputmode="numeric" data-in="hset" data-e="${i}" data-s="${j}" data-k="r" value="${x.r ?? ''}" placeholder="reps"></div>`).join('') + '</div></section>';
  });
  h += `<button class="sec-b warn" data-a="hdel">Delete</button>`;
  return { bar: `${back(hist ? 'hist' : 'week')}<h1 class="wm">${esc(fmtLong(s.date))}</h1>`, html: h };
}

/* ----- Settings ----- */
function viewSettings() {
  const cd = prefs.week[4] === 'cardio' && prefs.week[0] !== 'cardio' ? 'fri' : 'mon';
  let h = `<div class="lab">Long cardio day</div><div class="seg"><button data-a="cday" data-v="mon" aria-pressed="${cd === 'mon'}">Mon</button><button data-a="cday" data-v="fri" aria-pressed="${cd === 'fri'}">Fri</button></div>
  <div class="lab">Week</div><ul class="list">${DAYS.map((d, i) => `<li class="setrow"><span class="dl">${d}</span><div class="seg sm">${KINDS.map(k => `<button data-a="dayk" data-d="${i}" data-k="${k}" aria-pressed="${prefs.week[i] === k}">${k === 'cardio' ? 'Cardio' : KIND_NAME[k]}</button>`).join('')}</div></li>`).join('')}</ul>
  <div class="lab">Templates</div><ul class="list">${['upper', 'lower', 'cardio'].map(k => `<li><button class="row go" data-a="tpl" data-k="${k}"><span class="g"><b>${esc(prefs.templates[k].name)}</b></span></button></li>`).join('')}</ul>
  <div class="lab">Targets</div><ul class="list"><li class="sr"><span>Weights / week</span><span class="step"><button data-a="pstep" data-f="tWeights" data-d="-1">−</button><b>${prefs.tWeights}</b><button data-a="pstep" data-f="tWeights" data-d="1">+</button></span></li>
    <li class="sr"><span>Cardio / week</span><span class="step"><button data-a="pstep" data-f="tCardio" data-d="-1">−</button><b>${prefs.tCardio}</b><button data-a="pstep" data-f="tCardio" data-d="1">+</button></span></li></ul>
  <div class="lab">Workout</div><ul class="list"><li class="sr"><span>Rest</span><span class="step"><button data-a="pstep" data-f="rest" data-d="-15">−</button><b>${prefs.rest}s</b><button data-a="pstep" data-f="rest" data-d="15">+</button></span></li>
    <li class="sr"><span>Warm-up</span><div class="seg sm"><button data-a="pwarm" data-v="Jump rope" aria-pressed="${prefs.warmType === 'Jump rope'}">Jump rope</button><button data-a="pwarm" data-v="Run" aria-pressed="${prefs.warmType === 'Run'}">Run</button></div></li>
    <li class="sr"><span>Unit</span><div class="seg sm"><button data-a="punit" data-v="lb" aria-pressed="${prefs.unit === 'lb'}">lb</button><button data-a="punit" data-v="kg" aria-pressed="${prefs.unit === 'kg'}">kg</button></div></li></ul>
  <div class="lab">Data</div><ul class="list"><li><button class="row" data-a="export"><span class="g"><b>Export backup</b></span></button></li><li><button class="row" data-a="import"><span class="g"><b>Import backup</b></span></button></li><li><button class="row warn" data-a="erase"><span class="g"><b>Erase all</b></span></button></li></ul>
  <input type="file" id="file" accept="application/json,.json" hidden>`;
  return { bar: `${back('week')}<h1 class="wm">Settings</h1>`, html: h };
}
function viewTpl() {
  const k = view.k, t = prefs.templates[k];
  const bar = `${back('settings')}<h1 class="wm">${esc(t.name)}</h1>`;
  if (k === 'cardio') return { bar, html: `<div class="card"><div class="chips">${CARDIO_TYPES.map(c => `<button class="chip" data-a="tcty" data-t="${c}" aria-pressed="${t.type === c}">${c}</button>`).join('')}</div>
    <div class="tgt"><span class="sub">Minutes</span><span class="step"><button data-a="tcmin" data-d="-5">−</button><b>${t.min}</b><button data-a="tcmin" data-d="5">+</button></span></div></div>` };
  const st = (lab, f, i, v, d, suf = '') => `<div><span class="l">${lab}</span><span class="step"><button data-a="tstep" data-i="${i}" data-f="${f}" data-d="-${d}">−</button><b>${v}${suf}</b><button data-a="tstep" data-i="${i}" data-f="${f}" data-d="${d}">+</button></span></div>`;
  let h = t.ex.map((e, i) => `<section class="card tpl-ex"><input class="txt" data-in="tname" data-i="${i}" value="${esc(e.name)}" maxlength="60">
    <div class="tpl-r">${st('Sets', 'sets', i, e.sets, 1)}${st(e.timed ? 'Sec' : 'Reps', 'reps', i, e.reps, e.timed ? 5 : 1)}${st('Rest', 'rest', i, e.rest || prefs.rest, 15, 's')}</div>
    <div class="tpl-r"><div class="chips"><button class="chip" data-a="tflag" data-i="${i}" data-f="extra" aria-pressed="${e.extra}">Extra</button><button class="chip" data-a="tflag" data-i="${i}" data-f="timed" aria-pressed="${e.timed}">Timed</button></div>
    <div class="chips"><button class="ico" data-a="tmv" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Up">${ICON.up}</button><button class="ico" data-a="tmv" data-i="${i}" data-d="1" ${i === t.ex.length - 1 ? 'disabled' : ''} aria-label="Down">${ICON.dn}</button><button class="ico" data-a="tdel" data-i="${i}" aria-label="Remove">${ICON.x}</button></div></div></section>`).join('');
  h += `<button class="dashed" data-a="tadd">${ICON.plus.replace('<svg', '<svg width="18" height="18"')}&nbsp;Exercise</button><div class="hd">Extra: weekend only</div>`;
  return { bar, html: h };
}

/* ---------- events ---------- */
const A = {
  go: b => go({ n: b.dataset.to }),
  wk: b => { weekOff += +b.dataset.d; render(); },
  item: b => itemSheet(+b.dataset.d, b.dataset.id),
  add: b => addSheet(+b.dataset.d),
  start: b => { const mon = wkMon(), it = getPlan(mon)[+b.dataset.d].find(x => x.id === b.dataset.id); if (it) startItem(mon, it); },
  dotoday: b => { const mon = wkMon(), d = +b.dataset.d, td = dowOf(todayS()); editPlan(mon, days => { const i = days[d].findIndex(x => x.id === b.dataset.id); const [m] = days[d].splice(i, 1); days[td].push(m); }); render(); },
  reset: () => ask('Reset this week to the default?', 'Reset', () => { delete data.weeks[wkMon()]; saveData(); render(); }),
  resume: () => go({ n: 'session' }),
  view: b => go({ n: 'sdetail', id: b.dataset.id, from: view.n === 'hist' ? 'hist' : 'week' }),
  htab: b => { histTab = b.dataset.t; render(); },
  exhist: b => exHistSheet(b.dataset.n),
  hdel: () => ask('Delete this session?', 'Delete', () => { data.sessions = data.sessions.filter(s => s.id !== view.id); saveData(); go({ n: view.from === 'week' ? 'week' : 'hist' }); }),
  /* session */
  ck: b => {
    const e = active.ex[+b.dataset.e], s = e.log[+b.dataset.s]; s.done = !s.done; audio();
    if (s.done) startRest(e.rest); else saveActive();
    render();
  },
  addset: b => { const e = active.ex[+b.dataset.e], l = e.log[e.log.length - 1] || { w: '', r: String(e.reps) }; e.log.push({ w: l.w, r: l.r, done: false }); e.sets = e.log.length; saveActive(); render(); },
  rmset: b => { const e = active.ex[+b.dataset.e]; if (e.log.length > 1) { e.log.pop(); e.sets = e.log.length; saveActive(); render(); } },
  rmex: b => ask('Remove this exercise?', 'Remove', () => { active.ex.splice(+b.dataset.e, 1); saveActive(); render(); }),
  exrest: b => { const e = active.ex[+b.dataset.e]; e.rest = e.rest >= 300 ? 30 : e.rest + 15; saveActive(); render(); },
  addex: () => sheet(`<h2>Exercise</h2><input class="txt" id="exn" placeholder="Name" maxlength="60" list="exl"><datalist id="exl">${[...new Set([...prefs.templates.upper.ex, ...prefs.templates.lower.ex].map(e => e.name).concat(data.sessions.flatMap(s => s.ex.map(e => e.name))))].map(n => `<option value="${esc(n)}">`).join('')}</datalist><button class="pri" data-s="ok" style="margin-top:.6rem">Add</button>`, {
    ok: () => { const n = ($('#exn').value || '').trim(); if (!n) return; closeSheet(); active.ex.push(buildEx({ name: n, sets: 3, reps: 10, rest: 0, timed: false })); saveActive(); render(); } }),
  radd: () => { if (active.rest) { active.rest.endAt += 15000; active.rest.total += 15000; saveActive(); tick(); } },
  rskip: () => { active.rest = null; saveActive(); tick(); },
  wtype: b => { active.warm.type = b.dataset.t; prefs.warmType = b.dataset.t; savePrefs(); saveActive(); render(); },
  wgo: () => {
    const w = active.warm; audio();
    if (w.state === 'run') { w.remain = Math.max(0, w.endAt - Date.now()); w.endAt = null; w.state = 'pause'; }
    else { w.endAt = Date.now() + w.remain; w.state = 'run'; }
    saveActive(); render();
  },
  wskip: () => { const w = active.warm; if (w.state === 'run') w.remain = Math.max(0, w.endAt - Date.now()); w.endAt = null; w.state = 'done'; w.skipped = true; saveActive(); render(); },
  ctype: b => { active.cardio.type = b.dataset.t; saveActive(); render(); },
  cmin: b => { active.cardio.min = clamp(active.cardio.min + +b.dataset.d, 5, 600); saveActive(); render(); },
  swt: () => { const c = active.cardio; audio(); if (c.at) { c.acc += Date.now() - c.at; c.at = null; } else c.at = Date.now(); saveActive(); tick(); },
  swr: () => { active.cardio.acc = 0; active.cardio.at = null; saveActive(); tick(); },
  finish: () => finishSession(false),
  discard: () => ask('Discard this session?', 'Discard', () => { active = null; saveActive(); go({ n: 'week' }); }),
  /* settings */
  cday: b => { const f = b.dataset.v === 'fri'; prefs.week[0] = f ? 'rest' : 'cardio'; prefs.week[4] = f ? 'cardio' : 'rest'; savePrefs(); render(); },
  dayk: b => { prefs.week[+b.dataset.d] = b.dataset.k; savePrefs(); render(); },
  tpl: b => go({ n: 'tpl', k: b.dataset.k }),
  pstep: b => { const f = b.dataset.f; prefs[f] = clamp(prefs[f] + +b.dataset.d, f === 'rest' ? 15 : 0, f === 'rest' ? 600 : 7); savePrefs(); render(); },
  pwarm: b => { prefs.warmType = b.dataset.v; savePrefs(); render(); },
  punit: b => { prefs.unit = b.dataset.v; savePrefs(); render(); },
  export: () => {
    const blob = new Blob([JSON.stringify({ app: 'workout', v: 1, exported: new Date().toISOString(), data, prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workout-backup-${todayS()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  import: () => $('#file').click(),
  erase: () => ask('Erase all workout data?', 'Erase all', () => { data = cleanData(null); prefs = defPrefs(); active = null; ['data', 'prefs', 'active'].forEach(k => localStorage.removeItem(K[k])); weekOff = 0; toast('Erased'); go({ n: 'settings' }); }),
  /* template editor */
  tcty: b => { prefs.templates.cardio.type = b.dataset.t; savePrefs(); render(); },
  tcmin: b => { const t = prefs.templates.cardio; t.min = clamp(t.min + +b.dataset.d, 5, 600); savePrefs(); render(); },
  tstep: b => { const e = prefs.templates[view.k].ex[+b.dataset.i], f = b.dataset.f, d = +b.dataset.d; const cur = f === 'rest' ? (e.rest || prefs.rest) : e[f]; e[f] = clamp(cur + d, f === 'rest' ? 15 : 1, f === 'rest' ? 600 : f === 'sets' ? 12 : 999); if (f === 'rest' && e.rest === prefs.rest) e.rest = 0; savePrefs(); render(); },
  tflag: b => { const e = prefs.templates[view.k].ex[+b.dataset.i]; e[b.dataset.f] = !e[b.dataset.f]; savePrefs(); render(); },
  tmv: b => { const l = prefs.templates[view.k].ex, i = +b.dataset.i, j = i + +b.dataset.d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; savePrefs(); render(); },
  tdel: b => { prefs.templates[view.k].ex.splice(+b.dataset.i, 1); savePrefs(); render(); },
  tadd: () => { prefs.templates[view.k].ex.push(X('New exercise', 3, 10)); savePrefs(); render(); setTimeout(() => { const l = document.querySelectorAll('[data-in="tname"]'); const f = l[l.length - 1]; if (f) { f.focus(); f.select(); } }, 0); },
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
  else if (k === 'cdist') { active.cardio.dist = v; saveActive(); }
  else if (k === 'cnotes') { active.cardio.notes = v; saveActive(); }
  else if (k === 'tname') { prefs.templates[view.k].ex[+t.dataset.i].name = v.slice(0, 60) || 'Exercise'; savePrefs(); }
  else if (k === 'hdate') { const s = data.sessions.find(x => x.id === view.id); if (s && isDate(v)) { s.date = v; saveData(); } }
  else if (k === 'hname') { const s = data.sessions.find(x => x.id === view.id); if (s) { s.name = v.slice(0, 40) || s.name; saveData(); } }
  else if (k === 'hset') { const s = data.sessions.find(x => x.id === view.id); if (s) { s.ex[+t.dataset.e].sets[+t.dataset.s][t.dataset.k] = v === '' ? null : num(v, null); saveData(); } }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'file' || !e.target.files[0]) return;
  const f = e.target.files[0]; e.target.value = '';
  f.text().then(txt => {
    const j = JSON.parse(txt);
    if (!isObj(j) || !isObj(j.data)) throw 0;
    const d = cleanData(j.data), p = cleanPrefs(j.prefs);
    ask(`Replace everything with this backup (${d.sessions.length} sessions)?`, 'Import', () => { data = d; prefs = p; saveData(); savePrefs(); toast('Imported'); render(); }, false);
  }).catch(() => toast('Not a valid backup'));
});

/* ---------- boot ---------- */
if (active) view = { n: 'session' };
render();
window.__w = { get data() { return data; }, get prefs() { return prefs; }, get active() { return active; } }; // debugging aid
