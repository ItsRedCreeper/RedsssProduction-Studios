"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/field-limits";
import { createClient } from "@/lib/supabase/client";

export function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setReady(!!data.session);
      if (!data.session) {
        setError(
          "This reset link is invalid or has expired. Request a new one from the sign-in page.",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);

    if (password.length < PASSWORD_MIN) {
      setError(`Password must be at least ${PASSWORD_MIN} characters.`);
      return;
    }
    if (password.length > PASSWORD_MAX) {
      setError(`Password must be ${PASSWORD_MAX} characters or fewer.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });
    setLoading(false);

    if (updateError) {
      const lower = updateError.message.toLowerCase();
      if (lower.includes("same password")) {
        setError("Choose a password that is different from your current one.");
      } else if (lower.includes("expired") || lower.includes("session")) {
        setError(
          "This reset link is invalid or has expired. Request a new one from the sign-in page.",
        );
      } else {
        setError(updateError.message);
      }
      return;
    }

    setMessage("Password updated. You can sign in with your new password.");
    window.setTimeout(() => {
      window.location.assign("/login");
    }, 1200);
  }

  return (
    <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl shadow-black/40">
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Reset password
        </h1>
        <p className="mt-1 text-sm text-muted">
          Enter a new password for your account.
        </p>
      </div>

      {ready === false ? (
        <div className="space-y-4">
          {error ? (
            <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          ) : null}
          <Link
            href="/login?mode=forgot"
            className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
          >
            Request a new link
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-muted">
              New password
            </span>
            <PasswordInput
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-muted">
              Confirm password
            </span>
            <PasswordInput
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </label>

          {error ? (
            <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="rounded-md border border-border bg-surface-raised px-3 py-2 text-sm text-foreground">
              {message}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={loading || ready !== true}
            className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Saving…" : "Update password"}
          </button>
        </form>
      )}
    </div>
  );
}
