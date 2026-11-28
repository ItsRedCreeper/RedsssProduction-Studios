# Cursor Status

**Last updated:** 2026-11-28 (Screen share picker blank + audio)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Screen share blank picker (this pass)

### Cause
LiveKit `createScreenTracks` / capped `getDisplayMedia` constraints (resolution ideals and extra DisplayMedia fields) made Chromium blank the picker or fail after the user checked “Share tab audio”.

### Fix
- Bypass LiveKit capture helpers for start
- Call native `getDisplayMedia({ video: true, audio: true })` only
- Publish video, then screen-share audio separately
- Video-only still works when the browser returns no audio track
- Soft-fail on cancel / empty result; stay in the call
- Quality presets still applied via publish encoding (1080p30 / 4K60)

## Media quality + Share audio

### Where the controls live
- Chevron menus next to **Camera** and **Screen share** in `VoiceChannelControls`
- Same menus in voice channel pane, sidebar voice bar, and DM/group call overlay

### Camera presets
| Choice | Resolution | FPS | Encode |
| --- | --- | --- | --- |
| **720p 30** (default) | 1280×720 | 30 | 1.7 Mbps |
| **1080p 30** | 1920×1080 | 30 | 4 Mbps |

Changing quality while the camera is on restarts the camera track (no leave).

### Screen share presets
| Choice | Resolution | FPS | Encode |
| --- | --- | --- | --- |
| **1080p 30** (default) | 1920×1080 | 30 | 5 Mbps |
| **4K 60** | 3840×2160 | 60 | 12 Mbps |

Changing quality while sharing restarts the share (browser may ask to pick again). Soft message if cancel/fail.

### Share audio (browser picker)
- No on-site Share audio checkbox — browser picker is the only place to include audio
- One minimal `getDisplayMedia` request (no second picker)
- Remotes hear `ScreenShareAudio` when present; deafen silences it; mic mute does not
- Screen-share audio does **not** drive speaking outlines

### Persistence
- `localStorage` key `rps.voice.mediaQuality.v1`
- Saves: `cameraQuality`, `screenQuality`

### Speaking outlines (unchanged)
- Client RMS: ON `0.035` / OFF `0.018` / hold `350ms`

### Screen viewing (unchanged)
- Click-to-focus (`max-w-4xl`)
- Separate whole-page portal (`fixed inset-0`) over full app chrome

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- Multi-client A/V still needs a manual 2–3 person pass

## Blockers
- None
