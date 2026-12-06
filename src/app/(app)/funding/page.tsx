import type { Metadata } from "next";
import { Suspense } from "react";
import { FundingPage } from "@/components/funding/FundingPage";

export const metadata: Metadata = {
  title: "Funding",
  description:
    "Support RedsssProduction Studios with a voluntary contribution toward hosting, tools, messenger, and games.",
};

export const instant = false;

export default function FundingRoute() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center bg-[var(--ms-rail,#1a1b1e)] text-sm text-[var(--ms-text-muted,#949ba4)]">
          Loading…
        </div>
      }
    >
      <FundingPage />
    </Suspense>
  );
}
