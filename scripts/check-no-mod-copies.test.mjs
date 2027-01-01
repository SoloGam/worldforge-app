import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findArchives, findForbidden, hasValidEocd } from "./check-no-mod-copies.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "check-no-mod-copies.mjs");
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("\x14\x00fake zip body")]);

/** Fresh throwaway git repo; never touches the real working tree. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "no-mod-copies-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

function add(dir, path, content = "x\n") {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
  execFileSync("git", ["add", "-f", "--", path], { cwd: dir });
}

function run(dir) {
  const r = spawnSync(process.execPath, [SCRIPT, "--root", dir], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

test("clean repo passes", (t) => {
  const dir = repo(t);
  add(dir, "mod/src/main/java/A.java");
  add(dir, "mod/src/main/resources/data/worldforge/structure/empty.nbt", Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

for (const name of ["assets/mod.jar", "assets/blob.bin", "assets/archive", "assets/data.dat"]) {
  test(`renamed archive detected by PK magic: ${name}`, (t) => {
    const dir = repo(t);
    add(dir, name, ZIP);
    const r = run(dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(name.replace(".", "\\.") + ".*PK"));
  });
}

test("staged archive hidden by a clean working-tree edit is still detected (index content)", (t) => {
  const dir = repo(t);
  add(dir, "assets/blob.bin", ZIP);
  writeFileSync(join(dir, "assets/blob.bin"), "not an archive\n");
  assert.equal(run(dir).code, 1);
});

for (const path of [
  "WorldForge-Mod/src/Main.java",
  "WORLDFORGE-MOD/build.gradle",
  "vendor/WorldForge-Mod/x.txt",
  "a/b/worldforge-MOD/y.txt",
]) {
  test(`case-variant worldforge-mod dir detected: ${path}`, (t) => {
    const dir = repo(t);
    add(dir, path);
    const r = run(dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /worldforge-mod\/ directory/);
  });
}

for (const path of ["MOD_SOURCE", "mod_source.json", "docs/Mod_Source.txt", "src/lib/worldforge/MOD-SOURCE.ts", "SRC/lib/worldforge/mod-source.ts"]) {
  test(`case-variant MOD_SOURCE detected: ${path}`, (t) => {
    const dir = repo(t);
    add(dir, path);
    assert.equal(run(dir).code, 1);
  });
}

test("uppercase .ZIP extension detected", (t) => {
  const dir = repo(t);
  add(dir, "dist/mod.ZIP", "plain\n");
  assert.equal(run(dir).code, 1);
});

test("similar names are not flagged", () => {
  assert.deepEqual(findForbidden(["mod/worldforge-mods/a.java", "worldforge-module.ts", "mod_sources.md"]), []);
});

test("archive rule ignores non-zip content", () => {
  assert.deepEqual(findArchives([{ path: "a.bin", content: Buffer.from([0x1f, 0x8b, 0x08, 0x00]) }]), []);
  assert.equal(findArchives([{ path: "a.bin", content: ZIP }]).length, 1);
});

test("a different archive at the Gradle wrapper jar path is detected", (t) => {
  const dir = repo(t);
  add(dir, "mod/gradle/wrapper/gradle-wrapper.jar", ZIP);
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /not the pinned wrapper jar/);
});

test("the pinned Gradle wrapper jar is exempt", (t) => {
  const dir = repo(t);
  const wrapper = join(dirname(fileURLToPath(import.meta.url)), "..", "mod/gradle/wrapper/gradle-wrapper.jar");
  add(dir, "mod/gradle/wrapper/gradle-wrapper.jar", readFileSync(wrapper));
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

// --- ask-4zwv62: empty, spanned and stubbed archives ---

function zipBytes(entries = { "a.txt": "hello" }) {
  // Minimal stored zip built by hand so tests need no zip tool.
  const parts = [];
  const cd = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const n = Buffer.from(name);
    const d = Buffer.from(text);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(d.length, 18);
    lh.writeUInt32LE(d.length, 22);
    lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(d.length, 20);
    ch.writeUInt32LE(d.length, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    parts.push(lh, n, d);
    cd.push(ch, n);
    offset += lh.length + n.length + d.length;
  }
  const cdBuf = Buffer.concat(cd);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(entries).length;
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

const EMPTY_ZIP = Buffer.alloc(22);
EMPTY_ZIP.writeUInt32LE(0x06054b50, 0);

test("empty zip (PK\\x05\\x06) with no extension is detected", (t) => {
  const dir = repo(t);
  add(dir, "assets/empty", EMPTY_ZIP);
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /empty ZIP archive/);
});

test("spanned archive marker (PK\\x07\\x08) at offset 0 is detected", (t) => {
  const dir = repo(t);
  add(dir, "assets/spanned.bin", Buffer.concat([Buffer.from([0x50, 0x4b, 0x07, 0x08]), zipBytes()]));
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /spanned ZIP/);
});

test("zip with a prepended stub saved as .exe is detected", (t) => {
  const dir = repo(t);
  add(dir, "tools/sfx.exe", Buffer.concat([Buffer.from("MZ stub loader padding\n"), zipBytes()]));
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /end-of-central-directory/);
});

test("non-zip with PK\\x03\\x04 bytes mid-file passes", (t) => {
  const dir = repo(t);
  add(dir, "docs/notes.bin", Buffer.concat([Buffer.from("header "), Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(" trailer")]));
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

test("non-zip with a bogus PK\\x05\\x06 near the end passes", (t) => {
  const dir = repo(t);
  const bogus = Buffer.alloc(22);
  bogus.writeUInt32LE(0x06054b50, 0);
  bogus.writeUInt16LE(5, 20); // claims a 5-byte comment but nothing follows
  add(dir, "docs/bogus.bin", Buffer.concat([Buffer.from("data "), Buffer.from([0x50, 0x4b, 0x03, 0x04]), bogus]));
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

test("file with mid-file PK\\x03\\x04 plus a valid EOCD fails", (t) => {
  const dir = repo(t);
  add(dir, "docs/blob.dat", Buffer.concat([Buffer.from("stub"), zipBytes()]));
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
});

test("EOCD validation: central directory must fit and comment length must match", () => {
  const z = zipBytes();
  assert.equal(hasValidEocd(z, z.length), true);
  const bad = Buffer.from(z);
  bad.writeUInt32LE(0xfffffff0, bad.length - 22 + 16); // cd offset beyond file
  assert.equal(hasValidEocd(bad, bad.length), false);
  const badComment = Buffer.concat([z, Buffer.from("xx")]);
  assert.equal(hasValidEocd(badComment, badComment.length), false);
});

test("large non-zip file passes and large stubbed zip fails", (t) => {
  const dir = repo(t);
  const big = Buffer.alloc(8 * 1024 * 1024, 0x41);
  add(dir, "big.bin", big);
  add(dir, "big-sfx.exe", Buffer.concat([big, zipBytes()]));
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /big-sfx\.exe/);
  assert.doesNotMatch(r.out, /big\.bin/);
});
