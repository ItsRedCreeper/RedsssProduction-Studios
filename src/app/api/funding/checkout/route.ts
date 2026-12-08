import { NextResponse } from "next/server";

/**
 * Hosted Stripe Checkout is retired.
 * Flow: /funding (amount) → /funding/checkout (Payment Element) → POST /api/funding/intent
 */
export async function GET() {
  return NextResponse.json(
    {
      available: false,
      deprecated: true,
      message:
        "Hosted Checkout is retired. Use /funding/checkout with POST /api/funding/intent.",
    },
    { status: 410 },
  );
}

export async function POST() {
  return NextResponse.json(
    {
      error:
        "Hosted Checkout is retired. Choose an amount on /funding, then pay on /funding/checkout.",
      code: "checkout_retired",
    },
    { status: 410 },
  );
}
