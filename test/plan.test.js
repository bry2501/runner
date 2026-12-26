const test = require('node:test'), assert = require('node:assert');
const { PROGRAMS, TOTALS } = require('../plan.js');
const SESSIONS = PROGRAMS[10].sessions, LONG = PROGRAMS[20].sessions;
const { Engine, Distance, timeline } = require('../engine.js');
const run = s => s.segs.filter(x => x.type === 'run' && x.dur).reduce((a, x) => a + x.dur, 0) / 60;
const get = id => SESSIONS.find(s => s.id === id);

// Weekly running minutes, with distance costed at the chart's own allowance.
const week = (ss, w) => ss.filter(s => s.week === w);
const km = ss => ss.flatMap(s => s.segs).reduce((a, x) => a + (x.km || 0), 0);
const timed = ss => ss.reduce((a, s) => a + run(s), 0);

test('20-week plan: even weeks are the chart', () => {
  assert.equal(LONG.length, 80);
  assert.equal(new Set([...SESSIONS, ...LONG].map(s => s.id)).size, 120);
  for (let w = 1; w <= 10; w++)
    assert.deepEqual(week(LONG, 2 * w).map(s => s.segs), week(SESSIONS, w).map(s => s.segs));
});
test('20-week plan: odd weeks fall between their neighbours, near halfway', () => {
  for (let w = 3; w < 20; w += 2) for (const day of ['tue', 'thu', 'sat']) {
    const [a, m, b] = [w - 1, w, w + 1].map(n => {
      const s = LONG.find(x => x.week === n && x.day === day); return [run(s), km([s])];
    });
    const tag = `week ${w} ${day}`;
    if (day !== 'sat' || (!a[1] && !b[1])) {
      assert.ok(m[0] >= a[0] && m[0] <= b[0], tag);
      assert.ok(Math.abs(m[0] - (a[0] + b[0]) / 2) <= 0.5, tag);
    } else if (a[1]) assert.equal(m[1], (a[1] + b[1]) / 2, tag);
  }
  assert.ok(timed(week(LONG, 1)) < timed(week(LONG, 2)));
});
test('20-week plan: longest unbroken timed run never drops on a distance-free Tuesday', () => {
  let best = 0;
  for (const s of LONG.filter(x => x.day === 'tue')) {
    const m = Math.max(...s.segs.filter(x => x.rounds && x.type === 'run').map(x => x.dur));
    assert.ok(m >= best, s.id); best = m;
  }
});
test('40 sessions with unique ids', () => {
  assert.equal(new Set(SESSIONS.map(s => s.id)).size, 40);
});
test("timed running agrees with the chart's weekly totals", () => {
  for (let w = 1; w <= 10; w++) {
    const ss = SESSIONS.filter(s => s.week === w);
    const mins = ss.reduce((a, s) => a + run(s), 0);
    const km = ss.flatMap(s => s.segs).reduce((a, x) => a + (x.km || 0), 0);
    if (!km) assert.equal(mins, TOTALS[w - 1]);
    else { // the remainder is the chart's allowance for the distance run
      const pace = (TOTALS[w - 1] - mins) / km;
      assert.ok(pace >= 4 && pace <= 9, `week ${w}: ${pace} min/km`);
    }
  }
});
test('steps match the chart', () => {
  assert.deepEqual(get('w2-sat').segs.map(s => s.type[0] + s.dur / 60),
    ['w4', 'w2', 'r2', 'w2', 'r2', 'w2', 'r2', 'r4', 'w4']);
  assert.equal(get('w5-thu').segs.at(-1).type, 'run');
  assert.deepEqual(get('w10-sat').segs, [{ type: 'run', km: 5 }]);
});
test('clock catches up over several steps and finishes', () => {
  const e = new Engine(get('w1-tue').segs);
  assert.equal(e.advance((300 + 180 + 10) * 1000), true);
  assert.equal(e.idx, 2); assert.equal(e.left, 50); assert.equal(e.runMs, 10000);
  e.advance(1e7);
  assert.ok(e.done); assert.equal(e.runMs, 300000);
});
test('distance steps wait for the runner', () => {
  const e = new Engine(get('w3-sat').segs);
  e.advance(4 * 60000 + 9e6);
  assert.equal(e.idx, 1); assert.equal(e.left, null);
  e.next(); assert.equal(e.idx, 2);
});
test('gps distance ignores jitter, bad fixes and jumps', () => {
  const d = new Distance(); let m = 0;
  for (let i = 0; i <= 100; i++) m += d.add(51 + i * 0.0001, 0, 5, i * 4000);
  assert.ok(Math.abs(m - 1112) < 5, String(m));
  assert.equal(d.add(51.01001, 0, 5, 401000), 0);
  assert.equal(d.add(51.02, 0, 80, 402000), 0);
  assert.equal(d.add(52, 0, 5, 403000), 0);
});
test('native timeline matches the clock for every session', () => {
  for (const s of [...SESSIONS, ...LONG]) {
    const { events, run } = timeline(s.segs, 0, 0, 0, 'done', true);
    const starts = l => l.filter(e => e.kind === 'hard' || e.kind === 'easy').map(e => e.at);
    const e = new Engine(s.segs), want = [0]; let t = 0;
    while (!e.done && e.seg.dur) { const d = e.seg.dur * 1000; e.advance(d); t += d; if (!e.done) want.push(t); }
    assert.deepEqual(starts(events), want, s.id);
    if (run) { assert.equal(run.at, t); assert.equal(run.after.at(-1).kind, 'done'); }
    else assert.deepEqual([events.at(-1).kind, events.at(-1).at], ['done', t]);
    for (const l of [events, run?.after || []]) assert.ok(l.every((x, i) => !i || x.at >= l[i - 1].at));
  }
});
test('native timeline resumes mid-step without repeating the cue', () => {
  const { events } = timeline(get('w1-tue').segs, 0, 290000, 0, 'done', false);
  assert.deepEqual(events.slice(0, 5).map(e => [e.at, e.kind]),
    [[0, 'label'], [7000, 'tick'], [8000, 'tick'], [9000, 'tick'], [10000, 'easy']]);
});
