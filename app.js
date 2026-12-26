{
const { PROGRAMS } = PLAN;
const ALL = Object.values(PROGRAMS).flatMap(p => p.sessions);
const $ = s => document.querySelector(s);
const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const WEEKDAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const byId = Object.fromEntries(ALL.map(s => [s.id, s]));

/* ---------- storage ---------- */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('5k-' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('5k-' + k, JSON.stringify(v)); } catch {} };
const settings = { voice: true, beeps: true, vibrate: true, gps: true, ...load('settings', {}) };
// log[id] = {on, at, run, m}: `at` is when it was ticked or unticked, so two devices merge by latest.
let log = load('log', {});
const isDone = s => !!log[s.id]?.on;
// The plan the Today tab follows: the chosen one, else the one most recently trained on.
function current() {
  const last = ALL.filter(isDone).sort((a, b) => log[b.id].at - log[a.id].at)[0];
  return PROGRAMS[settings.program] || PROGRAMS[last?.program] || PROGRAMS[10];
}
function follow(key) { settings.program = key; save('settings', settings); }
let cloud = null; // set when running as a Claude artifact

function mark(id, on, extra = {}) {
  log[id] = { on, at: Date.now(), ...extra };
  save('log', log); push(); render();
}
function merge(other) {
  let mineNewer = false;
  for (const id in byId) {
    const a = log[id], b = other?.[id];
    if (b && typeof b.at === 'number' && (!a || b.at > a.at)) log[id] = { ...b };
    else if (a && (!b || a.at > b.at)) mineNewer = true;
  }
  save('log', log);
  return mineNewer;
}
let writing = false, dirty = false;
async function push() {
  if (!cloud) return;
  if (writing) { dirty = true; return; }
  writing = true;
  try { await cloud.set({ log: JSON.parse(JSON.stringify(log)) }); } catch {}
  writing = false;
  if (dirty) { dirty = false; push(); }
}
async function connect() {
  if (!window.claude?.use) return;
  try {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    const id = await user?.id();
    if (!db || !id) return;
    const doc = db.doc(`data/users/${id}/progress`);
    doc.onSnapshot(snap => {
      const newer = merge(snap.exists ? snap.data().log : null);
      if (snap.metadata?.fromCache) return render();
      cloud = doc;
      if (newer) push();
      render();
    }, () => {});
  } catch {}
}

/* ---------- plan helpers ---------- */
// Next = first unticked session after the furthest one done, so a skipped day never blocks you.
function nextSession({ sessions } = current()) {
  const last = sessions.findLastIndex(isDone);
  return sessions.slice(last + 1).find(s => !isDone(s)) || sessions.find(s => !isDone(s));
}
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const spoken = s => {
  const m = Math.floor(s / 60), r = s % 60, p = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  return [m && p(m, 'minute'), r && p(r, 'second')].filter(Boolean).join(' ');
};
const kmOf = s => s.segs.find(x => x.km)?.km;
const total = s => s.segs.reduce((a, x) => a + (x.dur || 0), 0);
const mins = s => +(s / 60).toFixed(1);
const label = s => kmOf(s) ? `${kmOf(s)} km` : `${Math.round(total(s) / 60)} min`;
const kind = s => s.day === 'mon' ? 'str' : s.race ? 'race' : 'run';
const title = s => kind(s) === 'race' ? 'Your 5k' : `Week ${s.week}, ${DAYS[s.day]}`;
const stepName = x => x.name || { run: 'Run', walk: 'Walk', rest: 'Rest' }[x.type];
const amount = x => x.km ? `${x.km} km` : clock(x.dur);
function summary(s) {
  const t = total(s), km = kmOf(s);
  if (s.day === 'mon') return `Strength and conditioning, ${mins(t).toFixed(0)} minutes`;
  if (km) return t ? `${km} km run, plus ${mins(t)} minutes to warm up and cool down` : 'Run 5 km without stopping';
  const run = s.segs.reduce((a, x) => a + (x.type === 'run' ? x.dur : 0), 0);
  return `${mins(t)} minutes, ${mins(run)} of them running`;
}
const bars = s => `<div class="bars" aria-hidden="true">${s.segs.map(x =>
  `<i class="${x.type}" style="flex-grow:${x.dur || x.km * 480}"></i>`).join('')}</div>`;
