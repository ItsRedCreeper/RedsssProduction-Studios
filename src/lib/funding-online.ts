import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFundingAmountUsd } from "@/lib/stripe";
import { PROFILE_TAG_FUNDER } from "@/lib/profile-tags";

export type RecordedOnlineContribution = {
  id: string;
  user_id: string;
  amount: number;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
};

/** Idempotent: adds `funder` to profiles.profile_tags if missing. */
export async function grantFunderTag(
  userId: string,
): Promise<{ granted: boolean; error: string | null }> {
  if (!userId) return { granted: false, error: "Missing user id." };
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("grant_funder_profile_tag", {
      p_user_id: userId,
    });
    if (error) return { granted: false, error: error.message };
    return { granted: data === true, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Grant failed.";
    return { granted: false, error: message };
  }
}

async function resolveAuthUserIdByEmail(
  email: string | null | undefined,
): Promise<string | null> {
  const trimmed = email?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("resolve_auth_user_id_by_email", {
      p_email: trimmed,
    });
    if (error || !data) return null;
    return typeof data === "string" ? data : null;
  } catch {
    return null;
  }
}

async function resolveFundingUserId(input: {
  metadataUserId?: string | null;
  clientReferenceId?: string | null;
  customerEmail?: string | null;
}): Promise<string | null> {
  const fromMeta = input.metadataUserId?.trim() || "";
  if (fromMeta) return fromMeta;

  const fromRef =
    typeof input.clientReferenceId === "string"
      ? input.clientReferenceId.trim()
      : "";
  if (fromRef) return fromRef;

  return resolveAuthUserIdByEmail(input.customerEmail);
}

async function insertOnlineContribution(input: {
  userId: string;
  amount: number;
  name?: string | null;
  checkoutSessionId?: string | null;
  paymentIntentId?: string | null;
  note?: string | null;
}): Promise<{ contribution: RecordedOnlineContribution | null; error: string | null }> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("record_online_funding_contribution", {
      p_user_id: input.userId,
      p_amount: input.amount,
      p_name: input.name ?? null,
      p_stripe_checkout_session_id: input.checkoutSessionId ?? null,
      p_stripe_payment_intent_id: input.paymentIntentId ?? null,
      p_note: input.note ?? null,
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

    // Belt-and-suspenders with the INSERT trigger (covers idempotent updates too).
    const grant = await grantFunderTag(input.userId);
    if (grant.error) {
      console.error("[funding] grant funder tag", grant.error, PROFILE_TAG_FUNDER);
    }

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
  if (session.metadata?.purpose !== "project_funding") {
    return { contribution: null, error: "Not a project funding Checkout Session." };
  }

  const sessionId = session.id;
  if (!sessionId) {
    return { contribution: null, error: "Missing Checkout Session id." };
  }

  const userId = await resolveFundingUserId({
    metadataUserId: session.metadata?.user_id,
    clientReferenceId:
      typeof session.client_reference_id === "string"
        ? session.client_reference_id
        : null,
    customerEmail: session.customer_details?.email,
  });
  if (!userId) {
    return {
      contribution: null,
      error: "Checkout Session could not be matched to a user account.",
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
      (
        session.customer_details?.name?.trim() ||
        session.metadata?.username?.trim() ||
        ""
      ).slice(0, 150) || null,
    checkoutSessionId: sessionId,
    paymentIntentId,
    note: session.metadata?.note?.trim() || null,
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

  const userId = await resolveFundingUserId({
    metadataUserId: intent.metadata?.user_id,
    customerEmail: intent.receipt_email,
  });
  if (!userId) {
    return {
      contribution: null,
      error: "PaymentIntent could not be matched to a user account.",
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
    note: intent.metadata?.note?.trim() || null,
  });
}

export function getStripeWebhookSecret(): string | null {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  return secret ? secret : null;
}
