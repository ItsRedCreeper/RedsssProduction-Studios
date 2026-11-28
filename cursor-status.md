# Cursor Status

**Last updated:** 2026-11-28 (defer video-only after audio NotReadableError)

## Proven getDisplayMedia throw (user console)

```
[screenshare] before getDisplayMedia constraints={"video":true,"audio":true}
[screenshare] getDisplayMedia invoked constraints={"video":true,"audio":true} inFlight=false
[screenshare] native getDisplayMedia threw name=NotReadableError message=Could not start audio source constraints={"video":true,"audio":true}
[screenshare] getDisplayMedia threw name=NotReadableError message=Could not start audio source constraints={"video":true,"audio":true}
```

| Field | Value |
| --- | --- |
| `error.name` | `NotReadableError` |
| `error.message` | `Could not start audio source` |
| `constraints` that threw | `{"video":true,"audio":true}` |

Immediate video-only retry in the same click then threw:

| Field | Value |
| --- | --- |
| `error.name` | `NotAllowedError` |
| `error.message` | `Permission denied by user` |
| `constraints` | `{"video":true}` |

That second call is outside the user gesture (or a confusing second picker). Soft-cancel; share never published.

## Fix

**File:** `src/lib/livekit/LiveKitMediaSession.ts` → `captureDisplayMedia`

1. First Share: `getDisplayMedia({ video: true, audio: true })`
2. On audio-related throw (`NotReadableError` / `AbortError` / `NotSupportedError` / message mentions audio): **do not** open a second picker this click
3. Arm `screenShareVideoOnlyNext` + toast: click Share again for video only
4. Next Share click (fresh gesture): `getDisplayMedia({ video: true })` once
5. On success, clear the flag so a later share can try audio again
6. Publish video always; audio only if a live track exists
7. Soft-cancel only on `NotAllowedError`

## Localhost health
**Healthy**

## Blockers
- None — after audio fails, click Share a second time for video-only (one picker per click)
