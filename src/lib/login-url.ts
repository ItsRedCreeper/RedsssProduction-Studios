/**
 * Build a login URL that always includes a safe `next` destination.
 * Plain `/login` (no next) can bounce users after sign-in; prefer this helper.
 */
export function loginPath(next: string = "/"): string {
  const safe = next.startsWith("/") ? next : "/";
  return `/login?next=${encodeURIComponent(safe)}`;
}

/** Absolute login URL for redirects (proxy / route handlers). */
export function loginUrl(origin: string, next: string = "/"): URL {
  const url = new URL("/login", origin.endsWith("/") ? origin : `${origin}/`);
  const safe = next.startsWith("/") ? next : "/";
  url.searchParams.set("next", safe);
  return url;
}
