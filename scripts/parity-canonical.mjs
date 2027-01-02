// Parity output for the Java/TS agreement check (ask-r6s4pn): verdict plus a SHA-256 of the
// canonical JSON of the stored output (and of the forwarded form for bundles), or "-" on reject.
// Canonical form: object keys sorted by UTF-16 code units, no whitespace, JSON.stringify string
// escaping, numbers as JSON.stringify prints them (integral doubles print as integers).
import { createHash } from "node:crypto";

export function canonical(v) {
  if (v === null || typeof v === "boolean") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("non-finite number in output");
    return JSON.stringify(v);
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (typeof v === "object") {
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  }
  throw new Error("cannot canonicalise " + typeof v);
}

export const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

/** Output digest: sha256(canonical(output) + "\n" + canonical(forwarded)) for bundles, sha256(canonical(output)) otherwise. */
export function outputDigest(output, forwarded) {
  if (output === undefined || output === null) return "-";
  const text = forwarded === undefined ? canonical(output) : canonical(output) + "\n" + canonical(forwarded);
  return sha256(text);
}
