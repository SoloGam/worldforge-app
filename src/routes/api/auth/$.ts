import { createFileRoute } from "@tanstack/react-router";

// Mounts this app's Better Auth at `/api/auth/*` (see the auth skill wiring).
// `/api/auth/oauth2/callback/:id` is the path the shared preview client on the
// broker redirects back to; it is handed to Better Auth's `/callback/:id`.
//
// AGENTS.md: auth routes only when accounts are enabled. Sign-in is off by
// default (VITE_AUTH_ENABLED=false), so unless the build-time flag is exactly
// "true" every method gets 404 and the auth server is never loaded. The
// comparison is inline so the bundler can drop the dynamic import (and
// everything it pulls in) from an auth-off build.
async function handle({ request }: { request: Request }): Promise<Response> {
  if (import.meta.env.VITE_AUTH_ENABLED === "true") {
    const { handleAuthApiRequest } = await import("@/lib/auth/api-route.server");
    return handleAuthApiRequest(request);
  }
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
    },
  },
});
