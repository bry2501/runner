package com.bry2501.runner;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Plays a workout's cues and measures distance, with the screen on or off. The page sends the full timeline
 * (see timeline() in engine.js) each time the runner starts, resumes or skips. An intent without one means stop.
 */
public class WorkoutService extends Service implements LocationListener {
    private static final String CHANNEL = "workout", TAG = "Workout";
    private static final int ID = 1, RATE = 44100;

    static volatile boolean running, fix;
    static volatile double metres;
    static volatile long reachedAt; // wall clock, 0 until the target distance is covered
    static volatile Runnable listener;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Handler soundHandler = new Handler(Looper.getMainLooper());
    private JSONObject plan = new JSONObject();
    private JSONArray after;
    private double target;
    private boolean measuring, ttsReady;
    private Location last;
    private TextToSpeech tts;
    private String waitingToSay;
    private PowerManager.WakeLock wakeLock;
    private AudioFocusRequest focus;
    private final AudioAttributes audio = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();

    @Override
    public void onCreate() {
        running = true;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel c = new NotificationChannel(CHANNEL, "Workout timer", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(c);
        }
        wakeLock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "5k:workout");
        wakeLock.setReferenceCounted(false);
        tts = new TextToSpeech(this, status -> handler.post(() -> {
            if (status != TextToSpeech.SUCCESS || tts == null) return;
            if (tts.isLanguageAvailable(Locale.UK) >= TextToSpeech.LANG_AVAILABLE) tts.setLanguage(Locale.UK);
            tts.setAudioAttributes(audio);
            ttsReady = true;
            if (waitingToSay != null) speak(waitingToSay);
            waitingToSay = null;
        }));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String json = intent == null ? null : intent.getStringExtra("plan");
        if (json == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        reset();
        try {
            plan = new JSONObject(json);
        } catch (JSONException e) {
            Log.e(TAG, "Bad plan", e);
            plan = new JSONObject();
        }
        JSONObject run = plan.optJSONObject("run");
        boolean gps = run != null && plan.optBoolean("gps")
            && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        int types = 0;
        if (Build.VERSION.SDK_INT >= 34) types = ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH;
        if (gps && Build.VERSION.SDK_INT >= 29) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        ServiceCompat.startForeground(this, ID, notification("Starting", 0), types);

        wakeLock.acquire(4 * 60 * 60 * 1000L);
        schedule(plan.optJSONArray("events"));
        if (run != null) {
            metres = run.optDouble("metres", 0);
            target = run.optDouble("target", 0);
            after = run.optJSONArray("after");
            handler.postDelayed(() -> measuring = true, run.optLong("at"));
            if (gps) listenToGps();
        }
        return START_NOT_STICKY;
    }

    private void reset() {
        handler.removeCallbacksAndMessages(null);
        getSystemService(LocationManager.class).removeUpdates(this);
        measuring = fix = false;
        metres = target = 0;
        reachedAt = 0;
        after = null;
        last = null;
    }

    private void schedule(JSONArray events) {
        for (int i = 0; events != null && i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            handler.postDelayed(() -> play(e), e.optLong("at"));
        }
    }

    private void play(JSONObject e) {
        String kind = e.optString("kind"), say = e.optString("say");
        if (e.has("label")) getSystemService(NotificationManager.class).notify(ID, notification(e.optString("label"), e.optLong("lasts")));
        switch (kind) {
            case "tick": tones(0.14, 520); break;
            case "hard": tones(0.16, 660, 880, 1100); buzz(0, 200, 80, 200, 80, 200); break;
            case "easy": tones(0.16, 660, 440); buzz(0, 500); break;
            case "done": tones(0.16, 660, 880, 1100, 1320); buzz(0, 300, 100, 300, 100, 600); break;
            default: break;
        }
        if (!say.isEmpty()) soundHandler.postDelayed(() -> speak(say), kind.equals("say") ? 0 : 650);
        if (kind.equals("done")) handler.postDelayed(this::stopSelf, 8000);
        if (kind.equals("end")) stopSelf();
    }

    // ---- distance ----

