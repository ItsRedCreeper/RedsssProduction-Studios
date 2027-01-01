"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, Hash, Volume2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { DirtySaveButton } from "@/components/ui/DirtySaveButton";
import { compareRolePositionDesc } from "@/lib/roles";
import {
  CHANNEL_NAME_MAX,
  CHANNEL_NAME_MIN,
} from "@/lib/field-limits";
import {
  asChannelOverrides,
  CHANNEL_PERMISSION_OPTIONS,
  EVERYONE_OVERRIDE_KEY,
  effectiveChannelOverrides,
  getOverrideState,
  isPrivateChannel,
  setChannelPrivate,
  setOverrideState,
  setRoleChannelView,
  type ChannelOverrides,
  type OverrideState,
  type Permission,
} from "@/lib/permissions";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  CHANNEL_PUBLIC_SELECT,
  fetchCategoryOverridesForChannelSave,
  fetchCategoryWithOverrides,
  fetchChannelWithOverrides,
} from "@/components/messenger/data";
import type { Category, Channel, Role } from "@/components/messenger/types";

const SLOWMODE_OPTIONS = [
  { value: 0, label: "Off" },
  { value: 5, label: "5s" },
  { value: 10, label: "10s" },
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
  { value: 600, label: "10m" },
  { value: 900, label: "15m" },
  { value: 1800, label: "30m" },
  { value: 3600, label: "1h" },
  { value: 7200, label: "2h" },
  { value: 21600, label: "6h" },
];

type EditChannelModalProps = {
  open: boolean;
  channel: Channel | null;
  roles: Role[];
  categories?: Category[];
  /** Caller's role ids — auto-allowed VIEW when making a channel private. */
  actorRoleIds?: string[];
  actorUserId?: string;
  actorIsAdmin?: boolean;
  /** When false, overview stays editable and permission overwrites stay locked. */
  canEditPermissions?: boolean;
  /** When false, Duplicate is hidden because the category is not fully viewable. */
  canDuplicate?: boolean;
  /** Sibling channel names for duplicate rename checks. */
  existingNames?: string[];
  onClose: () => void;
  onSaved: (channel: Channel) => void;
  onDuplicated?: (channel: Channel) => void;
  contained?: boolean;
};

type Tab = "overview" | "permissions";

function TriState({
  state,
  disabled,
  onChange,
}: {
  state: OverrideState;
  disabled?: boolean;
  onChange: (next: OverrideState) => void;
}) {
  const cycle: OverrideState[] = ["inherit", "allow", "deny"];
  const next = cycle[(cycle.indexOf(state) + 1) % cycle.length] ?? "inherit";
  const label =
    state === "allow" ? "Allow" : state === "deny" ? "Deny" : "Default";
  const tip =
    state === "allow"
      ? "Allowed. Click to change."
      : state === "deny"
        ? "Denied. Click to change."
        : "Uses the role’s normal permission. Click to allow or deny.";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(next)}
      title={tip}
      className={`inline-flex h-7 min-w-[4.5rem] items-center justify-center rounded-md border px-2 text-[11px] font-semibold disabled:opacity-50 ${
        state === "allow"
          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
          : state === "deny"
            ? "border-accent/50 bg-accent-muted text-accent"
            : "border-[#3f4147] bg-[var(--ms-border)] text-[var(--ms-text-muted)]"
      }`}
    >
      {state === "allow" ? (
        <Check className="mr-1 h-3 w-3" strokeWidth={2.5} />
      ) : null}
      {label}
    </button>
  );
}

