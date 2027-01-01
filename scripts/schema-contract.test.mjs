// Contract v1 fixture tests (T1). Runs every fixture in schema/fixtures/v1 against
// its manifest expectation. Pseudonym, redaction, replay and erasure fixtures are
// checked for shape here and executed in T2/T5; log and GameTest fixtures in T3/T6.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { outputDigest } from "./parity-canonical.mjs";
import { loadContract, parseStrict, validateBundle, validateBundleBytes, validateEventBytes, forwardedForm, normaliseKey, Reject } from "./schema-contract.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const FIX = `${ROOT}/schema/fixtures/v1`;
const c = loadContract(ROOT);
const manifest = JSON.parse(readFileSync(`${FIX}/manifest.json`, "utf8"));
const byId = Object.fromEntries(manifest.fixtures.map((f) => [f.id, f]));
const bytesOf = (f) => readFileSync(`${FIX}/${f.file}`);
const jsonOf = (f) => JSON.parse(bytesOf(f).toString("utf8"));

const PSEUDONYM = /^p_[A-Za-z0-9_-]{43}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function deepEqual(a, b) {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

function shapeCheck(f) {
  if (f.file.endsWith(".wflog")) {
    assert.equal(bytesOf(f).subarray(0, 6).toString("latin1"), "WFLOG1", f.id);
    return { verdict: "shape-ok" };
  }
  const d = jsonOf(f);
  switch (f.kind) {
    case "pseudonym":
      assert.match(d.keyHex, /^[0-9a-f]{64}$/, f.id);
      assert.ok(typeof d.uuid === "string" || Array.isArray(d.uuidForms), f.id);
      assert.match(f.expectedOutput, PSEUDONYM, f.id);
      return { verdict: "shape-ok" };
    case "redaction":
      assert.equal(typeof d.input, "string", f.id);
      assert.equal(typeof d.playerRef, "boolean", f.id);
      assert.ok(Array.isArray(d.onlinePlayers), f.id);
      assert.equal(typeof f.expectedOutput, "string", f.id);
      return { verdict: "shape-ok" };
    case "replay": {
      assert.ok(isObj(d.stored), f.id);
      const inc = d.incoming ?? parseStrict(Buffer.from(d.incomingRaw, "utf8"));
      const a = validateEventBytes(c, Buffer.from(JSON.stringify(d.stored), "utf8"));
      const b = validateEventBytes(c, Buffer.from(JSON.stringify(inc), "utf8"));
      assert.equal(a.verdict === "accept" || a.verdict === "accept-stripped", true, f.id);
      return { verdict: deepEqual(a.output, b.output) ? "replay" : "fork" };
    }
    case "erasure":
      assert.ok(Array.isArray(d.log) && Array.isArray(d.erasures), f.id);
      for (const e of d.log) validateEventBytes(c, Buffer.from(JSON.stringify(e), "utf8"));
      for (const e of d.erasures) assert.ok(["chat", "player"].includes(e.scope), f.id);
      return { verdict: "shape-ok" };
    case "log":
      if (f.file.endsWith(".wflog")) {
        assert.equal(bytesOf(f).subarray(0, 6).toString("latin1"), "WFLOG1", f.id);
        return { verdict: "shape-ok" };
      }
      if (f.id === "I31") {
        assert.equal(typeof d.command, "string", f.id);
        assert.deepEqual(d.recorded, [], f.id);
        return { verdict: "shape-ok" };
      }
      assert.ok(Array.isArray(d.batches), f.id);
      for (const b of d.batches) {
        try {
          validateBundle(c, structuredClone(b));
        } catch (e) {
          if (f.scope === "contract") throw e;
        }
      }
      return { verdict: "shape-ok" };
    case "upload":
      assert.ok(isObj(d.headers) && isObj(d.body), f.id);
      if (d.headers["Content-Encoding"] && d.headers["Content-Encoding"] !== "identity") return { verdict: "reject", reason: "content-encoding" };
      try {
        validateBundle(c, structuredClone(d.body), f.context);
      } catch (e) {
        return { verdict: "reject", reason: e.reason };
      }
      return { verdict: "accept" };
    default:
      throw new Error(`unknown kind ${f.kind}`);
  }
}

/** Evaluate one fixture. Returns { verdict, reason?, output?, stripped? }. */
export function evaluate(f) {
  if (f.id === "I44") {
    const d = jsonOf(f);
    const res = validateBundle(c, structuredClone(d.input));
    const stored = d.storedCandidate.events[1];
    const keys = Object.keys(stored).sort().join(",");
    if (keys !== "epoch,offset,type") return { verdict: "reject", reason: "opaque-record-shape", output: res.output };
    return { verdict: "accept" };
  }
  if (f.kind === "bundle") {
    try {
      const r = validateBundleBytes(c, bytesOf(f), f.context);
      return { verdict: r.verdict, output: r.output, stripped: r.stripped };
    } catch (e) {
      if (e instanceof Reject) return { verdict: "reject", reason: e.reason };
      throw e;
    }
  }
  if (f.kind === "event") {
    try {
      const r = validateEventBytes(c, bytesOf(f), f.context);
      return { verdict: r.verdict, output: r.output, stripped: r.stripped };
    } catch (e) {
      if (e instanceof Reject) return { verdict: "reject", reason: e.reason };
      throw e;
    }
  }
  return shapeCheck(f);
}

const results = {};

test("manifest lists all 109 fixtures (35 valid, 74 invalid) and every file exists", () => {
  assert.equal(manifest.fixtures.length, 109);
  assert.equal(manifest.fixtures.filter((f) => f.file.startsWith("valid/")).length, 35);
  assert.equal(manifest.fixtures.filter((f) => f.file.startsWith("invalid/")).length, 74);
  assert.equal(new Set(manifest.fixtures.map((f) => f.file)).size, 109);
  for (const f of manifest.fixtures) assert.ok(existsSync(`${FIX}/${f.file}`), f.file);
  const ids = manifest.fixtures.map((f) => f.id);
  for (let i = 1; i <= 35; i++) assert.ok(ids.includes(`V${String(i).padStart(2, "0")}`));
  for (let i = 1; i <= 74; i++) assert.ok(ids.includes(`I${String(i).padStart(2, "0")}`));
});

for (const f of manifest.fixtures) {
  test(`${f.id} ${f.file}: ${f.expect}`, () => {
    const r = evaluate(f);
    results[f.id] = r.reason ? `${r.verdict}:${r.reason}` : r.verdict;
    if (f.scope !== "contract" && !["replay"].includes(f.kind)) {
      // Shape-only in T1: the manifest expectation is recorded, execution is deferred.
      if (f.kind === "upload") {
        assert.equal(r.verdict, "reject", f.id);
        assert.equal(r.reason, f.rejectReason, f.id);
      }
      return;
    }
    if (f.kind === "replay") {
      assert.equal(r.verdict, f.expect, f.id);
      return;
    }
    assert.equal(r.verdict, f.expect, `${f.id}: ${r.reason ?? ""}`);
    if (f.expect === "reject") assert.equal(r.reason, f.rejectReason, f.id);
    if (f.forwardedOutput !== undefined) assert.ok(deepEqual(forwardedForm(c, r.output), f.forwardedOutput), `${f.id}: forwarded form differs`);
    if (f.expectedOutput !== undefined && typeof f.expectedOutput === "object" && !Array.isArray(f.expectedOutput) && "events" in f.expectedOutput) {
      assert.ok(deepEqual(r.output, f.expectedOutput), `${f.id}: output differs`);
    }
    if (f.strippedCount !== undefined) assert.equal(r.stripped, f.strippedCount, f.id);
  });
}

test("schemaIsDraft202012AndValid", () => {
  assert.equal(c.schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.doesNotThrow(() => c.ajv.compile(c.schema));
});

function schemaHasPath(path) {
  // Walk bundle./event./placeholder. paths through $defs by name conventions.
  const parts = path.split(".");
  const defs = c.schema.$defs;
  if (parts[0] === "bundle") {
    let node = defs.bundle;
    for (const p of parts.slice(1)) {
      const props = node.properties ?? {};
      if (!(p in props)) return false;
      node = props[p].$ref ? defs[props[p].$ref.split("/").pop()] : props[p];
    }
    return true;
  }
  if (parts[0] === "placeholder") return "offset" in defs.placeholder.properties;
  if (parts[0] === "event" && parts.length === 2) return parts[1] in defs.eventEnvelope.properties || parts[1] === "type" || parts[1] === "payload";
  if (parts[0] === "event" && parts[2] === "payload") {
    const type = parts[1];
    const def = defs[`payload${type}`] ?? (["PlayerJoined", "PlayerLeft"].includes(type) ? defs.payloadPlayer : type === "PlayerPositionSample" ? defs.payloadPositionSample : undefined);
    if (!def) return c.map.eventTypes[type]?.reserved === true; // reserved types are not in the v1 schema
    let node = def;
    for (const p of parts.slice(3)) {
      if (!(p in (node.properties ?? {}))) return false;
      node = node.properties[p];
    }
    return true;
  }
  return false;
}

test("everyMapFieldExistsInSchema", () => {
  for (const f of c.map.fields) assert.ok(schemaHasPath(f.path), f.path);
});

test("everySchemaFieldHasExactlyOneCategory", () => {
  const paths = c.map.fields.map((f) => f.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const f of c.map.fields) assert.ok(c.map.categories.includes(f.category), f.path);
  const listed = new Set(paths);
  for (const k of Object.keys(c.schema.$defs.bundle.properties)) assert.ok(listed.has(`bundle.${k}`), k);
  for (const k of Object.keys(c.schema.$defs.eventEnvelope.properties)) assert.ok(listed.has(`event.${k}`), k);
  for (const t of ["WorldStarted", "WorldStopped", "Rollback", "Player", "PositionSample", "ChatMessage"]) {
    for (const k of Object.keys(c.schema.$defs[`payload${t}`].properties)) {
      const types = t === "Player" ? ["PlayerJoined", "PlayerLeft"] : t === "PositionSample" ? ["PlayerPositionSample"] : [t];
      for (const ty of types) assert.ok(listed.has(`event.${ty}.payload.${k}`), `${ty}.${k}`);
    }
  }
});

test("mapHasNoPositionCoarse", () => {
  const text = JSON.stringify(c.map) + JSON.stringify(c.schema);
  assert.ok(!text.includes("position_coarse"));
});

test("mapHasNoDenylistedFieldNames", () => {
  const deny = new Set(c.map.denylist.map((d) => d.toLowerCase()));
  assert.equal(deny.size, 26);
  for (const d of deny) assert.equal(normaliseKey(d), d, `denylist entry not normalised: ${d}`);
  for (const f of c.map.fields) for (const seg of f.path.split(".")) assert.ok(!deny.has(seg.toLowerCase()), f.path);
});

test("mapListsCrossCategoryFieldsExplicitly (G5)", () => {
  const cross = c.map.fields.filter((f) => f.crossCategory).map((f) => `${f.path}=${f.category}`).sort();
  const expected = [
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
    "event.ModificationApplied.payload.bbox=position_exact",
  ].sort();
  assert.deepEqual(cross, expected);
  // Every field whose category differs from its type's primary category is marked.
  for (const f of c.map.fields) {
    const m = /^event\.([A-Za-z]+)\.payload\./.exec(f.path);
    if (!m) continue;
    if (f.path.includes(".bbox.")) continue; // bbox members share bbox's category
    const differs = f.category !== c.map.eventTypes[m[1]].primaryCategory;
    assert.equal(Boolean(f.crossCategory), differs, f.path);
  }
});

test("R1: denylisted names rejected before stripping (I15, I35-I40)", () => {
  for (const id of ["I15", "I35", "I36", "I37", "I38", "I39", "I40", "I46"]) {
    const r = evaluate(byId[id]);
    assert.deepEqual([r.verdict, r.reason], ["reject", "denylisted-field"], id);
  }
  // Ordering proof: the same unknown object without the denylisted key is accepted and stripped.
  const base = jsonOf(byId.V01);
  const ok = structuredClone(base);
  ok.extra = { nested: { mood: "x" } };
  assert.equal(validateBundle(c, ok).verdict, "accept-stripped");
  const bad = structuredClone(base);
  bad.extra = { nested: { mood: "x", IP_Address: "x" } };
  assert.throws(() => validateBundle(c, bad), (e) => e.reason === "denylisted-field");
  // Denylisted key next to an unknown field that would otherwise be stripped.
  const bad2 = structuredClone(base);
  bad2.events[0].payload.extraUnknown = 1;
  bad2.events[0].payload.Player_Name = "Steve";
  assert.throws(() => validateBundle(c, bad2), (e) => e.reason === "denylisted-field");
});

test("R1: other unknown fields still stripped (V09, V29)", () => {
  for (const id of ["V09", "V29"]) {
    const r = evaluate(byId[id]);
    assert.equal(r.verdict, "accept-stripped", id);
    assert.ok(deepEqual(r.output, byId[id].expectedOutput), id);
  }
});

test("R2: opaque type pattern (V10, V30, I41-I43) and no tick/time on opaque records and placeholders (I13, I44, I45)", () => {
  for (const id of ["V10", "V30", "V24"]) {
    const r = evaluate(byId[id]);
    assert.equal(r.verdict, "accept", id);
    const rec = r.output.events ? r.output.events[1] ?? r.output : r.output;
    assert.deepEqual(Object.keys(rec).sort(), ["epoch", "offset", "type"], id);
  }
  for (const id of ["I41", "I42", "I43"]) assert.equal(evaluate(byId[id]).reason, "opaque-type", id);
  for (const id of ["I13", "I45"]) assert.equal(evaluate(byId[id]).reason, "placeholder-shape", id);
  assert.equal(evaluate(byId.I44).reason, "opaque-record-shape");
  const stored = evaluate(byId.V10).output.events[1];
  assert.ok(!("tick" in stored) && !("time" in stored));
});

test("pseudonymVectorFixturePresent (G3)", () => {
  assert.equal(byId.V14.expectedOutput, "p_U3WzIJZYb8t4BB5jDa_jNkTx_CDpMat0ZiGoVl_wEYI");
  assert.equal(byId.V15.expectedOutput, byId.V14.expectedOutput);
  const v25 = jsonOf(byId.V25);
  assert.equal(byId.V25.expectedOutput, byId.V14.expectedOutput);
  assert.deepEqual(v25.stringFormPseudonyms, {
    dashedLower: "p_aMlQyORerxPeDEdubLm81NmJZodTr2EmgsxPDvjAQGg",
    dashedUpper: "p_Z4bvUcY5WH0oVvG9SoUl7wWN48mycOSp4yMpKaTlo9A",
    undashed: "p_NuxFeQeAYN-2yV5Kep2WNnGzfF3VOp5LA5VcIfjLuTo",
  });
  for (const v of Object.values(v25.stringFormPseudonyms)) assert.notEqual(v, byId.V25.expectedOutput);
});

test("ajvPinnedExactly (G11)", () => {
  const pkg = JSON.parse(readFileSync(`${ROOT}/package.json`, "utf8"));
  assert.equal(pkg.devDependencies.ajv, "8.21.0");
  assert.equal(pkg.dependencies?.ajv, undefined);
  const lock = JSON.parse(readFileSync(`${ROOT}/package-lock.json`, "utf8"));
  assert.equal(lock.packages["node_modules/ajv"].version, "8.21.0");
  assert.ok(lock.packages["node_modules/ajv"].dev || lock.packages["node_modules/ajv"].devOptional);
});

test("secretsFileGitignored (G4)", () => {
  for (const p of ["config/worldforge-sync-secrets.json", "mod/config/worldforge-sync-secrets.json"]) {
    execFileSync("git", ["check-ignore", "-q", p], { cwd: ROOT });
  }
});

test("javaAndTsAgree: write TS verdicts for the Java test", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  // Always written (default mod/core/build/contract), so the Java comparison can require it.
  const out = process.env.WF_CONTRACT_VERDICTS || ROOT + "/mod/core/build/contract";
  mkdirSync(out, { recursive: true });
  const lines = manifest.fixtures.map((f) => `${f.id}\t${fixtureLine(f)}`);
  writeFileSync(`${out}/ts-verdicts.tsv`, lines.join("\n") + "\n");
  // Guardian fuzz corpus (non-contract parity cases) under schema/parity/guardian-fuzz.
  writeFileSync(`${out}/ts-parity.tsv`, parityLines().join("\n") + "\n");
});

/** verdict[:reason] TAB output digest (stored output, plus forwarded form for bundles). */
function fixtureLine(f) {
  const r = evaluate(f);
  const verdict = r.reason ? `${r.verdict}:${r.reason}` : r.verdict;
  let digest = "-";
  if (r.output !== undefined && r.output !== null && r.verdict !== "reject") {
    digest = f.kind === "bundle" ? outputDigest(r.output, forwardedForm(c, r.output)) : outputDigest(r.output);
  }
  return `${verdict}\t${digest}`;
}

const PARITY = `${ROOT}/schema/parity/guardian-fuzz`;
// D3 (ask-u6nwb2): multi-error cases pinning the §12 rejection order (first reason).
const ORDER = `${ROOT}/schema/parity/rejection-order`;
function parityLines() {
  return [...parityDir(PARITY), ...parityDir(ORDER)];
}
/**
 * ask-s7e7zk: manifest.json is the source of truth for a parity corpus. It lists every case with its kind,
 * optional context, the SHA-256 of the .bin and the expected verdict[:reason] and output digest.
 * cases.txt is kept, but only as a copy that must match the manifest. Fails on a missing manifest, a
 * missing, truncated or modified .bin, an extra unlisted .bin, a duplicate name, or a cases.txt drift.
 */
function loadParityManifest(dir) {
  const label = dir.split("/").pop();
  assert.ok(existsSync(`${dir}/manifest.json`), `${label}: manifest.json missing`);
  const m = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8"));
  const cases = m.cases;
  assert.ok(Array.isArray(cases) && cases.length > 0, `${label}: manifest has no cases`);
  assert.equal(m.count, cases.length, `${label}: manifest count differs from its case list`);
  const listed = new Set();
  for (const k of cases) {
    assert.match(k.name, /^[A-Za-z0-9._-]+$/, `${label}: bad case name ${k.name}`);
    assert.ok(!listed.has(k.name), `${label}: duplicate case ${k.name}`);
    listed.add(k.name);
    assert.ok(k.kind === "bundle" || k.kind === "event", `${label}: bad kind for ${k.name}`);
    assert.match(k.sha256, /^[0-9a-f]{64}$/, `${label}: bad sha256 for ${k.name}`);
  }
  const onDisk = readdirSync(dir).filter((f) => f.endsWith(".bin")).sort();
  const extra = onDisk.filter((f) => !listed.has(f.slice(0, -4)));
  assert.deepEqual(extra, [], `${label}: unlisted .bin files`);
  for (const k of cases) {
    assert.ok(existsSync(`${dir}/${k.name}.bin`), `${label}: ${k.name}.bin missing`);
    const sha = createHash("sha256").update(readFileSync(`${dir}/${k.name}.bin`)).digest("hex");
    assert.equal(sha, k.sha256, `${label}: ${k.name}.bin SHA-256 differs from manifest`);
  }
  // cases.txt kept in sync: same names, order, kinds and contexts as the manifest.
  assert.ok(existsSync(`${dir}/cases.txt`), `${label}: cases.txt missing`);
  const rows = readFileSync(`${dir}/cases.txt`, "utf8").split("\n").filter((l) => l.trim() !== "").map((line) => {
    const [name, kind, ctxRaw] = line.split("\t");
    return JSON.stringify([name, kind, ctxRaw ? JSON.parse(ctxRaw) : {}]);
  });
  const fromManifest = cases.map((k) => JSON.stringify([k.name, k.kind, k.context ?? {}]));
  assert.deepEqual(rows, fromManifest, `${label}: cases.txt differs from manifest.json`);
  return cases;
}
function parityDir(dir) {
  return loadParityManifest(dir).map((k) => {
    const ctx = k.context ?? {};
    const bytes = readFileSync(`${dir}/${k.name}.bin`);
    let line;
    try {
      const r = k.kind === "event" ? validateEventBytes(c, bytes, ctx) : validateBundleBytes(c, bytes, ctx);
      const digest = k.kind === "bundle" ? outputDigest(r.output, forwardedForm(c, r.output)) : outputDigest(r.output);
      line = `${k.name}\t${r.verdict}\t${digest}`;
    } catch (e) {
      if (e instanceof Reject) line = `${k.name}\treject:${e.reason}\t-`;
      else line = `${k.name}\tCRASH:${e?.constructor?.name}\t-`;
    }
    assert.equal(line, `${k.name}\t${k.verdict}\t${k.output}`, `${dir.split("/").pop()}: ${k.name} differs from manifest expectation`);
    return line;
  });
}

test("parity corpus: Guardian's 100 fuzz cases are committed under schema/parity", () => {
  const rows = loadParityManifest(PARITY);
  assert.equal(rows.length, 100);
  for (const l of parityLines()) assert.ok(!l.includes("CRASH"), l);
});

test("rejection order (D3, ask-u6nwb2): multi-error cases report the first reason required by CONTRACT-v1 §12", () => {
  const got = new Map(parityDir(ORDER).map((l) => l.split("\t")).map(([n, v]) => [n, v]));
  const exp = readFileSync(`${ORDER}/expected.txt`, "utf8").split("\n").filter((l) => l.trim() !== "");
  assert.equal(exp.length, 39);
  assert.equal(got.size, exp.length);
  for (const line of exp) {
    const [n, v] = line.split("\t");
    assert.equal(got.get(n), v, n);
  }
});

test("N1 (ask-wf7ksr): keys are normalised (lowercase, remove _ and -) before the denylist match", () => {
  for (const id of ["I47", "I48", "I49", "I50", "I51"]) {
    const r = evaluate(byId[id]);
    assert.deepEqual([r.verdict, r.reason], ["reject", "denylisted-field"], id);
  }
  const base = jsonOf(byId.V01);
  for (const key of ["player_id", "Game-Profile", "PLAYER-TEXTURES", "Textures", "player_nick-name", "Ip_Addr", "remote-address"]) {
    const b = structuredClone(base);
    b.events[0].payload[key] = "x";
    assert.throws(() => validateBundle(c, b), (e) => e.reason === "denylisted-field", key);
  }
  // Separators other than _ and - are not removed, and near names stay unknown fields.
  for (const key of ["player.name", "player+name", "names", "profileId"]) {
    const b = structuredClone(base);
    b.events[0].payload[key] = "x";
    assert.equal(validateBundle(c, b).verdict, "accept-stripped", key);
  }
  assert.equal(normaliseKey("Game-Profile"), "gameprofile");
});

test("N5: opaque records are stored locally and forwarded as offset-only placeholders (V32)", () => {
  const r = evaluate(byId.V32);
  assert.equal(r.verdict, "accept");
  assert.ok(deepEqual(r.output, byId.V32.expectedOutput));
  assert.ok(deepEqual(forwardedForm(c, r.output), byId.V32.forwardedOutput));
  assert.deepEqual(forwardedForm(c, r.output).events[1], { offset: 1 });
});

test("non-ASCII keys are rejected in TS (ask-3cbc73): dotted/dotless i, fullwidth, Cyrillic, sharp s, Greek sigma", () => {
  for (const id of ["I52", "I53", "I54", "I55"]) {
    const r = evaluate(byId[id]);
    assert.deepEqual([r.verdict, r.reason], ["reject", "non-ascii-key"], id);
  }
  const base = jsonOf(byId.V01);
  for (const key of ["straße", "Σigma", "ς", "naïve", "Kelvin"]) {
    const b = structuredClone(base);
    b.events[0].payload[key] = "x";
    assert.throws(() => validateBundle(c, b), (e) => e.reason === "non-ascii-key", JSON.stringify(key));
  }
  // JS and Java agree on the ASCII-only inputs; non-ASCII lowercasing is never relied on.
  assert.equal(normaliseKey("Player-Id"), "playerid");
});

test("F2 (ask-r6s4pn): JSON numbers accept ASCII digits 0-9 only", () => {
  const chat = readFileSync(`${FIX}/${byId.V03.file}`, "utf8");
  for (const bad of ["1\u0660.5", "\u0661.5", "1.\uFF15", "1e\u0662", "-\u0967", "\u0E51"]) {
    const raw = chat.replace("12.5", bad);
    assert.notEqual(raw, chat);
    assert.throws(() => parseStrict(Buffer.from(raw, "utf8")), (e) => e instanceof Reject && e.reason === "bad-json", JSON.stringify(bad));
  }
  assert.equal(typeof parseStrict(Buffer.from(chat, "utf8")), "object");
});

test("F4 (ask-r6s4pn): single-event validation reports accept-stripped when category rules change the event", () => {
  const e = readFileSync(`${FIX}/${byId.V03.file}`);
  for (const rc of [{ position_exact: false }, { player_ref: false }, { chat: false }]) {
    assert.equal(validateEventBytes(c, e, { receiverCategories: rc }).verdict, "accept-stripped", JSON.stringify(rc));
  }
  assert.equal(validateEventBytes(c, e, {}).verdict, "accept");
});

test("S-N4 (ask-vs47gd): ChatMessage.text maxLength 256 is in the schema and enforced by both validators", () => {
  assert.equal(c.schema.$defs.payloadChatMessage.properties.text.maxLength, 256);
  const r = evaluate(byId.I25);
  assert.deepEqual([r.verdict, r.reason], ["reject", "chat-too-long"]);
  const chat = jsonOf(byId.V03);
  const validate = c.ajv.compile({ $ref: `${c.schema.$id}#/$defs/payloadChatMessage` });
  assert.equal(validate({ ...chat.payload, text: "a".repeat(256) }), true);
  assert.equal(validate({ ...chat.payload, text: "a".repeat(257) }), false);
  assert.equal(validate({ ...chat.payload, text: "😀".repeat(256) }), true);
  assert.equal(validate({ ...chat.payload, text: "😀".repeat(257) }), false);
});

test("S-N5 (ask-vs47gd): $defs.opaqueRecord is closed; I44 storedCandidate fails against the raw schema", () => {
  assert.equal(c.schema.$defs.opaqueRecord.additionalProperties, false);
  const opaque = c.ajv.compile({ $ref: `${c.schema.$id}#/$defs/opaqueRecord` });
  const entry = c.ajv.compile({ $ref: `${c.schema.$id}#/$defs/eventOrPlaceholder` });
  const d = jsonOf(byId.I44);
  const stored = d.storedCandidate.events[1];
  assert.equal(opaque(stored), false);
  assert.equal(entry(stored), false);
  assert.equal(opaque({ offset: 1, epoch: 0, type: "NpcMoodChanged" }), true);
  assert.equal(opaque({ offset: 1, epoch: 0, type: "NpcMoodChanged", tick: 5 }), false);
});
