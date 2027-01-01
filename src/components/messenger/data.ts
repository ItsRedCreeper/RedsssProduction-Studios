import { createClient } from "@/lib/supabase/client";
import type { Json, Tables } from "@/lib/supabase/database.types";
import type {
  ChatMessage,
  MiniProfile,
  Reaction,
  ReactionGroup,
  ReplyPreview,
} from "@/components/messenger/types";
import { normalizeProfileTags } from "@/lib/profile-tags";
import {
  loadProfilePresence,
  presenceOrOffline,
} from "@/lib/profile-presence";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatTimestamp(iso: string, now = Date.now()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const month = MONTHS[date.getMonth()];
  const day = date.getDate();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  const year = date.getFullYear();
  const yearPart =
    year !== new Date(now).getFullYear() ? `, ${year}` : "";
  return `${month} ${day}${yearPart}, ${hours}:${minutes} ${ampm}`;
}

/** Short time for compact message gutter hover (Discord-style). */
export function formatMessageTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${ampm}`;
}

/** Discord groups consecutive same-author messages within ~7 minutes. */
export const MESSAGE_GROUP_WINDOW_MS = 7 * 60 * 1000;

function sameLocalDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Whether `current` should render without avatar/username under `previous`
 * (Discord message grouping).
 */
export function shouldGroupWithPrevious(
  previous:
    | {
        user_id: string;
        created_at: string;
        content?: string | null;
        reply_to_id?: string | null;
        reply_to?: unknown;
        is_system?: boolean | null;
      }
    | null
    | undefined,
  current: {
    user_id: string;
    created_at: string;
    content?: string | null;
    reply_to_id?: string | null;
    reply_to?: unknown;
    is_system?: boolean | null;
  },
) {
  if (!previous) return false;
  // System notices (missed calls, pin alerts) never group under a user.
  const prevMissed =
    previous.is_system ||
    (typeof previous.content === "string" &&
      (previous.content.startsWith("[[missed_call]]|") ||
        previous.content.startsWith("__missed_call__|")));
  const curMissed =
    current.is_system ||
    (typeof current.content === "string" &&
      (current.content.startsWith("[[missed_call]]|") ||
        current.content.startsWith("__missed_call__|")));
  if (prevMissed || curMissed) return false;
  if (previous.user_id !== current.user_id) return false;
  // Replies start a new group so the reply preview sits under a full header.
  if (current.reply_to_id || current.reply_to) return false;
  const prevT = Date.parse(previous.created_at);
  const curT = Date.parse(current.created_at);
  if (Number.isNaN(prevT) || Number.isNaN(curT)) return false;
  if (Math.abs(curT - prevT) > MESSAGE_GROUP_WINDOW_MS) return false;
  if (!sameLocalDay(new Date(prevT), new Date(curT))) return false;
  return true;
}

/** Stable local calendar-day key for divider / grouping checks. */
export function localDayKey(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Day divider label: Today / Yesterday / Month Day, Year */
export function formatDayDivider(iso: string, now = Date.now()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const current = new Date(now);
  if (sameLocalDay(date, current)) return "Today";
  const yesterday = new Date(current);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameLocalDay(date, yesterday)) return "Yesterday";
  const month = MONTHS[date.getMonth()];
  const day = date.getDate();
  const year = date.getFullYear();
  if (year === current.getFullYear()) return `${month} ${day}`;
  return `${month} ${day}, ${year}`;
}

export type PresenceStatus = "online" | "idle" | "dnd" | "offline" | "invisible";

export function statusLabel(status: string | null | undefined) {
  const value = (status ?? "offline").toLowerCase();
  if (value === "online") return "Online";
  if (value === "idle") return "Idle";
  if (value === "dnd") return "Do Not Disturb";
  if (value === "invisible") return "Invisible";
  return "Offline";
}

export function isPresenceOnline(status: string | null | undefined) {
  const value = (status ?? "offline").toLowerCase();
  return value !== "offline" && value !== "invisible" && value !== "";
}

export function statusDotClass(status: string | null | undefined) {
  const value = (status ?? "offline").toLowerCase();
  if (value === "online") return "bg-[var(--ms-connected)]";
  if (value === "idle") return "bg-[#f0b232]";
  if (value === "dnd") return "bg-[#dc2626]";
  return "bg-[#80848e]";
}

export function byPosition<T extends { position: number; name: string }>(
  a: T,
  b: T,
) {
  if (a.position !== b.position) return a.position - b.position;
  return a.name.localeCompare(b.name);
}

export function nextCatalogPosition(
  rows: { position: number }[] | null | undefined,
) {
  let max = -1;
  for (const row of rows ?? []) {
    if (typeof row.position === "number" && row.position > max) {
      max = row.position;
    }
  }
  return max + 1;
}

export async function readNextChannelPosition(
  serverId: string,
  categoryId: string | null,
) {
  const supabase = createClient();
  const base = supabase
    .from("channels")
    .select("position")
    .eq("server_id", serverId);
  const { data, error } =
    categoryId == null
      ? await base.is("category_id", null)
      : await base.eq("category_id", categoryId);
  if (error) return { position: null as number | null, error };
  return { position: nextCatalogPosition(data), error: null };
}

export async function readNextCategoryPosition(serverId: string) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("channel_categories")
    .select("position")
    .eq("server_id", serverId);
  if (error) return { position: null as number | null, error };
  return { position: nextCatalogPosition(data), error: null };
}

export function safeFileName(name: string) {
  const cleaned = name.replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_");
  return (cleaned || "file").slice(0, 80);
}

export function makeInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

export function inviteUrl(code: string) {
  if (typeof window === "undefined") return `/invite/${code}`;
  return `${window.location.origin}/invite/${code}`;
}

export async function loadProfiles(ids: string[]): Promise<MiniProfile[]> {
  const loaded = await loadProfilesResult(ids);
  return loaded.profiles;
}

export async function loadProfilesResult(ids: string[]): Promise<{
  profiles: MiniProfile[];
  error: string | null;
}> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return { profiles: [], error: null };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, username, avatar_url, bio, banner_url, banner_color, profile_tags",
    )
    .in("id", unique);
  if (error || !data) {
    return { profiles: [], error: error?.message ?? "Could not load profiles." };
  }
  const presenceMap = await loadProfilePresence(unique);
  return {
    error: null,
    profiles: data.map((row) => {
      const presence = presenceOrOffline(presenceMap, row.id);
      return {
        id: row.id,
        username: row.username,
        avatar_url: row.avatar_url,
        status: presence.status,
        status_text: presence.status_text,
        last_seen_at: presence.last_seen_at,
        bio: row.bio,
        banner_url: row.banner_url,
        banner_color: row.banner_color,
        profile_tags: normalizeProfileTags(row.profile_tags),
      };
    }),
  };
}

export async function fillHiddenReplyAuthors(
  messages: ChatMessage[],
): Promise<ChatMessage[]> {
  const missing = [
    ...new Set(
      messages
        .filter(
          (message) =>
            message.reply_to &&
            !message.reply_to.user_id &&
            message.reply_to.content === "Original message was deleted.",
        )
        .map((message) => message.reply_to!.id),
    ),
  ];
  if (missing.length === 0) return messages;
  const supabase = createClient();
  const { data } = await supabase.rpc("hidden_reply_authors", {
    p_message_ids: missing,
  });
  if (!data?.length) return messages;
  const authors = new Map(data.map((row) => [row.id, row.user_id]));
  return messages.map((message) => {
    const authorId = message.reply_to ? authors.get(message.reply_to.id) : null;
    if (!authorId || !message.reply_to) return message;
    return {
      ...message,
      reply_to: {
        ...message.reply_to,
        user_id: authorId,
        content: "",
        profiles: null,
      },
    };
  });
}

export function hydrateMessages(
  rows: Tables<"messages">[],
  profiles: MiniProfile[],
  parents: Tables<"messages">[] = [],
  stubMissingParents = true,
): ChatMessage[] {
  const profileMap = new Map(
    profiles.map((profile) => [
      profile.id,
      { username: profile.username, avatar_url: profile.avatar_url },
    ]),
  );
  const byId = new Map<string, Tables<"messages">>();
  for (const row of parents) byId.set(row.id, row);
  for (const row of rows) byId.set(row.id, row);

  return rows.map((row) => {
    const parent = row.reply_to_id ? byId.get(row.reply_to_id) : undefined;
    let reply: ReplyPreview | null = null;
    if (parent) {
      reply = {
        id: parent.id,
        content: parent.content,
        user_id: parent.user_id,
        profiles: profileMap.get(parent.user_id) ?? null,
      };
    } else if (row.reply_to_id && stubMissingParents) {
      // Parent deleted or out of range — keep a stub so the reply bar doesn't vanish.
      reply = {
        id: row.reply_to_id,
        content: "Original message was deleted.",
        user_id: "",
        profiles: null,
      };
    }
    return {
      ...row,
      profiles: profileMap.get(row.user_id) ?? null,
      reply_to: reply,
    };
  });
}

/** Newest messages loaded per channel/DM open; scroll-up fetches the next page. */
export const CHANNEL_MESSAGE_PAGE_SIZE = 50;

type ChannelMessageRpcRow = Tables<"messages"> & {
  profiles?: { username: string; avatar_url: string | null } | null;
  reply_to?: ReplyPreview | null;
};

type ChannelMessagesPayload = {
  messages: ChannelMessageRpcRow[];
  reactions: Tables<"message_reactions">[];
};

function parseChannelMessagesPayload(data: unknown): ChannelMessagesPayload {
  const parsed = parseRpcJson(data);
  if (Array.isArray(parsed)) {
    return {
      messages: parsed as ChannelMessageRpcRow[],
      reactions: [],
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return { messages: [], reactions: [] };
  }
  const raw = parsed as Record<string, unknown>;
  const messages = Array.isArray(raw.messages)
    ? (raw.messages as ChannelMessageRpcRow[])
    : [];
  const reactions = Array.isArray(raw.reactions)
    ? (raw.reactions as Tables<"message_reactions">[])
    : [];
  return { messages, reactions };
}

function mapChannelMessageRows(rows: ChannelMessageRpcRow[]): ChatMessage[] {
  return rows.map((row) => {
    const { profiles, reply_to, ...message } = row;
    let preview = reply_to ?? null;
    if (!preview && message.reply_to_id) {
      preview = {
        id: message.reply_to_id,
        content: "Original message was deleted.",
        user_id: "",
        profiles: null,
      };
    }
    return {
      ...message,
      profiles: profiles
        ? { username: profiles.username, avatar_url: profiles.avatar_url }
        : null,
      reply_to: preview,
    };
  });
}

export async function hydrateDmMessageRows(
  rowsNewestFirst: Tables<"dm_messages">[],
) {
  const rows = [...dmRowsToMessages(rowsNewestFirst)].reverse();
  const present = new Set(rows.map((row) => row.id));
  const missingParentIds = [
    ...new Set(
      rows
        .map((row) => row.reply_to_id)
        .filter((id): id is string => !!id && !present.has(id)),
    ),
  ];

  const supabase = createClient();
  const loadParents = () =>
    missingParentIds.length > 0
      ? supabase.from("dm_messages").select("*").in("id", missingParentIds)
      : Promise.resolve({ data: [] as Tables<"dm_messages">[], error: null });

  const authorIds = rows.map((row) => row.user_id);
  let [parentResult, authorProfiles] = await Promise.all([
    loadParents(),
    loadProfiles(authorIds),
  ]);
  if (parentResult.error && missingParentIds.length > 0) {
    parentResult = await loadParents();
  }
  const parents = dmRowsToMessages(parentResult.data ?? []);
  const stubMissingParents = !parentResult.error;
  const missingAuthorIds = parents
    .map((row) => row.user_id)
    .filter((id) => !authorIds.includes(id));
  const extraProfiles =
    missingAuthorIds.length > 0 ? await loadProfiles(missingAuthorIds) : [];
  return fillHiddenReplyAuthors(
    hydrateMessages(
      rows,
      [...authorProfiles, ...extraProfiles],
      parents,
      stubMissingParents,
    ),
  );
}

export async function hydrateMessageRows(
  rowsNewestFirst: Tables<"messages">[],
) {
  const rows = [...rowsNewestFirst].reverse();
  const present = new Set(rows.map((row) => row.id));
  const missingParentIds = [
    ...new Set(
      rows
        .map((row) => row.reply_to_id)
        .filter((id): id is string => !!id && !present.has(id)),
    ),
  ];

  const supabase = createClient();
  const loadParents = () =>
    missingParentIds.length > 0
      ? supabase.from("messages").select("*").in("id", missingParentIds)
      : Promise.resolve({ data: [] as Tables<"messages">[], error: null });

  // Start author profiles in parallel with parent-message fetch.
  const authorIds = rows.map((row) => row.user_id);
  let [parentResult, authorProfiles] = await Promise.all([
    loadParents(),
    loadProfiles(authorIds),
  ]);
  if (parentResult.error && missingParentIds.length > 0) {
    parentResult = await loadParents();
  }
  const parents = parentResult.data ?? [];
  const stubMissingParents = !parentResult.error;
  const missingAuthorIds = parents
    .map((row) => row.user_id)
    .filter((id) => !authorIds.includes(id));
  const extraProfiles =
    missingAuthorIds.length > 0 ? await loadProfiles(missingAuthorIds) : [];
  return fillHiddenReplyAuthors(
    hydrateMessages(
      rows,
      [...authorProfiles, ...extraProfiles],
      parents,
      stubMissingParents,
    ),
  );
}

const messageLoadInflight = new Map<
  string,
  Promise<{
    messages: ChatMessage[];
    reactions: Tables<"message_reactions">[];
    hasMore: boolean;
    error: string | null;
  }>
>();

export async function loadChannelMessages(
  channelId: string,
  opts?: { limit?: number; before?: string | null; fresh?: boolean },
) {
  const limit = opts?.limit ?? CHANNEL_MESSAGE_PAGE_SIZE;
  const before = opts?.before ?? null;
  // Coalesce StrictMode / remount double-fetches for the same page.
  // Recover and gap-fill must not reuse an older in-flight snapshot.
  const key = `${channelId}:${limit}:${before ?? ""}`;
  if (!opts?.fresh) {
    const existing = messageLoadInflight.get(key);
    if (existing) return existing;
  }

  const supabase = createClient();

  async function viaTable(fallbackError?: string | null) {
    // Fallback for older deployments / hung or failed RPC.
    // Do not AbortSignal — under load PostgREST can take >8s and still 200;
    // aborting discards the successful response and leaves the chat hung.
    let query = supabase
      .from("messages")
      .select("*")
      .eq("channel_id", channelId)
      .is("thread_id", null)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (before) query = query.lt("created_at", before);
    const { data: rows, error: tableError } = await query;
    if (tableError || !rows) {
      return {
        messages: [] as ChatMessage[],
        reactions: [] as Tables<"message_reactions">[],
        hasMore: false,
        error: tableError?.message ?? fallbackError ?? "Failed to load messages",
      };
    }
    const messages = await hydrateMessageRows(rows);
    return {
      messages,
      reactions: [] as Tables<"message_reactions">[],
      reactionsLoaded: false,
      hasMore: rows.length >= limit,
      error: null as string | null,
    };
  }

  const run = (async () => {
    // One RPC: messages + author/reply profiles + reactions for this page.
    const { data, error } = await supabase.rpc("get_channel_messages", {
      p_channel_id: channelId,
      p_limit: limit,
      p_before: before,
    });

    if (error) {
      // Permission denials must not fall back — table SELECT is also gated, but
      // surfacing the error keeps deep links from looking like an empty channel.
      if (
        /view channel|not a server member|not authenticated/i.test(
          error.message,
        )
      ) {
        return {
          messages: [] as ChatMessage[],
          reactions: [] as Tables<"message_reactions">[],
          hasMore: false,
          error: error.message,
        };
      }
      return viaTable(error.message);
    }

    const payload = parseChannelMessagesPayload(data);
    return {
      messages: mapChannelMessageRows(payload.messages),
      reactions: payload.reactions,
      hasMore: payload.messages.length >= limit,
      error: null as string | null,
    };
  })().finally(() => {
    if (!opts?.fresh) messageLoadInflight.delete(key);
  });

  if (!opts?.fresh) messageLoadInflight.set(key, run);
  return run;
}

type PublicPreviewMember = {
  user_id: string;
  nickname: string | null;
  joined_at: string;
  username: string;
  avatar_url: string | null;
  status: string;
  status_text: string | null;
  last_seen_at: string | null;
  bio: string | null;
  banner_url: string | null;
  banner_color: string | null;
};

export type PublicServerPreview = {
  server: Tables<"servers">;
  channels: Tables<"channels">[];
  categories: Tables<"channel_categories">[];
  members: PublicPreviewMember[];
  member_count: number;
};

function parseRpcJson(data: unknown): unknown {
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as unknown;
    } catch {
      return null;
    }
  }
  return data;
}

function asPreviewPayload(data: unknown): Record<string, unknown> | null {
  const parsed = parseRpcJson(data);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

export async function loadPublicServerPreview(serverId: string) {
  const supabase = createClient();

  async function fetchOnce() {
    return supabase.rpc("get_public_server_preview", {
      p_server_id: serverId,
    });
  }

  let { data, error } = await fetchOnce();
  // One retry: first paint after navigation sometimes hits a cold auth/RPC race.
  if (!error && (data == null || !asPreviewPayload(data)?.server)) {
    await new Promise((resolve) => setTimeout(resolve, 80));
    ({ data, error } = await fetchOnce());
  }

  if (error) {
    return { preview: null as PublicServerPreview | null, error: error.message };
  }
  const raw = asPreviewPayload(data);
  const server = (raw?.server as Tables<"servers"> | null | undefined) ?? null;
  if (!raw || !server?.id) {
    // Confirm whether the server is actually undiscoverable vs a transient miss.
    const { data: publicRow } = await supabase
      .from("servers")
      .select("id")
      .eq("id", serverId)
      .eq("is_public", true)
      .maybeSingle();
    if (publicRow?.id) {
      ({ data, error } = await fetchOnce());
      if (error) {
        return {
          preview: null as PublicServerPreview | null,
          error: error.message,
        };
      }
      const retried = asPreviewPayload(data);
      const retriedServer =
        (retried?.server as Tables<"servers"> | null | undefined) ?? null;
      if (retried && retriedServer?.id) {
        return {
          preview: {
            server: retriedServer,
            channels: (retried.channels as Tables<"channels">[]) ?? [],
            categories:
              (retried.categories as Tables<"channel_categories">[]) ?? [],
            members: (retried.members as PublicPreviewMember[]) ?? [],
            member_count: Number(retried.member_count) || 0,
          } satisfies PublicServerPreview,
          error: null as string | null,
        };
      }
    }
    return {
      preview: null as PublicServerPreview | null,
      error: "This server is not available for preview.",
    };
  }
  return {
    preview: {
      server,
      channels: (raw.channels as Tables<"channels">[]) ?? [],
      categories: (raw.categories as Tables<"channel_categories">[]) ?? [],
      members: (raw.members as PublicPreviewMember[]) ?? [],
      member_count: Number(raw.member_count) || 0,
    } satisfies PublicServerPreview,
    error: null as string | null,
  };
}

type PublicPreviewMessageRow = Tables<"messages"> & {
  profiles?: {
    id: string;
    username: string;
    avatar_url: string | null;
    status?: string;
    status_text?: string | null;
    last_seen_at?: string | null;
    bio?: string | null;
    banner_url?: string | null;
    banner_color?: string | null;
  } | null;
  reply_to?: ChatMessage["reply_to"];
};

export async function loadPublicChannelMessages(
  channelId: string,
  opts?: { limit?: number; before?: string | null },
) {
  const supabase = createClient();
  const limit = opts?.limit ?? CHANNEL_MESSAGE_PAGE_SIZE;
  const { data, error } = await supabase.rpc("get_public_channel_messages", {
    p_channel_id: channelId,
    p_limit: limit,
    p_before: opts?.before ?? null,
  });
  if (error) {
    return {
      messages: [] as ChatMessage[],
      hasMore: false,
      error: error.message,
    };
  }
  const parsed = parseRpcJson(data);
  const rows = (
    Array.isArray(parsed) ? parsed : []
  ) as PublicPreviewMessageRow[];
  // Public RPC returns oldest→newest already.
  const chronological = [...rows].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const messages: ChatMessage[] = chronological.map((row) => {
    const { profiles, ...message } = row;
    return {
      ...message,
      profiles: profiles
        ? { username: profiles.username, avatar_url: profiles.avatar_url }
        : null,
      reply_to:
        row.reply_to && typeof row.reply_to === "object"
          ? (row.reply_to as ChatMessage["reply_to"])
          : null,
    };
  });
  const withReplies = messages.map((message) => {
    if (message.reply_to || !message.reply_to_id) return message;
    return {
      ...message,
      reply_to: {
        id: message.reply_to_id,
        content: "Original message was deleted.",
        user_id: "",
        profiles: null,
      },
    };
  });
  return {
    messages: await fillHiddenReplyAuthors(withReplies),
    hasMore: rows.length >= limit,
    error: null as string | null,
  };
}

const PUBLIC_PREVIEW_RPC_ID_LIMIT = 100;

function chunkIds(ids: string[], size = PUBLIC_PREVIEW_RPC_ID_LIMIT) {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/** Preview guests cannot read poll_votes. Tallies omit voter ids. */
export async function loadPublicPollVotes(messageIds: string[]) {
  const empty: Record<string, { user_id: string; option_index: number }[]> = {};
  if (messageIds.length === 0) return empty;
  const supabase = createClient();
  const votes: Record<string, { user_id: string; option_index: number }[]> = {};
  for (const id of messageIds) votes[id] = [];
  for (const batch of chunkIds(messageIds)) {
    const { data, error } = await supabase.rpc("get_public_poll_tallies", {
      p_message_ids: batch,
    });
    if (error) return null;
    const parsed = parseRpcJson(data);
    const rows = Array.isArray(parsed) ? parsed : [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const item = row as {
        message_id?: unknown;
        option_index?: unknown;
        votes?: unknown;
      };
      if (
        typeof item.message_id !== "string" ||
        typeof item.option_index !== "number" ||
        typeof item.votes !== "number"
      ) {
        continue;
      }
      const list = votes[item.message_id] ?? [];
      for (let i = 0; i < item.votes; i += 1) {
        list.push({
          user_id: `preview-tally-${i}`,
          option_index: item.option_index,
        });
      }
      votes[item.message_id] = list;
    }
  }
  return votes;
}

/** Preview guests cannot read message_reactions. Rows still omit hidden authors. */
export async function loadPublicMessageReactions(messageIds: string[]) {
  if (messageIds.length === 0) return [] as Tables<"message_reactions">[];
  const supabase = createClient();
  const rows: Tables<"message_reactions">[] = [];
  for (const batch of chunkIds(messageIds)) {
    const { data, error } = await supabase.rpc("get_public_message_reactions", {
      p_message_ids: batch,
    });
    if (error) return null;
    const parsed = parseRpcJson(data);
    if (!Array.isArray(parsed)) return null;
    rows.push(
      ...parsed.filter((row): row is Tables<"message_reactions"> => {
        if (!row || typeof row !== "object") return false;
        const item = row as Partial<Tables<"message_reactions">>;
        return (
          typeof item.id === "string" &&
          typeof item.message_id === "string" &&
          typeof item.user_id === "string" &&
          typeof item.emoji === "string"
        );
      }),
    );
  }
  return rows;
}

export async function loadThreadMessages(
  channelId: string,
  threadId: string,
  opts?: { before?: string | null },
) {
  const supabase = createClient();
  let query = supabase
    .from("messages")
    .select("*")
    .eq("channel_id", channelId)
    .eq("thread_id", threadId)
    .order("created_at", { ascending: false })
    .limit(CHANNEL_MESSAGE_PAGE_SIZE);
  if (opts?.before) query = query.lt("created_at", opts.before);
  const { data, error } = await query;
  if (error || !data) {
    return {
      messages: [] as ChatMessage[],
      hasMore: false,
      error: error?.message ?? "Failed to load thread messages",
    };
  }
  const messages = await hydrateMessageRows(data);
  return {
    messages,
    hasMore: data.length >= CHANNEL_MESSAGE_PAGE_SIZE,
    error: null as string | null,
  };
}

const MESSAGE_ID_CHUNK = 100;

export async function loadReactionsByMessageIds(
  table: "message_reactions" | "dm_message_reactions",
  ids: string[],
) {
  if (ids.length === 0) return [] as Tables<"message_reactions">[];
  const supabase = createClient();
  const rows: Tables<"message_reactions">[] = [];
  for (let i = 0; i < ids.length; i += MESSAGE_ID_CHUNK) {
    const batch = ids.slice(i, i + MESSAGE_ID_CHUNK);
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .in("message_id", batch);
    if (error) return null;
    rows.push(...((data ?? []) as Tables<"message_reactions">[]));
  }
  return rows;
}

export async function loadPollVotesByMessageIds(ids: string[]) {
  if (ids.length === 0) {
    return [] as { message_id: string; user_id: string; option_index: number }[];
  }
  const supabase = createClient();
  const rows: { message_id: string; user_id: string; option_index: number }[] =
    [];
  for (let i = 0; i < ids.length; i += MESSAGE_ID_CHUNK) {
    const batch = ids.slice(i, i + MESSAGE_ID_CHUNK);
    const { data, error } = await supabase
      .from("poll_votes")
      .select("message_id, user_id, option_index")
      .in("message_id", batch);
    if (error) return null;
    rows.push(...(data ?? []));
  }
  return rows;
}

/** Older page: messages strictly before `beforeCreatedAt` (oldest currently loaded). */
export async function loadOlderChannelMessages(
  channelId: string,
  beforeCreatedAt: string,
) {
  return loadChannelMessages(channelId, {
    before: beforeCreatedAt,
    limit: CHANNEL_MESSAGE_PAGE_SIZE,
  });
}

export async function loadOlderDmMessages(
  conversationId: string,
  beforeCreatedAt: string,
) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("dm_messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .lt("created_at", beforeCreatedAt)
    .order("created_at", { ascending: false })
    .limit(CHANNEL_MESSAGE_PAGE_SIZE);

  if (error || !data) {
    return {
      messages: [] as ChatMessage[],
      hasMore: false,
      error: error?.message ?? "Failed to load older messages",
    };
  }

  const messages = await hydrateDmMessageRows(data);
  return {
    messages,
    hasMore: data.length >= CHANNEL_MESSAGE_PAGE_SIZE,
    error: null as string | null,
  };
}

export async function loadSingleDmMessage(messageId: string) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("dm_messages")
    .select("*")
    .eq("id", messageId)
    .maybeSingle();
  if (error || !data) return null;
  const [hydrated] = await hydrateDmMessageRows([data]);
  return hydrated ?? null;
}

export async function loadSingleMessage(messageId: string) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("id", messageId)
    .maybeSingle();
  if (error || !data) return null;

  let parents: Tables<"messages">[] = [];
  if (data.reply_to_id) {
    const parent = await supabase
      .from("messages")
      .select("*")
      .eq("id", data.reply_to_id)
      .maybeSingle();
    if (parent.data) parents = [parent.data];
  }

  const profiles = await loadProfiles([
    data.user_id,
    ...parents.map((row) => row.user_id),
  ]);
  const [hydrated] = await fillHiddenReplyAuthors(
    hydrateMessages([data], profiles, parents),
  );
  return hydrated ?? null;
}

export function dmRowsToMessages(rows: Tables<"dm_messages">[]): Tables<"messages">[] {
  return rows.map((row) => ({
    id: row.id,
    channel_id: row.conversation_id,
    user_id: row.user_id,
    content: row.content,
    reply_to_id: row.reply_to_id,
    pinned: Boolean(row.pinned),
    is_system: Boolean(row.is_system),
    thread_id: null,
    message_kind: "default",
    poll: null,
    forwarded_from: row.forwarded_from ?? null,
    edited_at: row.edited_at,
    attachment_url: row.attachment_url ?? null,
    attachment_type: row.attachment_type ?? null,
    attachments: row.attachments ?? [],
    created_at: row.created_at,
  }));
}

export function groupReactions(
  reactions: Reaction[],
  userId: string | null,
): Record<string, ReactionGroup[]> {
  const buckets = new Map<string, Map<string, ReactionGroup>>();
  for (const reaction of reactions) {
    let emojis = buckets.get(reaction.message_id);
    if (!emojis) {
      emojis = new Map();
      buckets.set(reaction.message_id, emojis);
    }
    const current = emojis.get(reaction.emoji) ?? {
      emoji: reaction.emoji,
      count: 0,
      reacted: false,
      userIds: [] as string[],
    };
    current.count += 1;
    if (!current.userIds.includes(reaction.user_id)) {
      current.userIds.push(reaction.user_id);
    }
    if (userId && reaction.user_id === userId) current.reacted = true;
    emojis.set(reaction.emoji, current);
  }

  const result: Record<string, ReactionGroup[]> = {};
  for (const [messageId, emojis] of buckets) {
    result[messageId] = [...emojis.values()];
  }
  return result;
}

export function upsertReaction(prev: Reaction[], row: Reaction): Reaction[] {
  if (prev.some((reaction) => reaction.id === row.id)) return prev;
  const tempIndex = prev.findIndex(
    (reaction) =>
      reaction.id.startsWith("temp-") &&
      reaction.message_id === row.message_id &&
      reaction.user_id === row.user_id &&
      reaction.emoji === row.emoji,
  );
  if (tempIndex >= 0) {
    const next = [...prev];
    next[tempIndex] = row;
    return next;
  }
  return [...prev, row];
}

export async function uploadAttachment(
  userId: string,
  file: File,
  signal?: AbortSignal,
  scope?: { channelId?: string | null; conversationId?: string | null },
) {
  const { fitImageToMaxBytes, MESSAGE_ATTACHMENT_MAX_BYTES } = await import(
    "@/lib/compress-image"
  );
  const { measureImage } = await import("@/lib/message-media");
  if (signal?.aborted) {
    return { attachment: null as null, error: "aborted" };
  }
  const fitted = await fitImageToMaxBytes(file, MESSAGE_ATTACHMENT_MAX_BYTES, {
    maxEdge: 4096,
  });
  if (fitted.error) {
    return {
      attachment: null as null,
      error: fitted.error,
    };
  }
  if (signal?.aborted) {
    return { attachment: null as null, error: "aborted" };
  }

  const uploadFile = fitted.file;
  const dims = await measureImage(uploadFile);
  if (signal?.aborted) {
    return { attachment: null as null, error: "aborted" };
  }
  const supabase = createClient();
  // Scoped paths so storage SELECT cannot list the whole bucket.
  if (!scope?.channelId && !scope?.conversationId) {
    return {
      attachment: null as null,
      error: "Attachment scope (channel or conversation) is required.",
    };
  }
  const path = scope.channelId
    ? `c/${scope.channelId}/${userId}/${Date.now()}-${safeFileName(uploadFile.name)}`
    : `d/${scope.conversationId}/${userId}/${Date.now()}-${safeFileName(uploadFile.name)}`;
  const { error } = await supabase.storage
    .from("message-attachments")
    .upload(path, uploadFile, {
      contentType: uploadFile.type || "application/octet-stream",
      upsert: false,
    });
  if (error) {
    return { attachment: null as null, error: error.message };
  }
  if (signal?.aborted) {
    void supabase.storage.from("message-attachments").remove([path]);
    return { attachment: null as null, error: "aborted" };
  }
  // Shorter signed TTL — re-sign on read when needed.
  const { data: signed, error: signError } = await supabase.storage
    .from("message-attachments")
    .createSignedUrl(path, 60 * 60);
  if (signError || !signed?.signedUrl) {
    void supabase.storage.from("message-attachments").remove([path]);
    return {
      attachment: null as null,
      error: signError?.message ?? "Could not sign attachment URL.",
    };
  }
  return {
    attachment: {
      url: signed.signedUrl,
      type: uploadFile.type || "application/octet-stream",
      name: uploadFile.name,
      size: uploadFile.size,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
    },
    path,
    error: null as string | null,
  };
}

export async function removeUploadedAttachments(paths: string[]) {
  if (paths.length === 0) return;
  const supabase = createClient();
  await supabase.storage.from("message-attachments").remove(paths);
}

/** Re-sign legacy public attachment URLs after the bucket was made private. */
export async function resolveAttachmentUrl(url: string) {
  if (!url) return url;
  if (url.startsWith("blob:")) return url;
  const marker = "/message-attachments/";
  const idx = url.indexOf(marker);
  if (idx === -1) return "";
  const path = decodeURIComponent(
    url.slice(idx + marker.length).split("?")[0] ?? "",
  );
  if (!path) return "";
  const supabase = createClient();
  const { data } = await supabase.storage
    .from("message-attachments")
    .createSignedUrl(path, 60 * 60);
  if (data?.signedUrl) return data.signedUrl;

  // Preview guests fail storage SELECT. The API rechecks preview visibility
  // and returns a short-lived URL. Never fall back to the stored object URL.
  try {
    const res = await fetch(
      `/api/preview-attachment?path=${encodeURIComponent(path)}`,
      { credentials: "same-origin" },
    );
    if (!res.ok) return "";
    const body = (await res.json()) as { url?: string };
    return typeof body.url === "string" ? body.url : "";
  } catch {
    return "";
  }
}

const channelReadWriteChains = new Map<string, Promise<unknown>>();
const dmReadWriteChains = new Map<string, Promise<unknown>>();

export function enqueueChannelReadWrite<T>(
  channelId: string,
  work: () => Promise<T>,
): Promise<T> {
  const previous = channelReadWriteChains.get(channelId) ?? Promise.resolve();
  const next = previous.then(work, work);
  channelReadWriteChains.set(channelId, next);
  return next;
}

export async function saveChannelRead(
  userId: string,
  channelId: string,
  at: string,
  opts?: { rewind?: boolean },
) {
  const supabase = createClient();
  const row = { user_id: userId, channel_id: channelId, last_read_at: at };
  if (!opts?.rewind) {
    const advanced = await supabase
      .from("user_channel_reads")
      .update({ last_read_at: at })
      .eq("user_id", userId)
      .eq("channel_id", channelId)
      .lt("last_read_at", at)
      .select("user_id");
    if (advanced.error) return advanced.error.message;
    if ((advanced.data?.length ?? 0) > 0) return null;
    const existing = await supabase
      .from("user_channel_reads")
      .select("last_read_at")
      .eq("user_id", userId)
      .eq("channel_id", channelId)
      .maybeSingle();
    if (existing.error) return existing.error.message;
    if (existing.data) {
      if (Date.parse(existing.data.last_read_at) >= Date.parse(at)) return null;
      const retried = await supabase
        .from("user_channel_reads")
        .update({ last_read_at: at })
        .eq("user_id", userId)
        .eq("channel_id", channelId)
        .lt("last_read_at", at)
        .select("user_id");
      if (retried.error) return retried.error.message;
      if ((retried.data?.length ?? 0) > 0) return null;
      const again = await supabase
        .from("user_channel_reads")
        .select("last_read_at")
        .eq("user_id", userId)
        .eq("channel_id", channelId)
        .maybeSingle();
      if (again.error) return again.error.message;
      if (
        again.data &&
        Date.parse(again.data.last_read_at) >= Date.parse(at)
      ) {
        return null;
      }
      return "Could not advance the channel read cursor.";
    }
    const inserted = await supabase.from("user_channel_reads").insert(row);
    if (!inserted.error) return null;
    const retried = await supabase
      .from("user_channel_reads")
      .update({ last_read_at: at })
      .eq("user_id", userId)
      .eq("channel_id", channelId)
      .lt("last_read_at", at)
      .select("user_id");
    if (retried.error) return retried.error.message;
    if ((retried.data?.length ?? 0) > 0) return null;
    const afterInsert = await supabase
      .from("user_channel_reads")
      .select("last_read_at")
      .eq("user_id", userId)
      .eq("channel_id", channelId)
      .maybeSingle();
    if (afterInsert.error) return afterInsert.error.message;
    if (
      afterInsert.data &&
      Date.parse(afterInsert.data.last_read_at) >= Date.parse(at)
    ) {
      return null;
    }
    return inserted.error.message;
  }
  const upserted = await supabase
    .from("user_channel_reads")
    .upsert(row, { onConflict: "user_id,channel_id" });
  if (!upserted.error) return null;

  const updated = await supabase
    .from("user_channel_reads")
    .update({ last_read_at: at })
    .eq("user_id", userId)
    .eq("channel_id", channelId)
    .select("user_id");
  if (!updated.error && (updated.data?.length ?? 0) > 0) return null;

  const inserted = await supabase.from("user_channel_reads").insert(row);
  return inserted.error?.message ?? upserted.error.message;
}

export function enqueueDmReadWrite<T>(
  conversationId: string,
  work: () => Promise<T>,
): Promise<T> {
  const previous = dmReadWriteChains.get(conversationId) ?? Promise.resolve();
  const next = previous.then(work, work);
  dmReadWriteChains.set(conversationId, next);
  return next;
}

export async function saveDmRead(
  userId: string,
  conversationId: string,
  at: string,
  opts?: { rewind?: boolean },
) {
  const supabase = createClient();
  const row = {
    user_id: userId,
    conversation_id: conversationId,
    last_read_at: at,
  };
  if (!opts?.rewind) {
    const advanced = await supabase
      .from("user_dm_reads")
      .update({ last_read_at: at })
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .lt("last_read_at", at)
      .select("user_id");
    if (advanced.error) return advanced.error.message;
    if ((advanced.data?.length ?? 0) > 0) return null;
    const existing = await supabase
      .from("user_dm_reads")
      .select("last_read_at")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .maybeSingle();
    if (existing.error) return existing.error.message;
    if (existing.data) {
      if (Date.parse(existing.data.last_read_at) >= Date.parse(at)) return null;
      const retried = await supabase
        .from("user_dm_reads")
        .update({ last_read_at: at })
        .eq("user_id", userId)
        .eq("conversation_id", conversationId)
        .lt("last_read_at", at)
        .select("user_id");
      if (retried.error) return retried.error.message;
      if ((retried.data?.length ?? 0) > 0) return null;
      const again = await supabase
        .from("user_dm_reads")
        .select("last_read_at")
        .eq("user_id", userId)
        .eq("conversation_id", conversationId)
        .maybeSingle();
      if (again.error) return again.error.message;
      if (
        again.data &&
        Date.parse(again.data.last_read_at) >= Date.parse(at)
      ) {
        return null;
      }
      return "Could not advance the DM read cursor.";
    }
    const inserted = await supabase.from("user_dm_reads").insert(row);
    if (!inserted.error) return null;
    const retried = await supabase
      .from("user_dm_reads")
      .update({ last_read_at: at })
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .lt("last_read_at", at)
      .select("user_id");
    if (retried.error) return retried.error.message;
    if ((retried.data?.length ?? 0) > 0) return null;
    const afterInsert = await supabase
      .from("user_dm_reads")
      .select("last_read_at")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .maybeSingle();
    if (afterInsert.error) return afterInsert.error.message;
    if (
      afterInsert.data &&
      Date.parse(afterInsert.data.last_read_at) >= Date.parse(at)
    ) {
      return null;
    }
    return inserted.error.message;
  }
  const upserted = await supabase
    .from("user_dm_reads")
    .upsert(row, { onConflict: "user_id,conversation_id" });
  if (!upserted.error) return null;
  const updated = await supabase
    .from("user_dm_reads")
    .update({ last_read_at: at })
    .eq("user_id", userId)
    .eq("conversation_id", conversationId)
    .select("user_id");
  if (!updated.error && (updated.data?.length ?? 0) > 0) return null;
  const inserted = await supabase.from("user_dm_reads").insert(row);
  return inserted.error?.message ?? upserted.error.message;
}

export async function saveVoiceState(row: Tables<"voice_states">) {
  const supabase = createClient();
  const upserted = await supabase
    .from("voice_states")
    .upsert(row, { onConflict: "user_id" });
  if (!upserted.error) return null;

  const updated = await supabase
    .from("voice_states")
    .update({
      channel_id: row.channel_id,
      server_id: row.server_id,
      muted: row.muted,
      deafened: row.deafened,
      camera_on: row.camera_on,
      screen_on: row.screen_on,
      speaking: row.speaking,
      updated_at: row.updated_at,
    })
    .eq("user_id", row.user_id)
    .select("user_id");
  if (!updated.error && (updated.data?.length ?? 0) > 0) return null;

  const inserted = await supabase.from("voice_states").insert(row);
  return inserted.error?.message ?? upserted.error.message;
}

export const CHANNEL_CATEGORY_PUBLIC_SELECT =
  "id, server_id, name, position, created_at";

export const CHANNEL_PUBLIC_SELECT =
  "id, server_id, name, type, category_id, topic, position, slowmode_seconds, nsfw, permissions_synced, created_at";

type ChannelPublicRow = Omit<Tables<"channels">, "permission_overrides"> & {
  permission_overrides?: Json;
};

export function withChannelOverrides(
  rows: ChannelPublicRow[] | null | undefined,
  overridesById?: Map<string, Json>,
): Tables<"channels">[] {
  return (rows ?? []).map((row) => ({
    ...row,
    permission_overrides:
      overridesById?.get(row.id) ?? row.permission_overrides ?? {},
  }));
}

export async function loadChannelViewerIds(channelId: string) {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("list_channel_viewers", {
    p_channel_id: channelId,
  });
  const ids = new Set<string>();
  if (error) return { ids, error: error.message };
  for (const row of data ?? []) {
    if (row?.user_id) ids.add(row.user_id);
  }
  return { ids, error: null as string | null };
}

export async function loadReadableChannelOverrideMap(serverId: string) {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(
    "list_readable_channel_overrides",
    { p_server_id: serverId },
  );
  const map = new Map<string, Json>();
  if (error) return { map, error: error.message };
  for (const row of data ?? []) {
    if (row?.id) map.set(row.id, row.permission_overrides ?? {});
  }
  return { map, error: null as string | null };
}

export async function fetchServerChannelsWithOverrides(serverId: string) {
  const supabase = createClient();
  const [{ data, error }, overrides] = await Promise.all([
    supabase
      .from("channels")
      .select(CHANNEL_PUBLIC_SELECT)
      .eq("server_id", serverId),
    loadReadableChannelOverrideMap(serverId),
  ]);
  if (error) {
    return { data: null, error };
  }
  if (overrides.error) {
    return { data: null, error: { message: overrides.error } };
  }
  return {
    data: withChannelOverrides(data as ChannelPublicRow[], overrides.map),
    error: null,
  };
}

export async function fetchChannelWithOverrides(
  channelId: string,
  serverId: string,
) {
  const supabase = createClient();
  const [{ data, error }, overrides] = await Promise.all([
    supabase
      .from("channels")
      .select(CHANNEL_PUBLIC_SELECT)
      .eq("id", channelId)
      .maybeSingle(),
    loadReadableChannelOverrideMap(serverId),
  ]);
  if (error || !data) {
    return { data: null, error };
  }
  if (overrides.error || !overrides.map.has(channelId)) {
    return {
      data: null,
      error: {
        message:
          overrides.error ?? "Could not read this channel’s access settings.",
      },
    };
  }
  return {
    data: withChannelOverrides([data as ChannelPublicRow], overrides.map)[0] ?? null,
    error: null,
  };
}

type CategoryPublicRow = Pick<
  Tables<"channel_categories">,
  "id" | "server_id" | "name" | "position" | "created_at"
> & {
  permission_overrides?: Json;
};

export function withCategoryOverrides(
  rows: CategoryPublicRow[] | null | undefined,
  overridesById?: Map<string, Json>,
): Tables<"channel_categories">[] {
  return (rows ?? []).map((row) => ({
    id: row.id,
    server_id: row.server_id,
    name: row.name,
    position: row.position,
    created_at: row.created_at,
    permission_overrides:
      overridesById?.get(row.id) ?? row.permission_overrides ?? {},
  }));
}

export async function loadReadableCategoryOverrideMap(serverId: string) {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(
    "list_readable_category_overrides",
    { p_server_id: serverId },
  );
  const map = new Map<string, Json>();
  if (error) return { map, error: error.message };
  for (const row of data ?? []) {
    if (row?.id) map.set(row.id, row.permission_overrides ?? {});
  }
  return { map, error: null as string | null };
}

export async function fetchServerCategoriesWithOverrides(serverId: string) {
  const supabase = createClient();
  const [{ data, error }, overrides] = await Promise.all([
    supabase
      .from("channel_categories")
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .eq("server_id", serverId),
    loadReadableCategoryOverrideMap(serverId),
  ]);
  if (error) {
    return { data: null, error };
  }
  return {
    data: withCategoryOverrides(data, overrides.map),
    error: overrides.error
      ? { message: overrides.error }
      : null,
  };
}

export async function fetchCategoryWithOverrides(
  categoryId: string,
  serverId: string,
) {
  const supabase = createClient();
  const [{ data, error }, overrides] = await Promise.all([
    supabase
      .from("channel_categories")
      .select(CHANNEL_CATEGORY_PUBLIC_SELECT)
      .eq("id", categoryId)
      .maybeSingle(),
    loadReadableCategoryOverrideMap(serverId),
  ]);
  if (error || !data) {
    return { data: null, error };
  }
  if (overrides.error || !overrides.map.has(categoryId)) {
    return {
      data: null,
      error: {
        message:
          overrides.error ?? "Could not read this category’s access settings.",
      },
    };
  }
  return {
    data: withCategoryOverrides([data], overrides.map)[0] ?? null,
    error: null,
  };
}

/** Category maps are required for synced children. Unsynced children keep their own maps. */
export async function fetchCategoryOverridesForChannelSave(
  channel: {
    category_id?: string | null;
    permissions_synced?: boolean | null;
  },
  serverId: string,
) {
  if (!channel.category_id) {
    return { data: null, error: null, required: false };
  }
  const result = await fetchCategoryWithOverrides(channel.category_id, serverId);
  if (result.data) {
    return { data: result.data, error: null, required: true };
  }
  if (!channel.permissions_synced) {
    return { data: null, error: null, required: false };
  }
  return {
    data: null,
    error: result.error ?? {
      message: "Could not read this category’s access settings.",
    },
    required: true,
  };
}

export async function fetchLastMessageMap(
  channelIds: string[],
  excludeUserIds?: Iterable<string>,
) {
  const map: Record<string, string> = {};
  const failedIds = new Set<string>();
  if (channelIds.length === 0) return { map, failedIds };
  const exclude = new Set(excludeUserIds ?? []);
  const supabase = createClient();
  const pageSize = 40;
  await Promise.all(
    channelIds.map(async (channelId) => {
      // System rows and hidden authors are skipped in JS, so a short page of
      // pin notices must not hide an older real message.
      for (let page = 0; page < 4; page += 1) {
        const from = page * pageSize;
        const { data, error } = await supabase
          .from("messages")
          .select("created_at, user_id, thread_id, is_system")
          .eq("channel_id", channelId)
          .is("thread_id", null)
          .order("created_at", { ascending: false })
          .range(from, from + pageSize - 1);
        if (error) {
          failedIds.add(channelId);
          return;
        }
        const rows = data ?? [];
        const hit = rows.find(
          (row) =>
            !row.is_system && (!row.user_id || !exclude.has(row.user_id)),
        );
        if (hit?.created_at) {
          map[channelId] = hit.created_at;
          return;
        }
        if (rows.length < pageSize) return;
      }
    }),
  );
  return { map, failedIds };
}
