"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import {
  clearAccountSessionKey,
  getOrCreateAccountSessionKey,
  heartbeatAccountSession,
  releaseAccountSession,
} from "@/lib/account-session";
import { loginPath } from "@/lib/login-url";

const HEARTBEAT_MS = 20_000;

/**
 * Keeps the single-active-session lock alive while the app is open.
 * If another browser steals the seat after our heartbeat went stale, we
 * sign out — but normal second-login is blocked at claim time instead.
 */
export function AccountSessionGuard() {
  const router = useRouter();
  const pathname = usePathname();
  const mini = useOptionalMiniMessenger();
  const messengerShellMounted =
    pathname === "/messenger" ||
    pathname.startsWith("/messenger/") ||
    !!mini?.shellMounted;

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();

    async function tick() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled || !session) return;
      try {
        if (sessionStorage.getItem("redsss-signout")) return;
      } catch {
        /* ignore */
      }
      // Cookie from /auth/callback is the source of truth after Google sign-in.
      getOrCreateAccountSessionKey();
      const status = await heartbeatAccountSession();
      if (cancelled) return;
      if (status === "lost") {
        // Only kick when another browser truly owns the seat — not on key drift.
        await releaseAccountSession();
        clearAccountSessionKey();
        // Local-only sign-out so we do not revoke the browser that now holds the seat.
        try {
          sessionStorage.setItem("redsss-signout", "1");
        } catch {
          /* ignore */
        }
        await supabase.auth.signOut({ scope: "local" });
        const next = `${window.location.pathname}${window.location.search}`;
        router.replace(loginPath(next));
      }
    }

    void tick();
    const timer = window.setInterval(() => void tick(), HEARTBEAT_MS);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session) {
        try {
          sessionStorage.removeItem("redsss-signout");
        } catch {
          /* ignore */
        }
      }
      if (event !== "SIGNED_OUT" || messengerShellMounted) return;
      try {
        if (sessionStorage.getItem("redsss-signout")) {
          sessionStorage.removeItem("redsss-signout");
          return;
        }
      } catch {
        /* ignore */
      }
      // Closed or minimized mini unmounts the messenger shell, so the host
      // page still needs a login return that keeps the current URL.
      const next = `${window.location.pathname}${window.location.search}`;
      router.replace(loginPath(next));
    });

    // Do not release on pagehide/refresh — that opens a race where a second
    // login can steal the seat during reload. Stale timeout (90s) frees the
    // seat after the browser really goes away; logout releases immediately.

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      subscription.unsubscribe();
    };
  }, [router, messengerShellMounted]);

  return null;
}
