package com.hedirabhi.routia.natif;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Protocole ITS, repris de tachy.html (v10.3). Aucune dépendance Android : testable seul. */
public final class Proto {
    private Proto() {}

    /** StartCommunication KWP2000 (Stoneridge). */
    public static final byte[] START = bytes(0x81, 0xEE, 0xF0, 0x81, 0xE0);

    public static byte[] bytes(int... v) {
        byte[] out = new byte[v.length];
        for (int i = 0; i < v.length; i++) out[i] = (byte) v[i];
        return out;
    }

    /** Trame 80 EE F0 [longueur] [message] [somme]. */
    public static byte[] wrap(byte[] msg) {
        byte[] f = new byte[msg.length + 5];
        f[0] = (byte) 0x80; f[1] = (byte) 0xEE; f[2] = (byte) 0xF0; f[3] = (byte) msg.length;
        System.arraycopy(msg, 0, f, 4, msg.length);
        int sum = 0;
        for (int i = 0; i < f.length - 1; i++) sum += f[i] & 0xFF;
        f[f.length - 1] = (byte) sum;
        return f;
    }

    /** Retire la trame KWP ; rend null si ce n'en est pas une. */
    public static byte[] unwrap(byte[] m) {
        if (m == null || m.length < 4 || (m[0] & 0xC0) != 0x80) return null;
        int len = m[0] & 0x3F, i = 3;
        if (len == 0) { len = m[3] & 0xFF; i = 4; }
        if (m.length < i + len) return null;
        return Arrays.copyOfRange(m, i, i + len);
    }

    /** Paquets FIFO : [nb (1er) ou 0][n° dès 1] + données. */
    public static List<byte[]> split(byte[] msg) {
        int chunk = 18, n = Math.max(1, (msg.length + chunk - 1) / chunk);
        List<byte[]> out = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            int from = i * chunk, size = Math.min(chunk, msg.length - from);
            byte[] p = new byte[size + 2];
            p[0] = (byte) (i == 0 ? n : 0); p[1] = (byte) (i + 1);
            System.arraycopy(msg, from, p, 2, size);
            out.add(p);
        }
        return out;
    }

    public static final class Assembler {
        private int total, next;
        private final java.io.ByteArrayOutputStream data = new java.io.ByteArrayOutputStream();

        /** Rend le message complet, ou null tant qu'il manque des paquets. */
        public byte[] add(byte[] p) {
            if (p.length < 2) { total = 0; return null; }
            int count = p[0] & 0xFF, num = p[1] & 0xFF;
            if (num == 1 && count >= 1) { total = count; next = 2; data.reset(); }
            else if (count == 0 && total != 0 && num == next) next++;
            else { total = 0; return null; }
            data.write(p, 2, p.length - 2);
            if (next <= total) return null;
            total = 0;
            return data.toByteArray();
        }
    }

    public static Integer minutes(byte[] v) {
        if (v == null || v.length == 0 || v.length > 4) return null;
        long m = 0;
        for (byte b : v) m = m * 256 + (b & 0xFF);
        return m >= 0xFBL << (8 * (v.length - 1)) ? null : (int) m;
    }

    public static String activity(byte[] v) {
        if (v == null || v.length == 0) return null;
        int x = v[v.length - 1] & 7;
        return x < 4 ? new String[]{"Repos", "Dispo", "Travail", "Conduite"}[x] : null;
    }

    public static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02X ", x & 0xFF));
        return s.toString().trim();
    }
}
