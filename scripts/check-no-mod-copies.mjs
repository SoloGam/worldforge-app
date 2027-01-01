#!/usr/bin/env node
/**
 * Guard for the required CI check "mod-source sync (worldforge-mod/, 0.4.0 zip, MOD_SOURCE)".
 *
 * v2 keeps the mod source in exactly one place: mod/. The v1 layout kept three
 * hand-maintained copies (worldforge-mod/, the shipped zip, and MOD_SOURCE in
 * src/lib/worldforge/mod-source.ts). This check fails if any of those copies,
 * or any committed *.zip archive, comes back.
 *
 * It looks at the files tracked by git (committed or staged), so build output
 * and local scratch files are ignored. Exit 0 = clean, 1 = forbidden copy found,
 * 2 = could not list files.
 *
 * Usage: node scripts/check-no-mod-copies.mjs [--root <dir>]
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { isMainModule } from "./with-app-env.mjs";

const args = process.argv.slice(2);
const rootFlag = args.indexOf("--root");
const root = resolve(rootFlag >= 0 && args[rootFlag + 1] ? args[rootFlag + 1] : process.cwd());

/** @type {{ reason: string, test: (path: string) => boolean }[]} */
export const RULES = [
  {
    reason: "committed *.zip archive (mod sources/artifacts must not be committed)",
    test: (p) => p.toLowerCase().endsWith(".zip"),
  },
  {
    reason: "worldforge-mod/ directory (v1 mod copy)",
    test: (p) => p === "worldforge-mod" || p.startsWith("worldforge-mod/") || p.includes("/worldforge-mod/"),
  },
  {
    reason: "MOD_SOURCE copy (v1 web copy of the mod source)",
    test: (p) => {
      const base = p.slice(p.lastIndexOf("/") + 1);
      return base === "MOD_SOURCE" || base.startsWith("MOD_SOURCE.") || p === "src/lib/worldforge/mod-source.ts";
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

function trackedFiles() {
  const out = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter(Boolean);
}

function main() {
  let files;
  try {
    files = trackedFiles();
  } catch (err) {
    console.error("check-no-mod-copies: could not list tracked files: " + (err && err.message ? err.message : err));
    process.exit(2);
  }
  const hits = findForbidden(files);
  if (hits.length > 0) {
    console.error("check-no-mod-copies: FAILED, " + hits.length + " forbidden file(s) tracked in " + root + ":");
    for (const h of hits) console.error("  " + h.path + "  <- " + h.reason);
    process.exit(1);
  }
  console.log("check-no-mod-copies: OK, " + files.length + " tracked files, no committed zips, no worldforge-mod/, no MOD_SOURCE.");
}

if (isMainModule(import.meta.url)) {
  main();
}
