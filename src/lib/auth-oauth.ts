/** Shared OAuth / account-linking helpers for Google sign-in. */

import type { User } from "@supabase/supabase-js";

export const AUTH_ERROR = {
  callback: "auth_callback",
  emailExists: "email_exists",
  cancelled: "cancelled",
  alreadyInUse: "already_in_use",
} as const;

/** Cookie set before Google OAuth so the callback knows login vs account-settings link. */
export const OAUTH_INTENT_COOKIE = "redsss-oauth-intent";
export type OAuthIntent = "login" | "link";

export function setOAuthIntentCookie(intent: OAuthIntent) {
  if (typeof document === "undefined") return;
  document.cookie = `${OAUTH_INTENT_COOKIE}=${intent}; Path=/; Max-Age=600; SameSite=Lax`;
}

export function clearOAuthIntentCookie() {
  if (typeof document === "undefined") return;
  document.cookie = `${OAUTH_INTENT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/**
 * True when Google was just linked onto an older email/password account
 * (Supabase automatic linking) on this OAuth attempt — not a later return login.
 */
export function isFreshGoogleLinkToExistingEmail(user: User | null): boolean {
  if (!user) return false;
  const identities = user.identities ?? [];
  const emailIdentity = identities.find((row) => row.provider === "email");
  const googleIdentity = identities.find((row) => row.provider === "google");
  if (!emailIdentity?.created_at || !googleIdentity?.created_at) return false;

  const emailCreated = Date.parse(emailIdentity.created_at);
  const googleCreated = Date.parse(googleIdentity.created_at);
  const googleLastSignIn = Date.parse(
    googleIdentity.last_sign_in_at ?? googleIdentity.created_at,
  );
  if (
    !Number.isFinite(emailCreated) ||
    !Number.isFinite(googleCreated) ||
    !Number.isFinite(googleLastSignIn)
  ) {
    return false;
  }

  const now = Date.now();
  // Identity row itself must be brand-new from this OAuth attempt.
  if (now - googleCreated > 15 * 60 * 1000) return false;
  // Returning Google logins update last_sign_in_at but not created_at — skip those.
  if (Math.abs(googleLastSignIn - googleCreated) > 120 * 1000) return false;
  // Email/password account must have existed before this Google link.
  if (googleCreated - emailCreated < 60 * 1000) return false;
  return true;
}

export type AuthErrorCode = (typeof AUTH_ERROR)[keyof typeof AUTH_ERROR];

export function mapOAuthRedirectError(
  error: string | null,
  description: string | null,
): AuthErrorCode | null {
  if (!error) return null;

  const code = error.toLowerCase();
  const detail = (description ?? "").toLowerCase();

  // User closed / denied the Google consent screen.
  if (
    code === "access_denied" ||
    code === "user_cancelled" ||
    detail.includes("access_denied") ||
    detail.includes("cancel")
  ) {
    return AUTH_ERROR.cancelled;
  }

  // Same email already registered and automatic linking could not finish.
  if (
    detail.includes("already been registered") ||
    detail.includes("already registered") ||
    detail.includes("email address is already") ||
    detail.includes("identity is already linked") ||
    detail.includes("user already exists") ||
    code === "user_already_exists" ||
    code === "identity_already_exists"
  ) {
    return AUTH_ERROR.emailExists;
  }

  return AUTH_ERROR.callback;
}

export function messageForAuthError(code: string | null): string | null {
  if (!code || code === AUTH_ERROR.cancelled) return null;
  if (code === AUTH_ERROR.emailExists) {
    return "An account with this email already exists. Sign in with your password, then connect Google from Account Settings.";
  }
  if (code === AUTH_ERROR.alreadyInUse) {
    return "This account is already in use somewhere else.";
  }
  if (code === AUTH_ERROR.callback) {
    return "Sign-in failed. Try again.";
  }
  return null;
}

export function profileSeedFromUser(user: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}) {
  const meta = user.user_metadata ?? {};
  const username =
    (typeof meta.username === "string" && meta.username.trim()) ||
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    (user.email ? user.email.split("@")[0] : "") ||
    `user_${user.id.slice(0, 8)}`;

  const avatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url) ||
    (typeof meta.picture === "string" && meta.picture) ||
    null;

  return {
    id: user.id,
    username,
    avatar_url: avatarUrl,
  };
}
