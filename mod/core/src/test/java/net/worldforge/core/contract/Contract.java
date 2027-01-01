package net.worldforge.core.contract;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Contract v1 validation pipeline for tests (CONTRACT-v1 §12), mirroring scripts/schema-contract.mjs.
 * Structural checks implement the subset of schema/worldforge-export-v1.schema.json that the fixtures use;
 * no JSON library is added to the core.
 */
final class Contract {
    static final int MAX_BYTES = 262144;
    static final long SAFE_MAX = 9007199254740991L;
    static final List<String> CATS = List.of("core", "npc", "player_ref", "position_exact", "chat");
    static final Set<String> BUNDLE_KEYS = Set.of("format", "schemaVersion", "worldId", "epoch", "fromOffset", "categories",
            "modVersion", "loader", "mcVersion", "packFingerprint", "exportedAt", "snapshots", "events", "knowledge");
    static final Set<String> EVENT_KEYS = Set.of("offset", "epoch", "type", "category", "causeIds", "tick", "time", "payload");
    static final Pattern SEMVER = Pattern.compile("^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$");
    static final Pattern PSEUDONYM = Pattern.compile("^p_[A-Za-z0-9_-]{43}$");
    static final Pattern UUID = Pattern.compile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    static final Pattern DIMENSION = Pattern.compile("^[a-z0-9_.-]+:[a-z0-9_./-]+$");
    static final Pattern FINGERPRINT = Pattern.compile("^sha256:[0-9a-f]{64}$");

    final Map<String, Object> schema;
    final Map<String, Object> map;
    final Set<String> deny = new HashSet<>();
    final Set<String> defined = new HashSet<>();
    final Map<String, String> primary = new LinkedHashMap<>();
    final Pattern opaqueType;

    @SuppressWarnings("unchecked")
    Contract(Path root) throws Exception {
        schema = (Map<String, Object>) Json.parse(Files.readAllBytes(root.resolve("schema/worldforge-export-v1.schema.json")));
        map = (Map<String, Object>) Json.parse(Files.readAllBytes(root.resolve("schema/field-categories-v1.json")));
        for (Object d : (List<Object>) map.get("denylist")) deny.add(((String) d).toLowerCase(java.util.Locale.ROOT));
        for (Map.Entry<String, Object> e : ((Map<String, Object>) map.get("eventTypes")).entrySet()) {
            Map<String, Object> t = (Map<String, Object>) e.getValue();
            if (Boolean.TRUE.equals(t.get("defined"))) defined.add(e.getKey());
            primary.put(e.getKey(), (String) t.get("primaryCategory"));
        }
        opaqueType = Pattern.compile((String) map.get("opaqueTypePattern"));
    }

    static final class Result {
        String verdict;
        String reason;
        Object output;
        int stripped;

        static Result reject(String reason) {
            Result r = new Result();
            r.verdict = "reject";
            r.reason = reason;
            return r;
        }
    }

    /** N5: forwarded / re-exported form: locally stored opaque records become { offset }. */
    Object forwardedForm(Object output) {
        Object fwd = clone(output);
        if (isObj(fwd) && obj(fwd).get("events") instanceof List<?>) {
            List<Object> evs = arr(obj(fwd).get("events"));
            for (int i = 0; i < evs.size(); i++) evs.set(i, fixForward(evs.get(i)));
        } else {
            fwd = fixForward(fwd);
        }
        return fwd;
    }

    private Object fixForward(Object e) {
        if (isObj(e) && obj(e).get("type") instanceof String t && !defined.contains(t) && obj(e).containsKey("epoch")) {
            Map<String, Object> ph = new LinkedHashMap<>();
            ph.put("offset", obj(e).get("offset"));
            return ph;
        }
        return e;
    }

    static void reject(String reason) {
        throw new Json.Reject(reason);
    }

    static boolean isObj(Object v) {
        return v instanceof Map;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object v) {
        return (Map<String, Object>) v;
    }

    @SuppressWarnings("unchecked")
    static List<Object> arr(Object v) {
        return (List<Object>) v;
    }

    static boolean isInt(Object v) {
        return v instanceof Long;
    }

