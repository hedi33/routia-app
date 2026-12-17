package com.hedirabhi.routia.natif;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Toutes les alertes à venir, mêmes règles que notif.js / rse.js. Java pur : testable seul. Temps en ms. */
public final class Planner {
    private Planner() {}
    static final long MIN = 60000L, H = 60 * MIN;

    public static final class Change {
        final String mode; final long at;
        public Change(String mode, long at) { this.mode = mode; this.at = at; }
    }

    public static final class Reading {
        public long at;
        public String activity;            // drive, work, dispo, rest
        public Integer since, continuous, day, week, fortnight;   // minutes
    }

    public static final class Job {
        public final String key, title, body; public final long due;
        Job(String key, long due, String title, String body) { this.key = key; this.due = due; this.title = title; this.body = body; }
    }

    private static String hm(long ms) { long m = Math.max(0, ms / MIN); return String.format(Locale.FRANCE, "%dh%02d", m / 60, m % 60); }

    /**
     * @param changes    changements d'activité, du plus ancien au plus récent (« stop » = tachygraphe hors ligne)
     * @param svcBefore  service des jours précédents de la semaine (ms)
     * @param svcMax     limite de service hebdomadaire (ms)
     * @param night      vrai si le moment donné tombe entre 0h et 5h
     */
    public static List<Job> plan(Reading r, List<Change> changes, long svcBefore, long svcMax, Night night) {
        List<Job> jobs = new ArrayList<>();
        if (r == null || r.activity == null || r.at == 0) return jobs;
        long now = r.at;
        long segStart = r.since == null ? now : now - r.since * MIN;
        String seg = String.valueOf(segStart / (10 * MIN));

        // conduite (compteurs du tachygraphe)
        if (r.activity.equals("drive")) {
            if (r.continuous != null) {
                String k = "c" + (now - r.continuous * MIN) / (10 * MIN);
                counter(jobs, k + ":240", now, r.continuous, 240, "Pause dans 30 min", "4h00 de conduite continue sur 4h30.");
                counter(jobs, k + ":255", now, r.continuous, 255, "Pause dans 15 min", "Trouve où t'arrêter.");
                counter(jobs, k + ":270", now, r.continuous, 270, "4h30 de conduite atteintes", "Pause obligatoire : 45 min (ou 15 + 30 min).");
            }
            if (r.day != null) {
                String k = "d" + (now - r.day * MIN) / (6 * H);
                counter(jobs, k + ":525", now, r.day, 525, "Conduite du jour : 8h45", "Bientôt 9h.");
                counter(jobs, k + ":540", now, r.day, 540, "9h de conduite aujourd'hui", "Au-delà, c'est une extension à 10h.");
                counter(jobs, k + ":585", now, r.day, 585, "Conduite du jour : 9h45", "Plus que 15 min avant 10h.");
                counter(jobs, k + ":600", now, r.day, 600, "10h de conduite atteintes", "Maximum du jour.");
            }
            if (r.week != null) {
                counter(jobs, "w:3240", now, r.week, 3240, "Plus que 2h de conduite cette semaine", "54h sur 56h.");
                counter(jobs, "w:3360", now, r.week, 3360, "56h de conduite atteintes", "Limite de la semaine.");
            }
            if (r.fortnight != null) {
                counter(jobs, "f:5280", now, r.fortnight, 5280, "Plus que 2h de conduite sur 2 semaines", "88h sur 90h.");
                counter(jobs, "f:5400", now, r.fortnight, 5400, "90h de conduite sur 2 semaines", "Limite atteinte.");
            }
        }

        // pause et repos en cours
        if (r.activity.equals("rest")) {
            if (r.continuous == null || r.continuous > 0) {
                add(jobs, "p15:" + seg, segStart + 15 * MIN, "15 min de pause faites", "Encore 30 min pour valider ta pause.");
                add(jobs, "p45:" + seg, segStart + 45 * MIN, "Pause de 45 min faite", "Tu peux repartir.");
            } else if (r.since != null && r.since < 180) {
                add(jobs, "pok:" + seg, now, "Pause validée", "Ta conduite continue est repartie à zéro.");
            }
            add(jobs, "r9:" + seg, segStart + 9 * H, "9h de repos faites", "Repos réduit possible. 11h pour un repos normal.");
            add(jobs, "r11a:" + seg, segStart + 11 * H - 30 * MIN, "Reprise possible dans 30 min", "Repos de 11h bientôt fait.");
            add(jobs, "r11:" + seg, segStart + 11 * H, "Repos de 11h fait", "Tu peux repartir.");
            return jobs;
        }

        // journée de travail : depuis la fin du dernier repos d'au moins 9h
        long start = -1, prevEnd = -1;
        List<long[]> periods = new ArrayList<>();   // {début, fin, travaille}
        for (int i = 0; i < changes.size(); i++) {
            Change c = changes.get(i);
            long end = i + 1 < changes.size() ? changes.get(i + 1).at : now;
            if (end <= c.at || c.mode.equals("stop") || c.at < now - 40 * H) continue;
            periods.add(new long[]{c.at, end, c.mode.equals("rest") ? 0 : 1});
        }
        if (periods.isEmpty()) periods.add(new long[]{segStart, now, 1});
        for (long[] p : periods) {
            if (p[2] == 0) { if (p[1] - p[0] >= 9 * H - 5 * MIN) start = -1; prevEnd = p[1]; continue; }
            if (prevEnd >= 0 && p[0] - prevEnd >= 9 * H - 5 * MIN) start = -1;
            if (start < 0) start = p[0];
            prevEnd = p[1];
        }
        if (start < 0 || now - start > 24 * H) return jobs;
        long work = 0, pauses = 0, run = 0, last = start;
        boolean isNight = false;
        for (long[] p : periods) {
            if (p[1] <= start) continue;
            long a = Math.max(p[0], start), b = p[1];
            if (a - last >= 15 * MIN) { pauses += a - last; run = 0; }
            if (p[2] == 1) { work += b - a; run += b - a; isNight |= night.overlaps(a, b); }
            else if (b - a >= 15 * MIN) { pauses += b - a; run = 0; }
            last = Math.max(last, b);
        }

        String s = "s" + start / (10 * MIN);
        long a13 = start + 13 * H, a15 = start + 15 * H;
        add(jobs, s + ":a13a", a13 - 30 * MIN, "Amplitude : repos dans 30 min", "Ton repos de 11h doit bientôt commencer.");
        add(jobs, s + ":a13", a13, "13h d'amplitude atteintes", "Repos de 11h maintenant, sinon repos réduit de 9h.");
        add(jobs, s + ":a15a", a15 - 30 * MIN, "Repos de 9h dans 30 min", "Bientôt 15h d'amplitude.");
        add(jobs, s + ":a15", a15, "15h d'amplitude : repos obligatoire", "Commence ton repos (9h minimum).");
        if (pauses < 30 * MIN) {
            add(jobs, s + ":p6a", now + (5 * H + 45 * MIN - work), "Pause de 30 min dans 15 min", "5h45 de service sans 30 min de pause.");
            add(jobs, s + ":p6", now + (6 * H - work), "6h de service : pause obligatoire", "Au moins 30 min de pause maintenant.");
        } else {
            String k = s + ":run" + (now - run) / (10 * MIN);
            add(jobs, k + "a", now + (5 * H + 45 * MIN - run), "6h de service d'affilée dans 15 min", "Prévois au moins 15 min de pause.");
            add(jobs, k, now + (6 * H - run), "6h de service d'affilée", "Pause obligatoire (au moins 15 min).");
        }
        if (pauses < 45 * MIN) {
            String miss = hm(45 * MIN - pauses);
            add(jobs, s + ":p9a", now + (8 * H + 45 * MIN - work), "Pause avant 9h de service", "Il te manque " + miss + " de pause.");
            add(jobs, s + ":p9", now + (9 * H - work), "9h de service : 45 min de pause", "Il te manque " + miss + " de pause.");
        }
        long max = isNight ? 10 * H : 12 * H;
        add(jobs, s + ":m60", now + (max - H - work), "Plus qu'1h de service", "Maximum " + hm(max) + " aujourd'hui.");
        add(jobs, s + ":m15", now + (max - 15 * MIN - work), "Fin du service dans 15 min", "Prépare ton arrêt.");
        add(jobs, s + ":m0", now + (max - work), hm(max) + " de service atteintes", "Arrête le travail.");
        long total = svcBefore + work;
        add(jobs, "ws:120", now + (svcMax - 2 * H - total), "Plus que 2h de service cette semaine", "Maximum " + hm(svcMax) + ".");
        add(jobs, "ws:0", now + (svcMax - total), hm(svcMax) + " de service cette semaine", "Limite hebdomadaire atteinte.");
        return jobs;
    }

    public interface Night { boolean overlaps(long from, long to); }

    private static void counter(List<Job> jobs, String key, long now, int value, int limit, String title, String body) {
        // un seuil dépassé depuis plus de 15 min n'est plus signalé
        if (value < limit + 15) jobs.add(new Job(key, now + (limit - value) * MIN, title, body));
    }

    private static void add(List<Job> jobs, String key, long due, String title, String body) {
        jobs.add(new Job(key, due, title, body));
    }
}