function steps(s) {
  const out = [];
  for (let i = 0; i < s.segs.length; i++) {
    const x = s.segs[i];
    if (s.day === 'mon') { if (x.type === 'move' && x.round === 1) out.push([x.name, clock(x.dur)]); continue; }
    if (x.rounds) {
      const n = s.segs.slice(i).findIndex(y => y.round !== 1), group = s.segs.slice(i, i + n);
      out.push([`${x.rounds} rounds`, group.map(y => `${stepName(y).toLowerCase()} ${amount(y)}`).join(', ')]);
      i += x.rounds * n - 1;
    } else out.push([stepName(x), amount(x)]);
  }
  return `<ul class="steps">${out.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('')}</ul>` +
    (s.day === 'mon' ? `<p class="note">Two rounds, 20 seconds rest between moves. The original plan only says "strength and conditioning", so this circuit is a suggestion. Do your own routine and tick the day off if you prefer.</p>` : '');
}

/* ---------- screens ---------- */
let tab = 'today';
const TICK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.5l4 4 8-9"/></svg>';
function cells(p, week, next) {
  return ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => {
    const s = byId[`${p.prefix}w${week}-${d}`];
    if (!s) return '<span class="rest-d" title="Rest day"></span>';
    const done = isDone(s);
    return `<button class="cell ${kind(s)} ${done ? 'done' : ''} ${s === next ? 'next' : ''}" data-a="open" data-id="${s.id}"
      aria-label="Week ${week} ${DAYS[d]}, ${d === 'mon' ? 'strength' : label(s)}${done ? ', done' : ''}">${done ? TICK : ''}${d === 'mon' ? (done ? '' : 'Str.') : label(s)}</button>`;
  }).join('');
}
const HEAD = '<span>Mon</span><span>Tue</span><span></span><span>Thu</span><span></span><span>Sat</span><span></span>';

