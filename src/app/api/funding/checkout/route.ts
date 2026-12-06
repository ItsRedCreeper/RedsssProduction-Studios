import { NextResponse } from "next/server";
import {
  dollarsToCents,
  getStripe,
  parseFundingAmountUsd,
} from "@/lib/stripe";
import { publicRequestOrigin } from "@/lib/request-origin";

type Body = {
  amountUsd?: unknown;
};

/**
 * Creates a Stripe Checkout session for a voluntary contribution.
 * Body: { amountUsd: number } — dollars, min $1, max $10,000.
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      {
        error:
          "Stripe is not configured. Add STRIPE_SECRET_KEY to the environment.",
      },
      { status: 503 },
    );
  }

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
      billing_address_collection: "auto",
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
      success_url: `${origin}/funding?success=true`,
      cancel_url: `${origin}/funding?canceled=true`,
      metadata: {
        purpose: "project_funding",
        amount_usd: String(amountUsd),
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
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
