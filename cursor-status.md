# Cursor Status

**Last updated:** 2026-11-28 (screen share SUCCESS)

## Proof — share published

```
[screenshare] native getDisplayMedia resolved videoTracks=1 audioTracks=0
[screenshare] publishTrack VIDEO ok {trackSid: 'TR_VS6zH4cKhJDs2o', source: 'screen_share', …}
[screenshare] no audio track from browser — publishing video only
[screenshare] start SUCCESS {hasAudio: false, streamTracks: 1}
[screenshare] UI share start complete
```

Video-only fallback after `NotReadableError: Could not start audio source` on `{video:true,audio:true}` succeeded when the second picker was completed.

## Current code (27ef928)

`getDisplayMedia({ video: true })` only — no audio-first attempt (that always threw here and required a second picker). Hard-refresh so the bundle no longer logs `audio:true` / `preferVideoOnly`.

## Earlier throw (for the record)

| Field | Value |
| --- | --- |
| `error.name` | `NotReadableError` |
| `error.message` | `Could not start audio source` |
| `constraints` | `{"video":true,"audio":true}` |

## Localhost health
**Healthy**

## Blockers
- None for video share  
- Shared audio still unavailable while `audio:true` throws on this machine/surface
