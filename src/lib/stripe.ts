import Stripe from "stripe";

/**
 * Stripe env vars — set in `.env.local` (local) and Vercel project settings.
 * Do not commit real keys.
 *
 *   NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...
 *   STRIPE_SECRET_KEY=rk_live_...   (or sk_live_...)
 *   STRIPE_WEBHOOK_SECRET=whsec_...  (Checkout webhook)
 *   SUPABASE_SERVICE_ROLE_KEY=...    (record contributions server-side)
 *
 * Hosted Checkout needs the secret key on the server.
 * The publishable key is available for future client-side Stripe.js use.
 */

let stripeClient: Stripe | null = null;

export function getStripeSecretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  // Accept secret keys and restricted keys.
  if (!/^(sk|rk)_(test|live)_/.test(key)) return null;
  return key;
}

export function getStripePublishableKey(): string | null {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim();
  if (!key) return null;
  if (!/^pk_(test|live)_/.test(key)) return null;
  return key;
}

export function getStripe(): Stripe | null {
  const secret = getStripeSecretKey();
  if (!secret) return null;
  if (!stripeClient) {
    stripeClient = new Stripe(secret, {
      typescript: true,
    });
  }
  return stripeClient;
}

/**
 * Stripe Dashboard “Default” payment method configuration.
 * Only card, Apple Pay, Google Pay, Cash App Pay, Link, and Amazon Pay are on.
 */
export const FUNDING_PAYMENT_METHOD_CONFIGURATION =
  "pmc_1UjTxyHmbRLXCeGsUl0DKEy9";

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
  const cents = Math.round(value * 100);
  if (cents < FUNDING_MIN_USD * 100) return null;
  return cents / 100;
}
