"use client";

import Link from "next/link";
import { SiteLogo } from "@/components/layout/SiteLogo";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { navLinksForViewer } from "@/lib/nav";

/** Site-wide footer for non-messenger pages (mounted from AppShell). */
export function SiteFooter() {
  const { user } = useCurrentProfile();
  const links = navLinksForViewer(!!user);

  return (
    <footer className="shrink-0 border-t border-[var(--ms-border,#1e1f22)] bg-[var(--ms-rail,#1a1b1e)]">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 py-7 sm:px-8 sm:py-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <SiteLogo size={28} className="rounded-md" />
            <span className="min-w-0 text-sm font-medium text-white">
              RedsssProduction Studios
            </span>
          </div>
          <nav
            className="flex flex-wrap gap-x-4 gap-y-2 sm:justify-end"
            aria-label="Footer"
          >
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-accent"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <p className="text-xs text-[var(--ms-text-faint,#6d6f78)]">
          Built for friends.
        </p>
      </div>
    </footer>
  );
}
