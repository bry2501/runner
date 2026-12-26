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

  const api = { Engine, Distance };
  if (typeof module !== 'undefined') module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : this);
