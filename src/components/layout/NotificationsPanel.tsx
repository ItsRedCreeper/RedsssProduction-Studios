"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  Bell,
  Check,
  CheckCheck,
  AtSign,
  Reply,
  Trash2,
  X,
} from "lucide-react";
import { HoverTip } from "@/components/ui/HoverTip";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { serverAssetSrc } from "@/lib/server-asset";
import { useOptionalUnread } from "@/components/notifications/UnreadProvider";
import {
  aggregateServerUnread,
  formatUnreadCount,
  isIndividualNotification,
  type AppNotification,
} from "@/lib/unread";
import {
  messengerChannelPath,
  messengerDmPath,
} from "@/lib/messenger-routes";
import { avatarLetter } from "@/lib/avatar";
import { createClient } from "@/lib/supabase/client";
import { toColonEmojiText } from "@/lib/emoji";
import { redactSpoilers } from "@/lib/mentions";
import { loadBlockedIds } from "@/lib/blocking";
import { loadIgnoredIds } from "@/lib/ignoring";

function isFriendNotification(type: string) {
  return type.startsWith("friend");
}

function friendActorFromNotification(item: AppNotification): {
  name: string;
  avatarUrl: string | null;
} {
  const meta = item.meta ?? {};
  const metaName =
    typeof meta.actor_name === "string" ? meta.actor_name.trim() : "";
  const metaAvatar =
    typeof meta.actor_avatar_url === "string" ? meta.actor_avatar_url : null;
  if (metaName) {
    return { name: metaName, avatarUrl: metaAvatar };
  }
  const parsed = item.title.match(
    /^(.+?) (sent you a friend request|sent a friend request|accepted your friend request|declined your friend request|removed you as a friend)/i,
  );
  return { name: parsed?.[1]?.trim() || "Someone", avatarUrl: null };
}

function notificationBodyText(item: AppNotification): string | null {
  if (!item.body) return null;
  if (isFriendNotification(item.type)) return null;
  return redactSpoilers(toColonEmojiText(item.body));
}

type FriendsOpenTab = "friends" | "pending" | "add" | "blocked";

type NotificationsPanelProps = {
  open: boolean;
  onClose: () => void;
  userId: string | null;
  onUnreadChange?: (count: number) => void;
  onOpenFriends?: (tab: FriendsOpenTab) => void;
};

function serverInitials(name: string) {
  return avatarLetter(name);
}

