import type { Metadata } from "next";
import { HomePage } from "@/components/home/HomePage";

export const metadata: Metadata = {
  title: "Home",
};

/** AppShell mounts chrome client-side; home is intentionally non-instant. */
export const instant = false;

export default function Page() {
  return <HomePage />;
}
