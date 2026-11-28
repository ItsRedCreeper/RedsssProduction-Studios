# Cursor Status

**Last updated:** 2026-11-28 (LiveKit SFU voice migration)

## Localhost health
**Healthy** — requires LiveKit env in `.env.local` and a restarted `next dev`.

## Voice: mesh → LiveKit SFU
Mesh WebRTC (`webrtcMesh.ts`) is **removed** from the app. Media now goes through LiveKit Cloud.

### Env vars (required)
| Key | Where | Notes |
|-----|--------|------|
| `LIVEKIT_URL` | server | `wss://redsssproduction-studios-aiosfout.livekit.cloud` |
| `NEXT_PUBLIC_LIVEKIT_URL` | browser | same URL |
| `LIVEKIT_API_KEY` | server only | never ship to client |
| `LIVEKIT_API_SECRET` | server only | never ship to client |

Set in `.env.local` (gitignored) and Vercel (production/preview/development) — already upserted on the Vercel project.

### Architecture
- Room names: `voice:{channelId}` (server voice), `call:{conversationId}` (DM/group)
- Token: `POST /api/livekit/token` — authenticated Supabase user + membership check, short TTL
- Client: `LiveKitMediaSession` (dynamic `import("livekit-client")` on connect)
- Presence: Supabase `voice_states` + roster broadcast kept for fast join/leave UI
- Speaking outlines: LiveKit `ActiveSpeakersChanged` + existing `voice-speaking:*` broadcast for watchers

### UX preserved
Mute / deafen / camera / screen share / click-to-enable audio / join-leave sounds / control bar + overlays.

### Manual verify
1. Restart local dev so env loads
2. Two (then three) users in the same voice channel — hear each other, outlines, screen share
3. Leave / refresh / leave `/messenger` — disconnects cleanly

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built

## Blockers
- None (LiveKit credentials configured)
