/**
 * Force https for sandbox preview hosts (server-only, pure).
 *
 * The sandbox serves live previews on `https://*.grok-sandbox.com`. With
 * `advanced.trustedProxyHeaders` Better Auth takes the redirect_uri scheme from
 * `X-Forwarded-Proto`, so a proxy (or client) sending `http` would produce an
 * `http://<preview>.grok-sandbox.com/...` redirect_uri that the broker does not
 * accept. Whenever the host Better Auth will use is a `*.grok-sandbox.com`
 * host, pin the scheme to https regardless of X-Forwarded-Proto. Other hosts
 * (localhost dev, deployed domains) are left untouched.
 */
const SANDBOX_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+grok-sandbox\.com$/i;

/** True for `<label>.grok-sandbox.com` (optionally with a port), not the bare apex. */
export function isSandboxHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const first = host.split(",")[0]?.trim() ?? "";
  const hostname = first.replace(/:\d+$/, "");
  return SANDBOX_HOST.test(hostname);
}

/**
 * Host Better Auth resolves with trustedProxyHeaders: a valid-looking
 * X-Forwarded-Host wins, otherwise the Host header, otherwise the URL host.
 */
export function effectiveHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host");
  if (forwarded && forwarded.trim()) return forwarded;
  const host = request.headers.get("host");
  if (host && host.trim()) return host;
  return new URL(request.url).host;
}

/** Returns the same request, or a copy that tells Better Auth to use https. */
export function forceSandboxHttps(request: Request): Request {
  if (!isSandboxHost(effectiveHost(request))) return request;
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto");
  if (url.protocol === "https:" && proto === "https") return request;
  url.protocol = "https:";
  const headers = new Headers(request.headers);
  headers.set("x-forwarded-proto", "https");
  const init: RequestInit & { duplex?: "half" } = { method: request.method, headers };
  if (request.method !== "GET" && request.method !== "HEAD" && request.body) {
    init.body = request.body;
    init.duplex = "half";
  }
  return new Request(url, init);
}
