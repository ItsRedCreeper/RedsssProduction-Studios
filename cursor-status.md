# Cursor Status

**Last updated:** 2026-11-28 (restore Chrome-tab audio path)

## What happened

Video share works (`TR_VS6zH4cKhJDs2o`). Audio did not: Chrome threw `NotReadableError` / `Could not start audio source` when the selected surface could not provide audio (typical for **Entire Screen** system audio on this Windows setup). We had switched to video-only-only, so audio was never requested.

## Audio that can work

On Chromium/Windows, **Chrome Tab + “Share tab audio”** is the reliable path. Entire-screen system audio often fails with the same NotReadableError (WASAPI) — same bug Jitsi hits.

## Fix (this deploy)

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

1. First Share:  
   `getDisplayMedia({ video: { displaySurface: "browser" }, audio: true, systemAudio: "exclude" })`  
   - Opens **Chrome Tab** pane  
   - Requests tab audio  
   - Excludes broken system-audio loopback  
2. If that throws audio-related: toast how to get sound; arm **one** video-only next click (no same-click second picker)  
3. After that video-only pass, next Share tries tab audio again  
4. Publish audio only when a live audio track exists; deafen still silences it

## How to share with audio

1. Click Share  
2. Stay on **Chrome Tab**  
3. Enable **Share tab audio**  
4. Share  

Expect logs: `audioTracks=1` and a ScreenShareAudio publish.

## Localhost health
**Healthy**

## Blockers
- Entire-screen system audio may stay broken on this PC’s playback device (driver/WASAPI) — not fixable in app code  
- Tab audio should work when the checkbox is enabled
