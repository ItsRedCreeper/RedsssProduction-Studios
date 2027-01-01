import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createClient } from "@/lib/supabase/server";
import { dropLiveKitParticipant } from "@/lib/livekit/roomService";
import { canonicalRoomName, parseRoomName } from "@/lib/livekit/rooms";
import {
  CALL_SEAT_STALE_AFTER_MS,
  VOICE_STALE_AFTER_MS,
  seatStampIsFresh,
} from "@/lib/livekit/seatFreshness";

/**
 * Drop the caller's LiveKit participant after they leave. An already-issued
 * token can otherwise reconnect until it expires.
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

  const body = (await readJsonObject(request)) as { roomName?: unknown } | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const roomName =
    typeof body.roomName === "string" ? body.roomName.trim() : "";
  const canonical = roomName ? canonicalRoomName(roomName) : null;
  if (!roomName || !parseRoomName(roomName) || !canonical) {
    return NextResponse.json({ error: "Invalid roomName" }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    return NextResponse.json({ error: "LiveKit is not configured" }, { status: 500 });
  }

  const parsed = parseRoomName(canonical);
  if (parsed?.kind === "voice") {
    const { data: seat, error: seatError } = await supabase
      .from("voice_states")
      .select("user_id, updated_at")
      .eq("user_id", user.id)
      .eq("channel_id", parsed.id)
      .maybeSingle();
    if (seatError) {
      return NextResponse.json(
        { error: "Could not read voice seat" },
        { status: 503 },
      );
    }
    if (seat && seatStampIsFresh(seat.updated_at, VOICE_STALE_AFTER_MS)) {
      return NextResponse.json({ ok: true, skipped: true });
    }
  } else if (parsed?.kind === "call") {
    const { data: seat, error: seatError } = await supabase
      .from("dm_call_participants")
      .select("user_id, updated_at, joined_at")
      .eq("user_id", user.id)
      .eq("conversation_id", parsed.id)
      .maybeSingle();
    if (seatError) {
      return NextResponse.json(
        { error: "Could not read call seat" },
        { status: 503 },
      );
    }
    if (
      seat &&
      seatStampIsFresh(seat.updated_at || seat.joined_at, CALL_SEAT_STALE_AFTER_MS)
    ) {
      return NextResponse.json({ ok: true, skipped: true });
    }
  }

  await dropLiveKitParticipant(canonical, user.id);
  if (roomName !== canonical) {
    await dropLiveKitParticipant(roomName, user.id);
  }

  return NextResponse.json({ ok: true });
}