    static boolean safeInt(Object v) {
        return v instanceof Long l && l >= 0 && l <= SAFE_MAX;
    }

    static int cpLen(String s) {
        return s.codePointCount(0, s.length());
    }

    @SuppressWarnings("unchecked")
    static Object clone(Object v) {
        if (v instanceof Map) {
            Map<String, Object> m = new LinkedHashMap<>();
            for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) m.put(e.getKey(), clone(e.getValue()));
            return m;
        }
        if (v instanceof List) {
            List<Object> l = new ArrayList<>();
            for (Object x : (List<Object>) v) l.add(clone(x));
            return l;
        }
        return v;
    }

    @SuppressWarnings("unchecked")
    static boolean deepEquals(Object a, Object b) {
        if (a instanceof Map && b instanceof Map) {
            Map<String, Object> ma = (Map<String, Object>) a;
            Map<String, Object> mb = (Map<String, Object>) b;
            if (!ma.keySet().equals(mb.keySet())) return false;
            for (String k : ma.keySet()) if (!deepEquals(ma.get(k), mb.get(k))) return false;
            return true;
        }
        if (a instanceof List && b instanceof List) {
            List<Object> la = (List<Object>) a;
            List<Object> lb = (List<Object>) b;
            if (la.size() != lb.size()) return false;
            for (int i = 0; i < la.size(); i++) if (!deepEquals(la.get(i), lb.get(i))) return false;
            return true;
        }
        if (a instanceof Number && b instanceof Number) return ((Number) a).doubleValue() == ((Number) b).doubleValue();
        return a == null ? b == null : a.equals(b);
    }

    /** N1: lowercase, then remove every '_' and '-'. */
    static String normaliseKey(String k) {
        return k.toLowerCase(java.util.Locale.ROOT).replace("_", "").replace("-", "");
    }

    /** F5: strings and keys must be well-formed UTF-16 (no lone surrogates). */
    static void checkWellFormed(Object v) {
        if (v instanceof String str) {
            for (int i = 0; i < str.length(); i++) {
                char ch = str.charAt(i);
                if (Character.isHighSurrogate(ch)) {
                    if (i + 1 >= str.length() || !Character.isLowSurrogate(str.charAt(i + 1))) reject("lone-surrogate");
                    i++;
                } else if (Character.isLowSurrogate(ch)) {
                    reject("lone-surrogate");
                }
            }
        } else if (v instanceof List<?> l) {
            for (Object x : l) checkWellFormed(x);
        } else if (v instanceof Map<?, ?> m) {
            for (Map.Entry<?, ?> en : m.entrySet()) {
                checkWellFormed(en.getKey());
                checkWellFormed(en.getValue());
            }
        }
    }

    /**
     * F3 / §12 step 3: integer-typed fields must be written as integer literals. A fraction or exponent form
     * parses to a Double (an integer literal that does not fit a long also does, and is rejected later as
     * out of range), so a Double on one of these fields is a non-integer lexical form. Same field list and
     * order as the TS checkIntegerLexical.
     */
    static void checkIntegerLexical(Object doc, boolean bundle) {
        if (!isObj(doc)) return;
        Map<String, Object> d = obj(doc);
        if (bundle) {
            for (String k : List.of("epoch", "fromOffset", "exportedAt")) if (d.get(k) instanceof Double) reject("schema");
            if (d.get("events") instanceof List<?> evs) for (Object e : evs) checkIntegerLexicalEvent(e);
        } else {
            checkIntegerLexicalEvent(d);
        }
    }

    static void checkIntegerLexicalEvent(Object ev) {
        if (!isObj(ev)) return;
        Map<String, Object> e = obj(ev);
        for (String k : List.of("offset", "epoch", "tick", "time")) if (e.get(k) instanceof Double) reject("schema");
        if (e.get("causeIds") instanceof List<?> ids) for (Object id : ids) if (id instanceof Double) reject("schema");
        if (isObj(e.get("payload"))) {
            Map<String, Object> p = obj(e.get("payload"));
            for (String k : List.of("logFormat", "fromEpoch", "toEpoch", "targetOffset", "branchFromOffset")) if (p.get(k) instanceof Double) reject("schema");
        }
    }

    /** N8: epochs are 0..9999 (cap of 10 000 epochs per world, §7). */
    static void checkEpochCap(Object doc, boolean bundle) {
        if (!isObj(doc)) return;
        Map<String, Object> d = obj(doc);
        if (bundle) {
            if (d.get("epoch") instanceof Long l && l > 9999) reject("epoch-cap");
            if (d.get("events") instanceof List<?> evs) for (Object e : evs) checkEpochCap(e, false);
            return;
        }
        if (d.get("epoch") instanceof Long l && l > 9999) reject("epoch-cap");
        if (isObj(d.get("payload"))) {
            Map<String, Object> p = obj(d.get("payload"));
            for (String k : List.of("fromEpoch", "toEpoch")) if (p.get(k) instanceof Long l && l > 9999) reject("epoch-cap");
        }
    }

    void checkDenylist(Object v) {
        if (v instanceof List<?> l) {
            for (Object x : l) checkDenylist(x);
        } else if (v instanceof Map<?, ?> m) {
            if (m.size() > 64) reject("too-many-keys");
            for (Object k : m.keySet()) {
                if (!((String) k).chars().allMatch(ch -> ch < 0x80)) reject("non-ascii-key");
                // F5: keys are printable ASCII (no space, no control characters, no DEL).
                // G3: an empty key "" is not a printable-ASCII key either.
                if (((String) k).isEmpty() || !((String) k).chars().allMatch(ch -> ch >= 0x21 && ch <= 0x7e)) reject("invalid-key-char");
                if (deny.contains(normaliseKey((String) k))) reject("denylisted-field");
                checkDenylist(m.get(k));
            }
        }
    }

    @SuppressWarnings("unchecked")
    Set<String> payloadKeys(String type) {
        Set<String> out = new HashSet<>();
        String prefix = "event." + type + ".payload.";
        for (Object f : (List<Object>) map.get("fields")) {
            String path = (String) obj(f).get("path");
            if (path.startsWith(prefix) && !path.substring(prefix.length()).contains(".")) out.add(path.substring(prefix.length()));
        }
        return out;
    }

    int stripEvent(Map<String, Object> e) {
        if (!e.containsKey("type")) return 0;
        int stripped = 0;
        if (e.get("type") instanceof String t && defined.contains(t)) {
            for (String k : new ArrayList<>(e.keySet())) {
                if (!EVENT_KEYS.contains(k)) {
                    e.remove(k);
                    stripped++;
                }
            }
            if (isObj(e.get("payload"))) {
                Map<String, Object> p = obj(e.get("payload"));
                Set<String> known = payloadKeys(t);
                for (String k : new ArrayList<>(p.keySet())) {
                    if (!known.contains(k)) {
                        p.remove(k);
                        stripped++;
                    }
                }
            }
        }
        return stripped;
    }

    int stripUnknown(Map<String, Object> b) {
        int stripped = 0;
        for (String k : new ArrayList<>(b.keySet())) {
            if (!BUNDLE_KEYS.contains(k)) {
                b.remove(k);
                stripped++;
            }
        }
        if (isObj(b.get("categories"))) {
            for (String k : obj(b.get("categories")).keySet()) if (!CATS.contains(k)) reject("unknown-category");
        }
        if (b.get("events") instanceof List<?> evs) {
            for (Object e : evs) if (isObj(e)) stripped += stripEvent(obj(e));
        }
        return stripped;
    }

    static void checkPlaceholderShape(Map<String, Object> e) {
        if (e.size() != 1 || !e.containsKey("offset")) reject("placeholder-shape");
    }

    static void checkPseudonym(Object v) {
        if (!(v instanceof String s) || !PSEUDONYM.matcher(s).matches()) reject("not-a-pseudonym");
    }

    String checkEntry(Map<String, Object> e, Map<String, Boolean> enabled) {
        if (!e.containsKey("type")) {
            checkPlaceholderShape(e);
            return "placeholder";
        }
        if (!(e.get("type") instanceof String t)) reject("schema");
        String t = (String) e.get("type");
        if (!defined.contains(t)) {
            if (!opaqueType.matcher(t).matches()) reject("opaque-type");
            if (!(e.get("category") instanceof String cat) || !CATS.contains(cat)) reject("unknown-category");
            for (String k : List.of("offset", "epoch")) if (!safeInt(e.get(k))) reject("schema");
            // N5: stored locally as an opaque record; forwarding turns it into a placeholder.
            return "opaque";
        }
        return "event";
    }

    void checkKnownEvent(Map<String, Object> e) {
        String type = (String) e.get("type");
        if (!(e.get("category") instanceof String cat) || !CATS.contains(cat)) reject("unknown-category");
        if (!e.get("category").equals(primary.get(type))) reject("tag-mismatch");
        if (e.get("causeIds") instanceof List<?> ids) {
            if (ids.size() > 16) reject("too-many-causes");
            long off = e.get("offset") instanceof Long l ? l : -1;
            for (int i = 0; i < ids.size(); i++) {
                if (!(ids.get(i) instanceof Long id)) reject("schema");
                long id = (Long) ids.get(i);
                if (id >= off) reject("cause-not-earlier");
                if (i > 0 && id <= (Long) ids.get(i - 1)) reject("cause-order");
            }
        }
        if (isObj(e.get("payload"))) {
            Map<String, Object> p = obj(e.get("payload"));
            List<String> fields = switch (type) {
                case "Rollback" -> List.of("requestedBy");
                case "PlayerJoined", "PlayerLeft", "PlayerPositionSample", "ChatMessage" -> List.of("player");
                default -> List.of();
            };
            for (String f : fields) if (p.containsKey(f)) checkPseudonym(p.get(f));
            if (type.equals("ChatMessage") && p.get("text") instanceof String s && cpLen(s) > 256) reject("chat-too-long");
        }
    }

    // ---- structural schema checks (subset used by contract v1) ----

    static void req(Map<String, Object> m, String... keys) {
        for (String k : keys) if (!m.containsKey(k)) reject("schema");
    }

    static void str(Object v, int max) {
        if (!(v instanceof String s) || cpLen(s) > max) reject("schema");
    }

    static void pattern(Object v, Pattern p, int max) {
        if (!(v instanceof String s) || !p.matcher(s).matches() || cpLen(s) > max) reject("schema");
    }

    void schemaBundle(Map<String, Object> b) {
        req(b, "format", "schemaVersion", "worldId", "epoch", "fromOffset", "categories", "modVersion", "loader", "mcVersion",
                "exportedAt", "snapshots", "events", "knowledge");
        if (!"worldforge-export".equals(b.get("format"))) reject("schema");
        pattern(b.get("schemaVersion"), SEMVER, 64);
        pattern(b.get("worldId"), UUID, 36);
        if (!safeInt(b.get("epoch")) || !safeInt(b.get("fromOffset")) || !safeInt(b.get("exportedAt"))) reject("schema");
        if (!isObj(b.get("categories"))) reject("schema");
        Map<String, Object> cats = obj(b.get("categories"));
        for (String k : CATS) {
            if (!(cats.get(k) instanceof Boolean)) reject("schema");
        }
        if (!Boolean.TRUE.equals(cats.get("core"))) reject("core-off");
        for (String k : List.of("modVersion", "loader", "mcVersion")) str(b.get(k), 64);
        if (b.containsKey("packFingerprint")) pattern(b.get("packFingerprint"), FINGERPRINT, 71);
        if (!(b.get("snapshots") instanceof List<?> snap)) reject("schema");
        else if (!((List<?>) b.get("snapshots")).isEmpty()) reject("snapshots-not-empty");
        if (!(b.get("knowledge") instanceof Map<?, ?> kn)) reject("schema");
        else if (!((Map<?, ?>) b.get("knowledge")).isEmpty()) reject("schema");
        if (!(b.get("events") instanceof List<?>)) reject("schema");
    }

    void schemaEvent(Map<String, Object> e) {
        req(e, "offset", "epoch", "type", "category", "causeIds", "tick", "time", "payload");
        for (String k : List.of("offset", "epoch", "tick", "time")) if (!safeInt(e.get(k))) reject("schema");
        if (!(e.get("causeIds") instanceof List<?> ids)) reject("schema");
        else {
            Set<Object> seen = new HashSet<>();
            for (Object id : (List<?>) e.get("causeIds")) if (!safeInt(id) || !seen.add(id)) reject("schema");
        }
        if (!isObj(e.get("payload"))) reject("schema");
        Map<String, Object> p = obj(e.get("payload"));
        switch ((String) e.get("type")) {
            case "WorldStarted" -> {
                req(p, "worldId", "modVersion", "loader", "mcVersion", "logFormat");
                pattern(p.get("worldId"), UUID, 36);
                for (String k : List.of("modVersion", "loader", "mcVersion")) str(p.get(k), 64);
                if (p.containsKey("packFingerprint")) pattern(p.get("packFingerprint"), FINGERPRINT, 71);
                if (!Long.valueOf(1).equals(p.get("logFormat"))) reject("schema");
            }
            case "WorldStopped" -> {
                if (p.containsKey("reason") && !List.of("stop", "shutdown").contains(p.get("reason"))) reject("schema");
            }
            case "Rollback" -> {
                req(p, "fromEpoch", "toEpoch", "targetOffset", "branchFromOffset");
                for (String k : List.of("fromEpoch", "toEpoch", "targetOffset", "branchFromOffset")) if (!safeInt(p.get(k))) reject("schema");
                if (p.containsKey("reason") && !"command".equals(p.get("reason"))) reject("schema");
            }
            case "PlayerJoined", "PlayerLeft" -> req(p, "player");
            case "PlayerPositionSample" -> {
                req(p, "dimension", "x", "y", "z");
                position(p);
            }
            case "ChatMessage" -> {
                req(p, "text");
                if (!(p.get("text") instanceof String)) reject("schema");
                position(p);
            }
            default -> reject("schema");
        }
    }

    static void position(Map<String, Object> p) {
        if (p.containsKey("dimension")) pattern(p.get("dimension"), DIMENSION, 128);
        for (String k : List.of("x", "y", "z")) if (p.containsKey(k) && !(p.get(k) instanceof Number)) reject("schema");
    }

    // ---- categories ----

    static Map<String, Boolean> receiverCategories(Map<String, Object> context) {
        Map<String, Boolean> out = new LinkedHashMap<>();
        Map<String, Object> rc = context != null && isObj(context.get("receiverCategories")) ? obj(context.get("receiverCategories")) : Map.of();
        for (String k : CATS) out.put(k, !Boolean.FALSE.equals(rc.get(k)));
        out.put("core", true);
        return out;
    }

    @SuppressWarnings("unchecked")
    List<String[]> crossFields(String type) {
        List<String[]> out = new ArrayList<>();
        String prefix = "event." + type + ".payload.";
        for (Object f : (List<Object>) map.get("fields")) {
            Map<String, Object> fm = obj(f);
            String path = (String) fm.get("path");
            if (path.startsWith(prefix) && Boolean.TRUE.equals(fm.get("crossCategory"))) {
                out.add(new String[] {path.substring(prefix.length()), (String) fm.get("category")});
            }
        }
        return out;
    }

    Object applyCategories(Map<String, Object> e, String kind, Map<String, Boolean> enabled) {
        if (kind.equals("placeholder")) {
            Map<String, Object> ph = new LinkedHashMap<>();
            ph.put("offset", e.get("offset"));
            return ph;
        }
        if (kind.equals("opaque")) {
            // F1: an opaque record whose (wire) category is disabled becomes an offset-only placeholder.
            if (Boolean.FALSE.equals(enabled.get((String) e.get("category")))) {
                Map<String, Object> ph = new LinkedHashMap<>();
                ph.put("offset", e.get("offset"));
                return ph;
            }
            Map<String, Object> op = new LinkedHashMap<>();
            op.put("offset", e.get("offset"));
            op.put("epoch", e.get("epoch"));
            op.put("type", e.get("type"));
            return op;
        }
        if (!enabled.get((String) e.get("category"))) {
            Map<String, Object> ph = new LinkedHashMap<>();
            ph.put("offset", e.get("offset"));
            return ph;
        }
        if (isObj(e.get("payload"))) {
            for (String[] fc : crossFields((String) e.get("type"))) {
                if (!enabled.get(fc[1])) obj(e.get("payload")).remove(fc[0]);
            }
        }
        return e;
    }

    static long lng(Object v) {
        return v instanceof Long l ? l : Long.MIN_VALUE;
    }

    void checkContinuity(List<Object> events) {
        for (int i = 1; i < events.size(); i++) {
            long a = lng(obj(events.get(i - 1)).get("offset"));
            long b = lng(obj(events.get(i)).get("offset"));
            if (b == a) reject("duplicate-offset");
            if (b != a + 1) reject("gap");
        }
    }

    void checkEpochs(List<Object> events, List<String> kinds, Object headerEpoch) {
        // S-N1: track the last NON-placeholder epoch, seeded from the envelope epoch, so a jump across a placeholder is caught.
        Object last = headerEpoch;
        // N7: a batch may cross at most one epoch boundary (one Rollback).
        int boundaries = 0;
        for (int i = 0; i < events.size(); i++) {
            if (kinds.get(i).equals("placeholder")) continue;
            if (kinds.get(i).equals("event") && "Rollback".equals(obj(events.get(i)).get("type")) && ++boundaries > 1) reject("multiple-epoch-boundaries");
            Map<String, Object> cur = obj(events.get(i));
            boolean isRollback = kinds.get(i).equals("event") && "Rollback".equals(cur.get("type"));
            if (i == 0 && isRollback) {
                // first event of the batch is a Rollback: its fromEpoch is not in the batch
            } else if (deepEquals(cur.get("epoch"), last)) {
                if (isRollback) reject("rollback-epoch");
            } else {
                if (!isRollback) reject("epoch-without-rollback");
                Map<String, Object> p = obj(cur.get("payload"));
                if (!deepEquals(p.get("fromEpoch"), last)) reject("rollback-epoch");
            }
            if (isRollback) checkRollback(cur);
            last = cur.get("epoch");
        }
    }

    void checkRollback(Map<String, Object> cur) {
        Map<String, Object> p = obj(cur.get("payload"));
        if (lng(p.get("toEpoch")) != lng(p.get("fromEpoch")) + 1 || !deepEquals(cur.get("epoch"), p.get("toEpoch"))) reject("rollback-epoch");
        if (!(lng(p.get("targetOffset")) < lng(p.get("branchFromOffset"))) || lng(p.get("branchFromOffset")) != lng(cur.get("offset"))) reject("rollback-target");
    }

    Result validateBundleBytes(byte[] bytes, Map<String, Object> context) {
        try {
            if (bytes.length > MAX_BYTES) reject("too-large");
            Object doc = Json.parse(bytes);
            // §12 step 3: lexical checks on the received bytes, before the format and version checks.
            checkIntegerLexical(doc, true);
            return validateBundle(doc, context);
        } catch (Json.Reject r) {
            return Result.reject(r.reason);
        }
    }

    Result validateBundle(Object doc0, Map<String, Object> context) {
        // §12 step 3: lone surrogates and the epoch cap, before the format and version checks.
        checkWellFormed(doc0);
        checkEpochCap(doc0, true);
        if (!isObj(doc0)) reject("schema");
        Map<String, Object> doc = obj(doc0);
        if (!"worldforge-export".equals(doc.get("format"))) reject("bad-format");
        if (!(doc.get("schemaVersion") instanceof String sv) || !SEMVER.matcher(sv).matches()) reject("bad-schema-version");
        // S-N3 / §12 step 4: schemaVersion length is checked before the major.
        String svText = (String) doc.get("schemaVersion");
        if (svText.codePointCount(0, svText.length()) > 64) reject("schema");
        if (!((String) doc.get("schemaVersion")).split("\\.")[0].equals("1")) reject("unsupported-major");
        checkDenylist(doc);
        int stripped = stripUnknown(doc);
        List<Object> events = doc.get("events") instanceof List<?> l ? arr(doc.get("events")) : new ArrayList<>();
        if (events.size() > 500) reject("too-many-events");
        if (isObj(doc.get("categories")) && Boolean.FALSE.equals(obj(doc.get("categories")).get("core"))) reject("core-off");
        Map<String, Boolean> enabled = receiverCategories(context);
        List<String> kinds = new ArrayList<>();
        for (Object e : events) {
            if (!isObj(e)) reject("schema");
            kinds.add(checkEntry(obj(e), enabled));
        }
        for (int i = 0; i < events.size(); i++) {
            if (kinds.get(i).equals("event")) {
                Map<String, Object> e = obj(events.get(i));
                if (!(e.get("category") instanceof String cat) || !CATS.contains(cat)) reject("unknown-category");
                if (!e.get("category").equals(primary.get((String) e.get("type")))) reject("tag-mismatch");
            }
        }
        if (doc.get("snapshots") instanceof List<?> s && !s.isEmpty()) reject("snapshots-not-empty");
        for (int i = 0; i < events.size(); i++) {
            Map<String, Object> e = obj(events.get(i));
            if (kinds.get(i).equals("event")) checkKnownEvent(e);
            else if (kinds.get(i).equals("placeholder") && !safeInt(e.get("offset"))) reject("schema");
        }
        schemaBundle(doc);
        for (int i = 0; i < events.size(); i++) if (kinds.get(i).equals("event")) schemaEvent(obj(events.get(i)));
        if (!events.isEmpty() && !deepEquals(doc.get("fromOffset"), obj(events.get(0)).get("offset"))) reject("from-offset-mismatch");
        if (!events.isEmpty() && obj(events.get(0)).containsKey("epoch") && !deepEquals(doc.get("epoch"), obj(events.get(0)).get("epoch"))) reject("epoch-mismatch");
        checkContinuity(events);
        checkEpochs(events, kinds, doc.get("epoch"));
        if (context != null && context.get("storedNextOffset") instanceof Long next && !events.isEmpty()) {
            if (lng(obj(events.get(0)).get("offset")) > next) reject("upload-gap");
        }
        boolean categoryChanged = false;
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < events.size(); i++) {
            Map<String, Object> e = obj(events.get(i));
            Object before = clone(e);
            Object o = applyCategories(e, kinds.get(i), enabled);
            if (kinds.get(i).equals("event") && !deepEquals(o, before)) categoryChanged = true;
            out.add(o);
        }
        Map<String, Object> output = new LinkedHashMap<>(doc);
        output.put("events", out);
        Result r = new Result();
        r.verdict = stripped > 0 || categoryChanged ? "accept-stripped" : "accept";
        r.output = output;
        r.stripped = stripped;
        return r;
    }

    Result validateEventBytes(byte[] bytes, Map<String, Object> context) {
        try {
            if (bytes.length > MAX_BYTES) reject("too-large");
            Object e0 = Json.parse(bytes);
            // §12 step 3: lone surrogates, integer lexical forms and the epoch cap, before any schema check.
            checkWellFormed(e0);
            checkIntegerLexical(e0, false);
            checkEpochCap(e0, false);
            if (!isObj(e0)) reject("schema");
            Map<String, Object> e = obj(e0);
            checkDenylist(e);
            int stripped = stripEvent(e);
            Map<String, Boolean> enabled = receiverCategories(context);
            String kind = checkEntry(e, enabled);
            if (kind.equals("event")) {
                if (!(e.get("category") instanceof String cat) || !CATS.contains(cat)) reject("unknown-category");
                if (!e.get("category").equals(primary.get((String) e.get("type")))) reject("tag-mismatch");
                checkKnownEvent(e);
                schemaEvent(e);
            } else if (kind.equals("placeholder")) {
                if (!safeInt(e.get("offset"))) reject("schema");
            }
            Object before = clone(e);
            Object output = applyCategories(e, kind, enabled);
            boolean categoryChanged = kind.equals("event") && !deepEquals(output, before);
            Result r = new Result();
            r.verdict = stripped > 0 || categoryChanged ? "accept-stripped" : "accept";
            r.output = output;
            r.stripped = stripped;
            return r;
        } catch (Json.Reject r) {
            return Result.reject(r.reason);
        }
    }
}
