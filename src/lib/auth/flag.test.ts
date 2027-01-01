import assert from "node:assert/strict";
import { test } from "node:test";
import { isAuthEnabled } from "./flag.ts";

test("only 'false' (any case, surrounding whitespace) disables auth", () => {
  for (const v of ["false", "FALSE", "False", " false ", "\tFALSE\n"]) {
    assert.equal(isAuthEnabled(v), false, JSON.stringify(v));
  }
});

test("everything else is on, including undefined (flag deleted)", () => {
  for (const v of [undefined, null, "", " ", "true", "TRUE", "0", "1", "yes", "on", "false!", 0, 1, true]) {
    assert.equal(isAuthEnabled(v), true, JSON.stringify(v));
  }
});
