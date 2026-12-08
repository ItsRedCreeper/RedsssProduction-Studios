import { NextResponse } from "next/server";
import type Stripe from "stripe";
import {
  dollarsToCents,
  FUNDING_PAYMENT_METHOD_CONFIGURATION,
  getStripe,
  parseFundingAmountUsd,
} from "@/lib/stripe";
import { publicRequestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";

type Body = {
  amountUsd?: unknown;
};

const ONLINE_UNAVAILABLE = "Online payment not currently working yet.";

type ExcludedMethod =
  Stripe.Checkout.SessionCreateParams.ExcludedPaymentMethodType;

/**
 * Defense-in-depth exclusions for Dashboard-managed dynamic methods.
 * Allowed surface: card (+ Apple Pay / Google Pay wallets), link, cashapp, amazon_pay.
 * Instant Bank Payments can still surface inside Link itself (Stripe bundles them
 * with Link Groups 1–3); that can only be removed by disabling Link entirely.
 */
const EXCLUDED_PAYMENT_METHOD_TYPES: ExcludedMethod[] = [
  // Bank / transfers
  "us_bank_account",
  "pay_by_bank",
  "customer_balance",
  "acss_debit",
  "au_becs_debit",
  "bacs_debit",
  "nz_bank_account",
  "sepa_debit",
  // BNPL
  "affirm",
  "afterpay_clearpay",
  "klarna",
  "zip",
  "alma",
  "billie",
  // Crypto / other wallets we do not want
  "crypto",
  "alipay",
  "wechat_pay",
  "paypal",
  "kakao_pay",
  "naver_pay",
  "payco",
  "samsung_pay",
  "promptpay",
  "grabpay",
  "paynow",
  "pix",
  "ideal",
  "bancontact",
  "eps",
  "giropay",
  "p24",
  "sofort",
  "blik",
  "boleto",
  "konbini",
  "mb_way",
  "multibanco",
  "oxxo",
  "fpx",
  "swish",
  "twint",
  "kr_card",
  "revolut_pay",
  "mobilepay",
  "satispay",
  "payto",
];

/** Whether Stripe Checkout is ready (secret key present). */
export async function GET() {
  return NextResponse.json({ available: !!getStripe() });
}

/**
 * Creates a Stripe Checkout session for a one-time contribution.
 * Body: { amountUsd: number } — dollars, min $1, max $10,000.
 * Requires a signed-in user; user_id is stored in session metadata for the webhook.
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe) {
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

  const origin = publicRequestOrigin(request);
  const unitAmount = dollarsToCents(amountUsd);

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      submit_type: "donate",
      // Dynamic Dashboard methods (no hard-coded payment_method_types allow-list).
      payment_method_configuration: FUNDING_PAYMENT_METHOD_CONFIGURATION,
      excluded_payment_method_types: EXCLUDED_PAYMENT_METHOD_TYPES,
      // Match site chrome on hosted Checkout.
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
      // Required name on Checkout (Dashboard settings still apply for other fields).
      name_collection: {
        individual: {
          enabled: true,
          optional: false,
        },
      },
      billing_address_collection: "auto",
      client_reference_id: user.id,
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
