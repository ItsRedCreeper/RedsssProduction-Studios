"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  Ban,
  Check,
  EyeOff,
  MessageSquare,
  Phone,
  Search,
  Star,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useFriendFavorites } from "@/hooks/useFriendFavorites";
import { HoverTip } from "@/components/ui/HoverTip";
import { createClient } from "@/lib/supabase/client";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { isPresenceOnline, statusLabel } from "@/components/messenger/data";
import { PresenceCaption } from "@/components/presence/PresenceCaption";
import { LiveStatusDot } from "@/components/presence/LiveStatusDot";
import { useOptionalPresenceFeed } from "@/components/presence/PresenceFeed";
import { useOptionalProfileUi, type FriendsTab } from "@/components/profile/ProfileProvider";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useInboundIgnoredUsers } from "@/hooks/useInboundIgnoredUsers";
import { ProfileTagsPills } from "@/components/profile/ProfileTagsPills";
import { resolveDisplayStatus } from "@/lib/presence";
import {
  acceptFriendRequest,
  declineOrCancelFriendRequest,
  loadFriendEdges,
  relationshipFor,
  removeFriendship,
  searchProfiles,
  sendFriendRequest,
  splitFriendEdges,
  type FriendEdge,
  type FriendProfile,
} from "@/lib/friends";
import {
  loadBlockedUsers,
  loadIsBlockedBy,
  type BlockedUser,
} from "@/lib/blocking";
import {
  loadIgnoredUsers,
  type IgnoredUser,
} from "@/lib/ignoring";
import {
  FRIENDS_PANEL_MAX,
  FRIENDS_PANEL_MIN,
  useFriendsPanelWidth,
} from "@/hooks/useFriendsPanelWidth";
import { formatUnreadCount } from "@/lib/unread";

export type FriendListItem = {
  id: string;
  username: string;
  avatar_url: string | null;
  status: string;
};

type FriendsPanelProps = {
  open: boolean;
  onClose: () => void;
  onMessage: (friend: FriendListItem) => void;
  /** Optional — when omitted, Call falls back to Message (should not happen in app chrome). */
  onCall?: (friend: FriendListItem) => void;
  userId: string | null;
  initialTab?: FriendsTab;
};

const TABS: { id: FriendsTab; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "friends", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "blocked", label: "Blocked" },
  { id: "add", label: "Add Friend" },
  { id: "ignored", label: "Ignored" },
];

const BLOCKED_SEEN_KEY = "redsss-blocked-seen-ids";

function readSeenBlockedIds(userId: string): Set<string> | null {
  try {
    const raw = localStorage.getItem(`${BLOCKED_SEEN_KEY}:${userId}`);
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    return new Set();
  }
}

function writeSeenBlockedIds(userId: string, ids: Set<string>) {
  try {
    localStorage.setItem(
      `${BLOCKED_SEEN_KEY}:${userId}`,
      JSON.stringify([...ids]),
    );
  } catch {
    /* ignore */
  }
}

