import { RoomServiceClient } from "livekit-server-sdk";

function livekitHttpUrl(url: string) {
  return url.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
}

function isMissingLiveKitRoom(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code =
    "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  const status =
    "status" in error ? Number((error as { status?: unknown }).status) : NaN;
  const message = error instanceof Error ? error.message : String(error);
  if (code === "not_found" || status === 404) return true;
  return /requested room does not exist|room does not exist|room not found/i.test(
    message,
  );
}

export async function listLiveKitParticipantIds(roomName: string) {
  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    throw new Error("LiveKit is not configured");
  }
  const rooms = new RoomServiceClient(livekitHttpUrl(url), apiKey, apiSecret);
  try {
    const participants = await rooms.listParticipants(roomName);
    return participants
      .map((participant) => participant.identity)
      .filter((identity): identity is string => !!identity);
  } catch (error) {
    // Empty only when the room never formed or LiveKit already dropped it.
    if (isMissingLiveKitRoom(error)) return [] as string[];
    throw error;
  }
}

/** Best-effort drop so a stale seat cannot keep an already-issued token alive. */
export async function dropLiveKitParticipant(roomName: string, identity: string) {
  const url = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return;
  try {
    const rooms = new RoomServiceClient(livekitHttpUrl(url), apiKey, apiSecret);
    await rooms.removeParticipant(roomName, identity);
  } catch {
    // Already gone, or the room never formed.
  }
}
