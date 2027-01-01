"use client";

import { Check, Copy, Link2, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { UserAvatar } from "@/components/ui/UserAvatar";
import {
  inviteUrl,
  loadProfilesResult,
  makeInviteCode,
} from "@/components/messenger/data";
import { LiveStatusDot } from "@/components/presence/LiveStatusDot";
import { loadBlockedIds } from "@/lib/blocking";
import { loadIgnoredIds } from "@/lib/ignoring";
import { useEscapeToClose } from "@/hooks/useEscapeToClose";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import type { Server } from "@/components/messenger/types";

type FriendRow = {
  id: string;
  username: string;
  avatar_url: string | null;
  status: string;
  alreadyMember: boolean;
  alreadyInvited: boolean;
};

type InvitePeopleModalProps = {
  open: boolean;
  server: Server;
  userId: string;
  memberUserIds: string[];
  channelId?: string | null;
  canCreateServerInvites?: boolean;
  onClose: () => void;
};

async function ensurePermanentInvite(serverId: string, userId: string) {
  const supabase = createClient();
  const { data: existing } = await supabase
    .from("invites")
    .select("*")
    .eq("server_id", serverId)
    .eq("is_permanent", true)
    .is("channel_id", null)
    .maybeSingle();
  if (existing) {
    if (existing.max_uses == null && !existing.expires_at) return existing;
    const { error: deleteError } = await supabase
      .from("invites")
      .delete()
      .eq("id", existing.id);
    if (deleteError) {
      throw new Error(deleteError.message);
    }
  }

  const code = makeInviteCode();
  const { data, error } = await supabase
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
  if (error || !data) {
    const duplicate =
      error?.code === "23505" ||
      /duplicate key|invites_one_permanent_per_server/i.test(error?.message ?? "");
    if (duplicate) {
      const { data: raced } = await supabase
        .from("invites")
        .select("*")
        .eq("server_id", serverId)
        .eq("is_permanent", true)
        .is("channel_id", null)
        .maybeSingle();
      if (raced && raced.max_uses == null && !raced.expires_at) return raced;
    }
    throw new Error(error?.message ?? "Could not create invite link.");
  }
  return data;
}

async function ensureChannelInvite(
  serverId: string,
  channelId: string,
  userId: string,
) {
  const supabase = createClient();
  const { data: existingRows, error: existingError } = await supabase
    .from("invites")
    .select("*")
    .eq("server_id", serverId)
    .eq("channel_id", channelId)
    .eq("creator_id", userId)
    .eq("is_permanent", false)
    .order("created_at", { ascending: false });
  if (existingError) throw new Error(existingError.message);
  const now = Date.now();
  const existing = (existingRows ?? []).find((row) => {
    if (row.expires_at && Date.parse(row.expires_at) <= now) return false;
    if (row.max_uses != null && (row.uses ?? 0) >= row.max_uses) return false;
    return true;
  });
  if (existing) return existing;

  const code = makeInviteCode();
  const { data, error } = await supabase
    .from("invites")
    .insert({
      code,
      server_id: serverId,
      channel_id: channelId,
      creator_id: userId,
      max_uses: null,
      expires_at: null,
      is_permanent: false,
      uses: 0,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not create invite link.");
  return data;
}

export function InvitePeopleModal({
  open,
  server,
  userId,
  memberUserIds,
  channelId = null,
  canCreateServerInvites = true,
  onClose,
}: InvitePeopleModalProps) {
  const memberIds = useMemo(() => new Set(memberUserIds), [memberUserIds]);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const sendingLockRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeToClose(open, onClose);
  useFocusTrap(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    const supabase = createClient();
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      setCopied(false);
      setQuery("");
      setInviteCode(null);
      setFriends([]);
      try {
        if (server.invites_paused) {
          setFriends([]);
          setInviteCode(null);
          setError("Invites are paused for this server.");
          setLoading(false);
          return;
        }
        const invite = canCreateServerInvites
          ? await ensurePermanentInvite(server.id, userId)
          : channelId
            ? await ensureChannelInvite(server.id, channelId, userId)
            : null;
        if (!invite) {
          throw new Error("You don't have permission to create invites.");
        }
        if (cancelled) return;
        setInviteCode(invite.code);

        const { data: friendRows, error: friendsError } = await supabase
          .from("friends")
          .select("user_id, friend_id")
          .eq("status", "accepted")
          .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
        if (friendsError) throw new Error(friendsError.message);

        const otherIds = (friendRows ?? []).map((row) =>
          row.user_id === userId ? row.friend_id : row.user_id,
        );
        const [blocked, ignored, inbound, inboundIgnored] = await Promise.all([
          loadBlockedIds(),
          loadIgnoredIds(),
          supabase
            .from("blocked_users")
            .select("blocker_id")
            .eq("blocked_id", userId),
          supabase.rpc("list_inbound_ignorers"),
        ]);
        if (blocked.error) throw new Error(blocked.error);
        if (ignored.error) throw new Error(ignored.error);
        if (inbound.error) throw new Error(inbound.error.message);
        if (inboundIgnored.error) throw new Error(inboundIgnored.error.message);
        const hidden = new Set([
          ...blocked.ids,
          ...ignored.ids,
          ...(inbound.data ?? []).map((row) => row.blocker_id),
          ...(Array.isArray(inboundIgnored.data) ? inboundIgnored.data : []),
        ]);
        const loadedProfiles = await loadProfilesResult(
          otherIds.filter((id) => !hidden.has(id)),
        );
        if (loadedProfiles.error) throw new Error(loadedProfiles.error);
        const profiles = loadedProfiles.profiles;

        const { data: sent, error: sentError } = await supabase
          .from("server_friend_invites")
          .select("invitee_id, delivered_at")
          .eq("server_id", server.id)
          .eq("inviter_id", userId);
        if (sentError) throw new Error(sentError.message);

        if (cancelled) return;
        const invited = new Set(
          (sent ?? [])
            .filter((row) => !!row.delivered_at)
            .map((row) => row.invitee_id),
        );
        setFriends(
          profiles
            .map((profile) => ({
              id: profile.id,
              username: profile.username,
              avatar_url: profile.avatar_url,
              status: profile.status || "offline",
              alreadyMember: memberIds.has(profile.id),
              alreadyInvited:
                invited.has(profile.id) && !memberIds.has(profile.id),
            }))
            .sort((a, b) => a.username.localeCompare(b.username)),
        );
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load invites.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid wiping search/invite state on member array churn
  }, [open, server.id, server.invites_paused, userId, channelId, canCreateServerInvites]);

  useEffect(() => {
    if (!open) return;
    setFriends((prev) =>
      prev.map((friend) => {
        const alreadyMember = memberIds.has(friend.id);
        if (friend.alreadyMember && !alreadyMember) {
          return { ...friend, alreadyMember: false, alreadyInvited: false };
        }
        if (friend.alreadyMember === alreadyMember) return friend;
        return { ...friend, alreadyMember };
      }),
    );
  }, [open, memberIds]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return friends;
    return friends.filter((friend) => friend.username.toLowerCase().includes(needle));
  }, [friends, query]);

  if (!open) return null;

  async function copyLink() {
    if (!inviteCode) return;
    try {
      await navigator.clipboard.writeText(inviteUrl(inviteCode));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy the invite link.");
    }
  }

  async function inviteFriend(friend: FriendRow) {
    if (
      sendingLockRef.current ||
      (friend.alreadyInvited && !memberIds.has(friend.id)) ||
      memberIds.has(friend.id) ||
      memberUserIds.length === 0 ||
      !inviteCode
    ) {
      return;
    }
    sendingLockRef.current = true;
    setSendingId(friend.id);
    setError(null);
    const supabase = createClient();
    try {
    const { error: insertError } = await supabase.from("server_friend_invites").insert({
      server_id: server.id,
      inviter_id: userId,
      invitee_id: friend.id,
    });

    if (insertError && !/duplicate|unique/i.test(insertError.message)) {
      setError(insertError.message);
      return;
    }

    if (insertError && /duplicate|unique/i.test(insertError.message)) {
      const { data: existing, error: existingError } = await supabase
        .from("server_friend_invites")
        .select("delivered_at")
        .eq("server_id", server.id)
        .eq("inviter_id", userId)
        .eq("invitee_id", friend.id)
        .maybeSingle();
      if (existingError) {
        setError(existingError.message);
        return;
      }
      if (existing?.delivered_at) {
        setFriends((prev) =>
          prev.map((row) =>
            row.id === friend.id ? { ...row, alreadyInvited: true } : row,
          ),
        );
        return;
      }
    }

    // Deliver the permanent invite link in a DM so the friend can open the preview.
    // A saved invite row is not delivery. Retry the DM if the row already exists.
    const inviteMessage = `You're invited to join ${server.name}: ${inviteUrl(inviteCode)}`;
    let dmSent = false;
    try {
      // Always go through ensure so a closed 1:1 is unhidden before insert.
      // dm_messages INSERT rejects a sender whose own participant row is hidden.
      const { data: ensured, error: ensureError } = await supabase.rpc(
        "ensure_dm_conversation",
        { other_user_id: friend.id },
      );
      if (ensureError) throw new Error(ensureError.message);
      const conversationId = (ensured as string | null) ?? null;

      if (!conversationId) {
        throw new Error("Could not open a direct message for this invite.");
      }

      const { data: existingDm, error: existingDmError } = await supabase
        .from("dm_messages")
        .select("id")
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .eq("content", inviteMessage)
        .limit(1)
        .maybeSingle();
      if (existingDmError) throw new Error(existingDmError.message);

      if (!existingDm) {
        const { error: dmError } = await supabase.from("dm_messages").insert({
          conversation_id: conversationId,
          user_id: userId,
          content: inviteMessage,
        });
        if (dmError) throw new Error(dmError.message);
      }
      dmSent = true;

      let deliveredRows: { invitee_id: string }[] | null = null;
      let deliveredError: { message: string } | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const marked = await supabase
          .from("server_friend_invites")
          .update({ delivered_at: new Date().toISOString() })
          .eq("server_id", server.id)
          .eq("inviter_id", userId)
          .eq("invitee_id", friend.id)
          .select("invitee_id");
        deliveredRows = marked.data;
        deliveredError = marked.error;
        if (!deliveredError && deliveredRows?.length) break;
      }
      if (deliveredError) throw new Error(deliveredError.message);
      if (!deliveredRows?.length) {
        throw new Error("Could not mark that invite as delivered.");
      }
    } catch (deliveryError) {
      if (!dmSent) {
        await supabase
          .from("server_friend_invites")
          .delete()
          .eq("server_id", server.id)
          .eq("inviter_id", userId)
          .eq("invitee_id", friend.id);
      }
      setError(
        deliveryError instanceof Error
          ? deliveryError.message
          : "Could not send the invite message.",
      );
      return;
    }

    setFriends((prev) =>
      prev.map((row) => (row.id === friend.id ? { ...row, alreadyInvited: true } : row)),
    );
    } finally {
      sendingLockRef.current = false;
      setSendingId(null);
    }
  }

  const link = inviteCode ? inviteUrl(inviteCode) : "";

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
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
        aria-labelledby="invite-people-title"
        className="relative z-10 flex max-h-[min(36rem,90dvh)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--ms-chat)] shadow-2xl shadow-black/50 ring-1 ring-accent/15"
      >
        <div className="flex items-start justify-between border-b border-black/30 px-5 py-4">
          <div>
            <h2 id="invite-people-title" className="text-lg font-semibold text-white">
              Invite friends to {server.name}
            </h2>
            <p className="mt-1 text-sm text-[#b5bac1]">
              Invite friends directly, or copy a link they can use anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#b5bac1] hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="border-b border-black/30 px-5 py-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search friends"
            className="w-full rounded-md border border-transparent bg-[var(--ms-border)] px-3 py-2 text-sm text-white outline-none placeholder:text-[var(--ms-text-faint)] focus:border-accent/60"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {loading ? (
            <p className="px-2 py-4 text-sm text-[var(--ms-text-muted)]">Loading friends…</p>
          ) : server.invites_paused ? (
            <p className="px-2 py-4 text-sm text-[var(--ms-text-muted)]">
              Invites are paused for this server.
            </p>
          ) : memberUserIds.length === 0 ? (
            <p className="px-2 py-4 text-sm text-[var(--ms-text-muted)]">
              Loading members…
            </p>
          ) : visible.length === 0 ? (
            <p className="px-2 py-4 text-sm text-[var(--ms-text-muted)]">
              {friends.length === 0
                ? "No friends yet. Copy the invite link below instead."
                : "No friends match that search."}
            </p>
          ) : (
            <ul className="space-y-1">
              {visible.map((friend) => {
                const alreadyMember = memberIds.has(friend.id);
                const alreadyInvited =
                  !alreadyMember && friend.alreadyInvited;
                const disabled =
                  alreadyMember ||
                  alreadyInvited ||
                  sendingId === friend.id ||
                  memberUserIds.length === 0;
                return (
                  <li
                    key={friend.id}
                    className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-white/5"
                  >
                    <span className="relative shrink-0">
                      <UserAvatar
                        username={friend.username}
                        avatarUrl={friend.avatar_url}
                        size="sm"
                        className="!h-9 !w-9"
                      />
                      <LiveStatusDot
                        userId={friend.id}
                        status={friend.status}
                        ringClassName="ring-[#313338]"
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--ms-text)]">
                      {friend.username}
                    </span>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void inviteFriend(friend)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                        alreadyMember || alreadyInvited
                          ? "bg-[var(--ms-border)] text-[var(--ms-text-faint)]"
                          : "bg-[var(--ms-connected)] text-white hover:brightness-110 disabled:opacity-60"
                      }`}
                    >
                      {alreadyMember ? (
                        "Joined"
                      ) : alreadyInvited ? (
                        <>
                          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          Invited
                        </>
                      ) : sendingId === friend.id ? (
                        "Sending…"
                      ) : (
                        <>
                          <UserPlus className="h-3.5 w-3.5" strokeWidth={2} />
                          Invite
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p className="mx-5 mb-2 rounded-md border border-[var(--ms-danger)]/40 bg-[#ed4245]/10 px-3 py-2 text-sm text-[var(--ms-danger)]">
            {error}
          </p>
        )}

        <div className="border-t border-black/30 bg-[var(--ms-sidebar)] px-5 py-4">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ms-text-muted)]">
            <Link2 className="h-3.5 w-3.5" strokeWidth={2} />
            Invite link
          </p>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={
                server.invites_paused
                  ? "Invites paused"
                  : link || "Creating link…"
              }
              className="min-w-0 flex-1 truncate rounded-md border border-[var(--ms-border)] bg-[var(--ms-border)] px-3 py-2 text-sm text-[var(--ms-text)]"
            />
            <button
              type="button"
              disabled={!inviteCode}
              onClick={() => void copyLink()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--ms-connected)] px-3 py-2 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-60"
            >
              {copied ? (
                <Check className="h-4 w-4" strokeWidth={2.5} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={2} />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
