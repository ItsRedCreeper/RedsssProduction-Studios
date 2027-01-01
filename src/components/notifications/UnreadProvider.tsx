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
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import {
  aggregateServerUnread,
  countUnreadPanelRows,
  isIndividualNotification,
  type AppNotification,
  type UnreadChannelRow,
  type UnreadDmRow,
  type UnreadSummary,
} from "@/lib/unread";
import {
  enqueueChannelReadWrite,
  enqueueDmReadWrite,
  saveChannelRead,
  saveDmRead,
} from "@/components/messenger/data";
import {
  publishReadSync,
  READ_SYNC_CHANNEL,
  READ_SYNC_EVENT,
  type ReadSyncPayload,
} from "@/lib/read-sync";
import { loadBlockedIds } from "@/lib/blocking";
import { loadIgnoredIds } from "@/lib/ignoring";
import { useInboundIgnoredUsers } from "@/hooks/useInboundIgnoredUsers";
import { playSound } from "@/lib/ui-sounds";

type UnreadContextValue = {
  loading: boolean;
  notifications: AppNotification[];
  channels: UnreadChannelRow[];
  dms: UnreadDmRow[];
  /** Message counts by channel id */
  channelCountById: Record<string, number>;
  /** Message counts by server id */
  serverCountById: Record<string, number>;
  /** Message counts by DM conversation id */
  dmCountById: Record<string, number>;
  totalDmUnread: number;
  /** Bell badge: individual unread notifs + aggregate rows with activity */
  bellCount: number;
  refresh: () => Promise<void>;
  markNotificationRead: (id: string, read?: boolean) => Promise<void>;
  markAllNotificationsRead: (extraChannelIds?: string[]) => Promise<void>;
  markChannelRead: (channelId: string, at?: string) => Promise<void>;
  markThreadRead: (threadId: string) => Promise<void>;
  releaseThreadRead: (threadId: string) => void;
  markDmRead: (conversationId: string, at?: string) => Promise<void>;
  markServerRead: (serverId: string, extraChannelIds?: string[]) => Promise<void>;
  setLocalUnreadChannels: (
    rows: { channelId: string; serverId: string }[],
  ) => void;
  deleteNotification: (id: string) => Promise<void>;
  deleteAllReadNotifications: () => Promise<void>;
  /** Abort an in-flight mark-read so mark-unread can keep the older cursor. */
  cancelChannelRead: (channelId: string) => void;
  /** Bump local last-activity so UI updates before RPC refresh */
  noteChannelActivity: (
    channelId: string,
    at: string,
    meta?: { serverId?: string; serverName?: string; channelName?: string },
  ) => void;
  noteDmActivity: (
    conversationId: string,
    at: string,
    meta?: {
      title?: string;
      avatarUrl?: string | null;
      isGroup?: boolean;
      groupName?: string | null;
    },
  ) => void;
};

const UnreadContext = createContext<UnreadContextValue | null>(null);

/** Drop mention/reply rows whose message is no longer readable (VIEW, history, block). */
async function recheckMentionVisibility(
  supabase: ReturnType<typeof createClient>,
  items: AppNotification[],
): Promise<AppNotification[]> {
  const channelMessageIds = new Set<string>();
  const dmMessageIds = new Set<string>();
  for (const item of items) {
    if (item.type !== "mention" && item.type !== "reply") continue;
    const meta = item.meta ?? {};
    const messageId =
      typeof meta.message_id === "string" ? meta.message_id : null;
    if (!messageId) continue;
    if (typeof meta.conversation_id === "string") dmMessageIds.add(messageId);
    else channelMessageIds.add(messageId);
  }
  if (channelMessageIds.size === 0 && dmMessageIds.size === 0) return items;

  const [channelRows, dmRows] = await Promise.all([
    channelMessageIds.size
      ? supabase
          .from("messages")
          .select("id")
          .in("id", [...channelMessageIds])
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
    dmMessageIds.size
      ? supabase
          .from("dm_messages")
          .select("id")
          .in("id", [...dmMessageIds])
      : Promise.resolve({ data: [] as { id: string }[], error: null }),
  ]);
  // Keep the inbox if the visibility check itself failed.
  if (channelRows.error || dmRows.error) return items;

  const visibleDmIds = new Set((dmRows.data ?? []).map((row) => row.id));
  if (visibleDmIds.size > 0) {
    const conversationIds = [
      ...new Set(
        items
          .filter((item) => {
            const meta = item.meta ?? {};
            return (
              typeof meta.message_id === "string" &&
              visibleDmIds.has(meta.message_id) &&
              typeof meta.conversation_id === "string"
            );
          })
          .map((item) => String(item.meta?.conversation_id)),
      ),
    ];
    if (conversationIds.length > 0) {
      const { data: auth } = await supabase.auth.getUser();
      const viewerId = auth.user?.id;
      if (!viewerId) return items;
      const { data: parts, error: partsError } = await supabase
        .from("dm_participants")
        .select("conversation_id, hidden")
        .eq("user_id", viewerId)
        .in("conversation_id", conversationIds);
      if (partsError) return items;
      const openIds = new Set(
        (parts ?? [])
          .filter((row) => row.hidden !== true)
          .map((row) => row.conversation_id),
      );
      for (const item of items) {
        const meta = item.meta ?? {};
        if (
          typeof meta.message_id === "string" &&
          visibleDmIds.has(meta.message_id) &&
          typeof meta.conversation_id === "string" &&
          !openIds.has(meta.conversation_id)
        ) {
          visibleDmIds.delete(meta.message_id);
        }
      }
    }
  }
  const visible = new Set<string>([
    ...((channelRows.data ?? []).map((row) => row.id)),
    ...visibleDmIds,
  ]);
  const staleIds: string[] = [];
  const kept = items.filter((item) => {
    if (item.type !== "mention" && item.type !== "reply") return true;
    const meta = item.meta ?? {};
    const messageId =
      typeof meta.message_id === "string" ? meta.message_id : null;
    if (!messageId || visible.has(messageId)) return true;
    staleIds.push(item.id);
    return false;
  });
  if (staleIds.length > 0) {
    void supabase.from("notifications").delete().in("id", staleIds);
  }
  return kept;
}

