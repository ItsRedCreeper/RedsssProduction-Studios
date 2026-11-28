# Cursor Status

**Last updated:** 2026-11-28 (Remote screen share visibility)

## Localhost health
**Healthy**

## Remote screen share never appeared — cause + fix
**Cause**
1. **Muted-track gate:** `publishRemoteVideo` required `!track.muted`. Modern Chromium keeps remote receiver tracks muted until RTP arrives. If renegotiation was missed, unmute never fired → `remoteMedia.screen` stayed null → VoicePane/CallOverlay never mounted a tile (UI was fine).
2. **Polite-only renegotiate:** `renegotiateLocalMedia` skipped polite sharers. Watcher re-offer from `media` announce was skipped when `signalingState !== "stable"`, and the 500ms repeat announce reused the same `screenEpoch` so `startedMedia` was false — no second offer.
3. **First-share clear path:** Always `replaceTrack(null)` + announce-off before attach could flip the screen m-line to recvonly before the new track landed.

**Fix** (in `webrtcMesh.ts`, shared by voice + DM/group calls)
- Publish announced **live** screen/camera tracks to UI even while muted; force-publish on pending timeout; MediaVideo still rebinds on unmute
- Both peers may `makeOffer` after local screen/camera attach (Perfect Negotiation handles glare)
- Media announce re-offers when receiver still muted; watcher schedules a 1s recovery offer
- First share skips clear/announce-off; stop/restart still clear remotes first
- `console.debug` on share start, announce, replaceTrack, ontrack, publish

Voice audio (raw mic) and speaking outlines left intact.

## Prior: voice audio (`6d7a746`)
Raw mic → WebRTC; fixed transceiver order audio→camera→screen; autoplay unlock prompt.

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- Input volume slider no longer scales what peers hear (meter/speaking only); output volume still does

## Blockers
- None
