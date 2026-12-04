"use client";

import Link from "next/link";
import {
  ArrowRight,
  Gamepad2,
  MessageCircle,
  Users,
} from "lucide-react";
import { SiteLogo } from "@/components/layout/SiteLogo";
import { useProfileUi } from "@/components/profile/ProfileProvider";
import { NAV_LINKS } from "@/lib/nav";

const FEATURES = [
  {
    icon: MessageCircle,
    title: "Messenger",
    description:
      "Text, voice, and screen share with your friends in real time.",
    href: "/messenger",
    label: "Jump in",
  },
  {
    icon: Gamepad2,
    title: "Games",
    description: "Play together. More games are on the way.",
    href: "/games",
    label: "View Games",
  },
] as const;

export function HomePage() {
  const profileUi = useProfileUi();

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(220,38,38,0.12),transparent_60%)]"
      />

      <div className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 pb-10 pt-10 sm:px-8 sm:pb-14 sm:pt-14 lg:pt-16">
        {/* Hero */}
        <section className="flex flex-col items-start gap-6 sm:gap-7">
          <div className="flex items-center gap-3 sm:gap-4">
            <SiteLogo size={56} className="rounded-xl sm:h-16 sm:w-16" />
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl lg:text-4xl">
                RedsssProduction Studios
              </h1>
              <div
                aria-hidden
                className="mt-2 h-px w-16 bg-gradient-to-r from-accent via-accent/50 to-transparent sm:w-20"
              />
            </div>
          </div>

          <p className="max-w-xl text-base leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-lg">
            Hang out, chat, and play with friends.
          </p>

          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link
              href="/messenger"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
            >
              Open Messenger
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </Link>
            <Link
              href="/games"
              className="inline-flex h-11 items-center justify-center rounded-md border border-[var(--ms-border-soft,rgba(255,255,255,0.06))] bg-[var(--ms-sidebar,#2b2d31)] px-5 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:bg-[var(--ms-active,#3a3c43)] hover:text-white"
            >
              Browse Games
            </Link>
          </div>
        </section>

        {/* Live / status strip */}
        <section className="mt-10 sm:mt-12">
          <div className="flex flex-col gap-3 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[var(--ms-connected,#23a559)]"
                aria-hidden
              />
              <p className="text-sm text-[var(--ms-text-muted,#949ba4)]">
                Friends are online in the messenger
              </p>
            </div>
            <Link
              href="/messenger"
              className="shrink-0 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
            >
              Open Messenger
            </Link>
          </div>
        </section>

        {/* Feature row */}
        <section className="mt-10 grid grid-cols-1 gap-4 sm:mt-12 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <article
                key={feature.title}
                className="group flex flex-col rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-[#3f4147] sm:p-6"
              >
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/5 transition-colors group-hover:text-accent">
                  <Icon className="h-5 w-5" strokeWidth={1.75} />
                </div>
                <h2 className="text-base font-semibold text-white">
                  {feature.title}
                </h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
                  {feature.description}
                </p>
                <Link
                  href={feature.href}
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
                >
                  {feature.label}
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                </Link>
              </article>
            );
          })}

          <article className="group flex flex-col rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-[#3f4147] sm:p-6">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/5 transition-colors group-hover:text-accent">
              <Users className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <h2 className="text-base font-semibold text-white">Friends</h2>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
              Add people, see who&apos;s around, and start a DM.
            </p>
            <button
              type="button"
              onClick={() => profileUi.openFriends("friends")}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
            >
              Open Friends
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </article>
        </section>
      </div>

      {/* Footer */}
      <footer className="relative mt-auto border-t border-[var(--ms-border,#1e1f22)] bg-[var(--ms-rail,#1a1b1e)]">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-5 py-8 sm:px-8 sm:py-10">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <SiteLogo size={28} className="rounded-md" />
              <span className="text-sm font-medium text-white">
                RedsssProduction Studios
              </span>
            </div>
            <nav
              className="flex flex-wrap gap-x-4 gap-y-2"
              aria-label="Footer"
            >
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="text-sm text-[var(--ms-text-muted,#949ba4)] transition-colors hover:text-accent"
                >
                  {link.label === "RedsssMessenger" ? "Messenger" : link.label}
                </Link>
              ))}
            </nav>
          </div>
          <p className="text-xs text-[var(--ms-text-faint,#6d6f78)]">
            Built for friends.
          </p>
        </div>
      </footer>
    </div>
  );
}
