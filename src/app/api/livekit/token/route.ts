import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createClient } from "@/lib/supabase/server";
import { mintLiveKitToken } from "@/lib/livekit/mintToken";
import { dropLiveKitParticipant } from "@/lib/livekit/roomService";
import {
  callRoomName,
  canonicalRoomName,
  parseRoomName,
  voiceRoomName,
} from "@/lib/livekit/rooms";
import {
  CALL_SEAT_STALE_AFTER_MS,
  VOICE_STALE_AFTER_MS,
  seatStampIsFresh,
} from "@/lib/livekit/seatFreshness";

type Body = {
  roomName?: string;
};

/**
 * Issues a short-lived LiveKit access token for an authenticated user.
 * Room must be `voice:{channelId}` or `call:{conversationId}` and the user
 * must be allowed into that channel / conversation.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { data: pendingLink, error: pendingError } = await supabase.rpc(
    "pending_google_email_link",
  );
  if (pendingError || pendingLink === true) {
    return NextResponse.json(
      { error: "Confirm Google account link first" },
      { status: 403 },
    );
  }

  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const roomName =
    typeof body.roomName === "string" ? body.roomName.trim() : "";
  if (!roomName) {
    return NextResponse.json({ error: "roomName required" }, { status: 400 });
  }

  const parsed = parseRoomName(roomName);
  if (!parsed) {
    return NextResponse.json({ error: "Invalid roomName" }, { status: 400 });
  }

  let canPublish = true;
  let authorizedId = parsed.id;

  if (parsed.kind === "voice") {
    const { data: channel, error: channelError } = await supabase
      .from("channels")
      .select("id, server_id, type")
      .eq("id", parsed.id)
      .maybeSingle();
    if (channelError || !channel) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }
    if (channel.type !== "voice") {
      return NextResponse.json({ error: "Not a voice channel" }, { status: 400 });
    }
    authorizedId = channel.id;
    const { data: membership, error: memberError } = await supabase
      .from("server_members")
      .select("user_id")
      .eq("server_id", channel.server_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (memberError || !membership) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { data: timedOut, error: timeoutError } = await supabase.rpc(
      "current_user_is_timed_out",
      { p_server_id: channel.server_id },
    );
    // Fail closed — a transport error must not mint a publish token.
    if (timeoutError) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (timedOut === true) {
      return NextResponse.json({ error: "Timed out" }, { status: 403 });
    }
    const [viewRes, connectRes, speakRes] = await Promise.all([
      supabase.rpc("user_has_channel_permission", {
        p_channel_id: channel.id,
        p_permission: "VIEW_CHANNEL",
      }),
      supabase.rpc("user_has_channel_permission", {
        p_channel_id: channel.id,
        p_permission: "CONNECT",
      }),
      supabase.rpc("user_has_channel_permission", {
        p_channel_id: channel.id,
        p_permission: "SPEAK",
      }),
    ]);
    if (viewRes.error || connectRes.error || speakRes.error) {
      return NextResponse.json(
        { error: "Could not verify voice permissions" },
        { status: 503 },
      );
    }
    const canView = viewRes.data;
    const canConnect = connectRes.data;
    const canSpeak = speakRes.data;
    if (canView !== true || canConnect !== true) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Either-direction block with a current occupant — RLS hides those seats
    // from SELECT, so use a definer RPC before minting a publish token.
    const blockedOccupantRes = await supabase.rpc(
      "voice_channel_blocked_for_me",
      { p_channel_id: channel.id },
    );
    // Fail closed: RPC errors must not mint a publish token.
    if (blockedOccupantRes.error || blockedOccupantRes.data === true) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Require a fresh roster seat so clients cannot ghost-listen without showing up.
    const { data: seat, error: seatError } = await supabase
      .from("voice_states")
      .select("user_id, updated_at")
      .eq("user_id", user.id)
      .eq("channel_id", channel.id)
      .maybeSingle();
    if (
      seatError ||
      !seat ||
      !seatStampIsFresh(seat.updated_at, VOICE_STALE_AFTER_MS)
    ) {
      const { data: latestSeat } = await supabase
        .from("voice_states")
        .select("user_id, updated_at")
        .eq("user_id", user.id)
        .eq("channel_id", channel.id)
        .maybeSingle();
      if (
        !latestSeat ||
        !seatStampIsFresh(latestSeat.updated_at, VOICE_STALE_AFTER_MS)
      ) {
        await dropLiveKitParticipant(voiceRoomName(channel.id), user.id);
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }
    canPublish = canSpeak === true;
  } else {
    const { data: participant, error: partError } = await supabase
      .from("dm_participants")
      .select("user_id, hidden")
      .eq("conversation_id", parsed.id)
      .eq("user_id", user.id)
      .maybeSingle();
    // Closed DMs (hidden) match dm_call_* RLS — no LiveKit after close.
    if (partError || !participant || participant.hidden === true) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // 1:1: refuse tokens when either side has blocked the other.
    // Group calls stay joinable; blocked peers are muted client-side.
    const { data: convo, error: convoError } = await supabase
      .from("dm_conversations")
      .select("is_group")
      .eq("id", parsed.id)
      .maybeSingle();
    if (convoError || !convo) {
      return NextResponse.json(
        { error: "Could not verify conversation" },
        { status: 503 },
      );
    }
    if (convo.is_group !== true) {
      // Peer rows are hidden across a block — do not rely on SELECT peers.
      const peerBlockedRes = await supabase.rpc(
        "dm_conversation_peer_blocked_or_ignored",
        { p_conversation_id: parsed.id },
      );
      if (peerBlockedRes.error || peerBlockedRes.data === true) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }
    // Require a live call session AND a call seat before minting — blocks lurking without a call.
    const [{ data: callSession, error: callSessionError }, { data: callSeat, error: callSeatError }] =
      await Promise.all([
        supabase
          .from("dm_call_sessions")
          .select("conversation_id")
          .eq("conversation_id", parsed.id)
          .maybeSingle(),
        supabase
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", parsed.id)
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);
    if (
      callSessionError ||
      !callSession ||
      callSeatError ||
      !callSeat ||
      !seatStampIsFresh(
        callSeat.updated_at || callSeat.joined_at,
        CALL_SEAT_STALE_AFTER_MS,
      )
    ) {
      const [{ data: latestSession }, { data: latestSeat }] = await Promise.all([
        supabase
          .from("dm_call_sessions")
          .select("conversation_id")
          .eq("conversation_id", parsed.id)
          .maybeSingle(),
        supabase
          .from("dm_call_participants")
          .select("user_id, updated_at, joined_at")
          .eq("conversation_id", parsed.id)
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);
      if (
        !latestSession ||
        !latestSeat ||
        !seatStampIsFresh(
          latestSeat.updated_at || latestSeat.joined_at,
          CALL_SEAT_STALE_AFTER_MS,
        )
      ) {
        await dropLiveKitParticipant(callRoomName(parsed.id), user.id);
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }
    authorizedId = parsed.id;
  }

  const mintedRoom =
    canonicalRoomName(
      parsed.kind === "voice"
        ? `voice:${authorizedId}`
        : `call:${authorizedId}`,
    ) ?? roomName;

  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", user.id)
    .maybeSingle();

  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? process.env.LIVEKIT_URL;
  if (!url) {
    return NextResponse.json(
      { error: "LiveKit URL not configured" },
      { status: 500 },
    );
  }

  try {
    const token = await mintLiveKitToken({
      identity: user.id,
      name: profile?.username || "Member",
      roomName: mintedRoom,
      canPublish,
    });
    return NextResponse.json({ token, url, roomName: mintedRoom });
  } catch (error) {
    console.error("[livekit/token]", error);
    return NextResponse.json(
      { error: "Failed to mint token" },
      { status: 500 },
    );
  }
}
