import assert from "node:assert/strict";
import { test } from "node:test";
import { isAuthEnabled } from "./flag.ts";

test("only 'true' (any case, surrounding whitespace) enables auth", () => {
  for (const v of ["true", "TRUE", "True", " true ", "\ttrue\n"]) {
    assert.equal(isAuthEnabled(v), true, JSON.stringify(v));
  }
});

test("everything else is off (fail closed)", () => {
  for (const v of [undefined, null, "", " ", "false", "FALSE", "1", "yes", "on", "truthy", "true!", 1, true]) {
    assert.equal(isAuthEnabled(v), false, JSON.stringify(v));
  }
});
