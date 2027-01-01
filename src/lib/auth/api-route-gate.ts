/**
 * Method policy for `/api/auth/*`, split out so it can be unit-tested.
 * Pure and dependency-free: it never imports the auth server, so it is safe to
 * import statically from the route even in an auth-off build.
 *
 * - auth off: every method -> 404.
 * - auth on: GET and POST are served by Better Auth (caller handles them);
 *   every other method -> 405 with `Allow: GET, POST`.
 */
export function authApiNotFound(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export function authApiMethodNotAllowed(): Response {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: { allow: "GET, POST", "content-type": "text/plain; charset=utf-8" },
  });
}

/** Response for a method other than GET/POST, or for any method while auth is off. */
export function authApiOtherMethodResponse(enabled: boolean): Response {
  return enabled ? authApiMethodNotAllowed() : authApiNotFound();
}

export function isAuthApiServedMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m === "GET" || m === "POST";
}
