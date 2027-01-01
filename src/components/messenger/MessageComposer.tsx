"use client";

import {
  FormEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  containFixedStyle,
  messengerPortalRoot,
} from "@/lib/messenger-portal";
import {
  Eye,
  EyeOff,
  FileText,
  Film,
  Hash,
  Image as ImageIcon,
  Plus,
  Reply,
  SendHorizontal,
  Shield,
  Smile,
  User,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import {
  TypingIndicator,
  type TypingPerson,
} from "@/components/messenger/TypingIndicator";
import type { EmojiPick } from "@/components/messenger/EmojiPicker";
import type { GifResult } from "@/components/messenger/GifPicker";
import { ComposerDraftMirror } from "@/components/messenger/ComposerDraftMirror";

const EmojiPicker = dynamic(
  () =>
    import("@/components/messenger/EmojiPicker").then((m) => ({
      default: m.EmojiPicker,
    })),
  { ssr: false },
);
const GifPicker = dynamic(
  () =>
    import("@/components/messenger/GifPicker").then((m) => ({
      default: m.GifPicker,
    })),
  { ssr: false },
);
import { CustomEmoji } from "@/components/messenger/CustomEmoji";
import { serverAssetSrc } from "@/lib/server-asset";
import { HoverTip } from "@/components/ui/HoverTip";
import { MESSAGE_MAX, MESSAGE_MAX_REACHED } from "@/lib/field-limits";
import {
  COMPOSER_SLOT_CHAR,
  composerDraftHasContent,
  countComposerSlotsBefore,
  customEmojiToken,
  expandComposerDraft,
  findEmojiByName,
  findEmojisByNamePrefix,
  isComposerEmojiSlotAt,
  makeComposerSlot,
  type ServerEmoji,
} from "@/lib/emoji";
import {
  formatFileSize,
  isImageMime,
  isVideoMime,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from "@/lib/message-media";
import { pushOverlayEscape } from "@/lib/overlay-escape";

export type MentionSuggestion = {
  id: string;
  label: string;
  kind: "user" | "role" | "channel";
};

export type PendingAttachment = {
  id: string;
  file: File;
  previewUrl: string | null;
  /** Mark as spoiler before send (Discord eye toggle). */
  spoiler?: boolean;
};

type MessageComposerProps = {
  placeholder: string;
  draft: string;
  replyAuthor: string | null;
  replyContent: string | null;
  /** Discord: whether the reply should ping the original author. */
  replyPing?: boolean;
  onReplyPingChange?: (ping: boolean) => void;
  pendingFiles: PendingAttachment[];
  sending: boolean;
  allowAttach: boolean;
  disabled?: boolean;
  mentionSuggestions?: MentionSuggestion[];
  typingPeople?: TypingPerson[];
  customEmojis?: ServerEmoji[];
  serverNamesById?: Record<string, string>;
  /** Prefer this server when `:name:` collides across servers. */
  preferredServerId?: string | null;
  onDraft: (value: string) => void;
  onCancelReply: () => void;
  onFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  onToggleFileSpoiler?: (id: string) => void;
  onPickGif?: (gif: GifResult) => void;
  stickers?: { id: string; name: string; url: string }[];
  onPickSticker?: (sticker: { id: string; name: string; url: string }) => void;
  onOpenPoll?: () => void;
  /** Optional expanded content (emoji slots → tokens) for send. */
  onSubmit: (content?: string) => void;
  onTyping?: () => void;
  onTypingStop?: () => void;
  /** Empty composer + ↑ edits your last message when provided. */
  onEditLastOwnMessage?: () => void;
  onLimitReached?: (message: string) => void;
  /** Expanded draft (emoji chips → tokens) so scope switches can restore chips. */
  onPersistDraft?: (expanded: string) => void;
  /** Same-scope remounts need the expanded draft written back into parent state. */
  onUnmountDraft?: (expanded: string) => void;
};

const TEXTAREA_MIN_PX = 24;
const TEXTAREA_MAX_PX = 160;

function resizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  // `auto` (not 0) so min-height / flex parents don't keep a stale scrollHeight
  // after delete or after the voice-chat panel is widened again.
  el.style.height = "auto";
  const next = Math.min(
    Math.max(el.scrollHeight, TEXTAREA_MIN_PX),
    TEXTAREA_MAX_PX,
  );
  el.style.height = `${next}px`;
}

export function MessageComposer({
  placeholder,
  draft,
  replyAuthor,
  replyContent,
  replyPing = true,
  onReplyPingChange,
  pendingFiles,
  sending,
  allowAttach,
  disabled,
  mentionSuggestions = [],
  typingPeople = [],
  customEmojis = [],
  serverNamesById = {},
  preferredServerId = null,
  onDraft,
  onCancelReply,
  onFiles,
  onRemoveFile,
  onToggleFileSpoiler,
  onPickGif,
  stickers = [],
  onPickSticker,
  onOpenPoll,
  onSubmit,
  onTyping,
  onTypingStop,
  onEditLastOwnMessage,
  onLimitReached,
  onPersistDraft,
  onUnmountDraft,
}: MessageComposerProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const emojiBtnRef = useRef<HTMLButtonElement | null>(null);
  const gifBtnRef = useRef<HTMLElement | null>(null);
  const stickerBtnRef = useRef<HTMLElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const typingStopTimer = useRef<number | null>(null);
  /** Discord tokens parallel to each COMPOSER_SLOT_CHAR in the draft. */
  const slotListRef = useRef<string[]>([]);
  const [slotVersion, setSlotVersion] = useState(0);
  const [slotWidthPx, setSlotWidthPx] = useState<number | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [emojiSuggestIndex, setEmojiSuggestIndex] = useState(0);
  const [caret, setCaret] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [pickerStyle, setPickerStyle] = useState<CSSProperties | null>(null);
  const replying = !!replyAuthor;

  useLayoutEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    const cs = getComputedStyle(ta);
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;";
    probe.style.font = cs.font;
    probe.style.fontSize = cs.fontSize;
    probe.style.lineHeight = cs.lineHeight;
    probe.style.letterSpacing = cs.letterSpacing;
    probe.textContent = COMPOSER_SLOT_CHAR;
    document.body.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    document.body.removeChild(probe);
    if (width > 0) setSlotWidthPx(width);
  }, []);

  const emojiCatalog = useMemo(() => {
    const map = new Map<string, ServerEmoji>();
    for (const emoji of customEmojis) map.set(emoji.id, emoji);
    return map;
  }, [customEmojis]);

  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const emoji of customEmojis) {
      const key = emoji.name.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [customEmojis]);

  /** Insert a chip at `at` in `value`; keeps the ordered token list in sync. */
  function insertEmojiSlot(emoji: ServerEmoji, value: string, at: number) {
    const token = customEmojiToken(emoji);
    const idx = countComposerSlotsBefore(value, at);
    slotListRef.current.splice(idx, 0, token);
    setSlotVersion((v) => v + 1);
    return makeComposerSlot();
  }

  function removeEmojiSlotAt(value: string, at: number) {
    const idx = countComposerSlotsBefore(value, at);
    if (value[at] === COMPOSER_SLOT_CHAR) {
      slotListRef.current.splice(idx, 1);
      setSlotVersion((v) => v + 1);
    }
  }

  /** Keep ordered tokens aligned when the user deletes/replaces text. */
  function reconcileSlots(prev: string, next: string) {
    if (prev === next) return;
    let i = 0;
    while (i < prev.length && i < next.length && prev[i] === next[i]) i += 1;
    let jPrev = prev.length - 1;
    let jNext = next.length - 1;
    while (jPrev >= i && jNext >= i && prev[jPrev] === next[jNext]) {
      jPrev -= 1;
      jNext -= 1;
    }
    const removed = prev.slice(i, jPrev + 1);
    let removedSlots = 0;
    for (let k = 0; k < removed.length; k++) {
      if (removed[k] === COMPOSER_SLOT_CHAR) removedSlots += 1;
    }
    if (removedSlots > 0) {
      const startIdx = countComposerSlotsBefore(prev, i);
      slotListRef.current.splice(startIdx, removedSlots);
      setSlotVersion((v) => v + 1);
    }
    // Clamp if anything drifted (e.g. full clear).
    const needed = countComposerSlotsBefore(next, next.length);
    if (slotListRef.current.length > needed) {
      slotListRef.current.length = needed;
      setSlotVersion((v) => v + 1);
    }
  }

  function expandForSend(value: string) {
    return expandComposerDraft(
      value,
      slotListRef.current,
      customEmojis,
      preferredServerId,
    );
  }

  const draftLiveRef = useRef(draft);
  draftLiveRef.current = draft;
  const expandForSendRef = useRef(expandForSend);
  expandForSendRef.current = expandForSend;
  const onPersistDraftRef = useRef(onPersistDraft);
  onPersistDraftRef.current = onPersistDraft;
  const onUnmountDraftRef = useRef(onUnmountDraft);
  onUnmountDraftRef.current = onUnmountDraft;

  useLayoutEffect(() => {
    onPersistDraftRef.current?.(expandForSendRef.current(draftLiveRef.current));
  }, [draft, slotVersion, customEmojis, preferredServerId]);

  useLayoutEffect(() => {
    return () => {
      const expanded = expandForSendRef.current(draftLiveRef.current);
      onPersistDraftRef.current?.(expanded);
      onUnmountDraftRef.current?.(expanded);
    };
  }, []);

  /** Collapse completed `:name:` / pasted `<:name:id>` into emoji chips. */
  function collapseShortcodes(value: string, cursor: number) {
    if (!value.includes(":") && !value.includes("<")) {
      return { value, cursor, changed: false };
    }
    let out = "";
    let last = 0;
    let nextCursor = cursor;
    let changed = false;
    let i = 0;
    // Rebuild from the current draft prefix as we walk, so slot indices stay correct.
    let built = "";
    while (i < value.length) {
      const slice = value.slice(i);
      const tokenMatch = slice.match(
        /^<(a?):([a-zA-Z0-9_]{2,32}):([0-9a-f-]{36})>/i,
      );
      if (tokenMatch) {
        const id = tokenMatch[3];
        const fromCatalog = emojiCatalog.get(id);
        const emoji =
          fromCatalog ??
          ({
            id,
            name: tokenMatch[2],
            url: "",
            animated: tokenMatch[1] === "a",
            server_id: "",
            created_by: "",
            created_at: "",
          } satisfies ServerEmoji);
        const insertAt = built.length + (i - last);
        // Flush pending literal text into built before inserting slot.
        const prefix = value.slice(last, i);
        built += prefix;
        const slot = insertEmojiSlot(emoji, built, built.length);
        built += slot;
        out += prefix + slot;
        if (cursor > i) {
          nextCursor = Math.max(
            insertAt + slot.length,
            nextCursor - (tokenMatch[0].length - slot.length),
          );
        }
        last = i + tokenMatch[0].length;
        i = last;
        changed = true;
        continue;
      }

      const short = slice.match(/^:([a-zA-Z0-9_]{2,32}):/);
      if (
        short &&
        (i === 0 || (value[i - 1] !== "<" && value[i - 1] !== "a"))
      ) {
        const hit = findEmojiByName(short[1], customEmojis, preferredServerId);
        if (hit) {
          const prefix = value.slice(last, i);
          built += prefix;
          const slot = insertEmojiSlot(hit, built, built.length);
          built += slot;
          out += prefix + slot;
          if (cursor > i) {
            nextCursor = Math.max(
              built.length,
              nextCursor - (short[0].length - slot.length),
            );
          }
          last = i + short[0].length;
          i = last;
          changed = true;
          continue;
        }
      }
      i += 1;
    }
    out += value.slice(last);
    if (!changed) return { value, cursor, changed: false };
    return { value: out, cursor: nextCursor, changed: true };
  }

  useEffect(() => {
    return () => {
      if (typingStopTimer.current != null) {
        window.clearTimeout(typingStopTimer.current);
      }
      onTypingStop?.();
    };
  }, [onTypingStop]);

  useEffect(() => {
    if (draft === "" && slotListRef.current.length > 0) {
      slotListRef.current = [];
      setSlotVersion((v) => v + 1);
    }
  }, [draft]);

  // Restored drafts store Discord tokens. Rebuild chips after remount or a failed send.
  useLayoutEffect(() => {
    if (slotListRef.current.length > 0) return;
    if (!/<(?:a)?:[a-zA-Z0-9_]{2,32}:[0-9a-f-]{36}>/i.test(draft)) return;
    const collapsed = collapseShortcodes(draft, draft.length);
    if (collapsed.changed && collapsed.value !== draft) onDraft(collapsed.value);
  }, [draft, onDraft]);

  useLayoutEffect(() => {
    resizeTextarea(inputRef.current);
  }, [draft]);

  // Voice-chat (and other) side panels resize width → wrap changes → reflow height.
  useEffect(() => {
    const el = inputRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      resizeTextarea(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!emojiOpen && !gifOpen && !stickerOpen && !attachMenuOpen) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        pickerRef.current?.contains(target) ||
        emojiBtnRef.current?.contains(target) ||
        gifBtnRef.current?.contains(target) ||
        stickerBtnRef.current?.contains(target) ||
        (target instanceof Element &&
          target.closest("[data-composer-attach-menu]"))
      ) {
        return;
      }
      setEmojiOpen(false);
      setGifOpen(false);
      setStickerOpen(false);
      setAttachMenuOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [emojiOpen, gifOpen, stickerOpen, attachMenuOpen]);

  // Escape while emoji/gif/sticker search is focused (outside the textarea).
  useEffect(() => {
    if (!emojiOpen && !gifOpen && !stickerOpen && !attachMenuOpen) return;
    const miniRoot =
      inputRef.current?.closest("[data-mini-messenger-root]") ?? null;
    return pushOverlayEscape(
      () => {
        setEmojiOpen(false);
        setGifOpen(false);
        setStickerOpen(false);
        setAttachMenuOpen(false);
      },
      miniRoot instanceof HTMLElement ? miniRoot : null,
    );
  }, [emojiOpen, gifOpen, stickerOpen, attachMenuOpen]);

  useLayoutEffect(() => {
    if (!emojiOpen && !gifOpen && !stickerOpen) {
      setPickerStyle(null);
      return;
    }
    function place() {
      const anchor = emojiOpen
        ? emojiBtnRef.current
        : stickerOpen
          ? stickerBtnRef.current ?? emojiBtnRef.current
          : gifBtnRef.current ?? emojiBtnRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const height = emojiOpen ? 360 : stickerOpen ? 280 : 400;
      const spaceAbove = rect.top - 8;
      const openUp = spaceAbove >= height || spaceAbove > window.innerHeight - rect.bottom;
      const root = messengerPortalRoot(anchor);
      setPickerStyle(
        containFixedStyle(
          {
            position: "fixed",
            right: Math.max(8, window.innerWidth - rect.right),
            zIndex: 95,
            ...(openUp
              ? { bottom: Math.max(8, window.innerHeight - rect.top + 6) }
              : { top: Math.min(window.innerHeight - 8, rect.bottom + 6) }),
          },
          root,
        ),
      );
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [emojiOpen, gifOpen, stickerOpen]);

  function bumpTyping() {
    onTyping?.();
    if (typingStopTimer.current != null) {
      window.clearTimeout(typingStopTimer.current);
    }
    typingStopTimer.current = window.setTimeout(() => {
      typingStopTimer.current = null;
      onTypingStop?.();
    }, 1100);
  }

  function clearTypingSoon() {
    if (typingStopTimer.current != null) {
      window.clearTimeout(typingStopTimer.current);
      typingStopTimer.current = null;
    }
    onTypingStop?.();
  }

  function setDraftValue(value: string, cursor?: number) {
    // Reconcile deletions against the pre-collapse string first.
    reconcileSlots(draft, value);
    const collapsed = collapseShortcodes(value, cursor ?? value.length);
    let next = collapsed.value;
    if (next.length > MESSAGE_MAX) {
      next = next.slice(0, MESSAGE_MAX);
      onLimitReached?.(MESSAGE_MAX_REACHED);
    }
    if (next !== draft) onDraft(next);
    return {
      cursor: Math.min(collapsed.cursor, next.length),
      changed: collapsed.changed || next !== value,
    };
  }

  function insertAtCursor(text: string) {
    const el = inputRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const next = `${draft.slice(0, start)}${text}${draft.slice(end)}`;
    const { cursor } = setDraftValue(next, start + text.length);
    bumpTyping();
    requestAnimationFrame(() => {
      const pos = Math.min(cursor, MESSAGE_MAX);
      el?.setSelectionRange(pos, pos);
      el?.focus();
      resizeTextarea(el);
    });
  }

  function insertEmojiAtCursor(emoji: ServerEmoji) {
    const el = inputRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const base = `${draft.slice(0, start)}${draft.slice(end)}`;
    reconcileSlots(draft, base);
    const slot = insertEmojiSlot(emoji, base, start);
    const next = `${base.slice(0, start)}${slot}${base.slice(start)}`;
    onDraft(next.length > MESSAGE_MAX ? next.slice(0, MESSAGE_MAX) : next);
    bumpTyping();
    requestAnimationFrame(() => {
      const pos = Math.min(start + slot.length, MESSAGE_MAX);
      el?.setSelectionRange(pos, pos);
      el?.focus();
      resizeTextarea(el);
    });
  }

  function insertCustomEmoji(emoji: ServerEmoji) {
    insertEmojiAtCursor(emoji);
  }

  function takeFiles(list: FileList | File[] | null) {
    if (!list || !allowAttach || sending) return;
    onFiles(Array.from(list));
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!allowAttach || sending) return;
    const items = event.clipboardData?.items;
    if (!items?.length) return;
    const files: File[] = [];
    for (const item of items) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (files.length === 0) return;
    event.preventDefault();
    takeFiles(files);
  }

  const mentionQuery = useMemo(() => {
    const cursor = Math.min(caret, draft.length);
    const before = draft.slice(0, cursor);
    const match = before.match(/(^|[\s])([@#])([^\n@#]*)$/);
    if (!match) return null;
    // Close mention picker once the user types trailing whitespace (e.g. "thanks @bob ").
    if (match[3].length > 0 && /\s$/.test(match[3])) return null;
    return {
      trigger: match[2] as "@" | "#",
      query: match[3].toLowerCase(),
      start: before.length - match[2].length - match[3].length,
    };
  }, [draft, caret]);

  const emojiQuery = useMemo(() => {
    // Popup and Enter/Tab handlers already gate on filteredMentions.length === 0,
    // so an unmatched `@` earlier on the line won't disable `:emoji:` autocomplete.
    const cursor = Math.min(caret, draft.length);
    const before = draft.slice(0, cursor);
    // Don't treat <:name… as a typed shortcode query.
    if (/<[a]?$/.test(before) || /<[a]?:[a-zA-Z0-9_]*$/.test(before)) {
      return null;
    }
    // Require start/whitespace before `:` and at least 2 chars so "Here's the list:" doesn't trigger.
    const match = before.match(/(?:^|[\s]):([a-zA-Z0-9_]{2,32})$/);
    if (!match) return null;
    return {
      query: match[1].toLowerCase(),
      start: before.length - match[1].length - 1,
    };
  }, [draft, caret, mentionQuery]);

  const filteredMentions = useMemo(() => {
    if (!mentionQuery) return [];
    const kindFilter =
      mentionQuery.trigger === "#"
        ? (item: MentionSuggestion) => item.kind === "channel"
        : (item: MentionSuggestion) =>
            item.kind === "user" || item.kind === "role";
    const query = mentionQuery.query.trim();
    const queryCompact = query.replace(/\s+/g, " ");
    return mentionSuggestions
      .filter(kindFilter)
      .filter((item) => {
        const label = item.label.toLowerCase();
        if (!queryCompact) return true;
        if (label.includes(queryCompact)) return true;
        const parts = queryCompact.split(" ").filter(Boolean);
        return parts.every((part) => label.includes(part));
      })
      .slice(0, 8);
  }, [mentionQuery, mentionSuggestions]);

  const filteredEmojiSuggestions = useMemo(() => {
    if (!emojiQuery) return [];
    return findEmojisByNamePrefix(
      emojiQuery.query,
      customEmojis,
      preferredServerId,
    );
  }, [emojiQuery, customEmojis, preferredServerId]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery?.query, mentionQuery?.trigger]);

  useEffect(() => {
    setEmojiSuggestIndex(0);
  }, [emojiQuery?.query]);

  function applyMention(item: MentionSuggestion) {
    if (!mentionQuery) return;
    const token = item.label.startsWith("<@") || item.label.startsWith("<#");
    const prefix = token ? "" : item.kind === "channel" ? "#" : "@";
    const before = draft.slice(0, mentionQuery.start);
    const after = draft.slice(Math.min(caret, draft.length));
    const next = `${before}${prefix}${item.label} ${after}`;
    const { cursor } = setDraftValue(
      next,
      before.length + prefix.length + item.label.length + 1,
    );
    requestAnimationFrame(() => {
      const pos = Math.min(cursor, MESSAGE_MAX);
      inputRef.current?.setSelectionRange(pos, pos);
      inputRef.current?.focus();
    });
  }

  function applyEmojiSuggestion(emoji: ServerEmoji) {
    if (!emojiQuery) return;
    const before = draft.slice(0, emojiQuery.start);
    const after = draft.slice(Math.min(caret, draft.length));
    const base = `${before}${after}`;
    reconcileSlots(draft, base);
    const slot = insertEmojiSlot(emoji, base, before.length);
    const next = `${before}${slot}${after}`;
    onDraft(next.length > MESSAGE_MAX ? next.slice(0, MESSAGE_MAX) : next);
    bumpTyping();
    requestAnimationFrame(() => {
      const cursor = before.length + slot.length;
      inputRef.current?.setSelectionRange(cursor, cursor);
      inputRef.current?.focus();
      resizeTextarea(inputRef.current);
    });
  }

  function handleEmojiPick(pick: EmojiPick) {
    if (pick.kind === "custom") insertCustomEmoji(pick.emoji);
    else insertAtCursor(pick.char);
    setEmojiOpen(false);
  }

  const canSend =
    !disabled &&
    !sending &&
    (composerDraftHasContent(draft) || pendingFiles.length > 0);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    clearTypingSoon();
    onSubmit(expandForSend(draft));
  }

  return (
    <div
      className="min-w-0 shrink-0 px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1 sm:px-4 sm:pb-4"
      onDragEnter={(event) => {
        if (!allowAttach || sending) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!allowAttach || sending) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!allowAttach || sending) return;
        event.preventDefault();
        setDragging(false);
        takeFiles(event.dataTransfer.files);
      }}
    >
      <TypingIndicator people={typingPeople} className="mb-1.5 px-1" />
      {replying && (
        <div className="flex items-center gap-2 rounded-t-xl border-l-4 border-accent bg-[var(--ms-sidebar)] px-4 py-2">
          <Reply className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-accent">
              Replying to {replyAuthor}
            </p>
            <HoverTip
              label={replyContent}
              onlyIfTruncated
              delayMs={40}
              className="block min-w-0"
            >
              <p className="truncate text-xs text-[var(--ms-text-muted)]">{replyContent}</p>
            </HoverTip>
          </div>
          {onReplyPingChange ? (
            <HoverTip
              label={
                replyPing
                  ? "Notify them about this reply"
                  : "Don’t notify them"
              }
              delayMs={40}
            >
              <button
                type="button"
                disabled={sending}
                onClick={() => onReplyPingChange(!replyPing)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                  replyPing
                    ? "bg-accent/20 text-accent"
                    : "bg-white/5 text-[var(--ms-text-muted)]"
                }`}
                aria-pressed={replyPing}
              >
                @
              </button>
            </HoverTip>
          ) : null}
          <HoverTip label="Cancel Reply" delayMs={40}>
            <button
              type="button"
              disabled={sending}
              onClick={onCancelReply}
              className="rounded-md p-1 text-[var(--ms-text-muted)] hover:bg-white/10 hover:text-white"
              aria-label="Cancel reply"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </HoverTip>
        </div>
      )}
      {pendingFiles.length > 0 && (
        <div
          className={`flex flex-wrap gap-2 bg-[var(--ms-sidebar)] px-3 py-2 ${
            replying ? "" : "rounded-t-md"
          }`}
        >
          {pendingFiles.map((item) => {
            const image = isImageMime(item.file.type);
            const video = isVideoMime(item.file.type);
            const spoiler = Boolean(item.spoiler);
            return (
              <div
                key={item.id}
                className="relative w-28 overflow-hidden rounded-md border border-[#3f4147] bg-[var(--ms-border)]"
              >
                {image && item.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.previewUrl}
                    alt=""
                    className={`h-20 w-full object-cover ${
                      spoiler ? "blur-[10px] brightness-75" : ""
                    }`}
                  />
                ) : (
                  <div
                    className={`flex h-20 flex-col items-center justify-center gap-1 px-2 text-[var(--ms-text-muted)] ${
                      spoiler ? "blur-[6px] brightness-75" : ""
                    }`}
                  >
                    {video ? (
                      <Film className="h-5 w-5" strokeWidth={1.75} />
                    ) : item.file.type.startsWith("text/") ||
                      item.file.type.includes("pdf") ? (
                      <FileText className="h-5 w-5" strokeWidth={1.75} />
                    ) : (
                      <ImageIcon className="h-5 w-5" strokeWidth={1.75} />
                    )}
                  </div>
                )}
                {spoiler && (
                  <span className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
                    <span className="rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                      Spoiler
                    </span>
                  </span>
                )}
                <div className="space-y-0.5 px-1.5 py-1">
                  <p className="truncate text-[10px] text-[var(--ms-text)]">
                    {item.file.name}
                  </p>
                  <p className="text-[10px] text-[var(--ms-text-muted)]">
                    {formatFileSize(item.file.size)}
                    {item.file.size > MAX_ATTACHMENT_BYTES ? " · too large" : ""}
                  </p>
                </div>
                {onToggleFileSpoiler && (
                  <HoverTip
                    label={spoiler ? "Unmark as spoiler" : "Mark as spoiler"}
                    delayMs={40}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleFileSpoiler(item.id)}
                      className="absolute left-1 top-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-black"
                      aria-label={
                        spoiler
                          ? `Unmark ${item.file.name} as spoiler`
                          : `Mark ${item.file.name} as spoiler`
                      }
                      aria-pressed={spoiler}
                    >
                      {spoiler ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                      )}
                    </button>
                  </HoverTip>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveFile(item.id)}
                  className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-black"
                  aria-label={`Remove ${item.file.name}`}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="relative min-w-0">
        {filteredMentions.length > 0 && (
          <ul className="absolute bottom-full left-0 z-20 mb-1 max-h-48 w-full overflow-y-auto rounded-md border border-[var(--ms-border)] bg-[#111214] py-1 shadow-xl">
            {filteredMentions.map((item, index) => {
              const Icon =
                item.kind === "channel"
                  ? Hash
                  : item.kind === "role"
                    ? Shield
                    : User;
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                      applyMention(item);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                      index === mentionIndex
                        ? "bg-[#3a3c43] text-white"
                        : "text-[var(--ms-text)] hover:bg-white/5"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 text-[var(--ms-text-muted)]" strokeWidth={2} />
                    <span className="font-medium">
                      {item.kind === "channel" ? "#" : "@"}
                      {item.label}
                    </span>
                    <span className="ml-auto text-[10px] uppercase tracking-wide text-muted">
                      {item.kind}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {filteredMentions.length === 0 && filteredEmojiSuggestions.length > 0 && (
          <ul className="absolute bottom-full left-0 z-20 mb-1 max-h-56 w-full overflow-y-auto rounded-md border border-[var(--ms-border)] bg-[#111214] py-1 shadow-xl">
            {filteredEmojiSuggestions.map((emoji, index) => {
              const duplicate =
                (nameCounts.get(emoji.name.toLowerCase()) ?? 0) > 1;
              const serverLabel =
                serverNamesById[emoji.server_id] ?? "Server";
              const isPreferred =
                !!preferredServerId && emoji.server_id === preferredServerId;
              return (
                <li key={emoji.id}>
                  <button
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                      applyEmojiSuggestion(emoji);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                      index === emojiSuggestIndex
                        ? "bg-accent/20 text-white"
                        : "text-[var(--ms-text)] hover:bg-white/5"
                    }`}
                  >
                    <CustomEmoji emoji={emoji} size={22} title="" />
                    <span className="font-medium">:{emoji.name}:</span>
                    {duplicate && (
                      <span className="truncate text-xs text-[var(--ms-text-muted)]">
                        {serverLabel}
                        {isPreferred ? " · this server" : ""}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <form
          onSubmit={handleSubmit}
          className={`relative flex min-w-0 items-end gap-1 border border-white/[0.04] bg-[var(--ms-input,#383a40)] px-1.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:gap-2.5 sm:px-3.5 sm:py-3 ${
            dragging ? "ring-2 ring-accent/40" : ""
          } ${
            replying || pendingFiles.length > 0
              ? "rounded-b-xl"
              : "rounded-xl"
          }`}
        >
          {allowAttach ? (
            <input
              ref={fileRef}
              type="file"
              multiple
              className="hidden"
              onChange={(event) => {
                takeFiles(event.target.files);
                event.target.value = "";
              }}
            />
          ) : null}
          {(allowAttach ||
            onPickGif ||
            onOpenPoll ||
            (onPickSticker && stickers.length > 0)) && (
            <div className="relative shrink-0" data-composer-attach-menu>
              <HoverTip label="Upload, GIFs, and more" delayMs={40}>
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen((open) => !open);
                    setEmojiOpen(false);
                    setGifOpen(false);
                    setStickerOpen(false);
                  }}
                  disabled={disabled || sending}
                  className={`mb-0.5 inline-flex rounded-full p-1 text-[var(--ms-text)] transition-colors hover:text-white disabled:opacity-40 ${
                    attachMenuOpen
                      ? "bg-accent text-white hover:bg-accent-hover"
                      : "bg-[#4e5058] hover:bg-[#5c5e66]"
                  }`}
                  aria-label="Upload, GIFs, and more"
                  aria-expanded={attachMenuOpen}
                >
                  <Plus
                    className={`h-5 w-5 transition-transform ${attachMenuOpen ? "rotate-45" : ""}`}
                    strokeWidth={2.25}
                  />
                </button>
              </HoverTip>
              {attachMenuOpen ? (
                <div className="absolute bottom-full left-0 z-30 mb-2 w-48 overflow-hidden rounded-md border border-[var(--ms-border)] bg-[#111214] py-1 shadow-xl shadow-black/50">
                  {allowAttach ? (
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-[var(--ms-text)] hover:bg-[#404249]"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        fileRef.current?.click();
                      }}
                    >
                      Upload a File
                    </button>
                  ) : null}
                  {allowAttach && onPickGif ? (
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-[var(--ms-text)] hover:bg-[#404249]"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        setGifOpen(true);
                        setEmojiOpen(false);
                        setStickerOpen(false);
                      }}
                    >
                      GIF
                    </button>
                  ) : null}
                  {allowAttach && onPickSticker && stickers.length > 0 ? (
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-[var(--ms-text)] hover:bg-[#404249]"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        setStickerOpen(true);
                        setEmojiOpen(false);
                        setGifOpen(false);
                      }}
                    >
                      Stickers
                    </button>
                  ) : null}
                  {onOpenPoll ? (
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm text-[var(--ms-text)] hover:bg-[#404249]"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        onOpenPoll();
                      }}
                    >
                      Create Poll
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
          <div className="relative min-h-[24px] min-w-0 flex-1">
            <div
              ref={mirrorRef}
              className="pointer-events-none absolute inset-0 overflow-y-auto text-[15px] leading-6 text-[var(--ms-text)]"
            >
              {/* slotVersion keeps mirror in sync when chip map changes */}
              <span className="sr-only">{slotVersion}</span>
              <ComposerDraftMirror
                draft={draft}
                slots={slotListRef.current}
                catalog={emojiCatalog}
                customEmojis={customEmojis}
                preferredServerId={preferredServerId}
                slotWidthPx={slotWidthPx}
              />
            </div>
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(event) => {
                const el = event.currentTarget;
                const raw = event.target.value;
                const sel = el.selectionStart;
                setCaret(sel);
                const { cursor, changed } = setDraftValue(raw, sel);
                if (composerDraftHasContent(raw)) bumpTyping();
                else clearTypingSoon();
                resizeTextarea(el);
                // Only re-seat the caret when shortcodes collapsed into chips.
                if (changed) {
                  requestAnimationFrame(() => {
                    el.setSelectionRange(cursor, cursor);
                  });
                }
              }}
              onPaste={handlePaste}
              onClick={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyUp={(event) => setCaret(event.currentTarget.selectionStart)}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onScroll={(event) => {
                if (mirrorRef.current) {
                  mirrorRef.current.scrollTop = event.currentTarget.scrollTop;
                }
              }}
              onKeyDown={(event) => {
                if (filteredMentions.length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setMentionIndex((i) => (i + 1) % filteredMentions.length);
                    return;
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setMentionIndex(
                      (i) =>
                        (i - 1 + filteredMentions.length) %
                        filteredMentions.length,
                    );
                    return;
                  }
                  if (event.key === "Enter" || event.key === "Tab") {
                    event.preventDefault();
                    applyMention(
                      filteredMentions[mentionIndex] ?? filteredMentions[0],
                    );
                    return;
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onDraft(`${draft} `);
                    return;
                  }
                }
                if (filteredEmojiSuggestions.length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setEmojiSuggestIndex(
                      (i) => (i + 1) % filteredEmojiSuggestions.length,
                    );
                    return;
                  }
                  if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setEmojiSuggestIndex(
                      (i) =>
                        (i - 1 + filteredEmojiSuggestions.length) %
                        filteredEmojiSuggestions.length,
                    );
                    return;
                  }
                  if (event.key === "Enter" || event.key === "Tab") {
                    event.preventDefault();
                    applyEmojiSuggestion(
                      filteredEmojiSuggestions[emojiSuggestIndex] ??
                        filteredEmojiSuggestions[0],
                    );
                    return;
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onDraft(`${draft} `);
                    return;
                  }
                }
                if (
                  event.key === "Escape" &&
                  (emojiOpen || gifOpen || stickerOpen || attachMenuOpen)
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  setEmojiOpen(false);
                  setGifOpen(false);
                  setStickerOpen(false);
                  setAttachMenuOpen(false);
                  return;
                }
                if (
                  event.key === "Escape" &&
                  replying &&
                  !sending &&
                  !composerDraftHasContent(draft) &&
                  pendingFiles.length === 0
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  onCancelReply();
                  return;
                }
                if (
                  event.key === "ArrowUp" &&
                  !event.shiftKey &&
                  !composerDraftHasContent(draft) &&
                  pendingFiles.length === 0 &&
                  filteredMentions.length === 0 &&
                  filteredEmojiSuggestions.length === 0 &&
                  onEditLastOwnMessage
                ) {
                  event.preventDefault();
                  onEditLastOwnMessage();
                  return;
                }
                // Backspace deletes a whole emoji chip in one go.
                if (
                  event.key === "Backspace" &&
                  !event.shiftKey &&
                  !event.metaKey &&
                  !event.ctrlKey
                ) {
                  const el = event.currentTarget;
                  const start = el.selectionStart;
                  const end = el.selectionEnd;
                  if (start === end && start > 0) {
                    const at = start - 1;
                    if (isComposerEmojiSlotAt(draft, at, true) > 0) {
                      event.preventDefault();
                      removeEmojiSlotAt(draft, at);
                      const next = `${draft.slice(0, at)}${draft.slice(end)}`;
                      onDraft(next);
                      requestAnimationFrame(() => {
                        el.setSelectionRange(at, at);
                        resizeTextarea(el);
                      });
                      return;
                    }
                  }
                }
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  event.keyCode !== 229
                ) {
                  event.preventDefault();
                  if (canSend) {
                    clearTypingSoon();
                    onSubmit(expandForSend(draft));
                  }
                }
              }}
              placeholder={
                dragging ? "Drop files to attach…" : placeholder
              }
              disabled={disabled || sending}
              className="relative z-10 max-h-40 min-h-[24px] w-full resize-none overflow-y-auto bg-transparent text-[15px] leading-6 text-transparent caret-[#dbdee1] outline-none placeholder:text-[var(--ms-text-faint)] selection:bg-accent/30 [overflow-wrap:anywhere] whitespace-pre-wrap"
            />
          </div>
          <div className="mb-0.5 flex shrink-0 items-center gap-0.5">
            <HoverTip label="Emoji" delayMs={40}>
              <button
                ref={emojiBtnRef}
                type="button"
                disabled={disabled || sending}
                onClick={() => {
                  setEmojiOpen((open) => !open);
                  setGifOpen(false);
                  setStickerOpen(false);
                  setAttachMenuOpen(false);
                }}
                className={`rounded-md p-1.5 text-[#b5bac1] hover:bg-white/10 hover:text-white disabled:opacity-40 ${
                  emojiOpen ? "bg-white/10 text-white" : ""
                }`}
                aria-label="Emoji picker"
              >
                <Smile className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </HoverTip>
            <span ref={gifBtnRef} className="sr-only" aria-hidden />
            <span ref={stickerBtnRef} className="sr-only" aria-hidden />
            <HoverTip label={sending ? "Sending…" : "Send message"} delayMs={40}>
              <button
                type="submit"
                disabled={!canSend}
                className="rounded-md p-1.5 text-accent transition hover:bg-accent/15 hover:text-accent-hover disabled:cursor-not-allowed disabled:text-[#4e5058] disabled:opacity-50 disabled:hover:bg-transparent"
                aria-label={sending ? "Sending" : "Send message"}
              >
                <SendHorizontal className="h-5 w-5" strokeWidth={2} />
              </button>
            </HoverTip>
          </div>
        </form>
      </div>
      {(emojiOpen || gifOpen || stickerOpen) &&
        pickerStyle &&
        typeof document !== "undefined" &&
        createPortal(
          <div ref={pickerRef} style={pickerStyle}>
            {emojiOpen ? (
              <EmojiPicker
                customEmojis={customEmojis}
                serverNamesById={serverNamesById}
                onPick={handleEmojiPick}
              />
            ) : stickerOpen ? (
              <div className="w-72 max-w-[min(18rem,calc(100vw-1rem))] rounded-md border border-[var(--ms-border)] bg-[var(--ms-sidebar)] p-2 shadow-xl shadow-black/50">
                <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                  Stickers
                </p>
                <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto">
                  {stickers.map((sticker) => (
                    <button
                      key={sticker.id}
                      type="button"
                      onClick={() => {
                        onPickSticker?.(sticker);
                        setStickerOpen(false);
                      }}
                      className="rounded-md bg-[var(--ms-border)] p-1.5 hover:bg-white/10"
                      title={sticker.name}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={serverAssetSrc(sticker.url)}
                        alt={sticker.name}
                        className="h-16 w-full object-contain"
                      />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <GifPicker
                onPick={(gif) => {
                  onPickGif?.(gif);
                  setGifOpen(false);
                }}
              />
            )}
          </div>,
          messengerPortalRoot(
            emojiOpen
              ? emojiBtnRef.current
              : stickerOpen
                ? stickerBtnRef.current ?? emojiBtnRef.current
                : gifBtnRef.current ?? emojiBtnRef.current,
          ),
        )}
    </div>
  );
}
