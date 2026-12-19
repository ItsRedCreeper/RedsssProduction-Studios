"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("App route error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-12 text-center">
      <div className="max-w-md rounded-2xl border border-white/10 bg-[#1e1f22] p-6 shadow-2xl shadow-black/40">
        <h1 className="text-lg font-bold text-white">Something went wrong</h1>
        <p className="mt-2 text-sm text-[#b5bac1]">
          This view hit an unexpected error. Try reloading it, or head back to the
          home page.
        </p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-hover"
          >
            Try again
          </button>
          <Link
            href="/"
            className="rounded-md border border-white/15 px-4 py-2 text-sm font-medium text-[#dbdee1] transition hover:bg-white/5"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
