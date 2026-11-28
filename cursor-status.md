# Cursor Status

**Last updated:** 2026-11-28 (silent video-only retry — no toast before picker)

## Proven throw (user console)

| Field | Value |
| --- | --- |
| `error.name` | `NotReadableError` |
| `error.message` | `Could not start audio source` |
| `constraints` that threw | `{"video":true,"audio":true,"systemAudio":"exclude"}` |

Immediate video-only retry then:

| Field | Value |
| --- | --- |
| `error.name` | `NotAllowedError` |
| `error.message` | `Permission denied by user` |
| `constraints` | `{"video":true}` |

## Root cause of second-picker death

Between the audio throw and the video-only retry we called `onError` → `setMicError` → React re-render. That focus/UI update cancels Chromium’s second `getDisplayMedia` as `NotAllowedError: Permission denied by user`.

`systemAudio: "exclude"` did **not** prevent the audio NotReadableError.

## Fix

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

1. First: `{ video: true, audio: true }` (no extra fields)
2. On audio-related throw → **silent** same-click `{ video: true }` retry (**no** `onError` / setState before the picker)
3. Sticky `screenSharePreferVideoOnly` for later Share clicks this session
4. Toast only **after** video-only capture succeeds
5. Soft-cancel only on `NotAllowedError`

## Verify

1. Share → complete first picker (audio may fail internally)
2. Complete the **second** picker if it appears (should stay open now — no error banner mid-flight)
3. Expect publish success; optional toast “sharing video only” after
4. Next Share in same tab: single video-only picker

## Localhost health
**Healthy**

## Blockers
- None if the second picker is confirmed instead of Cancelled  
- Entire-screen system audio may stay unavailable on this Windows audio device (WASAPI); tab audio can still work when Chrome allows it
