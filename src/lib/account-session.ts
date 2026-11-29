import { createClient } from "@/lib/supabase/client";

export const ACCOUNT_ALREADY_IN_USE =
  "This account is already in use somewhere else.";

const SESSION_KEY_STORAGE = "redsss-account-session-key";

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

function syncSessionKeyCookie(key: string) {
  try {
    document.cookie = `${SESSION_KEY_COOKIE}=${encodeURIComponent(key)}; path=/; max-age=${60 * 60 * 24 * 400}; samesite=lax`;
  } catch {
    /* ignore */
  }
}

/** Stable per-browser key so multiple tabs of the same login share one lock. */
export function getOrCreateAccountSessionKey(): string {
  try {
    const existing = localStorage.getItem(SESSION_KEY_STORAGE);
    if (existing && existing.length >= 8) {
      syncSessionKeyCookie(existing);
      return existing;
    }
    const next = newSessionKey();
    localStorage.setItem(SESSION_KEY_STORAGE, next);
    syncSessionKeyCookie(next);
    return next;
  } catch {
    return newSessionKey();
  }
}

export function clearAccountSessionKey() {
  try {
    localStorage.removeItem(SESSION_KEY_STORAGE);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${SESSION_KEY_COOKIE}=; path=/; max-age=0; samesite=lax`;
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
    await supabase.auth.signOut();
    return ACCOUNT_ALREADY_IN_USE;
  }
  const result = parseClaim(data);
  if (!result.ok) {
    await supabase.auth.signOut();
    clearAccountSessionKey();
    if (result.error === "already_in_use") return ACCOUNT_ALREADY_IN_USE;
    return ACCOUNT_ALREADY_IN_USE;
  }
  return null;
}

export async function heartbeatAccountSession(): Promise<"ok" | "lost"> {
  const supabase = createClient();
  const sessionKey = getOrCreateAccountSessionKey();
  const { data, error } = await supabase.rpc("heartbeat_account_session", {
    p_session_key: sessionKey,
  });
  if (error) return "ok";
  const result = parseClaim(data);
  if (!result.ok && result.error === "already_in_use") return "lost";
  return "ok";
}

export async function releaseAccountSession() {
  const supabase = createClient();
  let sessionKey: string | null = null;
  try {
    sessionKey = localStorage.getItem(SESSION_KEY_STORAGE);
  } catch {
    sessionKey = null;
  }
  if (!sessionKey) return;
  try {
    await supabase.rpc("release_account_session", {
      p_session_key: sessionKey,
    });
  } catch {
    /* best effort */
  }
}
