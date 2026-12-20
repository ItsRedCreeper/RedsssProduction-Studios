import { AccessToken, type VideoGrant } from "livekit-server-sdk";

const TOKEN_TTL = "2h";

export async function mintLiveKitToken(args: {
  identity: string;
  name: string;
  roomName: string;
  /** When false, join is subscribe-only (e.g. Speak revoked). Default true. */
  canPublish?: boolean;
}): Promise<string> {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("LiveKit is not configured (missing API key/secret).");
  }

  const at = new AccessToken(apiKey, apiSecret, {
    identity: args.identity,
    name: args.name,
    ttl: TOKEN_TTL,
  });
  const grant: VideoGrant = {
    room: args.roomName,
    roomJoin: true,
    canPublish: args.canPublish !== false,
    canSubscribe: true,
    canPublishData: args.canPublish !== false,
  };
  at.addGrant(grant);
  return at.toJwt();
}
