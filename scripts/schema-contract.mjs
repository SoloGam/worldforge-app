// Contract v1 validation pipeline (CONTRACT-v1 §12), used by scripts/schema-contract.test.mjs.
// Order: byte cap -> strict parse (UTF-8, duplicate keys, depth) -> format/major ->
// denylist (R1, any depth, before stripping) -> strip unknown fields -> schema (Ajv)
// -> map checks (tag, categories, placeholder/opaque shape R2, pseudonyms) ->
// category rules -> continuity and epoch rules.
import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";

export const MAX_BYTES = 262144;
export const MAX_DEPTH = 16;
const SAFE_MAX = Number.MAX_SAFE_INTEGER;

export class Reject extends Error {
  constructor(reason, detail = "") {
    super(detail ? `${reason}: ${detail}` : reason);
    this.reason = reason;
  }
}
const reject = (reason, detail) => {
  throw new Reject(reason, detail);
};

// ---------- strict JSON parser ----------
export function parseStrict(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    reject("bad-utf8");
  }
  if (text.charCodeAt(0) === 0xfeff) reject("bom", "leading UTF-8 BOM");
  const p = { s: text, i: 0, nonInt: new WeakMap() };
  ws(p);
  const v = value(p, 1);
  ws(p);
  if (p.i !== p.s.length) reject("bad-json", "trailing data");
  return v;
}
/** F3: remember containers holding a number written with a fraction or exponent (lexical, lost after parsing). */
export const NON_INTEGER_LEXICAL = new WeakMap();
function markNonInt(p, container, key) {
  let set = p.nonInt.get(container);
  if (!set) p.nonInt.set(container, (set = new Set()));
  set.add(key);
  NON_INTEGER_LEXICAL.set(container, set);
}
export const isNonIntegerLexical = (container, key) => NON_INTEGER_LEXICAL.get(container)?.has(key) === true;

function ws(p) {
  while (p.i < p.s.length && " \t\n\r".includes(p.s[p.i])) p.i++;
}
function value(p, depth) {
  const c = p.s[p.i];
  if (c === "{" || c === "[") {
    if (depth > MAX_DEPTH) reject("too-deep");
    return c === "{" ? object(p, depth) : array(p, depth);
  }
  if (c === '"') return string(p);
  for (const [lit, val] of [["true", true], ["false", false], ["null", null]]) {
    if (p.s.startsWith(lit, p.i)) {
      p.i += lit.length;
      return val;
    }
  }
  const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(p.s.slice(p.i));
  if (m) {
    p.i += m[0].length;
    const n = Number(m[0]);
    if (!Number.isFinite(n)) reject("bad-json", "non-finite number");
    if (m[2] !== undefined || m[3] !== undefined) p.nonIntLiteral = true;
    return n;
  }
  reject("bad-json", `unexpected character at ${p.i}`);
}
function object(p, depth) {
  const out = {};
  const seen = new Set();
  p.i++;
  ws(p);
  if (p.s[p.i] === "}") {
    p.i++;
    return out;
  }
  for (;;) {
    ws(p);
    if (p.s[p.i] !== '"') reject("bad-json", "expected key");
    const k = string(p);
    if (seen.has(k)) reject("duplicate-key");
    seen.add(k);
    ws(p);
    if (p.s[p.i] !== ":") reject("bad-json", "expected :");
    p.i++;
    ws(p);
    p.nonIntLiteral = false;
    const ov = value(p, depth + 1);
    if (p.nonIntLiteral) markNonInt(p, out, k);
    Object.defineProperty(out, k, { value: ov, enumerable: true, writable: true, configurable: true });
    ws(p);
    if (p.s[p.i] === ",") {
      p.i++;
      continue;
    }
    if (p.s[p.i] === "}") {
      p.i++;
      return out;
    }
    reject("bad-json", "expected , or }");
  }
}
function array(p, depth) {
  const out = [];
  p.i++;
  ws(p);
  if (p.s[p.i] === "]") {
    p.i++;
    return out;
  }
  for (;;) {
    ws(p);
    p.nonIntLiteral = false;
    const av = value(p, depth + 1);
    if (p.nonIntLiteral) markNonInt(p, out, out.length);
    out.push(av);
    ws(p);
    if (p.s[p.i] === ",") {
      p.i++;
      continue;
    }
    if (p.s[p.i] === "]") {
      p.i++;
      return out;
    }
    reject("bad-json", "expected , or ]");
  }
}
function string(p) {
  let out = "";
  p.i++;
  for (;;) {
    if (p.i >= p.s.length) reject("bad-json", "unterminated string");
    const c = p.s[p.i];
    if (c === '"') {
      p.i++;
      return out;
    }
    if (c === "\\") {
      const e = p.s[p.i + 1];
      const map = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
      if (e === "u") {
        const hex = p.s.slice(p.i + 2, p.i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) reject("bad-json", "bad escape");
        out += String.fromCharCode(parseInt(hex, 16));
        p.i += 6;
        continue;
      }
      if (!(e in map)) reject("bad-json", "bad escape");
      out += map[e];
      p.i += 2;
      continue;
    }
    if (c.charCodeAt(0) < 0x20) reject("bad-json", "control character in string");
    out += c;
    p.i++;
  }
}