/** Prefer deep links with msg/thread; rewrite legacy /messenger/dms/ paths. */
function notificationHref(item: AppNotification): string | null {
  const meta = item.meta ?? {};
  const messageId =
    typeof meta.message_id === "string" ? meta.message_id : null;
  const threadId =
    typeof meta.thread_id === "string" ? meta.thread_id : null;
  const serverId =
    typeof meta.server_id === "string" ? meta.server_id : null;
  const channelId =
    typeof meta.channel_id === "string" ? meta.channel_id : null;
  const conversationId =
    typeof meta.conversation_id === "string" ? meta.conversation_id : null;

  if (serverId && channelId) {
    const params = new URLSearchParams();
    if (messageId) params.set("msg", messageId);
    if (threadId) params.set("thread", threadId);
    const qs = params.toString();
    return `${messengerChannelPath(serverId, channelId)}${qs ? `?${qs}` : ""}`;
  }
  if (conversationId) {
    const params = new URLSearchParams();
    if (messageId) params.set("msg", messageId);
    const qs = params.toString();
    return `${messengerDmPath(conversationId)}${qs ? `?${qs}` : ""}`;
  }

  let link = item.link?.trim() || null;
  if (!link) return null;
  // Legacy DM reply links used /messenger/dms/:id
  const legacyDm = link.match(/^\/messenger\/dms\/([^/?#]+)/i);
  if (legacyDm?.[1]) {
    const params = new URLSearchParams();
    if (messageId) params.set("msg", messageId);
    const qs = params.toString();
    return `${messengerDmPath(legacyDm[1])}${qs ? `?${qs}` : ""}`;
  }
  if (messageId && !/[?&]msg=/.test(link)) {
    link += `${link.includes("?") ? "&" : "?"}msg=${encodeURIComponent(messageId)}`;
  }
  if (threadId && !/[?&]thread=/.test(link)) {
    link += `${link.includes("?") ? "&" : "?"}thread=${encodeURIComponent(threadId)}`;
  }
  return link;
}

export function NotificationsPanel({
  open,
  onClose,
  userId,
  onUnreadChange,
  onOpenFriends,
}: NotificationsPanelProps) {
  const router = useRouter();
  const mini = useOptionalMiniMessenger();
  const unread = useOptionalUnread();

  function openMessengerHref(href: string) {
    // Stay on the host page when the floating messenger is available.
    if (mini?.allowed) {
      mini.setPath(href);
      mini.openPanel();
      return;
    }
    router.push(href);
  }

  async function unhideDm(conversationId: string) {
    if (!userId) return;
    const supabase = createClient();
    await supabase
      .from("dm_participants")
      .update({ hidden: false })
      .eq("user_id", userId)
      .eq("conversation_id", conversationId);
  }

  async function dmOpenAllowed(conversationId: string) {
    if (!userId) return false;
    const supabase = createClient();
    const { data: conversation, error: conversationError } = await supabase
      .from("dm_conversations")
      .select("is_group")
      .eq("id", conversationId)
      .maybeSingle();
    if (conversationError || !conversation) return false;
    if (conversation.is_group) return true;
    const { data: parts, error: partsError } = await supabase
      .from("dm_participants")
      .select("user_id")
      .eq("conversation_id", conversationId);
    if (partsError) return false;
    const peerId = (parts ?? []).find((row) => row.user_id !== userId)?.user_id;
    if (!peerId) return false;
    const [blocked, ignored, inbound, inboundIgnored] = await Promise.all([
      loadBlockedIds(),
      loadIgnoredIds(),
      supabase.from("blocked_users").select("blocker_id").eq("blocked_id", userId),
      supabase.rpc("list_inbound_ignorers"),
    ]);
    if (blocked.error || ignored.error || inbound.error || inboundIgnored.error) {
      return false;
    }
    const inboundIgnoredIds = Array.isArray(inboundIgnored.data)
      ? inboundIgnored.data
      : [];
    return !(
      blocked.ids.includes(peerId) ||
      ignored.ids.includes(peerId) ||
      (inbound.data ?? []).some((row) => row.blocker_id === peerId) ||
      inboundIgnoredIds.includes(peerId)
    );
  }

  // Keep Navbar badge in sync when provider updates.
  const bellCount = unread?.bellCount ?? 0;
  useEffect(() => {
    onUnreadChange?.(bellCount);
  }, [bellCount, onUnreadChange]);

  const panelRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(open, onClose);
  useFocusTrap(open, panelRef);

  if (!open) return null;

  const loading = unread?.loading ?? false;
  const channels = unread?.channels ?? [];
  const dms = unread?.dms ?? [];
  const notifications = (unread?.notifications ?? []).filter((n) =>
    isIndividualNotification(n.type),
  );

  const serverAggregates = aggregateServerUnread(channels);

  type PanelItem =
    | {
        key: string;
        kind: "server";
        sortAt: string;
        serverId: string;
        serverName: string;
        serverIcon: string | null;
        count: number;
        channelId: string;
        channelName: string;
      }
    | {
        key: string;
        kind: "dm";
        sortAt: string;
        conversationId: string;
        title: string;
        avatarUrl: string | null;
        count: number;
      }
    | {
        key: string;
        kind: "notif";
        sortAt: string;
        item: AppNotification;
      };

  const items: PanelItem[] = [
    ...serverAggregates.map((row) => ({
      key: `server:${row.serverId}`,
      kind: "server" as const,
      sortAt: row.latestAt,
      serverId: row.serverId,
      serverName: row.serverName,
      serverIcon: row.serverIcon,
      count: row.count,
      channelId: row.latestChannelId,
      channelName: row.latestChannelName,
    })),
    ...dms.map((row) => ({
      key: `dm:${row.conversation_id}`,
      kind: "dm" as const,
      sortAt: row.latest_at,
      conversationId: row.conversation_id,
      title: row.is_group
        ? row.group_name?.trim() || "Group DM"
        : row.other_username || "Direct Message",
      avatarUrl: row.is_group ? null : row.other_avatar_url,
      count: row.unread_count,
    })),
    ...notifications.map((item) => ({
      key: `notif:${item.id}`,
      kind: "notif" as const,
      sortAt: item.created_at,
      item,
    })),
  ].sort((a, b) => Date.parse(b.sortAt) - Date.parse(a.sortAt));

  const hasItems = items.length > 0;
  const empty = !hasItems;

  function friendsTabFromNotification(
    item: AppNotification,
  ): FriendsOpenTab | null {
    if (
      item.type === "friend_request" ||
      item.link?.includes("friends=pending")
    ) {
      return "pending";
    }
    if (
      item.type === "friend_declined" ||
      item.link?.includes("friends=add")
    ) {
      return "add";
    }
    if (
      item.type === "friend_accepted" ||
      item.type === "friend_removed" ||
      item.link?.includes("friends=friends")
    ) {
      return "friends";
    }
    return null;
  }

  async function openItem(entry: PanelItem) {
    // Aggregates: navigate only — auto-mark-on-view clears badges after the divider is seen.
    if (entry.kind === "server") {
      onClose();
      openMessengerHref(
        `${messengerChannelPath(entry.serverId, entry.channelId)}?chat=1`,
      );
      return;
    }
    if (entry.kind === "dm") {
      if (!(await dmOpenAllowed(entry.conversationId))) return;
      onClose();
      await unhideDm(entry.conversationId);
      openMessengerHref(messengerDmPath(entry.conversationId));
      return;
    }
    const conversationId =
      typeof entry.item.meta?.conversation_id === "string"
        ? entry.item.meta.conversation_id
        : null;
    if (conversationId && !(await dmOpenAllowed(conversationId))) return;
    await unread?.markNotificationRead(entry.item.id, true);
    onClose();
    const friendsTab = friendsTabFromNotification(entry.item);
    if (friendsTab) {
      onOpenFriends?.(friendsTab);
      return;
    }
    const href = notificationHref(entry.item);
    if (conversationId) {
      await unhideDm(conversationId);
    }
    if (href) openMessengerHref(href);
  }

  async function dismissItem(
    entry: PanelItem,
    event: { stopPropagation: () => void },
  ) {
    event.stopPropagation();
    if (entry.kind === "server") {
      await unread?.markServerRead(entry.serverId);
      return;
    }
    if (entry.kind === "dm") {
      await unread?.markDmRead(entry.conversationId);
      return;
    }
    await unread?.markNotificationRead(entry.item.id, true);
  }

  async function deleteItem(
    entry: PanelItem,
    event: { stopPropagation: () => void },
  ) {
    event.stopPropagation();
    if (entry.kind !== "notif") return;
    await unread?.deleteNotification(entry.item.id);
  }

  function NotifIcon({ type }: { type: string }) {
    if (type === "mention") return <AtSign className="h-4 w-4" strokeWidth={2} />;
    if (type === "reply") return <Reply className="h-4 w-4" strokeWidth={2} />;
    return <Bell className="h-4 w-4" strokeWidth={2} />;
  }

  function Row({ entry }: { entry: PanelItem }) {
    const canDelete = entry.kind === "notif";
    const friendActor =
      entry.kind === "notif" && isFriendNotification(entry.item.type)
        ? friendActorFromNotification(entry.item)
        : null;
    const notifBody =
      entry.kind === "notif" ? notificationBodyText(entry.item) : null;
    return (
      <li>
        <div
          role="button"
          tabIndex={0}
          onClick={() => void openItem(entry)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              void openItem(entry);
            }
          }}
          className="group flex w-full cursor-pointer items-start gap-2.5 bg-[#ed4245]/[0.06] px-3 py-2.5 text-left transition-colors hover:bg-white/5"
        >
          {entry.kind === "server" ? (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#3a3c43] text-sm font-bold text-white">
              {entry.serverIcon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={serverAssetSrc(entry.serverIcon) ?? entry.serverIcon}
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : (
                serverInitials(entry.serverName)
              )}
            </span>
          ) : entry.kind === "dm" ? (
            <UserAvatar
              username={entry.title}
              avatarUrl={entry.avatarUrl}
              size="sm"
              className="!h-9 !w-9"
            />
          ) : friendActor ? (
            <UserAvatar
              username={friendActor.name}
              avatarUrl={friendActor.avatarUrl}
              size="sm"
              className="!h-9 !w-9"
            />
          ) : (
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#3a3c43] text-[#b5bac1]">
              <NotifIcon type={entry.item.type} />
            </span>
          )}

          <span className="min-w-0 flex-1">
            {entry.kind === "server" ? (
              <>
                <span className="block truncate text-sm font-semibold text-white">
                  {entry.serverName}
                </span>
                <span className="mt-0.5 block text-xs text-[#b5bac1]">
                  {formatUnreadCount(entry.count)} new message
                  {entry.count === 1 ? "" : "s"}
                  {entry.channelName ? ` · #${entry.channelName}` : ""}
                </span>
              </>
            ) : entry.kind === "dm" ? (
              <>
                <span className="block truncate text-sm font-semibold text-white">
                  {entry.title}
                </span>
                <span className="mt-0.5 block text-xs text-[#b5bac1]">
                  {formatUnreadCount(entry.count)} new message
                  {entry.count === 1 ? "" : "s"}
                </span>
              </>
            ) : (
              <>
                <span className="block text-sm font-semibold text-white">
                  {entry.item.title}
                </span>
                {notifBody ? (
                  <span className="mt-0.5 line-clamp-2 block text-xs text-[#b5bac1]">
                    {notifBody}
                  </span>
                ) : null}
              </>
            )}
          </span>

          <span className="flex shrink-0 items-center gap-0.5">
            <HoverTip label="Mark as read" delayMs={40}>
              <button
                type="button"
                onClick={(event) => void dismissItem(entry, event)}
                className="pointer-events-none rounded-md p-1.5 text-[#b5bac1] opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100 hover:bg-white/10 hover:text-white"
                aria-label="Mark as read"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </HoverTip>
            {canDelete ? (
              <HoverTip label="Delete notification" delayMs={40}>
                <button
                  type="button"
                  onClick={(event) => void deleteItem(entry, event)}
                  className="pointer-events-none rounded-md p-1.5 text-[#b5bac1] opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100 hover:bg-white/10 hover:text-[#ed4245]"
                  aria-label="Delete notification"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </HoverTip>
            ) : null}
          </span>
        </div>
      </li>
    );
  }

  return (
    <div className="fixed inset-0 z-[96]" role="dialog" aria-modal="true">
      <button
        type="button"
        className="absolute inset-0 bg-black/40"
        aria-label="Close notifications"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="absolute right-3 top-14 flex max-h-[min(80vh,32rem)] w-[min(100vw-1.5rem,24rem)] flex-col overflow-hidden rounded-lg border border-[var(--ms-border)] bg-[#111214] shadow-2xl shadow-black/50 sm:right-5"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--ms-border)] px-3 py-2.5">
          <Bell className="h-4 w-4 text-accent" strokeWidth={1.75} />
          <h2 className="flex-1 text-sm font-semibold text-foreground">
            Notifications
          </h2>
          <HoverTip label="Mark all as read" delayMs={40}>
            <button
              type="button"
              disabled={!hasItems || !userId}
              onClick={() => void unread?.markAllNotificationsRead()}
              className="rounded-md p-1.5 text-muted transition hover:bg-surface-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Mark all as read"
            >
              <CheckCheck className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </HoverTip>
          <HoverTip label="Close" delayMs={40}>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-muted hover:bg-surface-hover hover:text-foreground"
              aria-label="Close"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </HoverTip>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && empty ? (
            <p className="px-4 py-8 text-center text-sm text-muted">Loading…</p>
          ) : empty ? (
            <p className="px-4 py-8 text-center text-sm text-muted">
              You’re all caught up
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.04]">
              {items.map((entry) => (
                <Row key={entry.key} entry={entry} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