export function UnreadProvider({ children }: { children: ReactNode }) {
  const { user } = useCurrentProfile();
  const { inboundIgnoredIds, inboundIgnoreReady } = useInboundIgnoredUsers();
  const inboundIgnoredKey = inboundIgnoredIds.join(",");
  const [loading, setLoading] = useState(true);
  const inboxLoadedOnceRef = useRef(false);
  const [feedEpoch, setFeedEpoch] = useState(0);
  const lastFeedResubscribeAt = useRef(0);
  const feedResubTimer = useRef<number | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const notificationsRef = useRef<AppNotification[]>(notifications);
  notificationsRef.current = notifications;
  const [channels, setChannels] = useState<UnreadChannelRow[]>([]);
  const [dms, setDms] = useState<UnreadDmRow[]>([]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRequestRef = useRef(0);
  const activitySeqRef = useRef(0);
  const channelReadGenRef = useRef(new Map<string, number>());
  /** Optimistic read watermarks — refresh must not revive older badges. */
  const pendingChannelReadsRef = useRef(new Map<string, string>());
  const pendingDmReadsRef = useRef(new Map<string, string>());
  /** Separate client-clock-clamped cutoff for filtering refreshed notifications only. */
  const pendingChannelNotifCutoffRef = useRef(new Map<string, string>());
  const pendingDmNotifCutoffRef = useRef(new Map<string, string>());
  const pendingThreadReadsRef = useRef(new Set<string>());
  const pendingThreadNotifCutoffRef = useRef(new Map<string, string>());
  const localUnreadChannelsRef = useRef<
    { channelId: string; serverId: string }[]
  >([]);

  useEffect(() => {
    pendingChannelReadsRef.current.clear();
    pendingDmReadsRef.current.clear();
    pendingChannelNotifCutoffRef.current.clear();
    pendingDmNotifCutoffRef.current.clear();
    pendingThreadReadsRef.current.clear();
    pendingThreadNotifCutoffRef.current.clear();
  }, [user?.id]);

  const refresh = useCallback(async () => {
    if (!user) {
      setNotifications([]);
      setChannels([]);
      setDms([]);
      inboxLoadedOnceRef.current = false;
      setLoading(false);
      return;
    }
    const requestId = ++refreshRequestRef.current;
    const activityAtStart = activitySeqRef.current;
    const supabase = createClient();
    // No read inbox — drop any leftover read rows, then load unread only.
    void supabase
      .from("notifications")
      .delete()
      .eq("user_id", user.id)
      .eq("read", true);
    const [notifs, summary] = await Promise.all([
      supabase
        .from("notifications")
        .select("*")
        .eq("user_id", user.id)
        .eq("read", false)
        .order("created_at", { ascending: false })
        .limit(80),
      supabase.rpc("get_unread_summary"),
    ]);
    if (requestId !== refreshRequestRef.current) return;
    if (activitySeqRef.current !== activityAtStart) {
      void refresh();
      return;
    }
    const [blocked, ignored, inbound, inboundIgnored] = await Promise.all([
      loadBlockedIds(),
      loadIgnoredIds(),
      createClient()
        .from("blocked_users")
        .select("blocker_id")
        .eq("blocked_id", user.id),
      createClient().rpc("list_inbound_ignorers"),
    ]);
    if (requestId !== refreshRequestRef.current) return;
    if (blocked.error || ignored.error || inbound.error || inboundIgnored.error) {
      if (!inboxLoadedOnceRef.current) setLoading(true);
      else setLoading(false);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        void refresh();
      }, 1000);
      return;
    }
    const inboundIgnoredIds = new Set(
      Array.isArray(inboundIgnored.data) ? inboundIgnored.data : [],
    );
    const hideActors = new Set([
      ...blocked.ids,
      ...ignored.ids,
      ...((inbound.data ?? []).map((row) => row.blocker_id)),
    ]);
    const rawNotifs = (notifs.data as AppNotification[] | null) ?? [];
    const dmConversationIds = [
      ...new Set(
        rawNotifs
          .map((item) =>
            typeof item.meta?.conversation_id === "string"
              ? item.meta.conversation_id
              : null,
          )
          .filter((id): id is string => !!id),
      ),
    ];
    const groupConversationIds = new Set<string>();
    if (dmConversationIds.length > 0) {
      const { data: convoRows } = await createClient()
        .from("dm_conversations")
        .select("id, is_group")
        .in("id", dmConversationIds);
      for (const row of convoRows ?? []) {
        if (row.is_group) groupConversationIds.add(row.id);
      }
    }
    const nextNotifs = rawNotifs.filter((item) => {
      const actor =
        (typeof item.meta?.actor_id === "string" && item.meta.actor_id) ||
        (typeof item.meta?.from_user_id === "string" &&
          item.meta.from_user_id) ||
        (typeof item.meta?.author_id === "string" && item.meta.author_id) ||
        null;
      if (!actor) return true;
      if (hideActors.has(actor)) return false;
      if (!inboundIgnoredIds.has(actor)) return true;
      if (item.type !== "mention" && item.type !== "reply") return false;
      const conversationId =
        typeof item.meta?.conversation_id === "string"
          ? item.meta.conversation_id
          : null;
      if (!conversationId) return true;
      return groupConversationIds.has(conversationId);
    });
    if (notifs.error) {
      if (!inboxLoadedOnceRef.current) setLoading(true);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        void refresh();
      }, 1000);
    } else {
      const filteredNotifs = nextNotifs.filter((item) => {
        const meta = item.meta ?? {};
        const threadId =
          typeof meta.thread_id === "string" ? meta.thread_id : null;
        if (threadId && pendingThreadReadsRef.current.has(threadId)) {
          const cutoff = pendingThreadNotifCutoffRef.current.get(threadId);
          if (!cutoff || item.created_at <= cutoff) return false;
        }
        const chId = typeof meta.channel_id === "string" ? meta.channel_id : null;
        // Channel mark-read leaves thread mention/reply rows. The watermark
        // must not hide those rows on the next inbox refresh.
        if (chId && !threadId) {
          const c1 = pendingChannelNotifCutoffRef.current.get(chId);
          const c2 = pendingChannelReadsRef.current.get(chId);
          const wm = c1 && c2 ? (c1 > c2 ? c1 : c2) : (c1 ?? c2);
          if (wm && item.created_at <= wm) return false;
        }
        const convId =
          typeof meta.conversation_id === "string" ? meta.conversation_id : null;
        if (convId) {
          const d1 = pendingDmNotifCutoffRef.current.get(convId);
          const d2 = pendingDmReadsRef.current.get(convId);
          const wm = d1 && d2 ? (d1 > d2 ? d1 : d2) : (d1 ?? d2);
          if (wm && item.created_at <= wm) return false;
        }
        return true;
      });
      const visibleNotifs = await recheckMentionVisibility(
        supabase,
        filteredNotifs,
      );
      if (requestId !== refreshRequestRef.current) return;
      setNotifications(visibleNotifs);
      inboxLoadedOnceRef.current = true;
    }
    let raw = summary.data as UnreadSummary | string | null;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw) as UnreadSummary;
      } catch {
        raw = null;
      }
    }
    if (summary.error) {
      // Keep previous unread counts on transient RPC errors instead of wiping badges.
      setLoading(false);
      return;
    }
    if (activitySeqRef.current !== activityAtStart) {
      void refresh();
      return;
    }
    const nextChannels = Array.isArray(raw?.channels) ? raw!.channels : [];
    const nextDms = Array.isArray(raw?.dms) ? raw!.dms : [];
    setChannels(
      nextChannels.filter((row) => {
        const pending = pendingChannelReadsRef.current.get(row.channel_id);
        if (!pending) return true;
        // Keep watermark until a strictly newer message arrives.
        if (Date.parse(pending) >= Date.parse(row.latest_at)) {
          return false;
        }
        pendingChannelReadsRef.current.delete(row.channel_id);
        return true;
      }),
    );
    setDms(
      nextDms.filter((row) => {
        if (
          !row.is_group &&
          row.other_user_id &&
          inboundIgnoredIds.has(row.other_user_id)
        ) {
          return false;
        }
        const pending = pendingDmReadsRef.current.get(row.conversation_id);
        if (!pending) return true;
        if (Date.parse(pending) >= Date.parse(row.latest_at)) {
          return false;
        }
        pendingDmReadsRef.current.delete(row.conversation_id);
        return true;
      }),
    );
    setLoading(false);
  }, [user]);

  const scheduleRefresh = useCallback((delayMs = 120) => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      void refresh();
    }, delayMs);
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!user || !inboundIgnoreReady) return;
    void refresh();
  }, [user, inboundIgnoreReady, inboundIgnoredKey, refresh]);

  useEffect(() => {
    function onOnline() {
      void refresh();
      setFeedEpoch((n) => n + 1);
    }
    function onVisible() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      void refresh();
      const now = Date.now();
      const elapsed = now - lastFeedResubscribeAt.current;
      if (elapsed < 5_000) {
        if (feedResubTimer.current == null) {
          feedResubTimer.current = window.setTimeout(() => {
            feedResubTimer.current = null;
            lastFeedResubscribeAt.current = Date.now();
            setFeedEpoch((n) => n + 1);
          }, 5_000 - elapsed);
        }
        return;
      }
      lastFeedResubscribeAt.current = now;
      setFeedEpoch((n) => n + 1);
    }
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      if (feedResubTimer.current != null) {
        window.clearTimeout(feedResubTimer.current);
        feedResubTimer.current = null;
      }
    };
  }, [refresh]);

  // Without READ_MESSAGE_HISTORY, channel rows older than a minute stop being
  // readable. Aging writes no realtime event, so the bell has to recheck.
  useEffect(() => {
    if (!user) return;
    const hasChannelInbox =
      channels.length > 0 ||
      notifications.some((item) => {
        if (item.type !== "mention" && item.type !== "reply") return false;
        const meta = item.meta ?? {};
        return (
          typeof meta.channel_id === "string" &&
          typeof meta.conversation_id !== "string"
        );
      });
    if (!hasChannelInbox) return;
    const timer = window.setInterval(() => {
      void refresh();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [user, channels.length, notifications, refresh]);

  // Other tabs / MessengerShell publish read-sync — apply locally so bell
  // stays in sync with sidebar without waiting on realtime.
  useEffect(() => {
    if (!user) return;

    function apply(payload: ReadSyncPayload) {
      // Manual mark-unread only refreshes summary later — never wipe bell rows.
      if (payload.type === "channel-unread") {
        pendingChannelReadsRef.current.delete(payload.channelId);
        pendingChannelNotifCutoffRef.current.delete(payload.channelId);
        return;
      }
      if (payload.type === "channel") {
        pendingChannelReadsRef.current.set(payload.channelId, payload.at);
        pendingChannelNotifCutoffRef.current.set(payload.channelId, payload.at);
        setChannels((prev) =>
          prev.filter((row) => row.channel_id !== payload.channelId),
        );
        setNotifications((prev) =>
          prev.filter((item) => {
            const meta = item.meta ?? {};
            if (meta.thread_id) return true;
            return !(
              meta.channel_id === payload.channelId ||
              item.link?.includes(payload.channelId)
            );
          }),
        );
        return;
      }
      if (payload.type === "dm") {
        pendingDmReadsRef.current.set(payload.conversationId, payload.at);
        pendingDmNotifCutoffRef.current.set(payload.conversationId, payload.at);
        setDms((prev) =>
          prev.filter((row) => row.conversation_id !== payload.conversationId),
        );
        setNotifications((prev) =>
          prev.filter((item) => {
            return !(
              item.meta?.conversation_id === payload.conversationId ||
              item.link?.includes(payload.conversationId)
            );
          }),
        );
        return;
      }
      if (payload.type === "mark-all") {
        for (const id of payload.channelIds) {
          pendingChannelReadsRef.current.set(id, payload.at);
          pendingChannelNotifCutoffRef.current.set(id, payload.at);
        }
        for (const id of payload.dmIds) {
          pendingDmReadsRef.current.set(id, payload.at);
          pendingDmNotifCutoffRef.current.set(id, payload.at);
        }
        setChannels([]);
        setDms([]);
        setNotifications([]);
      }
    }

    function onWindow(event: Event) {
      const detail = (event as CustomEvent<ReadSyncPayload>).detail;
      if (detail) apply(detail);
    }
    window.addEventListener(READ_SYNC_EVENT, onWindow);
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(READ_SYNC_CHANNEL);
      bc.onmessage = (event) => {
        if (event.data) apply(event.data as ReadSyncPayload);
      };
    } catch {
      /* BroadcastChannel unavailable */
    }
    return () => {
      window.removeEventListener(READ_SYNC_EVENT, onWindow);
      try {
        bc?.close();
      } catch {
        /* ignore */
      }
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`unread-feed:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as AppNotification;
            const actor =
              (typeof row.meta?.actor_id === "string" && row.meta.actor_id) ||
              (typeof row.meta?.from_user_id === "string" &&
                row.meta.from_user_id) ||
              (typeof row.meta?.author_id === "string" && row.meta.author_id) ||
              null;
            // Match refresh filtering — don't ding for blocked/ignored actors.
            void (async () => {
              if (actor) {
                const [blocked, ignored, inbound, inboundIgnored] =
                  await Promise.all([
                    loadBlockedIds(),
                    loadIgnoredIds(),
                    createClient()
                      .from("blocked_users")
                      .select("blocker_id")
                      .eq("blocked_id", user.id),
                    createClient().rpc("list_inbound_ignorers"),
                  ]);
                if (
                  blocked.error ||
                  ignored.error ||
                  inbound.error ||
                  inboundIgnored.error
                ) {
                  return;
                }
                const inboundIgnoredIds = Array.isArray(inboundIgnored.data)
                  ? inboundIgnored.data
                  : [];
                if (
                  blocked.ids.includes(actor) ||
                  ignored.ids.includes(actor) ||
                  (inbound.data ?? []).some((row) => row.blocker_id === actor)
                ) {
                  return;
                }
                if (inboundIgnoredIds.includes(actor)) {
                  if (row.type !== "mention" && row.type !== "reply") return;
                  const conversationId =
                    typeof row.meta?.conversation_id === "string"
                      ? row.meta.conversation_id
                      : null;
                  if (!conversationId) {
                    /* channel mention/reply stays audible */
                  } else {
                    const { data: convo } = await createClient()
                      .from("dm_conversations")
                      .select("is_group")
                      .eq("id", conversationId)
                      .maybeSingle();
                    if (!convo?.is_group) return;
                  }
                }
              }
              if (row.type === "mention" || row.type === "reply") {
                playSound("mention");
              } else if (isIndividualNotification(row.type)) {
                playSound("notification");
              }
            })();
          }
          scheduleRefresh();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "user_channel_reads",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as {
            channel_id?: string;
            last_read_at?: string;
          } | null;
          // Another device marked unread: drop the local read watermark so
          // refresh does not hide the restored summary row.
          if (row?.channel_id && row.last_read_at) {
            const pending = pendingChannelReadsRef.current.get(row.channel_id);
            if (pending && Date.parse(row.last_read_at) < Date.parse(pending)) {
              pendingChannelReadsRef.current.delete(row.channel_id);
              pendingChannelNotifCutoffRef.current.delete(row.channel_id);
            }
          }
          scheduleRefresh();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "user_dm_reads",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as {
            conversation_id?: string;
            last_read_at?: string;
          } | null;
          if (row?.conversation_id && row.last_read_at) {
            const pending = pendingDmReadsRef.current.get(row.conversation_id);
            if (
              pending &&
              Date.parse(row.last_read_at) < Date.parse(pending)
            ) {
              pendingDmReadsRef.current.delete(row.conversation_id);
              pendingDmNotifCutoffRef.current.delete(row.conversation_id);
            }
          }
          scheduleRefresh();
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        // Busy servers fire many INSERTs — coalesce harder than read-state sync.
        () => scheduleRefresh(600),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_messages" },
        () => scheduleRefresh(600),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages" },
        () => scheduleRefresh(600),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dm_messages" },
        () => scheduleRefresh(600),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "server_members" },
        () => scheduleRefresh(400),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "blocked_users" },
        () => scheduleRefresh(200),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ignored_users" },
        () => scheduleRefresh(200),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "member_roles" },
        () => scheduleRefresh(400),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "roles" },
        () => scheduleRefresh(400),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channels" },
        () => scheduleRefresh(400),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channel_categories" },
        () => scheduleRefresh(400),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dm_participants" },
        () => scheduleRefresh(400),
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refresh();
          const now = Date.now();
          const elapsed = now - lastFeedResubscribeAt.current;
          if (elapsed < 5_000) {
            if (feedResubTimer.current == null) {
              feedResubTimer.current = window.setTimeout(() => {
                feedResubTimer.current = null;
                lastFeedResubscribeAt.current = Date.now();
                setFeedEpoch((n) => n + 1);
              }, 5_000 - elapsed);
            }
            return;
          }
          lastFeedResubscribeAt.current = now;
          setFeedEpoch((n) => n + 1);
        }
      });
    return () => {
      void supabase.removeChannel(channel);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (feedResubTimer.current != null) {
        window.clearTimeout(feedResubTimer.current);
        feedResubTimer.current = null;
      }
    };
  }, [user, scheduleRefresh, feedEpoch]);

  const channelCountById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of channels) map[row.channel_id] = row.unread_count;
    return map;
  }, [channels]);

  const serverCountById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of aggregateServerUnread(channels)) {
      map[row.serverId] = row.count;
    }
    return map;
  }, [channels]);

  const dmCountById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of dms) map[row.conversation_id] = row.unread_count;
    return map;
  }, [dms]);

  const totalDmUnread = useMemo(
    () => dms.reduce((sum, row) => sum + row.unread_count, 0),
    [dms],
  );

  const bellCount = useMemo(
    () => countUnreadPanelRows({ notifications, channels, dms }).total,
    [notifications, channels, dms],
  );

  const markNotificationRead = useCallback(
    async (id: string, read = true) => {
      // Read notifications are removed — there is no read inbox.
      if (!read) return;
      setNotifications((prev) => prev.filter((item) => item.id !== id));
      const supabase = createClient();
      await supabase.from("notifications").delete().eq("id", id);
    },
    [],
  );

  const setLocalUnreadChannels = useCallback(
    (rows: { channelId: string; serverId: string }[]) => {
      localUnreadChannelsRef.current = rows;
    },
    [],
  );

  const markAllNotificationsRead = useCallback(async (extraChannelIds?: string[]) => {
    if (!user) return;
    const cutoff = new Date().toISOString();
    setNotifications((prev) => prev.filter((item) => item.created_at > cutoff));
    // Also clear message unread by advancing reads to max(now, latest_at) for all unread channels/dms
    let now = cutoff;
    for (const c of channels) {
      if (c.latest_at && c.latest_at > now) now = c.latest_at;
    }
    for (const d of dms) {
      if (d.latest_at && d.latest_at > now) now = d.latest_at;
    }
    const channelIds = [
      ...new Set([
        ...channels.map((c) => c.channel_id),
        ...localUnreadChannelsRef.current.map((row) => row.channelId),
        ...(extraChannelIds ?? []),
      ]),
    ];
    const dmIds = [...new Set(dms.map((d) => d.conversation_id))];
    setChannels([]);
    setDms([]);
    for (const id of channelIds) {
      pendingChannelReadsRef.current.set(id, now);
      pendingChannelNotifCutoffRef.current.set(id, now);
    }
    for (const id of dmIds) {
      pendingDmReadsRef.current.set(id, now);
      pendingDmNotifCutoffRef.current.set(id, now);
    }
    const saveErrors = await Promise.all([
      ...channelIds.map((id) => {
        const gen = channelReadGenRef.current.get(id) ?? 0;
        return enqueueChannelReadWrite(id, async () => {
          if ((channelReadGenRef.current.get(id) ?? 0) !== gen) return null;
          return saveChannelRead(user.id, id, now);
        });
      }),
      ...dmIds.map((id) =>
        enqueueDmReadWrite(id, () => saveDmRead(user.id, id, now)),
      ),
    ]);
    if (saveErrors.some((error) => !!error)) {
      for (const id of channelIds) {
        pendingChannelReadsRef.current.delete(id);
        pendingChannelNotifCutoffRef.current.delete(id);
      }
      for (const id of dmIds) {
        pendingDmReadsRef.current.delete(id);
        pendingDmNotifCutoffRef.current.delete(id);
      }
      void refresh();
      return;
    }
    publishReadSync({ type: "mark-all", at: now, channelIds, dmIds });
    const supabase = createClient();
    await supabase
      .from("notifications")
      .delete()
      .eq("user_id", user.id)
      .lte("created_at", cutoff);
    void refresh();
  }, [user, channels, dms, refresh]);

  const cancelChannelRead = useCallback((channelId: string) => {
    channelReadGenRef.current.set(
      channelId,
      (channelReadGenRef.current.get(channelId) ?? 0) + 1,
    );
    pendingChannelReadsRef.current.delete(channelId);
    pendingChannelNotifCutoffRef.current.delete(channelId);
  }, []);

  const markChannelRead = useCallback(
    async (channelId: string, at?: string) => {
      if (!user) return;
      const gen = channelReadGenRef.current.get(channelId) ?? 0;
      const nowIso = new Date().toISOString();
      const rowLatest = channels.find((r) => r.channel_id === channelId)?.latest_at;
      const when = at ?? (rowLatest && rowLatest > nowIso ? rowLatest : nowIso);
      const sweepCutoff = when > nowIso ? when : nowIso;
      const matchingNotifIds = notificationsRef.current
        .filter((item) => {
          const meta = item.meta ?? {};
          if (meta.thread_id) return false;
          return meta.channel_id === channelId || !!item.link?.includes(channelId);
        })
        .map((item) => item.id);
      pendingChannelReadsRef.current.set(channelId, when);
      pendingChannelNotifCutoffRef.current.set(channelId, sweepCutoff);
      setChannels((prev) => prev.filter((row) => row.channel_id !== channelId));
      // Remove from local state before publishReadSync (which fires synchronously).
      // Delete exact loaded IDs (triggers insert notifications 100-700ms after message
      // created_at, so <= when alone misses them), then sweep older unloaded rows.
      setNotifications((prev) =>
        prev.filter((item) => {
          const meta = item.meta ?? {};
          if (meta.thread_id) return true;
          return meta.channel_id !== channelId && !item.link?.includes(channelId);
        }),
      );
      if ((channelReadGenRef.current.get(channelId) ?? 0) !== gen) return;
      const saveError = await enqueueChannelReadWrite(channelId, () =>
        saveChannelRead(user.id, channelId, when),
      );
      if ((channelReadGenRef.current.get(channelId) ?? 0) !== gen) return;
      if (saveError) {
        pendingChannelReadsRef.current.delete(channelId);
        pendingChannelNotifCutoffRef.current.delete(channelId);
        void refresh();
        return;
      }
      publishReadSync({ type: "channel", channelId, at: when });
      if ((channelReadGenRef.current.get(channelId) ?? 0) !== gen) return;
      const supabase = createClient();
      const deletes: PromiseLike<unknown>[] = [
        supabase
          .from("notifications")
          .delete()
          .eq("user_id", user.id)
          .filter("meta->>channel_id", "eq", channelId)
          .filter("meta->>thread_id", "is", null)
          .lte("created_at", sweepCutoff),
      ];
      if (matchingNotifIds.length > 0) {
        deletes.push(
          supabase
            .from("notifications")
            .delete()
            .eq("user_id", user.id)
            .in("id", matchingNotifIds),
        );
      }
      await Promise.all(deletes);
    },
    [user, channels],
  );

  const markThreadRead = useCallback(
    async (threadId: string) => {
      if (!user || !threadId) return;
      const nowIso = new Date().toISOString();
      const matching = notificationsRef.current.filter(
        (item) => item.meta?.thread_id === threadId,
      );
      const latest = matching.reduce(
        (max, item) => (item.created_at > max ? item.created_at : max),
        nowIso,
      );
      const cutoff = latest > nowIso ? latest : nowIso;
      pendingThreadReadsRef.current.add(threadId);
      pendingThreadNotifCutoffRef.current.set(threadId, cutoff);
      const ids = matching.map((item) => item.id);
      setNotifications((prev) => {
        if (!prev.some((item) => item.meta?.thread_id === threadId)) {
          return prev;
        }
        return prev.filter((item) => item.meta?.thread_id !== threadId);
      });
      const supabase = createClient();
      const deletes: PromiseLike<unknown>[] = [
        supabase
          .from("notifications")
          .delete()
          .eq("user_id", user.id)
          .filter("meta->>thread_id", "eq", threadId)
          .lte("created_at", cutoff),
      ];
      if (ids.length > 0) {
        deletes.push(
          supabase.from("notifications").delete().eq("user_id", user.id).in("id", ids),
        );
      }
      await Promise.all(deletes);
    },
    [user],
  );

  const releaseThreadRead = useCallback((threadId: string) => {
    pendingThreadReadsRef.current.delete(threadId);
    pendingThreadNotifCutoffRef.current.delete(threadId);
  }, []);

  const markDmRead = useCallback(
    async (conversationId: string, at?: string) => {
      if (!user) return;
      const nowIso = new Date().toISOString();
      const rowLatest = dms.find((r) => r.conversation_id === conversationId)?.latest_at;
      const when = at ?? (rowLatest && rowLatest > nowIso ? rowLatest : nowIso);
      const sweepCutoff = when > nowIso ? when : nowIso;
      const matchingNotifIds = notificationsRef.current
        .filter(
          (item) =>
            item.meta?.conversation_id === conversationId ||
            !!item.link?.includes(conversationId),
        )
        .map((item) => item.id);
      pendingDmReadsRef.current.set(conversationId, when);
      pendingDmNotifCutoffRef.current.set(conversationId, sweepCutoff);
      setDms((prev) =>
        prev.filter((row) => row.conversation_id !== conversationId),
      );
      setNotifications((prev) =>
        prev.filter(
          (item) =>
            item.meta?.conversation_id !== conversationId &&
            !item.link?.includes(conversationId),
        ),
      );
      const saveError = await enqueueDmReadWrite(conversationId, () =>
        saveDmRead(user.id, conversationId, when),
      );
      if (saveError) {
        pendingDmReadsRef.current.delete(conversationId);
        pendingDmNotifCutoffRef.current.delete(conversationId);
        void refresh();
        return;
      }
      publishReadSync({ type: "dm", conversationId, at: when });
      const supabase = createClient();
      const deletes: PromiseLike<unknown>[] = [
        supabase
          .from("notifications")
          .delete()
          .eq("user_id", user.id)
          .filter("meta->>conversation_id", "eq", conversationId)
          .lte("created_at", sweepCutoff),
      ];
      if (matchingNotifIds.length > 0) {
        deletes.push(
          supabase
            .from("notifications")
            .delete()
            .eq("user_id", user.id)
            .in("id", matchingNotifIds),
        );
      }
      await Promise.all(deletes);
    },
    [user, dms],
  );

  const markServerRead = useCallback(
    async (serverId: string, extraChannelIds?: string[]) => {
      if (!user) return;
      const nowIso = new Date().toISOString();
      const serverChannels = channels.filter((c) => c.server_id === serverId);
      let now = nowIso;
      for (const c of serverChannels) {
        if (c.latest_at && c.latest_at > now) now = c.latest_at;
      }
      const ids = [
        ...new Set([
          ...serverChannels.map((c) => c.channel_id),
          ...localUnreadChannelsRef.current
            .filter((row) => row.serverId === serverId)
            .map((row) => row.channelId),
          ...(extraChannelIds ?? []),
        ]),
      ];
      const matchingNotifIds = notificationsRef.current
        .filter((item) => {
          const meta = item.meta ?? {};
          if (meta.thread_id) return false;
          return (
            meta.server_id === serverId ||
            !!item.link?.includes(`/channels/${serverId}/`)
          );
        })
        .map((item) => item.id);
      for (const id of ids) {
        pendingChannelReadsRef.current.set(id, now);
        pendingChannelNotifCutoffRef.current.set(id, now);
      }
      setChannels((prev) => prev.filter((c) => c.server_id !== serverId));
      setNotifications((prev) =>
        prev.filter((item) => {
          const meta = item.meta ?? {};
          if (meta.thread_id) return true;
          return (
            meta.server_id !== serverId &&
            !item.link?.includes(`/channels/${serverId}/`)
          );
        }),
      );
      const saveErrors = await Promise.all(
        ids.map((id) => {
          const gen = channelReadGenRef.current.get(id) ?? 0;
          return enqueueChannelReadWrite(id, async () => {
            if ((channelReadGenRef.current.get(id) ?? 0) !== gen) return null;
            return saveChannelRead(user.id, id, now);
          });
        }),
      );
      if (saveErrors.some((error) => !!error)) {
        for (const id of ids) {
          pendingChannelReadsRef.current.delete(id);
          pendingChannelNotifCutoffRef.current.delete(id);
        }
        void refresh();
        return;
      }
      for (const id of ids) {
        publishReadSync({ type: "channel", channelId: id, at: now });
      }
      const supabase = createClient();
      const deletes: PromiseLike<unknown>[] = [
        supabase
          .from("notifications")
          .delete()
          .eq("user_id", user.id)
          .filter("meta->>server_id", "eq", serverId)
          .filter("meta->>thread_id", "is", null)
          .lte("created_at", now),
      ];
      if (matchingNotifIds.length > 0) {
        deletes.push(
          supabase
            .from("notifications")
            .delete()
            .eq("user_id", user.id)
            .in("id", matchingNotifIds),
        );
      }
      await Promise.all(deletes);
    },
    [user, channels],
  );

  const noteChannelActivity = useCallback(
    (
      channelId: string,
      at: string,
      meta?: { serverId?: string; serverName?: string; channelName?: string },
    ) => {
      const pending = pendingChannelReadsRef.current.get(channelId);
      if (pending && Date.parse(pending) >= Date.parse(at)) return;
      activitySeqRef.current += 1;
      setChannels((prev) => {
        const idx = prev.findIndex((row) => row.channel_id === channelId);
        if (idx >= 0) {
          const next = [...prev];
          const row = next[idx]!;
          next[idx] = {
            ...row,
            unread_count: row.unread_count + 1,
            latest_at: at,
          };
          return next.sort(
            (a, b) => Date.parse(b.latest_at) - Date.parse(a.latest_at),
          );
        }
        if (!meta?.serverId) return prev;
        return [
          {
            channel_id: channelId,
            server_id: meta.serverId,
            channel_name: meta.channelName ?? "channel",
            server_name: meta.serverName ?? "Server",
            server_icon: null,
            unread_count: 1,
            latest_at: at,
          },
          ...prev,
        ];
      });
      scheduleRefresh();
    },
    [scheduleRefresh],
  );

  const noteDmActivity = useCallback(
    (
      conversationId: string,
      at: string,
      meta?: {
        title?: string;
        avatarUrl?: string | null;
        isGroup?: boolean;
        groupName?: string | null;
      },
    ) => {
      const pending = pendingDmReadsRef.current.get(conversationId);
      if (pending && Date.parse(pending) >= Date.parse(at)) return;
      activitySeqRef.current += 1;
      setDms((prev) => {
        const idx = prev.findIndex(
          (row) => row.conversation_id === conversationId,
        );
        if (idx >= 0) {
          const next = [...prev];
          const row = next[idx]!;
          next[idx] = {
            ...row,
            unread_count: row.unread_count + 1,
            latest_at: at,
          };
          return next.sort(
            (a, b) => Date.parse(b.latest_at) - Date.parse(a.latest_at),
          );
        }
        return [
          {
            conversation_id: conversationId,
            is_group: !!meta?.isGroup,
            group_name: meta?.isGroup
              ? (meta.groupName ?? meta.title ?? "Group DM")
              : null,
            unread_count: 1,
            latest_at: at,
            other_user_id: null,
            other_username: meta?.isGroup
              ? null
              : (meta?.title ?? "Direct Message"),
            other_avatar_url: meta?.isGroup ? null : (meta?.avatarUrl ?? null),
          },
          ...prev,
        ];
      });
      scheduleRefresh();
    },
    [scheduleRefresh],
  );

  const deleteNotification = useCallback(async (id: string) => {
    setNotifications((prev) => prev.filter((item) => item.id !== id));
    const supabase = createClient();
    await supabase.from("notifications").delete().eq("id", id);
  }, []);

  const deleteAllReadNotifications = useCallback(async () => {
    if (!user) return;
    // Legacy: read inbox removed — purge any leftover read rows.
    const supabase = createClient();
    await supabase
      .from("notifications")
      .delete()
      .eq("user_id", user.id)
      .eq("read", true);
  }, [user]);

  const value = useMemo<UnreadContextValue>(
    () => ({
      loading,
      notifications,
      channels,
      dms,
      channelCountById,
      serverCountById,
      dmCountById,
      totalDmUnread,
      bellCount,
      refresh,
      markNotificationRead,
      markAllNotificationsRead,
      markChannelRead,
      markThreadRead,
      releaseThreadRead,
      cancelChannelRead,
      markDmRead,
      markServerRead,
      setLocalUnreadChannels,
      deleteNotification,
      deleteAllReadNotifications,
      noteChannelActivity,
      noteDmActivity,
    }),
    [
      loading,
      notifications,
      channels,
      dms,
      channelCountById,
      serverCountById,
      dmCountById,
      totalDmUnread,
      bellCount,
      refresh,
      markNotificationRead,
      markAllNotificationsRead,
      markChannelRead,
      markThreadRead,
      releaseThreadRead,
      cancelChannelRead,
      markDmRead,
      markServerRead,
      setLocalUnreadChannels,
      deleteNotification,
      deleteAllReadNotifications,
      noteChannelActivity,
      noteDmActivity,
    ],
  );

  return (
    <UnreadContext.Provider value={value}>{children}</UnreadContext.Provider>
  );
}

export function useUnread() {
  const ctx = useContext(UnreadContext);
  if (!ctx) {
    throw new Error("useUnread must be used within UnreadProvider");
  }
  return ctx;
}

export function useOptionalUnread() {
  return useContext(UnreadContext);
}
