import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";
import { SiteLogo } from "@/components/layout/SiteLogo";
import { safeNextPath } from "@/lib/login-url";

export const metadata: Metadata = {
  title: "Sign in",
};

type LoginFormSlotProps = {
  searchParams: Promise<{ next?: string | string[] }>;
};

async function LoginFormSlot({ searchParams }: LoginFormSlotProps) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next, "/");

  return <AuthForm nextPath={nextPath} />;
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  return (
    <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-16">
      <div className="mb-8 flex flex-col items-center gap-4 text-center">
        <SiteLogo size={72} className="shadow-lg shadow-black/40" />
        <div>
          <p className="text-base font-semibold tracking-tight text-foreground">
            RedsssProduction Studios
          </p>
          <p className="mt-1 text-sm text-muted">
            Sign in to continue
          </p>
        </div>
      </div>
      <Suspense
        fallback={
          <div
            className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl shadow-black/40"
            aria-hidden
          >
            <div className="mb-6 space-y-2">
              <div className="h-6 w-28 animate-pulse rounded bg-white/10" />
              <div className="h-4 w-56 animate-pulse rounded bg-white/5" />
            </div>
            <div className="mb-5 h-10 animate-pulse rounded-lg bg-black/40" />
            <div className="mb-4 h-11 animate-pulse rounded-md bg-white/10" />
            <div className="mb-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <div className="h-3 w-6 animate-pulse rounded bg-white/10" />
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="space-y-4">
              <div className="h-16 animate-pulse rounded-md bg-white/5" />
              <div className="h-16 animate-pulse rounded-md bg-white/5" />
              <div className="h-11 animate-pulse rounded-md bg-accent/40" />
            </div>
          </div>
        }
      >
        <LoginFormSlot searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
