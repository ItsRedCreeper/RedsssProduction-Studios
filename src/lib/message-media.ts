import { findMaskedMarkdownLinks } from "./masked-links";

export type MessageAttachment = {
  url: string;
  type: string;
  name: string;
  size: number;
  width?: number | null;
  height?: number | null;
  /** Discord-style: blurred until the viewer clicks. */
  spoiler?: boolean;
};

export type EmbeddableUrl = {
  url: string;
  /** True when the URL was wrapped in ||...|| spoilers. */
  spoiler: boolean;
};

export const MAX_ATTACHMENTS_PER_MESSAGE = 8;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const INLINE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
]);

/** Raster images safe to show inline. SVG and exotic image/* go to the file chip. */
export function isImageMime(type: string | null | undefined, url?: string | null) {
  if (type) {
    const normalized = type.split(";")[0]?.trim().toLowerCase() ?? "";
    if (INLINE_IMAGE_TYPES.has(normalized)) return true;
    // Reject svg / bmp / heic / etc. even when labeled image/*
    if (normalized.startsWith("image/")) return false;
  }
  return !!url && /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(url);
}

export function isVideoMime(type: string | null | undefined, url?: string | null) {
  if (type?.startsWith("video/")) return true;
  return !!url && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeAttachments(input: unknown): MessageAttachment[] {
  if (!Array.isArray(input)) return [];
  const out: MessageAttachment[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const url = typeof row.url === "string" ? row.url : "";
    if (!url) continue;
    out.push({
      url,
      type: typeof row.type === "string" ? row.type : "application/octet-stream",
      name: typeof row.name === "string" ? row.name : "file",
      size: typeof row.size === "number" ? row.size : 0,
      width: typeof row.width === "number" ? row.width : null,
      height: typeof row.height === "number" ? row.height : null,
      spoiler: row.spoiler === true,
    });
  }
  return out;
}

/** Prefer JSON attachments; fall back to legacy single attachment fields. */
export function attachmentsFromMessage(message: {
  attachments?: unknown;
  attachment_url?: string | null;
  attachment_type?: string | null;
}): MessageAttachment[] {
  const fromJson = normalizeAttachments(message.attachments);
  if (fromJson.length > 0) return fromJson;
  if (!message.attachment_url) return [];
  return [
    {
      url: message.attachment_url,
      type: message.attachment_type || "application/octet-stream",
      name: "attachment",
      size: 0,
    },
  ];
}

export function measureImage(
  file: File,
): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") {
    // Still try for gif dimensions via Image().
  }
  if (!file.type.startsWith("image/")) return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

const YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export function extractYoutubeId(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!YT_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.hostname.toLowerCase().endsWith("youtu.be")) {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return /^[\w-]{6,}$/.test(id) ? id : null;
  }
  const watch = url.searchParams.get("v");
  if (watch && /^[\w-]{6,}$/.test(watch)) return watch;
  const parts = url.pathname.split("/").filter(Boolean);
  if (
    (parts[0] === "shorts" || parts[0] === "embed") &&
    parts[1] &&
    /^[\w-]{6,}$/.test(parts[1])
  ) {
    return parts[1];
  }
  return null;
}

/** Strip trailing punctuation / spoiler bars from a matched URL. */
export function cleanMatchedUrl(url: string): string {
  let cleaned = url.replace(/[.,!?;:|]+$/g, "");
  while (cleaned.endsWith(")")) {
    const opens = (cleaned.match(/\(/g) ?? []).length;
    const closes = (cleaned.match(/\)/g) ?? []).length;
    if (closes <= opens) break;
    cleaned = cleaned.slice(0, -1).replace(/[.,!?;:|]+$/g, "");
  }
  return cleaned;
}

export function extractUrls(text: string): string[] {
  // Exclude | and ] so spoilers and markdown labels don't glue onto the URL.
  const matches = text.match(/https?:\/\/[^\s<>"'|\]]+/gi) ?? [];
  return [...new Set(matches.map(cleanMatchedUrl))];
}

/**
 * URLs that should generate a Discord-style link preview.
 * Skips `<https://...>` (no-embed), fenced/inline code.
 * URLs inside `||...||` are marked `spoiler: true` so LinkEmbeds skips them;
 * SpoilerText owns the single reveal that shows the URL + preview together.
 */
function collectCodeRanges(text: string) {
  const ranges: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("```", i)) {
      const close = text.indexOf("```", i + 3);
      if (close < 0) break;
      ranges.push({ start: i, end: close + 3 });
      i = close + 3;
      continue;
    }
    if (text[i] === "`") {
      const close = text.indexOf("`", i + 1);
      if (close < 0) {
        i += 1;
        continue;
      }
      ranges.push({ start: i, end: close + 1 });
      i = close + 1;
      continue;
    }
    i += 1;
  }
  return ranges;
}

