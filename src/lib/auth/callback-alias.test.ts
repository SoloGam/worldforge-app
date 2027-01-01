import assert from "node:assert/strict";
import { test } from "node:test";
import { rewriteLegacyOAuthCallback } from "./callback-alias.ts";

test("legacy preview callback path is mapped onto Better Auth's callback, query kept", async () => {
  const req = new Request(
    "https://wfsim.grok-sandbox.com/api/auth/oauth2/callback/grok-google?code=fake&state=abc",
  );
  const out = rewriteLegacyOAuthCallback(req);
  const url = new URL(out.url);
  assert.equal(url.pathname, "/api/auth/callback/grok-google");
  assert.equal(url.origin, "https://wfsim.grok-sandbox.com");
  assert.equal(url.searchParams.get("code"), "fake");
  assert.equal(url.searchParams.get("state"), "abc");
});

test("POST keeps method, headers and body", async () => {
  const req = new Request("https://wfsim.grok-sandbox.com/api/auth/oauth2/callback/grok-x", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: "a=b" },
    body: "state=s1",
  });
  const out = rewriteLegacyOAuthCallback(req);
  assert.equal(new URL(out.url).pathname, "/api/auth/callback/grok-x");
  assert.equal(out.method, "POST");
  assert.equal(out.headers.get("cookie"), "a=b");
  assert.equal(await out.text(), "state=s1");
});

for (const path of [
  "/api/auth/callback/grok-google",
  "/api/auth/oauth2/callback/grok-google/extra",
  "/api/auth/oauth2/callback/",
  "/api/auth/get-session",
  "/api/auth/oauth2/authorize",
]) {
  test(`leaves ${path} unchanged`, () => {
    const req = new Request(`https://wfsim.grok-sandbox.com${path}`);
    assert.equal(rewriteLegacyOAuthCallback(req), req);
  });
}