// ---------- contract ----------
/** N1: lowercase, then remove every "_" and "-". */
export const normaliseKey = (k) => k.toLowerCase().replace(/[_-]/g, "");

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const cpLen = (s) => [...s].length;

export function loadContract(root) {
  const schema = JSON.parse(readFileSync(`${root}/schema/worldforge-export-v1.schema.json`, "utf8"));
  const map = JSON.parse(readFileSync(`${root}/schema/field-categories-v1.json`, "utf8"));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addSchema(schema);
  const compile = (ref) => ajv.compile({ $ref: `${schema.$id}${ref}` });
  return {
    schema,
    map,
    ajv,
    validateBundle: compile("#/$defs/bundle"),
    validateEvent: compile("#/$defs/eventOrPlaceholder"),
    deny: new Set(map.denylist.map((d) => d.toLowerCase())),
    categories: new Set(map.categories),
    defined: new Set(Object.entries(map.eventTypes).filter(([, t]) => t.defined).map(([n]) => n)),
    primary: Object.fromEntries(Object.entries(map.eventTypes).map(([n, t]) => [n, t.primaryCategory])),
    opaqueType: new RegExp(map.opaqueTypePattern),
  };
}

const BUNDLE_KEYS = new Set(["format", "schemaVersion", "worldId", "epoch", "fromOffset", "categories", "modVersion", "loader", "mcVersion", "packFingerprint", "exportedAt", "snapshots", "events", "knowledge"]);
const EVENT_KEYS = new Set(["offset", "epoch", "type", "category", "causeIds", "tick", "time", "payload"]);
const CATEGORY_KEYS = new Set(["core", "npc", "player_ref", "position_exact", "chat"]);
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const PSEUDONYM = /^p_[A-Za-z0-9_-]{43}$/;

function checkDenylist(c, v) {
  if (Array.isArray(v)) {
    for (const x of v) checkDenylist(c, x);
  } else if (isObj(v)) {
    if (Object.keys(v).length > 64) reject("too-many-keys");
    for (const k of Object.keys(v)) {
      if ([...k].some((ch) => ch.codePointAt(0) > 0x7f)) reject("non-ascii-key", k);
      // F5: keys are printable ASCII (no space, no control characters, no DEL).
      // G3: an empty key "" is not a printable-ASCII key either.
      if (k.length === 0 || [...k].some((ch) => ch.codePointAt(0) < 0x21 || ch.codePointAt(0) === 0x7f)) reject("invalid-key-char", k);
      if (c.deny.has(normaliseKey(k))) reject("denylisted-field", k);
      checkDenylist(c, v[k]);
    }
  }
}

