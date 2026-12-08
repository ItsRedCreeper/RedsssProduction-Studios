import { NextResponse } from "next/server";

/**
 * Hosted Checkout has been replaced by the embedded Payment Element.
 * Use POST /api/funding/intent instead.
 */
export async function GET() {
  return NextResponse.json(
    {
      available: false,
      deprecated: true,
      message: "Use /api/funding/intent for the embedded Payment Element.",
    },
    { status: 410 },
  );
}

export async function POST() {
  return NextResponse.json(
    {
      error: "Hosted Checkout is retired. Use the embedded payment form.",
      code: "checkout_retired",
    },
    { status: 410 },
  );
}