function today() {
  const p = current(), s = nextSession(p), n = p.sessions.filter(isDone).length, all = p.sessions.length;
  const runMin = Math.round(p.sessions.reduce((a, x) => a + (isDone(x) && log[x.id].run || 0), 0) / 60);
  if (!s) return `<section class="hero"><div class="wrap"><h1>You did it</h1><p>All ${all} sessions done, right up to 5 km. Repeat any week from the ${p.weeks} weeks tab to keep going.</p></div></section>`;
  const wd = WEEKDAY[new Date().getDay()];
  const doneToday = Object.entries(log).some(([id, e]) => byId[id] && e.on && new Date(e.at).toDateString() === new Date().toDateString());
  const when = doneToday ? 'Done for today. Next up' : !n ? 'Start here' :
    wd === s.day ? 'Today' : ['wed', 'fri', 'sun'].includes(wd) ? 'Rest day today. Next up' : 'Next up';
  return `<section class="hero ${kind(s)}"><div class="wrap">
    <p>${when}</p><h1>${title(s)}</h1><p>${summary(s)}</p>
    ${bars(s)}
    ${kind(s) === 'run' ? '<p class="key"><span>Run</span><span class="w">Walk</span></p>' : ''}
    <button class="big" data-a="start" data-id="${s.id}">Start</button>
    <button class="link" data-a="open" data-id="${s.id}">See steps or tick off</button>
  </div></section>
  <section class="wrap block"><h2>Week ${s.week} of ${p.weeks}</h2>
    <div class="row nowk head">${HEAD}</div><div class="row nowk">${cells(p, s.week, s)}</div></section>
  <section class="wrap block"><h2>${n} of ${all} sessions done</h2>
    <div class="meter"><i style="width:${n / all * 100}%"></i></div>
    <p class="soft">${runMin ? `${runMin} minutes of running so far` : 'Running minutes add up here as you go'}</p></section>`;
}
function plan(p) {
  const next = nextSession(p), on = p === current();
  return `<section class="wrap page"><h1>${p.weeks} weeks to 5k</h1>
    ${p.weeks === 20 ? '<p class="soft intro">The same plan, building up half as fast. Even weeks are the 10-week plan, odd weeks are a step halfway in between.</p>' : ''}
    ${on ? '<p class="intro"><b>You are following this plan.</b></p>' : `<button class="big intro" data-a="follow" data-p="${p.key}">Follow this plan</button>`}
    <p class="soft intro">Tap a day to see it, start it or tick it off. Amber strips are rest days.</p>
    <div class="row head"><span></span>${HEAD}</div>
    ${Array.from({ length: p.weeks }, (_, i) => `<div class="row"><b>${i + 1}</b>${cells(p, i + 1, next)}</div>`).join('')}</section>`;
}
function settingsView() {
  const opt = (k, a, b) => `<label class="opt"><span><b>${a}</b><small>${b}</small></span><input type="checkbox" id="set-${k}" data-set="${k}" ${settings[k] ? 'checked' : ''}></label>`;
  return `<section class="wrap page"><h1>Settings</h1>
    ${opt('voice', 'Voice', 'Says when to run and walk')}
    ${opt('beeps', 'Beeps', 'Counts down the last 3 seconds')}
    ${opt('vibrate', 'Vibration', 'Not available on iPhone')}
    ${opt('gps', 'GPS distance', 'Measures the Saturday kilometres')}
    <button class="line" style="margin-top:22px" data-a="test">Test the sound</button>
    <p class="note">Keep the app open on screen while you train. If you lock the phone the clock stays right, but the phone may silence the cues. Use the Lock button to stop pocket taps.</p>
    <button class="line" data-a="reset">Clear all progress</button></section>`;
}
function render() {
  $('#view').innerHTML = { today, plan10: () => plan(PROGRAMS[10]), plan20: () => plan(PROGRAMS[20]), settings: settingsView }[tab]();
  document.querySelectorAll('#tabs button').forEach(b =>
    b.dataset.v === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}
const sheet = $('#sheet');
function show(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
function openSession(s) {
  const e = log[s.id];
  show(`<h2>${title(s)}</h2><p class="soft">${isDone(s) ? `Done ${new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : summary(s)}</p>
    ${steps(s)}
    <button class="big" data-a="start" data-id="${s.id}">${isDone(s) ? 'Do it again' : 'Start'}</button>
    <button class="line" data-a="${isDone(s) ? 'untick' : 'tick'}" data-id="${s.id}">${isDone(s) ? 'Mark as not done' : 'Tick off as done'}</button>
    <button class="line" data-a="close">Close</button>`);
}
let toastT, undo;
function toast(msg, fn) {
  undo = fn; const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  if (fn) { const b = document.createElement('button'); b.textContent = 'Undo'; b.dataset.a = 'undo'; t.append(b); }
  else t.append(' ');
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 6000);
}
function setTick(id, on) {
  const before = log[id];
  mark(id, on);
  toast(on ? 'Ticked off' : 'Marked as not done', () => mark(id, !!before?.on, before ? { run: before.run || 0, m: before.m || 0 } : {}));
}

/* ---------- sound ---------- */
let ac;
function wakeAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'transient'; // play over music on iOS
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state !== 'running') ac.resume().catch(() => {});
  } catch {}
}
function tone(freq, at = 0, len = 0.14) {
  if (!settings.beeps || !ac) return;
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
  o.type = 'triangle'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len);
}
function say(text) {
  if (!settings.voice || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB';
  speechSynthesis.speak(u);
}
function buzz(p) { if (settings.vibrate) try { navigator.vibrate?.(p); } catch {} }
function cue(x) { // rising = go harder, falling = ease off
  const hard = x.type === 'run' || x.type === 'move';
  (hard ? [660, 880, 1100] : [660, 440]).forEach((f, i) => tone(f, i * 0.16, 0.22));
  buzz(hard ? [200, 80, 200, 80, 200] : [500]);
  const prev = P.eng.segs[P.eng.idx - 1];
  let t = x.name || (prev?.type === x.type ? { run: 'Keep running', walk: 'Keep walking' }[x.type] : stepName(x));
  t += x.km ? ` ${x.km} kilometres` : `, ${spoken(x.dur)}`;
  if (x.rounds && hard) t += `. ${x.round} of ${x.rounds}`;
  if (x.type === 'rest' && P.eng.segs[P.eng.idx + 1]) t += `. Next, ${stepName(P.eng.segs[P.eng.idx + 1])}`;
  say(t);
}

/* ---------- player ---------- */
let P = null; // {s, eng, paused, last, beeped, gps, gpsState, wake}
const el = $('#player');
const persist = () => P && save('active', { id: P.s.id, ...P.eng.state() });

function start(s, state) {
  if (sheet.open) sheet.close();
  P = { s, eng: new Engine(s.segs, state), paused: !!state, last: Date.now(), saved: 0, dist: new Distance(), gpsState: '' };
  if (!state) { follow(s.program); wakeAudio(); cue(P.eng.seg); }
  syncDevice(); draw(); persist();
  P.timer = setInterval(loop, 200);
}
function loop() {
  if (!P || P.paused) return;
  const now = Date.now(), dt = Math.max(0, now - P.last); P.last = now;
  const moved = P.eng.advance(dt);
  if (P.eng.done) return finish();
  if (moved) return changed();
  const x = P.eng.seg, left = P.eng.left;
  if (left !== P.beeped) {
    P.beeped = left;
    if (left && left <= 3) tone(520);
    if (left === 60 && x.dur >= 240) say('One minute left');
  }
  if (now - P.saved > 2000) { P.saved = now; persist(); }
  tick();
}
function changed() { P.beeped = null; P.last = Date.now(); cue(P.eng.seg); syncDevice(); draw(); persist(); }
function pause(on) {
  loop(); if (!P) return;
  P.paused = on; P.last = Date.now();
  if (on) window.speechSynthesis?.cancel(); else { wakeAudio(); P.dist.last = null; }
  syncDevice(); draw(); persist();
}
function draw() {
  const { s, eng, paused } = P, x = eng.seg, nx = eng.segs[eng.idx + 1];
  el.hidden = false; $('#view').inert = $('#tabs').inert = true;
  el.className = x.type;
  el.innerHTML = `<div class="top"><button data-a="end">End</button><span>${title(s)}</span><button data-a="lock">Lock</button></div>
    <div class="mid"><h2>${stepName(x)}${x.km ? ` ${x.km} km` : ''}</h2>
      <div class="time" role="timer"></div>
      <p class="sub">${x.rounds ? `Round ${x.round} of ${x.rounds}` : ''}</p>
      <p class="sub">${nx ? `Next: ${stepName(nx).toLowerCase()} ${amount(nx)}` : 'Last one'}</p></div>
    ${bars(s)}<p class="left" style="text-align:center"></p>
    ${x.km ? `<button class="big finish" data-a="skip">I've run ${x.km} km</button>` : ''}
    <div class="ctl"><button data-a="back">Back</button>
      <button class="main" data-a="pause">${paused ? 'Resume' : 'Pause'}</button>
      <button data-a="skip">Skip</button></div>`;
  if (P.locked) actions.lock(); // a new step must not drop the touch lock
  tick();
}
function tick() {
  const { eng } = P, x = eng.seg;
  el.querySelector('.time').textContent = clock(x.dur ? eng.left : eng.ms / 1000);
  if (x.km) el.querySelector('.sub').textContent =
    P.paused ? `Paused${eng.metres ? ` at ${(eng.metres / 1000).toFixed(2)} km` : ''}` :
    P.gpsState === 'on' ? `${(eng.metres / 1000).toFixed(2)} km covered` :
    P.gpsState === 'wait' ? 'Finding GPS' : 'No GPS. Tap below when you finish';
  el.querySelectorAll('.bars i').forEach((b, i) => {
    const f = i < eng.idx ? 1 : i > eng.idx ? 0 : x.dur ? eng.ms / x.dur / 1000 : Math.min(1, eng.metres / x.km / 1000);
    b.style.setProperty('--p', f * 100 + '%');
  });
  const rest = eng.segs.slice(eng.idx).reduce((a, y) => a + (y.dur || 0), 0) - (x.dur ? eng.ms / 1000 : 0);
  el.querySelector('.left').textContent = eng.segs.slice(eng.idx).some(y => y.km) ? '' : `${clock(Math.ceil(rest))} left in total`;
}
// Screen wake lock and GPS follow the player state.
async function syncDevice() {
  const me = P, on = P && !P.paused;
  if (on && P.eng.seg.km && settings.gps && navigator.geolocation) {
    if (P.gps == null) {
      P.gpsState = 'wait';
      P.gps = navigator.geolocation.watchPosition(({ coords: c, timestamp }) => {
        if (P !== me || P.paused || !P.eng.seg.km) return;
        const good = c.accuracy <= 35;
        if (good) P.gpsState = 'on';
        const before = Math.floor(P.eng.metres / 1000);
        P.eng.metres += P.dist.add(c.latitude, c.longitude, c.accuracy, timestamp);
        const km = Math.floor(P.eng.metres / 1000);
        if (P.eng.metres >= P.eng.seg.km * 1000) skip();
        else if (km > before) { tone(880); say(`${km} kilometre${km > 1 ? 's' : ''}`); }
      }, e => { if (P === me && (e.code === 1 || P.gpsState !== 'on')) { P.gpsState = 'off'; } },
      { enableHighAccuracy: true, maximumAge: 0 });
    }
  } else stopGps(P);
  if (on && document.visibilityState === 'visible' && !P.wake) {
    try {
      const w = await navigator.wakeLock.request('screen');
      if (P !== me || P.paused || P.wake) return w.release();
      P.wake = w; w.addEventListener('release', () => { if (me.wake === w) me.wake = null; });
    } catch {}
  } else if (P && !on) { P.wake?.release(); P.wake = null; }
}
function stopGps(p) { if (p?.gps != null) { navigator.geolocation.clearWatch(p.gps); p.gps = null; p.gpsState = ''; p.dist.last = null; } }
function skip() { P.eng.next(); P.eng.done ? finish() : changed(); }
function close() {
  clearInterval(P.timer); stopGps(P); P.wake?.release(); P = null; save('active', null);
  el.hidden = true; $('#view').inert = $('#tabs').inert = false;
}
function complete() {
  const { s, eng } = P, run = Math.round(eng.runMs / 1000);
  close(); mark(s.id, true, { run });
  return { s, run };
}
function finish() {
  const { s, run } = complete();
  [660, 880, 1100, 1320].forEach((f, i) => tone(f, i * 0.15, 0.3)); buzz([300, 100, 300, 100, 600]);
  say(kind(s) === 'race' ? 'You ran 5 kilometres. Congratulations!' : 'Workout complete. Well done!');
  const n = nextSession(), { sessions } = current(), done = sessions.filter(isDone).length;
  tab = 'today'; render();
  el.className = 'end'; el.hidden = false; $('#view').inert = $('#tabs').inert = true;
  el.innerHTML = `<div class="mid"><h2>${kind(s) === 'race' ? 'You ran 5k' : 'Session done'}</h2>
    <div class="time">${run ? clock(run) : done}</div>
    <p class="sub">${run ? 'minutes of running' : 'sessions done out of ${sessions.length}'}</p>
    <p class="sub">${title(s)} is ticked off.${n ? ` Next: ${title(n)}.` : ''}</p></div>
    <button class="big" data-a="finished">Done</button>`;
}

/* ---------- actions ---------- */
let holdT;
const actions = {
  tab: b => { tab = b.dataset.v; render(); scrollTo(0, 0); },
  follow: b => { follow(b.dataset.p); tab = 'today'; render(); scrollTo(0, 0); },
  open: b => openSession(byId[b.dataset.id]),
  close: () => sheet.close(),
  start: b => start(byId[b.dataset.id]),
  tick: b => { sheet.close(); setTick(b.dataset.id, true); },
  untick: b => { sheet.close(); setTick(b.dataset.id, false); },
  undo: () => { undo?.(); $('#toast').hidden = true; },
  test: () => { wakeAudio(); [660, 880, 1100].forEach((f, i) => tone(f, i * 0.16, 0.22)); buzz(300); say('Run, 2 minutes'); },
  reset: () => show(`<h2>Clear all progress?</h2><p class="soft">Every ticked day in both plans goes back to not done.</p>
    <button class="line" data-a="resetyes">Clear progress</button><button class="line" data-a="close">Keep it</button>`),
  resetyes: () => {
    const old = structuredClone(log);
    for (const id in log) log[id] = { on: false, at: Date.now() };
    save('log', log); push(); sheet.close(); render();
    toast('Progress cleared', () => { for (const id in old) log[id] = { ...old[id], at: Date.now() }; save('log', log); push(); render(); });
  },
  pause: () => pause(!P.paused),
  back: () => { loop(); if (P) { P.eng.back(); changed(); } },
  skip: () => { loop(); if (P) skip(); },
  end: () => {
    pause(true); if (!P) return;
    show(`<h2>End this session?</h2><p class="soft">It is paused where you left it.</p>
      <button class="big" data-a="resume">Keep going</button>
      <button class="line" data-a="endsave">End and tick off as done</button>
      <button class="line" data-a="endquit">End without ticking off</button>`);
  },
  resume: () => { sheet.close(); pause(false); },
  endsave: () => { sheet.close(); complete(); toast('Ticked off'); },
  endquit: () => { sheet.close(); close(); render(); },
  finished: () => { el.hidden = true; $('#view').inert = $('#tabs').inert = false; scrollTo(0, 0); },
  lock: () => {
    const d = document.createElement('div'); d.className = 'lock';
    d.innerHTML = '<button data-hold>Hold to unlock</button>';
    [...el.children].forEach(c => c.inert = true); el.append(d);
    P.locked = true;
  },
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a](b);
});
document.addEventListener('change', e => {
  const k = e.target.dataset?.set; if (k) { settings[k] = e.target.checked; save('settings', settings); }
});
const unlock = () => { P && (P.locked = false); el.querySelector('.lock')?.remove(); [...el.children].forEach(c => c.inert = false); };
const hold = b => { b.classList.add('held'); clearTimeout(holdT); holdT = setTimeout(unlock, 1000); };
const unhold = () => { clearTimeout(holdT); $('[data-hold]')?.classList.remove('held'); };
document.addEventListener('pointerdown', e => { const b = e.target.closest('[data-hold]'); if (b) hold(b); });
document.addEventListener('keydown', e => { if (!e.repeat && e.target.dataset?.hold != null && ' Enter'.includes(e.key)) hold(e.target); });
for (const t of ['pointerup', 'pointercancel', 'keyup']) document.addEventListener(t, unhold);
document.addEventListener('contextmenu', e => { if (e.target.closest('#player')) e.preventDefault(); });
document.addEventListener('visibilitychange', () => {
  persist();
  if (document.visibilityState === 'visible') { if (P && !P.paused) { wakeAudio(); loop(); if (P) syncDevice(); } else if (!P && el.hidden && !sheet.open) render(); }
});
addEventListener('pagehide', persist);

/* ---------- boot ---------- */
render();
const active = load('active', null);
if (active && byId[active.id] && byId[active.id].segs[active.idx]) {
  const { id, ...state } = active; start(byId[id], state); // reopens paused
}
connect();
if ('serviceWorker' in navigator && !window.claude) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch?.(() => {});
}