function payloadKeys(c, type) {
  const prefix = `event.${type}.payload.`;
  return new Set(c.map.fields.filter((f) => f.path.startsWith(prefix) && !f.path.slice(prefix.length).includes(".")).map((f) => f.path.slice(prefix.length)));
}

function stripUnknown(c, bundle) {
  let stripped = 0;
  const strip = (obj, known) => {
    for (const k of Object.keys(obj)) {
      if (!known.has(k)) {
        delete obj[k];
        stripped++;
      }
    }
  };
  strip(bundle, BUNDLE_KEYS);
  if (isObj(bundle.categories)) {
    for (const k of Object.keys(bundle.categories)) if (!CATEGORY_KEYS.has(k)) reject("unknown-category", k);
  }
  if (Array.isArray(bundle.events)) {
    for (const e of bundle.events) stripped += stripEvent(c, e);
  }
  return stripped;
}
function stripEvent(c, e) {
  if (!isObj(e)) return 0;
  let stripped = 0;
  if (!("type" in e)) return 0; // placeholder: shape checked later, nothing stripped
  if (typeof e.type === "string" && c.defined.has(e.type)) {
    for (const k of Object.keys(e)) {
      if (!EVENT_KEYS.has(k)) {
        delete e[k];
        stripped++;
      }
    }
    if (isObj(e.payload)) {
      const known = payloadKeys(c, e.type);
      for (const k of Object.keys(e.payload)) {
        if (!known.has(k)) {
          delete e.payload[k];
          stripped++;
        }
      }
    }
  }
  return stripped;
}

function checkPlaceholderShape(e) {
  const keys = Object.keys(e);
  if (keys.length !== 1 || keys[0] !== "offset") reject("placeholder-shape");
}

function checkPseudonym(v, where) {
  if (typeof v !== "string" || !PSEUDONYM.test(v)) reject("not-a-pseudonym", where);
}

const PSEUDONYM_FIELDS = {
  Rollback: ["requestedBy"],
  PlayerJoined: ["player"],
  PlayerLeft: ["player"],
  PlayerPositionSample: ["player"],
  ChatMessage: ["player"],
};

/** Normalise one event entry in place. Returns "placeholder" | "opaque" | "event". */
function checkEntry(c, e, _enabled) {
  if (!isObj(e)) reject("schema", "event is not an object");
  if (!("type" in e)) {
    checkPlaceholderShape(e);
    return "placeholder";
  }
  if (typeof e.type !== "string") reject("schema", "type");
  if (!c.defined.has(e.type)) {
    // Unknown type in the same major: opaque record (R2).
    if (!c.opaqueType.test(e.type)) reject("opaque-type", e.type);
    if (typeof e.category !== "string" || !c.categories.has(e.category)) reject("unknown-category", String(e.category));
    for (const k of ["offset", "epoch"]) if (!Number.isSafeInteger(e[k]) || e[k] < 0) reject("schema", k);
    // N5: an unknown type is kept locally as an opaque record; forwarding turns it into a placeholder.
    return "opaque";
  }
  return "event";
}

function checkKnownEvent(c, e) {
  if (!c.categories.has(e.category)) reject("unknown-category", String(e.category));
  if (e.category !== c.primary[e.type]) reject("tag-mismatch", e.type);
  const ids = e.causeIds;
  if (Array.isArray(ids)) {
    if (ids.length > 16) reject("too-many-causes");
    // S-N2: type-check every element before any ordering comparison ("5" >= 2 would coerce).
    for (const id of ids) if (!Number.isSafeInteger(id) || id < 0) reject("schema", "causeIds element");
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] >= e.offset) reject("cause-not-earlier");
      if (i > 0 && ids[i] <= ids[i - 1]) reject("cause-order");
    }
  }
  if (isObj(e.payload)) {
    for (const f of PSEUDONYM_FIELDS[e.type] ?? []) {
      if (f in e.payload) checkPseudonym(e.payload[f], `${e.type}.${f}`);
    }
    if (e.type === "ChatMessage" && typeof e.payload.text === "string" && cpLen(e.payload.text) > 256) reject("chat-too-long");
  }
}

