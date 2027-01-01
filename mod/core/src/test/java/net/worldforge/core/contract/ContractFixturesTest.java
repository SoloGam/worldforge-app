package net.worldforge.core.contract;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;

/**
 * Contract v1 fixture tests (T1), mirroring scripts/schema-contract.test.mjs.
 * Pseudonym, redaction, replay and erasure fixtures are checked for shape here and executed in T2/T5.
 */
class ContractFixturesTest {
    static Path root;
    static Contract c;
    static Path fix;
    static List<Map<String, Object>> fixtures;

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object v) {
        return (Map<String, Object>) v;
    }

    @BeforeAll
    static void load() throws Exception {
        Path p = Path.of("").toAbsolutePath();
        while (p != null && !Files.isDirectory(p.resolve("schema/fixtures/v1"))) p = p.getParent();
        if (p == null) throw new IllegalStateException("schema/fixtures/v1 not found");
        root = p;
        c = new Contract(root);
        fix = root.resolve("schema/fixtures/v1");
        Map<String, Object> manifest = obj(Json.parse(Files.readAllBytes(fix.resolve("manifest.json"))));
        fixtures = new ArrayList<>();
        for (Object f : (List<?>) manifest.get("fixtures")) fixtures.add(obj(f));
    }

    static Map<String, Object> byId(String id) {
        return fixtures.stream().filter(f -> id.equals(f.get("id"))).findFirst().orElseThrow();
    }

    static byte[] bytesOf(Map<String, Object> f) throws IOException {
        return Files.readAllBytes(fix.resolve((String) f.get("file")));
    }

    static Object jsonOf(Map<String, Object> f) throws IOException {
        return Json.parse(bytesOf(f));
    }

    static final class R {
        String verdict;
        String reason;
        Object output;
        int stripped;

        R(String verdict) {
            this.verdict = verdict;
        }

        String key() {
            return reason == null ? verdict : verdict + ":" + reason;
        }
    }

    @SuppressWarnings("unchecked")
    static R evaluate(Map<String, Object> f) throws IOException {
        String id = (String) f.get("id");
        String kind = (String) f.get("kind");
        Map<String, Object> context = f.get("context") instanceof Map ? obj(f.get("context")) : Map.of();
        if (id.equals("I44")) {
            Map<String, Object> d = obj(jsonOf(f));
            Contract.Result res = bundleOf(c, Contract.clone(d.get("input")), Map.of());
            if (res.reason != null) return reject(res.reason);
            Map<String, Object> stored = obj(obj(((List<?>) obj(d.get("storedCandidate")).get("events")).get(1)));
            if (!stored.keySet().equals(Set.of("epoch", "offset", "type"))) {
                R r = reject("opaque-record-shape");
                r.output = res.output;
                return r;
            }
            return new R("accept");
        }
        if (kind.equals("bundle")) {
            Contract.Result res = c.validateBundleBytes(bytesOf(f), context);
            return from(res);
        }
        if (kind.equals("event")) {
            return from(c.validateEventBytes(bytesOf(f), context));
        }
        return shape(f);
    }

    static Contract.Result bundleOf(Contract c, Object doc, Map<String, Object> context) {
        try {
            return c.validateBundle(doc, context);
        } catch (Json.Reject r) {
            return Contract.Result.reject(r.reason);
        }
    }

    static R from(Contract.Result res) {
        if (res.reason != null) return reject(res.reason);
        R r = new R(res.verdict);
        r.output = res.output;
        r.stripped = res.stripped;
        return r;
    }

    static R reject(String reason) {
        R r = new R("reject");
        r.reason = reason;
        return r;
    }

    static R shape(Map<String, Object> f) throws IOException {
        String id = (String) f.get("id");
        String kind = (String) f.get("kind");
        String file = (String) f.get("file");
        if (file.endsWith(".wflog")) {
            assertEquals("WFLOG1", new String(bytesOf(f), 0, 6, StandardCharsets.ISO_8859_1), id);
            return new R("shape-ok");
        }
        Map<String, Object> d = obj(jsonOf(f));
        switch (kind) {
            case "pseudonym" -> {
                assertTrue(((String) d.get("keyHex")).matches("^[0-9a-f]{64}$"), id);
                assertTrue(d.get("uuid") instanceof String || d.get("uuidForms") instanceof List, id);
                assertTrue(((String) f.get("expectedOutput")).matches("^p_[A-Za-z0-9_-]{43}$"), id);
                return new R("shape-ok");
            }
            case "redaction" -> {
                assertTrue(d.get("input") instanceof String, id);
                assertTrue(d.get("playerRef") instanceof Boolean, id);
                assertTrue(d.get("onlinePlayers") instanceof List, id);
                assertTrue(f.get("expectedOutput") instanceof String, id);
                return new R("shape-ok");
            }
            case "replay" -> {
                Object inc = d.containsKey("incoming") ? d.get("incoming")
                        : Json.parse(((String) d.get("incomingRaw")).getBytes(StandardCharsets.UTF_8));
                Contract.Result a = c.validateEventBytes(Json.write(d.get("stored")).getBytes(StandardCharsets.UTF_8), Map.of());
                Contract.Result b = c.validateEventBytes(Json.write(inc).getBytes(StandardCharsets.UTF_8), Map.of());
                assertTrue(a.reason == null, id);
                return new R(Contract.deepEquals(a.output, b.output) ? "replay" : "fork");
            }
            case "erasure" -> {
                assertTrue(d.get("log") instanceof List && d.get("erasures") instanceof List, id);
                for (Object e : (List<?>) d.get("log")) {
                    assertTrue(c.validateEventBytes(Json.write(e).getBytes(StandardCharsets.UTF_8), Map.of()).reason == null, id);
                }
                for (Object e : (List<?>) d.get("erasures")) {
                    assertTrue(List.of("chat", "player").contains(obj(e).get("scope")), id);
                }
                return new R("shape-ok");
            }
            case "log" -> {
                if (id.equals("I31")) {
                    assertTrue(d.get("command") instanceof String, id);
                    assertEquals(List.of(), d.get("recorded"), id);
                    return new R("shape-ok");
                }
                assertTrue(d.get("batches") instanceof List, id);
                return new R("shape-ok");
            }
            case "upload" -> {
                Map<String, Object> headers = obj(d.get("headers"));
                Object enc = headers.get("Content-Encoding");
                if (enc != null && !"identity".equals(enc)) return reject("content-encoding");
                Map<String, Object> context = f.get("context") instanceof Map ? obj(f.get("context")) : Map.of();
                Contract.Result res = bundleOf(c, Contract.clone(d.get("body")), context);
                return res.reason != null ? reject(res.reason) : new R("accept");
            }
            default -> throw new IllegalStateException("unknown kind " + kind);
        }
    }

    @TestFactory
    List<DynamicTest> everyFixtureMatchesItsManifestExpectation() {
        List<DynamicTest> tests = new ArrayList<>();
        for (Map<String, Object> f : fixtures) {
            tests.add(DynamicTest.dynamicTest(f.get("id") + " " + f.get("file") + ": " + f.get("expect"), () -> {
                R r = evaluate(f);
                String kind = (String) f.get("kind");
                String scope = (String) f.get("scope");
                if (!scope.equals("contract") && !kind.equals("replay")) {
                    if (kind.equals("upload")) {
                        assertEquals("reject", r.verdict, (String) f.get("id"));
                        assertEquals(f.get("rejectReason"), r.reason, (String) f.get("id"));
                    }
                    return;
                }
                assertEquals(f.get("expect"), r.verdict, f.get("id") + " " + r.reason);
                if ("reject".equals(f.get("expect"))) assertEquals(f.get("rejectReason"), r.reason, (String) f.get("id"));
                Object expected = f.get("expectedOutput");
                if (expected instanceof Map && obj(expected).containsKey("events")) {
                    assertTrue(Contract.deepEquals(r.output, expected), f.get("id") + ": output differs");
                }
                if (f.get("forwardedOutput") != null) {
                    assertTrue(Contract.deepEquals(c.forwardedForm(r.output), f.get("forwardedOutput")), f.get("id") + ": forwarded form differs");
                }
                if (f.get("strippedCount") instanceof Long n) assertEquals(n.longValue(), r.stripped, (String) f.get("id"));
            }));
        }
        return tests;
    }

    @Test
    void manifestListsAllFixtures() {
        assertEquals(109, fixtures.size());
        assertEquals(35, fixtures.stream().filter(f -> ((String) f.get("file")).startsWith("valid/")).count());
        assertEquals(74, fixtures.stream().filter(f -> ((String) f.get("file")).startsWith("invalid/")).count());
        Set<Object> files = new HashSet<>();
        for (Map<String, Object> f : fixtures) {
            files.add(f.get("file"));
            assertTrue(Files.exists(fix.resolve((String) f.get("file"))), (String) f.get("file"));
        }
        assertEquals(109, files.size());
        for (int i = 1; i <= 35; i++) assertTrue(byId(String.format("V%02d", i)) != null);
        for (int i = 1; i <= 74; i++) assertTrue(byId(String.format("I%02d", i)) != null);
    }

    @Test
    void schemaIsDraft202012() {
        assertEquals("https://json-schema.org/draft/2020-12/schema", c.schema.get("$schema"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void mapHasNoPositionCoarse() {
        assertFalse(Json.write(c.map).contains("position_coarse"));
        assertFalse(Json.write(c.schema).contains("position_coarse"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void mapHasNoDenylistedFieldNames() {
        List<Object> denyList = (List<Object>) c.map.get("denylist");
        assertEquals(26, new HashSet<>(denyList).size());
        for (Object d : denyList) assertEquals(d, Contract.normaliseKey((String) d), "denylist entry not normalised: " + d);
        for (Object f : (List<Object>) c.map.get("fields")) {
            for (String seg : ((String) obj(f).get("path")).split("\\.")) {
                assertFalse(c.deny.contains(Contract.normaliseKey(seg)), (String) obj(f).get("path"));
            }
        }
    }

    @Test
    void everySchemaFieldHasExactlyOneCategory() {
        Set<String> paths = new HashSet<>();
        for (Object f : (List<?>) c.map.get("fields")) {
            Map<String, Object> fm = obj(f);
            assertTrue(paths.add((String) fm.get("path")), "duplicate " + fm.get("path"));
            assertTrue(Contract.CATS.contains(fm.get("category")), (String) fm.get("path"));
        }
        Map<String, Object> defs = obj(c.schema.get("$defs"));
        for (String k : obj(obj(defs.get("bundle")).get("properties")).keySet()) assertTrue(paths.contains("bundle." + k), k);
        for (String k : obj(obj(defs.get("eventEnvelope")).get("properties")).keySet()) assertTrue(paths.contains("event." + k), k);
        Map<String, List<String>> payloadDefs = Map.of(
                "payloadWorldStarted", List.of("WorldStarted"),
                "payloadWorldStopped", List.of("WorldStopped"),
                "payloadRollback", List.of("Rollback"),
                "payloadPlayer", List.of("PlayerJoined", "PlayerLeft"),
                "payloadPositionSample", List.of("PlayerPositionSample"),
                "payloadChatMessage", List.of("ChatMessage"));
        for (Map.Entry<String, List<String>> e : payloadDefs.entrySet()) {
            for (String k : obj(obj(defs.get(e.getKey())).get("properties")).keySet()) {
                for (String t : e.getValue()) assertTrue(paths.contains("event." + t + ".payload." + k), t + "." + k);
            }
        }
    }

    @Test
    void everyMapFieldExistsInSchema() {
        Map<String, Object> defs = obj(c.schema.get("$defs"));
        for (Object f : (List<?>) c.map.get("fields")) {
            String path = (String) obj(f).get("path");
            String[] parts = path.split("\\.");
            boolean ok;
            if (parts[0].equals("bundle")) {
                Object node = defs.get("bundle");
                ok = true;
                for (int i = 1; i < parts.length && ok; i++) {
                    Map<String, Object> props = obj(obj(node).get("properties"));
                    if (props == null || !props.containsKey(parts[i])) { ok = false; break; }
                    Object next = props.get(parts[i]);
                    if (obj(next).get("$ref") instanceof String ref) next = defs.get(ref.substring(ref.lastIndexOf('/') + 1));
                    node = next;
                }
            } else if (parts[0].equals("placeholder")) {
                ok = obj(obj(defs.get("placeholder")).get("properties")).containsKey("offset");
            } else if (parts.length == 2) {
                ok = true;
            } else {
                String type = parts[1];
                Object def = defs.get("payload" + type);
                if (def == null && (type.equals("PlayerJoined") || type.equals("PlayerLeft"))) def = defs.get("payloadPlayer");
                if (def == null && type.equals("PlayerPositionSample")) def = defs.get("payloadPositionSample");
                if (def == null) {
                    ok = Boolean.TRUE.equals(obj(obj(c.map.get("eventTypes")).get(type)).get("reserved"));
                } else {
                    ok = true;
                    Object node = def;
                    for (int i = 3; i < parts.length && ok; i++) {
                        Map<String, Object> props = obj(obj(node).get("properties"));
                        if (props == null || !props.containsKey(parts[i])) { ok = false; break; }
                        node = props.get(parts[i]);
                    }
                }
            }
            assertTrue(ok, path);
        }
    }

    @Test
    void mapListsCrossCategoryFieldsExplicitly() {
        Set<String> cross = new HashSet<>();
        for (Object f : (List<?>) c.map.get("fields")) {
            Map<String, Object> fm = obj(f);
            if (Boolean.TRUE.equals(fm.get("crossCategory"))) cross.add(fm.get("path") + "=" + fm.get("category"));
        }
        Set<String> expected = Set.of(
                "event.Rollback.payload.requestedBy=player_ref",
                "event.PlayerPositionSample.payload.player=player_ref",
                "event.ChatMessage.payload.player=player_ref",
                "event.ChatMessage.payload.dimension=position_exact",
                "event.ChatMessage.payload.x=position_exact",
                "event.ChatMessage.payload.y=position_exact",
                "event.ChatMessage.payload.z=position_exact",
                "event.SuggestionOffered.payload.targetPlayer=player_ref",
                "event.ModificationApplied.payload.approver=player_ref",
                "event.ModificationUndoRequested.payload.approver=player_ref",
                "event.ModificationUndone.payload.approver=player_ref",
                "event.ModificationUndoRefused.payload.approver=player_ref",
                "event.ModificationUndoRefused.payload.blockingPositions=position_exact",
                "event.ModificationPreviewed.payload.dimension=position_exact",
                "event.ModificationPreviewed.payload.bbox=position_exact",
                "event.ModificationApplied.payload.dimension=position_exact",
                "event.ModificationApplied.payload.bbox=position_exact");
        assertEquals(expected, cross);
    }

    @Test
    void denylistedFieldNamesRejectedBeforeStripping() throws IOException {
        for (String id : List.of("I15", "I35", "I36", "I37", "I38", "I39", "I40", "I46", "I47", "I48", "I49", "I50", "I51")) {
            R r = evaluate(byId(id));
            assertEquals("reject", r.verdict, id);
            assertEquals("denylisted-field", r.reason, id);
        }
        Map<String, Object> base = obj(jsonOf(byId("V01")));
        Map<String, Object> ok = obj(Contract.clone(base));
        ok.put("extra", Map.of("nested", Map.of("mood", "x")));
        assertEquals("accept-stripped", bundleOf(c, ok, Map.of()).verdict);
        Map<String, Object> bad = obj(Contract.clone(base));
        bad.put("extra", Map.of("nested", Map.of("mood", "x", "IP_Address", "x")));
        assertEquals("denylisted-field", bundleOf(c, bad, Map.of()).reason);
    }

    @Test
    void n1KeysNormalisedBeforeDenylistMatch() throws IOException {
        Map<String, Object> base = obj(jsonOf(byId("V01")));
        for (String key : List.of("player_id", "Game-Profile", "PLAYER-TEXTURES", "Textures", "player_nick-name", "Ip_Addr", "remote-address")) {
            Map<String, Object> b = obj(Contract.clone(base));
            obj(obj(((List<?>) b.get("events")).get(0)).get("payload")).put(key, "x");
            assertEquals("denylisted-field", bundleOf(c, b, Map.of()).reason, key);
        }
        for (String key : List.of("player.name", "player+name", "names", "profileId")) {
            Map<String, Object> b = obj(Contract.clone(base));
            obj(obj(((List<?>) b.get("events")).get(0)).get("payload")).put(key, "x");
            assertEquals("accept-stripped", bundleOf(c, b, Map.of()).verdict, key);
        }
        assertEquals("gameprofile", Contract.normaliseKey("Game-Profile"));
    }

    @Test
    void otherUnknownFieldsStillStripped() throws IOException {
        for (String id : List.of("V09", "V29")) {
            R r = evaluate(byId(id));
            assertEquals("accept-stripped", r.verdict, id);
            assertTrue(Contract.deepEquals(r.output, byId(id).get("expectedOutput")), id);
        }
        assertEquals(3L, ((Number) byId("V09").get("strippedCount")).longValue());
    }

    @Test
    void opaqueTypePatternAndNoTickOrTime() throws IOException {
        for (String id : List.of("V10", "V30", "V24")) {
            R r = evaluate(byId(id));
            assertEquals("accept", r.verdict, id);
            Object rec = r.output instanceof Map && obj(r.output).get("events") instanceof List<?> l ? l.get(1) : r.output;
            assertEquals(Set.of("epoch", "offset", "type"), obj(rec).keySet(), id);
        }
        for (String id : List.of("I41", "I42", "I43")) assertEquals("opaque-type", evaluate(byId(id)).reason, id);
        for (String id : List.of("I13", "I45")) assertEquals("placeholder-shape", evaluate(byId(id)).reason, id);
        assertEquals("opaque-record-shape", evaluate(byId("I44")).reason);
    }

    @Test
    void n5OpaqueRecordsForwardedAsPlaceholders() throws IOException {
        R r = evaluate(byId("V32"));
        assertEquals("accept", r.verdict);
        assertTrue(Contract.deepEquals(c.forwardedForm(r.output), byId("V32").get("forwardedOutput")));
        Map<String, Object> ph = new java.util.LinkedHashMap<>();
        ph.put("offset", 1L);
        assertTrue(Contract.deepEquals(obj(((List<?>) obj(c.forwardedForm(r.output)).get("events")).get(1)), ph));
    }

    @Test
    void pseudonymVectorFixturePresent() throws IOException {
        String v = "p_U3WzIJZYb8t4BB5jDa_jNkTx_CDpMat0ZiGoVl_wEYI";
        assertEquals(v, byId("V14").get("expectedOutput"));
        assertEquals(v, byId("V15").get("expectedOutput"));
        assertEquals(v, byId("V25").get("expectedOutput"));
        Map<String, Object> forms = obj(obj(jsonOf(byId("V25"))).get("stringFormPseudonyms"));
        assertEquals("p_aMlQyORerxPeDEdubLm81NmJZodTr2EmgsxPDvjAQGg", forms.get("dashedLower"));
        assertEquals("p_Z4bvUcY5WH0oVvG9SoUl7wWN48mycOSp4yMpKaTlo9A", forms.get("dashedUpper"));
        assertEquals("p_NuxFeQeAYN-2yV5Kep2WNnGzfF3VOp5LA5VcIfjLuTo", forms.get("undashed"));
    }

    @Test
    void secretsFileGitignored() throws Exception {
        for (String p : List.of("config/worldforge-sync-secrets.json", "mod/config/worldforge-sync-secrets.json")) {
            Process proc = new ProcessBuilder("git", "check-ignore", "-q", p).directory(root.toFile()).start();
            assertEquals(0, proc.waitFor(), p);
        }
    }

    /**
     * javaAndTsAgree: always compares the Java verdicts with ts-verdicts.tsv written by
     * scripts/schema-contract.test.mjs (npm test). Fails on a missing file, a missing or extra
     * fixture, or any verdict mismatch. WF_CONTRACT_VERDICTS overrides the directory.
     * CI sets WF_CONTRACT_REQUIRE_TS=1 so a missing ts-verdicts.tsv fails; without it a standalone
     * ./gradlew build (mod job) skips the comparison when npm test has not run.
     */
    @Test
    void javaAndTsAgree() throws IOException {
        StringBuilder sb = new StringBuilder();
        for (Map<String, Object> f : fixtures) sb.append(f.get("id")).append('\t').append(fixtureLine(f)).append('\n');
        String dir = System.getenv("WF_CONTRACT_VERDICTS");
        Path out = dir != null && !dir.isBlank() ? Path.of(dir) : root.resolve("mod/core/build/contract");
        Files.createDirectories(out);
        Files.writeString(out.resolve("java-verdicts.tsv"), sb.toString());
        StringBuilder pb = new StringBuilder();
        for (String line : parityLines()) pb.append(line).append('\n');
        Files.writeString(out.resolve("java-parity.tsv"), pb.toString());
        boolean required = "1".equals(System.getenv("WF_CONTRACT_REQUIRE_TS"));
        Path ts = out.resolve("ts-verdicts.tsv");
        Path tsp = out.resolve("ts-parity.tsv");
        if (!Files.exists(ts) && !Files.exists(tsp) && !required) return; // standalone ./gradlew build without a prior npm test
        assertTrue(Files.exists(ts), "ts-verdicts.tsv missing in " + out + " (run npm test first)");
        assertTrue(Files.exists(tsp), "ts-parity.tsv missing in " + out + " (run npm test first)");
        List<String> tsLines = Files.readAllLines(ts);
        List<String> javaLines = sb.toString().lines().toList();
        assertEquals(fixtures.size(), tsLines.size(), "TS verdict count differs from manifest");
        assertEquals(tsLines, javaLines, "Java and TS verdicts or outputs differ");
        // Both directions: every Java line must be in the TS file and every TS line in the Java file.
        assertEquals(new HashSet<>(javaLines), new HashSet<>(tsLines), "Java/TS verdict sets differ");
        List<String> javaParity = pb.toString().lines().toList();
        List<String> tsParity = Files.readAllLines(tsp);
        long guardian = parityManifest(root.resolve("schema/parity/guardian-fuzz")).size();
        long order = parityManifest(root.resolve("schema/parity/rejection-order")).size();
        assertEquals(100, guardian, "Guardian parity corpus size");
        assertEquals(17, order, "rejection-order corpus size");
        assertEquals(guardian + order, javaParity.size(), "parity corpus size");
        // D3: each rejection-order case reports the first reason required by CONTRACT-v1 §12.
        Map<String, String> javaByName = new HashMap<>();
        for (String line : javaParity) javaByName.put(line.split("\t")[0], line.split("\t")[1]);
        for (String line : Files.readAllLines(root.resolve("schema/parity/rejection-order/expected.txt"))) {
            if (line.isBlank()) continue;
            String[] parts = line.split("\t");
            assertEquals(parts[1], javaByName.get(parts[0]), "§12 first reason: " + parts[0]);
        }
        assertEquals(javaParity.size(), tsParity.size(), "TS parity count differs");
        assertEquals(tsParity, javaParity, "Java and TS parity corpus results differ");
        assertEquals(new HashSet<>(javaParity), new HashSet<>(tsParity), "Java/TS parity sets differ");
    }

    /** verdict[:reason] TAB output digest (stored output, plus forwarded form for bundles). */
    String fixtureLine(Map<String, Object> f) throws IOException {
        R r = evaluate(f);
        String digest = "-";
        if (r.output != null && !"reject".equals(r.verdict)) {
            boolean bundle = "bundle".equals(f.get("kind"));
            digest = ParityCanonical.outputDigest(r.output, bundle ? c.forwardedForm(r.output) : null, bundle);
        }
        return r.key() + "\t" + digest;
    }

    @SuppressWarnings("unchecked")
    List<String> parityLines() throws IOException {
        List<String> out = parityDir(root.resolve("schema/parity/guardian-fuzz"));
        // D3 (ask-u6nwb2): multi-error cases pinning the §12 rejection order (first reason).
        out.addAll(parityDir(root.resolve("schema/parity/rejection-order")));
        return out;
    }

    static String sha256Hex(byte[] b) throws IOException {
        try {
            byte[] h = java.security.MessageDigest.getInstance("SHA-256").digest(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : h) sb.append(String.format("%02x", x));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    /**
     * ask-s7e7zk: manifest.json is the source of truth for a parity corpus (SHA-256, expected verdict[:reason]
     * and output digest per case). cases.txt is kept only as a copy that must match the manifest. Fails on a
     * missing manifest, a missing, truncated or modified .bin, an extra unlisted .bin, a duplicate name, or a
     * cases.txt drift.
     */
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> parityManifest(Path dir) throws IOException {
        String label = dir.getFileName().toString();
        Path mf = dir.resolve("manifest.json");
        assertTrue(Files.exists(mf), label + ": manifest.json missing");
        Map<String, Object> m = obj(Json.parse(Files.readAllBytes(mf)));
        assertTrue(m.get("cases") instanceof List<?>, label + ": manifest has no cases");
        List<Map<String, Object>> cases = new ArrayList<>();
        for (Object o : (List<?>) m.get("cases")) cases.add(obj(o));
        assertTrue(!cases.isEmpty(), label + ": manifest has no cases");
        assertEquals((long) cases.size(), Contract.lng(m.get("count")), label + ": manifest count differs from its case list");
        Set<String> listed = new HashSet<>();
        for (Map<String, Object> k : cases) {
            String name = String.valueOf(k.get("name"));
            assertTrue(name.matches("[A-Za-z0-9._-]+"), label + ": bad case name " + name);
            assertTrue(listed.add(name), label + ": duplicate case " + name);
            assertTrue("bundle".equals(k.get("kind")) || "event".equals(k.get("kind")), label + ": bad kind for " + name);
            assertTrue(String.valueOf(k.get("sha256")).matches("[0-9a-f]{64}"), label + ": bad sha256 for " + name);
        }
        List<String> extra = new ArrayList<>();
        try (java.util.stream.Stream<Path> files = Files.list(dir)) {
            for (Path f : files.sorted().toList()) {
                String fn = f.getFileName().toString();
                if (fn.endsWith(".bin") && !listed.contains(fn.substring(0, fn.length() - 4))) extra.add(fn);
            }
        }
        assertEquals(List.of(), extra, label + ": unlisted .bin files");
        for (Map<String, Object> k : cases) {
            Path f = dir.resolve(k.get("name") + ".bin");
            assertTrue(Files.exists(f), label + ": " + k.get("name") + ".bin missing");
            assertEquals(k.get("sha256"), sha256Hex(Files.readAllBytes(f)), label + ": " + k.get("name") + ".bin SHA-256 differs from manifest");
        }
        // cases.txt kept in sync: same names, order, kinds and contexts as the manifest.
        Path ct = dir.resolve("cases.txt");
        assertTrue(Files.exists(ct), label + ": cases.txt missing");
        List<String> rows = new ArrayList<>();
        for (String line : Files.readAllLines(ct)) {
            if (line.isBlank()) continue;
            String[] parts = line.split("\t", -1);
            String ctx = parts.length > 2 && !parts[2].isEmpty() ? canonicalCtx(Json.parse(parts[2].getBytes(StandardCharsets.UTF_8))) : "{}";
            rows.add(parts[0] + "\t" + parts[1] + "\t" + ctx);
        }
        List<String> fromManifest = new ArrayList<>();
        for (Map<String, Object> k : cases) fromManifest.add(k.get("name") + "\t" + k.get("kind") + "\t" + canonicalCtx(k.get("context")));
        assertEquals(fromManifest, rows, label + ": cases.txt differs from manifest.json");
        return cases;
    }

    static String canonicalCtx(Object ctx) {
        if (!Contract.isObj(ctx)) return "{}";
        return ParityCanonical.canonical(ctx);
    }

    @SuppressWarnings("unchecked")
    List<String> parityDir(Path dir) throws IOException {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> k : parityManifest(dir)) {
            String name = (String) k.get("name");
            String kind = (String) k.get("kind");
            Map<String, Object> ctx = Contract.isObj(k.get("context")) ? obj(k.get("context")) : Map.of();
            byte[] bytes = Files.readAllBytes(dir.resolve(name + ".bin"));
            Contract.Result res = kind.equals("event") ? c.validateEventBytes(bytes, ctx) : c.validateBundleBytes(bytes, ctx);
            String line;
            if (res.reason != null || res.output == null) {
                line = name + "\treject:" + res.reason + "\t-";
            } else {
                boolean bundle = kind.equals("bundle");
                line = name + "\t" + res.verdict + "\t"
                        + ParityCanonical.outputDigest(res.output, bundle ? c.forwardedForm(res.output) : null, bundle);
            }
            assertEquals(name + "\t" + k.get("verdict") + "\t" + k.get("output"), line,
                    dir.getFileName() + ": " + name + " differs from manifest expectation");
            out.add(line);
        }
        return out;
    }

    @Test
    void nonAsciiKeysRejected() throws IOException {
        for (String id : List.of("I52", "I53", "I54", "I55")) {
            R r = evaluate(byId(id));
            assertEquals("reject", r.verdict, id);
            assertEquals("non-ascii-key", r.reason, id);
        }
        Map<String, Object> base = obj(jsonOf(byId("V01")));
        for (String key : List.of("straße", "Σigma", "ς", "naïve", "Kelvin", "PLAYİD", "playerıd", "ＰlayerId")) {
            Map<String, Object> b = obj(Contract.clone(base));
            obj(obj(((List<?>) b.get("events")).get(0)).get("payload")).put(key, "x");
            assertEquals("non-ascii-key", bundleOf(c, b, Map.of()).reason, key);
        }
        assertEquals("playerid", Contract.normaliseKey("Player-Id"));
    }

    @Test
    void unicodeDigitsRejectedInNumbers() throws IOException {
        String chat = Files.readString(fix.resolve((String) byId("V03").get("file")));
        for (String bad : List.of("1\u0660.5", "\u0661.5", "1.\uFF15", "1e\u0662", "-\u0967", "\u0E51")) {
            String raw = chat.replace("12.5", bad);
            assertFalse(raw.equals(chat));
            Json.Reject r = assertThrows(Json.Reject.class, () -> Json.parse(raw.getBytes(StandardCharsets.UTF_8)), bad);
            assertEquals("bad-json", r.reason, bad);
        }
        Json.parse(chat.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void chatTextMaxLengthInSchemaAndEnforced() throws IOException {
        Map<String, Object> schema = obj(Json.parse(Files.readAllBytes(root.resolve("schema/worldforge-export-v1.schema.json"))));
        Map<String, Object> text = obj(obj(obj(obj(schema.get("$defs")).get("payloadChatMessage")).get("properties")).get("text"));
        assertEquals(256L, text.get("maxLength"));
        R r = evaluate(byId("I25"));
        assertEquals("reject", r.verdict);
        assertEquals("chat-too-long", r.reason);
    }
}
