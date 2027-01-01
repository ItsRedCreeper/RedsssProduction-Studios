"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { User, UserIdentity } from "@supabase/supabase-js";
import { X } from "lucide-react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/field-limits";
import { createClient } from "@/lib/supabase/client";
import { PasswordResetOwnerPanel } from "@/components/settings/PasswordResetOwnerPanel";
import {
  areUiSoundsEnabled,
  setUiSoundsEnabled,
} from "@/lib/ui-sounds";
import { isSiteOwnerUserId } from "@/lib/site-owner";
import {
  passwordResetUiLocked,
  subscribePasswordResetUi,
} from "@/lib/password-reset-ui";
import { clearOAuthIntentCookie } from "@/lib/auth-oauth";
import {
  readPendingOtherSessionRevoke,
  retryPendingOtherSessionRevoke,
  revokeOtherAuthSessions,
  writePendingOtherSessionRevoke,
} from "@/lib/other-session-revoke";

type AccountSettingsModalProps = {
  open: boolean;
  user: User | null;
  onClose: () => void;
};

type IdentityFlags = {
  hasGoogle: boolean;
  hasEmail: boolean;
  hasPassword: boolean;
  googleIdentity: UserIdentity | null;
};

function flagsFromIdentities(
  identities: UserIdentity[],
  hasPassword = false,
): IdentityFlags {
  const googleIdentity =
    identities.find((identity) => identity.provider === "google") ?? null;
  return {
    hasGoogle: !!googleIdentity,
    hasEmail: identities.some((identity) => identity.provider === "email"),
    hasPassword,
    googleIdentity,
  };
}

function flagsFromUser(user: User | null, hasPassword = false): IdentityFlags {
  return flagsFromIdentities(user?.identities ?? [], hasPassword);
}

async function loadLiveAuthFlags(): Promise<{
  flags: IdentityFlags;
  error: string | null;
}> {
  const supabase = createClient();
  const [{ data: identityData, error: identityError }, passwordResult] =
    await Promise.all([
      supabase.auth.getUserIdentities(),
      supabase.rpc("current_user_has_password"),
    ]);

  if (identityError) {
    return {
      flags: flagsFromIdentities([]),
      error: identityError.message,
    };
  }

  const identities = identityData?.identities ?? [];
  // Password hash is the source of truth. On RPC failure do not assume a password
  // exists just because an email identity is present (Google-linked accounts).
  const hasPassword = passwordResult.error
    ? false
    : passwordResult.data === true;

  return {
    flags: flagsFromIdentities(identities, hasPassword),
    error: passwordResult.error?.message ?? null,
  };
}

