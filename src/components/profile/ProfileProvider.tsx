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
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useInboundIgnoredUsers } from "@/hooks/useInboundIgnoredUsers";
import { useIgnoredUsers } from "@/hooks/useIgnoredUsers";
import { useFriendNicknames } from "@/hooks/useFriendNicknames";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import {
  friendlyBlockDmMessage,
  loadIsBlockedBy,
} from "@/lib/blocking";
import { displayNameFor, type NicknameMap } from "@/lib/nicknames";
import {
  ensureDmConversation,
  loadFriendsSince,
  loadFriendshipWith,
  loadMutualFriends,
  loadMutualServers,
  type FriendProfile,
  type MutualFriend,
  type MutualServer,
} from "@/lib/friends";
import { messengerDmPath, messengerHomePath } from "@/lib/messenger-routes";
import {
  containFixedStyle,
  messengerPortalRoot,
} from "@/lib/messenger-portal";
import {
  loadProfilePresenceResult,
  presenceOrOffline,
  type ProfilePresence,
} from "@/lib/profile-presence";
import dynamic from "next/dynamic";
import type {
  MutualFocus,
  SmallProfileReadyData,
} from "@/components/profile/SmallProfileCard";
import type { BigProfileReadyData } from "@/components/profile/BigProfileModal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";

const SmallProfileCard = dynamic(
  () =>
    import("@/components/profile/SmallProfileCard").then((m) => ({
      default: m.SmallProfileCard,
    })),
  { ssr: false },
);
const BigProfileModal = dynamic(
  () =>
    import("@/components/profile/BigProfileModal").then((m) => ({
      default: m.BigProfileModal,
    })),
  { ssr: false },
);
const EditProfileModal = dynamic(
  () =>
    import("@/components/profile/EditProfileModal").then((m) => ({
      default: m.EditProfileModal,
    })),
  { ssr: false },
);
import type { Role } from "@/components/messenger/types";
import {
  displayRolesForMember,
  profileNameColorForMember,
} from "@/lib/roles";
import { normalizeProfileTags } from "@/lib/profile-tags";

export type FriendsTab =
  | "online"
  | "friends"
  | "pending"
  | "add"
  | "blocked"
  | "ignored";

/** Active server role snapshot for profile cards opened from a server. */
export type ServerMemberRolesContext = {
  serverId: string;
  roles: Role[];
  /** userId → role ids in that server */
  roleIdsByUserId: Record<string, string[]>;
  /** userId → server nickname. Preview can supply names without roles. */
  nicknamesByUserId: Record<string, string>;
};

type Anchor = { top: number; left: number };

type ProfileContextValue = {
  openSmallProfile: (userId: string, anchorEl?: HTMLElement | null) => void;
  openBigProfile: (
    userId: string,
    focus?: MutualFocus | null,
    miniRoot?: HTMLElement | null,
  ) => void;
  openEditProfile: () => void;
  openFriends: (tab?: FriendsTab) => void;
  closeFriends: () => void;
  friendsOpen: boolean;
  friendsTab: FriendsTab;
  setFriendsTab: (tab: FriendsTab) => void;
  messageUser: (userId: string) => Promise<{ error: string | null }>;
  isBlocked: (userId: string | null | undefined) => boolean;
  blockedIds: string[];
  blockedLoading: boolean;
  requestBlock: (userId: string, username: string) => void;
  unblockUser: (userId: string) => Promise<{ error: string | null }>;
  isIgnored: (userId: string | null | undefined) => boolean;
  ignoredIds: string[];
  ignoredLoading: boolean;
  requestIgnore: (userId: string, username: string) => void;
  unignoreUser: (userId: string) => Promise<{ error: string | null }>;
  nicknames: NicknameMap;
  nicknameFor: (userId: string | null | undefined) => string | null;
  setNickname: (
    friendId: string,
    nickname: string,
  ) => Promise<{ error: string | null }>;
  /** Set by MessengerShell when viewing a server; cleared in DMs/home. */
  setServerMemberRoles: (ctx: ServerMemberRolesContext | null) => void;
  serverMemberRoles: ServerMemberRolesContext | null;
};

const ProfileContext = createContext<ProfileContextValue | null>(null);

function clampCardPosition(anchor?: DOMRect | null): Anchor {
  const width = 300;
  // Prefer a taller estimate so the first paint stays on-screen before ResizeObserver runs.
  const height = 420;
  if (!anchor) {
    return {
      top: Math.max(24, window.innerHeight / 2 - height / 2),
      left: Math.max(24, window.innerWidth / 2 - width / 2),
    };
  }
  let left = anchor.right + 10;
  if (left + width > window.innerWidth - 8) left = anchor.left - width - 10;
  if (left < 8) left = 8;
  let top = anchor.top;
  if (top + height > window.innerHeight - 8) {
    top = Math.max(8, window.innerHeight - height - 8);
  }
  return { top, left };
}

async function loadProfileBlockedBy(userId: string) {
  let result = await loadIsBlockedBy(userId);
  if (result.error) result = await loadIsBlockedBy(userId);
  return result;
}

type PresenceFallback = Pick<
  FriendProfile,
  | "status"
  | "status_text"
  | "last_seen_at"
  | "manual_status"
  | "manual_status_expires_at"
  | "status_text_expires_at"
>;

