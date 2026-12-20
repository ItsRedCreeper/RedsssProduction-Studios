import { RoomServiceClient } from "livekit-server-sdk";

function livekitHttpUrl(url: string) {
  return url.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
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
