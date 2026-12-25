import { createClient } from "@/lib/supabase/client";

const PENDING_OTHER_SESSION_REVOKE_KEY =
  "account-settings-pending-other-session-revoke";

export type PendingOtherSessionRevokeReason = "password" | "google-disconnect";

function pendingRevokeStorageKey(userId: string | undefined) {
  return userId ? `${PENDING_OTHER_SESSION_REVOKE_KEY}:${userId}` : null;
}

function parsePendingReason(
  value: string | null,
): PendingOtherSessionRevokeReason | null {
  if (value === "password" || value === "1") return "password";
  if (value === "google-disconnect") return "google-disconnect";
  return null;
}

export function readPendingOtherSessionRevoke(
  userId: string | undefined,
): PendingOtherSessionRevokeReason | null {
  const key = pendingRevokeStorageKey(userId);
  if (!key || typeof window === "undefined") return null;
  try {
    const local = parsePendingReason(localStorage.getItem(key));
    if (local) return local;
    const session = parsePendingReason(sessionStorage.getItem(key));
    if (!session) return null;
    localStorage.setItem(key, session);
    sessionStorage.removeItem(key);
    return session;
  } catch {
    return null;
  }
}

export function writePendingOtherSessionRevoke(
  userId: string | undefined,
  pending: PendingOtherSessionRevokeReason | false,
) {
  const key = pendingRevokeStorageKey(userId);
  if (!key || typeof window === "undefined") return;
  try {
    if (pending) {
      localStorage.setItem(key, pending);
      sessionStorage.removeItem(key);
    } else {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage failures; in-memory retry still works while settings stay open.
  }
}

export async function revokeOtherAuthSessions() {
  const supabase = createClient();
  const { error: revokeError } = await supabase.auth.signOut({
    scope: "others",
  });
  const { error: revokeRpcError } = await supabase.rpc(
    "revoke_other_auth_sessions",
  );
  return !revokeError && !revokeRpcError;
}

export async function retryPendingOtherSessionRevoke(
  userId: string | undefined,
) {
  if (!readPendingOtherSessionRevoke(userId)) return true;
  const revoked = await revokeOtherAuthSessions();
  if (revoked) writePendingOtherSessionRevoke(userId, false);
  return revoked;
}
