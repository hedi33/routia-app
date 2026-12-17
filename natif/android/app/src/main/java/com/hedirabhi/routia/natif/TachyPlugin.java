package com.hedirabhi.routia.natif;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Pont entre les pages de ROUTIA et le service natif du tachygraphe. */
@SuppressLint("MissingPermission")
@CapacitorPlugin(name = "Tachy", permissions = {
        @Permission(alias = "bluetooth", strings = {Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}),
        @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION}),
        @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
})
public class TachyPlugin extends Plugin {
    private String bluetoothAlias() { return Build.VERSION.SDK_INT >= 31 ? "bluetooth" : "location"; }

    @PluginMethod
    public void devices(PluginCall call) {
        if (getPermissionState(bluetoothAlias()) != PermissionState.GRANTED) {
            List<String> ask = new ArrayList<>();
            ask.add(bluetoothAlias());
            if (Build.VERSION.SDK_INT >= 33) ask.add("notifications");
            requestPermissionForAliases(ask.toArray(new String[0]), call, "granted");
            return;
        }
        scan(call);
    }

    @PermissionCallback
    private void granted(PluginCall call) {
        if (getPermissionState(bluetoothAlias()) != PermissionState.GRANTED) call.reject("Autorise le Bluetooth pour ROUTIA");
        else scan(call);
    }

    private static boolean isTacho(String n) { return n != null && (n.startsWith("DTCO") || n.startsWith("SE5000") || n.startsWith("Stoneridge")); }

    private void scan(PluginCall call) {
        BluetoothAdapter a = getContext().getSystemService(BluetoothManager.class).getAdapter();
        if (a == null || !a.isEnabled()) { call.reject("Active le Bluetooth"); return; }
        Map<String, String> found = Collections.synchronizedMap(new LinkedHashMap<>());
        for (BluetoothDevice d : a.getBondedDevices()) if (isTacho(d.getName())) found.put(d.getAddress(), d.getName());
        BluetoothLeScanner scanner = a.getBluetoothLeScanner();
        ScanCallback cb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) {
                String n = r.getDevice().getName();
                if (isTacho(n)) found.put(r.getDevice().getAddress(), n);
            }
        };
        scanner.startScan(cb);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            try { scanner.stopScan(cb); } catch (Exception ignored) { }
            JSArray list = new JSArray();
            synchronized (found) {
                for (Map.Entry<String, String> e : found.entrySet()) {
                    JSObject d = new JSObject();
                    d.put("address", e.getKey());
                    d.put("name", e.getValue());
                    list.put(d);
                }
            }
            JSObject out = new JSObject();
            out.put("devices", list);
            call.resolve(out);
        }, 8000);
    }

    @PluginMethod
    public void start(PluginCall call) {
        SharedPreferences p = TachoService.prefs(getContext());
        String address = call.getString("address", p.getString("address", null));
        if (address == null) { call.reject("Aucun tachygraphe choisi"); return; }
        if (getPermissionState(bluetoothAlias()) != PermissionState.GRANTED) { call.reject("Autorise le Bluetooth pour ROUTIA"); return; }
        String name = call.getString("name", p.getString("name", ""));
        p.edit().putString("address", address).putString("name", name).apply();
        getContext().startForegroundService(new Intent(getContext(), TachoService.class).putExtra("address", address));
        call.resolve();
    }

    /** Déconnexion demandée par le chauffeur : on oublie le tachygraphe (les changements non rejoués restent). */
    @PluginMethod
    public void stop(PluginCall call) {
        TachoService.prefs(getContext()).edit().remove("address").remove("name").apply();
        getContext().stopService(new Intent(getContext(), TachoService.class));
        call.resolve();
    }

    /** Service des jours précédents de la semaine et limite choisie, connus seulement du chrono. */
    @PluginMethod
    public void context(PluginCall call) {
        TachoService.prefs(getContext()).edit()
                .putLong("svcBefore", (long) (call.getDouble("svcBefore", 0d) * 1000))
                .putLong("svcMax", (long) (call.getDouble("svcMax", 52d * 3600) * 1000)).apply();
        call.resolve();
    }

    @PluginMethod
    public void state(PluginCall call) {
        SharedPreferences p = TachoService.prefs(getContext());
        try {
            JSObject o = new JSObject();
            o.put("running", TachoService.running);
            o.put("linked", TachoService.linked);
            o.put("status", TachoService.status);
            o.put("address", p.getString("address", null));
            o.put("name", p.getString("name", null));
            o.put("reading", new JSONObject(p.getString("reading", "{}")));
            o.put("changes", new JSONArray(p.getString("changes", "[]")));
            o.put("extra", new JSONObject(p.getString("extra", "{}")));
            o.put("infractions", new JSONArray(p.getString("infractions", "[]")));
            call.resolve(o);
        } catch (JSONException e) {
            call.reject(e.getMessage());
        }
    }
}
