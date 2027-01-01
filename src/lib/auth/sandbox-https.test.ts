import assert from "node:assert/strict";
import { test } from "node:test";
import { forceSandboxHttps, isSandboxHost } from "./sandbox-https.ts";

test("sandbox host detection", () => {
  assert.equal(isSandboxHost("wfsim.grok-sandbox.com"), true);
  assert.equal(isSandboxHost("a.b.grok-sandbox.com:443"), true);
  assert.equal(isSandboxHost("grok-sandbox.com"), false);
  assert.equal(isSandboxHost("evilgrok-sandbox.com"), false);
  assert.equal(isSandboxHost("wfsim.grok-sandbox.com.evil.example"), false);
  assert.equal(isSandboxHost("localhost:8080"), false);
});

test("X-Forwarded-Proto http still yields https for a sandbox host", () => {
  const req = new Request("http://127.0.0.1:8080/auth/popup?providerId=grok-google", {
    headers: {
      host: "127.0.0.1:8080",
      "x-forwarded-host": "wfsim.grok-sandbox.com",
      "x-forwarded-proto": "http",
    },
  });
  const out = forceSandboxHttps(req);
  assert.equal(out.headers.get("x-forwarded-proto"), "https");
  assert.equal(new URL(out.url).protocol, "https:");
  assert.equal(new URL(out.url).search, "?providerId=grok-google");
});

test("sandbox Host header with proto http is forced to https", () => {
  const req = new Request("http://wfsim.grok-sandbox.com/api/auth/oauth2/callback/grok-google", {
    headers: { host: "wfsim.grok-sandbox.com", "x-forwarded-proto": "http" },
  });
  const out = forceSandboxHttps(req);
  assert.equal(out.headers.get("x-forwarded-proto"), "https");
  assert.equal(new URL(out.url).protocol, "https:");
});

test("localhost dev is unaffected, including proto http", () => {
  const req = new Request("http://localhost:8080/auth/popup", {
    headers: { host: "localhost:8080", "x-forwarded-proto": "http" },
  });
  assert.equal(forceSandboxHttps(req), req);
  const spoof = new Request("http://localhost:8080/auth/popup", {
    headers: { host: "localhost:8080", "x-forwarded-host": "evil.example.com", "x-forwarded-proto": "http" },
  });
  assert.equal(forceSandboxHttps(spoof), spoof);
});

test("forwarded non-sandbox host wins over a sandbox Host header", () => {
  const req = new Request("http://wfsim.grok-sandbox.com/auth/popup", {
    headers: { host: "wfsim.grok-sandbox.com", "x-forwarded-host": "localhost:8080", "x-forwarded-proto": "http" },
  });
  assert.equal(forceSandboxHttps(req), req);
});
