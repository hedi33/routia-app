package com.hedirabhi.routia.proto;

import android.annotation.SuppressLint;
import android.app.*;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.io.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;

/** Reste connecté au tachygraphe écran éteint et note chaque lecture dans un journal. */
@SuppressLint("MissingPermission")
public class TachoService extends Service {
    private static UUID u(String s) { return UUID.fromString(s); }
    private static final UUID DIAG = u("fa213def-aef4-475c-bcea-0a8d69073efc"),
            FIFO = u("e413960c-75ba-4ca9-8a67-99bc052a1b13"), CREDITS = u("e168d1a6-304f-42b4-ab96-4cd1d4efebd9"),
            CCCD = u("00002902-0000-1000-8000-00805f9b34fb");
    private static final long PERIOD = 30000;

    static volatile String status = "Arrêté";
    static volatile boolean running;

    private Thread worker;
    private PowerManager.WakeLock lock;
    private volatile BluetoothGatt gatt;
    private BluetoothGattCharacteristic fifo, cred;
    private final Semaphore credits = new Semaphore(0), written = new Semaphore(0), step = new Semaphore(0);
    private final BlockingQueue<byte[]> answers = new LinkedBlockingQueue<>();
    private final Proto.Assembler assembler = new Proto.Assembler();
    private volatile boolean connected, stepOk;
    private boolean kwp;
    private int silent; // demandes sans réponse d'affilée
    private long lastOk, lastExchange, maxGap;
    private int reads, drops;

