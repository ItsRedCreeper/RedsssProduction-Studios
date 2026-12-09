/**
 * Build a login URL that always includes a safe `next` destination.
 * Plain `/login` (no next) can bounce users after sign-in; prefer this helper.
 */

/** Normalize post-auth destinations; block loops and protocol-relative URLs. */
export function safeNextPath(
  next: string | null | undefined,
  fallback = "/",
): string {
  if (!next) return fallback;
  const trimmed = next.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  // Never send people back into the auth chrome after sign-in,
  // except the in-site password reset page (recovery email link).
  if (
    trimmed === "/login" ||
    trimmed.startsWith("/login?") ||
    trimmed.startsWith("/login/") ||
    (trimmed.startsWith("/auth/") &&
      trimmed !== "/auth/reset-password" &&
      !trimmed.startsWith("/auth/reset-password?"))
  ) {
    return fallback;
  }
  return trimmed;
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