function crossFields(c, type) {
  const prefix = `event.${type}.payload.`;
  return c.map.fields.filter((f) => f.path.startsWith(prefix) && f.crossCategory).map((f) => [f.path.slice(prefix.length), f.category]);
}

function applyCategories(c, e, kind, enabled) {
  if (kind === "placeholder") return { offset: e.offset };
  // F1: an opaque record whose (wire) category is disabled becomes an offset-only placeholder.
  if (kind === "opaque") return enabled[e.category] === false ? { offset: e.offset } : { offset: e.offset, epoch: e.epoch, type: e.type };
  if (!enabled[e.category]) return { offset: e.offset };
  if (isObj(e.payload)) {
    for (const [f, cat] of crossFields(c, e.type)) if (!enabled[cat]) delete e.payload[f];
  }
  return e;
}

function effectiveCategories(header, receiver) {
  const out = {};
  for (const k of CATEGORY_KEYS) out[k] = header?.[k] !== false && receiver?.[k] !== false;
  out.core = true;
  return out;
}

function checkEpochs(events, kinds, headerEpoch) {
  // S-N1: track the last NON-placeholder epoch, seeded from the envelope epoch, so a jump across a placeholder is caught.
  let last = headerEpoch;
  // N7: a batch may cross at most one epoch boundary (one Rollback).
  let boundaries = 0;
  for (let i = 0; i < events.length; i++) {
    if (kinds[i] === "placeholder") continue;
    if (kinds[i] === "event" && events[i].type === "Rollback" && ++boundaries > 1) reject("multiple-epoch-boundaries");
    const cur = events[i];
    const isRollback = kinds[i] === "event" && cur.type === "Rollback";
    if (i === 0 && isRollback) {
      // first event of the batch is a Rollback: its fromEpoch is not in the batch; payload checked below
    } else if (cur.epoch === last) {
      if (isRollback) reject("rollback-epoch", "Rollback without epoch change");
    } else {
      if (!isRollback) reject("epoch-without-rollback");
      const p = cur.payload;
      if (p.fromEpoch !== last) reject("rollback-epoch");
    }
    if (isRollback) {
      const p = cur.payload;
      if (p.toEpoch !== p.fromEpoch + 1 || cur.epoch !== p.toEpoch) reject("rollback-epoch");
      if (!(p.targetOffset < p.branchFromOffset) || p.branchFromOffset !== cur.offset) reject("rollback-target");
    }
    last = cur.epoch;
  }
}

function checkContinuity(events) {
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1].offset;
    const b = events[i].offset;
    if (b === a) reject("duplicate-offset");
    if (b !== a + 1) reject("gap");
  }
}


/** N8: epochs are 0..9999 (cap of 10 000 epochs per world, §7). */
function checkEpochCap(doc, isBundle) {
  // R2: a non-object has no epoch fields; it is rejected with schema at §12 step 4.
  if (!isObj(doc)) return;
  const over = (o, k) => isObj(o) && typeof o[k] === "number" && o[k] > 9999;
  const ev = (e) => {
    if (!isObj(e)) return;
    if (over(e, "epoch")) reject("epoch-cap");
    if (isObj(e.payload) && (over(e.payload, "fromEpoch") || over(e.payload, "toEpoch"))) reject("epoch-cap");
  };
  if (isBundle) {
    if (over(doc, "epoch")) reject("epoch-cap");
    if (Array.isArray(doc.events)) doc.events.forEach(ev);
  } else ev(doc);
}

