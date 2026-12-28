import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import type Stripe from "stripe";
import {
  dollarsToCents,
  FUNDING_PAYMENT_METHOD_CONFIGURATION,
  getStripe,
  parseFundingAmountUsd,
} from "@/lib/stripe";
import { FUNDING_EXCLUDED_PAYMENT_METHOD_TYPES } from "@/lib/stripe-funding-methods";
import { publicRequestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";
import { hasAdminClient } from "@/lib/supabase/admin";
import { getStripeWebhookSecret } from "@/lib/funding-online";

type Body = {
  amountUsd?: unknown;
  note?: unknown;
};

const ONLINE_UNAVAILABLE = "Online payment not currently working yet.";

/** Whether Stripe Checkout is ready and paid sessions can be recorded. */
export async function GET() {
  return NextResponse.json({
    available: !!getStripe() && hasAdminClient() && !!getStripeWebhookSecret(),
  });
}

/**
 * Creates a Stripe Checkout Session for a one-time contribution.
 * Body: { amountUsd: number, note?: string }
 * Requires a signed-in user; user_id is stored in session metadata for the webhook.
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe || !hasAdminClient() || !getStripeWebhookSecret()) {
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

  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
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

  const origin = publicRequestOrigin(request);
  const unitAmount = dollarsToCents(amountUsd);

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      submit_type: "donate",
      payment_method_configuration: FUNDING_PAYMENT_METHOD_CONFIGURATION,
      excluded_payment_method_types: [
        ...FUNDING_EXCLUDED_PAYMENT_METHOD_TYPES,
      ] as Stripe.Checkout.SessionCreateParams.ExcludedPaymentMethodType[],
      branding_settings: {
        background_color: "#1a1b1e",
        button_color: "#dc2626",
        border_style: "rounded",
        display_name: "RedsssProduction Studios",
        font_family: "inter",
      },
      custom_text: {
        submit: {
          message: "Thank you for supporting RedsssProduction Studios.",
        },
      },
      name_collection: {
        individual: {
          enabled: true,
          optional: false,
        },
      },
      billing_address_collection: "auto",
      client_reference_id: user.id,
      payment_intent_data: {
        metadata: {
          purpose: "project_funding",
          amount_usd: String(amountUsd),
          user_id: user.id,
          username: profile?.username ?? "",
          note,
        },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: unitAmount,
            product_data: {
              name: "Contribution to RedsssProduction Studios",
              description:
                "Voluntary funding for hosting, tools, messenger, and games.",
            },
          },
        },
      ],
      success_url: `${origin}/funding?success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/funding?canceled=true`,
      metadata: {
        purpose: "project_funding",
        amount_usd: String(amountUsd),
        user_id: user.id,
        username: profile?.username ?? "",
        note,
      },
    });

    if (!session.url) {
      return NextResponse.json(
        { error: "Checkout session was created without a URL." },
        { status: 502 },
      );
    }

    return NextResponse.json({ url: session.url, id: session.id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not create Checkout session.";
    console.error("[funding/checkout]", message);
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
