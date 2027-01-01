#!/usr/bin/env node
/**
 * Guard for the required CI check "mod-source sync (worldforge-mod/, 0.4.0 zip, MOD_SOURCE)".
 *
 * v2 keeps the mod source in exactly one place: mod/. The v1 layout kept three
 * hand-maintained copies (worldforge-mod/, the shipped zip, and MOD_SOURCE in
 * src/lib/worldforge/mod-source.ts). This check fails if any of those copies,
 * or any committed archive, comes back.
 *
 * Rules (path rules are case-insensitive):
 *   1. any tracked *.zip file;
 *   2. any tracked path inside a worldforge-mod/ directory (root or nested);
 *   3. any tracked MOD_SOURCE file (any extension) or src/lib/worldforge/mod-source.ts;
 *   4. any tracked file whose content starts with a ZIP signature:
 *      PK\x03\x04 (local file header), PK\x05\x06 (empty archive) or
 *      PK\x07\x08 (spanned/split archive marker), whatever the extension;
 *   5. any tracked file with a valid ZIP end-of-central-directory record
 *      (PK\x05\x06) in its last 64 KiB + 22 bytes, which catches archives with a
 *      prepended stub (SFX .exe) or trailing data.
 *   The Gradle wrapper jar at mod/gradle/wrapper/gradle-wrapper.jar is exempt
 *   from rules 4 and 5, and only while its content matches the pinned SHA-256.
 *
 * Only the first 4 bytes and the tail of each blob are kept in memory; the rest
 * is streamed and discarded (except the pinned wrapper jar, which is hashed in
 * full). It looks at the files tracked by git (committed or staged) and reads
 * their content from the index, so build output and local scratch files are
 * ignored and unstaged edits cannot hide a staged archive. Exit 0 = clean, 1 =
 * forbidden copy found, 2 = could not list or read files.
 *
 * Usage: node scripts/check-no-mod-copies.mjs [--root <dir>]
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { isMainModule } from "./with-app-env.mjs";

const args = process.argv.slice(2);
const rootFlag = args.indexOf("--root");
const root = resolve(rootFlag >= 0 && args[rootFlag + 1] ? args[rootFlag + 1] : process.cwd());

const PK = [0x50, 0x4b];
/** ZIP local file header magic. */
export const ZIP_MAGIC = Buffer.from([...PK, 0x03, 0x04]);
/** Empty archive: end of central directory with no entries. */
export const ZIP_EMPTY_MAGIC = Buffer.from([...PK, 0x05, 0x06]);
/** Spanned / split archive marker. */
export const ZIP_SPANNED_MAGIC = Buffer.from([...PK, 0x07, 0x08]);
/** Max EOCD comment length (16-bit) + EOCD record size. */
export const EOCD_SEARCH_BYTES = 0xffff + 22;
const EOCD_SIZE = 22;

/**
 * The only archive the repo legitimately tracks: the Gradle wrapper jar.
 * It is exempt only if its content hashes to this value, so swapping in a
 * different archive under that name is still caught.
 *
 * A Gradle wrapper upgrade replaces gradle-wrapper.jar, so it MUST also update
 * this pinned SHA-256 (e.g. `sha256sum mod/gradle/wrapper/gradle-wrapper.jar`),
 * otherwise the guard fails on the new wrapper jar.
 */
export const ALLOWED_ARCHIVES = new Map([
  [
    "mod/gradle/wrapper/gradle-wrapper.jar",
    "7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172",
  ],
]);

/** @type {{ reason: string, test: (path: string) => boolean }[]} */
export const RULES = [
  {
    reason: "committed *.zip archive (mod sources/artifacts must not be committed)",
    test: (p) => p.toLowerCase().endsWith(".zip"),
  },
  {
    reason: "worldforge-mod/ directory (v1 mod copy)",
    test: (p) => {
      const lower = p.toLowerCase();
      return (
        lower === "worldforge-mod" ||
        lower.startsWith("worldforge-mod/") ||
        lower.includes("/worldforge-mod/") ||
        lower.endsWith("/worldforge-mod")
      );
    },
  },
  {
    reason: "MOD_SOURCE copy (v1 web copy of the mod source)",
    test: (p) => {
      const lower = p.toLowerCase();
      const base = lower.slice(lower.lastIndexOf("/") + 1);
      return base === "mod_source" || base.startsWith("mod_source.") || lower === "src/lib/worldforge/mod-source.ts";
    },
  },
];

export function findForbidden(paths) {
  const hits = [];
  for (const p of paths) {
    for (const rule of RULES) {
      if (rule.test(p)) hits.push({ path: p, reason: rule.reason });
    }
  }
  return hits;
}

function startsWith(buf, magic) {
  return buf.length >= 4 && buf.subarray(0, 4).equals(magic);
}

/**
 * True if `tail` (the last min(size, EOCD_SEARCH_BYTES) bytes of a file of
 * `size` bytes) contains a plausible end-of-central-directory record:
 * the comment length equals the bytes after the 22-byte record, and the
 * central directory (offset + size) ends at or before the record.
 */
