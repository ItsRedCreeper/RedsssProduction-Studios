import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFundingAmountUsd } from "@/lib/stripe";

export type RecordedOnlineContribution = {
  id: string;
  user_id: string;
  amount: number;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
};

async function insertOnlineContribution(input: {
  userId: string;
  amount: number;
  name?: string | null;
  checkoutSessionId?: string | null;
  paymentIntentId?: string | null;
}): Promise<{ contribution: RecordedOnlineContribution | null; error: string | null }> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("record_online_funding_contribution", {
      p_user_id: input.userId,
      p_amount: input.amount,
      p_name: input.name ?? null,
      p_stripe_checkout_session_id: input.checkoutSessionId ?? null,
      p_stripe_payment_intent_id: input.paymentIntentId ?? null,
    });

    if (error) return { contribution: null, error: error.message };
    if (!data) return { contribution: null, error: "No contribution returned." };

    const row = data as {
      id: string;
      user_id: string;
      amount: number | string;
      stripe_checkout_session_id: string | null;
      stripe_payment_intent_id: string | null;
    };

    return {
      contribution: {
        id: row.id,
        user_id: row.user_id,
        amount:
          typeof row.amount === "number" ? row.amount : Number(row.amount),
        stripe_checkout_session_id: row.stripe_checkout_session_id,
        stripe_payment_intent_id: row.stripe_payment_intent_id,
      },
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Record failed.";
    return { contribution: null, error: message };
  }
}

/**
 * Persist a paid Checkout Session as an online funding contribution.
 * Idempotent on stripe_checkout_session_id.
 */
export async function recordPaidCheckoutSession(
  session: Stripe.Checkout.Session,
): Promise<{ contribution: RecordedOnlineContribution | null; error: string | null }> {
  if (session.mode !== "payment") {
    return { contribution: null, error: "Not a payment Checkout Session." };
  }
  if (session.payment_status !== "paid") {
    return { contribution: null, error: "Checkout Session is not paid." };
  }

  const sessionId = session.id;
  if (!sessionId) {
    return { contribution: null, error: "Missing Checkout Session id." };
  }

  const userId =
    session.metadata?.user_id?.trim() ||
    (typeof session.client_reference_id === "string"
      ? session.client_reference_id.trim()
      : "");
  if (!userId) {
    return {
      contribution: null,
      error: "Checkout Session is missing user_id metadata.",
    };
  }

  const fromMeta = parseFundingAmountUsd(session.metadata?.amount_usd);
  const fromTotal =
    typeof session.amount_total === "number"
      ? parseFundingAmountUsd(session.amount_total / 100)
      : null;
  const amount = fromMeta ?? fromTotal;
  if (amount == null) {
    return { contribution: null, error: "Could not determine contribution amount." };
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? null;

  return insertOnlineContribution({
    userId,
    amount,
    name:
      session.customer_details?.name?.trim() ||
      session.metadata?.username?.trim() ||
      null,
    checkoutSessionId: sessionId,
    paymentIntentId,
  });
}

/**
 * Persist a succeeded PaymentIntent as an online funding contribution.
 * Idempotent on stripe_payment_intent_id.
 */
export async function recordPaidPaymentIntent(
  intent: Stripe.PaymentIntent,
): Promise<{ contribution: RecordedOnlineContribution | null; error: string | null }> {
  if (intent.status !== "succeeded") {
    return { contribution: null, error: "PaymentIntent is not succeeded." };
  }
  if (intent.metadata?.purpose !== "project_funding") {
    return { contribution: null, error: "Not a project funding PaymentIntent." };
  }

  const intentId = intent.id;
  if (!intentId) {
    return { contribution: null, error: "Missing PaymentIntent id." };
  }

  const userId = intent.metadata?.user_id?.trim() || "";
  if (!userId) {
    return {
      contribution: null,
      error: "PaymentIntent is missing user_id metadata.",
    };
  }

  const fromMeta = parseFundingAmountUsd(intent.metadata?.amount_usd);
  const fromAmount = parseFundingAmountUsd(intent.amount / 100);
  const amount = fromMeta ?? fromAmount;
  if (amount == null) {
    return { contribution: null, error: "Could not determine contribution amount." };
  }

  return insertOnlineContribution({
    userId,
    amount,
    name: intent.metadata?.username?.trim() || null,
    paymentIntentId: intentId,
  });
}

export function getStripeWebhookSecret(): string | null {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  return secret ? secret : null;
}
