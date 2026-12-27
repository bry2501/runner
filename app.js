{
const { PROGRAMS } = PLAN;
const ALL = Object.values(PROGRAMS).flatMap(p => p.sessions);
const $ = s => document.querySelector(s);
// Sessions are numbered within the week. The mon/tue/thu/sat keys only live on in saved progress.
const DAYS = { mon: 'Day 1', tue: 'Day 2', thu: 'Day 3', sat: 'Day 4' };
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
const kmOf = s => s.segs.find(x => x.km)?.km;
const total = s => s.segs.reduce((a, x) => a + (x.dur || 0), 0);
const kind = s => s.day === 'mon' ? 'str' : s.race ? 'race' : 'run';
const title = s => `Week ${s.week}, ${DAYS[s.day]}`;
const amount = x => x.km ? `${x.km} km` : clock(x.dur);
const words = x => {
  const m = Math.floor(x.dur / 60), r = x.dur % 60;
  return `${x.type} ${x.km ? `${x.km} km` : [m && `${m} min`, r && `${r} sec`].filter(Boolean).join(' ')}`;
};
const upper = t => t[0].toUpperCase() + t.slice(1);
// One line, for the plan list.
const brief = s => s.day === 'mon' ? `Strength, ${Math.round(total(s) / 60)} minutes` :
  kmOf(s) ? `Run ${kmOf(s)} km` : `Walk and run, ${Math.round(total(s) / 60)} minutes`;
// The whole session as a few plain instructions.
function lines(s) {
  const g = s.segs;
  if (s.day === 'mon') return [['Do twice', g.filter(x => x.type === 'move' && x.round === 1).map(x => x.name).join(', ')], ['Each one', '40 seconds, then rest 20 seconds']];
  if (g.length === 1) return [['Today is the day', upper(words(g[0]))]];
  const out = [[g[0].type === 'walk' ? 'Warm up' : 'Start', upper(words(g[0]))]];
  for (let i = 1; i < g.length - 1;) {
    const n = g[i].rounds;
    let j = i + 1;
    if (n) while (g[j].round === 1) j++;
    else while (j < g.length - 1 && !g[j].rounds) j++;
    out.push([n ? `Repeat ${n} times` : 'Then', upper(g.slice(i, j).map(words).join(', '))]);
    i = n ? i + n * (j - i) : j;
  }
  const z = g[g.length - 1];
  out.push([z.type === 'walk' ? 'Cool down' : 'Finish', upper(words(z))]);
  return out;
}
const steps = s => `<dl class="steps">${lines(s).map(([a, b]) => `<div class="${s.day === 'mon' ? 'str' : /run/i.test(b) ? 'run' : ''}"><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;

/* ---------- screens ---------- */
let tab = 'today';
const TICK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.5l4 4 8-9"/></svg>';
let openWeeks = new Set();

function choose() {
  return `<section class="hero full"><div class="wrap"><h1>From walking to running 5 km</h1>
    <p>Three runs and one strength day a week. The app tells you when to walk and when to run.</p>
    <h2 style="margin:28px 0 12px">How long do you want to take?</h2>
    <button class="big" data-a="follow" data-p="20">20 weeks<small>Gentler, builds up slowly</small></button>
    <button class="big" style="margin-top:12px" data-a="follow" data-p="10">10 weeks<small>Builds up twice as fast</small></button>
    <p style="margin-top:16px">You can change this later.</p></div></section>`;
}
function today() {
  if (!settings.program && !ALL.some(isDone)) return choose();
  const p = current(), s = nextSession(p), n = p.sessions.filter(isDone).length, all = p.sessions.length;
  if (!s) return `<section class="hero"><div class="wrap"><h1>You did it</h1><p>All ${all} sessions done, right up to 5 km. Open Plan to repeat any of them.</p></div></section>`;
  const doneToday = ALL.some(x => isDone(x) && new Date(log[x.id].at).toDateString() === new Date().toDateString());
  return `<section class="hero ${kind(s)}"><div class="wrap">
    <p>${doneToday ? 'Done for today. Next time:' : 'Your next session'}</p><h1>${title(s)}</h1>
    ${steps(s)}
    <button class="big" data-a="start" data-id="${s.id}">Start</button>
    <button class="link" data-a="tick" data-id="${s.id}">${s.day === 'mon' ? 'Skip or already did it' : 'I already did this'}</button>
  </div></section>
  <section class="wrap block"><div class="meter"><i style="width:${n / all * 100}%"></i></div>
    <p class="soft">${n} of ${all} sessions done</p></section>`;
}
function plan() {
  const p = current(), next = nextSession(p);
  return `<section class="wrap page"><h1>Your plan</h1>
    <div class="switch" role="group" aria-label="Plan length">${[10, 20].map(k =>
      `<button data-a="length" data-p="${k}" aria-pressed="${p.weeks === k}">${k} weeks</button>`).join('')}</div>
    <p class="soft">Take a rest day after Days 2, 3 and 4.</p>
    ${Array.from({ length: p.weeks }, (_, i) => {
      const w = i + 1, ss = p.sessions.filter(x => x.week === w), n = ss.filter(isDone).length;
      return `<details data-w="${w}" ${openWeeks.has(w) ? 'open' : ''}><summary><b>Week ${w}</b><span>${n === 4 ? 'Done' : n ? `${n} of 4 done` : ''}</span></summary>
        ${ss.map(x => `<div class="day ${x === next ? 'next' : ''}"><button data-a="open" data-id="${x.id}"><b>${DAYS[x.day]}</b>${brief(x)}</button>
          <button class="check" data-a="${isDone(x) ? 'untick' : 'tick'}" data-id="${x.id}" aria-pressed="${isDone(x)}" aria-label="${title(x)} done">${isDone(x) ? TICK : ''}</button></div>`).join('')}</details>`;
    }).join('')}</section>`;
}
function settingsView() {
  const opt = (k, a, b) => `<label class="opt"><span><b>${a}</b><small>${b}</small></span><input type="checkbox" id="set-${k}" data-set="${k}" ${settings[k] ? 'checked' : ''}></label>`;
  return `<section class="wrap page"><h1>Settings</h1>
    ${opt('voice', 'Voice', 'Says when to run and walk')}
    ${opt('beeps', 'Beeps', 'Counts down the last 3 seconds')}
    ${opt('vibrate', 'Vibration', cap ? 'Buzzes when you change pace' : 'Not available on iPhone')}
    ${opt('gps', 'GPS distance', 'Measures the kilometres on Day 4')}
    <button class="line" style="margin-top:22px" data-a="test">Test the sound</button>
    <p class="note">${cap ? 'You can lock your phone or use other apps during a session. The voice and beeps carry on.' : 'Keep the app open on screen while you train. If you lock the phone the clock stays right, but the phone may silence the cues. Tap Lock on the timer before putting the phone in a pocket.'}</p>
    <button class="line" data-a="reset">Clear all progress</button></section>`;
}
function render() {
  const view = $('#view');
  $('#tabs').hidden = !settings.program && !ALL.some(isDone);
  view.innerHTML = { today, plan, settings: settingsView }[tab]();
  document.querySelectorAll('#tabs button').forEach(b =>
    b.dataset.v === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}
const sheet = $('#sheet');
function show(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
function openSession(s) {
  const e = log[s.id];
  show(`<h2>${title(s)}</h2><p class="soft">${isDone(s) ? `Done ${new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : brief(s)}</p>
    ${steps(s)}
    ${s.day === 'mon' ? '<p class="soft">These exercises are a suggestion. Any strength routine you like is fine.</p>' : ''}
    <button class="big" data-a="start" data-id="${s.id}">${isDone(s) ? 'Do it again' : 'Start'}</button>
    <button class="line" data-a="${isDone(s) ? 'untick' : 'tick'}" data-id="${s.id}">${isDone(s) ? 'Mark as not done' : 'I already did this'}</button>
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
  toast(on ? 'Marked as done' : 'Marked as not done', () => mark(id, !!before?.on, before ? { run: before.run || 0, m: before.m || 0 } : {}));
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
function cue() { // rising = go harder, falling = ease off
  const { segs, idx } = P.eng, hard = isHard(segs[idx]);
  (hard ? [660, 880, 1100] : [660, 440]).forEach((f, i) => tone(f, i * 0.16, 0.22));
  buzz(hard ? [200, 80, 200, 80, 200] : [500]);
  say(cueText(segs, idx));
}

/* ---------- Android app ---------- */
// In the app, a native service owns sound, GPS and the notification, so they keep going with the screen locked.
// It is handed the whole timeline on every start, pause or skip; this page then only has to draw.
const cap = window.Capacitor?.isNativePlatform?.() ? window.Capacitor : null;
const native = (method, args = {}) => cap ? cap.nativePromise('Workout', method, args).catch(() => {}) : null;
const doneText = s => kind(s) === 'race' ? 'You ran 5 kilometres. Congratulations!' : 'Workout complete. Well done!';
function sendTimeline(cueNow) {
  const { voice, beeps, vibrate, gps } = settings, { segs, idx, ms, metres } = P.eng;
  native('run', { voice, beeps, vibrate, gps, title: title(P.s), ...timeline(segs, idx, ms, metres, doneText(P.s), cueNow) });
}
function onDistance(d) {
  if (!P || P.paused) return;
  loop();
  const eng = P?.eng; if (!eng?.seg.km) return;
  if (d.fix) P.gpsState = 'on';
  if (d.metres > eng.metres) eng.metres = d.metres;
  if (d.reachedAt) { // may have happened a while ago, while this page was asleep
    const over = Math.min(eng.ms, Math.max(0, Date.now() - d.reachedAt));
    eng.ms -= over; eng.runMs -= over; eng.next(); eng.advance(over);
    eng.done ? finish(true) : changed(true);
  } else tick();
}
if (cap) cap.addListener('Workout', 'distance', onDistance);
const catchUp = async () => { const d = cap && await native('state'); if (d) onDistance(d); };
// Android back button. False sends the app to the background, where a workout carries on.
window.appBack = () => {
  if (sheet.open) { sheet.close(); return true; }
  if (P) return false;
  if (!el.hidden) { actions.finished(); return true; }
  if (tab !== 'today') { tab = 'today'; render(); return true; }
  return false;
};

/* ---------- player ---------- */
let P = null; // {s, eng, paused, last, beeped, gps, gpsState, wake}
const el = $('#player');
const persist = () => P && save('active', { id: P.s.id, ...P.eng.state() });

function start(s, state) {
  if (sheet.open) sheet.close();
  P = { s, eng: new Engine(s.segs, state), paused: !!state, last: Date.now(), saved: 0, dist: new Distance(), gpsState: '' };
  if (!state) { follow(s.program); if (cap) sendTimeline(true); else { wakeAudio(); cue(); } }
  syncDevice(); draw(); persist();
  P.timer = setInterval(loop, 200);
}
function loop() {
  if (!P || P.paused) return;
  const now = Date.now(), dt = Math.max(0, now - P.last); P.last = now;
  const moved = P.eng.advance(dt);
  if (P.eng.done) return finish(true);
  if (moved) return changed(true);
  const x = P.eng.seg, left = P.eng.left;
  if (left !== P.beeped) {
    P.beeped = left;
    if (left && left <= 3 && !cap) tone(520);
    if (left === 60 && x.dur >= 240 && !cap) say('One minute left');
  }
  if (now - P.saved > 2000) { P.saved = now; persist(); }
  tick();
}
// auto: the clock moved on by itself, so the native timeline already covers it.
function changed(auto) {
  P.beeped = null; P.last = Date.now();
  if (!cap) cue(); else if (!auto) sendTimeline(true);
  syncDevice(); draw(); persist();
}
function pause(on) {
  loop(); if (!P) return;
  P.paused = on; P.last = Date.now();
  if (cap) on ? native('stop') : sendTimeline(false);
  else if (on) window.speechSynthesis?.cancel();
  else { wakeAudio(); P.dist.last = null; }
  syncDevice(); draw(); persist();
}
function draw() {
  const { s, eng, paused } = P, x = eng.seg, nx = eng.segs[eng.idx + 1];
  el.hidden = false; $('#view').inert = $('#tabs').inert = true;
  el.className = x.type;
  el.innerHTML = `<div class="top"><span>${title(s)}</span>${paused ? '' : '<button data-a="lock">Lock</button>'}</div>
    <div class="mid"><h2>${paused ? 'Paused' : stepName(x)}</h2>
      <div class="time" role="timer"></div>
      <p class="sub gps" ${x.km ? '' : 'hidden'}></p>
      <p class="sub">${paused ? stepName(x) : nx ? `Then ${stepName(nx).toLowerCase()} ${amount(nx)}` : 'Last step'}</p></div>
    <p class="left"></p><div class="meter"><i></i></div>
    ${paused ? `<button class="big" data-a="pause">Resume</button>
      <div class="ctl"><button data-a="back">Previous step</button><button data-a="skip">Skip step</button><button data-a="end">End</button></div>` :
    `${x.km ? `<button class="big" data-a="skip">I've run ${x.km} km</button>` : ''}
      <button class="big ${x.km ? 'second' : ''}" data-a="pause">Pause</button>`}`;
  if (P.locked) actions.lock(); // a new step must not drop the touch lock
  tick();
}
function tick() {
  const { eng } = P, x = eng.seg;
  el.querySelector('.time').textContent = clock(x.dur ? eng.left : eng.ms / 1000);
  if (x.km) el.querySelector('.gps').textContent = eng.metres || P.gpsState === 'on' ?
    `${(eng.metres / 1000).toFixed(2)} of ${x.km} km` : `Run ${x.km} km, then tap the button`;
  const share = x.dur ? eng.ms / x.dur / 1000 : Math.min(1, eng.metres / x.km / 1000);
  const size = y => y.dur || y.km * 480, sum = a => a.reduce((n, y) => n + size(y), 0);
  el.querySelector('.meter i').style.width = (sum(eng.segs.slice(0, eng.idx)) + share * size(x)) / sum(eng.segs) * 100 + '%';
  el.querySelector('.left').textContent = x.rounds ? `Round ${x.round} of ${x.rounds}` : `Step ${eng.idx + 1} of ${eng.segs.length}`;
}
// Screen wake lock and GPS follow the player state.
async function syncDevice() {
  const me = P, on = P && !P.paused;
  if (cap) return native('awake', { on: !!on });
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
function go() { if (P.paused && !cap) wakeAudio(); P.paused = false; changed(); }
function skip() { P.eng.next(); P.eng.done ? finish() : changed(); }
function close(keepSound) {
  if (cap) { native('awake', { on: false }); if (!keepSound) native('stop'); }
  clearInterval(P.timer); stopGps(P); P.wake?.release(); P = null; save('active', null);
  el.hidden = true; $('#view').inert = $('#tabs').inert = false;
}
function complete(keepSound) {
  const { s, eng } = P, run = Math.round(eng.runMs / 1000);
  close(keepSound); mark(s.id, true, { run });
  return { s, run };
}
function finish(auto) {
  const { s, run } = complete(true);
  if (cap) { if (!auto) native('run', { ...settings, title: title(s), ...timeline([], 0, 0, 0, doneText(s)) }); }
  else {
    [660, 880, 1100, 1320].forEach((f, i) => tone(f, i * 0.15, 0.3)); buzz([300, 100, 300, 100, 600]);
    say(doneText(s));
  }
  const n = nextSession(), { sessions } = current(), done = sessions.filter(isDone).length;
  tab = 'today'; render();
  el.className = 'end'; el.hidden = false; $('#view').inert = $('#tabs').inert = true;
  el.innerHTML = `<div class="mid"><h2>${kind(s) === 'race' ? 'You ran 5k' : 'Session done'}</h2>
    <div class="time">${run ? clock(run) : done}</div>
    <p class="sub">${run ? 'minutes of running' : `sessions done out of ${sessions.length}`}</p>
    <p class="sub">${title(s)} is marked as done.${n ? ` Next: ${title(n)}.` : ''}</p></div>
    <button class="big" data-a="finished">Done</button>`;
}

/* ---------- actions ---------- */
let holdT;
const actions = {
  tab: b => { tab = b.dataset.v; openWeeks = new Set([nextSession()?.week]); render(); scrollTo(0, 0); },
  follow: b => { follow(b.dataset.p); tab = 'today'; render(); scrollTo(0, 0); },
  length: b => { follow(b.dataset.p); openWeeks = new Set([nextSession()?.week]); render(); },
  open: b => openSession(byId[b.dataset.id]),
  close: () => sheet.close(),
  start: async b => {
    const s = byId[b.dataset.id];
    if (cap) { b.disabled = true; await native('prepare', { location: !!kmOf(s) && settings.gps }); }
    start(s);
  },
  tick: b => { if (sheet.open) sheet.close(); setTick(b.dataset.id, true); },
  untick: b => { if (sheet.open) sheet.close(); setTick(b.dataset.id, false); },
  undo: () => { undo?.(); $('#toast').hidden = true; },
  test: () => {
    if (cap) return native('run', { ...settings, title: 'Sound test', events: [{ at: 0, kind: 'hard', say: 'Run, 2 minutes', label: 'Sound test', lasts: 0 }, { at: 7000, kind: 'end' }] });
    wakeAudio(); [660, 880, 1100].forEach((f, i) => tone(f, i * 0.16, 0.22)); buzz(300); say('Run, 2 minutes'); },
  reset: () => show(`<h2>Clear all progress?</h2><p class="soft">Every ticked day in both plans goes back to not done.</p>
    <button class="line" data-a="resetyes">Clear progress</button><button class="line" data-a="close">Keep it</button>`),
  resetyes: () => {
    const old = structuredClone(log);
    for (const id in log) log[id] = { on: false, at: Date.now() };
    save('log', log); push(); sheet.close(); render();
    toast('Progress cleared', () => { for (const id in old) log[id] = { ...old[id], at: Date.now() }; save('log', log); push(); render(); });
  },
  pause: () => pause(!P.paused),
  // Jumping from the paused screen starts the new step straight away.
  back: () => { loop(); if (P) { P.eng.back(); go(); } },
  skip: () => { loop(); if (P) { P.eng.next(); P.eng.done ? finish() : go(); } },
  end: () => {
    pause(true); if (!P) return;
    show(`<h2>End this session?</h2><p class="soft">It is paused where you left it.</p>
      <button class="big" data-a="resume">Keep going</button>
      <button class="line" data-a="endsave">End and mark as done</button>
      <button class="line" data-a="endquit">End without marking it done</button>`);
  },
  resume: () => { sheet.close(); pause(false); },
  endsave: () => { sheet.close(); complete(); toast('Marked as done'); },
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
document.addEventListener('toggle', e => {
  const w = +e.target.dataset?.w; if (w) openWeeks[e.target.open ? 'add' : 'delete'](w);
}, true);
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
  if (document.visibilityState === 'visible') { if (P && !P.paused && cap) catchUp(); else if (P && !P.paused) { wakeAudio(); loop(); if (P) syncDevice(); } else if (!P && el.hidden && !sheet.open) render(); }
});
addEventListener('pagehide', persist);

/* ---------- boot ---------- */
render();
const active = load('active', null);
if (active && byId[active.id] && byId[active.id].segs[active.idx]) {
  const { id, ...state } = active; start(byId[id], state); // reopens paused
}
connect();
if (cap) native('stop');
if ('serviceWorker' in navigator && !window.claude && !cap) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch?.(() => {});
}
