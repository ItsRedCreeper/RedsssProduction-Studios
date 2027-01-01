"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Copy,
  Hash,
  Link2,
  Lock,
  Plus,
  Shield,
  Smile,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { compareRolePositionDesc } from "@/lib/roles";
import { createClient } from "@/lib/supabase/client";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { DirtySaveButton } from "@/components/ui/DirtySaveButton";
import { ImageCropModal } from "@/components/ui/ImageCropModal";
import { CustomEmoji } from "@/components/messenger/CustomEmoji";
import { serverAssetSrc } from "@/lib/server-asset";
import {
  byPosition,
  CHANNEL_CATEGORY_PUBLIC_SELECT,
  CHANNEL_PUBLIC_SELECT,
  fetchCategoryOverridesForChannelSave,
  fetchCategoryWithOverrides,
  fetchChannelWithOverrides,
  fetchServerCategoriesWithOverrides,
  fetchServerChannelsWithOverrides,
  inviteUrl,
  makeInviteCode,
  readNextCategoryPosition,
  readNextChannelPosition,
  statusLabel,
  withCategoryOverrides,
} from "@/components/messenger/data";
import { resolveDisplayStatus } from "@/lib/presence";
import { useOptionalPresenceFeed } from "@/components/presence/PresenceFeed";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import {
  CATEGORY_NAME_MAX,
  CATEGORY_NAME_MIN,
  CHANNEL_NAME_MAX,
  CHANNEL_NAME_MIN,
  ROLE_NAME_MAX,
  ROLE_NAME_MIN,
  SERVER_DESCRIPTION_MAX,
  SERVER_NAME_MAX,
  SERVER_NAME_MIN,
} from "@/lib/field-limits";
import { sanitizeEmojiName, type ServerEmoji } from "@/lib/emoji";
import { invalidateEmojiCache } from "@/lib/emoji-resolve";
import {
  EMOJI_IMAGE_ACCEPT,
  GIF_NOT_ALLOWED_HERE,
  SERVER_EMOJI_MAX_BYTES,
  SERVER_EMOJI_MAX_LABEL,
  STATIC_IMAGE_ACCEPT,
  STATIC_IMAGE_HINT,
  STICKER_IMAGE_ACCEPT,
  STICKER_IMAGE_HINT,
  isAllowedEmojiImage,
  fileHasGifMagic,
  isAllowedStaticImage,
  isAllowedStickerImage,
} from "@/lib/upload-image-types";
import { fitEmojiImageToMaxBytes } from "@/lib/fit-emoji-image";
import type { AutomodRule } from "@/lib/automod";
import {
  PERMISSIONS,
  ROLE_PERMISSION_OPTIONS,
  asChannelOverrides,
  isPrivateChannel,
  roleCanViewChannel,
  setChannelPrivate,
  setRoleChannelView,
  can,
  effectiveChannelOverrides,
  mergeRolePermissions,
  type Permission,
  type PermissionMap,
} from "@/lib/permissions";
import {
  canManageRoleTarget,
  canModerateMember,
  NEUTRAL_ROLE_COLOR,
} from "@/lib/roles";
import { loadFullyManageableCategoryIds } from "@/lib/category-access";
import type {
  Category,
  Channel,
  Invite,
  MemberView,
  Role,
  Server,
  SettingsTab,
} from "@/components/messenger/types";

type ServerSticker = {
  id: string;
  server_id: string;
  name: string;
  url: string;
  created_by: string;
  created_at: string;
};

type AutomodRuleRow = AutomodRule & { name: string; server_id: string };

const TABS: { id: SettingsTab; label: string; icon: typeof Shield }[] = [
  { id: "overview", label: "Overview", icon: Shield },
  { id: "roles", label: "Roles", icon: Shield },
  { id: "members", label: "Members", icon: Users },
  { id: "invites", label: "Invites", icon: Link2 },
  { id: "channels", label: "Channels", icon: Hash },
  { id: "emojis", label: "Emojis", icon: Smile },
  { id: "stickers", label: "Stickers", icon: Upload },
  { id: "automod", label: "AutoMod", icon: Shield },
  { id: "safety", label: "Safety", icon: Shield },
];

type ServerSettingsModalProps = {
  open: boolean;
  server: Server;
  userId: string;
  members: MemberView[];
  channels: Channel[];
  categories: Category[];
  initialTab: SettingsTab;
  isOwner?: boolean;
  canManageServer?: boolean;
  canManageChannels?: boolean;
  canManageRoles?: boolean;
  canKickMembers?: boolean;
  canBanMembers?: boolean;
  canTimeoutMembers?: boolean;
  canManageNicknames?: boolean;
  canChangeNickname?: boolean;
  canCreateInvites?: boolean;
  canManageEmojis?: boolean;
  /** Caller's role ids — used for Discord-style hierarchy checks. */
  actorRoleIds?: string[];
  /** Timed-out managers can open settings, but writes stay locked. */
  isTimedOut?: boolean;
  onClose: () => void;
  onServerUpdated: (server: Server) => void;
  /** Owner deleted the server — parent should leave settings and refresh rail. */
  onServerDeleted?: (serverId: string) => void;
  onChannelsChanged: (
    channels: Channel[] | ((prev: Channel[]) => Channel[]),
    categories: Category[] | ((prev: Category[]) => Category[]),
  ) => void;
  onMembersChanged: (
    members: MemberView[] | ((prev: MemberView[]) => MemberView[]),
  ) => void;
  onRolesChanged?: (roles: Role[]) => void;
  onEmojisChanged?: () => void;
  onAutomodChanged?: () => void;
  contained?: boolean;
};

