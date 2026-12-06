import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { recordPaidCheckoutSession } from "@/lib/funding-online";
import { getStripe } from "@/lib/stripe";

type Body = {
  sessionId?: unknown;
};

/**
 * Backup recorder after success redirect. Verifies the Checkout Session with
 * Stripe, ensures it belongs to the signed-in user, then inserts idempotently.
 * Primary recording should still come from the webhook.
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

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const sessionId =
    typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  if (!sessionId.startsWith("cs_")) {
    return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const sessionUserId =
      session.metadata?.user_id?.trim() ||
      (typeof session.client_reference_id === "string"
        ? session.client_reference_id.trim()
        : "");

    if (!sessionUserId || sessionUserId !== user.id) {
      return NextResponse.json({ error: "Session mismatch." }, { status: 403 });
    }

    const { contribution, error } = await recordPaidCheckoutSession(session);
    if (error || !contribution) {
      return NextResponse.json(
        { error: error ?? "Could not record contribution." },
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true, id: contribution.id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not confirm contribution.";
    console.error("[funding/confirm]", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
