/**
 * Temporary site-wide auth gate switch.
 * Set to `true` to require login for non-public routes again.
 * Login, Supabase auth, and session refresh stay active either way.
 */
export const AUTH_GATE_ENABLED = false;

/**
 * When the gate is on, only these app routes are open without a session.
 * Ignored while AUTH_GATE_ENABLED is false (entire site is public).
 */
export const AUTH_GATE_PUBLIC_PATHS = ["/", "/funding"] as const;

export function isAuthGatePublicPath(pathname: string): boolean {
  return (AUTH_GATE_PUBLIC_PATHS as readonly string[]).includes(pathname);
}
