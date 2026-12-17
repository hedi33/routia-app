import com.hedirabhi.routia.proto.Proto;
import java.util.Arrays;

public class ProtoTest {
    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
    public static void main(String[] args) {
        check(Proto.hex(Proto.wrap(Proto.bytes(0x3E, 0x00))).equals("80 EE F0 02 3E 00 9E"), "trame KWP");
        byte[] msg = new byte[50];
        for (int i = 0; i < 50; i++) msg[i] = (byte) i;
        Proto.Assembler a = new Proto.Assembler();
        byte[] out = null;
        for (byte[] p : Proto.split(msg)) { check(p.length <= 20, "taille paquet"); out = a.add(p); }
        check(Arrays.equals(msg, out), "découpage et assemblage");
        check(Arrays.equals(Proto.unwrap(Proto.wrap(msg)), msg), "déballage");
        check(Proto.minutes(Proto.bytes(0x01, 0x0E)) == 270, "minutes");
        check(Proto.minutes(Proto.bytes(0xFF, 0xFF)) == null, "valeur absente");
        check("Conduite".equals(Proto.activity(Proto.bytes(3))), "activité");
        System.out.println("Protocole : tout est bon");
    }
}
