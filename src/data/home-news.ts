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
    headline: "There are now two working pages on RedsssProduction Studios!",
    body: "The Home page has been created.",
    imageSrc: "/home-news/home-page.png",
    accent: "rgba(220, 38, 38, 0.22)",
  },
  {
    id: "messenger-button",
    headline: "New Messenger button lets you access the messenger from any page",
    body: "Jump into chat from anywhere on the site.",
    imageSrc: "/home-news/messenger-button.png",
    imageFit: "contain",
    accent: "rgba(220, 38, 38, 0.2)",
  },
  {
    id: "public-dev-news",
    headline:
      "Check out the latest public news about RedsssProduction Studios Development",
    body: "Follow public updates on the development site.",
    imageSrc: "/home-news/public-dev.png",
    cta: {
      label: "View updates",
      href: "https://sites.google.com/billingsstudents.org/redsssproduction-studios-dev/home",
    },
    accent: "rgba(108, 182, 255, 0.18)",
  },
  {
    id: "funding-status",
    headline:
      "Check out the status of the site's funding on the temporary Google Sheets",
    body: "See current funding progress on the shared spreadsheet.",
    imageSrc: "/home-news/funding-sheets.png",
    cta: {
      label: "Open spreadsheet",
      href: "https://docs.google.com/spreadsheets/d/1HIkf6Z4A3DOwsrKn2DLxmdDxKKRTAxx9VdpNJLWIQIU/edit?usp=sharing",
    },
    accent: "rgba(35, 165, 89, 0.18)",
  },
  {
    id: "redsss-engine",
    headline: "New game engine RedsssEngine is going to begin development here soon",
    body: "Our own game engine we'll use to make all our realistic 3D games on RedsssProduction Studios.",
    solidBlack: true,
  },
];
