package com.bry2501.runner;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;

/** Connects the page to WorkoutService. */
@CapacitorPlugin(
    name = "Workout",
    permissions = {
        @Permission(alias = "notify", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
    }
)
public class WorkoutPlugin extends Plugin {
    @Override
    public void load() {
        WorkoutService.listener = () -> notifyListeners("distance", state());
    }

    @Override
    protected void handleOnDestroy() {
        WorkoutService.listener = null;
    }

    /** Asks for whatever this session needs. A refusal is fine: the session runs without it. */
    @PluginMethod
    public void prepare(PluginCall call) {
        List<String> ask = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED) ask.add("notify");
        if (call.getBoolean("location", false) && getPermissionState("location") != PermissionState.GRANTED) ask.add("location");
        if (ask.isEmpty()) call.resolve();
        else requestPermissionForAliases(ask.toArray(new String[0]), call, "prepared");
    }

    @PermissionCallback
    private void prepared(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void run(PluginCall call) {
        Intent intent = new Intent(getContext(), WorkoutService.class).putExtra("plan", call.getData().toString());
        try {
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not start the workout service", e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        // Sent as a command, not stopService(), so it can never overtake a start that is still being delivered.
        if (WorkoutService.running) {
            try {
                getContext().startService(new Intent(getContext(), WorkoutService.class));
            } catch (RuntimeException ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    private static JSObject state() {
        JSObject o = new JSObject();
        o.put("metres", WorkoutService.metres);
        o.put("fix", WorkoutService.fix);
        o.put("reachedAt", WorkoutService.reachedAt);
        return o;
    }
}
