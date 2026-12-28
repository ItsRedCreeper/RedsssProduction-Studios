import { RoomServiceClient } from "livekit-server-sdk";

function livekitHttpUrl(url: string) {
  return url.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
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
  } catch {
    // The room never formed, or LiveKit already dropped it.
    return [] as string[];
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