export function hasValidEocd(tail, size) {
  const tailStart = size - tail.length;
  for (let i = tail.length - EOCD_SIZE; i >= 0; i--) {
    if (tail[i] !== 0x50 || tail[i + 1] !== 0x4b || tail[i + 2] !== 0x05 || tail[i + 3] !== 0x06) continue;
    const cdSize = tail.readUInt32LE(i + 12);
    const cdOffset = tail.readUInt32LE(i + 16);
    const commentLen = tail.readUInt16LE(i + 20);
    const recordPos = tailStart + i;
    if (commentLen !== size - (recordPos + EOCD_SIZE)) continue;
    if (cdOffset + cdSize > recordPos) continue;
    return true;
  }
  return false;
}

/**
 * Content rule for one tracked file.
 * `blob`: { path, size, head (first <= 4 bytes), tail (last <= EOCD_SEARCH_BYTES bytes), sha256? }.
 * Returns a hit or null.
 */
export function checkBlob({ path, size, head, tail, sha256 }) {
  let reason = null;
  if (startsWith(head, ZIP_MAGIC)) {
    reason = "ZIP/JAR archive content (PK\\x03\\x04 magic), whatever the file extension";
  } else if (startsWith(head, ZIP_EMPTY_MAGIC)) {
    reason = "empty ZIP archive content (PK\\x05\\x06 magic), whatever the file extension";
  } else if (startsWith(head, ZIP_SPANNED_MAGIC)) {
    reason = "spanned ZIP archive marker (PK\\x07\\x08) at offset 0, whatever the file extension";
  } else if (hasValidEocd(tail, size)) {
    reason = "ZIP end-of-central-directory record (PK\\x05\\x06) near end of file, e.g. a stubbed/SFX archive";
  }
  if (!reason) return null;
  const pinned = ALLOWED_ARCHIVES.get(path);
  if (pinned) {
    if (sha256 === pinned) return null;
    return {
      path,
      reason: "ZIP/JAR archive content under the Gradle wrapper jar path, but not the pinned wrapper jar",
    };
  }
  return { path, reason };
}

/** Back-compat helper for tests: check whole in-memory contents. */
export function findArchives(entries) {
  const hits = [];
  for (const { path, content } of entries) {
    const hit = checkBlob({
      path,
      size: content.length,
      head: content.subarray(0, 4),
      tail: content.subarray(Math.max(0, content.length - EOCD_SEARCH_BYTES)),
      sha256: ALLOWED_ARCHIVES.has(path) ? createHash("sha256").update(content).digest("hex") : undefined,
    });
    if (hit) hits.push(hit);
  }
  return hits;
}

function git(args, opts = {}) {
  return execFileSync("git", ["-C", root, ...args], { maxBuffer: 256 * 1024 * 1024, ...opts });
}

/** Tracked entries from the index: path, mode, object id (stage 0, or stage 2 for conflicts). */
function trackedEntries() {
  const out = git(["ls-files", "-z", "-s"], { encoding: "utf8" });
  const seen = new Map();
  for (const rec of out.split("\0").filter(Boolean)) {
    const tab = rec.indexOf("\t");
    const [mode, oid, stage] = rec.slice(0, tab).split(" ");
    const path = rec.slice(tab + 1);
    if (!seen.has(path) || stage === "0" || stage === "2") seen.set(path, { path, mode, oid });
  }
  return [...seen.values()];
}

/**
 * Stream one blob from the object database, keeping only its head, its tail
 * and (optionally) its SHA-256.
 */
async function readBlobEnds(oid, wantHash) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", ["-C", root, "cat-file", "blob", oid], { stdio: ["ignore", "pipe", "pipe"] });
    const hash = wantHash ? createHash("sha256") : null;
    let head = Buffer.alloc(0);
    let tail = Buffer.alloc(0);
    let size = 0;
    let err = "";
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (head.length < 4) head = Buffer.concat([head, chunk.subarray(0, 4 - head.length)]);
      if (hash) hash.update(chunk);
      tail = tail.length === 0 ? chunk : Buffer.concat([tail, chunk]);
      if (tail.length > EOCD_SEARCH_BYTES) tail = Buffer.from(tail.subarray(tail.length - EOCD_SEARCH_BYTES));
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error("git cat-file blob " + oid + " failed: " + err.trim()));
      else resolvePromise({ size, head, tail, sha256: hash ? hash.digest("hex") : undefined });
    });
  });
}

async function main() {
  let entries;
  try {
    entries = trackedEntries();
  } catch (err) {
    console.error("check-no-mod-copies: could not list tracked files: " + (err && err.message ? err.message : err));
    process.exit(2);
  }
  const hits = findForbidden(entries.map((e) => e.path));
  try {
    for (const e of entries) {
      if (e.mode !== "100644" && e.mode !== "100755") continue;
      const blob = await readBlobEnds(e.oid, ALLOWED_ARCHIVES.has(e.path));
      const hit = checkBlob({ path: e.path, ...blob });
      if (hit) hits.push(hit);
    }
  } catch (err) {
    console.error("check-no-mod-copies: could not read tracked file content: " + (err && err.message ? err.message : err));
    process.exit(2);
  }
  if (hits.length > 0) {
    console.error("check-no-mod-copies: FAILED, " + hits.length + " forbidden file(s) tracked in " + root + ":");
    for (const h of hits) console.error("  " + h.path + "  <- " + h.reason);
    process.exit(1);
  }
  console.log(
    "check-no-mod-copies: OK, " +
      entries.length +
      " tracked files, no committed zips or archives, no worldforge-mod/, no MOD_SOURCE.",
  );
}

if (isMainModule(import.meta.url)) {
  main();
}
