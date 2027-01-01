import { createFileRoute } from "@tanstack/react-router";
import { rewriteLegacyOAuthCallback } from "@/lib/auth/callback-alias";
import { auth } from "@/lib/auth/server";

// Mounts this app's Better Auth at `/api/auth/*` (see the auth skill wiring).
// `/api/auth/oauth2/callback/:id` is the path the shared preview client on the
// broker redirects back to; it is handed to Better Auth's `/callback/:id`.
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => auth.handler(rewriteLegacyOAuthCallback(request)),
      POST: ({ request }) => auth.handler(rewriteLegacyOAuthCallback(request)),
    },
  },
});
