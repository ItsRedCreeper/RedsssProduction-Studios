# Cursor Status

**Last updated:** 2026-11-28 (sticky video-only + systemAudio exclude)

## Proven throw (user console)

| Field | Value |
| --- | --- |
| `error.name` | `NotReadableError` |
| `error.message` | `Could not start audio source` |
| `constraints` that threw | `{"video":true,"audio":true}` |

Then video-only (next click) got:

| Field | Value |
| --- | --- |
| `error.name` | `NotAllowedError` |
| `error.message` | `Permission denied by user` |
| `constraints` | `{"video":true}` |

Audio kill is Chrome/Windows WASAPI (or a surface with no audio). The follow-up NotAllowedError is the picker dismissed — share never published.

## Fix

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

1. First call: `{ video: true, audio: true, systemAudio: "exclude" }`  
   - Skips broken system-audio loopback on full-screen share  
   - Tab audio still allowed when sharing a Chrome tab  
2. On audio-related throw → **immediate** same-click retry `{ video: true }`  
3. Set `screenSharePreferVideoOnly` for the rest of the session so the **next** Share is a single video-only picker (no wasted audio attempt that always throws)  
4. Soft-cancel only on `NotAllowedError`

## How to verify

1. Share → if audio fails, confirm the second picker and complete it (video publishes)  
2. Stop → Share again → one video-only picker, should succeed without NotReadableError  
3. For audio: share a **Chrome tab** and enable “Share tab audio” (system audio on entire screen may still be unavailable on this machine)

## Localhost health
**Healthy**

## Blockers
- None for video share after confirming the video-only picker  
- System/entire-screen audio may stay unavailable until the default playback device is a stereo endpoint (driver/WASAPI limit, not app)
