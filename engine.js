// Workout clock. Driven by wall-clock deltas, so a throttled or sleeping page catches up.
(function (root) {
  class Engine {
    constructor(segs, state) {
      this.segs = segs;
      Object.assign(this, { idx: 0, ms: 0, runMs: 0, metres: 0, done: false }, state);
    }
    get seg() { return this.segs[this.idx]; }
    // Advance by dt ms. Returns true if the step changed (once, however many steps were crossed).
    advance(dt) {
      let moved = false;
      while (dt > 0 && !this.done) {
        const s = this.seg, left = s.dur ? s.dur * 1000 - this.ms : Infinity;
        const used = Math.min(dt, left);
        this.ms += used; dt -= used;
        if (s.type === 'run') this.runMs += used;
        if (used === left) { this.next(); moved = true; }
      }
      return moved;
    }
    next() {
      if (this.idx >= this.segs.length - 1) this.done = true;
      else { this.idx++; this.ms = 0; this.metres = 0; }
    }
    // Like a music player: restart the step, or go to the previous one if just begun.
    back() {
      if (this.ms < 3000 && this.idx > 0) this.idx--;
      this.ms = 0; this.metres = 0;
    }
    get left() { return this.seg.dur ? Math.max(0, Math.ceil(this.seg.dur - this.ms / 1000)) : null; }
    state() { const { idx, ms, runMs, metres } = this; return { idx, ms, runMs, metres }; }
  }

  // Sums GPS fixes into metres, ignoring poor fixes, standing jitter and impossible jumps.
  class Distance {
    constructor() { this.last = null; }
    add(lat, lon, acc, t) {
      if (acc > 35) return 0;
      const p = { lat, lon, t };
      if (!this.last) { this.last = p; return 0; }
      const r = Math.PI / 180, a = this.last;
      const h = Math.sin((lat - a.lat) * r / 2) ** 2 +
        Math.cos(lat * r) * Math.cos(a.lat * r) * Math.sin((lon - a.lon) * r / 2) ** 2;
      const d = 12742000 * Math.asin(Math.sqrt(h));
      if (d < Math.max(5, acc / 2)) return 0;
      if (d / Math.max(0.5, (t - a.t) / 1000) > 9) return 0;
      this.last = p;
      return d;
    }
  }

  const spoken = s => {
    const m = Math.floor(s / 60), r = s % 60, p = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
    return [m && p(m, 'minute'), r && p(r, 'second')].filter(Boolean).join(' ');
  };
  const stepName = x => x.name || { run: 'Run', walk: 'Walk', rest: 'Rest' }[x.type];
  const isHard = x => x.type === 'run' || x.type === 'move';
  function cueText(segs, i) {
    const x = segs[i], prev = segs[i - 1], next = segs[i + 1];
    let t = x.name || (prev?.type === x.type ? { run: 'Keep running', walk: 'Keep walking' }[x.type] : stepName(x));
    t += x.km ? ` ${x.km} kilometres` : `, ${spoken(x.dur)}`;
    if (x.rounds && isHard(x)) t += `. ${x.round} of ${x.rounds}`;
    if (x.type === 'rest' && next) t += `. Next, ${stepName(next)}`;
    return t;
  }
  // Everything the phone must sound from here on, for the native service that runs while the screen is locked.
  // A distance step has no known end, so what follows it is nested in run.after, timed from when it is reached.
  function timeline(segs, i, ms, metres, doneText, cueNow) {
    const events = [];
    let t = 0;
    const step = (n, cue) => events.push({ at: t, kind: cue ? (isHard(segs[n]) ? 'hard' : 'easy') : 'label',
      say: cue ? cueText(segs, n) : '', lasts: segs[n].km ? 0 : segs[n].dur * 1000 - ms,
      label: stepName(segs[n]) + (segs[n].rounds ? `, round ${segs[n].round} of ${segs[n].rounds}` : '') });
    if (i >= segs.length) return { events: [{ at: 0, kind: 'done', say: doneText, label: 'Session done', lasts: 0 }] };
    step(i, cueNow);
    for (; i < segs.length; i++, ms = 0) {
      const s = segs[i];
      if (s.km) return { events, run: { at: t, target: s.km * 1000, metres, after: timeline(segs, i + 1, 0, 0, doneText, true).events } };
      const left = s.dur * 1000 - ms;
      if (s.dur >= 240 && left > 60000) events.push({ at: t + left - 60000, kind: 'say', say: 'One minute left' });
      for (const b of [3000, 2000, 1000]) if (left >= b) events.push({ at: t + left - b, kind: 'tick' });
      t += left; ms = 0;
      if (segs[i + 1]) step(i + 1, true);
      else events.push({ at: t, kind: 'done', say: doneText, label: 'Session done', lasts: 0 });
    }
    return { events };
  }

  const api = { Engine, Distance, stepName, cueText, isHard, timeline };
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : this);
