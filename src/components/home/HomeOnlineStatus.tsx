"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useIgnoredUsers } from "@/hooks/useIgnoredUsers";
import {
  loadFriendEdges,
  splitFriendEdges,
  type FriendEdge,
} from "@/lib/friends";
import { resolveDisplayStatus } from "@/lib/presence";
import { isPresenceOnline } from "@/components/messenger/data";
import { useOptionalPresenceFeed } from "@/components/presence/PresenceFeed";

const FALLBACK = "Friends are online in the messenger";

function labelForCount(count: number) {
  if (count <= 0) return "No friends online right now";
  if (count === 1) return "1 friend is online";
  return `${count} friends are online`;
}

/**
 * Live online-friends strip for Home. Uses the same presence rules as the
 * friends panel; falls back to static copy if the friends query fails.
 */
export function HomeOnlineStatus() {
  const { user } = useCurrentProfile();
  const { blockedSet, loading: blockedLoading } = useBlockedUsers();
  const { ignoredSet, loading: ignoredLoading } = useIgnoredUsers();
  const listsReady = !blockedLoading && !ignoredLoading;
  const presenceFeed = useOptionalPresenceFeed();
  const [friends, setFriends] = useState<FriendEdge[] | null>(null);
  const [failed, setFailed] = useState(false);
  const refreshGen = useRef(0);
  const lastHomeOnlineResubAtRef = useRef(0);
  const [homeOnlineEpoch, setHomeOnlineEpoch] = useState(0);
  const blockedSetRef = useRef(blockedSet);
  const ignoredSetRef = useRef(ignoredSet);
  blockedSetRef.current = blockedSet;
  ignoredSetRef.current = ignoredSet;

  const refresh = useCallback(async () => {
    if (!user) {
      setFriends([]);
      setFailed(false);
      return;
    }
    const gen = ++refreshGen.current;
    const { edges, error } = await loadFriendEdges(user.id);
    if (gen !== refreshGen.current) return;
    if (error) {
      // Keep prior list on error instead of blanking online friends.
      setFailed(true);
      return;
    }
    setFailed(false);
    // Read sets after await so a mid-flight block/ignore update isn't stale.
    const blocked = blockedSetRef.current;
    const ignored = ignoredSetRef.current;
    const next = splitFriendEdges(user.id, edges).friends.filter(
      (edge) => !blocked.has(edge.other.id) && !ignored.has(edge.other.id),
    );
    setFriends(next);
  }, [user]);

  useEffect(() => {
    if (!listsReady) return;
    void refresh();
  }, [refresh, listsReady]);

  // Re-filter without refetch when block/ignore sets change.
  useEffect(() => {
    setFriends((prev) => {
      if (!prev) return prev;
      const next = prev.filter(
        (edge) =>
          !blockedSet.has(edge.other.id) && !ignoredSet.has(edge.other.id),
      );
      return next.length === prev.length ? prev : next;
    });
  }, [blockedSet, ignoredSet]);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`home-online-friends:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friends" },
        () => {
          void refresh();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refresh();
          const now = Date.now();
          if (now - lastHomeOnlineResubAtRef.current < 5_000) return;
          lastHomeOnlineResubAtRef.current = now;
          setHomeOnlineEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void refresh();
      const now = Date.now();
      if (now - lastHomeOnlineResubAtRef.current < 5_000) return;
      lastHomeOnlineResubAtRef.current = now;
      setHomeOnlineEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [user, refresh, homeOnlineEpoch]);

  useEffect(() => {
    if (!friends?.length) return;
    presenceFeed?.watchMany(friends.map((edge) => edge.other.id));
  }, [friends, presenceFeed]);

  const onlineCount = useMemo(() => {
    if (!friends) return null;
    void presenceFeed?.version;
    return friends.filter((edge) => {
      const live = presenceFeed?.get(edge.other.id);
      const display = resolveDisplayStatus(
        live?.status ?? edge.other.status,
        live?.lastSeenAt ?? edge.other.last_seen_at,
      );
      return isPresenceOnline(display);
    }).length;
  }, [friends, presenceFeed]);

  const line = !user
    ? "Sign in to see which friends are online"
    : failed
      ? FALLBACK
      : !listsReady || onlineCount == null
        ? "Checking who’s online…"
        : labelForCount(onlineCount);
  const showGreenDot =
    !!user && !failed && onlineCount != null && onlineCount > 0;

  return (
    <section className="mt-10 sm:mt-12">
      <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--ms-border,#1e1f22)] bg-[var(--ms-sidebar,#2b2d31)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <span
            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full sm:mt-0 ${
              showGreenDot
                ? "bg-[var(--ms-connected,#23a559)]"
                : "bg-[var(--ms-text-faint,#6d6f78)]"
            }`}
            aria-hidden
          />
          <p className="min-w-0 break-words text-sm text-[var(--ms-text-muted,#949ba4)]">
            {line}
          </p>
        </div>
        <Link
          href={user ? "/messenger" : "/login?next=%2Fmessenger"}
          className="shrink-0 text-sm font-medium text-accent transition-colors hover:text-accent-hover"
        >
          {user ? "Open Messenger" : "Sign in"}
        </Link>
      </div>
    </section>
  );
}
