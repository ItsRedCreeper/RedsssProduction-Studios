/**
 * Discord-style mentions: store IDs in message text, show display names in the UI.
 * Tokens:
 *   <@userId>   user
 *   <@&roleId>  role
 *   <#channelId> channel
 *
 * Plain `@Name` / `#channel` (including spaces) are accepted in the composer and
 * encoded to tokens on send via longest-name matching — same idea as Discord's
 * picker inserting an atomic mention instead of free-typed text.
 */

export type MentionUser = { id: string; username: string };

/** Encode both a unique nickname and the username when they differ. */
export function uniqueMentionPickerLabel(
  member: { id: string; username: string; nickname?: string | null },
  members: { id: string; username: string; nickname?: string | null }[],
  reservedNames: string[] = [],
): string {
  const counts = new Map<string, number>();
  for (const row of members) {
    const nick = row.nickname?.trim() ?? "";
    if (nick) {
      counts.set(nick.toLowerCase(), (counts.get(nick.toLowerCase()) ?? 0) + 1);
    }
    if (!nick || nick.toLowerCase() !== row.username.toLowerCase()) {
      const key = row.username.trim().toLowerCase();
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  for (const reserved of reservedNames) {
    const key = reserved.trim().toLowerCase();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const nick = member.nickname?.trim() ?? "";
  if (nick && (counts.get(nick.toLowerCase()) ?? 0) === 1) return nick;
  if ((counts.get(member.username.trim().toLowerCase()) ?? 0) === 1) {
    return member.username;
  }
  return `<@${member.id}>`;
}

export function uniqueRolePickerLabel(
  role: { id: string; name: string },
  roles: { id: string; name: string }[],
  reservedNames: string[] = [],
): string {
  const key = role.name.trim().toLowerCase();
  if (!key) return `<@&${role.id}>`;
  const duplicate =
    roles.filter((row) => row.name.trim().toLowerCase() === key).length !== 1;
  const reserved = reservedNames.some(
    (name) => name.trim().toLowerCase() === key,
  );
  if (duplicate || reserved) return `<@&${role.id}>`;
  return role.name;
}

export function mentionUsersForEncode(
  members: { id: string; username: string; nickname?: string | null }[],
): MentionUser[] {
  const users: MentionUser[] = [];
  for (const member of members) {
    const nick = member.nickname?.trim() ?? "";
    if (nick) users.push({ id: member.id, username: nick });
    if (
      member.username.trim() &&
      (!nick || nick.toLowerCase() !== member.username.toLowerCase())
    ) {
      users.push({ id: member.id, username: member.username });
    }
  }
  return users;
}
export type MentionRole = { id: string; name: string };
export type MentionChannel = { id: string; name: string };

export type MentionMaps = {
  usersById: Record<string, MentionUser>;
  rolesById: Record<string, MentionRole>;
  channelsById: Record<string, MentionChannel>;
};

const TOKEN_RE = /<@&([0-9a-f-]{36})>|<@([0-9a-f-]{36})>|<\#([0-9a-f-]{36})>/gi;

/** Letters, numbers, `_`, marks, and default-ignorables keep a mention mid-word. */
export const MENTION_WORD_CHAR_CLASS =
  String.raw`\p{L}\p{N}\p{M}_\p{Cf}\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}`;

const MENTION_WORD_CHAR_RE = new RegExp(`[${MENTION_WORD_CHAR_CLASS}]`, "u");

export function isMentionWordChar(value: string) {
  return value.length > 0 && MENTION_WORD_CHAR_RE.test(value);
}

export function mentionEncodePrefix() {
  return `(^|[^${MENTION_WORD_CHAR_CLASS}])`;
}

export function mentionEncodeSuffix() {
  return `(?=$|[^${MENTION_WORD_CHAR_CLASS}])`;
}

export function mentionChipLookbehind() {
  return `(?<![${MENTION_WORD_CHAR_CLASS}])`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isBroadcastMentionName(name: string) {
  const cleaned = name.trim().toLowerCase();
  return (
    cleaned === "everyone" ||
    cleaned === "here" ||
    cleaned === "@everyone" ||
    cleaned === "@here"
  );
}

/** Mask code and URLs so mention encoding cannot rewrite text inside them. */
function withProtectedMarkup(
  content: string,
  transform: (masked: string) => string,
): string {
  const held: string[] = [];
  const hold = (match: string) => {
    const index = held.length;
    held.push(match);
    return `\0HOLD${index}\0`;
  };
  const masked = content
    .replace(/```[\s\S]*?```/g, hold)
    .replace(/`[^`]+`/g, hold)
    .replace(/https?:\/\/[^\s<>]+/gi, hold);
  const transformed = transform(masked);
  return transformed.replace(/\0HOLD(\d+)\0/g, (_match, index: string) => {
    return held[Number(index)] ?? "";
  });
}

/** Convert plain @names / #channels in composer text into Discord-like ID tokens. */
export function encodeMentions(
  content: string,
  opts: {
    users: MentionUser[];
    roles: MentionRole[];
    channels: MentionChannel[];
  },
): string {
  return withProtectedMarkup(content, (masked) => {
    let next = masked;

    const channels = [...opts.channels].sort((a, b) => b.name.length - a.name.length);
    for (const channel of channels) {
      if (!channel.name) continue;
      const re = new RegExp(
        `${mentionEncodePrefix()}#${escapeRegExp(channel.name)}${mentionEncodeSuffix()}`,
        "giu",
      );
      next = next.replace(re, `$1<#${channel.id}>`);
    }

    const roleCounts = new Map<string, number>();
    for (const role of opts.roles) {
      const key = role.name.trim().toLowerCase();
      if (!key) continue;
      roleCounts.set(key, (roleCounts.get(key) ?? 0) + 1);
    }
    const roles = [...opts.roles].sort((a, b) => b.name.length - a.name.length);
    for (const role of roles) {
      if (!role.name || isBroadcastMentionName(role.name)) continue;
      if ((roleCounts.get(role.name.trim().toLowerCase()) ?? 0) !== 1) continue;
      const re = new RegExp(
        `${mentionEncodePrefix()}@${escapeRegExp(role.name)}${mentionEncodeSuffix()}`,
        "giu",
      );
      next = next.replace(re, `$1<@&${role.id}>`);
    }

    const reservedRoleNames = new Set(
      opts.roles
        .map((role) => role.name.trim().toLowerCase())
        .filter(Boolean),
    );
    const labelCounts = new Map<string, number>();
    for (const user of opts.users) {
      const key = user.username.trim().toLowerCase();
      if (!key) continue;
      labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
    }
    const users = [...opts.users].sort(
      (a, b) => b.username.length - a.username.length,
    );
    for (const user of users) {
      if (!user.username || isBroadcastMentionName(user.username)) continue;
      if ((labelCounts.get(user.username.trim().toLowerCase()) ?? 0) !== 1) {
        continue;
      }
      if (reservedRoleNames.has(user.username.trim().toLowerCase())) {
        continue;
      }
      const re = new RegExp(
        `${mentionEncodePrefix()}@${escapeRegExp(user.username)}${mentionEncodeSuffix()}`,
        "giu",
      );
      next = next.replace(re, `$1<@${user.id}>`);
    }

    return next;
  });
}

