import { NextResponse } from "next/server";

/**
 * Embedded PaymentIntent flow retired.
 * Use POST /api/funding/checkout for hosted Stripe Checkout.
 */
export async function GET() {
  return NextResponse.json(
    {
      available: false,
      deprecated: true,
      message: "Use /api/funding/checkout for hosted Stripe Checkout.",
    },
    { status: 410 },
  );
}

export async function POST() {
  return NextResponse.json(
    {
      error: "Embedded Payment Element is retired. Use hosted Checkout.",
      code: "intent_retired",
    },
    { status: 410 },
  );
}
