# Cursor Status

**Last updated:** 2026-11-28 (Screen share double picker — single-flight)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Screen share double picker (this pass)

### Cause
A **second** `getDisplayMedia` while Chromium’s picker is still open aborts the first and opens picker #2. Confirming #2 then yields no lasting share.

That second call came from:
1. Earlier: preferred-constraints → bare-constraints **fallback** (removed in `3393c66`)
2. Still possible: **re-entry** (double click / dual controls / overlapping start) calling `setScreenShareEnabled(true)` again before the first picker resolved

Our app code only has one intentional `getDisplayMedia`. Concurrent re-entry is what opens picker #2 after that.

### Fix
- Still **one** `getDisplayMedia({ video: true, audio: true })` — no retry/fallback
- Never call LiveKit `createScreenTracks` / `setScreenShareEnabled(true)` (those would open another picker)
- `screenShareStarting` lock inside `LiveKitMediaSession`
- Sync `screenSharePendingRef` in voice + call toggles (before any `await`)
- Global `getDisplayMedia` single-flight guard (logs stack; blocks concurrent callers including LiveKit)
- Publish video then `ScreenShareAudio` as **call audio** (hidden `<audio>` on `document.body`; deafen mutes; not tied to share tile focus)
- `adaptiveStream: false` so remotes actually receive video without LiveKit `attach()`

### Verify
1. Hard refresh / leave+rejoin voice
2. Start share → **exactly one** picker
3. Console: one `[screen-share] getDisplayMedia` log; no “blocked concurrent”
4. Tab + Share tab audio → others see screen + hear audio without opening the tile
5. Cancel → stay in call

## Media quality
| | Default | Alt |
| --- | --- | --- |
| Camera | 720p30 | 1080p30 |
| Screen | 1080p30 | 4K60 |

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread / Cmd+K
- Manual 2–3 person A/V pass after rejoin

## Blockers
- None
