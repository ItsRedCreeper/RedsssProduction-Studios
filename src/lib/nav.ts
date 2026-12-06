import {
  AUTH_GATE_ENABLED,
  AUTH_GATE_PUBLIC_PATHS,
} from "@/lib/auth-gate";

export const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/games", label: "Games" },
  { href: "/messenger", label: "RedsssMessenger" },
  { href: "/reports", label: "Reports" },
  { href: "/funding", label: "Funding" },
] as const;

/** When the auth gate is on, logged-out visitors only see these nav links. */
export const PUBLIC_NAV_HREFS = new Set<string>(AUTH_GATE_PUBLIC_PATHS);

export function navLinksForViewer(loggedIn: boolean) {
  // Gate off → show the full site nav to everyone (Login still in the chrome).
  if (!AUTH_GATE_ENABLED || loggedIn) return NAV_LINKS;
  return NAV_LINKS.filter((link) => PUBLIC_NAV_HREFS.has(link.href));
}
