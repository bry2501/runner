# 5k trainer

A phone web app for the 10-week "beginner to 5k" plan by This Messy Happy: the next session, interval timers with
beeps and voice, and a chart you colour in day by day. No build step and no dependencies.

- `plan.js`: the schedules, in the same notation as the original chart. The 20-week plan uses the chart's weeks as
  its even weeks, with a halfway step before each one
- `engine.js`: workout clock and GPS distance
- `app.js`, `style.css`, `index.html`: the interface
- `sw.js`, `manifest.webmanifest`: offline use and home-screen install

Run it locally with `python3 -m http.server`, and the tests with `node --test`.

To put it on a phone, host the folder on any HTTPS static host (GitHub Pages works), open it, and choose
"Add to Home Screen". GPS, screen-awake and offline use need HTTPS. Progress is stored on the device.

Phones may silence web apps while locked, so keep the screen on during a session. The clock itself catches up.