function schemaView(c, doc) {
  if (!Array.isArray(doc.events)) return doc;
  const events = doc.events.map((e) =>
    isObj(e) && typeof e.type === "string" && !c.defined.has(e.type) && c.opaqueType.test(e.type)
      ? { offset: e.offset, epoch: e.epoch, type: e.type }
      : e,
  );
  return { ...doc, events };
}

function ajvFail(validate, v) {
  if (!validate(v)) reject("schema", JSON.stringify(validate.errors?.slice(0, 3)));
}


/** F3: integer-typed fields must be written as integer literals (no fraction or exponent). */
/** F5: strings and keys must be well-formed Unicode (no lone surrogates). */
function checkWellFormed(v) {
  if (typeof v === "string") {
    if (!v.isWellFormed()) reject("lone-surrogate");
  } else if (Array.isArray(v)) {
    for (const x of v) checkWellFormed(x);
  } else if (isObj(v)) {
    for (const k of Object.keys(v)) {
      if (!k.isWellFormed()) reject("lone-surrogate");
      checkWellFormed(v[k]);
    }
  }
}

function checkIntegerLexical(doc, isBundle) {
  // R2: a non-object has no integer fields; it is rejected with schema at §12 step 4.
  if (!isObj(doc)) return;
  const bad = (o, k) => isObj(o) && k in o && isNonIntegerLexical(o, k);
  const checkEvent = (e) => {
    if (!isObj(e)) return;
    for (const k of ["offset", "epoch", "tick", "time"]) if (bad(e, k)) reject("schema", `${k} must be an integer literal`);
    if (Array.isArray(e.causeIds)) e.causeIds.forEach((_, i) => { if (isNonIntegerLexical(e.causeIds, i)) reject("schema", "causeIds must be integer literals"); });
    if (isObj(e.payload)) for (const k of ["logFormat", "fromEpoch", "toEpoch", "targetOffset", "branchFromOffset"]) if (bad(e.payload, k)) reject("schema", `${k} must be an integer literal`);
  };
  if (isBundle) {
    for (const k of ["epoch", "fromOffset", "exportedAt"]) if (bad(doc, k)) reject("schema", `${k} must be an integer literal`);
    if (Array.isArray(doc.events)) doc.events.forEach(checkEvent);
  } else checkEvent(doc);
}

/** Validate a bundle. Returns { verdict, output, stripped }. Throws Reject. */
export function validateBundleBytes(c, bytes, context = {}) {
  if (bytes.length > MAX_BYTES) reject("too-large");
  const doc = parseStrict(bytes);
  checkWellFormed(doc);
  checkIntegerLexical(doc, true);
  checkEpochCap(doc, true);
  return validateBundle(c, doc, context);
}

