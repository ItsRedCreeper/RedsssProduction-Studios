import Stripe from "stripe";

/**
 * Stripe env vars (add in `.env.local` and Vercel project settings):
 *
 *   NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
 *   STRIPE_SECRET_KEY=sk_test_...
 *
 * Use test keys for review; swap to live (`pk_live_` / `sk_live_`) later.
 * Hosted Checkout only needs the secret key on the server. The publishable
 * key is reserved for future client-side Stripe.js use.
 */

let stripeClient: Stripe | null = null;

export function getStripeSecretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return key ? key : null;
}

export function getStripePublishableKey(): string | null {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
  return key ? key : null;
}

export function getStripe(): Stripe | null {
  const secret = getStripeSecretKey();
  if (!secret) return null;
  if (!stripeClient) {
    stripeClient = new Stripe(secret, {
      // Pin when upgrading the SDK; omit apiVersion to use the account default.
      typescript: true,
    });
  }
  return stripeClient;
}

/** Preset contribution amounts in USD. */
export const FUNDING_PRESETS_USD = [5, 10, 25, 50] as const;

export const FUNDING_MIN_USD = 1;
export const FUNDING_MAX_USD = 10_000;

export function dollarsToCents(amountUsd: number): number {
  return Math.round(amountUsd * 100);
}

export function parseFundingAmountUsd(raw: unknown): number | null {
  const value =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number.parseFloat(raw.trim())
        : NaN;
  if (!Number.isFinite(value)) return null;
  if (value < FUNDING_MIN_USD || value > FUNDING_MAX_USD) return null;
  // Allow cents precision (e.g. 12.50).
  const cents = Math.round(value * 100);
  if (cents < FUNDING_MIN_USD * 100) return null;
  return cents / 100;
}
