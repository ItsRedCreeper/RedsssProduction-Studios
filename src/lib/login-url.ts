/**
 * Build a login URL that always includes a safe `next` destination.
 * Plain `/login` (no next) can bounce users after sign-in; prefer this helper.
 */

/** Normalize post-auth destinations; block loops and open redirects. */
export function safeNextPath(
  next: string | string[] | null | undefined,
  fallback = "/",
): string {
  const raw = Array.isArray(next) ? next[0] : next;
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  // Backslash is treated as `/` by URL parsers (`/\evil.com` → https://evil.com/).
  if (trimmed.includes("\\") || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, "https://placeholder.invalid");
    if (parsed.origin !== "https://placeholder.invalid") return fallback;
    const safe = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!safe.startsWith("/") || safe.startsWith("//")) return fallback;
    // Never send people back into the auth chrome after sign-in.
    // Check the pathname so `/login#…` cannot slip past the `/login` guards.
    if (
      parsed.pathname === "/login" ||
      parsed.pathname.startsWith("/login/") ||
      parsed.pathname === "/auth" ||
      parsed.pathname.startsWith("/auth/")
    ) {
      return fallback;
    }
    return safe;
  } catch {
    return fallback;
  }
}

export function loginPath(next: string = "/"): string {
  return `/login?next=${encodeURIComponent(safeNextPath(next))}`;
}

/** Absolute login URL for redirects (proxy / route handlers). */
export function loginUrl(origin: string, next: string = "/"): URL {
  const url = new URL("/login", origin.endsWith("/") ? origin : `${origin}/`);
  url.searchParams.set("next", safeNextPath(next));
  return url;
}
