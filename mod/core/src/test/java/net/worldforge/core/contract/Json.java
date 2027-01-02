package net.worldforge.core.contract;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Strict JSON parser for contract tests: fatal UTF-8, duplicate-key rejection, depth limit 16. Test-only. */
final class Json {
    static final int MAX_DEPTH = 16;

    static final class Reject extends RuntimeException {
        final String reason;

        Reject(String reason) {
            super(reason);
            this.reason = reason;
        }
    }

    static Object parse(byte[] bytes) {
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException e) {
            throw new Reject("bad-utf8");
        }
        if (!text.isEmpty() && text.charAt(0) == '\uFEFF') throw new Reject("bom");
        Parser p = new Parser(text);
        p.ws();
        Object v = p.value(1);
        p.ws();
        if (p.i != text.length()) throw new Reject("bad-json");
        return v;
    }

    private static final class Parser {
        final String s;
        int i;

        Parser(String s) {
            this.s = s;
        }

        void ws() {
            while (i < s.length() && " \t\n\r".indexOf(s.charAt(i)) >= 0) i++;
        }

        Object value(int depth) {
            if (i >= s.length()) throw new Reject("bad-json");
            char c = s.charAt(i);
            if (c == '{' || c == '[') {
                if (depth > MAX_DEPTH) throw new Reject("too-deep");
                return c == '{' ? object(depth) : array(depth);
            }
            if (c == '"') return string();
            if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            return number();
        }

        /** JSON numbers use ASCII digits 0-9 only (RFC 8259); Character.isDigit would accept Unicode digits. */
        static boolean asciiDigit(char c) {
            return c >= '0' && c <= '9';
        }

        Object number() {
            int start = i;
            if (i < s.length() && s.charAt(i) == '-') i++;
            if (i >= s.length() || !asciiDigit(s.charAt(i))) throw new Reject("bad-json");
            if (s.charAt(i) == '0') {
                i++;
            } else {
                while (i < s.length() && asciiDigit(s.charAt(i))) i++;
            }
            boolean fractional = false;
            if (i < s.length() && s.charAt(i) == '.') {
                fractional = true;
                i++;
                int d = i;
                while (i < s.length() && asciiDigit(s.charAt(i))) i++;
                if (d == i) throw new Reject("bad-json");
            }
            if (i < s.length() && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
                fractional = true;
                i++;
                if (i < s.length() && (s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
                int d = i;
                while (i < s.length() && asciiDigit(s.charAt(i))) i++;
                if (d == i) throw new Reject("bad-json");
            }
            String t = s.substring(start, i);
            double d;
            try {
                d = Double.parseDouble(t);
            } catch (NumberFormatException ex) {
                throw new Reject("bad-json");
            }
            if (!Double.isFinite(d)) throw new Reject("bad-json");
            if (!fractional) {
                try {
                    return Long.parseLong(t);
                } catch (NumberFormatException e) {
                    return d;
                }
            }
            return d;
        }

        Map<String, Object> object(int depth) {
            Map<String, Object> out = new LinkedHashMap<>();
            Set<String> seen = new HashSet<>();
            i++;
            ws();
            if (i < s.length() && s.charAt(i) == '}') { i++; return out; }
            for (;;) {
                ws();
                if (i >= s.length() || s.charAt(i) != '"') throw new Reject("bad-json");
                String k = string();
                if (!seen.add(k)) throw new Reject("duplicate-key");
                ws();
                if (i >= s.length() || s.charAt(i) != ':') throw new Reject("bad-json");
                i++;
                ws();
                out.put(k, value(depth + 1));
                ws();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == '}') { i++; return out; }
                throw new Reject("bad-json");
            }
        }

        List<Object> array(int depth) {
            List<Object> out = new ArrayList<>();
            i++;
            ws();
            if (i < s.length() && s.charAt(i) == ']') { i++; return out; }
            for (;;) {
                ws();
                out.add(value(depth + 1));
                ws();
                if (i < s.length() && s.charAt(i) == ',') { i++; continue; }
                if (i < s.length() && s.charAt(i) == ']') { i++; return out; }
                throw new Reject("bad-json");
            }
        }

        String string() {
            StringBuilder out = new StringBuilder();
            i++;
            for (;;) {
                if (i >= s.length()) throw new Reject("bad-json");
                char c = s.charAt(i);
                if (c == '"') { i++; return out.toString(); }
                if (c == '\\') {
                    if (i + 1 >= s.length()) throw new Reject("bad-json");
                    char e = s.charAt(i + 1);
                    switch (e) {
                        case '"': out.append('"'); break;
                        case '\\': out.append('\\'); break;
                        case '/': out.append('/'); break;
                        case 'b': out.append('\b'); break;
                        case 'f': out.append('\f'); break;
                        case 'n': out.append('\n'); break;
                        case 'r': out.append('\r'); break;
                        case 't': out.append('\t'); break;
                        case 'u':
                            if (i + 6 > s.length()) throw new Reject("bad-json");
                            String hex = s.substring(i + 2, i + 6);
                            if (!hex.matches("[0-9a-fA-F]{4}")) throw new Reject("bad-json");
                            out.append((char) Integer.parseInt(hex, 16));
                            i += 6;
                            continue;
                        default: throw new Reject("bad-json");
                    }
                    i += 2;
                    continue;
                }
                if (c < 0x20) throw new Reject("bad-json");
                out.append(c);
                i++;
            }
        }
    }

    /** Minimal JSON writer for comparisons (not canonical). */
    static String write(Object v) {
        StringBuilder sb = new StringBuilder();
        writeTo(v, sb);
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    private static void writeTo(Object v, StringBuilder sb) {
        if (v == null) sb.append("null");
        else if (v instanceof String str) {
            sb.append('"');
            for (int k = 0; k < str.length(); k++) {
                char ch = str.charAt(k);
                switch (ch) {
                    case '"': sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\n': sb.append("\\n"); break;
                    case '\r': sb.append("\\r"); break;
                    case '\t': sb.append("\\t"); break;
                    default:
                        if (ch < 0x20) sb.append(String.format("\\u%04x", (int) ch));
                        else sb.append(ch);
                }
            }
            sb.append('"');
        } else if (v instanceof Map) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) {
                if (!first) sb.append(',');
                first = false;
                writeTo(e.getKey(), sb);
                sb.append(':');
                writeTo(e.getValue(), sb);
            }
            sb.append('}');
        } else if (v instanceof List) {
            sb.append('[');
            boolean first = true;
            for (Object x : (List<Object>) v) {
                if (!first) sb.append(',');
                first = false;
                writeTo(x, sb);
            }
            sb.append(']');
        } else if (v instanceof Double d) {
            if (d == Math.rint(d) && Math.abs(d) < 1e21) sb.append(Long.toString((long) (double) d)).append(".0");
            else sb.append(d.toString());
        } else sb.append(v.toString());
    }
}
