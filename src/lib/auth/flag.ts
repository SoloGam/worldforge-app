/**
 * Single definition of the sign-in switch `VITE_AUTH_ENABLED` (pure, no imports).
 *
 * Sign-in is OFF if and only if the value, converted with `String()`, trimmed
 * and lower-cased, is "false" ("false", " FALSE ", "False\n"). Every other
 * value, including undefined (flag deleted), "", "0", "1" and "true", is ON.
 * This matches the auth skill, which turns sign-in on by deleting the flag.
 *
 * "On" only means the flag does not switch sign-in off: `resolveAuthClient`
 * still fails closed when credentials are missing or partial.
 *
 * Readers: `client.ts` (authEnabled), `gate-identity.server.ts`,
 * `resolve-auth-client.ts`, the `/api/auth/*` route, the
 * worldforge:auth-flag-build plugin in vite.config.ts, and
 * `scripts/check-auth-invariant.mjs`. `verify.server.ts` reads the flag only
 * through `gateIdentityEnabled()` and `authConfigured`.
 */
export function isAuthEnabled(value: unknown): boolean {
  return String(value).trim().toLowerCase() !== "false";
}