function presenceFromFallback(
  fallback: PresenceFallback,
): Omit<ProfilePresence, "id"> {
  return {
    status: fallback.status,
    status_text: fallback.status_text,
    last_seen_at: fallback.last_seen_at ?? null,
    manual_status: fallback.manual_status ?? null,
    manual_status_expires_at: fallback.manual_status_expires_at ?? null,
    status_text_expires_at: fallback.status_text_expires_at ?? null,
  };
}

async function fetchProfile(
  userId: string,
  fallback?: PresenceFallback | null,
): Promise<{ profile: FriendProfile | null; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, username, avatar_url, bio, banner_url, banner_color, created_at, profile_tags",
    )
    .eq("id", userId)
    .maybeSingle();
  if (error) return { profile: null, error: error.message };
  if (!data) return { profile: null, error: null };
  const loaded = await loadProfilePresenceResult([userId]);
  // A failed presence read must not rewrite a known card, especially self, as Invisible.
  const presence =
    loaded.error && fallback
      ? presenceFromFallback(fallback)
      : presenceOrOffline(loaded.map, userId);
  return {
    profile: {
      id: data.id,
      username: data.username,
      avatar_url: data.avatar_url,
      status: presence.status,
      status_text: presence.status_text,
      last_seen_at: presence.last_seen_at,
      manual_status: presence.manual_status,
      manual_status_expires_at: presence.manual_status_expires_at,
      status_text_expires_at: presence.status_text_expires_at,
      bio: data.bio,
      banner_url: data.banner_url,
      banner_color: data.banner_color,
      created_at: data.created_at,
      profile_tags: normalizeProfileTags(data.profile_tags),
    },
    error: null,
  };
}

async function loadProfileWithRetry(
  userId: string,
  fallback?: PresenceFallback | null,
) {
  let loaded = await fetchProfile(userId, fallback);
  if (loaded.error) loaded = await fetchProfile(userId, fallback);
  return loaded;
}

async function loadMutualsWithRetry(userId: string) {
  let friendsResult = await loadMutualFriends(userId);
  let serversResult = await loadMutualServers(userId);
  if (friendsResult.error) friendsResult = await loadMutualFriends(userId);
  if (serversResult.error) serversResult = await loadMutualServers(userId);
  return { friendsResult, serversResult };
}

