"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { loadStripe, type Appearance, type Stripe } from "@stripe/stripe-js";
import { CheckCircle2 } from "lucide-react";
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

const appearance: Appearance = {
  theme: "night",
  variables: {
    colorPrimary: "#dc2626",
    colorBackground: "#2b2d31",
    colorText: "#dbdee1",
    colorTextSecondary: "#949ba4",
    colorDanger: "#ed4245",
    fontFamily:
      'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
    borderRadius: "6px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": {
      backgroundColor: "#383a40",
      border: "1px solid #1e1f22",
      boxShadow: "none",
      color: "#dbdee1",
    },
    ".Input:focus": {
      border: "1px solid rgba(220, 38, 38, 0.6)",
      boxShadow: "0 0 0 1px rgba(220, 38, 38, 0.35)",
    },
    ".Label": {
      color: "#949ba4",
      fontWeight: "500",
    },
    ".Tab": {
      backgroundColor: "#232428",
      border: "1px solid #1e1f22",
      color: "#dbdee1",
    },
    ".Tab--selected": {
      backgroundColor: "rgba(220, 38, 38, 0.15)",
      borderColor: "rgba(220, 38, 38, 0.6)",
      color: "#ffffff",
    },
    ".Tab:hover": {
      backgroundColor: "#2b2d31",
    },
    ".Block": {
      backgroundColor: "#232428",
      border: "1px solid #1e1f22",
      boxShadow: "none",
    },
  },
};

type InnerFormProps = {
  amountUsd: number;
  note: string;
  onPaid: (paymentIntentId: string) => void;
};

function PaymentInnerForm({ amountUsd, note, onPaid }: InnerFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setError(null);

    const returnUrl = new URL("/funding", window.location.origin);
    returnUrl.searchParams.set("paid", "1");

    const { error: confirmError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: returnUrl.toString(),
      },
      redirect: "if_required",
    });

    if (confirmError) {
      setError(confirmError.message ?? "Payment failed. Try again.");
      setSubmitting(false);
      return;
    }

    if (paymentIntent?.status === "succeeded" && paymentIntent.id) {
      onPaid(paymentIntent.id);
      setSubmitting(false);
      return;
    }

    setError("Payment did not complete. Try again.");
    setSubmitting(false);
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
      <div>
        <p className={LABEL}>Payment</p>
        <div className="mt-2 rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] p-3 sm:p-4">
          <PaymentElement
            options={{
              layout: "tabs",
              paymentMethodOrder: ["card", "link", "cashapp", "amazon_pay"],
              fields: {
                billingDetails: {
                  name: "auto",
                  email: "auto",
                },
              },
            }}
          />
        </div>
      </div>

      {error ? (
        <p className="text-sm text-[#ed4245]" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={!stripe || !elements || submitting}
        className="inline-flex h-11 w-full items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? "Processing…" : `Contribute ${formatUsd(amountUsd)}`}
      </button>

      <p className="text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
        Voluntary funding — not a purchase of goods or services.
        {note ? " Your note is attached for our records." : null}
      </p>
    </form>
  );
}

type FundingPaymentFormProps = {
  onContributionRecorded: () => void | Promise<void>;
};

