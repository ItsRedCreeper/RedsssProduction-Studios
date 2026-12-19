const VALID_HOST_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

function isAllowedForwardedHost(candidate: string, requestHost: string): boolean {
  if (!VALID_HOST_RE.test(candidate)) return false;
  const lower = candidate.toLowerCase();
  if (lower === requestHost.toLowerCase()) return true;
  const hostname = lower.split(":")[0];
  if (hostname === "localhost" || hostname === "127.0.0.1") return true;
  if (
    hostname === "redsssproduction.com" ||
    hostname.endsWith(".redsssproduction.com")
  ) {
    return true;
  }
  for (const raw of [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    const configured = raw?.trim();
    if (!configured) continue;
    try {
      const host = configured.includes("://")
        ? new URL(configured).host
        : configured;
      if (host.toLowerCase() === lower) return true;
    } catch {
      /* ignore malformed env */
    }
  }
  return false;
}

/**
 * Public origin the browser is on (BunnyCDN / proxy aware).
 *
 * BunnyCDN does not send X-Forwarded-Host. It sends CDN-Host as the visitor
 * hostname and replaces Host with the Vercel origin unless "Forward Host
 * Header" is enabled. Using request.url alone therefore redirects users onto
 * *.vercel.app after OAuth and drops the session cookies set for *.b-cdn.net.
 */
export function publicRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const headers = request.headers;

  const bunnyHost = headers.get("cdn-host")?.split(",")[0]?.trim();
  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const candidate = bunnyHost || forwardedHost;
  const host =
    candidate && isAllowedForwardedHost(candidate, url.host) ? candidate : null;

  const rawProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const safeForwardedProto =
    rawProto === "http" || rawProto === "https" ? rawProto : null;
  const proto =
    safeForwardedProto ||
    (host && !host.includes("localhost") && !host.startsWith("127.0.0.1")
      ? "https"
      : null) ||
    url.protocol.replace(":", "");

  if (host) {
    return `${proto}://${host}`;
  }

  return url.origin;
}

export function publicRequestUrl(request: Request, pathnameWithSearch: string): URL {
  const origin = publicRequestOrigin(request);
  return new URL(pathnameWithSearch, origin.endsWith("/") ? origin : `${origin}/`);
}
