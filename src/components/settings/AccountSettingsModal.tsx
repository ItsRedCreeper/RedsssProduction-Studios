"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { User, UserIdentity } from "@supabase/supabase-js";
import { X } from "lucide-react";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/field-limits";
import { createClient } from "@/lib/supabase/client";
import { PasswordResetOwnerPanel } from "@/components/settings/PasswordResetOwnerPanel";
import {
  areUiSoundsEnabled,
  setUiSoundsEnabled,
} from "@/lib/ui-sounds";
import { isSiteOwnerUserId } from "@/lib/site-owner";
import { loginPath } from "@/lib/login-url";

type AccountSettingsModalProps = {
  open: boolean;
  user: User | null;
  onClose: () => void;
};

function hasEmailPasswordIdentity(user: User | null) {
  if (!user) return false;
  const identities = user.identities ?? [];
  if (identities.length === 0) {
    return !!user.email;
  }
  return identities.some((identity) => identity.provider === "email");
}

function hasGoogleIdentity(user: User | null) {
  if (!user) return false;
  return (user.identities ?? []).some(
    (identity) => identity.provider === "google",
  );
}

function isGoogleOnlyAccount(user: User | null) {
  if (!user) return false;
  const identities = user.identities ?? [];
  if (identities.length === 0) return false;
  const hasGoogle = identities.some((identity) => identity.provider === "google");
  const hasEmail = identities.some((identity) => identity.provider === "email");
  return hasGoogle && !hasEmail;
}

export function AccountSettingsModal({
  open,
  user,
  onClose,
}: AccountSettingsModalProps) {
  const router = useRouter();
  const [accountUser, setAccountUser] = useState<User | null>(user);
  const canChangePassword = useMemo(
    () => hasEmailPasswordIdentity(accountUser),
    [accountUser],
  );
  const googleConnected = useMemo(
    () => hasGoogleIdentity(accountUser),
    [accountUser],
  );
  const googleOnly = useMemo(
    () => isGoogleOnlyAccount(accountUser),
    [accountUser],
  );
  const isOwner = useMemo(
    () => isSiteOwnerUserId(accountUser?.id),
    [accountUser?.id],
  );
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [uiSoundsOn, setUiSoundsOn] = useState(true);

  useEffect(() => {
    setAccountUser(user);
  }, [user]);

  useEffect(() => {
    if (!open) return;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError(null);
    setSuccess(null);
    setBusy(false);
    setGoogleBusy(false);
    setResetBusy(false);
    setResetSent(false);
    setUiSoundsOn(areUiSoundsEnabled());
    setAccountUser(user);
  }, [open, user]);

  useEscapeToClose(open, onClose);

  if (!open) return null;

  async function refreshAccountUser() {
    const supabase = createClient();
    const {
      data: { user: next },
    } = await supabase.auth.getUser();
    setAccountUser(next);
    return next;
  }

  async function handleConnectGoogle() {
    setError(null);
    setSuccess(null);
    setGoogleBusy(true);
    const supabase = createClient();
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent("/")}`;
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
      const lower = linkError.message.toLowerCase();
      if (lower.includes("manual linking")) {
        setError("Google linking isn’t available right now.");
      } else {
        setError(linkError.message);
      }
      setGoogleBusy(false);
    }
  }

  async function handleDisconnectGoogle() {
    setError(null);
    setSuccess(null);
    setGoogleBusy(true);
    const supabase = createClient();

    try {
      // Google-only accounts can't safely drop Google and stay signed in.
      if (googleOnly || !canChangePassword) {
        const { releaseAccountSession, clearAccountSessionKey } = await import(
          "@/lib/account-session"
        );
        await releaseAccountSession();
        clearAccountSessionKey();
        await supabase.auth.signOut();
        onClose();
        router.push(loginPath("/"));
        router.refresh();
        return;
      }

      const { data: identityData, error: identitiesError } =
        await supabase.auth.getUserIdentities();
      if (identitiesError) {
        setError(identitiesError.message);
        return;
      }

      const googleIdentity = (identityData?.identities ?? []).find(
        (identity: UserIdentity) => identity.provider === "google",
      );
      if (!googleIdentity) {
        setSuccess("Google is already disconnected.");
        await refreshAccountUser();
        return;
      }

      const { error: unlinkError } =
        await supabase.auth.unlinkIdentity(googleIdentity);
      if (unlinkError) {
        setError(unlinkError.message);
        return;
      }

      await refreshAccountUser();
      setSuccess("Google disconnected. You can connect it again anytime.");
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

    if (!accountUser?.email) {
      setError("No email on this account.");
      return;
    }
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

    setBusy(true);
    const supabase = createClient();
    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: accountUser.email,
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
      });
      if (updateError) {
        setError(updateError.message);
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Password updated");
      await refreshAccountUser();
    } finally {
      setBusy(false);
    }
  }

  const actionBusy = busy || googleBusy || resetBusy;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-black/75"
        aria-label="Close account settings"
        onClick={onClose}
      />
      <div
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
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-white"
              aria-label="Close"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-8 overflow-y-auto px-5 py-5 sm:max-w-[45rem]">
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
                  {googleConnected
                    ? googleOnly
                      ? "You signed in with Google. Disconnecting signs you out until you use Google again, or until you have a password."
                      : "Google is connected. You can sign in with Google or email and password."
                    : "Connect Google to sign in with either method."}
                </p>
              </div>
              {googleConnected ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <p className="rounded-md border border-[#23a559]/40 bg-[var(--ms-connected)]/10 px-3 py-2 text-sm text-[var(--ms-connected)]">
                    Connected
                  </p>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleDisconnectGoogle()}
                    className="inline-flex items-center justify-center rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--ms-sidebar)] disabled:opacity-60"
                  >
                    {googleBusy
                      ? googleOnly
                        ? "Signing out…"
                        : "Disconnecting…"
                      : "Disconnect Google"}
                  </button>
                </div>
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
                  {canChangePassword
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
                  {canChangePassword
                    ? "Update the password for your email sign-in."
                    : "You don’t have a password yet. Request a temporary one above, then you can change it here."}
                </p>
              </div>

              {canChangePassword ? (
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
                    {busy ? "Updating…" : "Update Password"}
                  </button>
                </form>
              ) : (
                <p className="rounded-md border border-white/10 bg-[var(--ms-border)] px-3 py-3 text-sm text-[#b5bac1]">
                  This account signed in with Google and doesn’t have a
                  password yet.
                </p>
              )}
            </section>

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
        </div>
      </div>
    </div>
  );
}
