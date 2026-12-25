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
import { FundingContributeForm } from "@/components/funding/FundingContributeForm";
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
  parseFundingAmountUsd,
} from "@/lib/stripe";

const FIELD =
  "w-full rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-input,#383a40)] px-3 py-2.5 text-sm text-[var(--ms-text,#dbdee1)] outline-none transition placeholder:text-[var(--ms-text-faint,#6d6f78)] focus:border-accent/60 focus:ring-1 focus:ring-accent-ring";

const LABEL =
  "text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]";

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

  const successParam = searchParams.get("success") === "true";
  const canceled = searchParams.get("canceled") === "true";
  const checkoutSessionId = searchParams.get("session_id");
  const [checkoutConfirmed, setCheckoutConfirmed] = useState(false);
  const [checkoutConfirming, setCheckoutConfirming] = useState(false);
  const [checkoutConfirmError, setCheckoutConfirmError] = useState<string | null>(
    null,
  );
  // Require a real Checkout session id + confirm — `?success=true` alone is forgeable.
  const success = successParam && !!checkoutSessionId && checkoutConfirmed;

  const [contributions, setContributions] = useState<FundingContribution[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [totalRaised, setTotalRaised] = useState(0);
  const [totalError, setTotalError] = useState<string | null>(null);
  const totalLoadedRef = useRef(false);
  const listLoadedRef = useRef(false);
  const goalLoadedRef = useRef(false);
  const [goal, setGoal] = useState<FundingGoal | null>(null);
  const [goalLoadError, setGoalLoadError] = useState<string | null>(null);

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
  // Realtime refresh must not clobber the owner form mid-edit.
  const goalFormDirtyRef = useRef(false);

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

    if (listResult.error) {
      if (!listLoadedRef.current) setListError(listResult.error);
    } else {
      listLoadedRef.current = true;
      setListError(null);
      setContributions(listResult.contributions);
    }

    if (totalResult.error) {
      if (!totalLoadedRef.current) {
        setTotalError(totalResult.error);
      }
    } else {
      totalLoadedRef.current = true;
      setTotalError(null);
      setTotalRaised(totalResult.total);
    }
    if (goalResult.error) {
      if (!goalLoadedRef.current) setGoalLoadError(goalResult.error);
    } else {
      goalLoadedRef.current = true;
      setGoalLoadError(null);
      setGoal(goalResult.goal);
      if (goalResult.goal && !goalFormDirtyRef.current) {
        setGoalTarget(String(goalResult.goal.target_amount));
        setGoalDescription(goalResult.goal.description);
      }
    }
  }, []);

  useEffect(() => {
    void refreshFundingStats();
  }, [refreshFundingStats]);

  const confirmCheckout = useCallback(async () => {
    if (!checkoutSessionId) return;
    setCheckoutConfirming(true);
    setCheckoutConfirmError(null);
    let ok = false;
    try {
      const res = await fetch("/api/funding/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: checkoutSessionId }),
      });
      ok = res.ok;
      if (!ok) {
        setCheckoutConfirmError(
          "Payment may have succeeded, but we could not record it yet. Retry.",
        );
      }
    } catch {
      setCheckoutConfirmError(
        "Could not reach the server to confirm payment. Retry in a moment.",
      );
    }
    setCheckoutConfirmed(ok);
    setCheckoutConfirming(false);
    await refreshFundingStats();
  }, [checkoutSessionId, refreshFundingStats]);

  // After Stripe Checkout success redirect: confirm (idempotent backup) + refresh.
  useEffect(() => {
    if (!successParam || !checkoutSessionId) {
      setCheckoutConfirmed(false);
      setCheckoutConfirmError(null);
      setCheckoutConfirming(false);
      return;
    }
    void confirmCheckout();
  }, [successParam, checkoutSessionId, confirmCheckout]);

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

    // Visitors cannot SELECT the private table; poll the redacted RPC so the wall stays current.
    const poll = window.setInterval(() => {
      void refreshFundingStats();
    }, 8_000);

    return () => {
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      window.clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [refreshFundingStats]);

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
    setGoalTarget(String(next.target_amount));
    setGoalDescription(next.description);
    goalFormDirtyRef.current = false;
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
    goalFormDirtyRef.current = false;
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
            Every contribution helps keep hosting online and new features coming
            for Messenger and Games.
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

        {!success && successParam && checkoutSessionId && checkoutConfirming ? (
          <div
            className="mt-6 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] px-4 py-3 text-sm text-[var(--ms-text-muted,#949ba4)]"
            role="status"
          >
            Confirming your contribution…
          </div>
        ) : null}

        {!success && checkoutConfirmError ? (
          <div
            className="mt-6 flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
            role="alert"
          >
            <p>{checkoutConfirmError}</p>
            <button
              type="button"
              disabled={checkoutConfirming || !checkoutSessionId}
              onClick={() => void confirmCheckout()}
              className="self-start rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {checkoutConfirming ? "Retrying…" : "Retry confirmation"}
            </button>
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
            {totalError
              ? "Could not load total"
              : goal
                ? `${formatUsd(totalRaised)} of ${formatUsd(goal.target_amount)}`
                : formatUsd(totalRaised)}
          </p>
          {totalError ? (
            <p className="mt-2 text-sm text-[#ed4245]">{totalError}</p>
          ) : null}
          {goal ? (
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
              {goal.description}
            </p>
          ) : goalLoadError ? (
            <p className="mt-2 text-sm text-[#ed4245]">{goalLoadError}</p>
          ) : null}
        </section>

        <FundingContributeForm />

        <section className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-white">
            Prefer to pay with cash?
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
            You can also contribute in person. Email Liam Wagner to set up a
            time.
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
              Set one funding goal at a time. Only you can edit this.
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
                    onChange={(e) => {
                      goalFormDirtyRef.current = true;
                      setGoalTarget(e.target.value);
                    }}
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
                  onChange={(e) => {
                    goalFormDirtyRef.current = true;
                    setGoalDescription(e.target.value);
                  }}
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
              Record a cash contribution for a member after you’ve received it.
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
          {listError && contributions.length === 0 ? (
            <p className="mt-3 text-sm text-[#ed4245]">{listError}</p>
          ) : contributions.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--ms-text-muted,#949ba4)]">
              Be the first to contribute.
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
