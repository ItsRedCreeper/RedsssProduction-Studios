import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dropLiveKitParticipant } from "@/lib/livekit/roomService";
import { canonicalRoomName, parseRoomName } from "@/lib/livekit/rooms";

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

  let body: { roomName?: string };
  try {
    body = (await request.json()) as { roomName?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const roomName = body.roomName?.trim();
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

  await dropLiveKitParticipant(canonical, user.id);
  if (roomName !== canonical) {
    await dropLiveKitParticipant(roomName, user.id);
  }

  return NextResponse.json({ ok: true });
}
