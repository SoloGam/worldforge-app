/**
 * Legacy broker callback path alias (server-only helper, pure).
 *
 * better-auth >= 1.7 serves OAuth callbacks at `/api/auth/callback/:id`, but the
 * shared preview client on the Grok auth broker only accepts
 * `https://*.grok-sandbox.com/api/auth/oauth2/callback/*` (see `./preview`).
 * With the preview client the grok providers advertise that legacy path as
 * their `callbackPath` (see `./server`), so the broker redirects the browser
 * back to it. This maps such a request onto Better Auth's own callback handler
 * without touching the query string, so `state` and PKCE checks run unchanged.
 */
const LEGACY_CALLBACK = /^\/api\/auth\/oauth2\/callback\/([^/]+)$/;

/** Returns the same request, or a copy whose path is `/api/auth/callback/:id`. */
export function rewriteLegacyOAuthCallback(request: Request): Request {
  const url = new URL(request.url);
  const match = LEGACY_CALLBACK.exec(url.pathname);
  if (!match) return request;
  url.pathname = `/api/auth/callback/${match[1]}`;
  return new Request(url, request);
}