    private void listenToGps() {
        LocationManager lm = getSystemService(LocationManager.class);
        try {
            if (lm.getAllProviders().contains(LocationManager.GPS_PROVIDER))
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
        } catch (SecurityException e) {
            Log.w(TAG, "No location permission", e);
        }
    }

    /** Same filter as Distance in engine.js: skips poor fixes, standing jitter and impossible jumps. */
    @Override
    public void onLocationChanged(Location now) {
        if (!now.hasAccuracy() || now.getAccuracy() > 35) return;
        fix = true;
        if (!measuring) return;
        if (last == null) {
            last = now;
        } else {
            double d = last.distanceTo(now), secs = (now.getElapsedRealtimeNanos() - last.getElapsedRealtimeNanos()) / 1e9;
            if (d >= Math.max(5, now.getAccuracy() / 2) && d / Math.max(0.5, secs) <= 9) {
                int before = (int) (metres / 1000);
                metres += d;
                last = now;
                int km = (int) (metres / 1000);
                if (target > 0 && metres >= target) {
                    measuring = false;
                    reachedAt = System.currentTimeMillis();
                    getSystemService(LocationManager.class).removeUpdates(this);
                    schedule(after);
                } else if (km > before) {
                    tones(0.16, 880);
                    speak(km + (km == 1 ? " kilometre" : " kilometres"));
                }
            }
        }
        Runnable l = listener;
        if (l != null) l.run();
    }

    // Called on some Android versions before 11, where they have no default.
    @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
    @Override public void onProviderEnabled(String provider) {}
    @Override public void onProviderDisabled(String provider) {}

    // ---- sound ----

    private void speak(String text) {
        if (!plan.optBoolean("voice")) return;
        if (!ttsReady) { waitingToSay = text; return; }
        duckMusic();
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "cue");
    }

    private void tones(double each, int... freqs) {
        if (!plan.optBoolean("beeps")) return;
        duckMusic();
        int n = (int) (RATE * each);
        short[] pcm = new short[n * freqs.length];
        for (int f = 0; f < freqs.length; f++) {
            for (int i = 0; i < n; i++) {
                double fade = Math.min(1, Math.min(i, n - i) / (RATE * 0.012));
                pcm[f * n + i] = (short) (Math.sin(2 * Math.PI * freqs[f] * i / RATE) * fade * 0.8 * Short.MAX_VALUE);
            }
        }
        try {
            AudioTrack track = new AudioTrack.Builder().setAudioAttributes(audio)
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.length * 2).build();
            track.write(pcm, 0, pcm.length);
            track.play();
            new Handler(Looper.getMainLooper()).postDelayed(track::release, (long) (each * freqs.length * 1000) + 500);
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not play tone", e);
        }
    }

    /** Lowers other apps' music for a few seconds, then lets it back up. */
    private void duckMusic() {
        if (Build.VERSION.SDK_INT < 26) return;
        AudioManager am = getSystemService(AudioManager.class);
        if (focus == null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(audio).build();
            am.requestAudioFocus(focus);
        }
        soundHandler.removeCallbacks(unduck);
        soundHandler.postDelayed(unduck, 4500);
    }

    private final Runnable unduck = () -> {
        if (focus != null) getSystemService(AudioManager.class).abandonAudioFocusRequest(focus);
        focus = null;
    };

    private void buzz(long... pattern) {
        if (!plan.optBoolean("vibrate")) return;
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        AudioAttributes a = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build(); // allowed with the screen off
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pattern, -1), a);
        else v.vibrate(pattern, -1);
    }

    // ---- notification ----

    private Notification notification(String text, long lasts) {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_run).setColor(0xFFF3A6A0)
            .setContentTitle(text).setContentText(plan.optString("title"))
            .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        if (lasts > 0) b.setWhen(System.currentTimeMillis() + lasts).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true);
        else b.setShowWhen(false);
        return b.build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf(); // swiped away: the page keeps its place and reopens paused
    }

    @Override
    public void onDestroy() {
        running = false;
        reset();
        soundHandler.removeCallbacksAndMessages(null);
        unduck.run();
        tts.shutdown();
        tts = null;
        if (wakeLock.isHeld()) wakeLock.release();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