export function extractMentionUserIds(content: string): string[] {
  const ids = new Set<string>();
  const re = /<@(?!&)([0-9a-f-]{36})>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) ids.add(match[1]);
  return [...ids];
}

export function extractMentionRoleIds(content: string): string[] {
  const ids = new Set<string>();
  const re = /<@&([0-9a-f-]{36})>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) ids.add(match[1]);
  return [...ids];
}

/** Strip @everyone / @here and role mention tokens when the author lacks permission. */
export function stripUnauthorizedEveryoneMentions(content: string): string {
  return withProtectedMarkup(content, (masked) =>
    masked
      .replace(/<@&[0-9a-f-]{36}>/gi, "")
      .replace(
        new RegExp(
          `${mentionEncodePrefix()}@(everyone|here)${mentionEncodeSuffix()}`,
          "giu",
        ),
        "$1",
      ),
  );
}

export function contentHasMentionSignal(content: string): boolean {
  return (
    /<@[0-9a-f-]{36}>/i.test(content) ||
    /<@&[0-9a-f-]{36}>/i.test(content) ||
    new RegExp(
      `${mentionEncodePrefix()}@(everyone|here)${mentionEncodeSuffix()}`,
      "iu",
    ).test(content) ||
    content.includes("@")
  );
}

/** Turn stored `<@id>` / `<@&id>` / `<#id>` tokens into readable @Name / #channel text. */
export function displayMentionText(content: string, maps?: MentionMaps | null): string {
  if (!content) return content;
  return content.replace(TOKEN_RE, (_match, roleId: string, userId: string, channelId: string) => {
    if (roleId) return `@${maps?.rolesById[roleId]?.name ?? "unknown-role"}`;
    if (userId) return `@${maps?.usersById[userId]?.username ?? "Unknown user"}`;
    if (channelId) return `#${maps?.channelsById[channelId]?.name ?? "unknown-channel"}`;
    return _match;
  });
}

