/**
 * Split-brain matrix: every reader of VITE_AUTH_ENABLED must agree for every
 * value. Each value runs in its own child process (module-level constants and
 * process.env are fixed at load), which evaluates:
 *  - helper: isAuthEnabled(value)
 *  - client: authEnabled from client.ts (Vite SSR, import.meta.env)
 *  - gate: gateIdentityEnabled()
 *  - verify: verify.server.ts authConfigured (resolver result; credentials set)
 *  - resolver: resolveAuthClient with full GROK_AUTH_* credentials
 *  - route: /api/auth/$ GET and HEAD status (404 only when off)
 *  - plugin: worldforge:auth-flag-build transform of the route (true/false)
 *  - invariant: buildAuthEnabled() from scripts/check-auth-invariant.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const CHILD = `
import { createServer, loadConfigFromFile } from "vite";
import { readFileSync } from "node:fs";
const root = process.cwd();
const raw = process.env.WF_FLAG;
const value = raw === "__UNSET__" ? undefined : raw;
if (value === undefined) delete process.env.VITE_AUTH_ENABLED; else process.env.VITE_AUTH_ENABLED = value;
process.env.GROK_AUTH_CLIENT_ID = "id";
process.env.GROK_AUTH_CLIENT_SECRET = "secret";
const out = {};
const { isAuthEnabled } = await import(root + "/src/lib/auth/flag.ts");
out.helper = isAuthEnabled(value);
const { gateIdentityEnabled } = await import(root + "/src/lib/auth/gate-identity.server.ts");
out.gate = gateIdentityEnabled();
const { resolveAuthClient } = await import(root + "/src/lib/auth/resolve-auth-client.ts");
const env = { NODE_ENV: "production", GROK_AUTH_CLIENT_ID: "id", GROK_AUTH_CLIENT_SECRET: "secret" };
if (value !== undefined) env.VITE_AUTH_ENABLED = value;
const r = resolveAuthClient(env, { clientId: "p", clientSecret: "q" }, { workspacePreview: false });
out.resolver = r.configured || r.reason !== "disabled";
const inv = await import(root + "/scripts/check-auth-invariant.mjs");
out.invariant = inv.authEnabledFromEnvValue(value);
const define = { "import.meta.env.VITE_AUTH_ENABLED": value === undefined ? "undefined" : JSON.stringify(value) };
const s = await createServer({ configFile: false, root, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", resolve: { alias: { "@": root + "/src" } }, define });
out.client = (await s.ssrLoadModule("/src/lib/auth/client.ts")).authEnabled;
out.verify = (await s.ssrLoadModule("/src/lib/auth/verify.server.ts")).authConfigured;
const h = (await s.ssrLoadModule("/src/routes/api/auth/$.ts")).Route.options.server.handlers;
// GET loads the auth server, whose PGLite schema check rejects asynchronously
// when migrations/auth is not applied; the gate decision is taken before that.
let get;
try { get = await h.GET({ request: new Request("http://x/api/auth/get-session") }); } catch { get = { status: 500 }; }
const head = await h.HEAD({ request: new Request("http://x/api/auth/get-session", { method: "HEAD" }) });
out.routeGet = get.status !== 404;
out.routeHead = head.status === 405;
await s.close();
const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, root + "/vite.config.ts");
const p = loaded.config.plugins.flat(Infinity).filter(Boolean).find((x) => x && x.name === "worldforge:auth-flag-build");
const src = readFileSync(root + "/src/routes/api/auth/$.ts", "utf8");
const t = typeof p.transform === "function" ? await p.transform(src, root + "/src/routes/api/auth/$.ts") : await p.transform.handler(src, root + "/src/routes/api/auth/$.ts");
const code = t ? t.code : src;
out.plugin = /if \\(true\\)/.test(code) ? true : /if \\(false\\)/.test(code) ? false : "untransformed";
out.pluginOther = /authApiOtherMethodResponse\\(true\\)/.test(code) ? true : /authApiOtherMethodResponse\\(false\\)/.test(code) ? false : "untransformed";
process.stdout.write("MATRIX" + JSON.stringify(out) + "\\n");
process.exit(0);
`;

const CASES: Array<[string, string | undefined, boolean]> = [
  ["unset", undefined, true],
  ['""', "", true],
  ['"false"', "false", false],
  ['" FALSE "', " FALSE ", false],
  ['"0"', "0", true],
  ['"true"', "true", true],
  ['" TRUE "', " TRUE ", true],
  ['"1"', "1", true],
];

for (const [label, value, expected] of CASES) {
  test(`split-brain matrix: VITE_AUTH_ENABLED=${label} -> ${expected ? "on" : "off"} for every reader`, () => {
    const env: Record<string, string | undefined> = { ...process.env, WF_FLAG: value === undefined ? "__UNSET__" : value };
    delete env.VITE_AUTH_ENABLED;
    const res = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", CHILD], {
      cwd: ROOT,
      env: env as NodeJS.ProcessEnv,
      encoding: "utf8",
      timeout: 120_000,
    });
    const line = res.stdout.split("\n").find((l) => l.startsWith("MATRIX"));
    assert.ok(line, `child failed: ${res.status} ${res.stderr.slice(-2000)}`);
    const readers = JSON.parse(line.slice(6)) as Record<string, unknown>;
    assert.equal(Object.keys(readers).length, 10);
    for (const [name, v] of Object.entries(readers)) {
      assert.equal(v, expected, `${label}: ${name}=${String(v)}`);
    }
  });
}

test("verify.server.ts reads the flag only through gateIdentityEnabled / authConfigured", () => {
  const src = readFileSync(new URL("./verify.server.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("VITE_AUTH_ENABLED") || !/env[^\n]*VITE_AUTH_ENABLED/.test(src.replace(/\/\/.*|\*.*/g, "")));
});
