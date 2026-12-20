import { VOICE_STALE_AFTER_MS } from "@/components/messenger/voice/voiceConstants";

/** Matches `cleanup_stale_dm_calls` (90s). UI presence uses a tighter 50s window. */
export const CALL_SEAT_STALE_AFTER_MS = 90_000;

export { VOICE_STALE_AFTER_MS };

/** Fail closed: missing or unparseable stamps cannot mint a LiveKit token. */
export function seatStampIsFresh(
  stamp: string | null | undefined,
  maxAgeMs: number,
  now = Date.now(),
) {
  const ts = Date.parse(stamp || "");
  if (!Number.isFinite(ts)) return false;
  return now - ts <= maxAgeMs;
}
