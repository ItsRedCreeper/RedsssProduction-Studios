const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canonical lowercase UUID, including brace and unhyphenated aliases. */
export function canonicalUuid(value: string): string | null {
  const raw = value.trim().replace(/^\{|\}$/g, "").toLowerCase();
  if (UUID_RE.test(raw)) return raw;
  if (/^[0-9a-f]{32}$/.test(raw)) {
    return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
  }
  return null;
}

/** LiveKit room name for a server voice channel. */
export function voiceRoomName(channelId: string) {
  return `voice:${canonicalUuid(channelId) ?? channelId}`;
}

/** LiveKit room name for a DM / group call. */
export function callRoomName(conversationId: string) {
  return `call:${canonicalUuid(conversationId) ?? conversationId}`;
}

export function parseRoomName(room: string): {
  kind: "voice" | "call";
  id: string;
} | null {
  if (room.startsWith("voice:")) {
    const id = canonicalUuid(room.slice("voice:".length));
    return id ? { kind: "voice", id } : null;
  }
  if (room.startsWith("call:")) {
    const id = canonicalUuid(room.slice("call:".length));
    return id ? { kind: "call", id } : null;
  }
  return null;
}

export function canonicalRoomName(room: string): string | null {
  const parsed = parseRoomName(room);
  if (!parsed) return null;
  return parsed.kind === "voice"
    ? voiceRoomName(parsed.id)
    : callRoomName(parsed.id);
}
