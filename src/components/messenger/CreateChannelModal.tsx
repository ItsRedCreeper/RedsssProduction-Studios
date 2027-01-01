"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Hash, Volume2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  CHANNEL_NAME_MAX,
  CHANNEL_NAME_MIN,
} from "@/lib/field-limits";
import {
  asChannelOverrides,
  setChannelPrivate,
  setRoleChannelView,
} from "@/lib/permissions";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  CHANNEL_PUBLIC_SELECT,
  fetchCategoryWithOverrides,
  fetchChannelWithOverrides,
  readNextChannelPosition,
} from "@/components/messenger/data";
import type { Category, Channel } from "@/components/messenger/types";

type CreateChannelModalProps = {
  open: boolean;
  serverId: string;
  categories: Category[];
  /** Existing channel names (slug form) for duplicate checks. */
  existingNames?: string[];
  /** Creator role ids — auto-allowed VIEW when creating a private channel. */
  creatorRoleIds?: string[];
  /** Creator user id — auto-allowed VIEW when a non-admin creates a private channel. */
  creatorUserId?: string;
  /** True when the creator is the server owner or has ADMINISTRATOR (already bypasses VIEW). */
  creatorIsAdmin?: boolean;
  /** Private Channel writes overwrites and needs Manage Permissions. */
  canManagePermissions?: boolean;
  initialType?: "text" | "voice";
  /** `null` means Uncategorized. `undefined` picks a default category. */
  initialCategoryId?: string | null;
  onClose: () => void;
  onCreated: (channel: Channel) => void;
};

export function CreateChannelModal({
  open,
  serverId,
  categories,
  existingNames = [],
  creatorRoleIds = [],
  creatorUserId,
  creatorIsAdmin = false,
  canManagePermissions = false,
  initialType = "text",
  initialCategoryId,
  onClose,
  onCreated,
}: CreateChannelModalProps) {
  const [name, setName] = useState("");
  const [type, setType] = useState<"text" | "voice">(initialType);
  const [categoryId, setCategoryId] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setType(initialType);
    setIsPrivate(false);
    setError(null);
    const preferred =
      initialCategoryId === null
        ? ""
        : initialCategoryId &&
            categories.some((category) => category.id === initialCategoryId)
          ? initialCategoryId
          : categories.find((category) =>
              initialType === "voice"
                ? /voice/i.test(category.name)
                : /text/i.test(category.name),
            )?.id ??
            categories[0]?.id ??
            "";
    setCategoryId(preferred);
    // Reset only when opening or initial defaults change — not on categories refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialType, initialCategoryId]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(open, onClose);
  useFocusTrap(open, dialogRef);

  if (!open) return null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!open) return;
    const trimmed = name.trim().toLowerCase().replace(/\s+/g, "-");
    if (trimmed.length < CHANNEL_NAME_MIN) {
      setError(`Channel name must be at least ${CHANNEL_NAME_MIN} characters.`);
      return;
    }
    if (trimmed.length > CHANNEL_NAME_MAX) {
      setError(`Channel name must be ${CHANNEL_NAME_MAX} characters or fewer.`);
      return;
    }
    if (
      existingNames.some(
        (existing) => existing.toLowerCase() === `${type}:${trimmed}`,
      )
    ) {
      setError("A channel with that name already exists.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();

    const nextCategoryId = categoryId || null;

    const categoryForChannel = nextCategoryId
      ? categories.find((item) => item.id === nextCategoryId) ?? null
      : null;
    let categoryOverrides = categoryForChannel?.permission_overrides ?? {};
    if (nextCategoryId) {
      const liveCategory = await fetchCategoryWithOverrides(
        nextCategoryId,
        serverId,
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
    if (isPrivate && !canManagePermissions && !creatorIsAdmin) {
      setSaving(false);
      setError("You need Manage Permissions to create a private channel.");
      return;
    }
    let overrides = isPrivate
      ? setChannelPrivate(categoryOverrides, true)
      : categoryForChannel
        ? asChannelOverrides(categoryOverrides)
        : undefined;
    void creatorRoleIds;
    if (isPrivate && overrides && creatorUserId && !creatorIsAdmin) {
      overrides = setRoleChannelView(overrides, `user:${creatorUserId}`, true);
    }
    const nextPosition = await readNextChannelPosition(serverId, nextCategoryId);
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
        server_id: serverId,
        name: trimmed,
        type,
        category_id: nextCategoryId,
        position: nextPosition.position,
        ...(overrides ? { permission_overrides: overrides } : {}),
        permissions_synced: Boolean(categoryForChannel && !isPrivate),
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
          : /Manage Permissions/i.test(insertError?.message ?? "")
            ? "You need Manage Permissions to create a private channel."
            : /cannot place a channel in a category/i.test(
                  insertError?.message ?? "",
                )
              ? "You cannot place a channel in a category you cannot fully view."
              : (insertError?.message ?? "Could not create channel."),
      );
      return;
    }
    const created = await fetchChannelWithOverrides(data.id, serverId);
    onCreated(
      (created.data ?? {
        ...data,
        permission_overrides: overrides ?? {},
      }) as Channel,
    );
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-channel-title"
        className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl shadow-black/50 ring-1 ring-accent/15"
      >
        <div className="flex items-start justify-between border-b border-black/30 px-5 py-4">
          <div>
            <h2
              id="create-channel-title"
              className="text-lg font-semibold text-white"
            >
              Create Channel
            </h2>
            <p className="mt-1 text-sm text-[var(--ms-text-muted)]">
              Add a text or voice channel to this server.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setType("text")}
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2.5 text-sm font-medium ${
                type === "text"
                  ? "bg-accent text-white"
                  : "bg-[var(--ms-sidebar)] text-[var(--ms-text)] hover:bg-[#3f4147]"
              }`}
            >
              <Hash className="h-4 w-4" strokeWidth={2} />
              Text
            </button>
            <button
              type="button"
              onClick={() => setType("voice")}
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2.5 text-sm font-medium ${
                type === "voice"
                  ? "bg-accent text-white"
                  : "bg-[var(--ms-sidebar)] text-[var(--ms-text)] hover:bg-[#3f4147]"
              }`}
            >
              <Volume2 className="h-4 w-4" strokeWidth={2} />
              Voice
            </button>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              Channel name
            </span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="new-channel"
              minLength={CHANNEL_NAME_MIN}
              maxLength={CHANNEL_NAME_MAX}
              autoFocus
              className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm text-foreground outline-none focus:border-accent/60"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              Category
            </span>
            <select
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm outline-none focus:border-accent/60"
            >
              <option value="">No category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>

          {canManagePermissions || creatorIsAdmin ? (
          <label className="flex cursor-pointer items-start gap-2 rounded-md bg-[var(--ms-sidebar)] px-3 py-2.5">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(event) => setIsPrivate(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
            />
            <span>
              <span className="block text-sm font-medium text-white">
                Private Channel
              </span>
              <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                Only you and roles you choose can see this channel.
              </span>
            </span>
          </label>
          ) : null}

          {error && (
            <p className="rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-4 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {saving ? "Creating…" : "Create Channel"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
