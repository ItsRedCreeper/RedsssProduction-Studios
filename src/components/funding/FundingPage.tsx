"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Search, XCircle } from "lucide-react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { createClient } from "@/lib/supabase/client";
import {
  addCashContribution,
  clearFundingGoal,
  isFundingOwnerUserId,
  loadFundingGoal,
  loadFundingPickerUsers,
  loadFundingTotalRaised,
  loadRecentFundingContributions,
  saveFundingGoal,
  type FundingContribution,
  type FundingFunderProfile,
  type FundingGoal,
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

function formatUsd(amount: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function FundingPage() {
  const searchParams = useSearchParams();
  const { user, loading: profileLoading } = useCurrentProfile();
  const isOwner = isFundingOwnerUserId(user?.id);

  const success = searchParams.get("success") === "true";
  const canceled = searchParams.get("canceled") === "true";
  const checkoutSessionId = searchParams.get("session_id");

  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);

  const [contributions, setContributions] = useState<FundingContribution[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [totalRaised, setTotalRaised] = useState(0);
  const [goal, setGoal] = useState<FundingGoal | null>(null);

  const [pickerUsers, setPickerUsers] = useState<FundingFunderProfile[]>([]);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [cashAmount, setCashAmount] = useState("");
  const [cashNote, setCashNote] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [cashError, setCashError] = useState<string | null>(null);
  const [cashOk, setCashOk] = useState<string | null>(null);

  const [goalTarget, setGoalTarget] = useState("");
  const [goalDescription, setGoalDescription] = useState("");
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalOk, setGoalOk] = useState<string | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  const filteredPickerUsers = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return pickerUsers;
    return pickerUsers.filter((u) => u.username.toLowerCase().includes(q));
  }, [pickerUsers, pickerQuery]);

  const selectedUser = useMemo(
    () => pickerUsers.find((u) => u.id === selectedUserId) ?? null,
    [pickerUsers, selectedUserId],
  );

  const refreshFundingStats = useCallback(async () => {
    const [listResult, totalResult, goalResult] = await Promise.all([
      loadRecentFundingContributions(8),
      loadFundingTotalRaised(),
      loadFundingGoal(),
    ]);

    if (listResult.error) setListError(listResult.error);
    else {
      setListError(null);
      setContributions(listResult.contributions);
    }

    if (!totalResult.error) setTotalRaised(totalResult.total);
    if (!goalResult.error) {
      setGoal(goalResult.goal);
      if (goalResult.goal) {
        setGoalTarget(String(goalResult.goal.target_amount));
        setGoalDescription(goalResult.goal.description);
      }
    }
  }, []);

  useEffect(() => {
    void refreshFundingStats();
  }, [refreshFundingStats]);

  // After Stripe success redirect: confirm (idempotent backup) + refresh list.
  useEffect(() => {
    if (!success || !checkoutSessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        await fetch("/api/funding/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: checkoutSessionId }),
        });
      } catch {
        // Webhook is primary; ignore confirm network errors.
      }
      if (!cancelled) await refreshFundingStats();
    })();
    return () => {
      cancelled = true;
    };
  }, [success, checkoutSessionId, refreshFundingStats]);

  // Live last-funders when another contribution lands (webhook or cash).
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const supabase = createClient();
    const scheduleRefresh = () => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        void refreshFundingStats();
      }, 400);
    };

    const channel = supabase
      .channel("funding-contributions-live")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "funding_contributions",
        },
        scheduleRefresh,
      )
      .subscribe();

    return () => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      void supabase.removeChannel(channel);
    };
  }, [refreshFundingStats]);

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

  useEffect(() => {
    if (!isOwner) {
      setPickerUsers([]);
      return;
    }
    let cancelled = false;
    void loadFundingPickerUsers().then(({ users, error: loadError }) => {
      if (cancelled) return;
      if (loadError) {
        setPickerError(loadError);
        setPickerUsers([]);
        return;
      }
      setPickerError(null);
      setPickerUsers(users);
    });
    return () => {
      cancelled = true;
    };
  }, [isOwner]);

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
    if (!selectedUserId) {
      setCashError("Select a user.");
      return;
    }
    setCashBusy(true);
    const { contribution, error: saveError } = await addCashContribution({
      userId: selectedUserId,
      amountUsd: cashAmount,
      note: cashNote,
    });
    setCashBusy(false);
    if (saveError || !contribution) {
      setCashError(saveError ?? "Could not save contribution.");
      return;
    }
    setCashAmount("");
    setCashNote("");
    setSelectedUserId(null);
    setPickerQuery("");
    setCashOk(
      `Recorded ${contribution.username} · ${formatUsd(contribution.amount)}`,
    );
    await refreshFundingStats();
  }

  async function handleGoalSave(event: FormEvent) {
    event.preventDefault();
    setGoalError(null);
    setGoalOk(null);
    setGoalBusy(true);
    const { goal: next, error: saveError } = await saveFundingGoal({
      targetAmount: goalTarget,
      description: goalDescription,
    });
    setGoalBusy(false);
    if (saveError || !next) {
      setGoalError(saveError ?? "Could not save goal.");
      return;
    }
    setGoal(next);
    setGoalOk("Goal updated.");
  }

  async function handleGoalClear() {
    setGoalError(null);
    setGoalOk(null);
    setGoalBusy(true);
    const { error: clearError } = await clearFundingGoal();
    setGoalBusy(false);
    if (clearError) {
      setGoalError(clearError);
      return;
    }
    setGoal(null);
    setGoalTarget("");
    setGoalDescription("");
    setGoalOk("Goal cleared.");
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

        <section className="mt-8 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 text-center sm:p-6">
          <p className={LABEL}>Total raised</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            {goal
              ? `${formatUsd(totalRaised)} of ${formatUsd(goal.target_amount)}`
              : formatUsd(totalRaised)}
          </p>
          {goal ? (
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
              {goal.description}
            </p>
          ) : null}
        </section>

        <form
          onSubmit={(e) => void startCheckout(e)}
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

          <p className="mt-4 text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
            This is voluntary funding for the project, not a purchase of goods
            or services.
            {onlineAvailable
              ? " You’ll pay securely on Stripe with card, Apple Pay, Google Pay, Cash App, Link, or Amazon Pay."
              : null}
          </p>
        </form>

        <section className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-white">
            Prefer to pay with cash?
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
            Meet with Liam Wagner in person to make a cash contribution. Contact
            him directly to arrange a time.
          </p>
          <a
            href="https://mail.google.com/mail/?view=cm&fs=1&to=liam.wagner%40billingsstudents.org&su=Cash%20contribution%20%E2%80%94%20RedsssProduction%20Studios"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-4 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:border-accent/50 hover:text-white"
          >
            Email me
          </a>
        </section>

        {!profileLoading && isOwner ? (
          <form
            onSubmit={(e) => void handleGoalSave(e)}
            className="mt-4 rounded-lg border border-accent/30 bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6"
            noValidate
          >
            <h2 className="text-sm font-semibold text-white">
              Set funding goal
            </h2>
            <p className="mt-1 text-xs text-[var(--ms-text-muted,#949ba4)]">
              Owner only — one active goal at a time.
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="goal-target" className={`block ${LABEL}`}>
                  Target amount (USD)
                </label>
                <div className="relative mt-1.5">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[var(--ms-text-faint,#6d6f78)]">
                    $
                  </span>
                  <input
                    id="goal-target"
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={1_000_000}
                    step="0.01"
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    className={`${FIELD} pl-7`}
                    required
                  />
                </div>
              </div>
              <div>
                <label htmlFor="goal-description" className={`block ${LABEL}`}>
                  Description
                </label>
                <input
                  id="goal-description"
                  value={goalDescription}
                  onChange={(e) => setGoalDescription(e.target.value)}
                  className={`${FIELD} mt-1.5`}
                  maxLength={280}
                  placeholder="What this goal is for"
                  required
                />
              </div>
            </div>
            {goalError ? (
              <p className="mt-3 text-sm text-[#ed4245]">{goalError}</p>
            ) : null}
            {goalOk ? (
              <p className="mt-3 text-sm text-emerald-300">{goalOk}</p>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={goalBusy}
                className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {goalBusy ? "Saving…" : goal ? "Update goal" : "Set goal"}
              </button>
              {goal ? (
                <button
                  type="button"
                  disabled={goalBusy}
                  onClick={() => void handleGoalClear()}
                  className="inline-flex h-10 items-center justify-center rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-4 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:border-[#3f4147] disabled:opacity-60"
                >
                  Clear goal
                </button>
              ) : null}
            </div>
          </form>
        ) : null}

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
              Owner only — pick a user and record their cash payment.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="cash-user-search" className={`block ${LABEL}`}>
                  Select user
                </label>
                <div className="relative mt-1.5">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ms-text-faint,#6d6f78)]"
                    strokeWidth={2}
                  />
                  <input
                    id="cash-user-search"
                    type="search"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Search usernames…"
                    className={`${FIELD} pl-9`}
                  />
                </div>

                {selectedUser ? (
                  <p className="mt-2 text-xs text-[var(--ms-text-muted,#949ba4)]">
                    Selected:{" "}
                    <span className="font-semibold text-white">
                      {selectedUser.username}
                    </span>
                  </p>
                ) : null}

                {pickerError ? (
                  <p className="mt-2 text-sm text-[#ed4245]">{pickerError}</p>
                ) : (
                  <ul className="mt-2 max-h-56 overflow-y-auto rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)]">
                    {filteredPickerUsers.length === 0 ? (
                      <li className="px-3 py-3 text-sm text-[var(--ms-text-muted,#949ba4)]">
                        No users match.
                      </li>
                    ) : (
                      filteredPickerUsers.map((person) => {
                        const selected = person.id === selectedUserId;
                        return (
                          <li key={person.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedUserId(person.id)}
                              className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                                selected
                                  ? "bg-accent/15"
                                  : "hover:bg-white/5"
                              }`}
                            >
                              <UserAvatar
                                username={person.username}
                                avatarUrl={person.avatar_url}
                                size="sm"
                              />
                              <span
                                className={`min-w-0 truncate text-sm font-medium ${
                                  selected ? "text-white" : "text-[var(--ms-text,#dbdee1)]"
                                }`}
                              >
                                {person.username}
                              </span>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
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
                  Note (optional, owner only)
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
              disabled={cashBusy || !selectedUserId}
              className="mt-4 inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cashBusy ? "Saving…" : "Save cash contribution"}
            </button>
          </form>
        ) : null}

        <section className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
          <h2 className={LABEL}>Last funders</h2>
          {listError ? (
            <p className="mt-3 text-sm text-[#ed4245]">{listError}</p>
          ) : contributions.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--ms-text-muted,#949ba4)]">
              No contributions yet.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {contributions.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar
                      username={row.username}
                      avatarUrl={row.avatar_url}
                      size="sm"
                    />
                    <span className="min-w-0 truncate text-sm font-medium text-white">
                      {row.username}
                    </span>
                  </div>
                  <span className="shrink-0 text-sm font-medium text-[var(--ms-text-muted,#949ba4)]">
                    {formatUsd(row.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