export function FundingPaymentForm({
  onContributionRecorded,
}: FundingPaymentFormProps) {
  const [mode, setMode] = useState<AmountMode>(10);
  const [customValue, setCustomValue] = useState("");
  const [note, setNote] = useState("");
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);
  const [publishableKey, setPublishableKey] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [paid, setPaid] = useState(false);
  const [stripePromise, setStripePromise] =
    useState<Promise<Stripe | null> | null>(null);

  const selectedAmount = useMemo(() => {
    if (mode === "custom") return parseFundingAmountUsd(customValue);
    return mode;
  }, [mode, customValue]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/funding/intent")
      .then((res) => res.json())
      .then((data: { available?: boolean; publishableKey?: string | null }) => {
        if (cancelled) return;
        setOnlineAvailable(!!data.available);
        if (data.publishableKey) {
          setPublishableKey(data.publishableKey);
          setStripePromise(loadStripe(data.publishableKey));
        }
      })
      .catch(() => {
        if (!cancelled) setOnlineAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // After 3DS / wallet redirect return.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const redirectStatus = params.get("redirect_status");
    const paymentIntentId = params.get("payment_intent");
    if (params.get("paid") !== "1" || !paymentIntentId) return;

    let cancelled = false;
    void (async () => {
      try {
        await fetch("/api/funding/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentIntentId }),
        });
      } catch {
        /* webhook is primary */
      }
      if (cancelled) return;
      if (redirectStatus === "succeeded" || !redirectStatus) {
        setPaid(true);
        await onContributionRecorded();
      }
      const url = new URL(window.location.href);
      url.searchParams.delete("paid");
      url.searchParams.delete("payment_intent");
      url.searchParams.delete("payment_intent_client_secret");
      url.searchParams.delete("redirect_status");
      window.history.replaceState({}, "", url.pathname + url.search);
    })();

    return () => {
      cancelled = true;
    };
  }, [onContributionRecorded]);

  useEffect(() => {
    if (paid) return;
    if (onlineAvailable !== true || selectedAmount == null) {
      setClientSecret(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setIntentLoading(true);
      setIntentError(null);
      void fetch("/api/funding/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountUsd: selectedAmount, note }),
      })
        .then(async (res) => {
          const data = (await res.json()) as {
            clientSecret?: string;
            error?: string;
            code?: string;
          };
          if (cancelled) return;
          if (!res.ok || !data.clientSecret) {
            setClientSecret(null);
            setIntentError(
              data.code === "stripe_unavailable" || res.status === 503
                ? "Online payment not currently working yet."
                : (data.error ?? "Could not prepare payment."),
            );
            return;
          }
          setClientSecret(data.clientSecret);
        })
        .catch(() => {
          if (!cancelled) {
            setClientSecret(null);
            setIntentError("Network error. Try again in a moment.");
          }
        })
        .finally(() => {
          if (!cancelled) setIntentLoading(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedAmount, note, onlineAvailable, paid]);

  const handlePaid = useCallback(
    async (paymentIntentId: string) => {
      try {
        await fetch("/api/funding/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentIntentId }),
        });
      } catch {
        /* webhook is primary */
      }
      setPaid(true);
      await onContributionRecorded();
    },
    [onContributionRecorded],
  );

  if (paid) {
    return (
      <div
        className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-5 text-sm text-emerald-200"
        role="status"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
          <div>
            <p className="font-medium text-emerald-100">
              Thank you for your contribution
              {selectedAmount != null ? ` of ${formatUsd(selectedAmount)}` : ""}.
            </p>
            <p className="mt-1 text-emerald-200/80">
              It goes directly toward building RedsssProduction Studios.
            </p>
            <button
              type="button"
              onClick={() => {
                setPaid(false);
                setClientSecret(null);
              }}
              className="mt-4 text-sm font-medium text-white underline-offset-2 hover:underline"
            >
              Make another contribution
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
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
                  setIntentError(null);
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
            setIntentError(null);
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
                setIntentError(null);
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

      {onlineAvailable === false ? (
        <p className="mt-4 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Online payment not currently working yet.
        </p>
      ) : null}

      {selectedAmount == null && mode === "custom" ? (
        <p className="mt-4 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Enter an amount between ${FUNDING_MIN_USD} and $
          {FUNDING_MAX_USD.toLocaleString()}.
        </p>
      ) : null}

      {intentError ? (
        <p className="mt-4 text-sm text-[#ed4245]" role="alert">
          {intentError}
        </p>
      ) : null}

      {intentLoading && !clientSecret ? (
        <p className="mt-5 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Preparing secure payment…
        </p>
      ) : null}

      {clientSecret && stripePromise && selectedAmount != null ? (
        <Elements
          key={clientSecret}
          stripe={stripePromise}
          options={{
            clientSecret,
            appearance,
            loader: "auto",
          }}
        >
          <PaymentInnerForm
            amountUsd={selectedAmount}
            note={note}
            onPaid={(id) => void handlePaid(id)}
          />
        </Elements>
      ) : null}

      {!clientSecret &&
      !intentLoading &&
      onlineAvailable === true &&
      selectedAmount != null &&
      !intentError ? (
        <p className="mt-5 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Preparing secure payment…
        </p>
      ) : null}

      {!publishableKey && onlineAvailable === null ? (
        <p className="mt-5 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Checking payment…
        </p>
      ) : null}
    </div>
  );
}
