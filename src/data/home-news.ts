/**
 * Home page news slideshow slides.
 * Edit this file to add/update headlines — the banner reads from HOME_NEWS_SLIDES.
 */
export type HomeNewsSlide = {
  id: string;
  headline: string;
  body: string;
  /** Optional CTA */
  cta?: {
    label: string;
    href: string;
  };
  /**
   * Optional background image path under /public.
   * Leave unset to use the dark panel + accent gradient.
   */
  imageSrc?: string;
  /** Soft accent wash behind the panel (CSS color). */
  accent?: string;
};

export const HOME_NEWS_INTERVAL_MS = 7_000;

export const HOME_NEWS_SLIDES: HomeNewsSlide[] = [
  {
    id: "voice-screenshare",
    headline: "Messenger voice and screen share are live",
    body: "Join a channel, share your screen, and stay connected as you move around the site.",
    cta: { label: "Open Messenger", href: "/messenger" },
    accent: "rgba(220, 38, 38, 0.28)",
  },
  {
    id: "friends-presence",
    headline: "Friends and presence, site-wide",
    body: "See who's around, open the friends panel from anywhere, and jump straight into a DM.",
    cta: { label: "Open Messenger", href: "/messenger" },
    accent: "rgba(35, 165, 89, 0.22)",
  },
  {
    id: "games-coming",
    headline: "Games page coming soon",
    body: "Play together is on the roadmap. Browse the Games section to see what’s next.",
    cta: { label: "Browse Games", href: "/games" },
    accent: "rgba(108, 182, 255, 0.2)",
  },
  {
    id: "built-for-friends",
    headline: "Built for friends",
    body: "RedsssProduction Studios is the home base for chat, voice, and whatever we ship next.",
    cta: { label: "Read more", href: "/funding" },
    accent: "rgba(220, 38, 38, 0.2)",
  },
];
