import { NextResponse } from "next/server";
import type Stripe from "stripe";
import {
  getStripeWebhookSecret,
  recordPaidCheckoutSession,
} from "@/lib/funding-online";
import { getStripe } from "@/lib/stripe";

export const runtime = "nodejs";

/**
 * Stripe webhook: checkout.session.completed → record online contribution.
 * Configure in Stripe Dashboard → Developers → Webhooks:
 *   https://<your-domain>/api/funding/webhook
 * Events: checkout.session.completed
 * Signing secret → STRIPE_WEBHOOK_SECRET
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  const webhookSecret = getStripeWebhookSecret();
  if (!stripe || !webhookSecret) {
    console.error("[funding/webhook] Stripe or STRIPE_WEBHOOK_SECRET missing.");
    return NextResponse.json(
      { error: "Webhook not configured." },
      { status: 503 },
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature." }, { status: 400 });
  }

  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature.";
    console.error("[funding/webhook] signature", message);
    return NextResponse.json({ error: message }, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.purpose === "project_funding") {
      const { error } = await recordPaidCheckoutSession(session);
      if (error) {
        console.error("[funding/webhook] record", error);
        return NextResponse.json({ error }, { status: 500 });
      }
    }
  }

  return NextResponse.json({ received: true });
}
