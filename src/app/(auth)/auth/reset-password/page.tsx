import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { SiteLogo } from "@/components/layout/SiteLogo";

export const metadata: Metadata = {
  title: "Reset password",
};

export default function ResetPasswordPage() {
  return (
    <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-16">
      <div className="mb-8 flex flex-col items-center gap-4 text-center">
        <SiteLogo size={72} className="shadow-lg shadow-black/40" />
        <div>
          <p className="text-base font-semibold tracking-tight text-foreground">
            RedsssProduction Studios
          </p>
          <p className="mt-1 text-sm text-muted">Choose a new password</p>
        </div>
      </div>
      <Suspense
        fallback={
          <div className="h-64 w-full max-w-md animate-pulse rounded-xl border border-border bg-surface" />
        }
      >
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
