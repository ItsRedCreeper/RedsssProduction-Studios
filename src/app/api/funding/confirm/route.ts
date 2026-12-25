import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createClient } from "@/lib/supabase/server";
import {
  recordPaidCheckoutSession,
  recordPaidPaymentIntent,
} from "@/lib/funding-online";
import { getStripe } from "@/lib/stripe";

type Body = {
  paymentIntentId?: unknown;
  sessionId?: unknown;
};

/**
 * Backup recorder after client success / 3DS return.
 * Verifies the PaymentIntent (or legacy Checkout Session) with Stripe, ensures
 * it belongs to the signed-in user, then inserts idempotently.
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      { error: "Online payment not currently working yet." },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const paymentIntentId =
    typeof body.paymentIntentId === "string" ? body.paymentIntentId.trim() : "";
  const sessionId =
    typeof body.sessionId === "string" ? body.sessionId.trim() : "";

  try {
    if (paymentIntentId.startsWith("pi_")) {
      const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
      const sessionUserId = intent.metadata?.user_id?.trim() || "";
      if (!sessionUserId || sessionUserId !== user.id) {
        return NextResponse.json({ error: "Payment mismatch." }, { status: 403 });
      }
      const { contribution, error } = await recordPaidPaymentIntent(intent);
      if (error || !contribution) {
        return NextResponse.json(
          { error: error ?? "Could not record contribution." },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, id: contribution.id });
    }

    if (sessionId.startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const sessionUserId =
        session.metadata?.user_id?.trim() ||
        (typeof session.client_reference_id === "string"
          ? session.client_reference_id.trim()
          : "");
      if (!sessionUserId || sessionUserId !== user.id) {
        return NextResponse.json({ error: "Session mismatch." }, { status: 403 });
      }
      if (session.metadata?.purpose !== "project_funding") {
        return NextResponse.json({ error: "Invalid checkout session purpose." }, { status: 400 });
      }
      const { contribution, error } = await recordPaidCheckoutSession(session);
      if (error || !contribution) {
        return NextResponse.json(
          { error: error ?? "Could not record contribution." },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, id: contribution.id });
    }

    return NextResponse.json({ error: "Invalid payment id." }, { status: 400 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not confirm contribution.";
    console.error("[funding/confirm]", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
