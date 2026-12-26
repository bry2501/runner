// The 10-week schedule, transcribed from the "10 week 'beginner to 5k' training plan" chart.
// Notation: "4W" = 4 min walk, "4R" = 4 min run, "5x2:30W/1:30R" = 5 rounds, "2km" = run that distance.
(function (root) {
  const CHART = [
    // Tuesday                  Thursday                   Saturday                  approx. run total (min)
    ['5W 5x3W/1R 5W',           '5W 5x3W/1R 5W',           '5W 5x2:30W/1:30R 5W',    17.5],
    ['4W 5x2:30W/1:30R 4W',     '4W 5x2W/2R 4W',           '4W 3x2W/2R 1x4R 4W',     27.5],
    ['4W 5x2W/2R 4W',           '4W 6x2W/2R 4W',           '4W 1km 4W',              30],
    ['4W 6x2W/2R 4W',           '4W 6x1:30W/2:30R 4W',     '4W 2km 4W',              40],
    ['4W 7x2W/2R 4W',           '4W 6x1:30W/2:30R 4R',     '4W 2.5km 4W',            49],
    ['4R 6x1:30W/2:30R 4W',     '4R 6x1W/3R 4W',           '4W 3km 4W',              58],
    ['4R 7x1W/3R 4W',           '4R 6x1W/4R 4W',           '4W 3.5km 4W',            73],
    ['5R 4x1W/5R 5W',           '5R 4x1W/6R 5W',           '4W 4km 4W',              86],
    ['5R 5x1W/6R 5W',           '5R 4x1W/7R 5W',           '4R 4km 4W',              90],
    ['5R 5x1W/7R 5W',           '5R 3x1W/10R 5W',          '5km',                    103],
  ];

  // The 20-week version. Even weeks are the chart's own weeks (week 2k = chart week k). These are the
  // odd weeks: each sits halfway, in running time or distance, between the chart weeks around it.
  // Week 1 is a gentler lead-in to chart week 1.
  const HALFWAY = [
    ['5W 5x3:15W/0:45R 5W',     '5W 5x3:15W/0:45R 5W',     '5W 5x3W/1R 5W'],
    ['5W 5x2:45W/1:15R 5W',     '5W 5x2:30W/1:30R 5W',     '5W 5x2:15W/1:45R 5W'],
    ['4W 5x2:15W/1:45R 4W',     '4W 5x2W/2R 1x1W/1R 4W',   '4W 2x2W/5R 4W'],
    ['4W 5x2W/2R 1x1W/1R 4W',   '4W 6x1:45W/2:15R 4W',     '4W 1.5km 4W'],
    ['4W 6x2W/2R 1x1W/1R 4W',   '4W 6x1:30W/2:30R 2R 2W',  '4W 2.25km 4W'],
    ['2R 6x1:30W/2:30R 4W',     '4R 6x1:15W/2:45R 4W',     '4W 2.75km 4W'],
    ['4R 6x1W/3R 4W',           '4R 6x1W/3:30R 4W',        '4W 3.25km 4W'],
    ['5R 5x1W/4R 4W',           '4R 5x1W/5R 4W',           '4W 3.75km 4W'],
    ['5R 5x1W/5R 5W',           '5R 4x1W/6:30R 5W',        '2R 4km 4W'],
    ['5R 5x1W/6:30R 5W',        '5R 4x1W/7:15R 5W',        '2R 4.5km 4W'],
  ];

  // The chart only says "strength and conditioning"; this circuit is a suggestion, not part of it.
  const MOVES = ['Squats', 'Push-ups', 'Glute bridges', 'Plank', 'Reverse lunges', 'Calf raises'];

  const secs = t => { const [m, s] = t.split(':'); return m * 60 + (+s || 0); };

  function parse(text) {
    const out = [];
    for (const part of text.split(' ')) {
      let m;
      if ((m = part.match(/^([\d.]+)km$/))) { out.push({ type: 'run', km: +m[1] }); continue; }
      m = part.match(/^(?:(\d+)x)?(.+)$/);
      const rounds = +(m[1] || 1);
      for (let r = 1; r <= rounds; r++) {
        for (const step of m[2].split('/')) {
          const seg = { type: step.endsWith('R') ? 'run' : 'walk', dur: secs(step.slice(0, -1)) };
          if (rounds > 1) { seg.round = r; seg.rounds = rounds; }
          out.push(seg);
        }
      }
    }
    if (out[0].type === 'walk') out[0].name = 'Warm-up walk';
    const last = out[out.length - 1];
    if (last.type === 'walk') last.name = 'Cool-down walk';
    return out;
  }

  function strength() {
    const out = [{ type: 'rest', dur: 10, name: 'Get ready' }];
    for (let r = 1; r <= 2; r++) for (const name of MOVES) {
      out.push({ type: 'move', dur: 40, name, round: r, rounds: 2 });
      out.push({ type: 'rest', dur: 20 });
    }
    out.pop();
    return out;
  }

  // Ids are what progress is saved under: never change them.
  function program(key, prefix, rows) {
    const sessions = rows.flatMap((row, i) => {
      const week = i + 1, base = { program: key, week };
      return [{ ...base, id: `${prefix}w${week}-mon`, day: 'mon', segs: strength() },
        ...['tue', 'thu', 'sat'].map((day, k) => ({ ...base, id: `${prefix}w${week}-${day}`, day, segs: parse(row[k]) }))];
    });
    sessions[sessions.length - 1].race = true;
    return { key, prefix, weeks: rows.length, sessions };
  }
  const PROGRAMS = {
    10: program('10', '', CHART),
    20: program('20', 'long-', CHART.flatMap((row, i) => [HALFWAY[i], row])),
  };

  const api = { PROGRAMS, TOTALS: CHART.map(r => r[3]) };
  if (typeof module !== 'undefined') module.exports = api; else root.PLAN = api;
})(typeof self !== 'undefined' ? self : this);
