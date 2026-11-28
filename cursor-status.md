# Cursor Status

**Last updated:** 2026-11-28 (getDisplayMedia throw with audio)

## Exact failure (from user logs)

After Share click:

```
[screenshare] before getDisplayMedia
[screenshare] getDisplayMedia invoked
[screenshare] native getDisplayMedia threw
[screenshare] getDisplayMedia threw
[screenshare] FAILED (not a cancel)
```

**Publish never ran.** `navigator.mediaDevices.getDisplayMedia` rejected.

### Error details we now log as plain strings
On throw the console will show:

```
[screenshare] getDisplayMedia threw name=<Error.name> message=<Error.message> constraints={"video":true,"audio":true}
```

Typical Chromium case when Share includes audio that cannot be captured:

| Field | Expected |
| --- | --- |
| `error.name` | `AbortError` (also `NotSupportedError` / audio `NotReadableError`) |
| `error.message` | browser-specific (often empty or generic abort text) |
| `constraints` | `{"video":true,"audio":true}` |

User’s earlier collapsed object logs did not expand `name`/`message`; instrumentation now prints them inline.

## Fix

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

1. Call once: `getDisplayMedia({ video: true, audio: true })` (no extra fields)
2. If throw is **audio-related** (`AbortError`, `NotSupportedError`, or message mentions audio) **and not** `NotAllowedError` (cancel):
   - Toast: couldn’t capture screen audio — sharing video only
   - Retry **once**: `getDisplayMedia({ video: true })`
3. Publish video always; publish audio only if a **live** audio track exists
4. Soft-cancel only on `NotAllowedError`

## Verified earlier
Mocked successful GDM still published video+audio trackSids in-room. This pass fixes the real throw path from user logs.

## Localhost health
**Healthy**

## Blockers
- None — confirm with real Share + tab audio; expect either audio share or one video-only retry picker