function withProtectedCode(
  content: string,
  transform: (masked: string) => string,
): string {
  const held: string[] = [];
  const hold = (match: string) => {
    const index = held.length;
    held.push(match);
    return `\0HOLD${index}\0`;
  };
  const masked = content
    .replace(/```[\s\S]*?```/g, hold)
    .replace(/`[^`]+`/g, hold);
  const transformed = transform(masked);
  return transformed.replace(/\0HOLD(\d+)\0/g, (_match, index: string) => {
    return held[Number(index)] ?? "";
  });
}

/**
 * User-visible message preview / edit draft text: mentions as @Name and
 * custom emoji as `:name:` (never raw `<:name:uuid>` storage tokens).
 */
export function redactSpoilers(content: string): string {
  return withProtectedCode(content, (masked) => {
    const withHiddenLabels = masked.replace(
      /\[([^\]]*\|\|[^\]]*)\]\((https?:\/\/(?:[^\s()]|\([^()\s]*\))+)\)/gi,
      "[$1](Spoiler)",
    );
    const redacted = withHiddenLabels.replace(/\|\|[\s\S]*?\|\|/g, "Spoiler");
    return redacted.replace(
      /\[([^\]]*Spoiler[^\]]*)\]\((https?:\/\/(?:[^\s()]|\([^()\s]*\))+)\)/gi,
      "[$1](Spoiler)",
    );
  });
}

export function displayUserFacingText(
  content: string,
  maps?: MentionMaps | null,
): string {
  if (!content) return content;
  // Inline colon conversion (same as toColonEmojiText) to avoid import cycles.
  return displayMentionText(content, maps).replace(
    /<(a?):([a-zA-Z0-9_]{2,32}):[0-9a-f-]{36}>/gi,
    ":$2:",
  );
}

function mentionLabelCounts(maps?: MentionMaps | null) {
  const counts = new Map<string, number>();
  const bump = (value: string | undefined) => {
    const key = value?.trim().toLowerCase() ?? "";
    if (!key) return;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const user of Object.values(maps?.usersById ?? {})) bump(user.username);
  for (const role of Object.values(maps?.rolesById ?? {})) bump(role.name);
  for (const channel of Object.values(maps?.channelsById ?? {})) bump(channel.name);
  return counts;
}

/** Edit drafts keep tokens encode cannot uniquely rebind. */
export function editUserFacingText(
  content: string,
  maps?: MentionMaps | null,
): string {
  if (!content) return content;
  const counts = mentionLabelCounts(maps);
  const decoded = content.replace(
    TOKEN_RE,
    (match, roleId: string, userId: string, channelId: string) => {
      if (roleId) {
        const name = maps?.rolesById[roleId]?.name;
        if (!name || (counts.get(name.trim().toLowerCase()) ?? 0) !== 1) {
          return match;
        }
        return `@${name}`;
      }
      if (userId) {
        const name = maps?.usersById[userId]?.username;
        if (!name || (counts.get(name.trim().toLowerCase()) ?? 0) !== 1) {
          return match;
        }
        return `@${name}`;
      }
      if (channelId) {
        const name = maps?.channelsById[channelId]?.name;
        if (!name || (counts.get(name.trim().toLowerCase()) ?? 0) !== 1) {
          return match;
        }
        return `#${name}`;
      }
      return match;
    },
  );
  return decoded.replace(
    /<(a?):([a-zA-Z0-9_]{2,32}):[0-9a-f-]{36}>/gi,
    ":$2:",
  );
}

export { TOKEN_RE as MENTION_TOKEN_RE };
