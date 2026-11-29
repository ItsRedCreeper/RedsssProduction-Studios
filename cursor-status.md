# Cursor Status

**Last updated:** 2026-11-28 (screen share audio removed)

## Change

Screen share **audio was removed on purpose**. It was not reliable on Chrome/Windows (`NotReadableError: Could not start audio source`) and is not shipping.

## Screen share now

- `getDisplayMedia({ video: true })` only — one picker, video publishes
- No share-audio UI, no display-audio request, no screen-audio publish/playback
- No audio fallback / second picker path
- Cancel (`NotAllowedError`) soft-fails
- Stop share stops the video track
- Voice mic / mute / deafen / speaking outlines unchanged
- 1080p30 default and 4K60 quality options kept

## Localhost health
**Healthy**

## Blockers
- None
