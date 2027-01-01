import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dispatchAuthApiRequest, isAuthApiEnabled } from "./api-route-gate.ts";

test("only the exact string true enables the auth API", () => {
  assert.equal(isAuthApiEnabled("true"), true);
  for (const flag of ["false", "TRUE", "1", "", undefined, true]) {
    assert.equal(isAuthApiEnabled(flag), false, String(flag));
  }
});

test("auth off: 404 and the handler module is never loaded", async () => {
  let loaded = 0;
  const res = await dispatchAuthApiRequest(
    new Request("https://wfsim.grok-sandbox.com/api/auth/get-session"),
    isAuthApiEnabled("false"),
    async () => {
      loaded++;
      return async () => new Response("handler");
    },
  );
  assert.equal(res.status, 404);
  assert.equal(loaded, 0);
});

test("auth on: the handler is loaded and reached", async () => {
  let loaded = 0;
  let seen = "";
  const res = await dispatchAuthApiRequest(
    new Request("https://wfsim.grok-sandbox.com/api/auth/oauth2/callback/grok-google?state=fake"),
    isAuthApiEnabled("true"),
    async () => {
      loaded++;
      return async (request) => {
        seen = new URL(request.url).pathname;
        return new Response(null, { status: 302, headers: { location: "/api/auth/error?error=state_mismatch" } });
      };
    },
  );
  assert.equal(loaded, 1);
  assert.equal(seen, "/api/auth/oauth2/callback/grok-google");
  assert.equal(res.status, 302);
});

test("route keeps the dynamic import behind the build-time flag", () => {
  const src = readFileSync(new URL("../../routes/api/auth/$.ts", import.meta.url), "utf8");
  const guard = src.indexOf('if (import.meta.env.VITE_AUTH_ENABLED === "true") {');
  const dyn = src.indexOf('await import("@/lib/auth/api-route.server")');
  assert.ok(guard >= 0, "build-time guard missing");
  assert.ok(dyn > guard, "dynamic import must sit inside the guarded branch");
  assert.equal(src.indexOf("import(", dyn + 14), -1, "unexpected extra dynamic import");
  assert.doesNotMatch(src, /^import .*auth\/server/m);
  assert.doesNotMatch(src, /^import .*api-route\.server/m);
});
