# 5k trainer

A phone web app for the 10-week "beginner to 5k" plan by This Messy Happy: the next session, interval timers with
beeps and voice, and a week-by-week list to tick off. Also packaged as an Android app.

- `plan.js`: the schedules, in the same notation as the original chart. The 20-week plan uses the chart's weeks as
  its even weeks, with a halfway step before each one
- `engine.js`: workout clock and GPS distance
- `app.js`, `style.css`, `index.html`: the interface
- `sw.js`, `manifest.webmanifest`: offline use and home-screen install

Run it locally with `python3 -m http.server`, and the tests with `node --test`.

To put it on a phone, host the folder on any HTTPS static host (GitHub Pages works), open it, and choose
"Add to Home Screen". GPS, screen-awake and offline use need HTTPS. Progress is stored on the device.

## Android app

`android/` wraps the same pages with Capacitor. `WorkoutService.java` plays the voice and beeps, measures distance and
shows the notification, so a session carries on with the screen locked. The page sends it the whole timeline
(`timeline()` in `engine.js`) each time the runner starts, resumes or skips.

To build it you need Node 22, Java 21 and the Android SDK (platform 36). Put `signing.properties` and
`5k-trainer.keystore` in `android/`; they are private and not in this repository. Raise `versionCode` in
`android/app/build.gradle` for each update, then:

    npm install
    npm run apk

The result is `android/app/build/outputs/apk/release/app-release.apk`. Updates install over the old app only if signed
with the same key.

## In a browser

Phones may silence web pages while locked, so keep the screen on during a session. The clock itself catches up.
