/**
 * Handler behind `/api/auth/*` (server-only).
 *
 * Loaded ONLY through the lazy `import()` in `src/routes/api/auth/$.ts`, which
 * sits behind the build-time check `isAuthEnabled(import.meta.env.VITE_AUTH_ENABLED)`
 * (off only when the flag is "false", see `./flag`).
 * While sign-in is off (the shipped default) that branch is dead code, so this
 * module, the Better Auth server (`./server`) and the preview client are not
 * bundled. Do not import this module statically from anywhere.
 */
import { rewriteLegacyOAuthCallback } from "./callback-alias";
import { forceSandboxHttps } from "./sandbox-https";
import { auth } from "./server";

export function handleAuthApiRequest(request: Request): Promise<Response> {
  return auth.handler(rewriteLegacyOAuthCallback(forceSandboxHttps(request)));
}