export function AccountSettingsModal({
  open,
  user,
  onClose,
}: AccountSettingsModalProps) {
  const [accountUser, setAccountUser] = useState<User | null>(user);
  const [identityFlags, setIdentityFlags] = useState<IdentityFlags>(() =>
    flagsFromUser(user),
  );
  const [identitiesLoading, setIdentitiesLoading] = useState(false);
  const [authFlagsReady, setAuthFlagsReady] = useState(false);

  const canChangePassword = identityFlags.hasPassword;
  const passwordFlagsReady = authFlagsReady && !identitiesLoading;
  const googleConnected = identityFlags.hasGoogle;
  // No password ⇒ hide Disconnect (they have no other sign-in method).
  const googleOnly =
    passwordFlagsReady && identityFlags.hasGoogle && !identityFlags.hasPassword;
  const isOwner = useMemo(
    () => isSiteOwnerUserId(accountUser?.id ?? user?.id),
    [accountUser?.id, user?.id],
  );

  const [currentPassword, setCurrentPassword] = useState("");
  const [passwordUpdatedPendingRevoke, setPasswordUpdatedPendingRevoke] =
    useState(false);
  const [googleDisconnectPendingRevoke, setGoogleDisconnectPendingRevoke] =
    useState(false);
  const pendingRevokeUserIdRef = useRef<string | undefined>(user?.id);
  pendingRevokeUserIdRef.current = accountUser?.id ?? user?.id;
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const passwordResetLocked = useSyncExternalStore(
    subscribePasswordResetUi,
    passwordResetUiLocked,
    () => false,
  );
  const [resetSent, setResetSent] = useState(false);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [uiSoundsOn, setUiSoundsOn] = useState(true);
  const feedbackRef = useRef<HTMLDivElement | null>(null);

  const refreshIdentities = useCallback(async () => {
    setIdentitiesLoading(true);
    try {
      const { flags, error: identityError } = await loadLiveAuthFlags();
      if (identityError) {
        setError(identityError);
        setAuthFlagsReady(false);
        return;
      }
      setIdentityFlags(flags);
      setAuthFlagsReady(true);
    } finally {
      setIdentitiesLoading(false);
    }
  }, [accountUser, user]);

  useEffect(() => {
    if (!open) return;
    setAccountUser(user);
    setIdentityFlags(flagsFromUser(user));
    setIdentitiesLoading(true);
    setAuthFlagsReady(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    const pendingRevoke = readPendingOtherSessionRevoke(user?.id);
    setPasswordUpdatedPendingRevoke(pendingRevoke === "password");
    setGoogleDisconnectPendingRevoke(pendingRevoke === "google-disconnect");
    setError(
      pendingRevoke === "password"
        ? "Password updated, but other sessions could not be signed out. Try again."
        : pendingRevoke === "google-disconnect"
          ? "Google disconnected, but other sessions could not be signed out. Try again."
          : null,
    );
    setSuccess(null);
    setBusy(false);
    setGoogleBusy(false);
    setResetBusy(false);
    setResetSent(false);
    setDisconnectConfirmOpen(false);
    setUiSoundsOn(areUiSoundsEnabled());
    void refreshIdentities();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- only reset when opening

  useEffect(() => {
    if (!open || (!error && !success)) return;
    feedbackRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open, error, success]);

  // Modal can open before useCurrentProfile finishes hydrating.
  useEffect(() => {
    if (!open || !user) return;
    if (accountUser?.id === user.id) return;
    setAccountUser(user);
    setIdentityFlags(flagsFromUser(user));
    void refreshIdentities();
  }, [open, user, accountUser?.id, refreshIdentities]);

  async function handleClose() {
    if (googleBusy || disconnectConfirmOpen || passwordResetLocked) return;
    const userId = accountUser?.id ?? user?.id;
    if (
      passwordUpdatedPendingRevoke ||
      googleDisconnectPendingRevoke ||
      readPendingOtherSessionRevoke(userId)
    ) {
      const revoked = await revokeOtherAuthSessions();
      if (revoked) {
        writePendingOtherSessionRevoke(userId, false);
        setPasswordUpdatedPendingRevoke(false);
        setGoogleDisconnectPendingRevoke(false);
      }
    }
    onClose();
  }

  useEffect(() => {
    return () => {
      void retryPendingOtherSessionRevoke(pendingRevokeUserIdRef.current);
    };
  }, []);

  const settingsDialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(
    open && !disconnectConfirmOpen && !googleBusy && !passwordResetLocked,
    () => {
      void handleClose();
    },
  );
  useFocusTrap(open && !disconnectConfirmOpen, settingsDialogRef);

  if (!open) return null;

  async function handleConnectGoogle() {
    setError(null);
    setSuccess(null);
    setGoogleBusy(true);
    const supabase = createClient();
    const { data: linkNonce, error: intentError } = await supabase.rpc(
      "begin_google_link_intent",
    );
    if (intentError || !linkNonce) {
      setError(intentError?.message ?? "Could not start Google linking.");
      setGoogleBusy(false);
      return;
    }
    const returnTo = `${window.location.pathname}${window.location.search || ""}`;
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(returnTo || "/")}&google_link_nonce=${encodeURIComponent(linkNonce)}`;
    const { error: linkError } = await supabase.auth.linkIdentity({
      provider: "google",
      options: {
        redirectTo,
        queryParams: {
          access_type: "offline",
          prompt: "consent",
        },
      },
    });
    if (linkError) {
      void supabase.rpc("clear_google_link_intent");
      clearOAuthIntentCookie();
      const lower = linkError.message.toLowerCase();
      if (lower.includes("manual linking")) {
        setError("Google linking isn’t available right now.");
      } else {
        setError(linkError.message);
      }
      setGoogleBusy(false);
    }
  }

  async function performDisconnectGoogle() {
    setError(null);
    setSuccess(null);
    setGoogleBusy(true);
    const supabase = createClient();

    try {
      // Live identities + password hash — never trust JWT-only flags.
      const { flags, error: loadError } = await loadLiveAuthFlags();
      if (loadError && !flags.hasGoogle) {
        setError(loadError);
        return;
      }
      setIdentityFlags(flags);

      if (!flags.hasGoogle || !flags.googleIdentity) {
        setSuccess("Google is already disconnected.");
        setDisconnectConfirmOpen(false);
        return;
      }

      // Google-only accounts never reach here (Disconnect is hidden). Unlink only.
      const { error: unlinkError } = await supabase.auth.unlinkIdentity(
        flags.googleIdentity,
      );
      if (unlinkError) {
        setError(unlinkError.message);
        await refreshIdentities();
        return;
      }

      const userId = accountUser?.id ?? user?.id;
      writePendingOtherSessionRevoke(userId, "google-disconnect");
      setGoogleDisconnectPendingRevoke(true);

      // Refresh the JWT/session so identities stay gone after reload.
      // Unlink already succeeded, so other-session revoke still has to run
      // even when refresh fails.
      const { data: refreshed, error: refreshError } =
        await supabase.auth.refreshSession();
      if (refreshError) {
        const {
          data: { user: nextUser },
        } = await supabase.auth.getUser();
        if (nextUser) setAccountUser(nextUser);
      } else {
        const nextUser = refreshed.session?.user ?? refreshed.user ?? null;
        if (nextUser) setAccountUser(nextUser);
      }

      const live = await loadLiveAuthFlags();
      setIdentityFlags(
        live.error
          ? {
              hasGoogle: false,
              hasEmail: true,
              hasPassword: true,
              googleIdentity: null,
            }
          : live.flags,
      );

      const revoked = await revokeOtherAuthSessions();
      if (!revoked) {
        setDisconnectConfirmOpen(false);
        setError(
          "Google disconnected, but other sessions could not be signed out. Try again.",
        );
        return;
      }
      writePendingOtherSessionRevoke(userId, false);
      setGoogleDisconnectPendingRevoke(false);

      if (live.flags.hasGoogle) {
        setDisconnectConfirmOpen(false);
        setError(
          "Google was disconnected on the server, but your session still shows it. Sign out and back in.",
        );
        return;
      }

      setDisconnectConfirmOpen(false);
      setSuccess("Google disconnected. You can connect it again anytime.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect Google.");
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleRequestPasswordReset() {
    setError(null);
    setSuccess(null);
    setResetBusy(true);
    try {
      const identifier =
        accountUser?.email?.trim() ||
        user?.email?.trim() ||
        (typeof accountUser?.user_metadata?.username === "string"
          ? accountUser.user_metadata.username.trim()
          : "");
      if (!identifier) {
        setError("No email on this account to request a reset for.");
        return;
      }

      const res = await fetch("/api/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Could not send your request. Try again.");
        return;
      }
      setResetSent(true);
      setSuccess(
        data.message ??
          "Your request was sent. The site owner will set a temporary password for you.",
      );
    } catch {
      setError("Network error. Try again.");
    } finally {
      setResetBusy(false);
    }
  }

  async function handlePasswordSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    const email = accountUser?.email ?? user?.email;
    if (!email) {
      setError("No email on this account.");
      return;
    }
    if (!passwordUpdatedPendingRevoke) {
      if (!currentPassword || !newPassword || !confirmPassword) {
        setError("All password fields are required.");
        return;
      }
      if (newPassword.length < PASSWORD_MIN) {
        setError(`New password must be at least ${PASSWORD_MIN} characters.`);
        return;
      }
      if (newPassword.length > PASSWORD_MAX) {
        setError(`New password must be ${PASSWORD_MAX} characters or fewer.`);
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("New password and confirmation do not match.");
        return;
      }
      if (newPassword === currentPassword) {
        setError("New password must be different from your current password.");
        return;
      }
    }

    setBusy(true);
    const supabase = createClient();
    try {
      if (!passwordUpdatedPendingRevoke) {
        const { error: verifyError } = await supabase.auth.signInWithPassword({
          email,
          password: currentPassword,
        });
        if (verifyError) {
          setError(
            verifyError.message.toLowerCase().includes("invalid login")
              ? "Current password is incorrect."
              : verifyError.message,
          );
          return;
        }

        const { error: updateError } = await supabase.auth.updateUser({
          password: newPassword,
          current_password: currentPassword,
        });
        if (updateError) {
          setError(updateError.message);
          return;
        }
        setPasswordUpdatedPendingRevoke(true);
        writePendingOtherSessionRevoke(accountUser?.id ?? user?.id, "password");
      }

      const revoked = await revokeOtherAuthSessions();
      if (!revoked) {
        setError(
          "Password updated, but other sessions could not be signed out. Try again.",
        );
        return;
      }

      setPasswordUpdatedPendingRevoke(false);
      writePendingOtherSessionRevoke(accountUser?.id ?? user?.id, false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Password updated");
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed.user) setAccountUser(refreshed.user);
      await refreshIdentities();
    } finally {
      setBusy(false);
    }
  }

  const actionBusy = busy || googleBusy || resetBusy || identitiesLoading;

  return (
    <div className="fixed inset-0 z-[96] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-black/75 disabled:cursor-wait"
        aria-label="Close account settings"
        disabled={googleBusy || disconnectConfirmOpen || passwordResetLocked}
        onClick={() => {
          void handleClose();
        }}
      />
      <div
        ref={settingsDialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
        className="messenger-shell relative z-10 flex max-h-[min(90dvh,40rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl shadow-black/60 ring-1 ring-accent/15 sm:flex-row"
      >
        <aside className="hidden w-44 shrink-0 flex-col border-r border-[var(--ms-border)] bg-[var(--ms-sidebar)] p-3 sm:flex">
          <p className="mb-3 px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
            User Settings
          </p>
          <nav className="space-y-0.5">
            <span className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-sm text-white shadow-[inset_2px_0_0_0_var(--accent)] bg-[var(--ms-active)]">
              My Account
            </span>
          </nav>
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="messenger-header flex items-center justify-between bg-[var(--ms-chat)] px-5 py-4">
            <h2
              id="account-settings-title"
              className="text-lg font-semibold tracking-tight text-white"
            >
              My Account
            </h2>
            <button
              type="button"
              onClick={() => {
                void handleClose();
              }}
              disabled={googleBusy || disconnectConfirmOpen || passwordResetLocked}
              className="rounded-lg p-1.5 text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-white disabled:cursor-wait disabled:opacity-50"
              aria-label="Close"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-8 overflow-y-auto px-5 py-5 sm:max-w-[45rem]">
            {(error || success) && (
              <div ref={feedbackRef} className="space-y-2" aria-live="polite">
                {error && (
                  <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
                    {error}
                  </p>
                )}
                {success && (
                  <p className="rounded-md border border-[#23a559]/40 bg-[var(--ms-connected)]/10 px-3 py-2 text-sm text-[var(--ms-connected)]">
                    {success}
                  </p>
                )}
              </div>
            )}

            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Sounds</h3>
                <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                  Soft UI feedback for messages, voice, and notifications.
                </p>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5">
                <span className="text-sm text-white">
                  Messenger sound effects
                </span>
                <input
                  type="checkbox"
                  checked={uiSoundsOn}
                  onChange={(event) => {
                    const next = event.target.checked;
                    setUiSoundsOn(next);
                    setUiSoundsEnabled(next);
                  }}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </section>

            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Google</h3>
                <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                  {!passwordFlagsReady
                    ? "Checking Google connection…"
                    : googleConnected
                      ? googleOnly
                        ? "You signed in with Google. Request a temporary password below if you also want email sign-in."
                        : "Google is connected. You can sign in with Google or email and password."
                      : "Connect Google to sign in with either method."}
                </p>
              </div>
              {googleConnected ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <p className="rounded-md border border-[#23a559]/40 bg-[var(--ms-connected)]/10 px-3 py-2 text-sm text-[var(--ms-connected)]">
                    Connected
                  </p>
                  {/* Google-only accounts have no other sign-in method — hide disconnect. */}
                  {passwordFlagsReady && !googleOnly ? (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => {
                        setError(null);
                        setSuccess(null);
                        setDisconnectConfirmOpen(true);
                      }}
                      className="inline-flex items-center justify-center rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--ms-sidebar)] disabled:opacity-60"
                    >
                      Disconnect Google
                    </button>
                  ) : null}
                </div>
              ) : googleDisconnectPendingRevoke ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => {
                    void (async () => {
                      setError(null);
                      setSuccess(null);
                      setGoogleBusy(true);
                      try {
                        const userId = accountUser?.id ?? user?.id;
                        const revoked = await revokeOtherAuthSessions();
                        if (!revoked) {
                          writePendingOtherSessionRevoke(
                            userId,
                            "google-disconnect",
                          );
                          setError(
                            "Google disconnected, but other sessions could not be signed out. Try again.",
                          );
                          return;
                        }
                        writePendingOtherSessionRevoke(userId, false);
                        setGoogleDisconnectPendingRevoke(false);
                        setSuccess(
                          "Google disconnected. You can connect it again anytime.",
                        );
                      } finally {
                        setGoogleBusy(false);
                      }
                    })();
                  }}
                  className="inline-flex w-full items-center justify-center rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--ms-sidebar)] disabled:opacity-60"
                >
                  {googleBusy ? "Signing out other sessions…" : "Sign out other sessions"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleConnectGoogle()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--ms-sidebar)] disabled:opacity-60"
                >
                  {googleBusy ? "Redirecting…" : "Connect Google"}
                </button>
              )}
            </section>

            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Forgot password?
                </h3>
                <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                  {!passwordFlagsReady
                    ? "Checking sign-in methods…"
                    : canChangePassword
                      ? "Ask the site owner for a temporary password if you can’t sign in the usual way."
                      : "Request a temporary password so you can also sign in with email — useful if you only use Google today."}
                </p>
              </div>
              {resetSent ? (
                <p className="rounded-md border border-[#23a559]/40 bg-[var(--ms-connected)]/10 px-3 py-3 text-sm text-[var(--ms-connected)]">
                  Request sent. The site owner will generate a temporary
                  password for you. Check back with them once it’s ready.
                </p>
              ) : (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRequestPasswordReset()}
                  className="inline-flex w-full items-center justify-center rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--ms-sidebar)] disabled:opacity-60 sm:w-auto"
                >
                  {resetBusy ? "Sending…" : "Request password reset"}
                </button>
              )}
            </section>

            {isOwner ? <PasswordResetOwnerPanel /> : null}

            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Change Password
                </h3>
                <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                  {!passwordFlagsReady
                    ? "Checking sign-in methods…"
                    : canChangePassword
                      ? "Update the password for your email sign-in."
                      : "You don’t have a password yet. Request a temporary one above, then you can change it here."}
                </p>
              </div>

              {!passwordFlagsReady ? (
                <div className="space-y-2">
                  <p className="rounded-md border border-white/10 bg-[var(--ms-border)] px-3 py-3 text-sm text-[#b5bac1]">
                    {identitiesLoading
                      ? "Checking whether this account has a password…"
                      : "Could not verify sign-in methods."}
                  </p>
                  {!identitiesLoading ? (
                    <button
                      type="button"
                      onClick={() => void refreshIdentities()}
                      className="rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm font-semibold text-white hover:bg-[var(--ms-sidebar)]"
                    >
                      Try again
                    </button>
                  ) : null}
                </div>
              ) : canChangePassword ? (
                <form
                  onSubmit={(event) => void handlePasswordSubmit(event)}
                  className="space-y-3"
                >
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Current password
                    </span>
                    <PasswordInput
                      autoComplete="current-password"
                      maxLength={PASSWORD_MAX}
                      value={currentPassword}
                      onChange={(event) =>
                        setCurrentPassword(event.target.value)
                      }
                      className="border-[#3f4147] bg-[var(--ms-border)] text-white focus:ring-accent"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted)]">
                      New password
                    </span>
                    <PasswordInput
                      autoComplete="new-password"
                      minLength={PASSWORD_MIN}
                      maxLength={PASSWORD_MAX}
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      className="border-[#3f4147] bg-[var(--ms-border)] text-white focus:ring-accent"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Confirm new password
                    </span>
                    <PasswordInput
                      autoComplete="new-password"
                      minLength={PASSWORD_MIN}
                      maxLength={PASSWORD_MAX}
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      className="border-[#3f4147] bg-[var(--ms-border)] text-white focus:ring-accent"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                  >
                    {busy
                      ? "Updating…"
                      : passwordUpdatedPendingRevoke
                        ? "Sign out other sessions"
                        : "Update Password"}
                  </button>
                </form>
              ) : (
                <p className="rounded-md border border-white/10 bg-[var(--ms-border)] px-3 py-3 text-sm text-[#b5bac1]">
                  This account signed in with Google and doesn’t have a
                  password yet.
                </p>
              )}
            </section>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={disconnectConfirmOpen && !googleOnly}
        title="Disconnect Google from this account?"
        description="You can reconnect Google anytime from Account Settings."
        confirmLabel="Disconnect"
        cancelLabel="Cancel"
        danger
        busy={googleBusy}
        onConfirm={() => void performDisconnectGoogle()}
        onCancel={() => {
          if (googleBusy) return;
          setDisconnectConfirmOpen(false);
        }}
      />
    </div>
  );
}