export function validateBundle(c, doc, context = {}) {
  if (!isObj(doc)) reject("schema", "bundle is not an object");
  if (doc.format !== "worldforge-export") reject("bad-format");
  if (typeof doc.schemaVersion !== "string" || !SEMVER.test(doc.schemaVersion)) reject("bad-schema-version");
  if ([...doc.schemaVersion].length > 64) reject("schema", "schemaVersion longer than 64");
  if (Number(doc.schemaVersion.split(".")[0]) !== 1) reject("unsupported-major");
  checkDenylist(c, doc);
  const stripped = stripUnknown(c, doc);
  if (Array.isArray(doc.events) && doc.events.length > 500) reject("too-many-events");
  if (isObj(doc.categories) && doc.categories.core === false) reject("core-off");
  // Classify entries before Ajv so placeholder/opaque shape reasons are specific.
  // Header flags state what the sender included; the receiver applies its own settings.
  const enabled = effectiveCategories(null, context.receiverCategories);
  const kinds = [];
  if (Array.isArray(doc.events)) {
    for (const e of doc.events) kinds.push(checkEntry(c, e, enabled));
    doc.events.forEach((e, i) => {
      if (kinds[i] === "event") {
        if (!c.categories.has(e.category)) reject("unknown-category", String(e.category));
        if (e.category !== c.primary[e.type]) reject("tag-mismatch", e.type);
      }
    });
  }
  if (Array.isArray(doc.snapshots) && doc.snapshots.length > 0) reject("snapshots-not-empty");
  doc.events?.forEach?.((e, i) => {
    if (kinds[i] === "event") checkKnownEvent(c, e);
  });
  // S-N5: $defs.opaqueRecord is closed (additionalProperties false) and describes the STORED form, so Ajv
  // sees unknown-type events reduced to { offset, epoch, type }. The received event is reduced later.
  ajvFail(c.validateBundle, schemaView(c, doc));
  if (doc.events.length && doc.fromOffset !== doc.events[0].offset) reject("from-offset-mismatch");
  if (doc.events.length && "epoch" in doc.events[0] && doc.epoch !== doc.events[0].epoch) reject("epoch-mismatch");
  checkContinuity(doc.events);
  checkEpochs(doc.events, kinds, doc.epoch);
  if (context.storedNextOffset !== undefined && doc.events.length) {
    if (doc.events[0].offset > context.storedNextOffset) reject("upload-gap");
  }
  let categoryChanged = false;
  const outEvents = doc.events.map((e, i) => {
    const before = JSON.stringify(e);
    const o = applyCategories(c, e, kinds[i], enabled);
    if (kinds[i] === "event" && JSON.stringify(o) !== before) categoryChanged = true;
    return o;
  });
  const output = { ...doc, events: outEvents };
  const verdict = stripped > 0 || categoryChanged ? "accept-stripped" : "accept";
  return { verdict, output, stripped, categoryChanged };
}

/** Validate a single event fixture (no bundle header; all categories enabled unless context says otherwise). */
export function validateEventBytes(c, bytes, context = {}) {
  if (bytes.length > MAX_BYTES) reject("too-large");
  const e = parseStrict(bytes);
  checkWellFormed(e);
  checkIntegerLexical(e, false);
  checkEpochCap(e, false);
  if (!isObj(e)) reject("schema", "event is not an object");
  checkDenylist(c, e);
  const stripped = stripEvent(c, e);
  const enabled = effectiveCategories(null, context.receiverCategories);
  const kind = checkEntry(c, e, enabled);
  if (kind === "event") {
    if (!c.categories.has(e.category)) reject("unknown-category", String(e.category));
    if (e.category !== c.primary[e.type]) reject("tag-mismatch", e.type);
    checkKnownEvent(c, e);
    ajvFail(c.validateEvent, e);
  } else if (kind === "placeholder") {
    ajvFail(c.validateEvent, e);
  } else {
    for (const k of ["offset", "epoch"]) if (!Number.isSafeInteger(e[k]) || e[k] < 0 || e[k] > SAFE_MAX) reject("schema", k);
    ajvFail(c.validateEvent, { offset: e.offset, epoch: e.epoch, type: e.type });
  }
  // F4: snapshot before applyCategories, which mutates the event in place (as the bundle path does).
  const beforeCategories = JSON.stringify(e);
  const output = applyCategories(c, e, kind, enabled);
  const categoryChanged = kind === "event" && JSON.stringify(output) !== beforeCategories;
  return { verdict: stripped > 0 || categoryChanged ? "accept-stripped" : "accept", output, stripped };
}

/** N5: the form forwarded downstream or re-exported: every locally stored opaque record becomes { offset }. */
export function forwardedForm(c, output) {
  const fwd = structuredClone(output);
  const fix = (e) => {
    if (isObj(e) && typeof e.type === "string" && !c.defined.has(e.type) && "epoch" in e) return { offset: e.offset };
    return e;
  };
  if (Array.isArray(fwd.events)) fwd.events = fwd.events.map(fix);
  else return fix(fwd);
  return fwd;
}