function inRanges(
  index: number,
  ranges: Array<{ start: number; end: number }>,
) {
  return ranges.some((range) => index >= range.start && index < range.end);
}

export function extractEmbeddableUrlInfos(text: string): EmbeddableUrl[] {
  const codeRanges = collectCodeRanges(text);

  // Collect <url> suppressions. Keep | inside the span so it matches the renderer.
  const suppressed = new Set(
    [...text.matchAll(/<(https?:\/\/[^>\s]+)>/gi)]
      .filter((match) => !inRanges(match.index ?? 0, codeRanges))
      .map((m) => cleanMatchedUrl(m[1])),
  );

  // Ranges covered by ||spoiler|| blocks, skipping code the same way the renderer does.
  const spoilerRanges: Array<{ start: number; end: number }> = [];
  {
    let i = 0;
    while (i < text.length) {
      if (inRanges(i, codeRanges)) {
        const range = codeRanges.find(
          (item) => i >= item.start && i < item.end,
        );
        i = range?.end ?? i + 1;
        continue;
      }
      if (!text.startsWith("||", i)) {
        i += 1;
        continue;
      }
      let close = -1;
      let cursor = i + 2;
      while (cursor < text.length) {
        if (inRanges(cursor, codeRanges)) {
          const range = codeRanges.find(
            (item) => cursor >= item.start && cursor < item.end,
          );
          cursor = range?.end ?? cursor + 1;
          continue;
        }
        if (text.startsWith("||", cursor)) {
          close = cursor;
          break;
        }
        cursor += 1;
      }
      if (close < 0) break;
      spoilerRanges.push({ start: i, end: close + 2 });
      i = close + 2;
    }
  }

  function inSpoiler(index: number) {
    return spoilerRanges.some((r) => index >= r.start && index < r.end);
  }

  const found: EmbeddableUrl[] = [];
  const seen = new Set<string>();

  function push(url: string, index: number, spoilered = inSpoiler(index)) {
    const cleaned = cleanMatchedUrl(url);
    if (!cleaned || suppressed.has(cleaned)) return;
    // Require a plausible absolute URL so broken spoiler matches don't unfurl.
    try {
      // eslint-disable-next-line no-new
      new URL(cleaned);
    } catch {
      return;
    }
    const existing = found.find((item) => item.url === cleaned);
    if (existing) {
      // Unfurl when any occurrence is outside spoilers.
      if (!spoilered) existing.spoiler = false;
      return;
    }
    seen.add(cleaned);
    found.push({ url: cleaned, spoiler: spoilered });
  }

  // Destinations of [label](url) are the same occurrence as the masked link,
  // not a second visible bare URL. Labels may contain `]`.
  const maskedLinks = findMaskedMarkdownLinks(text).filter(
    (link) => !inRanges(link.start, codeRanges),
  );
  function inMaskedDestination(index: number) {
    return maskedLinks.some(
      (link) => index >= link.destStart && index < link.destEnd,
    );
  }
  function spoileredMaskedLinkAt(index: number) {
    return maskedLinks.some((link) => {
      const end = link.start + link.raw.length;
      if (index < link.start || index >= end) return false;
      return (
        inSpoiler(link.start) ||
        link.label.includes("||") ||
        spoilerRanges.some(
          (range) => link.start < range.end && end > range.start,
        )
      );
    });
  }

  const angleUrlRanges = [...text.matchAll(/<(https?:\/\/[^>\s]+)>/gi)]
    .filter((match) => !inRanges(match.index ?? 0, codeRanges))
    .map((match) => ({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
    }));
  function inAngleUrl(index: number) {
    return angleUrlRanges.some(
      (range) => index >= range.start && index < range.end,
    );
  }

  // Bare URLs — stop at | and ] so spoilers and markdown labels stay off the href.
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'|\]]+/gi)) {
    const start = match.index ?? 0;
    if (
      inRanges(start, codeRanges) ||
      inMaskedDestination(start) ||
      inAngleUrl(start)
    ) {
      continue;
    }
    push(match[0], start, inSpoiler(start) || spoileredMaskedLinkAt(start));
  }

  // Masked links [label](url) — Discord still unfurls these.
  for (const link of maskedLinks) {
    const end = link.start + link.raw.length;
    const spoilered =
      inSpoiler(link.start) ||
      link.label.includes("||") ||
      spoilerRanges.some(
        (range) => link.start < range.end && end > range.start,
      );
    push(link.url, link.start, spoilered);
  }

  return found;
}

/** @deprecated Prefer extractEmbeddableUrlInfos when spoiler state matters. */
export function extractEmbeddableUrls(text: string): string[] {
  return extractEmbeddableUrlInfos(text).map((item) => item.url);
}

