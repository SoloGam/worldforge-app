import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findArchives, findForbidden } from "./check-no-mod-copies.mjs";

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
