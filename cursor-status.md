# Cursor Status

**Last updated:** 2026-11-28 (Screen share double picker)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Screen share double picker (this pass)

### Cause
`captureDisplayMedia` called `getDisplayMedia` twice:
1. Preferred constraints (`displaySurface: "browser"`, `systemAudio: "include"`)
2. On any non-cancel reject → bare `{ video: true, audio: true }` fallback

That second call opened a second Chromium picker. Confirming the second picker closed without a lasting share.

### Fix
- **One** `getDisplayMedia({ video: true, audio: true })` per share attempt — no retry/fallback picker
- Publish video, then screen-share audio when present
- Soft-fail cancel / video-only / audio publish failure
- Keep display `MediaStream` referenced; don’t `stop()` audio on audio-publish failure
- `adaptiveStream: false` (UI uses MediaStream `srcObject`, not LiveKit `attach`)
- Screen audio attaches to hidden `<audio>` on `document.body` (call audio — heard without opening the share tile); deafen mutes it

### Verify
1. Leave/rejoin voice once (Room options)
2. Start share → **one** picker only
3. Tab + “Share tab audio” → others see screen and hear audio without focusing the tile
4. Share without audio → video-only works
5. Cancel picker → stay in call

## Media quality
| | Default | Alt |
| --- | --- | --- |
| Camera | 720p30 | 1080p30 |
| Screen | 1080p30 | 4K60 |

`localStorage` key `rps.voice.mediaQuality.v1`

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- Multi-client A/V still needs a manual 2–3 person pass

## Blockers
- None
