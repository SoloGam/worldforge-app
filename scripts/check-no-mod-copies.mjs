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
 *   4. any tracked file whose content starts with the ZIP magic PK\x03\x04
 *      (renamed archives: .jar, .bin, no extension, ...), except the Gradle
 *      wrapper jar at mod/gradle/wrapper/gradle-wrapper.jar, and only while its
 *      content matches the pinned SHA-256 below.
 *
 * It looks at the files tracked by git (committed or staged) and reads their
 * content from the index, so build output and local scratch files are ignored
 * and unstaged edits cannot hide a staged archive. Exit 0 = clean, 1 =
 * forbidden copy found, 2 = could not list or read files.
 *
 * Usage: node scripts/check-no-mod-copies.mjs [--root <dir>]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { isMainModule } from "./with-app-env.mjs";

const args = process.argv.slice(2);
const rootFlag = args.indexOf("--root");
const root = resolve(rootFlag >= 0 && args[rootFlag + 1] ? args[rootFlag + 1] : process.cwd());

/** ZIP local file header magic. */
export const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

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

/**
 * Content rule: `entries` are `{ path, content }` where content is a Buffer of
 * the tracked blob (or its first bytes).
 */
export function findArchives(entries) {
  const hits = [];
  for (const { path, content } of entries) {
    if (content.length < 4 || !content.subarray(0, 4).equals(ZIP_MAGIC)) continue;
    const pinned = ALLOWED_ARCHIVES.get(path);
    if (pinned && createHash("sha256").update(content).digest("hex") === pinned) continue;
    hits.push({
      path,
      reason: pinned
        ? "ZIP/JAR archive content (PK\\x03\\x04) under the Gradle wrapper jar path, but not the pinned wrapper jar"
        : "ZIP/JAR archive content (PK\\x03\\x04 magic), whatever the file extension",
    });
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

function main() {
  let entries;
  try {
    entries = trackedEntries();
  } catch (err) {
    console.error("check-no-mod-copies: could not list tracked files: " + (err && err.message ? err.message : err));
    process.exit(2);
  }
  const hits = findForbidden(entries.map((e) => e.path));
  try {
    const blobs = entries
      .filter((e) => e.mode === "100644" || e.mode === "100755")
      .map((e) => ({ path: e.path, content: git(["cat-file", "blob", e.oid]) }));
    hits.push(...findArchives(blobs));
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
