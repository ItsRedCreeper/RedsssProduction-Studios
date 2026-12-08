/**
 * Home page news slideshow slides.
 * Edit this file to add/update headlines — the banner reads from HOME_NEWS_SLIDES.
 * Put images in public/home-news/ and point imageSrc at them (e.g. "/home-news/foo.png").
 */
export type HomeNewsSlide = {
  id: string;
  headline: string;
  body: string;
  /** Optional CTA — external http(s) links open in a new tab. */
  cta?: {
    label: string;
    href: string;
  };
  /**
   * Optional background image path under /public.
   * Leave unset for gradient/panel; set solidBlack for a pure black panel.
   */
  imageSrc?: string;
  /** How to fit imageSrc. Default cover; use contain for small crops. */
  imageFit?: "cover" | "contain";
  /** Pure black background (no gradient wash). Used for RedsssEngine until art lands. */
  solidBlack?: boolean;
  /** Soft accent wash behind the panel (CSS color). Ignored when solidBlack. */
  accent?: string;
};

export const HOME_NEWS_INTERVAL_MS = 7_000;

export const HOME_NEWS_SLIDES: HomeNewsSlide[] = [
  {
    id: "two-working-pages",
    headline: "Welcome to RedsssProduction Studios",
    body: "A place to hang out, chat with friends, and keep up with what’s new.",
    imageSrc: "/home-news/home-page.png",
    accent: "rgba(220, 38, 38, 0.22)",
  },
  {
    id: "messenger-button",
    headline: "Messenger is one click away",
    body: "Open chat from any page whenever you’re ready to talk.",
    imageSrc: "/home-news/messenger-button.png",
    imageFit: "contain",
    accent: "rgba(220, 38, 38, 0.2)",
  },
  {
    id: "public-dev-news",
    headline: "Follow public updates",
    body: "See the latest news about what’s coming next for the studio.",
    imageSrc: "/home-news/public-dev.png",
    cta: {
      label: "View updates",
      href: "https://sites.google.com/billingsstudents.org/redsssproduction-studios-dev/home",
    },
    accent: "rgba(108, 182, 255, 0.18)",
  },
  {
    id: "funding-status",
    headline: "Help keep the studio running",
    body: "Check current funding progress, or contribute on the Funding page.",
    imageSrc: "/home-news/funding-sheets.png",
    cta: {
      label: "View funding progress",
      href: "/funding",
    },
    accent: "rgba(35, 165, 89, 0.18)",
  },
  {
    id: "redsss-engine",
    headline: "RedsssEngine is on the way",
    body: "Our own engine for the realistic 3D games we’ll build here.",
    solidBlack: true,
  },
];
