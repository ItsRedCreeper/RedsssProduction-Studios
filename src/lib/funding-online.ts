import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFundingAmountUsd } from "@/lib/stripe";

export type RecordedOnlineContribution = {
  id: string;
  user_id: string;
  amount: number;
  stripe_checkout_session_id: string;
};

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

  const name =
    session.customer_details?.name?.trim() ||
    session.metadata?.username?.trim() ||
    null;

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("record_online_funding_contribution", {
      p_stripe_checkout_session_id: sessionId,
      p_user_id: userId,
      p_amount: amount,
      p_name: name,
    });

    if (error) return { contribution: null, error: error.message };
    if (!data) return { contribution: null, error: "No contribution returned." };

    const row = data as {
      id: string;
      user_id: string;
      amount: number | string;
      stripe_checkout_session_id: string | null;
    };

    return {
      contribution: {
        id: row.id,
        user_id: row.user_id,
        amount:
          typeof row.amount === "number" ? row.amount : Number(row.amount),
        stripe_checkout_session_id: row.stripe_checkout_session_id ?? sessionId,
      },
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Record failed.";
    return { contribution: null, error: message };
  }
}

export function getStripeWebhookSecret(): string | null {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  return secret ? secret : null;
}
