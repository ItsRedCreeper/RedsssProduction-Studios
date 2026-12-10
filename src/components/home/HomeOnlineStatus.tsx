"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  const { blockedSet } = useBlockedUsers();
  const { ignoredSet } = useIgnoredUsers();
  const presenceFeed = useOptionalPresenceFeed();
  const [friends, setFriends] = useState<FriendEdge[] | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) {
      setFriends([]);
      setFailed(false);
      return;
    }
    const { edges, error } = await loadFriendEdges(user.id);
    if (error) {
      setFriends(null);
      setFailed(true);
      return;
    }
    setFailed(false);
    const next = splitFriendEdges(user.id, edges).friends.filter(
      (edge) =>
        !blockedSet.has(edge.other.id) && !ignoredSet.has(edge.other.id),
    );
    setFriends(next);
  }, [user, blockedSet, ignoredSet]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, refresh]);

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
      : onlineCount == null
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
