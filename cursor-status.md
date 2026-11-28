# Cursor Status

**Last updated:** 2026-11-28 (Screen share Share-click no-op — verified)

## Exact failure

### Log / error
Old catch in `setScreenShareEnabled` treated these as **user cancel** and returned `null` with **no UI error**:

```ts
/cancel|denied|permission|already in progress/i.test(message)
// + AbortError / InvalidStateError blanket soft-cancel
```

That matched LiveKit publish failures like:
`PublishTrackError: failed to publish track, insufficient permissions`

and Chromium post-Share failures:
`AbortError` (audio capture failure can reject the **entire** `getDisplayMedia` after the user clicks Share — no video either).

Symptom: picker opens → user clicks Share → **nothing happens**.

### File / function
- `src/lib/livekit/LiveKitMediaSession.ts` → `setScreenShareEnabled` catch
- Also `isUserPickerCancel()` (new)

### Code change
1. Soft-cancel **only** on `NotAllowedError` (true dismiss) or our concurrent-GDM `InvalidStateError`
2. **Do not** regex-match `permission` (that ate LiveKit publish errors)
3. **Do not** soft-cancel `AbortError` — show: screen share interrupted after Share (often audio)
4. Skip audio tracks with `readyState !== "live"`; still publish video
5. If `localStreamForSource` misses after publish, still return captured video stream
6. Keep `[screenshare]` logs for verification

### Personally verified publish
Yes — in the live voice room via mocked `getDisplayMedia` returning live video + audio:

| Step | Result |
| --- | --- |
| `[screenshare] after getDisplayMedia resolve` | videoTracks:1 audioTracks:1 live |
| `[screenshare] publishTrack VIDEO ok` | `trackSid: TR_VSy7tZMLAHimcU` |
| `[screenshare] publishTrack AUDIO ok` | `trackSid: TR_AsADLC8aKst6Bx` |
| `[screenshare] start SUCCESS` | hasAudio: true |
| UI | **Stop screen share** + **ItsRed Creeper's Screen (You) Live** |

Permissions snapshot during that run: `canPublish: true`, `canPublishSources: []`.

## Localhost health
**Healthy**

## Still open
- Manual confirm on real Chrome Share + tab audio (logs will show AbortError vs success)
- Remove `[screenshare]` logs after that confirm

## Blockers
- None
