/** Discord-like grace: drop after ~1 min without a heartbeat (tab close / crash). */
/** Hidden tabs can throttle heartbeats past one minute. */
export const VOICE_STALE_AFTER_MS = 180_000;
