package net.worldforge.core.contract;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Parity output canonical form, mirroring scripts/parity-canonical.mjs. Test-only. */
final class ParityCanonical {
    private ParityCanonical() {}

    static String canonical(Object v) {
        StringBuilder sb = new StringBuilder();
        write(v, sb);
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    static void write(Object v, StringBuilder sb) {
        if (v == null) sb.append("null");
        else if (v instanceof Boolean b) sb.append(b.booleanValue() ? "true" : "false");
        else if (v instanceof String s) string(s, sb);
        else if (v instanceof Long l) sb.append(l.longValue());
        else if (v instanceof Double d) sb.append(number(d));
        else if (v instanceof Map) {
            Map<String, Object> m = (Map<String, Object>) v;
            List<String> keys = new ArrayList<>(m.keySet());
            keys.sort(null);
            sb.append('{');
            boolean first = true;
            for (String k : keys) {
                if (!first) sb.append(',');
                first = false;
                string(k, sb);
                sb.append(':');
                write(m.get(k), sb);
            }
            sb.append('}');
        } else if (v instanceof List) {
            sb.append('[');
            boolean first = true;
            for (Object x : (List<Object>) v) {
                if (!first) sb.append(',');
                first = false;
                write(x, sb);
            }
            sb.append(']');
        } else throw new IllegalArgumentException("cannot canonicalise " + v.getClass());
    }

    static void string(String s, StringBuilder sb) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\t': sb.append("\\t"); break;
                case '\n': sb.append("\\n"); break;
                case '\f': sb.append("\\f"); break;
                case '\r': sb.append("\\r"); break;
                default:
                    // JSON.stringify escapes control characters and lone surrogates as backslash-uXXXX (lowercase hex).
                    if (c < 0x20 || (Character.isSurrogate(c) && !paired(s, i))) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
    }

    static boolean paired(String s, int i) {
        char c = s.charAt(i);
        if (Character.isHighSurrogate(c)) return i + 1 < s.length() && Character.isLowSurrogate(s.charAt(i + 1));
        return i > 0 && Character.isHighSurrogate(s.charAt(i - 1));
    }

    /** ECMAScript Number::toString, as JSON.stringify prints numbers. */
    static String number(double d) {
        if (d == 0.0) return "0";
        boolean neg = d < 0;
        double a = Math.abs(d);
        String js = Double.toString(a);
        int e = js.indexOf('E');
        String mant = e >= 0 ? js.substring(0, e) : js;
        int exp = e >= 0 ? Integer.parseInt(js.substring(e + 1)) : 0;
        int dot = mant.indexOf('.');
        String digits = mant.substring(0, dot) + mant.substring(dot + 1);
        int pointPos = dot + exp;
        int lead = 0;
        while (lead < digits.length() - 1 && digits.charAt(lead) == '0') { lead++; pointPos--; }
        digits = digits.substring(lead);
        int end = digits.length();
        while (end > 1 && digits.charAt(end - 1) == '0') end--;
        digits = digits.substring(0, end);
        int k = digits.length();
        int n = pointPos;
        StringBuilder out = new StringBuilder();
        if (k <= n && n <= 21) {
            out.append(digits);
            for (int i = k; i < n; i++) out.append('0');
        } else if (0 < n && n <= 21) {
            out.append(digits, 0, n).append('.').append(digits, n, k);
        } else if (-6 < n && n <= 0) {
            out.append("0.");
            for (int i = n; i < 0; i++) out.append('0');
            out.append(digits);
        } else {
            out.append(digits.charAt(0));
            if (k > 1) out.append('.').append(digits, 1, k);
            int ex = n - 1;
            out.append('e').append(ex >= 0 ? "+" : "-").append(Math.abs(ex));
        }
        return neg ? "-" + out : out.toString();
    }

    static String sha256(String s) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : h) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static String outputDigest(Object output, Object forwarded, boolean withForwarded) {
        if (output == null) return "-";
        String text = withForwarded ? canonical(output) + "\n" + canonical(forwarded) : canonical(output);
        return sha256(text);
    }
}
