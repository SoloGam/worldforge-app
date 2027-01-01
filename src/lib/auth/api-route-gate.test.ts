import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  authApiOtherMethodResponse,
  isAuthApiServedMethod,
} from "./api-route-gate.ts";

test("auth off: other methods get 404", async () => {
  const res = authApiOtherMethodResponse(false);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("allow"), null);
});

test("auth on: other methods get 405 with Allow: GET, POST", async () => {
  const res = authApiOtherMethodResponse(true);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, POST");
});

test("only GET and POST are served by Better Auth", () => {
  assert.equal(isAuthApiServedMethod("GET"), true);
  assert.equal(isAuthApiServedMethod("post"), true);
  for (const m of ["HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    assert.equal(isAuthApiServedMethod(m), false, m);
  }
});

test("route wires GET/POST to the handler and HEAD/ANY to the method policy", () => {
  const src = readFileSync(new URL("../../routes/api/auth/$.ts", import.meta.url), "utf8");
  assert.match(src, /GET: handle/);
  assert.match(src, /POST: handle/);
  assert.match(src, /HEAD: otherMethods/);
  assert.match(src, /ANY: otherMethods/);
  const guard = src.indexOf('if (isAuthEnabled(import.meta.env.VITE_AUTH_ENABLED)) {');
  const dyn = src.indexOf('await import("@/lib/auth/api-route.server")');
  assert.ok(guard >= 0, "build-time guard missing");
  assert.ok(dyn > guard, "dynamic import must sit inside the guarded branch");
  assert.doesNotMatch(src, /^import .*auth\/server/m);
  assert.doesNotMatch(src, /^import .*api-route\.server/m);
});
