/**
 * Site-wide auth gate. When enabled, logged-out visitors only reach /login
 * (plus auth callbacks). Login, Supabase auth, and session refresh stay active.
 */
export const AUTH_GATE_ENABLED = true;

/**
 * App routes open without a session while the gate is on.
 * Empty = full forced sign-in (login page only).
 */
export const AUTH_GATE_PUBLIC_PATHS = [] as const;

export function isAuthGatePublicPath(pathname: string): boolean {
  return (AUTH_GATE_PUBLIC_PATHS as readonly string[]).includes(pathname);
}
