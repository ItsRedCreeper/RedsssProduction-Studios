"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  HOME_NEWS_INTERVAL_MS,
  HOME_NEWS_SLIDES,
  type HomeNewsSlide,
} from "@/data/home-news";

type HomeNewsBannerProps = {
  slides?: HomeNewsSlide[];
  intervalMs?: number;
};

function isExternalHref(href: string) {
  return /^https?:\/\//i.test(href);
}

function SlideCta({
  cta,
  tabIndex,
}: {
  cta: NonNullable<HomeNewsSlide["cta"]>;
  tabIndex: number;
}) {
  const className =
    "mt-4 inline-flex w-fit items-center rounded-md bg-accent px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover";

  if (isExternalHref(cta.href)) {
    return (
      <a
        href={cta.href}
        tabIndex={tabIndex}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        {cta.label}
      </a>
    );
  }

  return (
    <Link href={cta.href} tabIndex={tabIndex} className={className}>
      {cta.label}
    </Link>
  );
}

export function HomeNewsBanner({
  slides = HOME_NEWS_SLIDES,
  intervalMs = HOME_NEWS_INTERVAL_MS,
}: HomeNewsBannerProps) {
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progressKey, setProgressKey] = useState(0);
  const remainingRef = useRef(intervalMs);
  const deadlineRef = useRef(0);

  const goTo = useCallback(
    (next: number) => {
      if (count <= 0) return;
      remainingRef.current = intervalMs;
      setIndex(((next % count) + count) % count);
      setProgressKey((key) => key + 1);
    },
    [count, intervalMs],
  );

  const pause = useCallback(() => {
    remainingRef.current = Math.max(0, deadlineRef.current - Date.now());
    setPaused(true);
  }, []);

  const resume = useCallback(() => {
    setPaused(false);
  }, []);

  useEffect(() => {
    remainingRef.current = intervalMs;
  }, [intervalMs]);

  useEffect(() => {
    if (paused || count <= 1) return;
    const ms = Math.max(16, remainingRef.current || intervalMs);
    deadlineRef.current = Date.now() + ms;
    const timer = window.setTimeout(() => {
      remainingRef.current = intervalMs;
      setIndex((prev) => (prev + 1) % count);
      setProgressKey((key) => key + 1);
    }, ms);
    return () => window.clearTimeout(timer);
  }, [paused, count, intervalMs, index]);

  if (count === 0) return null;

  const active = slides[index] ?? slides[0];

  return (
    <section
      className="group/banner relative mt-10 min-w-0 sm:mt-12"
      aria-roledescription="carousel"
      aria-label="Latest updates"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          resume();
        }
      }}
    >
      <div className="relative h-[260px] overflow-hidden rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] sm:h-[320px] lg:h-[380px]">
        {slides.map((slide, i) => {
          const isActive = i === index;
          const containImage = slide.imageFit === "contain";
          return (
            <article
              key={slide.id}
              aria-hidden={!isActive}
              className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                isActive ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              {slide.solidBlack ? (
                <div className="absolute inset-0 bg-black" />
              ) : (
                <div
                  className="absolute inset-0"
                  style={{
                    background: `
                      radial-gradient(ellipse at 85% 20%, ${slide.accent ?? "rgba(220,38,38,0.22)"} 0%, transparent 55%),
                      linear-gradient(135deg, #1a1b1e 0%, #2b2d31 48%, #232428 100%)
                    `,
                  }}
                />
              )}
              {slide.imageSrc && !slide.solidBlack ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={slide.imageSrc}
                  alt=""
                  className={
                    containImage
                      ? "absolute inset-0 h-full w-full object-contain object-right p-6 opacity-90 sm:p-10"
                      : "absolute inset-0 h-full w-full object-cover opacity-55"
                  }
                />
              ) : null}
              <div
                className={`absolute inset-0 ${
                  slide.solidBlack
                    ? "bg-gradient-to-r from-black via-black/80 to-black/40"
                    : "bg-gradient-to-r from-black/80 via-black/55 to-black/25"
                }`}
              />

              <div className="relative flex h-full min-w-0 flex-col justify-end p-5 pb-14 sm:p-7 sm:pb-14 lg:max-w-2xl lg:p-8 lg:pb-16">
                <div
                  aria-hidden
                  className="h-px w-12 bg-gradient-to-r from-accent to-transparent"
                />
                <h2 className="mt-3 text-balance break-words text-xl font-semibold tracking-tight text-white sm:text-2xl lg:text-3xl">
                  {slide.headline}
                </h2>
                {slide.body ? (
                  <p className="mt-2 max-w-xl text-sm leading-relaxed text-[var(--ms-text-muted,#949ba4)] sm:text-base">
                    {slide.body}
                  </p>
                ) : null}
                {slide.cta ? (
                  <SlideCta cta={slide.cta} tabIndex={isActive ? 0 : -1} />
                ) : null}
              </div>
            </article>
          );
        })}

        {count > 1 ? (
          <>
            <button
              type="button"
              aria-label="Previous slide"
              onClick={() => goTo(index - 1)}
              className="absolute left-2 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md border border-white/10 bg-black/40 text-white opacity-90 backdrop-blur-sm transition-opacity hover:bg-black/55 focus-visible:opacity-100 sm:left-3 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/banner:opacity-100"
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={2} />
            </button>
            <button
              type="button"
              aria-label="Next slide"
              onClick={() => goTo(index + 1)}
              className="absolute right-2 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md border border-white/10 bg-black/40 text-white opacity-90 backdrop-blur-sm transition-opacity hover:bg-black/55 focus-visible:opacity-100 sm:right-3 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/banner:opacity-100"
            >
              <ChevronRight className="h-4 w-4" strokeWidth={2} />
            </button>
          </>
        ) : null}

        <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/55 to-transparent px-5 pb-3 pt-8 sm:px-7 lg:px-8">
          <div className="mb-2.5 h-0.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              key={progressKey}
              className={`home-news-progress h-full w-full bg-accent ${
                paused ? "is-paused" : ""
              }`}
              style={
                {
                  "--home-news-interval": `${intervalMs}ms`,
                } as CSSProperties
              }
            />
          </div>
          <div
            className="flex items-center gap-1.5"
            role="tablist"
            aria-label="Slides"
          >
            {slides.map((slide, i) => {
              const selected = i === index;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-label={`Show slide ${i + 1}: ${slide.headline}`}
                  aria-selected={selected}
                  onClick={() => goTo(i)}
                  className="group/dot flex h-11 w-11 items-center justify-center rounded-md"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all ${
                      selected
                        ? "w-5 bg-accent"
                        : "w-1.5 bg-white/35 group-hover/dot:bg-white/55"
                    }`}
                    aria-hidden
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {active.headline}
      </p>
    </section>
  );
}
