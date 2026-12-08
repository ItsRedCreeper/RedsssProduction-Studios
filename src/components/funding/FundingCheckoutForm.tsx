"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  Elements,
  ExpressCheckoutElement,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import {
  loadStripe,
  type Appearance,
  type PaymentRequest,
  type Stripe,
} from "@stripe/stripe-js";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { dollarsToCents } from "@/lib/stripe";

const FIELD_LABEL =
  "text-xs font-medium uppercase tracking-wide text-[var(--ms-text-muted,#949ba4)]";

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

const WALLET_BUTTON =
  "inline-flex h-11 w-full items-center justify-center rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-3 text-sm font-semibold text-white transition-colors hover:border-[#3f4147] hover:bg-[#2b2d31] disabled:cursor-not-allowed disabled:opacity-60";

type InnerFormProps = {
  amountUsd: number;
  note: string;
  clientSecret: string;
  onPaid: (paymentIntentId: string) => void;
};

function PaymentInnerForm({
  amountUsd,
  note,
  clientSecret,
  onPaid,
}: InnerFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expressVisible, setExpressVisible] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  const paymentRequestRef = useRef<PaymentRequest | null>(null);

  const buildReturnUrl = useCallback(() => {
    const returnUrl = new URL("/funding/checkout", window.location.origin);
    returnUrl.searchParams.set("amount", String(amountUsd));
    if (note.trim()) returnUrl.searchParams.set("note", note.trim());
    returnUrl.searchParams.set("paid", "1");
    return returnUrl.toString();
  }, [amountUsd, note]);

  const confirmWithElements = useCallback(async () => {
    if (!stripe || !elements) {
      return { ok: false as const, message: "Payment form is still loading." };
    }

    const { error: confirmError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: buildReturnUrl(),
      },
      redirect: "if_required",
    });

    if (confirmError) {
      return {
        ok: false as const,
        message: confirmError.message ?? "Payment failed. Try again.",
      };
    }

    if (paymentIntent?.status === "succeeded" && paymentIntent.id) {
      onPaid(paymentIntent.id);
      return { ok: true as const };
    }

    return {
      ok: false as const,
      message: "Payment did not complete. Try again.",
    };
  }, [stripe, elements, buildReturnUrl, onPaid]);

  // Payment Request powers our always-visible buttons when the device supports them.
  useEffect(() => {
    if (!stripe) return;

    const pr = stripe.paymentRequest({
      country: "US",
      currency: "usd",
      total: {
        label: "RedsssProduction Studios contribution",
        amount: dollarsToCents(amountUsd),
      },
      requestPayerName: true,
      requestPayerEmail: true,
    });
    paymentRequestRef.current = pr;

    void pr.canMakePayment().then((result) => {
      if (!result) return;
      if (result.applePay) setAppleAvailable(true);
      if (result.googlePay) setGoogleAvailable(true);
    });

    pr.on("paymentmethod", async (event) => {
      setSubmitting(true);
      setError(null);
      setWalletNotice(null);

      const { error: confirmError, paymentIntent } =
        await stripe.confirmCardPayment(
          clientSecret,
          { payment_method: event.paymentMethod.id },
          { handleActions: false },
        );

      if (confirmError) {
        event.complete("fail");
        setError(confirmError.message ?? "Payment failed. Try again.");
        setSubmitting(false);
        return;
      }

      event.complete("success");

      if (paymentIntent?.status === "requires_action") {
        const { error: actionError, paymentIntent: nextIntent } =
          await stripe.confirmCardPayment(clientSecret);
        if (actionError) {
          setError(actionError.message ?? "Payment failed. Try again.");
          setSubmitting(false);
          return;
        }
        if (nextIntent?.status === "succeeded" && nextIntent.id) {
          onPaid(nextIntent.id);
          setSubmitting(false);
          return;
        }
      }

      if (paymentIntent?.status === "succeeded" && paymentIntent.id) {
        onPaid(paymentIntent.id);
        setSubmitting(false);
        return;
      }

      setError("Payment did not complete. Try again.");
      setSubmitting(false);
    });

    return () => {
      paymentRequestRef.current = null;
    };
  }, [stripe, amountUsd, clientSecret, onPaid]);

  useEffect(() => {
    paymentRequestRef.current?.update({
      total: {
        label: "RedsssProduction Studios contribution",
        amount: dollarsToCents(amountUsd),
      },
    });
  }, [amountUsd]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setError(null);
    setWalletNotice(null);
    const result = await confirmWithElements();
    if (!result.ok) setError(result.message);
    setSubmitting(false);
  }

  async function handleExpressConfirm() {
    setSubmitting(true);
    setError(null);
    setWalletNotice(null);
    const result = await confirmWithElements();
    if (!result.ok) setError(result.message);
    setSubmitting(false);
  }

  function handleWalletButtonClick(wallet: "apple" | "google") {
    setError(null);
    const available = wallet === "apple" ? appleAvailable : googleAvailable;
    const label = wallet === "apple" ? "Apple Pay" : "Google Pay";

    if (!available || !paymentRequestRef.current) {
      setWalletNotice(
        `${label} is not supported on this browser or device.`,
      );
      return;
    }

    setWalletNotice(null);
    try {
      paymentRequestRef.current.show();
    } catch {
      setWalletNotice(
        `${label} is not supported on this browser or device.`,
      );
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
      <div className="space-y-3">
        <p className={FIELD_LABEL}>Wallets</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={WALLET_BUTTON}
            disabled={submitting}
            onClick={() => handleWalletButtonClick("apple")}
          >
            Apple Pay
          </button>
          <button
            type="button"
            className={WALLET_BUTTON}
            disabled={submitting}
            onClick={() => handleWalletButtonClick("google")}
          >
            Google Pay
          </button>
        </div>
        {walletNotice ? (
          <div
            className="rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] px-3 py-2.5 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]"
            role="status"
          >
            {walletNotice}
          </div>
        ) : null}
      </div>

      {/* Real Stripe Express buttons — only when the device supports them */}
      <div className={expressVisible ? "space-y-3" : "hidden"}>
        <p className={FIELD_LABEL}>Express checkout</p>
        <div className="min-h-[48px] overflow-visible">
          <ExpressCheckoutElement
            options={{
              buttonType: {
                applePay: "contribute",
                googlePay: "donate",
              },
              buttonTheme: {
                applePay: "black",
                googlePay: "black",
              },
              buttonHeight: 48,
              layout: {
                maxColumns: 2,
                maxRows: 1,
                overflow: "never",
              },
              paymentMethodOrder: ["applePay", "googlePay"],
              paymentMethods: {
                applePay: "always",
                googlePay: "always",
                link: "never",
                amazonPay: "never",
                paypal: "never",
                klarna: "never",
              },
            }}
            onReady={(event) => {
              const methods = event.availablePaymentMethods;
              if (methods?.applePay) setAppleAvailable(true);
              if (methods?.googlePay) setGoogleAvailable(true);
              setExpressVisible(!!(methods?.applePay || methods?.googlePay));
            }}
            onConfirm={() => {
              void handleExpressConfirm();
            }}
          />
        </div>
        <div className="flex items-center gap-3 pt-1">
          <div className="h-px flex-1 bg-[var(--ms-border,#1e1f22)]" />
          <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-[var(--ms-text-faint,#6d6f78)]">
            Or pay another way
          </span>
          <div className="h-px flex-1 bg-[var(--ms-border,#1e1f22)]" />
        </div>
      </div>

      <div>
        <p className={FIELD_LABEL}>Payment</p>
        <div className="mt-2 overflow-visible rounded-md border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-elevated,#232428)] p-3 sm:p-4">
          <PaymentElement
            options={{
              layout: "tabs",
              paymentMethodOrder: ["card", "link", "cashapp", "amazon_pay"],
              wallets: {
                // Shown via Express Checkout Element above when supported.
                applePay: "never",
                googlePay: "never",
              },
              fields: {
                billingDetails: {
                  name: "auto",
                  email: "auto",
                },
              },
            }}
          />
        </div>
        <p className="mt-3 text-xs leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
          Apple Pay and Google Pay are available on supported devices and
          browsers.
        </p>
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
        {submitting ? "Processing…" : `Pay ${formatUsd(amountUsd)}`}
      </button>

      <p className="text-center text-xs leading-relaxed text-[var(--ms-text-faint,#6d6f78)]">
        Voluntary funding — not a purchase of goods or services.
        {note ? " Your note is attached for our records." : null}
      </p>
    </form>
  );
}

export type FundingCheckoutFormProps = {
  amountUsd: number;
  note: string;
};

export function FundingCheckoutForm({
  amountUsd,
  note,
}: FundingCheckoutFormProps) {
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [intentLoading, setIntentLoading] = useState(true);
  const [paid, setPaid] = useState(false);
  const [stripePromise, setStripePromise] =
    useState<Promise<Stripe | null> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/funding/intent")
      .then((res) => res.json())
      .then((data: { available?: boolean; publishableKey?: string | null }) => {
        if (cancelled) return;
        setOnlineAvailable(!!data.available);
        if (data.publishableKey) {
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
  }, []);

  useEffect(() => {
    if (paid) return;
    if (onlineAvailable !== true) {
      if (onlineAvailable === false) setIntentLoading(false);
      return;
    }

    let cancelled = false;
    setIntentLoading(true);
    setIntentError(null);

    void fetch("/api/funding/intent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountUsd, note }),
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

    return () => {
      cancelled = true;
    };
  }, [amountUsd, note, onlineAvailable, paid]);

  const handlePaid = useCallback(async (paymentIntentId: string) => {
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
  }, []);

  if (paid) {
    return (
      <div
        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-5 py-6 sm:px-6"
        role="status"
      >
        <div className="flex items-start gap-3">
          <CheckCircle2
            className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300"
            strokeWidth={2}
          />
          <div>
            <p className="text-base font-semibold text-emerald-100">
              Thank you for your contribution of {formatUsd(amountUsd)}.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-emerald-200/80">
              It goes directly toward building RedsssProduction Studios.
            </p>
            <Link
              href="/funding"
              className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
            >
              Back to Funding
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={FIELD_LABEL}>Secure payment</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-white">
            {formatUsd(amountUsd)}
          </p>
          {note ? (
            <p className="mt-2 text-sm text-[var(--ms-text-muted,#949ba4)]">
              Note: {note}
            </p>
          ) : null}
        </div>
        <Link
          href="/funding"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          Change amount
        </Link>
      </div>

      {onlineAvailable === false ? (
        <p className="mt-5 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Online payment not currently working yet.
        </p>
      ) : null}

      {intentError ? (
        <p className="mt-5 text-sm text-[#ed4245]" role="alert">
          {intentError}
        </p>
      ) : null}

      {intentLoading && !clientSecret ? (
        <p className="mt-5 text-sm text-[var(--ms-text-muted,#949ba4)]">
          Preparing secure payment…
        </p>
      ) : null}

      {clientSecret && stripePromise ? (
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
            amountUsd={amountUsd}
            note={note}
            clientSecret={clientSecret}
            onPaid={(id) => void handlePaid(id)}
          />
        </Elements>
      ) : null}
    </div>
  );
}
