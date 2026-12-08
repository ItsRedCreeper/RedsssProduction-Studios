"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  FUNDING_MAX_USD,
  FUNDING_MIN_USD,
  FUNDING_PRESETS_USD,
  parseFundingAmountUsd,
} from "@/lib/stripe";

const FIELD =
  "w-full rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-input,#383a40)] px-3 py-2.5 text-sm text-[var(--ms-text,#dbdee1)] outline-none transition placeholder:text-[var(--ms-text-faint,#6d6f78)] focus:border-accent/60 focus:ring-1 focus:ring-accent-ring";

const LABEL =
  "text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]";

type AmountMode = number | "custom";

function formatUsd(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function FundingContributeForm() {
  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/funding/checkout")
      .then((res) => res.json())
      .then((data: { available?: boolean }) => {
        if (!cancelled) setOnlineAvailable(!!data.available);
      })
      .catch(() => {
        if (!cancelled) setOnlineAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (selectedAmount == null) {
      setError(
        `Enter an amount between $${FUNDING_MIN_USD} and $${FUNDING_MAX_USD.toLocaleString()}.`,
      );
      return;
    }

    if (onlineAvailable === false) {
      setError("Online payment not currently working yet.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/funding/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountUsd: selectedAmount,
          note: note.trim(),
        }),
      });
      const data = (await res.json()) as {
        url?: string;
        error?: string;
        code?: string;
      };

      if (!res.ok || !data.url) {
        setError(
          data.code === "stripe_unavailable" || res.status === 503
            ? "Online payment not currently working yet."
            : (data.error ?? "Could not start Checkout."),
        );
        setBusy(false);
        return;
      }

      window.location.assign(data.url);
    } catch {
      setError("Network error. Try again in a moment.");
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
      noValidate
    >
      <fieldset>
        <legend className={LABEL}>Choose an amount</legend>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {FUNDING_PRESETS_USD.map((amount) => {
            const selected = mode === amount;
            return (
              <button
                key={amount}
                type="button"
                onClick={() => {
                  setMode(amount);
                  setError(null);
                }}
                className={`rounded-md border px-3 py-3 text-sm font-semibold transition-colors ${
                  selected
                    ? "border-accent/60 bg-accent/15 text-white"
                    : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text,#dbdee1)] hover:border-[#3f4147]"
                }`}
              >
                {formatUsd(amount)}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setMode("custom");
            setError(null);
          }}
          className={`mt-2 w-full rounded-md border px-3 py-3 text-sm font-semibold transition-colors ${
            mode === "custom"
              ? "border-accent/60 bg-accent/15 text-white"
              : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] text-[var(--ms-text,#dbdee1)] hover:border-[#3f4147]"
          }`}
        >
          Custom amount
        </button>
      </fieldset>

      {mode === "custom" ? (
        <div className="mt-4">
          <label htmlFor="funding-custom" className={`block ${LABEL}`}>
            Amount (USD)
          </label>
          <div className="relative mt-1.5">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--ms-text-faint,#6d6f78)]">
              $
            </span>
            <input
              id="funding-custom"
              type="number"
              inputMode="decimal"
              min={FUNDING_MIN_USD}
              max={FUNDING_MAX_USD}
              step="0.01"
              value={customValue}
              onChange={(e) => {
                setCustomValue(e.target.value);
                setError(null);
              }}
              placeholder="25.00"
              className={`${FIELD} pl-7`}
              autoFocus
            />
          </div>
        </div>
      ) : null}

      <div className="mt-4">
        <label htmlFor="funding-note" className={`block ${LABEL}`}>
          Note (optional)
        </label>
        <input
          id="funding-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={280}
          placeholder="What should we put this toward?"
          className={`${FIELD} mt-1.5`}
        />
      </div>

      {error ? (
        <p className="mt-4 text-sm text-[#ed4245]" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={
          busy ||
          selectedAmount == null ||
          onlineAvailable === false ||
          onlineAvailable === null
        }
        className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy
          ? "Opening Stripe Checkout…"
          : onlineAvailable === false
            ? "Online payment unavailable"
            : onlineAvailable === null
              ? "Checking payment…"
              : selectedAmount != null
                ? `Contribute ${formatUsd(selectedAmount)}`
                : "Contribute"}
      </button>

      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
        You’ll continue to Stripe’s secure Checkout. Cards, Apple Pay, Google
        Pay, Cash App, Link, and Amazon Pay when available.
      </p>
    </form>
  );
}
