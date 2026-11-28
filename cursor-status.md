# Cursor Status

**Last updated:** 2026-11-28 (LiveKit voice bug sweep)

## Localhost health
**Healthy** — join/leave works; token API returns 200 for valid voice rooms.

## Voice bug sweep (LiveKit)

### Tested this pass
- Join voice channel → control bar shows Voice Connected; roster seat appears
- `POST /api/livekit/token` → 200 with token+url for allowed channel
- Invalid room name → 400; unknown channel → 404
- Disconnect → Join Voice returns; seat cleared (no ghost in sidebar)
- Connection quality tip advances past “Checking…”
- Typecheck clean; no `webrtcMesh` in tree

### Not fully verified (needs 2–3 real clients / mic)
- Multi-user hear/speak and screen share end-to-end
- Camera tile for remotes
- Autoplay “click to enable” with a second peer publishing audio
- DM/group call LiveKit path under load

### Broken → fixed
1. **Mic deny killed the whole join** — connect now stays in-room listen-only if mic enable fails
2. **Mute unpublished the mic** — mute uses track `mute()`/`unmute()` so remotes don’t churn subscribe
3. **Stale session race** — session generation aborts in-flight connects after leave/switch
4. **Ghost seat on token/connect failure** — rolls back `voice_states` + connection UI
5. **Autoplay unlock incomplete** — `unlockRemoteAudio` calls `room.startAudio()`
6. **Speaking outlines could stick** — ActiveSpeakers clears every known peer; muted local never outlined
7. **Screen-share cancel noise** — cancel/deny treated as soft failure (call stays up)
8. **Reconnect** — `Reconnected` re-syncs remote participants + audio sinks

### Env (unchanged)
`LIVEKIT_URL`, `NEXT_PUBLIC_LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` in `.env.local` + Vercel.

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built

## Blockers
- None for continued LiveKit use; multi-client A/V still needs a manual 2–3 person pass
