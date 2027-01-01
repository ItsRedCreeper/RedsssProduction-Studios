import { hideMaskedMarkdownDestinations } from "./masked-links";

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

type UnderscoreWrap = { open: number; close: number; len: number };

function underscoreRunLength(text: string, index: number) {
  let length = 0;
  while (index + length < text.length && text[index + length] === "_") {
    length += 1;
  }
  return length;
}

/** Markdown `_italic_` / `__underline__` spans, matching the message renderer. */
function findUnderscoreWraps(text: string): UnderscoreWrap[] {
  const wraps: UnderscoreWrap[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "_") {
      i += 1;
      continue;
    }
    const run = underscoreRunLength(text, i);
    if (run >= 2) {
      const close = text.indexOf("__", i + 2);
      if (close > i + 2) {
        wraps.push({ open: i, close, len: 2 });
        i = close + 2;
        continue;
      }
    }
    if (run === 1) {
      let cursor = i + 1;
      let close = -1;
      while (cursor < text.length) {
        if (text[cursor] !== "_") {
          cursor += 1;
          continue;
        }
        if (text[cursor + 1] === "_") {
          cursor += 2;
          continue;
        }
        if (cursor > i + 1) {
          close = cursor;
          break;
        }
        cursor += 1;
      }
      if (close > 0) {
        wraps.push({ open: i, close, len: 1 });
        i = close + 1;
        continue;
      }
    }
    i += Math.max(run, 1);
  }
  return wraps;
}

function underscoreWraps(text: string) {
  return findUnderscoreWraps(text);
}

/** True when a mention may start at `index`, including `_@name_` wrappers. */
export function isMentionStartBoundary(text: string, index: number) {
  if (index <= 0) return true;
  const prev = text[index - 1] ?? "";
  if (!isMentionWordChar(prev)) return true;
  return underscoreWraps(text).some((wrap) => index === wrap.open + wrap.len);
}

/** True when a mention may end at `endIndex`, including `_@name_` wrappers. */
export function isMentionEndBoundary(text: string, endIndex: number) {
  if (endIndex >= text.length) return true;
  const next = text[endIndex] ?? "";
  if (!isMentionWordChar(next)) return true;
  return underscoreWraps(text).some((wrap) => endIndex === wrap.close);
}

function replaceBoundedMentions(
  text: string,
  token: string,
  replacement: string,
) {
  if (!token) return text;
  const lower = text.toLowerCase();
  const needle = token.toLowerCase();
  let out = "";
  let i = 0;
  while (i < text.length) {
    const idx = lower.indexOf(needle, i);
    if (idx < 0) {
      out += text.slice(i);
      break;
    }
    const end = idx + token.length;
    if (isMentionStartBoundary(text, idx) && isMentionEndBoundary(text, end)) {
      out += text.slice(i, idx) + replacement;
      i = end;
    } else {
      out += text.slice(i, idx + 1);
      i = idx + 1;
    }
  }
  return out;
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
    .replace(/<https?:\/\/[^>\s]+>/gi, hold)
    .replace(/https?:\/\/[^\s<>|\]]+/gi, hold);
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
      next = replaceBoundedMentions(next, `#${channel.name}`, `<#${channel.id}>`);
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
      next = replaceBoundedMentions(next, `@${role.name}`, `<@&${role.id}>`);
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
      next = replaceBoundedMentions(next, `@${user.username}`, `<@${user.id}>`);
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
  return withProtectedMarkup(content, (masked) => {
    const withoutRoles = masked.replace(/<@&[0-9a-f-]{36}>/gi, "");
    return replaceBoundedMentions(
      replaceBoundedMentions(withoutRoles, "@everyone", ""),
      "@here",
      "",
    );
  });
}

function textHasBroadcastMention(content: string) {
  let found = false;
  withProtectedMarkup(content, (masked) => {
    const lower = masked.toLowerCase();
    for (const word of ["everyone", "here"] as const) {
      const needle = `@${word}`;
      let from = 0;
      while (from < lower.length) {
        const idx = lower.indexOf(needle, from);
        if (idx < 0) break;
        if (
          isMentionStartBoundary(masked, idx) &&
          isMentionEndBoundary(masked, idx + needle.length)
        ) {
          found = true;
          return masked;
        }
        from = idx + 1;
      }
    }
    return masked;
  });
  return found;
}

export function contentHasMentionSignal(content: string): boolean {
  return (
    /<@[0-9a-f-]{36}>/i.test(content) ||
    /<@&[0-9a-f-]{36}>/i.test(content) ||
    textHasBroadcastMention(content) ||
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
  // Match the renderer: a masked link is spoilered when its original label
  // contains ||, including || that only appears inside inline code.
  const withHiddenLinks = hideMaskedMarkdownDestinations(
    content,
    (label) => label.includes("||"),
    { replaceEntire: true },
  );
  return withProtectedCode(withHiddenLinks, (masked) =>
    masked.replace(/\|\|[\s\S]*?\|\|/g, "Spoiler"),
  );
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
