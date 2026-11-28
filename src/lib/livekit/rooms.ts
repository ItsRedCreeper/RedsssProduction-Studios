/** LiveKit room name for a server voice channel. */
export function voiceRoomName(channelId: string) {
  return `voice:${channelId}`;
}

/** LiveKit room name for a DM / group call. */
export function callRoomName(conversationId: string) {
  return `call:${conversationId}`;
}

export function parseRoomName(room: string): {
  kind: "voice" | "call";
  id: string;
} | null {
  if (room.startsWith("voice:")) {
    return { kind: "voice", id: room.slice("voice:".length) };
  }
  if (room.startsWith("call:")) {
    return { kind: "call", id: room.slice("call:".length) };
  }
  return null;
}
