"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  clearAccountSignOutFlag,
  getOrCreateAccountSessionKey,
  heartbeatAccountSession,
  isAccountSignOutInProgress,
  markAccountSignOut,
  releaseAndClearAccountSession,
} from "@/lib/account-session";
import { loginPath } from "@/lib/login-url";
import { writeOfflineAndClosePresence } from "@/lib/presence";
import { isMessengerShellMounted } from "@/lib/messenger-shell-mounted";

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

    async function kickToLogin() {
      markAccountSignOut();
      await writeOfflineAndClosePresence();
      await releaseAndClearAccountSession();
      await supabase.auth.signOut({ scope: "local" });
      const next = `${window.location.pathname}${window.location.search}`;
      router.replace(loginPath(next));
    }

    async function tick() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) {
        if (isAccountSignOutInProgress()) return;
        const next = `${window.location.pathname}${window.location.search}`;
        router.replace(loginPath(next));
        return;
      }
      if (isAccountSignOutInProgress()) return;
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!userData.user) {
        const status = (userError as { status?: number } | null)?.status;
        if (!userError || status === 401 || status === 403) {
          await kickToLogin();
        }
        return;
      }
      // Cookie from /auth/callback is the source of truth after Google sign-in.
      getOrCreateAccountSessionKey();
      const status = await heartbeatAccountSession();
      if (cancelled || isAccountSignOutInProgress()) return;
      if (status === "lost") {
        // Only kick when another browser truly owns the seat — not on key drift.
        await kickToLogin();
      }
    }

    void tick();
    const timer = window.setInterval(() => void tick(), HEARTBEAT_MS);
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session) {
        clearAccountSignOutFlag();
      }
      if (event === "INITIAL_SESSION" && !session) {
        if (!isAccountSignOutInProgress()) {
          const next = `${window.location.pathname}${window.location.search}`;
          router.replace(loginPath(next));
        }
        return;
      }
      if (event !== "SIGNED_OUT") return;
      void releaseAndClearAccountSession();
      if (isMessengerShellMounted()) return;
      if (isAccountSignOutInProgress()) {
        clearAccountSignOutFlag();
        return;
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
  }, [router]);

  return null;
}
