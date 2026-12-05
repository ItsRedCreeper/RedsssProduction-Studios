"use client";

import Link from "next/link";
import {
  ArrowRight,
  Gamepad2,
  MessageCircle,
  Users,
} from "lucide-react";
import { SiteLogo } from "@/components/layout/SiteLogo";
import { HomeNewsBanner } from "@/components/home/HomeNewsBanner";
import { HomeOnlineStatus } from "@/components/home/HomeOnlineStatus";
import { useProfileUi } from "@/components/profile/ProfileProvider";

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

const cardClassName =
  "group flex min-w-0 flex-col rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] p-5 transition-[border-color] duration-150 hover:border-[#3f4147] sm:p-6";

export function HomePage() {
  const profileUi = useProfileUi();

  return (
    <div className="relative flex w-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--ms-rail,#1a1b1e)] text-[var(--ms-text,#dbdee1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(220,38,38,0.12),transparent_60%)]"
      />

      <div className="relative mx-auto flex w-full max-w-5xl min-w-0 flex-col px-5 pb-10 pt-10 sm:px-8 sm:pb-14 sm:pt-14 lg:pt-16">
        {/* Hero */}
        <section className="flex min-w-0 flex-col items-start gap-6 sm:gap-7">
          <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
            <SiteLogo size={56} className="rounded-xl sm:h-16 sm:w-16" />
            <div className="min-w-0">
              <h1 className="text-balance break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl lg:text-4xl">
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

          <div className="flex w-full min-w-0 flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link
              href="/messenger"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover sm:w-auto"
            >
              Open Messenger
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2} />
            </Link>
            <Link
              href="/games"
              className="inline-flex h-11 w-full items-center justify-center rounded-md border border-[var(--ms-border-soft,rgba(255,255,255,0.06))] bg-[var(--ms-sidebar,#2b2d31)] px-5 text-sm font-semibold text-[var(--ms-text,#dbdee1)] transition-colors hover:bg-[var(--ms-active,#3a3c43)] hover:text-white sm:w-auto"
            >
              Browse Games
            </Link>
          </div>
        </section>

        <HomeNewsBanner />

        <HomeOnlineStatus />

        {/* Single column until lg so cards never collide on tablet/narrow. */}
        <section className="mt-10 grid grid-cols-1 gap-4 sm:mt-12 lg:grid-cols-3 lg:gap-5">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <article key={feature.title} className={cardClassName}>
                <div className="mb-4 flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/5 transition-colors group-hover:text-accent">
                  <Icon className="h-5 w-5" strokeWidth={1.75} />
                </div>
                <h2 className="text-base font-semibold text-white">
                  {feature.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
                  {feature.description}
                </p>
                <Link
                  href={feature.href}
                  className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
                >
                  {feature.label}
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                </Link>
              </article>
            );
          })}

          <article className={cardClassName}>
            <div className="mb-4 flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[var(--ms-elevated,#232428)] text-[var(--ms-text-muted,#949ba4)] ring-1 ring-white/5 transition-colors group-hover:text-accent">
              <Users className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <h2 className="text-base font-semibold text-white">Friends</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)]">
              Add people, see who&apos;s around, and start a DM.
            </p>
            <button
              type="button"
              onClick={() => profileUi.openFriends("friends")}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
            >
              Open Friends
              <ArrowRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            </button>
          </article>
        </section>
      </div>
    </div>
  );
}