export function ServerSettingsModal({
  open,
  server,
  userId,
  members,
  channels,
  categories,
  initialTab,
  isOwner = false,
  canManageServer = false,
  canManageChannels = false,
  canManageRoles = false,
  canKickMembers = false,
  canBanMembers = false,
  canTimeoutMembers = false,
  canManageNicknames = false,
  canChangeNickname = false,
  canCreateInvites = false,
  canManageEmojis = false,
  actorRoleIds = [],
  isTimedOut = false,
  onClose,
  onServerUpdated,
  onServerDeleted,
  onChannelsChanged,
  onMembersChanged,
  onRolesChanged,
  onEmojisChanged,
  onAutomodChanged,
  contained = false,
}: ServerSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [phoneSettings, setPhoneSettings] = useState(false);
  const [phoneShowContent, setPhoneShowContent] = useState(false);
  const [presenceTick, setPresenceTick] = useState(0);
  const [rolesLiveEpoch, setRolesLiveEpoch] = useState(0);
  const lastRolesResubAtRef = useRef(0);
  const [bansInvitesLiveEpoch, setBansInvitesLiveEpoch] = useState(0);
  const lastBansInvitesResubAtRef = useRef(0);
  const savingRoleRef = useRef(false);
  const onRolesChangedRef = useRef(onRolesChanged);
  onRolesChangedRef.current = onRolesChanged;
  const presenceFeed = useOptionalPresenceFeed();
  const { isBlocked } = useBlockedUsers();
  const { hidesPresence } = useInboundBlockedUsers();
  const memberIdsKey = members.map((member) => member.user_id).join(",");
  useEffect(() => {
    const timer = window.setInterval(() => setPresenceTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!open || !memberIdsKey) return;
    presenceFeed?.watchMany(memberIdsKey.split(","));
  }, [open, memberIdsKey, presenceFeed]);
  void presenceTick;
  void presenceFeed?.version;
  const [name, setName] = useState(server.name);
  const [description, setDescription] = useState(server.description ?? "");
  const [isPublic, setIsPublic] = useState(server.is_public);
  const [iconBusy, setIconBusy] = useState(false);
  const [iconCropFile, setIconCropFile] = useState<File | null>(null);
  const [transferTo, setTransferTo] = useState("");
  const [transferQuery, setTransferQuery] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [deletingServer, setDeletingServer] = useState(false);
  const [nickEditId, setNickEditId] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState("");
  const [timeoutMemberId, setTimeoutMemberId] = useState<string | null>(null);
  const [timeoutMinutes, setTimeoutMinutes] = useState(60);
  const [banDurationHours, setBanDurationHours] = useState<number | "perm">(
    "perm",
  );
  const [inviteChannelId, setInviteChannelId] = useState<string>("");
  const iconFileRef = useRef<HTMLInputElement | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [roleName, setRoleName] = useState("");
  const [roleColor, setRoleColor] = useState("#dc2626");
  const [channelName, setChannelName] = useState("");
  const [channelType, setChannelType] = useState<"text" | "voice">("text");
  const [channelCategoryId, setChannelCategoryId] = useState<string>("");
  const [categoryName, setCategoryName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingRole, setSavingRole] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [confirmRoleId, setConfirmRoleId] = useState<string | null>(null);
  const [roleEditorReset, setRoleEditorReset] = useState(0);
  const [confirmChannelId, setConfirmChannelId] = useState<string | null>(null);
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [editChannelName, setEditChannelName] = useState("");
  const [newChannelPrivate, setNewChannelPrivate] = useState(false);
  const [permsChannelId, setPermsChannelId] = useState<string | null>(null);
  const [permsCategoryId, setPermsCategoryId] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [serverStickers, setServerStickers] = useState<ServerSticker[]>([]);
  const [stickerName, setStickerName] = useState("");
  const [stickerFile, setStickerFile] = useState<File | null>(null);
  const [stickerBusy, setStickerBusy] = useState(false);
  const stickerFileRef = useRef<HTMLInputElement | null>(null);
  const [automodRules, setAutomodRules] = useState<AutomodRuleRow[]>([]);
  const [automodRuleName, setAutomodRuleName] = useState("");
  const [automodKeywords, setAutomodKeywords] = useState("");
  const [automodBusy, setAutomodBusy] = useState(false);
  const [banMemberId, setBanMemberId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banDeleteDays, setBanDeleteDays] = useState(0);
  const [bans, setBans] = useState<
    {
      user_id: string;
      reason: string | null;
      expires_at: string | null;
      created_at: string;
      username?: string;
      banned_by?: string | null;
      banned_by_position?: number | null;
      banned_by_is_owner?: boolean | null;
    }[]
  >([]);
  const manageableCategorySeqRef = useRef(0);
  const [manageableCategoryIds, setManageableCategoryIds] = useState<Set<string>>(
    new Set(),
  );
  const [manageableCategoriesReady, setManageableCategoriesReady] =
    useState(false);
  const [settingsCatalogReady, setSettingsCatalogReady] = useState(false);
  const [inviteExpiryHours, setInviteExpiryHours] = useState<number | "never">(
    168,
  );
  const [inviteMaxUses, setInviteMaxUses] = useState<number | "">("");
  const [serverEmojis, setServerEmojis] = useState<ServerEmoji[]>([]);
  const [emojiName, setEmojiName] = useState("");
  const [emojiFile, setEmojiFile] = useState<File | null>(null);
  const [emojiBusy, setEmojiBusy] = useState(false);
  const emojiFileRef = useRef<HTMLInputElement | null>(null);
  const creatingInvite = useRef(false);
  const catalogEpochRef = useRef({
    roles: 0,
    invites: 0,
    emojis: 0,
    stickers: 0,
    automod: 0,
    bans: 0,
  });

  const writesLocked = isTimedOut && !isOwner;
  const writesLockedRef = useRef(writesLocked);
  writesLockedRef.current = writesLocked;

  function bumpCatalog(slice: keyof typeof catalogEpochRef.current) {
    catalogEpochRef.current[slice] += 1;
  }

  async function refreshRolesCatalog() {
    const supabase = createClient();
    const { data, error: rolesError } = await supabase
      .from("roles")
      .select("*")
      .eq("server_id", server.id);
    if (rolesError || !data) return false;
    const next = [...data].sort(compareRolePositionDesc);
    bumpCatalog("roles");
    setRoles(next);
    onRolesChangedRef.current?.(next);
    return true;
  }
  const canEditOverview = isOwner || canManageServer;
  const actorPerms = isOwner
    ? (Object.fromEntries(
        Object.values(PERMISSIONS).map((key) => [key, true]),
      ) as PermissionMap)
    : mergeRolePermissions(
        roles
          .filter((role) => actorRoleIds.includes(role.id))
          .map((role) => role.permissions),
      );

  function canManageChannelPerm(
    channel: Channel,
    permission: typeof PERMISSIONS.MANAGE_CHANNELS | typeof PERMISSIONS.MANAGE_ROLES,
  ) {
    if (isOwner) return true;
    return can(actorPerms, permission, {
      isOwner,
      overrides: effectiveChannelOverrides(channel, categories),
      roleIds: actorRoleIds,
      userId,
      everyoneRoleId: roles.find((role) => role.is_default)?.id ?? null,
    });
  }
  function canManageCategoryPerm(
    category: Category,
    permission: typeof PERMISSIONS.MANAGE_CHANNELS | typeof PERMISSIONS.MANAGE_ROLES,
  ) {
    if (isOwner) return true;
    return can(actorPerms, permission, {
      isOwner,
      overrides: category.permission_overrides,
      roleIds: actorRoleIds,
      userId,
      everyoneRoleId: roles.find((role) => role.is_default)?.id ?? null,
    });
  }
  const visibleTabs = TABS.filter((item) => {
    switch (item.id) {
      case "overview":
        return canEditOverview;
      case "roles":
        return canManageRoles || isOwner;
      case "members":
        return (
          canManageRoles ||
          canKickMembers ||
          canBanMembers ||
          canTimeoutMembers ||
          canManageNicknames ||
          canChangeNickname ||
          isOwner
        );
      case "invites":
        return canCreateInvites || isOwner;
      case "channels":
        return canManageChannels || isOwner;
      case "emojis":
        return canManageEmojis || isOwner;
      case "stickers":
        return canManageEmojis || isOwner;
      case "automod":
        return canManageServer || isOwner;
      case "safety":
        return canManageServer || isOwner;
      default:
        return false;
    }
  });

  // Only reset the active settings tab when the modal opens — not when the
  // server object refreshes (presence/realtime/focus), which was bouncing users
  // back to Overview after switching browser tabs.
  useEffect(() => {
    if (!open) return;
    const allowed = visibleTabs.some((item) => item.id === initialTab)
      ? initialTab
      : visibleTabs[0]?.id ?? initialTab;
    setTab(allowed);
    setPhoneShowContent(false);
    setName(server.name);
    setDescription(server.description ?? "");
    setIsPublic(server.is_public);
    setTransferTo("");
    setTransferQuery("");
    setTransferOpen(false);
    setMemberQuery("");
    setDeleteConfirmOpen(false);
    setDeleteConfirmName("");
    setError(null);
    setConfirmChannelId(null);
    setEditingChannelId(null);
    setEmojiName("");
    setEmojiFile(null);
    setStickerName("");
    setStickerFile(null);
    setAutomodRuleName("");
    setAutomodKeywords("");
    setPermsCategoryId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!transferOpen) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Element | null;
      if (target?.closest("[data-transfer-picker]")) return;
      setTransferOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [transferOpen]);

  useEffect(() => {
    if (!open) {
      setSettingsCatalogReady(false);
      return;
    }
    const supabase = createClient();
    let cancelled = false;
    const startedEpoch = { ...catalogEpochRef.current };
    setSettingsCatalogReady(false);

    async function load() {
      const [
        rolesResult,
        invitesResult,
        emojiResult,
        bansResult,
        stickersResult,
        automodResult,
      ] = await Promise.all([
          supabase
            .from("roles")
            .select("*")
            .eq("server_id", server.id)
            .order("position", { ascending: true }),
          supabase
            .from("invites")
            .select("*")
            .eq("server_id", server.id)
            .order("created_at", { ascending: false }),
          supabase
            .from("server_emojis")
            .select("*")
            .eq("server_id", server.id)
            .order("name", { ascending: true }),
          supabase
            .from("server_bans")
            .select(
              "user_id, reason, expires_at, created_at, banned_by, banned_by_position, banned_by_is_owner",
            )
            .eq("server_id", server.id)
            .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
            .order("created_at", { ascending: false }),
          supabase
            .from("server_stickers")
            .select("*")
            .eq("server_id", server.id)
            .order("name", { ascending: true }),
          supabase
            .from("server_automod_rules")
            .select("*")
            .eq("server_id", server.id)
            .order("created_at", { ascending: true }),
        ]);
      if (cancelled) return;
      if (rolesResult.error) setError(rolesResult.error.message);
      else if (catalogEpochRef.current.roles === startedEpoch.roles) {
        const next = [...(rolesResult.data ?? [])].sort(compareRolePositionDesc);
        setRoles(next);
        onRolesChangedRef.current?.(next);
      }
      if (invitesResult.error) setError(invitesResult.error.message);
      if (emojiResult.error) setError(emojiResult.error.message);
      else if (catalogEpochRef.current.emojis === startedEpoch.emojis) {
        setServerEmojis((emojiResult.data as ServerEmoji[]) ?? []);
      }
      if (stickersResult.error) setError(stickersResult.error.message);
      else if (catalogEpochRef.current.stickers === startedEpoch.stickers) {
        setServerStickers((stickersResult.data as ServerSticker[]) ?? []);
      }
      if (automodResult.error) setError(automodResult.error.message);
      else if (catalogEpochRef.current.automod === startedEpoch.automod) {
        setAutomodRules((automodResult.data as AutomodRuleRow[]) ?? []);
      }
      if (bansResult.error) setError(bansResult.error.message);
      if (!bansResult.error) {
        const rows = bansResult.data ?? [];
        const ids = rows.map((row) => row.user_id);
        let names: Record<string, string> = {};
        if (ids.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, username")
            .in("id", ids);
          if (cancelled) return;
          for (const profile of profiles ?? []) {
            names[profile.id] = profile.username;
          }
        }
        if (
          !cancelled &&
          catalogEpochRef.current.bans === startedEpoch.bans
        ) {
          setBans(
            rows.map((row) => ({
              ...row,
              username: names[row.user_id],
            })),
          );
        }
      }
      let loadedInvites = invitesResult.data ?? [];
      if (
        !invitesResult.error &&
        catalogEpochRef.current.invites === startedEpoch.invites
      ) {
        setInvites(loadedInvites);
      }

      // Ensure the single permanent invite exists for older servers.
      const permanent = loadedInvites.find(
        (invite) => invite.is_permanent && !invite.channel_id,
      );
      if (
        permanent &&
        (permanent.max_uses != null || permanent.expires_at) &&
        (isOwner || canCreateInvites) &&
        !writesLockedRef.current
      ) {
        const { error: deleteError } = await supabase
          .from("invites")
          .delete()
          .eq("id", permanent.id);
        if (!cancelled && !deleteError) {
          loadedInvites = loadedInvites.filter((invite) => invite.id !== permanent.id);
          bumpCatalog("invites");
          setInvites(loadedInvites);
        }
      }
      const usablePermanent = loadedInvites.find(
        (invite) =>
          invite.is_permanent &&
          !invite.channel_id &&
          invite.max_uses == null &&
          !invite.expires_at,
      );
      if (
        (isOwner || canCreateInvites) &&
        !writesLockedRef.current &&
        !invitesResult.error &&
        !usablePermanent &&
        !creatingInvite.current
      ) {
        creatingInvite.current = true;
        try {
          const code = makeInviteCode();
          const { data, error: insertError } = await supabase
            .from("invites")
            .insert({
              code,
              server_id: server.id,
              creator_id: userId,
              max_uses: null,
              expires_at: null,
              is_permanent: true,
              uses: 0,
            })
            .select("*")
            .single();
          if (!cancelled && !insertError && data) {
            bumpCatalog("invites");
            setInvites((prev) =>
              prev.some((invite) => invite.id === data.id)
                ? prev
                : [data, ...prev],
            );
          } else if (!cancelled && insertError) {
            const duplicate =
              insertError.code === "23505" ||
              /duplicate key|invites_one_permanent_per_server/i.test(
                insertError.message,
              );
            if (duplicate) {
              const { data: raced } = await supabase
                .from("invites")
                .select("*")
                .eq("server_id", server.id)
                .eq("is_permanent", true)
                .is("channel_id", null)
                .maybeSingle();
              if (
                !cancelled &&
                raced &&
                raced.max_uses == null &&
                !raced.expires_at
              ) {
                bumpCatalog("invites");
                setInvites((prev) =>
                  prev.some((invite) => invite.id === raced.id)
                    ? prev
                    : [raced, ...prev],
                );
              } else if (!cancelled) {
                setError(insertError.message);
              }
            } else {
              setError(insertError.message);
            }
          }
        } finally {
          creatingInvite.current = false;
        }
      }
      if (!cancelled) setSettingsCatalogReady(true);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, server.id, userId, writesLocked, isOwner, canCreateInvites]);

  useEffect(() => {
    if (!open) {
      setManageableCategoriesReady(false);
      return;
    }
    let cancelled = false;
    const requestId = ++manageableCategorySeqRef.current;
    setManageableCategoriesReady(false);
    setManageableCategoryIds(new Set());
    void loadFullyManageableCategoryIds(server.id).then((ids) => {
      if (!cancelled && requestId === manageableCategorySeqRef.current) {
        setManageableCategoryIds(ids);
        setManageableCategoriesReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, server.id, categories]);

  useEffect(() => {
    if (!open) return;
    const supabase = createClient();
    const serverId = server.id;
    let cancelled = false;
    let requestId = 0;
    function reloadRoles() {
      const currentRequest = ++requestId;
      const startedEpoch = catalogEpochRef.current.roles;
      void supabase
        .from("roles")
        .select("*")
        .eq("server_id", serverId)
        .order("position", { ascending: true })
        .then(({ data, error: rolesError }) => {
          if (cancelled || currentRequest !== requestId) return;
          if (catalogEpochRef.current.roles !== startedEpoch) return;
          if (rolesError || !data) return;
          const next = [...data].sort(compareRolePositionDesc);
          bumpCatalog("roles");
          setRoles(next);
          onRolesChangedRef.current?.(next);
        });
    }
    const channel = supabase
      .channel(`settings-roles:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "roles",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          reloadRoles();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          reloadRoles();
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reloadRoles();
          const now = Date.now();
          if (now - lastRolesResubAtRef.current < 5_000) return;
          lastRolesResubAtRef.current = now;
          setRolesLiveEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      reloadRoles();
      const now = Date.now();
      if (now - lastRolesResubAtRef.current < 5_000) return;
      lastRolesResubAtRef.current = now;
      setRolesLiveEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [open, server.id, rolesLiveEpoch]);

  useEffect(() => {
    if (!open) return;
    const supabase = createClient();
    const serverId = server.id;
    let cancelled = false;
    let bansRequestId = 0;
    let invitesRequestId = 0;

    async function reloadBans() {
      const currentRequest = ++bansRequestId;
      const startedEpoch = catalogEpochRef.current.bans;
      const { data, error: bansError } = await supabase
        .from("server_bans")
        .select(
          "user_id, reason, expires_at, created_at, banned_by, banned_by_position, banned_by_is_owner",
        )
        .eq("server_id", serverId)
        .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
        .order("created_at", { ascending: false });
      if (cancelled || currentRequest !== bansRequestId) return;
      if (catalogEpochRef.current.bans !== startedEpoch) return;
      if (bansError || !data) return;
      const ids = data.map((row) => row.user_id);
      let names: Record<string, string> = {};
      if (ids.length > 0) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, username")
          .in("id", ids);
        if (cancelled || currentRequest !== bansRequestId) return;
        if (catalogEpochRef.current.bans !== startedEpoch) return;
        for (const profile of profiles ?? []) {
          names[profile.id] = profile.username;
        }
      }
      bumpCatalog("bans");
      setBans(
        data.map((row) => ({
          ...row,
          username: names[row.user_id],
        })),
      );
    }

    async function reloadInvites() {
      const currentRequest = ++invitesRequestId;
      const startedEpoch = catalogEpochRef.current.invites;
      const { data, error: invitesError } = await supabase
        .from("invites")
        .select("*")
        .eq("server_id", serverId)
        .order("created_at", { ascending: false });
      if (cancelled || currentRequest !== invitesRequestId) return;
      if (catalogEpochRef.current.invites !== startedEpoch) return;
      if (invitesError || !data) return;
      bumpCatalog("invites");
      setInvites(data);
      const usablePermanent = data.find(
        (invite) =>
          invite.is_permanent &&
          !invite.channel_id &&
          invite.max_uses == null &&
          !invite.expires_at,
      );
      if (
        usablePermanent ||
        writesLockedRef.current ||
        creatingInvite.current ||
        !(isOwner || canCreateInvites)
      ) {
        return;
      }
      creatingInvite.current = true;
      try {
        const code = makeInviteCode();
        const { data: minted, error: insertError } = await supabase
          .from("invites")
          .insert({
            code,
            server_id: serverId,
            creator_id: userId,
            max_uses: null,
            expires_at: null,
            is_permanent: true,
            uses: 0,
          })
          .select("*")
          .single();
        if (cancelled || currentRequest !== invitesRequestId) return;
        if (!insertError && minted) {
          bumpCatalog("invites");
          setInvites((prev) =>
            prev.some((invite) => invite.id === minted.id)
              ? prev
              : [minted, ...prev],
          );
          return;
        }
        const duplicate =
          insertError?.code === "23505" ||
          /duplicate key|invites_one_permanent_per_server/i.test(
            insertError?.message ?? "",
          );
        if (!duplicate) return;
        const { data: raced } = await supabase
          .from("invites")
          .select("*")
          .eq("server_id", serverId)
          .eq("is_permanent", true)
          .is("channel_id", null)
          .maybeSingle();
        if (
          cancelled ||
          currentRequest !== invitesRequestId ||
          !raced ||
          raced.max_uses != null ||
          raced.expires_at
        ) {
          return;
        }
        bumpCatalog("invites");
        setInvites((prev) =>
          prev.some((invite) => invite.id === raced.id)
            ? prev
            : [raced, ...prev],
        );
      } finally {
        creatingInvite.current = false;
      }
    }

    function reloadBansAndInvites() {
      void reloadBans();
      void reloadInvites();
    }

    const channel = supabase
      .channel(`settings-bans-invites:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "server_bans",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void reloadBans();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "invites",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void reloadInvites();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          reloadBansAndInvites();
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reloadBansAndInvites();
          const now = Date.now();
          if (now - lastBansInvitesResubAtRef.current < 5_000) return;
          lastBansInvitesResubAtRef.current = now;
          setBansInvitesLiveEpoch((n) => n + 1);
        }
      });
    function onWake() {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      reloadBansAndInvites();
      const now = Date.now();
      if (now - lastBansInvitesResubAtRef.current < 5_000) return;
      lastBansInvitesResubAtRef.current = now;
      setBansInvitesLiveEpoch((n) => n + 1);
    }
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      void supabase.removeChannel(channel);
    };
  }, [
    open,
    server.id,
    userId,
    isOwner,
    canCreateInvites,
    bansInvitesLiveEpoch,
  ]);

  const overviewDirty =
    name.trim() !== server.name ||
    (description.trim() || "") !== (server.description?.trim() || "") ||
    isPublic !== server.is_public;
  const overviewBaseRef = useRef({
    name: server.name,
    description: server.description ?? "",
    isPublic: server.is_public,
  });

  useEffect(() => {
    if (!open) return;
    overviewBaseRef.current = {
      name: server.name,
      description: server.description ?? "",
      isPublic: server.is_public,
    };
  }, [open, server.id]);

  useEffect(() => {
    if (!open) return;
    const baseline = overviewBaseRef.current;
    const formClean =
      name.trim() === baseline.name.trim() &&
      (description.trim() || "") === (baseline.description.trim() || "") &&
      isPublic === baseline.isPublic;
    if (!formClean) return;
    setName(server.name);
    setDescription(server.description ?? "");
    setIsPublic(server.is_public);
    overviewBaseRef.current = {
      name: server.name,
      description: server.description ?? "",
      isPublic: server.is_public,
    };
    // Rebase only when the live server row moves under a clean form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, server.name, server.description, server.is_public]);

  function requestClose() {
    if (overviewDirty) {
      const discard = window.confirm(
        "You have unsaved changes. Discard them and close?",
      );
      if (!discard) return;
    }
    onClose();
  }

  const settingsDialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(
    open && !iconCropFile,
    requestClose,
    contained ? settingsDialogRef : undefined,
  );
  useFocusTrap(open && !iconCropFile, settingsDialogRef);

  const channelCategoryPicked = useRef(false);
  useEffect(() => {
    if (!open) {
      channelCategoryPicked.current = false;
      return;
    }
    if (categories.length === 0) {
      setChannelCategoryId("");
      return;
    }
    const defaultsReady =
      isOwner || (settingsCatalogReady && manageableCategoriesReady);
    if (!defaultsReady) return;
    const firstManageable = [...categories]
      .sort(byPosition)
      .find((category) => canFullyManageCategory(category.id));
    if (!channelCategoryPicked.current) {
      setChannelCategoryId(firstManageable?.id ?? "");
      channelCategoryPicked.current = true;
      return;
    }
    if (
      channelCategoryId &&
      !canFullyManageCategory(channelCategoryId)
    ) {
      setChannelCategoryId(firstManageable?.id ?? "");
    }
  }, [
    open,
    categories,
    channelCategoryId,
    isOwner,
    settingsCatalogReady,
    manageableCategoriesReady,
    roles,
    manageableCategoryIds,
    writesLocked,
  ]);

  useEffect(() => {
    if (!writesLocked) return;
    setEditingChannelId(null);
    setConfirmChannelId(null);
    setPermsChannelId(null);
    setPermsCategoryId(null);
  }, [writesLocked]);

  useEffect(() => {
    if (!open || roles.length === 0) return;
    setSelectedRoleId((current) => {
      if (current && roles.some((role) => role.id === current)) return current;
      const defaultRole = roles.find((role) => role.is_default);
      return defaultRole?.id ?? roles[0]?.id ?? null;
    });
  }, [open, roles]);

  useEffect(() => {
    if (contained) {
      const node = settingsDialogRef.current;
      const root =
        node?.closest("[data-mini-messenger-root]") ?? node?.parentElement;
      const sync = () => {
        const width =
          (root instanceof HTMLElement ? root.clientWidth : 0) ||
          node?.clientWidth ||
          0;
        setPhoneSettings(width > 0 && width < 640);
      };
      sync();
      if (!(root instanceof HTMLElement)) return;
      const observer = new ResizeObserver(sync);
      observer.observe(root);
      return () => observer.disconnect();
    }
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setPhoneSettings(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [contained, open]);

  if (!open) return null;

  function rejectIfWritesLocked() {
    if (!writesLocked) return false;
    setError("You are timed out in this server.");
    return true;
  }

  function rejectIfCatalogPending() {
    if (settingsCatalogReady) return false;
    setError("Settings are still loading.");
    return true;
  }

  async function saveOverview(event: FormEvent) {
    if (writesLocked) {
      event.preventDefault();
      setError("You are timed out in this server.");
      return;
    }
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < SERVER_NAME_MIN) {
      setError(`Server name must be at least ${SERVER_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > SERVER_NAME_MAX) {
      setError(`Server name must be ${SERVER_NAME_MAX} characters or fewer.`);
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveServer, error: liveError } = await supabase
      .from("servers")
      .select("*")
      .eq("id", server.id)
      .maybeSingle();
    if (liveError || !liveServer) {
      setSaving(false);
      setError(liveError?.message ?? "Could not save server.");
      return;
    }
    const baseline = overviewBaseRef.current;
    if (
      liveServer.name !== baseline.name ||
      (liveServer.description ?? "") !== (baseline.description ?? "") ||
      Boolean(liveServer.is_public) !== baseline.isPublic
    ) {
      onServerUpdated(liveServer);
      setSaving(false);
      setError("This server changed. Review the latest details and save again.");
      return;
    }
    const { data, error: updateError } = await supabase
      .from("servers")
      .update({
        name: trimmed,
        description: description.trim() || null,
        is_public: isPublic,
      })
      .eq("id", server.id)
      .select("*")
      .single();
    setSaving(false);
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not save server.");
      return;
    }
    overviewBaseRef.current = {
      name: data.name,
      description: data.description ?? "",
      isPublic: data.is_public,
    };
    onServerUpdated(data);
  }

  async function uploadServerIcon(file: File) {
    if (rejectIfWritesLocked()) return;
    if (!canEditOverview) return;
    if (!isAllowedStaticImage(file) || (await fileHasGifMagic(file))) {
      setError(GIF_NOT_ALLOWED_HERE);
      return;
    }
    if (file.size > 512 * 1024) {
      setError("Server icon must be 512 KB or smaller.");
      return;
    }
    setIconBusy(true);
    setError(null);
    const supabase = createClient();
    const ext =
      file.type === "image/webp"
        ? "webp"
        : file.type === "image/png"
          ? "png"
          : "jpg";
    const path = `${server.id}/icon.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("server-icons")
      .upload(path, file, {
        contentType: file.type || "image/png",
        upsert: true,
      });
    if (uploadError) {
      setIconBusy(false);
      setError(uploadError.message);
      return;
    }
    const { data: publicUrl } = supabase.storage
      .from("server-icons")
      .getPublicUrl(path);
    const iconUrl = `${publicUrl.publicUrl}?v=${Date.now()}`;
    const { data, error: updateError } = await supabase
      .from("servers")
      .update({ icon_url: iconUrl })
      .eq("id", server.id)
      .select("*")
      .single();
    setIconBusy(false);
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not save server icon.");
      return;
    }
    onServerUpdated(data);
  }

  async function transferOwnership() {
    if (!isOwner || !transferTo) return;
    if (transferTo === userId) return;
    if (!members.some((member) => member.user_id === transferTo)) {
      setError("Pick a member of this server.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { error: transferError } = await supabase.rpc(
      "transfer_server_ownership",
      {
        p_server_id: server.id,
        p_new_owner_id: transferTo,
      },
    );
    if (transferError) {
      setSaving(false);
      setError(transferError.message ?? "Could not transfer ownership.");
      return;
    }
    const { data, error: reloadError } = await supabase
      .from("servers")
      .select("*")
      .eq("id", server.id)
      .single();
    setSaving(false);
    if (reloadError || !data) {
      setError(reloadError?.message ?? "Ownership transferred, but reload failed.");
      return;
    }
    void supabase.from("server_audit_log").insert({
      server_id: server.id,
      actor_id: userId,
      action: "TRANSFER_OWNERSHIP",
      target_id: transferTo,
      target_type: "user",
    });
    onServerUpdated(data);
    setTransferTo("");
    setTransferQuery("");
  }

  async function listStoragePrefix(
    bucket: "server-icons" | "server-emojis",
    prefix: string,
  ) {
    const supabase = createClient();
    const paths: string[] = [];
    async function walk(folder: string) {
      let offset = 0;
      for (;;) {
        const { data, error } = await supabase.storage.from(bucket).list(folder, {
          limit: 100,
          offset,
        });
        if (error) throw new Error(error.message);
        if (!data?.length) break;
        for (const item of data) {
          const child = folder ? `${folder}/${item.name}` : item.name;
          if (!item.id) await walk(child);
          else paths.push(child);
        }
        if (data.length < 100) break;
        offset += data.length;
      }
    }
    await walk(prefix);
    return paths;
  }

  async function removeStoragePaths(
    bucket: "server-icons" | "server-emojis",
    paths: string[],
  ) {
    if (paths.length === 0) return;
    const supabase = createClient();
    for (let i = 0; i < paths.length; i += 1000) {
      const { error } = await supabase.storage
        .from(bucket)
        .remove(paths.slice(i, i + 1000));
      if (error) throw new Error(error.message);
    }
  }

  async function deleteServer() {
    if (!isOwner) return;
    if (deleteConfirmName.trim() !== server.name) {
      setError("Type the exact server name to confirm deletion.");
      return;
    }
    setDeletingServer(true);
    setError(null);
    const supabase = createClient();
    try {
      const [iconPaths, emojiPaths] = await Promise.all([
        listStoragePrefix("server-icons", server.id),
        listStoragePrefix("server-emojis", server.id),
      ]);
      await removeStoragePaths("server-icons", iconPaths);
      await removeStoragePaths("server-emojis", emojiPaths);
    } catch (cleanupError) {
      setDeletingServer(false);
      setError(
        cleanupError instanceof Error
          ? cleanupError.message
          : "Could not remove server files.",
      );
      return;
    }
    const { data: deletedRows, error: deleteError } = await supabase
      .from("servers")
      .delete()
      .eq("id", server.id)
      .eq("owner_id", userId)
      .select("id");
    setDeletingServer(false);
    if (deleteError || !deletedRows?.length) {
      setError(deleteError?.message || "Could not delete server.");
      return;
    }
    setDeleteConfirmOpen(false);
    setDeleteConfirmName("");
    onClose();
    onServerDeleted?.(server.id);
  }

  async function saveNickname(memberId: string) {
    if (rejectIfWritesLocked()) return;
    const trimmed = nickDraft.trim();
    if (trimmed.length > 32) {
      setError("Nickname must be 32 characters or fewer.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from("server_members")
      .update({ nickname: trimmed || null })
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .select("user_id, nickname");
    if (updateError || !updatedRows?.length) {
      setError(updateError?.message ?? "Could not save that nickname.");
      return;
    }
    onMembersChanged((prev) =>
      prev.map((member) =>
        member.user_id === memberId
          ? { ...member, nickname: trimmed || null }
          : member,
      ),
    );
    setNickEditId(null);
  }

  async function timeoutMember(memberId: string) {
    if (rejectIfWritesLocked()) return;
    if (memberId === server.owner_id || memberId === userId) return;
    const target = members.find((member) => member.user_id === memberId);
    if (
      target &&
      roles.some(
        (role) =>
          target.roleIds.includes(role.id) &&
          Boolean(
            (role.permissions as Record<string, unknown> | null)?.[
              PERMISSIONS.ADMINISTRATOR
            ],
          ),
      )
    ) {
      setError("You can't timeout an administrator.");
      return;
    }
    if (
      target &&
      !canModerateMember(roles, actorRoleIds, target.roleIds, { isOwner })
    ) {
      setError(
        "You can't timeout someone with an equal or higher role than yours.",
      );
      return;
    }
    const cappedMinutes = Math.min(Math.max(1, timeoutMinutes), 7 * 24 * 60 - 1);
    const until = new Date(
      Date.now() + cappedMinutes * 60 * 1000,
    ).toISOString();
    setError(null);
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from("server_members")
      .update({ timed_out_until: until })
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .select("user_id");
    if (updateError || !updatedRows?.length) {
      setError(updateError?.message ?? "Could not timeout that member.");
      return;
    }
    onMembersChanged((prev) =>
      prev.map((member) =>
        member.user_id === memberId
          ? { ...member, timed_out_until: until }
          : member,
      ),
    );
    void supabase.from("server_audit_log").insert({
      server_id: server.id,
      actor_id: userId,
      action: "TIMEOUT",
      target_id: memberId,
      target_type: "user",
      details: { until, minutes: timeoutMinutes },
    });
    setTimeoutMemberId(null);
  }

  async function clearTimeout(memberId: string) {
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    if (memberId === server.owner_id || memberId === userId) return;
    const target = members.find((member) => member.user_id === memberId);
    if (
      target &&
      !canModerateMember(roles, actorRoleIds, target.roleIds, { isOwner })
    ) {
      setError(
        "You can't remove a timeout from someone with an equal or higher role than yours.",
      );
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from("server_members")
      .update({ timed_out_until: null })
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .select("user_id");
    if (updateError || !updatedRows?.length) {
      setError(updateError?.message ?? "Could not remove that timeout.");
      return;
    }
    onMembersChanged((prev) =>
      prev.map((member) =>
        member.user_id === memberId
          ? { ...member, timed_out_until: null }
          : member,
      ),
    );
  }

  async function createRole(event: FormEvent) {
    event.preventDefault();
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    if (rejectIfCatalogPending()) return;
    const trimmed = roleName.trim();
    if (trimmed.length < ROLE_NAME_MIN) {
      setError(`Role name must be at least ${ROLE_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > ROLE_NAME_MAX) {
      setError(`Role name must be ${ROLE_NAME_MAX} characters or fewer.`);
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const defaultRole = roles.find((role) => role.is_default);
    const newPosition = (defaultRole?.position ?? -1) + 1;
    const { data, error: insertError } = await supabase.rpc(
      "create_server_role" as never,
      {
        p_server_id: server.id,
        p_name: trimmed,
        p_color: roleColor,
        p_permissions: {},
        p_hoist: false,
      } as never,
    );
    const createdRole = data as Role | null;
    setSaving(false);
    if (insertError || !createdRole) {
      setError(insertError?.message ?? "Could not create role.");
      return;
    }
    const refreshed = await refreshRolesCatalog();
    if (!refreshed) {
      const bumped = roles.map((role) =>
        role.position >= newPosition
          ? { ...role, position: role.position + 1 }
          : role,
      );
      const next = [...bumped, createdRole].sort(compareRolePositionDesc);
      bumpCatalog("roles");
      setRoles(next);
      onRolesChangedRef.current?.(next);
    }
    setRoleName("");
    setSelectedRoleId(createdRole.id);
  }

  async function saveRole(
    role: Role,
    nextName: string,
    nextColor: string,
    nextPermissions: Record<string, boolean>,
    nextHoist: boolean,
  ) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (savingRoleRef.current) return;
    if (
      !canManageRoleTarget(roles, actorRoleIds, role, { isOwner })
    ) {
      setError("You can only edit roles below your highest role.");
      return;
    }
    // @everyone: name/color/hoist are fixed — it's a permission baseline only.
    const trimmed = role.is_default ? "@everyone" : nextName.trim();
    const colorValue = role.is_default ? NEUTRAL_ROLE_COLOR : nextColor;
    const hoistValue = role.is_default ? false : nextHoist;
    if (!role.is_default && trimmed.length < ROLE_NAME_MIN) {
      setError(`Role name must be at least ${ROLE_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > ROLE_NAME_MAX) {
      setError(`Role name must be ${ROLE_NAME_MAX} characters or fewer.`);
      return;
    }
    // Discord: you can only grant permissions you yourself have.
    const actorPerms = isOwner
      ? null
      : roles
          .filter((item) => actorRoleIds.includes(item.id))
          .reduce<PermissionMap>((acc, item) => {
            const raw = item.permissions;
            if (raw && typeof raw === "object" && !Array.isArray(raw)) {
              for (const [key, value] of Object.entries(
                raw as Record<string, boolean>,
              )) {
                if (value || key === PERMISSIONS.ADMINISTRATOR) {
                  if (key === PERMISSIONS.ADMINISTRATOR && value) {
                    for (const perm of Object.values(PERMISSIONS)) acc[perm] = true;
                  } else if (value) acc[key as Permission] = true;
                }
              }
            }
            return acc;
          }, {});
    setError(null);
    savingRoleRef.current = true;
    setSavingRole(true);
    const supabase = createClient();
    try {
    const { data: liveRole, error: liveError } = await supabase
      .from("roles")
      .select("*")
      .eq("id", role.id)
      .maybeSingle();
    if (liveError || !liveRole) {
      setError(liveError?.message ?? "Could not update role.");
      return;
    }
    // Compare against the snapshot the dirty editor started from, not the
    // catalog row after a live reload of someone else's save.
    if (
      liveRole.position !== role.position ||
      liveRole.name !== role.name ||
      liveRole.color !== role.color ||
      !!liveRole.hoist !== !!role.hoist ||
      JSON.stringify(liveRole.permissions ?? {}) !==
        JSON.stringify(role.permissions ?? {})
    ) {
      const refreshed = await refreshRolesCatalog();
      if (!refreshed) {
        setRoles((prev) => {
          const next = prev
            .map((item) => (item.id === liveRole.id ? (liveRole as Role) : item))
            .sort(compareRolePositionDesc);
          onRolesChangedRef.current?.(next);
          return next;
        });
        bumpCatalog("roles");
      }
      setRoleEditorReset((value) => value + 1);
      setError("This role changed. Review it and save again.");
      return;
    }
    const existingPerms =
      liveRole.permissions &&
      typeof liveRole.permissions === "object" &&
      !Array.isArray(liveRole.permissions)
        ? (liveRole.permissions as PermissionMap)
        : {};
    const sanitized: PermissionMap = { ...nextPermissions };
    if (actorPerms && !actorPerms.ADMINISTRATOR) {
      for (const key of Object.values(PERMISSIONS)) {
        if (!actorPerms[key]) {
          // Preserve existing permission values the editor does not hold.
          if (existingPerms[key] !== undefined) sanitized[key] = existingPerms[key];
          else if (sanitized[key]) sanitized[key] = false;
        }
      }
    }
    const { data, error: updateError } = await supabase
      .from("roles")
      .update({
        name: trimmed,
        color: colorValue,
        permissions: sanitized,
        hoist: hoistValue,
      })
      .eq("id", role.id)
      .select("*")
      .single();
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not update role.");
      return;
    }
    const refreshed = await refreshRolesCatalog();
    if (!refreshed) {
      setRoles((prev) => {
        const next = prev
          .map((item) => (item.id === role.id ? data : item))
          .sort(compareRolePositionDesc);
        onRolesChangedRef.current?.(next);
        return next;
      });
      bumpCatalog("roles");
    }
    setRoleEditorReset((value) => value + 1);
    const { data: timeoutRows } = await supabase.rpc(
      "get_server_member_timeouts",
      { p_server_id: server.id },
    );
    if (timeoutRows) {
      const timeoutByUser = new Map(
        timeoutRows.map((row) => [row.user_id, row.timed_out_until]),
      );
      onMembersChanged((prev) =>
        prev.map((item) => ({
          ...item,
          timed_out_until: timeoutByUser.has(item.user_id)
            ? (timeoutByUser.get(item.user_id) ?? null)
            : (item.timed_out_until ?? null),
        })),
      );
    }
    } finally {
      savingRoleRef.current = false;
      setSavingRole(false);
    }
  }

  async function moveRole(roleId: string, direction: -1 | 1) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    // Display is highest-first; direction -1 = move up in list = higher position.
    // Discord: @everyone / default Member stays pinned at the bottom.
    const ordered = [...roles].sort(compareRolePositionDesc);
    const index = ordered.findIndex((role) => role.id === roleId);
    if (index < 0) return;
    const current = ordered[index];
    if (!current || current.is_default) return;
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= ordered.length) return;
    const other = ordered[swapIndex];
    if (!other || other.is_default) return;
    // Both roles must stay strictly below the actor's highest role.
    if (
      !canManageRoleTarget(roles, actorRoleIds, current, { isOwner }) ||
      !canManageRoleTarget(roles, actorRoleIds, other, { isOwner })
    ) {
      setError("You can only reorder roles below your highest role.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data, error: swapError } = await supabase.rpc(
      "swap_server_role_positions" as never,
      {
        p_role_a: current.id,
        p_role_b: other.id,
      } as never,
    );
    const swapped = (data as Role[] | null) ?? [];
    if (swapError || swapped.length < 2) {
      setError(swapError?.message ?? "Could not reorder roles.");
      return;
    }
    const refreshed = await refreshRolesCatalog();
    if (!refreshed) {
      setRoles((prev) => {
        const byId = new Map(prev.map((role) => [role.id, role]));
        for (const row of swapped) byId.set(row.id, row);
        const next = [...byId.values()].sort(compareRolePositionDesc);
        onRolesChangedRef.current?.(next);
        return next;
      });
      bumpCatalog("roles");
    }
  }

  async function deleteRole(roleId: string) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    const target = roles.find((role) => role.id === roleId);
    if (target?.is_default) {
      setError("The @everyone role cannot be deleted.");
      setConfirmRoleId(null);
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("roles")
      .delete()
      .eq("id", roleId)
      .select("id");
    if (deleteError) {
      setError(deleteError.message);
      setConfirmRoleId(null);
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      setError("Could not delete role (permission denied or already removed).");
      setConfirmRoleId(null);
      return;
    }
    const refreshed = await refreshRolesCatalog();
    if (!refreshed) {
      setRoles((prev) => {
        const next = prev.filter((role) => role.id !== roleId);
        onRolesChangedRef.current?.(next);
        return next;
      });
      bumpCatalog("roles");
    }
    onMembersChanged((prev) =>
      prev.map((member) => ({
        ...member,
        roleIds: member.roleIds.filter((id) => id !== roleId),
      })),
    );
    setConfirmRoleId(null);
  }

  function canEditMemberRoles(member: MemberView) {
    if (writesLocked) return false;
    if (!(canManageRoles || isOwner)) return false;
    if (isOwner) return true;
    if (member.user_id === server.owner_id) return false;
    if (member.user_id === userId) return true;
    return canModerateMember(roles, actorRoleIds, member.roleIds, { isOwner });
  }

  function actorTopRolePosition() {
    const defaultId = roles.find((role) => role.is_default)?.id;
    const ids = new Set(actorRoleIds);
    if (defaultId) ids.add(defaultId);
    return roles.reduce(
      (max, role) => (ids.has(role.id) ? Math.max(max, role.position) : max),
      -1,
    );
  }

  function canUnbanRow(ban: {
    banned_by?: string | null;
    banned_by_position?: number | null;
    banned_by_is_owner?: boolean | null;
  }) {
    if (writesLocked) return false;
    if (!(canBanMembers || isOwner)) return false;
    if (isOwner || actorPerms.ADMINISTRATOR) return true;
    if (ban.banned_by === userId) return true;
    if (
      ban.banned_by_is_owner ||
      (ban.banned_by && ban.banned_by === server.owner_id)
    ) {
      return false;
    }
    const banner = ban.banned_by
      ? members.find((member) => member.user_id === ban.banned_by)
      : undefined;
    if (banner) {
      return canModerateMember(roles, actorRoleIds, banner.roleIds, { isOwner });
    }
    if (ban.banned_by_position == null) return false;
    return actorTopRolePosition() > ban.banned_by_position;
  }

  function canDeleteInviteRow(invite: Invite) {
    if (writesLocked) return false;
    if (
      invite.is_permanent &&
      invite.max_uses == null &&
      !invite.expires_at
    ) {
      return false;
    }
    return isOwner || canManageServer || invite.creator_id === userId;
  }

  function canFullyViewCategory(categoryId: string) {
    if (writesLocked) return false;
    if (isOwner || actorPerms.ADMINISTRATOR) return true;
    return manageableCategoryIds.has(categoryId);
  }
  function canFullyManageCategory(categoryId: string) {
    if (!canFullyViewCategory(categoryId)) return false;
    if (isOwner || actorPerms.ADMINISTRATOR) return true;
    const category = categories.find((item) => item.id === categoryId);
    if (!category) return false;
    return canManageCategoryPerm(category, PERMISSIONS.MANAGE_CHANNELS);
  }

  async function assignRole(memberId: string, roleId: string) {
    if (!roleId) return;
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    const targetMember = members.find((item) => item.user_id === memberId);
    if (targetMember && !canEditMemberRoles(targetMember)) {
      setError("You can only manage roles for members below your highest role.");
      return;
    }
    const targetRole = roles.find((role) => role.id === roleId);
    if (
      targetRole &&
      !canManageRoleTarget(roles, actorRoleIds, targetRole, { isOwner })
    ) {
      setError("You can only assign roles below your highest role.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const member = members.find((item) => item.user_id === memberId);
    if (member?.roleIds.includes(roleId)) return;

    const { error: insertError } = await supabase.from("member_roles").insert({
      server_id: server.id,
      user_id: memberId,
      role_id: roleId,
    });
    if (insertError) {
      setError(insertError.message);
      return;
    }

    // Discord: @everyone / default Member is additive forever — assigning Admin
    // must never replace it. Re-attach if a stale client somehow dropped it.
    const defaultRole = roles.find((role) => role.is_default);
    let reattachedDefault = false;
    if (defaultRole && !(member?.roleIds.includes(defaultRole.id) ?? false)) {
      const { error: defaultError } = await supabase.from("member_roles").insert({
        server_id: server.id,
        user_id: memberId,
        role_id: defaultRole.id,
      });
      reattachedDefault =
        !defaultError || /duplicate|unique/i.test(defaultError.message);
    }

    // Legacy single-column hint only — real roles live in member_roles.
    await supabase
      .from("server_members")
      .update({ role_id: roleId })
      .eq("server_id", server.id)
      .eq("user_id", memberId);

    onMembersChanged((prev) =>
      prev.map((item) => {
        if (item.user_id !== memberId) return item;
        const nextRoleIds = new Set([...item.roleIds, roleId]);
        if (defaultRole && reattachedDefault) nextRoleIds.add(defaultRole.id);
        return { ...item, roleIds: [...nextRoleIds] };
      }),
    );
    const { data: timeoutRows } = await supabase.rpc(
      "get_server_member_timeouts",
      { p_server_id: server.id },
    );
    if (timeoutRows) {
      const timeoutByUser = new Map(
        timeoutRows.map((row) => [row.user_id, row.timed_out_until]),
      );
      onMembersChanged((prev) =>
        prev.map((item) => ({
          ...item,
          timed_out_until: timeoutByUser.has(item.user_id)
            ? (timeoutByUser.get(item.user_id) ?? null)
            : (item.timed_out_until ?? null),
        })),
      );
    }
  }

  async function removeRole(memberId: string, roleId: string) {
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    const targetMember = members.find((item) => item.user_id === memberId);
    if (targetMember && !canEditMemberRoles(targetMember)) {
      setError("You can only manage roles for members below your highest role.");
      return;
    }
    const target = roles.find((role) => role.id === roleId);
    if (target?.is_default) {
      setError("The @everyone role cannot be removed from members.");
      return;
    }
    if (
      target &&
      !canManageRoleTarget(roles, actorRoleIds, target, { isOwner })
    ) {
      setError("You can only remove roles below your highest role.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: deletedRoles, error: deleteError } = await supabase
      .from("member_roles")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .eq("role_id", roleId)
      .select("role_id");
    if (deleteError || !deletedRoles?.length) {
      setError(deleteError?.message ?? "Could not remove that role.");
      return;
    }
    onMembersChanged((prev) =>
      prev.map((item) =>
        item.user_id === memberId
          ? {
              ...item,
              roleIds: item.roleIds.filter((id) => id !== roleId),
            }
          : item,
      ),
    );
    const { data: timeoutRows } = await supabase.rpc(
      "get_server_member_timeouts",
      { p_server_id: server.id },
    );
    if (timeoutRows) {
      const timeoutByUser = new Map(
        timeoutRows.map((row) => [row.user_id, row.timed_out_until]),
      );
      onMembersChanged((prev) =>
        prev.map((item) => ({
          ...item,
          timed_out_until: timeoutByUser.has(item.user_id)
            ? (timeoutByUser.get(item.user_id) ?? null)
            : (item.timed_out_until ?? null),
        })),
      );
    }
    const nextRoleIds =
      members
        .find((item) => item.user_id === memberId)
        ?.roleIds.filter((id) => id !== roleId) ?? [];
    await supabase
      .from("server_members")
      .update({ role_id: nextRoleIds[0] ?? null })
      .eq("server_id", server.id)
      .eq("user_id", memberId);
  }

  async function kickMember(memberId: string) {
    if (rejectIfWritesLocked()) return;
    if (!canKickMembers && !isOwner) return;
    if (memberId === server.owner_id || memberId === userId) return;
    const target = members.find((member) => member.user_id === memberId);
    if (
      target &&
      !canModerateMember(roles, actorRoleIds, target.roleIds, { isOwner })
    ) {
      setError(
        "You can't kick someone with an equal or higher role than yours.",
      );
      return;
    }
    setError(null);
    const supabase = createClient();
    // Delete membership only — cascading role cleanup must run after the
    // member row is gone so the @everyone protect trigger allows it.
    const { data: deletedMembers, error: deleteError } = await supabase
      .from("server_members")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .select("user_id");
    if (deleteError || !deletedMembers?.length) {
      setError(deleteError?.message ?? "Could not kick that member.");
      return;
    }
    await supabase
      .from("voice_states")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId);
    onMembersChanged((prev) =>
      prev.filter((member) => member.user_id !== memberId),
    );
  }

  async function banMember(memberId: string) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canBanMembers && !isOwner) return;
    if (memberId === server.owner_id || memberId === userId) return;
    const target = members.find((member) => member.user_id === memberId);
    if (
      target &&
      !canModerateMember(roles, actorRoleIds, target.roleIds, { isOwner })
    ) {
      setError(
        "You can't ban someone with an equal or higher role than yours.",
      );
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const deleteSeconds = Math.max(0, banDeleteDays) * 24 * 60 * 60;
    const expiresAt =
      banDurationHours === "perm"
        ? null
        : new Date(
            Date.now() + Number(banDurationHours) * 60 * 60 * 1000,
          ).toISOString();
    const { data: bannedRows, error: banError } = await supabase
      .from("server_bans")
      .upsert({
        server_id: server.id,
        user_id: memberId,
        banned_by: userId,
        reason: banReason.trim() || null,
        delete_message_seconds: deleteSeconds,
        expires_at: expiresAt,
      })
      .select("user_id");
    if (banError || !bannedRows?.length) {
      setSaving(false);
      setError(banError?.message ?? "Could not ban that member.");
      return;
    }
    const existingBan = bans.find((row) => row.user_id === memberId);
    const existingStillActive =
      !!existingBan &&
      (!existingBan.expires_at ||
        Date.parse(existingBan.expires_at) > Date.now());
    if (deleteSeconds > 0 && !existingStillActive) {
      const since = new Date(Date.now() - deleteSeconds * 1000).toISOString();
      const channelIds = channels.map((channel) => channel.id);
      if (channelIds.length > 0) {
        await supabase
          .from("messages")
          .delete()
          .eq("user_id", memberId)
          .in("channel_id", channelIds)
          .gte("created_at", since);
      }
    }
    // Membership delete cascades role rows after the member is gone.
    await supabase
      .from("server_members")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId);
    await supabase
      .from("voice_states")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId);
    setSaving(false);
    onMembersChanged((prev) =>
      prev.filter((member) => member.user_id !== memberId),
    );
    bumpCatalog("bans");
    setBans((prev) => [
      {
        user_id: memberId,
        reason: banReason.trim() || null,
        expires_at: expiresAt,
        created_at: new Date().toISOString(),
        username: target?.username,
        banned_by: userId,
        banned_by_position: actorTopRolePosition(),
        banned_by_is_owner: isOwner,
      },
      ...prev.filter((ban) => ban.user_id !== memberId),
    ]);
    setBanMemberId(null);
    setBanReason("");
    setBanDeleteDays(0);
    setBanDurationHours("perm");
  }

  async function unbanMember(memberId: string) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canBanMembers && !isOwner) return;
    const ban = bans.find((row) => row.user_id === memberId);
    if (ban && !canUnbanRow(ban)) {
      setError("You can't lift a ban placed by the owner or a member at or above your highest role.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: deletedBans, error: deleteError } = await supabase
      .from("server_bans")
      .delete()
      .eq("server_id", server.id)
      .eq("user_id", memberId)
      .select("user_id");
    if (deleteError || !deletedBans?.length) {
      setError(deleteError?.message ?? "Could not remove that ban.");
      return;
    }
    bumpCatalog("bans");
    setBans((prev) => prev.filter((ban) => ban.user_id !== memberId));
  }

  async function createTimedInvite(event: FormEvent) {
    event.preventDefault();
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canCreateInvites && !isOwner) return;
    if (server.invites_paused) {
      setError("Invites are paused for this server.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const code = makeInviteCode();
    const expiresAt =
      inviteExpiryHours === "never"
        ? null
        : new Date(Date.now() + inviteExpiryHours * 60 * 60 * 1000).toISOString();
    const { data, error: insertError } = await supabase
      .from("invites")
      .insert({
        code,
        server_id: server.id,
        creator_id: userId,
        max_uses: inviteMaxUses === "" ? null : Number(inviteMaxUses),
        expires_at: expiresAt,
        is_permanent: false,
        channel_id: inviteChannelId || null,
        uses: 0,
      })
      .select("*")
      .single();
    setInviteChannelId("");
    setSaving(false);
    if (insertError || !data) {
      setError(insertError?.message ?? "Could not create invite.");
      return;
    }
    bumpCatalog("invites");
    setInvites((prev) => [data, ...prev]);
    setInviteMaxUses("");
  }

  async function deleteInvite(inviteId: string) {
    if (rejectIfCatalogPending()) return;
    const invite = invites.find((row) => row.id === inviteId);
    if (
      invite?.is_permanent &&
      invite.max_uses == null &&
      !invite.expires_at
    ) {
      setError("The permanent invite cannot be revoked.");
      return;
    }
    if (invite && !canDeleteInviteRow(invite)) {
      setError("You can only revoke invites you created.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("invites")
      .delete()
      .eq("id", inviteId)
      .select("id");
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      setError("Could not revoke invite (permission denied or already removed).");
      return;
    }
    bumpCatalog("invites");
    setInvites((prev) => {
      const next = prev.filter((row) => row.id !== inviteId);
      const hasPermanent = next.some(
        (row) =>
          row.is_permanent &&
          !row.channel_id &&
          row.max_uses == null &&
          !row.expires_at,
      );
      if (
        !hasPermanent &&
        (isOwner || canCreateInvites) &&
        !writesLockedRef.current &&
        !creatingInvite.current
      ) {
        creatingInvite.current = true;
        const supabase = createClient();
        void supabase
          .from("invites")
          .insert({
            code: makeInviteCode(),
            server_id: server.id,
            creator_id: userId,
            max_uses: null,
            expires_at: null,
            is_permanent: true,
            uses: 0,
          })
          .select("*")
          .single()
          .then(({ data }) => {
            creatingInvite.current = false;
            if (!data) return;
            bumpCatalog("invites");
            setInvites((current) =>
              current.some((row) => row.id === data.id)
                ? current
                : [data, ...current],
            );
          });
      }
      return next;
    });
  }

  async function toggleInvitesPaused() {
    // servers UPDATE RLS is owner-only for invites_paused today.
    if (!isOwner) {
      setError("Only the server owner can pause invites.");
      return;
    }
    const next = !server.invites_paused;
    setError(null);
    const supabase = createClient();
    const { data, error: updateError } = await supabase
      .from("servers")
      .update({ invites_paused: next })
      .eq("id", server.id)
      .select("*")
      .single();
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not update invite pause.");
      return;
    }
    onServerUpdated(data);
  }

  async function syncChannelToCategory(channel: Channel) {
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    if (!channel.category_id) return;
    if (
      !canManageChannelPerm(channel, PERMISSIONS.MANAGE_CHANNELS) ||
      !canManageChannelPerm(channel, PERMISSIONS.MANAGE_ROLES)
    ) {
      setError("You don't have permission to manage this channel's access.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveChannel, error: liveChannelError } = await supabase
      .from("channels")
      .select(CHANNEL_PUBLIC_SELECT)
      .eq("id", channel.id)
      .maybeSingle();
    const liveChannelOverrides = liveChannel
      ? await fetchChannelWithOverrides(channel.id, server.id)
      : { data: null, error: liveChannelError };
    if (liveChannelError || !liveChannel || !liveChannelOverrides.data) {
      setSaving(false);
      setError(
        liveChannelError?.message ??
          "Couldn’t update this channel’s access settings. Try again.",
      );
      return;
    }
    if (
      JSON.stringify(liveChannelOverrides.data.permission_overrides ?? {}) !==
        JSON.stringify(channel.permission_overrides ?? {}) ||
      Boolean(liveChannel.permissions_synced) !== Boolean(channel.permissions_synced) ||
      liveChannel.category_id !== channel.category_id
    ) {
      onChannelsChanged(
        (prev) =>
          prev.map((item) =>
            item.id === liveChannel.id
              ? (liveChannelOverrides.data as Channel)
              : item,
          ),
        (prev) => prev,
      );
      setSaving(false);
      setError("This channel's permissions changed. Review them and save again.");
      return;
    }
    const { data, error: updateError } = await supabase.rpc(
      "sync_channel_to_category",
      { p_channel_id: channel.id },
    );
    setSaving(false);
    if (updateError || !data) {
      setError(
        updateError?.message ??
          "Couldn’t update this channel’s access settings. Try again.",
      );
      return;
    }
    onChannelsChanged(
      (prev) => prev.map((item) => (item.id === channel.id ? data : item)),
      (prev) => prev,
    );
  }

  async function copyInvite(code: string) {
    if (rejectIfWritesLocked()) return;
    try {
      await navigator.clipboard.writeText(inviteUrl(code));
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((current) => (current === code ? null : current)), 1600);
    } catch {
      setError("Could not copy the invite link.");
    }
  }

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    const trimmed = categoryName.trim();
    if (trimmed.length < CATEGORY_NAME_MIN) {
      setError(`Category name must be at least ${CATEGORY_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > CATEGORY_NAME_MAX) {
      setError(`Category name must be ${CATEGORY_NAME_MAX} characters or fewer.`);
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const nextPosition = await readNextCategoryPosition(server.id);
    if (nextPosition.error || nextPosition.position == null) {
      setSaving(false);
      setError(
        nextPosition.error?.message ?? "Could not place the new category.",
      );
      return;
    }
    const { data, error: insertError } = await supabase
      .from("channel_categories")
      .insert({
        server_id: server.id,
        name: trimmed,
        position: nextPosition.position,
      })
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .single();
    setSaving(false);
    if (insertError || !data) {
      setError(insertError?.message ?? "Could not create category.");
      return;
    }
    onChannelsChanged(
      (prev) => prev,
      (prev) => [...prev, withCategoryOverrides([data])[0]!].sort(byPosition),
    );
    setCategoryName("");
  }

  async function renameCategory(category: Category, nextName: string) {
    if (!canFullyManageCategory(category.id)) {
      setError("You cannot manage a category that has a channel you cannot view.");
      return;
    }
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === category.name) return;
    if (trimmed.length < CATEGORY_NAME_MIN) {
      setError(`Category name must be at least ${CATEGORY_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > CATEGORY_NAME_MAX) {
      setError(`Category name must be ${CATEGORY_NAME_MAX} characters or fewer.`);
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data, error: updateError } = await supabase
      .from("channel_categories")
      .update({ name: trimmed })
      .eq("id", category.id)
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .single();
    if (updateError || !data) {
      setError(
        /permission|row-level security|0 rows/i.test(updateError?.message ?? "")
          ? "You cannot manage a category that has a channel you cannot view."
          : (updateError?.message ?? "Could not rename category."),
      );
      return;
    }
    onChannelsChanged(
      (prev) => prev,
      (prev) =>
        prev
          .map((item) =>
            item.id === category.id
              ? {
                  ...item,
                  ...data,
                  permission_overrides: item.permission_overrides,
                }
              : item,
          )
          .sort(byPosition),
    );
  }

  async function deleteCategory(categoryId: string) {
    if (!canFullyManageCategory(categoryId)) {
      setError("You cannot manage a category that has a channel you cannot view.");
      return;
    }
    setError(null);
    const supabase = createClient();
    // Delete the category only. The BEFORE DELETE trigger materializes synced
    // overrides, and the FK sets remaining channels' category_id to null.
    const { data: deletedRows, error: deleteError } = await supabase
      .from("channel_categories")
      .delete()
      .eq("id", categoryId)
      .select("id");
    if (deleteError || !deletedRows?.length) {
      setError(
        /permission|row-level security|0 rows/i.test(deleteError?.message ?? "")
          ? "You cannot manage a category that has a channel you cannot view."
          : (deleteError?.message ?? "Could not delete that category."),
      );
      return;
    }
    const [{ data: refreshedChannels }, categoryResult] =
      await Promise.all([
        fetchServerChannelsWithOverrides(server.id),
        fetchServerCategoriesWithOverrides(server.id),
      ]);
    const refreshedCategories = categoryResult.data;
    if (refreshedChannels && refreshedCategories && !categoryResult.error) {
      onChannelsChanged(
        refreshedChannels as Channel[],
        (refreshedCategories as Category[]).sort(byPosition),
      );
      return;
    }
    const deletedCategory = categories.find(
      (category) => category.id === categoryId,
    );
    const deletedOverrides = deletedCategory?.permission_overrides ?? {};
    onChannelsChanged(
      (prev) =>
        prev.map((channel) =>
          channel.category_id === categoryId
            ? {
                ...channel,
                category_id: null,
                permissions_synced: false,
                permission_overrides: channel.permissions_synced
                  ? deletedOverrides
                  : channel.permission_overrides,
              }
            : channel,
        ),
      (prev) => prev.filter((category) => category.id !== categoryId),
    );
  }

  async function createChannel(event: FormEvent) {
    if (writesLocked) {
      event.preventDefault();
      setError("You are timed out in this server.");
      return;
    }
    event.preventDefault();
    const trimmed = channelName.trim().toLowerCase().replace(/\s+/g, "-");
    if (trimmed.length < CHANNEL_NAME_MIN) {
      setError(`Channel name must be at least ${CHANNEL_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > CHANNEL_NAME_MAX) {
      setError(`Channel name must be ${CHANNEL_NAME_MAX} characters or fewer.`);
      return;
    }
    if (
      channels.some(
        (channel) =>
          channel.type === channelType &&
          channel.name.toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      setError("A channel with that name already exists.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    if (channelCategoryId && !canFullyManageCategory(channelCategoryId)) {
      setSaving(false);
      setError("You cannot place a channel in a category you cannot fully view.");
      return;
    }
    const categoryForChannel = channelCategoryId
      ? categories.find((item) => item.id === channelCategoryId)
      : null;
    let categoryOverrides = categoryForChannel?.permission_overrides ?? {};
    if (channelCategoryId) {
      const liveCategory = await fetchCategoryWithOverrides(
        channelCategoryId,
        server.id,
      );
      if (!liveCategory.data) {
        setSaving(false);
        setError(
          liveCategory.error?.message ??
            "Could not read this category’s access settings.",
        );
        return;
      }
      categoryOverrides = liveCategory.data.permission_overrides ?? {};
    }
    if (newChannelPrivate && !canManageRoles && !isOwner) {
      setSaving(false);
      setError("You need Manage Permissions to create a private channel.");
      return;
    }
    let overrides = newChannelPrivate
      ? setChannelPrivate(categoryOverrides, true)
      : categoryForChannel
        ? asChannelOverrides(categoryOverrides)
        : undefined;
    if (newChannelPrivate && overrides) {
      const actorIsAdmin =
        isOwner ||
        roles.some(
          (r) =>
            actorRoleIds.includes(r.id) &&
            Boolean(
              (r.permissions as Record<string, unknown> | null)?.[
                PERMISSIONS.ADMINISTRATOR
              ],
            ),
        );
      if (!actorIsAdmin && userId) {
        overrides = setRoleChannelView(overrides, `user:${userId}`, true);
      }
    }
    const nextPosition = await readNextChannelPosition(
      server.id,
      channelCategoryId || null,
    );
    if (nextPosition.error || nextPosition.position == null) {
      setSaving(false);
      setError(
        nextPosition.error?.message ?? "Could not place the new channel.",
      );
      return;
    }
    const { data, error: insertError } = await supabase
      .from("channels")
      .insert({
        server_id: server.id,
        name: trimmed,
        type: channelType,
        category_id: channelCategoryId || null,
        position: nextPosition.position,
        ...(overrides ? { permission_overrides: overrides } : {}),
        permissions_synced: Boolean(categoryForChannel && !newChannelPrivate),
      })
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    setSaving(false);
    if (insertError || !data) {
      setError(
        /already exists|duplicate key|channels_server_type_lower_name_uidx/i.test(
          insertError?.message ?? "",
        )
          ? "A channel with that name already exists."
          : /cannot place a channel in a category/i.test(
                insertError?.message ?? "",
              )
            ? "You cannot place a channel in a category you cannot fully view."
            : (insertError?.message ?? "Could not create channel."),
      );
      return;
    }
    const createdChannel = await fetchChannelWithOverrides(data.id, server.id);
    const nextChannel = (createdChannel.data ?? {
      ...data,
      permission_overrides: overrides ?? {},
    }) as Channel;
    onChannelsChanged(
      (prev) => [...prev, nextChannel].sort(byPosition),
      (prev) => prev,
    );
    setChannelName("");
    setNewChannelPrivate(false);
    if (newChannelPrivate) setPermsChannelId(data.id);
  }

  async function saveCategoryOverrides(
    category: Category,
    nextOverrides: ReturnType<typeof setChannelPrivate>,
  ) {
    if (!canManageRoles && !isOwner) {
      setError("You don't have permission to manage category permissions.");
      return;
    }
    if (!canManageCategoryPerm(category, PERMISSIONS.MANAGE_ROLES)) {
      setError("You don't have permission to manage category permissions.");
      return;
    }
    if (!canFullyViewCategory(category.id)) {
      setError("You cannot manage a category that has a channel you cannot view.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveCategory, error: liveError } =
      await fetchCategoryWithOverrides(category.id, server.id);
    if (liveError || !liveCategory) {
      setSaving(false);
      setError(liveError?.message ?? "Could not update category permissions.");
      return;
    }
    if (
      JSON.stringify(liveCategory.permission_overrides ?? {}) !==
      JSON.stringify(category.permission_overrides ?? {})
    ) {
      onChannelsChanged(
        (prev) => prev,
        (prev) =>
          prev
            .map((item) =>
              item.id === liveCategory.id ? (liveCategory as Category) : item,
            )
            .sort(byPosition),
      );
      setSaving(false);
      setError("This category's permissions changed. Review them and save again.");
      return;
    }
    const { data, error: updateError } = await supabase
      .from("channel_categories")
      .update({ permission_overrides: nextOverrides })
      .eq("id", category.id)
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .single();
    if (updateError || !data) {
      setSaving(false);
      setError(updateError?.message ?? "Could not update category permissions.");
      return;
    }
    // The category trigger already copies the map onto live synced channels.
    // Re-read so a stale catalog cannot re-sync a channel another manager unsynced.
    const [channelResult, categoryResult] = await Promise.all([
      fetchServerChannelsWithOverrides(server.id),
      fetchServerCategoriesWithOverrides(server.id),
    ]);
    if (
      channelResult.error ||
      !channelResult.data ||
      categoryResult.error ||
      !categoryResult.data
    ) {
      setSaving(false);
      setError(
        channelResult.error?.message ??
          categoryResult.error?.message ??
          "Could not refresh channels after saving category permissions.",
      );
      return;
    }
    onChannelsChanged(
      channelResult.data as Channel[],
      (categoryResult.data as Category[]).sort(byPosition),
    );
    setSaving(false);
  }

  async function saveChannelOverrides(
    channel: Channel,
    nextOverrides: ReturnType<typeof setChannelPrivate>,
  ) {
    if (!canManageChannelPerm(channel, PERMISSIONS.MANAGE_ROLES)) {
      setError("You don't have permission to manage channel permissions.");
      return;
    }
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveChannel, error: liveError } =
      await fetchChannelWithOverrides(channel.id, server.id);
    if (liveError || !liveChannel) {
      setSaving(false);
      setError(liveError?.message ?? "Could not update channel permissions.");
      return;
    }
    let liveCategories = categories;
    let liveCategory: Category | null = null;
    if (liveChannel.category_id) {
      const categoryResult = await fetchCategoryOverridesForChannelSave(
        liveChannel,
        server.id,
      );
      if (categoryResult.required && !categoryResult.data) {
        setSaving(false);
        setError(
          categoryResult.error?.message ??
            "Could not read this category’s access settings.",
        );
        return;
      }
      if (categoryResult.data) {
        const nextCategory = categoryResult.data;
        liveCategory = nextCategory;
        liveCategories = categories.map((item) =>
          item.id === nextCategory.id ? nextCategory : item,
        );
      }
    }
    const started = asChannelOverrides(
      effectiveChannelOverrides(channel, categories),
    );
    const current = asChannelOverrides(
      effectiveChannelOverrides(liveChannel as Channel, liveCategories),
    );
    if (
      JSON.stringify(liveChannel.permission_overrides ?? {}) !==
        JSON.stringify(channel.permission_overrides ?? {}) ||
      Boolean(liveChannel.permissions_synced) !== Boolean(channel.permissions_synced) ||
      JSON.stringify(current) !== JSON.stringify(started)
    ) {
      onChannelsChanged(
        (prev) =>
          prev.map((item) =>
            item.id === liveChannel.id ? (liveChannel as Channel) : item,
          ),
        (prev) =>
          liveCategory
            ? prev.map((item) =>
                item.id === liveCategory.id ? liveCategory : item,
              )
            : prev,
      );
      setSaving(false);
      setError("This channel's permissions changed. Review them and save again.");
      return;
    }
    const { data, error: updateError } = await supabase
      .from("channels")
      .update({
        permission_overrides: nextOverrides,
        // Custom channel overrides break category sync (Discord behavior).
        permissions_synced: false,
      })
      .eq("id", channel.id)
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    const savedChannel = data
      ? await fetchChannelWithOverrides(channel.id, server.id)
      : { data: null, error: updateError };
    if (updateError || !savedChannel.data) {
      setSaving(false);
      setError(updateError?.message ?? "Could not update channel permissions.");
      return;
    }
    onChannelsChanged(
      (prev) =>
        prev.map((item) =>
          item.id === channel.id ? (savedChannel.data as Channel) : item,
        ),
      (prev) => prev,
    );
    setSaving(false);
  }

  async function renameChannel(channelId: string) {
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    const channel = channels.find((item) => item.id === channelId);
    if (!channel || !canManageChannelPerm(channel, PERMISSIONS.MANAGE_CHANNELS)) {
      setError("You don't have permission to manage this channel.");
      return;
    }
    const trimmed = editChannelName.trim().toLowerCase().replace(/\s+/g, "-");
    if (trimmed.length < CHANNEL_NAME_MIN) {
      setError(`Channel name must be at least ${CHANNEL_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > CHANNEL_NAME_MAX) {
      setError(`Channel name must be ${CHANNEL_NAME_MAX} characters or fewer.`);
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data, error: updateError } = await supabase
      .from("channels")
      .update({ name: trimmed })
      .eq("id", channelId)
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    if (updateError || !data) {
      setError(
        /already exists|duplicate key|channels_server_type_lower_name_uidx/i.test(
          updateError?.message ?? "",
        )
          ? "A channel with that name already exists."
          : (updateError?.message ?? "Could not rename channel."),
      );
      return;
    }
    onChannelsChanged(
      (prev) =>
        prev.map((channel) =>
          channel.id === channelId
            ? { ...channel, ...data, permission_overrides: channel.permission_overrides }
            : channel,
        ),
      (prev) => prev,
    );
    setEditingChannelId(null);
  }

  async function deleteChannel(channelId: string) {
    if (writesLocked) {
      setError("You are timed out in this server.");
      return;
    }
    const channel = channels.find((row) => row.id === channelId);
    if (
      !channel ||
      !canManageChannelPerm(channel, PERMISSIONS.MANAGE_CHANNELS)
    ) {
      setError("You don't have permission to delete that channel.");
      return;
    }
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("channels")
      .delete()
      .eq("id", channelId)
      .select("id");
    if (deleteError || !deletedRows?.length) {
      setError(deleteError?.message ?? "Could not delete that channel.");
      setConfirmChannelId(null);
      return;
    }
    onChannelsChanged(
      (prev) => prev.filter((channel) => channel.id !== channelId),
      (prev) => prev,
    );
    setConfirmChannelId(null);
  }

  async function uploadServerEmoji(event: FormEvent) {
    event.preventDefault();
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageEmojis) {
      setError("You don't have permission to manage emojis.");
      return;
    }
    if (!emojiFile) {
      setError("Choose an image or GIF first.");
      return;
    }
    if (!isAllowedEmojiImage(emojiFile)) {
      setError("Emojis must be PNG, JPG, GIF, or WebP.");
      return;
    }
    const name = sanitizeEmojiName(emojiName || emojiFile.name.replace(/\.[^.]+$/, ""));
    if (name.length < 2) {
      setError("Emoji name must be at least 2 characters.");
      return;
    }
    setEmojiBusy(true);
    setError(null);
    const fitted = await fitEmojiImageToMaxBytes(
      emojiFile,
      SERVER_EMOJI_MAX_BYTES,
    );
    if (fitted.error || fitted.file.size > SERVER_EMOJI_MAX_BYTES) {
      setEmojiBusy(false);
      setError(
        fitted.error ??
          `Emoji must be ${SERVER_EMOJI_MAX_LABEL} or smaller.`,
      );
      return;
    }
    const uploadFile = fitted.file;
    const supabase = createClient();
    const ext =
      uploadFile.type === "image/gif"
        ? "gif"
        : uploadFile.type === "image/webp"
          ? "webp"
          : uploadFile.type === "image/png"
            ? "png"
            : "jpg";
    const id = crypto.randomUUID();
    const path = `${server.id}/${id}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("server-emojis")
      .upload(path, uploadFile, {
        contentType: uploadFile.type || "image/png",
        upsert: false,
      });
    if (uploadError) {
      setEmojiBusy(false);
      setError(uploadError.message);
      return;
    }
    const { data: publicUrl } = supabase.storage
      .from("server-emojis")
      .getPublicUrl(path);
    const { data, error: insertError } = await supabase
      .from("server_emojis")
      .insert({
        id,
        server_id: server.id,
        name,
        url: publicUrl.publicUrl,
        animated: uploadFile.type === "image/gif",
        created_by: userId,
      })
      .select("*")
      .single();
    setEmojiBusy(false);
    if (insertError || !data) {
      await supabase.storage.from("server-emojis").remove([path]);
      setError(insertError?.message ?? "Could not save emoji.");
      return;
    }
    bumpCatalog("emojis");
    setServerEmojis((prev) =>
      [...prev, data as ServerEmoji].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setEmojiName("");
    setEmojiFile(null);
    if (emojiFileRef.current) emojiFileRef.current.value = "";
    onEmojisChanged?.();
  }

  async function deleteServerEmoji(emoji: ServerEmoji) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageEmojis) {
      setError("You don't have permission to manage emojis.");
      return;
    }
    setEmojiBusy(true);
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("server_emojis")
      .delete()
      .eq("id", emoji.id)
      .select("id");
    if (deleteError) {
      setEmojiBusy(false);
      setError(deleteError.message);
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      setEmojiBusy(false);
      setError("Could not delete emoji (permission denied or already removed).");
      return;
    }
    const pathMatch = emoji.url.match(/server-emojis\/(.+)$/);
    if (pathMatch?.[1]) {
      void supabase.storage.from("server-emojis").remove([decodeURIComponent(pathMatch[1])]);
    }
    bumpCatalog("emojis");
    setServerEmojis((prev) => prev.filter((row) => row.id !== emoji.id));
    // Drop cached render so deleted IDs don't keep showing in messages/picker.
    invalidateEmojiCache(emoji.id);
    setEmojiBusy(false);
    onEmojisChanged?.();
  }

  async function uploadServerSticker(event: FormEvent) {
    event.preventDefault();
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageEmojis && !isOwner) {
      setError("You don't have permission to manage stickers.");
      return;
    }
    if (!stickerFile) {
      setError("Choose an image first.");
      return;
    }
    if (!isAllowedStickerImage(stickerFile)) {
      setError(`Stickers must be ${STICKER_IMAGE_HINT}. GIFs aren't allowed.`);
      return;
    }
    const stickerLabel = sanitizeEmojiName(
      stickerName || stickerFile.name.replace(/\.[^.]+$/, ""),
    );
    if (stickerLabel.length < 2) {
      setError("Sticker name must be at least 2 characters.");
      return;
    }
    if (stickerFile.size > 512 * 1024) {
      setError("Sticker must be 512 KB or smaller.");
      return;
    }
    setStickerBusy(true);
    setError(null);
    const supabase = createClient();
    const ext = stickerFile.type === "image/webp" ? "webp" : "png";
    const id = crypto.randomUUID();
    // server-emojis policies key off the first folder being the server id.
    const bucket = "server-emojis";
    const path = `${server.id}/stickers/${id}.${ext}`;
    const uploadError = (
      await supabase.storage.from(bucket).upload(path, stickerFile, {
        contentType: stickerFile.type || "image/png",
        upsert: false,
      })
    ).error;
    if (uploadError) {
      setStickerBusy(false);
      setError(uploadError.message);
      return;
    }
    const { data: publicUrl } = supabase.storage.from(bucket).getPublicUrl(path);
    const { data, error: insertError } = await supabase
      .from("server_stickers")
      .insert({
        id,
        server_id: server.id,
        name: stickerLabel,
        url: publicUrl.publicUrl,
        created_by: userId,
      })
      .select("*")
      .single();
    setStickerBusy(false);
    if (insertError || !data) {
      await supabase.storage.from(bucket).remove([path]);
      setError(insertError?.message ?? "Could not save sticker.");
      return;
    }
    bumpCatalog("stickers");
    setServerStickers((prev) =>
      [...prev, data as ServerSticker].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    );
    setStickerName("");
    setStickerFile(null);
    if (stickerFileRef.current) stickerFileRef.current.value = "";
    onEmojisChanged?.();
  }

  async function deleteServerSticker(sticker: ServerSticker) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageEmojis && !isOwner) {
      setError("You don't have permission to manage stickers.");
      return;
    }
    setStickerBusy(true);
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("server_stickers")
      .delete()
      .eq("id", sticker.id)
      .select("id");
    if (deleteError) {
      setStickerBusy(false);
      setError(deleteError.message);
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      setStickerBusy(false);
      setError("Could not delete sticker (permission denied or already removed).");
      return;
    }
    const stickersMatch = sticker.url.match(/server-stickers\/(.+)$/);
    const emojiStickersMatch = sticker.url.match(/server-emojis\/(.+)$/);
    if (stickersMatch?.[1]) {
      void supabase.storage
        .from("server-stickers")
        .remove([decodeURIComponent(stickersMatch[1])]);
    } else if (emojiStickersMatch?.[1]) {
      void supabase.storage
        .from("server-emojis")
        .remove([decodeURIComponent(emojiStickersMatch[1])]);
    }
    bumpCatalog("stickers");
    setServerStickers((prev) => prev.filter((row) => row.id !== sticker.id));
    setStickerBusy(false);
    onEmojisChanged?.();
  }

  async function createAutomodRule(event: FormEvent) {
    event.preventDefault();
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageServer && !isOwner) return;
    const name = automodRuleName.trim();
    if (name.length < 2) {
      setError("Rule name must be at least 2 characters.");
      return;
    }
    const keywords = automodKeywords
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (keywords.length === 0) {
      setError("Add at least one keyword (comma-separated).");
      return;
    }
    setAutomodBusy(true);
    setError(null);
    const supabase = createClient();
    const { data, error: insertError } = await supabase
      .from("server_automod_rules")
      .insert({
        server_id: server.id,
        name,
        enabled: true,
        keywords,
        action: "block",
      })
      .select("*")
      .single();
    setAutomodBusy(false);
    if (insertError || !data) {
      setError(insertError?.message ?? "Could not create AutoMod rule.");
      return;
    }
    bumpCatalog("automod");
    setAutomodRules((prev) => [...prev, data as AutomodRuleRow]);
    setAutomodRuleName("");
    setAutomodKeywords("");
    onAutomodChanged?.();
  }

  async function setAutomodRuleEnabled(ruleId: string, enabled: boolean) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageServer && !isOwner) return;
    setAutomodBusy(true);
    setError(null);
    const supabase = createClient();
    const { data, error: updateError } = await supabase
      .from("server_automod_rules")
      .update({ enabled })
      .eq("id", ruleId)
      .select("*")
      .single();
    setAutomodBusy(false);
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not update rule.");
      return;
    }
    bumpCatalog("automod");
    setAutomodRules((prev) =>
      prev.map((rule) => (rule.id === ruleId ? (data as AutomodRuleRow) : rule)),
    );
    onAutomodChanged?.();
  }

  async function deleteAutomodRule(ruleId: string) {
    if (rejectIfWritesLocked()) return;
    if (rejectIfCatalogPending()) return;
    if (!canManageServer && !isOwner) return;
    setAutomodBusy(true);
    setError(null);
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("server_automod_rules")
      .delete()
      .eq("id", ruleId)
      .select("id");
    setAutomodBusy(false);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    if (!deletedRows || deletedRows.length === 0) {
      setError("Could not delete AutoMod rule (permission denied or already removed).");
      return;
    }
    bumpCatalog("automod");
    setAutomodRules((prev) => prev.filter((rule) => rule.id !== ruleId));
    onAutomodChanged?.();
  }

  const roleById = new Map(roles.map((role) => [role.id, role]));
  const categoryNameMap = new Map(categories.map((category) => [category.id, category.name]));
  const sortedChannels = [...channels].sort(byPosition);
  const sortedCategories = [...categories].sort(byPosition);

  return (
    <div
      className={`${contained ? "absolute" : "fixed"} inset-0 z-[70] flex items-center justify-center p-3`}
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close settings"
        onClick={requestClose}
      />
      <ImageCropModal
        open={!!iconCropFile}
        file={iconCropFile}
        kind="icon"
        portalRoot={
          contained
            ? ((settingsDialogRef.current?.closest(
                "[data-mini-messenger-root]",
              ) as HTMLElement | null) ?? null)
            : null
        }
        onCancel={() => setIconCropFile(null)}
        onCropped={(cropped) => {
          setIconCropFile(null);
          void uploadServerIcon(cropped);
        }}
      />
      <div
        ref={settingsDialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-settings-title"
        className={`messenger-shell relative z-10 flex min-h-0 w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl shadow-black/50 ring-1 ring-accent/15 ${
          contained
            ? "h-full max-h-full max-w-full"
            : "h-[min(90dvh,52rem)] max-h-[min(90dvh,52rem)] max-w-4xl"
        }`}
        style={
          contained
            ? { height: "100%", maxHeight: "100%" }
            : { height: "min(90dvh, 52rem)", maxHeight: "min(90dvh, 52rem)" }
        }
      >
        <aside
          className={`${
            phoneSettings && phoneShowContent ? "hidden" : "flex"
          } h-full shrink-0 flex-col overflow-y-auto border-r border-[var(--ms-border)] bg-[var(--ms-sidebar)] p-3 ${
            phoneSettings ? "w-full" : "w-40 sm:w-52"
          }`}
        >
          <div className="mb-3 flex items-center justify-between gap-2 px-2">
            <p
              id="server-settings-title"
              className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]"
            >
              {server.name}
            </p>
            {phoneSettings ? (
              <button
                type="button"
                onClick={requestClose}
                className="rounded-lg p-1.5 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
                aria-label="Close"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            ) : null}
          </div>
          <nav className="space-y-0.5">
            {visibleTabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    if (phoneSettings) setPhoneShowContent(true);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${
                    active
                      ? "bg-[var(--ms-active)] text-white shadow-[inset_2px_0_0_0_var(--accent)]"
                      : "text-[#b5bac1] hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>

        <div
          className={`${
            phoneSettings && !phoneShowContent ? "hidden" : "flex"
          } h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
        >
          <div className="messenger-header flex shrink-0 items-center justify-between bg-[var(--ms-chat)] px-5 py-3">
            <div className="flex min-w-0 items-center gap-2">
              {phoneSettings ? (
                <button
                  type="button"
                  onClick={() => setPhoneShowContent(false)}
                  className="rounded-lg p-1.5 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
                  aria-label="Back to settings sections"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={2} />
                </button>
              ) : null}
              <h2 className="truncate text-base font-semibold tracking-tight text-white">
                {visibleTabs.find((item) => item.id === tab)?.label ??
                  TABS.find((item) => item.id === tab)?.label}
              </h2>
            </div>
            <button
              type="button"
              onClick={requestClose}
              className="rounded-lg p-1.5 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
              aria-label="Close"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-4 sm:max-w-[45rem]">
            {writesLocked ? (
              <p className="mb-3 rounded-md border border-[#f0b232]/40 bg-[#f0b232]/10 px-3 py-2 text-sm text-[#f0b232]">
                You are timed out in this server. Settings are read-only until the timeout ends.
              </p>
            ) : null}
            {error && (
              <p className="mb-3 rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
                {error}
              </p>
            )}

            {tab === "overview" && canEditOverview && (
              <form onSubmit={saveOverview} className="space-y-4">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-[var(--ms-border)] text-xl font-bold text-white">
                    {server.icon_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={serverAssetSrc(server.icon_url)}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      server.name.slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="space-y-1">
                    <input
                      ref={iconFileRef}
                      type="file"
                      accept={STATIC_IMAGE_ACCEPT}
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && isAllowedStaticImage(file)) {
                          setIconCropFile(file);
                          setError(null);
                        } else if (file) {
                          setError(GIF_NOT_ALLOWED_HERE);
                        }
                        event.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={iconBusy || writesLocked}
                      onClick={() => iconFileRef.current?.click()}
                      className="rounded-md bg-[#3f4147] px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-[#4e5058] disabled:opacity-50"
                    >
                      {iconBusy ? "Uploading…" : "Change Icon"}
                    </button>
                    <p className="text-[11px] text-[var(--ms-text-muted)]">
                      You’ll crop it next · {STATIC_IMAGE_HINT} · max 512 KB
                    </p>
                  </div>
                </div>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Server name
                  </span>
                  <input
                    value={name}
                    disabled={writesLocked}
                    onChange={(event) => setName(event.target.value)}
                    minLength={SERVER_NAME_MIN}
                    maxLength={SERVER_NAME_MAX}
                    className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm text-foreground outline-none focus:border-accent/60"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Description
                  </span>
                  <textarea
                    value={description}
                    disabled={writesLocked}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={4}
                    maxLength={SERVER_DESCRIPTION_MAX}
                    className="w-full resize-none rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm text-foreground outline-none focus:border-accent/60"
                  />
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-3">
                  <input
                    type="checkbox"
                    checked={isPublic}
                    disabled={writesLocked}
                    onChange={(event) => setIsPublic(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>
                    <span className="block text-sm text-foreground">
                      Make this server discoverable
                    </span>
                    <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                      Show it in Discover so people can find and join.
                    </span>
                  </span>
                </label>
                <div
                  className={
                    overviewDirty
                      ? "sticky bottom-0 z-10 -mx-1 mt-2 rounded-xl border border-white/[0.08] bg-[var(--ms-elevated,#232428)] px-3 py-3 shadow-lg shadow-black/40"
                      : undefined
                  }
                >
                  {overviewDirty ? (
                    <p className="mb-2 text-xs text-[var(--ms-text-muted,#949ba4)]">
                      You have unsaved changes.
                    </p>
                  ) : null}
                  <DirtySaveButton
                    type="submit"
                    dirty={overviewDirty}
                    saving={saving}
                    disabled={writesLocked || name.trim().length < 2}
                    label="Save changes"
                  />
                </div>
                {isOwner ? (
                  <div className="space-y-4 border-t border-[var(--ms-danger)]/30 pt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-danger)]">
                      Danger zone
                    </p>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                        Transfer ownership
                      </p>
                      <div className="flex flex-wrap items-start gap-2">
                        <div
                          className="relative min-w-[14rem] flex-1"
                          data-transfer-picker
                        >
                          <button
                            type="button"
                            onClick={() => setTransferOpen((open) => !open)}
                            className="flex w-full items-center justify-between gap-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-left text-sm text-foreground outline-none hover:border-white/20 focus:border-accent/60"
                            aria-expanded={transferOpen}
                          >
                            <span className="min-w-0 truncate">
                              {transferTo
                                ? members.find((m) => m.user_id === transferTo)
                                    ?.nickname ||
                                  members.find((m) => m.user_id === transferTo)
                                    ?.username ||
                                  "Selected member"
                                : "Select a member…"}
                            </span>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-[var(--ms-text-muted)] transition ${
                                transferOpen ? "rotate-180" : ""
                              }`}
                              strokeWidth={2}
                            />
                          </button>
                          {transferOpen ? (
                            <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-md border border-[#3f4147] bg-[#111214] shadow-xl shadow-black/50">
                              <div className="border-b border-[#3f4147] p-2">
                                <input
                                  value={transferQuery}
                                  onChange={(event) =>
                                    setTransferQuery(event.target.value)
                                  }
                                  placeholder="Search members…"
                                  autoFocus
                                  className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-accent/60"
                                />
                              </div>
                              <ul className="max-h-48 overflow-y-auto py-1">
                                {members
                                  .filter((member) => member.user_id !== userId)
                                  .filter((member) => {
                                    const q = transferQuery.trim().toLowerCase();
                                    if (!q) return true;
                                    const label = (
                                      member.nickname ||
                                      member.username ||
                                      ""
                                    ).toLowerCase();
                                    return (
                                      label.includes(q) ||
                                      member.username.toLowerCase().includes(q)
                                    );
                                  })
                                  .map((member) => {
                                    const label =
                                      member.nickname || member.username;
                                    const selected =
                                      transferTo === member.user_id;
                                    return (
                                      <li key={member.user_id}>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setTransferTo(member.user_id);
                                            setTransferQuery("");
                                            setTransferOpen(false);
                                          }}
                                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                                            selected
                                              ? "bg-accent/20 text-white"
                                              : "text-[var(--ms-text)] hover:bg-white/5"
                                          }`}
                                        >
                                          <UserAvatar
                                            username={label}
                                            avatarUrl={member.avatar_url}
                                            size="xs"
                                          />
                                          <span className="min-w-0 truncate">
                                            {label}
                                          </span>
                                        </button>
                                      </li>
                                    );
                                  })}
                                {members.filter((member) => {
                                  if (member.user_id === userId) return false;
                                  const q = transferQuery.trim().toLowerCase();
                                  if (!q) return true;
                                  const label = (
                                    member.nickname ||
                                    member.username ||
                                    ""
                                  ).toLowerCase();
                                  return (
                                    label.includes(q) ||
                                    member.username.toLowerCase().includes(q)
                                  );
                                }).length === 0 && (
                                  <li className="px-3 py-2 text-sm text-[var(--ms-text-muted)]">
                                    No members match.
                                  </li>
                                )}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          disabled={saving || !transferTo}
                          onClick={() => void transferOwnership()}
                          className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          Transfer
                        </button>
                      </div>
                    </div>
                    <div className="space-y-2 border-t border-[#3f4147] pt-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-danger)]">
                        Delete server
                      </p>
                      <p className="text-xs text-[var(--ms-text-muted)]">
                        Permanently delete this server, channels, and messages.
                        This cannot be undone.
                      </p>
                      {!deleteConfirmOpen ? (
                        <button
                          type="button"
                          disabled={saving || deletingServer}
                          onClick={() => {
                            setDeleteConfirmOpen(true);
                            setDeleteConfirmName("");
                            setError(null);
                          }}
                          className="rounded-md bg-[var(--ms-danger)] px-3 py-2 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
                        >
                          Delete Server
                        </button>
                      ) : (
                        <div className="space-y-2 rounded-md border border-[var(--ms-danger)]/40 bg-[var(--ms-danger)]/10 p-3">
                          <p className="text-xs text-[var(--ms-text)]">
                            Type{" "}
                            <span className="font-semibold text-white">
                              {server.name}
                            </span>{" "}
                            to confirm.
                          </p>
                          <input
                            value={deleteConfirmName}
                            onChange={(event) =>
                              setDeleteConfirmName(event.target.value)
                            }
                            placeholder={server.name}
                            className="w-full rounded-md border border-[#3f4147] bg-[#111214] px-3 py-2 text-sm text-white outline-none focus:border-[var(--ms-danger)]/60"
                            autoFocus
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={deletingServer}
                              onClick={() => {
                                setDeleteConfirmOpen(false);
                                setDeleteConfirmName("");
                              }}
                              className="rounded-md px-3 py-2 text-sm text-[var(--ms-text-muted)] hover:bg-white/5"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                deletingServer ||
                                deleteConfirmName.trim() !== server.name
                              }
                              onClick={() => void deleteServer()}
                              className="rounded-md bg-[var(--ms-danger)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                            >
                              {deletingServer
                                ? "Deleting…"
                                : "Delete forever"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : null}
              </form>
            )}

            {tab === "roles" && (canManageRoles || isOwner) && (
              <div className="flex flex-col gap-3 sm:flex-row">
                <form
                  onSubmit={createRole}
                  className="flex w-full shrink-0 flex-col self-start rounded-md border border-[#3f4147] bg-[var(--ms-sidebar)] sm:w-40"
                >
                  <div className="max-h-64 overflow-y-auto p-2">
                    {roles.length === 0 ? (
                      <p className="px-2 py-3 text-sm text-muted">No roles yet.</p>
                    ) : (
                      <ul className="space-y-0.5">
                        {roles.map((role) => (
                          <li key={role.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedRoleId(role.id)}
                              className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm ${
                                selectedRoleId === role.id
                                  ? "bg-[#404249] text-white"
                                  : "text-[var(--ms-text)] hover:bg-white/5"
                              }`}
                            >
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: role.color || "#99aab5",
                                }}
                              />
                              <span className="min-w-0 truncate">{role.name}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-2 border-t border-[#3f4147] p-2">
                    <input
                      value={roleName}
                      onChange={(event) => setRoleName(event.target.value)}
                      placeholder="Role name"
                      maxLength={ROLE_NAME_MAX}
                      className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-2 py-1.5 text-sm outline-none focus:border-accent/60"
                    />
                    <input
                      type="color"
                      value={roleColor}
                      onChange={(event) => setRoleColor(event.target.value)}
                      aria-label="New role color"
                      className="h-9 w-full cursor-pointer rounded-md border border-[#3f4147] bg-[var(--ms-border)]"
                    />
                    <button
                      type="submit"
                      disabled={
                        saving ||
                        writesLocked ||
                        !settingsCatalogReady ||
                        !roleName.trim()
                      }
                      className="flex w-full items-center justify-center gap-1 rounded-md bg-[#3f4147] px-2 py-1.5 text-sm font-medium text-white hover:bg-[#4e5058] disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" strokeWidth={2} />
                      New Role
                    </button>
                  </div>
                </form>
                <div className="min-w-0 flex-1">
                  {selectedRoleId && roles.some((r) => r.id === selectedRoleId) ? (
                    (() => {
                      const role = roles.find((r) => r.id === selectedRoleId)!;
                      const index = roles.findIndex((r) => r.id === selectedRoleId);
                      const canEdit =
                        !writesLocked &&
                        canManageRoleTarget(
                          roles,
                          actorRoleIds,
                          role,
                          { isOwner },
                        );
                      const belowIsDefault =
                        index < roles.length - 1 &&
                        Boolean(roles[index + 1]?.is_default);
                      return (
                        <RoleRow
                          key={role.id}
                          role={role}
                          confirm={confirmRoleId === role.id}
                          canEdit={canEdit}
                          actorPerms={actorPerms}
                          actorIsAdmin={isOwner || Boolean(actorPerms.ADMINISTRATOR)}
                          canDelete={!role.is_default && canEdit}
                          canMoveUp={
                            !role.is_default &&
                            index > 0 &&
                            (isOwner || canEdit) &&
                            canManageRoleTarget(
                              roles,
                              actorRoleIds,
                              roles[index - 1]!,
                              { isOwner },
                            )
                          }
                          canMoveDown={
                            !role.is_default &&
                            !belowIsDefault &&
                            index < roles.length - 1 &&
                            (isOwner || canEdit) &&
                            canManageRoleTarget(
                              roles,
                              actorRoleIds,
                              roles[index + 1]!,
                              { isOwner },
                            )
                          }
                          onMoveUp={() => void moveRole(role.id, -1)}
                          onMoveDown={() => void moveRole(role.id, 1)}
                          onSave={saveRole}
                          saving={savingRole}
                          resetKey={roleEditorReset}
                          onAskDelete={() => setConfirmRoleId(role.id)}
                          onCancelDelete={() => setConfirmRoleId(null)}
                          onDelete={() => void deleteRole(role.id)}
                        />
                      );
                    })()
                  ) : (
                    <p className="text-sm text-muted">Select a role to edit.</p>
                  )}
                </div>
              </div>
            )}

            {tab === "members" &&
              (canManageRoles ||
                canKickMembers ||
                canBanMembers ||
                canTimeoutMembers ||
                canManageNicknames ||
                canChangeNickname ||
                isOwner) && (
              <div className="space-y-3">
                <input
                  value={memberQuery}
                  onChange={(event) => setMemberQuery(event.target.value)}
                  placeholder="Search members…"
                  className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm text-foreground outline-none focus:border-accent/60"
                />
              <ul className="space-y-2">
                {(canBanMembers || isOwner) && bans.length > 0 && (
                  <li className="mb-1 space-y-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Bans
                    </p>
                    <ul className="space-y-1">
                      {bans
                        .filter((ban) => {
                          const q = memberQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (ban.username ?? ban.user_id)
                            .toLowerCase()
                            .includes(q);
                        })
                        .map((ban) => (
                        <li
                          key={ban.user_id}
                          className="flex items-center justify-between gap-2 text-sm text-[var(--ms-text)]"
                        >
                          <span className="min-w-0 truncate">
                            {ban.username ?? ban.user_id}
                            {ban.reason ? (
                              <span className="text-[var(--ms-text-muted)]">
                                {" "}
                                — {ban.reason}
                              </span>
                            ) : null}
                          </span>
                          {canUnbanRow(ban) ? (
                            <button
                              type="button"
                              onClick={() => void unbanMember(ban.user_id)}
                              className="shrink-0 rounded-md px-2 py-1 text-xs hover:bg-white/10"
                            >
                              Unban
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                )}
                {members.length === 0 && (
                  <li className="text-sm text-muted">
                    Couldn’t load members. Try closing and reopening Server
                    Settings.
                  </li>
                )}
                {members
                  .filter((member) => {
                    const q = memberQuery.trim().toLowerCase();
                    if (!q) return true;
                    const label = (
                      member.nickname ||
                      member.username ||
                      ""
                    ).toLowerCase();
                    return (
                      label.includes(q) ||
                      member.username.toLowerCase().includes(q)
                    );
                  })
                  .map((member) => {
                  const label = member.nickname || member.username;
                  const memberIsOwner = member.user_id === server.owner_id;
                  const hideMemberPresence =
                    member.user_id !== userId &&
                    (isBlocked(member.user_id) || hidesPresence(member.user_id));
                  return (
                    <li
                      key={member.user_id}
                      className="rounded-md bg-[var(--ms-sidebar)] px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <UserAvatar
                          username={label}
                          avatarUrl={member.avatar_url}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-white">
                            {label}
                            {memberIsOwner && (
                              <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-accent">
                                Owner
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {statusLabel(
                              hideMemberPresence
                                ? "offline"
                                : resolveDisplayStatus(
                                    presenceFeed?.get(member.user_id)?.status ??
                                      member.status,
                                    presenceFeed?.get(member.user_id)?.lastSeenAt ??
                                      member.last_seen_at,
                                  ),
                            )}
                          </p>
                        </div>
                        {!writesLocked &&
                          !memberIsOwner &&
                          member.user_id !== userId &&
                          canModerateMember(
                            roles,
                            actorRoleIds,
                            member.roleIds,
                            { isOwner },
                          ) && (
                          <div className="flex flex-wrap items-center gap-1">
                            {(canKickMembers || isOwner) && (
                              <button
                                type="button"
                                onClick={() => void kickMember(member.user_id)}
                                className="rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent-muted"
                              >
                                Kick
                              </button>
                            )}
                            {(canBanMembers || isOwner) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setBanMemberId(member.user_id);
                                  setBanReason("");
                                  setBanDeleteDays(0);
                                  setBanDurationHours("perm");
                                }}
                                className="rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent-muted"
                              >
                                Ban
                              </button>
                            )}
                            {(canTimeoutMembers || isOwner) &&
                              !roles.some(
                                (role) =>
                                  member.roleIds.includes(role.id) &&
                                  Boolean(
                                    (role.permissions as Record<string, unknown> | null)?.[
                                      PERMISSIONS.ADMINISTRATOR
                                    ],
                                  ),
                              ) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTimeoutMemberId(member.user_id);
                                  setTimeoutMinutes(60);
                                }}
                                className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                              >
                                Timeout
                              </button>
                            )}
                            {(canManageNicknames || isOwner) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNickEditId(member.user_id);
                                  setNickDraft(member.nickname ?? "");
                                }}
                                className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                              >
                                Nick
                              </button>
                            )}
                          </div>
                        )}
                        {member.user_id === userId &&
                          !writesLocked &&
                          (canChangeNickname || canManageNicknames || isOwner) && (
                            <button
                              type="button"
                              onClick={() => {
                                setNickEditId(member.user_id);
                                setNickDraft(member.nickname ?? "");
                              }}
                              className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                            >
                              Nick
                            </button>
                          )}
                      </div>
                      {member.timed_out_until &&
                      Date.parse(member.timed_out_until) > Date.now() ? (
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[#f0b232]">
                          <span>
                            Timed out until{" "}
                            {new Date(member.timed_out_until).toLocaleString()}
                          </span>
                          {(canTimeoutMembers || isOwner) &&
                          !writesLocked &&
                          member.user_id !== server.owner_id &&
                          member.user_id !== userId &&
                          canModerateMember(
                            roles,
                            actorRoleIds,
                            member.roleIds,
                            { isOwner },
                          ) ? (
                            <button
                              type="button"
                              onClick={() => void clearTimeout(member.user_id)}
                              className="rounded-md px-2 py-1 hover:bg-white/10"
                            >
                              Remove
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      {nickEditId === member.user_id ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <input
                            value={nickDraft}
                            onChange={(event) => setNickDraft(event.target.value)}
                            maxLength={32}
                            placeholder="Nickname"
                            className="min-w-[8rem] flex-1 rounded-md border border-[#3f4147] bg-[#111214] px-2 py-1.5 text-sm outline-none focus:border-accent/60"
                          />
                          <button
                            type="button"
                            disabled={writesLocked}
                            onClick={() => void saveNickname(member.user_id)}
                            className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setNickEditId(null)}
                            className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : null}
                      {timeoutMemberId === member.user_id ? (
                        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                          <label className="text-xs text-[var(--ms-text-muted)]">
                            Duration
                            <select
                              value={timeoutMinutes}
                              onChange={(event) =>
                                setTimeoutMinutes(Number(event.target.value))
                              }
                              className="mt-1 block rounded-md border border-[#3f4147] bg-[#111214] px-2 py-1.5 text-sm text-[var(--ms-text)]"
                            >
                              <option value={1}>1 minute</option>
                              <option value={5}>5 minutes</option>
                              <option value={10}>10 minutes</option>
                              <option value={60}>1 hour</option>
                              <option value={1440}>1 day</option>
                              <option value={10079}>1 week</option>
                            </select>
                          </label>
                          <button
                            type="button"
                            disabled={writesLocked}
                            onClick={() => void timeoutMember(member.user_id)}
                            className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Confirm Timeout
                          </button>
                          <button
                            type="button"
                            onClick={() => setTimeoutMemberId(null)}
                            className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : null}
                      {banMemberId === member.user_id ? (
                        <div className="mt-2 space-y-2 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                          <input
                            value={banReason}
                            onChange={(event) => setBanReason(event.target.value)}
                            placeholder="Reason (optional)"
                            className="w-full rounded-md border border-[#3f4147] bg-[#111214] px-2 py-1.5 text-sm outline-none focus:border-accent/60"
                          />
                          <label className="block text-xs text-[var(--ms-text-muted)]">
                            Delete message history
                            <select
                              value={banDeleteDays}
                              onChange={(event) =>
                                setBanDeleteDays(Number(event.target.value))
                              }
                              className="mt-1 block w-full rounded-md border border-[#3f4147] bg-[#111214] px-2 py-1.5 text-sm text-[var(--ms-text)]"
                            >
                              <option value={0}>Don&apos;t delete any</option>
                              <option value={1}>Previous 24 hours</option>
                              <option value={7}>Previous 7 days</option>
                            </select>
                          </label>
                          <label className="block text-xs text-[var(--ms-text-muted)]">
                            Ban duration
                            <select
                              value={String(banDurationHours)}
                              onChange={(event) => {
                                const value = event.target.value;
                                setBanDurationHours(
                                  value === "perm" ? "perm" : Number(value),
                                );
                              }}
                              className="mt-1 block w-full rounded-md border border-[#3f4147] bg-[#111214] px-2 py-1.5 text-sm text-[var(--ms-text)]"
                            >
                              <option value="perm">Permanent</option>
                              <option value="1">1 hour</option>
                              <option value="24">1 day</option>
                              <option value="168">7 days</option>
                              <option value="720">30 days</option>
                            </select>
                          </label>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={saving || writesLocked}
                              onClick={() => void banMember(member.user_id)}
                              className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white"
                            >
                              Confirm Ban
                            </button>
                            <button
                              type="button"
                              onClick={() => setBanMemberId(null)}
                              className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {member.roleIds.map((roleId) => {
                          const role = roleById.get(roleId);
                          // Default Member / @everyone is a permission baseline, not a badge.
                          if (!role || role.is_default) return null;
                          if (
                            !canEditMemberRoles(member) ||
                            !canManageRoleTarget(roles, actorRoleIds, role, {
                              isOwner,
                            })
                          ) {
                            return (
                              <span
                                key={roleId}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-white"
                                style={{
                                  backgroundColor: `${role.color || "#dc2626"}33`,
                                }}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{
                                    backgroundColor: role.color || "#dc2626",
                                  }}
                                />
                                {role.name}
                              </span>
                            );
                          }
                          return (
                            <button
                              key={roleId}
                              type="button"
                              onClick={() => void removeRole(member.user_id, roleId)}
                              aria-label={`Remove role ${role.name}`}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-white"
                              style={{ backgroundColor: `${role.color || "#dc2626"}33` }}
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: role.color || "#dc2626" }}
                              />
                              {role.name}
                              <X className="h-3 w-3 opacity-70" strokeWidth={2} />
                            </button>
                          );
                        })}
                        {canEditMemberRoles(member) &&
                          roles.some(
                            (role) =>
                              !role.is_default &&
                              !member.roleIds.includes(role.id) &&
                              canManageRoleTarget(roles, actorRoleIds, role, {
                                isOwner,
                              }),
                          ) && (
                          <select
                            value=""
                            onChange={(event) => {
                              const value = event.target.value;
                              if (value) void assignRole(member.user_id, value);
                            }}
                            className="rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-2 py-1 text-xs text-[var(--ms-text)] outline-none focus:border-accent/60"
                          >
                            <option value="">Add role…</option>
                            {roles
                              .filter(
                                (role) =>
                                  !role.is_default &&
                                  !member.roleIds.includes(role.id) &&
                                  canManageRoleTarget(
                                    roles,
                                    actorRoleIds,
                                    role,
                                    { isOwner },
                                  ),
                              )
                              .map((role) => (
                                <option key={role.id} value={role.id}>
                                  {role.name}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                    </li>
                  );
                })}
                {members.length > 0 &&
                  members.filter((member) => {
                    const q = memberQuery.trim().toLowerCase();
                    if (!q) return true;
                    const label = (
                      member.nickname ||
                      member.username ||
                      ""
                    ).toLowerCase();
                    return (
                      label.includes(q) ||
                      member.username.toLowerCase().includes(q)
                    );
                  }).length === 0 && (
                    <li className="text-sm text-muted">No members match that search.</li>
                  )}
              </ul>
              </div>
            )}

            {tab === "invites" && (canCreateInvites || isOwner) && (
              <div className="space-y-4">
                {isOwner && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-md bg-[var(--ms-sidebar)] px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={Boolean(server.invites_paused)}
                      onChange={() => void toggleInvitesPaused()}
                      className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
                    />
                    <span>
                      <span className="block text-sm font-medium text-white">
                        Pause Invites
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                        Temporarily stop new members from joining with invite links.
                      </span>
                    </span>
                  </label>
                )}
                <form
                  onSubmit={(event) => void createTimedInvite(event)}
                  className="flex flex-wrap items-end gap-2 rounded-md bg-[var(--ms-sidebar)] p-3"
                >
                  <label className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Expire after
                    </span>
                    <select
                      value={String(inviteExpiryHours)}
                      onChange={(event) => {
                        const value = event.target.value;
                        setInviteExpiryHours(
                          value === "never" ? "never" : Number(value),
                        );
                      }}
                      className="block rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm"
                    >
                      <option value="0.5">30 minutes</option>
                      <option value="1">1 hour</option>
                      <option value="6">6 hours</option>
                      <option value="12">12 hours</option>
                      <option value="24">1 day</option>
                      <option value="168">7 days</option>
                      <option value="never">Never</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Max uses
                    </span>
                    <select
                      value={inviteMaxUses === "" ? "" : String(inviteMaxUses)}
                      onChange={(event) => {
                        const value = event.target.value;
                        setInviteMaxUses(value === "" ? "" : Number(value));
                      }}
                      className="block rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm"
                    >
                      <option value="">No limit</option>
                      <option value="1">1 use</option>
                      <option value="5">5 uses</option>
                      <option value="10">10 uses</option>
                      <option value="25">25 uses</option>
                      <option value="50">50 uses</option>
                      <option value="100">100 uses</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Open this channel first
                    </span>
                    <select
                      value={inviteChannelId}
                      onChange={(event) => setInviteChannelId(event.target.value)}
                      className="block min-w-[10rem] rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm"
                    >
                      <option value="">Default</option>
                      {channels
                        .filter((channel) => {
                          if (channel.type !== "text") return false;
                          if (isOwner) return true;
                          const member = members.find((row) => row.user_id === userId);
                          const roleIds = member?.roleIds ?? actorRoleIds;
                          const base = mergeRolePermissions(
                            roles
                              .filter((role) => roleIds.includes(role.id) || role.is_default)
                              .map((role) => role.permissions),
                          );
                          return can(base, PERMISSIONS.CREATE_INVITES, {
                            overrides: effectiveChannelOverrides(channel, categories),
                            roleIds,
                            userId,
                          });
                        })
                        .map((channel) => (
                          <option key={channel.id} value={channel.id}>
                            #{channel.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    disabled={
                      saving ||
                      writesLocked ||
                      !settingsCatalogReady ||
                      Boolean(server.invites_paused)
                    }
                    className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    Create Invite
                  </button>
                </form>
                <ul className="space-y-2">
                  {invites.length === 0 && (
                    <li className="text-sm text-muted">No invites yet.</li>
                  )}
                  {invites.map((invite) => (
                    <li
                      key={invite.id}
                      className="rounded-md bg-[var(--ms-sidebar)] px-3 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="min-w-0 flex-1 truncate text-sm text-[var(--ms-text)]">
                          {writesLocked
                            ? "Invite links are hidden while you are timed out."
                            : inviteUrl(invite.code)}
                        </code>
                        <button
                          type="button"
                          disabled={writesLocked}
                          onClick={() => void copyInvite(invite.code)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#3f4147] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#4e5058] disabled:opacity-50"
                        >
                          {copiedCode === invite.code ? (
                            <Check className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : (
                            <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                          )}
                          {copiedCode === invite.code ? "Copied" : "Copy"}
                        </button>
                        {canDeleteInviteRow(invite) ? (
                          <button
                            type="button"
                            onClick={() => void deleteInvite(invite.id)}
                            className="rounded-md p-1 text-accent hover:bg-accent-muted"
                            aria-label="Delete invite"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        ) : null}
                      </div>
                      <p className="mt-2 text-xs text-[var(--ms-text-faint)]">
                        {invite.uses}
                        {invite.max_uses != null ? `/${invite.max_uses}` : ""} uses
                        {invite.expires_at
                          ? ` · expires ${new Date(invite.expires_at).toLocaleString()}`
                          : " · never expires"}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tab === "channels" && (canManageChannels || isOwner) && (
              <div className="space-y-5">
                <form onSubmit={createCategory} className="flex flex-wrap items-end gap-2">
                  <label className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                      New category
                    </span>
                    <input
                      value={categoryName}
                      onChange={(event) => setCategoryName(event.target.value)}
                      placeholder="Category name"
                      maxLength={ROLE_NAME_MAX}
                      className="block w-full max-w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60 sm:w-52"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={saving || writesLocked || !categoryName.trim()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#3f4147] px-3 py-2 text-sm font-medium text-white hover:bg-[#4e5058] disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2} />
                    Add category
                  </button>
                </form>

                <ul className="space-y-2">
                  {sortedCategories.length === 0 ? (
                    <li className="text-sm text-muted">No categories yet.</li>
                  ) : (
                    sortedCategories.map((category) => {
                      const privateCategory = isPrivateChannel(
                        category.permission_overrides,
                      );
                      const canEditCategoryPerms = canManageCategoryPerm(
                        category,
                        PERMISSIONS.MANAGE_ROLES,
                      );
                      const permsOpen =
                        permsCategoryId === category.id &&
                        canEditCategoryPerms &&
                        !writesLocked;
                      const grantableRoles = roles
                        .filter((role) => !role.is_default)
                        .sort(compareRolePositionDesc);
                      return (
                        <li
                          key={category.id}
                          className="rounded-md px-2 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5"
                        >
                          <CategoryRow
                            category={category}
                            privateCategory={privateCategory}
                            canManage={canFullyManageCategory(category.id)}
                            onSave={(name) => void renameCategory(category, name)}
                            onDelete={() => void deleteCategory(category.id)}
                            onTogglePerms={
                              (canManageRoles || isOwner) &&
                              canEditCategoryPerms
                                ? () =>
                                    setPermsCategoryId(
                                      permsOpen ? null : category.id,
                                    )
                                : undefined
                            }
                          />
                          {permsOpen ? (
                            <div className="mt-3 space-y-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                              <label className="flex cursor-pointer items-start gap-2">
                                <input
                                  type="checkbox"
                                  checked={privateCategory}
                                  disabled={saving || writesLocked}
                                  onChange={(event) => {
                                    let next = setChannelPrivate(
                                      category.permission_overrides,
                                      event.target.checked,
                                    );
                                    if (event.target.checked && userId) {
                                      const actorIsAdmin =
                                        isOwner ||
                                        roles.some(
                                          (role) =>
                                            actorRoleIds.includes(role.id) &&
                                            Boolean(
                                              (
                                                role.permissions as Record<
                                                  string,
                                                  unknown
                                                > | null
                                              )?.[PERMISSIONS.ADMINISTRATOR],
                                            ),
                                        );
                                      if (!actorIsAdmin) {
                                        next = setRoleChannelView(
                                          next,
                                          `user:${userId}`,
                                          true,
                                        );
                                      }
                                    }
                                    void saveCategoryOverrides(category, next);
                                  }}
                                  className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
                                />
                                <span>
                                  <span className="block text-sm font-medium text-white">
                                    Private Category
                                  </span>
                                  <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                                    Only the roles you choose can see channels in
                                    this category. Channels can still have their
                                    own access settings.
                                  </span>
                                </span>
                              </label>
                              {privateCategory ? (
                                <div className="space-y-2 border-t border-[#3f4147] pt-3">
                                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                                    Who can access
                                  </p>
                                  {grantableRoles.length === 0 ? (
                                    <p className="text-xs text-[var(--ms-text-muted)]">
                                      Create a role first, then grant access here.
                                    </p>
                                  ) : (
                                    <ul className="space-y-1">
                                      {grantableRoles.map((role) => {
                                        const allowed = roleCanViewChannel(
                                          category.permission_overrides,
                                          role.id,
                                        );
                                        return (
                                          <li key={role.id}>
                                            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/5">
                                              <input
                                                type="checkbox"
                                                checked={allowed}
                                                disabled={saving || writesLocked}
                                                onChange={(event) =>
                                                  void saveCategoryOverrides(
                                                    category,
                                                    setRoleChannelView(
                                                      category.permission_overrides,
                                                      role.id,
                                                      event.target.checked,
                                                    ),
                                                  )
                                                }
                                                className="h-4 w-4 rounded border-[#3f4147] accent-accent"
                                              />
                                              <span
                                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                                style={{
                                                  backgroundColor:
                                                    role.color || "#99aab5",
                                                }}
                                              />
                                              <span className="text-sm text-[var(--ms-text)]">
                                                {role.name}
                                              </span>
                                            </label>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </li>
                      );
                    })
                  )}
                </ul>

                <form
                  onSubmit={createChannel}
                  className="space-y-3 border-t border-black/30 pt-4"
                >
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="space-y-1">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                        New channel
                      </span>
                      <input
                        value={channelName}
                        onChange={(event) => setChannelName(event.target.value)}
                        placeholder="channel-name"
                        maxLength={ROLE_NAME_MAX}
                        className="block w-full max-w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60 sm:w-52"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Type
                      </span>
                      <select
                        value={channelType}
                        onChange={(event) =>
                          setChannelType(event.target.value as "text" | "voice")
                        }
                        className="block rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60"
                      >
                        <option value="text">Text</option>
                        <option value="voice">Voice</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Category
                      </span>
                      <select
                        value={channelCategoryId}
                        onChange={(event) => {
                          channelCategoryPicked.current = true;
                          setChannelCategoryId(event.target.value);
                        }}
                        className="block min-w-[10rem] rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm outline-none focus:border-accent/60"
                      >
                        <option value="">No category</option>
                        {sortedCategories
                          .filter((category) =>
                            canFullyManageCategory(category.id),
                          )
                          .map((category) => (
                          <option key={category.id} value={category.id}>
                            {category.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      disabled={saving || writesLocked || !channelName.trim()}
                      className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                    >
                      Create channel
                    </button>
                  </div>
                  {canManageRoles || isOwner ? (
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--ms-text)]">
                    <input
                      type="checkbox"
                      checked={newChannelPrivate}
                      onChange={(event) =>
                        setNewChannelPrivate(event.target.checked)
                      }
                      className="h-4 w-4 rounded border-[#3f4147] accent-accent"
                    />
                    Private Channel
                  </label>
                  ) : null}
                </form>

                <ul className="space-y-2 border-t border-black/30 pt-4">
                  {sortedChannels.length === 0 && (
                    <li className="text-sm text-muted">No channels yet.</li>
                  )}
                  {sortedChannels.map((channel) => {
                    const channelOverrides = asChannelOverrides(
                      effectiveChannelOverrides(channel, categories),
                    );
                    const privateChannel = isPrivateChannel(channelOverrides);
                    const canEditChannelPerms = canManageChannelPerm(
                      channel,
                      PERMISSIONS.MANAGE_ROLES,
                    );
                    const canEditChannelSettings = canManageChannelPerm(
                      channel,
                      PERMISSIONS.MANAGE_CHANNELS,
                    );
                    const permsOpen =
                      permsChannelId === channel.id &&
                      canEditChannelPerms &&
                      !writesLocked;
                    const grantableRoles = roles
                      .filter((role) => !role.is_default)
                      .sort(compareRolePositionDesc);
                    return (
                      <li
                        key={channel.id}
                        className="rounded-md px-2 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {channel.type === "voice" ? (
                            <Volume2
                              className="h-4 w-4 text-accent"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <Hash
                              className="h-4 w-4 text-[var(--ms-text-muted)]"
                              strokeWidth={2}
                            />
                          )}
                          {privateChannel ? (
                            <Lock
                              className="h-3.5 w-3.5 text-[var(--ms-text-muted)]"
                              strokeWidth={2}
                              aria-label="Private"
                            />
                          ) : null}
                          {editingChannelId === channel.id &&
                          canEditChannelSettings &&
                          !writesLocked ? (
                            <>
                              <input
                                value={editChannelName}
                                onChange={(event) =>
                                  setEditChannelName(event.target.value)
                                }
                                className="min-w-0 flex-1 rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-2 py-1 text-sm outline-none focus:border-accent/60"
                                autoFocus
                              />
                              <DirtySaveButton
                                size="sm"
                                dirty={
                                  editChannelName.trim() !== channel.name &&
                                  editChannelName.trim().length > 0
                                }
                                saving={saving}
                                label="Save"
                                onClick={() => void renameChannel(channel.id)}
                              />
                              <button
                                type="button"
                                onClick={() => setEditingChannelId(null)}
                                className="rounded-md px-2 py-1 text-xs text-muted hover:text-white"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="min-w-0 flex-1 truncate">
                                {channel.name}
                              </span>
                              <span className="truncate text-xs text-muted">
                                {channel.category_id
                                  ? categoryNameMap.get(channel.category_id) ??
                                    "Category"
                                  : "No category"}
                              </span>
                              {canEditChannelPerms && !writesLocked && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPermsChannelId(
                                    permsOpen ? null : channel.id,
                                  );
                                  setConfirmChannelId(null);
                                  setEditingChannelId(null);
                                }}
                                className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
                              >
                                Permissions
                              </button>
                              )}
                              {channel.category_id &&
                              canEditChannelSettings &&
                              canEditChannelPerms ? (
                                <button
                                  type="button"
                                  disabled={saving || writesLocked}
                                  title="Use the same access rules as this channel’s category"
                                  onClick={() =>
                                    void syncChannelToCategory(channel)
                                  }
                                  className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10 disabled:opacity-50"
                                >
                                  {channel.permissions_synced
                                    ? "Reset to category"
                                    : "Match category"}
                                </button>
                              ) : null}
                              {canEditChannelSettings && !writesLocked ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingChannelId(channel.id);
                                  setEditChannelName(channel.name);
                                  setConfirmChannelId(null);
                                  setPermsChannelId(null);
                                }}
                                className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
                              >
                                Rename
                              </button>
                              ) : null}
                              {confirmChannelId === channel.id && !writesLocked ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void deleteChannel(channel.id)}
                                    className="rounded-md bg-accent px-2 py-1 text-xs font-semibold text-white"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmChannelId(null)}
                                    className="rounded-md px-2 py-1 text-xs text-muted hover:text-white"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : canEditChannelSettings && !writesLocked ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmChannelId(channel.id)}
                                  className="rounded-md p-1 text-accent hover:bg-accent-muted"
                                  aria-label={`Delete ${channel.name}`}
                                >
                                  <Trash2
                                    className="h-3.5 w-3.5"
                                    strokeWidth={1.75}
                                  />
                                </button>
                              ) : null}
                            </>
                          )}
                        </div>
                        {permsOpen ? (
                          <div className="mt-3 space-y-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                            <label className="flex cursor-pointer items-start gap-2">
                              <input
                                type="checkbox"
                                checked={privateChannel}
                                disabled={saving || writesLocked}
                                onChange={(event) => {
                                  let next = setChannelPrivate(
                                    channelOverrides,
                                    event.target.checked,
                                  );
                                  if (event.target.checked && userId) {
                                    const actorIsAdmin =
                                      isOwner ||
                                      roles.some(
                                        (r) =>
                                          actorRoleIds.includes(r.id) &&
                                          Boolean(
                                            (r.permissions as Record<string, unknown> | null)?.[
                                              PERMISSIONS.ADMINISTRATOR
                                            ],
                                          ),
                                      );
                                    if (!actorIsAdmin) {
                                      next = setRoleChannelView(next, `user:${userId}`, true);
                                    }
                                  }
                                  void saveChannelOverrides(channel, next);
                                }}
                                className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
                              />
                              <span>
                                <span className="block text-sm font-medium text-white">
                                  Private Channel
                                </span>
                                <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                                  Only people you choose can see this channel.
                                </span>
                              </span>
                            </label>
                            {privateChannel ? (
                              <div className="space-y-2 border-t border-[#3f4147] pt-3">
                                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                                  Who can access
                                </p>
                                {grantableRoles.length === 0 ? (
                                  <p className="text-xs text-[var(--ms-text-muted)]">
                                    Create a role first, then grant it access here.
                                  </p>
                                ) : (
                                  <ul className="space-y-1">
                                    {grantableRoles.map((role) => {
                                      const allowed = roleCanViewChannel(
                                        channelOverrides,
                                        role.id,
                                      );
                                      return (
                                        <li key={role.id}>
                                          <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/5">
                                            <input
                                              type="checkbox"
                                              checked={allowed}
                                              disabled={saving || writesLocked}
                                              onChange={(event) =>
                                                void saveChannelOverrides(
                                                  channel,
                                                  setRoleChannelView(
                                                    channelOverrides,
                                                    role.id,
                                                    event.target.checked,
                                                  ),
                                                )
                                              }
                                              className="h-4 w-4 rounded border-[#3f4147] accent-accent"
                                            />
                                            <span
                                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                                              style={{
                                                backgroundColor:
                                                  role.color || "#99aab5",
                                              }}
                                            />
                                            <span className="text-sm text-[var(--ms-text)]">
                                              {role.name}
                                            </span>
                                          </label>
                                        </li>
                                      );
                                    })}
                                  </ul>
                                )}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {tab === "emojis" && (canManageEmojis || isOwner) && (
              <div className="space-y-5">
                <p className="text-sm text-[#b5bac1]">
                  Upload custom emojis. Members type{" "}
                  <span className="font-mono text-[var(--ms-text)]">:name:</span>{" "}
                  in chat to use them.
                </p>
                {canManageEmojis || isOwner ? (
                  <form
                    onSubmit={(event) => void uploadServerEmoji(event)}
                    className="space-y-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="min-w-[10rem] flex-1 space-y-1 text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                        Name
                        <input
                          value={emojiName}
                          onChange={(event) =>
                            setEmojiName(sanitizeEmojiName(event.target.value))
                          }
                          placeholder="wave_hello"
                          maxLength={32}
                          className="mt-1 w-full rounded-md border border-[#3f4147] bg-[#111214] px-3 py-2 text-sm font-normal normal-case tracking-normal text-[var(--ms-text)] outline-none focus:border-accent/60"
                        />
                      </label>
                      <div className="space-y-1">
                        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                          Image
                        </p>
                        <input
                          ref={emojiFileRef}
                          type="file"
                          accept={EMOJI_IMAGE_ACCEPT}
                          className="hidden"
                          onChange={(event) => {
                            const file = event.target.files?.[0] ?? null;
                            setEmojiFile(file);
                            if (file && !emojiName) {
                              setEmojiName(
                                sanitizeEmojiName(
                                  file.name.replace(/\.[^.]+$/, ""),
                                ),
                              );
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => emojiFileRef.current?.click()}
                          className="inline-flex items-center gap-2 rounded-md bg-[#3f4147] px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-[#4e5058]"
                        >
                          <Upload className="h-4 w-4" strokeWidth={1.75} />
                          {emojiFile ? emojiFile.name : "Choose file"}
                        </button>
                      </div>
                        <button
                          type="submit"
                          disabled={emojiBusy || writesLocked || !emojiFile}
                        className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                      >
                        {emojiBusy ? "Uploading…" : "Upload"}
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--ms-text-muted)]">
                      PNG, JPG, GIF, or WebP · max {SERVER_EMOJI_MAX_LABEL} ·
                      names use letters, numbers, and underscores
                    </p>
                  </form>
                ) : (
                  <p className="rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2 text-sm text-[var(--ms-text-muted)]">
                    You need Manage Expressions to upload or delete
                    emojis.
                  </p>
                )}
                <ul className="space-y-1">
                  {serverEmojis.length === 0 && (
                    <li className="text-sm text-muted">No custom emojis yet.</li>
                  )}
                  {serverEmojis.map((emoji) => (
                    <li
                      key={emoji.id}
                      className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-white/5"
                    >
                      <CustomEmoji emoji={emoji} size={28} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--ms-text)]">
                          :{emoji.name}:
                        </p>
                        <p className="text-[11px] text-[var(--ms-text-muted)]">
                          {emoji.animated ? "Animated" : "Static"}
                        </p>
                      </div>
                      {canManageEmojis && !writesLocked && (
                        <button
                          type="button"
                          disabled={emojiBusy}
                          onClick={() => void deleteServerEmoji(emoji)}
                          className="rounded-md p-1.5 text-accent hover:bg-accent-muted disabled:opacity-50"
                          aria-label={`Delete :${emoji.name}:`}
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tab === "stickers" && (canManageEmojis || isOwner) && (
              <div className="space-y-5">
                <p className="text-sm text-[#b5bac1]">
                  Upload custom stickers for this server. Images appear in the
                  sticker picker when members send messages.
                </p>
                <form
                  onSubmit={(event) => void uploadServerSticker(event)}
                  className="space-y-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3"
                >
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-[10rem] flex-1 space-y-1 text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Name
                      <input
                        value={stickerName}
                        onChange={(event) =>
                          setStickerName(
                            sanitizeEmojiName(event.target.value),
                          )
                        }
                        placeholder="celebrate"
                        maxLength={32}
                        className="mt-1 w-full rounded-md border border-[#3f4147] bg-[#111214] px-3 py-2 text-sm font-normal normal-case tracking-normal text-[var(--ms-text)] outline-none focus:border-accent/60"
                      />
                    </label>
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                        Image
                      </p>
                      <input
                        ref={stickerFileRef}
                        type="file"
                        accept={STICKER_IMAGE_ACCEPT}
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0] ?? null;
                          setStickerFile(file);
                          if (file && !stickerName) {
                            setStickerName(
                              sanitizeEmojiName(
                                file.name.replace(/\.[^.]+$/, ""),
                              ),
                            );
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => stickerFileRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-md bg-[#3f4147] px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-[#4e5058]"
                      >
                        <Upload className="h-4 w-4" strokeWidth={1.75} />
                        {stickerFile ? stickerFile.name : "Choose file"}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={stickerBusy || writesLocked || !stickerFile}
                      className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                    >
                      {stickerBusy ? "Uploading…" : "Upload"}
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--ms-text-muted)]">
                    {STICKER_IMAGE_HINT} · max 512 KB
                  </p>
                </form>
                <ul className="space-y-1">
                  {serverStickers.length === 0 && (
                    <li className="text-sm text-muted">No stickers yet.</li>
                  )}
                  {serverStickers.map((sticker) => (
                    <li
                      key={sticker.id}
                      className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-white/5"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={serverAssetSrc(sticker.url)}
                        alt=""
                        className="h-14 w-14 rounded-md object-contain"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--ms-text)]">
                          {sticker.name}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={stickerBusy || writesLocked}
                        onClick={() => void deleteServerSticker(sticker)}
                        className="rounded-md p-1.5 text-accent hover:bg-accent-muted disabled:opacity-50"
                        aria-label={`Delete ${sticker.name}`}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tab === "automod" && (canManageServer || isOwner) && (
              <div className="space-y-5">
                <p className="text-sm text-[#b5bac1]">
                  Automatically block messages that include words you choose.
                </p>
                <form
                  onSubmit={(event) => void createAutomodRule(event)}
                  className="space-y-3 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3"
                >
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="min-w-[8rem] flex-1 space-y-1 text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Rule name
                      <input
                        value={automodRuleName}
                        onChange={(event) =>
                          setAutomodRuleName(event.target.value)
                        }
                        placeholder="No spam links"
                        maxLength={64}
                        className="mt-1 w-full rounded-md border border-[#3f4147] bg-[#111214] px-3 py-2 text-sm font-normal normal-case tracking-normal text-[var(--ms-text)] outline-none focus:border-accent/60"
                      />
                    </label>
                    <label className="min-w-[12rem] flex-[2] space-y-1 text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                      Blocked words
                      <input
                        value={automodKeywords}
                        onChange={(event) =>
                          setAutomodKeywords(event.target.value)
                        }
                        placeholder="spam-link.example, click here"
                        className="mt-1 w-full rounded-md border border-[#3f4147] bg-[#111214] px-3 py-2 text-sm font-normal normal-case tracking-normal text-[var(--ms-text)] outline-none focus:border-accent/60"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={automodBusy || writesLocked || !automodRuleName.trim()}
                      className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                    >
                      Add rule
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--ms-text-muted)]">
                    Matching messages are blocked. New rules turn on right away.
                  </p>
                </form>
                <ul className="space-y-2">
                  {automodRules.length === 0 && (
                    <li className="text-sm text-[var(--ms-text-muted)]">No AutoMod rules yet.</li>
                  )}
                  {automodRules.map((rule) => (
                    <li
                      key={rule.id}
                      className="rounded-md bg-[var(--ms-sidebar)] px-3 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ms-text)]">
                          {rule.name}
                        </span>
                        <label className="flex items-center gap-2 text-xs text-[var(--ms-text-muted)]">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            disabled={automodBusy || writesLocked}
                            onChange={(event) =>
                              void setAutomodRuleEnabled(
                                rule.id,
                                event.target.checked,
                              )
                            }
                            className="h-4 w-4 accent-accent"
                          />
                          Enabled
                        </label>
                        <button
                          type="button"
                          disabled={automodBusy || writesLocked}
                          onClick={() => void deleteAutomodRule(rule.id)}
                          className="rounded-md p-1 text-accent hover:bg-accent-muted disabled:opacity-50"
                          aria-label={`Delete ${rule.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                      <p className="mt-2 text-xs text-[var(--ms-text-muted)]">
                        {rule.keywords.join(", ") || "No keywords"}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tab === "safety" && (canManageServer || isOwner) && (
              <div className="space-y-5">
                <p className="text-sm text-[#b5bac1]">
                  Control invites for this server. Keyword blocking is configured
                  in the{" "}
                  <button
                    type="button"
                    onClick={() => setTab("automod")}
                    className="text-accent hover:underline"
                  >
                    AutoMod
                  </button>{" "}
                  tab.
                </p>
                <div className="space-y-4 rounded-md border border-[#3f4147] bg-[var(--ms-border)] p-3">
                  {isOwner ? (
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(server.invites_paused)}
                      onChange={() => void toggleInvitesPaused()}
                      className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
                    />
                    <span>
                      <span className="block text-sm font-medium text-white">
                        Pause invites
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                        Temporarily stop new members from joining with invite
                        links.
                      </span>
                    </span>
                  </label>
                  ) : (
                    <p className="text-xs text-[var(--ms-text-muted)]">
                      Only the server owner can pause invites.
                      {server.invites_paused ? " Invites are currently paused." : ""}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RoleRow({
  role,
  confirm,
  canEdit = true,
  canDelete = true,
  canMoveUp = false,
  canMoveDown = false,
  actorPerms,
  actorIsAdmin = false,
  onMoveUp,
  onMoveDown,
  onSave,
  saving = false,
  onAskDelete,
  onCancelDelete,
  onDelete,
  resetKey = 0,
}: {
  role: Role;
  confirm: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  actorPerms?: PermissionMap;
  actorIsAdmin?: boolean;
  saving?: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSave: (
    role: Role,
    name: string,
    color: string,
    permissions: Record<string, boolean>,
    hoist: boolean,
  ) => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  resetKey?: number;
}) {
  const roleLabel = role.is_default ? "@everyone" : role.name;
  const [name, setName] = useState(roleLabel);
  const [color, setColor] = useState(role.color || "#dc2626");
  const [hoist, setHoist] = useState(Boolean(role.hoist));
  const [perms, setPerms] = useState<Record<string, boolean>>(() => {
    const raw = role.permissions;
    return raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, boolean>)
      : {};
  });
  const baselineRef = useRef(role);
  const resetKeyRef = useRef(resetKey);
  const baselinePerms =
    baselineRef.current.permissions &&
    typeof baselineRef.current.permissions === "object" &&
    !Array.isArray(baselineRef.current.permissions)
      ? (baselineRef.current.permissions as Record<string, boolean>)
      : {};
  const livePerms =
    role.permissions &&
    typeof role.permissions === "object" &&
    !Array.isArray(role.permissions)
      ? (role.permissions as Record<string, boolean>)
      : {};
  const permissionsKey = JSON.stringify(livePerms);
  const dirty =
    (!role.is_default && name.trim() !== baselineRef.current.name) ||
    (!role.is_default &&
      (color || "#dc2626").toLowerCase() !==
        (baselineRef.current.color || "#dc2626").toLowerCase()) ||
    (!role.is_default && hoist !== Boolean(baselineRef.current.hoist)) ||
    ROLE_PERMISSION_OPTIONS.some(
      (option) =>
        Boolean(perms[option.key]) !== Boolean(baselinePerms[option.key]),
    );
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const resetChanged = resetKeyRef.current !== resetKey;
    resetKeyRef.current = resetKey;
    if (dirtyRef.current && !resetChanged) return;
    baselineRef.current = role;
    setName(role.is_default ? "@everyone" : role.name);
    setColor(role.color || "#dc2626");
    setHoist(Boolean(role.hoist));
    const raw = role.permissions;
    setPerms(
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, boolean>)
        : {},
    );
  }, [
    role,
    role.name,
    role.color,
    role.hoist,
    permissionsKey,
    role.is_default,
    resetKey,
  ]);

  return (
    <div className="space-y-3 rounded-md bg-[var(--ms-sidebar)] px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={onMoveUp}
            disabled={!canMoveUp}
            className="rounded p-0.5 text-[#b5bac1] hover:bg-white/10 hover:text-white disabled:opacity-30"
            aria-label={`Move ${role.name} up`}
            title="Move role up"
          >
            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
          <button
            type="button"
            onClick={onMoveDown}
            disabled={!canMoveDown}
            className="rounded p-0.5 text-[#b5bac1] hover:bg-white/10 hover:text-white disabled:opacity-30"
            aria-label={`Move ${role.name} down`}
            title="Move role down"
          >
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
        </div>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={!canEdit || role.is_default}
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-white outline-none focus:border-accent/60 disabled:opacity-50"
        />
        {role.is_default ? (
          <span className="rounded-md px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
            Default
          </span>
        ) : null}
        {!canEdit ? (
          <span className="rounded-md px-2 py-1 text-[10px] font-medium text-[var(--ms-text-muted)]">
            Higher than your role
          </span>
        ) : role.is_default ? null : confirm ? (
          <>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-white"
            >
              Cancel
            </button>
          </>
        ) : canDelete ? (
          <button
            type="button"
            onClick={onAskDelete}
            className="rounded-md px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-accent-muted"
          >
            Delete
          </button>
        ) : null}
        {canEdit && (
          <DirtySaveButton
            size="sm"
            dirty={dirty}
            saving={saving}
            disabled={!name.trim() || saving}
            label="Save Changes"
            onClick={() => onSave(baselineRef.current, name, color, perms, hoist)}
          />
        )}
      </div>

      {!role.is_default ? (
        <div className="space-y-2 border-t border-black/25 pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
            Display
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-[var(--ms-text)]">
              <span className="text-[var(--ms-text-muted)]">Role color</span>
              <input
                type="color"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                aria-label={`${role.name} color`}
                disabled={!canEdit}
                className="h-8 w-10 cursor-pointer rounded-md border border-[#3f4147] bg-transparent disabled:opacity-50"
              />
            </label>
          </div>
          <label
            className={`flex items-start gap-2 text-xs text-[var(--ms-text)] ${
              canEdit ? "" : "opacity-50"
            }`}
          >
            <input
              type="checkbox"
              checked={hoist}
              disabled={!canEdit}
              onChange={(event) => setHoist(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span className="font-medium">
              Display role members separately from online members
            </span>
          </label>
        </div>
      ) : null}

      <div className="space-y-3 border-t border-black/25 pt-3">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
          Permissions
        </p>
        {Array.from(
          ROLE_PERMISSION_OPTIONS.reduce((map, option) => {
            const list = map.get(option.group) ?? [];
            list.push(option);
            map.set(option.group, list);
            return map;
          }, new Map<string, typeof ROLE_PERMISSION_OPTIONS>()),
        ).map(([group, options]) => (
          <div key={group} className="space-y-1">
            <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#b5bac1]">
              {group}
            </p>
            <ul className="overflow-hidden rounded-md border border-[#3f4147] bg-[var(--ms-border)]">
              {options.map((option, index) => (
                <li
                  key={option.key}
                  className={`flex items-start gap-3 px-3 py-2.5 ${
                    index > 0 ? "border-t border-[#3f4147]" : ""
                  } ${canEdit ? "" : "opacity-50"}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white">
                      {option.label}
                    </p>
                    <p className="mt-0.5 text-xs leading-snug text-[var(--ms-text-muted)]">
                      {option.description}
                    </p>
                  </div>
                  <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer items-center">
                    <input
                      type="checkbox"
                      checked={Boolean(perms[option.key])}
                      disabled={
                        !canEdit ||
                        (!actorIsAdmin &&
                          Boolean(actorPerms) &&
                          !actorPerms?.[option.key])
                      }
                      onChange={(event) =>
                        setPerms((current) => ({
                          ...current,
                          [option.key]: event.target.checked,
                        }))
                      }
                      className="peer sr-only"
                    />
                    <span
                      className={`h-5 w-9 rounded-full transition-colors ${
                        perms[option.key]
                          ? "bg-accent"
                          : "bg-[#4e5058]"
                      } peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 peer-disabled:opacity-50`}
                    />
                    <span
                      className={`pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                        perms[option.key] ? "translate-x-4" : ""
                      }`}
                    />
                    <span className="sr-only">{option.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function CategoryRow({
  category,
  privateCategory,
  canManage = true,
  onSave,
  onDelete,
  onTogglePerms,
}: {
  category: Category;
  privateCategory?: boolean;
  canManage?: boolean;
  onSave: (name: string) => void;
  onDelete: () => void;
  onTogglePerms?: () => void;
}) {
  const [name, setName] = useState(category.name);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    setName(category.name);
  }, [category.name]);

  const dirty = name.trim() !== category.name && name.trim().length > 0;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-[var(--ms-sidebar)] px-2 py-2">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">
        Category
      </span>
      {privateCategory ? (
        <Lock
          className="h-3.5 w-3.5 text-[var(--ms-text-muted)]"
          strokeWidth={2}
          aria-label="Private"
        />
      ) : null}
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={ROLE_NAME_MAX}
        disabled={!canManage}
        className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm uppercase tracking-wide text-white outline-none focus:border-accent/60 disabled:opacity-70"
      />
      {canManage ? (
        <DirtySaveButton
          size="sm"
          dirty={dirty}
          label="Save"
          onClick={() => onSave(name)}
        />
      ) : null}
      {onTogglePerms ? (
        <button
          type="button"
          onClick={onTogglePerms}
          className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
        >
          Permissions
        </button>
      ) : null}
      {canManage && confirm ? (
        <>
          <button
            type="button"
            onClick={onDelete}
            className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-white"
          >
            Confirm
          </button>
          <button
            type="button"
            onClick={() => setConfirm(false)}
            className="rounded-md px-2 py-1.5 text-xs text-muted hover:text-white"
          >
            Cancel
          </button>
        </>
      ) : canManage ? (
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="rounded-md px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-accent-muted"
        >
          Delete
        </button>
      ) : null}
    </div>
  );
}
