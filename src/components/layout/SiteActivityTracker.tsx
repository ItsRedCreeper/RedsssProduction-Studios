"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import {
  onActivityRepublish,
  requestActivityRepublish,
  setUserActivity,
  type ActivityType,
} from "@/lib/activity";

function activityForPath(pathname: string): {
  type: ActivityType;
  name?: string;
} | null {
  if (pathname.startsWith("/messenger")) return null;
  if (pathname === "/" || pathname.startsWith("/home")) {
    return { type: "home" };
  }
  if (pathname.startsWith("/games")) return { type: "games" };
  if (pathname.startsWith("/reports")) return { type: "reports" };
  if (pathname.startsWith("/funding")) return { type: "funding" };
  if (pathname.startsWith("/discover")) return { type: "discover" };
  return null;
}

/** Tracks non-messenger page activity (Home, Games, Reports, Funding). */
export function SiteActivityTracker() {
  const pathname = usePathname();
  const mini = useOptionalMiniMessenger();
  const miniOpen = !!mini?.open && !!mini?.allowed && !mini.minimized;
  const lastKey = useRef("");

  useEffect(() => {
    const next = activityForPath(pathname);
    if (!next || miniOpen) {
      // Messenger page or mini panel owns activity while it is open.
      lastKey.current = "";
      requestActivityRepublish();
      return;
    }
    const key = next.type;
    let cancelled = false;
    let wrote = false;

    if (key !== lastKey.current) {
      void (async () => {
        // Let route transitions cancel before we hit the network.
        await Promise.resolve();
        if (cancelled) return;
        const { error, skipped } = await setUserActivity({
          type: next.type,
          contextName: next.name ?? null,
          isPublic: true,
        });
        wrote = true;
        if (cancelled) {
          // Stale site write may have landed after leaving — force messenger to overwrite.
          requestActivityRepublish();
          return;
        }
        if (!error && !skipped) lastKey.current = key;
      })();
    }

    function onVisible() {
      if (document.visibilityState !== "visible") return;
      const again = activityForPath(
        typeof window !== "undefined" ? window.location.pathname : pathname,
      );
      if (!again || again.type !== key || miniOpen) return;
      lastKey.current = "";
      void setUserActivity({
        type: again.type,
        contextName: again.name ?? null,
        isPublic: true,
      }).then(({ error, skipped }) => {
        if (!error && !skipped) lastKey.current = key;
      });
    }
    function onRepublish() {
      const again = activityForPath(
        typeof window !== "undefined" ? window.location.pathname : pathname,
      );
      if (!again || miniOpen) return;
      lastKey.current = "";
      void setUserActivity({
        type: again.type,
        contextName: again.name ?? null,
        isPublic: true,
      }).then(({ error, skipped }) => {
        if (!error && !skipped) lastKey.current = again.type;
      });
    }
    document.addEventListener("visibilitychange", onVisible);
    const offRepublish = onActivityRepublish(onRepublish);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      offRepublish();
      if (wrote) requestActivityRepublish();
    };
  }, [pathname, miniOpen]);

  return null;
}
