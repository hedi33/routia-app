package com.hedirabhi.routia.proto;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

@SuppressLint("MissingPermission")
public class MainActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextView state, tail;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(40, 80, 40, 40);
        state = new TextView(this);
        state.setTextSize(20);
        box.addView(state);
        button(box, "Choisir le tachygraphe et démarrer", this::pick);
        button(box, "Arrêter", () -> stopService(new Intent(this, TachoService.class)));
        button(box, "Envoyer le journal", this::share);
        tail = new TextView(this);
        tail.setTextSize(12);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(tail);
        box.addView(scroll);
        setContentView(box);
        List<String> need = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) { need.add(Manifest.permission.BLUETOOTH_CONNECT); need.add(Manifest.permission.BLUETOOTH_SCAN); }
        else need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) need.add(Manifest.permission.POST_NOTIFICATIONS);
        requestPermissions(need.toArray(new String[0]), 1);
    }

    private void button(LinearLayout box, String label, Runnable action) {
        Button x = new Button(this);
        x.setText(label);
        x.setOnClickListener(v -> action.run());
        box.addView(x);
    }

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            state.setText(TachoService.status);
            tail.setText(lastLines());
            ui.postDelayed(this, 2000);
        }
    };

    @Override protected void onResume() { super.onResume(); refresh.run(); }
    @Override protected void onPause() { super.onPause(); ui.removeCallbacks(refresh); }

    private String lastLines() {
        try {
            List<String> l = Files.readAllLines(TachoService.journal(this).toPath(), StandardCharsets.UTF_8);
            return String.join("\n", l.subList(Math.max(0, l.size() - 40), l.size()));
        } catch (IOException e) { return ""; }
    }

    private static boolean isTacho(String n) { return n != null && (n.startsWith("DTCO") || n.startsWith("SE5000") || n.startsWith("Stoneridge")); }

    private void pick() {
        if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            toast("Autorise d'abord le Bluetooth dans les réglages de l'appli"); return;
        }
        BluetoothAdapter a = getSystemService(BluetoothManager.class).getAdapter();
        if (a == null || !a.isEnabled()) { toast("Active le Bluetooth"); return; }
        Map<String, String> found = new LinkedHashMap<>();
        for (BluetoothDevice d : a.getBondedDevices()) if (isTacho(d.getName())) found.put(d.getAddress(), d.getName());
        BluetoothLeScanner scanner = a.getBluetoothLeScanner();
        ScanCallback cb = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) {
                String n = r.getDevice().getName();
                if (isTacho(n)) found.put(r.getDevice().getAddress(), n);
            }
        };
        toast("Recherche pendant 10 s…");
        scanner.startScan(cb);
        ui.postDelayed(() -> {
            scanner.stopScan(cb);
            if (isFinishing()) return;
            if (found.isEmpty()) { toast("Aucun tachygraphe trouvé"); return; }
            String[] addresses = found.keySet().toArray(new String[0]);
            new AlertDialog.Builder(this).setTitle("Ton tachygraphe")
                    .setItems(found.values().toArray(new String[0]), (d, i) ->
                            startForegroundService(new Intent(this, TachoService.class).putExtra("address", addresses[i])))
                    .show();
        }, 10000);
    }

    private void share() {
        try {
            String text = String.join("\n", Files.readAllLines(TachoService.journal(this).toPath(), StandardCharsets.UTF_8));
            if (text.length() > 100000) text = text.substring(text.length() - 100000);
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Envoyer le journal"));
        } catch (IOException e) { toast("Journal vide"); }
    }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
}
