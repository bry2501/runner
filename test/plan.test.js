const test = require('node:test'), assert = require('node:assert');
const { SESSIONS, TOTALS } = require('../plan.js');
const { Engine, Distance } = require('../engine.js');
const run = s => s.segs.filter(x => x.type === 'run' && x.dur).reduce((a, x) => a + x.dur, 0) / 60;
const get = id => SESSIONS.find(s => s.id === id);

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
