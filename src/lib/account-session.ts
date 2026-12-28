import { createClient } from "@/lib/supabase/client";

export const ACCOUNT_ALREADY_IN_USE =
  "This account is already in use somewhere else.";

const SESSION_KEY_STORAGE = "redsss-account-session-key";
const SIGNOUT_FLAG = "redsss-signout";
export const ACCOUNT_SIGNOUT_EVENT = "redsss-signout-changed";
export const OAUTH_FRESH_LOGIN_COOKIE = "redsss-oauth-fresh-login";

function notifyAccountSignOutChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACCOUNT_SIGNOUT_EVENT));
}

function clientCookieSecureSuffix() {
  return typeof window !== "undefined" && window.location.protocol === "https:"
    ? "; Secure"
    : "";
}

export function markAccountSignOut() {
  try {
    localStorage.setItem(SIGNOUT_FLAG, "1");
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.setItem(SIGNOUT_FLAG, "1");
  } catch {
    /* ignore */
  }
  notifyAccountSignOutChanged();
}

export function isAccountSignOutInProgress() {
  try {
    if (localStorage.getItem(SIGNOUT_FLAG)) return true;
  } catch {
    /* ignore */
  }
  try {
    if (sessionStorage.getItem(SIGNOUT_FLAG)) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function clearAccountSignOutFlag(opts?: { silent?: boolean }) {
  try {
    localStorage.removeItem(SIGNOUT_FLAG);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(SIGNOUT_FLAG);
  } catch {
    /* ignore */
  }
  if (!opts?.silent) notifyAccountSignOutChanged();
}

/** Google/OAuth landing sets this cookie so leftover logout flags can clear. */
export function consumeOAuthFreshLogin() {
  if (typeof document === "undefined") return false;
  const match = document.cookie.match(
    /(?:^|;\s*)redsss-oauth-fresh-login=([^;]*)/,
  );
  if (!match?.[1]) return false;
  document.cookie = `${OAUTH_FRESH_LOGIN_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${clientCookieSecureSuffix()}`;
  clearAccountSignOutFlag({ silent: true });
  return true;
}

/** Survives localStorage/cookie failures so claim + heartbeat share one key. */
let memorySessionKey: string | null = null;

type ClaimResult = {
  ok: boolean;
  error?: string | null;
};

function newSessionKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const SESSION_KEY_COOKIE = "redsss-account-session-key";

function readSessionKeyCookie(): string | null {
  if (typeof document === "undefined") return null;
  try {
    const match = document.cookie.match(
      /(?:^|;\s*)redsss-account-session-key=([^;]*)/,
    );
    if (!match?.[1]) return null;
    const key = decodeURIComponent(match[1]).trim();
    return key.length >= 8 ? key : null;
  } catch {
    return null;
  }
}

function sessionKeyCookieSecureSuffix() {
  return typeof window !== "undefined" && window.location.protocol === "https:"
    ? "; Secure"
    : "";
}

function syncSessionKeyCookie(key: string) {
  try {
    document.cookie = `${SESSION_KEY_COOKIE}=${encodeURIComponent(key)}; path=/; max-age=${60 * 60 * 24 * 400}; samesite=lax${sessionKeyCookieSecureSuffix()}`;
  } catch {
    /* ignore */
  }
}

/**
 * Prefer the cookie key when present — `/auth/callback` may mint/claim a key
 * that localStorage does not know about yet. Heartbeating the stale local key
 * looks like "already in use" and signs the user out immediately.
 */
export function adoptAccountSessionKeyFromCookie(): string | null {
  const cookieKey = readSessionKeyCookie();
  if (!cookieKey) return null;
  try {
    localStorage.setItem(SESSION_KEY_STORAGE, cookieKey);
  } catch {
    /* ignore */
  }
  return cookieKey;
}

/** Stable per-browser key so multiple tabs of the same login share one lock. */
export function getOrCreateAccountSessionKey(): string {
  try {
    const cookieKey = adoptAccountSessionKeyFromCookie();
    if (cookieKey) {
      memorySessionKey = cookieKey;
      return cookieKey;
    }

    const existing = localStorage.getItem(SESSION_KEY_STORAGE);
    if (existing && existing.length >= 8) {
      memorySessionKey = existing;
      syncSessionKeyCookie(existing);
      return existing;
    }
    const next = newSessionKey();
    memorySessionKey = next;
    localStorage.setItem(SESSION_KEY_STORAGE, next);
    syncSessionKeyCookie(next);
    return next;
  } catch {
    if (!memorySessionKey) memorySessionKey = newSessionKey();
    return memorySessionKey;
  }
}

export function clearAccountSessionKey() {
  memorySessionKey = null;
  try {
    localStorage.removeItem(SESSION_KEY_STORAGE);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${SESSION_KEY_COOKIE}=; path=/; max-age=0; samesite=lax${sessionKeyCookieSecureSuffix()}`;
  } catch {
    /* ignore */
  }
}

function parseClaim(data: unknown): ClaimResult {
  if (!data || typeof data !== "object") {
    return { ok: false, error: "claim_failed" };
  }
  const row = data as { ok?: boolean; error?: string };
  return { ok: !!row.ok, error: row.error ?? null };
}

/** Match AccountSessionGuard: only 401/403 or a missing session count as lost. */
function authUserLost(
  user: unknown,
  error: { status?: number } | null | undefined,
): boolean {
  if (user) return false;
  if (!error) return true;
  return error.status === 401 || error.status === 403;
}

/**
 * After a successful Supabase sign-in, claim the single active seat.
 * On conflict: sign out and return the user-facing error string.
 */
export async function claimOrRejectAccountSession(): Promise<string | null> {
  const supabase = createClient();
  const sessionKey = getOrCreateAccountSessionKey();
  const { data, error } = await supabase.rpc("claim_account_session", {
    p_session_key: sessionKey,
  });
  if (error) {
    // Transport / RPC failure is not a seat conflict — do not mislabel it.
    // Keep the browser key: the claim may have committed before the response
    // was lost, and a new key would look like a second device for 90 seconds.
    markAccountSignOut();
    const { writeOfflineAndClosePresence } = await import("@/lib/presence");
    await writeOfflineAndClosePresence();
    await supabase.auth.signOut({ scope: "local" });
    return "Could not start your session. Check your connection and try again.";
  }
  const result = parseClaim(data);
  if (!result.ok) {
    markAccountSignOut();
    const { writeOfflineAndClosePresence } = await import("@/lib/presence");
    await writeOfflineAndClosePresence();
    await supabase.auth.signOut({ scope: "local" });
    clearAccountSessionKey();
    if (result.error === "already_in_use") return ACCOUNT_ALREADY_IN_USE;
    return "Could not start your session. Try again.";
  }
  return null;
}

export async function heartbeatAccountSession(): Promise<"ok" | "lost"> {
  const supabase = createClient();
  // Re-read cookie each tick so OAuth callback keys win over stale localStorage.
  const sessionKey = getOrCreateAccountSessionKey();
  const { data, error } = await supabase.rpc("heartbeat_account_session", {
    p_session_key: sessionKey,
  });
  if (error) {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userData.user) return "ok";
    return authUserLost(userData.user, userError) ? "lost" : "ok";
  }
  const result = parseClaim(data);
  if (!result.ok && (result.error === "already_in_use" || result.error === "no_seat")) {
    if (isAccountSignOutInProgress()) return "ok";
    // One retry after forcing cookie adoption (handles race right after OAuth).
    const adopted = adoptAccountSessionKeyFromCookie();
    if (adopted && adopted !== sessionKey) {
      const retry = await supabase.rpc("heartbeat_account_session", {
        p_session_key: adopted,
      });
      const retryResult = parseClaim(retry.data);
      if (retryResult.ok) return "ok";
    }
    // Reclaim only while Auth still has a live user. A revoked JWT must not
    // recreate the seat after password reset or remote sign-out.
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (isAccountSignOutInProgress()) return "lost";
    if (!userData.user) {
      return authUserLost(userData.user, userError) ? "lost" : "ok";
    }
    const claimKey = adopted ?? sessionKey;
    const claimed = await supabase.rpc("claim_account_session", {
      p_session_key: claimKey,
    });
    if (claimed.error) return "ok";
    if (parseClaim(claimed.data).ok) return "ok";
    return "lost";
  }
  return "ok";
}

export async function releaseAccountSession(): Promise<boolean> {
  const supabase = createClient();
  let sessionKey: string | null = null;
  try {
    sessionKey =
      adoptAccountSessionKeyFromCookie() ??
      localStorage.getItem(SESSION_KEY_STORAGE);
  } catch {
    sessionKey = null;
  }
  if (!sessionKey) return false;
  try {
    const { data, error } = await supabase.rpc("release_account_session", {
      p_session_key: sessionKey,
    });
    if (error) return false;
    return parseClaim(data).ok;
  } catch {
    return false;
  }
}

/** Clear the browser seat key only after the live seat was actually released. */
export async function releaseAndClearAccountSession(): Promise<boolean> {
  const released = await releaseAccountSession();
  if (released) clearAccountSessionKey();
  return released;
}
