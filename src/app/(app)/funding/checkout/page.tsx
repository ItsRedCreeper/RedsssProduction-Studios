import type { Metadata } from "next";
import { Suspense } from "react";
import { FundingCheckoutPage } from "@/components/funding/FundingCheckoutPage";

export const metadata: Metadata = {
  title: "Complete contribution",
  description:
    "Securely complete your voluntary contribution to RedsssProduction Studios.",
};

export const instant = false;

export default function FundingCheckoutRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center bg-[var(--ms-rail,#1a1b1e)] text-sm text-[var(--ms-text-muted,#949ba4)]">
          Loading payment…
        </div>
      }
    >
      <FundingCheckoutPage />
    </Suspense>
  );
}
