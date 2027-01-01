"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  containFixedStyle,
  messengerPortalRoot,
} from "@/lib/messenger-portal";
import { Hash, MessagesSquare, Volume2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useInboundBlockedUsers } from "@/hooks/useInboundBlockedUsers";
import { useInboundIgnoredUsers } from "@/hooks/useInboundIgnoredUsers";
import { loginPath } from "@/lib/login-url";
import { markMessengerShellMounted } from "@/lib/messenger-shell-mounted";
import {
  releaseAndClearAccountSession,
} from "@/lib/account-session";
import {
  isMessengerHomeId,
  messengerChannelPath,
  messengerDiscoverPath,
  messengerDmPath,
  messengerHomePath,
  messengerServerPath,
  messengerServerPreviewPath,
  recallServerChannel,
  rememberMessengerPath,
  rememberServerChannel,
  withPreviewQuery,
} from "@/lib/messenger-routes";
import dynamic from "next/dynamic";
import { expandSlashCommand } from "@/lib/slash-commands";
import {
  checkServerAutomod,
  findAutomodHit,
  normalizeAutomodText,
  type AutomodRule,
} from "@/lib/automod";
import { ServerRail } from "@/components/messenger/ServerRail";
import { ChannelSidebar } from "@/components/messenger/ChannelSidebar";
import { HomeSidebar } from "@/components/messenger/HomeSidebar";
import { ChannelHeader } from "@/components/messenger/ChannelHeader";
import { ChatTimeline } from "@/components/messenger/ChatTimeline";
import {
  MessageComposer,
  type MentionSuggestion,
  type PendingAttachment,
} from "@/components/messenger/MessageComposer";
import type { GifResult } from "@/components/messenger/GifPicker";
import type { TypingPerson } from "@/components/messenger/TypingIndicator";
import { MemberList } from "@/components/messenger/MemberList";
import { VoiceConnectionBar } from "@/components/messenger/VoiceConnectionBar";
import { ResizableSidebar } from "@/components/messenger/ResizableSidebar";
import { ServerHeaderMenu } from "@/components/messenger/ServerHeaderMenu";
import { useVoiceSession } from "@/components/messenger/voice/voiceSessionContext";
import { VOICE_STALE_AFTER_MS } from "@/components/messenger/voice/voiceConstants";
import { useCallSession } from "@/components/messenger/voice/callSessionContext";

const CreateServerModal = dynamic(
  () =>
    import("@/components/messenger/CreateServerModal").then((m) => ({
      default: m.CreateServerModal,
    })),
  { ssr: false },
);
const CreateChannelModal = dynamic(
  () =>
    import("@/components/messenger/CreateChannelModal").then((m) => ({
      default: m.CreateChannelModal,
    })),
  { ssr: false },
);
const EditChannelModal = dynamic(
  () =>
    import("@/components/messenger/EditChannelModal").then((m) => ({
      default: m.EditChannelModal,
    })),
  { ssr: false },
);
const ForwardMessageModal = dynamic(
  () =>
    import("@/components/messenger/ForwardMessageModal").then((m) => ({
      default: m.ForwardMessageModal,
    })),
  { ssr: false },
);
const CreateGroupDmModal = dynamic(
  () =>
    import("@/components/messenger/CreateGroupDmModal").then((m) => ({
      default: m.CreateGroupDmModal,
    })),
  { ssr: false },
);
const CreatePollModal = dynamic(
  () =>
    import("@/components/messenger/CreatePollModal").then((m) => ({
      default: m.CreatePollModal,
    })),
  { ssr: false },
);
const CreateCategoryModal = dynamic(
  () =>
    import("@/components/messenger/CreateCategoryModal").then((m) => ({
      default: m.CreateCategoryModal,
    })),
  { ssr: false },
);
const InvitePeopleModal = dynamic(
  () =>
    import("@/components/messenger/InvitePeopleModal").then((m) => ({
      default: m.InvitePeopleModal,
    })),
  { ssr: false },
);
const DiscoverPane = dynamic(
  () =>
    import("@/components/messenger/DiscoverPane").then((m) => ({
      default: m.DiscoverPane,
    })),
  { ssr: false },
);
const VoicePane = dynamic(
  () =>
    import("@/components/messenger/VoicePane").then((m) => ({
      default: m.VoicePane,
    })),
  { ssr: false },
);
const CallOverlay = dynamic(
  () =>
    import("@/components/messenger/CallOverlay").then((m) => ({
      default: m.CallOverlay,
    })),
  { ssr: false },
);
const ServerSettingsModal = dynamic(
  () =>
    import("@/components/messenger/ServerSettingsModal").then((m) => ({
      default: m.ServerSettingsModal,
    })),
  { ssr: false },
);
import { useMessengerSidebarWidth } from "@/hooks/useMessengerSidebarWidth";
import {
  useVoiceChatSidebarWidth,
  VOICE_CHAT_MAX,
  VOICE_CHAT_MIN,
} from "@/hooks/useVoiceChatSidebarWidth";
import { useOptionalProfileUi } from "@/components/profile/ProfileProvider";
import { useOptionalMiniMessenger } from "@/components/messenger/mini/MiniMessengerContext";
import { ActivityTracker } from "@/components/messenger/ActivityTracker";
import {
  CHANNEL_MESSAGE_PAGE_SIZE,
  dmRowsToMessages,
  fetchLastMessageMap,
  groupReactions,
  hydrateDmMessageRows,
  fillHiddenReplyAuthors,
  hydrateMessageRows,
  hydrateMessages,
  loadChannelMessages,
  loadThreadMessages,
  loadOlderChannelMessages,
  loadOlderDmMessages,
  loadReactionsByMessageIds,
  loadPollVotesByMessageIds,
  loadProfiles,
  loadPublicChannelMessages,
  loadPublicMessageReactions,
  loadPublicPollVotes,
  loadPublicServerPreview,
  CHANNEL_CATEGORY_PUBLIC_SELECT,
  fetchServerCategoriesWithOverrides,
  fetchServerChannelsWithOverrides,
  loadChannelViewerIds,
  withCategoryOverrides,
  loadSingleMessage,
  loadSingleDmMessage,
  enqueueChannelReadWrite,
  saveChannelRead,
  removeUploadedAttachments,
  uploadAttachment,
  upsertReaction,
} from "@/components/messenger/data";
import {
  fitImageToMaxBytes,
  MESSAGE_ATTACHMENT_MAX_BYTES,
} from "@/lib/compress-image";
import {
  attachmentsFromMessage,
  isImageMime,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  type MessageAttachment,
} from "@/lib/message-media";
import {
  collectCustomEmojiIds,
  composerDraftHasContent,
  resolveEmojiShortcodes,
  type ServerEmoji,
} from "@/lib/emoji";
import {
  invalidateEmojiCache,
  resolveServerEmojisByIds,
  seedEmojiCache,
} from "@/lib/emoji-resolve";
import {
  CLOSE_PHONE_SHEET_EVENT,
  CLOSE_SITE_NAV_EVENT,
  pushOverlayEscape,
} from "@/lib/overlay-escape";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  CATEGORY_NAME_MAX,
  CATEGORY_NAME_MIN,
  MESSAGE_MAX,
  MESSAGE_MAX_REACHED,
} from "@/lib/field-limits";
import {
  publishReadSync,
  READ_SYNC_CHANNEL,
  READ_SYNC_EVENT,
  type ReadSyncPayload,
} from "@/lib/read-sync";
import {
  can,
  canAccessServerSettings,
  effectiveChannelOverrides,
  filterViewableChannels,
  mergeRolePermissions,
  PERMISSIONS,
} from "@/lib/permissions";
import { loadFullyManageableCategoryIds } from "@/lib/category-access";
import {
  SESSION_EXPIRED_MESSAGE,
  userFacingActionError,
} from "@/lib/auth-errors";
import { roleColorForMember } from "@/lib/roles";
import {
  contentHasMentionSignal,
  displayUserFacingText,
  redactSpoilers,
  encodeMentions,
  mentionUsersForEncode,
  uniqueMentionPickerLabel,
  uniqueRolePickerLabel,
  stripUnauthorizedEveryoneMentions,
  type MentionMaps,
} from "@/lib/mentions";
import {
  friendlyBlockDmMessage,
  loadIsBlockedBy,
} from "@/lib/blocking";
import { previewMissedCallContent } from "@/lib/missed-call";
import { playSound } from "@/lib/ui-sounds";
import { serverAssetSrc } from "@/lib/server-asset";
import {
  VOICE_ROSTER_EVENT,
  voiceRosterTopic,
  type VoiceRosterPayload,
} from "@/lib/voice-roster";
import { useOptionalUnread } from "@/components/notifications/UnreadProvider";
import {
  loadFriendEdges,
  splitFriendEdges,
  subscribeDmInboxChanged,
} from "@/lib/friends";
import { normalizeProfileTags } from "@/lib/profile-tags";
import type { Tables } from "@/lib/supabase/database.types";
import type {
  Category,
  Channel,
  ChatMessage,
  DmThread,
  MemberView,
  Reaction,
  Role,
  Server,
  SettingsTab,
  VoiceState,
} from "@/components/messenger/types";

const EMPTY_BLOCKED_IDS: string[] = [];
type MiniComposerReply = {
  replyTo: ChatMessage | null;
  replyPing: boolean;
};
type MiniComposerSnapshot = {
  drafts: Map<string, string>;
  files: Map<string, PendingAttachment[]>;
  replies: Map<string, MiniComposerReply>;
};
const miniComposerCache = new Map<string, MiniComposerSnapshot>();
const miniInflightSends = new Map<
  string,
  {
    scope: string;
    draft: string;
    files: PendingAttachment[];
    replyTo: ChatMessage | null;
    replyPing: boolean;
  }
>();
const miniComposerListeners = new Set<() => void>();

function notifyMiniComposerCache() {
  for (const listener of miniComposerListeners) listener();
}

function writeMiniComposerCache(userId: string, snapshot: MiniComposerSnapshot) {
  miniComposerCache.set(userId, snapshot);
  notifyMiniComposerCache();
}

async function readIgnoredEither(userId: string, otherId: string) {
  const supabase = createClient();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await supabase.rpc("are_users_ignored", {
      a: userId,
      b: otherId,
    });
    if (!error) {
      return { ignored: Boolean(data), error: null as string | null };
    }
  }
  return {
    ignored: false,
    error: "Could not check this conversation.",
  };
}

async function readBlockedBy(otherId: string) {
  let result = await loadIsBlockedBy(otherId);
  if (result.error) result = await loadIsBlockedBy(otherId);
  return result;
}

function finishSuccessfulMiniSend(
  userId: string | null,
  sendScope: string,
  sentFiles: PendingAttachment[],
  drafts: Map<string, string>,
  files: Map<string, PendingAttachment[]>,
  replies: Map<string, MiniComposerReply>,
) {
  const leftover = (files.get(sendScope) ?? []).filter(
    (item) => !sentFiles.some((sent) => sent.id === item.id),
  );
  drafts.set(sendScope, "");
  files.set(sendScope, leftover);
  if (leftover.length === 0) replies.delete(sendScope);
  if (!userId) return;
  // Notify after the in-flight entry is gone so a remounted shell can unlock.
  miniInflightSends.delete(userId);
  writeMiniComposerCache(userId, {
    drafts: new Map(drafts),
    files: new Map(files),
    replies: new Map(replies),
  });
}

function mergePendingAttachments(
  ...lists: Array<PendingAttachment[] | undefined>
) {
  const seen = new Set<string>();
  const out: PendingAttachment[] = [];
  for (const list of lists) {
    for (const item of list ?? []) {
      if (seen.has(item.id)) continue;
      if (out.length >= MAX_ATTACHMENTS_PER_MESSAGE) return out;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function mergeMiniCacheIntoScopeMaps(
  userId: string,
  drafts: Map<string, string>,
  files: Map<string, PendingAttachment[]>,
  replies: Map<string, MiniComposerReply>,
) {
  const cached = miniComposerCache.get(userId);
  if (!cached) return;
  for (const [key, value] of cached.drafts) {
    if (!(drafts.get(key) ?? "") && value) drafts.set(key, value);
  }
  for (const [key, value] of cached.files) {
    const local = files.get(key) ?? [];
    if (value.length > local.length) files.set(key, value);
  }
  for (const [key, value] of cached.replies ?? []) {
    if (!replies.get(key)?.replyTo && value.replyTo) replies.set(key, value);
  }
}

function mergeLateMiniPickIntoCache(
  userId: string,
  startScope: string,
  picked: PendingAttachment[],
  fallbackDrafts: Map<string, string>,
  fallbackFiles: Map<string, PendingAttachment[]>,
  fallbackReplies: Map<string, MiniComposerReply>,
) {
  const cached = miniComposerCache.get(userId);
  const drafts = new Map(cached?.drafts ?? fallbackDrafts);
  const files = new Map(cached?.files ?? fallbackFiles);
  const replies = new Map(cached?.replies ?? fallbackReplies);
  const stored = files.get(startScope) ?? [];
  const seen = new Set(stored.map((item) => item.id));
  const room = MAX_ATTACHMENTS_PER_MESSAGE - stored.length;
  const keep: PendingAttachment[] = [];
  for (const item of picked) {
    if (seen.has(item.id)) continue;
    if (keep.length >= Math.max(0, room)) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      continue;
    }
    keep.push(item);
    seen.add(item.id);
  }
  if (keep.length > 0) files.set(startScope, [...stored, ...keep]);
  writeMiniComposerCache(userId, { drafts, files, replies });
}

function optimisticAttachmentsFromPending(files: PendingAttachment[]): {
  attachments: MessageAttachment[];
  extraUrls: string[];
} {
  const extraUrls: string[] = [];
  const attachments = files.map((item) => {
    let url = item.previewUrl;
    if (!url) {
      url = URL.createObjectURL(item.file);
      extraUrls.push(url);
    }
    return {
      url,
      type: item.file.type || "application/octet-stream",
      name: item.file.name,
      size: item.file.size,
      spoiler: Boolean(item.spoiler),
    };
  });
  return { attachments, extraUrls };
}

function revokeObjectUrls(urls: string[]) {
  for (const url of urls) URL.revokeObjectURL(url);
}

function optimisticAttachmentKey(message: ChatMessage) {
  return attachmentsFromMessage(message)
    .map((item) => `${item.name}|${item.size}|${item.type}`)
    .join(";");
}

function sameOptimisticSend(temp: ChatMessage, saved: ChatMessage) {
  if (!temp.id.startsWith("temp-") || saved.id.startsWith("temp-")) return false;
  if (temp.user_id !== saved.user_id) return false;
  if ((temp.content ?? "") !== (saved.content ?? "")) return false;
  if ((temp.thread_id ?? null) !== (saved.thread_id ?? null)) return false;
  const tempReply = temp.reply_to_id ?? temp.reply_to?.id ?? null;
  const savedReply = saved.reply_to_id ?? saved.reply_to?.id ?? null;
  if (tempReply !== savedReply) return false;
  if (optimisticAttachmentKey(temp) !== optimisticAttachmentKey(saved)) return false;
  const tempTs = Date.parse(temp.created_at);
  const savedTs = Date.parse(saved.created_at);
  if (Number.isNaN(tempTs) || Number.isNaN(savedTs)) return true;
  return savedTs >= tempTs - 15_000;
}

function dropReplacedOptimisticTemps(
  rows: ChatMessage[],
  priorRows: ChatMessage[] = [],
) {
  const saved = rows.filter((row) => !row.id.startsWith("temp-"));
  const used = new Set<string>();
  const priorSaved = priorRows.filter((row) => !row.id.startsWith("temp-"));
  return rows.filter((row) => {
    if (!row.id.startsWith("temp-")) return true;
    const tempTs = Date.parse(row.created_at);
    const priorBeforeTemp = new Set(
      priorSaved
        .filter((item) => {
          const savedTs = Date.parse(item.created_at);
          return (
            !Number.isNaN(tempTs) &&
            !Number.isNaN(savedTs) &&
            savedTs < tempTs - 1000
          );
        })
        .map((item) => item.id),
    );
    const candidates = saved.filter(
      (item) =>
        !used.has(item.id) &&
        !priorBeforeTemp.has(item.id) &&
        sameOptimisticSend(row, item),
    );
    if (candidates.length === 0) return true;
    candidates.sort((a, b) => {
      const aDelta = Math.abs(Date.parse(a.created_at) - tempTs);
      const bDelta = Math.abs(Date.parse(b.created_at) - tempTs);
      return aDelta - bDelta;
    });
    used.add(candidates[0].id);
    return false;
  });
}

function mergeLiveTimelineRows(
  stubbed: ChatMessage[],
  latest: ChatMessage[],
  fetchStartedAt: number,
  keepThreadReplies: boolean,
  deletedAt?: Map<string, number>,
  pinMutatedAt?: Map<string, number>,
) {
  const tombstoned = (id: string) =>
    (deletedAt?.get(id) ?? 0) >= fetchStartedAt;
  const map = new Map(
    stubbed.filter((row) => !tombstoned(row.id)).map((row) => [row.id, row]),
  );
  const oldestStubbed = stubbed.reduce((min, row) => {
    const ts = Date.parse(row.created_at);
    return Number.isNaN(ts) ? min : Math.min(min, ts);
  }, Infinity);
  for (const row of latest) {
    if (tombstoned(row.id)) {
      map.delete(row.id);
      continue;
    }
    const existing = map.get(row.id);
    const rowTs = Date.parse(row.created_at);
    const arrivedDuringFetch =
      !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
    if (existing) {
      const liveEdit = row.edited_at ? Date.parse(row.edited_at) : 0;
      const recoveredEdit = existing.edited_at
        ? Date.parse(existing.edited_at)
        : 0;
      const pinLocal = (pinMutatedAt?.get(row.id) ?? 0) >= fetchStartedAt;
      if (liveEdit > recoveredEdit || pinLocal || arrivedDuringFetch) {
        const next = keepNewerEdit(existing, row);
        map.set(row.id, {
          ...next,
          pinned: pinLocal ? row.pinned : existing.pinned,
          reply_to:
            existing.reply_to?.content === "Original message was deleted."
              ? existing.reply_to
              : next.reply_to,
        });
      } else {
        map.set(row.id, existing);
      }
      continue;
    }
    const isTemp = row.id.startsWith("temp-");
    const isThreadReply = keepThreadReplies && Boolean(row.thread_id);
    const olderThanWindow =
      Number.isFinite(oldestStubbed) &&
      !Number.isNaN(rowTs) &&
      rowTs < oldestStubbed;
    if (!isTemp && !isThreadReply && !arrivedDuringFetch && !olderThanWindow) {
      continue;
    }
    map.set(row.id, row);
  }
  return dropReplacedOptimisticTemps(
    [...map.values()].sort(
      (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    ),
    latest,
  );
}

function mergePinnedReload(
  fetched: ChatMessage[],
  prev: ChatMessage[],
  fetchStartedAt: number,
  mutatedAt: Map<string, number>,
  deletedAt?: Map<string, number>,
) {
  const liveById = new Map(prev.map((message) => [message.id, message]));
  const map = new Map<string, ChatMessage>();
  for (const message of fetched) {
    if ((deletedAt?.get(message.id) ?? 0) >= fetchStartedAt) continue;
    const mutated = (mutatedAt.get(message.id) ?? 0) >= fetchStartedAt;
    const live = liveById.get(message.id);
    if (mutated && live && !live.pinned) continue;
    map.set(message.id, mutated && live ? live : message);
  }
  for (const message of prev) {
    if (map.has(message.id) || !message.pinned) continue;
    if ((mutatedAt.get(message.id) ?? 0) >= fetchStartedAt) {
      map.set(message.id, message);
    }
  }
  return [...map.values()].filter((message) => message.pinned);
}

function mergePollVoteSnapshot(
  prev: Record<string, { user_id: string; option_index: number }[]>,
  pollIds: string[],
  snapshot: { message_id: string; user_id: string; option_index: number }[],
  fetchStartedAt: number,
  mutatedAt: Map<string, number>,
) {
  const next = { ...prev };
  for (const id of pollIds) {
    const snap = snapshot
      .filter((vote) => vote.message_id === id)
      .map((vote) => ({
        user_id: vote.user_id,
        option_index: vote.option_index,
      }));
    const live = prev[id] ?? [];
    const users = new Set([
      ...snap.map((vote) => vote.user_id),
      ...live.map((vote) => vote.user_id),
    ]);
    const list: { user_id: string; option_index: number }[] = [];
    for (const userId of users) {
      const source =
        (mutatedAt.get(`${id}:${userId}`) ?? 0) >= fetchStartedAt ? live : snap;
      list.push(...source.filter((vote) => vote.user_id === userId));
    }
    next[id] = list;
  }
  return next;
}

function pollAllowsMultiple(poll: unknown) {
  if (!poll || typeof poll !== "object" || Array.isArray(poll)) return false;
  const raw = poll as { allowMultiple?: unknown; allow_multiple?: unknown };
  return raw.allowMultiple === true || raw.allow_multiple === true;
}

function mergeReactionSnapshot(
  prev: Reaction[],
  fetchedIds: Set<string>,
  snapshot: Reaction[],
  fetchStartedAt: number,
  mutatedAt: Map<string, number>,
  deletedAt: Map<string, number>,
) {
  let next = prev.filter((row) => !fetchedIds.has(row.message_id));
  for (const row of snapshot) {
    if ((deletedAt.get(row.id) ?? 0) >= fetchStartedAt) continue;
    next = upsertReaction(next, row);
  }
  for (const row of prev) {
    if (!fetchedIds.has(row.message_id)) continue;
    if ((mutatedAt.get(row.id) ?? 0) >= fetchStartedAt) {
      next = upsertReaction(next, row);
    }
  }
  return next;
}

function flattenPollVotes(
  votes: Record<string, { user_id: string; option_index: number }[]>,
) {
  return Object.entries(votes).flatMap(([messageId, list]) =>
    list.map((vote) => ({
      message_id: messageId,
      user_id: vote.user_id,
      option_index: vote.option_index,
    })),
  );
}

function keepNewerEdit(
  existing: ChatMessage | undefined,
  incoming: ChatMessage,
): ChatMessage {
  if (!existing) return incoming;
  // Loaders now hydrate live parents, including parents outside the page.
  // A deleted stub from a fresh load must replace the cached quote.
  const keepReply = incoming.reply_to;
  const existingEdit = existing.edited_at ? Date.parse(existing.edited_at) : 0;
  const incomingEdit = incoming.edited_at ? Date.parse(incoming.edited_at) : 0;
  if (existingEdit > incomingEdit) {
    return {
      ...incoming,
      reply_to: keepReply,
      content: existing.content,
      edited_at: existing.edited_at,
      attachment_url: existing.attachment_url,
      attachment_type: existing.attachment_type,
      attachments: existing.attachments,
      pinned: existing.pinned,
    };
  }
  return keepReply === incoming.reply_to ? incoming : { ...incoming, reply_to: keepReply };
}

/** A fresh page that stubs a missing parent also drops a stale cached parent. */
async function stubGoneReplyParents(
  rows: ChatMessage[],
  table: "messages" | "dm_messages",
) {
  const loaded = new Set(rows.map((row) => row.id));
  const missing = [
    ...new Set(
      rows
        .map((row) => row.reply_to_id)
        .filter((id): id is string => !!id && !loaded.has(id)),
    ),
  ];
  if (missing.length === 0) return rows;
  const supabase = createClient();
  const { data, error } = await supabase.from(table).select("id").in("id", missing);
  if (error) return rows;
  const alive = new Set((data ?? []).map((row) => row.id));
  return rows.map((row) => {
    if (!row.reply_to_id || loaded.has(row.reply_to_id) || alive.has(row.reply_to_id)) {
      return row;
    }
    if (!row.reply_to) return row;
    return {
      ...row,
      reply_to: {
        ...row.reply_to,
        content: "Original message was deleted.",
      },
    };
  });
}

function dropDeletedReplyParents(
  map: Map<string, ChatMessage>,
  fetched: ChatMessage[],
) {
  const fetchedIds = new Set(fetched.map((row) => row.id));
  const gone = new Set<string>();
  for (const row of fetched) {
    if (
      row.reply_to_id &&
      row.reply_to?.content === "Original message was deleted." &&
      !fetchedIds.has(row.reply_to_id)
    ) {
      gone.add(row.reply_to_id);
    }
  }
  if (gone.size === 0) return;
  for (const id of gone) map.delete(id);
  for (const [id, message] of map) {
    if (!message.reply_to_id || !gone.has(message.reply_to_id) || !message.reply_to) {
      continue;
    }
    map.set(id, {
      ...message,
      reply_to: {
        ...message.reply_to,
        content: "Original message was deleted.",
      },
    });
  }
}

const RECOVER_PAGE_CAP = 40;

function oldestLoadedTimestamp(
  rows: ChatMessage[],
  keep: (row: ChatMessage) => boolean,
) {
  return rows.reduce((min, row) => {
    if (!keep(row) || row.id.startsWith("temp-")) return min;
    return Math.min(min, Date.parse(row.created_at));
  }, Infinity);
}

function shouldStopRecoverPaging(
  oldestLoadedTs: number,
  page: ChatMessage[],
  hasMore: boolean,
) {
  if (!hasMore || page.length === 0) return true;
  const oldestPage = page[0];
  return (
    !Number.isFinite(oldestLoadedTs) ||
    (!!oldestPage && Date.parse(oldestPage.created_at) <= oldestLoadedTs)
  );
}

function mergeIncoming(prev: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  if (prev.some((message) => message.id === incoming.id)) {
    return prev.map((message) =>
      message.id === incoming.id
        ? { ...incoming, optimistic: false, failed: false }
        : message,
    );
  }
  // Prefer closest created_at among same user/content/thread/reply so identical
  // rapid sends (or attachment-only empties) do not collide on the first match.
  let optimisticIndex = -1;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (let i = 0; i < prev.length; i++) {
    const message = prev[i];
    if (
      !message.optimistic ||
      message.user_id !== incoming.user_id ||
      message.content !== incoming.content ||
      (message.thread_id ?? null) !== (incoming.thread_id ?? null) ||
      (message.reply_to_id ?? null) !== (incoming.reply_to_id ?? null)
    ) {
      continue;
    }
    const delta = Math.abs(
      Date.parse(message.created_at) - Date.parse(incoming.created_at),
    );
    if (delta < bestDelta) {
      bestDelta = delta;
      optimisticIndex = i;
    }
  }
  if (optimisticIndex >= 0) {
    const copy = [...prev];
    copy[optimisticIndex] = { ...incoming, optimistic: false, failed: false };
    return copy;
  }
  const last = prev[prev.length - 1];
  if (!last || Date.parse(incoming.created_at) >= Date.parse(last.created_at)) {
    return [...prev, incoming];
  }
  return [...prev, incoming].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}

/** Most recent activity first. Active typers float above everyone else. */
function compareDmThreads(
  a: DmThread,
  b: DmThread,
  typingConversationIds?: Set<string>,
): number {
  const aTyping = typingConversationIds?.has(a.id) ? 1 : 0;
  const bTyping = typingConversationIds?.has(b.id) ? 1 : 0;
  if (aTyping !== bTyping) return bTyping - aTyping;
  const left = a.previewAt ? Date.parse(a.previewAt) : 0;
  const right = b.previewAt ? Date.parse(b.previewAt) : 0;
  return right - left || a.username.localeCompare(b.username);
}

function routeParam(value: string | string[] | null | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function messengerIdsFromPath(pathname: string): {
  serverId: string | null;
  channelId: string | null;
} {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "messenger" || parts[1] !== "channels") {
    return { serverId: null, channelId: null };
  }
  return {
    serverId: routeParam(parts[2]),
    channelId: routeParam(parts[3]),
  };
}

function pickFallbackChannel(channels: Channel[], serverId: string): Channel | null {
  const recalledId = recallServerChannel(serverId);
  const recalled = recalledId
    ? channels.find((channel) => channel.id === recalledId)
    : undefined;
  // Prefer text so opening a server does not auto-drop you into voice.
  if (recalled?.type === "text") return recalled;
  return (
    channels.find((channel) => channel.type === "text") ??
    recalled ??
    channels[0] ??
    null
  );
}

type MessengerShellProps = {
  discover?: boolean;
  /** Floating site-wide panel — uses controlled path instead of Next routes. */
  variant?: "page" | "mini";
  controlledPath?: string;
  onPathChange?: (path: string, mode?: "push" | "replace") => void;
};

export function MessengerShell({
  discover = false,
  variant = "page",
  controlledPath,
  onPathChange,
}: MessengerShellProps) {
  const router = useRouter();
  const nextPathname = usePathname();
  const params = useParams<{ serverId?: string; channelId?: string }>();
  const nextSearchParams = useSearchParams();
  const isMini = variant === "mini";
  const miniMessenger = useOptionalMiniMessenger();
  const miniMinimized = isMini && !!miniMessenger?.minimized;
  const miniMinimizedRef = useRef(miniMinimized);
  miniMinimizedRef.current = miniMinimized;
  useEffect(() => markMessengerShellMounted(), []);

  const controlled = controlledPath ?? messengerHomePath();
  const controlledPathname = controlled.split("?")[0] || messengerHomePath();
  const controlledQuery = controlled.includes("?")
    ? controlled.slice(controlled.indexOf("?") + 1)
    : "";
  const miniSearchParams = useMemo(
    () => new URLSearchParams(controlledQuery),
    [controlledQuery],
  );

  const pathname = isMini ? controlledPathname : nextPathname;
  const searchParams = isMini ? miniSearchParams : nextSearchParams;

  const navigate = useCallback(
    (href: string, mode: "push" | "replace" = "push") => {
      if (isMini) {
        onPathChange?.(href, mode);
        return;
      }
      if (mode === "replace") router.replace(href);
      else router.push(href);
    },
    [isMini, onPathChange, router],
  );

  const dmParam = searchParams.get("dm");
  const wantsPreview = searchParams.get("preview") === "1";
  const { user, profile, loading: authLoading } = useCurrentProfile();
  const profileUi = useOptionalProfileUi();
  const blockedIds = profileUi?.blockedIds ?? EMPTY_BLOCKED_IDS;
  const ignoredIds = profileUi?.ignoredIds ?? EMPTY_BLOCKED_IDS;
  const relationListsReady =
    !!profileUi && !profileUi.blockedLoading && !profileUi.ignoredLoading;
  const { inboundBlockedIds, inboundReady: inboundBlocksReady } =
    useInboundBlockedUsers();
  const { inboundIgnoredIds, inboundIgnoreReady } = useInboundIgnoredUsers();
  const inboundReady = inboundBlocksReady && inboundIgnoreReady;
  const isBlocked = useCallback(
    (userId: string | null | undefined) =>
      !!userId && blockedIds.includes(userId),
    [blockedIds],
  );
  const isIgnored = useCallback(
    (userId: string | null | undefined) =>
      !!userId && ignoredIds.includes(userId),
    [ignoredIds],
  );
  const voice = useVoiceSession();
  const call = useCallSession();
  const watchConversation = call.watchConversation;

  const pathIds = discover
    ? { serverId: null, channelId: null }
    : messengerIdsFromPath(pathname);
  const routeServerId = discover
    ? null
    : isMini
      ? pathIds.serverId
      : (routeParam(params.serverId) ?? pathIds.serverId);
  const routeChannelId = discover
    ? null
    : isMini
      ? pathIds.channelId
      : (routeParam(params.channelId) ?? pathIds.channelId);
  const pane = discover
    ? "discover"
    : pathname.startsWith("/messenger/discover")
      ? "discover"
      : isMessengerHomeId(routeServerId) || !routeServerId
        ? "home"
        : "server";
  const activeServerId = pane === "server" ? routeServerId : null;
  const activeChannelId = pane === "server" ? routeChannelId : null;
  const activeConversationId = pane === "home" ? routeChannelId : null;

  const persistMiniThreadParam = useCallback(
    (threadId: string | null, options?: { keepMsg?: boolean }) => {
      if (!isMini || pane !== "server") return;
      const params = new URLSearchParams(searchParams.toString());
      const nextThread = threadId ?? null;
      const currentThread = params.get("thread") ?? null;
      // User-driven thread open/close must drop leftover ?msg= so the href
      // change does not re-fire a jump the user already finished.
      const dropMsg = !options?.keepMsg && params.has("msg");
      if (currentThread === nextThread && !dropMsg) return;
      if (threadId) params.set("thread", threadId);
      else params.delete("thread");
      if (dropMsg) params.delete("msg");
      const qs = params.toString();
      navigate(qs ? `${pathname}?${qs}` : pathname, "replace");
    },
    [isMini, pane, searchParams, pathname, navigate],
  );

  const stripVoiceChatQuery = useCallback(() => {
    if (searchParams.get("chat") !== "1") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("chat");
    const qs = next.toString();
    navigate(qs ? `${pathname}?${qs}` : pathname, "replace");
  }, [searchParams, pathname, navigate]);

  const [servers, setServers] = useState<Server[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [manageableCategoryIds, setManageableCategoryIds] = useState<Set<string>>(
    new Set(),
  );
  const [serverRoles, setServerRoles] = useState<Role[]>([]);
  const [members, setMembers] = useState<MemberView[]>([]);
  const membersRef = useRef<MemberView[]>([]);
  membersRef.current = members;
  const [channelViewerIds, setChannelViewerIds] = useState<Set<string> | null>(
    null,
  );
  const [channelViewersFor, setChannelViewersFor] = useState<string | null>(
    null,
  );
  const [typingUsers, setTypingUsers] = useState<
    Record<string, { until: number; username: string; avatarUrl: string | null }>
  >({});
  /** Typing across all DM threads for the sidebar, keyed by conversation then user. */
  const [inboxTypingUsers, setInboxTypingUsers] = useState<
    Record<string, Record<string, number>>
  >({});
  /** Discord shows your own typing dots on the server member list. */
  const [selfTyping, setSelfTyping] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [dmMessages, setDmMessages] = useState<ChatMessage[]>([]);
  const dmMessagesRef = useRef(dmMessages);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [threads, setThreads] = useState<DmThread[]>([]);
  const [dmUsernamesById, setDmUsernamesById] = useState<Record<string, string>>(
    {},
  );
  const [voiceStates, setVoiceStates] = useState<VoiceState[]>([]);
  const [readAt, setReadAt] = useState<Record<string, string>>({});
  const readAtRef = useRef<Record<string, string>>(readAt);
  readAtRef.current = readAt;
  const readReloadSeqRef = useRef(0);
  const readReloadStartedRef = useRef(0);
  const readWriteAtRef = useRef<Record<string, number>>({});
  const channelReadRewindInflightRef = useRef<Record<string, number>>({});
  const dmReadWriteAtRef = useRef<Record<string, number>>({});
  const [viewAccessTick, setViewAccessTick] = useState(0);
  const [dmReadAt, setDmReadAt] = useState<Record<string, string>>({});
  /** Read cursor when the channel/DM was opened — used for the New messages divider. */
  const [dividerFloor, setDividerFloor] = useState<{
    key: string;
    at: string | null;
  } | null>(null);
  /** Unread divider stays until the user scrolls (not when auto-mark-read fires). */
  const [showUnreadDivider, setShowUnreadDivider] = useState(false);
  const [lastMessageAt, setLastMessageAt] = useState<Record<string, string>>({});
  const unreadFeed = useOptionalUnread();
  const [channelServerMap, setChannelServerMap] = useState<Record<string, string>>({});
  /** Bumped when the visible channel catalog changes so last-message maps refill. */
  const [channelCatalogTick, setChannelCatalogTick] = useState(0);
  const [pinnedExtra, setPinnedExtra] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [replyPing, setReplyPing] = useState(true);
  const replyToRef = useRef(replyTo);
  const replyPingRef = useRef(replyPing);
  replyToRef.current = replyTo;
  replyPingRef.current = replyPing;
  const lastChannelSendAt = useRef<Record<string, number>>({});
  /** After manual mark-unread, skip auto-mark while still viewing that channel. */
  const suppressAutoMarkRef = useRef<Record<string, boolean>>({});
  const unreadFeedRef = useRef(unreadFeed);
  unreadFeedRef.current = unreadFeed;
  const lastMessageAtRef = useRef(lastMessageAt);
  lastMessageAtRef.current = lastMessageAt;
  const [forwardMessage, setForwardMessage] = useState<ChatMessage | null>(null);
  const [forwardChannelsByServer, setForwardChannelsByServer] = useState<
    Record<string, Channel[]> | null
  >(null);
  const [groupDmOpen, setGroupDmOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [openThreadStarter, setOpenThreadStarter] = useState<ChatMessage | null>(
    null,
  );
  const [threadMessagesLoadedFor, setThreadMessagesLoadedFor] = useState<
    string | null
  >(null);
  const [threadLoadFailedFor, setThreadLoadFailedFor] = useState<string | null>(
    null,
  );
  const [channelMessagesLoadedFor, setChannelMessagesLoadedFor] = useState<
    string | null
  >(null);
  const [dmMessagesLoadedFor, setDmMessagesLoadedFor] = useState<string | null>(
    null,
  );
  const [channelThreads, setChannelThreads] = useState<
    import("@/components/messenger/types").ChannelThread[]
  >([]);
  const [viewAsRoleId, setViewAsRoleId] = useState<string | null>(null);
  const [automodRules, setAutomodRules] = useState<AutomodRule[]>([]);
  const [pollVotesByMessage, setPollVotesByMessage] = useState<
    Record<string, { user_id: string; option_index: number }[]>
  >({});
  const [friendsForGroup, setFriendsForGroup] = useState<
    import("@/components/messenger/types").FriendEntry[]
  >([]);
  const [serverStickers, setServerStickers] = useState<
    { id: string; name: string; url: string }[]
  >([]);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [customEmojis, setCustomEmojis] = useState<ServerEmoji[]>([]);
  /** Cross-server emoji rows needed to render messages/reactions you can see. */
  const [emojiExtras, setEmojiExtras] = useState<ServerEmoji[]>([]);
  const [sending, setSending] = useState(false);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [createChannelType, setCreateChannelType] = useState<"text" | "voice">("text");
  const [createChannelCategoryId, setCreateChannelCategoryId] = useState<
    string | null | undefined
  >(undefined);
  const [editChannelId, setEditChannelId] = useState<string | null>(null);
  const [createCategoryOpen, setCreateCategoryOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true,
  );
  const [desktopLists, setDesktopLists] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true,
  );
  const desktopMembersPrefRef = useRef(
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true,
  );
  const membersSheetRef = useRef<HTMLElement | null>(null);
  const voiceChatSheetRef = useRef<HTMLElement | null>(null);
  const leaveDialogRef = useRef<HTMLDivElement | null>(null);
  /** Discord-style voice channel chat; closed by default. */
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchExtraHits, setSearchExtraHits] = useState<ChatMessage[]>([]);
  const [jumpTarget, setJumpTarget] = useState<{ id: string; pages: number } | null>(null);
  const [deepLinkJumpPending, setDeepLinkJumpPending] = useState(false);
  const [requestEditMessageId, setRequestEditMessageId] = useState<string | null>(
    null,
  );
  const [pinsOpen, setPinsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("overview");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  useEscapeToClose(leaveOpen && !miniMinimized, () => setLeaveOpen(false));
  const [loadingServers, setLoadingServers] = useState(true);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadedServerId, setLoadedServerId] = useState<string | null>(null);
  const [timeoutsReadyFor, setTimeoutsReadyFor] = useState<string | null>(null);
  const [membersHydratedFor, setMembersHydratedFor] = useState<string | null>(
    null,
  );
  /** Public server chrome while Discover preview (?preview=1) is active. */
  const [previewServer, setPreviewServer] = useState<Server | null>(null);
  const [previewUnavailable, setPreviewUnavailable] = useState(false);
  const [joiningPreview, setJoiningPreview] = useState(false);
  const [loadingChannelMessages, setLoadingChannelMessages] = useState(false);
  const [loadingDmMessages, setLoadingDmMessages] = useState(false);
  const [paintedChannelId, setPaintedChannelId] = useState<string | null>(null);
  const [paintedConversationId, setPaintedConversationId] = useState<
    string | null
  >(null);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [channelHasMore, setChannelHasMore] = useState(false);
  /** Separate from channelHasMore so thread paging cannot poison main history. */
  const [threadHasMore, setThreadHasMore] = useState(false);
  const [dmHasMore, setDmHasMore] = useState(false);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [dmThreadsReady, setDmThreadsReady] = useState(false);
  const [dmMissingThreadState, setDmMissingThreadState] = useState<
    "idle" | "checking" | "unavailable"
  >("idle");
  /** Server id whose channel thread list has finished loading (deep-link gate). */
  const [threadsReadyFor, setThreadsReadyFor] = useState<string | null>(null);
  const [authTimedOut, setAuthTimedOut] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const pinsButtonRef = useRef<HTMLButtonElement>(null);
  const pinsPanelRef = useRef<HTMLDivElement>(null);
  const [pinsAnchor, setPinsAnchor] = useState<{ top: number; right: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const paneRef = useRef(pane);
  const routeServerRef = useRef(routeServerId);
  const activeChannelRef = useRef(activeChannelId);
  const voiceChatOpenRef = useRef(voiceChatOpen);
  const activeThreadIdRef = useRef<string | null>(null);
  const messagesRef = useRef(messages);
  const openThreadStarterRef = useRef(openThreadStarter);
  const searchExtraHitsRef = useRef(searchExtraHits);
  const conversationRef = useRef(activeConversationId);
  const voiceLeftTombstonesRef = useRef(new Map<string, number>());
  const userIdRef = useRef<string | null>(user?.id ?? null);
  const channelIdsRef = useRef<Set<string>>(new Set());
  const messageIdsRef = useRef<Set<string>>(new Set());
  const dmLocks = useRef(new Map<string, Promise<string | null>>());
  const serversRequest = useRef(0);
  const membershipEpochRef = useRef(0);
  const leftServerIdsRef = useRef(new Set<string>());
  const memberChromeSeqRef = useRef(0);
  const memberJoinAtRef = useRef(new Map<string, number>());
  const memberLeaveAtRef = useRef(new Map<string, number>());
  const lastMessageSeqRef = useRef(new Map<string, number>());
  const messagesRequest = useRef(0);
  const timeoutRefreshSeq = useRef(0);
  const dmMessagesRequest = useRef(0);
  const threadsRequest = useRef(0);
  const channelThreadsRequest = useRef(0);
  const automodReloadSeq = useRef(0);
  const stickerReloadSeq = useRef(0);
  const pinMutatedAtRef = useRef(new Map<string, number>());
  const pinToggleGenRef = useRef(new Map<string, number>());
  const memberNickAtRef = useRef(new Map<string, number>());
  const memberTimeoutAtRef = useRef(new Map<string, number>());
  const memberRoleAtRef = useRef(new Map<string, number>());
  const channelViewerSeq = useRef(0);
  const messageDeletedAtRef = useRef(new Map<string, number>());
  const voteMutatedAtRef = useRef(new Map<string, number>());
  const reactionMutatedAtRef = useRef(new Map<string, number>());
  const reactionDeletedAtRef = useRef(new Map<string, number>());
  const threadReloadSeqRef = useRef(0);
  const threadOpenKeyRef = useRef<string | null>(null);
  const olderChannelSeqRef = useRef(0);
  const olderDmSeqRef = useRef(0);
  const rolesReloadRequest = useRef(0);
  const rolesApplySeqRef = useRef(0);
  const channelApplySeqRef = useRef(0);
  const catalogApplySeqRef = useRef(0);
  const manageableCategorySeqRef = useRef(0);
  const previewChromeSeqRef = useRef(0);
  const previewHistorySeqRef = useRef(0);
  const chromeSnapshotRef = useRef<{
    serverId: string;
    channels: Channel[];
    categories: Category[];
  } | null>(null);
  const catalogReloadRef = useRef<(() => void) | null>(null);
  const channelsCatalogRef = useRef<Channel[]>([]);
  const categoriesCatalogRef = useRef<Category[]>([]);
  channelsCatalogRef.current = channels;
  categoriesCatalogRef.current = categories;
  const sendRequest = useRef(0);
  const sendLock = useRef(0);
  const sendingRef = useRef(false);
  const miniHeldSendRef = useRef(false);
  const shellMountedRef = useRef(true);
  const miniInflightRef = useRef<{
    scope: string;
    draft: string;
    files: PendingAttachment[];
  } | null>(null);
  const failedComposerByScopeRef = useRef(
    new Map<string, { draft: string; files: PendingAttachment[] }>(),
  );
  const messagesChannelRef = useRef<string | null>(null);
  const typingChannelRef = useRef<ReturnType<
    ReturnType<typeof createClient>["channel"]
  > | null>(null);
  const lastTypingSentRef = useRef(0);
  const typingWantedRef = useRef(false);
  const typingWriteGenRef = useRef(0);
  const blockedIdsRef = useRef(blockedIds);
  const ignoredIdsRef = useRef(ignoredIds);
  const inboundBlockedIdsRef = useRef(inboundBlockedIds);
  const inboundIgnoredIdsRef = useRef(inboundIgnoredIds);
  const inboundReadyRef = useRef(inboundReady);
  const relationListsReadyRef = useRef(relationListsReady);
  const threadsRef = useRef(threads);
  const voiceConnectionRef = useRef(voice.connection);
  const leaveVoiceRef = useRef(voice.leaveVoice);
  const canViewActiveChannelRef = useRef(true);
  const pinsOpenRef = useRef(false);
  const historyLimitedRef = useRef(false);
  const [historyWindowTick, setHistoryWindowTick] = useState(0);
  blockedIdsRef.current = blockedIds;
  ignoredIdsRef.current = ignoredIds;
  inboundBlockedIdsRef.current = inboundBlockedIds;
  inboundIgnoredIdsRef.current = inboundIgnoredIds;
  inboundReadyRef.current = inboundReady;
  relationListsReadyRef.current = relationListsReady;
  threadsRef.current = threads;
  voiceConnectionRef.current = voice.connection;
  leaveVoiceRef.current = voice.leaveVoice;

  paneRef.current = pane;
  routeServerRef.current = routeServerId;
  activeChannelRef.current = activeChannelId;
  voiceChatOpenRef.current = voiceChatOpen;
  activeThreadIdRef.current = activeThreadId;
  messagesRef.current = messages;
  openThreadStarterRef.current = openThreadStarter;
  searchExtraHitsRef.current = searchExtraHits;
  const searchOpenRef = useRef(searchOpen);
  const searchQueryRef = useRef(searchQuery);
  searchOpenRef.current = searchOpen;
  searchQueryRef.current = searchQuery;
  dmMessagesRef.current = dmMessages;
  conversationRef.current = activeConversationId;
  userIdRef.current = user?.id ?? null;
  channelIdsRef.current = new Set(channels.map((channel) => channel.id));
  messageIdsRef.current = new Set(
    pane === "home"
      ? dmMessages.map((message) => message.id)
      : [
          ...messages.map((message) => message.id),
          ...(openThreadStarter ? [openThreadStarter.id] : []),
          ...searchExtraHits.map((message) => message.id),
        ],
  );

  // Drop the previous conversation before paint. The history effect runs after
  // paint, and same-server switches do not set channelPending.
  if (paintedChannelId !== activeChannelId) {
    setPaintedChannelId(activeChannelId);
    setMessages([]);
    setReactions([]);
    setChannelHasMore(false);
    setThreadHasMore(false);
    setActiveThreadId(null);
    setPollVotesByMessage({});
    setChannelMessagesLoadedFor(null);
    setLoadingChannelMessages(!!activeChannelId);
    messagesRequest.current += 1;
    setPinsOpen(false);
    setPinnedExtra([]);
    setForwardMessage(null);
  }
  if (paintedConversationId !== activeConversationId) {
    setPaintedConversationId(activeConversationId);
    setDmMessages([]);
    setReactions([]);
    setDmHasMore(false);
    setLoadingDmMessages(!!activeConversationId);
    setPinsOpen(false);
    setPinnedExtra([]);
    setForwardMessage(null);
  }

  const isMemberOfActiveServer =
    !!activeServerId && servers.some((server) => server.id === activeServerId);
  /**
   * Look-only mode for public servers you haven't joined yet.
   * While membership is still loading, treat ?preview=1 as preview so we don't
   * kick non-members home or hit member-only RLS loads.
   */
  const previewMode =
    wantsPreview &&
    pane === "server" &&
    !!activeServerId &&
    (loadingServers || !isMemberOfActiveServer);
  const previewModeRef = useRef(previewMode);
  previewModeRef.current = previewMode;
  /** Ready to fetch preview chrome (auth + membership known, not a member). */
  const previewLoadReady =
    !!user &&
    wantsPreview &&
    pane === "server" &&
    !!activeServerId &&
    !loadingServers &&
    !isMemberOfActiveServer;
  const activeServer =
    servers.find((server) => server.id === activeServerId) ??
    (previewMode && previewServer?.id === activeServerId ? previewServer : null);
  const activeChannel = channels.find((channel) => channel.id === activeChannelId) ?? null;
  const activeThread =
    threads.find((thread) => thread.id === activeConversationId) ?? null;
  // 1:1 only — blocking one member must not lock an entire group DM composer.
  const dmBlocked =
    !!activeThread &&
    !activeThread.isGroup &&
    isBlocked(activeThread.otherUserId);
  const dmIgnored =
    !!activeThread &&
    !activeThread.isGroup &&
    isIgnored(activeThread.otherUserId);
  const dmInboundIgnored =
    !!activeThread &&
    !activeThread.isGroup &&
    inboundReady &&
    inboundIgnoredIds.includes(activeThread.otherUserId);
  /** null = still checking; never paint peer messages until resolved. */
  const [dmBlockedByThem, setDmBlockedByThem] = useState<boolean | null>(null);
  const dmBlockedByThemRequest = useRef(0);
  const [dmIgnoredByThem, setDmIgnoredByThem] = useState<boolean | null>(null);
  const dmOtherId =
    activeThread && !activeThread.isGroup ? activeThread.otherUserId : null;
  const [moderationReveal, setModerationReveal] = useState(false);
  /** Block, ignore, or (DM) blocked-by-them — hide messages / typing content. */
  const isMessageHidden = useCallback(
    (userId: string | null | undefined) => {
      if (!userId) return false;
      // Managers still need the row so pin and delete are not blocked by a hide.
      if (moderationReveal) return false;
      // Fail closed until block/ignore lists load — empty lists must not leak authors.
      if (!relationListsReady && userId !== user?.id) return true;
      if (isBlocked(userId) || isIgnored(userId)) return true;
      if (!inboundReady && userId !== user?.id) return true;
      if (inboundBlockedIds.includes(userId)) return true;
      if (dmOtherId && userId === dmOtherId && inboundIgnoredIds.includes(userId)) {
        return true;
      }
      if (!dmOtherId || userId !== dmOtherId) return false;
      // While the blocked-by or ignored-by check is in flight, treat peer content as hidden.
      return dmBlockedByThem !== false || dmIgnoredByThem !== false;
    },
    [
      moderationReveal,
      isBlocked,
      isIgnored,
      inboundBlockedIds,
      inboundIgnoredIds,
      inboundReady,
      relationListsReady,
      user?.id,
      dmBlockedByThem,
      dmIgnoredByThem,
      dmOtherId,
    ],
  );
  useEffect(() => {
    if (replyTo && isMessageHidden(replyTo.user_id)) setReplyTo(null);
  }, [replyTo, isMessageHidden]);
  const textMode = pane === "server" && activeChannel?.type === "text";
  const voiceMode = pane === "server" && activeChannel?.type === "voice";
  const dmMode = pane === "home" && !!activeConversationId;
  const dmInboxPending = dmMode && !dmThreadsReady;
  const dmThreadMissing = dmMode && dmThreadsReady && !activeThread;
  const dmPeerHidden =
    dmMode &&
    dmThreadsReady &&
    ((dmThreadMissing && dmMissingThreadState === "unavailable") ||
      (!!activeThread && !activeThread.isGroup && !activeThread.otherUserId));
  const dmIgnoreLocked =
    dmMode &&
    !!activeThread &&
    !activeThread.isGroup &&
    (dmIgnored || dmInboundIgnored || dmIgnoredByThem !== false);
  const dmConversationUnavailable =
    dmInboxPending || dmThreadMissing || dmPeerHidden || dmIgnoreLocked;
  const dmConversationUnavailableRef = useRef(dmConversationUnavailable);
  dmConversationUnavailableRef.current = dmConversationUnavailable;
  const dmRelationPending =
    dmMode &&
    (!relationListsReady || !inboundReady || dmConversationUnavailable);

  // Voice channels use chat (not the member list); close chat when leaving voice.
  useEffect(() => {
    if (!voiceMode) setVoiceChatOpen(false);
  }, [voiceMode, activeChannelId]);
  useEffect(() => {
    if (voiceMode && !voiceChatOpen) setActiveThreadId(null);
  }, [voiceMode, voiceChatOpen]);
  const homeEmpty = pane === "home" && !activeConversationId;
  const discoverMode = discover || pane === "discover";
  const needsSignIn = !user && (!authLoading || authTimedOut);
  const channelPending =
    pane === "server" &&
    !!user &&
    !!activeServerId &&
    (loadingChannels ||
      loadedServerId !== activeServerId ||
      channels.some((channel) => channel.server_id !== activeServerId) ||
      (!previewMode &&
        (timeoutsReadyFor !== activeServerId ||
          membersHydratedFor !== activeServerId)));
  const connection = voice.connection;
  const muted = voice.muted;
  const deafened = voice.deafened;
  const displayName = profile?.username ?? "You";

  useEffect(() => {
    // Keep call-ctrl subscribed while a DM call is active even if the user
    // navigates to a server/home (inbox alone is not enough for in-call ctrl).
    const watchId =
      call.connection?.conversationId ??
      (dmMode ? activeConversationId : null);
    watchConversation(watchId);
  }, [
    dmMode,
    activeConversationId,
    watchConversation,
    call.connection?.conversationId,
  ]);

  const refreshOpenCalls = call.refreshOpenCalls;
  const [callOpenEpoch, setCallOpenEpoch] = useState(0);
  const lastCallOpenResubAtRef = useRef(0);
  useEffect(() => {
    const ids = threads.map((thread) => thread.id);
    if (ids.length === 0) return;
    // Defer past server/message bootstrap — dm_call_* was 504-stamping the pool.
    const timer = window.setTimeout(() => {
      void refreshOpenCalls(ids);
    }, 1_200);

    const supabase = createClient();
    const channel = supabase
      .channel(`dm-call-open:${user?.id ?? "anon"}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dm_call_sessions" },
        () => {
          void refreshOpenCalls(ids);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "dm_call_participants" },
        () => {
          void refreshOpenCalls(ids);
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void refreshOpenCalls(ids);
          const now = Date.now();
          if (now - lastCallOpenResubAtRef.current >= 5_000) {
            lastCallOpenResubAtRef.current = now;
            setCallOpenEpoch((n) => n + 1);
          }
        }
        handleRealtimeStatus(status);
      });

    function onVisible() {
      if (document.visibilityState === "hidden") return;
      void refreshOpenCalls(ids);
    }
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [threads, refreshOpenCalls, user?.id, callOpenEpoch]);
  const voiceChatDesktopOpen =
    desktopLists &&
    !isMini &&
    pane === "server" &&
    activeChannel?.type === "voice" &&
    voiceChatOpen;
  const {
    width: voiceChatWidth,
    beginResize: beginVoiceChatResize,
  } = useVoiceChatSidebarWidth(voiceChatDesktopOpen);
  const { width: sidebarWidthRaw, beginResize } = useMessengerSidebarWidth(
    voiceChatDesktopOpen ? voiceChatWidth : 0,
  );
  const sidebarWidth = isMini
    ? Math.min(sidebarWidthRaw, 180)
    : sidebarWidthRaw;
  const connectedHere =
    !!connection &&
    !!activeChannel &&
    connection.channelId === activeChannel.id;
  // Re-evaluate voice occupancy age even when realtime is quiet.
  const [voiceNowTick, setVoiceNowTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setVoiceNowTick(Date.now()), 8_000);
    return () => window.clearInterval(timer);
  }, []);

  const displayVoiceStates = useMemo(() => {
    const now = voiceNowTick || Date.now();
    const fresh = voiceStates.filter((state) => {
      // Keep your own seat while connected even between heartbeats.
      if (user && connection && state.user_id === user.id) return true;
      if (isBlocked(state.user_id)) return false;
      if (inboundBlockedIds.includes(state.user_id)) return false;
      const age = now - new Date(state.updated_at).getTime();
      return !Number.isFinite(age) || age <= VOICE_STALE_AFTER_MS;
    });
    if (!user || !connection || connection.serverId !== activeServerId) {
      return fresh;
    }
    const selfRow: VoiceState = {
      user_id: user.id,
      channel_id: connection.channelId,
      server_id: connection.serverId,
      muted,
      deafened,
      camera_on: voice.cameraOn,
      screen_on: voice.screenSharing,
      speaking: voice.selfSpeaking,
      updated_at: new Date().toISOString(),
    };
    // Update mute/deafen in place — don't shove self to the end (that caused list jumping).
    const hasSelf = fresh.some((state) => state.user_id === user.id);
    if (hasSelf) {
      return fresh.map((state) =>
        state.user_id === user.id
          ? { ...state, ...selfRow }
          : state,
      );
    }
    return [...fresh, selfRow];
  }, [
    voiceStates,
    voiceNowTick,
    user,
    connection,
    activeServerId,
    muted,
    deafened,
    voice.cameraOn,
    voice.screenSharing,
    voice.selfSpeaking,
    isBlocked,
    inboundBlockedIds,
  ]);

  // Include thread so drafts/reply don't leak between main channel and a thread.
  const scope = `${pane}:${activeChannelId ?? ""}:${activeConversationId ?? ""}:${activeThreadId ?? "main"}`;
  const scopeRef = useRef(scope);
  const draftRef = useRef(draft);
  const draftsByScopeRef = useRef(new Map<string, string>());
  const filesByScopeRef = useRef(new Map<string, PendingAttachment[]>());
  const repliesByScopeRef = useRef(new Map<string, MiniComposerReply>());
  const miniComposerRestoredRef = useRef(false);
  const pendingFilesRef = useRef(pendingFiles);
  pendingFilesRef.current = pendingFiles;
  const expandedDraftRef = useRef("");
  const draftSaveScopeRef = useRef(scope);
  if (draftSaveScopeRef.current !== scope) {
    const current = draftRef.current;
    draftsByScopeRef.current.set(
      draftSaveScopeRef.current,
      current ? expandedDraftRef.current || current : "",
    );
    filesByScopeRef.current.set(
      draftSaveScopeRef.current,
      pendingFilesRef.current,
    );
    repliesByScopeRef.current.set(draftSaveScopeRef.current, {
      replyTo: replyToRef.current,
      replyPing: replyPingRef.current,
    });
    draftSaveScopeRef.current = scope;
  }
  const scopeSettled = scopeRef.current === scope;
  const composerDraft = scopeSettled
    ? draft
    : (draftsByScopeRef.current.get(scope) ?? "");
  const composerFiles = scopeSettled
    ? pendingFiles
    : (filesByScopeRef.current.get(scope) ?? []);
  const composerReply = scopeSettled ? replyTo : null;
  draftRef.current = draft;
  useEffect(() => {
    if (!isMini || !user?.id || miniComposerRestoredRef.current) return;
    miniComposerRestoredRef.current = true;
    const cached = miniComposerCache.get(user.id);
    if (!cached) return;
    draftsByScopeRef.current = new Map(cached.drafts);
    filesByScopeRef.current = new Map(cached.files);
    repliesByScopeRef.current = new Map(cached.replies ?? []);
    const inflight = miniInflightSends.get(user.id);
    const inflightHere = inflight?.scope === scope;
    const restoredDraft = inflightHere
      ? ""
      : (draftsByScopeRef.current.get(scope) ?? "");
    const restoredFiles = inflightHere
      ? []
      : (filesByScopeRef.current.get(scope) ?? []);
    const restoredReply = inflightHere
      ? null
      : (repliesByScopeRef.current.get(scope) ?? null);
    if (inflightHere) {
      miniHeldSendRef.current = true;
      sendingRef.current = true;
      setSending(true);
    }
    if (restoredDraft) {
      setDraft(restoredDraft);
      expandedDraftRef.current = restoredDraft;
    }
    if (restoredFiles.length > 0) {
      pendingFilesRef.current = restoredFiles;
      setPendingFiles(restoredFiles);
    }
    if (restoredReply?.replyTo) {
      setReplyTo(restoredReply.replyTo);
      setReplyPing(restoredReply.replyPing);
    }
    const failed = failedComposerByScopeRef.current.get(scope);
    if (
      !inflightHere &&
      failed &&
      !restoredDraft &&
      restoredFiles.length === 0
    ) {
      setDraft(failed.draft);
      expandedDraftRef.current = failed.draft;
      pendingFilesRef.current = failed.files;
      setPendingFiles(failed.files);
    }
  }, [isMini, user?.id, scope]);
  useEffect(() => {
    shellMountedRef.current = true;
    return () => {
      shellMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!user?.id) return;
    const userId = user.id;
    return () => {
      const inflight = miniInflightSends.get(userId) ?? miniInflightRef.current;
      if (inflight) {
        // Keep the in-flight send out of the remounted composer so reopen
        // cannot post the same message twice.
        draftsByScopeRef.current.set(inflight.scope, "");
        filesByScopeRef.current.set(inflight.scope, []);
        repliesByScopeRef.current.delete(inflight.scope);
      } else {
        draftsByScopeRef.current.set(
          draftSaveScopeRef.current,
          draftRef.current
            ? expandedDraftRef.current || draftRef.current
            : "",
        );
        filesByScopeRef.current.set(
          draftSaveScopeRef.current,
          pendingFilesRef.current,
        );
        repliesByScopeRef.current.set(draftSaveScopeRef.current, {
          replyTo: replyToRef.current,
          replyPing: replyPingRef.current,
        });
      }
      writeMiniComposerCache(userId, {
        drafts: new Map(draftsByScopeRef.current),
        files: new Map(filesByScopeRef.current),
        replies: new Map(repliesByScopeRef.current),
      });
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const userId = user.id;
    function onCache() {
      const cached = miniComposerCache.get(userId);
      const currentScope = scopeRef.current;
      const inflight = miniInflightSends.get(userId);
      const inflightHere = inflight?.scope === currentScope;
      if (inflightHere) {
        miniHeldSendRef.current = true;
        sendingRef.current = true;
        setSending(true);
      } else if (miniHeldSendRef.current) {
        miniHeldSendRef.current = false;
        sendingRef.current = false;
        setSending(false);
      }
      if (!cached) return;
      mergeMiniCacheIntoScopeMaps(
        userId,
        draftsByScopeRef.current,
        filesByScopeRef.current,
        repliesByScopeRef.current,
      );
      if (inflightHere) {
        if (!composerDraftHasContent(draftRef.current)) {
          setDraft("");
          expandedDraftRef.current = "";
          pendingFilesRef.current = [];
          setPendingFiles([]);
          setReplyTo(null);
          setReplyPing(true);
        }
        return;
      }
      const nextDraft = cached.drafts.get(currentScope) ?? "";
      const nextFiles = cached.files.get(currentScope) ?? [];
      const nextReply = cached.replies.get(currentScope) ?? null;
      const liveEmpty =
        !composerDraftHasContent(draftRef.current) &&
        pendingFilesRef.current.length === 0 &&
        !replyToRef.current;
      if (liveEmpty && (nextDraft || nextFiles.length > 0 || nextReply?.replyTo)) {
        if (nextDraft) {
          setDraft(nextDraft);
          expandedDraftRef.current = nextDraft;
          draftsByScopeRef.current.set(currentScope, nextDraft);
        }
        if (nextFiles.length > 0) {
          pendingFilesRef.current = nextFiles;
          setPendingFiles(nextFiles);
          filesByScopeRef.current.set(currentScope, nextFiles);
        }
        if (nextReply?.replyTo) {
          setReplyTo(nextReply.replyTo);
          setReplyPing(nextReply.replyPing);
          repliesByScopeRef.current.set(currentScope, nextReply);
        }
        return;
      }
      if (pendingFilesRef.current.length === 0 && nextFiles.length > 0) {
        pendingFilesRef.current = nextFiles;
        setPendingFiles(nextFiles);
        filesByScopeRef.current.set(currentScope, nextFiles);
      }
    }
    miniComposerListeners.add(onCache);
    onCache();
    return () => {
      miniComposerListeners.delete(onCache);
    };
  }, [user?.id]);
  /** Bumped on browser online / realtime drop so channel/DM effects refetch. */
  const [reconnectTick, setReconnectTick] = useState(0);
  /** Remounts realtime subscriptions after CHANNEL_ERROR / TIMED_OUT. */
  const [realtimeEpoch, setRealtimeEpoch] = useState(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const chooseFilesChainRef = useRef(Promise.resolve());
  const pendingPickRef = useRef(Promise.resolve());
  const [settingsServerId, setSettingsServerId] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const bumpReconnectRef = useRef((opts?: { resubscribe?: boolean }) => {
    void opts;
  });
  /** Prevent CHANNEL_ERROR storms from remounting realtime every few hundred ms. */
  const lastResubscribeAtRef = useRef(0);
  const resubscribeTimerRef = useRef<number | null>(null);
  const awaitSubscribeRecoverRef = useRef(false);
  const subscribeRecoverTimerRef = useRef<number | null>(null);
  bumpReconnectRef.current = (opts?: { resubscribe?: boolean }) => {
    setReconnectTick((n) => n + 1);
    if (opts?.resubscribe) {
      const now = Date.now();
      const elapsed = now - lastResubscribeAtRef.current;
      if (elapsed >= 5_000) {
        lastResubscribeAtRef.current = now;
        setRealtimeEpoch((n) => n + 1);
      } else if (resubscribeTimerRef.current == null) {
        resubscribeTimerRef.current = window.setTimeout(() => {
          resubscribeTimerRef.current = null;
          lastResubscribeAtRef.current = Date.now();
          setRealtimeEpoch((n) => n + 1);
        }, 5_000 - elapsed);
      }
      awaitSubscribeRecoverRef.current = true;
      if (subscribeRecoverTimerRef.current != null) {
        window.clearTimeout(subscribeRecoverTimerRef.current);
      }
      subscribeRecoverTimerRef.current = window.setTimeout(() => {
        subscribeRecoverTimerRef.current = null;
        awaitSubscribeRecoverRef.current = false;
      }, 8_000);
    }
    void unreadFeedRef.current?.refresh();
  };
  function bumpReconnect(opts?: { resubscribe?: boolean }) {
    bumpReconnectRef.current(opts);
  }
  const handleRealtimeStatusRef = useRef((status: string) => {
    void status;
  });
  handleRealtimeStatusRef.current = (status: string) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      bumpReconnectRef.current({ resubscribe: true });
      return;
    }
    if (status === "SUBSCRIBED" && awaitSubscribeRecoverRef.current) {
      awaitSubscribeRecoverRef.current = false;
      if (subscribeRecoverTimerRef.current != null) {
        window.clearTimeout(subscribeRecoverTimerRef.current);
        subscribeRecoverTimerRef.current = null;
      }
      bumpReconnectRef.current();
    }
  };
  function handleRealtimeStatus(status: string) {
    handleRealtimeStatusRef.current(status);
  }

  useEffect(() => {
    function onOnline() {
      bumpReconnectRef.current({ resubscribe: true });
    }
    function onVisible() {
      // Soft gap-fill when returning to the tab (no full resubscribe thrash).
      if (document.visibilityState === "visible" && navigator.onLine) {
        bumpReconnectRef.current({ resubscribe: true });
      }
    }
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      if (resubscribeTimerRef.current != null) {
        window.clearTimeout(resubscribeTimerRef.current);
        resubscribeTimerRef.current = null;
      }
    };
  }, []);

  // Other tab signed out — drop local seats and boot to login (don't leave a zombie messenger).
  useEffect(() => {
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      void releaseAndClearAccountSession();
      setError(SESSION_EXPIRED_MESSAGE);
      setToast("Session expired — sign in again");
      void voice.leaveVoice();
      void call.leaveCall();
      const next =
        typeof window !== "undefined"
          ? `${window.location.pathname}${window.location.search}`
          : "/messenger";
      router.replace(loginPath(next));
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [voice, call, router, isMini]);

  // After offline gaps, page until recover overlaps loaded history.
  useEffect(() => {
    if (reconnectTick === 0) return;
    let cancelled = false;
    async function recover() {
      const threadSeqAtRecover = threadReloadSeqRef.current;
      const channelRequestAtRecover =
        activeChannelId && !previewMode
          ? ++messagesRequest.current
          : messagesRequest.current;
      const dmRequestAtRecover = activeConversationId
        ? ++dmMessagesRequest.current
        : dmMessagesRequest.current;
      if (activeChannelId && !previewMode && canViewActiveChannelRef.current) {
        const channelId = activeChannelId;
        const fetchStartedAt = Date.now();
        const oldestLoadedTs = oldestLoadedTimestamp(
          messagesRef.current,
          (row) =>
            !row.thread_id &&
            (!row.channel_id || row.channel_id === channelId),
        );
        const fetched: ChatMessage[] = [];
        let before: string | null = null;
        let hasMore = false;
        let recoverError: string | null = null;
        for (let page = 0; page < RECOVER_PAGE_CAP; page += 1) {
          const result = await loadChannelMessages(channelId, {
            before,
            fresh: true,
          });
          if (cancelled) return;
          if (result.error) {
            recoverError = result.error;
            break;
          }
          if (activeChannelRef.current !== channelId) {
            recoverError = "channel changed";
            break;
          }
          const seen = new Set(fetched.map((row) => row.id));
          fetched.unshift(
            ...result.messages.filter((row) => !seen.has(row.id)),
          );
          hasMore = result.hasMore;
          if (
            shouldStopRecoverPaging(
              oldestLoadedTs,
              result.messages,
              result.hasMore,
            )
          ) {
            break;
          }
          before = result.messages[0]?.created_at ?? null;
          if (!before) break;
        }
        if (recoverError) {
          // Permission loss must drop the cached timeline, even if chrome is
          // still stale from a backgrounded tab.
          if (
            messagesChannelRef.current === channelId &&
            /view channel|not a server member|not authenticated/i.test(
              recoverError,
            )
          ) {
            setMessages([]);
            setReactions([]);
            setChannelMessagesLoadedFor(null);
            setPinsOpen(false);
            setPinnedExtra([]);
            setForwardMessage(null);
            catalogReloadRef.current?.();
          }
          if (
            activeChannelRef.current === channelId &&
            channelRequestAtRecover === messagesRequest.current
          ) {
            setLoadingChannelMessages(false);
          }
        } else if (
          activeChannelRef.current === channelId &&
          canViewActiveChannelRef.current &&
          channelRequestAtRecover === messagesRequest.current
        ) {
          const fetchedIds = new Set(fetched.map((row) => row.id));
          const coversAll = !hasMore;
          const oldestFetchedTs = fetched.reduce(
            (min, row) => Math.min(min, Date.parse(row.created_at)),
            Infinity,
          );
          const merged = (() => {
            const map = new Map<string, ChatMessage>();
            for (const row of messagesRef.current) {
              // Keep optimistic sends, thread replies, rows that arrived after the RPC started,
              // and older paged history. Prune deleted main-channel rows inside the fetched window.
              const isTemp = row.id.startsWith("temp-");
              const isThreadReply = Boolean(row.thread_id);
              const rowTs = Date.parse(row.created_at);
              const arrivedDuringFetch = !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
              const inWindow =
                coversAll ||
                (fetched.length > 0 && rowTs >= oldestFetchedTs);
              if (!isTemp && !isThreadReply && !arrivedDuringFetch && inWindow && !fetchedIds.has(row.id)) {
                continue;
              }
              map.set(row.id, row);
            }
            for (const row of fetched) {
              if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
                continue;
              }
              map.set(row.id, keepNewerEdit(map.get(row.id), row));
            }
            dropDeletedReplyParents(map, fetched);
            return [...map.values()].sort(
              (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
            );
          })();
          const stubbed = await stubGoneReplyParents(merged, "messages");
          if (
            cancelled ||
            activeChannelRef.current !== channelId ||
            !canViewActiveChannelRef.current
          ) {
            recoverError = "channel changed";
            if (
              !cancelled &&
              activeChannelRef.current === channelId &&
              channelRequestAtRecover === messagesRequest.current
            ) {
              setLoadingChannelMessages(false);
            }
          } else {
            setMessages((prev) => {
            const recovered = mergeLiveTimelineRows(
              stubbed,
              prev,
              fetchStartedAt,
              true,
              messageDeletedAtRef.current,
              pinMutatedAtRef.current,
            );
            if (
              activeThreadIdRef.current &&
              threadReloadSeqRef.current !== threadSeqAtRecover
            ) {
              const threadRows = prev.filter((row) => row.thread_id);
              return [
                ...recovered.filter((row) => !row.thread_id),
                ...threadRows,
              ].sort(
                (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
              );
            }
            return recovered;
          });
          setChannelHasMore((prevHasMore) => {
            if (coversAll || fetched.length === 0) return hasMore;
            const oldestRecovered = fetched.reduce(
              (min, row) => Math.min(min, Date.parse(row.created_at)),
              Infinity,
            );
            const keptOlder = messagesRef.current.some(
              (row) =>
                !row.thread_id &&
                Date.parse(row.created_at) < oldestRecovered,
            );
            return keptOlder ? prevHasMore : hasMore;
          });
          setChannelMessagesLoadedFor(channelId);
          setLoadingChannelMessages(false);
          const reactionIds = [
            ...new Set([
              ...fetched.map((row) => row.id),
              ...messagesRef.current
                .filter((row) => !row.id.startsWith("temp-"))
                .map((row) => row.id),
            ]),
          ];
          if (reactionIds.length > 0) {
            const reactionRows = await loadReactionsByMessageIds(
              "message_reactions",
              reactionIds,
            );
            if (
              !cancelled &&
              reactionRows &&
              activeChannelRef.current === channelId &&
              canViewActiveChannelRef.current
            ) {
              setReactions((prev) =>
                mergeReactionSnapshot(
                  prev,
                  new Set(reactionIds),
                  reactionRows,
                  fetchStartedAt,
                  reactionMutatedAtRef.current,
                  reactionDeletedAtRef.current,
                ),
              );
            }
          }
          const pollIds = [
            ...new Set(
              [...fetched, ...messagesRef.current]
                .filter(
                  (message) =>
                    message.message_kind === "poll" &&
                    !message.id.startsWith("temp-"),
                )
                .map((message) => message.id),
            ),
          ];
          if (pollIds.length > 0) {
            const votes = await loadPollVotesByMessageIds(pollIds);
            if (
              !cancelled &&
              votes &&
              activeChannelRef.current === channelId &&
              canViewActiveChannelRef.current
            ) {
              setPollVotesByMessage((prev) =>
                mergePollVoteSnapshot(
                  prev,
                  pollIds,
                  votes,
                  fetchStartedAt,
                  voteMutatedAtRef.current,
                ),
              );
            }
          }
          }
        }
      }
      if (activeConversationId && !dmConversationUnavailableRef.current) {
        const conversationId = activeConversationId;
        const dmFetchStartedAt = Date.now();
        const supabase = createClient();
        const oldestLoadedTs = oldestLoadedTimestamp(
          dmMessagesRef.current,
          () => true,
        );
        const hydrated: ChatMessage[] = [];
        let before: string | null = null;
        let hasMore = false;
        let dmFailed = false;
        for (let page = 0; page < RECOVER_PAGE_CAP; page += 1) {
          let query = supabase
            .from("dm_messages")
            .select("*")
            .eq("conversation_id", conversationId)
            .order("created_at", { ascending: false })
            .limit(CHANNEL_MESSAGE_PAGE_SIZE);
          if (before) query = query.lt("created_at", before);
          const { data, error: dmError } = await query;
          if (cancelled) return;
          if (dmError || !data) {
            dmFailed = true;
            break;
          }
          const pageRows = await hydrateDmMessageRows(data);
          if (cancelled) return;
          const seen = new Set(hydrated.map((row) => row.id));
          hydrated.unshift(
            ...pageRows.filter((row) => !seen.has(row.id)),
          );
          hasMore = data.length >= CHANNEL_MESSAGE_PAGE_SIZE;
          if (shouldStopRecoverPaging(oldestLoadedTs, pageRows, hasMore)) {
            break;
          }
          before = pageRows[0]?.created_at ?? null;
          if (!before) break;
        }
        if (dmFailed) {
          if (
            conversationRef.current === conversationId &&
            dmRequestAtRecover === dmMessagesRequest.current
          ) {
            setLoadingDmMessages(false);
          }
          return;
        }
        // Conversation may have changed while profiles/messages were loading.
        if (
          conversationRef.current !== conversationId ||
          dmConversationUnavailableRef.current
        ) {
          if (
            conversationRef.current === conversationId &&
            dmRequestAtRecover === dmMessagesRequest.current
          ) {
            setLoadingDmMessages(false);
          }
          return;
        }
        const fetchedDmIds = new Set(hydrated.map((row) => row.id));
        const coversAllDm = !hasMore;
        const oldestDmTs = hydrated.reduce(
          (min, row) => Math.min(min, Date.parse(row.created_at)),
          Infinity,
        );
        const mergedDm = (() => {
          const map = new Map<string, ChatMessage>();
          for (const row of dmMessagesRef.current) {
            const isTemp = row.id.startsWith("temp-");
            const rowTs = Date.parse(row.created_at);
            const arrivedDuringFetch = !Number.isNaN(rowTs) && rowTs >= dmFetchStartedAt - 1000;
            const inWindow =
              coversAllDm || (hydrated.length > 0 && rowTs >= oldestDmTs);
            if (!isTemp && !arrivedDuringFetch && inWindow && !fetchedDmIds.has(row.id)) {
              continue;
            }
            map.set(row.id, row);
          }
          for (const row of hydrated) {
            if (
              (messageDeletedAtRef.current.get(row.id) ?? 0) >= dmFetchStartedAt
            ) {
              continue;
            }
            map.set(row.id, keepNewerEdit(map.get(row.id), row));
          }
          return [...map.values()].sort(
            (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
          );
        })();
        const stubbedDm = await stubGoneReplyParents(mergedDm, "dm_messages");
        if (
          !cancelled &&
          conversationRef.current === conversationId &&
          !dmConversationUnavailableRef.current &&
          dmRequestAtRecover === dmMessagesRequest.current
        ) {
          setDmMessages((prev) =>
            mergeLiveTimelineRows(
              stubbedDm,
              prev,
              dmFetchStartedAt,
              false,
              messageDeletedAtRef.current,
            ),
          );
          setDmHasMore((prevHasMore) => {
            if (coversAllDm || hydrated.length === 0) return hasMore;
            const oldestRecovered = hydrated.reduce(
              (min, row) => Math.min(min, Date.parse(row.created_at)),
              Infinity,
            );
            const keptOlder = dmMessagesRef.current.some(
              (row) => Date.parse(row.created_at) < oldestRecovered,
            );
            return keptOlder ? prevHasMore : hasMore;
          });
          setLoadingDmMessages(false);
        } else if (
          !cancelled &&
          conversationRef.current === conversationId &&
          dmRequestAtRecover === dmMessagesRequest.current
        ) {
          setLoadingDmMessages(false);
        }
        const ids = [
          ...new Set([
            ...hydrated.map((row) => row.id),
            ...dmMessagesRef.current
              .map((row) => row.id)
              .filter((id) => !id.startsWith("temp-")),
          ]),
        ];
        if (ids.length > 0) {
          const reactionRows = await loadReactionsByMessageIds(
            "dm_message_reactions",
            ids,
          );
          if (
            !cancelled &&
            reactionRows &&
            conversationRef.current === conversationId
          ) {
            setReactions((prev) =>
              mergeReactionSnapshot(
                prev,
                new Set(ids),
                reactionRows as Reaction[],
                dmFetchStartedAt,
                reactionMutatedAtRef.current,
                reactionDeletedAtRef.current,
              ),
            );
          }
        }
      }
    }
    void recover();
    return () => {
      cancelled = true;
    };
  }, [reconnectTick, activeChannelId, activeConversationId, previewMode]);

  useEffect(() => {
    if (!dmMode || !dmOtherId || !user) {
      setDmIgnoredByThem(false);
      return;
    }
    let cancelled = false;
    setDmIgnoredByThem(null);
    const viewerId = user.id;
    const peerId = dmOtherId;
    async function refreshIgnoredByThem() {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("are_users_ignored", {
        a: viewerId,
        b: peerId,
      });
      if (cancelled) return;
      // Fail closed while the check is unknown.
      if (error) {
        // Keep the last known flag. A failed check is not a real ignore.
        return;
      }
      setDmIgnoredByThem(Boolean(data) && !isIgnored(peerId));
    }
    void refreshIgnoredByThem();
    const poll = window.setInterval(() => {
      void refreshIgnoredByThem();
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [dmMode, dmOtherId, user, isIgnored]);

  useEffect(() => {
    if (!dmMode || !dmOtherId) return;
    if (!dmInboundIgnored && dmIgnoredByThem !== true) return;
    setError("This conversation isn't accepting messages.");
    navigate(messengerHomePath(), "replace");
  }, [dmMode, dmOtherId, dmInboundIgnored, dmIgnoredByThem, navigate]);

  useEffect(() => {
    if (!dmMode || !dmOtherId || dmBlocked || dmIgnored || !user) {
      setDmBlockedByThem(false);
      return;
    }
    setDmBlockedByThem(null);
    let cancelled = false;
    async function refreshBlockedByThem() {
      const requestId = ++dmBlockedByThemRequest.current;
      const { blockedByThem, error } = await loadIsBlockedBy(dmOtherId!);
      if (cancelled || requestId !== dmBlockedByThemRequest.current) return;
      // Fail closed: keep prior flag (or null) on RPC error.
      if (error) return;
      setDmBlockedByThem(blockedByThem);
    }
    void refreshBlockedByThem();
    const supabase = createClient();
    const channel = supabase
      .channel(`blocked-by-them:${user.id}:${dmOtherId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "blocked_users",
          filter: `blocked_id=eq.${user.id}`,
        },
        () => {
          void refreshBlockedByThem();
        },
      )
      .subscribe();
    // Backup when realtime is delayed; primary path is postgres_changes above.
    const poll = window.setInterval(() => {
      void refreshBlockedByThem();
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [dmMode, dmOtherId, dmBlocked, dmIgnored, user]);

  useEffect(() => {
    if (wantsPreview || previewMode) return;
    const query = searchParams.toString();
    rememberMessengerPath(query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchParams, wantsPreview, previewMode]);

  useEffect(() => {
    const tab = searchParams.get("friends");
    if (
      tab !== "add" &&
      tab !== "pending" &&
      tab !== "friends" &&
      tab !== "online" &&
      tab !== "blocked" &&
      tab !== "ignored"
    ) {
      return;
    }
    profileUi?.openFriends(tab);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("friends");
    const qs = next.toString();
    navigate(qs ? `${pathname}?${qs}` : pathname, "replace");
  }, [searchParams, profileUi, navigate, pathname]);

  useEffect(() => {
    setMobileListOpen(false);
  }, [pathname, searchParams, activeChannelId, activeConversationId]);

  useEffect(() => {
    const closeSheets = () => {
      setMobileListOpen(false);
      if (!desktopLists) {
        setMembersOpen(false);
        setVoiceChatOpen(false);
      }
    };
    window.addEventListener(CLOSE_PHONE_SHEET_EVENT, closeSheets);
    return () => window.removeEventListener(CLOSE_PHONE_SHEET_EVENT, closeSheets);
  }, [desktopLists]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const onChange = () => {
      if (mq.matches) setMobileListOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => {
      const desktop = mq.matches;
      setDesktopLists(desktop);
      if (desktop) {
        setMembersOpen(desktopMembersPrefRef.current);
      } else {
        setMembersOpen(false);
        setVoiceChatOpen(false);
      }
    };
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // History navigation keeps this shell mounted. Close sheets and modals that
  // would otherwise cover the next channel or submit against the new target.
  useEffect(() => {
    setInviteOpen(false);
    setCreateChannelOpen(false);
    setCreateCategoryOpen(false);
    setCreateOpen(false);
    setGroupDmOpen(false);
    setPollOpen(false);
    setEditChannelId(null);
    setSettingsOpen(false);
    setLeaveOpen(false);
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    setMembersOpen(false);
    setVoiceChatOpen(false);
  }, [pathname, activeServerId, activeChannelId, activeConversationId]);

  useEffect(() => {
    if (!authLoading) {
      setAuthTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setAuthTimedOut(true), 4000);
    return () => window.clearTimeout(timer);
  }, [authLoading]);

  useEffect(() => {
    const prevScope = scopeRef.current;
    if (prevScope === scope) return;
    if (!draftsByScopeRef.current.has(prevScope)) {
      const current = draftRef.current;
      draftsByScopeRef.current.set(
        prevScope,
        current ? expandedDraftRef.current || current : "",
      );
    }
    if (!filesByScopeRef.current.has(prevScope)) {
      filesByScopeRef.current.set(prevScope, pendingFilesRef.current);
    }
    scopeRef.current = scope;
    sendRequest.current += 1;
    sendLock.current += 1;
    sendingRef.current = false;
    setSending(false);
    miniHeldSendRef.current = false;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    if (userIdRef.current) {
      mergeMiniCacheIntoScopeMaps(
        userIdRef.current,
        draftsByScopeRef.current,
        filesByScopeRef.current,
        repliesByScopeRef.current,
      );
    }
    const inflight = userIdRef.current
      ? miniInflightSends.get(userIdRef.current)
      : undefined;
    const inflightHere = inflight?.scope === scope;
    setDraft(inflightHere ? "" : (draftsByScopeRef.current.get(scope) ?? ""));
    expandedDraftRef.current = inflightHere
      ? ""
      : (draftsByScopeRef.current.get(scope) ?? "");
    const restoredReply = inflightHere
      ? null
      : (repliesByScopeRef.current.get(scope) ?? null);
    setReplyTo(restoredReply?.replyTo ?? null);
    setReplyPing(restoredReply?.replyPing ?? true);
    const restoredFiles = inflightHere
      ? []
      : (filesByScopeRef.current.get(scope) ?? []);
    filesByScopeRef.current.delete(scope);
    pendingFilesRef.current = restoredFiles;
    setPendingFiles(restoredFiles);
    if (inflightHere) {
      miniHeldSendRef.current = true;
      sendingRef.current = true;
      setSending(true);
    }
    const failed = failedComposerByScopeRef.current.get(scope);
    if (
      !inflightHere &&
      failed &&
      !(draftsByScopeRef.current.get(scope) ?? "") &&
      restoredFiles.length === 0
    ) {
      setDraft(failed.draft);
      expandedDraftRef.current = failed.draft;
      pendingFilesRef.current = failed.files;
      setPendingFiles(failed.files);
    }
    setSearchQuery("");
    setSearchOpen(false);
    setPinsOpen(false);
    setPinnedExtra([]);
    // Preserve pending jumpTarget when leaving a thread to jump to its parent channel.
    const prevBase = prevScope.slice(0, prevScope.lastIndexOf(":"));
    const nextBase = scope.slice(0, scope.lastIndexOf(":"));
    const leavingThreadToSameMain =
      prevBase === nextBase &&
      !prevScope.endsWith(":main") &&
      scope.endsWith(":main");
    const enteringThreadFromSameMain =
      prevBase === nextBase &&
      prevScope.endsWith(":main") &&
      !scope.endsWith(":main");
    if (!leavingThreadToSameMain && !enteringThreadFromSameMain) {
      setJumpTarget(null);
    }
  }, [scope]);

  // Prevent browser default navigation when dropping a file outside the composer.
  useEffect(() => {
    const isFileDrag = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onDragOver = (e: DragEvent) => {
      if (isFileDrag(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (isFileDrag(e)) e.preventDefault();
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const loadServers = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user) {
      setServers([]);
      setLoadingServers(false);
      return;
    }
    const request = ++serversRequest.current;
    const membershipEpoch = membershipEpochRef.current;
    if (!opts?.silent) setLoadingServers(true);
    const { loadMyServerIds, loadServersByIds } = await import(
      "@/lib/messenger/membership"
    );
    let { serverIds, error: memberError } = await loadMyServerIds(
      user.id,
      membershipEpoch,
    );
    serverIds = serverIds.filter((id) => !leftServerIdsRef.current.has(id));

    if (serversRequest.current !== request) return;
    // A membership GET that started before invite join can miss the new row.
    if (
      !memberError &&
      routeServerRef.current &&
      !serverIds.includes(routeServerRef.current)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (serversRequest.current !== request) return;
      ({ serverIds, error: memberError } = await loadMyServerIds(
        user.id,
        membershipEpoch,
      ));
      serverIds = serverIds.filter((id) => !leftServerIdsRef.current.has(id));
      if (serversRequest.current !== request) return;
    }
    if (memberError) {
      setError(memberError);
      if (!opts?.silent) setServers([]);
      setLoadingServers(false);
      if (routeServerRef.current) {
        setLoadedServerId(routeServerRef.current);
      }
      setLoadingChannels(false);
      return;
    }

    const previewInUrl =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("preview") === "1";
    if (serverIds.length === 0) {
      setServers([]);
      setLoadingServers(false);
      // Discover preview uses the real server URL without membership.
      if (
        paneRef.current === "server" &&
        !previewModeRef.current &&
        !previewInUrl
      ) {
        navigate(messengerHomePath(), "replace");
      }
      return;
    }

    const { servers: next, error: serversError } =
      await loadServersByIds(serverIds);

    if (serversRequest.current !== request) return;
    if (serversError) {
      setError(serversError);
      if (!opts?.silent) setServers([]);
      if (routeServerRef.current) {
        setLoadedServerId(routeServerRef.current);
      }
      setLoadingChannels(false);
    } else {
      setServers(next);
      if (
        paneRef.current === "server" &&
        routeServerRef.current &&
        !next.some((server) => server.id === routeServerRef.current) &&
        !previewModeRef.current &&
        !previewInUrl
      ) {
        navigate(messengerHomePath(), "replace");
      }
    }
    setLoadingServers(false);
  }, [user, navigate]);

  useEffect(() => {
    void loadServers();
  }, [loadServers]);

  // Missed kick/leave while the tab was hidden must drop the server rail.
  useEffect(() => {
    if (reconnectTick === 0) return;
    void loadServers({ silent: true });
  }, [reconnectTick, loadServers]);

  useEffect(() => {
    if (!user) {
      setCustomEmojis([]);
      return;
    }
    // Wait for server list, then defer emoji catalog — not needed for first paint.
    const serverIds = servers.map((server) => server.id);
    if (serverIds.length === 0) {
      if (!loadingServers) setCustomEmojis([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const supabase = createClient();
        const { data, error: emojiError } = await supabase
          .from("server_emojis")
          .select("*")
          .in("server_id", serverIds)
          .order("name", { ascending: true });
        if (cancelled) return;
        if (emojiError) {
          return;
        }
        setCustomEmojis((data as ServerEmoji[]) ?? []);
      })();
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [user, servers, loadingServers]);

  useEffect(() => {
    seedEmojiCache(customEmojis);
  }, [customEmojis]);

  useEffect(() => {
    const pollTexts = (
      rows: { message_kind?: string | null; poll?: unknown }[],
    ) =>
      rows.flatMap((message) => {
        if (
          message.message_kind !== "poll" ||
          !message.poll ||
          typeof message.poll !== "object" ||
          Array.isArray(message.poll)
        ) {
          return [];
        }
        const raw = message.poll as { question?: unknown; options?: unknown };
        const texts: string[] = [];
        if (typeof raw.question === "string") texts.push(raw.question);
        if (Array.isArray(raw.options)) {
          for (const option of raw.options) {
            if (typeof option === "string") texts.push(option);
          }
        }
        return texts;
      });
    const ids = collectCustomEmojiIds(
      ...messages.map((message) => message.content),
      ...dmMessages.map((message) => message.content),
      ...pinnedExtra.map((message) => message.content),
      ...searchExtraHits.map((message) => message.content),
      ...(openThreadStarter ? [openThreadStarter.content] : []),
      ...pollTexts(messages),
      ...pollTexts(dmMessages),
      ...pollTexts(pinnedExtra),
      ...pollTexts(searchExtraHits),
      ...(openThreadStarter ? pollTexts([openThreadStarter]) : []),
      ...reactions.map((reaction) => reaction.emoji),
    );
    const known = new Set<string>();
    for (const emoji of customEmojis) known.add(emoji.id);
    for (const emoji of emojiExtras) known.add(emoji.id);
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length === 0) return;
    let cancelled = false;
    void resolveServerEmojisByIds(missing).then((rows) => {
      if (cancelled || rows.length === 0) return;
      setEmojiExtras((prev) => {
        const map = new Map(prev.map((emoji) => [emoji.id, emoji]));
        for (const row of rows) map.set(row.id, row);
        return [...map.values()];
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    messages,
    dmMessages,
    pinnedExtra,
    searchExtraHits,
    openThreadStarter,
    reactions,
    customEmojis,
    emojiExtras,
  ]);

  const refreshThreads = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user) {
      setThreads([]);
      setLoadingThreads(false);
      setDmThreadsReady(false);
      return;
    }
    const requestId = ++threadsRequest.current;
    const fetchStartedAt = Date.now();
    const silent = opts?.silent === true;
    // Only flash "Loading…" on the first/empty load — never when updating previews.
    if (!silent) setLoadingThreads(true);
    try {
      const supabase = createClient();
      const { data: mine, error: mineError } = await supabase
        .from("dm_participants")
        .select("conversation_id, hidden")
        .eq("user_id", user.id)
        .eq("hidden", false);
      if (requestId !== threadsRequest.current) return;
      if (mineError) {
        setError(mineError.message);
        if (!silent) {
          window.setTimeout(() => {
            if (threadsRequest.current === requestId) void refreshThreads();
          }, 600);
        }
        return;
      }
      const ids = (mine ?? []).map((row) => row.conversation_id);
      if (ids.length === 0) {
        setThreads([]);
        setDmThreadsReady(true);
        return;
      }
      const { data: parts, error: partsError } = await supabase
        .from("dm_participants")
        .select("*")
        .in("conversation_id", ids);
      if (partsError || !parts) {
        if (partsError) setError(partsError.message);
        if (!silent) {
          window.setTimeout(() => {
            if (threadsRequest.current === requestId) void refreshThreads();
          }, 600);
        }
        return;
      }
      const { data: convos, error: convosError } = await supabase
        .from("dm_conversations")
        .select("id, name, is_group")
        .in("id", ids);
      if (convosError || !convos) {
        if (convosError) setError(convosError.message);
        if (!silent) {
          window.setTimeout(() => {
            if (threadsRequest.current === requestId) void refreshThreads();
          }, 600);
        }
        return;
      }
      const convoById = new Map(convos.map((row) => [row.id, row]));
      const others = parts.filter((row) => row.user_id !== user.id);
      const profiles = await loadProfiles(others.map((row) => row.user_id));
      const profileMap = new Map(profiles.map((item) => [item.id, item]));
      setDmUsernamesById((prev) => {
        const next = { ...prev };
        for (const item of profiles) {
          if (item.username) next[item.id] = item.username;
        }
        return next;
      });
      const byConvo = new Map<string, typeof others>();
      for (const part of others) {
        const list = byConvo.get(part.conversation_id) ?? [];
        list.push(part);
        byConvo.set(part.conversation_id, list);
      }
      // Single RPC instead of N last-message REST calls.
      const lastByConvo = new Map<
        string,
        {
          content: string | null;
          created_at: string;
          user_id: string;
          is_system: boolean;
        } | null
      >();
      const { data: lastRows, error: lastError } = await supabase.rpc(
        "get_dm_last_messages",
        {
          convo_ids: ids,
        },
      );
      if (lastError) {
        setError(lastError.message);
        if (!silent) {
          window.setTimeout(() => {
            if (threadsRequest.current === requestId) void refreshThreads();
          }, 600);
        }
        return;
      }
      for (const row of lastRows ?? []) {
        lastByConvo.set(row.conversation_id, {
          content: row.content,
          created_at: row.created_at,
          user_id: row.user_id,
          is_system: !!row.is_system,
        });
      }
      for (const conversationId of ids) {
        if (!lastByConvo.has(conversationId)) {
          lastByConvo.set(conversationId, null);
        }
      }
      const fetched: DmThread[] = [];
      for (const conversationId of ids) {
        const convo = convoById.get(conversationId);
        const participants = byConvo.get(conversationId) ?? [];
        const last = lastByConvo.get(conversationId) ?? null;
        if (convo?.is_group) {
          const names = participants
            .map((part) => profileMap.get(part.user_id)?.username ?? "Unknown")
            .filter(Boolean);
          const label =
            convo.name?.trim() ||
            names.slice(0, 3).join(", ") ||
            "Group DM";
          const first = participants[0];
          const firstProfile = first ? profileMap.get(first.user_id) : null;
          fetched.push({
            id: conversationId,
            otherUserId: first?.user_id ?? conversationId,
            username: label,
            avatar_url: firstProfile?.avatar_url ?? null,
            status: "offline",
            last_seen_at: null,
            status_text: null,
            preview:
            last?.user_id &&
            (blockedIdsRef.current.includes(last.user_id) ||
              ignoredIdsRef.current.includes(last.user_id) ||
              inboundBlockedIdsRef.current.includes(last.user_id))
              ? null
              : previewMissedCallContent(last?.content, {
                  currentUserId: user.id,
                  messageUserId: last?.user_id,
                  isSystem: last?.is_system,
                }),
            previewAt:
              last?.user_id &&
              (blockedIdsRef.current.includes(last.user_id) ||
                ignoredIdsRef.current.includes(last.user_id) ||
                inboundBlockedIdsRef.current.includes(last.user_id))
                ? null
                : (last?.created_at ?? null),
            isGroup: true,
            groupName: convo.name,
            participantIds: participants.map((part) => part.user_id),
          });
          continue;
        }
        const part = participants[0];
        // Blocked peers are hidden by RLS — never substitute conversationId.
        if (!part?.user_id) continue;
        const other = profileMap.get(part.user_id);
        const hidePeerPreview =
          !!last?.user_id &&
          (blockedIdsRef.current.includes(last.user_id) ||
            ignoredIdsRef.current.includes(last.user_id) ||
            inboundBlockedIdsRef.current.includes(last.user_id) ||
            inboundIgnoredIdsRef.current.includes(part.user_id));
        fetched.push({
          id: conversationId,
          otherUserId: part.user_id,
          username: other?.username ?? "Unknown",
          avatar_url: other?.avatar_url ?? null,
          status: other?.status ?? "offline",
          last_seen_at: other?.last_seen_at ?? null,
          status_text: other?.status_text ?? null,
          preview: hidePeerPreview
            ? null
            : previewMissedCallContent(last?.content, {
                currentUserId: user.id,
                messageUserId: last?.user_id,
                isSystem: last?.is_system,
              }),
          previewAt: hidePeerPreview ? null : (last?.created_at ?? null),
          isGroup: false,
        });
      }
      fetched.sort((a, b) => compareDmThreads(a, b));
      if (requestId !== threadsRequest.current) return;
      // Reuse prior thread objects when unchanged so the sidebar doesn't remount rows.
      setThreads((prev) => {
        const prevById = new Map(prev.map((thread) => [thread.id, thread]));
        return fetched.map((thread) => {
          const old = prevById.get(thread.id);
          const sameParticipants =
            (old?.participantIds ?? []).slice().sort().join(",") ===
            (thread.participantIds ?? []).slice().sort().join(",");
          if (
            old &&
            old.otherUserId === thread.otherUserId &&
            old.username === thread.username &&
            old.avatar_url === thread.avatar_url &&
            old.preview === thread.preview &&
            old.previewAt === thread.previewAt &&
            old.status === thread.status &&
            old.last_seen_at === thread.last_seen_at &&
            old.status_text === thread.status_text &&
            old.isGroup === thread.isGroup &&
            old.groupName === thread.groupName &&
            sameParticipants
          ) {
            return old;
          }
          // A live insert during this fetch must not snap back to the older RPC preview.
          if (
            old?.previewAt &&
            Date.parse(old.previewAt) >= fetchStartedAt - 1000 &&
            (!thread.previewAt ||
              Date.parse(old.previewAt) > Date.parse(thread.previewAt))
          ) {
            return {
              ...thread,
              preview: old.preview,
              previewAt: old.previewAt,
              status: old.status,
              last_seen_at: old.last_seen_at,
              status_text: old.status_text,
            };
          }
          // Keep live presence fields from the existing row when only preview changed.
          if (old && old.otherUserId === thread.otherUserId && !thread.isGroup) {
            return {
              ...thread,
              status: old.status,
              last_seen_at: old.last_seen_at,
              status_text: old.status_text,
              username: old.username || thread.username,
              avatar_url: old.avatar_url ?? thread.avatar_url,
            };
          }
          return thread;
        });
      });
      setDmThreadsReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load DMs");
      if (!silent) {
        window.setTimeout(() => {
          if (threadsRequest.current === requestId) void refreshThreads();
        }, 600);
      }
    } finally {
      if (!silent) setLoadingThreads(false);
    }
  }, [user]);

  useEffect(() => {
    setDmThreadsReady(false);
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      setThreads([]);
      setLoadingThreads(false);
      setDmThreadsReady(false);
      return;
    }
    void refreshThreads();
  }, [user, refreshThreads, blockedIds, ignoredIds, inboundBlockedIds, inboundIgnoredIds]);

  // Realtime gaps drop inbox inserts. Remounting the subscription does not
  // replay them, so refill previews and unread after reconnect or resubscribe.
  useEffect(() => {
    if (!user) return;
    if (reconnectTick === 0 && realtimeEpoch === 0) return;
    void refreshThreads({ silent: true });
  }, [user, refreshThreads, reconnectTick, realtimeEpoch]);

  // Keep the DM list live without remounting people on every message.
  useEffect(() => {
    if (!user) return;
    const uid = user.id;
    const supabase = createClient();

    function patchThreadPreview(row: {
      conversation_id?: string;
      content?: string | null;
      created_at?: string | null;
      user_id?: string | null;
      is_system?: boolean | null;
    }) {
      const conversationId = row.conversation_id;
      if (!conversationId) return;
      let known = false;
      setThreads((prev) => {
        known = prev.some((thread) => thread.id === conversationId);
        if (!known) return prev;
        const nextPreview = previewMissedCallContent(row.content, {
          currentUserId: uid,
          messageUserId: row.user_id,
          isSystem: row.is_system,
        });
        const nextAt = row.created_at ?? null;
        // Skip only when this exact activity is already reflected AND the thread
        // is already sorted to the top (avoids dropping a needed re-order).
        const current = prev.find((thread) => thread.id === conversationId);
        if (
          current &&
          current.preview === nextPreview &&
          current.previewAt === nextAt &&
          prev[0]?.id === conversationId
        ) {
          return prev;
        }
        return prev
          .map((thread) =>
            thread.id === conversationId
              ? {
                  ...thread,
                  preview: nextPreview ?? thread.preview,
                  previewAt: nextAt ?? thread.previewAt,
                }
              : thread,
          )
          .sort((a, b) => compareDmThreads(a, b));
      });
      // Hidden / new conversation: pull the full inbox quietly.
      if (!known) {
        void refreshThreads({ silent: true });
      }
    }

    const channel = supabase
      .channel(`dm-inbox:${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_messages" },
        (payload) => {
          const row = payload.new as {
            conversation_id?: string;
            content?: string | null;
            created_at?: string | null;
            user_id?: string | null;
            is_system?: boolean | null;
          };
          const listsReady =
            relationListsReadyRef.current && inboundReadyRef.current;
          const threadForHide = row.conversation_id
            ? threadsRef.current.find((t) => t.id === row.conversation_id)
            : undefined;
          const hiddenSender =
            !listsReady ||
            (!!row.user_id &&
              (blockedIdsRef.current.includes(row.user_id) ||
                ignoredIdsRef.current.includes(row.user_id) ||
                inboundBlockedIdsRef.current.includes(row.user_id) ||
                (!!threadForHide &&
                  !threadForHide.isGroup &&
                  inboundIgnoredIdsRef.current.includes(row.user_id))));
          // Still refresh inbox for new threads; skip preview/unread for hidden senders.
          if (!hiddenSender) {
            patchThreadPreview({
              ...row,
              is_system: row.is_system,
            });
          } else if (
            row.conversation_id &&
            !threadsRef.current.some((t) => t.id === row.conversation_id)
          ) {
            void refreshThreads({ silent: true });
          }
          if (
            !hiddenSender &&
            !row.is_system &&
            row.conversation_id &&
            row.created_at &&
            row.user_id &&
            row.user_id !== uid &&
            (row.conversation_id !== conversationRef.current ||
              miniMinimizedRef.current)
          ) {
            const thread = threadsRef.current.find(
              (t) => t.id === row.conversation_id,
            );
            // Unknown conversations may be groups. Wait for the unread summary
            // instead of painting a missing inbox row as a 1:1.
            if (thread) {
              unreadFeed?.noteDmActivity(row.conversation_id, row.created_at, {
                title: thread.groupName || thread.username || undefined,
                avatarUrl: thread.isGroup ? null : (thread.avatar_url ?? null),
                isGroup: !!thread.isGroup,
                groupName: thread.groupName ?? null,
              });
            }
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "dm_participants",
        },
        () => {
          void refreshThreads({ silent: true });
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "dm_messages" },
        () => {
          void refreshThreads({ silent: true });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "dm_messages" },
        () => {
          void refreshThreads({ silent: true });
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    const unsubLocal = subscribeDmInboxChanged(() => {
      void refreshThreads({ silent: true });
    });
    return () => {
      unsubLocal();
      void supabase.removeChannel(channel);
    };
  }, [user, refreshThreads, unreadFeed, realtimeEpoch]);

  const waitForRelationLists = useCallback(async () => {
    if (relationListsReadyRef.current && inboundReadyRef.current) return true;
    const started = Date.now();
    while (Date.now() - started < 4000) {
      if (relationListsReadyRef.current && inboundReadyRef.current) return true;
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    return relationListsReadyRef.current && inboundReadyRef.current;
  }, []);

  const openDm = useCallback(
    async (otherUserId: string) => {
      if (!user || otherUserId === user.id) return null;
      if (!(await waitForRelationLists())) {
        setError("Checking conversation…");
        return null;
      }
      if (isBlocked(otherUserId)) {
        setError("You blocked this user. Unblock them to send messages.");
        return null;
      }
      if (isIgnored(otherUserId)) {
        setError("Unignore them to message them.");
        return null;
      }
      const { blockedByThem, error: blockedByError } =
        await readBlockedBy(otherUserId);
      if (blockedByError) {
        setError("Could not check this conversation.");
        return null;
      }
      if (blockedByThem) {
        setError("This user has blocked you.");
        return null;
      }
      const { ignored: ignoredEither, error: ignoreError } =
        await readIgnoredEither(user.id, otherUserId);
      if (ignoreError) {
        setError(ignoreError);
        return null;
      }
      if (ignoredEither) {
        setError("This conversation isn't accepting messages.");
        return null;
      }
      const existing = dmLocks.current.get(otherUserId);
      if (existing) return existing;

      const promise = (async () => {
        const supabase = createClient();
        const { data: mine, error: mineError } = await supabase
          .from("dm_participants")
          .select("conversation_id, hidden")
          .eq("user_id", user.id);
        if (mineError) {
          setError(mineError.message);
          return null;
        }
        const mineIds = new Set((mine ?? []).map((row) => row.conversation_id));
        const { data: theirs, error: theirsError } = await supabase
          .from("dm_participants")
          .select("conversation_id")
          .eq("user_id", otherUserId);
        if (theirsError) {
          setError(theirsError.message);
          return null;
        }
        // Prefer a true 1:1 conversation — never open a shared group DM as a DM.
        const sharedIds = (theirs ?? [])
          .map((row) => row.conversation_id)
          .filter((id) => mineIds.has(id));
        if (sharedIds.length > 0) {
          const { data: convos } = await supabase
            .from("dm_conversations")
            .select("id, is_group")
            .in("id", sharedIds);
          const oneToOne = (convos ?? []).find((row) => !row.is_group);
          if (oneToOne) {
            await supabase
              .from("dm_participants")
              .update({ hidden: false })
              .eq("conversation_id", oneToOne.id)
              .eq("user_id", user.id);
            await refreshThreads();
            return oneToOne.id;
          }
        }

        // Definer RPC creates both seats — never self-join an arbitrary convo.
        const { data: ensuredId, error: ensureError } = await supabase.rpc(
          "ensure_dm_conversation",
          { other_user_id: otherUserId },
        );
        if (ensureError || !ensuredId) {
          setError(
            friendlyBlockDmMessage(ensureError?.message) ??
              ensureError?.message ??
              "Could not start a conversation.",
          );
          return null;
        }
        const convo = { id: ensuredId as string };
        await refreshThreads();
        return convo.id;
      })().finally(() => {
        dmLocks.current.delete(otherUserId);
      });

      dmLocks.current.set(otherUserId, promise);
      return promise;
    },
    [user, refreshThreads, isBlocked, isIgnored, waitForRelationLists],
  );

  const unhideOwnDm = useCallback(
    async (conversationId: string) => {
      if (!user) return false;
      const supabase = createClient();
      const { data: mine, error: mineError } = await supabase
        .from("dm_participants")
        .select("hidden")
        .eq("user_id", user.id)
        .eq("conversation_id", conversationId)
        .maybeSingle();
      if (mineError || !mine) return false;
      if (mine.hidden) {
        const { data: updated, error: updateError } = await supabase
          .from("dm_participants")
          .update({ hidden: false })
          .eq("user_id", user.id)
          .eq("conversation_id", conversationId)
          .select("conversation_id, hidden");
        if (updateError || !updated?.length || updated[0]?.hidden) {
          return false;
        }
      }
      await refreshThreads();
      return true;
    },
    [user, refreshThreads],
  );

  useEffect(() => {
    if (!relationListsReady || !inboundReady) return;
    void unreadFeedRef.current?.refresh();
  }, [relationListsReady, inboundReady, inboundIgnoredIds]);

  useEffect(() => {
    if (!user || pane !== "home" || !activeConversationId) return;
    if (!relationListsReady || !inboundReady) return;
    let cancelled = false;
    void (async () => {
      const supabase = createClient();
      const { data: mine } = await supabase
        .from("dm_participants")
        .select("conversation_id")
        .eq("user_id", user.id)
        .eq("conversation_id", activeConversationId)
        .maybeSingle();
      if (cancelled || !mine) return;
      let convo: { is_group: boolean } | null = null;
      let convoError: { message: string } | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const result = await supabase
          .from("dm_conversations")
          .select("is_group")
          .eq("id", activeConversationId)
          .maybeSingle();
        convo = result.data;
        convoError = result.error;
        if (!convoError && convo) break;
        await new Promise((resolve) =>
          window.setTimeout(resolve, 250 * (attempt + 1)),
        );
        if (cancelled) return;
      }
      if (cancelled) return;
      if (convoError || !convo) return;
      if (convo.is_group) {
        const unhidden = await unhideOwnDm(activeConversationId);
        if (!unhidden) {
          setError("This conversation is unavailable.");
          navigate(messengerHomePath(), "replace");
        }
        return;
      }
      const { data: peers } = await supabase
        .from("dm_participants")
        .select("user_id")
        .eq("conversation_id", activeConversationId)
        .neq("user_id", user.id);
      if (cancelled || !peers) return;
      if (peers.length !== 1) {
        setError("This conversation is unavailable.");
        navigate(messengerHomePath(), "replace");
        return;
      }
      const otherId = peers[0]?.user_id;
      if (!otherId) return;
      if (isBlocked(otherId) || isIgnored(otherId)) {
        setError(
          isBlocked(otherId)
            ? "You blocked this user. Unblock them to send messages."
            : "You ignored this user. Unignore them to message them.",
        );
        navigate(messengerHomePath(), "replace");
        return;
      }
      if (inboundIgnoredIdsRef.current.includes(otherId)) {
        setError("This conversation isn't accepting messages.");
        navigate(messengerHomePath(), "replace");
        return;
      }
      const { blockedByThem, error: blockedByError } =
        await readBlockedBy(otherId);
      if (cancelled) return;
      if (blockedByError) {
        setError("Could not check this conversation.");
        return;
      }
      if (blockedByThem) {
        setError("This user has blocked you.");
        navigate(messengerHomePath(), "replace");
        return;
      }
      const { ignored: ignoredEither, error: ignoreError } =
        await readIgnoredEither(user.id, otherId);
      if (cancelled) return;
      if (ignoreError) {
        setError(ignoreError);
        return;
      }
      if (ignoredEither) {
        setError("This conversation isn't accepting messages.");
        navigate(messengerHomePath(), "replace");
        return;
      }
      const unhidden = await unhideOwnDm(activeConversationId);
      if (cancelled) return;
      if (!unhidden) {
        setError("This conversation is unavailable.");
        navigate(messengerHomePath(), "replace");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    user,
    pane,
    activeConversationId,
    isBlocked,
    isIgnored,
    navigate,
    refreshThreads,
    unhideOwnDm,
    relationListsReady,
    inboundReady,
    inboundIgnoredIds,
  ]);

  useEffect(() => {
    if (!user || !dmParam || pane !== "home") return;
    if (!relationListsReady || !inboundReady) return;
    let cancelled = false;
    void (async () => {
      // ?dm= may be a user id (profile CTA) or an existing conversation id.
      const supabase = createClient();
      const { data: asConvo } = await supabase
        .from("dm_participants")
        .select("conversation_id")
        .eq("user_id", user.id)
        .eq("conversation_id", dmParam)
        .maybeSingle();
      if (cancelled) return;
      if (asConvo?.conversation_id) {
        let convo: { is_group: boolean } | null = null;
        let convoError: { message: string } | null = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const result = await supabase
            .from("dm_conversations")
            .select("is_group")
            .eq("id", asConvo.conversation_id)
            .maybeSingle();
          convo = result.data;
          convoError = result.error;
          if (!convoError && convo) break;
          await new Promise((resolve) =>
            window.setTimeout(resolve, 250 * (attempt + 1)),
          );
          if (cancelled) return;
        }
        if (cancelled) return;
        if (convoError || !convo) return;
        if (convo.is_group) {
          await unhideOwnDm(asConvo.conversation_id);
          if (cancelled) return;
          navigate(messengerDmPath(asConvo.conversation_id), "replace");
          return;
        }
        // Mirror openDm guards before landing on an existing 1:1 thread.
        const { data: peers } = await supabase
          .from("dm_participants")
          .select("user_id")
          .eq("conversation_id", asConvo.conversation_id)
          .neq("user_id", user.id);
        const otherId = peers?.length === 1 ? peers[0]?.user_id : null;
        if (!otherId) {
          setError("This conversation is unavailable.");
          navigate(messengerHomePath(), "replace");
          return;
        }
        if (otherId) {
          if (isBlocked(otherId) || isIgnored(otherId)) {
            setError(
              isBlocked(otherId)
                ? "You blocked this user. Unblock them to send messages."
                : "You ignored this user. Unignore them to message them.",
            );
            navigate(messengerHomePath(), "replace");
            return;
          }
          if (inboundIgnoredIdsRef.current.includes(otherId)) {
            setError("This conversation isn't accepting messages.");
            navigate(messengerHomePath(), "replace");
            return;
          }
          const { blockedByThem, error: blockedByError } =
            await readBlockedBy(otherId);
          if (cancelled) return;
          if (blockedByError) {
            setError("Could not check this conversation.");
            return;
          }
          if (blockedByThem) {
            setError("This user has blocked you.");
            navigate(messengerHomePath(), "replace");
            return;
          }
          const { ignored: ignoredEither, error: ignoreError } =
            await readIgnoredEither(user.id, otherId);
          if (cancelled) return;
          if (ignoreError) {
            setError(ignoreError);
            return;
          }
          if (ignoredEither) {
            setError("This conversation isn't accepting messages.");
            navigate(messengerHomePath(), "replace");
            return;
          }
        }
        if (cancelled) return;
        await unhideOwnDm(asConvo.conversation_id);
        if (cancelled) return;
        navigate(messengerDmPath(asConvo.conversation_id), "replace");
        return;
      }
      const id = await openDm(dmParam);
      if (!cancelled && id) navigate(messengerDmPath(id), "replace");
    })();
    return () => {
      cancelled = true;
    };
  }, [user, dmParam, pane, openDm, navigate, isBlocked, isIgnored, unhideOwnDm, relationListsReady, inboundReady, inboundIgnoredIds]);

  useEffect(() => {
    if (!user || !dmMode || !activeConversationId || !dmThreadsReady) {
      setDmMissingThreadState("idle");
      return;
    }
    if (activeThread) {
      setDmMissingThreadState("idle");
      return;
    }
    let cancelled = false;
    setDmMissingThreadState("checking");
    void (async () => {
      const supabase = createClient();
      const { data: mine, error: mineError } = await supabase
        .from("dm_participants")
        .select("conversation_id, hidden")
        .eq("user_id", user.id)
        .eq("conversation_id", activeConversationId)
        .maybeSingle();
      if (cancelled) return;
      if (mineError || !mine) {
        setDmMissingThreadState("unavailable");
        return;
      }
      const { data: convo, error: convoError } = await supabase
        .from("dm_conversations")
        .select("id, is_group")
        .eq("id", activeConversationId)
        .maybeSingle();
      if (cancelled) return;
      if (convoError || !convo) {
        setDmMissingThreadState("unavailable");
        return;
      }
      if (!convo.is_group) {
        const { data: peers } = await supabase
          .from("dm_participants")
          .select("user_id")
          .eq("conversation_id", activeConversationId)
          .neq("user_id", user.id);
        if (cancelled) return;
        if (!peers || peers.length !== 1) {
          setDmMissingThreadState("unavailable");
          return;
        }
      }
      // Participant exists; inbox just has not caught up, or the DM is still hidden.
      if (mine.hidden) {
        const unhidden = await unhideOwnDm(activeConversationId);
        if (cancelled) return;
        if (!unhidden) {
          setDmMissingThreadState("unavailable");
          return;
        }
      } else {
        await refreshThreads({ silent: true });
      }
      if (cancelled) return;
      const { data: again } = await supabase
        .from("dm_participants")
        .select("hidden")
        .eq("user_id", user.id)
        .eq("conversation_id", activeConversationId)
        .maybeSingle();
      if (cancelled) return;
      if (!again || again.hidden) {
        setDmMissingThreadState("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    user,
    dmMode,
    activeConversationId,
    dmThreadsReady,
    activeThread,
    refreshThreads,
    unhideOwnDm,
  ]);

  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    readReloadStartedRef.current = Date.now();
    const readReloadSeq = ++readReloadSeqRef.current;
    let cancelled = false;
    const retryTimers: number[] = [];
    const loadChannelReads = (attempt: number) => {
      void supabase
        .from("user_channel_reads")
        .select("*")
        .eq("user_id", user.id)
        .then(({ data, error }) => {
          if (cancelled || readReloadSeq !== readReloadSeqRef.current) return;
          if (error) {
            if (attempt < 3) {
              retryTimers.push(
                window.setTimeout(
                  () => loadChannelReads(attempt + 1),
                  400 * (attempt + 1),
                ),
              );
            }
            return;
          }
          const map: Record<string, string> = {};
          for (const row of data ?? []) map[row.channel_id] = row.last_read_at;
          setReadAt((prev) => {
            if (reconnectTick === 0) return { ...map, ...prev };
            const next = { ...map };
            for (const [channelId, at] of Object.entries(prev)) {
              const localWrite = readWriteAtRef.current[channelId] ?? 0;
              const rewindInflight =
                (channelReadRewindInflightRef.current[channelId] ?? 0) > 0;
              if (rewindInflight || localWrite >= readReloadStartedRef.current) {
                next[channelId] = at;
              }
            }
            return next;
          });
        });
    };
    const loadDmReads = (attempt: number) => {
      void supabase
        .from("user_dm_reads")
        .select("*")
        .eq("user_id", user.id)
        .then(({ data, error }) => {
          if (cancelled || readReloadSeq !== readReloadSeqRef.current) return;
          if (error) {
            if (attempt < 3) {
              retryTimers.push(
                window.setTimeout(
                  () => loadDmReads(attempt + 1),
                  400 * (attempt + 1),
                ),
              );
            }
            return;
          }
          const map: Record<string, string> = {};
          for (const row of (data as { conversation_id: string; last_read_at: string }[] | null) ?? []) {
            map[row.conversation_id] = row.last_read_at;
          }
          setDmReadAt((prev) => {
            if (reconnectTick === 0) return { ...map, ...prev };
            const next = { ...map };
            for (const [conversationId, at] of Object.entries(prev)) {
              const localWrite = dmReadWriteAtRef.current[conversationId] ?? 0;
              if (
                localWrite >= readReloadStartedRef.current &&
                (!next[conversationId] ||
                  Date.parse(at) >= Date.parse(next[conversationId]))
              ) {
                next[conversationId] = at;
              }
            }
            return next;
          });
        });
    };
    loadChannelReads(0);
    loadDmReads(0);

    function applyChannelRead(
      channelId: string,
      at: string,
      opts?: { allowBackdate?: boolean },
    ) {
      setReadAt((prev) => {
        const current = prev[channelId];
        if (
          !opts?.allowBackdate &&
          current &&
          Date.parse(current) >= Date.parse(at)
        ) {
          return prev;
        }
        readWriteAtRef.current[channelId] = Date.now();
        return { ...prev, [channelId]: at };
      });
    }
    function applyDmRead(
      conversationId: string,
      at: string,
      opts?: { allowBackdate?: boolean },
    ) {
      setDmReadAt((prev) => {
        const current = prev[conversationId];
        if (
          !opts?.allowBackdate &&
          current &&
          Date.parse(current) >= Date.parse(at)
        ) {
          return prev;
        }
        dmReadWriteAtRef.current[conversationId] = Date.now();
        return { ...prev, [conversationId]: at };
      });
    }
    function applyMarkAll(at: string, channelIds: string[], dmIds: string[]) {
      // Include local activity maps so badges clear even when a channel/DM was
      // unread only in MessengerShell state and missing from the feed summary.
      const localChannelIds = Object.keys(lastMessageAtRef.current);
      const localDmIds = threadsRef.current.map((thread) => thread.id);
      setReadAt((prev) => {
        const next = { ...prev };
        for (const id of new Set([
          ...Object.keys(prev),
          ...localChannelIds,
          ...channelIds,
        ])) {
          const current = next[id];
          if (!current || Date.parse(current) < Date.parse(at)) {
            next[id] = at;
            readWriteAtRef.current[id] = Date.now();
          }
        }
        return next;
      });
      setDmReadAt((prev) => {
        const next = { ...prev };
        for (const id of new Set([
          ...Object.keys(prev),
          ...localDmIds,
          ...dmIds,
        ])) {
          const current = next[id];
          if (!current || Date.parse(current) < Date.parse(at)) {
            next[id] = at;
            dmReadWriteAtRef.current[id] = Date.now();
          }
        }
        return next;
      });
    }

    function onReadSync(payload: ReadSyncPayload) {
      if (payload.type === "channel") {
        applyChannelRead(payload.channelId, payload.at);
      } else if (payload.type === "channel-unread") {
        applyChannelRead(payload.channelId, payload.at, {
          allowBackdate: true,
        });
        setDividerFloor({ key: `channel:${payload.channelId}`, at: payload.at });
        if (payload.channelId === activeChannelRef.current) {
          setShowUnreadDivider(true);
          suppressAutoMarkRef.current[payload.channelId] = true;
        }
      } else if (payload.type === "dm") {
        applyDmRead(payload.conversationId, payload.at);
      } else if (payload.type === "mark-all") {
        applyMarkAll(payload.at, payload.channelIds, payload.dmIds);
      }
    }

    function onWindowSync(event: Event) {
      const detail = (event as CustomEvent<ReadSyncPayload>).detail;
      if (detail) onReadSync(detail);
    }

    window.addEventListener(READ_SYNC_EVENT, onWindowSync);
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(READ_SYNC_CHANNEL);
      bc.onmessage = (event) => {
        const data = event.data as ReadSyncPayload | null;
        if (data) onReadSync(data);
      };
    } catch {
      bc = null;
    }

    const channel = supabase
      .channel(`local-reads:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "user_channel_reads",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as {
            channel_id?: string;
            last_read_at?: string;
          } | null;
          if (row?.channel_id && row.last_read_at) {
            applyChannelRead(row.channel_id, row.last_read_at, {
              allowBackdate: true,
            });
          }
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
          const row = (payload.new ?? payload.old) as {
            conversation_id?: string;
            last_read_at?: string;
          } | null;
          if (row?.conversation_id && row.last_read_at) {
            applyDmRead(row.conversation_id, row.last_read_at, {
              allowBackdate: true,
            });
          }
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });

    return () => {
      cancelled = true;
      for (const timer of retryTimers) window.clearTimeout(timer);
      window.removeEventListener(READ_SYNC_EVENT, onWindowSync);
      bc?.close();
      void supabase.removeChannel(channel);
    };
  }, [user, realtimeEpoch, reconnectTick]);

  // Members who open a preview URL get upgraded to the live server view.
  useEffect(() => {
    if (!wantsPreview || loadingServers || !routeServerId || pane !== "server") {
      return;
    }
    if (!servers.some((server) => server.id === routeServerId)) return;
    const path = routeChannelId
      ? messengerChannelPath(routeServerId, routeChannelId)
      : messengerServerPath(routeServerId);
    // Keep deep-link query params (msg/thread) when dropping preview=1.
    const keep = new URLSearchParams();
    const msg = searchParams.get("msg");
    const thread = searchParams.get("thread");
    if (msg) keep.set("msg", msg);
    if (thread) keep.set("thread", thread);
    if (searchParams.get("chat") === "1") keep.set("chat", "1");
    const qs = keep.toString();
    navigate(qs ? `${path}?${qs}` : path, "replace");
  }, [
    wantsPreview,
    loadingServers,
    routeServerId,
    routeChannelId,
    servers,
    pane,
    router,
    searchParams,
  ]);

  useEffect(() => {
    if (!activeServerId || !user || previewMode) {
      setManageableCategoryIds(new Set());
      return;
    }
    let cancelled = false;
    const requestId = ++manageableCategorySeqRef.current;
    setManageableCategoryIds(new Set());
    void loadFullyManageableCategoryIds(activeServerId).then((ids) => {
      if (!cancelled && requestId === manageableCategorySeqRef.current) {
        setManageableCategoryIds(ids);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeServerId, user, previewMode, categories, channelCatalogTick]);

  useEffect(() => {
    if (!activeServerId) {
      setChannels([]);
      setCategories([]);
      setMembers([]);
      setServerRoles([]);
      setViewAsRoleId(null);
      setManageableCategoryIds(new Set());
      setPreviewServer(null);
      setPreviewUnavailable(false);
      setLoadedServerId(null);
      setLoadingChannels(false);
      setMessages([]);
      setReactions([]);
      setChannelThreads([]);
      setActiveThreadId(null);
      setServerStickers([]);
      setAutomodRules([]);
      chromeSnapshotRef.current = null;
      messagesChannelRef.current = null;
      return;
    }

    // Discover → Preview remounts the shell; wait for auth + membership before
    // choosing preview RPC vs member RLS loads (avoids false "can't preview").
    if (!user) {
      setLoadingChannels(false);
      return;
    }
    if (wantsPreview && loadingServers) {
      setLoadingChannels(true);
      return;
    }

    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;
    // Soft-refresh of the same server must not blank the chat to "Loading…".
    if (loadedServerId !== serverId) {
      setLoadingChannels(true);
      setTimeoutsReadyFor(null);
      setMembersHydratedFor(null);
      // Drop prior server chrome immediately so phone/mini menus cannot use
      // the old permission map against the new server.
      setChannels([]);
      setCategories([]);
      setMembers([]);
      setServerRoles([]);
      setViewAsRoleId(null);
      setManageableCategoryIds(new Set());
      setChannelThreads([]);
      setThreadsReadyFor(null);
      setActiveThreadId(null);
      setServerStickers([]);
      setAutomodRules([]);
    }

    async function loadPreview() {
      const chromeSeq = ++previewChromeSeqRef.current;
      setError(null);
      setPreviewUnavailable(false);
      let { preview, error: previewError } =
        await loadPublicServerPreview(serverId);
      if (
        cancelled ||
        routeServerRef.current !== serverId ||
        chromeSeq !== previewChromeSeqRef.current
      ) {
        if (!cancelled && routeServerRef.current === serverId) {
          setLoadingChannels(false);
        }
        return;
      }
      if (previewError || !preview) {
        const definitive =
          previewError === "This server is not available for preview." ||
          (!previewError && !preview);
        if (!definitive) {
          const retry = await loadPublicServerPreview(serverId);
          if (
            cancelled ||
            routeServerRef.current !== serverId ||
            chromeSeq !== previewChromeSeqRef.current
          ) {
            if (!cancelled && routeServerRef.current === serverId) {
              setLoadingChannels(false);
            }
            return;
          }
          if (retry.preview) {
            preview = retry.preview;
          } else if (loadedServerId === serverId) {
            // Keep the last good chrome on a transient miss.
            setLoadingChannels(false);
            return;
          } else {
            // First open: stay on Loading instead of Preview unavailable.
            setLoadingChannels(true);
            return;
          }
        } else {
          setError(previewError ?? "This server is not available for preview.");
          setPreviewServer(null);
          setPreviewUnavailable(true);
          setChannels([]);
          setCategories([]);
          setMembers([]);
          setServerRoles([]);
          // Mark the server loaded so the shell leaves Loading and shows the error.
          setLoadedServerId(serverId);
          setLoadingChannels(false);
          // Stay on the preview URL so a transient miss isn't a hard bounce;
          // user can leave via Discover / server rail.
          return;
        }
      }
      setError(null);
      setPreviewUnavailable(false);
      setPreviewServer(preview.server);
      setChannels(preview.channels);
      setCategories(preview.categories);
      setServerRoles([]);
      setMembers(
        preview.members.map((row) => ({
          user_id: row.user_id,
          nickname: row.nickname,
          joined_at: row.joined_at,
          username: row.username,
          avatar_url: row.avatar_url,
          status: row.status,
          status_text: row.status_text,
          last_seen_at: row.last_seen_at,
          bio: row.bio,
          banner_url: row.banner_url,
          banner_color: row.banner_color,
          profile_tags: [],
          roleIds: [] as string[],
        })),
      );
      const tagProfiles = await loadProfiles(
        preview.members.map((row) => row.user_id),
      );
      if (
        cancelled ||
        routeServerRef.current !== serverId ||
        chromeSeq !== previewChromeSeqRef.current
      ) {
        if (!cancelled && routeServerRef.current === serverId) {
          setLoadingChannels(false);
        }
        return;
      }
      if (tagProfiles.length > 0) {
        const tagsById = new Map(
          tagProfiles.map((profile) => [profile.id, profile.profile_tags]),
        );
        setMembers((prev) =>
          prev.map((member) => ({
            ...member,
            profile_tags: tagsById.get(member.user_id) ?? member.profile_tags,
          })),
        );
      }
      setChannelServerMap((prev) => {
        const next = { ...prev };
        for (const channel of preview.channels) next[channel.id] = serverId;
        return next;
      });
      setChannelCatalogTick((n) => n + 1);
      setLoadedServerId(serverId);
      setThreadsReadyFor(serverId);
      setLoadingChannels(false);
    }

    async function load() {
      const sameServer = loadedServerId === serverId;
      const memberFetchStarted = Date.now();
      const channelApplyId = ++channelApplySeqRef.current;
      const catalogApplyId = ++catalogApplySeqRef.current;
      const rolesApplyId = ++rolesApplySeqRef.current;
      const { onceInflight } = await import("@/lib/supabase/inflight");
        const chrome = await onceInflight(
          `server-chrome:${serverId}:${reconnectTick}`,
          async () => {
            const [
              channelResult,
              categoryResult,
              memberResult,
              roleResult,
              rolesTable,
            ] = await Promise.all([
              fetchServerChannelsWithOverrides(serverId),
              fetchServerCategoriesWithOverrides(serverId),
              supabase
                .from("server_members")
                .select("user_id, server_id, nickname, joined_at, role_id")
                .eq("server_id", serverId),
              supabase.from("member_roles").select("*").eq("server_id", serverId),
              supabase.from("roles").select("*").eq("server_id", serverId),
            ]);
            return {
              channelResult,
              categoryResult,
              memberResult,
              roleResult,
              rolesTable,
            };
          },
        );
      if (cancelled || routeServerRef.current !== serverId) return;
      const {
        channelResult,
        categoryResult,
        memberResult,
        roleResult,
        rolesTable,
      } = chrome;
      if (channelResult.error) setError(channelResult.error.message);
      const nextChannels = channelResult.data ?? [];
      const rolesByUser = new Map<string, string[]>();
      for (const row of roleResult.data ?? []) {
        const list = rolesByUser.get(row.user_id) ?? [];
        list.push(row.role_id);
        rolesByUser.set(row.user_id, list);
      }

      // Unlock the chat pane as soon as channel chrome is ready — don't wait
      // on member profile hydration (that was a major open-channel delay).
      setPreviewServer(null);
      const channelsAreCurrent =
        channelApplyId === channelApplySeqRef.current &&
        catalogApplyId === catalogApplySeqRef.current;
      if (channelResult.error) {
        if (!sameServer) setChannels([]);
      } else if (channelsAreCurrent) {
        setChannels(nextChannels);
        chromeSnapshotRef.current = {
          serverId,
          channels: nextChannels,
          categories:
            categoryResult.data && !categoryResult.error
              ? withCategoryOverrides(categoryResult.data)
              : (chromeSnapshotRef.current?.serverId === serverId
                  ? chromeSnapshotRef.current.categories
                  : []),
        };
        setChannelServerMap((prev) => {
          const next = { ...prev };
          for (const channel of nextChannels) next[channel.id] = serverId;
          return next;
        });
        setChannelCatalogTick((n) => n + 1);
      }
      if (categoryResult.error) {
        if (!sameServer) setCategories([]);
      } else if (channelsAreCurrent && categoryResult.data) {
        setCategories(withCategoryOverrides(categoryResult.data));
        if (chromeSnapshotRef.current?.serverId === serverId) {
          chromeSnapshotRef.current = {
            ...chromeSnapshotRef.current,
            categories: withCategoryOverrides(categoryResult.data),
          };
        }
      }
      if (rolesApplyId === rolesApplySeqRef.current) {
        if (rolesTable.error) {
          if (!sameServer) setServerRoles([]);
        } else {
          setServerRoles((rolesTable.data as Role[] | null) ?? []);
        }
      }
      // Apply member roleIds in the same batch as channels so role-gated private
      // channels don't open blank or bounce while get_server_member_timeouts is in flight.
      if (memberResult.error || roleResult.error) {
        if (!sameServer) setMembers([]);
      } else if (!sameServer) {
        const earlyStubs = (memberResult.data ?? []).map((row) => ({
          user_id: row.user_id,
          nickname: row.nickname,
          joined_at: row.joined_at,
          timed_out_until: null as string | null,
          username: "",
          avatar_url: null as string | null,
          status: "offline",
          status_text: null as string | null,
          last_seen_at: null as string | null,
          bio: null as string | null,
          banner_url: null as string | null,
          banner_color: null as string | null,
          profile_tags: [] as MemberView["profile_tags"],
          roleIds: [...new Set(rolesByUser.get(row.user_id) ?? [])],
        }));
        setMembers(earlyStubs);
      }
      setLoadedServerId(serverId);
      setLoadingChannels(false);
      if (!sameServer) {
        setViewAsRoleId(null);
        setActiveThreadId(null);
      }
      void supabase
        .from("server_automod_rules")
        .select("id, enabled, keywords, action")
        .eq("server_id", serverId)
        .then(({ data, error: automodError }) => {
          if (cancelled || routeServerRef.current !== serverId) return;
          if (automodError) return;
          setAutomodRules((data as AutomodRule[]) ?? []);
        });
      const loadChromeThreads = (attempt: number) => {
        const threadsRequestId = ++channelThreadsRequest.current;
        void supabase
          .rpc("list_channel_threads", { p_server_id: serverId })
          .then(({ data, error: threadsError }) => {
            if (cancelled || routeServerRef.current !== serverId) return;
            if (threadsRequestId !== channelThreadsRequest.current) return;
            if (threadsError) {
              if (attempt < 4) {
                window.setTimeout(
                  () => loadChromeThreads(attempt + 1),
                  350 * (attempt + 1),
                );
              }
              return;
            }
            setChannelThreads(data ?? []);
            setThreadsReadyFor(serverId);
          });
      };
      loadChromeThreads(0);
      void supabase
        .from("server_stickers")
        .select("id, name, url")
        .eq("server_id", serverId)
        .then(({ data, error: stickersError }) => {
          if (cancelled || routeServerRef.current !== serverId) return;
          if (stickersError) return;
          setServerStickers(data ?? []);
        });

      if (memberResult.error || roleResult.error) {
        if (memberResult.error) setError(memberResult.error.message);
        if (!sameServer) setMembers([]);
        return;
      }
      const memberRows = memberResult.data ?? [];
      let { data: timeoutRows, error: timeoutError } = await supabase.rpc(
        "get_server_member_timeouts",
        { p_server_id: serverId },
      );
      if (timeoutError) {
        ({ data: timeoutRows, error: timeoutError } = await supabase.rpc(
          "get_server_member_timeouts",
          { p_server_id: serverId },
        ));
      }
      if (cancelled || routeServerRef.current !== serverId) return;
      const previousTimeouts = new Map(
        membersRef.current.map((member) => [
          member.user_id,
          member.timed_out_until ?? null,
        ]),
      );
      if (timeoutError) {
        setError(timeoutError.message);
      }
      setTimeoutsReadyFor(serverId);
      const timeoutByUser = timeoutError
        ? previousTimeouts
        : new Map(
            (timeoutRows ?? []).map((row) => [row.user_id, row.timed_out_until]),
          );
      if (timeoutError && user?.id && !timeoutByUser.get(user.id)) {
        // Fail closed for self until a later timeout poll succeeds.
        timeoutByUser.set(user.id, new Date(Date.now() + 60_000).toISOString());
      }
      const timeoutAppliedAt = Date.now();
      const stubMembers = memberRows.map((row) => {
        // Real role grants live on member_roles only — never trust legacy role_id.
        const roleIds = [...new Set(rolesByUser.get(row.user_id) ?? [])];
        return {
          user_id: row.user_id,
          nickname: row.nickname,
          joined_at: row.joined_at,
          timed_out_until: timeoutByUser.get(row.user_id) ?? null,
          username: "",
          avatar_url: null as string | null,
          status: "offline",
          status_text: null as string | null,
          last_seen_at: null as string | null,
          bio: null as string | null,
          banner_url: null as string | null,
          banner_color: null as string | null,
          profile_tags: [] as MemberView["profile_tags"],
          roleIds,
        };
      });
      if (cancelled || routeServerRef.current !== serverId) return;
      setMembers((prev) => {
        if (!sameServer || prev.length === 0) return stubMembers;
        const previous = new Map(prev.map((member) => [member.user_id, member]));
        const merged = stubMembers.flatMap((row) => {
          const leftAt = memberLeaveAtRef.current.get(row.user_id) ?? 0;
          if (leftAt >= memberFetchStarted) return [];
          const live = previous.get(row.user_id);
          const nickAt = memberNickAtRef.current.get(row.user_id) ?? 0;
          const timeoutAt = memberTimeoutAtRef.current.get(row.user_id) ?? 0;
          const roleAt = memberRoleAtRef.current.get(row.user_id) ?? 0;
          const keepLiveNick = !!live && nickAt >= memberFetchStarted;
          const keepLiveTimeout = !!live && timeoutAt >= memberFetchStarted;
          const keepLiveRoles = !!live && roleAt >= memberFetchStarted;
          const nextTimeout = keepLiveTimeout
            ? (live.timed_out_until ?? null)
            : (row.timed_out_until ?? null);
          if ((live?.timed_out_until ?? null) !== nextTimeout) {
            memberTimeoutAtRef.current.set(row.user_id, timeoutAppliedAt);
          }
          return [
            {
              ...row,
              nickname: keepLiveNick ? live.nickname : row.nickname,
              joined_at:
                (memberJoinAtRef.current.get(row.user_id) ?? 0) >=
                memberFetchStarted
                  ? (live?.joined_at ?? row.joined_at)
                  : row.joined_at,
              timed_out_until: keepLiveTimeout
                ? (live.timed_out_until ?? null)
                : (row.timed_out_until ?? null),
              roleIds: keepLiveRoles ? live.roleIds : row.roleIds,
              username: live?.username || row.username,
              avatar_url: live?.avatar_url ?? row.avatar_url,
              status: live?.status ?? row.status,
              status_text: live?.status_text ?? row.status_text,
              last_seen_at: live?.last_seen_at ?? row.last_seen_at,
              bio: live?.bio ?? row.bio,
              banner_url: live?.banner_url ?? row.banner_url,
              banner_color: live?.banner_color ?? row.banner_color,
              profile_tags: live?.profile_tags ?? row.profile_tags,
            },
          ];
        });
        const known = new Set(merged.map((row) => row.user_id));
        const joinedDuringLoad = prev.filter(
          (member) =>
            !known.has(member.user_id) &&
            (memberJoinAtRef.current.get(member.user_id) ?? 0) >=
              memberFetchStarted,
        );
        return [...merged, ...joinedDuringLoad];
      });

      const profiles = await loadProfiles(memberRows.map((row) => row.user_id));
      if (cancelled || routeServerRef.current !== serverId) return;
      const profileMap = new Map(profiles.map((item) => [item.id, item]));
      setMembers((prev) => {
        const liveById = new Map(prev.map((member) => [member.user_id, member]));
        const hydrated = stubMembers.flatMap((row) => {
          const leftAt = memberLeaveAtRef.current.get(row.user_id) ?? 0;
          if (leftAt >= memberFetchStarted) return [];
          const live = liveById.get(row.user_id);
          // A leave that landed during hydration stays gone.
          if (!live) return [];
          const memberProfile = profileMap.get(row.user_id);
          const joinedAt = memberJoinAtRef.current.get(row.user_id) ?? 0;
          const nickAt = memberNickAtRef.current.get(row.user_id) ?? 0;
          const timeoutAt = memberTimeoutAtRef.current.get(row.user_id) ?? 0;
          const roleAt = memberRoleAtRef.current.get(row.user_id) ?? 0;
          const keepLiveRoles =
            joinedAt >= memberFetchStarted || roleAt >= memberFetchStarted;
          return [
            {
              ...row,
              nickname:
                nickAt >= memberFetchStarted ? live.nickname : row.nickname,
              joined_at:
                joinedAt >= memberFetchStarted ? live.joined_at : row.joined_at,
              timed_out_until:
                timeoutAt >= memberFetchStarted
                  ? (live.timed_out_until ?? null)
                  : (row.timed_out_until ?? null),
              roleIds: keepLiveRoles ? live.roleIds : row.roleIds,
              username:
                memberProfile?.username || live.username || "Unknown",
              avatar_url: memberProfile?.avatar_url ?? live.avatar_url ?? null,
              status: memberProfile?.status ?? live.status ?? "offline",
              status_text: memberProfile?.status_text ?? live.status_text ?? null,
              last_seen_at:
                memberProfile?.last_seen_at ?? live.last_seen_at ?? null,
              bio: memberProfile?.bio ?? live.bio ?? null,
              banner_url: memberProfile?.banner_url ?? live.banner_url ?? null,
              banner_color:
                memberProfile?.banner_color ?? live.banner_color ?? null,
              profile_tags: memberProfile?.profile_tags ?? live.profile_tags ?? [],
            },
          ];
        });
        const known = new Set(hydrated.map((row) => row.user_id));
        const joinedDuringLoad = prev.filter(
          (member) =>
            !known.has(member.user_id) &&
            ((memberJoinAtRef.current.get(member.user_id) ?? 0) >=
              memberFetchStarted ||
              !stubMembers.some((row) => row.user_id === member.user_id)),
        );
        return [...hydrated, ...joinedDuringLoad];
      });
      if (cancelled || routeServerRef.current !== serverId) return;
      setMembersHydratedFor(serverId);
    }

    if (previewLoadReady) {
      void loadPreview();
    } else if (isMemberOfActiveServer) {
      setPreviewUnavailable(false);
      void load();
    } else if (wantsPreview) {
      setLoadingChannels(true);
    } else {
      // Non-member without ?preview=1 — don't hang the shell on Loading.
      setLoadingChannels(false);
      setLoadedServerId(activeServerId);
    }
    return () => {
      cancelled = true;
    };
  }, [
    activeServerId,
    previewLoadReady,
    wantsPreview,
    loadingServers,
    isMemberOfActiveServer,
    user?.id,
    router,
    reconnectTick,
  ]);

  // Live presence for members + DM partners (profiles must be in supabase_realtime).
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const applyPresenceRow = (row: {
      id?: string;
      status?: string;
      status_text?: string | null;
      last_seen_at?: string | null;
      avatar_url?: string | null;
      username?: string;
      profile_tags?: unknown;
    }) => {
      if (!row?.id) return;
      setMembers((prev) => {
        if (!prev.some((m) => m.user_id === row.id)) return prev;
        return prev.map((m) =>
          m.user_id === row.id
            ? {
                ...m,
                avatar_url:
                  row.avatar_url !== undefined ? row.avatar_url : m.avatar_url,
                username: row.username ?? m.username,
                profile_tags:
                  row.profile_tags !== undefined
                    ? normalizeProfileTags(row.profile_tags)
                    : m.profile_tags,
              }
            : m,
        );
      });
      setThreads((prev) => {
        let changed = false;
        const next = prev.map((thread) => {
          // Group threads store the first member in otherUserId and the group label in username.
          if (thread.isGroup || thread.otherUserId !== row.id) return thread;
          const nextAvatar =
            row.avatar_url !== undefined ? row.avatar_url : thread.avatar_url;
          const nextUsername = row.username ?? thread.username;
          if (
            nextAvatar === thread.avatar_url &&
            nextUsername === thread.username
          ) {
            return thread;
          }
          changed = true;
          return {
            ...thread,
            avatar_url: nextAvatar,
            username: nextUsername,
          };
        });
        return changed ? next : prev;
      });
      // Keep already-loaded timeline authors in sync (member list alone is not enough).
      if (row.username !== undefined || row.avatar_url !== undefined) {
        const patchProfiles = (message: ChatMessage): ChatMessage => {
          if (message.user_id !== row.id) return message;
          return {
            ...message,
            profiles: {
              username: row.username ?? message.profiles?.username ?? "User",
              avatar_url:
                row.avatar_url !== undefined
                  ? row.avatar_url
                  : (message.profiles?.avatar_url ?? null),
            },
          };
        };
        setMessages((prev) => prev.map(patchProfiles));
        setDmMessages((prev) => prev.map(patchProfiles));
      }
    };

    const channel = supabase
      .channel(`presence-live:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        (payload) => {
          applyPresenceRow(
            (payload.new ?? payload.old) as {
              id?: string;
              status?: string;
              status_text?: string | null;
              last_seen_at?: string | null;
              avatar_url?: string | null;
              username?: string;
              profile_tags?: unknown;
            },
          );
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, realtimeEpoch]);

  const bareServerRedirectRef = useRef<string | null>(null);

  useEffect(() => {
    if (servers.length === 0) return;
    if (!relationListsReady || !inboundReady) return;
    const supabase = createClient();
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("channels")
        .select("id, server_id, type")
        .in(
          "server_id",
          servers.map((server) => server.id),
        );
      if (cancelled || !data) return;
      const map: Record<string, string> = {};
      const textIds: string[] = [];
      for (const row of data) {
        map[row.id] = row.server_id;
        if (row.type === "text" || row.type === "voice") textIds.push(row.id);
      }
      setChannelServerMap((prev) => ({ ...prev, ...map }));
      const fetchStartedAt = Date.now();
      const excludeIds = [
        ...blockedIdsRef.current,
        ...ignoredIdsRef.current,
        ...inboundBlockedIdsRef.current,
        ...(userIdRef.current ? [userIdRef.current] : []),
      ];
      const seqByChannel = new Map<string, number>();
      for (const id of textIds) {
        const seq = (lastMessageSeqRef.current.get(id) ?? 0) + 1;
        lastMessageSeqRef.current.set(id, seq);
        seqByChannel.set(id, seq);
      }
      const { map: lastMap, failedIds } = await fetchLastMessageMap(
        textIds,
        excludeIds,
      );
      if (!cancelled) {
        setLastMessageAt((prev) => {
          const next = { ...prev };
          for (const id of textIds) {
            if (failedIds.has(id)) continue;
            if (lastMessageSeqRef.current.get(id) !== seqByChannel.get(id)) {
              continue;
            }
            const fetched = lastMap[id];
            const local = prev[id];
            const localDuringFetch =
              !!local && Date.parse(local) >= fetchStartedAt - 1000;
            if (!fetched) {
              if (localDuringFetch) continue;
              delete next[id];
              continue;
            }
            if (localDuringFetch && Date.parse(local) > Date.parse(fetched)) {
              next[id] = local;
              continue;
            }
            next[id] = fetched;
          }
          return next;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [servers, reconnectTick, blockedIds, ignoredIds, inboundBlockedIds, inboundIgnoredIds, channelCatalogTick, relationListsReady, inboundReady]);

  // Channel creates on other servers, and View Channel grants, do not change
  // `servers`. Without this, last-message and unread maps miss those rows.
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`channel-catalog:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channels" },
        () => {
          setChannelCatalogTick((n) => n + 1);
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, realtimeEpoch]);

  // Live last-message + unread badges for every known text channel (all servers).
  // Keep a single subscription; read maps/ids from refs to avoid resubscribe churn.
  const channelServerMapRef = useRef(channelServerMap);
  channelServerMapRef.current = channelServerMap;
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const serversRef = useRef(servers);
  serversRef.current = servers;
  const visibleChannelIdsRef = useRef(new Set<string>());
  // Filled after visibleChannels is computed (below); effect reads the ref live.

  useEffect(() => {
    if (!user) return;
    if (!relationListsReady || !inboundReady) return;
    const supabase = createClient();
    async function recomputeLastMessage(channelId: string) {
      const seq = (lastMessageSeqRef.current.get(channelId) ?? 0) + 1;
      lastMessageSeqRef.current.set(channelId, seq);
      const { map: lastMap, failedIds } = await fetchLastMessageMap(
        [channelId],
        [
          ...blockedIdsRef.current,
          ...ignoredIdsRef.current,
          ...inboundBlockedIdsRef.current,
          ...(userIdRef.current ? [userIdRef.current] : []),
        ],
      );
      if (failedIds.has(channelId)) return;
      if (lastMessageSeqRef.current.get(channelId) !== seq) return;
      setLastMessageAt((prev) => {
        const nextAt = lastMap[channelId];
        if (!nextAt) {
          if (!(channelId in prev)) return prev;
          const next = { ...prev };
          delete next[channelId];
          return next;
        }
        if (prev[channelId] === nextAt) return prev;
        return { ...prev, [channelId]: nextAt };
      });
    }
    const channel = supabase
      .channel(`all-server-activity:${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as Tables<"messages">;
          // Thread replies stay off the channel timeline and must not light
          // a channel unread badge the main view cannot show.
          if (row.thread_id || row.is_system) return;
          const serverId = channelServerMapRef.current[row.channel_id];
          if (!serverId) return;
          // Don't light unread dots for authors you've blocked/ignored.
          if (
            !relationListsReadyRef.current ||
            !inboundReadyRef.current ||
            (row.user_id &&
              row.user_id !== user.id &&
              (blockedIdsRef.current.includes(row.user_id) ||
                ignoredIdsRef.current.includes(row.user_id) ||
                inboundBlockedIdsRef.current.includes(row.user_id)))
          ) {
            return;
          }
          // Own sends are not unread. Keep the last other-author timestamp.
          if (row.user_id !== user.id) {
            setLastMessageAt((prev) =>
              prev[row.channel_id] === row.created_at
                ? prev
                : { ...prev, [row.channel_id]: row.created_at },
            );
          }
          // Skip the channel currently being viewed — mark-read handles it.
          // Voice chat closed is not viewing the channel timeline.
          const viewingActiveChannel =
            !miniMinimizedRef.current &&
            paneRef.current === "server" &&
            row.channel_id === activeChannelRef.current &&
            (channelsRef.current.find((channel) => channel.id === row.channel_id)
              ?.type !== "voice" ||
              voiceChatOpenRef.current);
          if (row.user_id !== user.id && !viewingActiveChannel) {
            if (
              !relationListsReadyRef.current ||
              !inboundReadyRef.current ||
              (row.user_id &&
                (blockedIdsRef.current.includes(row.user_id) ||
                  ignoredIdsRef.current.includes(row.user_id) ||
                  inboundBlockedIdsRef.current.includes(row.user_id)))
            ) {
              return;
            }
            const channelMeta = channelsRef.current.find(
              (c) => c.id === row.channel_id,
            );
            // Loaded channels on the active server: respect View Channel.
            if (
              channelMeta &&
              !visibleChannelIdsRef.current.has(row.channel_id)
            ) {
              return;
            }
            const serverMeta = serversRef.current.find((s) => s.id === serverId);
            // Other servers: channelMeta is missing, so we cannot evaluate
            // VIEW_CHANNEL locally. Pass no meta so noteChannelActivity only
            // bumps rows already confirmed by get_unread_summary (which gates
            // View Channel) and schedules a refresh — never invents ghost badges
            // for private channels.
            unreadFeedRef.current?.noteChannelActivity(
              row.channel_id,
              row.created_at,
              channelMeta
                ? {
                    serverId,
                    serverName: serverMeta?.name,
                    channelName: channelMeta.name,
                  }
                : undefined,
            );
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.new as {
            channel_id?: string;
            thread_id?: string | null;
          };
          if (!row.channel_id || row.thread_id) return;
          void recomputeLastMessage(row.channel_id);
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "messages" },
        (payload) => {
          const row = payload.old as {
            channel_id?: string;
            thread_id?: string | null;
          };
          if (!row.channel_id || row.thread_id) return;
          void recomputeLastMessage(row.channel_id);
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, realtimeEpoch, relationListsReady, inboundReady]);

  // Kick / leave / ban: eject self immediately; refresh peer member lists.
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    let channel = supabase
      .channel(`membership-live:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "server_members",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as { server_id?: string } | null;
          if (row?.server_id) {
            leftServerIdsRef.current.delete(row.server_id);
            membershipEpochRef.current += 1;
          }
          void loadServers();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "server_members",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.old as { server_id?: string } | null;
          // DELETE old includes the primary key (server_id, user_id). If
          // server_id is still missing, resync membership instead of guessing
          // activeServerId (that wrongly ejects from an unrelated server /
          // voice channel).
          const serverId = row?.server_id;
          if (!serverId) {
            membershipEpochRef.current += 1;
            serversRequest.current += 1;
            void loadServers();
            return;
          }
          leftServerIdsRef.current.add(serverId);
          membershipEpochRef.current += 1;
          serversRequest.current += 1;
          if (voiceConnectionRef.current?.serverId === serverId) {
            void leaveVoiceRef.current();
          }
          setServers((prev) => prev.filter((server) => server.id !== serverId));
          if (activeServerId === serverId) {
            setMembers([]);
            setChannels([]);
            setCategories([]);
            setPreviewServer(null);
            setSettingsOpen(false);
            navigate(messengerHomePath());
          }
        },
      );
    if (activeServerId) {
      const serverId = activeServerId;
      channel = channel
        .on(
          "postgres_changes",
          {
            event: "DELETE",
            schema: "public",
            table: "server_members",
            filter: `server_id=eq.${serverId}`,
          },
          (payload) => {
            const row = payload.old as {
              user_id?: string;
              server_id?: string;
            } | null;
            if (!row?.user_id || row.server_id !== serverId) return;
            if (row.user_id === user.id) return;
            memberLeaveAtRef.current.set(row.user_id, Date.now());
            memberJoinAtRef.current.delete(row.user_id);
            memberChromeSeqRef.current += 1;
            setMembers((prev) =>
              prev.filter((member) => member.user_id !== row.user_id),
            );
          },
        )
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "server_members",
            filter: `server_id=eq.${serverId}`,
          },
          (payload) => {
            const row = payload.new as {
              user_id?: string;
              nickname?: string | null;
              timed_out_until?: string | null;
            } | null;
            if (!row?.user_id) return;
            memberNickAtRef.current.set(row.user_id, Date.now());
            setMembers((prev) =>
              prev.map((member) =>
                member.user_id === row.user_id
                  ? {
                      ...member,
                      nickname: row.nickname ?? null,
                      timed_out_until:
                        row.timed_out_until !== undefined
                          ? row.timed_out_until
                          : member.timed_out_until ?? null,
                    }
                  : member,
              ),
            );
            const timeoutSeq = ++timeoutRefreshSeq.current;
            const timeoutStarted = Date.now();
            void createClient()
              .rpc("get_server_member_timeouts", { p_server_id: serverId })
              .then(({ data }) => {
                if (timeoutSeq !== timeoutRefreshSeq.current) return;
                if (routeServerRef.current !== serverId || !data) return;
                const timeoutByUser = new Map(
                  data.map((item) => [item.user_id, item.timed_out_until]),
                );
                setMembers((prev) =>
                  prev.map((member) => {
                    const timeoutAt =
                      memberTimeoutAtRef.current.get(member.user_id) ?? 0;
                    if (timeoutAt >= timeoutStarted) return member;
                    const nextUntil = timeoutByUser.has(member.user_id)
                      ? (timeoutByUser.get(member.user_id) ?? null)
                      : member.user_id === user.id
                        ? (member.timed_out_until ?? null)
                        : null;
                    if ((member.timed_out_until ?? null) !== nextUntil) {
                      memberTimeoutAtRef.current.set(member.user_id, Date.now());
                    }
                    return {
                      ...member,
                      timed_out_until: nextUntil,
                    };
                  }),
                );
              });
          },
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "server_members",
            filter: `server_id=eq.${serverId}`,
          },
          (payload) => {
            const row = payload.new as {
              user_id?: string;
              nickname?: string | null;
              joined_at?: string;
              timed_out_until?: string | null;
            } | null;
            if (!row?.user_id || row.user_id === user.id) return;
            memberJoinAtRef.current.set(row.user_id, Date.now());
            memberLeaveAtRef.current.delete(row.user_id);
            memberChromeSeqRef.current += 1;
            void (async () => {
              const supabaseJoin = createClient();
              const [profiles, rolesResult] = await Promise.all([
                loadProfiles([row.user_id!]),
                supabaseJoin
                  .from("member_roles")
                  .select("role_id")
                  .eq("server_id", serverId)
                  .eq("user_id", row.user_id!),
              ]);
              // Fast server switch can leave this INSERT in flight for server A
              // after members[] already belongs to server B.
              if (routeServerRef.current !== serverId) return;
              const profile = profiles.find((p) => p.id === row.user_id);
              const roleIds = (rolesResult.data ?? []).map(
                (r) => r.role_id as string,
              );
              memberRoleAtRef.current.set(row.user_id!, Date.now());
              const timeoutStarted = Date.now();
              let timeoutResult = await supabaseJoin.rpc(
                "get_server_member_timeouts",
                { p_server_id: serverId },
              );
              if (timeoutResult.error || !timeoutResult.data) {
                timeoutResult = await supabaseJoin.rpc(
                  "get_server_member_timeouts",
                  { p_server_id: serverId },
                );
              }
              if (timeoutResult.error || !timeoutResult.data) {
                await new Promise((resolve) => window.setTimeout(resolve, 1500));
                if (routeServerRef.current !== serverId) return;
                timeoutResult = await supabaseJoin.rpc(
                  "get_server_member_timeouts",
                  { p_server_id: serverId },
                );
              }
              if (routeServerRef.current !== serverId) return;
              const timeoutRows = timeoutResult.data;
              const timeoutReadOk = !timeoutResult.error && !!timeoutRows;
              const timeoutSeq = timeoutReadOk
                ? ++timeoutRefreshSeq.current
                : timeoutRefreshSeq.current;
              const timeoutByUser = new Map(
                (timeoutRows ?? []).map((item) => [
                  item.user_id,
                  item.timed_out_until,
                ]),
              );
              const previousJoinedTimeout =
                membersRef.current.find((member) => member.user_id === row.user_id)
                  ?.timed_out_until ?? null;
              const joinedTimeout = timeoutReadOk
                ? timeoutByUser.has(row.user_id!)
                  ? (timeoutByUser.get(row.user_id!) ?? null)
                  : null
                : previousJoinedTimeout;
              const applyJoinedTimeout =
                timeoutReadOk && timeoutSeq === timeoutRefreshSeq.current;
              setMembers((prev) => {
                if (prev.some((member) => member.user_id === row.user_id)) {
                  return prev.map((member) => {
                    if (member.user_id !== row.user_id) return member;
                    const timeoutAt =
                      memberTimeoutAtRef.current.get(member.user_id) ?? 0;
                    const nextTimeout =
                      applyJoinedTimeout && timeoutAt < timeoutStarted
                        ? joinedTimeout
                        : (member.timed_out_until ?? null);
                    if (
                      applyJoinedTimeout &&
                      timeoutAt < timeoutStarted &&
                      (member.timed_out_until ?? null) !== nextTimeout
                    ) {
                      memberTimeoutAtRef.current.set(member.user_id, Date.now());
                    }
                    return {
                      ...member,
                      roleIds:
                        member.roleIds.length === 0 ? roleIds : member.roleIds,
                      timed_out_until: nextTimeout,
                    };
                  });
                }
                if (applyJoinedTimeout) {
                  memberTimeoutAtRef.current.set(row.user_id!, Date.now());
                }
                return [
                  ...prev,
                  {
                    user_id: row.user_id!,
                    nickname: row.nickname ?? null,
                    joined_at: row.joined_at ?? new Date().toISOString(),
                    timed_out_until: applyJoinedTimeout
                      ? joinedTimeout
                      : previousJoinedTimeout,
                    username: profile?.username ?? "Unknown",
                    avatar_url: profile?.avatar_url ?? null,
                    status: profile?.status ?? "offline",
                    status_text: profile?.status_text ?? null,
                    last_seen_at: profile?.last_seen_at ?? null,
                    bio: profile?.bio ?? null,
                    banner_url: profile?.banner_url ?? null,
                    banner_color: profile?.banner_color ?? null,
                    profile_tags: profile?.profile_tags ?? [],
                    roleIds,
                  },
                ];
              });
            })();
          },
        );
    }
    channel.subscribe((status) => {
      handleRealtimeStatus(status);
    });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, activeServerId, loadServers, navigate, realtimeEpoch]);

  // Live server icon / name / description updates for joined servers.
  useEffect(() => {
    if (!user) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`servers-live:${user.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "servers" },
        (payload) => {
          const row = payload.new as Tables<"servers"> | null;
          if (!row?.id) return;
          setServers((prev) => {
            if (!prev.some((server) => server.id === row.id)) return prev;
            return prev.map((server) =>
              server.id === row.id ? { ...server, ...row } : server,
            );
          });
          setPreviewServer((prev) =>
            prev && prev.id === row.id ? { ...prev, ...row } : prev,
          );
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, realtimeEpoch]);

  // Live role / member_role updates for member list colors + grouping.
  useEffect(() => {
    if (!activeServerId || previewMode) return;
    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;

    async function reloadRoles() {
      const requestId = ++rolesReloadRequest.current;
      const rolesApplyId = ++rolesApplySeqRef.current;
      const roleFetchStarted = Date.now();
      const channelApplyId = ++channelApplySeqRef.current;
      const catalogApplyId = ++catalogApplySeqRef.current;
      const [roleResult, rolesTable, channelResult, categoryResult] =
        await Promise.all([
          supabase.from("member_roles").select("*").eq("server_id", serverId),
          supabase.from("roles").select("*").eq("server_id", serverId),
          // Role grants/revokes change which channel rows RLS returns.
          fetchServerChannelsWithOverrides(serverId),
          fetchServerCategoriesWithOverrides(serverId),
        ]);
      if (cancelled || requestId !== rolesReloadRequest.current) return;
      if (rolesApplyId !== rolesApplySeqRef.current) return;
      if (routeServerRef.current !== serverId) return;
      // A failed refresh must not wipe roles and drop private voice access.
      if (roleResult.error || rolesTable.error || !rolesTable.data || !roleResult.data) {
        if (
          channelApplyId === channelApplySeqRef.current &&
          catalogApplyId === catalogApplySeqRef.current &&
          channelResult.data &&
          !channelResult.error
        ) {
          const nextChannels = channelResult.data as Channel[];
          setChannels(nextChannels);
          setChannelServerMap((prev) => {
            const next = { ...prev };
            for (const row of nextChannels) next[row.id] = serverId;
            return next;
          });
          setChannelCatalogTick((n) => n + 1);
        }
        if (
          channelApplyId === channelApplySeqRef.current &&
          catalogApplyId === catalogApplySeqRef.current &&
          categoryResult.data &&
          !categoryResult.error
        ) {
          setCategories(withCategoryOverrides(categoryResult.data));
        }
        return;
      }
      const nextRoles = rolesTable.data as Role[];
      setServerRoles(nextRoles);
      if (
        channelApplyId === channelApplySeqRef.current &&
        catalogApplyId === catalogApplySeqRef.current &&
        channelResult.data &&
        !channelResult.error
      ) {
        const nextChannels = channelResult.data as Channel[];
        setChannels(nextChannels);
        setChannelServerMap((prev) => {
          const next = { ...prev };
          for (const row of nextChannels) next[row.id] = serverId;
          return next;
        });
        setChannelCatalogTick((n) => n + 1);
      }
      if (
        channelApplyId === channelApplySeqRef.current &&
        catalogApplyId === catalogApplySeqRef.current &&
        categoryResult.data &&
        !categoryResult.error
      ) {
        setCategories(withCategoryOverrides(categoryResult.data));
      }
      if (
        channelApplyId === channelApplySeqRef.current &&
        catalogApplyId === catalogApplySeqRef.current &&
        channelResult.data &&
        !channelResult.error &&
        categoryResult.data &&
        !categoryResult.error
      ) {
        chromeSnapshotRef.current = {
          serverId,
          channels: channelResult.data as Channel[],
          categories: withCategoryOverrides(categoryResult.data),
        };
      }
      const rolesByUser = new Map<string, string[]>();
      for (const row of roleResult.data ?? []) {
        const list = rolesByUser.get(row.user_id) ?? [];
        list.push(row.role_id);
        rolesByUser.set(row.user_id, list);
      }
      setMembers((prev) =>
        prev.map((member) => {
          const roleAt = memberRoleAtRef.current.get(member.user_id) ?? 0;
          if (roleAt >= roleFetchStarted) return member;
          const roleIds = [...new Set(rolesByUser.get(member.user_id) ?? [])];
          memberRoleAtRef.current.set(member.user_id, Date.now());
          return { ...member, roleIds };
        }),
      );
      // Administrator grants clear timed_out_until without a membership UPDATE.
      const timeoutSeq = ++timeoutRefreshSeq.current;
      const timeoutStarted = Date.now();
      let timeoutResult = await supabase.rpc("get_server_member_timeouts", {
        p_server_id: serverId,
      });
      if (timeoutResult.error) {
        timeoutResult = await supabase.rpc("get_server_member_timeouts", {
          p_server_id: serverId,
        });
      }
      if (
        cancelled ||
        requestId !== rolesReloadRequest.current ||
        timeoutSeq !== timeoutRefreshSeq.current ||
        routeServerRef.current !== serverId ||
        timeoutResult.error ||
        !timeoutResult.data
      ) {
        return;
      }
      const timeoutByUser = new Map(
        timeoutResult.data.map((item) => [item.user_id, item.timed_out_until]),
      );
      const selfId = userIdRef.current;
      setMembers((prev) =>
        prev.map((member) => {
          const timeoutAt = memberTimeoutAtRef.current.get(member.user_id) ?? 0;
          if (timeoutAt >= timeoutStarted) return member;
          const nextUntil = timeoutByUser.has(member.user_id)
            ? (timeoutByUser.get(member.user_id) ?? null)
            : member.user_id === selfId
              ? (member.timed_out_until ?? null)
              : null;
          if ((member.timed_out_until ?? null) === nextUntil) return member;
          memberTimeoutAtRef.current.set(member.user_id, Date.now());
          return { ...member, timed_out_until: nextUntil };
        }),
      );
    }

    void reloadRoles();

    const channel = supabase
      .channel(`server-roles:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "roles",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void reloadRoles();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "member_roles",
          filter: `server_id=eq.${serverId}`,
        },
        (payload) => {
          const row = (payload.new ?? payload.old) as {
            user_id?: string;
          } | null;
          if (row?.user_id) {
            memberRoleAtRef.current.set(row.user_id, Date.now());
          }
          void reloadRoles();
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [activeServerId, previewMode, realtimeEpoch]);

  // Live channel / category rows (permission overrides → VIEW_CHANNEL visibility).
  useEffect(() => {
    if (!activeServerId || previewMode) return;
    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;

    async function reloadChannelsAndCategories() {
      const requestId = ++catalogApplySeqRef.current;
      const channelApplyId = ++channelApplySeqRef.current;
      const [channelResult, categoryResult] = await Promise.all([
        fetchServerChannelsWithOverrides(serverId),
        fetchServerCategoriesWithOverrides(serverId),
      ]);
      if (
        cancelled ||
        requestId !== catalogApplySeqRef.current ||
        channelApplyId !== channelApplySeqRef.current ||
        routeServerRef.current !== serverId
      ) {
        return;
      }
      if (channelResult.error || categoryResult.error) {
        const chrome = chromeSnapshotRef.current;
        if (chrome?.serverId === serverId) {
          if (channelResult.error) {
            setChannels(chrome.channels);
            setChannelServerMap((prev) => {
              const next = { ...prev };
              for (const row of chrome.channels) next[row.id] = serverId;
              return next;
            });
            setChannelCatalogTick((n) => n + 1);
          }
          if (categoryResult.error) setCategories(chrome.categories);
        }
        return;
      }
      if (channelResult.data && !channelResult.error) {
        const nextChannels = channelResult.data as Channel[];
        setChannels(nextChannels);
        setChannelServerMap((prev) => {
          const next = { ...prev };
          for (const row of nextChannels) next[row.id] = serverId;
          return next;
        });
        setChannelCatalogTick((n) => n + 1);
      }
      if (categoryResult.data && !categoryResult.error) {
        setCategories(withCategoryOverrides(categoryResult.data));
      }
      if (
        channelResult.data &&
        !channelResult.error &&
        categoryResult.data &&
        !categoryResult.error
      ) {
        chromeSnapshotRef.current = {
          serverId,
          channels: channelResult.data as Channel[],
          categories: withCategoryOverrides(categoryResult.data),
        };
      }
    }
    const reloadCatalog = () => {
      void reloadChannelsAndCategories();
    };
    catalogReloadRef.current = reloadCatalog;
    void reloadChannelsAndCategories();
    // Overwrite View Channel loss does not deliver a Realtime UPDATE to the
    // victim, because they can no longer SELECT the hidden row. Refetch the
    // catalog so the sidebar and open channel drop without waiting for reconnect.
    const catalogTimer = window.setInterval(() => {
      void reloadChannelsAndCategories();
    }, 15_000);

    const channel = supabase
      .channel(`channels-visibility:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "channels",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void reloadChannelsAndCategories();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "channel_categories",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          void reloadChannelsAndCategories();
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      cancelled = true;
      window.clearInterval(catalogTimer);
      if (catalogReloadRef.current === reloadCatalog) {
        catalogReloadRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [activeServerId, previewMode, realtimeEpoch]);

  useEffect(() => {
    if (!forwardMessage || !user || viewAsRoleId) {
      setForwardChannelsByServer(null);
      return;
    }
    let cancelled = false;
    const supabase = createClient();
    const requireAttach = attachmentsFromMessage(forwardMessage).length > 0;
    void supabase.rpc("list_forward_channels", {
      p_require_attach: requireAttach,
    }).then(({ data, error }) => {
      if (cancelled || error || !data) return;
      const grouped: Record<string, Channel[]> = {};
      for (const row of data) {
        const channel = {
          id: row.id,
          server_id: row.server_id,
          name: row.name,
          type: row.type,
        } as Channel;
        grouped[row.server_id] = [...(grouped[row.server_id] ?? []), channel];
      }
      setForwardChannelsByServer(grouped);
    });
    return () => {
      cancelled = true;
    };
  }, [forwardMessage, user, viewAsRoleId]);

  // Live channel threads (new / archived) for the open server.
  useEffect(() => {
    if (!activeServerId || previewMode) return;
    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;
    const reloadThreads = (attempt = 0) => {
      const requestId = ++channelThreadsRequest.current;
      void supabase
        .rpc("list_channel_threads", { p_server_id: serverId })
        .then(({ data, error: threadsError }) => {
          if (
            cancelled ||
            requestId !== channelThreadsRequest.current ||
            routeServerRef.current !== serverId
          ) {
            return;
          }
          if (threadsError) {
            if (attempt < 4) {
              window.setTimeout(
                () => reloadThreads(attempt + 1),
                350 * (attempt + 1),
              );
            }
            return;
          }
          setChannelThreads(data ?? []);
          setThreadsReadyFor(serverId);
        });
    };
    reloadThreads();
    const channel = supabase
      .channel(`channel-threads:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "channel_threads",
          filter: `server_id=eq.${serverId}`,
        },
        () => {
          if (routeServerRef.current !== serverId) return;
          reloadThreads();
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [activeServerId, previewMode, realtimeEpoch, viewAccessTick, blockedIds, ignoredIds]);

  // Keep profile cards aware of the active server's roles.
  const setServerMemberRoles = profileUi?.setServerMemberRoles;
  useEffect(() => {
    if (!setServerMemberRoles) return;
    if (pane !== "server" || !activeServerId) {
      setServerMemberRoles(null);
      return;
    }
    const roleIdsByUserId: Record<string, string[]> = {};
    const nicknamesByUserId: Record<string, string> = {};
    for (const member of members) {
      // Preview guests cannot read roles. Nicknames still come from the roster.
      if (!previewMode) roleIdsByUserId[member.user_id] = member.roleIds;
      const nick = member.nickname?.trim();
      if (nick) nicknamesByUserId[member.user_id] = nick;
    }
    setServerMemberRoles({
      serverId: activeServerId,
      roles: previewMode ? [] : serverRoles,
      roleIdsByUserId,
      nicknamesByUserId,
    });
  }, [
    setServerMemberRoles,
    pane,
    activeServerId,
    previewMode,
    members,
    serverRoles,
  ]);

  // Keep voice realtime subscriptions stable — do not remount when loadingServers flips.
  const loadingServersRef = useRef(loadingServers);
  loadingServersRef.current = loadingServers;

  useEffect(() => {
    if (!activeServerId || previewMode) {
      setVoiceStates([]);
      return;
    }
    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;
    let reconcileTimer: number | null = null;

    voiceLeftTombstonesRef.current = new Map();
    const leftTombstones = voiceLeftTombstonesRef.current;

    function upsertLocal(row: VoiceState) {
      if (!row?.user_id || row.server_id !== serverId) return;
      const rowTs = Date.parse(row.updated_at || "") || 0;
      const tomb = leftTombstones.get(row.user_id);
      if (tomb != null && rowTs <= tomb) return;
      setVoiceStates((prev) => {
        const idx = prev.findIndex((state) => state.user_id === row.user_id);
        if (idx >= 0) {
          const cur = prev[idx]!;
          const curTs = Date.parse(cur.updated_at || "") || 0;
          if (rowTs && curTs && rowTs < curTs) return prev;
          if (
            cur.channel_id === row.channel_id &&
            cur.muted === row.muted &&
            cur.deafened === row.deafened &&
            cur.camera_on === row.camera_on &&
            cur.screen_on === row.screen_on &&
            cur.speaking === row.speaking &&
            cur.updated_at === row.updated_at
          ) {
            return prev;
          }
          const next = prev.slice();
          next[idx] = row;
          return next;
        }
        return [...prev, row];
      });
    }

    function removeLocal(userId: string, updatedAt?: string | null) {
      if (!userId) return;
      leftTombstones.set(
        userId,
        Date.parse(updatedAt || "") || Date.now(),
      );
      setVoiceStates((prev) => {
        if (!prev.some((state) => state.user_id === userId)) return prev;
        return prev.filter((state) => state.user_id !== userId);
      });
    }

    function scheduleReconcile(delayMs = 1_500) {
      if (reconcileTimer != null) window.clearTimeout(reconcileTimer);
      reconcileTimer = window.setTimeout(() => {
        reconcileTimer = null;
        void load(true);
      }, delayMs);
    }

    async function load(silent = false) {
      // Avoid competing with critical boot REST unless we're reconciling.
      if (!silent && loadingServersRef.current) return;
      const fetchStarted = Date.now();
      const { data, error: voiceError } = await supabase
        .from("voice_states")
        .select("*")
        .eq("server_id", serverId);
      if (cancelled) return;
      if (voiceError) {
        if (!silent) setError(voiceError.message);
        return;
      }
      const snapshot = (data ?? []).filter((row) => {
        const tomb = leftTombstones.get(row.user_id);
        if (tomb == null) return true;
        const ts = Date.parse(row.updated_at || "") || 0;
        return ts > tomb;
      });
      setVoiceStates((prev) => {
        const remaining = new Map(
          prev
            .filter((row) => row.server_id === serverId)
            .map((row) => [row.user_id, row]),
        );
        const next: VoiceState[] = [];
        for (const row of snapshot) {
          const current = remaining.get(row.user_id);
          remaining.delete(row.user_id);
          const rowTs = Date.parse(row.updated_at || "") || 0;
          const curTs = current ? Date.parse(current.updated_at || "") || 0 : 0;
          if (current && curTs && rowTs && curTs > rowTs) next.push(current);
          else next.push(row);
        }
        for (const row of remaining.values()) {
          const ts = Date.parse(row.updated_at || "") || 0;
          if (ts >= fetchStarted) next.push(row);
        }
        return next;
      });
    }

    // Initial snapshot — short yield so servers/messages keep pool priority.
    const boot = window.setTimeout(() => {
      void load(false);
    }, loadingServersRef.current ? 400 : 0);
    // If servers finish loading after boot skipped, pull once.
    const catchup = window.setTimeout(() => {
      if (!cancelled && !loadingServersRef.current) void load(true);
    }, 800);

    const channel = supabase
      .channel(`voice:${serverId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "voice_states",
          filter: `server_id=eq.${serverId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const oldRow = payload.old as {
              user_id?: string;
              updated_at?: string;
            };
            if (oldRow?.user_id) {
              const leftUserId = oldRow.user_id;
              // Refetch before tombstone — a fast rejoin INSERT can race the
              // DELETE handler and get dropped by a processing-time tombstone.
              void supabase
                .from("voice_states")
                .select("*")
                .eq("user_id", leftUserId)
                .eq("server_id", serverId)
                .maybeSingle()
                .then(({ data, error: seatError }) => {
                  if (cancelled) return;
                  if (seatError) return;
                  if (data) {
                    upsertLocal(data as VoiceState);
                    return;
                  }
                  setVoiceStates((prev) => {
                    const live = prev.find(
                      (state) => state.user_id === leftUserId,
                    );
                    const liveTs = Date.parse(live?.updated_at || "") || 0;
                    const deleteTs = Date.parse(oldRow.updated_at || "") || 0;
                    if (live && liveTs > deleteTs) return prev;
                    leftTombstones.set(
                      leftUserId,
                      deleteTs || Date.now(),
                    );
                    if (!live) return prev;
                    return prev.filter((state) => state.user_id !== leftUserId);
                  });
                });
            }
            scheduleReconcile(2_000);
            return;
          }
          const row = payload.new as VoiceState;
          upsertLocal(row);
          // Heartbeat UPDATEs are frequent — only reconcile on join INSERT.
          if (payload.eventType === "INSERT") scheduleReconcile(2_000);
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          scheduleReconcile(0);
        }
        handleRealtimeStatus(status);
      });

    function onVisibleOrOnline() {
      if (document.visibilityState === "hidden") return;
      void load(true);
    }
    document.addEventListener("visibilitychange", onVisibleOrOnline);
    window.addEventListener("online", onVisibleOrOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(boot);
      window.clearTimeout(catchup);
      if (reconcileTimer != null) window.clearTimeout(reconcileTimer);
      document.removeEventListener("visibilitychange", onVisibleOrOnline);
      window.removeEventListener("online", onVisibleOrOnline);
      void supabase.removeChannel(channel);
    };
  }, [activeServerId, previewMode, blockedIds, inboundBlockedIds, realtimeEpoch]);

  // Initial/paged channel history — independent of realtimeEpoch so a flaky
  // websocket cannot cancel in-flight loads or restart the 20s timeout loop.
  useEffect(() => {
    if (!activeChannelId) return;
    // Wait for membership/servers so those GETs aren't starved behind message RPC.
    if (loadingServers || channelPending) return;
    // No-view / private deep links: teardown effect clears state; don't fetch.
    // Use the ref — this effect is declared before canViewActiveChannel's useMemo.
    if (!canViewActiveChannelRef.current) return;
    // Skip only when we already know this isn't a text/voice chat channel.
    if (
      activeChannel &&
      activeChannel.type !== "text" &&
      activeChannel.type !== "voice"
    ) {
      return;
    }

    const channelId = activeChannelId;
    const supabase = createClient();
    const requestId = ++messagesRequest.current;
    let cancelled = false;
    const channelChanged = messagesChannelRef.current !== channelId;
    if (channelChanged) {
      messagesChannelRef.current = channelId;
      setMessages([]);
      setReactions([]);
      setChannelHasMore(false);
      setThreadHasMore(false);
      setActiveThreadId(null);
      setPollVotesByMessage({});
      setChannelMessagesLoadedFor(null);
    }
    // Sync: show loading before first paint of the new channel so scroll-to-bottom
    // waits for the real message list instead of locking onto stale content.
    setLoadingChannelMessages(true);
    setError((prev) =>
      prev === "Timed out loading messages. Try again." ? null : prev,
    );

    function stillCurrent() {
      return (
        !cancelled &&
        requestId === messagesRequest.current &&
        activeChannelRef.current === channelId
      );
    }

    async function applyMessages(
      nextMessages: ChatMessage[],
      reactionRows: Tables<"message_reactions">[] | null,
      hasMore: boolean,
      parentsAuthoritative = true,
      fetchStartedAt = Date.now(),
    ) {
      if (!stillCurrent()) return;
      // Merge by id so a realtime insert during the query is not wiped.
      const merged = (() => {
        const fetchedIds = new Set(nextMessages.map((row) => row.id));
        const coversAll = !hasMore;
        const oldestFetchedTs = nextMessages.reduce(
          (min, row) => Math.min(min, Date.parse(row.created_at)),
          Infinity,
        );
        const map = new Map<string, ChatMessage>();
        for (const row of messagesRef.current) {
          const deletedAt = messageDeletedAtRef.current.get(row.id) ?? 0;
          if (deletedAt >= fetchStartedAt) continue;
          const isTemp = row.id.startsWith("temp-");
          const isThreadReply = Boolean(row.thread_id);
          const rowTs = Date.parse(row.created_at);
          const arrivedDuringFetch =
            !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
          const inWindow =
            coversAll ||
            (nextMessages.length > 0 && rowTs >= oldestFetchedTs);
          if (
            !isTemp &&
            !isThreadReply &&
            !arrivedDuringFetch &&
            inWindow &&
            !fetchedIds.has(row.id)
          ) {
            continue;
          }
          map.set(row.id, row);
        }
        for (const row of nextMessages) {
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            continue;
          }
          map.set(row.id, keepNewerEdit(map.get(row.id), row));
        }
        if (parentsAuthoritative) dropDeletedReplyParents(map, nextMessages);
        return [...map.values()].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
      })();
      const stubbed = parentsAuthoritative
        ? await stubGoneReplyParents(merged, "messages")
        : merged;
      if (!stillCurrent()) return;
      setMessages((prev) =>
        mergeLiveTimelineRows(
          stubbed,
          prev,
          fetchStartedAt,
          true,
          messageDeletedAtRef.current,
          pinMutatedAtRef.current,
        ),
      );
      if (reactionRows) {
        setReactions((prev) =>
          mergeReactionSnapshot(
            prev,
            new Set(nextMessages.map((message) => message.id)),
            reactionRows,
            fetchStartedAt,
            reactionMutatedAtRef.current,
            reactionDeletedAtRef.current,
          ),
        );
      }
      setChannelHasMore(hasMore);
      const listsReady =
        relationListsReadyRef.current && inboundReadyRef.current;
      const hiddenUnreadAuthor = (userId: string | null | undefined) =>
        !!userId &&
        (blockedIdsRef.current.includes(userId) ||
          ignoredIdsRef.current.includes(userId) ||
          inboundBlockedIdsRef.current.includes(userId));
      const newest = listsReady
        ? [...nextMessages]
            .reverse()
            .find(
              (message) =>
                !message.is_system &&
                !message.thread_id &&
                message.user_id !== user?.id &&
                !hiddenUnreadAuthor(message.user_id),
            )?.created_at
        : undefined;
      if (newest) {
        setLastMessageAt((prev) => {
          const cur = prev[channelId];
          if (!cur || Date.parse(newest) >= Date.parse(cur)) {
            return cur === newest ? prev : { ...prev, [channelId]: newest };
          }
          // Drop a stale own-send timestamp, but keep a live other-author
          // insert that landed while this page was loading.
          const liveOther = messagesRef.current.some(
            (message) =>
              message.channel_id === channelId &&
              !message.thread_id &&
              !message.is_system &&
              message.user_id !== user?.id &&
              !hiddenUnreadAuthor(message.user_id) &&
              Date.parse(message.created_at) > Date.parse(newest),
          );
          if (liveOther) return prev;
          return { ...prev, [channelId]: newest };
        });
      } else if (listsReady && !hasMore) {
        setLastMessageAt((prev) => {
          if (!(channelId in prev)) return prev;
          const liveOther = messagesRef.current.some(
            (message) =>
              message.channel_id === channelId &&
              !message.thread_id &&
              !message.is_system &&
              message.user_id !== user?.id &&
              !hiddenUnreadAuthor(message.user_id),
          );
          if (liveOther) return prev;
          const next = { ...prev };
          delete next[channelId];
          return next;
        });
      }
      setChannelMessagesLoadedFor(channelId);
      setLoadingChannelMessages(false);
      setError((prev) =>
        prev === "Timed out loading messages. Try again." ? null : prev,
      );
    }

    async function loadPreviewMessages() {
      const historySeq = ++previewHistorySeqRef.current;
      const result = await loadPublicChannelMessages(channelId);
      if (!stillCurrent() || historySeq !== previewHistorySeqRef.current) {
        if (stillCurrent()) setLoadingChannelMessages(false);
        return;
      }
      if (result.error) {
        setError(result.error);
        if (
          channelChanged ||
          /view channel|not a server member|not authenticated|preview/i.test(
            result.error,
          )
        ) {
          setMessages([]);
          setReactions([]);
          setChannelHasMore(false);
          setPinsOpen(false);
          setPinnedExtra([]);
          setForwardMessage(null);
          setPollVotesByMessage({});
        }
        setLoadingChannelMessages(false);
        return;
      }
      const fetchStartedAt = Date.now();
      let reactionRows = await loadPublicMessageReactions(
        result.messages.map((message) => message.id),
      );
      if (!reactionRows) {
        reactionRows = await loadPublicMessageReactions(
          result.messages.map((message) => message.id),
        );
      }
      if (!stillCurrent() || historySeq !== previewHistorySeqRef.current) {
        if (stillCurrent()) setLoadingChannelMessages(false);
        return;
      }
      if (!reactionRows && messagesRef.current.length > 0) {
        // Keep the last good preview history when reactions fail on reload.
        setLoadingChannelMessages(false);
        return;
      }
      await applyMessages(
        result.messages,
        reactionRows,
        result.hasMore,
        false,
        fetchStartedAt,
      );
      const pollIds = result.messages
        .filter((message) => message.message_kind === "poll")
        .map((message) => message.id);
      if (pollIds.length > 0) {
        let votes = await loadPublicPollVotes(pollIds);
        if (!votes) votes = await loadPublicPollVotes(pollIds);
        if (
          !stillCurrent() ||
          historySeq !== previewHistorySeqRef.current ||
          !votes
        ) {
          return;
        }
        setPollVotesByMessage((prev) =>
          mergePollVoteSnapshot(
            prev,
            pollIds,
            flattenPollVotes(votes),
            fetchStartedAt,
            voteMutatedAtRef.current,
          ),
        );
      }
    }

    async function load() {
      const fetchStartedAt = Date.now();
      const result = await loadChannelMessages(channelId);
      if (!stillCurrent()) return;
      if (result.error) {
        setError(result.error);
        if (
          channelChanged ||
          /view channel|not a server member|not authenticated/i.test(
            result.error,
          )
        ) {
          setMessages([]);
          setReactions([]);
          setChannelHasMore(false);
          setChannelMessagesLoadedFor(null);
          setPinsOpen(false);
          setPinnedExtra([]);
          setForwardMessage(null);
          setPollVotesByMessage({});
          catalogReloadRef.current?.();
        }
        setLoadingChannelMessages(false);
        return;
      }
      let reactionRows: Tables<"message_reactions">[] | null =
        result.reactions ?? [];
      if ("reactionsLoaded" in result && result.reactionsLoaded === false) {
        const ids = result.messages.map((message) => message.id);
        if (ids.length > 0) {
          const { data, error: reactionError } = await supabase
            .from("message_reactions")
            .select("*")
            .in("message_id", ids);
          if (!stillCurrent()) return;
          reactionRows = reactionError ? null : (data ?? []);
        }
      }
      await applyMessages(
        result.messages,
        reactionRows,
        result.hasMore,
        !("reactionsLoaded" in result) || result.reactionsLoaded !== false,
        fetchStartedAt,
      );
      const pollIds = result.messages
        .filter((message) => message.message_kind === "poll")
        .map((message) => message.id);
      if (pollIds.length > 0) {
        let votes:
          | { message_id: string; user_id: string; option_index: number }[]
          | null = null;
        let votesError: { message: string } | null = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const resultVotes = await supabase
            .from("poll_votes")
            .select("message_id, user_id, option_index")
            .in("message_id", pollIds);
          votes = resultVotes.data;
          votesError = resultVotes.error;
          if (!votesError) break;
        }
        if (!stillCurrent() || votesError) return;
        setPollVotesByMessage((prev) =>
          mergePollVoteSnapshot(
            prev,
            pollIds,
            votes ?? [],
            fetchStartedAt,
            voteMutatedAtRef.current,
          ),
        );
      }
    }

    const loadTimeout = window.setTimeout(() => {
      if (!stillCurrent()) return;
      // Soft UI only — do not cancel the in-flight fetch (slow PostgREST still 200s).
      setLoadingChannelMessages(false);
      setError((prev) => prev ?? "Timed out loading messages. Try again.");
    }, 45_000);

    if (previewMode) {
      void loadPreviewMessages().finally(() => {
        window.clearTimeout(loadTimeout);
      });
    } else {
      void load().finally(() => {
        window.clearTimeout(loadTimeout);
      });
    }

    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
    };
  }, [activeChannelId, activeChannel?.type, previewMode, loadingServers, channelPending, viewAccessTick, viewAsRoleId]);

  // Realtime for the open channel — remounts on realtimeEpoch only.
  useEffect(() => {
    if (!activeChannelId || previewMode) return;
    if (channelPending || !canViewActiveChannelRef.current) return;
    if (
      activeChannel &&
      activeChannel.type !== "text" &&
      activeChannel.type !== "voice"
    ) {
      return;
    }

    const channelId = activeChannelId;
    const supabase = createClient();
    let cancelled = false;

    function stillCurrent() {
      return (
        !cancelled &&
        messagesChannelRef.current === channelId &&
        activeChannelRef.current === channelId
      );
    }

    const channel = supabase
      .channel(`messages:${channelId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `channel_id=eq.${channelId}`,
        },
        async (payload) => {
          if (!stillCurrent()) return;
          const row = payload.new as Tables<"messages">;
          const full = await loadSingleMessage(row.id);
          if (!stillCurrent() || !full) return;
          if (full.channel_id && full.channel_id !== channelId) return;
          if (messageDeletedAtRef.current.has(full.id)) return;
          const nextMessage = full;
          setMessages((prev) => mergeIncoming(prev, nextMessage));
          const liveNeedle = searchQueryRef.current.trim().toLowerCase();
          if (
            searchOpenRef.current &&
            liveNeedle &&
            !activeThreadIdRef.current &&
            nextMessage.thread_id &&
            nextMessage.channel_id === channelId &&
            !isMessageHidden(nextMessage.user_id) &&
            !(
              historyLimitedRef.current &&
              Date.parse(nextMessage.created_at) < Date.now() - 60_000
            )
          ) {
            setSearchExtraHits((prev) =>
              prev.some((message) => message.id === nextMessage.id)
                ? prev.map((message) =>
                    message.id === nextMessage.id ? nextMessage : message,
                  )
                : [nextMessage, ...prev],
            );
          }
          void (async () => {
            const voteFetchStartedAt = Date.now();
            const supabaseLive = createClient();
            const [{ data: reactionRows }, firstVotes] = await Promise.all([
              supabaseLive
                .from("message_reactions")
                .select("*")
                .eq("message_id", nextMessage.id),
              nextMessage.message_kind === "poll"
                ? supabaseLive
                    .from("poll_votes")
                    .select("message_id, user_id, option_index")
                    .eq("message_id", nextMessage.id)
                : Promise.resolve({
                    data: [] as { user_id: string; option_index: number }[],
                    error: null,
                  }),
            ]);
            let voteResult = firstVotes;
            if (nextMessage.message_kind === "poll" && voteResult.error) {
              voteResult = await supabaseLive
                .from("poll_votes")
                .select("message_id, user_id, option_index")
                .eq("message_id", nextMessage.id);
            }
            if (!stillCurrent()) return;
            if (reactionRows) {
              setReactions((prev) =>
                mergeReactionSnapshot(
                  prev,
                  new Set([nextMessage.id]),
                  reactionRows as Reaction[],
                  voteFetchStartedAt,
                  reactionMutatedAtRef.current,
                  reactionDeletedAtRef.current,
                ),
              );
            }
            if (
              nextMessage.message_kind === "poll" &&
              !voteResult.error &&
              voteResult.data
            ) {
              setPollVotesByMessage((prev) =>
                mergePollVoteSnapshot(
                  prev,
                  [nextMessage.id],
                  voteResult.data.map((vote) => ({
                    message_id: nextMessage.id,
                    user_id: vote.user_id,
                    option_index: vote.option_index,
                  })),
                  voteFetchStartedAt,
                  voteMutatedAtRef.current,
                ),
              );
            }
          })();
          if (
            !nextMessage.thread_id &&
            !nextMessage.is_system &&
            !blockedIdsRef.current.includes(nextMessage.user_id) &&
            !ignoredIdsRef.current.includes(nextMessage.user_id) &&
            !inboundBlockedIdsRef.current.includes(nextMessage.user_id) &&
            nextMessage.user_id !== userIdRef.current
          ) {
            setLastMessageAt((prev) => ({
              ...prev,
              [channelId]: nextMessage.created_at,
            }));
          }
          // Message sent → drop that user's typing indicator immediately.
          if (nextMessage.user_id && nextMessage.user_id !== userIdRef.current) {
            const hidden =
              blockedIdsRef.current.includes(nextMessage.user_id) ||
              ignoredIdsRef.current.includes(nextMessage.user_id) ||
              inboundBlockedIdsRef.current.includes(nextMessage.user_id);
            if (!hidden) playSound("message-receive");
            setTypingUsers((prev) => {
              if (!prev[nextMessage.user_id]) return prev;
              const next = { ...prev };
              delete next[nextMessage.user_id];
              return next;
            });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `channel_id=eq.${channelId}`,
        },
        (payload) => {
          if (!stillCurrent()) return;
          const row = payload.new as Tables<"messages">;
          const patchLiveMessage = (message: ChatMessage) => {
            if (message.id === row.id) {
              const kept = keepNewerEdit(message, {
                ...message,
                content: row.content,
                edited_at: row.edited_at,
                attachment_url: row.attachment_url,
                attachment_type: row.attachment_type,
                attachments: row.attachments ?? [],
              });
              return {
                ...kept,
                pinned: row.pinned,
                reply_to_id: row.reply_to_id,
              };
            }
            if (message.reply_to_id === row.id && message.reply_to) {
              const hideQuote =
                historyLimitedRef.current &&
                Date.parse(row.created_at) < Date.now() - 60_000;
              return {
                ...message,
                reply_to: {
                  ...message.reply_to,
                  content: hideQuote
                    ? "Original message was deleted."
                    : row.content,
                },
              };
            }
            return message;
          };
          setOpenThreadStarter((prev) => (prev ? patchLiveMessage(prev) : prev));
          setSearchExtraHits((prev) => prev.map(patchLiveMessage));
          setMessages((prev) =>
            prev.map((message) => {
              if (message.id === row.id) {
                const kept = keepNewerEdit(message, {
                  ...message,
                  content: row.content,
                  edited_at: row.edited_at,
                  attachment_url: row.attachment_url,
                  attachment_type: row.attachment_type,
                  attachments: row.attachments ?? [],
                });
                // Pin / reply metadata always follow the live row.
                return {
                  ...kept,
                  pinned: row.pinned,
                  reply_to_id: row.reply_to_id,
                };
              }
              if (message.reply_to_id === row.id && message.reply_to) {
                const hideQuote =
                  historyLimitedRef.current &&
                  Date.parse(row.created_at) < Date.now() - 60_000;
                return {
                  ...message,
                  reply_to: {
                    ...message.reply_to,
                    content: hideQuote
                      ? "Original message was deleted."
                      : row.content,
                  },
                };
              }
              return message;
            }),
          );
          // Keep pinnedExtra in sync with remote unpins/edits.
          const previousPinned = messagesRef.current.find(
            (message) => message.id === row.id,
          )?.pinned;
          if (previousPinned !== undefined && previousPinned !== row.pinned) {
            pinMutatedAtRef.current.set(row.id, Date.now());
          } else if (previousPinned === undefined && !row.pinned) {
            pinMutatedAtRef.current.set(row.id, Date.now());
          }
          setPinnedExtra((prev) => {
            if (!row.pinned) {
              return prev.some((m) => m.id === row.id)
                ? prev.filter((m) => m.id !== row.id)
                : prev;
            }
            return prev.map((m) =>
              m.id === row.id
                ? keepNewerEdit(m, {
                    ...m,
                    content: row.content,
                    edited_at: row.edited_at,
                    pinned: row.pinned,
                  })
                : m,
            );
          });
          // A remote pin of a message outside the loaded timeline is absent
          // from pinnedExtra until the panel is reopened.
          if (row.pinned && pinsOpenRef.current) {
            void (async () => {
              const mutatedAtStart = pinMutatedAtRef.current.get(row.id) ?? 0;
              const full = await loadSingleMessage(row.id);
              if (!stillCurrent() || !full?.pinned) return;
              if (full.channel_id && full.channel_id !== channelId) return;
              if ((messageDeletedAtRef.current.get(full.id) ?? 0) > 0) return;
              setPinnedExtra((prev) => {
                const livePinned =
                  messagesRef.current.find((message) => message.id === full.id)
                    ?.pinned ??
                  prev.find((message) => message.id === full.id)?.pinned;
                if (livePinned === false) return prev;
                if (
                  (pinMutatedAtRef.current.get(full.id) ?? 0) !==
                    mutatedAtStart &&
                  !livePinned
                ) {
                  return prev;
                }
                if (prev.some((message) => message.id === full.id)) {
                  return prev.map((message) =>
                    message.id === full.id
                      ? keepNewerEdit(message, full)
                      : message,
                  );
                }
                return [full, ...prev];
              });
            })();
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "messages",
          filter: `channel_id=eq.${channelId}`,
        },
        (payload) => {
          if (!stillCurrent()) return;
          const row = payload.old as { id?: string };
          if (!row.id) return;
          messageDeletedAtRef.current.set(row.id, Date.now());
          pinMutatedAtRef.current.set(row.id, Date.now());
          setReplyTo((prev) => (prev?.id === row.id ? null : prev));
          setPinnedExtra((prev) =>
            prev.some((m) => m.id === row.id)
              ? prev.filter((m) => m.id !== row.id)
              : prev,
          );
          setOpenThreadStarter((prev) =>
            prev?.id === row.id ? null : prev,
          );
          setSearchExtraHits((prev) =>
            prev.filter((message) => message.id !== row.id),
          );
          setMessages((prev) =>
            prev
              .filter((message) => message.id !== row.id)
              .map((message) =>
                message.reply_to_id === row.id
                  ? {
                      ...message,
                      reply_to: {
                        id: row.id!,
                        content: "Original message was deleted.",
                        user_id: message.reply_to?.user_id ?? "",
                        profiles: message.reply_to?.profiles ?? null,
                      },
                    }
                  : message,
              ),
          );
          if (!relationListsReadyRef.current || !inboundReadyRef.current) {
            return;
          }
          const lastSeq = (lastMessageSeqRef.current.get(channelId) ?? 0) + 1;
          lastMessageSeqRef.current.set(channelId, lastSeq);
          void fetchLastMessageMap(
            [channelId],
            [
              ...blockedIdsRef.current,
              ...ignoredIdsRef.current,
              ...inboundBlockedIdsRef.current,
              ...(userIdRef.current ? [userIdRef.current] : []),
            ],
          ).then(({ map: lastMap, failedIds }) => {
            if (!stillCurrent() || failedIds.has(channelId)) return;
            if (lastMessageSeqRef.current.get(channelId) !== lastSeq) return;
            setLastMessageAt((prev) => {
              const nextAt = lastMap[channelId];
              if (!nextAt) {
                if (!(channelId in prev)) return prev;
                const next = { ...prev };
                delete next[channelId];
                return next;
              }
              if (prev[channelId] === nextAt) return prev;
              return { ...prev, [channelId]: nextAt };
            });
          });
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });

    const pollChannel = supabase
      .channel(`poll-votes:${channelId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "poll_votes",
        },
        (payload) => {
          if (!stillCurrent()) return;
          if (payload.eventType === "DELETE") {
            const row = payload.old as {
              message_id?: string;
              user_id?: string;
              option_index?: number;
            };
            if (!row.message_id || !row.user_id) return;
            if (!messageIdsRef.current.has(row.message_id)) return;
            voteMutatedAtRef.current.set(
              `${row.message_id}:${row.user_id}`,
              Date.now(),
            );
            setPollVotesByMessage((prev) => {
              const list = prev[row.message_id!] ?? [];
              if (list.length === 0) return prev;
              const nextList = list.filter(
                (vote) =>
                  !(
                    vote.user_id === row.user_id &&
                    (row.option_index == null ||
                      vote.option_index === row.option_index)
                  ),
              );
              return { ...prev, [row.message_id!]: nextList };
            });
            return;
          }
          const row = payload.new as {
            message_id?: string;
            user_id?: string;
            option_index?: number;
          };
          if (
            !row.message_id ||
            !row.user_id ||
            typeof row.option_index !== "number"
          ) {
            return;
          }
          if (!messageIdsRef.current.has(row.message_id)) return;
          voteMutatedAtRef.current.set(
            `${row.message_id}:${row.user_id}`,
            Date.now(),
          );
          setPollVotesByMessage((prev) => {
            if (!(row.message_id! in prev)) return prev;
            const list = prev[row.message_id!] ?? [];
            const without = list.filter(
              (vote) =>
                !(
                  vote.user_id === row.user_id &&
                  vote.option_index === row.option_index
                ),
            );
            // Single-choice polls historically had one row per user; drop other
            // options for this user when a new vote lands (multi keeps many).
            const pollMsg =
              messagesRef.current.find(
                (message) => message.id === row.message_id,
              ) ??
              (openThreadStarterRef.current?.id === row.message_id
                ? openThreadStarterRef.current
                : null) ??
              searchExtraHitsRef.current.find(
                (message) => message.id === row.message_id,
              );
            const allowMultiple = pollAllowsMultiple(pollMsg?.poll);
            const cleaned = allowMultiple
              ? without
              : without.filter((vote) => vote.user_id !== row.user_id);
            return {
              ...prev,
              [row.message_id!]: [
                ...cleaned,
                {
                  user_id: row.user_id!,
                  option_index: row.option_index!,
                },
              ],
            };
          });
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
      void supabase.removeChannel(pollChannel);
    };
  }, [activeChannelId, activeChannel?.type, previewMode, realtimeEpoch, channelPending, viewAccessTick]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("messenger-reactions")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "message_reactions" },
        (payload) => {
          const row = payload.new as Reaction;
          if (!messageIdsRef.current.has(row.message_id)) return;
          reactionMutatedAtRef.current.set(row.id, Date.now());
          reactionDeletedAtRef.current.delete(row.id);
          setReactions((prev) => upsertReaction(prev, row));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "message_reactions" },
        (payload) => {
          const row = payload.old as Partial<Reaction>;
          if (!row.id) return;
          reactionDeletedAtRef.current.set(row.id, Date.now());
          reactionMutatedAtRef.current.delete(row.id);
          setReactions((prev) => prev.filter((reaction) => reaction.id !== row.id));
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "dm_message_reactions" },
        (payload) => {
          const row = payload.new as Reaction;
          if (!messageIdsRef.current.has(row.message_id)) return;
          reactionMutatedAtRef.current.set(row.id, Date.now());
          reactionDeletedAtRef.current.delete(row.id);
          setReactions((prev) => upsertReaction(prev, row));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "dm_message_reactions" },
        (payload) => {
          const row = payload.old as Partial<Reaction>;
          if (!row.id) return;
          reactionDeletedAtRef.current.set(row.id, Date.now());
          reactionMutatedAtRef.current.delete(row.id);
          setReactions((prev) => prev.filter((reaction) => reaction.id !== row.id));
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [realtimeEpoch]);

  useEffect(() => {
    if (!activeConversationId) {
      setDmMessages([]);
      setReactions([]);
      setDmMessagesLoadedFor(null);
      return;
    }
    if (dmConversationUnavailable) {
      setDmMessages([]);
      setReactions([]);
      setDmHasMore(false);
      setLoadingDmMessages(false);
      setDmMessagesLoadedFor(null);
      return;
    }
    setDmMessagesLoadedFor(null);
    const conversationId = activeConversationId;
    const requestId = ++dmMessagesRequest.current;
    const supabase = createClient();
    let cancelled = false;
    let retryTimer: number | null = null;
    // Clear immediately so rapid DM switches never flash the previous thread.
    setDmMessages([]);
    setReactions([]);
    setDmHasMore(false);
    setLoadingDmMessages(true);
    function stillCurrent() {
      return (
        !cancelled &&
        requestId === dmMessagesRequest.current &&
        conversationRef.current === conversationId
      );
    }

    async function load() {
      const fetchStartedAt = Date.now();
      let { data, error: dmError } = await supabase
        .from("dm_messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(CHANNEL_MESSAGE_PAGE_SIZE);
      if ((dmError || !data) && stillCurrent()) {
        ({ data, error: dmError } = await supabase
          .from("dm_messages")
          .select("*")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: false })
          .limit(CHANNEL_MESSAGE_PAGE_SIZE));
      }
      if (!stillCurrent()) return;
      if (dmError || !data) {
        setError(dmError?.message ?? "Failed to load direct messages");
        if (dmMessagesRef.current.length === 0) {
          setLoadingDmMessages(true);
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (stillCurrent()) void load();
          }, 1500);
          return;
        }
        setLoadingDmMessages(false);
        return;
      }
      const rows = dmRowsToMessages([...data].reverse());
      const ids = rows.map((row) => row.id).filter((id) => !id.startsWith("temp-"));
      let reactionQuery =
        ids.length > 0
          ? await supabase
              .from("dm_message_reactions")
              .select("*")
              .in("message_id", ids)
          : { data: [] as Tables<"dm_message_reactions">[], error: null };
      if (reactionQuery.error && ids.length > 0 && stillCurrent()) {
        reactionQuery = await supabase
          .from("dm_message_reactions")
          .select("*")
          .in("message_id", ids);
      }
      if (!stillCurrent()) return;
      const reactionRows = reactionQuery.error ? null : reactionQuery.data;
      const hydrated = await hydrateDmMessageRows(data);
      const mergedDm = (() => {
        const fetchedIds = new Set(hydrated.map((row) => row.id));
        const coversAll = data.length < CHANNEL_MESSAGE_PAGE_SIZE;
        const oldestFetchedTs = hydrated.reduce(
          (min, row) => Math.min(min, Date.parse(row.created_at)),
          Infinity,
        );
        const map = new Map<string, ChatMessage>();
        for (const row of dmMessagesRef.current) {
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            continue;
          }
          const isTemp = row.id.startsWith("temp-");
          const rowTs = Date.parse(row.created_at);
          const arrivedDuringFetch =
            !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
          const inWindow =
            coversAll || (hydrated.length > 0 && rowTs >= oldestFetchedTs);
          if (
            !isTemp &&
            !arrivedDuringFetch &&
            inWindow &&
            !fetchedIds.has(row.id)
          ) {
            continue;
          }
          map.set(row.id, row);
        }
        for (const row of hydrated) {
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            continue;
          }
          map.set(row.id, keepNewerEdit(map.get(row.id), row));
        }
        return [...map.values()].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
      })();
      const stubbedDm = await stubGoneReplyParents(mergedDm, "dm_messages");
      if (!stillCurrent()) return;
      setDmMessages((prev) =>
        mergeLiveTimelineRows(
          stubbedDm,
          prev,
          fetchStartedAt,
          false,
          messageDeletedAtRef.current,
        ),
      );
      if (reactionRows) {
        setReactions((prev) =>
          mergeReactionSnapshot(
            prev,
            new Set(ids),
            reactionRows as Reaction[],
            fetchStartedAt,
            reactionMutatedAtRef.current,
            reactionDeletedAtRef.current,
          ),
        );
      }
      setDmHasMore(data.length >= CHANNEL_MESSAGE_PAGE_SIZE);
      setDmMessagesLoadedFor(conversationId);
      setLoadingDmMessages(false);
    }

    void load();

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [activeConversationId, dmConversationUnavailable]);

  useEffect(() => {
    if (!activeConversationId || dmConversationUnavailable) return;
    const conversationId = activeConversationId;
    const supabase = createClient();
    let cancelled = false;

    function stillCurrent() {
      return (
        !cancelled &&
        conversationRef.current === conversationId &&
        !dmConversationUnavailableRef.current
      );
    }

    const channel = supabase
      .channel(`dm:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "dm_messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        async (payload) => {
          if (!stillCurrent()) return;
          const row = payload.new as Tables<"dm_messages">;
          const { data } = await supabase
            .from("dm_messages")
            .select("*")
            .eq("id", row.id)
            .maybeSingle();
          if (!stillCurrent() || !data) return;
          const [hydrated] = await hydrateDmMessageRows([data]);
          if (!hydrated || !stillCurrent()) return;
          if (messageDeletedAtRef.current.has(hydrated.id)) return;
          setDmMessages((prev) => mergeIncoming(prev, hydrated));
          void (async () => {
            const hydrateStartedAt = Date.now();
            const { data: reactionRows } = await supabase
              .from("dm_message_reactions")
              .select("*")
              .eq("message_id", hydrated.id);
            if (!stillCurrent() || !reactionRows) return;
            setReactions((prev) =>
              mergeReactionSnapshot(
                prev,
                new Set([hydrated.id]),
                reactionRows as Reaction[],
                hydrateStartedAt,
                reactionMutatedAtRef.current,
                reactionDeletedAtRef.current,
              ),
            );
          })();
          // Message sent → drop that user's typing indicator immediately.
          if (hydrated.user_id && hydrated.user_id !== userIdRef.current) {
            const hidden =
              blockedIdsRef.current.includes(hydrated.user_id) ||
              ignoredIdsRef.current.includes(hydrated.user_id) ||
              inboundBlockedIdsRef.current.includes(hydrated.user_id);
            if (!hidden) playSound("message-receive");
            const clearId = hydrated.user_id;
            typingDeletedAtRef.current[clearId] = Date.now();
            inboxTypingDeletedAtRef.current[`${conversationId}:${clearId}`] =
              Date.now();
            setTypingUsers((prev) => {
              if (!prev[clearId]) return prev;
              const next = { ...prev };
              delete next[clearId];
              return next;
            });
            setInboxTypingUsers((prev) => {
              const current = prev[conversationId];
              if (!current?.[clearId]) return prev;
              const nextUsers = { ...current };
              delete nextUsers[clearId];
              const next = { ...prev };
              if (Object.keys(nextUsers).length === 0) delete next[conversationId];
              else next[conversationId] = nextUsers;
              return next;
            });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "dm_messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!stillCurrent()) return;
          const row = payload.new as Tables<"dm_messages">;
          setDmMessages((prev) =>
            prev.map((message) => {
              if (message.id === row.id) {
                const kept = keepNewerEdit(message, {
                  ...message,
                  content: row.content,
                  edited_at: row.edited_at,
                  attachment_url: row.attachment_url ?? null,
                  attachment_type: row.attachment_type ?? null,
                  attachments: row.attachments ?? [],
                });
                return {
                  ...kept,
                  pinned: row.pinned,
                  reply_to_id: row.reply_to_id,
                };
              }
              if (message.reply_to_id === row.id && message.reply_to) {
                return {
                  ...message,
                  reply_to: {
                    ...message.reply_to,
                    content: row.content,
                  },
                };
              }
              return message;
            }),
          );
          const previousPinned = dmMessagesRef.current.find(
            (message) => message.id === row.id,
          )?.pinned;
          if (previousPinned !== undefined && previousPinned !== row.pinned) {
            pinMutatedAtRef.current.set(row.id, Date.now());
          } else if (previousPinned === undefined && !row.pinned) {
            pinMutatedAtRef.current.set(row.id, Date.now());
          }
          setPinnedExtra((prev) => {
            if (!row.pinned) {
              return prev.filter((item) => item.id !== row.id);
            }
            return prev.map((item) =>
              item.id === row.id
                ? keepNewerEdit(item, {
                    ...item,
                    content: row.content,
                    edited_at: row.edited_at,
                    pinned: true,
                    attachment_url: row.attachment_url ?? null,
                    attachment_type: row.attachment_type ?? null,
                    attachments: row.attachments ?? [],
                  })
                : item,
            );
          });
          if (row.pinned && pinsOpenRef.current) {
            void (async () => {
              const mutatedAtStart = pinMutatedAtRef.current.get(row.id) ?? 0;
              const { data } = await supabase
                .from("dm_messages")
                .select("*")
                .eq("id", row.id)
                .maybeSingle();
              if (!stillCurrent() || !data?.pinned) return;
              const [hydrated] = await hydrateDmMessageRows([data]);
              if (!hydrated || !stillCurrent() || !hydrated.pinned) return;
              if ((messageDeletedAtRef.current.get(hydrated.id) ?? 0) > 0) {
                return;
              }
              setPinnedExtra((prev) => {
                const livePinned =
                  dmMessagesRef.current.find(
                    (message) => message.id === hydrated.id,
                  )?.pinned ??
                  prev.find((message) => message.id === hydrated.id)?.pinned;
                if (livePinned === false) return prev;
                if (
                  (pinMutatedAtRef.current.get(hydrated.id) ?? 0) !==
                    mutatedAtStart &&
                  !livePinned
                ) {
                  return prev;
                }
                if (prev.some((message) => message.id === hydrated.id)) {
                  return prev.map((message) =>
                    message.id === hydrated.id
                      ? keepNewerEdit(message, hydrated)
                      : message,
                  );
                }
                return [hydrated, ...prev];
              });
            })();
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "dm_messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (!stillCurrent()) return;
          const row = payload.old as { id?: string };
          if (!row.id) return;
          messageDeletedAtRef.current.set(row.id, Date.now());
          pinMutatedAtRef.current.set(row.id, Date.now());
          setReplyTo((prev) => (prev?.id === row.id ? null : prev));
          setPinnedExtra((prev) =>
            prev.some((message) => message.id === row.id)
              ? prev.filter((message) => message.id !== row.id)
              : prev,
          );
          setDmMessages((prev) =>
            prev
              .filter((message) => message.id !== row.id)
              .map((message) =>
                message.reply_to_id === row.id
                  ? {
                      ...message,
                      reply_to: {
                        id: row.id!,
                        content: "Original message was deleted.",
                        user_id: message.reply_to?.user_id ?? "",
                        profiles: message.reply_to?.profiles ?? null,
                      },
                    }
                  : message,
              ),
          );
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [activeConversationId, dmConversationUnavailable, realtimeEpoch]);

  const activeLast = activeChannelId ? lastMessageAt[activeChannelId] : undefined;

  // Capture unread floor when opening a channel/DM so the divider can show
  // before auto-mark-as-read clears counts.
  useEffect(() => {
    if (
      pane === "server" &&
      activeChannelId &&
      (activeChannel?.type === "text" ||
        (activeChannel?.type === "voice" && voiceChatOpen))
    ) {
      const joinedAt =
        members.find((member) => member.user_id === user?.id)?.joined_at ??
        null;
      const readCursor = readAt[activeChannelId] ?? null;
      const floorAt =
        readCursor && joinedAt
          ? Date.parse(readCursor) >= Date.parse(joinedAt)
            ? readCursor
            : joinedAt
          : (readCursor ?? joinedAt);
      setDividerFloor({
        key: `channel:${activeChannelId}`,
        at: floorAt,
      });
      setShowUnreadDivider(true);
      return;
    }
    if (pane === "home" && activeConversationId) {
      setDividerFloor({
        key: `dm:${activeConversationId}`,
        at: dmReadAt[activeConversationId] ?? null,
      });
      setShowUnreadDivider(true);
      return;
    }
    setDividerFloor(null);
    setShowUnreadDivider(false);
    // Only reset floor when the viewed target changes — not when readAt updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, activeChannelId, activeChannel?.type, activeConversationId, voiceChatOpen]);

  // If read cursors load after the target opens, backfill floor.at once while
  // the divider is still active (avoids treating an unread DM as fully unread).
  useEffect(() => {
    if (!dividerFloor || !showUnreadDivider) return;
    if (dividerFloor.key.startsWith("channel:")) {
      const channelId = dividerFloor.key.slice("channel:".length);
      const joinedAt =
        members.find((member) => member.user_id === user?.id)?.joined_at ??
        null;
      const readCursor = readAt[channelId] ?? null;
      const at =
        readCursor && joinedAt
          ? Date.parse(readCursor) >= Date.parse(joinedAt)
            ? readCursor
            : joinedAt
          : (readCursor ?? joinedAt);
      if (
        at &&
        (!dividerFloor.at || Date.parse(at) > Date.parse(dividerFloor.at))
      ) {
        setDividerFloor({ key: dividerFloor.key, at });
      }
      return;
    }
    if (dividerFloor.at != null) return;
    if (dividerFloor.key.startsWith("dm:")) {
      const conversationId = dividerFloor.key.slice("dm:".length);
      const at = dmReadAt[conversationId];
      if (at) setDividerFloor({ key: dividerFloor.key, at });
    }
  }, [dividerFloor, showUnreadDivider, readAt, dmReadAt, members, user?.id]);

  const [previewPollTick, setPreviewPollTick] = useState(0);
  useEffect(() => {
    if (!previewMode || !activeServerId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setPreviewPollTick((tick) => tick + 1);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [previewMode, activeServerId]);

  useEffect(() => {
    if (!previewMode || !activeServerId) return;
    if (reconnectTick === 0 && previewPollTick === 0) return;
    const serverId = activeServerId;
    let cancelled = false;
    const chromeSeq = ++previewChromeSeqRef.current;
    void (async () => {
      let { preview, error: previewError } =
        await loadPublicServerPreview(serverId);
      if (
        cancelled ||
        routeServerRef.current !== serverId ||
        chromeSeq !== previewChromeSeqRef.current
      ) {
        return;
      }
      if (previewError || !preview) {
        const retry = await loadPublicServerPreview(serverId);
        if (
          cancelled ||
          routeServerRef.current !== serverId ||
          chromeSeq !== previewChromeSeqRef.current
        ) {
          return;
        }
        if (retry.preview) {
          preview = retry.preview;
          previewError = null;
        } else {
          const definitive =
            retry.error === "This server is not available for preview." ||
            (!retry.error && !retry.preview);
          if (!definitive) {
            // Keep the last good chrome on a transient poll miss.
            return;
          }
          setPreviewServer(null);
          setPreviewUnavailable(true);
          setChannels([]);
          setCategories([]);
          setMembers([]);
          setMessages([]);
          setReactions([]);
          setLoadedServerId(serverId);
          setThreadsReadyFor(serverId);
          setLoadingChannels(false);
          return;
        }
      }
      if (!preview) return;
      if (chromeSeq !== previewChromeSeqRef.current) return;
      setPreviewUnavailable(false);
      setError(null);
      setPreviewServer(preview.server);
      setChannels(preview.channels);
      setCategories(preview.categories);
      setMembers((prev) => {
        const tagsById = new Map(
          prev.map((member) => [member.user_id, member.profile_tags]),
        );
        return preview.members.map((row) => ({
          user_id: row.user_id,
          nickname: row.nickname,
          joined_at: row.joined_at,
          username: row.username,
          avatar_url: row.avatar_url,
          status: row.status,
          status_text: row.status_text,
          last_seen_at: row.last_seen_at,
          bio: row.bio,
          banner_url: row.banner_url,
          banner_color: row.banner_color,
          profile_tags: tagsById.get(row.user_id) ?? [],
          roleIds: [] as string[],
        }));
      });
      const tagProfiles = await loadProfiles(
        preview.members.map((row) => row.user_id),
      );
      if (
        cancelled ||
        routeServerRef.current !== serverId ||
        chromeSeq !== previewChromeSeqRef.current
      ) {
        return;
      }
      if (tagProfiles.length > 0) {
        const freshTags = new Map(
          tagProfiles.map((profile) => [profile.id, profile.profile_tags]),
        );
        setMembers((prev) =>
          prev.map((member) => ({
            ...member,
            profile_tags: freshTags.get(member.user_id) ?? member.profile_tags,
          })),
        );
      }
      setChannelServerMap((prev) => {
        const next = { ...prev };
        for (const channel of preview.channels) next[channel.id] = serverId;
        return next;
      });
      setLoadedServerId(serverId);
      setThreadsReadyFor(serverId);
      setLoadingChannels(false);
      const openId = activeChannelRef.current;
      if (openId && !preview.channels.some((channel) => channel.id === openId)) {
        const next = preview.channels[0];
        if (next) {
          const nextPath = withPreviewQuery(
            messengerChannelPath(serverId, next.id),
            true,
          );
          const keep = new URLSearchParams();
          const msg = searchParams.get("msg");
          const thread = searchParams.get("thread");
          if (msg) keep.set("msg", msg);
          if (thread) keep.set("thread", thread);
          if (searchParams.get("chat") === "1") keep.set("chat", "1");
          const qs = keep.toString();
          navigate(
            qs
              ? `${nextPath}${nextPath.includes("?") ? "&" : "?"}${qs}`
              : nextPath,
            "replace",
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    previewMode,
    activeServerId,
    reconnectTick,
    previewPollTick,
    navigate,
    searchParams,
  ]);

  useEffect(() => {
    if (!previewMode || !activeChannelId) return;
    if (reconnectTick === 0 && previewPollTick === 0) return;
    let cancelled = false;
    const historySeq = ++previewHistorySeqRef.current;
    void (async () => {
      const channelId = activeChannelId;
      const fetchStartedAt = Date.now();
      const oldestLoadedNow = () => {
        const rows = messagesRef.current.filter(
          (row) =>
            row.channel_id === channelId && !row.id.startsWith("temp-"),
        );
        return rows.reduce(
          (min, row) => Math.min(min, Date.parse(row.created_at)),
          Infinity,
        );
      };
      const pageSize = CHANNEL_MESSAGE_PAGE_SIZE;
      const fetched: ChatMessage[] = [];
      let before: string | null = null;
      let hasMore = false;
      for (let page = 0; ; page += 1) {
        const result = await loadPublicChannelMessages(channelId, {
          limit: pageSize,
          before,
        });
        if (
          cancelled ||
          result.error ||
          historySeq !== previewHistorySeqRef.current
        ) {
          if (
            !cancelled &&
            activeChannelRef.current === channelId &&
            historySeq === previewHistorySeqRef.current
          ) {
            setLoadingChannelMessages(false);
          }
          return;
        }
        if (activeChannelRef.current !== channelId) return;
        const seen = new Set(fetched.map((row) => row.id));
        fetched.unshift(
          ...result.messages.filter((row) => !seen.has(row.id)),
        );
        hasMore = result.hasMore;
        if (!result.hasMore || result.messages.length === 0) break;
        const oldestPage = result.messages[0];
        const oldestLoadedTs = oldestLoadedNow();
        if (
          !Number.isFinite(oldestLoadedTs) ||
          (oldestPage && Date.parse(oldestPage.created_at) <= oldestLoadedTs)
        ) {
          break;
        }
        const nextBefore = oldestPage?.created_at ?? null;
        if (!nextBefore || nextBefore === before) break;
        before = nextBefore;
      }
      let reactionRows = await loadPublicMessageReactions(
        fetched.map((message) => message.id),
      );
      if (!reactionRows) {
        reactionRows = await loadPublicMessageReactions(
          fetched.map((message) => message.id),
        );
      }
      if (
        cancelled ||
        activeChannelRef.current !== channelId ||
        historySeq !== previewHistorySeqRef.current
      ) {
        return;
      }
      if (!reactionRows) return;
      const fetchedIds = new Set(fetched.map((row) => row.id));
      const coversAll = !hasMore;
      const oldestFetchedTs = fetched.reduce(
        (min, row) => Math.min(min, Date.parse(row.created_at)),
        Infinity,
      );
      const merged = (() => {
        const map = new Map<string, ChatMessage>();
        for (const row of messagesRef.current) {
          const isTemp = row.id.startsWith("temp-");
          const rowTs = Date.parse(row.created_at);
          const arrivedDuringFetch =
            !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
          const inWindow =
            coversAll ||
            (fetched.length > 0 && rowTs >= oldestFetchedTs);
          if (
            !isTemp &&
            !arrivedDuringFetch &&
            inWindow &&
            !fetchedIds.has(row.id)
          ) {
            continue;
          }
          if (!isTemp && !arrivedDuringFetch && inWindow) {
            continue;
          }
          map.set(row.id, row);
        }
        for (const row of fetched) {
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            continue;
          }
          map.set(row.id, keepNewerEdit(map.get(row.id), row));
        }
        return [...map.values()].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
      })();
      setMessages(merged);
      setChannelHasMore(hasMore);
      setLoadingChannelMessages(false);
      setReactions((prev) =>
        mergeReactionSnapshot(
          prev,
          fetchedIds,
          reactionRows,
          fetchStartedAt,
          reactionMutatedAtRef.current,
          reactionDeletedAtRef.current,
        ),
      );
      const pollIds = fetched
        .filter((message) => message.message_kind === "poll")
        .map((message) => message.id);
      if (pollIds.length > 0) {
        let votes = await loadPublicPollVotes(pollIds);
        if (!votes) votes = await loadPublicPollVotes(pollIds);
        if (!votes) return;
        if (
          !cancelled &&
          activeChannelRef.current === channelId &&
          historySeq === previewHistorySeqRef.current
        ) {
          setPollVotesByMessage((prev) =>
            mergePollVoteSnapshot(
              prev,
              pollIds,
              flattenPollVotes(votes),
              fetchStartedAt,
              voteMutatedAtRef.current,
            ),
          );
        }
      } else if (!cancelled && activeChannelRef.current === channelId) {
        setPollVotesByMessage((prev) => {
          const next = { ...prev };
          for (const id of fetchedIds) delete next[id];
          return next;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [previewMode, activeChannelId, reconnectTick, previewPollTick]);

  // Auto-mark channel as read after a short delay. Divider stays until scroll.
  // Skip while a thread pane is focused — thread viewing must not clear
  const [attentionTick, setAttentionTick] = useState(0);
  useEffect(() => {
    function onAttention() {
      if (document.visibilityState === "visible" && document.hasFocus()) {
        setAttentionTick((t) => t + 1);
      }
    }
    window.addEventListener("focus", onAttention);
    document.addEventListener("visibilitychange", onAttention);
    return () => {
      window.removeEventListener("focus", onAttention);
      document.removeEventListener("visibilitychange", onAttention);
    };
  }, []);

  // channel-wide unread. Skip while suppressAutoMark is set (manual unread).
  useEffect(() => {
    if (
      !user ||
      previewMode ||
      viewAsRoleId ||
      pane !== "server" ||
      !activeChannelId ||
      (activeChannel?.type !== "text" &&
        !(activeChannel?.type === "voice" && voiceChatOpen)) ||
      !activeLast ||
      activeThreadId ||
      miniMinimized ||
      loadingChannelMessages ||
      channelMessagesLoadedFor !== activeChannelId
    ) {
      return;
    }
    const channelId = activeChannelId;
    const at = activeLast;
    if (suppressAutoMarkRef.current[channelId]) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (suppressAutoMarkRef.current[channelId]) return;
      if (miniMinimizedRef.current) return;
      if (viewAsRoleId) return;
      // Do not auto-mark read (and delete mention notifications) while tab is hidden or unfocused.
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      const currentRead = readAtRef.current[channelId];
      const alreadyCurrent =
        !!currentRead && Date.parse(currentRead) >= Date.parse(at);
      if (!alreadyCurrent) {
        setReadAt((prev) => {
          const current = prev[channelId];
          if (current && Date.parse(current) >= Date.parse(at)) return prev;
          readWriteAtRef.current[channelId] = Date.now();
          return { ...prev, [channelId]: at };
        });
      }
      const feed = unreadFeedRef.current;
      const hasUnread =
        !!feed &&
        (feed.channels.some((c) => c.channel_id === channelId) ||
          feed.notifications.some(
            (n) =>
              !n.meta?.thread_id &&
              (n.meta?.channel_id === channelId || !!n.link?.includes(channelId)),
          ));
      if (!alreadyCurrent || hasUnread) {
        // markChannelRead calls saveChannelRead and publishes read-sync for other tabs.
        void (async () => {
          if (suppressAutoMarkRef.current[channelId]) return;
          await feed?.markChannelRead(channelId, at);
          if (!suppressAutoMarkRef.current[channelId] || !user) return;
          const unreadAt = readAtRef.current[channelId];
          if (unreadAt) {
            await enqueueChannelReadWrite(channelId, () =>
              saveChannelRead(user.id, channelId, unreadAt, { rewind: true }),
            );
          }
        })();
      }
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [
    user,
    pane,
    activeChannelId,
    activeChannel?.type,
    activeLast,
    activeThreadId,
    attentionTick,
    previewMode,
    viewAsRoleId,
    voiceChatOpen,
    miniMinimized,
    loadingChannelMessages,
    channelMessagesLoadedFor,
    unreadFeed?.notifications,
    unreadFeed?.channels,
  ]);

  const typingApplyGenRef = useRef(0);
  const typingDeletedAtRef = useRef<Record<string, number>>({});
  const inboxTypingDeletedAtRef = useRef<Record<string, number>>({});
  async function applyTypingRow(
    row: {
      user_id?: string;
      updated_at?: string;
    } | null,
    selfId: string,
    setter: typeof setTypingUsers,
    removed: boolean,
    typingGen: number,
  ) {
    const userId = row?.user_id;
    if (!userId || userId === selfId) return;
    if (
      !inboundReadyRef.current ||
      !relationListsReadyRef.current ||
      blockedIdsRef.current.includes(userId) ||
      ignoredIdsRef.current.includes(userId) ||
      inboundBlockedIdsRef.current.includes(userId)
    ) {
      return;
    }
    if (typingApplyGenRef.current !== typingGen) return;
    if (removed) {
      typingDeletedAtRef.current[userId] = Date.now();
      setter((prev) => {
        if (!prev[userId]) return prev;
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      return;
    }
    const stamped = row?.updated_at ? Date.parse(row.updated_at) : Date.now();
    if (
      !Number.isNaN(stamped) &&
      (Date.now() - stamped > 10_000 || stamped - Date.now() > 2_000)
    ) {
      return;
    }
    const hydrateStarted = Date.now();
    const profiles = await loadProfiles([userId]);
    if (typingApplyGenRef.current !== typingGen) return;
    if ((typingDeletedAtRef.current[userId] ?? 0) >= hydrateStarted) return;
    const profileRow = profiles[0];
    setter((prev) => ({
      ...prev,
      [userId]: {
        until: Date.now() + 10_000,
        username: profileRow?.username || prev[userId]?.username || "Someone",
        avatarUrl: profileRow?.avatar_url ?? prev[userId]?.avatarUrl ?? null,
      },
    }));
  }

  // Live typing for the open text/voice channel OR the open DM (composer + member list).
  useEffect(() => {
    const typingKey =
      pane === "home" && activeConversationId
        ? `dm:${activeConversationId}`
        : activeChannelId &&
            (activeChannel?.type === "text" || activeChannel?.type === "voice")
          ? activeThreadId
            ? `thread:${activeThreadId}`
            : `channel:${activeChannelId}`
          : null;

    if (!user || !typingKey) {
      setTypingUsers({});
      setSelfTyping(false);
      typingChannelRef.current = null;
      return;
    }

    const selfId = user.id;
    const scopeChannelId =
      typingKey.startsWith("channel:") || typingKey.startsWith("thread:")
        ? activeChannelId
        : null;
    const scopeConversationId =
      typingKey.startsWith("dm:") ? activeConversationId : null;
    const scopeThreadId = typingKey.startsWith("thread:")
      ? activeThreadId
      : null;
    const typingMatchesScope = (threadId?: string | null) =>
      (threadId ?? null) === (scopeThreadId ?? null);
    setSelfTyping(false);
    setTypingUsers({});
    const typingGen = ++typingApplyGenRef.current;
    let cancelled = false;
    const supabase = createClient();
    const filter = scopeChannelId
      ? `channel_id=eq.${scopeChannelId}`
      : `conversation_id=eq.${scopeConversationId}`;
    const channel = supabase
      .channel(`typing-rows:${typingKey}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "typing_states",
          filter,
        },
        (payload) => {
          if (cancelled || typingApplyGenRef.current !== typingGen) return;
          const row = (payload.eventType === "DELETE"
            ? payload.old
            : payload.new) as {
            user_id?: string;
            updated_at?: string;
            thread_id?: string | null;
          };
          if (!typingMatchesScope(row.thread_id)) return;
          void applyTypingRow(
            row,
            selfId,
            setTypingUsers,
            payload.eventType === "DELETE",
            typingGen,
          );
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    typingChannelRef.current = channel;
    void (async () => {
      let query = supabase
        .from("typing_states")
        .select("user_id, updated_at, thread_id")
        .gt("updated_at", new Date(Date.now() - 10_000).toISOString());
      query = scopeChannelId
        ? query.eq("channel_id", scopeChannelId)
        : query.eq("conversation_id", scopeConversationId!);
      query = scopeThreadId
        ? query.eq("thread_id", scopeThreadId)
        : query.is("thread_id", null);
      const snapshotStartedAt = Date.now();
      const { data } = await query;
      if (cancelled || typingApplyGenRef.current !== typingGen) return;
      for (const row of data ?? []) {
        if (
          row.user_id &&
          (typingDeletedAtRef.current[row.user_id] ?? 0) >= snapshotStartedAt
        ) {
          continue;
        }
        void applyTypingRow(row, selfId, setTypingUsers, false, typingGen);
      }
    })();
    if (typingWantedRef.current) {
      lastTypingSentRef.current = 0;
      if (pane === "server") setSelfTyping(true);
    }
    const tick = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        const next: typeof prev = {};
        let changed = false;
        for (const [id, info] of Object.entries(prev)) {
          if (info.until > now) next[id] = info;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 400);
    return () => {
      cancelled = true;
      typingApplyGenRef.current += 1;
      window.clearInterval(tick);
      if (typingWantedRef.current && user?.id) {
        let clear = supabase
          .from("typing_states")
          .delete()
          .eq("user_id", user.id);
        clear = scopeChannelId
          ? clear.eq("channel_id", scopeChannelId)
          : clear.eq("conversation_id", scopeConversationId!);
        clear = scopeThreadId
          ? clear.eq("thread_id", scopeThreadId)
          : clear.is("thread_id", null);
        void clear;
      }
      typingWantedRef.current = false;
      setSelfTyping(false);
      if (typingChannelRef.current === channel) {
        typingChannelRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [
    pane,
    activeConversationId,
    activeChannelId,
    activeChannel?.type,
    activeThreadId,
    user,
    realtimeEpoch,
    relationListsReady,
    inboundReady,
  ]);

  // Watch ALL DM threads for typing so the sidebar shows who is typing even
  // when that conversation isn't the open one.
  const dmThreadWatchKey = useMemo(
    () =>
      threads
        .map((thread) => thread.id)
        .sort()
        .join(","),
    [threads],
  );

  useEffect(() => {
    if (!user || pane !== "home" || !dmThreadWatchKey) {
      setInboxTypingUsers({});
      return;
    }
    const selfId = user.id;
    const supabase = createClient();
    let cancelled = false;
    const ids = dmThreadWatchKey.split(",").filter(Boolean);
    // Skip the open DM — already covered by the active typing channel above
    // (avoids double-subscribe on the same Realtime topic).
    const watchIds = ids.filter((id) => id !== activeConversationId);
    const watchSet = new Set(watchIds);
    const channel = supabase
      .channel("typing-rows:dm-inbox")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "typing_states" },
        (payload) => {
          const row = (payload.eventType === "DELETE"
            ? payload.old
            : payload.new) as {
            user_id?: string;
            conversation_id?: string | null;
            updated_at?: string;
          };
          if (!row.conversation_id || !watchSet.has(row.conversation_id)) return;
          const userId = row.user_id;
          if (!userId || userId === selfId) return;
          if (
            !inboundReadyRef.current ||
            !relationListsReadyRef.current ||
            blockedIdsRef.current.includes(userId) ||
            ignoredIdsRef.current.includes(userId) ||
            inboundBlockedIdsRef.current.includes(userId)
          ) {
            return;
          }
          const conversationId = row.conversation_id;
          if (payload.eventType === "DELETE") {
            inboxTypingDeletedAtRef.current[`${conversationId}:${userId}`] =
              Date.now();
            setInboxTypingUsers((prev) => {
              const current = prev[conversationId];
              if (!current?.[userId]) return prev;
              const nextUsers = { ...current };
              delete nextUsers[userId];
              const next = { ...prev };
              if (Object.keys(nextUsers).length === 0) delete next[conversationId];
              else next[conversationId] = nextUsers;
              return next;
            });
            return;
          }
          const stamped = row.updated_at ? Date.parse(row.updated_at) : Date.now();
          if (
            !Number.isNaN(stamped) &&
            (Date.now() - stamped > 10_000 || stamped - Date.now() > 2_000)
          ) {
            return;
          }
          setInboxTypingUsers((prev) => ({
            ...prev,
            [conversationId]: {
              ...(prev[conversationId] ?? {}),
              [userId]: Date.now() + 10_000,
            },
          }));
        },
      )
      .subscribe((status) => {
        handleRealtimeStatus(status);
      });
    void (async () => {
      if (watchIds.length === 0) return;
      const snapshotStartedAt = Date.now();
      const { data } = await supabase
        .from("typing_states")
        .select("user_id, conversation_id, updated_at")
        .in("conversation_id", watchIds)
        .is("thread_id", null)
        .gt("updated_at", new Date(Date.now() - 10_000).toISOString());
      if (cancelled) return;
      for (const row of data ?? []) {
        const userId = row.user_id;
        const conversationId = row.conversation_id;
        if (!userId || !conversationId || userId === selfId) continue;
        if (
          !inboundReadyRef.current ||
          !relationListsReadyRef.current ||
          blockedIdsRef.current.includes(userId) ||
          ignoredIdsRef.current.includes(userId) ||
          inboundBlockedIdsRef.current.includes(userId)
        ) {
          continue;
        }
        if (
          (inboxTypingDeletedAtRef.current[`${conversationId}:${userId}`] ?? 0) >=
          snapshotStartedAt
        ) {
          continue;
        }
        setInboxTypingUsers((prev) => ({
          ...prev,
          [conversationId]: {
            ...(prev[conversationId] ?? {}),
            [userId]: Date.now() + 10_000,
          },
        }));
      }
    })();
    const tick = window.setInterval(() => {
      const now = Date.now();
      setInboxTypingUsers((prev) => {
        const next: typeof prev = {};
        let changed = false;
        for (const [conversationId, users] of Object.entries(prev)) {
          const kept: Record<string, number> = {};
          for (const [userId, until] of Object.entries(users)) {
            if (until > now) kept[userId] = until;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[conversationId] = kept;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 400);
    return () => {
      cancelled = true;
      window.clearInterval(tick);
      void supabase.removeChannel(channel);
    };
  }, [
    user,
    pane,
    dmThreadWatchKey,
    activeConversationId,
    realtimeEpoch,
    relationListsReady,
    inboundReady,
  ]);

  useEffect(() => {
    if (
      !pinsOpen ||
      !activeChannelId ||
      (activeChannel?.type !== "text" && activeChannel?.type !== "voice")
    ) {
      return;
    }
    const channelId = activeChannelId;
    const supabase = createClient();
    let cancelled = false;
    void (async () => {
      const fetchStartedAt = Date.now();
      const { data, error: pinError } = await supabase
        .from("messages")
        .select("*")
        .eq("channel_id", channelId)
        .eq("pinned", true)
        .order("created_at", { ascending: false });
      if (cancelled || pinError || !data) return;
      const profiles = await loadProfiles(data.map((row) => row.user_id));
      if (cancelled || activeChannelRef.current !== channelId) return;
      const fetched = hydrateMessages(data, profiles);
      setPinnedExtra((prev) =>
        mergePinnedReload(
          fetched,
          prev,
          fetchStartedAt,
          pinMutatedAtRef.current,
          messageDeletedAtRef.current,
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [pinsOpen, activeChannelId, activeChannel?.type, reconnectTick, viewAccessTick]);

  useEffect(() => {
    if (
      !pinsOpen ||
      !dmMode ||
      !activeConversationId ||
      dmConversationUnavailable ||
      dmRelationPending
    ) {
      return;
    }
    const conversationId = activeConversationId;
    const supabase = createClient();
    let cancelled = false;
    void (async () => {
      const fetchStartedAt = Date.now();
      const { data, error: pinError } = await supabase
        .from("dm_messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .eq("pinned", true)
        .order("created_at", { ascending: false });
      if (cancelled || pinError || !data) return;
      const profiles = await loadProfiles(data.map((row) => row.user_id));
      if (cancelled || conversationRef.current !== conversationId) return;
      const fetched = hydrateMessages(dmRowsToMessages(data), profiles);
      setPinnedExtra((prev) =>
        mergePinnedReload(
          fetched,
          prev,
          fetchStartedAt,
          pinMutatedAtRef.current,
          messageDeletedAtRef.current,
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [
    pinsOpen,
    dmMode,
    activeConversationId,
    reconnectTick,
    dmConversationUnavailable,
    dmRelationPending,
  ]);

  useEffect(() => {
    if (!dmMode) return;
    if (!dmConversationUnavailable && !dmRelationPending) return;
    setPinsOpen(false);
    setPinnedExtra([]);
  }, [dmMode, dmConversationUnavailable, dmRelationPending]);

  useLayoutEffect(() => {
    if (!pinsOpen) {
      setPinsAnchor(null);
      return;
    }
    function place() {
      const rect = pinsButtonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPinsAnchor({
        top: rect.bottom + 8,
        right: Math.max(8, window.innerWidth - rect.right),
      });
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [pinsOpen]);

  useEffect(() => {
    if (!membersOpen && !voiceChatOpen) return;
    if (miniMinimized) return;
    // Desktop lists stay persistent. Mini voice chat is still an overlay.
    if (desktopLists && !isMini) return;
    const miniRoot = isMini
      ? document.querySelector("[data-mini-messenger-root]")
      : null;
    return pushOverlayEscape(
      () => {
        if (membersOpen) setMembersOpen(false);
        if (voiceChatOpen) setVoiceChatOpen(false);
      },
      miniRoot instanceof HTMLElement ? miniRoot : null,
    );
  }, [membersOpen, voiceChatOpen, desktopLists, isMini, miniMinimized]);

  useEffect(() => {
    if (!pinsOpen || miniMinimized) return;
    const miniRoot = isMini
      ? document.querySelector("[data-mini-messenger-root]")
      : null;
    const unregisterEscape = pushOverlayEscape(
      () => {
        setPinsOpen(false);
        pinsButtonRef.current?.focus();
      },
      miniRoot instanceof HTMLElement ? miniRoot : null,
    );
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const panel = pinsPanelRef.current;
      if (!panel) return;
      const nodes = [...panel.querySelectorAll<HTMLElement>("button, a, input")];
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    function onPointer(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (pinsPanelRef.current?.contains(target)) return;
      if (pinsButtonRef.current?.contains(target)) return;
      setPinsOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    const first = pinsPanelRef.current?.querySelector<HTMLElement>("button");
    first?.focus();
    return () => {
      unregisterEscape();
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [pinsOpen, miniMinimized]);

  const membersById = useMemo(
    () => new Map(members.map((member) => [member.user_id, member])),
    [members],
  );

  const reactionMap = useMemo(
    () =>
      groupReactions(
        reactions.filter((reaction) => !isMessageHidden(reaction.user_id)),
        user?.id ?? null,
      ),
    [reactions, user?.id, isMessageHidden],
  );

  const visiblePollVotesByMessage = useMemo(() => {
    const next: typeof pollVotesByMessage = {};
    for (const [messageId, votes] of Object.entries(pollVotesByMessage)) {
      next[messageId] = votes.filter((vote) => !isMessageHidden(vote.user_id));
    }
    return next;
  }, [pollVotesByMessage, isMessageHidden]);

  const isServerOwner = !!user && !!activeServer && activeServer.owner_id === user.id;
  const myRoleIds = useMemo(() => {
    const mine = members.find((member) => member.user_id === user?.id);
    return mine?.roleIds ?? [];
  }, [members, user?.id]);
  const everyoneRoleId =
    serverRoles.find((role) => role.is_default)?.id ?? null;

  const myPerms = useMemo(() => {
    if (isServerOwner) {
      return Object.fromEntries(
        Object.values(PERMISSIONS).map((key) => [key, true]),
      ) as ReturnType<typeof mergeRolePermissions>;
    }
    const rolePerms = serverRoles
      .filter((role) => myRoleIds.includes(role.id))
      .map((role) => role.permissions);
    return mergeRolePermissions(rolePerms);
  }, [isServerOwner, serverRoles, myRoleIds]);

  const selfMember = useMemo(
    () => (user ? members.find((member) => member.user_id === user.id) : undefined),
    [members, user],
  );
  const timeoutsPending =
    pane === "server" &&
    !!activeServerId &&
    !previewMode &&
    timeoutsReadyFor !== activeServerId;
  const isTimedOut =
    !isServerOwner &&
    !myPerms.ADMINISTRATOR &&
    (timeoutsPending ||
      (!!selfMember?.timed_out_until &&
        Date.parse(selfMember.timed_out_until) > Date.now()));
  const timedOutUntilLabel = selfMember?.timed_out_until
    ? new Date(selfMember.timed_out_until).toLocaleString()
    : null;

  const overridesFor = useCallback(
    (channel: Channel | null | undefined) =>
      channel ? effectiveChannelOverrides(channel, categories) : undefined,
    [categories],
  );
  const activeOverrides = overridesFor(activeChannel);

  const canSendMessages = can(myPerms, PERMISSIONS.SEND_MESSAGES, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const canEmbedLinks = can(myPerms, PERMISSIONS.EMBED_LINKS, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const canManageMessages = can(myPerms, PERMISSIONS.MANAGE_MESSAGES, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  useEffect(() => {
    setModerationReveal(
      pane === "server" &&
        !previewMode &&
        !viewAsRoleId &&
        (isServerOwner || canManageMessages || !!myPerms.ADMINISTRATOR),
    );
  }, [
    pane,
    previewMode,
    viewAsRoleId,
    isServerOwner,
    canManageMessages,
    myPerms.ADMINISTRATOR,
  ]);
  // Slowmode bypass follows this channel's overrides, matching the send trigger.
  const canBypassSlowmode =
    isServerOwner ||
    !!myPerms.ADMINISTRATOR ||
    canManageMessages ||
    can(myPerms, PERMISSIONS.MANAGE_CHANNELS, {
      isOwner: isServerOwner,
      overrides: activeOverrides,
      roleIds: myRoleIds,
      everyoneRoleId,
      userId: user?.id,
    });
  const canConnectVoice = can(myPerms, PERMISSIONS.CONNECT, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const canSpeakVoice = can(myPerms, PERMISSIONS.SPEAK, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const canAttachFiles = can(myPerms, PERMISSIONS.ATTACH_FILES, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const canAddReactions = can(myPerms, PERMISSIONS.ADD_REACTIONS, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const everyoneRole =
    serverRoles.find((role) => role.is_default) ?? null;
  const viewAsRole = viewAsRoleId
    ? serverRoles.find((role) => role.id === viewAsRoleId) ?? null
    : null;
  useEffect(() => {
    if (!viewAsRoleId) return;
    if (serverRoles.some((role) => role.id === viewAsRoleId)) return;
    setViewAsRoleId(null);
  }, [serverRoles, viewAsRoleId]);
  // Members always keep @everyone. A missing preview role must not inherit
  // the viewer's real history window.
  const viewAsRoleIds = viewAsRoleId
    ? [...new Set([everyoneRole?.id, viewAsRoleId].filter((id): id is string => !!id))]
    : null;
  const viewAsPerms = viewAsRoleId
    ? viewAsRole
      ? mergeRolePermissions(
          [everyoneRole?.permissions, viewAsRole.permissions].filter(Boolean),
        )
      : {}
    : null;
  const previewHistoryHidden =
    previewMode &&
    !!(activeChannel as { history_hidden?: boolean } | null)?.history_hidden;
  const canReadMessageHistory = previewMode
    ? !previewHistoryHidden
    : can(
        viewAsPerms ?? myPerms,
        PERMISSIONS.READ_MESSAGE_HISTORY,
        {
          isOwner: viewAsRoleId ? false : isServerOwner,
          overrides: activeOverrides,
          roleIds: viewAsRoleIds ?? myRoleIds,
          everyoneRoleId,
          userId: viewAsRoleId ? null : user?.id,
        },
      );
  // Do not enforce the live window until role chrome for this server is loaded.
  const enforceLiveHistoryWindow =
    pane === "server" &&
    !!activeServerId &&
    !channelPending &&
    loadedServerId === activeServerId &&
    !canReadMessageHistory;
  const hadHistoryReadRef = useRef(canReadMessageHistory);
  useEffect(() => {
    if (canReadMessageHistory && !hadHistoryReadRef.current) {
      setViewAccessTick((tick) => tick + 1);
    }
    hadHistoryReadRef.current = canReadMessageHistory;
  }, [canReadMessageHistory]);
  historyLimitedRef.current = enforceLiveHistoryWindow;

  // History-limited thread lists hide starter ids after 60s. Reload so an
  // open thread does not keep a starter the viewer can no longer read.
  useEffect(() => {
    if (!activeServerId || previewMode || !enforceLiveHistoryWindow) return;
    const serverId = activeServerId;
    const requestId = ++channelThreadsRequest.current;
    const supabase = createClient();
    void supabase
      .rpc("list_channel_threads", { p_server_id: serverId })
      .then(({ data, error: threadsError }) => {
        if (
          threadsError ||
          requestId !== channelThreadsRequest.current ||
          routeServerRef.current !== serverId
        ) {
          return;
        }
        setChannelThreads(data ?? []);
        setThreadsReadyFor(serverId);
      });
  }, [
    activeServerId,
    previewMode,
    enforceLiveHistoryWindow,
    historyWindowTick,
  ]);

  const canSpeakInConnectedChannel = useMemo(() => {
    if (!connection) return true;
    // Only evaluate Speak against the seated server's loaded chrome — never
    // apply another server's role map to the live mic.
    if (connection.serverId !== activeServerId) return true;
    if (channelPending || loadedServerId !== activeServerId) return true;
    if (isServerOwner) return true;
    const connectedChannel = channels.find(
      (channel) => channel.id === connection.channelId,
    );
    if (!connectedChannel) return true;
    return can(myPerms, PERMISSIONS.SPEAK, {
      isOwner: false,
      overrides: overridesFor(connectedChannel),
      roleIds: myRoleIds,
      everyoneRoleId,
      userId: user?.id,
    });
  }, [
    connection,
    channels,
    myPerms,
    isServerOwner,
    activeServerId,
    myRoleIds,
    user?.id,
    overridesFor,
    channelPending,
    loadedServerId,
  ]);

  // SPEAK denied → stay muted and stop camera/screen immediately.
  useEffect(() => {
    if (!connection || canSpeakInConnectedChannel) return;
    void voice.lockSpeakPublish();
  }, [connection, canSpeakInConnectedChannel, muted, voice]);

  // Timeout while seated — leave immediately (realtime may not publish timed_out_until).
  useEffect(() => {
    if (!connection) return;
    if (connection.serverId !== activeServerId) return;
    // timeoutsPending is a composer/join gate. Reloading chrome must not
    // treat "timeouts not loaded yet" as an actual timeout and drop voice.
    const actuallyTimedOut =
      !isServerOwner &&
      !myPerms.ADMINISTRATOR &&
      !!selfMember?.timed_out_until &&
      Date.parse(selfMember.timed_out_until) > Date.now();
    if (!actuallyTimedOut) return;
    void leaveVoiceRef.current();
  }, [
    connection,
    activeServerId,
    isServerOwner,
    myPerms.ADMINISTRATOR,
    selfMember?.timed_out_until,
  ]);

  useEffect(() => {
    if (!isTimedOut) return;
    setInviteOpen(false);
    setCreateChannelOpen(false);
    setCreateCategoryOpen(false);
    setEditChannelId(null);
    setPollOpen(false);
  }, [isTimedOut]);

  // Poll timeouts — timed_out_until is excluded from realtime publication.
  useEffect(() => {
    if (!user || !activeServerId || previewMode || pane !== "server") return;
    const serverId = activeServerId;
    const selfId = user.id;
    const supabase = createClient();
    let cancelled = false;
    async function refreshTimeouts() {
      const timeoutSeq = ++timeoutRefreshSeq.current;
      const pollStarted = Date.now();
      const { data, error } = await supabase.rpc("get_server_member_timeouts", {
        p_server_id: serverId,
      });
      if (cancelled || error) return;
      if (timeoutSeq !== timeoutRefreshSeq.current) return;
      if (routeServerRef.current !== serverId || !data) return;
      const timeoutByUser = new Map(
        data.map((item) => [item.user_id, item.timed_out_until]),
      );
      setMembers((prev) => {
        let changed = false;
        const next = prev.map((member) => {
          const timeoutAt = memberTimeoutAtRef.current.get(member.user_id) ?? 0;
          if (timeoutAt >= pollStarted) return member;
          const nextUntil = timeoutByUser.has(member.user_id)
            ? (timeoutByUser.get(member.user_id) ?? null)
            : member.user_id === selfId
              ? (member.timed_out_until ?? null)
              : null;
          if ((member.timed_out_until ?? null) === nextUntil) return member;
          memberTimeoutAtRef.current.set(member.user_id, Date.now());
          changed = true;
          return { ...member, timed_out_until: nextUntil };
        });
        return changed ? next : prev;
      });
    }
    void refreshTimeouts();
    const timer = window.setInterval(() => {
      void refreshTimeouts();
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, activeServerId, previewMode, pane, reconnectTick]);

  const canRemainInConnectedVoice = useMemo(() => {
    if (!connection) return true;
    // Off-server seats are owned by VoiceSessionProvider permission polling.
    if (connection.serverId !== activeServerId) return true;
    if (channelPending || loadedServerId !== activeServerId) return true;
    const connectedChannel = channels.find(
      (channel) => channel.id === connection.channelId,
    );
    // Missing row after load = deleted or RLS hid it (no View Channel).
    // Owners are not exempt: a deleted channel cannot keep a live seat.
    if (!connectedChannel) return false;
    if (isServerOwner) return true;
    const overrides = overridesFor(connectedChannel);
    return (
      can(myPerms, PERMISSIONS.VIEW_CHANNEL, {
        isOwner: false,
        overrides,
        roleIds: myRoleIds,
      everyoneRoleId,
        userId: user?.id,
      }) &&
      can(myPerms, PERMISSIONS.CONNECT, {
        isOwner: false,
        overrides,
        roleIds: myRoleIds,
      everyoneRoleId,
        userId: user?.id,
      })
    );
  }, [
    connection,
    channels,
    myPerms,
    isServerOwner,
    activeServerId,
    myRoleIds,
    user?.id,
    overridesFor,
    channelPending,
    loadedServerId,
  ]);

  // VIEW_CHANNEL / CONNECT lost on the seated channel → leave voice.
  useEffect(() => {
    if (!connection || canRemainInConnectedVoice) return;
    void voice.leaveVoice();
  }, [connection, canRemainInConnectedVoice, voice]);

  const canCreateServerInvites = can(myPerms, PERMISSIONS.CREATE_INVITES, {
    isOwner: isServerOwner,
  });
  const canCreateInvites = can(myPerms, PERMISSIONS.CREATE_INVITES, {
    isOwner: isServerOwner,
    overrides: activeOverrides,
    roleIds: myRoleIds,
      everyoneRoleId,
    userId: user?.id,
  });
  const authorCanEmbedLinks = useCallback(
    (authorId: string | null | undefined) => {
      if (pane !== "server" || previewMode || !authorId) return true;
      if (activeServer?.owner_id === authorId) return true;
      const member = members.find((row) => row.user_id === authorId);
      if (!member) return true;
      const roleIds = member.roleIds ?? [];
      const base = mergeRolePermissions(
        serverRoles
          .filter((role) => roleIds.includes(role.id))
          .map((role) => role.permissions),
      );
      return can(base, PERMISSIONS.EMBED_LINKS, {
        overrides: activeOverrides,
        roleIds,
        userId: authorId,
      });
    },
    [pane, previewMode, activeServer?.owner_id, members, serverRoles, activeOverrides],
  );
  const canManageChannels = can(myPerms, PERMISSIONS.MANAGE_CHANNELS, {
    isOwner: isServerOwner,
  });
  /** While viewing as a role, hide real management affordances. */
  const manageUiAllowed = !viewAsRoleId && !previewMode;
  const canMentionEveryone = useMemo(() => {
    if (viewAsRoleId) {
      const viewRole = serverRoles.find((role) => role.id === viewAsRoleId);
      if (!viewRole) return false;
      const everyone = serverRoles.find((role) => role.is_default);
      return can(
        mergeRolePermissions(
          [everyone?.permissions, viewRole.permissions].filter(Boolean),
        ),
        PERMISSIONS.MENTION_EVERYONE,
        {
          isOwner: false,
          overrides: activeOverrides,
          roleIds: [...new Set([everyone?.id, viewAsRoleId].filter((id): id is string => !!id))],
          everyoneRoleId,
          userId: null,
        },
      );
    }
    return can(myPerms, PERMISSIONS.MENTION_EVERYONE, {
      isOwner: isServerOwner,
      overrides: activeOverrides,
      roleIds: myRoleIds,
      everyoneRoleId,
      userId: user?.id,
    });
  }, [
    viewAsRoleId,
    serverRoles,
    myPerms,
    isServerOwner,
    activeOverrides,
    myRoleIds,
    user?.id,
  ]);
  const canManageRoles = can(myPerms, PERMISSIONS.MANAGE_ROLES, {
    isOwner: isServerOwner,
  });
  const canManageEmojis = can(myPerms, PERMISSIONS.MANAGE_EMOJIS, {
    isOwner: isServerOwner,
  });
  const canKickMembers = can(myPerms, PERMISSIONS.KICK_MEMBERS, {
    isOwner: isServerOwner,
  });
  const canBanMembers = can(myPerms, PERMISSIONS.BAN_MEMBERS, {
    isOwner: isServerOwner,
  });
  const canManageServer = can(myPerms, PERMISSIONS.MANAGE_SERVER, {
    isOwner: isServerOwner,
  });
  const canOpenServerSettings = canAccessServerSettings(myPerms, {
    isOwner: isServerOwner,
  });

  /** Discord: hide channels where View Channel is denied (private / role-gated). */
  const visibleChannels = useMemo(() => {
    const viewRole = viewAsRoleId
      ? serverRoles.find((role) => role.id === viewAsRoleId)
      : null;
    // Missing preview role must not inherit the viewer's real channel list.
    const everyone = serverRoles.find((role) => role.is_default);
    const base = viewAsRoleId
      ? viewRole
        ? mergeRolePermissions(
            [everyone?.permissions, viewRole.permissions].filter(Boolean),
          )
        : {}
      : myPerms;
    const roleIds = viewAsRoleId
      ? [...new Set([everyone?.id, viewAsRoleId].filter((id): id is string => !!id))]
      : myRoleIds;
    return filterViewableChannels(
      channels.filter(
        (channel) => !activeServerId || channel.server_id === activeServerId,
      ),
      {
        categories,
        base,
        isOwner: viewAsRoleId ? false : isServerOwner,
        roleIds,
        userId: viewAsRoleId ? null : user?.id,
        everyoneRoleId,
        previewMode,
      },
    );
  }, [
    channels,
    categories,
    activeServerId,
    previewMode,
    isServerOwner,
    myPerms,
    myRoleIds,
    user?.id,
    viewAsRoleId,
    serverRoles,
  ]);

  visibleChannelIdsRef.current = new Set(visibleChannels.map((c) => c.id));

  const hideConnectedVoiceChannel =
    !!viewAsRoleId &&
    !!connection &&
    connection.serverId === activeServerId &&
    !visibleChannels.some((channel) => channel.id === connection.channelId);

  useEffect(() => {
    voice.setHideVoiceChannelChrome(hideConnectedVoiceChannel);
    return () => {
      voice.setHideVoiceChannelChrome(false);
    };
  }, [hideConnectedVoiceChannel, voice.setHideVoiceChannelChrome]);

  /** Active channel only if the viewer can see it — never surface hidden names. */
  const visibleActiveChannel = useMemo(
    () =>
      activeChannelId
        ? visibleChannels.find((channel) => channel.id === activeChannelId) ??
          null
        : null,
    [visibleChannels, activeChannelId],
  );

  // Voice seats in channels without View Channel must not appear in the sidebar.
  const visibleVoiceStates = useMemo(() => {
    const allowed = new Set(visibleChannels.map((channel) => channel.id));
    if (
      connection?.channelId &&
      (!viewAsRoleId || allowed.has(connection.channelId))
    ) {
      allowed.add(connection.channelId);
    }
    return displayVoiceStates.filter((state) => allowed.has(state.channel_id));
  }, [displayVoiceStates, visibleChannels, connection?.channelId, viewAsRoleId]);

  const channelsByServerForForward = useMemo(() => {
    const map: Record<string, Channel[]> = {};
    if (activeServerId && visibleChannels.length) {
      map[activeServerId] = visibleChannels.filter((channel) => {
        if (channel.type !== "text") return false;
        return can(myPerms, PERMISSIONS.SEND_MESSAGES, {
          isOwner: isServerOwner,
          overrides: overridesFor(channel),
          roleIds: myRoleIds,
      everyoneRoleId,
          userId: user?.id,
        });
      });
    }
    return map;
  }, [
    activeServerId,
    visibleChannels,
    myPerms,
    isServerOwner,
    overridesFor,
    myRoleIds,
    user?.id,
  ]);

  const canViewActiveChannel = useMemo(() => {
    if (!activeChannelId) return true;
    if (loadingChannels || loadedServerId !== routeServerId) return true;
    // Single source of truth: must be in the VIEW_CHANNEL-filtered list.
    return visibleChannels.some((channel) => channel.id === activeChannelId);
  }, [
    activeChannelId,
    loadingChannels,
    loadedServerId,
    routeServerId,
    visibleChannels,
  ]);

  useFocusTrap(leaveOpen && !!activeServer && !miniMinimized, leaveDialogRef);
  useFocusTrap(
    !desktopLists && textMode && membersOpen && !isMini,
    membersSheetRef,
  );
  useFocusTrap(
    (isMini || !desktopLists) &&
      voiceMode &&
      !channelPending &&
      voiceChatOpen &&
      canViewActiveChannel &&
      !miniMinimized,
    voiceChatSheetRef,
  );

  canViewActiveChannelRef.current = canViewActiveChannel;
  pinsOpenRef.current = pinsOpen;
  const visibleVoiceChannelKey = visibleChannels
    .filter((channel) => channel.type === "voice")
    .map((channel) => channel.id)
    .sort()
    .join("|");

  // VIEW_CHANNEL regain does not replay missed voice_states events.
  useEffect(() => {
    if (!activeServerId || previewMode) return;
    const serverId = activeServerId;
    const visibleIds = new Set(visibleVoiceChannelKey.split("|").filter(Boolean));
    let cancelled = false;
    const supabase = createClient();
    const fetchStarted = Date.now();
    void supabase
      .from("voice_states")
      .select("*")
      .eq("server_id", serverId)
      .then(({ data, error }) => {
        if (cancelled || error) return;
        if (routeServerRef.current !== serverId) return;
        const snapshot = (data ?? []).filter((row) => {
          if (row.server_id !== serverId) return false;
          if (!visibleIds.has(row.channel_id)) return false;
          const tomb = voiceLeftTombstonesRef.current.get(row.user_id);
          if (tomb == null) return true;
          const ts = Date.parse(row.updated_at || "") || 0;
          return ts > tomb;
        });
        setVoiceStates((prev) => {
          const remaining = new Map(
            prev
              .filter((row) => row.server_id === serverId)
              .map((row) => [row.user_id, row]),
          );
          const next: VoiceState[] = [];
          for (const row of snapshot) {
            const current = remaining.get(row.user_id);
            remaining.delete(row.user_id);
            const rowTs = Date.parse(row.updated_at || "") || 0;
            const curTs = current ? Date.parse(current.updated_at || "") || 0 : 0;
            if (current && curTs && rowTs && curTs > rowTs) next.push(current);
            else next.push(row);
          }
          for (const row of remaining.values()) {
            const ts = Date.parse(row.updated_at || "") || 0;
            if (ts >= fetchStarted && visibleIds.has(row.channel_id)) {
              next.push(row);
            }
          }
          return next;
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeServerId,
    previewMode,
    visibleVoiceChannelKey,
    viewAccessTick,
    blockedIds,
    inboundBlockedIds,
  ]);

  // Roster topics are per voice channel so members without View Channel never
  // receive private occupancy broadcasts.
  useEffect(() => {
    if (!activeServerId || previewMode || !visibleVoiceChannelKey) return;
    const serverId = activeServerId;
    const supabase = createClient();
    let cancelled = false;
    const channelIds = visibleVoiceChannelKey.split("|").filter(Boolean);
    const rosterChannels = channelIds.map((channelId) =>
      supabase
        .channel(voiceRosterTopic(channelId), {
          config: { private: true, broadcast: { self: true } },
        })
        .on("broadcast", { event: VOICE_ROSTER_EVENT }, ({ payload }) => {
          const msg = payload as VoiceRosterPayload;
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "upsert") {
            const userId = msg.state?.user_id;
            if (!userId) return;
            void supabase
              .from("voice_states")
              .select("*")
              .eq("user_id", userId)
              .eq("server_id", serverId)
              .maybeSingle()
              .then(({ data }) => {
                if (cancelled || routeServerRef.current !== serverId) return;
                if (!data) return;
                const incoming = data as VoiceState;
                if (incoming.server_id !== serverId) return;
                const tomb = voiceLeftTombstonesRef.current.get(userId);
                const incomingTs = Date.parse(incoming.updated_at || "") || 0;
                if (tomb != null && incomingTs <= tomb) return;
                setVoiceStates((prev) => {
                  const idx = prev.findIndex((row) => row.user_id === userId);
                  if (idx === -1) return [...prev, incoming];
                  const currentTs =
                    Date.parse(prev[idx]?.updated_at || "") || 0;
                  if (incomingTs && currentTs && incomingTs < currentTs) {
                    return prev;
                  }
                  const next = prev.slice();
                  next[idx] = incoming;
                  return next;
                });
              });
            return;
          }
          if (msg.type === "remove") {
            if (msg.server_id && msg.server_id !== serverId) return;
            if (!msg.user_id) return;
            void supabase
              .from("voice_states")
              .select("*")
              .eq("user_id", msg.user_id)
              .maybeSingle()
              .then(({ data, error }) => {
                if (cancelled || routeServerRef.current !== serverId) return;
                if (error) return;
                if (data && data.server_id === serverId) return;
                voiceLeftTombstonesRef.current.set(msg.user_id, Date.now());
                setVoiceStates((prev) =>
                  prev.filter((row) => row.user_id !== msg.user_id),
                );
              });
          }
        })
        .subscribe(),
    );
    return () => {
      cancelled = true;
      for (const roster of rosterChannels) void supabase.removeChannel(roster);
    };
  }, [activeServerId, previewMode, visibleVoiceChannelKey, realtimeEpoch]);

  const prevCanViewRef = useRef(canViewActiveChannel);
  useEffect(() => {
    const was = prevCanViewRef.current;
    prevCanViewRef.current = canViewActiveChannel;
    if (!was && canViewActiveChannel) {
      setViewAccessTick((t) => t + 1);
    }
  }, [canViewActiveChannel]);

  // Private / no-view deep links: stop history fetch + force realtime teardown.
  useEffect(() => {
    if (previewMode || channelPending || canViewActiveChannel) return;
    messagesRequest.current += 1;
    setMessages([]);
    setReactions([]);
    setChannelMessagesLoadedFor(null);
    setLoadingChannelMessages(false);
    setRealtimeEpoch((n) => n + 1);
    setSearchOpen(false);
    setSearchQuery("");
    setPinsOpen(false);
    setPinnedExtra([]);
    setForwardMessage(null);
    setMembersOpen(false);
    setVoiceChatOpen(false);
    setPollVotesByMessage({});
    // Seated in a channel you can no longer view — drop the voice seat.
    const seated = voiceConnectionRef.current;
    if (seated && seated.channelId === activeChannelId) {
      void leaveVoiceRef.current();
    }
  }, [canViewActiveChannel, channelPending, previewMode, activeChannelId]);

  // Non-member without preview: leave dead remembered URLs instead of "Loading…".
  useEffect(() => {
    if (pane !== "server" || !routeServerId || loadingServers) return;
    if (wantsPreview || previewMode || isMemberOfActiveServer) return;
    // Copied member links have no preview flag. Open the public preview and
    // keep ?msg= / ?thread= so a non-member is not bounced Home.
    const path = routeChannelId
      ? messengerChannelPath(routeServerId, routeChannelId)
      : messengerServerPath(routeServerId);
    const keep = new URLSearchParams();
    keep.set("preview", "1");
    const msg = searchParams.get("msg");
    const thread = searchParams.get("thread");
    if (msg) keep.set("msg", msg);
    if (thread) keep.set("thread", thread);
    if (searchParams.get("chat") === "1") keep.set("chat", "1");
    navigate(`${path}?${keep.toString()}`, "replace");
  }, [
    pane,
    routeServerId,
    routeChannelId,
    loadingServers,
    wantsPreview,
    previewMode,
    isMemberOfActiveServer,
    navigate,
    searchParams,
  ]);

  // Land only on VIEW_CHANNEL-visible channels (bare URL, deep link, or lost access).
  useEffect(() => {
    if (pane !== "server" || !routeServerId) return;
    if (loadingChannels || loadedServerId !== routeServerId) return;
    if (channels.some((channel) => channel.server_id !== routeServerId)) return;

    const channelValid =
      !!routeChannelId &&
      visibleChannels.some((channel) => channel.id === routeChannelId);

    if (channelValid && routeChannelId) {
      bareServerRedirectRef.current = null;
      if (!previewMode) {
        const current = visibleChannels.find(
          (channel) => channel.id === routeChannelId,
        );
        if (current?.type === "text") {
          rememberServerChannel(routeServerId, routeChannelId);
        }
        const query = searchParams.toString();
        rememberMessengerPath(query ? `${pathname}?${query}` : pathname);
      }
      return;
    }

    // Roles may still be hydrating — wait only while our member row is missing.
    const selfInMembers =
      !!user && members.some((member) => member.user_id === user.id);
    if (
      !previewMode &&
      !isServerOwner &&
      !!user &&
      isMemberOfActiveServer &&
      !selfInMembers
    ) {
      return;
    }

    if (visibleChannels.length === 0) return;

    const target = pickFallbackChannel(visibleChannels, routeServerId);
    if (!target || target.id === routeChannelId) return;

    const bareKey = `${routeServerId}:bare`;
    // A second run while replace is in flight must re-issue the channel URL.
    // Bouncing Home here drops Discover joins, invites, and server switches.
    if (!routeChannelId) bareServerRedirectRef.current = bareKey;

    const nextPath = withPreviewQuery(
      messengerChannelPath(routeServerId, target.id),
      wantsPreview || previewMode,
    );
    // Keep deep-link params on a bare server landing. Drop them when the
    // requested channel itself is not viewable, so a private ?msg= does not
    // follow the user onto a different channel.
    if (!routeChannelId) {
      const keep = new URLSearchParams();
      const msg = searchParams.get("msg");
      const thread = searchParams.get("thread");
      if (msg) keep.set("msg", msg);
      if (thread) keep.set("thread", thread);
      if (searchParams.get("chat") === "1") keep.set("chat", "1");
      const qs = keep.toString();
      navigate(
        qs ? `${nextPath}${nextPath.includes("?") ? "&" : "?"}${qs}` : nextPath,
        "replace",
      );
      return;
    }
    navigate(nextPath, "replace");
  }, [
    pane,
    routeServerId,
    routeChannelId,
    visibleChannels,
    loadingChannels,
    loadedServerId,
    channels,
    previewMode,
    wantsPreview,
    pathname,
    navigate,
    searchParams,
    isServerOwner,
    isMemberOfActiveServer,
    members,
    user,
  ]);

  const emojiCatalog = useMemo(() => {
    const map = new Map<string, ServerEmoji>();
    for (const emoji of customEmojis) map.set(emoji.id, emoji);
    for (const emoji of emojiExtras) {
      if (!map.has(emoji.id)) map.set(emoji.id, emoji);
    }
    return map;
  }, [customEmojis, emojiExtras]);

  const serverNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const server of servers) map[server.id] = server.name;
    return map;
  }, [servers]);

  const reactorNamesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const member of members) {
      map[member.user_id] = member.nickname?.trim() || member.username;
    }
    for (const thread of threads) {
      if (thread.isGroup) {
        for (const id of thread.participantIds ?? []) {
          if (map[id]) continue;
          map[id] =
            profileUi?.nicknameFor(id)?.trim() ||
            dmUsernamesById[id] ||
            "User";
        }
        continue;
      }
      const nick = profileUi?.nicknameFor(thread.otherUserId);
      if (!map[thread.otherUserId]) {
        map[thread.otherUserId] = nick?.trim() || thread.username;
      }
    }
    if (user?.id && profile?.username) {
      map[user.id] = profile.username;
    }
    return map;
  }, [members, threads, user?.id, profile?.username, profileUi, dmUsernamesById]);

  const memberRosterKey = members
    .map(
      (member) =>
        `${member.user_id}:${[...(member.roleIds ?? [])].sort().join(".")}`,
    )
    .join("|");
  const channelOverrideKey = `${JSON.stringify(activeChannel?.permission_overrides ?? {})}:${categories
    .map(
      (category) =>
        `${category.id}:${JSON.stringify(category.permission_overrides ?? {})}`,
    )
    .join("|")}`;

  useEffect(() => {
    if (
      previewMode ||
      pane !== "server" ||
      !activeChannel?.id ||
      !activeServerId
    ) {
      setChannelViewerIds(null);
      setChannelViewersFor(null);
      return;
    }
    const channelId = activeChannel.id;
    const serverId = activeServerId;
    const seq = ++channelViewerSeq.current;
    setChannelViewersFor((prev) => (prev === channelId ? prev : null));
    let retryTimer: number | null = null;
    async function loadViewers(attempt: number) {
      let result = await loadChannelViewerIds(channelId);
      if (result.error) result = await loadChannelViewerIds(channelId);
      if (seq !== channelViewerSeq.current) return;
      if (routeServerRef.current !== serverId) return;
      if (result.error) {
        setError(result.error);
        if (attempt < 3) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            void loadViewers(attempt + 1);
          }, 1500);
        }
        return;
      }
      setChannelViewerIds(result.ids);
      setChannelViewersFor(channelId);
    }
    void loadViewers(0);
    return () => {
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [
    previewMode,
    pane,
    activeChannel?.id,
    activeServerId,
    memberRosterKey,
    serverRoles,
    channelOverrideKey,
  ]);

  const visibleMembers = useMemo(() => {
    if (!relationListsReady) return [];
    const unblocked = members.filter((member) => !isBlocked(member.user_id));
    if (previewMode || pane !== "server" || !activeChannel) return unblocked;
    if (channelViewersFor !== activeChannel.id || !channelViewerIds) {
      return unblocked.filter(
        (member) =>
          member.user_id === activeServer?.owner_id ||
          member.user_id === user?.id,
      );
    }
    return unblocked.filter((member) => channelViewerIds.has(member.user_id));
  }, [
    members,
    isBlocked,
    relationListsReady,
    previewMode,
    pane,
    activeChannel,
    activeServer?.owner_id,
    channelViewerIds,
    channelViewersFor,
    user?.id,
  ]);

  const mentionableRoles = useMemo(() => {
    // MENTION_EVERYONE gates @everyone / @here / all role pings.
    if (!canMentionEveryone) return [];
    return serverRoles.filter((role) => !role.is_default);
  }, [canMentionEveryone, serverRoles]);

  const mentionSuggestions = useMemo<MentionSuggestion[]>(() => {
    if (dmMode && activeThread) {
      const peerIds = activeThread.isGroup
        ? (activeThread.participantIds ?? []).filter(
            (id) => id !== user?.id && !isMessageHidden(id),
          )
        : activeThread.otherUserId && !isMessageHidden(activeThread.otherUserId)
          ? [activeThread.otherUserId]
          : [];
      const uniquenessIds = user?.id ? [...peerIds, user.id] : peerIds;
      const dmMembers = uniquenessIds.map((id) => {
        const fromThread =
          !activeThread.isGroup && id === activeThread.otherUserId
            ? activeThread.username
            : null;
        const username =
          (id === user?.id ? profile?.username : null) ||
          dmUsernamesById[id] ||
          fromThread ||
          "User";
        return {
          id,
          username,
          nickname: profileUi?.nicknameFor(id) ?? null,
        };
      });
      return dmMembers
        .filter((member) => member.id !== user?.id)
        .map((member) => ({
          id: member.id,
          label: uniqueMentionPickerLabel(member, dmMembers),
          kind: "user" as const,
        }));
    }
    const broadcasts = canMentionEveryone
      ? [
          { id: "everyone", label: "everyone", kind: "role" as const },
          { id: "here", label: "here", kind: "role" as const },
        ]
      : [];
    const mentionableMembers = visibleMembers.filter(
      (member) => !isMessageHidden(member.user_id),
    );
    const mentionMembers = mentionableMembers.map((member) => ({
      id: member.user_id,
      username: member.username,
      nickname: member.nickname,
    }));
    const reservedRoleNames = mentionableRoles.map((role) => role.name);
    const userReservedNames = mentionMembers.flatMap((member) => {
      const names = [member.username];
      const nick = member.nickname?.trim();
      if (nick) names.push(nick);
      return names;
    });
    const users = mentionMembers.map((member) => ({
      id: member.id,
      label: uniqueMentionPickerLabel(
        member,
        mentionMembers,
        reservedRoleNames,
      ),
      kind: "user" as const,
    }));
    const roles = mentionableRoles.map((role) => ({
      id: role.id,
      label: uniqueRolePickerLabel(role, mentionableRoles, userReservedNames),
      kind: "role" as const,
    }));
    const channelItems = visibleChannels
      .filter((channel) => channel.type === "text")
      .map((channel) => ({
        id: channel.id,
        label: channel.name,
        kind: "channel" as const,
      }));
    return [...broadcasts, ...users, ...roles, ...channelItems];
  }, [
    dmMode,
    activeThread,
    user?.id,
    isBlocked,
    isMessageHidden,
    threads,
    reactorNamesById,
    dmUsernamesById,
    visibleMembers,
    mentionableRoles,
    visibleChannels,
    canMentionEveryone,
    profile?.username,
  ]);

  const mentionMaps = useMemo<MentionMaps>(() => {
    const usersById: MentionMaps["usersById"] = {};
    const decodeMembers =
      dmMode || previewMode || pane !== "server"
        ? members.filter((member) => !isMessageHidden(member.user_id))
        : visibleMembers.filter((member) => !isMessageHidden(member.user_id));
    for (const member of decodeMembers) {
      usersById[member.user_id] = {
        id: member.user_id,
        username: member.nickname?.trim() || member.username,
      };
    }
    if (user?.id && profile?.username && !usersById[user.id]) {
      usersById[user.id] = { id: user.id, username: profile.username };
    }
    if (dmMode || previewMode || pane !== "server") {
      for (const thread of threads) {
        const ids = thread.isGroup
          ? (thread.participantIds ?? [])
          : thread.otherUserId
            ? [thread.otherUserId]
            : [];
        for (const id of ids) {
          if (usersById[id] || isMessageHidden(id)) continue;
          usersById[id] = {
            id,
            username:
              profileUi?.nicknameFor(id)?.trim() ||
              dmUsernamesById[id] ||
              (!thread.isGroup && id === thread.otherUserId
                ? thread.username
                : "User"),
          };
        }
      }
    }
    const rolesById: MentionMaps["rolesById"] = {};
    for (const role of serverRoles) {
      rolesById[role.id] = { id: role.id, name: role.name };
    }
    const channelsById: MentionMaps["channelsById"] = {};
    for (const channel of visibleChannels) {
      channelsById[channel.id] = { id: channel.id, name: channel.name };
    }
    return { usersById, rolesById, channelsById };
  }, [
    members,
    visibleMembers,
    serverRoles,
    visibleChannels,
    threads,
    profileUi,
    dmMode,
    previewMode,
    pane,
    isMessageHidden,
    user?.id,
    profile?.username,
    dmUsernamesById,
  ]);

  const roleNames = useMemo(
    () => serverRoles.map((role) => role.name),
    [serverRoles],
  );
  const channelNames = useMemo(
    () => visibleChannels.map((channel) => channel.name),
    [visibleChannels],
  );

  // Drop live typing from people you just blocked or ignored.
  useEffect(() => {
    setTypingUsers((prev) => {
      let changed = false;
      const next: typeof prev = {};
      for (const [userId, info] of Object.entries(prev)) {
        if (isMessageHidden(userId)) {
          changed = true;
          continue;
        }
        next[userId] = info;
      }
      return changed ? next : prev;
    });
  }, [blockedIds, ignoredIds, isMessageHidden]);

  const typingPeople = useMemo<TypingPerson[]>(() => {
    const now = Date.now();
    if (!scopeSettled || !relationListsReady || !inboundReady) return [];
    return Object.entries(typingUsers)
      .filter(
        ([userId, info]) => info.until > now && !isMessageHidden(userId),
      )
      .map(([userId, info]) => {
        const member = membersById.get(userId);
        const dmName =
          activeThread?.otherUserId === userId ? activeThread.username : null;
        const friendNick = profileUi?.nicknameFor(userId)?.trim() || null;
        return {
          userId,
          username:
            member?.nickname?.trim() ||
            member?.username ||
            friendNick ||
            dmName ||
            info.username ||
            "Someone",
          avatarUrl:
            member?.avatar_url ??
            (activeThread?.otherUserId === userId
              ? activeThread.avatar_url
              : null) ??
            info.avatarUrl ??
            null,
        };
      })
      // Stable order so avatar stacks don't jump while people keep typing.
      .sort((a, b) => a.username.localeCompare(b.username));
  }, [
    typingUsers,
    membersById,
    isMessageHidden,
    activeThread,
    profileUi,
    scopeSettled,
    relationListsReady,
    inboundReady,
  ]);

  const typingUserIds = useMemo(() => {
    const now = Date.now();
    const ids = new Set(
      relationListsReady && inboundReady
        ? Object.entries(typingUsers)
            .filter(
              ([userId, info]) => info.until > now && !isMessageHidden(userId),
            )
            .map(([userId]) => userId)
        : [],
    );
    // Discord: your own dots appear on the server member list while you type.
    // Not on the DM list — you aren't listed there as the other person.
    if (
      selfTyping &&
      user?.id &&
      pane === "server" &&
      (activeChannel?.type === "text" || activeChannel?.type === "voice")
    ) {
      ids.add(user.id);
    }
    return ids;
  }, [
    typingUsers,
    isMessageHidden,
    selfTyping,
    user?.id,
    pane,
    activeChannel?.type,
    relationListsReady,
    inboundReady,
  ]);

  /** DM sidebar: conversations that currently have someone typing. */
  const dmSidebarTypingIds = useMemo(() => {
    const now = Date.now();
    const ids = new Set<string>();
    if (!relationListsReady || !inboundReady) return ids;
    for (const [conversationId, users] of Object.entries(inboxTypingUsers)) {
      const active = Object.entries(users).some(
        ([userId, until]) => until > now && !isMessageHidden(userId),
      );
      if (active) ids.add(conversationId);
    }
    // The open DM is watched separately, so fold its typers into that row only.
    if (pane === "home" && activeConversationId && typingUserIds.size > 0) {
      ids.add(activeConversationId);
    }
    return ids;
  }, [
    inboxTypingUsers,
    isMessageHidden,
    pane,
    typingUserIds,
    activeConversationId,
    relationListsReady,
    inboundReady,
  ]);

  // Newest message first; friends who are typing jump to the top while active.
  // Hide 1:1 threads for blocked/ignored peers (groups stay — other members remain).
  const visibleThreads = useMemo(
    () =>
      threads
        .filter((thread) => {
          if (thread.isGroup) return true;
          if (!relationListsReady || !inboundReady) return false;
          return (
            !isBlocked(thread.otherUserId) &&
            !isIgnored(thread.otherUserId) &&
            !inboundBlockedIds.includes(thread.otherUserId) &&
            !inboundIgnoredIds.includes(thread.otherUserId)
          );
        })
        .slice()
        .sort((a, b) => compareDmThreads(a, b, dmSidebarTypingIds)),
    [
      threads,
      isBlocked,
      isIgnored,
      dmSidebarTypingIds,
      relationListsReady,
      inboundReady,
      inboundBlockedIds,
      inboundIgnoredIds,
    ],
  );

  const typingUserIdsKey = useMemo(
    () =>
      pane === "home"
        ? [...dmSidebarTypingIds].sort().join(",")
        : [...typingUserIds].sort().join(","),
    [pane, dmSidebarTypingIds, typingUserIds],
  );

  const serverNickByUserId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const member of members) {
      const nick = member.nickname?.trim();
      if (nick) map[member.user_id] = nick;
    }
    return map;
  }, [members]);

  const roleColorByUserId = useMemo(() => {
    const map: Record<string, string> = {};
    if (pane !== "server" || previewMode) return map;
    for (const member of members) {
      const color = roleColorForMember(serverRoles, member.roleIds);
      if (color) map[member.user_id] = color;
    }
    return map;
  }, [members, serverRoles, pane, previewMode]);

  const loadOlderChannel = useCallback(async () => {
    const pagingThread = !!activeThreadId;
    if (
      !activeChannelId ||
      loadingOlderMessages ||
      !(pagingThread ? threadHasMore : channelHasMore)
    ) {
      return;
    }
    const channelId = activeChannelId;
    const threadId = activeThreadId;
    const fetchStartedAt = Date.now();
    const olderSeq = ++olderChannelSeqRef.current;
    const oldestInView = threadId
      ? messages
          .filter((message) => message.thread_id === threadId)
          .sort(
            (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
          )[0]?.created_at
      : messages
          .filter(
            (message) =>
              !message.thread_id &&
              message.id !== openThreadStarter?.id,
          )
          .sort(
            (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
          )[0]?.created_at;
    const oldest = oldestInView;
    if (!oldest) return;
    setLoadingOlderMessages(true);
    const stillHere = () =>
      olderChannelSeqRef.current === olderSeq &&
      activeChannelRef.current === channelId &&
      activeThreadIdRef.current === threadId;
    if (previewMode) {
      const result = await loadPublicChannelMessages(channelId, {
        before: oldest,
      });
      if (!stillHere()) {
        setLoadingOlderMessages(false);
        return;
      }
      if (result.error) {
        setError(result.error);
        setLoadingOlderMessages(false);
        return;
      }
      setMessages((prev) => {
        const seen = new Set(prev.map((message) => message.id));
        const older = result.messages.filter(
          (message) =>
            !seen.has(message.id) &&
            (messageDeletedAtRef.current.get(message.id) ?? 0) < fetchStartedAt,
        );
        return [...older, ...prev];
      });
      setChannelHasMore(result.hasMore);
      const olderIds = result.messages.map((message) => message.id);
      if (olderIds.length > 0) {
        let reactionRows = await loadPublicMessageReactions(olderIds);
        if (!reactionRows) reactionRows = await loadPublicMessageReactions(olderIds);
        if (stillHere() && reactionRows) {
          setReactions((prev) =>
            mergeReactionSnapshot(
              prev,
              new Set(olderIds),
              reactionRows,
              fetchStartedAt,
              reactionMutatedAtRef.current,
              reactionDeletedAtRef.current,
            ),
          );
        }
      }
      const pollIds = result.messages
        .filter((message) => message.message_kind === "poll")
        .map((message) => message.id);
      if (pollIds.length > 0) {
        let votes = await loadPublicPollVotes(pollIds);
        if (!votes) votes = await loadPublicPollVotes(pollIds);
        if (stillHere() && votes) {
          setPollVotesByMessage((prev) =>
            mergePollVoteSnapshot(
              prev,
              pollIds,
              flattenPollVotes(votes),
              fetchStartedAt,
              voteMutatedAtRef.current,
            ),
          );
        }
      }
      setLoadingOlderMessages(false);
      return;
    }
    if (threadId) {
      const supabase = createClient();
      const { data, error: olderError } = await supabase
        .from("messages")
        .select("*")
        .eq("channel_id", channelId)
        .eq("thread_id", threadId)
        .lt("created_at", oldest)
        .order("created_at", { ascending: false })
        .limit(CHANNEL_MESSAGE_PAGE_SIZE);
      if (!stillHere()) {
        setLoadingOlderMessages(false);
        return;
      }
      if (olderError) {
        setError(olderError.message);
        setLoadingOlderMessages(false);
        return;
      }
      const olderRows = [...(data ?? [])].reverse();
      if (olderRows.length > 0) {
        const parentIds = [
          ...new Set(
            olderRows
              .map((row) => row.reply_to_id)
              .filter((id): id is string => !!id),
          ),
        ];
        const loadParents = () =>
          parentIds.length > 0
            ? supabase.from("messages").select("*").in("id", parentIds)
            : Promise.resolve({ data: [] as typeof olderRows, error: null });
        let [{ data: parents, error: parentError }, profiles] = await Promise.all([
          loadParents(),
          loadProfiles(olderRows.map((row) => row.user_id)),
        ]);
        if (parentError && parentIds.length > 0) {
          ({ data: parents, error: parentError } = await loadParents());
        }
        if (!stillHere()) {
          setLoadingOlderMessages(false);
          return;
        }
        const hydrated = await fillHiddenReplyAuthors(
          hydrateMessages(
            olderRows,
            profiles,
            parents ?? [],
            !parentError,
          ),
        );
        if (!stillHere()) {
          setLoadingOlderMessages(false);
          return;
        }
        setMessages((prev) => {
          const seen = new Set(prev.map((message) => message.id));
          const older = hydrated.filter(
            (message) =>
              !seen.has(message.id) &&
              (messageDeletedAtRef.current.get(message.id) ?? 0) <
                fetchStartedAt,
          );
          return [...older, ...prev];
        });
        const reactionIds = olderRows.map((row) => row.id);
        let reactionRows: Tables<"message_reactions">[] | null = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const reactionResult = await supabase
            .from("message_reactions")
            .select("*")
            .in("message_id", reactionIds);
          if (!reactionResult.error) {
            reactionRows = reactionResult.data ?? [];
            break;
          }
        }
        if (!stillHere()) {
          setLoadingOlderMessages(false);
          return;
        }
        if (reactionRows) {
          setReactions((prev) =>
            mergeReactionSnapshot(
              prev,
              new Set(reactionIds),
              reactionRows,
              fetchStartedAt,
              reactionMutatedAtRef.current,
              reactionDeletedAtRef.current,
            ),
          );
        }
      }
      if (!stillHere()) {
        setLoadingOlderMessages(false);
        return;
      }
      setThreadHasMore(olderRows.length >= CHANNEL_MESSAGE_PAGE_SIZE);
      const pollIds = olderRows
        .filter((row) => row.message_kind === "poll")
        .map((row) => row.id);
      if (pollIds.length > 0) {
        let votes = await loadPollVotesByMessageIds(pollIds);
        if (!votes) votes = await loadPollVotesByMessageIds(pollIds);
        if (!stillHere()) {
          setLoadingOlderMessages(false);
          return;
        }
        if (votes) {
          setPollVotesByMessage((prev) =>
            mergePollVoteSnapshot(
              prev,
              pollIds,
              votes,
              fetchStartedAt,
              voteMutatedAtRef.current,
            ),
          );
        }
      }
      if (!stillHere()) {
        setLoadingOlderMessages(false);
        return;
      }
      setLoadingOlderMessages(false);
      return;
    }
    const result = await loadOlderChannelMessages(channelId, oldest);
    if (!stillHere()) {
      setLoadingOlderMessages(false);
      return;
    }
    if (result.error) {
      setError(result.error);
      setLoadingOlderMessages(false);
      return;
    }
    setMessages((prev) => {
      const seen = new Set(prev.map((message) => message.id));
      const older = result.messages.filter(
        (message) =>
          !seen.has(message.id) &&
          (messageDeletedAtRef.current.get(message.id) ?? 0) < fetchStartedAt,
      );
      return [...older, ...prev];
    });
    let olderReactions = result.reactions ?? [];
    if ("reactionsLoaded" in result && result.reactionsLoaded === false) {
      const ids = result.messages.map((message) => message.id);
      if (ids.length > 0) {
        const supabase = createClient();
        let loaded = false;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const { data, error: reactionError } = await supabase
            .from("message_reactions")
            .select("*")
            .in("message_id", ids);
          if (!reactionError) {
            olderReactions = data ?? [];
            loaded = true;
            break;
          }
        }
        if (!stillHere()) {
          setLoadingOlderMessages(false);
          return;
        }
        if (!loaded) olderReactions = [];
        else {
          setReactions((prev) =>
            mergeReactionSnapshot(
              prev,
              new Set(result.messages.map((message) => message.id)),
              olderReactions,
              fetchStartedAt,
              reactionMutatedAtRef.current,
              reactionDeletedAtRef.current,
            ),
          );
        }
      }
    } else if (olderReactions.length) {
      setReactions((prev) =>
        mergeReactionSnapshot(
          prev,
          new Set(result.messages.map((message) => message.id)),
          olderReactions,
          fetchStartedAt,
          reactionMutatedAtRef.current,
          reactionDeletedAtRef.current,
        ),
      );
    }
    setChannelHasMore(result.hasMore);
    const pollIds = result.messages
      .filter((message) => message.message_kind === "poll")
      .map((message) => message.id);
    if (pollIds.length > 0) {
      let votes = await loadPollVotesByMessageIds(pollIds);
      if (!votes) votes = await loadPollVotesByMessageIds(pollIds);
      if (stillHere() && votes) {
        setPollVotesByMessage((prev) =>
          mergePollVoteSnapshot(
            prev,
            pollIds,
            votes,
            fetchStartedAt,
            voteMutatedAtRef.current,
          ),
        );
      }
    }
    setLoadingOlderMessages(false);
  }, [
    activeChannelId,
    activeThreadId,
    channelThreads,
    loadingOlderMessages,
    channelHasMore,
    threadHasMore,
    messages,
    previewMode,
  ]);

  // Entering a thread: allow paging until a short page proves we're done.
  useEffect(() => {
    if (!activeThreadId) return;
    setThreadHasMore(true);
  }, [activeThreadId]);

  useEffect(() => {
    olderChannelSeqRef.current += 1;
    olderDmSeqRef.current += 1;
    setLoadingOlderMessages(false);
  }, [activeThreadId, activeChannelId, activeConversationId]);

  // Opening a thread clears that thread's mention/reply inbox rows.
  // Re-run when the inbox changes so a late load or a new ping cannot
  // restore those rows while the thread is still open.
  useEffect(() => {
    if (!activeThreadId || previewMode) return;
    const threadId = activeThreadId;
    return () => {
      unreadFeedRef.current?.releaseThreadRead(threadId);
    };
  }, [activeThreadId, previewMode]);
  useEffect(() => {
    if (!activeThreadId || previewMode || viewAsRoleId) return;
    if (miniMinimized) return;
    if (voiceMode && !voiceChatOpen) return;
    if (typeof document !== "undefined") {
      if (document.visibilityState !== "visible") return;
      if (typeof document.hasFocus === "function" && !document.hasFocus()) {
        return;
      }
    }
    const threadId = activeThreadId;
    const hasThreadInbox = (unreadFeed?.notifications ?? []).some(
      (item) => item.meta?.thread_id === threadId,
    );
    if (!hasThreadInbox) return;
    if (threadMessagesLoadedFor !== threadId) return;
    void unreadFeedRef.current?.markThreadRead(threadId);
  }, [
    activeThreadId,
    previewMode,
    viewAsRoleId,
    unreadFeed?.notifications,
    voiceChatOpen,
    voiceMode,
    attentionTick,
    miniMinimized,
    threadMessagesLoadedFor,
  ]);

  // Channel pages omit thread replies, so load the open thread on its own.
  useEffect(() => {
    if (!activeThreadId || !activeChannelId || previewMode) {
      threadOpenKeyRef.current = null;
      return;
    }
    const channelId = activeChannelId;
    const threadId = activeThreadId;
    let cancelled = false;
    const threadSeq = ++threadReloadSeqRef.current;
    const stillThread = () =>
      !cancelled &&
      threadReloadSeqRef.current === threadSeq &&
      activeChannelRef.current === channelId &&
      activeThreadIdRef.current === threadId;
    const threadKey = `${channelId}:${threadId}`;
    if (threadOpenKeyRef.current !== threadKey) {
      threadOpenKeyRef.current = threadKey;
      setOpenThreadStarter(null);
      setThreadMessagesLoadedFor(null);
    }
    // Same-thread retries must drop a previous failure so jumps can resume.
    setThreadLoadFailedFor(null);
    void (async () => {
      const fetchStartedAt = Date.now();
      const oldestLoadedTs = oldestLoadedTimestamp(
        messagesRef.current,
        (row) => row.thread_id === threadId,
      );
      const fetched: ChatMessage[] = [];
      let before: string | null = null;
      let hasMore = false;
      const pageCap = reconnectTick > 0 ? RECOVER_PAGE_CAP : 1;
      for (let page = 0; page < pageCap; page += 1) {
        let result = await loadThreadMessages(channelId, threadId, { before });
        if (!stillThread()) return;
        if (result.error) {
          result = await loadThreadMessages(channelId, threadId, { before });
          if (!stillThread()) return;
        }
        if (result.error) {
          setError(result.error);
          setThreadHasMore(false);
          setThreadLoadFailedFor(threadId);
          return;
        }
        const seen = new Set(fetched.map((row) => row.id));
        fetched.unshift(
          ...result.messages.filter((row) => !seen.has(row.id)),
        );
        hasMore = result.hasMore;
        if (
          reconnectTick === 0 ||
          shouldStopRecoverPaging(oldestLoadedTs, result.messages, result.hasMore)
        ) {
          break;
        }
        before = result.messages[0]?.created_at ?? null;
        if (!before) break;
      }
      const result = { messages: fetched, hasMore, error: null as string | null };
      const fetchedIds = new Set(result.messages.map((row) => row.id));
      const coversAll = !result.hasMore;
      const oldestFetchedTs = result.messages.reduce(
        (min, row) => Math.min(min, Date.parse(row.created_at)),
        Infinity,
      );
      const mergedThread = (() => {
        const map = new Map<string, ChatMessage>();
        for (const row of messagesRef.current) {
          // Reconnect keeps thread rows the main-channel page omits. Drop
          // replies the latest thread page proves were deleted while offline.
          if (row.thread_id === threadId) {
            const isTemp = row.id.startsWith("temp-");
            const rowTs = Date.parse(row.created_at);
            const arrivedDuringFetch =
              !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
            const inWindow =
              coversAll ||
              (result.messages.length > 0 && rowTs >= oldestFetchedTs);
            if (
              !isTemp &&
              !arrivedDuringFetch &&
              inWindow &&
              !fetchedIds.has(row.id)
            ) {
              continue;
            }
          }
          map.set(row.id, row);
        }
        for (const row of result.messages) {
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            continue;
          }
          map.set(row.id, keepNewerEdit(map.get(row.id), row));
        }
        return [...map.values()].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
      })();
      const stubbedThread = await stubGoneReplyParents(mergedThread, "messages");
      if (!stillThread()) return;
      setMessages((prev) =>
        mergeLiveTimelineRows(
          stubbedThread,
          prev,
          fetchStartedAt,
          false,
          messageDeletedAtRef.current,
          pinMutatedAtRef.current,
        ),
      );
      setThreadHasMore(result.hasMore);
      const reactionIds = [
        ...new Set([
          ...result.messages.map((message) => message.id),
          ...messagesRef.current
            .filter(
              (message) =>
                message.thread_id === threadId && !message.id.startsWith("temp-"),
            )
            .map((message) => message.id),
        ]),
      ];
      if (reactionIds.length > 0) {
        let reactionRows = await loadReactionsByMessageIds(
          "message_reactions",
          reactionIds,
        );
        if (!reactionRows) {
          reactionRows = await loadReactionsByMessageIds(
            "message_reactions",
            reactionIds,
          );
        }
        if (stillThread() && reactionRows) {
          setReactions((prev) =>
            mergeReactionSnapshot(
              prev,
              new Set(reactionIds),
              reactionRows,
              fetchStartedAt,
              reactionMutatedAtRef.current,
              reactionDeletedAtRef.current,
            ),
          );
        }
      }
      const pollIds = [
        ...new Set([
          ...result.messages
            .filter((message) => message.message_kind === "poll")
            .map((message) => message.id),
          ...messagesRef.current
            .filter(
              (message) =>
                message.thread_id === threadId &&
                message.message_kind === "poll" &&
                !message.id.startsWith("temp-"),
            )
            .map((message) => message.id),
        ]),
      ];
      if (pollIds.length > 0) {
        let votes = await loadPollVotesByMessageIds(pollIds);
        if (!votes) votes = await loadPollVotesByMessageIds(pollIds);
        if (stillThread() && votes) {
          setPollVotesByMessage((prev) =>
            mergePollVoteSnapshot(
              prev,
              pollIds,
              votes,
              fetchStartedAt,
              voteMutatedAtRef.current,
            ),
          );
        }
      }
      const starterId = channelThreads.find((thread) => thread.id === threadId)
        ?.starter_message_id;
      if (starterId && !result.messages.some((row) => row.id === starterId)) {
        let starter = await loadSingleMessage(starterId);
        if (!stillThread()) return;
        if (!starter || starter.channel_id !== channelId) {
          starter = await loadSingleMessage(starterId);
          if (!stillThread()) return;
        }
        if (!starter || starter.channel_id !== channelId) {
          // History window or RLS hid the starter. Keep the thread open.
          setOpenThreadStarter(null);
        } else {
          setOpenThreadStarter(starter);
          setMessages((prev) => {
            if (prev.some((row) => row.id === starter.id)) return prev;
            return prev;
          });
          let starterReactions = await loadReactionsByMessageIds(
            "message_reactions",
            [starter.id],
          );
          if (!starterReactions) {
            starterReactions = await loadReactionsByMessageIds(
              "message_reactions",
              [starter.id],
            );
          }
          if (stillThread() && starterReactions) {
            setReactions((prev) =>
              mergeReactionSnapshot(
                prev,
                new Set([starter.id]),
                starterReactions,
                fetchStartedAt,
                reactionMutatedAtRef.current,
                reactionDeletedAtRef.current,
              ),
            );
          }
          if (starter.message_kind === "poll") {
            let starterVotes = await loadPollVotesByMessageIds([starter.id]);
            if (!starterVotes) {
              starterVotes = await loadPollVotesByMessageIds([starter.id]);
            }
            if (stillThread() && starterVotes) {
              setPollVotesByMessage((prev) =>
                mergePollVoteSnapshot(
                  prev,
                  [starter.id],
                  starterVotes,
                  fetchStartedAt,
                  voteMutatedAtRef.current,
                ),
              );
            }
          }
        }
      }
      if (stillThread()) {
        setThreadLoadFailedFor(null);
        setThreadMessagesLoadedFor(threadId);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    activeThreadId,
    activeChannelId,
    previewMode,
    reconnectTick,
    channelThreads.find((thread) => thread.id === activeThreadId)
      ?.starter_message_id,
    channelThreads.find((thread) => thread.id === activeThreadId)?.archived,
    viewAccessTick,
  ]);

  const loadOlderDm = useCallback(async () => {
    if (
      !activeConversationId ||
      loadingOlderMessages ||
      !dmHasMore ||
      dmConversationUnavailable
    ) {
      return;
    }
    const conversationId = activeConversationId;
    const oldest = dmMessages[0]?.created_at;
    if (!oldest) return;
    const fetchStartedAt = Date.now();
    const olderSeq = ++olderDmSeqRef.current;
    setLoadingOlderMessages(true);
    const stillHere = () =>
      olderDmSeqRef.current === olderSeq &&
      conversationRef.current === conversationId;
    const result = await loadOlderDmMessages(conversationId, oldest);
    if (!stillHere()) {
      setLoadingOlderMessages(false);
      return;
    }
    if (result.error) {
      setError(result.error);
      setLoadingOlderMessages(false);
      return;
    }
    const ids = result.messages
      .map((message) => message.id)
      .filter((id) => !id.startsWith("temp-"));
    const supabase = createClient();
    let reactionRows: Tables<"dm_message_reactions">[] | null =
      ids.length > 0 ? null : [];
    if (ids.length > 0) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const reactionResult = await supabase
          .from("dm_message_reactions")
          .select("*")
          .in("message_id", ids);
        if (!reactionResult.error) {
          reactionRows = reactionResult.data ?? [];
          break;
        }
      }
    }
    if (!stillHere()) {
      setLoadingOlderMessages(false);
      return;
    }
    setDmMessages((prev) => {
      const seen = new Set(prev.map((message) => message.id));
      const older = result.messages.filter(
        (message) =>
          !seen.has(message.id) &&
          (messageDeletedAtRef.current.get(message.id) ?? 0) < fetchStartedAt,
      );
      return [...older, ...prev];
    });
    if (reactionRows) {
      setReactions((prev) =>
        mergeReactionSnapshot(
          prev,
          new Set(ids),
          reactionRows as Reaction[],
          fetchStartedAt,
          reactionMutatedAtRef.current,
          reactionDeletedAtRef.current,
        ),
      );
    }
    setDmHasMore(result.hasMore);
    setLoadingOlderMessages(false);
  }, [
    activeConversationId,
    loadingOlderMessages,
    dmHasMore,
    dmMessages,
  ]);

  const publishTyping = useCallback(() => {
    if (
      pane === "server" &&
      (!canSendMessages || isTimedOut || !!viewAsRoleId || previewMode)
    ) {
      return;
    }
    const userId = user?.id;
    typingWantedRef.current = true;
    // Local self dots for member list (Discord) — don't wait on Realtime round-trip.
    if (pane === "server") setSelfTyping(true);
    if (!userId) return;
    const now = Date.now();
    // Throttle so multi-user typing stays responsive without flooding Realtime.
    if (now - lastTypingSentRef.current < 900) return;
    lastTypingSentRef.current = now;
    const supabase = createClient();
    const scope =
      pane === "home" && activeConversationId
        ? {
            conversation_id: activeConversationId,
            channel_id: null,
            thread_id: null,
          }
        : activeChannelId
          ? {
              channel_id: activeChannelId,
              conversation_id: null,
              thread_id: activeThreadId,
            }
          : null;
    if (!scope) return;
    const writeGen = typingWriteGenRef.current;
    void (async () => {
      if (
        typingWriteGenRef.current !== writeGen ||
        !typingWantedRef.current
      ) {
        return;
      }
      const stamp = new Date().toISOString();
      let update = supabase
        .from("typing_states")
        .update({ updated_at: stamp })
        .eq("user_id", userId);
      update = scope.channel_id
        ? update.eq("channel_id", scope.channel_id)
        : update.eq("conversation_id", scope.conversation_id!);
      update = scope.thread_id
        ? update.eq("thread_id", scope.thread_id)
        : update.is("thread_id", null);
      const { data: updatedRows } = await update.select("user_id");
      if (
        typingWriteGenRef.current !== writeGen ||
        !typingWantedRef.current
      ) {
        return;
      }
      if (updatedRows?.length) return;
      await supabase.from("typing_states").insert({
        user_id: userId,
        channel_id: scope.channel_id,
        conversation_id: scope.conversation_id,
        thread_id: scope.thread_id,
        updated_at: stamp,
      });
      if (
        typingWriteGenRef.current !== writeGen ||
        !typingWantedRef.current
      ) {
        let clear = supabase.from("typing_states").delete().eq("user_id", userId);
        clear = scope.channel_id
          ? clear.eq("channel_id", scope.channel_id)
          : clear.eq("conversation_id", scope.conversation_id!);
        clear = scope.thread_id
          ? clear.eq("thread_id", scope.thread_id)
          : clear.is("thread_id", null);
        await clear;
      }
    })();
  }, [
    user?.id,
    pane,
    activeConversationId,
    activeChannelId,
    activeThreadId,
    canSendMessages,
    isTimedOut,
    viewAsRoleId,
    previewMode,
  ]);

  const publishTypingStop = useCallback(() => {
    const userId = user?.id;
    typingWantedRef.current = false;
    typingWriteGenRef.current += 1;
    setSelfTyping(false);
    if (!userId) return;
    lastTypingSentRef.current = 0;
    const supabase = createClient();
    let clear = supabase.from("typing_states").delete().eq("user_id", userId);
    if (pane === "home" && activeConversationId) {
      clear = clear.eq("conversation_id", activeConversationId).is("thread_id", null);
    } else if (activeChannelId) {
      clear = clear.eq("channel_id", activeChannelId);
      clear = activeThreadId
        ? clear.eq("thread_id", activeThreadId)
        : clear.is("thread_id", null);
    } else {
      return;
    }
    void clear;
  }, [user?.id, pane, activeConversationId, activeChannelId, activeThreadId]);

  const [unreadDotTick, setUnreadDotTick] = useState(0);
  useEffect(() => {
    if (pane !== "server") return;
    const timer = window.setInterval(() => {
      setUnreadDotTick((tick) => tick + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [pane]);

  const unreadChannelIds = useMemo(() => {
    const unread = new Set<string>();
    void unreadDotTick;
    const historyReady =
      pane !== "server" ||
      previewMode ||
      (!!activeServerId && loadedServerId === activeServerId);
    for (const channel of visibleChannels) {
      if (channel.type !== "text" && channel.type !== "voice") continue;
      if (
        pane === "server" &&
        channel.id === activeChannelId &&
        (channel.type !== "voice" || voiceChatOpen)
      ) {
        continue;
      }
      const last = lastMessageAt[channel.id];
      if (!last) continue;
      // Without READ_MESSAGE_HISTORY, rows older than a minute are not readable
      // and get_unread_summary drops them. The sidebar dot must expire too.
      if (historyReady && pane === "server" && !previewMode) {
        const canHistory = can(viewAsPerms ?? myPerms, PERMISSIONS.READ_MESSAGE_HISTORY, {
          isOwner: viewAsRoleId ? false : isServerOwner,
          overrides: overridesFor(channel),
          roleIds: viewAsRoleIds ?? myRoleIds,
          everyoneRoleId,
          userId: viewAsRoleId ? null : user?.id,
        });
        if (!canHistory && Date.now() - Date.parse(last) > 60_000) continue;
      }
      const read = readAt[channel.id];
      const joinedAt = selfMember?.joined_at ?? null;
      const floor =
        read && joinedAt
          ? Date.parse(read) >= Date.parse(joinedAt)
            ? read
            : joinedAt
          : (read ?? joinedAt);
      if (!floor || Date.parse(last) > Date.parse(floor)) unread.add(channel.id);
    }
    return unread;
  }, [
    visibleChannels,
    pane,
    activeChannelId,
    lastMessageAt,
    readAt,
    unreadDotTick,
    previewMode,
    voiceChatOpen,
    activeServerId,
    loadedServerId,
    viewAsPerms,
    myPerms,
    viewAsRoleId,
    isServerOwner,
    overridesFor,
    viewAsRoleIds,
    myRoleIds,
    user?.id,
    selfMember?.joined_at,
  ]);

  const unreadServerIds = useMemo(() => {
    const unread = new Set<string>();
    // Other servers: only the permission-gated unread summary (VIEW_CHANNEL).
    for (const [serverId, count] of Object.entries(
      unreadFeed?.serverCountById ?? {},
    )) {
      if (count <= 0) continue;
      if (pane === "server" && serverId === activeServerId) continue;
      unread.add(serverId);
    }
    // Active server: local unread from VIEW_CHANNEL-visible channels only.
    if (pane === "server" && activeServerId && unreadChannelIds.size > 0) {
      unread.add(activeServerId);
    }
    return unread;
  }, [
    unreadFeed?.serverCountById,
    pane,
    activeServerId,
    unreadChannelIds,
  ]);

  useEffect(() => {
    unreadFeedRef.current?.setLocalUnreadChannels(
      [...unreadChannelIds].map((channelId) => ({
        channelId,
        serverId:
          channelServerMapRef.current[channelId] ?? activeServerId ?? "",
      })),
    );
  }, [unreadChannelIds, activeServerId, unreadFeed]);

  // Match RLS live window when READ_MESSAGE_HISTORY is denied — realtime
  // would otherwise accumulate a full session of messages past 60s.
  useEffect(() => {
    if (!activeChannelId || !enforceLiveHistoryWindow) {
      return;
    }
    const prune = () => {
      const cutoff = Date.now() - 60_000;
      setHistoryWindowTick((tick) => tick + 1);
      setOpenThreadStarter((prev) =>
        prev && Date.parse(prev.created_at) < cutoff ? null : prev,
      );
      setMessages((prev) => {
        const kept = prev.filter(
          (message) => Date.parse(message.created_at) >= cutoff,
        );
        let changed = kept.length !== prev.length;
        const next = kept.map((message) => {
          if (!message.reply_to) return message;
          const parent =
            prev.find((row) => row.id === message.reply_to?.id) ??
            (openThreadStarterRef.current?.id === message.reply_to.id
              ? openThreadStarterRef.current
              : null) ??
            searchExtraHitsRef.current.find(
              (row) => row.id === message.reply_to?.id,
            ) ??
            null;
          const parentAt = parent ? Date.parse(parent.created_at) : NaN;
          // Off-page parents are still live. Only stub when the parent is
          // actually older than the 60s window.
          if (
            message.reply_to.content !== "Original message was deleted." &&
            parent &&
            (Number.isNaN(parentAt) || parentAt < cutoff)
          ) {
            changed = true;
            return {
              ...message,
              reply_to: {
                ...message.reply_to,
                content: "Original message was deleted.",
              },
            };
          }
          return message;
        });
        return changed ? next : prev;
      });
    };
    prune();
    const timer = window.setInterval(prune, 5_000);
    return () => window.clearInterval(timer);
  }, [activeChannelId, enforceLiveHistoryWindow]);

  const unblockedMessages = useMemo(() => {
    const cutoff = enforceLiveHistoryWindow ? Date.now() - 60_000 : null;
    void historyWindowTick;
    return messages.flatMap((message) => {
      if (isMessageHidden(message.user_id)) return [];
      if (cutoff !== null && Date.parse(message.created_at) < cutoff) {
        return [];
      }
      const parent = message.reply_to
        ? (messages.find((row) => row.id === message.reply_to?.id) ??
          (openThreadStarter?.id === message.reply_to.id
            ? openThreadStarter
            : null) ??
          searchExtraHits.find((row) => row.id === message.reply_to?.id) ??
          pinnedExtra.find((row) => row.id === message.reply_to?.id) ??
          null)
        : null;
      const parentAt = parent ? Date.parse(parent.created_at) : NaN;
      if (
        cutoff !== null &&
        message.reply_to &&
        parent &&
        (Number.isNaN(parentAt) || parentAt < cutoff)
      ) {
        return [
          {
            ...message,
            reply_to: {
              ...message.reply_to,
              content: "Original message was deleted.",
            },
          },
        ];
      }
      return [message];
    });
  }, [
    messages,
    isMessageHidden,
    enforceLiveHistoryWindow,
    historyWindowTick,
    openThreadStarter,
    searchExtraHits,
    pinnedExtra,
  ]);
  const unblockedDmMessages = useMemo(
    () => dmMessages.filter((message) => !isMessageHidden(message.user_id)),
    [dmMessages, isMessageHidden],
  );

  // Auto-mark DM as read after a short delay (after messages are loaded).
  // Depend on the latest timestamp only — a new message resets the timer,
  // but re-renders that keep the same latest message do not.
  // Use the raw timeline so a blocked/ignored author's newest row still
  // advances the read cursor (visible tail can otherwise stall forever).
  const activeDmLatestAt =
    pane === "home" && dmMessages.length > 0
      ? dmMessages[dmMessages.length - 1]?.created_at ?? null
      : null;
  useEffect(() => {
    if (!user || pane !== "home" || !activeConversationId || !activeDmLatestAt) {
      return;
    }
    if (dmConversationUnavailable || dmRelationPending || miniMinimized) return;
    if (loadingDmMessages || dmMessagesLoadedFor !== activeConversationId) {
      return;
    }
    const conversationId = activeConversationId;
    const at = activeDmLatestAt;
    const timer = window.setTimeout(() => {
      if (miniMinimizedRef.current) return;
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      setDmReadAt((prev) => {
        const current = prev[conversationId];
        if (current && Date.parse(current) >= Date.parse(at)) return prev;
        dmReadWriteAtRef.current[conversationId] = Date.now();
        return { ...prev, [conversationId]: at };
      });
      void unreadFeedRef.current?.markDmRead(conversationId, at);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [
    user,
    pane,
    activeConversationId,
    activeDmLatestAt,
    attentionTick,
    dmConversationUnavailable,
    dmRelationPending,
    miniMinimized,
    loadingDmMessages,
    dmMessagesLoadedFor,
    unreadFeed?.notifications,
    unreadFeed?.dms,
  ]);

  // Keep suppressAutoMark across leave/re-enter until the unread divider is
  // dismissed (user scrolled) or the channel is explicitly marked read.
  function dismissUnreadDivider() {
    setShowUnreadDivider(false);
    if (activeChannelId) {
      delete suppressAutoMarkRef.current[activeChannelId];
    }
  }

  const firstUnreadMessageId = useMemo(() => {
    if (!user || !dividerFloor || !showUnreadDivider) return null;
    // Match the visible timeline (main channel vs active thread) so a
    // thread-only unread never disables stick-to-bottom without a divider.
    const list = dividerFloor.key.startsWith("dm:")
      ? unblockedDmMessages
      : activeThreadId
        ? unblockedMessages.filter(
            (message) => message.thread_id === activeThreadId,
          )
        : unblockedMessages.filter((message) => !message.thread_id);
    const floorAt = dividerFloor.at;
    for (const message of list) {
      if (message.user_id === user.id) continue;
      if (message.is_system) continue;
      if (!floorAt || Date.parse(message.created_at) > Date.parse(floorAt)) {
        return message.id;
      }
    }
    return null;
  }, [
    user,
    dividerFloor,
    showUnreadDivider,
    unblockedMessages,
    unblockedDmMessages,
    activeThreadId,
  ]);

  // Drop a stuck "new messages" flag once the visible list is loaded and
  // nothing past the floor remains (avoids divider state with no anchor).
  useEffect(() => {
    if (!showUnreadDivider || !dividerFloor) return;
    const list = dividerFloor.key.startsWith("dm:")
      ? unblockedDmMessages
      : activeThreadId
        ? unblockedMessages.filter(
            (message) => message.thread_id === activeThreadId,
          )
        : unblockedMessages.filter((message) => !message.thread_id);
    if (list.length === 0) return;
    if (!firstUnreadMessageId) setShowUnreadDivider(false);
  }, [
    showUnreadDivider,
    dividerFloor,
    firstUnreadMessageId,
    unblockedMessages,
    unblockedDmMessages,
    activeThreadId,
  ]);

  const pinList = useMemo(() => {
    if (dmMode && (dmConversationUnavailable || dmRelationPending)) return [];
    const map = new Map<string, ChatMessage>();
    const source = dmMode ? unblockedDmMessages : unblockedMessages;
    for (const message of pinnedExtra) {
      if (!message.pinned || isMessageHidden(message.user_id)) continue;
      if (dmMode) {
        if (activeConversationId && message.channel_id !== activeConversationId) {
          continue;
        }
      } else if (activeChannelId && message.channel_id !== activeChannelId) {
        continue;
      }
      map.set(message.id, message);
    }
    for (const message of source) {
      // A loaded unpin must win over a stale pinnedExtra row after reconnect.
      if (message.pinned) map.set(message.id, message);
      else map.delete(message.id);
    }
    const cutoff = enforceLiveHistoryWindow ? Date.now() - 60_000 : null;
    void historyWindowTick;
    return [...map.values()]
      .filter(
        (message) =>
          cutoff === null || Date.parse(message.created_at) >= cutoff,
      )
      .map((message) => {
        if (cutoff === null || !message.reply_to) return message;
        const parent =
          messages.find((row) => row.id === message.reply_to?.id) ??
          pinnedExtra.find((row) => row.id === message.reply_to?.id) ??
          (openThreadStarter?.id === message.reply_to.id
            ? openThreadStarter
            : null);
        const parentAt = parent ? Date.parse(parent.created_at) : NaN;
        if (parent && (Number.isNaN(parentAt) || parentAt < cutoff)) {
          return {
            ...message,
            reply_to: {
              ...message.reply_to,
              content: "Original message was deleted.",
            },
          };
        }
        return message;
      })
      .sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      );
  }, [
    dmMode,
    unblockedDmMessages,
    unblockedMessages,
    pinnedExtra,
    isMessageHidden,
    enforceLiveHistoryWindow,
    historyWindowTick,
    messages,
    activeChannelId,
    activeConversationId,
    dmConversationUnavailable,
    dmRelationPending,
    openThreadStarter,
  ]);

  const searchNeedle =
    searchOpen ? searchQuery.trim().toLowerCase() : "";
  useEffect(() => {
    if (!searchNeedle || dmMode || activeThreadId || !activeChannelId || previewMode) {
      setSearchExtraHits([]);
      return;
    }
    let cancelled = false;
    const channelId = activeChannelId;
    const fetchStartedAt = Date.now();
    void (async () => {
      const supabase = createClient();
      const safeNeedle = searchNeedle.replace(/[%_]/g, "");
      const cutoff = enforceLiveHistoryWindow ? Date.now() - 60_000 : null;
      const [{ data: contentHits, error: contentError }, { data: pollHits, error: pollError }] =
        await Promise.all([
          supabase
            .from("messages")
            .select("*")
            .eq("channel_id", channelId)
            .not("thread_id", "is", null)
            .ilike("content", `%${safeNeedle}%`)
            .order("created_at", { ascending: false })
            .limit(80),
          supabase
            .from("messages")
            .select("*")
            .eq("channel_id", channelId)
            .eq("message_kind", "poll")
            .not("thread_id", "is", null)
            .filter("poll::text", "ilike", `%${safeNeedle}%`)
            .order("created_at", { ascending: false })
            .limit(40),
        ]);
      if (cancelled) return;
      void contentError;
      void pollError;
      const merged = new Map<string, NonNullable<typeof contentHits>[number]>();
      for (const row of [...(contentHits ?? []), ...(pollHits ?? [])]) {
        merged.set(row.id, row);
      }
      const pageSize = 80;
      for (let page = 0; page < 20; page += 1) {
        const from = page * pageSize;
        const { data: pageRows, error: pageError } = await supabase
          .from("messages")
          .select("*")
          .eq("channel_id", channelId)
          .not("thread_id", "is", null)
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1);
        if (cancelled) return;
        if (pageError) break;
        for (const row of pageRows ?? []) merged.set(row.id, row);
        if (!pageRows || pageRows.length < pageSize) break;
        const oldest = pageRows[pageRows.length - 1];
        if (
          cutoff != null &&
          oldest &&
          Date.parse(oldest.created_at) < cutoff
        ) {
          break;
        }
      }
      const rows = [...merged.values()].filter(
        (row) =>
          cutoff == null || Date.parse(row.created_at) >= cutoff,
      );
      const extrasHydrated = await hydrateMessageRows(rows);
      if (cancelled) return;
      const extras = extrasHydrated.map((message) => {
        if (!cutoff || !message.reply_to) return message;
        const parent =
          extrasHydrated.find((row) => row.id === message.reply_to?.id) ??
          messagesRef.current.find((row) => row.id === message.reply_to?.id) ??
          rows.find((row) => row.id === message.reply_to?.id) ??
          (openThreadStarterRef.current?.id === message.reply_to.id
            ? openThreadStarterRef.current
            : null);
        const parentAt = parent ? Date.parse(parent.created_at) : NaN;
        if (
          message.reply_to.content !== "Original message was deleted." &&
          parent &&
          (Number.isNaN(parentAt) || parentAt < cutoff)
        ) {
          return {
            ...message,
            reply_to: {
              ...message.reply_to,
              content: "Original message was deleted.",
            },
          };
        }
        return message;
      }).filter(
        (message) =>
          (messageDeletedAtRef.current.get(message.id) ?? 0) < fetchStartedAt,
      );
      setSearchExtraHits((prev) => {
        const extraIds = new Set(extras.map((row) => row.id));
        const live = prev.filter((row) => {
          if (extraIds.has(row.id)) return false;
          if ((messageDeletedAtRef.current.get(row.id) ?? 0) >= fetchStartedAt) {
            return false;
          }
          const rowTs = Date.parse(row.created_at);
          return !Number.isNaN(rowTs) && rowTs >= fetchStartedAt - 1000;
        });
        return [...live, ...extras].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
      });
      const extraIds = extras.map((row) => row.id);
      if (extraIds.length === 0) return;
      const pollIds = extras
        .filter((row) => row.message_kind === "poll")
        .map((row) => row.id);
      const [extraReactionsFirst, extraVotes] = await Promise.all([
        loadReactionsByMessageIds("message_reactions", extraIds),
        pollIds.length > 0
          ? loadPollVotesByMessageIds(pollIds).then(async (votes) =>
              votes ?? (await loadPollVotesByMessageIds(pollIds)),
            )
          : Promise.resolve(
              [] as {
                message_id: string;
                user_id: string;
                option_index: number;
              }[],
            ),
      ]);
      let extraReactions = extraReactionsFirst;
      if (!extraReactions) {
        extraReactions = await loadReactionsByMessageIds(
          "message_reactions",
          extraIds,
        );
      }
      if (cancelled) return;
      if (extraReactions) {
        setReactions((prev) =>
          mergeReactionSnapshot(
            prev,
            new Set(extraIds),
            extraReactions,
            fetchStartedAt,
            reactionMutatedAtRef.current,
            reactionDeletedAtRef.current,
          ),
        );
      }
      if (extraVotes) {
        setPollVotesByMessage((prev) =>
          mergePollVoteSnapshot(
            prev,
            pollIds,
            extraVotes,
            fetchStartedAt,
            voteMutatedAtRef.current,
          ),
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchNeedle, dmMode, activeThreadId, activeChannelId, previewMode, enforceLiveHistoryWindow, reconnectTick]);
  const activeThreadMeta = activeThreadId
    ? channelThreads.find((thread) => thread.id === activeThreadId) ?? null
    : null;
  const canPostInActiveThread =
    !activeThreadMeta?.archived ||
    isServerOwner ||
    !!myPerms.ADMINISTRATOR ||
    canManageMessages;
  const threadIdByStarterMessageId = useMemo(() => {
    const map: Record<string, string> = {};
    for (const thread of channelThreads) {
      if (thread.starter_message_id) map[thread.starter_message_id] = thread.id;
    }
    return map;
  }, [channelThreads]);
  const threadScopedMessages = useMemo(
    () =>
      activeThreadId
        ? (() => {
            const rows = unblockedMessages.filter(
              (message) =>
                (!activeChannelId || message.channel_id === activeChannelId) &&
                (message.thread_id === activeThreadId ||
                  (!!activeThreadMeta?.starter_message_id &&
                    message.id === activeThreadMeta.starter_message_id)),
            );
            if (
              openThreadStarter &&
              openThreadStarter.id === activeThreadMeta?.starter_message_id &&
              !rows.some((row) => row.id === openThreadStarter.id) &&
              !isMessageHidden(openThreadStarter.user_id) &&
              (!enforceLiveHistoryWindow ||
                Date.parse(openThreadStarter.created_at) >= Date.now() - 60_000)
            ) {
              return [openThreadStarter, ...rows];
            }
            return rows;
          })()
        : unblockedMessages.filter(
            (message) =>
              !message.thread_id &&
              (!activeChannelId || message.channel_id === activeChannelId),
          ),
    [
      unblockedMessages,
      activeThreadId,
      activeThreadMeta?.starter_message_id,
      activeChannelId,
      openThreadStarter,
      isMessageHidden,
      enforceLiveHistoryWindow,
      historyWindowTick,
    ],
  );

  const archivedStarterIds = useMemo(() => {
    const ids = new Set<string>();
    if (isServerOwner || !!myPerms.ADMINISTRATOR || canManageMessages) {
      return ids;
    }
    const archivedThreadIds = new Set(
      channelThreads
        .filter((thread) => thread.archived)
        .map((thread) => thread.id),
    );
    for (const thread of channelThreads) {
      if (thread.archived && thread.starter_message_id) {
        ids.add(thread.starter_message_id);
      }
    }
    for (const message of [
      ...messages,
      ...searchExtraHits,
      ...(openThreadStarter ? [openThreadStarter] : []),
    ]) {
      if (message.thread_id && archivedThreadIds.has(message.thread_id)) {
        ids.add(message.id);
      }
    }
    return ids;
  }, [
    channelThreads,
    isServerOwner,
    myPerms.ADMINISTRATOR,
    canManageMessages,
    messages,
    searchExtraHits,
    openThreadStarter,
  ]);
  function findDisplayedChannelMessage(messageId: string) {
    return (
      messages.find((message) => message.id === messageId) ??
      (openThreadStarter?.id === messageId ? openThreadStarter : undefined) ??
      searchExtraHits.find((message) => message.id === messageId)
    );
  }
  function messageMatchesSearch(message: ChatMessage, needle: string) {
    const nick = dmMode
      ? profileUi?.nicknameFor(message.user_id)
      : serverNickByUserId[message.user_id];
    const name = nick || message.profiles?.username || "";
    const shown = redactSpoilers(
      displayUserFacingText(message.content, mentionMaps),
    );
    const poll =
      message.message_kind === "poll" &&
      message.poll &&
      typeof message.poll === "object" &&
      !Array.isArray(message.poll)
        ? (message.poll as { question?: unknown; options?: unknown })
        : null;
    const pollText = poll
      ? redactSpoilers(
          displayUserFacingText(
            `${typeof poll.question === "string" ? poll.question : ""} ${
              Array.isArray(poll.options)
                ? poll.options
                    .filter((option) => typeof option === "string")
                    .join(" ")
                : ""
            }`,
            mentionMaps,
          ),
        )
      : "";
    return `${shown} ${name} ${pollText}`.toLowerCase().includes(needle);
  }
  const visibleMessages = useMemo(
    () =>
      searchNeedle
        ? (() => {
            const extras = !activeThreadId
              ? searchExtraHits.filter((message) => {
                  if (threadScopedMessages.some((row) => row.id === message.id)) {
                    return false;
                  }
                  if (isMessageHidden(message.user_id)) return false;
                  if (activeChannelId && message.channel_id !== activeChannelId) {
                    return false;
                  }
                  if (
                    enforceLiveHistoryWindow &&
                    Date.parse(message.created_at) < Date.now() - 60_000
                  ) {
                    return false;
                  }
                  return true;
                })
              : [];
            return [...threadScopedMessages, ...extras]
              .sort(
                (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
              )
              .filter((message) => messageMatchesSearch(message, searchNeedle));
          })()
        : threadScopedMessages,
    // messageMatchesSearch closes over display names and mention maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      threadScopedMessages,
      searchExtraHits,
      activeThreadId,
      searchNeedle,
      dmMode,
      profileUi,
      serverNickByUserId,
      mentionMaps,
      isMessageHidden,
      activeChannelId,
      enforceLiveHistoryWindow,
      historyWindowTick,
    ],
  );
  const visibleDmMessages = useMemo(() => {
    if (dmRelationPending || dmConversationUnavailable) return [];
    const scoped = activeConversationId
      ? unblockedDmMessages.filter(
          (message) =>
            message.channel_id === activeConversationId,
        )
      : unblockedDmMessages;
    return searchNeedle
      ? scoped.filter((message) => messageMatchesSearch(message, searchNeedle))
      : scoped;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    unblockedDmMessages,
    searchNeedle,
    activeConversationId,
    dmMode,
    dmRelationPending,
    dmConversationUnavailable,
    profileUi,
    serverNickByUserId,
    mentionMaps,
  ]);

  // Search only sees loaded rows. Page older history while the query has no
  // match yet, so an older hit is not reported as missing.
  const searchPageRef = useRef({ key: "", count: 0 });
  useEffect(() => {
    if (!searchNeedle) {
      searchPageRef.current = { key: "", count: 0 };
      return;
    }
    if (loadingOlderMessages) return;
    const canPage = dmMode
      ? dmHasMore
      : activeThreadId
        ? threadHasMore
        : channelHasMore;
    if (!canPage) return;
    const key = `${activeChannelId ?? activeConversationId ?? ""}:${activeThreadId ?? ""}:${searchNeedle}`;
    if (searchPageRef.current.key !== key) {
      searchPageRef.current = { key, count: 0 };
    }
    if (searchPageRef.current.count >= 20) return;
    searchPageRef.current.count += 1;
    if (dmMode) void loadOlderDm();
    else void loadOlderChannel();
  }, [
    searchNeedle,
    dmMode,
    visibleDmMessages.length,
    visibleMessages.length,
    threadScopedMessages,
    loadingOlderMessages,
    dmHasMore,
    activeThreadId,
    threadHasMore,
    channelHasMore,
    activeChannelId,
    activeConversationId,
    loadOlderDm,
    loadOlderChannel,
  ]);

  function selectHome() {
    setLeaveOpen(false);
    navigate(messengerHomePath());
  }

  function selectDiscover() {
    setLeaveOpen(false);
    navigate(messengerDiscoverPath());
  }

  function selectServer(serverId: string) {
    setLeaveOpen(false);
    if (serverId === activeServerId && !previewMode) return;
    const recalled = recallServerChannel(serverId);
    if (recalled) {
      navigate(messengerChannelPath(serverId, recalled));
      return;
    }
    navigate(messengerServerPath(serverId));
  }

  function selectPreviewServer(serverId: string) {
    setLeaveOpen(false);
    navigate(messengerServerPreviewPath(serverId));
  }

  async function joinPreviewServer() {
    if (!user || !activeServerId || joiningPreview) return;
    const targetServer =
      previewServer?.id === activeServerId
        ? previewServer
        : servers.find((s) => s.id === activeServerId) ?? null;
    if (targetServer && !targetServer.is_public) {
      setError("This server requires an invite to join.");
      return;
    }
    setJoiningPreview(true);
    setError(null);
    const supabase = createClient();
    const { joinServerWithDefaultRole } = await import(
      "@/lib/server-membership"
    );
    const { error: joinError } = await joinServerWithDefaultRole(
      supabase,
      activeServerId,
      user.id,
    );
    if (joinError) {
      setJoiningPreview(false);
      setError(joinError);
      return;
    }
    leftServerIdsRef.current.delete(activeServerId);
    membershipEpochRef.current += 1;
    const channelId = activeChannelId;
    const serverId = activeServerId;
    await loadServers();
    setPreviewServer(null);
    setJoiningPreview(false);
    setToast("Joined server");
    const path = channelId
      ? messengerChannelPath(serverId, channelId)
      : messengerServerPath(serverId);
    // Keep the preview deep link after join, same as the member preview upgrade.
    const keep = new URLSearchParams();
    const msg = searchParams.get("msg");
    const thread = searchParams.get("thread");
    if (msg) keep.set("msg", msg);
    if (thread) keep.set("thread", thread);
    if (searchParams.get("chat") === "1") keep.set("chat", "1");
    const qs = keep.toString();
    navigate(qs ? `${path}?${qs}` : path, "replace");
  }

  function selectChannel(channelId: string) {
    if (!activeServerId) return;
    setMobileListOpen(false);
    if (previewMode) {
      if (channelId === activeChannelId) return;
      navigate(messengerServerPreviewPath(activeServerId, channelId));
      return;
    }
    const target = channels.find((channel) => channel.id === channelId);
    if (target?.type === "voice" && activeServer) {
      if (viewAsRoleId) {
        navigate(messengerChannelPath(activeServerId, channelId));
        return;
      }
      const allowed = can(myPerms, PERMISSIONS.CONNECT, {
        isOwner: isServerOwner,
        overrides: overridesFor(target),
        roleIds: myRoleIds,
      everyoneRoleId,
        userId: user?.id,
      });
      if (!allowed) {
        setError("You don't have permission to connect to voice.");
        navigate(messengerChannelPath(activeServerId, channelId));
        return;
      }
      if (isTimedOut) {
        setError("You are timed out in this server.");
        navigate(messengerChannelPath(activeServerId, channelId));
        return;
      }
      // Explicit click joins / switches voice; clear any prior leave skip.
      voice.clearSkipAutoJoin(channelId);
      void voice.joinVoice({
        channelId: target.id,
        serverId: activeServer.id,
        channelName: target.name,
        serverName: activeServer.name,
      });
    }
    if (channelId === activeChannelId) return;
    navigate(messengerChannelPath(activeServerId, channelId));
  }

  function openCreateChannel(options?: {
    type?: "text" | "voice";
    categoryId?: string | null;
  }) {
    if (channelPending) return;
    if (isTimedOut) {
      setError("You are timed out.");
      return;
    }
    if (viewAsRoleId || previewMode) {
      setError("Channel management is off while previewing as a role.");
      return;
    }
    if (!canManageChannels && !isServerOwner) {
      setError("You don't have permission to manage channels.");
      return;
    }
    setCreateChannelType(options?.type ?? "text");
    setCreateChannelCategoryId(
      options && "categoryId" in options ? (options.categoryId ?? null) : undefined,
    );
    setCreateChannelOpen(true);
  }

  function openCreateCategory() {
    if (channelPending) return;
    if (isTimedOut) {
      setError("You are timed out.");
      return;
    }
    if (viewAsRoleId || previewMode) {
      setError("Channel management is off while previewing as a role.");
      return;
    }
    if (!canManageChannels && !isServerOwner) {
      setError("You don't have permission to manage channels.");
      return;
    }
    setCreateCategoryOpen(true);
  }

  async function renameCategory(categoryId: string, name: string) {
    if (viewAsRoleId || previewMode) {
      setError("Channel management is off while previewing as a role.");
      return false;
    }
    if (!canManageChannels && !isServerOwner) {
      setError("You don't have permission to manage channels.");
      return false;
    }
    if (isTimedOut) {
      setError("You are timed out in this server.");
      return false;
    }
    if (!isServerOwner && !myPerms.ADMINISTRATOR && !manageableCategoryIds.has(categoryId)) {
      setError("You cannot manage a category that has a channel you cannot view.");
      return false;
    }
    const trimmed = name.trim();
    if (trimmed.length < CATEGORY_NAME_MIN) {
      setError(
        `Category name must be at least ${CATEGORY_NAME_MIN} characters.`,
      );
      return false;
    }
    if (trimmed.length > CATEGORY_NAME_MAX) {
      setError(
        `Category name must be ${CATEGORY_NAME_MAX} characters or fewer.`,
      );
      return false;
    }
    const supabase = createClient();
    const { data, error: updateError } = await supabase
      .from("channel_categories")
      .update({ name: trimmed })
      .eq("id", categoryId)
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .single();
    if (updateError || !data) {
      setError(updateError?.message ?? "Could not rename category.");
      return false;
    }
    channelApplySeqRef.current += 1;
    catalogApplySeqRef.current += 1;
    const nextCategories = categoriesCatalogRef.current.map((category) =>
      category.id === categoryId
        ? {
            ...category,
            ...data,
            permission_overrides: category.permission_overrides,
          }
        : category,
    );
    categoriesCatalogRef.current = nextCategories;
    setCategories(nextCategories);
    if (activeServerId) {
      chromeSnapshotRef.current = {
        serverId: activeServerId,
        channels: channelsCatalogRef.current,
        categories: nextCategories,
      };
    }
    return true;
  }

  function startDm(otherUserId: string) {
    if (isBlocked(otherUserId)) {
      setError("You blocked this user. Unblock them to send messages.");
      return;
    }
    if (isIgnored(otherUserId)) {
      setError("Unignore them to message them.");
      return;
    }
    void (async () => {
      const { blockedByThem, error: blockedByError } =
        await readBlockedBy(otherUserId);
      if (blockedByError) {
        setError("Could not check this conversation.");
        return;
      }
      if (blockedByThem) {
        setError("This user has blocked you.");
        return;
      }
      if (!user) {
        setError("This conversation isn't accepting messages.");
        return;
      }
      const { ignored: ignoredEither, error: ignoreError } =
        await readIgnoredEither(user.id, otherUserId);
      if (ignoreError) {
        setError(ignoreError);
        return;
      }
      if (ignoredEither) {
        setError("This conversation isn't accepting messages.");
        return;
      }
      const id = await openDm(otherUserId);
      if (id) {
        navigate(messengerDmPath(id));
        return;
      }
      // openDm already set a friendly error when blocked; don't fall through.
    })();
  }

  function selectThread(threadId: string) {
    setMobileListOpen(false);
    if (threadId === activeConversationId) return;
    navigate(messengerDmPath(threadId));
  }

  async function closeThread(threadId: string) {
    if (!user) return;
    // Closing the DM must drop LiveKit / ring — token mint already refuses hidden.
    if (call.incoming?.conversationId === threadId) {
      call.declineCall();
    }
    if (
      call.connection?.conversationId === threadId ||
      call.outgoing?.conversationId === threadId
    ) {
      await call.leaveCall();
    }
    const supabase = createClient();
    const { data: hiddenRows, error: hideError } = await supabase
      .from("dm_participants")
      .update({ hidden: true })
      .eq("conversation_id", threadId)
      .eq("user_id", user.id)
      .select("conversation_id");
    if (hideError || !hiddenRows?.length) {
      setError(hideError?.message ?? "Could not close that conversation.");
      return;
    }
    setThreads((prev) => prev.filter((thread) => thread.id !== threadId));
    if (activeConversationId === threadId) {
      navigate(messengerHomePath());
    }
  }

  function highlightMessageNode(messageId: string) {
    const nodes = document.querySelectorAll<HTMLElement>(
      `[data-message-id="${CSS.escape(messageId)}"]`,
    );
    const element =
      [...nodes].find((node) => node.getClientRects().length > 0) ?? null;
    if (!element) return false;
    element.scrollIntoView({ behavior: "auto", block: "center" });
    element.classList.add("bg-accent/15");
    window.setTimeout(() => element.classList.remove("bg-accent/15"), 1200);
    setPinsOpen(false);
    return true;
  }

  const deepLinkThreadHandledRef = useRef<string | null>(null);
  const deepLinkHandledRef = useRef<string | null>(null);
  const deepLinkHrefRef = useRef<string | null>(null);
  const deepLinkPagesRef = useRef<{ key: string; count: number }>({ key: "", count: 0 });

  function beginChannelReply(message: ChatMessage) {
    const threadId = message.thread_id ?? null;
    if (threadId && threadId !== activeThreadId) {
      const destScope = `${pane}:${activeChannelId ?? ""}:${activeConversationId ?? ""}:${threadId}`;
      repliesByScopeRef.current.set(destScope, {
        replyTo: message,
        replyPing: true,
      });
      setSearchOpen(false);
      setSearchQuery("");
      setActiveThreadId(threadId);
      persistMiniThreadParam(threadId);
      // Apply the reply after the thread composer is active so the main
      // scope does not keep this thread target.
      return;
    }
    setReplyTo(message);
    setReplyPing(true);
  }

  function jumpToMessage(messageId: string) {
    void jumpToMessageAsync(messageId);
  }

  async function jumpToMessageAsync(messageId: string) {
    setShowUnreadDivider(false);
    const jumpChannelId = activeChannelId;
    const jumpConversationId = activeConversationId;
    const jumpDmMode = dmMode;
    const stillHere = () =>
      jumpDmMode
        ? conversationRef.current === jumpConversationId
        : activeChannelRef.current === jumpChannelId;
    if ((messageDeletedAtRef.current.get(messageId) ?? 0) > 0) return;
    const pinned =
      pinnedExtra.find((message) => message.id === messageId) ??
      searchExtraHits.find((message) => message.id === messageId);
    const loaded =
      messages.find((message) => message.id === messageId) ??
      dmMessages.find((message) => message.id === messageId) ??
      (openThreadStarter?.id === messageId ? openThreadStarter : undefined);
    let resolved = pinned ?? loaded ?? null;
    if (!resolved) {
      // Fetch only to learn existence / thread_id. Inserting a lone row
      // would become the paging cursor and skip the history gap.
      resolved = jumpDmMode
        ? await loadSingleDmMessage(messageId)
        : await loadSingleMessage(messageId);
      if (!stillHere()) return;
      if (
        resolved &&
        ((jumpDmMode && resolved.channel_id !== jumpConversationId) ||
          (!jumpDmMode && resolved.channel_id !== jumpChannelId))
      ) {
        resolved = null;
      }
    }
    if (!stillHere()) return;
    const threadId = resolved?.thread_id ?? null;
    if (searchOpen) {
      setSearchOpen(false);
      setSearchQuery("");
      setPinsOpen(false);
      if (threadId && threadId !== activeThreadId) {
        setJumpTarget({ id: messageId, pages: 0 });
        setActiveThreadId(threadId);
        persistMiniThreadParam(threadId);
        return;
      }
      setJumpTarget({ id: messageId, pages: 0 });
      return;
    }
    if (voiceMode && !voiceChatOpen) {
      setVoiceChatOpen(true);
      setJumpTarget({ id: messageId, pages: 0 });
      setPinsOpen(false);
      if (threadId && threadId !== activeThreadId) {
        setActiveThreadId(threadId);
        persistMiniThreadParam(threadId);
      }
      return;
    }
    if (threadId && threadId !== activeThreadId) {
      setJumpTarget({ id: messageId, pages: 0 });
      setActiveThreadId(threadId);
      persistMiniThreadParam(threadId);
      setPinsOpen(false);
      return;
    }
    // Stay in the open thread when the parent reply is not loaded yet.
    if (activeThreadId) {
      const openStarterId =
        channelThreads.find((thread) => thread.id === activeThreadId)
          ?.starter_message_id ?? openThreadStarter?.id;
      const inThread =
        threadScopedMessages.some((message) => message.id === messageId) ||
        resolved?.thread_id === activeThreadId ||
        messageId === openStarterId;
      if (!inThread && threadId !== activeThreadId) {
        setJumpTarget({ id: messageId, pages: 0 });
        setActiveThreadId(threadId);
        persistMiniThreadParam(threadId);
        return;
      }
    }
    if (highlightMessageNode(messageId)) {
      setJumpTarget(null);
      return;
    }
    setJumpTarget({ id: messageId, pages: 0 });
  }

  // State-driven paging for jumpToMessage so every page sees fresh hasMore/cursor state.
  useEffect(() => {
    if (!jumpTarget) return;
    if (miniMinimized) return;
    if (searchOpen) return;
    if (voiceMode && !voiceChatOpen) {
      setVoiceChatOpen(true);
      return;
    }
    if (
      !dmMode &&
      activeThreadId &&
      threadLoadFailedFor === activeThreadId
    ) {
      setJumpTarget(null);
      setDeepLinkJumpPending(false);
      setToast("Could not load that thread.");
      return;
    }
    if (loadingChannelMessages || loadingDmMessages) return;
    if (!relationListsReady || !inboundReady) return;
    if (dmMode && (dmRelationPending || dmConversationUnavailable)) return;
    if (highlightMessageNode(jumpTarget.id)) {
      setJumpTarget(null);
      setDeepLinkJumpPending(false);
      return;
    }
    // Opening a thread pin sets jumpTarget before that thread's page arrives.
    // threadHasMore is still the main-channel value until the thread load finishes.
    if (
      !dmMode &&
      activeThreadId &&
      threadMessagesLoadedFor !== activeThreadId
    ) {
      return;
    }
    if (loadingOlderMessages) return;
    const openStarterId =
      channelThreads.find((thread) => thread.id === activeThreadId)
        ?.starter_message_id ?? openThreadStarter?.id;
    if (activeThreadId && jumpTarget.id === openStarterId) {
      setJumpTarget(null);
      setToast("That message isn't in the loaded history.");
      return;
    }
    const canPage = dmMode
      ? dmHasMore
      : activeThreadId
        ? threadHasMore
        : channelHasMore;
    if (!canPage || jumpTarget.pages >= 20) {
      setJumpTarget(null);
      setToast("That message isn't in the loaded history.");
      return;
    }
    setJumpTarget((prev) => (prev ? { ...prev, pages: prev.pages + 1 } : null));
    if (dmMode) void loadOlderDm();
    else void loadOlderChannel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally drives one page per fresh render
  }, [jumpTarget, loadingOlderMessages, loadingChannelMessages, loadingDmMessages, dmMode, dmHasMore, activeThreadId, threadHasMore, channelHasMore, messages.length, dmMessages.length, threadMessagesLoadedFor, threadLoadFailedFor, searchOpen, voiceMode, voiceChatOpen, relationListsReady, inboundReady, dmRelationPending, dmConversationUnavailable, unblockedDmMessages, unblockedMessages, miniMinimized, openThreadStarter, channelThreads]);

  // Deep-link ?msg= / ?thread= from copied message links.
  // Thread-only (?thread= without ?msg=) must still open the thread pane —
  // channel/server loads clear activeThreadId, so re-apply after chrome is ready.
  // Do not gate thread open on threadMessagesLoadedFor — that flag is only set
  // after activeThreadId is set (otherwise ?thread= deadlocks).
  useEffect(() => {
    const hrefKey = `${pathname}?${searchParams.toString()}`;
    // Back/Forward restores the same ?msg= / ?thread= URL on a still-mounted shell.
    // Clear the handled keys when the href changes, but keep them when the user
    // closes a thread without changing the URL. Dropping only ?chat=1 is the
    // one-shot consume, not a new jump.
    if (deepLinkHrefRef.current !== hrefKey) {
      const previousHref = deepLinkHrefRef.current;
      deepLinkHrefRef.current = hrefKey;
      const hrefWithoutChat = (href: string | null) => {
        if (!href) return href;
        const qIndex = href.indexOf("?");
        if (qIndex < 0) return href;
        const params = new URLSearchParams(href.slice(qIndex + 1));
        params.delete("chat");
        const qs = params.toString();
        return qs ? `${href.slice(0, qIndex)}?${qs}` : href.slice(0, qIndex);
      };
      if (hrefWithoutChat(previousHref) !== hrefWithoutChat(hrefKey)) {
        deepLinkHandledRef.current = null;
        deepLinkThreadHandledRef.current = null;
      }
    }
    const msgId = searchParams.get("msg");
    const threadId = searchParams.get("thread");
    const wantsVoiceChat = searchParams.get("chat") === "1";
    if (!threadId && !msgId && !wantsVoiceChat) return;
    if (miniMinimized) return;
    // Search filters the timeline, so a same-channel ?msg= cannot highlight
    // until the unfiltered list is back on screen.
    if (msgId && searchOpen) {
      setSearchOpen(false);
      setSearchQuery("");
      setShowUnreadDivider(false);
      return;
    }
    if (msgId) setShowUnreadDivider(false);
    // Drop the one-shot ?chat=1 after chat opened, or after Close handled that visit.
    if (wantsVoiceChat && voiceMode) {
      const channelKey = activeChannelId ?? activeConversationId ?? "";
      const chatHandledKey = `${channelKey}:${msgId ?? ""}:${threadId ?? ""}:chat`;
      const jumpHandledKey = `${channelKey}:${msgId ?? ""}:${threadId ?? ""}`;
      if (
        voiceChatOpen ||
        deepLinkHandledRef.current === chatHandledKey ||
        deepLinkHandledRef.current === jumpHandledKey
      ) {
        stripVoiceChatQuery();
      }
    }
    // Voice chat starts closed, so a copied ?msg= link has no timeline to highlight.
    // After that jump is handled, leave chat under the user's control even if ?msg= stays.
    if (
      (msgId || threadId || searchParams.get("chat") === "1") &&
      voiceMode &&
      !voiceChatOpen
    ) {
      const channelKey = activeChannelId ?? activeConversationId ?? "";
      const pendingKey = `${channelKey}:${msgId ?? ""}:${threadId ?? ""}:${wantsVoiceChat ? "chat" : ""}`;
      const threadOnlyKey = `${channelKey}::${threadId ?? ""}`;
      const handleKey = `${channelKey}:${msgId ?? ""}:${threadId ?? ""}`;
      const handled = deepLinkHandledRef.current;
      // Close leaves ?thread= / ?msg= on the URL. Those links store a
      // different handled key than this reopen guard.
      if (
        handled === pendingKey ||
        handled === handleKey ||
        (!!threadId && !msgId && handled === threadOnlyKey)
      ) {
        return;
      }
      if (!msgId && !threadId) {
        deepLinkHandledRef.current = pendingKey;
        setVoiceChatOpen(true);
        return;
      }
      setDeepLinkJumpPending(true);
      setVoiceChatOpen(true);
      return;
    }
    if (!msgId) setDeepLinkJumpPending(false);
    if (loadingChannels || loadingChannelMessages) return;
    // DM ?msg= must wait for the first page — otherwise the link burns empty.
    if (dmMode && loadingDmMessages) return;
    if (!relationListsReady || !inboundReady) return;
    if (dmMode && (dmRelationPending || dmConversationUnavailable)) return;
    // Bare /messenger/channels/:serverId?msg= has no timeline yet. Wait for the
    // channel redirect instead of burning the jump on an empty pane.
    if (pane === "server" && !activeChannelId) return;
    // Channel threads only apply on server panes — ignore on home/DM routes.
    if (threadId && pane !== "server") return;

    if (threadId && previewMode) {
      // Preview does not load threads. Fall through to the main-channel message.
    } else if (threadId) {
      // Wait until this server's thread list has loaded — otherwise ?thread=&msg=
      // can burn deepLinkHandledRef against the main timeline too early.
      if (threadsReadyFor !== activeServerId) return;
      // Only open threads that belong to the visible active channel.
      const threadMeta = channelThreads.find((thread) => thread.id === threadId);
      if (
        threadMeta &&
        activeServerId &&
        threadMeta.channel_id !== activeChannelId &&
        visibleChannelIdsRef.current.has(threadMeta.channel_id)
      ) {
        const keep = new URLSearchParams();
        keep.set("thread", threadId);
        if (msgId) keep.set("msg", msgId);
        navigate(
          `${messengerChannelPath(activeServerId, threadMeta.channel_id)}?${keep.toString()}`,
          "replace",
        );
        return;
      }
      const threadOk =
        !!activeChannelId &&
        visibleChannelIdsRef.current.has(activeChannelId) &&
        threadMeta?.channel_id === activeChannelId;
      const threadKey = `${activeChannelId ?? ""}:${threadId}`;
      if (threadOk && threadId !== activeThreadId) {
        // Only auto-open once per channel/thread URL so closing the thread isn't reverted.
        if (deepLinkThreadHandledRef.current !== threadKey) {
          deepLinkThreadHandledRef.current = threadKey;
          setActiveThreadId(threadId);
          persistMiniThreadParam(threadId, { keepMsg: true });
          return;
        }
      } else if (threadOk && threadId === activeThreadId) {
        deepLinkThreadHandledRef.current = threadKey;
      }
      const threadOnlyKey = `${activeChannelId ?? activeConversationId ?? ""}::${threadId}`;
      // Thread-only links are done once the pane is selected, the user already
      // closed it, or a successful list read proved the thread is unknown.
      if (!msgId) {
        if (
          !threadOk ||
          threadId === activeThreadId ||
          deepLinkThreadHandledRef.current === threadKey
        ) {
          deepLinkHandledRef.current = threadOnlyKey;
        }
        return;
      }
      // Unknown thread after a successful list read: jump the message on the
      // main timeline instead of stalling with no toast and no retry.
      if (!threadOk) {
        // Fall through to main-channel ?msg= handling.
      } else if (threadLoadFailedFor === threadId) {
        deepLinkHandledRef.current = `${activeChannelId ?? ""}:${msgId}:${threadId}`;
        setDeepLinkJumpPending(false);
        setToast("Could not load that thread.");
        return;
      } else if (threadMessagesLoadedFor !== threadId) {
        // ?thread=&msg= waits for that thread's messages before highlighting.
        return;
      }
    } else if (msgId && activeThreadId && pane === "server") {
      // Main-channel ?msg= deep link while currently viewing a thread: leave thread once.
      const mainKey = `main:${activeChannelId ?? ""}:${msgId}`;
      if (deepLinkThreadHandledRef.current !== mainKey) {
        deepLinkThreadHandledRef.current = mainKey;
        setActiveThreadId(null);
        return;
      }
    }

    if (!msgId) return;

    const handleKey = `${activeChannelId ?? activeConversationId ?? ""}:${msgId}:${threadId ?? ""}`;
    if (deepLinkHandledRef.current === handleKey) return;
    // Keep the timeline from sticking to the latest message while the jump runs.
    setDeepLinkJumpPending(true);
    if (deepLinkPagesRef.current.key !== handleKey) {
      deepLinkPagesRef.current = { key: handleKey, count: 0 };
    }
    let cancelled = false;
    let timer = 0;
    const attempt = async () => {
      if (cancelled) return;
      if (highlightMessageNode(msgId)) {
        deepLinkHandledRef.current = handleKey;
        setDeepLinkJumpPending(false);
        return;
      }
      const loadedRow =
        messages.find((message) => message.id === msgId) ??
        dmMessages.find((message) => message.id === msgId) ??
        (openThreadStarter?.id === msgId ? openThreadStarter : null);
      if (
        loadedRow?.thread_id &&
        loadedRow.thread_id !== activeThreadId &&
        !previewMode &&
        pane === "server"
      ) {
        const keep = new URLSearchParams();
        keep.set("msg", msgId);
        keep.set("thread", loadedRow.thread_id);
        if (activeServerId && (loadedRow.channel_id || activeChannelId)) {
          navigate(
            `${messengerChannelPath(
              activeServerId,
              loadedRow.channel_id || activeChannelId || "",
            )}?${keep.toString()}`,
            "replace",
          );
        } else {
          setActiveThreadId(loadedRow.thread_id);
          persistMiniThreadParam(loadedRow.thread_id, { keepMsg: true });
        }
        return;
      }
      const alreadyLoaded = !!loadedRow;
      // Preview guests cannot SELECT messages, so keep public paging there.
      if (!alreadyLoaded && !previewMode) {
        const fetched = dmMode
          ? await loadSingleDmMessage(msgId)
          : await loadSingleMessage(msgId);
        if (cancelled) return;
        if (fetched) {
          if (dmMode) {
            if (
              fetched.channel_id &&
              fetched.channel_id !== conversationRef.current
            ) {
              navigate(
                `${messengerDmPath(fetched.channel_id)}?msg=${encodeURIComponent(msgId)}`,
                "replace",
              );
              return;
            }
            // Do not inject a lone row into the paging window.
          } else {
            if (
              fetched.channel_id &&
              fetched.channel_id !== activeChannelRef.current &&
              visibleChannelIdsRef.current.has(fetched.channel_id)
            ) {
              const serverId =
                channelServerMapRef.current[fetched.channel_id] ??
                activeServerId;
              if (serverId) {
                const keep = new URLSearchParams();
                keep.set("msg", msgId);
                if (fetched.thread_id) keep.set("thread", fetched.thread_id);
                else if (threadId) keep.set("thread", threadId);
                navigate(
                  `${messengerChannelPath(serverId, fetched.channel_id)}?${keep.toString()}`,
                  "replace",
                );
                return;
              }
            }
            // Do not inject a lone row into the paging window.
            if (fetched.thread_id && fetched.thread_id !== activeThreadId) {
              const keep = new URLSearchParams();
              keep.set("msg", msgId);
              keep.set("thread", fetched.thread_id);
              if (activeServerId && activeChannelId) {
                navigate(
                  `${messengerChannelPath(activeServerId, activeChannelId)}?${keep.toString()}`,
                  "replace",
                );
              } else {
                setActiveThreadId(fetched.thread_id);
                persistMiniThreadParam(fetched.thread_id, { keepMsg: true });
              }
              return;
            }
          }
        }
      }
      const canPage = dmMode
        ? dmHasMore
        : activeThreadId
          ? threadHasMore
          : channelHasMore;
      if (loadingOlderMessages) {
        // History page in flight — retry when the effect re-runs; do not burn the link.
        return;
      }
      if (canPage && deepLinkPagesRef.current.count < 20) {
        // Increment once per page. Awaiting loadOlder* re-runs this effect
        // through loadingOlderMessages and used to count the same page twice.
        deepLinkPagesRef.current.count += 1;
        if (dmMode) void loadOlderDm();
        else void loadOlderChannel();
        return;
      }
      for (let tries = 0; tries < 6; tries += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 120));
        if (cancelled) return;
        if (highlightMessageNode(msgId)) {
          deepLinkHandledRef.current = handleKey;
          setDeepLinkJumpPending(false);
          return;
        }
      }
      deepLinkHandledRef.current = handleKey;
      setDeepLinkJumpPending(false);
      setToast("That message isn't in the loaded history.");
    };
    timer = window.setTimeout(() => {
      void attempt();
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    pathname,
    searchParams,
    loadingChannels,
    loadingChannelMessages,
    loadingDmMessages,
    activeChannelId,
    activeConversationId,
    activeServerId,
    activeThreadId,
    threadMessagesLoadedFor,
    openThreadStarter,
    threadsReadyFor,
    pane,
    dmMode,
    dmHasMore,
    channelHasMore,
    threadHasMore,
    loadingOlderMessages,
    loadOlderDm,
    loadOlderChannel,
    channelThreads,
    unblockedMessages,
    unblockedDmMessages,
    navigate,
    searchOpen,
    stripVoiceChatQuery,
    voiceMode,
    voiceChatOpen,
    relationListsReady,
    inboundReady,
    dmRelationPending,
    dmConversationUnavailable,
    previewMode,
    messages,
    dmMessages,
    miniMinimized,
  ]);

  async function sendChannel(contentOverride?: string) {
    if (scopeRef.current !== scope) return;
    if (
      !user ||
      !activeChannelId ||
      !activeChannel ||
      (activeChannel.type !== "text" && activeChannel.type !== "voice") ||
      sending ||
      sendingRef.current ||
      channelPending
    ) {
      return;
    }
    if (miniInflightSends.get(user.id)?.scope === scopeRef.current) {
      return;
    }
    if (!canSendMessages) {
      setError("You don't have permission to send messages.");
      return;
    }
    if (previewMode) {
      setError("Join this server to send messages.");
      return;
    }
    if (viewAsRoleId) {
      setError("Exit role preview to send messages.");
      return;
    }
    if (isTimedOut) {
      setError(
        timedOutUntilLabel
          ? `You are timed out until ${timedOutUntilLabel}.`
          : "You are timed out.",
      );
      return;
    }
    if (!relationListsReady || !inboundReady) {
      setError("Checking conversation…");
      return;
    }
    const composerSnapshot = draft;
    const draftSnapshot = contentOverride ?? draft;
    const replyAtLock = replyToRef.current;
    const pingAtLock = replyPingRef.current;
    const sendScope = scopeRef.current;
    const lockId = ++sendLock.current;
    sendingRef.current = true;
    setSending(true);
    miniInflightRef.current = {
      scope: sendScope,
      draft: draftSnapshot,
      files: pendingFilesRef.current,
    };
    if (user?.id) {
      miniInflightSends.set(user.id, {
        scope: sendScope,
        draft: draftSnapshot,
        files: pendingFilesRef.current,
        replyTo: replyAtLock,
        replyPing: pingAtLock,
      });
      notifyMiniComposerCache();
    }
    const restoreUnsentChannelSend = () => {
      const inflightFiles = mergePendingAttachments(
        filesByScopeRef.current.get(sendScope),
        user.id ? miniComposerCache.get(user.id)?.files.get(sendScope) : undefined,
        scopeRef.current === sendScope ? pendingFilesRef.current : undefined,
        miniInflightSends.get(user.id)?.files ??
          miniInflightRef.current?.files ??
          pendingFilesRef.current,
      );
      miniInflightRef.current = null;
      draftsByScopeRef.current.set(sendScope, draftSnapshot);
      filesByScopeRef.current.set(sendScope, inflightFiles);
      if (replyAtLock) {
        repliesByScopeRef.current.set(sendScope, {
          replyTo: replyAtLock,
          replyPing: pingAtLock,
        });
      }
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        writeMiniComposerCache(userIdRef.current, {
          drafts: new Map(draftsByScopeRef.current),
          files: new Map(filesByScopeRef.current),
          replies: new Map(repliesByScopeRef.current),
        });
      }
      if (!shellMountedRef.current || scopeRef.current !== sendScope) return;
      if (!composerDraftHasContent(draftRef.current)) {
        setDraft(draftSnapshot);
        expandedDraftRef.current = draftSnapshot;
      }
      if (pendingFilesRef.current.length === 0 && inflightFiles.length > 0) {
        pendingFilesRef.current = inflightFiles;
        setPendingFiles(inflightFiles);
      }
      if (replyAtLock && !replyToRef.current) {
        setReplyTo(replyAtLock);
        setReplyPing(pingAtLock);
      }
    };
    const releaseChannelSendLock = () => {
      if (sendLock.current !== lockId) return;
      sendingRef.current = false;
      setSending(false);
    };
    if (!canPostInActiveThread) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      setError("This thread is archived.");
      return;
    }
    await pendingPickRef.current;
    await chooseFilesChainRef.current;
    if (!shellMountedRef.current && isMini && user.id) {
      const cachedFiles =
        miniComposerCache.get(user.id)?.files.get(sendScope) ??
        filesByScopeRef.current.get(sendScope) ??
        [];
      if (cachedFiles.length > pendingFilesRef.current.length) {
        pendingFilesRef.current = cachedFiles;
      }
    }
    if (sendLock.current !== lockId || scopeRef.current !== sendScope) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      return;
    }
    const slowmode = activeChannel.slowmode_seconds ?? 0;
    if (slowmode > 0 && !canBypassSlowmode) {
      const last = lastChannelSendAt.current[activeChannelId] ?? 0;
      const waitMs = slowmode * 1000 - (Date.now() - last);
      if (waitMs > 0) {
        restoreUnsentChannelSend();
        releaseChannelSendLock();
        setError(
          `Slowmode is on — wait ${Math.ceil(waitMs / 1000)}s before sending again.`,
        );
        return;
      }
    }
    const channelId = activeChannelId;
    let content = draftSnapshot.trim();
    if (/^\/poll$/i.test(content)) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      setPollOpen(true);
      return;
    }
    const slashExpanded = content ? expandSlashCommand(content) : null;
    if (slashExpanded !== null) content = slashExpanded;
    const filesSnapshot = pendingFilesRef.current;
    miniInflightRef.current = {
      scope: scopeRef.current,
      draft: content,
      files: filesSnapshot,
    };
    if (user?.id) {
      miniInflightSends.set(user.id, {
        scope: scopeRef.current,
        draft: content,
        files: filesSnapshot,
        replyTo: replyAtLock,
        replyPing: pingAtLock,
      });
      notifyMiniComposerCache();
    }
    if (!content && filesSnapshot.length === 0) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      return;
    }
    if (filesSnapshot.length > 0 && !canAttachFiles) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      setError("You don't have permission to attach files.");
      return;
    }
    if (!isServerOwner && !myPerms.ADMINISTRATOR && activeServer) {
      const automod = await checkServerAutomod(
        activeServer.id,
        [
          content,
          displayUserFacingText(content, mentionMaps),
          ...filesSnapshot.map((item) => item.file.name),
        ].join(" "),
        automodRules,
      );
      if (automod.error) {
        restoreUnsentChannelSend();
        releaseChannelSendLock();
        setError("Could not check AutoMod. Try again.");
        return;
      }
      if (automod.hit) {
        restoreUnsentChannelSend();
        releaseChannelSendLock();
        setError(
          automod.keyword
            ? `Message blocked by AutoMod (matched “${automod.keyword}”).`
            : "Message blocked by AutoMod.",
        );
        return;
      }
    }
    if (filesSnapshot.some((item) => item.file.size > MAX_ATTACHMENT_BYTES)) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      setError("One or more files are too large.");
      return;
    }
    // Discord-style: resolve :name: → <:name:id>, then store <@id> mention tokens.
    const withEmojis = content
      ? resolveEmojiShortcodes(content, customEmojis, activeServer?.id)
      : "";
    const encoded = withEmojis
      ? encodeMentions(withEmojis, {
          users: mentionUsersForEncode(
            visibleMembers
              .filter((member) => !isMessageHidden(member.user_id))
              .map((member) => ({
                id: member.user_id,
                username: member.username,
                nickname: member.nickname,
              })),
          ),
          roles: mentionableRoles.map((role) => ({
            id: role.id,
            name: role.name,
          })),
          channels: visibleChannels
            .filter((channel) => channel.type === "text")
            .map((channel) => ({
              id: channel.id,
              name: channel.name,
            })),
        })
      : "";
    // Belt-and-suspenders: strip @everyone/@here and role tokens without permission.
    const text = canMentionEveryone
      ? encoded
      : stripUnauthorizedEveryoneMentions(encoded);
    if (text.length > MESSAGE_MAX) {
      restoreUnsentChannelSend();
      releaseChannelSendLock();
      setError(MESSAGE_MAX_REACHED);
      return;
    }
    // Lock send + start slowmode clock before any await (prevents double Enter).
    const releaseSendLock = releaseChannelSendLock;
    if (slowmode > 0 && !canBypassSlowmode) {
      lastChannelSendAt.current[channelId] = Date.now();
    }
    const tempId = `temp-${crypto.randomUUID()}`;
    const replySnapshot =
      replyAtLock && !isMessageHidden(replyAtLock.user_id) ? replyAtLock : null;
    if (replyAtLock && !replySnapshot) setReplyTo(null);
    const pingReply = pingAtLock;
    const clearChannelMiniInflight = () => {
      miniInflightRef.current = null;
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        notifyMiniComposerCache();
      }
    };
    const restoreComposer = () => {
      clearChannelMiniInflight();
      const liveSameScope =
        shellMountedRef.current && scopeRef.current === sendScope;
      const liveHasNewText =
        liveSameScope && composerDraftHasContent(draftRef.current);
      failedComposerByScopeRef.current.set(sendScope, {
        draft: content,
        files: filesSnapshot,
      });
      if (!liveHasNewText) {
        draftsByScopeRef.current.set(sendScope, content);
        filesByScopeRef.current.set(sendScope, filesSnapshot);
      }
      if (replySnapshot) {
        repliesByScopeRef.current.set(sendScope, {
          replyTo: replySnapshot,
          replyPing: pingReply,
        });
      }
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        writeMiniComposerCache(userIdRef.current, {
          drafts: new Map(draftsByScopeRef.current),
          files: new Map(filesByScopeRef.current),
          replies: new Map(repliesByScopeRef.current),
        });
      }
      // Don't dump a failed draft into a different channel/DM, or overwrite newly typed text.
      if (!liveSameScope) return;
      setDraft((cur) => (composerDraftHasContent(cur) ? cur : content));
      setPendingFiles((cur) => {
        if (cur.length === 0) {
          pendingFilesRef.current = filesSnapshot;
          return filesSnapshot;
        }
        const seen = new Set(cur.map((item) => item.id));
        const restored = filesSnapshot.filter((item) => !seen.has(item.id));
        const merged = restored.length ? [...restored, ...cur] : cur;
        pendingFilesRef.current = merged;
        return merged;
      });
      if (replySnapshot) setReplyTo(replySnapshot);
      setReplyPing(pingReply);
      if (!liveHasNewText) failedComposerByScopeRef.current.delete(sendScope);
    };
    const optimisticMedia = optimisticAttachmentsFromPending(filesSnapshot);
    const optimistic: ChatMessage = {
      id: tempId,
      channel_id: channelId,
      user_id: user.id,
      content: text,
      created_at: new Date().toISOString(),
      reply_to_id: replySnapshot?.id ?? null,
      pinned: false,
      is_system: false,
      thread_id: replySnapshot?.thread_id ?? activeThreadId,
      message_kind: "default",
      poll: null,
      forwarded_from: null,
      edited_at: null,
      attachment_url: optimisticMedia.attachments[0]?.url ?? null,
      attachment_type: filesSnapshot[0]?.file.type || null,
      attachments: optimisticMedia.attachments,
      profiles: {
        username: profile?.username ?? "You",
        avatar_url: profile?.avatar_url ?? null,
      },
      reply_to: replySnapshot
        ? {
            id: replySnapshot.id,
            content: replySnapshot.content,
            user_id: replySnapshot.user_id,
            profiles: replySnapshot.profiles,
          }
        : null,
      optimistic: true,
    };

    setDraft((cur) =>
      cur === composerSnapshot || cur.startsWith(composerSnapshot)
        ? cur.slice(composerSnapshot.length)
        : cur,
    );
    setReplyTo((current) =>
      current?.id === replySnapshot?.id ? null : current,
    );
    setReplyPing((current) =>
      replySnapshot && current === pingReply ? true : current,
    );
    setPendingFiles([]);
    setError(null);
    publishTypingStop();
    setSending(true);
    if (
      activeChannelRef.current === channelId &&
      scopeRef.current === sendScope
    ) {
      setMessages((prev) => [...prev, optimistic]);
    }
    const thisSend = ++sendRequest.current;
    const sendStillCurrent = () =>
      thisSend === sendRequest.current &&
      sendLock.current === lockId &&
      scopeRef.current === sendScope;

    const uploadedAttachments: MessageAttachment[] = [];
    const uploadedPaths: string[] = [];
    uploadAbortRef.current?.abort();
    const uploadAbort = new AbortController();
    uploadAbortRef.current = uploadAbort;
    for (const item of filesSnapshot) {
      const uploaded = await uploadAttachment(
        user.id,
        item.file,
        uploadAbort.signal,
        { channelId },
      );
      if (!sendStillCurrent() || uploadAbort.signal.aborted) {
        void removeUploadedAttachments(uploadedPaths);
        delete lastChannelSendAt.current[channelId];
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        if (content && scopeRef.current !== sendScope) {
          draftsByScopeRef.current.set(sendScope, content);
        }
        restoreComposer();
        releaseSendLock();
        return;
      }
      if (uploaded.error || !uploaded.attachment) {
        void removeUploadedAttachments(uploadedPaths);
        if (uploaded.error === "aborted") {
          delete lastChannelSendAt.current[channelId];
          restoreComposer();
          releaseSendLock();
          return;
        }
        setMessages((prev) => {
          if (activeChannelRef.current !== channelId) {
            return prev.filter((message) => message.id !== tempId);
          }
          return prev.map((message) =>
            message.id === tempId ? { ...message, failed: true } : message,
          );
        });
        setError(
          userFacingActionError(uploaded.error, "Upload failed"),
        );
        playSound("error");
        delete lastChannelSendAt.current[channelId];
        restoreComposer();
        releaseSendLock();
        return;
      }
      uploadedAttachments.push({
        ...uploaded.attachment,
        spoiler: Boolean(item.spoiler),
      });
      if (uploaded.path) uploadedPaths.push(uploaded.path);
    }

    if (!sendStillCurrent()) {
      void removeUploadedAttachments(uploadedPaths);
      delete lastChannelSendAt.current[channelId];
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      if (content && scopeRef.current !== sendScope) {
        draftsByScopeRef.current.set(sendScope, content);
      }
      restoreComposer();
      releaseSendLock();
      return;
    }

    const first = uploadedAttachments[0] ?? null;
    const supabase = createClient();
    const notifyContent =
      pingReply && replySnapshot && !text.includes(`<@${replySnapshot.user_id}>`)
        ? `${text} <@${replySnapshot.user_id}>`.trim()
        : text;
    const { data, error: insertError } = await supabase
      .from("messages")
      .insert({
        channel_id: channelId,
        user_id: user.id,
        content: text,
        reply_to_id: replySnapshot?.id ?? null,
        thread_id: replySnapshot?.thread_id ?? activeThreadId,
        attachment_url: first?.url ?? null,
        attachment_type: first?.type ?? null,
        attachments: uploadedAttachments,
      })
      .select("*")
      .single();

    if (!sendStillCurrent()) {
      if (insertError || !data) {
        delete lastChannelSendAt.current[channelId];
      }
      if (!insertError && data) {
        const saved: ChatMessage = {
          ...data,
          profiles: {
            username: profile?.username ?? "You",
            avatar_url: profile?.avatar_url ?? null,
          },
          reply_to: replySnapshot
            ? {
                id: replySnapshot.id,
                content: replySnapshot.content,
                user_id: replySnapshot.user_id,
                profiles: replySnapshot.profiles,
              }
            : null,
        };
        setMessages((prev) => {
          if (activeChannelRef.current !== channelId) {
            return prev.filter((message) => message.id !== tempId);
          }
          const withoutTemp = prev.filter((message) => message.id !== tempId);
          if (withoutTemp.some((message) => message.id === saved.id)) {
            return withoutTemp;
          }
          return [...withoutTemp, saved];
        });
        const savedId = saved.id;
        const mentionBody = pingReply ? notifyContent : text;
        if (
          mentionBody.includes("<@") ||
          content.includes("@") ||
          (pingReply && replySnapshot)
        ) {
          void supabase.rpc("notify_message_mentions", {
            p_message_id: savedId,
            p_channel_id: channelId,
            p_author_id: user.id,
            p_content: mentionBody,
          });
        }
        if (pingReply && replySnapshot) {
          void supabase.rpc("notify_message_reply", {
            p_message_id: savedId,
            p_author_id: user.id,
            p_reply_to_id: replySnapshot.id,
            p_content: text,
            p_channel_id: channelId,
            p_conversation_id: null,
          });
        }
        finishSuccessfulMiniSend(
          userIdRef.current,
          sendScope,
          filesSnapshot,
          draftsByScopeRef.current,
          filesByScopeRef.current,
          repliesByScopeRef.current,
        );
        miniInflightRef.current = null;
      } else {
        setMessages((prev) => prev.filter((message) => message.id !== tempId));
        if (content) draftsByScopeRef.current.set(sendScope, content);
        restoreComposer();
      }
      releaseSendLock();
      return;
    }

    if (insertError || !data) {
      void removeUploadedAttachments(uploadedPaths);
      setMessages((prev) => {
        if (activeChannelRef.current !== channelId) {
          return prev.filter((message) => message.id !== tempId);
        }
        return prev.map((message) =>
          message.id === tempId ? { ...message, failed: true } : message,
        );
      });
      setError(
        userFacingActionError(
          insertError?.message,
          "Failed to send message",
        ),
      );
      playSound("error");
      delete lastChannelSendAt.current[channelId];
      restoreComposer();
      releaseSendLock();
      return;
    }

    for (const item of filesSnapshot) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    revokeObjectUrls(optimisticMedia.extraUrls);
    miniInflightRef.current = null;
    failedComposerByScopeRef.current.delete(sendScope);
    finishSuccessfulMiniSend(
      userIdRef.current,
      sendScope,
      filesSnapshot,
      draftsByScopeRef.current,
      filesByScopeRef.current,
      repliesByScopeRef.current,
    );

    const saved: ChatMessage = {
      ...data,
      profiles: {
        username: profile?.username ?? "You",
        avatar_url: profile?.avatar_url ?? null,
      },
      reply_to: replySnapshot
        ? {
            id: replySnapshot.id,
            content: replySnapshot.content,
            user_id: replySnapshot.user_id,
            profiles: replySnapshot.profiles,
          }
        : null,
    };
    setMessages((prev) => {
      if (activeChannelRef.current !== channelId) {
        return prev.filter((message) => message.id !== tempId);
      }
      const withoutTemp = prev.filter((message) => message.id !== tempId);
      if (withoutTemp.some((message) => message.id === saved.id)) return withoutTemp;
      return [...withoutTemp, saved];
    });
    // Own sends do not create channel unread dots.
    lastChannelSendAt.current[channelId] = Date.now();
    playSound("message-send");
    // Notify from the stored body (`text` / notifyContent), not the raw draft —
    // and await so a failed RPC is visible instead of silent void drops.
    const mentionBody = pingReply ? notifyContent : text;
    if (
      mentionBody.includes("<@") ||
      content.includes("@") ||
      (pingReply && replySnapshot)
    ) {
      const { error: mentionNotifyError } = await supabase.rpc(
        "notify_message_mentions",
        {
          p_message_id: saved.id,
          p_channel_id: channelId,
          p_author_id: user.id,
          p_content: mentionBody,
        },
      );
      if (mentionNotifyError) {
        console.warn("notify_message_mentions", mentionNotifyError.message);
      }
    }
    if (pingReply && replySnapshot) {
      const { error: replyNotifyError } = await supabase.rpc(
        "notify_message_reply",
        {
          p_message_id: saved.id,
          p_author_id: user.id,
          p_reply_to_id: replySnapshot.id,
          p_content: text,
          p_channel_id: channelId,
          p_conversation_id: null,
        },
      );
      if (replyNotifyError) {
        console.warn("notify_message_reply", replyNotifyError.message);
      }
    }
    releaseSendLock();
  }

  async function sendDm(contentOverride?: string) {
    if (scopeRef.current !== scope) return;
    if (!user || !activeConversationId || sending || sendingRef.current) return;
    if (miniInflightSends.get(user.id)?.scope === scopeRef.current) {
      return;
    }
    // Capture conversation/scope before any await so a thread switch cannot
    // paint the optimistic bubble into the wrong DM.
    const conversationId = activeConversationId;
    const sendScope = scopeRef.current;
    const draftSnapshot = draft;
    const thread =
      threads.find((row) => row.id === conversationId) ?? activeThread;
    const isGroup = !!thread?.isGroup;
    const otherId = isGroup ? null : (thread?.otherUserId ?? null);
    if (!isGroup && !otherId) {
      setError("This conversation is unavailable.");
      return;
    }
    if (!relationListsReady || !inboundReady) {
      setError("Checking conversation…");
      return;
    }
    if (otherId && isBlocked(otherId)) {
      setError("You blocked this user. Unblock them to send messages.");
      return;
    }
    if (otherId && isIgnored(otherId)) {
      setError("Unignore them to message them.");
      return;
    }
    if (otherId && inboundIgnoredIdsRef.current.includes(otherId)) {
      setError("This conversation isn't accepting messages.");
      return;
    }
    const replyAtLock = replyToRef.current;
    const pingAtLock = replyPingRef.current;
    let lockId = ++sendLock.current;
    sendingRef.current = true;
    setSending(true);
    miniInflightRef.current = {
      scope: sendScope,
      draft: draftSnapshot,
      files: pendingFilesRef.current,
    };
    if (user?.id) {
      miniInflightSends.set(user.id, {
        scope: sendScope,
        draft: draftSnapshot,
        files: pendingFilesRef.current,
        replyTo: replyAtLock,
        replyPing: pingAtLock,
      });
      notifyMiniComposerCache();
    }
    const restoreUnsentDmSend = () => {
      const inflightFiles = mergePendingAttachments(
        filesByScopeRef.current.get(sendScope),
        user.id ? miniComposerCache.get(user.id)?.files.get(sendScope) : undefined,
        scopeRef.current === sendScope ? pendingFilesRef.current : undefined,
        miniInflightSends.get(user.id)?.files ??
          miniInflightRef.current?.files ??
          pendingFilesRef.current,
      );
      miniInflightRef.current = null;
      draftsByScopeRef.current.set(sendScope, draftSnapshot);
      filesByScopeRef.current.set(sendScope, inflightFiles);
      if (replyAtLock) {
        repliesByScopeRef.current.set(sendScope, {
          replyTo: replyAtLock,
          replyPing: pingAtLock,
        });
      }
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        writeMiniComposerCache(userIdRef.current, {
          drafts: new Map(draftsByScopeRef.current),
          files: new Map(filesByScopeRef.current),
          replies: new Map(repliesByScopeRef.current),
        });
      }
      if (!shellMountedRef.current || scopeRef.current !== sendScope) return;
      if (!composerDraftHasContent(draftRef.current)) {
        setDraft(draftSnapshot);
        expandedDraftRef.current = draftSnapshot;
      }
      if (pendingFilesRef.current.length === 0 && inflightFiles.length > 0) {
        pendingFilesRef.current = inflightFiles;
        setPendingFiles(inflightFiles);
      }
      if (replyAtLock && !replyToRef.current) {
        setReplyTo(replyAtLock);
        setReplyPing(pingAtLock);
      }
    };
    const clearDmMiniInflight = () => {
      miniInflightRef.current = null;
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        notifyMiniComposerCache();
      }
    };
    const releaseSendLock = () => {
      if (!lockId || sendLock.current !== lockId) return;
      sendingRef.current = false;
      setSending(false);
    };
    if (otherId) {
      const { blockedByThem, error: blockedByError } =
        await readBlockedBy(otherId);
      if (
        sendLock.current !== lockId ||
        conversationRef.current !== conversationId ||
        scopeRef.current !== sendScope
      ) {
        restoreUnsentDmSend();
        releaseSendLock();
        return;
      }
      if (blockedByError) {
        restoreUnsentDmSend();
        releaseSendLock();
        setError("Could not check this conversation.");
        return;
      }
      if (blockedByThem) {
        restoreUnsentDmSend();
        releaseSendLock();
        setDmBlockedByThem(true);
        setError("This user has blocked you.");
        return;
      }
      const { ignored: ignoredEither, error: ignoreError } =
        await readIgnoredEither(user.id, otherId);
      if (
        sendLock.current !== lockId ||
        conversationRef.current !== conversationId ||
        scopeRef.current !== sendScope
      ) {
        restoreUnsentDmSend();
        releaseSendLock();
        return;
      }
      if (ignoreError) {
        restoreUnsentDmSend();
        releaseSendLock();
        setError(ignoreError);
        return;
      }
      if (ignoredEither) {
        restoreUnsentDmSend();
        releaseSendLock();
        setDmIgnoredByThem(true);
        setError("This conversation isn't accepting messages.");
        return;
      }
    }
    await pendingPickRef.current;
    await chooseFilesChainRef.current;
    if (!shellMountedRef.current && isMini && user.id) {
      const cachedFiles =
        miniComposerCache.get(user.id)?.files.get(sendScope) ??
        filesByScopeRef.current.get(sendScope) ??
        [];
      if (cachedFiles.length > pendingFilesRef.current.length) {
        pendingFilesRef.current = cachedFiles;
      }
    }
    if (
      sendLock.current !== lockId ||
      conversationRef.current !== conversationId ||
      scopeRef.current !== sendScope ||
      (sendingRef.current && !lockId)
    ) {
      restoreUnsentDmSend();
      releaseSendLock();
      return;
    }
    let content = (contentOverride ?? draftSnapshot).trim();
    const slashExpanded = content ? expandSlashCommand(content) : null;
    if (slashExpanded !== null) content = slashExpanded;
    const filesSnapshot = pendingFilesRef.current;
    miniInflightRef.current = {
      scope: sendScope,
      draft: content,
      files: filesSnapshot,
    };
    if (user?.id) {
      miniInflightSends.set(user.id, {
        scope: sendScope,
        draft: content,
        files: filesSnapshot,
        replyTo: replyAtLock,
        replyPing: pingAtLock,
      });
      notifyMiniComposerCache();
    }
    if (!content && filesSnapshot.length === 0) {
      restoreUnsentDmSend();
      releaseSendLock();
      return;
    }
    if (filesSnapshot.some((item) => item.file.size > MAX_ATTACHMENT_BYTES)) {
      restoreUnsentDmSend();
      releaseSendLock();
      setError("One or more files are too large.");
      return;
    }
    if (
      conversationRef.current !== conversationId ||
      scopeRef.current !== sendScope
    ) {
      restoreUnsentDmSend();
      releaseSendLock();
      return;
    }
    const dmMentionUsers = mentionUsersForEncode(
      (thread?.isGroup
        ? (thread.participantIds ?? [])
        : thread?.otherUserId
          ? [thread.otherUserId, user.id]
          : [user.id]
      )
        .filter((id) => id === user.id || !isMessageHidden(id))
        .map((id) => ({
        id,
        username:
          id === user.id
            ? (profile?.username ?? "You")
            : dmUsernamesById[id] ||
              (id === thread?.otherUserId ? thread.username : "User"),
        nickname: profileUi?.nicknameFor(id) ?? null,
      })),
    );
    const text = content
      ? encodeMentions(resolveEmojiShortcodes(content, customEmojis, null), {
          users: dmMentionUsers,
          roles: [],
          channels: [],
        })
      : "";
    if (text.length > MESSAGE_MAX) {
      restoreUnsentDmSend();
      releaseSendLock();
      setError(MESSAGE_MAX_REACHED);
      return;
    }
    sendingRef.current = true;
    const tempId = `temp-${crypto.randomUUID()}`;
    const replySnapshot =
      replyAtLock && !isMessageHidden(replyAtLock.user_id) ? replyAtLock : null;
    if (replyAtLock && !replySnapshot) setReplyTo(null);
    const pingReply = pingAtLock;
    const restoreComposer = () => {
      clearDmMiniInflight();
      const liveSameScope =
        shellMountedRef.current && scopeRef.current === sendScope;
      const liveHasNewText =
        liveSameScope && composerDraftHasContent(draftRef.current);
      failedComposerByScopeRef.current.set(sendScope, {
        draft: content,
        files: filesSnapshot,
      });
      if (!liveHasNewText) {
        draftsByScopeRef.current.set(sendScope, content);
        filesByScopeRef.current.set(sendScope, filesSnapshot);
      }
      if (replySnapshot) {
        repliesByScopeRef.current.set(sendScope, {
          replyTo: replySnapshot,
          replyPing: pingReply,
        });
      }
      if (userIdRef.current) {
        miniInflightSends.delete(userIdRef.current);
        writeMiniComposerCache(userIdRef.current, {
          drafts: new Map(draftsByScopeRef.current),
          files: new Map(filesByScopeRef.current),
          replies: new Map(repliesByScopeRef.current),
        });
      }
      if (!liveSameScope) return;
      setDraft((cur) => (composerDraftHasContent(cur) ? cur : content));
      setPendingFiles((cur) => {
        if (cur.length === 0) {
          pendingFilesRef.current = filesSnapshot;
          return filesSnapshot;
        }
        const seen = new Set(cur.map((item) => item.id));
        const restored = filesSnapshot.filter((item) => !seen.has(item.id));
        const merged = restored.length ? [...restored, ...cur] : cur;
        pendingFilesRef.current = merged;
        return merged;
      });
      if (replySnapshot) setReplyTo(replySnapshot);
      setReplyPing(pingReply);
      if (!liveHasNewText) failedComposerByScopeRef.current.delete(sendScope);
    };
    const optimisticMedia = optimisticAttachmentsFromPending(filesSnapshot);
    const optimistic: ChatMessage = {
      id: tempId,
      channel_id: conversationId,
      user_id: user.id,
      content: text,
      created_at: new Date().toISOString(),
      reply_to_id: replySnapshot?.id ?? null,
      pinned: false,
      is_system: false,
      thread_id: null,
      message_kind: "default",
      poll: null,
      forwarded_from: null,
      edited_at: null,
      attachment_url: optimisticMedia.attachments[0]?.url ?? null,
      attachment_type: filesSnapshot[0]?.file.type || null,
      attachments: optimisticMedia.attachments,
      profiles: {
        username: profile?.username ?? "You",
        avatar_url: profile?.avatar_url ?? null,
      },
      reply_to: replySnapshot
        ? {
            id: replySnapshot.id,
            content: replySnapshot.content,
            user_id: replySnapshot.user_id,
            profiles: replySnapshot.profiles,
          }
        : null,
      optimistic: true,
    };
    setDraft((cur) =>
      cur === draftSnapshot || cur.startsWith(draftSnapshot)
        ? cur.slice(draftSnapshot.length)
        : cur,
    );
    setReplyTo((current) =>
      current?.id === replySnapshot?.id ? null : current,
    );
    setReplyPing((current) =>
      replySnapshot && current === pingReply ? true : current,
    );
    setPendingFiles([]);
    setError(null);
    publishTypingStop();
    setSending(true);
    setDmMessages((prev) =>
      conversationRef.current === conversationId ? [...prev, optimistic] : prev,
    );
    const thisSend = ++sendRequest.current;
    const sendStillCurrent = () =>
      thisSend === sendRequest.current &&
      sendLock.current === lockId &&
      scopeRef.current === sendScope &&
      conversationRef.current === conversationId;

    const uploadedAttachments: MessageAttachment[] = [];
    const uploadedPaths: string[] = [];
    uploadAbortRef.current?.abort();
    const uploadAbort = new AbortController();
    uploadAbortRef.current = uploadAbort;
    for (const item of filesSnapshot) {
      const uploaded = await uploadAttachment(
        user.id,
        item.file,
        uploadAbort.signal,
        { conversationId },
      );
      if (!sendStillCurrent() || uploadAbort.signal.aborted) {
        void removeUploadedAttachments(uploadedPaths);
        setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
        if (content && scopeRef.current !== sendScope) {
          draftsByScopeRef.current.set(sendScope, content);
        }
        restoreComposer();
        releaseSendLock();
        return;
      }
      if (uploaded.error || !uploaded.attachment) {
        void removeUploadedAttachments(uploadedPaths);
        if (uploaded.error === "aborted") {
          setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
          if (content && scopeRef.current !== sendScope) {
            draftsByScopeRef.current.set(sendScope, content);
          }
          restoreComposer();
          releaseSendLock();
          return;
        }
        setDmMessages((prev) => {
          if (conversationRef.current !== conversationId) {
            return prev.filter((message) => message.id !== tempId);
          }
          return prev.map((message) =>
            message.id === tempId ? { ...message, failed: true } : message,
          );
        });
        setError(userFacingActionError(uploaded.error, "Upload failed"));
        playSound("error");
        restoreComposer();
        releaseSendLock();
        return;
      }
      uploadedAttachments.push({
        ...uploaded.attachment,
        spoiler: Boolean(item.spoiler),
      });
      if (uploaded.path) uploadedPaths.push(uploaded.path);
    }

    if (!sendStillCurrent()) {
      void removeUploadedAttachments(uploadedPaths);
      setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
      if (content && scopeRef.current !== sendScope) {
        draftsByScopeRef.current.set(sendScope, content);
      }
      restoreComposer();
      releaseSendLock();
      return;
    }

    const first = uploadedAttachments[0] ?? null;
    const supabase = createClient();
    const { data, error: insertError } = await supabase
      .from("dm_messages")
      .insert({
        conversation_id: conversationId,
        user_id: user.id,
        content: text,
        reply_to_id: replySnapshot?.id ?? null,
        attachment_url: first?.url ?? null,
        attachment_type: first?.type ?? null,
        attachments: uploadedAttachments,
      })
      .select("*")
      .single();

    if (!sendStillCurrent()) {
      if (!insertError && data) {
        const [saved] = hydrateMessages(
          dmRowsToMessages([data]),
          [
            {
              id: user.id,
              username: profile?.username ?? "You",
              avatar_url: profile?.avatar_url ?? null,
              status: profile?.status ?? "online",
              status_text: profile?.status_text ?? null,
            },
          ],
        );
        const withReply: ChatMessage = {
          ...(saved ?? optimistic),
          id: data.id,
          optimistic: false,
          failed: false,
          reply_to: replySnapshot
            ? {
                id: replySnapshot.id,
                content: replySnapshot.content,
                user_id: replySnapshot.user_id,
                profiles: replySnapshot.profiles,
              }
            : null,
        };
        setDmMessages((prev) => {
          if (conversationRef.current !== conversationId) {
            return prev.filter((message) => message.id !== tempId);
          }
          const withoutTemp = prev.filter((message) => message.id !== tempId);
          if (withoutTemp.some((message) => message.id === withReply.id)) {
            return withoutTemp;
          }
          return [...withoutTemp, withReply];
        });
        if (text.includes("<@") || content.includes("@")) {
          void supabase.rpc("notify_dm_mentions", {
            p_message_id: (data as { id: string }).id,
            p_conversation_id: conversationId,
            p_author_id: user.id,
            p_content: text,
          });
        }
        if (replyPing && replySnapshot) {
          void supabase.rpc("notify_message_reply", {
            p_message_id: (data as { id: string }).id,
            p_author_id: user.id,
            p_reply_to_id: replySnapshot.id,
            p_content: text,
            p_channel_id: null,
            p_conversation_id: conversationId,
          });
        }
        finishSuccessfulMiniSend(
          userIdRef.current,
          sendScope,
          filesSnapshot,
          draftsByScopeRef.current,
          filesByScopeRef.current,
          repliesByScopeRef.current,
        );
        miniInflightRef.current = null;
      } else {
        setDmMessages((prev) => prev.filter((m) => m.id !== tempId));
        if (content && scopeRef.current !== sendScope) {
          draftsByScopeRef.current.set(sendScope, content);
        }
        restoreComposer();
      }
      releaseSendLock();
      return;
    }

    if (insertError || !data) {
      void removeUploadedAttachments(uploadedPaths);
      setDmMessages((prev) => {
        if (conversationRef.current !== conversationId) {
          return prev.filter((message) => message.id !== tempId);
        }
        return prev.map((message) =>
          message.id === tempId ? { ...message, failed: true } : message,
        );
      });
      const blockedMsg = friendlyBlockDmMessage(insertError?.message);
      if (blockedMsg) setDmBlockedByThem(true);
      setError(
        blockedMsg ??
          userFacingActionError(
            insertError?.message,
            "Failed to send message",
          ),
      );
      playSound("error");
      restoreComposer();
      releaseSendLock();
      return;
    }

    for (const item of filesSnapshot) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    revokeObjectUrls(optimisticMedia.extraUrls);
    miniInflightRef.current = null;
    failedComposerByScopeRef.current.delete(sendScope);
    finishSuccessfulMiniSend(
      userIdRef.current,
      sendScope,
      filesSnapshot,
      draftsByScopeRef.current,
      filesByScopeRef.current,
      repliesByScopeRef.current,
    );

    const [saved] = hydrateMessages(
      dmRowsToMessages([data]),
      [
        {
          id: user.id,
          username: profile?.username ?? "You",
          avatar_url: profile?.avatar_url ?? null,
          status: profile?.status ?? "online",
          status_text: profile?.status_text ?? null,
        },
      ],
    );
    const withReply: ChatMessage = {
      ...(saved ?? optimistic),
      id: data.id,
      optimistic: false,
      failed: false,
      reply_to: replySnapshot
        ? {
            id: replySnapshot.id,
            content: replySnapshot.content,
            user_id: replySnapshot.user_id,
            profiles: replySnapshot.profiles,
          }
        : null,
    };
    setDmMessages((prev) => {
      if (conversationRef.current !== conversationId) {
        return prev.filter((message) => message.id !== tempId);
      }
      const withoutTemp = prev.filter((message) => message.id !== tempId);
      if (withoutTemp.some((message) => message.id === withReply.id)) return withoutTemp;
      return [...withoutTemp, withReply];
    });
    setThreads((prev) =>
      prev
        .map((thread) =>
          thread.id === conversationId
            ? {
                ...thread,
                preview: (
                  previewMissedCallContent(text, {
                    currentUserId: user.id,
                    messageUserId: user.id,
                    isSystem: false,
                  }) ?? ""
                ).slice(0, 120),
                previewAt: data.created_at,
              }
            : thread,
        )
        .sort((a, b) => compareDmThreads(a, b)),
    );

    // DM unread aggregates come from user_dm_reads — no per-message inbox spam.
    playSound("message-send");
    {
      const { error: dmMentionError } = await supabase.rpc("notify_dm_mentions", {
        p_message_id: data.id,
        p_conversation_id: conversationId,
        p_author_id: user.id,
        p_content: text,
      });
      if (dmMentionError) {
        console.warn("notify_dm_mentions", dmMentionError.message);
      }
    }
    if (replyPing && replySnapshot) {
      const { error: dmReplyNotifyError } = await supabase.rpc(
        "notify_message_reply",
        {
          p_message_id: data.id,
          p_author_id: user.id,
          p_reply_to_id: replySnapshot.id,
          p_content: text,
          p_channel_id: null,
          p_conversation_id: conversationId,
        },
      );
      if (dmReplyNotifyError) {
        console.warn("notify_message_reply(dm)", dmReplyNotifyError.message);
      }
    }
    releaseSendLock();
  }

  async function editChannel(messageId: string, content: string) {
    if (viewAsRoleId || previewMode || channelPending) return false;
    if (!canPostInActiveThread || archivedStarterIds.has(messageId)) {
      setError("This thread is archived.");
      return false;
    }
    if (isTimedOut || !canSendMessages) {
      setError(
        isTimedOut
          ? "You are timed out."
          : "You don't have permission to send messages.",
      );
      return false;
    }
    if (!relationListsReady || !inboundReady) {
      setError("Checking conversation…");
      return false;
    }
    const previous = findDisplayedChannelMessage(messageId);
    const previousQuotes = messages
      .filter((message) => message.reply_to_id === messageId)
      .map((message) => ({ id: message.id, reply_to: message.reply_to }));
    if (!isServerOwner && !myPerms.ADMINISTRATOR && activeServer) {
      const automod = await checkServerAutomod(
        activeServer.id,
        [content, displayUserFacingText(content, mentionMaps)].join(" "),
        automodRules,
      );
      if (automod.error) {
        setError("Could not check AutoMod. Try again.");
        return false;
      }
      if (automod.hit) {
        setError(
          automod.keyword
            ? `Message blocked by AutoMod (matched “${automod.keyword}”).`
            : "Message blocked by AutoMod.",
        );
        return false;
      }
    }
    const withEmojis = resolveEmojiShortcodes(
      content,
      customEmojis,
      activeServer?.id,
    );
    const encoded = encodeMentions(withEmojis, {
      users: mentionUsersForEncode(
        visibleMembers
          .filter((member) => !isMessageHidden(member.user_id))
          .map((member) => ({
            id: member.user_id,
            username: member.username,
            nickname: member.nickname,
          })),
      ),
      roles: mentionableRoles.map((role) => ({
        id: role.id,
        name: role.name,
      })),
      channels: visibleChannels
        .filter((channel) => channel.type === "text")
        .map((channel) => ({
          id: channel.id,
          name: channel.name,
        })),
    });
    const nextContent = canMentionEveryone
      ? encoded
      : stripUnauthorizedEveryoneMentions(encoded);
    if (nextContent.length > MESSAGE_MAX) {
      setError(MESSAGE_MAX_REACHED);
      return false;
    }
    const editedAt = new Date().toISOString();
    const applyEdit = (message: ChatMessage) => {
      if (message.id === messageId) {
        return { ...message, content: nextContent, edited_at: editedAt };
      }
      if (message.reply_to_id === messageId && message.reply_to) {
        return {
          ...message,
          reply_to: { ...message.reply_to, content: nextContent },
        };
      }
      return message;
    };
    setMessages((prev) => prev.map(applyEdit));
    setOpenThreadStarter((prev) => (prev ? applyEdit(prev) : prev));
    setSearchExtraHits((prev) => prev.map(applyEdit));
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from("messages")
      .update({ content: nextContent, edited_at: editedAt })
      .eq("id", messageId)
      .select("id");
    if (updateError || !updatedRows?.length) {
      // Only roll back our optimistic edit — don't clobber concurrent realtime updates
      // or resurrect a message deleted while we were editing.
      if (previous) {
        const rollback = (message: ChatMessage) => {
          if (message.id === messageId) {
            if (
              message.content !== nextContent ||
              message.edited_at !== editedAt
            ) {
              return message;
            }
            return {
              ...message,
              content: previous.content,
              edited_at: previous.edited_at,
            };
          }
          const quote = previousQuotes.find((row) => row.id === message.id);
          return quote ? { ...message, reply_to: quote.reply_to } : message;
        };
        setMessages((prev) => prev.map(rollback));
        setOpenThreadStarter((prev) => (prev ? rollback(prev) : prev));
        setSearchExtraHits((prev) => prev.map(rollback));
      }
      setError(updateError?.message ?? "Could not edit that message.");
      return false;
    }
    if (
      user &&
      activeChannelId &&
      contentHasMentionSignal(nextContent)
    ) {
      const { error: editMentionError } = await supabase.rpc(
        "notify_message_mentions",
        {
          p_message_id: messageId,
          p_channel_id: activeChannelId,
          p_author_id: user.id,
          p_content: nextContent,
        },
      );
      if (editMentionError) {
        console.warn("notify_message_mentions(edit)", editMentionError.message);
      }
    }
    return true;
  }

  async function editDm(messageId: string, content: string) {
    if (!relationListsReady || !inboundReady) {
      setError("Checking conversation…");
      return false;
    }
    if (
      dmBlocked ||
      dmIgnored ||
      dmInboundIgnored ||
      (!activeThread?.isGroup &&
        (dmIgnoredByThem !== false || dmBlockedByThem !== false))
    ) {
      setError("This conversation isn't accepting messages.");
      return false;
    }
    const previous = dmMessages.find((message) => message.id === messageId);
    const previousQuotes = dmMessages
      .filter((message) => message.reply_to_id === messageId)
      .map((message) => ({ id: message.id, reply_to: message.reply_to }));
    const nextContent = encodeMentions(
      resolveEmojiShortcodes(content, customEmojis, null),
      {
        users: mentionUsersForEncode(
          (activeThread?.isGroup
            ? (activeThread.participantIds ?? [])
            : activeThread?.otherUserId
              ? [activeThread.otherUserId, user?.id ?? ""]
              : [user?.id ?? ""]
          )
            .filter(Boolean)
            .filter((id) => id === user?.id || !isMessageHidden(id))
            .map((id) => ({
              id,
              username:
                id === user?.id
                  ? (profile?.username ?? "You")
                  : dmUsernamesById[id] ||
                    (id === activeThread?.otherUserId
                      ? activeThread.username
                      : "User"),
              nickname: profileUi?.nicknameFor(id) ?? null,
            })),
        ),
        roles: [],
        channels: [],
      },
    );
    if (nextContent.length > MESSAGE_MAX) {
      setError(MESSAGE_MAX_REACHED);
      return false;
    }
    const editedAt = new Date().toISOString();
    setDmMessages((prev) =>
      prev.map((message) => {
        if (message.id === messageId) {
          return { ...message, content: nextContent, edited_at: editedAt };
        }
        if (message.reply_to_id === messageId && message.reply_to) {
          return {
            ...message,
            reply_to: { ...message.reply_to, content: nextContent },
          };
        }
        return message;
      }),
    );
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from("dm_messages")
      .update({ content: nextContent, edited_at: editedAt })
      .eq("id", messageId)
      .select("id");
    if (updateError || !updatedRows?.length) {
      if (previous) {
        setDmMessages((prev) => {
          const current = prev.find((message) => message.id === messageId);
          if (!current) return prev;
          if (
            current.content !== nextContent ||
            current.edited_at !== editedAt
          ) {
            return prev;
          }
          return prev.map((message) => {
            if (message.id === messageId) {
              return {
                ...message,
                content: previous.content,
                edited_at: previous.edited_at,
              };
            }
            const quote = previousQuotes.find((row) => row.id === message.id);
            return quote
              ? { ...message, reply_to: quote.reply_to }
              : message;
          });
        });
      }
      setError(updateError?.message ?? "Could not edit that message.");
      return false;
    }
    if (user && activeConversationId) {
      const { error: dmMentionError } = await supabase.rpc("notify_dm_mentions", {
        p_message_id: messageId,
        p_conversation_id: activeConversationId,
        p_author_id: user.id,
        p_content: nextContent,
      });
      if (dmMentionError) {
        console.warn("notify_dm_mentions(edit)", dmMentionError.message);
      }
    }
    return true;
  }

  async function deleteChannel(messageId: string) {
    if (viewAsRoleId || previewMode) return;
    if (isTimedOut) {
      setError("You are timed out.");
      return;
    }
    if (!canPostInActiveThread || archivedStarterIds.has(messageId)) {
      setError("This thread is archived.");
      return;
    }
    // Optimistic / failed ghosts never hit the DB — drop locally only.
    if (messageId.startsWith("temp-")) {
      setReplyTo((prev) => (prev?.id === messageId ? null : prev));
      setMessages((prev) => prev.filter((message) => message.id !== messageId));
      setOpenThreadStarter((prev) => (prev?.id === messageId ? null : prev));
      setSearchExtraHits((prev) =>
        prev.filter((message) => message.id !== messageId),
      );
      setPinnedExtra((prev) =>
        prev.filter((message) => message.id !== messageId),
      );
      return;
    }
    const snapshotRow = findDisplayedChannelMessage(messageId);
    const wasLoadedOnMain = messages.some((message) => message.id === messageId);
    const childQuotes = messages
      .filter((message) => message.reply_to_id === messageId)
      .map((message) => ({ id: message.id, reply_to: message.reply_to }));
    messageDeletedAtRef.current.set(messageId, Date.now());
    pinMutatedAtRef.current.set(messageId, Date.now());
    setReplyTo((prev) => (prev?.id === messageId ? null : prev));
    setOpenThreadStarter((prev) => (prev?.id === messageId ? null : prev));
    setSearchExtraHits((prev) =>
      prev.filter((message) => message.id !== messageId),
    );
    setPinnedExtra((prev) =>
      prev.some((message) => message.id === messageId)
        ? prev.filter((message) => message.id !== messageId)
        : prev,
    );
    setMessages((prev) =>
      prev
        .filter((message) => message.id !== messageId)
        .map((message) =>
          message.reply_to_id === messageId
            ? {
                ...message,
                reply_to: {
                  id: messageId,
                  content: "Original message was deleted.",
                  user_id: message.reply_to?.user_id ?? "",
                  profiles: message.reply_to?.profiles ?? null,
                },
              }
            : message,
        ),
    );
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("messages")
      .delete()
      .eq("id", messageId)
      .select("id");
    if (deleteError || !deletedRows?.length) {
      messageDeletedAtRef.current.delete(messageId);
      pinMutatedAtRef.current.delete(messageId);
      setError(deleteError?.message ?? "Could not delete that message.");
      // Restore only if the row is still missing (avoid resurrecting after realtime DELETE).
      if (snapshotRow && messagesChannelRef.current === snapshotRow.channel_id) {
        if (
          openThreadStarterRef.current == null &&
          activeThreadIdRef.current &&
          snapshotRow.id ===
            channelThreads.find((thread) => thread.id === activeThreadIdRef.current)
              ?.starter_message_id
        ) {
          setOpenThreadStarter(snapshotRow);
        }
        if (searchNeedle) {
          setSearchExtraHits((prev) =>
            prev.some((message) => message.id === snapshotRow.id)
              ? prev
              : [snapshotRow, ...prev],
          );
        }
        setMessages((prev) => {
          const restored =
            !wasLoadedOnMain || prev.some((message) => message.id === messageId)
              ? prev
              : [...prev, snapshotRow].sort(
                  (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
                );
          if (childQuotes.length === 0) return restored;
          const quotes = new Map(childQuotes.map((row) => [row.id, row.reply_to]));
          return restored.map((message) =>
            quotes.has(message.id)
              ? { ...message, reply_to: quotes.get(message.id) ?? message.reply_to }
              : message,
          );
        });
        if (snapshotRow.pinned) {
          setPinnedExtra((prev) =>
            prev.some((message) => message.id === snapshotRow.id)
              ? prev
              : [snapshotRow, ...prev],
          );
        }
      }
    }
  }

  async function deleteDm(messageId: string) {
    if (messageId.startsWith("temp-")) {
      setReplyTo((prev) => (prev?.id === messageId ? null : prev));
      setDmMessages((prev) => prev.filter((message) => message.id !== messageId));
      return;
    }
    const snapshotRow = dmMessages.find((message) => message.id === messageId);
    const childQuotes = dmMessages
      .filter((message) => message.reply_to_id === messageId)
      .map((message) => ({ id: message.id, reply_to: message.reply_to }));
    messageDeletedAtRef.current.set(messageId, Date.now());
    pinMutatedAtRef.current.set(messageId, Date.now());
    setReplyTo((prev) => (prev?.id === messageId ? null : prev));
    setPinnedExtra((prev) =>
      prev.some((message) => message.id === messageId)
        ? prev.filter((message) => message.id !== messageId)
        : prev,
    );
    setDmMessages((prev) =>
      prev
        .filter((message) => message.id !== messageId)
        .map((message) =>
          message.reply_to_id === messageId
            ? {
                ...message,
                reply_to: {
                  id: messageId,
                  content: "Original message was deleted.",
                  user_id: message.reply_to?.user_id ?? "",
                  profiles: message.reply_to?.profiles ?? null,
                },
              }
            : message,
        ),
    );
    const supabase = createClient();
    const { data: deletedRows, error: deleteError } = await supabase
      .from("dm_messages")
      .delete()
      .eq("id", messageId)
      .select("id");
    if (deleteError || !deletedRows?.length) {
      messageDeletedAtRef.current.delete(messageId);
      pinMutatedAtRef.current.delete(messageId);
      setError(deleteError?.message ?? "Could not delete that message.");
      if (
        snapshotRow &&
        conversationRef.current === (snapshotRow.channel_id || activeConversationId)
      ) {
        setDmMessages((prev) => {
          const restored = prev.some((message) => message.id === messageId)
            ? prev
            : [...prev, snapshotRow].sort(
                (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
              );
          if (childQuotes.length === 0) return restored;
          const quotes = new Map(childQuotes.map((row) => [row.id, row.reply_to]));
          return restored.map((message) =>
            quotes.has(message.id)
              ? { ...message, reply_to: quotes.get(message.id) ?? message.reply_to }
              : message,
          );
        });
        if (snapshotRow.pinned) {
          setPinnedExtra((prev) =>
            prev.some((message) => message.id === snapshotRow.id)
              ? prev
              : [snapshotRow, ...prev],
          );
        }
      }
    }
  }

  function editLastOwnMessage() {
    if (!user) return;
    const list = searchNeedle
      ? dmMode
        ? visibleDmMessages
        : visibleMessages
      : dmMode
        ? activeConversationId
          ? unblockedDmMessages.filter(
              (message) => message.channel_id === activeConversationId,
            )
          : unblockedDmMessages
        : threadScopedMessages;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const message = list[i];
      if (
        message &&
        message.user_id === user.id &&
        !message.is_system &&
        !message.forwarded_from &&
        message.message_kind !== "poll" &&
        !message.id.startsWith("temp-")
      ) {
        setRequestEditMessageId(message.id);
        return;
      }
    }
  }

  async function toggleReaction(messageId: string, emoji: string) {
    if (viewAsRoleId || previewMode) return;
    if (!dmMode && isTimedOut) {
      setError("You are timed out in this server.");
      return;
    }
    if (
      !dmMode &&
      (!canPostInActiveThread || archivedStarterIds.has(messageId))
    ) {
      setError("This thread is archived.");
      return;
    }
    if (
      dmMode &&
      !activeThread?.isGroup &&
      (dmRelationPending ||
        dmBlocked ||
        dmIgnored ||
        dmInboundIgnored ||
        dmBlockedByThem !== false ||
        dmIgnoredByThem !== false)
    ) {
      setError("This conversation isn't accepting messages.");
      return;
    }
    if (!user || messageId.startsWith("temp-")) return;
    const userId = user.id;
    const existing = reactions.find(
      (reaction) =>
        reaction.message_id === messageId &&
        reaction.user_id === userId &&
        reaction.emoji === emoji,
    );
    // Allow removing your own reaction even if ADD_REACTIONS was later revoked.
    if (!existing && !dmMode && !canAddReactions) {
      setError("You don't have permission to add reactions.");
      return;
    }
    // In-flight optimistic reaction: ignore double-clicks until it resolves.
    if (existing?.id.startsWith("temp-")) return;

    const supabase = createClient();
    if (existing) {
      reactionDeletedAtRef.current.set(existing.id, Date.now());
      reactionMutatedAtRef.current.delete(existing.id);
      setReactions((prev) => prev.filter((reaction) => reaction.id !== existing.id));
      const { data: deletedRows, error: deleteError } = dmMode
        ? await supabase
            .from("dm_message_reactions")
            .delete()
            .eq("id", existing.id)
            .select("id")
        : await supabase
            .from("message_reactions")
            .delete()
            .eq("id", existing.id)
            .select("id");
      if (deleteError || !deletedRows?.length) {
        reactionDeletedAtRef.current.delete(existing.id);
        setReactions((prev) => upsertReaction(prev, existing));
        setError(deleteError?.message ?? "Could not remove that reaction.");
      }
      return;
    }
    const temp: Reaction = {
      id: `temp-${crypto.randomUUID()}`,
      message_id: messageId,
      user_id: userId,
      emoji,
      created_at: new Date().toISOString(),
    };
    reactionMutatedAtRef.current.set(temp.id, Date.now());
    setReactions((prev) => {
      if (
        prev.some(
          (reaction) =>
            reaction.message_id === messageId &&
            reaction.user_id === userId &&
            reaction.emoji === emoji,
        )
      ) {
        return prev;
      }
      return [...prev, temp];
    });
    const insertResult = dmMode
      ? await supabase
          .from("dm_message_reactions")
          .insert({ message_id: messageId, user_id: userId, emoji })
          .select("*")
          .single()
      : await supabase
          .from("message_reactions")
          .insert({ message_id: messageId, user_id: userId, emoji })
          .select("*")
          .single();
    const { data, error: insertError } = insertResult;
    if (insertError || !data) {
      reactionMutatedAtRef.current.delete(temp.id);
      setReactions((prev) => prev.filter((reaction) => reaction.id !== temp.id));
      setError(insertError?.message ?? "Could not add reaction");
      return;
    }
    reactionMutatedAtRef.current.delete(temp.id);
    reactionMutatedAtRef.current.set((data as Reaction).id, Date.now());
    setReactions((prev) =>
      upsertReaction(
        prev.filter((reaction) => reaction.id !== temp.id),
        data as Reaction,
      ),
    );
  }

  async function togglePin(message: ChatMessage) {
    if (viewAsRoleId || previewMode) return;
    if (pane === "server" && isTimedOut) {
      setError("You are timed out in this server.");
      return;
    }
    if (
      dmMode &&
      !activeThread?.isGroup &&
      (dmBlocked ||
        dmIgnored ||
        dmInboundIgnored ||
        dmBlockedByThem !== false ||
        dmIgnoredByThem !== false)
    ) {
      setError("This conversation isn't accepting messages.");
      return;
    }
    if (message.id.startsWith("temp-")) return;
    if (message.is_system) return;
    const next = !message.pinned;
    const isDm = pane === "home" || dmMode;
    const pinScopeChannelId = activeChannelId;
    const pinScopeConversationId = activeConversationId;
    // Discord: channel pins require Manage Messages (DM participants may pin).
    if (!isDm && !canManageMessages && !isServerOwner && !myPerms.ADMINISTRATOR) {
      setError("You don't have permission to pin messages.");
      return;
    }
    if (next && pane === "server" && activeChannelId) {
      const pinnedCount = [
        ...messages.filter((item) => item.pinned && item.channel_id === activeChannelId),
        ...pinnedExtra.filter(
          (item) => item.pinned && item.channel_id === activeChannelId,
        ),
      ].filter(
        (item, index, list) =>
          list.findIndex((other) => other.id === item.id) === index,
      ).length;
      if (pinnedCount >= 250) {
        setError("This channel already has 250 pinned messages.");
        return;
      }
    }
    if (next && isDm && activeConversationId) {
      const pinnedCount = [
        ...dmMessages.filter((item) => item.pinned),
        ...pinnedExtra.filter((item) => item.pinned),
      ].filter(
        (item, index, list) =>
          list.findIndex((other) => other.id === item.id) === index,
      ).length;
      if (pinnedCount >= 250) {
        setError("This conversation already has 250 pinned messages.");
        return;
      }
    }
    pinMutatedAtRef.current.set(message.id, Date.now());
    const pinGen = (pinToggleGenRef.current.get(message.id) ?? 0) + 1;
    pinToggleGenRef.current.set(message.id, pinGen);
    if (isDm) {
      setDmMessages((prev) =>
        prev.map((item) => (item.id === message.id ? { ...item, pinned: next } : item)),
      );
    } else {
      setMessages((prev) =>
        prev.map((item) => (item.id === message.id ? { ...item, pinned: next } : item)),
      );
      setOpenThreadStarter((prev) =>
        prev?.id === message.id ? { ...prev, pinned: next } : prev,
      );
      setSearchExtraHits((prev) =>
        prev.map((item) => (item.id === message.id ? { ...item, pinned: next } : item)),
      );
    }
    setPinnedExtra((prev) => {
      const updated = prev.map((item) =>
        item.id === message.id ? { ...item, pinned: next } : item,
      );
      if (next && !updated.some((item) => item.id === message.id)) {
        return [{ ...message, pinned: true }, ...updated];
      }
      return updated.filter((item) => item.pinned);
    });
    const supabase = createClient();
    const { data: updatedRows, error: updateError } = await supabase
      .from(isDm ? "dm_messages" : "messages")
      .update({ pinned: next })
      .eq("id", message.id)
      .select("id, pinned");
    if (pinToggleGenRef.current.get(message.id) !== pinGen) return;
    if (updateError || !updatedRows?.length) {
      const stillOnPinScope = isDm
        ? conversationRef.current === pinScopeConversationId
        : activeChannelRef.current === pinScopeChannelId;
      if (stillOnPinScope) {
        pinMutatedAtRef.current.set(message.id, Date.now());
        if (isDm) {
          setDmMessages((prev) =>
            prev.map((item) =>
              item.id === message.id ? { ...item, pinned: message.pinned } : item,
            ),
          );
        } else {
          setMessages((prev) =>
            prev.map((item) =>
              item.id === message.id ? { ...item, pinned: message.pinned } : item,
            ),
          );
          setOpenThreadStarter((prev) =>
            prev?.id === message.id ? { ...prev, pinned: message.pinned } : prev,
          );
          setSearchExtraHits((prev) =>
            prev.map((item) =>
              item.id === message.id ? { ...item, pinned: message.pinned } : item,
            ),
          );
        }
        setPinnedExtra((prev) => {
          const updated = prev.map((item) =>
            item.id === message.id ? { ...item, pinned: message.pinned } : item,
          );
          if (message.pinned && !updated.some((item) => item.id === message.id)) {
            return [{ ...message, pinned: true }, ...updated];
          }
          return updated.filter((item) => item.pinned);
        });
      }
      setError(updateError?.message ?? "Could not update that pin.");
      return;
    }
    const serverPinned = updatedRows[0]?.pinned;
    if (typeof serverPinned === "boolean" && serverPinned !== next) {
      if (isDm) {
        setDmMessages((prev) =>
          prev.map((item) =>
            item.id === message.id ? { ...item, pinned: serverPinned } : item,
          ),
        );
      } else {
        setMessages((prev) =>
          prev.map((item) =>
            item.id === message.id ? { ...item, pinned: serverPinned } : item,
          ),
        );
        setOpenThreadStarter((prev) =>
          prev?.id === message.id ? { ...prev, pinned: serverPinned } : prev,
        );
        setSearchExtraHits((prev) =>
          prev.map((item) =>
            item.id === message.id ? { ...item, pinned: serverPinned } : item,
          ),
        );
      }
    }
    // Discord: system notice when pinning (not itself pinnable).
    if (next && pane === "server" && activeChannelId && user) {
      const pinThreadId = message.thread_id ?? null;
      const notice = pinThreadId
        ? `${profile?.username ?? "Someone"} pinned a message to this thread.`
        : `${profile?.username ?? "Someone"} pinned a message to this channel.`;
      const pinChannelId = activeChannelId;
      const { data: systemRow, error: noticeError } = await supabase
        .from("messages")
        .insert({
          channel_id: pinChannelId,
          thread_id: pinThreadId,
          user_id: user.id,
          content: notice,
          is_system: true,
          message_kind: "default",
          pinned: false,
        })
        .select("*")
        .single();
      if (noticeError) {
        setError(noticeError.message);
      }
      if (systemRow && activeChannelRef.current === pinChannelId) {
        setMessages((prev) =>
          prev.some((m) => m.id === systemRow.id)
            ? prev
            : [
                ...prev,
                {
                  ...systemRow,
                  profiles: {
                    username: profile?.username ?? "System",
                    avatar_url: profile?.avatar_url ?? null,
                  },
                  reply_to: null,
                },
              ],
        );
      }
    }
  }

  async function markMessageUnread(message: ChatMessage) {
    if (viewAsRoleId || previewMode) return;
    if (!user || pane !== "server" || !activeChannelId) return;
    // Thread replies do not count toward channel unread.
    if (message.thread_id) return;
    const at = new Date(Date.parse(message.created_at) - 1).toISOString();
    const previousAt = readAtRef.current[activeChannelId] ?? null;
    suppressAutoMarkRef.current[activeChannelId] = true;
    unreadFeedRef.current?.cancelChannelRead(activeChannelId);
    channelReadRewindInflightRef.current[activeChannelId] =
      (channelReadRewindInflightRef.current[activeChannelId] ?? 0) + 1;
    readWriteAtRef.current[activeChannelId] = Date.now();
    readAtRef.current = { ...readAtRef.current, [activeChannelId]: at };
    setReadAt((prev) => ({ ...prev, [activeChannelId]: at }));
    setDividerFloor({ key: `channel:${activeChannelId}`, at });
    setShowUnreadDivider(true);
    const saveError = await enqueueChannelReadWrite(activeChannelId, () =>
      saveChannelRead(user.id, activeChannelId, at, { rewind: true }),
    );
    channelReadRewindInflightRef.current[activeChannelId] = Math.max(
      0,
      (channelReadRewindInflightRef.current[activeChannelId] ?? 1) - 1,
    );
    readWriteAtRef.current[activeChannelId] = Date.now();
    if (saveError) {
      if (previousAt) {
        readAtRef.current = { ...readAtRef.current, [activeChannelId]: previousAt };
        setReadAt((prev) => ({ ...prev, [activeChannelId]: previousAt }));
      } else {
        const nextRef = { ...readAtRef.current };
        delete nextRef[activeChannelId];
        readAtRef.current = nextRef;
        setReadAt((prev) => {
          const next = { ...prev };
          delete next[activeChannelId];
          return next;
        });
      }
      suppressAutoMarkRef.current[activeChannelId] = false;
      void unreadFeedRef.current?.refresh();
      setError("Could not mark as unread.");
      return;
    }
    // Do not call markChannelRead / type:"channel" — those wipe bell rows.
    // channel-unread backdates cursors on other tabs without clearing notifs.
    publishReadSync({
      type: "channel-unread",
      channelId: activeChannelId,
      at,
    });
    void unreadFeedRef.current?.refresh();
    setToast("Marked as unread");
  }

  function copyMessageLink(message: ChatMessage) {
    if (!activeServerId) return;
    const base = `${window.location.origin}${messengerChannelPath(activeServerId, message.channel_id)}`;
    const params = new URLSearchParams();
    params.set("msg", message.id);
    if (message.thread_id) params.set("thread", message.thread_id);
    const url = `${base}?${params.toString()}`;
    void navigator.clipboard.writeText(url);
    setToast("Message link copied");
  }

  const creatingThreadRef = useRef(false);

  async function createThreadFromMessage(message: ChatMessage) {
    if (previewMode) return;
    if (!user || !activeServer || !activeChannelId) return;
    if (creatingThreadRef.current) return;
    const existing = channelThreads.find(
      (thread) => thread.starter_message_id === message.id,
    );
    if (existing) {
      setActiveThreadId(existing.id);
      persistMiniThreadParam(existing.id);
      return;
    }
    if (viewAsRoleId) return;
    if (isTimedOut) {
      setError("You are timed out in this server.");
      return;
    }
    if (!canSendMessages) {
      setError("You don't have permission to send messages.");
      return;
    }
    creatingThreadRef.current = true;
    try {
      const supabase = createClient();
      const { data: existingAll } = await supabase.rpc("list_channel_threads", {
        p_server_id: activeServer.id,
      });
      const archivedOrLive = (existingAll ?? []).find(
        (thread) => thread.starter_message_id === message.id,
      );
      if (archivedOrLive) {
        channelThreadsRequest.current += 1;
        setChannelThreads(existingAll ?? []);
        setActiveThreadId(archivedOrLive.id);
        persistMiniThreadParam(archivedOrLive.id);
        return;
      }
      const name =
        redactSpoilers(
          displayUserFacingText(message.content, mentionMaps),
        ).trim().slice(0, 80) ||
        `thread-${message.id.slice(0, 6)}`;
      if (!isServerOwner && !myPerms.ADMINISTRATOR && activeServer) {
        const automod = await checkServerAutomod(
          activeServer.id,
          name,
          automodRules,
        );
        if (automod.error) {
          setError("Could not check AutoMod. Try again.");
          return;
        }
        if (automod.hit) {
          setError(
            automod.keyword
              ? `Thread name blocked by AutoMod (matched “${automod.keyword}”).`
              : "Thread name blocked by AutoMod.",
          );
          return;
        }
      }
      const { error: insertError } = await supabase.from("channel_threads").insert({
        channel_id: activeChannelId,
        server_id: activeServer.id,
        starter_message_id: message.id,
        name,
        creator_id: user.id,
      });
      if (insertError && insertError.code !== "23505") {
        setError(insertError.message ?? "Could not create thread.");
        return;
      }
      const { data, error: listError } = await supabase.rpc("list_channel_threads", {
        p_server_id: activeServer.id,
      });
      if (listError) {
        setError(listError.message);
        return;
      }
      channelThreadsRequest.current += 1;
      setChannelThreads(data ?? []);
      const created = (data ?? []).find(
        (thread) => thread.starter_message_id === message.id,
      );
      if (created) {
        setActiveThreadId(created.id);
        persistMiniThreadParam(created.id);
      }
      else if (insertError?.code === "23505") {
        setError("Could not open that thread.");
        return;
      }
      if (!insertError) setToast(`Thread “${name}” created`);
    } finally {
      creatingThreadRef.current = false;
    }
  }

  function canManageThread(
    thread: import("@/components/messenger/types").ChannelThread | null,
  ) {
    if (!thread || !user || previewMode || viewAsRoleId || isTimedOut) return false;
    return (
      thread.creator_id === user.id ||
      canManageMessages ||
      isServerOwner ||
      !!myPerms.ADMINISTRATOR
    );
  }

  async function reloadChannelThreads() {
    if (!activeServer) return;
    const { data, error: listError } = await createClient().rpc(
      "list_channel_threads",
      { p_server_id: activeServer.id },
    );
    if (listError) {
      setError(listError.message);
      return;
    }
    channelThreadsRequest.current += 1;
    setChannelThreads(data ?? []);
  }

  async function renameActiveThread() {
    const thread = activeThreadMeta;
    if (!canManageThread(thread) || !thread) return;
    const next = window.prompt("Thread name", thread.name)?.trim() ?? "";
    if (!next || next === thread.name) return;
    if (next.length > 100) {
      setError("Thread name must be 100 characters or fewer.");
      return;
    }
    if (!isServerOwner && !myPerms.ADMINISTRATOR && activeServer) {
      const automod = await checkServerAutomod(
        activeServer.id,
        next,
        automodRules,
      );
      if (automod.error) {
        setError("Could not check AutoMod. Try again.");
        return;
      }
      if (automod.hit) {
        setError(
          automod.keyword
            ? `Thread name blocked by AutoMod (matched “${automod.keyword}”).`
            : "Thread name blocked by AutoMod.",
        );
        return;
      }
    }
    const { data, error: updateError } = await createClient()
      .from("channel_threads")
      .update({ name: next })
      .eq("id", thread.id)
      .select("id");
    if (updateError) {
      setError(updateError.message);
      return;
    }
    if (!data?.length) {
      setError("Could not rename that thread.");
      return;
    }
    await reloadChannelThreads();
  }

  async function setActiveThreadArchived(archived: boolean) {
    const thread = activeThreadMeta;
    if (!canManageThread(thread) || !thread) return;
    const { data, error: updateError } = await createClient()
      .from("channel_threads")
      .update({ archived })
      .eq("id", thread.id)
      .select("id");
    if (updateError) {
      setError(updateError.message);
      return;
    }
    if (!data?.length) {
      setError(archived ? "Could not archive that thread." : "Could not unarchive that thread.");
      return;
    }
    await reloadChannelThreads();
  }

  const forwardingRef = useRef(false);

  async function forwardToTarget(target: {
    kind: "channel" | "dm";
    id: string;
    serverId?: string;
  }) {
    if (viewAsRoleId || previewMode) return;
    if (pane === "server" && isTimedOut) {
      setError("You are timed out in this server.");
      return;
    }
    if (!user || !forwardMessage || forwardingRef.current) return;
    forwardingRef.current = true;
    try {
      const supabase = createClient();
      if (target.kind === "channel") {
        const { data: allowed, error: listError } = await supabase.rpc(
          "list_forward_channels",
          {
            p_require_attach: attachmentsFromMessage(forwardMessage).length > 0,
          },
        );
        if (
          listError ||
          !(allowed ?? []).some((row) => row.id === target.id)
        ) {
          setError("You can't forward to that channel.");
          setToast("Could not forward message to channel.");
          return;
        }
      }
      const media = attachmentsFromMessage(forwardMessage);
      const content =
        forwardMessage.content ||
        (media.length > 0 ? "(forwarded attachment)" : "");
      const first = media[0] ?? null;
      const forwardedFrom = {
        from: forwardMessage.profiles?.username ?? "unknown",
        messageId: forwardMessage.id,
        userId: forwardMessage.user_id,
      };
      if (target.kind === "channel") {
        const { error: insertError } = await supabase.from("messages").insert({
          channel_id: target.id,
          user_id: user.id,
          content,
          message_kind: "default",
          forwarded_from: forwardedFrom,
          attachments: media,
          attachment_url: first?.url ?? null,
          attachment_type: first?.type ?? null,
        });
        if (insertError) {
          setForwardMessage(null);
          setError(insertError.message);
          setToast("Could not forward message to channel.");
          return;
        }
        setToast("Message forwarded");
        setForwardMessage(null);
        if (target.serverId) {
          navigate(messengerChannelPath(target.serverId, target.id));
        }
        return;
      }
      const { error: insertError } = await supabase.from("dm_messages").insert({
        conversation_id: target.id,
        user_id: user.id,
        content,
        forwarded_from: forwardedFrom,
        attachments: media,
        attachment_url: first?.url ?? null,
        attachment_type: first?.type ?? null,
      });
      if (insertError) {
        setForwardMessage(null);
        setError(insertError.message);
        setToast("Could not forward message to DM.");
        return;
      }
      setToast("Message forwarded");
      setForwardMessage(null);
      navigate(messengerDmPath(target.id));
    } finally {
      forwardingRef.current = false;
    }
  }

  async function postPoll(poll: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }): Promise<boolean> {
    if (!user || !activeChannelId || !canSendMessages || channelPending) return false;
    if (viewAsRoleId) {
      setError("Exit role preview to send messages.");
      return false;
    }
    if (isTimedOut) {
      setError(
        timedOutUntilLabel
          ? `You are timed out until ${timedOutUntilLabel}.`
          : "You are timed out.",
      );
      return false;
    }
    if (!canPostInActiveThread) {
      setError("This thread is archived.");
      return false;
    }
    const slowmode = activeChannel?.slowmode_seconds ?? 0;
    if (slowmode > 0 && !canBypassSlowmode) {
      const last = lastChannelSendAt.current[activeChannelId] ?? 0;
      const waitMs = slowmode * 1000 - (Date.now() - last);
      if (waitMs > 0) {
        setError(
          `Slowmode is on — wait ${Math.ceil(waitMs / 1000)}s before sending again.`,
        );
        return false;
      }
    }
    const channelId = activeChannelId;
    const supabase = createClient();
    const mentionMaps = {
      users: mentionUsersForEncode(
        visibleMembers
          .filter((member) => !isMessageHidden(member.user_id))
          .map((member) => ({
            id: member.user_id,
            username: member.username,
            nickname: member.nickname,
          })),
      ),
      roles: mentionableRoles.map((role) => ({
        id: role.id,
        name: role.name,
      })),
      channels: visibleChannels
        .filter((channel) => channel.type === "text")
        .map((channel) => ({
          id: channel.id,
          name: channel.name,
        })),
    };
    const encodePollText = (value: string) => {
      const withEmojis = resolveEmojiShortcodes(
        value,
        customEmojis,
        activeServer?.id,
      );
      const encoded = encodeMentions(withEmojis, mentionMaps);
      return canMentionEveryone
        ? encoded
        : stripUnauthorizedEveryoneMentions(encoded);
    };
    const encodedPoll = {
      question: encodePollText(poll.question),
      options: poll.options.map((option) => encodePollText(option)),
      allowMultiple: poll.allowMultiple,
    };
    if (
      encodedPoll.question.length > 300 ||
      encodedPoll.options.some((option) => option.length > 100)
    ) {
      setError("Poll text is too long after mentions are encoded.");
      return false;
    }
    const encodedOptions: string[] = [];
    const encodedSeen = new Set<string>();
    for (const option of encodedPoll.options) {
      const trimmed = option.trim();
      const key = normalizeAutomodText(trimmed).trim();
      if (!trimmed || !key || encodedSeen.has(key)) continue;
      encodedSeen.add(key);
      encodedOptions.push(trimmed);
    }
    if (!encodedPoll.question.trim() || encodedOptions.length < 2) {
      setError("Add at least two different options.");
      return false;
    }
    encodedPoll.options = encodedOptions;
    if (!isServerOwner && !myPerms.ADMINISTRATOR && activeServer) {
      const automod = await checkServerAutomod(
        activeServer.id,
        [
          poll.question,
          ...poll.options,
          encodedPoll.question,
          ...encodedPoll.options,
        ].join(" "),
        automodRules,
      );
      if (automod.error) {
        setError("Could not check AutoMod. Try again.");
        return false;
      }
      if (automod.hit) {
        setError(
          automod.keyword
            ? `Message blocked by AutoMod (matched “${automod.keyword}”).`
            : "Message blocked by AutoMod.",
        );
        return false;
      }
    }
    if (slowmode > 0 && !canBypassSlowmode) {
      lastChannelSendAt.current[channelId] = Date.now();
    }
    const { data, error: insertError } = await supabase
      .from("messages")
      .insert({
        channel_id: channelId,
        user_id: user.id,
        content: encodedPoll.question,
        message_kind: "poll",
        poll: encodedPoll,
        thread_id: activeThreadId,
      })
      .select("*")
      .single();
    if (insertError || !data) {
      delete lastChannelSendAt.current[channelId];
      setError(insertError?.message ?? "Could not create poll.");
      return false;
    }
    lastChannelSendAt.current[channelId] = Date.now();
    if (/^\/poll$/i.test(draftRef.current.trim())) setDraft("");
    if (activeChannelRef.current === channelId) {
      setMessages((prev) =>
        prev.some((m) => m.id === data.id)
          ? prev
          : [
              ...prev,
              {
                ...data,
                profiles: {
                  username: profile?.username ?? "You",
                  avatar_url: profile?.avatar_url ?? null,
                },
                reply_to: null,
              },
            ],
      );
      setPollVotesByMessage((prev) =>
        data.id in prev ? prev : { ...prev, [data.id]: [] },
      );
    }
    const mentionBody = [
      encodedPoll.question,
      ...encodedPoll.options,
    ].join(" ");
    if (mentionBody.includes("<@") || mentionBody.includes("@")) {
      void supabase.rpc("notify_message_mentions", {
        p_message_id: data.id,
        p_channel_id: channelId,
        p_author_id: user.id,
        p_content: mentionBody,
      });
    }
    return true;
  }

  async function votePoll(messageId: string, optionIndex: number) {
    if (!(messageId in pollVotesByMessage)) return;
    if (user) {
      voteMutatedAtRef.current.set(`${messageId}:${user.id}`, Date.now());
    }
    if (viewAsRoleId || previewMode) {
      if (user) voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
      return;
    }
    if (
      !dmMode &&
      (!canPostInActiveThread || archivedStarterIds.has(messageId))
    ) {
      if (user) voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
      setError("This thread is archived.");
      return;
    }
    if (!user) return;
    if (pane === "server" && (isTimedOut || !canSendMessages)) {
      voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
      setError(
        isTimedOut
          ? "You are timed out in this server."
          : "You don't have permission to vote in this channel.",
      );
      return;
    }
    const pollMessage = findDisplayedChannelMessage(messageId);
    const allowMultiple = pollAllowsMultiple(pollMessage?.poll);
    const supabase = createClient();
    const existing = pollVotesByMessage[messageId] ?? [];
    const mine = existing.filter((vote) => vote.user_id === user.id);
    const alreadyOnOption = mine.some(
      (vote) => vote.option_index === optionIndex,
    );
    const previous = existing;

    if (allowMultiple) {
      if (alreadyOnOption) {
        setPollVotesByMessage((prev) => ({
          ...prev,
          [messageId]: existing.filter(
            (vote) =>
              !(
                vote.user_id === user.id &&
                vote.option_index === optionIndex
              ),
          ),
        }));
        const { data: deletedVotes, error: deleteError } = await supabase
          .from("poll_votes")
          .delete()
          .eq("message_id", messageId)
          .eq("user_id", user.id)
          .eq("option_index", optionIndex)
          .select("option_index");
        if (deleteError || !deletedVotes?.length) {
          voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
          setPollVotesByMessage((prev) => ({ ...prev, [messageId]: previous }));
          setError(deleteError?.message ?? "Could not update that vote.");
        }
        return;
      }
      setPollVotesByMessage((prev) => ({
        ...prev,
        [messageId]: [
          ...existing,
          { user_id: user.id, option_index: optionIndex },
        ],
      }));
      const { error: insertError } = await supabase.from("poll_votes").insert({
        message_id: messageId,
        user_id: user.id,
        option_index: optionIndex,
      });
      if (insertError) {
        voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
        setPollVotesByMessage((prev) => ({ ...prev, [messageId]: previous }));
        setError(insertError.message);
      }
      return;
    }

    if (alreadyOnOption) {
      setPollVotesByMessage((prev) => ({
        ...prev,
        [messageId]: existing.filter((vote) => vote.user_id !== user.id),
      }));
      const { data: deletedVotes, error: deleteError } = await supabase
        .from("poll_votes")
        .delete()
        .eq("message_id", messageId)
        .eq("user_id", user.id)
        .select("option_index");
      if (deleteError || !deletedVotes?.length) {
        voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
        setPollVotesByMessage((prev) => ({ ...prev, [messageId]: previous }));
        setError(deleteError?.message ?? "Could not update that vote.");
      }
      return;
    }

    setPollVotesByMessage((prev) => {
      const without = (prev[messageId] ?? []).filter(
        (vote) => vote.user_id !== user.id,
      );
      return {
        ...prev,
        [messageId]: [
          ...without,
          { user_id: user.id, option_index: optionIndex },
        ],
      };
    });
    const { error: insertError } = await supabase.from("poll_votes").insert({
      message_id: messageId,
      user_id: user.id,
      option_index: optionIndex,
    });
    const alreadyVoted =
      !!insertError && /duplicate|unique/i.test(insertError.message);
    // Single-choice: replace any other option the user had.
    if (!insertError || alreadyVoted) {
      await supabase
        .from("poll_votes")
        .delete()
        .eq("message_id", messageId)
        .eq("user_id", user.id)
        .neq("option_index", optionIndex);
    }
    if (insertError && !alreadyVoted) {
      voteMutatedAtRef.current.delete(`${messageId}:${user.id}`);
      setPollVotesByMessage((prev) => ({ ...prev, [messageId]: previous }));
      setError(insertError.message);
    }
  }

  async function leaveServer() {
    if (!user || !activeServer) return;
    if (viewAsRoleId) {
      setError("Leave is off while previewing as a role.");
      setLeaveOpen(false);
      return;
    }
    if (activeServer.owner_id === user.id) {
      setError("Owners can't leave their server yet.");
      setLeaveOpen(false);
      return;
    }
    // Tear down LiveKit immediately — do not wait for membership DELETE realtime.
    if (voice.connection?.serverId === activeServer.id) {
      await voice.leaveVoice();
    }
    const supabase = createClient();
    const { data: deletedMembers, error: deleteError } = await supabase
      .from("server_members")
      .delete()
      .eq("server_id", activeServer.id)
      .eq("user_id", user.id)
      .select("user_id");
    if (deleteError || !deletedMembers?.length) {
      setError(deleteError?.message ?? "Could not leave that server.");
      return;
    }
    await supabase
      .from("voice_states")
      .delete()
      .eq("user_id", user.id)
      .eq("server_id", activeServer.id);
    setLeaveOpen(false);
    setToast(`Left ${activeServer.name}`);
    leftServerIdsRef.current.add(activeServer.id);
    membershipEpochRef.current += 1;
    serversRequest.current += 1;
    navigate(messengerHomePath());
    void loadServers();
  }

  function openInvite() {
    if (channelPending) return;
    if (isTimedOut) {
      setError("You are timed out.");
      return;
    }
    if (!canCreateInvites) {
      setError("You don't have permission to create invites.");
      return;
    }
    setInviteOpen(true);
  }

  function openSettings(tab: SettingsTab = "overview") {
    if (channelPending) return;
    if (!canOpenServerSettings) {
      setError("You don't have permission to open server settings.");
      return;
    }
    // Land on a tab the viewer can actually use.
    let next = tab;
    if (tab === "overview" && !(isServerOwner || canManageServer || myPerms.ADMINISTRATOR)) {
      if (canManageChannels) next = "channels";
      else if (canManageRoles) next = "roles";
      else if (canKickMembers || canManageRoles) next = "members";
      else if (canManageEmojis) next = "emojis";
      else if (canCreateServerInvites) next = "invites";
    }
    setSettingsTab(next);
    setSettingsServerId(activeServerId);
    setSettingsOpen(true);
  }

  // Don't retarget settings to another server mid-edit — close instead.
  useEffect(() => {
    if (!settingsOpen || !settingsServerId) return;
    if (activeServerId !== settingsServerId) {
      setSettingsOpen(false);
      setSettingsServerId(null);
    }
  }, [activeServerId, settingsOpen, settingsServerId]);

  async function chooseFiles(
    files: File[],
    scope = scopeRef.current,
    opts?: { fromPendingPick?: boolean },
  ) {
    if (files.length === 0) return;
    if (
      !opts?.fromPendingPick &&
      sendingRef.current &&
      scope === scopeRef.current
    ) {
      return;
    }
    const run = chooseFilesChainRef.current.then(() =>
      chooseFilesNow(files, scope),
    );
    chooseFilesChainRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  async function chooseFilesNow(files: File[], startScope = scopeRef.current) {
    if (files.length === 0) return;
    setError(null);
    const currentCount =
      scopeRef.current === startScope
        ? pendingFilesRef.current.length
        : (filesByScopeRef.current.get(startScope)?.length ?? 0);
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - currentCount;
    if (remaining <= 0) {
      setError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);
      return;
    }
    const selected = files.slice(0, remaining);
    if (files.length > remaining) {
      setError(`Only ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
    }
    const next: PendingAttachment[] = [];
    for (const file of selected) {
      // SVG / exotic image/* are not safe inline previews — treat as file chips only
      // after size checks; never create blob preview for non-raster images.
      if (file.size > MAX_ATTACHMENT_BYTES && !file.type.startsWith("image/")) {
        setError(`"${file.name}" is too large (max 25 MB).`);
        continue;
      }
      const fitted = await fitImageToMaxBytes(file, MESSAGE_ATTACHMENT_MAX_BYTES, {
        maxEdge: 4096,
      });
      if (fitted.error) {
        setError(fitted.error);
        continue;
      }
      const ready = fitted.file;
      if (ready.size > MAX_ATTACHMENT_BYTES) {
        setError(`"${file.name}" is too large (max 25 MB).`);
        continue;
      }
      const inlinePreview = isImageMime(ready.type);
      next.push({
        id: crypto.randomUUID(),
        file: ready,
        previewUrl: inlinePreview ? URL.createObjectURL(ready) : null,
        spoiler: false,
      });
    }
    if (next.length === 0) return;
    if (scopeRef.current !== startScope || !shellMountedRef.current) {
      if (userIdRef.current && !shellMountedRef.current) {
        mergeLateMiniPickIntoCache(
          userIdRef.current,
          startScope,
          next,
          draftsByScopeRef.current,
          filesByScopeRef.current,
          repliesByScopeRef.current,
        );
        return;
      }
      const stored = filesByScopeRef.current.get(startScope) ?? [];
      const room = MAX_ATTACHMENTS_PER_MESSAGE - stored.length;
      const keep = next.slice(0, Math.max(0, room));
      for (const item of next.slice(keep.length)) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      if (userIdRef.current) {
        const liveFiles = filesByScopeRef.current.get(startScope) ?? stored;
        const liveRoom = MAX_ATTACHMENTS_PER_MESSAGE - liveFiles.length;
        const liveKeep = next.slice(0, Math.max(0, liveRoom));
        for (const item of next.slice(liveKeep.length)) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
        const nextFiles = new Map(filesByScopeRef.current);
        if (liveKeep.length > 0) {
          nextFiles.set(startScope, [...liveFiles, ...liveKeep]);
        }
        filesByScopeRef.current = nextFiles;
        writeMiniComposerCache(userIdRef.current, {
          drafts: new Map(draftsByScopeRef.current),
          files: nextFiles,
          replies: new Map(repliesByScopeRef.current),
        });
      } else if (keep.length > 0) {
        filesByScopeRef.current.set(startScope, [...stored, ...keep]);
      }
      return;
    }
    setPendingFiles((prev) => {
      const room = MAX_ATTACHMENTS_PER_MESSAGE - prev.length;
      const keep = next.slice(0, Math.max(0, room));
      for (const item of next.slice(keep.length)) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      const merged = keep.length ? [...prev, ...keep] : prev;
      pendingFilesRef.current = merged;
      return merged;
    });
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function togglePendingFileSpoiler(id: string) {
    setPendingFiles((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, spoiler: !item.spoiler } : item,
      ),
    );
  }

  async function pickGif(gif: GifResult) {
    const startScope = scopeRef.current;
    if (sendingRef.current) return;
    setError(null);
    if (pendingFilesRef.current.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      setError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);
      return;
    }
    const run = (async () => {
      try {
        // gif.url is already a first-party /api/m/:id proxy (no giphy host in browser).
        const res = await fetch(gif.url, { credentials: "same-origin" });
        if (!res.ok) throw new Error("Could not download GIF");
        const blob = await res.blob();
        const safeTitle = (gif.title || "gif")
          .replace(/[^\w\-]+/g, "_")
          .slice(0, 40);
        const mime = blob.type.startsWith("image/") ? blob.type : "image/gif";
        const ext = mime.includes("webp") ? "webp" : "gif";
        const file = new File([blob], `${safeTitle || "gif"}.${ext}`, {
          type: mime,
        });
        await chooseFiles([file], startScope, { fromPendingPick: true });
      } catch {
        if (scopeRef.current === startScope) setError("Could not add that GIF.");
      }
    })();
    pendingPickRef.current = pendingPickRef.current.then(
      () => run,
      () => run,
    ).then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  async function pickSticker(sticker: { id: string; name: string; url: string }) {
    const startScope = scopeRef.current;
    if (sendingRef.current) return;
    setError(null);
    if (pendingFilesRef.current.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      setError(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);
      return;
    }
    const run = (async () => {
      try {
        const res = await fetch(serverAssetSrc(sticker.url));
        if (!res.ok) throw new Error("Could not download sticker");
        const blob = await res.blob();
        const mime = blob.type.startsWith("image/") ? blob.type : "image/png";
        const ext = mime.includes("gif")
          ? "gif"
          : mime.includes("webp")
            ? "webp"
            : "png";
        const file = new File([blob], `${sticker.name || "sticker"}.${ext}`, {
          type: mime,
        });
        await chooseFiles([file], startScope, { fromPendingPick: true });
      } catch {
        if (scopeRef.current === startScope) {
          setError("Could not add that sticker.");
        }
      }
    })();
    pendingPickRef.current = pendingPickRef.current.then(
      () => run,
      () => run,
    ).then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  const waitingForChannel =
    !needsSignIn &&
    (channelPending ||
      (pane === "server" &&
        !visibleActiveChannel &&
        (visibleChannels.length > 0 || !canViewActiveChannel)));
  const headerTitle = dmMode
    ? (activeThread
        ? dmRelationPending
          ? "Direct Message"
          : activeThread.isGroup
            ? activeThread.groupName?.trim() || activeThread.username || "Group DM"
            : profileUi?.nicknameFor(activeThread.otherUserId) ||
              activeThread.username
        : "Direct Message")
    : homeEmpty
      ? "Direct Messages"
      : visibleActiveChannel?.name ??
        (waitingForChannel || (pane === "server" && loadingServers)
          ? "Loading…"
          : "No channel");
  const headerIcon = dmMode || homeEmpty ? (
    <MessagesSquare className="h-5 w-5 text-[var(--ms-text-muted)]" strokeWidth={1.75} />
  ) : visibleActiveChannel?.type === "voice" ? (
    <Volume2 className="h-5 w-5 text-[var(--ms-text-muted)]" strokeWidth={1.75} />
  ) : (
    <Hash className="h-5 w-5 text-[var(--ms-text-muted)]" strokeWidth={2.25} />
  );

  const speakingUserIds = useMemo(() => {
    const occupants = new Set(visibleVoiceStates.map((state) => state.user_id));
    const next = new Set<string>();
    for (const state of visibleVoiceStates) {
      if (state.speaking && !state.muted && occupants.has(state.user_id)) {
        next.add(state.user_id);
      }
    }
    const mutedOccupants = new Set(
      visibleVoiceStates
        .filter((state) => state.muted)
        .map((state) => state.user_id),
    );
    for (const id of voice.speakingUserIds) {
      if (occupants.has(id) && !mutedOccupants.has(id)) next.add(id);
    }
    if (
      user &&
      voice.selfSpeaking &&
      occupants.has(user.id) &&
      !mutedOccupants.has(user.id)
    ) {
      next.add(user.id);
    }
    return next;
  }, [
    visibleVoiceStates,
    user,
    voice.selfSpeaking,
    voice.speakingUserIds,
  ]);

  const memberUserIds = useMemo(
    () => members.map((member) => member.user_id),
    [members],
  );

  const deviceProps = {
    inputDeviceId: voice.inputDeviceId,
    outputDeviceId: voice.outputDeviceId,
    inputs: voice.inputs,
    outputs: voice.outputs,
    onInputDeviceChange: voice.setInputDeviceId,
    onOutputDeviceChange: voice.setOutputDeviceId,
    inputVolume: voice.inputVolume,
    outputVolume: voice.outputVolume,
    onInputVolumeChange: voice.setInputVolume,
    onOutputVolumeChange: voice.setOutputVolume,
    onOpenDeviceMenus: voice.refreshDevices,
    micLevel: voice.micLevel,
    micError: voice.micError,
    cameraOn: voice.cameraOn,
    screenSharing: voice.screenSharing,
    onToggleCamera: () => void voice.toggleCamera(),
    onToggleScreenShare: () => void voice.toggleScreenShare(),
    cameraQuality: voice.cameraQuality,
    screenQuality: voice.screenQuality,
    onCameraQualityChange: (quality: Parameters<typeof voice.setCameraQuality>[0]) =>
      void voice.setCameraQuality(quality),
    onScreenQualityChange: (quality: Parameters<typeof voice.setScreenQuality>[0]) =>
      void voice.setScreenQuality(quality),
    localVideoStream: voice.localVideoStream,
    localScreenStream: voice.localScreenStream,
    remoteMedia: voice.remoteMedia,
  };

  const voiceFooter = connection ? (
    <VoiceConnectionBar
      channelName={
        hideConnectedVoiceChannel ? "Voice connected" : connection.channelName
      }
      serverName={connection.serverName}
      muted={muted}
      deafened={deafened}
      quality={voice.quality}
      onOpenChannel={() => {
        if (hideConnectedVoiceChannel) return;
        if (
          connection.serverId === activeServerId &&
          connection.channelId === activeChannelId
        ) {
          return;
        }
        navigate(messengerChannelPath(connection.serverId, connection.channelId));
      }}
      onToggleMute={() => {
        if (!canSpeakInConnectedChannel && muted) {
          setError("You don't have permission to speak in this channel.");
          return;
        }
        voice.toggleMute();
      }}
      onToggleDeafen={voice.toggleDeafen}
      onLeave={() => void voice.leaveVoice()}
      {...deviceProps}
    />
  ) : call.connection ? (
    <VoiceConnectionBar
      direct={!call.connection.isGroup}
      group={!!call.connection.isGroup}
      channelName={call.connection.label}
      serverName={null}
      muted={call.muted}
      deafened={call.deafened}
      quality={call.quality}
      onToggleMute={call.toggleMute}
      onToggleDeafen={call.toggleDeafen}
      onLeave={() => void call.leaveCall()}
      micLevel={call.micLevel}
      micError={call.micError}
      cameraOn={call.cameraOn}
      screenSharing={call.screenSharing}
      onToggleCamera={() => void call.toggleCamera()}
      onToggleScreenShare={() => void call.toggleScreenShare()}
      cameraQuality={call.cameraQuality}
      screenQuality={call.screenQuality}
      onCameraQualityChange={(quality) => void call.setCameraQuality(quality)}
      onScreenQualityChange={(quality) => void call.setScreenQuality(quality)}
      inputDeviceId={call.inputDeviceId}
      outputDeviceId={call.outputDeviceId}
      inputs={call.inputs}
      outputs={call.outputs}
      onInputDeviceChange={call.setInputDeviceId}
      onOutputDeviceChange={call.setOutputDeviceId}
      inputVolume={call.inputVolume}
      outputVolume={call.outputVolume}
      onInputVolumeChange={call.setInputVolume}
      onOutputVolumeChange={call.setOutputVolume}
      onOpenDeviceMenus={call.refreshDevices}
    />
  ) : null;

  const sidebarFooter = voiceFooter;
  const membersColumnOpen = textMode && membersOpen && !isMini;
  const voiceColumnOpen =
    voiceMode && !channelPending && voiceChatOpen && canViewActiveChannel;
  const rightColumnOverlay =
    (membersColumnOpen || voiceColumnOpen) && (isMini || !desktopLists);
  const rightInsetPx =
    desktopLists && !isMini
      ? membersColumnOpen
        ? 240
        : voiceColumnOpen
          ? Math.max(VOICE_CHAT_MIN, Math.min(VOICE_CHAT_MAX, voiceChatWidth))
          : 0
      : 0;

  return (
    <div
      className={`messenger-shell relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
        isMini ? "messenger-shell--mini" : ""
      }`}
    >
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {call.connection || call.incoming || call.outgoing ? (
        <CallOverlay
          contained={isMini}
          searchOpen={searchOpen}
          serverChrome={pane === "server"}
          threadOpen={!!activeThreadId}
          extraBanner={
            (!!viewAsRoleId && !previewMode) || (previewMode && !!activeServer)
          }
          discover={discoverMode}
          rightInsetPx={rightInsetPx}
          rightColumnOverlay={rightColumnOverlay}
        />
      ) : null}
      <ServerRail
        servers={servers}
        activeServerId={activeServerId}
        unreadServerIds={unreadServerIds}
        unreadServerCounts={unreadFeed?.serverCountById ?? {}}
        homeUnreadCount={unreadFeed?.totalDmUnread ?? 0}
        homeActive={pane === "home"}
        discoverActive={discoverMode}
        loading={loadingServers}
        onHome={selectHome}
        onSelectServer={selectServer}
        onCreate={() => {
          if (!user) return;
          setCreateOpen(true);
        }}
        onDiscover={selectDiscover}
      />

      <ActivityTracker
        pane={pane}
        discoverMode={discoverMode}
        activeServer={activeServer}
        activeChannel={visibleActiveChannel}
        activeThread={activeThread}
        inVoice={!!connection}
        voiceServerName={connection?.serverName ?? null}
        voiceServerId={connection?.serverId ?? null}
        voiceServerPublic={
          connection
            ? (servers.find((s) => s.id === connection.serverId)?.is_public ??
              false)
            : false
        }
        paused={miniMinimized}
      />

      {discoverMode ? (
        <DiscoverPane
          footer={sidebarFooter}
          sidebarWidth={sidebarWidth}
          onSidebarResizeStart={beginResize}
          onJoined={(serverId) => {
            leftServerIdsRef.current.delete(serverId);
            membershipEpochRef.current += 1;
            void loadServers();
            setToast("Joined server");
            navigate(messengerServerPath(serverId));
          }}
          onOpenServer={selectServer}
          onPreviewServer={selectPreviewServer}
        />
      ) : (
      <>
      <ResizableSidebar
        width={sidebarWidth}
        onResizeStart={beginResize}
        label="Resize channel sidebar"
        mobileOpen={mobileListOpen}
        onMobileClose={() => setMobileListOpen(false)}
        contained={isMini}
      >
        {pane === "home" ? (
          <HomeSidebar
            threads={visibleThreads}
            activeThreadId={activeConversationId}
            loadingThreads={
              loadingThreads ||
              !dmThreadsReady ||
              !relationListsReady ||
              !inboundReady
            }
            typingUserIds={dmSidebarTypingIds}
            typingUserIdsKey={typingUserIdsKey}
            unreadDmCounts={unreadFeed?.dmCountById ?? {}}
            totalDmUnread={unreadFeed?.totalDmUnread ?? 0}
            openCallIds={
              new Set(
                Object.entries(call.openCalls)
                  .filter(([id, info]) => {
                    if (call.connection?.conversationId === id) return false;
                    const thread = threads.find((item) => item.id === id);
                    if (
                      thread &&
                      !thread.isGroup &&
                      info.participantCount < 2
                    ) {
                      return false;
                    }
                    return true;
                  })
                  .map(([id]) => id),
              )
            }
            onSelectThread={selectThread}
            onJoinCall={(threadId) => {
              const thread = threads.find((item) => item.id === threadId);
              if (!thread) return;
              if (
                !thread.isGroup &&
                (isBlocked(thread.otherUserId) ||
                  isIgnored(thread.otherUserId))
              ) {
                return;
              }
              const name =
                profileUi?.nicknameFor(thread.otherUserId) || thread.username;
              void call.joinCall({
                conversationId: thread.id,
                label: thread.groupName || thread.username || "Direct Call",
                peerUserIds: thread.isGroup
                  ? thread.participantIds ?? []
                  : [thread.otherUserId],
                peerNames:
                  !thread.isGroup && name
                    ? { [thread.otherUserId]: name }
                    : {},
                isGroup: !!thread.isGroup,
              });
            }}
            onCloseThread={(threadId) => void closeThread(threadId)}
            onCreateGroup={() => {
              if (!user) return;
              void (async () => {
                if (!inboundReadyRef.current || !relationListsReadyRef.current) {
                  return;
                }
                const { edges, error: edgesError } = await loadFriendEdges(user.id);
                if (edgesError) {
                  setError(edgesError);
                  return;
                }
                const { friends } = splitFriendEdges(user.id, edges);
                const hidden = new Set([
                  ...blockedIdsRef.current,
                  ...ignoredIdsRef.current,
                  ...inboundBlockedIdsRef.current,
                  ...inboundIgnoredIdsRef.current,
                ]);
                setFriendsForGroup(
                  friends
                    .filter((edge) => !hidden.has(edge.other.id))
                    .map((edge) => ({
                    id: edge.other.id,
                    username: edge.other.username,
                    avatar_url: edge.other.avatar_url,
                    status: edge.other.status,
                    status_text: edge.other.status_text,
                  })),
                );
                setGroupDmOpen(true);
              })();
            }}
            footer={sidebarFooter}
          />
        ) : activeServer && !channelPending ? (
          <ChannelSidebar
            serverId={activeServer.id}
            serverName={activeServer.name}
            categories={categories}
            channels={visibleChannels}
            activeChannelId={activeChannelId}
            unreadChannelIds={previewMode ? new Set() : unreadChannelIds}
            unreadChannelCounts={
              previewMode ? {} : unreadFeed?.channelCountById ?? {}
            }
            voiceStates={visibleVoiceStates}
            membersById={membersById}
            speakingUserIds={speakingUserIds}
            loading={false}
            previewMode={previewMode}
            canLeave={manageUiAllowed && activeServer.owner_id !== user?.id}
            canManageChannels={manageUiAllowed && canManageChannels && !isTimedOut}
            manageableCategoryIds={manageableCategoryIds}
            connectedVoiceChannelId={
              previewMode ? null : connection?.channelId ?? null
            }
            voiceChatOpen={voiceChatOpen}
            onSelectChannel={selectChannel}
            onInvite={
              manageUiAllowed && canCreateInvites && !isTimedOut
                ? openInvite
                : undefined
            }
            onSettings={
              manageUiAllowed && canOpenServerSettings
                ? () => openSettings()
                : undefined
            }
            onCreateChannel={
              manageUiAllowed && canManageChannels && !isTimedOut
                ? openCreateChannel
                : undefined
            }
            onCreateCategory={
              manageUiAllowed && canManageChannels && !isTimedOut
                ? openCreateCategory
                : undefined
            }
            onRenameCategory={
              manageUiAllowed && canManageChannels && !isTimedOut
                ? renameCategory
                : undefined
            }
            onEditChannel={
              manageUiAllowed && canManageChannels && !isTimedOut
                ? (channelId) => {
                    const channel = channels.find((row) => row.id === channelId);
                    const allowed = can(myPerms, PERMISSIONS.MANAGE_CHANNELS, {
                      isOwner: isServerOwner,
                      overrides: overridesFor(channel),
                      roleIds: myRoleIds,
      everyoneRoleId,
                      userId: user?.id,
                    });
                    if (!allowed && !isServerOwner) {
                      setError("You don't have permission to manage this channel.");
                      return;
                    }
                    setEditChannelId(channelId);
                  }
                : undefined
            }
            viewAsRoles={
              !previewMode &&
              (isServerOwner || canManageRoles || !!myPerms.ADMINISTRATOR)
                ? serverRoles.map((role) => ({
                    id: role.id,
                    name: role.name,
                    color: role.color,
                  }))
                : undefined
            }
            onViewAsRole={
              !previewMode &&
              (isServerOwner || canManageRoles || !!myPerms.ADMINISTRATOR)
                ? (roleId) => setViewAsRoleId(roleId)
                : undefined
            }
            onLeave={() => setLeaveOpen(true)}
            footer={sidebarFooter}
          />
        ) : previewUnavailable ? (
          <aside className="flex h-full w-full flex-col bg-[var(--ms-sidebar)]">
            <div className="messenger-header flex h-12 items-center bg-[var(--ms-sidebar)] px-4 text-sm font-semibold text-white">
              Preview unavailable
            </div>
            <p className="flex-1 px-4 py-4 text-sm text-[var(--ms-text-muted)]">
              {error ?? "This server is not available for preview."}
            </p>
            {sidebarFooter}
          </aside>
        ) : pane === "server" &&
          !!user &&
          (loadingServers || channelPending) ? (
          <aside className="flex h-full w-full flex-col bg-[var(--ms-sidebar)]">
            <div className="messenger-header flex h-12 items-center bg-[var(--ms-sidebar)] px-4 text-sm font-semibold text-white">
              Loading…
            </div>
            <div className="flex-1" />
            {sidebarFooter}
          </aside>
        ) : (
          <aside className="flex h-full w-full flex-col bg-[var(--ms-sidebar)]">
            <div className="messenger-header flex h-12 items-center bg-[var(--ms-sidebar)] px-4 text-sm font-semibold text-white">
              No server
            </div>
            <p className="flex-1 px-4 py-4 text-sm text-[var(--ms-text-muted)]">
              Create a server or open Home for direct messages.
            </p>
            {sidebarFooter}
          </aside>
        )}
      </ResizableSidebar>

      <div
        className="relative flex min-h-0 min-w-0 flex-1"
        data-voice-chat-row={voiceMode ? "" : undefined}
      >
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--ms-chat)]">
          {pane === "server" && activeServer && (
            <div className="sm:hidden">
              <ServerHeaderMenu
                serverName={activeServer.name}
                interactive={!previewMode && !channelPending}
                roles={
                  !previewMode &&
                  (isServerOwner || canManageRoles || !!myPerms.ADMINISTRATOR)
                    ? serverRoles.map((role) => ({
                        id: role.id,
                        name: role.name,
                        color: role.color,
                      }))
                    : []
                }
                onInvite={
                  !channelPending &&
                  manageUiAllowed &&
                  canCreateInvites &&
                  !isTimedOut
                    ? openInvite
                    : undefined
                }
                onSettings={
                  !channelPending && manageUiAllowed && canOpenServerSettings
                    ? () => openSettings()
                    : undefined
                }
                onCreateChannel={
                  !channelPending &&
                  manageUiAllowed &&
                  canManageChannels &&
                  !isTimedOut
                    ? () => openCreateChannel()
                    : undefined
                }
                onCreateCategory={
                  !channelPending &&
                  manageUiAllowed &&
                  canManageChannels &&
                  !isTimedOut
                    ? openCreateCategory
                    : undefined
                }
                onViewAsRole={
                  !channelPending &&
                  !previewMode &&
                  (isServerOwner || canManageRoles || !!myPerms.ADMINISTRATOR)
                    ? (roleId) => setViewAsRoleId(roleId)
                    : undefined
                }
                onLeave={
                  !channelPending &&
                  manageUiAllowed &&
                  activeServer.owner_id !== user?.id
                    ? () => setLeaveOpen(true)
                    : undefined
                }
              />
            </div>
          )}

          {viewAsRoleId && activeServer && !previewMode && !channelPending && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2">
              <p className="text-xs font-medium text-amber-100 sm:text-sm">
                Previewing as{" "}
                <span className="text-white">
                  {serverRoles.find((role) => role.id === viewAsRoleId)?.name ??
                    "role"}
                </span>
              </p>
              <button
                type="button"
                onClick={() => setViewAsRoleId(null)}
                className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-[var(--ms-text)] hover:bg-white/5"
              >
                Exit
              </button>
            </div>
          )}

          {previewMode && activeServer && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-accent/30 bg-accent/10 px-4 py-2">
              <p className="text-xs font-medium text-accent sm:text-sm">
                Previewing <span className="text-white">{activeServer.name}</span>
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={selectDiscover}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--ms-text)] hover:bg-white/5"
                >
                  Back to Discover
                </button>
                <button
                  type="button"
                  disabled={joiningPreview}
                  onClick={() => void joinPreviewServer()}
                  className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                >
                  {joiningPreview ? "Joining…" : "Join Server"}
                </button>
              </div>
            </div>
          )}

          <ChannelHeader
            icon={headerIcon}
            title={headerTitle}
            topic={
              textMode && !channelPending && canViewActiveChannel
                ? (visibleActiveChannel?.topic ?? null)
                : null
            }
            searchOpen={searchOpen}
            pinsOpen={pinsOpen}
            membersOpen={membersOpen}
            chatOpen={voiceChatOpen}
            showSearch={
              (textMode || dmMode) &&
              !channelPending &&
              (dmMode || canViewActiveChannel)
            }
            showPins={
              (textMode || dmMode || voiceMode) &&
              !channelPending &&
              !previewMode &&
              (dmMode
                ? !dmConversationUnavailable && !dmRelationPending
                : canViewActiveChannel)
            }
            showMembers={
              textMode &&
              !!activeServer &&
              !channelPending &&
              !isMini &&
              canViewActiveChannel
            }
            showChat={
              voiceMode &&
              !channelPending &&
              !previewMode &&
              canViewActiveChannel
            }
            showCall={
              dmMode &&
              !channelPending &&
              !!activeThread &&
              !dmBlocked &&
              !dmInboundIgnored &&
              !dmRelationPending &&
              dmBlockedByThem === false &&
              dmIgnoredByThem === false &&
              !(
                !!activeThread.otherUserId &&
                !activeThread.isGroup &&
                isIgnored(activeThread.otherUserId)
              ) &&
              call.connection?.conversationId !== activeConversationId
            }
            joinCallAvailable={
              !!activeConversationId &&
              !dmBlocked &&
              !dmInboundIgnored &&
              !dmRelationPending &&
              dmBlockedByThem === false &&
              dmIgnoredByThem === false &&
              !(
                !!activeThread?.otherUserId &&
                !activeThread.isGroup &&
                isIgnored(activeThread.otherUserId)
              ) &&
              !!call.openCalls[activeConversationId] &&
              (activeThread?.isGroup ||
                (call.openCalls[activeConversationId]?.participantCount ?? 0) >=
                  2) &&
              call.connection?.conversationId !== activeConversationId
            }
            pinCount={pinList.length}
            pinsButtonRef={pinsButtonRef}
            showInCall={!!call.connection && !call.stageExpanded}
            onExpandCall={() => call.setStageExpanded(true)}
            onToggleSearch={() =>
              setSearchOpen((open) => {
                if (open) setSearchQuery("");
                return !open;
              })
            }
            onTogglePins={() => setPinsOpen((open) => !open)}
            onToggleMembers={() =>
              setMembersOpen((open) => {
                const next = !open;
                if (desktopLists) desktopMembersPrefRef.current = next;
                if (next && !desktopLists) {
                  window.dispatchEvent(new Event(CLOSE_SITE_NAV_EVENT));
                }
                return next;
              })
            }
            onToggleChat={() =>
              setVoiceChatOpen((open) => {
                const next = !open;
                if (next && (isMini || !desktopLists)) {
                  window.dispatchEvent(new Event(CLOSE_SITE_NAV_EVENT));
                }
                return next;
              })
            }
            onOpenList={() => {
              window.dispatchEvent(new Event(CLOSE_SITE_NAV_EVENT));
              setMobileListOpen(true);
            }}
            onJoinCall={
              dmMode &&
              activeThread &&
              activeConversationId &&
              !dmBlocked &&
              !dmInboundIgnored &&
              !dmRelationPending &&
              dmBlockedByThem === false &&
              (activeThread.isGroup || dmIgnoredByThem === false) &&
              !(
                !activeThread.isGroup && isIgnored(activeThread.otherUserId)
              )
                ? () =>
                    void call.joinCall({
                      conversationId: activeConversationId,
                      label:
                        activeThread.groupName ||
                        activeThread.username ||
                        "Direct Call",
                      peerUserIds: activeThread.isGroup
                        ? activeThread.participantIds ?? []
                        : [activeThread.otherUserId],
                      peerNames: activeThread.isGroup
                        ? {}
                        : {
                            [activeThread.otherUserId]:
                              profileUi?.nicknameFor(activeThread.otherUserId) ||
                              activeThread.username,
                          },
                      isGroup: !!activeThread.isGroup,
                    })
                : undefined
            }
            onStartCall={
              dmMode &&
              activeThread &&
              activeConversationId &&
              !dmBlocked &&
              !dmInboundIgnored &&
              dmBlockedByThem === false &&
              (activeThread.isGroup || dmIgnoredByThem === false)
                ? () =>
                    void call.startCall({
                      conversationId: activeConversationId,
                      label:
                        activeThread.groupName ||
                        activeThread.username ||
                        "Direct Call",
                      peerUserIds: activeThread.isGroup
                        ? activeThread.participantIds ?? []
                        : [activeThread.otherUserId],
                      peerNames: activeThread.isGroup
                        ? {}
                        : {
                            [activeThread.otherUserId]:
                              profileUi?.nicknameFor(activeThread.otherUserId) ||
                              activeThread.username,
                          },
                      isGroup: !!activeThread.isGroup,
                      withVideo: false,
                    })
                : undefined
            }
          />

          {needsSignIn ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-sm text-[var(--ms-text-muted)]">
                Sign in to open your servers and direct messages.
              </p>
              <Link
                href={`/login?next=${encodeURIComponent(
                  isMini && typeof window !== "undefined"
                    ? `${window.location.pathname}${window.location.search}`
                    : `${pathname || "/messenger"}${
                        searchParams.toString()
                          ? `?${searchParams.toString()}`
                          : ""
                      }`,
                )}`}
                className="rounded-md bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-[#dbdee1]"
              >
                Sign in
              </Link>
            </div>
          ) : null}

          {channelPending && !needsSignIn ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-[var(--ms-text-muted)]">
              Loading…
            </div>
          ) : null}

          {searchOpen &&
            !channelPending &&
            (dmMode ? !dmConversationUnavailable : canViewActiveChannel) && (
            <div className="border-b border-black/20 px-4 py-2">
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search messages"
                className="w-full rounded-xl bg-[var(--ms-border)] px-3 py-2 text-sm text-white outline-none ring-1 ring-[#3f4147] placeholder:text-[var(--ms-text-faint)] focus:ring-2 focus:ring-accent/40"
              />
            </div>
          )}

          {pane === "server" && !channelPending && !needsSignIn && (
            <div className="flex gap-1 overflow-x-auto border-b border-black/20 px-2 py-2 [scrollbar-width:none] sm:hidden [&::-webkit-scrollbar]:hidden">
              {visibleChannels.map((channel) => {
                const active = channel.id === activeChannelId;
                return (
                  <button
                    key={channel.id}
                    type="button"
                    onClick={() => selectChannel(channel.id)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                      active
                        ? "bg-accent/20 text-white ring-1 ring-accent/40"
                        : "bg-[var(--ms-sidebar)] text-[var(--ms-text-muted)] hover:bg-[#35373c] hover:text-[var(--ms-text)]"
                    }`}
                  >
                    {channel.type === "text" ? (
                      <Hash className="h-3 w-3" strokeWidth={2} />
                    ) : (
                      <Volume2 className="h-3 w-3" strokeWidth={2} />
                    )}
                    {channel.name}
                  </button>
                );
              })}
            </div>
          )}

          {pane === "home" && !needsSignIn && (
            <div className="flex gap-1 overflow-x-auto border-b border-black/20 px-2 py-2 [scrollbar-width:none] sm:hidden [&::-webkit-scrollbar]:hidden">
              {visibleThreads.map((thread) => {
                const chipName = thread.isGroup
                  ? thread.groupName?.trim() ||
                    thread.username ||
                    "Group DM"
                  : profileUi?.nicknameFor(thread.otherUserId) || thread.username;
                return (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => selectThread(thread.id)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ${
                    thread.id === activeConversationId
                      ? "bg-accent/20 text-white ring-1 ring-accent/40"
                      : "bg-[var(--ms-sidebar)] text-[var(--ms-text-muted)] hover:bg-[#35373c] hover:text-[var(--ms-text)]"
                  }`}
                >
                  {chipName}
                </button>
                );
              })}
            </div>
          )}

          {error && (
            <div className="border-b border-[var(--ms-danger)]/40 bg-[#ed4245]/10 px-4 py-2 text-xs text-[var(--ms-danger)]">
              {error}
            </div>
          )}

          {scopeSettled && pinsOpen && (dmMode ? !dmConversationUnavailable : ((textMode || voiceMode) && canViewActiveChannel)) && pinsAnchor && typeof document !== "undefined"
            ? createPortal(
                <div
                  ref={pinsPanelRef}
                  role="dialog"
                  aria-label="Pinned messages"
                  style={containFixedStyle(
                    { top: pinsAnchor.top, right: pinsAnchor.right },
                    messengerPortalRoot(pinsButtonRef.current),
                  )}
                  className="fixed z-[90] max-h-96 w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-md border border-[var(--ms-border)] bg-[var(--ms-sidebar)] p-2 shadow-xl shadow-black/50"
                >
                  <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                    Pinned messages
                  </p>
                  {pinList.length === 0 ? (
                    <p className="px-2 py-3 text-sm text-[var(--ms-text-muted)]">No pinned messages.</p>
                  ) : (
                    pinList.map((message) => (
                      <button
                        key={message.id}
                        type="button"
                        onClick={() => {
                          jumpToMessage(message.id);
                          setPinsOpen(false);
                        }}
                        className="block w-full rounded-md px-2 py-2 text-left hover:bg-[#404249]"
                      >
                        <p className="text-xs font-semibold text-[var(--ms-text)]">
                          {message.profiles?.username ?? "Unknown"}
                        </p>
                        <p className="truncate text-sm text-[var(--ms-text)]">
                          {message.content
                            ? redactSpoilers(
                                displayUserFacingText(message.content, mentionMaps),
                              )
                            : "Attachment"}
                        </p>
                      </button>
                    ))
                  )}
                </div>,
                messengerPortalRoot(pinsButtonRef.current),
              )
            : null}

          {homeEmpty && !needsSignIn && (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <MessagesSquare className="mb-3 h-12 w-12 text-[#4e5058]" strokeWidth={1.5} />
              <h2 className="text-xl font-semibold text-white">Your DMs</h2>
              <p className="mt-2 max-w-sm text-sm text-[var(--ms-text-muted)] sm:hidden">
                Choose a chat from the list, or message someone from a server.
              </p>
              <p className="mt-2 hidden max-w-sm text-sm text-[var(--ms-text-muted)] sm:block">
                Choose a chat on the left, or message someone from a server.
              </p>
            </div>
          )}

          {dmMode && !channelPending && !needsSignIn && (
            <ChatTimeline
              revealHiddenAuthors={moderationReveal}
              messages={visibleDmMessages}
              loading={
                loadingDmMessages || dmRelationPending || dmConversationUnavailable
              }
              emptyIcon="dm"
              emptyTitle={
                searchNeedle
                  ? "No matches"
                  : dmRelationPending
                    ? "Direct message"
                    : (activeThread?.groupName ||
                        activeThread?.username ||
                        "Direct message")
              }
              emptyBody={
                searchNeedle
                  ? "No messages match that search."
                  : dmRelationPending
                    ? "Checking conversation…"
                    : activeThread?.isGroup
                      ? "This is the beginning of the group DM."
                      : `This is the beginning of your direct message history with ${
                          (activeThread?.otherUserId
                            ? profileUi?.nicknameFor(activeThread.otherUserId)
                            : null) ||
                          activeThread?.username ||
                          "this user"
                        }.`
              }
              scrollKey={activeConversationId ?? ""}
              currentUserId={user?.id ?? null}
              currentUsername={profile?.username ?? null}
              reactionMap={reactionMap}
              customEmojis={customEmojis}
              emojiCatalog={emojiCatalog}
              serverNamesById={serverNamesById}
              preferredServerId={null}
              reactorNamesById={reactorNamesById}
              hasMore={dmHasMore}
              loadingOlder={loadingOlderMessages}
              onLoadOlder={() => void loadOlderDm()}
              preferFriendNickname
              mentionMaps={mentionMaps}
              readOnly={
                dmRelationPending ||
                (!activeThread?.isGroup &&
                  (dmBlocked ||
                    dmIgnored ||
                    dmInboundIgnored ||
                    dmBlockedByThem !== false ||
                    dmIgnoredByThem !== false))
              }
              showChannelStart={!searchNeedle}
              disableGrouping={!!searchNeedle}
              firstUnreadMessageId={
                searchNeedle ? null : firstUnreadMessageId
              }
              jumpPending={!!jumpTarget || deepLinkJumpPending}
              onUnreadDividerDismiss={dismissUnreadDivider}
              onReply={(message) => {
                if (sendingRef.current) return;
                setReplyTo(message);
                setReplyPing(true);
              }}
              onEdit={editDm}
              onDelete={deleteDm}
              onJumpToReply={jumpToMessage}
              onReact={(messageId, emoji) =>
                void toggleReaction(messageId, emoji)
              }
              onTogglePin={
                dmRelationPending ||
                (!activeThread?.isGroup &&
                  (dmBlocked ||
                    dmIgnored ||
                    dmInboundIgnored ||
                    dmBlockedByThem !== false ||
                    dmIgnoredByThem !== false))
                  ? undefined
                  : (message) => void togglePin(message)
              }
              onForward={(message) => setForwardMessage(message)}
              onMarkUnread={undefined}
              onCopyLink={undefined}
              requestEditMessageId={requestEditMessageId}
              onRequestEditConsumed={() => setRequestEditMessageId(null)}
            />
          )}

          {(textMode || voiceMode) &&
            !channelPending &&
            !needsSignIn &&
            !canViewActiveChannel &&
            visibleChannels.length > 0 && (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-[var(--ms-text-muted)]">
              Loading…
            </div>
          )}

          {textMode && !channelPending && !needsSignIn && canViewActiveChannel && (
            <>
              {activeThreadId ? (
                <div className="messenger-header flex shrink-0 items-center gap-2 bg-[var(--ms-sidebar)] px-4 py-2">
                  <MessagesSquare className="h-4 w-4 text-[var(--ms-text-muted)]" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
                    {channelThreads.find(
                      (thread) =>
                        thread.id === activeThreadId &&
                        thread.channel_id === activeChannelId,
                    )?.name ?? "Thread"}
                  </span>
                  {canManageThread(activeThreadMeta) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void renameActiveThread()}
                        className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void setActiveThreadArchived(!activeThreadMeta?.archived)
                        }
                        className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
                      >
                        {activeThreadMeta?.archived ? "Unarchive" : "Archive"}
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(null);
                      persistMiniThreadParam(null);
                    }}
                    className="rounded-md px-2 py-1 text-xs text-[var(--ms-text)] hover:bg-white/10"
                  >
                    Close
                  </button>
                </div>
              ) : null}
              <ChatTimeline
                revealHiddenAuthors={moderationReveal}
                messages={visibleMessages}
                loading={
                  loadingChannelMessages ||
                  !relationListsReady ||
                  !inboundReady ||
                  (!!activeThreadId &&
                    threadMessagesLoadedFor !== activeThreadId &&
                    threadLoadFailedFor !== activeThreadId)
                }
                emptyIcon="hash"
                emptyTitle={
                  searchNeedle
                    ? "No matches"
                    : activeThreadId
                      ? "No messages in this thread yet"
                      : `Welcome to #${visibleActiveChannel?.name ?? "channel"}!`
                }
                emptyBody={
                  searchNeedle
                    ? "No messages match that search."
                    : activeThreadId
                      ? "Send a message to start the discussion."
                      : `This is the start of the #${visibleActiveChannel?.name ?? "channel"} channel.`
                }
                scrollKey={`${activeChannelId ?? ""}:${activeThreadId ?? "main"}`}
                currentUserId={user?.id ?? null}
                currentUsername={profile?.username ?? null}
                roleNames={roleNames}
                channelNames={channelNames}
                mentionMaps={mentionMaps}
                canDeleteOthers={!previewMode && !viewAsRoleId && canManageMessages}
                reactionMap={reactionMap}
                customEmojis={customEmojis}
                emojiCatalog={emojiCatalog}
                serverNamesById={serverNamesById}
                preferredServerId={activeServer?.id ?? null}
                reactorNamesById={reactorNamesById}
                serverNickByUserId={serverNickByUserId}
                roleColorByUserId={roleColorByUserId}
                hasMore={activeThreadId ? threadHasMore : channelHasMore}
                loadingOlder={loadingOlderMessages}
                onLoadOlder={() => void loadOlderChannel()}
                readOnly={
                  previewMode ||
                  !!viewAsRoleId ||
                  !canPostInActiveThread ||
                  isTimedOut
                }
                canSend={canSendMessages}
                canAddReactions={canAddReactions}
                showChannelStart={!searchNeedle && !activeThreadId}
                disableGrouping={!!searchNeedle}
                firstUnreadMessageId={
                  searchNeedle || previewMode ? null : firstUnreadMessageId
                }
                jumpPending={!!jumpTarget || deepLinkJumpPending}
                onUnreadDividerDismiss={dismissUnreadDivider}
                pollVotesByMessage={visiblePollVotesByMessage}
                onReply={(message) => {
                if (sendingRef.current) return;
                beginChannelReply(message);
              }}
                onEdit={editChannel}
                onDelete={deleteChannel}
                onJumpToReply={jumpToMessage}
                onReact={
                  previewMode || viewAsRoleId || isTimedOut
                    ? undefined
                    : (messageId, emoji) => void toggleReaction(messageId, emoji)
                }
                onTogglePin={
                  previewMode || viewAsRoleId || !canManageMessages || isTimedOut
                    ? undefined
                    : (message) => void togglePin(message)
                }
                onForward={
                  previewMode || viewAsRoleId || isTimedOut
                    ? undefined
                    : (message) => setForwardMessage(message)
                }
                onMarkUnread={
                  previewMode || viewAsRoleId
                    ? undefined
                    : (message) => void markMessageUnread(message)
                }
                onCreateThread={
                  previewMode || activeThreadId
                    ? undefined
                    : (message) => void createThreadFromMessage(message)
                }
                threadIdByStarterMessageId={threadIdByStarterMessageId}
                lockedMessageIds={archivedStarterIds}
                onCopyLink={
                  previewMode || viewAsRoleId
                    ? undefined
                    : (message) => copyMessageLink(message)
                }
                allowLinkEmbeds={authorCanEmbedLinks}
                onPollVote={
                  previewMode || viewAsRoleId || isTimedOut
                    ? undefined
                    : (messageId, optionIndex) =>
                        void votePoll(messageId, optionIndex)
                }
                requestEditMessageId={
                  previewMode || viewAsRoleId || isTimedOut
                    ? null
                    : requestEditMessageId
                }
                onRequestEditConsumed={() => setRequestEditMessageId(null)}
              />
            </>
          )}

          {voiceMode &&
            !channelPending &&
            !needsSignIn &&
            canViewActiveChannel &&
            visibleActiveChannel && (
            previewMode ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <Volume2 className="h-10 w-10 text-[#4e5058]" strokeWidth={1.5} />
                <p className="text-sm font-medium text-[var(--ms-text)]">
                  #{visibleActiveChannel.name}
                </p>
                <button
                  type="button"
                  disabled={joiningPreview}
                  onClick={() => void joinPreviewServer()}
                  className="mt-1 rounded-md bg-[var(--ms-connected)] px-4 py-2 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
                >
                  {joiningPreview ? "Joining…" : "Join Server"}
                </button>
              </div>
            ) : (
              <VoicePane
                contained={isMini}
                channelName={visibleActiveChannel.name}
                joined={connectedHere}
                muted={muted}
                deafened={deafened}
                quality={voice.quality}
                currentUserId={user?.id ?? null}
                participants={visibleVoiceStates.filter(
                  (state) => state.channel_id === visibleActiveChannel.id,
                )}
                membersById={membersById}
                speakingUserIds={speakingUserIds}
                onToggleMute={() => {
                  if (!canSpeakInConnectedChannel && muted) {
                    setError("You don't have permission to speak in this channel.");
                    return;
                  }
                  voice.toggleMute();
                }}
                onToggleDeafen={voice.toggleDeafen}
                onLeave={() => void voice.leaveVoice()}
                onRejoin={() => {
                  if (!activeServer) return;
                  if (viewAsRoleId) {
                    setError("Exit role preview to join voice.");
                    return;
                  }
                  if (!canConnectVoice) {
                    setError("You don't have permission to connect to voice.");
                    return;
                  }
                  if (isTimedOut) {
                    setError("You are timed out in this server.");
                    return;
                  }
                  voice.clearSkipAutoJoin(visibleActiveChannel.id);
                  void voice.joinVoice({
                    channelId: visibleActiveChannel.id,
                    serverId: activeServer.id,
                    channelName: visibleActiveChannel.name,
                    serverName: activeServer.name,
                  });
                }}
                {...deviceProps}
              />
            )
          )}

          {previewUnavailable && !channelPending && !needsSignIn ? (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-[var(--ms-text-muted)]">
              {error ?? "This server is not available for preview."}
            </div>
          ) : null}

          {pane === "server" &&
            !needsSignIn &&
            !previewUnavailable &&
            !visibleActiveChannel &&
            !channelPending &&
            visibleChannels.length === 0 &&
            canViewActiveChannel && (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-[var(--ms-text-muted)]">
              This server has no channels yet.
            </div>
          )}

          {pane === "server" &&
            !needsSignIn &&
            !channelPending &&
            !canViewActiveChannel &&
            visibleChannels.length === 0 && (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-[var(--ms-text-muted)]">
              This server has no channels yet.
            </div>
          )}

          {previewMode && textMode && !channelPending && !needsSignIn && canViewActiveChannel && (
            <div className="flex items-center justify-between gap-3 border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3">
              <p className="min-w-0 text-sm text-[#b5bac1]">
                You&apos;re previewing this server. Join to chat in #
                {visibleActiveChannel?.name ?? "channel"}.
              </p>
              <button
                type="button"
                disabled={joiningPreview}
                onClick={() => void joinPreviewServer()}
                className="shrink-0 rounded-md bg-[var(--ms-connected)] px-3 py-2 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
              >
                {joiningPreview ? "Joining…" : "Join Server"}
              </button>
            </div>
          )}

          {(textMode || dmMode) &&
            !needsSignIn &&
            !channelPending &&
            !previewMode &&
            (dmMode || canViewActiveChannel) &&
            (dmMode && dmPeerHidden ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                This conversation is unavailable.
              </div>
            ) : dmMode && (dmRelationPending || dmThreadMissing) ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                Checking conversation…
              </div>
            ) : dmMode && dmBlocked ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#f23f43]">
                You blocked this user. Unblock them from Friends → Blocked to
                message again.
              </div>
            ) : dmMode && dmIgnored ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                You ignored this user. Unignore them to send messages.
              </div>
            ) : dmMode && (dmInboundIgnored || dmIgnoredByThem === true) ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                This user isn&apos;t accepting messages from you.
              </div>
            ) : dmMode && dmBlockedByThem === true ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                This user has blocked you. You can&apos;t send them messages.
              </div>
            ) : dmMode &&
              ((!activeThread?.isGroup &&
                (!relationListsReady || !inboundReady)) ||
                dmBlockedByThem === null ||
                dmIgnoredByThem === null) ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                Checking conversation…
              </div>
            ) : (textMode || voiceMode) && isTimedOut ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                You are timed out
                {timedOutUntilLabel ? ` until ${timedOutUntilLabel}` : ""}.
              </div>
            ) : textMode && !canPostInActiveThread ? (
              <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                This thread is archived.
              </div>
            ) : (
              <MessageComposer
                key={`composer:${scope}`}
                placeholder={
                  textMode && viewAsRoleId
                    ? "Exit role preview to send messages"
                    : textMode && !canSendMessages
                      ? "You don't have permission to send messages"
                      : replyTo
                        ? isMessageHidden(replyTo.user_id)
                          ? "Reply to a hidden message"
                          : `Reply to @${replyTo.profiles?.username ?? "user"}`
                        : dmMode
                          ? activeThread?.isGroup
                            ? `Message ${
                                activeThread.groupName?.trim() ||
                                activeThread.username ||
                                "Group DM"
                              }`
                            : `Message @${
                              (activeThread?.otherUserId
                                ? profileUi?.nicknameFor(activeThread.otherUserId)
                                : null) ||
                              activeThread?.username ||
                              "user"
                            }`
                          : `Message #${visibleActiveChannel?.name ?? "channel"}`
                }
                draft={composerDraft}
                replyAuthor={
                  composerReply
                    ? isMessageHidden(composerReply.user_id)
                      ? "Blocked message"
                      : (composerReply.profiles?.username ?? "user")
                    : null
                }
                replyContent={
                  composerReply
                    ? isMessageHidden(composerReply.user_id)
                      ? "Blocked message"
                      : redactSpoilers(
                          displayUserFacingText(composerReply.content, mentionMaps),
                        )
                    : null
                }
                replyPing={replyPing}
                onReplyPingChange={(next) => {
                  if (sendingRef.current) return;
                  setReplyPing(next);
                }}
                pendingFiles={composerFiles}
                sending={sending}
                allowAttach={
                  dmMode ||
                  (textMode &&
                    canSendMessages &&
                    canAttachFiles &&
                    !viewAsRoleId)
                }
                disabled={
                  !user ||
                  ((textMode || voiceMode) &&
                    (!canSendMessages ||
                      !!viewAsRoleId ||
                      isTimedOut ||
                      !relationListsReady ||
                      !inboundReady)) ||
                  (dmMode &&
                    !!activeThread?.isGroup &&
                    (!relationListsReady || !inboundReady))
                }
                mentionSuggestions={
                  textMode || dmMode ? mentionSuggestions : []
                }
                typingPeople={typingPeople}
                customEmojis={customEmojis}
                serverNamesById={serverNamesById}
                preferredServerId={dmMode ? null : (activeServer?.id ?? null)}
                onDraft={setDraft}
                onCancelReply={() => {
                  if (sendingRef.current) return;
                  setReplyTo(null);
                  setReplyPing(true);
                }}
                onFiles={(files) => void chooseFiles(files)}
                onRemoveFile={removePendingFile}
                onToggleFileSpoiler={togglePendingFileSpoiler}
                onPickGif={(gif) => void pickGif(gif)}
                stickers={textMode ? serverStickers : []}
                onPickSticker={
                  textMode ? (sticker) => void pickSticker(sticker) : undefined
                }
                onOpenPoll={
                  textMode && canSendMessages && !viewAsRoleId
                    ? () => setPollOpen(true)
                    : undefined
                }
                onTyping={publishTyping}
                onTypingStop={publishTypingStop}
                onLimitReached={setError}
                onEditLastOwnMessage={editLastOwnMessage}
                onPersistDraft={(expanded) => {
                  draftsByScopeRef.current.set(scope, expanded);
                  if (scopeRef.current === scope) expandedDraftRef.current = expanded;
                }}
                onUnmountDraft={(expanded) => {
                  draftsByScopeRef.current.set(scope, expanded);
                  if (scopeRef.current !== scope) return;
                  expandedDraftRef.current = expanded;
                  setDraft(expanded);
                }}
                onSubmit={(content) => {
                  if (dmMode) void sendDm(content);
                  else void sendChannel(content);
                }}
              />
            ))}
        </section>

        {textMode && !channelPending && membersOpen && !isMini && (
          <button
            type="button"
            className="absolute inset-0 z-10 bg-black/40 lg:hidden"
            aria-label="Close members"
            onClick={() => setMembersOpen(false)}
          />
        )}
        {voiceMode && !channelPending && voiceChatOpen && canViewActiveChannel && (
          <button
            type="button"
            className={`absolute inset-0 z-10 bg-black/40 ${isMini ? "" : "lg:hidden"}`}
            aria-label="Close voice chat"
            onClick={() => setVoiceChatOpen(false)}
          />
        )}
        {textMode && membersOpen && !isMini ? (
          <MemberList
            ref={membersSheetRef}
            members={visibleMembers}
            roles={serverRoles}
            ownerId={activeServer?.owner_id ?? null}
            currentUserId={user?.id ?? null}
            typingUserIds={typingUserIds}
            typingUserIdsKey={typingUserIdsKey}
            onMessage={startDm}
            hideLivePresence={previewMode}
            loading={!relationListsReady}
            sheet={!desktopLists}
            className="absolute inset-y-0 right-0 z-20 flex shadow-2xl shadow-black/40 lg:static lg:shadow-none"
          />
        ) : null}
        {voiceMode && !channelPending && voiceChatOpen && canViewActiveChannel && (
          <aside
            ref={voiceChatSheetRef}
            role={isMini || !desktopLists ? "dialog" : undefined}
            aria-modal={isMini || !desktopLists ? true : undefined}
            aria-label={isMini || !desktopLists ? "Voice chat" : undefined}
            className={
              isMini
                ? "absolute inset-y-0 right-0 z-20 flex w-full max-w-full flex-col overflow-hidden border-l border-black/30 bg-[var(--ms-sidebar)] shadow-2xl shadow-black/40"
                : "absolute inset-y-0 right-0 z-20 flex w-full max-w-full flex-col overflow-hidden border-l border-black/30 bg-[var(--ms-sidebar)] shadow-2xl shadow-black/40 lg:relative lg:z-auto lg:w-[var(--voice-chat-w)] lg:min-w-[340px] lg:max-w-[520px] lg:shrink-0 lg:shadow-none"
            }
            style={
              {
                ["--voice-chat-w"]: `${Math.max(VOICE_CHAT_MIN, Math.min(VOICE_CHAT_MAX, voiceChatWidth))}px`,
              } as CSSProperties
            }
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize voice chat"
              aria-valuemin={VOICE_CHAT_MIN}
              aria-valuemax={VOICE_CHAT_MAX}
              aria-valuenow={voiceChatWidth}
              onPointerDown={beginVoiceChatResize}
              className={`group absolute inset-y-0 -left-1 z-30 hidden w-2 cursor-ew-resize touch-none ${
                isMini ? "" : "lg:block"
              }`}
            >
              <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-accent group-active:bg-accent" />
            </div>
            <div className="messenger-header flex h-11 shrink-0 items-center gap-2 bg-[var(--ms-sidebar)] px-3 text-sm font-semibold text-white sm:px-4">
              {activeThreadId ? (
                <>
                  <MessagesSquare className="h-4 w-4 text-[var(--ms-text-muted)]" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">
                    {channelThreads.find(
                      (thread) =>
                        thread.id === activeThreadId &&
                        thread.channel_id === activeChannelId,
                    )?.name ?? "Thread"}
                  </span>
                  {canManageThread(activeThreadMeta) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void renameActiveThread()}
                        className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void setActiveThreadArchived(!activeThreadMeta?.archived)
                        }
                        className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                      >
                        {activeThreadMeta?.archived ? "Unarchive" : "Archive"}
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(null);
                      persistMiniThreadParam(null);
                    }}
                    className="rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10"
                  >
                    Close
                  </button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate">Voice Chat</span>
                  <button
                    type="button"
                    onClick={() => setVoiceChatOpen(false)}
                    className={`rounded-md px-2 py-1 text-xs font-medium text-[var(--ms-text)] hover:bg-white/10 ${
                      isMini || previewMode ? "" : "lg:hidden"
                    }`}
                  >
                    Close
                  </button>
                </>
              )}
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <ChatTimeline
                revealHiddenAuthors={moderationReveal}
                messages={visibleMessages}
                loading={
                  loadingChannelMessages ||
                  !relationListsReady ||
                  !inboundReady ||
                  (!!activeThreadId &&
                    threadMessagesLoadedFor !== activeThreadId &&
                    threadLoadFailedFor !== activeThreadId)
                }
                emptyIcon="hash"
                emptyTitle={`Welcome to ${visibleActiveChannel?.name ?? "voice"} chat`}
                emptyBody="This chat is for people in this voice channel. Messages stay with the channel."
                scrollKey={`voice:${activeChannelId ?? ""}:${activeThreadId ?? "main"}`}
                currentUserId={user?.id ?? null}
                currentUsername={profile?.username ?? null}
                roleNames={roleNames}
                channelNames={channelNames}
                mentionMaps={mentionMaps}
                canDeleteOthers={!previewMode && !viewAsRoleId && canManageMessages}
                reactionMap={reactionMap}
                customEmojis={customEmojis}
                emojiCatalog={emojiCatalog}
                serverNamesById={serverNamesById}
                preferredServerId={activeServer?.id ?? null}
                reactorNamesById={reactorNamesById}
                serverNickByUserId={serverNickByUserId}
                roleColorByUserId={roleColorByUserId}
                hasMore={activeThreadId ? threadHasMore : channelHasMore}
                loadingOlder={loadingOlderMessages}
                onLoadOlder={() => void loadOlderChannel()}
                jumpPending={!!jumpTarget || deepLinkJumpPending}
                disableGrouping={!!searchNeedle}
                readOnly={
                  previewMode ||
                  !!viewAsRoleId ||
                  !canPostInActiveThread ||
                  isTimedOut
                }
                canSend={canSendMessages}
                canAddReactions={canAddReactions}
                onReply={(message) => {
                if (sendingRef.current) return;
                beginChannelReply(message);
              }}
                onEdit={editChannel}
                onDelete={deleteChannel}
                onJumpToReply={jumpToMessage}
                onReact={
                  !viewAsRoleId && canPostInActiveThread && !isTimedOut
                    ? (messageId, emoji) => void toggleReaction(messageId, emoji)
                    : undefined
                }
                onTogglePin={
                  !viewAsRoleId && canManageMessages && !isTimedOut
                    ? (message) => void togglePin(message)
                    : undefined
                }
                onForward={
                  viewAsRoleId || isTimedOut
                    ? undefined
                    : (message) => setForwardMessage(message)
                }
                onMarkUnread={
                  viewAsRoleId
                    ? undefined
                    : (message) => void markMessageUnread(message)
                }
                onCreateThread={
                  previewMode || activeThreadId
                    ? undefined
                    : (message) => void createThreadFromMessage(message)
                }
                threadIdByStarterMessageId={threadIdByStarterMessageId}
                lockedMessageIds={archivedStarterIds}
                onCopyLink={
                  viewAsRoleId
                    ? undefined
                    : (message) => copyMessageLink(message)
                }
                pollVotesByMessage={visiblePollVotesByMessage}
                allowLinkEmbeds={authorCanEmbedLinks}
                onPollVote={
                  viewAsRoleId || isTimedOut
                    ? undefined
                    : (messageId, optionIndex) =>
                        void votePoll(messageId, optionIndex)
                }
                requestEditMessageId={
                  previewMode || viewAsRoleId || isTimedOut
                    ? null
                    : requestEditMessageId
                }
                onRequestEditConsumed={() => setRequestEditMessageId(null)}
              />
              {previewMode ? (
                <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                  You&apos;re previewing this server. Join to chat in{" "}
                  {visibleActiveChannel?.name ?? "voice"}.
                </div>
              ) : !canPostInActiveThread ? (
                <div className="border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] px-4 py-3 text-sm text-[#b5bac1]">
                  This thread is archived.
                </div>
              ) : (
              <MessageComposer
                key={`composer:${scope}`}
                placeholder={
                  viewAsRoleId
                    ? "Exit role preview to send messages"
                    : !canSendMessages
                      ? "You don't have permission to send messages"
                      : replyTo
                        ? isMessageHidden(replyTo.user_id)
                          ? "Reply to a hidden message"
                          : `Reply to @${replyTo.profiles?.username ?? "user"}`
                        : `Message ${visibleActiveChannel?.name ?? "voice"}`
                }
                draft={composerDraft}
                replyAuthor={
                  composerReply
                    ? isMessageHidden(composerReply.user_id)
                      ? "Blocked message"
                      : (composerReply.profiles?.username ?? "user")
                    : null
                }
                replyContent={
                  composerReply
                    ? isMessageHidden(composerReply.user_id)
                      ? "Blocked message"
                      : redactSpoilers(
                          displayUserFacingText(composerReply.content, mentionMaps),
                        )
                    : null
                }
                replyPing={replyPing}
                onReplyPingChange={(next) => {
                  if (sendingRef.current) return;
                  setReplyPing(next);
                }}
                pendingFiles={composerFiles}
                sending={sending}
                allowAttach={
                  canSendMessages && canAttachFiles && !viewAsRoleId
                }
                disabled={
                  !user || !canSendMessages || !!viewAsRoleId || isTimedOut
                }
                mentionSuggestions={mentionSuggestions}
                typingPeople={typingPeople}
                customEmojis={customEmojis}
                serverNamesById={serverNamesById}
                preferredServerId={activeServer?.id ?? null}
                onDraft={setDraft}
                onCancelReply={() => {
                  if (sendingRef.current) return;
                  setReplyTo(null);
                  setReplyPing(true);
                }}
                onFiles={(files) => void chooseFiles(files)}
                onRemoveFile={removePendingFile}
                onToggleFileSpoiler={togglePendingFileSpoiler}
                onPickGif={(gif) => void pickGif(gif)}
                stickers={serverStickers}
                onPickSticker={(sticker) => void pickSticker(sticker)}
                onOpenPoll={
                  canSendMessages && !viewAsRoleId
                    ? () => setPollOpen(true)
                    : undefined
                }
                onTyping={publishTyping}
                onTypingStop={publishTypingStop}
                onLimitReached={setError}
                onEditLastOwnMessage={editLastOwnMessage}
                onPersistDraft={(expanded) => {
                  draftsByScopeRef.current.set(scope, expanded);
                  if (scopeRef.current === scope) expandedDraftRef.current = expanded;
                }}
                onUnmountDraft={(expanded) => {
                  draftsByScopeRef.current.set(scope, expanded);
                  if (scopeRef.current !== scope) return;
                  expandedDraftRef.current = expanded;
                  setDraft(expanded);
                }}
                onSubmit={(content) => void sendChannel(content)}
              />
              )}
            </div>
          </aside>
        )}
      </div>
      </>
      )}

      {user && (
        <CreateServerModal
          open={createOpen}
          userId={user.id}
          onClose={() => setCreateOpen(false)}
          onCreated={(serverId) => {
            leftServerIdsRef.current.delete(serverId);
            membershipEpochRef.current += 1;
            void loadServers();
            navigate(messengerServerPath(serverId));
          }}
        />
      )}

      {user && activeServer && (
        <CreateCategoryModal
          open={createCategoryOpen && !isTimedOut}
          serverId={activeServer.id}
          onClose={() => setCreateCategoryOpen(false)}
          onCreated={(category) => {
            channelApplySeqRef.current += 1;
            catalogApplySeqRef.current += 1;
            const nextCategories = [
              ...categoriesCatalogRef.current.filter(
                (item) => item.id !== category.id,
              ),
              category,
            ].sort((a, b) => a.position - b.position);
            categoriesCatalogRef.current = nextCategories;
            setCategories(nextCategories);
            chromeSnapshotRef.current = {
              serverId: activeServer.id,
              channels: channelsCatalogRef.current,
              categories: nextCategories,
            };
          }}
        />
      )}

      {user && activeServer && (
        <CreateChannelModal
          open={createChannelOpen && !isTimedOut}
          serverId={activeServer.id}
          categories={categories.filter(
            (category) =>
              isServerOwner ||
              !!myPerms.ADMINISTRATOR ||
              manageableCategoryIds.has(category.id),
          )}
          existingNames={channels.map(
            (channel) => `${channel.type}:${channel.name}`,
          )}
          creatorRoleIds={myRoleIds.filter(
            (id) => !serverRoles.find((r) => r.id === id)?.is_default,
          )}
          creatorUserId={user.id}
          creatorIsAdmin={
            activeServer.owner_id === user.id ||
            serverRoles.some(
              (r) =>
                myRoleIds.includes(r.id) &&
                Boolean((r.permissions as Record<string, unknown> | null)?.ADMINISTRATOR),
            )
          }
          canManagePermissions={canManageRoles}
          initialType={createChannelType}
          initialCategoryId={createChannelCategoryId}
          onClose={() => setCreateChannelOpen(false)}
          onCreated={(channel) => {
            channelApplySeqRef.current += 1;
            catalogApplySeqRef.current += 1;
            const nextChannels = channelsCatalogRef.current.some(
              (item) => item.id === channel.id,
            )
              ? channelsCatalogRef.current
              : [...channelsCatalogRef.current, channel];
            channelsCatalogRef.current = nextChannels;
            setChannels(nextChannels);
            setChannelServerMap((prev) => ({
              ...prev,
              [channel.id]: activeServer.id,
            }));
            chromeSnapshotRef.current = {
              serverId: activeServer.id,
              channels: nextChannels,
              categories: categoriesCatalogRef.current,
            };
            navigate(messengerChannelPath(activeServer.id, channel.id));
          }}
        />
      )}

      {user && activeServer && (
        <EditChannelModal
          contained={isMini}
          open={!!editChannelId && !isTimedOut}
          channel={
            channels.find((channel) => channel.id === editChannelId) ?? null
          }
          roles={serverRoles}
          categories={categories.filter(
            (category) =>
              isServerOwner ||
              !!myPerms.ADMINISTRATOR ||
              manageableCategoryIds.has(category.id) ||
              category.id ===
                channels.find((channel) => channel.id === editChannelId)
                  ?.category_id,
          )}
          actorRoleIds={myRoleIds}
          actorUserId={user.id}
          canDuplicate={
            isServerOwner ||
            !!myPerms.ADMINISTRATOR ||
            !channels.find((channel) => channel.id === editChannelId)
              ?.category_id ||
            manageableCategoryIds.has(
              channels.find((channel) => channel.id === editChannelId)
                ?.category_id ?? "",
            )
          }
          actorIsAdmin={
            activeServer.owner_id === user.id ||
            serverRoles.some(
              (r) =>
                myRoleIds.includes(r.id) &&
                Boolean((r.permissions as Record<string, unknown> | null)?.ADMINISTRATOR),
            )
          }
          canEditPermissions={can(myPerms, PERMISSIONS.MANAGE_ROLES, {
            isOwner: isServerOwner,
            overrides: overridesFor(
              channels.find((channel) => channel.id === editChannelId),
            ),
            roleIds: myRoleIds,
      everyoneRoleId,
            userId: user.id,
          })}
          existingNames={channels
            .filter(
              (channel) =>
                channel.type ===
                (channels.find((row) => row.id === editChannelId)?.type ??
                  channel.type),
            )
            .map((channel) => channel.name)}
          onClose={() => setEditChannelId(null)}
          onSaved={(next) => {
            channelApplySeqRef.current += 1;
            catalogApplySeqRef.current += 1;
            const nextChannels = channelsCatalogRef.current.map((channel) =>
              channel.id === next.id ? next : channel,
            );
            channelsCatalogRef.current = nextChannels;
            setChannels(nextChannels);
            chromeSnapshotRef.current = {
              serverId: activeServer.id,
              channels: nextChannels,
              categories: categoriesCatalogRef.current,
            };
          }}
          onDuplicated={(next) => {
            channelApplySeqRef.current += 1;
            catalogApplySeqRef.current += 1;
            const insertPosition = next.position;
            const categoryId = next.category_id ?? null;
            const bumped = channelsCatalogRef.current.map((channel) => {
              if ((channel.category_id ?? null) !== categoryId) return channel;
              if (channel.id === next.id) return channel;
              if (channel.position >= insertPosition) {
                return { ...channel, position: channel.position + 1 };
              }
              return channel;
            });
            const nextChannels = [...bumped, next].sort(
              (a, b) => a.position - b.position,
            );
            channelsCatalogRef.current = nextChannels;
            setChannels(nextChannels);
            setChannelServerMap((prev) => ({
              ...prev,
              [next.id]: activeServer.id,
            }));
            chromeSnapshotRef.current = {
              serverId: activeServer.id,
              channels: nextChannels,
              categories: categoriesCatalogRef.current,
            };
            setEditChannelId(next.id);
            catalogReloadRef.current?.();
          }}
        />
      )}

      {user && activeServer && (
        <InvitePeopleModal
          open={inviteOpen && !isTimedOut}
          server={activeServer}
          userId={user.id}
          memberUserIds={memberUserIds}
          channelId={activeChannelId}
          canCreateServerInvites={canCreateServerInvites}
          onClose={() => setInviteOpen(false)}
        />
      )}

      <ForwardMessageModal
        open={
          !!forwardMessage &&
          (dmMode || canViewActiveChannel) &&
          !(pane === "server" && isTimedOut)
        }
        preview={
          forwardMessage?.content
            ? redactSpoilers(
                displayUserFacingText(forwardMessage.content, mentionMaps),
              )
            : ""
        }
        servers={servers}
        channelsByServer={forwardChannelsByServer ?? channelsByServerForForward}
        threads={visibleThreads}
        onClose={() => setForwardMessage(null)}
        onForward={(target) => void forwardToTarget(target)}
      />

      {user && (
        <CreateGroupDmModal
          open={groupDmOpen}
          userId={user.id}
          friends={friendsForGroup}
          onClose={() => setGroupDmOpen(false)}
          onCreated={(conversationId) => {
            setGroupDmOpen(false);
            void (async () => {
              await refreshThreads();
              navigate(messengerDmPath(conversationId));
            })();
          }}
        />
      )}

      <CreatePollModal
        contained={isMini}
        open={pollOpen && !isTimedOut}
        onClose={() => setPollOpen(false)}
        onCreate={(poll) => postPoll(poll)}
      />

      {user && activeServer && settingsOpen && settingsServerId === activeServer.id && (
        <ServerSettingsModal
          contained={isMini}
          open={canOpenServerSettings}
          server={activeServer}
          userId={user.id}
          members={members}
          channels={channels}
          categories={categories}
          initialTab={settingsTab}
          isOwner={isServerOwner}
          canManageServer={canManageServer || !!myPerms.ADMINISTRATOR}
          canManageChannels={canManageChannels}
          canManageRoles={canManageRoles || !!myPerms.ADMINISTRATOR}
          canKickMembers={canKickMembers || !!myPerms.ADMINISTRATOR}
          canBanMembers={canBanMembers || !!myPerms.ADMINISTRATOR}
          canTimeoutMembers={!!myPerms.TIMEOUT_MEMBERS || !!myPerms.ADMINISTRATOR}
          canManageNicknames={!!myPerms.MANAGE_NICKNAMES || !!myPerms.ADMINISTRATOR}
          canChangeNickname={!!myPerms.CHANGE_NICKNAME || !!myPerms.MANAGE_NICKNAMES || !!myPerms.ADMINISTRATOR}
          canCreateInvites={canCreateServerInvites}
          canManageEmojis={canManageEmojis || !!myPerms.ADMINISTRATOR}
          actorRoleIds={myRoleIds}
          isTimedOut={isTimedOut}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsServerId(null);
          }}
          onServerUpdated={(next) => {
            setServers((prev) => prev.map((server) => (server.id === next.id ? next : server)));
          }}
          onServerDeleted={(serverId) => {
            setSettingsOpen(false);
            setSettingsServerId(null);
            if (voice.connection?.serverId === serverId) {
              void voice.leaveVoice();
            }
            setServers((prev) => prev.filter((server) => server.id !== serverId));
            navigate(messengerHomePath());
          }}
          onChannelsChanged={(nextChannels, nextCategories) => {
            channelApplySeqRef.current += 1;
            catalogApplySeqRef.current += 1;
            const resolvedChannels =
              typeof nextChannels === "function"
                ? nextChannels(channelsCatalogRef.current)
                : nextChannels;
            const resolvedCategories =
              typeof nextCategories === "function"
                ? nextCategories(categoriesCatalogRef.current)
                : nextCategories;
            channelsCatalogRef.current = resolvedChannels;
            categoriesCatalogRef.current = resolvedCategories;
            setChannels(resolvedChannels);
            setCategories(resolvedCategories);
            if (chromeSnapshotRef.current?.serverId === activeServer.id) {
              chromeSnapshotRef.current = {
                serverId: activeServer.id,
                channels: resolvedChannels,
                categories: resolvedCategories,
              };
            }
            setChannelServerMap((prev) => {
              const next = { ...prev };
              for (const channel of resolvedChannels) {
                next[channel.id] = activeServer.id;
              }
              return next;
            });
          }}
          onMembersChanged={(next) => {
            setMembers((prev) => {
              const resolved = typeof next === "function" ? next(prev) : next;
              const prevById = new Map(prev.map((member) => [member.user_id, member]));
              const nextIds = new Set(resolved.map((member) => member.user_id));
              const now = Date.now();
              for (const member of prev) {
                if (!nextIds.has(member.user_id)) {
                  memberLeaveAtRef.current.set(member.user_id, now);
                  memberJoinAtRef.current.delete(member.user_id);
                }
              }
              for (const member of resolved) {
                const before = prevById.get(member.user_id);
                if (!before) continue;
                if (before.nickname !== member.nickname) {
                  memberNickAtRef.current.set(member.user_id, now);
                }
                if ((before.timed_out_until ?? null) !== (member.timed_out_until ?? null)) {
                  memberTimeoutAtRef.current.set(member.user_id, now);
                }
                if (before.roleIds.join(",") !== member.roleIds.join(",")) {
                  memberRoleAtRef.current.set(member.user_id, now);
                }
              }
              return resolved;
            });
          }}
          onRolesChanged={(next) => {
            rolesApplySeqRef.current += 1;
            setServerRoles(next);
          }}
          onEmojisChanged={() => {
            const serverIds = servers.map((server) => server.id);
            if (serverIds.length > 0) {
              const supabase = createClient();
              void supabase
                .from("server_emojis")
                .select("*")
                .in("server_id", serverIds)
                .order("name", { ascending: true })
                .then(({ data, error: emojiError }) => {
                  if (emojiError) return;
                  setCustomEmojis((data as ServerEmoji[]) ?? []);
                });
            }
            if (!activeServer) return;
            const serverId = activeServer.id;
            const requestId = ++stickerReloadSeq.current;
            const supabase = createClient();
            void supabase
              .from("server_stickers")
              .select("id, name, url")
              .eq("server_id", serverId)
              .then(({ data, error: stickersError }) => {
                if (stickersError) return;
                if (requestId !== stickerReloadSeq.current) return;
                if (routeServerRef.current !== serverId) return;
                setServerStickers(data ?? []);
              });
          }}
          onAutomodChanged={() => {
            if (!activeServer) return;
            const serverId = activeServer.id;
            const requestId = ++automodReloadSeq.current;
            const supabase = createClient();
            void supabase
              .from("server_automod_rules")
              .select("id, enabled, keywords, action")
              .eq("server_id", serverId)
              .then(({ data, error: automodError }) => {
                if (automodError) return;
                if (requestId !== automodReloadSeq.current) return;
                if (routeServerRef.current !== serverId) return;
                setAutomodRules((data as AutomodRule[]) ?? []);
              });
          }}
        />
      )}

      {leaveOpen && activeServer && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Cancel leave"
            onClick={() => setLeaveOpen(false)}
          />
          <div
            ref={leaveDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-server-title"
            className="relative z-10 w-full max-w-sm rounded-md border border-[var(--ms-border)] bg-[var(--ms-chat)] p-5 shadow-2xl"
          >
            <h2 id="leave-server-title" className="text-lg font-semibold text-white">Leave {activeServer.name}?</h2>
            <p className="mt-2 text-sm text-[#b5bac1]">
              You can rejoin later with an invite link.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLeaveOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void leaveServer()}
                className="rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white hover:bg-accent-hover"
              >
                Leave server
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-md border border-[var(--ms-border)] bg-[#111214] px-4 py-2.5 text-sm text-white shadow-lg shadow-black/40"
          role="status"
        >
          {toast}
        </div>
      )}
    </div>
    {sidebarFooter ? (
      <div className="shrink-0 border-t border-[var(--ms-border)] bg-[var(--ms-sidebar)] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:hidden">
        {sidebarFooter}
      </div>
    ) : null}
    </div>
  );
}