export function EditChannelModal({
  open,
  channel,
  roles,
  categories = [],
  actorRoleIds = [],
  actorUserId,
  actorIsAdmin = false,
  canEditPermissions = true,
  canDuplicate = true,
  existingNames = [],
  onClose,
  onSaved,
  onDuplicated,
  contained = false,
}: EditChannelModalProps) {
  const [tab, setTab] = useState<Tab>("overview");
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [slowmode, setSlowmode] = useState(0);
  const [nsfw, setNsfw] = useState(false);
  const [categoryId, setCategoryId] = useState<string>("");
  const [overrides, setOverrides] = useState<ChannelOverrides>({});
  const [target, setTarget] = useState<string>(EVERYONE_OVERRIDE_KEY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedPermsRef = useRef("");

  function liveOverrides(nextChannel: Channel): ChannelOverrides {
    return asChannelOverrides(effectiveChannelOverrides(nextChannel, categories));
  }

  useEffect(() => {
    if (!open || !channel) return;
    setTab("overview");
    setName(channel.name);
    setTopic(channel.topic ?? "");
    setSlowmode(channel.slowmode_seconds ?? 0);
    setNsfw(Boolean(channel.nsfw));
    setCategoryId(channel.category_id ?? "");
    const live = liveOverrides(channel);
    setOverrides(live);
    loadedPermsRef.current = JSON.stringify(live);
    setTarget(EVERYONE_OVERRIDE_KEY);
    setError(null);
    // Reset only when opening or switching channel — not on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, channel?.id]);

  useEffect(() => {
    if (!open || !channel) return;
    const live = liveOverrides(channel);
    const liveJson = JSON.stringify(live);
    if (
      JSON.stringify(overrides) === loadedPermsRef.current &&
      liveJson !== loadedPermsRef.current
    ) {
      setOverrides(live);
      loadedPermsRef.current = liveJson;
    }
  }, [open, channel, categories, overrides]);

  const sortedRoles = useMemo(
    () => [...roles].sort(compareRolePositionDesc),
    [roles],
  );

  const privateChannel = isPrivateChannel(overrides);

  const overviewDirty = Boolean(
    channel &&
      (name.trim() !== channel.name ||
        (topic.trim() || "") !== (channel.topic ?? "") ||
        slowmode !== (channel.slowmode_seconds ?? 0) ||
        nsfw !== Boolean(channel.nsfw) ||
        (categoryId || null) !== (channel.category_id ?? null)),
  );

  const permsDirty = Boolean(
    channel &&
      JSON.stringify(overrides) !== JSON.stringify(liveOverrides(channel)),
  );

  function requestClose() {
    if (overviewDirty || permsDirty) {
      const discard = window.confirm(
        "You have unsaved changes. Discard them and close?",
      );
      if (!discard) return;
    }
    onClose();
  }

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(
    open,
    requestClose,
    contained ? dialogRef : undefined,
  );
  useFocusTrap(open && !!channel, dialogRef);

  if (!open || !channel) return null;

  const permOptions = CHANNEL_PERMISSION_OPTIONS.filter((option) => {
    if (channel.type === "voice") return option.group !== "text";
    return option.group !== "voice";
  });

  async function saveOverview(event?: FormEvent) {
    event?.preventDefault();
    if (!channel || !open) return;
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
        (existing) =>
          existing.toLowerCase() === trimmed.toLowerCase() &&
          existing.toLowerCase() !== channel.name.toLowerCase(),
      )
    ) {
      setError("A channel with that name already exists.");
      return;
    }
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveChannel, error: liveError } = await supabase
      .from("channels")
      .select("id, name, topic, slowmode_seconds, nsfw, category_id")
      .eq("id", channel.id)
      .maybeSingle();
    if (liveError || !liveChannel) {
      setSaving(false);
      setError(liveError?.message ?? "Could not save channel.");
      return;
    }
    if (
      liveChannel.name !== channel.name ||
      (liveChannel.topic ?? "") !== (channel.topic ?? "") ||
      (liveChannel.slowmode_seconds ?? 0) !== (channel.slowmode_seconds ?? 0) ||
      Boolean(liveChannel.nsfw) !== Boolean(channel.nsfw) ||
      (liveChannel.category_id ?? null) !== (channel.category_id ?? null)
    ) {
      setSaving(false);
      setError("This channel changed. Reload and try again.");
      return;
    }
    const { data, error: updateError } = await supabase
      .from("channels")
      .update({
        name: trimmed,
        topic: topic.trim() || null,
        slowmode_seconds: slowmode,
        nsfw,
        category_id: categoryId || null,
      })
      .eq("id", channel.id)
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    setSaving(false);
    if (updateError || !data) {
      setError(
        /already exists|duplicate key|channels_server_type_lower_name_uidx/i.test(
          updateError?.message ?? "",
        )
          ? "A channel with that name already exists."
          : /cannot place a channel in a category/i.test(
                updateError?.message ?? "",
              )
            ? "You cannot place a channel in a category you cannot fully view."
            : (updateError?.message ?? "Could not save channel."),
      );
      return;
    }
    // Resync local form state with normalized server row so modal isn't stuck dirty.
    setName(data.name);
    setTopic(data.topic ?? "");
    setSlowmode(data.slowmode_seconds ?? 0);
    setNsfw(Boolean(data.nsfw));
    setCategoryId(data.category_id ?? "");
    let savedOverview = await fetchChannelWithOverrides(
      channel.id,
      channel.server_id,
    );
    if (!savedOverview.data) {
      savedOverview = await fetchChannelWithOverrides(
        channel.id,
        channel.server_id,
      );
    }
    const categoryChanged =
      (data.category_id ?? null) !== (channel.category_id ?? null);
    if (!savedOverview.data) {
      setError(
        savedOverview.error?.message ??
          "Channel saved, but access settings could not be reloaded.",
      );
      if (categoryChanged) return;
    }
    const nextChannel = (savedOverview.data ?? {
      ...data,
      permission_overrides: channel.permission_overrides,
    }) as Channel;
    setOverrides(asChannelOverrides(nextChannel.permission_overrides));
    onSaved(nextChannel);
  }

  async function savePermissions() {
    if (!channel || !open || !canEditPermissions) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: liveChannel, error: liveError } =
      await fetchChannelWithOverrides(channel.id, channel.server_id);
    if (liveError || !liveChannel) {
      setSaving(false);
      setError(liveError?.message ?? "Could not save permissions.");
      return;
    }
    let liveCategoryOverrides = categories;
    if (liveChannel.category_id) {
      const categoryResult = await fetchCategoryOverridesForChannelSave(
        liveChannel,
        channel.server_id,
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
        const liveCategory = categoryResult.data;
        liveCategoryOverrides = categories.map((item) =>
          item.id === liveCategory.id ? liveCategory : item,
        );
      }
    }
    const started = liveOverrides(channel);
    const current = asChannelOverrides(
      effectiveChannelOverrides(liveChannel as Channel, liveCategoryOverrides),
    );
    if (
      JSON.stringify(liveChannel.permission_overrides ?? {}) !==
        JSON.stringify(channel.permission_overrides ?? {}) ||
      Boolean(liveChannel.permissions_synced) !==
        Boolean(channel.permissions_synced) ||
      JSON.stringify(current) !== JSON.stringify(started)
    ) {
      const nextLive = asChannelOverrides(
        effectiveChannelOverrides(liveChannel as Channel, liveCategoryOverrides),
      );
      setOverrides(nextLive);
      loadedPermsRef.current = JSON.stringify(nextLive);
      onSaved(liveChannel as Channel);
      setSaving(false);
      setError("This channel's permissions changed. Review them and save again.");
      return;
    }
    const { data, error: updateError } = await supabase
      .from("channels")
      .update({
        permission_overrides: overrides,
        permissions_synced: false,
      })
      .eq("id", channel.id)
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    if (updateError || !data) {
      setSaving(false);
      setError(updateError?.message ?? "Could not save permissions.");
      return;
    }
    const savedChannel = await fetchChannelWithOverrides(
      channel.id,
      channel.server_id,
    );
    const nextChannel = (savedChannel.data ?? {
      ...data,
      permission_overrides: overrides,
    }) as Channel;
    const saved = asChannelOverrides(nextChannel.permission_overrides);
    setOverrides(saved);
    loadedPermsRef.current = JSON.stringify(saved);
    onSaved(nextChannel);
    setSaving(false);
  }

  async function duplicateChannel() {
    if (!channel || !open || !onDuplicated) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    if (!canDuplicate) {
      setSaving(false);
      setError("You cannot duplicate a channel in a category you cannot fully view.");
      return;
    }
    const liveResult = await fetchChannelWithOverrides(
      channel.id,
      channel.server_id,
    );
    if (!liveResult.data) {
      setSaving(false);
      setError(
        liveResult.error?.message ?? "Could not read this channel’s access settings.",
      );
      return;
    }
    const liveChannel = liveResult.data as Channel;
    if (
      liveChannel.name !== channel.name ||
      liveChannel.type !== channel.type ||
      liveChannel.position !== channel.position ||
      (liveChannel.category_id ?? null) !== (channel.category_id ?? null) ||
      Boolean(liveChannel.permissions_synced) !==
        Boolean(channel.permissions_synced) ||
      JSON.stringify(liveChannel.permission_overrides ?? {}) !==
        JSON.stringify(channel.permission_overrides ?? {})
    ) {
      onSaved(liveChannel);
      setSaving(false);
      setError("This channel changed. Review it and duplicate again.");
      return;
    }
    // Place the copy immediately after the original in the same category.
    const insertPosition = liveChannel.position + 1;
    const categoryFilter = liveChannel.category_id ?? null;
    const siblingsQuery = supabase
      .from("channels")
      .select("id, position")
      .eq("server_id", channel.server_id)
      .gte("position", insertPosition);
    const { data: siblings, error: siblingsError } =
      categoryFilter === null
        ? await siblingsQuery.is("category_id", null)
        : await siblingsQuery.eq("category_id", categoryFilter);
    if (siblingsError) {
      setSaving(false);
      setError(siblingsError.message ?? "Could not duplicate channel.");
      return;
    }
    const shifted: { id: string; position: number }[] = [];
    async function restoreSiblingPositions() {
      for (const sibling of [...shifted].sort((a, b) => a.position - b.position)) {
        await supabase
          .from("channels")
          .update({ position: sibling.position })
          .eq("id", sibling.id);
      }
    }
    for (const sibling of [...(siblings ?? [])].sort(
      (a, b) => b.position - a.position,
    )) {
      const { data: moved, error: shiftError } = await supabase
        .from("channels")
        .update({ position: sibling.position + 1 })
        .eq("id", sibling.id)
        .select("id");
      if (shiftError || !moved?.length) {
        await restoreSiblingPositions();
        setSaving(false);
        setError(shiftError?.message ?? "Could not duplicate channel.");
        return;
      }
      shifted.push({ id: sibling.id, position: sibling.position });
    }
    const baseName = `${liveChannel.name}-copy`;
    let copyName = baseName.slice(0, CHANNEL_NAME_MAX);
    let suffix = 2;
    while (
      existingNames.some(
        (existing) => existing.toLowerCase() === copyName.toLowerCase(),
      )
    ) {
      const tail = `-${suffix}`;
      copyName = `${baseName.slice(0, CHANNEL_NAME_MAX - tail.length)}${tail}`;
      suffix += 1;
    }
    const keepSynced = Boolean(liveChannel.permissions_synced && categoryFilter);
    let inheritedOverrides = categoryFilter
      ? asChannelOverrides(
          categories.find((item) => item.id === categoryFilter)
            ?.permission_overrides,
        )
      : {};
    if ((keepSynced || !canEditPermissions) && categoryFilter) {
      const { data: liveCategory } = await fetchCategoryWithOverrides(
        categoryFilter,
        channel.server_id,
      );
      if (!liveCategory) {
        await restoreSiblingPositions();
        setSaving(false);
        setError("Could not read this category’s access settings.");
        return;
      }
      inheritedOverrides = asChannelOverrides(
        liveCategory.permission_overrides,
      );
    }
    const { data, error: insertError } = await supabase
      .from("channels")
      .insert({
        server_id: channel.server_id,
        name: copyName,
        type: liveChannel.type,
        category_id: categoryFilter,
        topic: topic.trim() || liveChannel.topic,
        position: insertPosition,
        // Synced sources stay inherited. Unsynced copies keep their overwrite map.
        permission_overrides:
          keepSynced || !canEditPermissions ? inheritedOverrides : overrides,
        slowmode_seconds: slowmode,
        nsfw,
        permissions_synced: keepSynced || (!canEditPermissions && Boolean(categoryFilter)),
      })
      .select(CHANNEL_PUBLIC_SELECT)
      .single();
    if (insertError || !data) {
      await restoreSiblingPositions();
      setSaving(false);
      setError(
        /already exists|duplicate key|channels_server_type_lower_name_uidx/i.test(
          insertError?.message ?? "",
        )
          ? "A channel with that name already exists."
          : /Manage Permissions/i.test(insertError?.message ?? "")
            ? "You need Manage Permissions to copy channel overwrites."
            : (insertError?.message ?? "Could not duplicate channel."),
      );
      return;
    }
    setSaving(false);
    const duplicated = await fetchChannelWithOverrides(
      data.id,
      channel.server_id,
    );
    onDuplicated(
      (duplicated.data ?? {
        ...data,
        permission_overrides:
          keepSynced || !canEditPermissions ? inheritedOverrides : overrides,
      }) as Channel,
    );
    onClose();
  }

  function setPerm(permission: Permission, state: OverrideState) {
    setOverrides((current) =>
      setOverrideState(current, target, permission, state),
    );
  }

  return (
    <div
      className={`${contained ? "absolute" : "fixed"} inset-0 z-[70] flex items-center justify-center p-3`}
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close"
        onClick={requestClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-channel-title"
        className={`relative z-10 flex w-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl shadow-black/50 ring-1 ring-accent/15 ${
          contained
            ? "max-h-full max-w-full"
            : "max-h-[min(90dvh,42rem)] max-w-2xl"
        }`}
      >
        <div className="messenger-header flex items-start justify-between bg-[var(--ms-chat,#313338)] px-5 py-4">
          <div className="flex items-center gap-2">
            {channel.type === "voice" ? (
              <Volume2 className="h-5 w-5 text-accent" strokeWidth={1.75} />
            ) : (
              <Hash className="h-5 w-5 text-[var(--ms-text-muted)]" strokeWidth={2} />
            )}
            <div>
              <h2
                id="edit-channel-title"
                className="text-lg font-semibold text-white"
              >
                Edit Channel
              </h2>
              <p className="text-sm text-[var(--ms-text-muted)]">#{channel.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="rounded-md p-1.5 text-muted hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="flex gap-1 border-b border-[var(--ms-border,#1e1f22)] px-5">
          {(
            (
              canEditPermissions
                ? ([
                    ["overview", "Overview"],
                    ["permissions", "Permissions"],
                  ] as const)
                : ([["overview", "Overview"]] as const)
            )
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === id
                  ? "border-accent text-white"
                  : "border-transparent text-[var(--ms-text-muted)] hover:text-[var(--ms-text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:max-w-[45rem]">
          {error && (
            <p className="mb-3 rounded-md border border-accent/40 bg-accent-muted px-3 py-2 text-sm text-accent">
              {error}
            </p>
          )}

          {tab === "overview" && (
            <form onSubmit={(event) => void saveOverview(event)} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Channel name
                </span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={CHANNEL_NAME_MAX}
                  className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm outline-none focus:border-accent/60"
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
                  {[...categories]
                    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
              {channel.type === "text" && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Topic
                  </span>
                  <textarea
                    value={topic}
                    onChange={(event) => setTopic(event.target.value)}
                    rows={3}
                    maxLength={1024}
                    placeholder="Let everyone know how to use this channel"
                    className="w-full resize-none rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm outline-none focus:border-accent/60"
                  />
                </label>
              )}
              {channel.type === "text" && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Slowmode
                  </span>
                  <select
                    value={slowmode}
                    onChange={(event) => setSlowmode(Number(event.target.value))}
                    className="w-full rounded-md border border-[#3f4147] bg-[var(--ms-border)] px-3 py-2.5 text-sm outline-none focus:border-accent/60"
                  >
                    {SLOWMODE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex cursor-pointer items-start gap-2 rounded-md bg-[var(--ms-sidebar)] px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={nsfw}
                  onChange={(event) => setNsfw(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#3f4147] accent-accent"
                />
                <span>
                  <span className="block text-sm font-medium text-white">
                    Age-Restricted Channel
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--ms-text-muted)]">
                    Users must confirm they are of age to view this channel.
                  </span>
                </span>
              </label>
              <div className="flex flex-wrap justify-between gap-2 pt-1">
                {onDuplicated && canDuplicate ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void duplicateChannel()}
                    className="rounded-md px-3 py-2 text-sm text-[var(--ms-text)] hover:bg-white/5 disabled:opacity-50"
                  >
                    Duplicate Channel
                  </button>
                ) : (
                  <span />
                )}
                <DirtySaveButton
                  dirty={overviewDirty}
                  saving={saving}
                  label="Save Changes"
                  onClick={() => void saveOverview()}
                />
              </div>
            </form>
          )}

          {tab === "permissions" && (
            <div className="space-y-4">
              <label className="flex cursor-pointer items-start gap-2 rounded-md bg-[var(--ms-sidebar)] px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={privateChannel}
                  onChange={(event) =>
                    setOverrides((current) => {
                      let next = setChannelPrivate(
                        current,
                        event.target.checked,
                      );
                      void actorRoleIds;
                      if (event.target.checked && actorUserId && !actorIsAdmin) {
                        next = setRoleChannelView(next, `user:${actorUserId}`, true);
                      }
                      return next;
                    })
                  }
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

              <div className="grid gap-4 sm:grid-cols-[11rem_1fr]">
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                    Roles
                  </p>
                  <button
                    type="button"
                    onClick={() => setTarget(EVERYONE_OVERRIDE_KEY)}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                      target === EVERYONE_OVERRIDE_KEY
                        ? "bg-[#404249] text-white"
                        : "text-[var(--ms-text)] hover:bg-white/5"
                    }`}
                  >
                    Default
                  </button>
                  {sortedRoles
                    .filter((role) => !role.is_default)
                    .map((role) => (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => setTarget(role.id)}
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                          target === role.id
                            ? "bg-[#404249] text-white"
                            : "text-[var(--ms-text)] hover:bg-white/5"
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: role.color || "#99aab5" }}
                        />
                        <span className="truncate">{role.name}</span>
                      </button>
                    ))}
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
                    Channel permissions
                  </p>
                  {privateChannel && target !== EVERYONE_OVERRIDE_KEY ? (
                    <label className="mb-2 flex items-center gap-2 text-sm text-[var(--ms-text)]">
                      <input
                        type="checkbox"
                        checked={
                          getOverrideState(
                            overrides,
                            target,
                            "VIEW_CHANNEL",
                          ) === "allow"
                        }
                        onChange={(event) =>
                          setOverrides((current) =>
                            setRoleChannelView(
                              current,
                              target,
                              event.target.checked,
                            ),
                          )
                        }
                        className="h-4 w-4 rounded border-[#3f4147] accent-accent"
                      />
                      Can view this channel
                    </label>
                  ) : null}
                  <ul className="overflow-hidden rounded-md border border-[#3f4147] bg-[var(--ms-border)]">
                    {permOptions.map((option, index) => (
                      <li
                        key={option.key}
                        className={`flex items-start justify-between gap-3 px-3 py-2.5 ${
                          index > 0 ? "border-t border-[#3f4147]" : ""
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-white">
                            {option.label}
                          </p>
                          <p className="mt-0.5 text-xs leading-snug text-[var(--ms-text-muted)]">
                            {option.description}
                          </p>
                        </div>
                        <TriState
                          state={getOverrideState(
                            overrides,
                            target,
                            option.key,
                          )}
                          onChange={(state) => setPerm(option.key, state)}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <DirtySaveButton
                  dirty={permsDirty}
                  saving={saving}
                  label="Save Changes"
                  onClick={() => void savePermissions()}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
