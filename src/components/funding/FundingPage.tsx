"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle } from "lucide-react";
import {
  FUNDING_MAX_USD,
  FUNDING_MIN_USD,
  FUNDING_PRESETS_USD,
  parseFundingAmountUsd,
} from "@/lib/stripe";

const FIELD =
  "w-full rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-input,#383a40)] px-3 py-2.5 text-sm text-[var(--ms-text,#dbdee1)] outline-none transition placeholder:text-[var(--ms-text-faint,#6d6f78)] focus:border-accent/60 focus:ring-1 focus:ring-accent-ring";

type AmountMode = number | "custom";

function formatUsd(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function FundingPage() {
  const searchParams = useSearchParams();
  const success = searchParams.get("success") === "true";
  const canceled = searchParams.get("canceled") === "true";

  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  async function startCheckout(event?: FormEvent) {
    event?.preventDefault();
    setError(null);

    if (selectedAmount == null) {
      setError(`Enter an amount between $${FUNDING_MIN_USD} and $${FUNDING_MAX_USD.toLocaleString()}.`);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/funding/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountUsd: selectedAmount }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setError(data.error ?? "Could not start Checkout.");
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
    <div className="relative flex w-full min-w-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(220,38,38,0.12),transparent_60%)]"
      />

      <div className="relative mx-auto flex w-full max-w-xl min-w-0 flex-col px-5 py-10 sm:px-8 sm:py-14">
        <header className="text-center">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-accent">
            Funding
          </p>
          <h1 className="mt-3 text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Support RedsssProduction Studios
          </h1>
          <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
            Contributions help cover hosting, development tools, and continued
            work on our Discord-style messenger and browser games.
          </p>
        </header>

        {success ? (
          <div
            className="mt-6 flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
            role="status"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <p>
              Thank you — your contribution was received. It goes directly toward
              building RedsssProduction Studios.
            </p>
          </div>
        ) : null}

        {canceled ? (
          <div
            className="mt-6 flex items-start gap-3 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] px-4 py-3 text-sm text-[var(--ms-text-muted,#949ba4)]"
            role="status"
          >
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <p>Checkout was canceled. You can choose an amount and try again anytime.</p>
          </div>
        ) : null}

        <form
          onSubmit={(e) => void startCheckout(e)}
          className="mt-8 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
          noValidate
        >
          <fieldset>
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]">
              Choose an amount
            </legend>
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
              <label
                htmlFor="funding-custom"
                className="text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]"
              >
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

          {error ? (
            <p className="mt-4 text-sm text-[#ed4245]" role="alert">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy || selectedAmount == null}
            className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy
              ? "Redirecting to Stripe…"
              : selectedAmount != null
                ? `Contribute ${formatUsd(selectedAmount)}`
                : "Contribute"}
          </button>

          <p className="mt-4 text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
            This is voluntary funding for the project, not a purchase of goods
            or services. Payments are processed securely by Stripe.
          </p>
        </form>
      </div>
    </div>
  );
}
