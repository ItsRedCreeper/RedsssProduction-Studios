# Cursor Status

**Last updated:** 2026-11-28 (Screen share viewing — whole-page mode)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Screen share viewing (this pass)

### Rejected fullscreen removed
- Removed the prior near-fullscreen focus stage (`flex-1` black stage + Close overlay that replaced click-to-focus)

### Click-to-focus restored
- Clicking a screen share (or any tile) again uses the earlier focus layout: centered `max-w-4xl` tile + participant strip
- Click the focused tile again (or Escape when not in page mode) to return to the grid

### Whole-page expand button
- Separate **Use whole page** control (Expand icon) on screen-share tiles only
- Local layout mode: `fixed inset-0` portal over **everything** (navbar, channels rail, sidebars, call chrome)
- Keeps voice controls on the overlay; Exit via **Exit page view** or Escape
- Activating one share when several are up expands that share only
- Works for watchers and the sharer (view-only; no new publish)

## Speaking outline (kept from prior polish)
- Client AnalyserNode RMS: ON `0.035` / OFF `0.018` / hold `350ms`
- Replaced strict LiveKit ActiveSpeakers membership (~0.2 server)
- Muted local never outlined

## Camera quality
- **Old:** LiveKit default `h720` capture (~1280×720, ~1.7 Mbps encode)
- **New:** Capture `1920×1080 @ 30fps`; publish `videoEncoding` `4 Mbps / 30 fps`
- Browser may still fall back if the cam/bandwidth can’t sustain 1080p
- `degradationPreference` left unset (camera keeps maintain-framerate; screen keeps maintain-resolution)

## Screen share quality
- Capture/publish: `1920×1080 @ 30fps`, `5 Mbps`, `contentHint: "detail"`

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- Multi-client A/V still needs a manual 2–3 person pass

## Blockers
- None
