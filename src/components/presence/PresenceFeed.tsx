"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createClient } from "@/lib/supabase/client";
import {
  PROFILE_UPDATED_EVENT,
  useCurrentProfile,
} from "@/hooks/useCurrentProfile";
import {
  formatActivityLabel,
  loadActivitiesFor,
  type UserActivityRow,
} from "@/lib/activity";
import { loadFriendEdges } from "@/lib/friends";
import { loadFriendNicknames } from "@/lib/nicknames";
import {
  loadProfilePresenceResult,
  presenceOrOffline,
} from "@/lib/profile-presence";
import { presenceCaption, resolveDisplayStatus } from "@/lib/presence";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";

export type PresenceSnapshot = {
  userId: string;
  status: string;
  statusText: string | null;
  lastSeenAt: string | null;
  activity: UserActivityRow | null;
  activityLabel: string | null;
  caption: string;
  displayStatus: string;
};

type PresenceFeedValue = {
  get: (userId: string) => PresenceSnapshot | null;
  /** Ensure this user is in the watched set (fetches if missing). */
  watch: (userId: string) => void;
  watchMany: (userIds: string[]) => void;
  version: number;
};

const PresenceFeedContext = createContext<PresenceFeedValue | null>(null);

const POLL_MS = 8_000;

function emptySnap(userId: string): PresenceSnapshot {
  // Stay Offline until get_profile_presence returns so Invisible users do not flash Online.
  return {
    userId,
    status: "offline",
    statusText: null,
    lastSeenAt: null,
    activity: null,
    activityLabel: null,
    caption: "Offline",
    displayStatus: "offline",
  };
}

function buildCaption(
  snap: Omit<PresenceSnapshot, "caption" | "displayStatus" | "activityLabel"> & {
    activityLabel: string | null;
  },
): Pick<PresenceSnapshot, "caption" | "displayStatus"> {
  const caption = presenceCaption({
    status: snap.status,
    lastSeenAt: snap.lastSeenAt,
    activityLabel: snap.activityLabel,
    customStatus: snap.statusText,
  });
  const displayStatus = resolveDisplayStatus(snap.status, snap.lastSeenAt);
  return { displayStatus, caption };
}

