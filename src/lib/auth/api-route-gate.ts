/**
 * Dispatch for `/api/auth/*`, split out so both flag states can be unit-tested.
 * The route passes the build-time constant; this helper does not read env itself,
 * so it cannot keep the auth server in an auth-off bundle.
 */
export function isAuthApiEnabled(flag: unknown): boolean {
  return flag === "true";
}

export async function dispatchAuthApiRequest(
  request: Request,
  enabled: boolean,
  loadHandler: () => Promise<(request: Request) => Promise<Response>>,
): Promise<Response> {
  if (!enabled) {
    return new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const handler = await loadHandler();
  return handler(request);
}
