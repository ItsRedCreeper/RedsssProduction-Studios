"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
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
  const router = useRouter();
  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    if (selectedAmount == null) {
      setError(
        `Enter an amount between $${FUNDING_MIN_USD} and $${FUNDING_MAX_USD.toLocaleString()}.`,
      );
      return;
    }

    const params = new URLSearchParams();
    params.set("amount", String(selectedAmount));
    const trimmedNote = note.trim();
    if (trimmedNote) params.set("note", trimmedNote);

    router.push(`/funding/checkout?${params.toString()}`);
  }

  return (
    <form
      onSubmit={handleSubmit}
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
        disabled={selectedAmount == null}
        className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        Contribute
        {selectedAmount != null ? ` ${formatUsd(selectedAmount)}` : ""}
      </button>

      <p className="mt-3 text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
        Continues to a secure payment step on this site. Cards, Apple Pay,
        Google Pay, Cash App, Link, and Amazon Pay when available.
      </p>
    </form>
  );
}