export function ProfileProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const mini = useOptionalMiniMessenger();
  const openReqRef = useRef(0);
  const { user, profile: current } = useCurrentProfile();
  const {
    blockedIds,
    isBlocked,
    blockUser,
    unblockUser: unblockUserFn,
    loading: blockedLoading,
  } = useBlockedUsers();
  const {
    ignoredIds,
    isIgnored,
    ignoreUser: ignoreUserFn,
    unignoreUser: unignoreUserFn,
    loading: ignoredLoading,
  } = useIgnoredUsers();
  const {
    nicknames,
    nicknameFor,
    setNickname,
  } = useFriendNicknames();
  const { inboundBlockedIds, inboundReady, hidesPresence } =
    useInboundBlockedUsers();
  const { inboundIgnoredIds, inboundIgnoreReady } = useInboundIgnoredUsers();
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [profileFriendsEpoch, setProfileFriendsEpoch] = useState(0);
  const [profileCardsEpoch, setProfileCardsEpoch] = useState(0);
  const lastProfileFriendsResubAtRef = useRef(0);
  const lastProfileCardsResubAtRef = useRef(0);
  const [friendsTab, setFriendsTab] = useState<FriendsTab>("friends");
  const [small, setSmall] = useState<{
    profile: FriendProfile;
    top: number;
    left: number;
    ready: SmallProfileReadyData;
    ignoredByThem?: boolean;
    miniRoot?: HTMLElement | null;
  } | null>(null);
  const [big, setBig] = useState<{
    profile: FriendProfile;
    ready: BigProfileReadyData;
    ignoredByThem?: boolean;
    miniRoot?: HTMLElement | null;
  } | null>(null);
  const overlayMiniRootRef = useRef<HTMLElement | null>(null);
  function liveMiniRoot(root: HTMLElement | null | undefined) {
    return root && root !== document.body && root.isConnected ? root : null;
  }
  const [bigFocus, setBigFocus] = useState<MutualFocus | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [blockTarget, setBlockTarget] = useState<{
    id: string;
    username: string;
  } | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [ignoreTarget, setIgnoreTarget] = useState<{
    id: string;
    username: string;
  } | null>(null);
  const [ignoring, setIgnoring] = useState(false);
  const [messageNotice, setMessageNotice] = useState<string | null>(null);
  const [serverMemberRoles, setServerMemberRoles] =
    useState<ServerMemberRolesContext | null>(null);
  const profileDisplayName = useCallback(
    (userId: string, username: string) =>
      displayNameFor(userId, username, {
        allowFriendNickname: true,
        nicknames,
        serverNickname:
          serverMemberRoles?.nicknamesByUserId?.[userId] ?? null,
      }),
    [nicknames, serverMemberRoles],
  );

  // Close overlays when leaving messenger ↔ site pages (not every channel switch).
  const routeSection = pathname.startsWith("/messenger")
    ? "messenger"
    : pathname.split("/")[1] || "home";
  useEffect(() => {
    openReqRef.current += 1;
    setFriendsOpen(false);
    setSmall(null);
    setBig(null);
    setBigFocus(null);
    setEditOpen(false);
    setBlockTarget(null);
    setIgnoreTarget(null);
    setMessageNotice(null);
  }, [routeSection]);

  const openSmallFriendId =
    user && small && small.profile.id !== user.id && !small.ready.restricted
      ? small.profile.id
      : null;
  const openBigFriendId =
    user && big && big.profile.id !== user.id && !big.ready.restricted
      ? big.profile.id
      : null;

  // Keep open profile cards' friendship status in sync with friends panel / other tabs.
  useEffect(() => {
    if (!user) return;
    const openIds = [...new Set(
      [openSmallFriendId, openBigFriendId].filter(
        (id): id is string => !!id,
      ),
    )];
    if (openIds.length === 0) return;

    let cancelled = false;
    async function refreshOpenFriendships() {
      for (const otherId of openIds) {
        const friendship = await loadFriendshipWith(otherId);
        if (cancelled) return;
        if (friendship.error) continue;
        const since =
          friendship.status === "friends"
            ? await loadFriendsSince(otherId)
            : { friendsSince: null as string | null };
        if (cancelled) return;
        setSmall((prev) => {
          if (!prev || prev.profile.id !== otherId) return prev;
          if (
            prev.ready.friendStatus === friendship.status &&
            prev.ready.friendEdgeId === friendship.edgeId
          ) {
            return prev;
          }
          return {
            ...prev,
            ready: {
              ...prev.ready,
              friendStatus: friendship.status,
              friendEdgeId: friendship.edgeId,
            },
          };
        });
        setBig((prev) => {
          if (!prev || prev.profile.id !== otherId) return prev;
          if (
            prev.ready.friendStatus === friendship.status &&
            prev.ready.friendEdgeId === friendship.edgeId &&
            prev.ready.friendsSince === since.friendsSince
          ) {
            return prev;
          }
          return {
            ...prev,
            ready: {
              ...prev.ready,
              friendStatus: friendship.status,
              friendEdgeId: friendship.edgeId,
              friendsSince: since.friendsSince,
            },
          };
        });
      }
    }

    const supabase = createClient();
    const channel = supabase
      .channel(`profile-open-friends:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friends" },
        () => {
          void refreshOpenFriendships();
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refreshOpenFriendships();
          const now = Date.now();
          if (now - lastProfileFriendsResubAtRef.current < 5_000) return;
          lastProfileFriendsResubAtRef.current = now;
          setProfileFriendsEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void refreshOpenFriendships();
      const now = Date.now();
      if (now - lastProfileFriendsResubAtRef.current < 5_000) return;
      lastProfileFriendsResubAtRef.current = now;
      setProfileFriendsEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [user, openSmallFriendId, openBigFriendId, profileFriendsEpoch]);

  // Close an open card only when a block is applied while that card is already up.
  // Opening an already-blocked profile must keep the blocked-card UI visible.
  const prevBlockedIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!user) {
      prevBlockedIdsRef.current = null;
      return;
    }
    if (blockedLoading) {
      prevBlockedIdsRef.current = null;
      return;
    }
    const next = new Set(blockedIds);
    const prev = prevBlockedIdsRef.current;
    prevBlockedIdsRef.current = next;
    if (!prev) return;
    if (
      small &&
      small.profile.id !== user.id &&
      next.has(small.profile.id) &&
      !prev.has(small.profile.id)
    ) {
      openReqRef.current += 1;
      setSmall(null);
    }
    if (
      big &&
      big.profile.id !== user.id &&
      next.has(big.profile.id) &&
      !prev.has(big.profile.id)
    ) {
      openReqRef.current += 1;
      setBig(null);
      setBigFocus(null);
    }
  }, [user, small, big, blockedIds, blockedLoading]);

  // If they block or unblock you while the card is open, refresh restriction.
  useEffect(() => {
    if (!user || !inboundReady) return;
    let cancelled = false;

    async function syncOpenRestriction(
      profileId: string,
      currentlyRestricted: boolean,
      kind: "small" | "big",
    ) {
      const inbound = hidesPresence(profileId);
      if (inbound === currentlyRestricted) return;
      if (inbound) {
        if (kind === "small") {
          setSmall((prev) => {
            if (!prev || prev.profile.id !== profileId || prev.ready.restricted) {
              return prev;
            }
            return {
              ...prev,
              ready: {
                ...prev.ready,
                restricted: true,
                mutualFriends: [],
                mutualServers: [],
                friendStatus: "none",
                friendEdgeId: null,
              },
            };
          });
          return;
        }
        setBig((prev) => {
          if (!prev || prev.profile.id !== profileId || prev.ready.restricted) {
            return prev;
          }
          return {
            ...prev,
            ready: {
              ...prev.ready,
              restricted: true,
              mutualFriends: [],
              mutualServers: [],
              friendsSince: null,
              friendStatus: "none",
              friendEdgeId: null,
            },
          };
        });
        return;
      }

      const blockedByResult = await loadProfileBlockedBy(profileId);
      if (cancelled || blockedByResult.error || blockedByResult.blockedByThem) {
        return;
      }
      const [friendsResult, serversResult, friendship, sinceResult] =
        await Promise.all([
          loadMutualFriends(profileId),
          loadMutualServers(profileId),
          loadFriendshipWith(profileId),
          kind === "big"
            ? loadFriendsSince(profileId)
            : Promise.resolve({ friendsSince: null as string | null }),
        ]);
      if (cancelled) return;
      if (friendship.error) return;
      if (friendsResult.error || serversResult.error) return;
      if (kind === "small") {
        setSmall((prev) => {
          if (!prev || prev.profile.id !== profileId) return prev;
          return {
            ...prev,
            ready: {
              ...prev.ready,
              restricted: false,
              mutualFriends: friendsResult.friends,
              mutualServers: serversResult.servers,
              friendStatus: friendship.status,
              friendEdgeId: friendship.edgeId,
            },
          };
        });
        return;
      }
      setBig((prev) => {
        if (!prev || prev.profile.id !== profileId) return prev;
        return {
          ...prev,
          ready: {
            ...prev.ready,
            restricted: false,
            mutualFriends: friendsResult.friends,
            mutualServers: serversResult.servers,
            friendsSince: sinceResult.friendsSince,
            friendStatus: friendship.status,
            friendEdgeId: friendship.edgeId,
          },
        };
      });
    }

    if (small && small.profile.id !== user.id && !isBlocked(small.profile.id)) {
      void syncOpenRestriction(
        small.profile.id,
        small.ready.restricted,
        "small",
      );
    }
    if (big && big.profile.id !== user.id && !isBlocked(big.profile.id)) {
      void syncOpenRestriction(big.profile.id, big.ready.restricted, "big");
    }

    return () => {
      cancelled = true;
    };
  }, [
    user,
    small,
    big,
    hidesPresence,
    inboundBlockedIds,
    isBlocked,
    blockedIds,
    inboundReady,
  ]);

  // If they ignore or unignore you while the card is open, hide contact actions.
  useEffect(() => {
    if (!user || !inboundIgnoreReady) return;
    const syncIgnore = (
      profileId: string,
      currentlyIgnored: boolean,
      kind: "small" | "big",
    ) => {
      const ignored = inboundIgnoredIds.includes(profileId);
      if (ignored === currentlyIgnored) return;
      if (kind === "small") {
        setSmall((prev) => {
          if (!prev || prev.profile.id !== profileId) return prev;
          return { ...prev, ignoredByThem: ignored };
        });
        return;
      }
      setBig((prev) => {
        if (!prev || prev.profile.id !== profileId) return prev;
        return { ...prev, ignoredByThem: ignored };
      });
    };
    if (small && small.profile.id !== user.id) {
      syncIgnore(small.profile.id, !!small.ignoredByThem, "small");
    }
    if (big && big.profile.id !== user.id) {
      syncIgnore(big.profile.id, !!big.ignoredByThem, "big");
    }
  }, [
    user,
    small,
    big,
    inboundIgnoredIds,
    inboundIgnoreReady,
  ]);

  // Refresh open profile cards when that user edits avatar/banner/bio/username.
  useEffect(() => {
    const openIds = [
      ...new Set(
        [small?.profile.id, big?.profile.id].filter(
          (id): id is string => !!id,
        ),
      ),
    ];
    if (openIds.length === 0) return;

    let cancelled = false;
    const supabase = createClient();
    async function refreshOpenProfiles() {
      for (const id of openIds) {
        const previous =
          (small?.profile.id === id ? small.profile : null) ??
          (big?.profile.id === id ? big.profile : null);
        const loaded = await loadProfileWithRetry(id, previous);
        const next = loaded.profile;
        if (cancelled || loaded.error || !next) continue;
        setSmall((prev) =>
          prev && prev.profile.id === id
            ? { ...prev, profile: { ...prev.profile, ...next } }
            : prev,
        );
        setBig((prev) =>
          prev && prev.profile.id === id
            ? { ...prev, profile: { ...prev.profile, ...next } }
            : prev,
        );
      }
    }
    const channel = supabase
      .channel(`profile-open-profiles:${openIds.join(":")}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        (payload) => {
          const row = payload.new as FriendProfile | null;
          if (!row?.id || !openIds.includes(row.id)) return;
          if (cancelled) return;
          const merged = {
            username: row.username,
            avatar_url: row.avatar_url,
            bio: row.bio,
            banner_url: row.banner_url,
            banner_color: row.banner_color,
            profile_tags: normalizeProfileTags(row.profile_tags),
          };
          setSmall((prev) =>
            prev && prev.profile.id === row.id
              ? { ...prev, profile: { ...prev.profile, ...merged } }
              : prev,
          );
          setBig((prev) =>
            prev && prev.profile.id === row.id
              ? { ...prev, profile: { ...prev.profile, ...merged } }
              : prev,
          );
          void loadProfilePresenceResult([row.id]).then((loaded) => {
            if (cancelled || loaded.error) return;
            const presence = presenceOrOffline(loaded.map, row.id);
            setSmall((prev) =>
              prev && prev.profile.id === row.id
                ? { ...prev, profile: { ...prev.profile, ...presence } }
                : prev,
            );
            setBig((prev) =>
              prev && prev.profile.id === row.id
                ? { ...prev, profile: { ...prev.profile, ...presence } }
                : prev,
            );
          });
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refreshOpenProfiles();
          const now = Date.now();
          if (now - lastProfileCardsResubAtRef.current < 5_000) return;
          lastProfileCardsResubAtRef.current = now;
          setProfileCardsEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      void refreshOpenProfiles();
      const now = Date.now();
      if (now - lastProfileCardsResubAtRef.current < 5_000) return;
      lastProfileCardsResubAtRef.current = now;
      setProfileCardsEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [small?.profile.id, big?.profile.id, profileCardsEpoch]);

  // Keep own big/small profile status + expiry labels in sync after StatusPicker /
  // heartbeat / timed revert (clear_expired_status_text).
  useEffect(() => {
    if (!current) return;
    setBig((prev) => {
      if (!prev || prev.profile.id !== current.id) return prev;
      const p = prev.profile;
      const nextTags = normalizeProfileTags(current.profile_tags);
      const tagsSame =
        (p.profile_tags ?? []).join(",") === nextTags.join(",");
      if (
        p.status === current.status &&
        p.status_text === current.status_text &&
        p.last_seen_at === current.last_seen_at &&
        p.manual_status === current.manual_status &&
        p.manual_status_expires_at === current.manual_status_expires_at &&
        p.status_text_expires_at === current.status_text_expires_at &&
        p.avatar_url === current.avatar_url &&
        p.username === current.username &&
        p.bio === current.bio &&
        p.banner_url === current.banner_url &&
        p.banner_color === current.banner_color &&
        tagsSame
      ) {
        return prev;
      }
      return {
        ...prev,
        profile: {
          ...p,
          status: current.status,
          status_text: current.status_text,
          last_seen_at: current.last_seen_at,
          manual_status: current.manual_status,
          manual_status_expires_at: current.manual_status_expires_at,
          status_text_expires_at: current.status_text_expires_at,
          avatar_url: current.avatar_url,
          username: current.username,
          bio: current.bio,
          banner_url: current.banner_url,
          banner_color: current.banner_color,
          profile_tags: nextTags,
        },
      };
    });
    setSmall((prev) => {
      if (!prev || prev.profile.id !== current.id) return prev;
      const p = prev.profile;
      const nextTags = normalizeProfileTags(current.profile_tags);
      const tagsSame =
        (p.profile_tags ?? []).join(",") === nextTags.join(",");
      if (
        p.status === current.status &&
        p.status_text === current.status_text &&
        p.last_seen_at === current.last_seen_at &&
        p.manual_status === current.manual_status &&
        p.manual_status_expires_at === current.manual_status_expires_at &&
        p.status_text_expires_at === current.status_text_expires_at &&
        p.avatar_url === current.avatar_url &&
        p.username === current.username &&
        p.bio === current.bio &&
        p.banner_url === current.banner_url &&
        p.banner_color === current.banner_color &&
        tagsSame
      ) {
        return prev;
      }
      return {
        ...prev,
        profile: {
          ...p,
          status: current.status,
          status_text: current.status_text,
          last_seen_at: current.last_seen_at,
          manual_status: current.manual_status,
          manual_status_expires_at: current.manual_status_expires_at,
          status_text_expires_at: current.status_text_expires_at,
          avatar_url: current.avatar_url,
          username: current.username,
          bio: current.bio,
          banner_url: current.banner_url,
          banner_color: current.banner_color,
          profile_tags: nextTags,
        },
      };
    });
  }, [
    current?.id,
    current?.status,
    current?.status_text,
    current?.last_seen_at,
    current?.manual_status,
    current?.manual_status_expires_at,
    current?.status_text_expires_at,
    current?.avatar_url,
    current?.username,
    current?.bio,
    current?.banner_url,
    current?.banner_color,
    current?.profile_tags,
  ]);

  const messageUser = useCallback(
    async (userId: string) => {
      if (!user || userId === user.id) return { error: null };
      if (isBlocked(userId)) {
        const error = "You blocked this user. Unblock them to send messages.";
        setMessageNotice(error);
        return { error };
      }
      if (ignoredLoading || isIgnored(userId)) {
        const error = isIgnored(userId)
          ? "Unignore them to message them."
          : "Ignore list is still loading.";
        setMessageNotice(error);
        return { error };
      }
      const supabase = createClient();
      const { data: ignoredEither, error: ignoreError } = await supabase.rpc(
        "are_users_ignored",
        { a: user.id, b: userId },
      );
      if (ignoreError || ignoredEither) {
        const error = ignoreError
          ? "Could not check ignore status."
          : "This user isn't accepting messages from you.";
        setMessageNotice(error);
        return { error };
      }
      const { blockedByThem } = await loadIsBlockedBy(userId);
      if (blockedByThem) {
        const error = "This user has blocked you.";
        setMessageNotice(error);
        return { error };
      }
      const { conversationId, error } = await ensureDmConversation(userId);
      if (!error && conversationId) {
        const href = messengerDmPath(conversationId);
        if (mini?.allowed) {
          mini.setPath(href);
          mini.openPanel();
        } else {
          router.push(href);
        }
        return { error: null };
      }
      const blockedMsg = friendlyBlockDmMessage(error);
      if (blockedMsg) {
        setMessageNotice(blockedMsg);
        return { error: blockedMsg };
      }
      if (error) {
        setMessageNotice(error);
        return { error };
      }
      const fallbackHref = `${messengerHomePath()}?dm=${userId}`;
      if (mini?.allowed) {
        mini.setPath(fallbackHref);
        mini.openPanel();
      } else {
        router.push(fallbackHref);
      }
      return { error: null };
    },
    [user, router, mini, isBlocked, isIgnored, ignoredLoading],
  );

  const openSmallProfile = useCallback(
    async (userId: string, anchorEl?: HTMLElement | null) => {
      const reqId = ++openReqRef.current;
      // Capture anchor before async work so scroll/layout can't move it.
      const anchorRect = anchorEl?.getBoundingClientRect() ?? null;
      const miniRoot =
        typeof document !== "undefined"
          ? messengerPortalRoot(anchorEl ?? null)
          : null;
      const containedRoot =
        miniRoot && miniRoot !== document.body ? miniRoot : null;
      const isSelf = !!user && user.id === userId;

      // Load everything before opening so the card appears as one finished piece.
      const [loadedProfile, blockedByResult, ignoreResult] = await Promise.all([
        loadProfileWithRetry(userId, isSelf ? current : null),
        isSelf
          ? Promise.resolve({ blockedByThem: false, error: null as string | null })
          : loadProfileBlockedBy(userId),
        isSelf
          ? Promise.resolve({ ignored: false, error: null as string | null })
          : createClient()
              .rpc("are_users_ignored", { a: user!.id, b: userId })
              .then(({ data, error }) => ({
                ignored: data === true,
                error: error?.message ?? null,
              })),
      ]);
      if (loadedProfile.error || !loadedProfile.profile) return;
      const profile = loadedProfile.profile;
      // A transport error is not a block. Leave the previous card closed.
      if (!isSelf && (blockedByResult.error || ignoreResult.error)) return;

      const restricted = blockedByResult.blockedByThem;
      const emptyFriends = {
        friends: [] as MutualFriend[],
        error: null as string | null,
      };
      const emptyServers = {
        servers: [] as MutualServer[],
        error: null as string | null,
      };

      const [mutuals, friendship] = await Promise.all([
        isSelf || restricted
          ? Promise.resolve({
              friendsResult: emptyFriends,
              serversResult: emptyServers,
            })
          : loadMutualsWithRetry(userId),
        isSelf || restricted
          ? Promise.resolve({
              status: "none" as const,
              edgeId: null,
              error: null as string | null,
            })
          : loadFriendshipWith(userId),
      ]);
      const { friendsResult, serversResult } = mutuals;

      if (reqId !== openReqRef.current) return;
      if (friendship.error) return;
      if (friendsResult.error || serversResult.error) return;
      const pos = clampCardPosition(anchorRect);
      setSmall({
        profile,
        ...pos,
        ready: {
          mutualFriends: friendsResult.friends,
          mutualServers: serversResult.servers,
          friendStatus: friendship.status,
          friendEdgeId: friendship.edgeId,
          restricted,
        },
        ignoredByThem: ignoreResult.ignored,
        miniRoot: containedRoot,
      });
      overlayMiniRootRef.current = containedRoot;
    },
    [user, current],
  );

  const openBigProfile = useCallback(async (
    userId: string,
    focus: MutualFocus | null = null,
    miniRootHint?: HTMLElement | null,
  ) => {
    const reqId = ++openReqRef.current;
    const isSelf = !!user && user.id === userId;
    const [loadedProfile, blockedByResult, ignoreResult] = await Promise.all([
      loadProfileWithRetry(userId, isSelf ? current : null),
      isSelf
        ? Promise.resolve({ blockedByThem: false, error: null as string | null })
        : loadProfileBlockedBy(userId),
      isSelf
        ? Promise.resolve({ ignored: false, error: null as string | null })
        : createClient()
            .rpc("are_users_ignored", { a: user!.id, b: userId })
            .then(({ data, error }) => ({
              ignored: data === true,
              error: error?.message ?? null,
            })),
    ]);
    if (
      loadedProfile.error ||
      !loadedProfile.profile ||
      reqId !== openReqRef.current
    ) {
      return;
    }
    const profile = loadedProfile.profile;
    // A transport error is not a block. Do not paint the blocked-you profile.
    if (!isSelf && (blockedByResult.error || ignoreResult.error)) return;

    const restricted = blockedByResult.blockedByThem;
    const emptyFriends = {
      friends: [] as MutualFriend[],
      error: null as string | null,
    };
    const emptyServers = {
      servers: [] as MutualServer[],
      error: null as string | null,
    };

    const [mutuals, friendship, sinceResult] =
      await Promise.all([
        isSelf || restricted
          ? Promise.resolve({
              friendsResult: emptyFriends,
              serversResult: emptyServers,
            })
          : loadMutualsWithRetry(userId),
        isSelf || restricted
          ? Promise.resolve({
              status: "none" as const,
              edgeId: null,
              error: null as string | null,
            })
          : loadFriendshipWith(userId),
        isSelf || restricted
          ? Promise.resolve({ friendsSince: null as string | null })
          : loadFriendsSince(userId),
      ]);
    const { friendsResult, serversResult } = mutuals;

    if (reqId !== openReqRef.current) return;
    if (friendship.error) return;
    if (friendsResult.error || serversResult.error) return;
    const miniRoot = liveMiniRoot(
      miniRootHint !== undefined
        ? miniRootHint
        : (small?.miniRoot ?? big?.miniRoot ?? null),
    );
    overlayMiniRootRef.current = miniRoot;
    setSmall(null);
    setBigFocus(focus);
    setBig({
      profile,
      ready: {
        mutualFriends: friendsResult.friends,
        mutualServers: serversResult.servers,
        friendsSince: sinceResult.friendsSince,
        friendStatus: friendship.status,
        friendEdgeId: friendship.edgeId,
        restricted,
      },
      ignoredByThem: ignoreResult.ignored,
      miniRoot,
    });
  }, [user, current, small?.miniRoot, big?.miniRoot]);

  const openEditProfile = useCallback(async () => {
    if (!user) return;
    const profile =
      big?.profile.id === user.id
        ? big.profile
        : (await loadProfileWithRetry(user.id, current)).profile ??
          (current
            ? {
                id: current.id,
                username: current.username,
                avatar_url: current.avatar_url,
                status: current.status,
                status_text: current.status_text,
                last_seen_at: current.last_seen_at,
                manual_status: current.manual_status,
                bio: current.bio,
                banner_url: current.banner_url,
                banner_color: current.banner_color,
                created_at: current.created_at,
              }
            : null);
    if (!profile) return;
    setBig((prev) =>
      prev && prev.profile.id === profile.id
        ? { ...prev, profile }
        : {
            profile,
            ready: {
              mutualFriends: [],
              mutualServers: [],
              friendsSince: null,
              friendStatus: "none",
              friendEdgeId: null,
              restricted: false,
            },
            miniRoot: overlayMiniRootRef.current,
          },
    );
    setEditOpen(true);
  }, [user, big, current]);

  const openFriends = useCallback((tab: FriendsTab = "friends") => {
    setFriendsTab(tab);
    setFriendsOpen(true);
  }, []);

  const closeFriends = useCallback(() => setFriendsOpen(false), []);

  const requestBlock = useCallback((userId: string, username: string) => {
    if (!user || userId === user.id) return;
    setBlockTarget({ id: userId, username });
  }, [user]);

  const requestIgnore = useCallback((userId: string, username: string) => {
    if (!user || userId === user.id) return;
    setIgnoreTarget({ id: userId, username });
  }, [user]);

  const confirmBlock = useCallback(async () => {
    if (!blockTarget) return;
    setBlocking(true);
    const { error } = await blockUser(blockTarget.id);
    setBlocking(false);
    if (error) return;
    const blockedId = blockTarget.id;
    setBlockTarget(null);
    setSmall((prev) => (prev?.profile.id === blockedId ? null : prev));
    setBig((prev) => (prev?.profile.id === blockedId ? null : prev));
    setBigFocus(null);
    setEditOpen(false);
  }, [blockTarget, blockUser]);

  const confirmIgnore = useCallback(async () => {
    if (!ignoreTarget) return;
    setIgnoring(true);
    const { error } = await ignoreUserFn(ignoreTarget.id);
    setIgnoring(false);
    if (error) return;
    setIgnoreTarget(null);
  }, [ignoreTarget, ignoreUserFn]);

  const value = useMemo<ProfileContextValue>(
    () => ({
      openSmallProfile,
      openBigProfile,
      openEditProfile,
      openFriends,
      closeFriends,
      friendsOpen,
      friendsTab,
      setFriendsTab,
      messageUser,
      isBlocked,
      blockedIds,
      blockedLoading,
      requestBlock,
      unblockUser: unblockUserFn,
      isIgnored,
      ignoredIds,
      ignoredLoading,
      requestIgnore,
      unignoreUser: unignoreUserFn,
      nicknames,
      nicknameFor,
      setNickname,
      setServerMemberRoles,
      serverMemberRoles,
    }),
    [
      openSmallProfile,
      openBigProfile,
      openEditProfile,
      openFriends,
      closeFriends,
      friendsOpen,
      friendsTab,
      messageUser,
      isBlocked,
      blockedIds,
      blockedLoading,
      requestBlock,
      unblockUserFn,
      isIgnored,
      ignoredIds,
      ignoredLoading,
      requestIgnore,
      unignoreUserFn,
      nicknames,
      nicknameFor,
      setNickname,
      serverMemberRoles,
    ],
  );

  const smallRoleIds =
    small && serverMemberRoles
      ? (serverMemberRoles.roleIdsByUserId[small.profile.id] ?? [])
      : [];
  const smallRoles =
    small && serverMemberRoles
      ? displayRolesForMember(serverMemberRoles.roles, smallRoleIds)
      : [];
  const smallNameColor =
    small && serverMemberRoles
      ? profileNameColorForMember(serverMemberRoles.roles, smallRoleIds)
      : null;

  const bigRoleIds =
    big && serverMemberRoles
      ? (serverMemberRoles.roleIdsByUserId[big.profile.id] ?? [])
      : [];
  const bigRoles =
    big && serverMemberRoles
      ? displayRolesForMember(serverMemberRoles.roles, bigRoleIds)
      : [];
  const bigNameColor =
    big && serverMemberRoles
      ? profileNameColorForMember(serverMemberRoles.roles, bigRoleIds)
      : null;

  useEffect(() => {
    if (mini?.open && !mini.minimized) return;
    overlayMiniRootRef.current = null;
    if (small?.miniRoot || big?.miniRoot) {
      openReqRef.current += 1;
      setSmall(null);
      setBig(null);
      setEditOpen(false);
      setBlockTarget(null);
      setIgnoreTarget(null);
      setMessageNotice(null);
    }
  }, [mini?.open, mini?.minimized, small?.miniRoot, big?.miniRoot]);

  // Small card Escape — skip when big profile is on top (it registers its own).
  useEscapeToClose(!!small && !big && !editOpen, () => {
    openReqRef.current += 1;
    setSmall(null);
  });

  return (
    <ProfileContext.Provider value={value}>
      {children}

      {small && (() => {
        const miniRoot = liveMiniRoot(small.miniRoot);
        const cardPos = miniRoot
          ? containFixedStyle({ top: small.top, left: small.left }, miniRoot)
          : { top: small.top, left: small.left };
        const card = (
        <>
          <button
            type="button"
            className={`${miniRoot ? "absolute" : "fixed"} inset-0 z-[94]`}
            aria-label="Close profile card"
            onClick={() => {
              openReqRef.current += 1;
              setSmall(null);
            }}
          />
          <SmallProfileCard
            key={small.profile.id}
            profile={small.profile}
            top={typeof cardPos.top === "number" ? cardPos.top : small.top}
            left={typeof cardPos.left === "number" ? cardPos.left : small.left}
            contained={!!miniRoot}
            ready={small.ready}
            isSelf={!!user && small.profile.id === user.id}
            isBlocked={isBlocked(small.profile.id)}
            listsPending={blockedLoading || ignoredLoading}
            onClose={() => {
              openReqRef.current += 1;
              setSmall(null);
            }}
            onMessage={() => {
              const id = small.profile.id;
              openReqRef.current += 1;
              setSmall(null);
              void messageUser(id);
            }}
            onViewProfile={() => {
              const id = small.profile.id;
              setSmall(null);
              void openBigProfile(id, null, small.miniRoot ?? null);
            }}
            onViewMutuals={(section) => {
              const id = small.profile.id;
              setSmall(null);
              void openBigProfile(id, section, small.miniRoot ?? null);
            }}
            onBlock={() =>
              requestBlock(small.profile.id, small.profile.username)
            }
            onUnblock={() => void unblockUserFn(small.profile.id)}
            isIgnored={isIgnored(small.profile.id)}
            ignoredByThem={!!small.ignoredByThem}
            displayName={profileDisplayName(
              small.profile.id,
              small.profile.username,
            )}
            nicknameFor={nicknameFor}
            nameColor={smallNameColor}
            roles={smallRoles}
            onIgnore={() =>
              requestIgnore(small.profile.id, small.profile.username)
            }
            onUnignore={() => void unignoreUserFn(small.profile.id)}
          />
        </>
        );
        return miniRoot && typeof document !== "undefined"
          ? createPortal(card, miniRoot)
          : card;
      })()}

      {big && (
        <BigProfileModal
          key={big.profile.id}
          profile={big.profile}
          ready={big.ready}
          isSelf={!!user && big.profile.id === user.id}
          isBlocked={isBlocked(big.profile.id)}
          listsPending={blockedLoading || ignoredLoading}
          isIgnored={isIgnored(big.profile.id)}
          ignoredByThem={!!big.ignoredByThem}
          displayName={profileDisplayName(big.profile.id, big.profile.username)}
          nickname={nicknameFor(big.profile.id)}
          nicknameFor={nicknameFor}
          nameColor={bigNameColor}
          roles={bigRoles}
          focusSection={bigFocus}
          onClose={() => {
            openReqRef.current += 1;
            setBig(null);
            setBigFocus(null);
            if (!small) overlayMiniRootRef.current = null;
          }}
          onMessage={() => {
            const id = big.profile.id;
            openReqRef.current += 1;
            setBig(null);
            setBigFocus(null);
            void messageUser(id);
          }}
          onEdit={() => setEditOpen(true)}
          onOpenProfile={(userId) => {
            void openBigProfile(userId, null, big.miniRoot ?? null);
          }}
          onBlock={() => requestBlock(big.profile.id, big.profile.username)}
          onUnblock={() => void unblockUserFn(big.profile.id)}
          onIgnore={() => requestIgnore(big.profile.id, big.profile.username)}
          onUnignore={() => void unignoreUserFn(big.profile.id)}
          onSaveNickname={(nickname) => setNickname(big.profile.id, nickname)}
          portalRoot={liveMiniRoot(big.miniRoot)}
        />
      )}

      {editOpen && big && user && big.profile.id === user.id && (
        <EditProfileModal
          open={editOpen}
          profile={big.profile}
          onClose={() => setEditOpen(false)}
          onSaved={(next) => {
            setBig((prev) =>
              prev && prev.profile.id === next.id
                ? { ...prev, profile: { ...prev.profile, ...next } }
                : prev,
            );
            setSmall((prev) =>
              prev && prev.profile.id === next.id
                ? { ...prev, profile: { ...prev.profile, ...next } }
                : prev,
            );
          }}
          portalRoot={liveMiniRoot(big.miniRoot)}
        />
      )}

      <ConfirmModal
        open={!!blockTarget}
        title={blockTarget ? `Block ${blockTarget.username}?` : "Block user?"}
        description="They will no longer be able to message you, send friend requests, or interact with you. You can unblock them later."
        confirmLabel="Block"
        cancelLabel="Cancel"
        danger
        busy={blocking}
        portalRoot={liveMiniRoot(big?.miniRoot ?? small?.miniRoot)}
        onCancel={() => {
          if (!blocking) setBlockTarget(null);
        }}
        onConfirm={() => void confirmBlock()}
      />

      <ConfirmModal
        open={!!ignoreTarget}
        title={
          ignoreTarget ? `Ignore ${ignoreTarget.username}?` : "Ignore user?"
        }
        description="You won’t see their messages or get notifications from them. You can unignore them later."
        confirmLabel="Ignore"
        cancelLabel="Cancel"
        busy={ignoring}
        portalRoot={liveMiniRoot(big?.miniRoot ?? small?.miniRoot)}
        onCancel={() => {
          if (!ignoring) setIgnoreTarget(null);
        }}
        onConfirm={() => void confirmIgnore()}
      />

      <ConfirmModal
        open={!!messageNotice}
        title="Can't send message"
        description={messageNotice ?? ""}
        confirmLabel="OK"
        cancelLabel="Close"
        portalRoot={liveMiniRoot(big?.miniRoot ?? small?.miniRoot)}
        onCancel={() => setMessageNotice(null)}
        onConfirm={() => setMessageNotice(null)}
      />
    </ProfileContext.Provider>
  );
}

export function useProfileUi() {
  const value = useContext(ProfileContext);
  if (!value) {
    throw new Error("useProfileUi must be used within ProfileProvider");
  }
  return value;
}

export function useOptionalProfileUi() {
  return useContext(ProfileContext);
}