export function FriendsPanel({
  open,
  onClose,
  onMessage,
  onCall,
  userId,
  initialTab = "friends",
}: FriendsPanelProps) {
  const profileUi = useOptionalProfileUi();
  const presenceFeed = useOptionalPresenceFeed();
  const { inboundBlockedIds, inboundReady, hidesPresence } =
    useInboundBlockedUsers();
  const { inboundIgnoredIds, inboundIgnoreReady } = useInboundIgnoredUsers();
  const inboundListsReady = inboundReady && inboundIgnoreReady;
  const { isFavorite, setFavorite } = useFriendFavorites();
  const { width, beginResize } = useFriendsPanelWidth();
  const panelRef = useRef<HTMLElement | null>(null);
  useEscapeToClose(open, onClose);
  const [tab, setTab] = useState<FriendsTab>(initialTab);
  const [presenceTick, setPresenceTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setPresenceTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);
  void presenceTick;
  void presenceFeed?.version;
  const [favoriteBusyId, setFavoriteBusyId] = useState<string | null>(null);
  const [friendsLiveEpoch, setFriendsLiveEpoch] = useState(0);
  const lastFriendsResubAtRef = useRef(0);
  const [edges, setEdges] = useState<FriendEdge[]>([]);
  const [edgesReady, setEdgesReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FriendProfile[]>([]);
  const [searchIgnoredIds, setSearchIgnoredIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<FriendEdge | null>(null);
  const [removing, setRemoving] = useState(false);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [ignoredUsers, setIgnoredUsers] = useState<IgnoredUser[]>([]);
  const [seenBlockedIds, setSeenBlockedIds] = useState<Set<string>>(() => new Set());
  const [unblockTarget, setUnblockTarget] = useState<BlockedUser | null>(null);
  const [unblocking, setUnblocking] = useState(false);
  useFocusTrap(open && !removeTarget && !unblockTarget, panelRef);
  const [unignoreBusyId, setUnignoreBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(profileUi?.friendsTab ?? initialTab);
  }, [open, initialTab, profileUi?.friendsTab]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!userId) {
      setSeenBlockedIds(new Set());
      return;
    }
    const stored = readSeenBlockedIds(userId);
    if (stored) setSeenBlockedIds(stored);
  }, [userId]);

  // First visit: treat current blocks as already seen so only *new* blocks highlight.
  useEffect(() => {
    if (!userId || loading) return;
    if (readSeenBlockedIds(userId) != null) return;
    const seeded = new Set(blockedUsers.map((person) => person.id));
    writeSeenBlockedIds(userId, seeded);
    setSeenBlockedIds(seeded);
  }, [userId, loading, blockedUsers]);

  const friendsRefreshGen = useRef(0);
  const blockedUsersRef = useRef(blockedUsers);
  blockedUsersRef.current = blockedUsers;
  const ignoredUsersRef = useRef(ignoredUsers);
  ignoredUsersRef.current = ignoredUsers;
  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!userId) {
      setEdges([]);
      setEdgesReady(false);
      setBlockedUsers([]);
      setIgnoredUsers([]);
      return;
    }
    // Only flash Loading on the first open; keep previous lists during realtime refreshes.
    const silent = opts?.silent === true;
    if (!silent) setLoading(true);
    const gen = ++friendsRefreshGen.current;
    const [
      { edges: next, error: loadError },
      blockedResult,
      ignoredResult,
    ] = await Promise.all([
      loadFriendEdges(userId),
      loadBlockedUsers(),
      loadIgnoredUsers(),
    ]);
    if (gen !== friendsRefreshGen.current) return;
    // Fail closed: keep prior lists when a block/ignore fetch errors.
    if (!blockedResult.error) {
      setBlockedUsers(blockedResult.users);
    }
    if (!ignoredResult.error) {
      setIgnoredUsers(ignoredResult.users);
    }
    const blockedIds = new Set(
      (blockedResult.error
        ? blockedUsersRef.current
        : blockedResult.users
      ).map((person) => person.id),
    );
    const ignoredIds = new Set(
      (ignoredResult.error
        ? ignoredUsersRef.current
        : ignoredResult.users
      ).map((person) => person.id),
    );
    // Hide anyone you've blocked or ignored from friends/pending lists.
    // A failed block/ignore fetch must not publish an unfiltered list.
    if (!loadError && !blockedResult.error && !ignoredResult.error) {
      setEdges(
        next.filter(
          (edge) =>
            !blockedIds.has(edge.other.id) && !ignoredIds.has(edge.other.id),
        ),
      );
      setEdgesReady(true);
    }
    setError(loadError ?? blockedResult.error ?? ignoredResult.error);
    // A silent refresh can supersede the first load. Always clear loading for
    // the latest generation so the panel cannot stay on "Loading friends…".
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    if (!open || !userId) return;
    void refresh();
    const supabase = createClient();
    const channel = supabase
      .channel(`friends-panel:${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friends" },
        () => {
          void refresh({ silent: true });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "blocked_users",
          filter: `blocker_id=eq.${userId}`,
        },
        () => {
          void refresh({ silent: true });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ignored_users",
          filter: `ignorer_id=eq.${userId}`,
        },
        () => {
          void refresh({ silent: true });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
        },
        (payload) => {
          const row = payload.new as {
            id?: string;
            avatar_url?: string | null;
            username?: string;
          };
          if (!row?.id) return;
          setEdges((prev) => {
            if (!prev.some((edge) => edge.other.id === row.id)) return prev;
            return prev.map((edge) =>
              edge.other.id === row.id
                ? {
                    ...edge,
                    other: {
                      ...edge.other,
                      avatar_url:
                        row.avatar_url !== undefined
                          ? row.avatar_url
                          : edge.other.avatar_url,
                      username: row.username ?? edge.other.username,
                    },
                  }
                : edge,
            );
          });
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refresh({ silent: true });
          const now = Date.now();
          if (now - lastFriendsResubAtRef.current < 5_000) return;
          lastFriendsResubAtRef.current = now;
          setFriendsLiveEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (!open || document.visibilityState === "hidden" || !navigator.onLine) {
        return;
      }
      void refresh({ silent: true });
      const now = Date.now();
      if (now - lastFriendsResubAtRef.current < 5_000) return;
      lastFriendsResubAtRef.current = now;
      setFriendsLiveEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [open, userId, refresh, friendsLiveEpoch]);

  useEffect(() => {
    if (!open || tab !== "add" || !userId) {
      setSearching(false);
      return;
    }
    const q = query.trim();
    if (q.length < 1) {
      setResults([]);
      setSearchIgnoredIds(new Set());
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSearching(true);
        setResults([]);
        setSearchIgnoredIds(new Set());
        const { results: next, error: searchError } = await searchProfiles(q, userId);
        if (cancelled) return;
        if (searchError) setError(searchError);
        const supabase = createClient();
        const ignored = new Set<string>();
        await Promise.all(
          next.map(async (person) => {
            const { data, error } = await supabase.rpc("are_users_ignored", {
              a: userId,
              b: person.id,
            });
            // Fail closed: a failed ignore check must not offer Add Friend.
            if (error || data) ignored.add(person.id);
          }),
        );
        if (cancelled) return;
        setResults(next);
        setSearchIgnoredIds(ignored);
        setSearching(false);
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setSearching(false);
    };
  }, [open, tab, query, userId]);

  const { friends, incoming, outgoing } = useMemo(() => {
    if (!userId) return { friends: [], incoming: [], outgoing: [] };
    return splitFriendEdges(userId, edges);
  }, [userId, edges]);

  const sortedFriends = useMemo(() => {
    const list = [...friends];
    list.sort((a, b) => {
      const aFav = isFavorite(a.other.id) ? 0 : 1;
      const bFav = isFavorite(b.other.id) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      const aName = (
        profileUi?.nicknameFor(a.other.id) || a.other.username
      ).toLowerCase();
      const bName = (
        profileUi?.nicknameFor(b.other.id) || b.other.username
      ).toLowerCase();
      return aName.localeCompare(bName);
    });
    return list;
  }, [friends, isFavorite, profileUi]);

  const onlineFriends = useMemo(() => {
    void presenceFeed?.version;
    return sortedFriends.filter((edge) => {
      const live = presenceFeed?.get(edge.other.id);
      const display = resolveDisplayStatus(
        live?.status ?? "offline",
        live?.lastSeenAt ?? null,
      );
      return isPresenceOnline(display);
    });
  }, [sortedFriends, presenceFeed]);

  useEffect(() => {
    if (!open) return;
    presenceFeed?.watchMany(friends.map((edge) => edge.other.id));
  }, [open, friends, presenceFeed]);

  useEffect(() => {
    if (!open || tab !== "add") return;
    presenceFeed?.watchMany(results.map((person) => person.id));
  }, [open, tab, results, presenceFeed, inboundBlockedIds]);

  async function handleToggleFavorite(friendId: string) {
    setFavoriteBusyId(friendId);
    await setFavorite(friendId, !isFavorite(friendId));
    setFavoriteBusyId(null);
  }

  function changeTab(next: FriendsTab) {
    setTab(next);
    profileUi?.setFriendsTab(next);
    if (next === "blocked" && userId) {
      const nextSeen = new Set(blockedUsers.map((person) => person.id));
      setSeenBlockedIds(nextSeen);
      writeSeenBlockedIds(userId, nextSeen);
    }
  }

  // Opening directly on Blocked (e.g. from a notification) also clears the highlight.
  useEffect(() => {
    if (!open || !userId || tab !== "blocked") return;
    const nextSeen = new Set(blockedUsers.map((person) => person.id));
    setSeenBlockedIds((prev) => {
      let changed = nextSeen.size !== prev.size;
      if (!changed) {
        for (const id of nextSeen) {
          if (!prev.has(id)) {
            changed = true;
            break;
          }
        }
      }
      if (!changed) return prev;
      writeSeenBlockedIds(userId, nextSeen);
      return nextSeen;
    });
  }, [open, userId, tab, blockedUsers]);

  const unseenBlockedCount = useMemo(() => {
    let count = 0;
    for (const person of blockedUsers) {
      if (!seenBlockedIds.has(person.id)) count += 1;
    }
    return count;
  }, [blockedUsers, seenBlockedIds]);

  async function handleMessage(person: FriendProfile) {
    if (profileUi?.isBlocked(person.id)) {
      setError("You blocked this user. Unblock them to send messages.");
      return;
    }
    if (profileUi?.isIgnored(person.id)) {
      setError("Unignore them to message them.");
      return;
    }
    const { blockedByThem, error: blockError } = await loadIsBlockedBy(person.id);
    if (blockError) {
      setError("Could not verify block status. Try again.");
      return;
    }
    if (blockedByThem) {
      setError("This user has blocked you.");
      return;
    }
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
        "are_users_ignored",
        { a: user.id, b: person.id },
      );
      if (ignoreError || ignoredEither) {
        setError("This conversation isn't accepting messages.");
        return;
      }
    }
    // onMessage opens the floating mini messenger when available (without leaving the page).
    if (onMessage) {
      onMessage({
        id: person.id,
        username: person.username,
        avatar_url: person.avatar_url,
        status: person.status,
      });
      onClose();
      return;
    }
    const result = await profileUi?.messageUser(person.id);
    if (result?.error) {
      setError(result.error);
      return;
    }
    onClose();
  }

  async function handleCall(person: FriendProfile) {
    if (profileUi?.isBlocked(person.id)) {
      setError("You blocked this user. Unblock them to call.");
      return;
    }
    if (profileUi?.isIgnored(person.id)) {
      setError("Unignore this user before calling them.");
      return;
    }
    const { blockedByThem, error: blockError } = await loadIsBlockedBy(person.id);
    if (blockError) {
      setError("Could not verify block status. Try again.");
      return;
    }
    if (blockedByThem) {
      setError("This user has blocked you.");
      return;
    }
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
        "are_users_ignored",
        { a: user.id, b: person.id },
      );
      if (ignoreError || ignoredEither) {
        setError("This conversation isn't accepting calls.");
        return;
      }
    }
    const friend = {
      id: person.id,
      username: person.username,
      avatar_url: person.avatar_url,
      status: person.status,
    };
    if (onCall) {
      onCall(friend);
      onClose();
      return;
    }
    // Fallback if parent forgot to wire Call — still open the DM.
    onMessage(friend);
    const result = await profileUi?.messageUser(person.id);
    if (result?.error) {
      setError(result.error);
      return;
    }
    onClose();
  }

  async function handleAccept(edge: FriendEdge) {
    const otherId = edge.other?.id;
    if (otherId && userId) {
      const supabase = createClient();
      const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
        "are_users_ignored",
        { a: userId, b: otherId },
      );
      if (ignoreError || ignoredEither) {
        setError(
          ignoreError
            ? "Could not verify ignore status. Try again."
            : "This user isn't accepting friend requests.",
        );
        return;
      }
    }
    setBusyId(edge.id);
    const { error: acceptError } = await acceptFriendRequest(edge.id);
    setBusyId(null);
    if (acceptError) {
      setError(acceptError);
      return;
    }
    await refresh();
    changeTab("friends");
  }

  async function handleDeclineOrCancel(edge: FriendEdge) {
    setBusyId(edge.id);
    const { error: deleteError } = await declineOrCancelFriendRequest(edge.id);
    setBusyId(null);
    if (deleteError) {
      setError(deleteError);
      return;
    }
    await refresh();
  }

  async function handleAdd(person: FriendProfile) {
    if (!userId) return;
    if (profileUi?.isBlocked(person.id)) {
      setError("Unblock this user before sending a friend request.");
      return;
    }
    if (profileUi?.isIgnored(person.id)) {
      setError("Unignore this user before sending a friend request.");
      return;
    }
    if (inboundReady && inboundBlockedIds.includes(person.id)) {
      setError("This user has blocked you.");
      return;
    }
    const { blockedByThem, error: blockError } = await loadIsBlockedBy(person.id);
    if (blockError) {
      setError("Could not verify block status. Try again.");
      return;
    }
    if (blockedByThem) {
      setError("This user has blocked you.");
      return;
    }
    const supabase = createClient();
    const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
      "are_users_ignored",
      { a: userId, b: person.id },
    );
    if (ignoreError) {
      setError("Could not verify ignore status. Try again.");
      return;
    }
    if (ignoredEither) {
      setError("This user isn't accepting friend requests.");
      return;
    }
    setBusyId(person.id);
    const { error: sendError } = await sendFriendRequest(userId, person.id);
    setBusyId(null);
    if (sendError) {
      const lower = sendError.toLowerCase();
      setError(
        lower.includes("isn't accepting friend requests") ||
          lower.includes("ignore")
          ? sendError
          : lower.includes("violates row-level security") ||
              lower.includes("blocked")
            ? "This user has blocked you."
            : sendError,
      );
      return;
    }
    await refresh();
    setError(null);
    setToast(`Friend request sent to @${person.username}.`);
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    setRemoving(true);
    const { error: removeError } = await removeFriendship(removeTarget.id);
    setRemoving(false);
    if (removeError) {
      setError(removeError);
      return;
    }
    setRemoveTarget(null);
    await refresh();
  }

  async function confirmUnblock() {
    if (!unblockTarget || !profileUi) return;
    setUnblocking(true);
    const { error: unblockError } = await profileUi.unblockUser(unblockTarget.id);
    setUnblocking(false);
    if (unblockError) {
      setError(unblockError);
      return;
    }
    setUnblockTarget(null);
    await refresh();
  }

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Close friends panel"
        className="fixed inset-0 z-[92] bg-black/60 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        className="messenger-shell fixed right-0 top-0 z-[93] flex h-full max-w-[100vw] flex-col overflow-hidden border-l border-[var(--ms-border)] bg-[var(--ms-sidebar)] shadow-2xl shadow-black/50"
        style={{ width }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="friends-panel-title"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize friends sidebar"
          aria-valuemin={FRIENDS_PANEL_MIN}
          aria-valuemax={FRIENDS_PANEL_MAX}
          aria-valuenow={width}
          onPointerDown={beginResize}
          className="group absolute inset-y-0 -left-1 z-30 w-2 cursor-ew-resize touch-none"
        >
          <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-accent group-active:bg-accent" />
        </div>
        <div className="messenger-header flex items-center justify-between bg-[var(--ms-sidebar)] px-5 py-4">
          <div>
            <h2
              id="friends-panel-title"
              className="text-sm font-semibold tracking-tight text-white"
            >
              Friends
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ms-text-muted)]">
              {onlineFriends.length} online · {friends.length} friend
              {friends.length === 1 ? "" : "s"}
              {incoming.length > 0 ? ` · ${incoming.length} pending` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[var(--ms-text-muted)] transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="messenger-header flex min-w-0 shrink-0 flex-wrap gap-0.5 bg-[var(--ms-sidebar)] px-2 py-1.5">
          {TABS.map((item) => {
            const active = tab === item.id;
            const pendingBadge =
              item.id === "pending" ? incoming.length + outgoing.length : 0;
            const blockedTotal =
              item.id === "blocked" ? blockedUsers.length : 0;
            const blockedUnseen =
              item.id === "blocked" ? unseenBlockedCount : 0;
            const isPrimary = item.id === "add";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => changeTab(item.id)}
                className={`relative rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  isPrimary && !active
                    ? "bg-accent/15 text-accent hover:bg-accent/25"
                    : active
                      ? "text-white shadow-[inset_0_-2px_0_0_var(--accent)]"
                      : "text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-white"
                }`}
              >
                {item.label}
                {pendingBadge > 0 && (
                  <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] text-white">
                    {formatUnreadCount(pendingBadge)}
                  </span>
                )}
                {blockedUnseen > 0 ? (
                  <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] text-white">
                    {formatUnreadCount(blockedUnseen)}
                  </span>
                ) : blockedTotal > 0 && item.id === "blocked" ? (
                  <span className="ml-1.5 text-[10px] font-medium text-[var(--ms-text-muted)]">
                    {formatUnreadCount(blockedTotal)}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {error && (
          <p className="border-b border-[var(--ms-border)] px-4 py-2 text-xs text-accent">
            {error}
          </p>
        )}

        <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-3">
          {(tab === "friends" || tab === "online") && (
            <ul>
              {loading && (
                <li className="px-3 py-6 text-center text-sm text-[var(--ms-text-muted)]">
                  Loading friends…
                </li>
              )}
              {!loading &&
                (tab === "online" ? onlineFriends : sortedFriends).length ===
                  0 && (
                  <li className="px-3 py-10 text-center">
                    <Users
                      className="mx-auto mb-3 h-8 w-8 text-accent/60"
                      strokeWidth={1.5}
                    />
                    <p className="text-sm font-medium text-white">
                      {tab === "online"
                        ? "No friends online"
                        : "No friends yet"}
                    </p>
                    <p className="mt-1 text-xs text-[var(--ms-text-muted)]">
                      {tab === "online"
                        ? "Online friends will show up here."
                        : "Use Add Friend to send a request."}
                    </p>
                  </li>
                )}
              {!loading &&
                (tab === "online" ? onlineFriends : sortedFriends).map(
                  (edge) => {
                  const favorited = isFavorite(edge.other.id);
                  const displayName =
                    profileUi?.nicknameFor(edge.other.id) ||
                    edge.other.username;
                  return (
                  <li
                    key={edge.id}
                    className="group mb-0.5 flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/5 hover:shadow-[inset_2px_0_0_0_var(--accent)]"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => profileUi?.openBigProfile(edge.other.id, null, null)}
                    >
                      <span className="relative shrink-0">
                        <UserAvatar
                          username={edge.other.username}
                          avatarUrl={edge.other.avatar_url}
                          size="md"
                        />
                        <LiveStatusDot
                          userId={edge.other.id}
                          status={presenceFeed?.get(edge.other.id)?.status ?? "offline"}
                          lastSeenAt={presenceFeed?.get(edge.other.id)?.lastSeenAt ?? null}
                          ringClassName="ring-[var(--ms-sidebar)]"
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <HoverTip
                            label={displayName}
                            onlyIfTruncated
                            delayMs={40}
                            className="min-w-0"
                          >
                            <span className="block text-sm font-medium text-white group-hover:truncate group-focus-within:truncate">
                              {displayName}
                            </span>
                          </HoverTip>
                          <ProfileTagsPills
                            tags={edge.other.profile_tags}
                            variant="badges"
                          />
                          {favorited && (
                            <Star
                              className="h-3 w-3 shrink-0 text-accent"
                              strokeWidth={2}
                              fill="currentColor"
                              aria-label="Favorite"
                            />
                          )}
                        </span>
                        <p className="text-[11px] text-[var(--ms-text-faint)] group-hover:truncate group-focus-within:truncate">
                          @{edge.other.username}
                        </p>
                        <PresenceCaption
                          userId={edge.other.id}
                          status={presenceFeed?.get(edge.other.id)?.status ?? "offline"}
                          lastSeenAt={presenceFeed?.get(edge.other.id)?.lastSeenAt ?? null}
                          customStatus={
                            presenceFeed?.get(edge.other.id)?.statusText ?? null
                          }
                          className="mt-0.5"
                          truncateClassName="group-hover:truncate group-focus-within:truncate"
                        />
                      </span>
                    </button>
                    <div className="hidden shrink-0 items-center group-hover:flex group-focus-within:flex [@media(hover:none)]:flex">
                    <HoverTip
                      label={favorited ? "Unfavorite" : "Favorite"}
                      delayMs={40}
                    >
                      <button
                        type="button"
                        aria-label={
                          favorited
                            ? `Unfavorite ${edge.other.username}`
                            : `Favorite ${edge.other.username}`
                        }
                        aria-pressed={favorited}
                        disabled={favoriteBusyId === edge.other.id}
                        onClick={() => void handleToggleFavorite(edge.other.id)}
                        className={`rounded-md p-1.5 transition-colors disabled:opacity-50 ${
                          favorited
                            ? "text-accent hover:bg-white/5"
                            : "text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-accent"
                        }`}
                      >
                        <Star
                          className="h-4 w-4"
                          strokeWidth={1.75}
                          fill={favorited ? "currentColor" : "none"}
                        />
                      </button>
                    </HoverTip>
                    {inboundListsReady &&
                    !inboundBlockedIds.includes(edge.other.id) &&
                    !inboundIgnoredIds.includes(edge.other.id) ? (
                      <>
                    <HoverTip label="Message" delayMs={40}>
                      <button
                        type="button"
                        aria-label={`Message ${edge.other.username}`}
                        onClick={() => void handleMessage(edge.other)}
                        className="rounded-md p-1.5 text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-white"
                      >
                        <MessageSquare className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </HoverTip>
                    <HoverTip label="Call" delayMs={40}>
                      <button
                        type="button"
                        aria-label={`Call ${edge.other.username}`}
                        onClick={() => void handleCall(edge.other)}
                        className="rounded-md p-1.5 text-[var(--ms-text-muted)] hover:bg-white/5 hover:text-white"
                      >
                        <Phone className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </HoverTip>
                      </>
                    ) : null}
                    <HoverTip label="Remove Friend" delayMs={40}>
                      <button
                        type="button"
                        aria-label={`Remove ${edge.other.username}`}
                        onClick={() => setRemoveTarget(edge)}
                        className="rounded-md p-1.5 text-[var(--ms-text-muted)] hover:bg-[var(--ms-danger)]/15 hover:text-[var(--ms-danger)]"
                      >
                        <UserMinus className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </HoverTip>
                    </div>
                  </li>
                  );
                })}
            </ul>
          )}

          {tab === "pending" && (
            <div className="space-y-5">
              {loading ? (
                <p className="px-2 py-6 text-center text-sm text-muted">
                  Loading requests…
                </p>
              ) : null}
              <section className={loading ? "hidden" : undefined}>
                <h3 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Incoming — {incoming.length}
                </h3>
                {incoming.length === 0 ? (
                  <p className="px-2 text-sm text-muted">No incoming requests.</p>
                ) : (
                  <ul>
                    {incoming.map((edge) => (
                      <li
                        key={edge.id}
                        className="mb-1 flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-hover"
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          onClick={() =>
                            profileUi?.openBigProfile(edge.other.id, null, null)
                          }
                        >
                          <UserAvatar
                            username={edge.other.username}
                            avatarUrl={edge.other.avatar_url}
                            size="md"
                          />
                          <span className="truncate text-sm font-medium text-foreground">
                            {edge.other.username}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === edge.id}
                          onClick={() => void handleAccept(edge)}
                          className="rounded-lg bg-[var(--ms-connected)] px-2.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                        >
                          <span className="inline-flex items-center gap-1">
                            <Check className="h-3.5 w-3.5" strokeWidth={2} />
                            Accept
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === edge.id}
                          onClick={() => void handleDeclineOrCancel(edge)}
                          className="rounded-lg bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--ms-danger)]/80 disabled:opacity-50"
                        >
                          Decline
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className={loading ? "hidden" : undefined}>
                <h3 className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Outgoing — {outgoing.length}
                </h3>
                {outgoing.length === 0 ? (
                  <p className="px-2 text-sm text-muted">No outgoing requests.</p>
                ) : (
                  <ul>
                    {outgoing.map((edge) => (
                      <li
                        key={edge.id}
                        className="mb-1 flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-hover"
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          onClick={() =>
                            profileUi?.openBigProfile(edge.other.id, null, null)
                          }
                        >
                          <UserAvatar
                            username={edge.other.username}
                            avatarUrl={edge.other.avatar_url}
                            size="md"
                          />
                          <span className="truncate text-sm font-medium text-foreground">
                            {edge.other.username}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === edge.id}
                          onClick={() => void handleDeclineOrCancel(edge)}
                          className="rounded-lg bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--ms-danger)]/80 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {tab === "add" && (
            <div>
              <label className="relative mb-3 block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" strokeWidth={1.75} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by username"
                  className="w-full rounded-md border border-border bg-[var(--ms-border)] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-accent/50"
                />
              </label>
              {searching && (
                <p className="px-2 py-4 text-center text-sm text-muted">
                  Searching…
                </p>
              )}
              {!searching && query.trim() && results.length === 0 && (
                <p className="px-2 py-4 text-center text-sm text-[var(--ms-text-muted)]">
                  No user found with that username.
                </p>
              )}
              <ul>
                {!searching && results.map((person) => {
                  const blocked = profileUi?.isBlocked(person.id) ?? false;
                  const ignored = profileUi?.isIgnored(person.id) ?? false;
                  const ignoredByThem =
                    searchIgnoredIds.has(person.id) ||
                    inboundIgnoredIds.includes(person.id);
                  const blockedByThem =
                    inboundListsReady &&
                    inboundBlockedIds.includes(person.id);
                  const hideContactActions =
                    !inboundListsReady ||
                    ignoredByThem ||
                    blockedByThem;
                  const hideSearchPresence =
                    hidesPresence(person.id) || blockedByThem;
                  const rel = userId
                    ? relationshipFor(userId, person.id, edges)
                    : { status: "none" as const, edge: null };
                  return (
                    <li
                      key={person.id}
                      className="mb-1 flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-surface-hover"
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        onClick={() => profileUi?.openBigProfile(person.id, null, null)}
                      >
                        <UserAvatar
                          username={person.username}
                          avatarUrl={person.avatar_url}
                          size="md"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-foreground">
                            {person.username}
                          </span>
                          <span className="block truncate text-xs text-muted">
                            {blocked
                              ? "Blocked"
                              : ignored
                                ? "Ignored"
                                : ignoredByThem
                                  ? "Unavailable"
                                  : blockedByThem
                                  ? "Blocked you"
                                  : hideSearchPresence
                                    ? statusLabel("offline")
                                    : statusLabel(
                                      resolveDisplayStatus(
                                        presenceFeed?.get(person.id)?.status ??
                                          "offline",
                                        presenceFeed?.get(person.id)
                                          ?.lastSeenAt ?? null,
                                      ),
                                    )}
                          </span>
                        </span>
                      </button>
                      {blocked ? (
                        <button
                          type="button"
                          onClick={() => setUnblockTarget(
                            blockedUsers.find((row) => row.id === person.id) ?? {
                              ...person,
                              blocked_at: new Date().toISOString(),
                            },
                          )}
                          className="rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4e5058]"
                        >
                          Unblock
                        </button>
                      ) : ignored ? (
                        <button
                          type="button"
                          disabled={busyId === person.id}
                          onClick={() => void profileUi?.unignoreUser(person.id)}
                          className="rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4e5058] disabled:opacity-50"
                        >
                          Unignore
                        </button>
                      ) : blockedByThem ? (
                        <button
                          type="button"
                          disabled
                          className="inline-flex cursor-not-allowed items-center gap-1 rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-[#f2b8b5] opacity-90"
                        >
                          <Ban className="h-3.5 w-3.5" strokeWidth={2} />
                          They Blocked You
                        </button>
                      ) : hideContactActions || !edgesReady ? null : (
                        <>
                          {rel.status === "none" && (
                            <button
                              type="button"
                              disabled={busyId === person.id}
                              onClick={() => void handleAdd(person)}
                              className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                            >
                              <UserPlus className="h-3.5 w-3.5" strokeWidth={2} />
                              Add Friend
                            </button>
                          )}
                          {rel.status === "outgoing" && (
                            <span className="rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-[var(--ms-text)]">
                              Request Sent
                            </span>
                          )}
                          {rel.status === "friends" && (
                            <span className="rounded-md bg-accent-muted px-2.5 py-1.5 text-xs font-medium text-accent">
                              Friends
                            </span>
                          )}
                          {rel.status === "incoming" && rel.edge && (
                            <button
                              type="button"
                              disabled={busyId === rel.edge.id}
                              onClick={() => void handleAccept(rel.edge!)}
                              className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                            >
                              Accept
                            </button>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {tab === "ignored" && (
            <ul>
              {loading && (
                <li className="px-3 py-6 text-center text-sm text-muted">
                  Loading ignored users…
                </li>
              )}
              {!loading && ignoredUsers.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-muted">
                  No ignored users.
                </li>
              )}
              {!loading &&
                ignoredUsers.map((person) => (
                  <li
                    key={person.id}
                    className="mb-1 flex items-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-surface-hover"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => profileUi?.openBigProfile(person.id, null, null)}
                    >
                      <span className="relative shrink-0">
                        <UserAvatar
                          username={person.username}
                          avatarUrl={person.avatar_url}
                          size="md"
                        />
                        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-0.5 text-[var(--ms-text-muted)]">
                          <EyeOff className="h-3 w-3" strokeWidth={2} />
                        </span>
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {profileUi?.nicknameFor(person.id) || person.username}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          Ignored
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={unignoreBusyId === person.id}
                      onClick={() => {
                        if (!profileUi) return;
                        setUnignoreBusyId(person.id);
                        void profileUi.unignoreUser(person.id).then((result) => {
                          setUnignoreBusyId(null);
                          if (result.error) setError(result.error);
                          else void refresh();
                        });
                      }}
                      className="rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4e5058] disabled:opacity-50"
                    >
                      Unignore
                    </button>
                  </li>
                ))}
            </ul>
          )}

          {tab === "blocked" && (
            <ul>
              {loading && (
                <li className="px-3 py-6 text-center text-sm text-muted">
                  Loading blocked users…
                </li>
              )}
              {!loading && blockedUsers.length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-muted">
                  No blocked users.
                </li>
              )}
              {!loading &&
                blockedUsers.map((person) => (
                  <li
                    key={person.id}
                    className="mb-1 flex items-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-surface-hover"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => profileUi?.openBigProfile(person.id, null, null)}
                    >
                      <span className="relative shrink-0">
                        <UserAvatar
                          username={person.username}
                          avatarUrl={person.avatar_url}
                          size="md"
                        />
                        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-0.5 text-accent">
                          <Ban className="h-3 w-3" strokeWidth={2} />
                        </span>
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {person.username}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          Blocked
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnblockTarget(person)}
                      className="rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4e5058]"
                    >
                      Unblock
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>

        </div>

        {toast ? (
          <div className="border-t border-[var(--ms-border)] px-4 py-2 text-xs font-medium text-[var(--ms-connected)]">
            {toast}
          </div>
        ) : null}
      </aside>

      <ConfirmModal
        open={!!removeTarget}
        title="Remove friend"
        description={
          removeTarget
            ? `Remove ${removeTarget.other.username} from your friends? Your direct messages with them will stay.`
            : null
        }
        confirmLabel="Remove"
        danger
        busy={removing}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => void confirmRemove()}
      />

      <ConfirmModal
        open={!!unblockTarget}
        title={
          unblockTarget
            ? `Unblock ${unblockTarget.username}?`
            : "Unblock user?"
        }
        description="They will be able to message you and send friend requests again. You will not automatically become friends."
        confirmLabel="Unblock"
        cancelLabel="Cancel"
        busy={unblocking}
        onCancel={() => {
          if (!unblocking) setUnblockTarget(null);
        }}
        onConfirm={() => void confirmUnblock()}
      />
    </>
  );
}
