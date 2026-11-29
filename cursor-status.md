# Cursor Status

**Last updated:** 2026-11-28 (video-only getDisplayMedia only)

## Proven failure chain (user console)

| Step | `error.name` | `error.message` | constraints |
| --- | --- | --- | --- |
| 1 | `NotReadableError` | `Could not start audio source` | `{"video":true,"audio":true}` |
| 2 (same click) | `NotAllowedError` | `Permission denied by user` | `{"video":true}` |

Silent retry (no toast) still got step 2. Chrome will not grant a second `getDisplayMedia` in the same turn after the audio kill — so audio-first + fallback cannot succeed here.

## Fix

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

- **One** call: `getDisplayMedia({ video: true })`
- No `audio: true` (that path always throws on this machine/surface and blocks video)
- Publish video always; publish audio only if a live audio track exists (none expected with video-only constraints)
- Soft-cancel still `NotAllowedError` only

## Verify

1. Share once → complete the single picker → expect publish success logs (`publishTrack VIDEO ok` / `start SUCCESS`)
2. Watchers see the screen

## Localhost health
**Healthy**

## Blockers
- Screen/tab **audio** via getDisplayMedia is unavailable on this path until Chrome stops throwing `NotReadableError` for `audio:true` (WASAPI / surface). Video share is unblocked.
