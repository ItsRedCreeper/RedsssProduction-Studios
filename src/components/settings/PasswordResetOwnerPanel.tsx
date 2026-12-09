"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type OpenRequest = {
  id: string;
  user_id: string;
  identifier: string;
  status: string;
  created_at: string;
  username: string | null;
};

function getBrowserSupabaseUrlAndKey() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    "";
  return { url, key };
}

function formatWhen(iso: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function PasswordResetOwnerPanel() {
  const [requests, setRequests] = useState<OpenRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{
    requestId: string;
    username: string | null;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/password-reset/requests", {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        requests?: OpenRequest[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Could not load requests.");
        setRequests([]);
        return;
      }
      setRequests(data.requests ?? []);
    } catch {
      setError("Network error. Try again.");
      setRequests([]);
    } finally {
      if (!opts?.quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      void refresh({ quiet: true });
    }, 12_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  async function handleGenerate(requestId: string) {
    setBusyId(requestId);
    setError(null);
    setCopied(false);
    try {
      type GeneratePayload = {
        temporaryPassword?: string;
        username?: string | null;
        error?: string;
        code?: string;
      };

      let data: GeneratePayload | null = null;
      let ok = false;

      // Prefer the Edge Function with the browser session (has service role in Supabase).
      const { url, key } = getBrowserSupabaseUrlAndKey();
      if (url && key) {
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          const edgeRes = await fetch(
            `${url}/functions/v1/generate-temp-password`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${session.access_token}`,
                apikey: key,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ requestId }),
            },
          );
          data = (await edgeRes.json()) as GeneratePayload;
          ok = edgeRes.ok;
        }
      }

      // Fallback to the Next.js API route.
      if (!data) {
        const res = await fetch("/api/password-reset/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId }),
        });
        data = (await res.json()) as GeneratePayload;
        ok = res.ok;
      }

      if (!ok || !data.temporaryPassword) {
        setError(
          data.code === "already_handled"
            ? "That request was already handled."
            : (data.error ?? "Could not generate a password."),
        );
        await refresh({ quiet: true });
        return;
      }
      setRevealed({
        requestId,
        username: data.username ?? null,
        password: data.temporaryPassword,
      });
      setRequests((prev) => prev.filter((row) => row.id !== requestId));
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function copyPassword() {
    if (!revealed) return;
    try {
      await navigator.clipboard.writeText(revealed.password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Password help</h3>
          <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
            People who forgot their password show up here. Generate a temporary
            password, then share it with them so they can sign in and change it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-white/10 bg-[var(--ms-border)] px-2.5 text-xs font-medium text-[#b5bac1] transition hover:bg-white/5 disabled:opacity-60"
          aria-label="Refresh password requests"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            strokeWidth={2}
          />
          Refresh
        </button>
      </div>

      {revealed ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm text-amber-100">
          <p className="font-medium text-amber-50">
            Temporary password for{" "}
            {revealed.username
              ? revealed.username
              : "this account"}
          </p>
          <p className="mt-1 text-xs text-amber-100/80">
            Copy it now — it won’t be shown again.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="rounded bg-black/30 px-2 py-1.5 font-mono text-sm text-white">
              {revealed.password}
            </code>
            <button
              type="button"
              onClick={() => void copyPassword()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-500/40 bg-black/20 px-2.5 text-xs font-semibold text-amber-50 transition hover:bg-black/35"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => {
                setRevealed(null);
                setCopied(false);
              }}
              className="text-xs font-medium text-amber-100/80 underline-offset-2 hover:underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-[var(--ms-text-muted)]">Loading requests…</p>
      ) : error ? null : requests.length === 0 ? (
        <p className="rounded-md border border-white/10 bg-[var(--ms-border)] px-3 py-3 text-sm text-[#b5bac1]">
          No pending password reset requests. When someone uses Forgot password
          on the login page, their request will appear here.
        </p>
      ) : (
        <ul className="space-y-2">
          {requests.map((row) => (
            <li
              key={row.id}
              className="flex flex-col gap-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {row.username ?? row.identifier}
                </p>
                <p className="mt-0.5 truncate text-xs text-[var(--ms-text-muted)]">
                  Asked as {row.identifier} · {formatWhen(row.created_at)}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === row.id}
                onClick={() => void handleGenerate(row.id)}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-md bg-accent px-3 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-60"
              >
                {busyId === row.id
                  ? "Generating…"
                  : "Generate temporary password"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
