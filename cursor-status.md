# Cursor Status

**Last updated:** 2026-11-28 (Discord-style getDisplayMedia)

## Approach

Screen share now follows the simple Discord path:

1. One native `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })`
2. No extra constraints (`displaySurface`, `systemAudio`, `preferCurrentTab`, etc.)
3. No LiveKit `createScreenTracks`
4. Publish video track always
5. If `stream.getAudioTracks()[0]` is live, publish as LiveKit `ScreenShareAudio`
6. If no audio track, video-only share still succeeds
7. Remote screen-audio is attached to call audio elements for every participant (deafen silences; not gated on viewing the tile)
8. Stop share unpublishes/stops both tracks
9. `NotAllowedError` = soft cancel; `AbortError` is **not** cancel
10. If `{ video:true, audio:true }` throws an audio-related error, one same-attempt `{ video: true }` fallback only

## Localhost health
**Healthy**

## Blockers
- None for the Discord-style path
- If Chrome throws `NotReadableError` on audio for a given surface, video-only fallback still applies in the same attempt
