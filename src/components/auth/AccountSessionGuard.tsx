"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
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

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();

    async function tick() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled || !session) return;
      // Cookie from /auth/callback is the source of truth after Google sign-in.
      getOrCreateAccountSessionKey();
      const status = await heartbeatAccountSession();
      if (cancelled) return;
      if (status === "lost") {
        // Only kick when another browser truly owns the seat — not on key drift.
        await releaseAccountSession();
        clearAccountSessionKey();
        // Local-only sign-out so we do not revoke the browser that now holds the seat.
        await supabase.auth.signOut({ scope: "local" });
        router.replace(loginPath("/"));
      }
    }

    void tick();
    const timer = window.setInterval(() => void tick(), HEARTBEAT_MS);

    // Do not release on pagehide/refresh — that opens a race where a second
    // login can steal the seat during reload. Stale timeout (90s) frees the
    // seat after the browser really goes away; logout releases immediately.

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [router]);

  return null;
}
