"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FundingCheckoutForm } from "@/components/funding/FundingCheckoutForm";
import { parseFundingAmountUsd } from "@/lib/stripe";

export function FundingCheckoutPage() {
  const searchParams = useSearchParams();
  const amountUsd = parseFundingAmountUsd(searchParams.get("amount") ?? "");
  const note = (searchParams.get("note") ?? "").trim().slice(0, 280);

  return (
    <div className="relative flex w-full min-w-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(220,38,38,0.12),transparent_60%)]"
      />

      <div className="relative mx-auto flex w-full max-w-xl min-w-0 flex-col px-5 py-10 sm:px-8 sm:py-14">
        <header className="text-center">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-accent">
            Funding
          </p>
          <h1 className="mt-3 text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Complete your contribution
          </h1>
          <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
            Secure payment on RedsssProduction Studios. You stay on this site —
            we never send you to Stripe&apos;s hosted checkout.
          </p>
        </header>

        <div className="mt-8">
          {amountUsd == null ? (
            <div className="rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 sm:p-6">
              <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                Choose an amount on the Funding page before paying.
              </p>
              <Link
                href="/funding"
                className="mt-4 inline-flex h-10 items-center justify-center rounded-md bg-accent px-4 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
              >
                Back to Funding
              </Link>
            </div>
          ) : (
            <FundingCheckoutForm amountUsd={amountUsd} note={note} />
          )}
        </div>
      </div>
    </div>
  );
}
