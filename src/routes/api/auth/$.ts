import { createFileRoute } from "@tanstack/react-router";
import { authApiNotFound, authApiOtherMethodResponse } from "@/lib/auth/api-route-gate";
import { isAuthEnabled } from "@/lib/auth/flag";

// Mounts this app's Better Auth at `/api/auth/*` (see the auth skill wiring).
// `/api/auth/oauth2/callback/:id` is the path the shared preview client on the
// broker redirects back to; it is handed to Better Auth's `/callback/:id`.
//
// AGENTS.md: auth routes only when accounts are enabled. Sign-in is off by
// default (VITE_AUTH_ENABLED=false), so when the build-time flag is "false"
// (isAuthEnabled: String(value) trimmed and lower-cased) every method gets 404
// and the auth server is never loaded. The worldforge:auth-flag-build plugin
// folds the helper call so the bundler can drop the dynamic import (and
// everything it pulls in) from an auth-off build.
//
// Methods: TanStack Start picks handlers["HEAD"] ?? handlers["GET"] for HEAD,
// and handlers[method] ?? handlers["ANY"] otherwise. So:
// - GET and POST go to Better Auth when auth is on.
// - HEAD gets its own handler: without it TanStack would serve HEAD through
//   GET, and Better Auth answers HEAD with 404. It returns 404 when auth is
//   off and 405 with "Allow: GET, POST" when auth is on.
// - ANY catches PUT, PATCH, DELETE, OPTIONS and anything else: same 404 / 405
//   rule. On the built server (Nitro output served directly) OPTIONS does
//   reach this route and gets 404 when auth is off, 405 when auth is on.
// - Under `vite dev` and `vite preview`, Vite's CORS middleware answers every
//   OPTIONS request with 204 before the route runs (also on "/"), so the
//   route never sees OPTIONS there.
async function handle({ request }: { request: Request }): Promise<Response> {
  if (isAuthEnabled(import.meta.env.VITE_AUTH_ENABLED)) {
    const { handleAuthApiRequest } = await import("@/lib/auth/api-route.server");
    return handleAuthApiRequest(request);
  }
  return authApiNotFound();
}

function otherMethods(): Response {
  return authApiOtherMethodResponse(isAuthEnabled(import.meta.env.VITE_AUTH_ENABLED));
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      HEAD: otherMethods,
      ANY: otherMethods,
    },
  },
});