    static File journal(Context c) { return new File(c.getExternalFilesDir(null), "journal.txt"); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent i, int flags, int startId) {
        if (running) return START_REDELIVER_INTENT;
        String address = i == null ? null : i.getStringExtra("address");
        if (address == null) { stopSelf(); return START_NOT_STICKY; }
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("tacho", "Tachygraphe", NotificationManager.IMPORTANCE_LOW));
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note("Connexion…"), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(1, note("Connexion…"));
        lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "routia:tacho");
        lock.acquire(16 * 3600_000L);
        running = true;
        BluetoothDevice dev = getSystemService(BluetoothManager.class).getAdapter().getRemoteDevice(address);
        worker = new Thread(() -> loop(dev));
        worker.start();
        return START_REDELIVER_INTENT;
    }

    private Notification note(String text) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, "tacho").setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setContentTitle("ROUTIA Proto").setContentText(text).setContentIntent(open).setOngoing(true).build();
    }

    private void show(String text) {
        status = text;
        getSystemService(NotificationManager.class).notify(1, note(text));
    }

    private synchronized void log(String line) {
        boolean on = getSystemService(PowerManager.class).isInteractive();
        String stamp = new SimpleDateFormat("dd/MM HH:mm:ss", Locale.FRANCE).format(new Date());
        try (FileWriter w = new FileWriter(journal(this), true)) {
            w.write(stamp + (on ? " [écran allumé] " : " [écran éteint] ") + line + "\n");
        } catch (IOException ignored) { }
    }

    private void loop(BluetoothDevice dev) {
        log("Démarrage · " + dev.getName() + " · Android " + Build.VERSION.RELEASE + " · " + Build.MODEL);
        while (running) {
            try {
                open(dev);
                while (running && connected && silent < 2) {
                    poll();
                    long next = System.currentTimeMillis() + PERIOD;
                    while (running && connected && silent < 2 && System.currentTimeMillis() < next) {
                        Thread.sleep(500);
                        // Stoneridge ferme la session après 5 s sans échange
                        if (kwp && System.currentTimeMillis() - lastExchange > 2500) {
                            try { request(Proto.bytes(0x3E, 0x00), 2000); } catch (IOException e) { log("Présence : " + e.getMessage()); }
                        }
                    }
                }
            } catch (InterruptedException e) {
                break;
            } catch (Exception e) {
                log("Erreur : " + e.getMessage());
            }
            if (running && silent >= 2) log("Tachygraphe muet : reconnexion immédiate");
            close();
            if (!running) break;
            drops++;
            show("Connexion perdue, nouvel essai dans 3 s");
            try { Thread.sleep(3000); } catch (InterruptedException e) { break; }
        }
        close();
    }

    private final BluetoothGattCallback callback = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt g, int st, int state) {
            log("Bluetooth : état " + state + ", code " + st);
            connected = state == BluetoothProfile.STATE_CONNECTED && st == BluetoothGatt.GATT_SUCCESS;
            stepOk = connected; step.release();
        }
        @Override public void onServicesDiscovered(BluetoothGatt g, int st) { stepOk = st == BluetoothGatt.GATT_SUCCESS; step.release(); }
        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int st) { stepOk = st == BluetoothGatt.GATT_SUCCESS; step.release(); }
        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int st) { written.release(); }
        @SuppressWarnings("deprecation")
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            byte[] v = c.getValue().clone();
            if (CREDITS.equals(c.getUuid())) {
                if ((v[0] & 0xFF) == 0xFF) { log("Le tachygraphe ferme le canal"); connected = false; }
                else credits.release(v[0] & 0xFF);
                return;
            }
            byte[] msg = assembler.add(v);
            // rendre un crédit pour le paquet reçu, hors du fil Bluetooth
            giveBack.execute(() -> write(cred, Proto.bytes(1)));
            if (msg == null) return;
            if (kwp) { byte[] inner = Proto.unwrap(msg); if (inner != null) msg = inner; }
            answers.offer(msg);
        }
    };
    private final ExecutorService giveBack = Executors.newSingleThreadExecutor();

    private void await(String what, int seconds) throws Exception {
        if (!step.tryAcquire(seconds, TimeUnit.SECONDS) || !stepOk) throw new IOException(what + " impossible");
    }

    @SuppressWarnings("deprecation")
    private void write(BluetoothGattCharacteristic c, byte[] value) { synchronized (written) {
        BluetoothGatt g = gatt;
        if (g == null || c == null) return;
        c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
        c.setValue(value);
        written.drainPermits();
        for (int i = 0; i < 10; i++) {
            if (g.writeCharacteristic(c)) {
                try { written.tryAcquire(2, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                return;
            }
            SystemClock.sleep(50);
        }
        log("Écriture refusée");
    } }

    @SuppressWarnings("deprecation")
    private void subscribe(BluetoothGattCharacteristic c) throws Exception {
        gatt.setCharacteristicNotification(c, true);
        BluetoothGattDescriptor d = c.getDescriptor(CCCD);
        if (d == null) throw new IOException("abonnement introuvable");
        boolean indicate = (c.getProperties() & BluetoothGattCharacteristic.PROPERTY_NOTIFY) == 0;
        d.setValue(indicate ? BluetoothGattDescriptor.ENABLE_INDICATION_VALUE : BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
        step.drainPermits();
        gatt.writeDescriptor(d);
        await("Abonnement (téléphone appairé au tachy ?)", 45);
        Thread.sleep(1500);
    }

    private void open(BluetoothDevice dev) throws Exception {
        step.drainPermits(); credits.drainPermits(); answers.clear();
        silent = 0;
        gatt = dev.connectGatt(this, false, callback, BluetoothDevice.TRANSPORT_LE);
        await("Connexion", 30);
        step.drainPermits();
        gatt.discoverServices();
        await("Lecture des services", 30);
        BluetoothGattService s = gatt.getService(DIAG);
        if (s == null) throw new IOException("service ITS absent");
        fifo = s.getCharacteristic(FIFO);
        cred = s.getCharacteristic(CREDITS);
        if (fifo == null || cred == null) throw new IOException("canal ITS absent");
        subscribe(cred);
        subscribe(fifo);
        for (int i = 0; i < 8 && credits.availablePermits() == 0; i++) {
            write(cred, Proto.bytes(1));
            Thread.sleep(5000);
        }
        if (credits.availablePermits() == 0) throw new IOException("aucun crédit : appairage à vérifier");
        write(cred, Proto.bytes(7));
        String name = dev.getName() == null ? "" : dev.getName();
        kwp = false;
        if (name.startsWith("SE5000") || name.startsWith("Stoneridge")) {
            byte[] r = exchange(Proto.START, 3000);
            log("Stoneridge, ouverture de session : " + Proto.hex(r));
            kwp = true;
        }
        log("Canal ouvert");
    }

    private byte[] exchange(byte[] msg, long timeout) throws Exception {
        Thread.sleep(350);
        if (!credits.tryAcquire(3, TimeUnit.SECONDS)) throw new IOException("pas de crédit");
        answers.clear();
        for (byte[] p : Proto.split(msg)) write(fifo, p);
        long end = System.currentTimeMillis() + timeout;
        while (true) {
            byte[] r = answers.poll(Math.max(1, end - System.currentTimeMillis()), TimeUnit.MILLISECONDS);
            if (r == null) { silent++; write(cred, Proto.bytes(1)); throw new IOException("pas de réponse"); }
            if (r.length >= 3 && (r[0] & 0xFF) == 0x7F && r[2] == 0x78) continue; // « patiente »
            lastExchange = System.currentTimeMillis();
            silent = 0;
            return r;
        }
    }

    private byte[] request(byte[] msg, long timeout) throws IOException, InterruptedException {
        try {
            if (kwp && System.currentTimeMillis() - lastExchange > 4000) exchange(Proto.START, 3000);
            return exchange(kwp ? Proto.wrap(msg) : msg, timeout);
        } catch (IOException | InterruptedException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e);
        }
    }

    private byte[] did(int id) throws InterruptedException {
        try {
            byte[] r = request(Proto.bytes(0x22, id >> 8, id & 0xFF), 4000);
            if (r.length >= 3 && (r[0] & 0xFF) == 0x62) return Arrays.copyOfRange(r, 3, r.length);
            log(String.format("Donnée %04X refusée : %s", id, Proto.hex(r)));
        } catch (IOException e) {
            log(String.format("Donnée %04X : %s", id, e.getMessage()));
        }
        return null;
    }

    private void poll() throws InterruptedException {
        String act = Proto.activity(did(0xF903));
        if (silent >= 2 || !connected) return;
        Integer cont = Proto.minutes(did(0xF923));
        if (silent >= 2 || !connected) return;
        Integer day = Proto.minutes(did(0xF99A));
        long now = System.currentTimeMillis();
        if (act == null && cont == null) return;
        if (lastOk > 0) maxGap = Math.max(maxGap, now - lastOk);
        lastOk = now;
        reads++;
        String text = (act == null ? "?" : act) + " · continue " + hm(cont) + " · jour " + hm(day);
        log(text + " · lecture n°" + reads + " · coupures " + drops + " · plus long trou " + maxGap / 1000 + " s");
        show(text);
    }

    private static String hm(Integer m) { return m == null ? "?" : String.format(Locale.FRANCE, "%dh%02d", m / 60, m % 60); }

    private void close() {
        connected = false;
        BluetoothGatt g = gatt;
        if (g == null) return;
        write(cred, Proto.bytes(0xFF));
        gatt = null;
        g.disconnect();
        g.close();
    }

    @Override public void onDestroy() {
        running = false;
        if (worker != null) {
            worker.interrupt();
            try { worker.join(3000); } catch (InterruptedException ignored) { }
        }
        log("Arrêt · lectures " + reads + " · coupures " + drops + " · plus long trou " + maxGap / 1000 + " s");
        giveBack.shutdownNow();
        if (lock != null && lock.isHeld()) lock.release();
        status = "Arrêté";
    }
}
