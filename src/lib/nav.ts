export const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/games", label: "Games" },
  { href: "/messenger", label: "RedsssMessenger" },
  { href: "/reports", label: "Reports" },
  { href: "/funding", label: "Funding" },
] as const;

/** Routes anyone can open without signing in (must match auth proxy). */
export const PUBLIC_NAV_HREFS = new Set<string>(["/", "/funding"]);

export function navLinksForViewer(loggedIn: boolean) {
  if (loggedIn) return NAV_LINKS;
  return NAV_LINKS.filter((link) => PUBLIC_NAV_HREFS.has(link.href));
}
