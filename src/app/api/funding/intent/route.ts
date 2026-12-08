import { NextResponse } from "next/server";
import {
  dollarsToCents,
  FUNDING_PAYMENT_METHOD_CONFIGURATION,
  getStripe,
  getStripePublishableKey,
  parseFundingAmountUsd,
} from "@/lib/stripe";
import { FUNDING_EXCLUDED_PAYMENT_METHOD_TYPES } from "@/lib/stripe-funding-methods";
import { createClient } from "@/lib/supabase/server";

type Body = {
  amountUsd?: unknown;
  note?: unknown;
};

const ONLINE_UNAVAILABLE = "Online payment not currently working yet.";

/** Whether embedded Stripe payments are ready. */
export async function GET() {
  return NextResponse.json({
    available: !!(getStripe() && getStripePublishableKey()),
    publishableKey: getStripePublishableKey(),
  });
}

/**
 * Creates a PaymentIntent for the embedded Funding Payment Element.
 * Body: { amountUsd: number, note?: string }
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  const publishableKey = getStripePublishableKey();
  if (!stripe || !publishableKey) {
    return NextResponse.json(
      { error: ONLINE_UNAVAILABLE, code: "stripe_unavailable" },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "Sign in required to contribute online." },
      { status: 401 },
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", user.id)
    .maybeSingle();

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const amountUsd = parseFundingAmountUsd(body.amountUsd);
  if (amountUsd == null) {
    return NextResponse.json(
      { error: "Enter an amount between $1 and $10,000." },
      { status: 400 },
    );
  }

  const note =
    typeof body.note === "string" ? body.note.trim().slice(0, 280) : "";

  try {
    const intent = await stripe.paymentIntents.create({
      amount: dollarsToCents(amountUsd),
      currency: "usd",
      payment_method_configuration: FUNDING_PAYMENT_METHOD_CONFIGURATION,
      excluded_payment_method_types: FUNDING_EXCLUDED_PAYMENT_METHOD_TYPES,
      metadata: {
        purpose: "project_funding",
        amount_usd: String(amountUsd),
        user_id: user.id,
        username: profile?.username ?? "",
        note,
      },
      description: "Contribution to RedsssProduction Studios",
    });

    if (!intent.client_secret) {
      return NextResponse.json(
        { error: "PaymentIntent was created without a client secret." },
        { status: 502 },
      );
    }

    return NextResponse.json({
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      publishableKey,
      amountUsd,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not create payment.";
    console.error("[funding/intent]", message);
    return NextResponse.json(
      {
        error: message.includes("Invalid API Key")
          ? ONLINE_UNAVAILABLE
          : message,
        code: message.includes("Invalid API Key")
          ? "stripe_unavailable"
          : "stripe_error",
      },
      { status: 502 },
    );
  }
}