export function PresenceFeedProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentProfile();
  const { blockedIds } = useBlockedUsers();
  const { inboundBlockedIds, inboundReady } = useInboundBlockedUsers();
  const blockedIdsRef = useRef(blockedIds);
  const inboundBlockedIdsRef = useRef(inboundBlockedIds);
  const inboundReadyRef = useRef(inboundReady);
  blockedIdsRef.current = blockedIds;
  inboundBlockedIdsRef.current = inboundBlockedIds;
  inboundReadyRef.current = inboundReady;
  const [version, setVersion] = useState(0);
  const snapsRef = useRef<Map<string, PresenceSnapshot>>(new Map());
  const watchedRef = useRef<Set<string>>(new Set());
  const friendIdsRef = useRef<Set<string>>(new Set());
  const friendNamesRef = useRef<Map<string, string>>(new Map());
  const nicknamesRef = useRef<Map<string, string>>(new Map());
  const serverIdsRef = useRef<Set<string>>(new Set());
  const viewerIdRef = useRef<string | null>(user?.id ?? null);
  viewerIdRef.current = user?.id ?? null;
  const fetchGenByUserRef = useRef(new Map<string, number>());
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const labelFor = useCallback(
    (ownerId: string, activity: UserActivityRow | null) => {
      if (!activity) return null;
      return formatActivityLabel(activity, {
        viewerId: user?.id ?? null,
        friendIds: friendIdsRef.current,
        viewerServerIds: serverIdsRef.current,
        activityOwnerId: ownerId,
        friendNames: friendNamesRef.current,
        nicknames: nicknamesRef.current,
      });
    },
    [user?.id],
  );

  const upsert = useCallback(
    (
      userId: string,
      patch: Partial<{
        status: string;
        statusText: string | null;
        lastSeenAt: string | null;
        activity: UserActivityRow | null;
      }>,
    ) => {
      const prev = snapsRef.current.get(userId) ?? emptySnap(userId);
      const nextBase = {
        userId,
        status: patch.status ?? prev.status,
        statusText:
          patch.statusText !== undefined ? patch.statusText : prev.statusText,
        lastSeenAt:
          patch.lastSeenAt !== undefined ? patch.lastSeenAt : prev.lastSeenAt,
        activity: patch.activity !== undefined ? patch.activity : prev.activity,
      };
      const activityLabel = labelFor(userId, nextBase.activity);
      const { caption, displayStatus } = buildCaption({
        ...nextBase,
        activityLabel,
      });
      snapsRef.current.set(userId, {
        ...nextBase,
        activityLabel,
        caption,
        displayStatus,
      });
      bump();
    },
    [bump, labelFor],
  );

  const fetchUsers = useCallback(
    async (ids: string[]) => {
      const unique = [...new Set(ids.filter(Boolean))];
      if (unique.length === 0) return;
      const viewerAtStart = viewerIdRef.current;
      const generations = new Map<string, number>();
      for (const id of unique) {
        const next = (fetchGenByUserRef.current.get(id) ?? 0) + 1;
        fetchGenByUserRef.current.set(id, next);
        generations.set(id, next);
      }
      const supabase = createClient();
      const [{ data: profiles, error: profilesError }, presenceLoad, activityLoad] =
        await Promise.all([
          supabase.from("profiles").select("id").in("id", unique),
          loadProfilePresenceResult(unique),
          loadActivitiesFor(unique),
        ]);
      if (viewerIdRef.current !== viewerAtStart) return;
      const stillCurrent = (id: string) =>
        fetchGenByUserRef.current.get(id) === generations.get(id);
      if (presenceLoad.error || profilesError) {
        for (const id of unique) {
          if (id === viewerIdRef.current) continue;
          if (!stillCurrent(id)) continue;
          upsert(id, {
            status: "offline",
            statusText: null,
            lastSeenAt: null,
          });
        }
        return;
      }
      const presenceMap = presenceLoad.map;
      const activityMap = new Map(
        activityLoad.rows.map((row) => [row.user_id, row]),
      );
      const knownIds = new Set((profiles ?? []).map((profile) => profile.id));
      for (const id of unique) {
        if (!stillCurrent(id)) continue;
        if (!knownIds.has(id) && id !== viewerIdRef.current) {
          upsert(id, {
            status: "offline",
            statusText: null,
            lastSeenAt: null,
            activity: null,
          });
          continue;
        }
        const presence = presenceOrOffline(presenceMap, id);
        upsert(id, {
          status: presence.status ?? "offline",
          statusText: presence.status_text ?? null,
          lastSeenAt: presence.last_seen_at ?? null,
          ...(activityLoad.error
            ? {}
            : { activity: activityMap.get(id) ?? null }),
        });
      }
    },
    [upsert],
  );

  const watch = useCallback(
    (userId: string) => {
      if (!userId) return;
      if (watchedRef.current.has(userId) && snapsRef.current.has(userId)) return;
      watchedRef.current.add(userId);
      void fetchUsers([userId]);
    },
    [fetchUsers],
  );

  const watchMany = useCallback(
    (userIds: string[]) => {
      const missing: string[] = [];
      for (const id of userIds) {
        if (!id) continue;
        if (!watchedRef.current.has(id) || !snapsRef.current.has(id)) {
          watchedRef.current.add(id);
          missing.push(id);
        }
      }
      if (missing.length) void fetchUsers(missing);
    },
    [fetchUsers],
  );

  // Load viewer privacy context (friends + memberships), keep it fresh via
  // realtime, and always track self so own profiles show true activity.
  // Deferred slightly so messenger server/message loads win the connection pool.
  useEffect(() => {
    // Clear cached presence & privacy context on logout AND direct A->B account switch.
    snapsRef.current.clear();
    watchedRef.current.clear();
    friendIdsRef.current.clear();
    friendNamesRef.current.clear();
    nicknamesRef.current.clear();
    serverIdsRef.current.clear();
    bump();
    if (!user) return;
    const viewerId = user.id;
    let cancelled = false;
    watchedRef.current.add(viewerId);

    let privacyRetryTimer: number | null = null;
    async function refreshPrivacy() {
      const { loadMyServerIds } = await import("@/lib/messenger/membership");
      const [edges, membership, nickResult] = await Promise.all([
        loadFriendEdges(user!.id),
        loadMyServerIds(user!.id),
        loadFriendNicknames(),
      ]);
      if (cancelled) return;
      if (edges.error || membership.error || nickResult.error) {
        if (privacyRetryTimer != null) window.clearTimeout(privacyRetryTimer);
        privacyRetryTimer = window.setTimeout(() => {
          privacyRetryTimer = null;
          if (!cancelled) void refreshPrivacy();
        }, 1500);
        return;
      }
      const accepted = edges.edges.filter((edge) => edge.status === "accepted");
      friendIdsRef.current = new Set(
        accepted.map((edge) => edge.other.id.toLowerCase()),
      );
      const names = new Map<string, string>();
      for (const edge of accepted) {
        names.set(edge.other.id.toLowerCase(), edge.other.username);
      }
      friendNamesRef.current = names;
      const nicks = new Map<string, string>();
      for (const [id, nick] of Object.entries(nickResult.map)) {
        if (nick?.trim()) nicks.set(id.toLowerCase(), nick.trim());
      }
      nicknamesRef.current = nicks;
      serverIdsRef.current = new Set(membership.serverIds);
      // Relabel existing snaps with fresh privacy context (includes self).
      for (const [id, snap] of snapsRef.current) {
        upsert(id, { activity: snap.activity });
      }
    }

    // Defer privacy + self fetch so critical messenger REST wins the pool.
    const bootTimer = window.setTimeout(() => {
      if (cancelled) return;
      void fetchUsers([user.id]);
      void refreshPrivacy();
    }, 900);

    const supabase = createClient();
    let privacyChannel: ReturnType<typeof supabase.channel> | null = null;
    let remountTimer: number | null = null;
    let lastResubscribeAt = 0;
    function subscribePrivacy() {
      if (cancelled) return;
      if (privacyChannel) void supabase.removeChannel(privacyChannel);
      privacyChannel = supabase
        .channel(`presence-privacy:${viewerId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "friends" },
          () => {
            void refreshPrivacy();
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "server_members" },
          () => {
            void refreshPrivacy();
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "friend_nicknames" },
          () => {
            void refreshPrivacy();
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "blocked_users" },
          (payload) => {
            const row = (payload.new ?? payload.old) as {
              blocker_id?: string;
              blocked_id?: string;
            } | null;
            const otherId =
              row?.blocker_id === viewerId ? row.blocked_id : row?.blocker_id;
            if (otherId && watchedRef.current.has(otherId)) {
              upsert(otherId, {
                status: "offline",
                statusText: null,
                lastSeenAt: null,
              });
            }
            const ids = [...watchedRef.current];
            if (ids.length) void fetchUsers(ids);
          },
        )
        .subscribe((status) => {
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            remountPrivacy();
          }
        });
    }
    function remountPrivacy() {
      if (cancelled) return;
      void refreshPrivacy();
      const now = Date.now();
      if (now - lastResubscribeAt < 5_000) {
        if (remountTimer == null) {
          remountTimer = window.setTimeout(() => {
            remountTimer = null;
            remountPrivacy();
          }, 5_000 - (now - lastResubscribeAt));
        }
        return;
      }
      lastResubscribeAt = now;
      subscribePrivacy();
    }
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      remountPrivacy();
    }
    const subTimer = window.setTimeout(() => {
      if (cancelled) return;
      lastResubscribeAt = Date.now();
      subscribePrivacy();
    }, 900);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
      window.clearTimeout(subTimer);
      if (privacyRetryTimer != null) window.clearTimeout(privacyRetryTimer);
      if (remountTimer != null) window.clearTimeout(remountTimer);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      if (privacyChannel) void supabase.removeChannel(privacyChannel);
    };
  }, [user?.id, upsert, fetchUsers]);

  // One shared realtime channel for the whole app (deferred past critical boot).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let poll: number | null = null;
    const selfId = user.id;

    function onProfileUpdated() {
      watchedRef.current.add(selfId);
      void fetchUsers([selfId]);
    }

    const subTimer = window.setTimeout(() => {
      if (cancelled) return;
      channel = supabase
        .channel(`presence-feed:${user.id}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "profiles" },
          (payload) => {
            const row = payload.new as {
              id?: string;
              status?: string;
              status_text?: string | null;
              last_seen_at?: string | null;
            } | null;
            if (!row?.id) return;
            if (!watchedRef.current.has(row.id) && row.id !== user.id) return;
            watchedRef.current.add(row.id);
            const patch: Partial<{
              status: string;
              statusText: string | null;
              lastSeenAt: string | null;
            }> = {};
            // Never invent "offline" from a partial payload — that caused the flicker.
            if (Object.keys(patch).length) upsert(row.id, patch);
            void fetchUsers([row.id]);
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_activity" },
          (payload) => {
            const row = payload.new as UserActivityRow | null;
            const removed = payload.old as { user_id?: string } | null;
            const activityUserId = row?.user_id ?? removed?.user_id;
            if (!activityUserId) return;
            if (
              !watchedRef.current.has(activityUserId) &&
              activityUserId !== user.id
            ) {
              return;
            }
            watchedRef.current.add(activityUserId);
            // Friend rows are redacted by get_user_activities; never apply raw payloads.
            if (activityUserId !== user.id || !row) {
              void fetchUsers([activityUserId]);
              return;
            }
            if (!snapsRef.current.has(activityUserId)) {
              void fetchUsers([activityUserId]);
              return;
            }
            upsert(activityUserId, { activity: row });
          },
        )
        .subscribe();

      poll = window.setInterval(() => {
        const ids = [...watchedRef.current];
        if (ids.length) void fetchUsers(ids);
      }, POLL_MS);

      window.addEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(subTimer);
      if (poll != null) window.clearInterval(poll);
      window.removeEventListener(PROFILE_UPDATED_EVENT, onProfileUpdated);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [user?.id, upsert, fetchUsers]);

  const get = useCallback((userId: string) => {
    return snapsRef.current.get(userId) ?? null;
  }, []);

  const value = useMemo(
    () => ({ get, watch, watchMany, version }),
    [get, watch, watchMany, version],
  );

  return (
    <PresenceFeedContext.Provider value={value}>
      {children}
    </PresenceFeedContext.Provider>
  );
}

export function usePresenceFeed() {
  const value = useContext(PresenceFeedContext);
  if (!value) {
    throw new Error("usePresenceFeed must be used within PresenceFeedProvider");
  }
  return value;
}

export function useOptionalPresenceFeed() {
  return useContext(PresenceFeedContext);
}

/** Hook for a single user's live combined presence caption. */
export function useUserPresence(userId: string | null | undefined) {
  const feed = useOptionalPresenceFeed();
  const version = feed?.version ?? 0;

  useEffect(() => {
    if (userId && feed) feed.watch(userId);
  }, [userId, feed]);

  if (!userId || !feed) return null;
  // version read forces re-render when feed bumps
  void version;
  return feed.get(userId);
}
