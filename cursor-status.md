# Cursor Status

**Last updated:** 2026-11-28 (Screen share + audio — real failure)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Screen share with audio (this pass)

### Real causes (not the prior “constraints only” guess)
1. **Remote blank tile:** Room used `adaptiveStream: true`, but the UI never calls `RemoteVideoTrack.attach(el)` — it puts `mediaStreamTrack` into `<video srcObject>`. LiveKit then marks the track not visible and the SFU stops sending. Watchers see nothing. Worse when screen+audio triggers renegotiation.
2. **Capture / publish hardening:** Keep the `getDisplayMedia` `MediaStream` referenced; publish video then audio; on audio publish failure disable the audio track instead of `stop()` (Chromium can end the whole capture when one sibling track is stopped); prefer Chrome Tab pane (`displaySurface: "browser"`) so “Share tab audio” matches a non-empty list; log `[screen-share]` steps for console diagnosis.

### Fix
- `adaptiveStream: false` (our MediaStream UI does not use LiveKit attach)
- Native `getDisplayMedia` with tab preference + bare `{video:true,audio:true}` fallback
- Capture before tearing down any prior share (preserve user gesture)
- Separate video/audio publish; soft-fail audio; cancel stays in call
- Quality presets still applied via publish encoding (1080p30 / 4K60)

### How to verify
1. **Leave and rejoin voice** (Room options only apply on connect)
2. Share a **Chrome tab** with “Share tab audio” checked → others see video and hear tab audio
3. Share without audio checkbox → video-only still works
4. Cancel picker → stay in call
5. Console should show `[screen-share] getDisplayMedia resolved` then `video published` / `audio published`

## Media quality + Share audio

### Controls
- Chevron menus next to Camera / Screen share in voice pane, sidebar bar, call overlay

### Presets
| | Default | Alt |
| --- | --- | --- |
| Camera | 720p30 | 1080p30 |
| Screen | 1080p30 | 4K60 |

### Persistence
- `localStorage` key `rps.voice.mediaQuality.v1`

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- Multi-client A/V still needs a manual 2–3 person pass after rejoin

## Blockers
- None
