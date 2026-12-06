"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Banknote, CheckCircle2, XCircle } from "lucide-react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  addCashContribution,
  formatFundingMethod,
  isFundingOwnerUserId,
  loadRecentFundingContributions,
  type FundingContribution,
} from "@/lib/funding";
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
type PayPath = "online" | "cash";

function formatUsd(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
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

export function FundingPage() {
  const searchParams = useSearchParams();
  const { user, loading: profileLoading } = useCurrentProfile();
  const isOwner = isFundingOwnerUserId(user?.id);

  const success = searchParams.get("success") === "true";
  const canceled = searchParams.get("canceled") === "true";

  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [payPath, setPayPath] = useState<PayPath>("online");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);

  const [contributions, setContributions] = useState<FundingContribution[]>([]);
  const [listError, setListError] = useState<string | null>(null);

  const [cashName, setCashName] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashNote, setCashNote] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashOk, setCashOk] = useState<string | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  const lastFunder = contributions[0] ?? null;

  const refreshContributions = useCallback(async () => {
    const { contributions: next, error: loadError } =
      await loadRecentFundingContributions(8);
    if (loadError) {
      setListError(loadError);
      return;
    }
    setListError(null);
    setContributions(next);
  }, []);

  useEffect(() => {
    void refreshContributions();
  }, [refreshContributions]);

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

  async function startCheckout(event?: FormEvent) {
    event?.preventDefault();
    setError(null);

    if (onlineAvailable === false) {
      setError("Online payment not currently working yet.");
      return;
    }

    if (selectedAmount == null) {
      setError(
        `Enter an amount between $${FUNDING_MIN_USD} and $${FUNDING_MAX_USD.toLocaleString()}.`,
      );
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/funding/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountUsd: selectedAmount }),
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

  async function handleCashSubmit(event: FormEvent) {
    event.preventDefault();
    setCashError(null);
    setCashOk(null);
    setCashBusy(true);
    const { contribution, error: saveError } = await addCashContribution({
      name: cashName,
      amountUsd: cashAmount,
      note: cashNote,
    });
    setCashBusy(false);
    if (saveError || !contribution) {
      setCashError(saveError ?? "Could not save contribution.");
      return;
    }
    setCashName("");
    setCashAmount("");
    setCashNote("");
    setCashOk(`Recorded ${contribution.name} · ${formatUsd(contribution.amount)}`);
    await refreshContributions();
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
            <p>
              Checkout was canceled. You can choose an amount and try again
              anytime.
            </p>
          </div>
        ) : null}

        {/* Last funder + recent */}
        <section className="mt-8 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
          <h2 className={LABEL}>Last funder</h2>
          {listError ? (
            <p className="mt-3 text-sm text-[#ed4245]">{listError}</p>
          ) : lastFunder ? (
            <div className="mt-3">
              <p className="text-base font-semibold text-white">
                {lastFunder.name}
              </p>
              <p className="mt-1 text-sm text-[var(--ms-text-muted,#949ba4)]">
                {formatUsd(lastFunder.amount)} ·{" "}
                {formatFundingMethod(lastFunder.method)}
              </p>
              <p className="mt-1 text-xs text-[var(--ms-text-faint,#6d6f78)]">
                {formatWhen(lastFunder.created_at)}
              </p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-[var(--ms-text-muted,#949ba4)]">
              No contributions yet.
            </p>
          )}

          {contributions.length > 1 ? (
            <ul className="mt-5 space-y-2 border-t border-[var(--ms-border,#1e1f22)] pt-4">
              {contributions.slice(1).map((row) => (
                <li
                  key={row.id}
                  className="flex items-baseline justify-between gap-3 text-sm"
                >
                  <span className="min-w-0 truncate text-[var(--ms-text,#dbdee1)]">
                    {row.name}
                  </span>
                  <span className="shrink-0 text-[var(--ms-text-muted,#949ba4)]">
                    {formatUsd(row.amount)} · {formatFundingMethod(row.method)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {/* Contribution form */}
        <form
          onSubmit={(e) => void startCheckout(e)}
          className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
          noValidate
        >
          <fieldset>
            <legend className={LABEL}>How do you want to contribute?</legend>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {(
                [
                  { value: "online" as const, title: "Online", body: "Card via Checkout" },
                  { value: "cash" as const, title: "Pay with Cash", body: "In person / recorded by owner" },
                ] as const
              ).map((option) => {
                const selected = payPath === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      setPayPath(option.value);
                      setError(null);
                    }}
                    className={`rounded-md border px-3 py-3 text-left transition-colors ${
                      selected
                        ? "border-accent/60 bg-accent/10"
                        : "border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] hover:border-[#3f4147]"
                    }`}
                  >
                    <span className="block text-sm font-semibold text-white">
                      {option.title}
                    </span>
                    <span className="mt-1 block text-xs text-[var(--ms-text-muted,#949ba4)]">
                      {option.body}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {payPath === "cash" ? (
            <div className="mt-5 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-4 py-4">
              <div className="flex items-start gap-2.5">
                <Banknote
                  className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                  strokeWidth={2}
                />
                <div className="min-w-0 text-sm text-[var(--ms-text-muted,#949ba4)]">
                  <p className="font-medium text-white">Pay with cash</p>
                  <p className="mt-1 leading-relaxed">
                    Hand cash to the project owner in person. They will record
                    your name and amount here so it shows under Last funder.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              <fieldset className="mt-5">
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

              {onlineAvailable === false ? (
                <p className="mt-4 text-sm text-[var(--ms-text-muted,#949ba4)]">
                  Online payment not currently working yet.
                </p>
              ) : null}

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
                  onlineAvailable === false
                }
                className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy
                  ? "Redirecting…"
                  : onlineAvailable === false
                    ? "Online payment unavailable"
                    : selectedAmount != null
                      ? `Contribute ${formatUsd(selectedAmount)}`
                      : "Contribute"}
              </button>
            </>
          )}

          <p className="mt-4 text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
            This is voluntary funding for the project, not a purchase of goods
            or services.
          </p>
        </form>

        {/* Owner-only cash entry */}
        {!profileLoading && isOwner ? (
          <form
            onSubmit={(e) => void handleCashSubmit(e)}
            className="mt-4 rounded-lg border border-accent/30 bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
            noValidate
          >
            <h2 className="text-sm font-semibold text-white">
              Add cash contribution
            </h2>
            <p className="mt-1 text-xs text-[var(--ms-text-muted,#949ba4)]">
              Owner only — records a cash payment for the public last-funder
              list.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="cash-name" className={`block ${LABEL}`}>
                  Contributor name
                </label>
                <input
                  id="cash-name"
                  value={cashName}
                  onChange={(e) => setCashName(e.target.value)}
                  className={`${FIELD} mt-1.5`}
                  maxLength={120}
                  required
                />
              </div>
              <div>
                <label htmlFor="cash-amount" className={`block ${LABEL}`}>
                  Amount (USD)
                </label>
                <div className="relative mt-1.5">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--ms-text-faint,#6d6f78)]">
                    $
                  </span>
                  <input
                    id="cash-amount"
                    type="number"
                    inputMode="decimal"
                    min={FUNDING_MIN_USD}
                    max={FUNDING_MAX_USD}
                    step="0.01"
                    value={cashAmount}
                    onChange={(e) => setCashAmount(e.target.value)}
                    className={`${FIELD} pl-7`}
                    required
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cash-note" className={`block ${LABEL}`}>
                  Note (optional)
                </label>
                <input
                  id="cash-note"
                  value={cashNote}
                  onChange={(e) => setCashNote(e.target.value)}
                  className={`${FIELD} mt-1.5`}
                  maxLength={500}
                  placeholder="Where / when received"
                />
              </div>
            </div>

            {cashError ? (
              <p className="mt-3 text-sm text-[#ed4245]">{cashError}</p>
            ) : null}
            {cashOk ? (
              <p className="mt-3 text-sm text-emerald-300">{cashOk}</p>
            ) : null}

            <button
              type="submit"
              disabled={cashBusy}
              className="mt-4 inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {cashBusy ? "Saving…" : "Save cash contribution"}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
