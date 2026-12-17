package com.hedirabhi.routia.natif;

import android.app.*;
import android.content.*;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Envoie les alertes à l'heure : en direct pendant la connexion, par réveil Android quand le camion est coupé. */
public class Alerts extends BroadcastReceiver {
    private static final long LATE = 15 * Planner.MIN;
    private static final int SLOTS = 40;

    static void channel(Context c) {
        NotificationChannel ch = new NotificationChannel("alerte", "Alertes du chrono", NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true);
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    @Override public void onReceive(Context c, Intent i) {
        fire(c, i.getStringExtra("key"), i.getStringExtra("title"), i.getStringExtra("body"));
    }

    private static synchronized void fire(Context c, String key, String title, String body) {
        SharedPreferences p = c.getSharedPreferences("alerts", Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        if (key == null || now - p.getLong(key, 0) < 18 * Planner.H) return;
        SharedPreferences.Editor e = p.edit().putLong(key, now);
        for (Map.Entry<String, ?> old : p.getAll().entrySet()) if (now - (Long) old.getValue() > 72 * Planner.H) e.remove(old.getKey());
        e.apply();
        channel(c);
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        c.getSystemService(NotificationManager.class).notify(key.hashCode(),
                new Notification.Builder(c, "alerte").setSmallIcon(android.R.drawable.stat_sys_warning)
                        .setContentTitle(title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
                        .setContentIntent(open).setAutoCancel(true).build());
    }

    /** Recalcule tout à partir de la dernière lecture et des changements d'activité. */
    static void update(Context c) {
        SharedPreferences t = TachoService.prefs(c);
        List<Planner.Job> jobs;
        try {
            JSONObject o = new JSONObject(t.getString("reading", "{}"));
            Planner.Reading r = new Planner.Reading();
            r.at = o.optLong("at", 0);
            r.activity = o.optString("activity", null);
            r.since = num(o, "since"); r.continuous = num(o, "continuous"); r.day = num(o, "day");
            r.week = num(o, "week"); r.fortnight = num(o, "fortnight");
            JSONArray a = new JSONArray(t.getString("changes", "[]"));
            List<Planner.Change> changes = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) changes.add(new Planner.Change(a.getJSONObject(i).getString("mode"), a.getJSONObject(i).getLong("at")));
            jobs = Planner.plan(r, changes, t.getLong("svcBefore", 0), t.getLong("svcMax", 52 * Planner.H), Alerts::night);
        } catch (JSONException e) {
            return;
        }
        long now = System.currentTimeMillis();
        List<Planner.Job> later = new ArrayList<>();
        for (Planner.Job j : jobs) {
            if (j.due > now) later.add(j);
            else if (j.due > now - LATE) fire(c, j.key, j.title, j.body);
        }
        later.sort(Comparator.comparingLong(j -> j.due));
        AlarmManager am = c.getSystemService(AlarmManager.class);
        for (int i = 0; i < SLOTS; i++) {
            Intent in = new Intent(c, Alerts.class);
            if (i < later.size()) in.putExtra("key", later.get(i).key).putExtra("title", later.get(i).title).putExtra("body", later.get(i).body);
            PendingIntent pi = PendingIntent.getBroadcast(c, 100 + i, in, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            if (i < later.size()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, later.get(i).due, pi);
            else am.cancel(pi);
        }
    }

    private static Integer num(JSONObject o, String k) { return o.has(k) && !o.isNull(k) ? o.optInt(k) : null; }

    private static boolean night(long from, long to) {
        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(from);
        d.set(Calendar.HOUR_OF_DAY, 0); d.set(Calendar.MINUTE, 0); d.set(Calendar.SECOND, 0); d.set(Calendar.MILLISECOND, 0);
        for (long t = d.getTimeInMillis(); t < to; t += 24 * Planner.H) if (from < t + 5 * Planner.H && to > t) return true;
        return false;
    }
}
