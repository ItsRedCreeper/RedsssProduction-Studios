import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { listLiveKitParticipantIds } from "@/lib/livekit/roomService";
import { callRoomName, canonicalUuid } from "@/lib/livekit/rooms";
import { seatStampIsFresh } from "@/lib/livekit/seatFreshness";

/** Give a just-seated peer time to mint a token and join LiveKit. */
const CALL_JOIN_GRACE_MS = 12_000;

/**
 * Drop a 1:1 call seat only when that identity is gone from the LiveKit room.
 * Clients cannot be trusted to decide that a fresh seat is a ghost.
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

  const body = (await readJsonObject(request)) as {
    conversationId?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const conversationId =
    typeof body.conversationId === "string"
      ? canonicalUuid(body.conversationId)
      : null;
  if (!conversationId) {
    return NextResponse.json({ error: "Invalid conversation" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("dm_participants")
    .select("user_id, hidden")
    .eq("conversation_id", conversationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership || membership.hidden) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: conversation } = await supabase
    .from("dm_conversations")
    .select("id, is_group")
    .eq("id", conversationId)
    .maybeSingle();
  if (!conversation || conversation.is_group) {
    return NextResponse.json({ reclaimed: false });
  }

  if (!hasAdminClient()) {
    return NextResponse.json({ error: "Not configured" }, { status: 500 });
  }

  let liveIds: Set<string>;
  try {
    liveIds = new Set(
      await listLiveKitParticipantIds(callRoomName(conversationId)),
    );
  } catch {
    return NextResponse.json(
      { error: "Could not read the live call" },
      { status: 503 },
    );
  }
  const admin = createAdminClient();
  const { data: seats, error: seatError } = await admin
    .from("dm_call_participants")
    .select("user_id, updated_at, joined_at")
    .eq("conversation_id", conversationId);
  if (seatError) {
    return NextResponse.json({ error: "Could not read call seats" }, { status: 500 });
  }

  const ghostIds = (seats ?? [])
    .filter((seat) => {
      if (seat.user_id === user.id || liveIds.has(seat.user_id)) return false;
      const joinedStamp = seat.joined_at || seat.updated_at;
      // A seat that has not reached LiveKit yet is still joining.
      if (seatStampIsFresh(joinedStamp, CALL_JOIN_GRACE_MS)) return false;
      return true;
    })
    .map((seat) => seat.user_id);
  if (ghostIds.length === 0) {
    return NextResponse.json({ reclaimed: false });
  }

  const { error: deleteError } = await admin
    .from("dm_call_participants")
    .delete()
    .eq("conversation_id", conversationId)
    .in("user_id", ghostIds);
  if (deleteError) {
    return NextResponse.json({ error: "Could not reclaim call" }, { status: 500 });
  }

  const { data: remaining, error: remainingError } = await admin
    .from("dm_call_participants")
    .select("user_id")
    .eq("conversation_id", conversationId);
  if (remainingError) {
    return NextResponse.json(
      { error: "Could not read remaining call seats" },
      { status: 500 },
    );
  }
  if (!remaining?.length) {
    await admin.from("dm_call_sessions").delete().eq("conversation_id", conversationId);
  } else {
    await admin
      .from("dm_call_sessions")
      .update({
        started_by: user.id,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("conversation_id", conversationId);
  }

  return NextResponse.json({ reclaimed: true });
}
