# Cursor Status

**Last updated:** 2026-11-28 (Voice polish — speaking sensitivity + screen share expand/quality)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Voice polish (this pass)

### Speaking outline threshold
- **Old:** LiveKit `ActiveSpeakersChanged` membership only (server-side active-speaker; ~0.2 relative — ordinary talk often missed)
- **New:** Client AnalyserNode RMS in `LiveKitMediaSession`
  - `SPEAKING_ON_THRESHOLD = 0.035` (enter outline)
  - `SPEAKING_OFF_THRESHOLD = 0.018` (leave band)
  - `SPEAKING_HOLD_MS = 350` (anti-flicker / clear after silence)
- Local + remote probes; muted local never outlined; blocked peers forced silent
- Soft/normal speech should outline; silence clears after hold

### Screen share expand / fullscreen
- Screen tiles show a **Maximize** control (click tile or button)
- Expanded view fills the stage (near-fullscreen black stage + participant strip), not `max-w-4xl`
- **Close** button + **Escape** exit back to the normal grid
- Focusing one share when several are up stages that share only
- Same behavior in voice channels (`VoicePane`) and DM/group calls (`CallOverlay`)

### Screen share quality settings
- Capture: `1920×1080 @ 30fps`, `contentHint: "detail"`
- Publish encoding: `maxBitrate 5_000_000`, `maxFramerate 30` (`ScreenSharePresets.h1080fps30`)
- `degradationPreference: "maintain-resolution"`
- Previous default was LiveKit `h1080fps15` (2.5 Mbps / 15 fps)
- Browser/LiveKit may still downscale under bandwidth; stop share still removes the tile

## Voice bug sweep (prior)

### Tested
- Join voice channel → control bar shows Voice Connected; roster seat appears
- `POST /api/livekit/token` → 200 with token+url for allowed channel
- Invalid room name → 400; unknown channel → 404
- Disconnect → Join Voice returns; seat cleared (no ghost in sidebar)
- Connection quality tip advances past “Checking…”
- Typecheck clean; no `webrtcMesh` in tree

### Not fully verified (needs 2–3 real clients / mic)
- Multi-user hear/speak and screen share end-to-end
- Soft-speech outline on remotes under real noise
- Expanded screen share with 2–3 people live

### Env (unchanged)
`LIVEKIT_URL`, `NEXT_PUBLIC_LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` in `.env.local` + Vercel.

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built

## Blockers
- None for continued LiveKit use; multi-client A/V still needs a manual 2–3 person pass
