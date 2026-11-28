# Cursor Status

**Last updated:** 2026-11-28 (Voice stress check — 3+ mesh)

## Localhost health
**Healthy** (single-user join works; headless mic denied as expected)

## Voice stress check results

Live multi-account A/V could not be fully exercised this session (one auth identity in automation; headless mic denied). Results mix **code audit**, recent shipped fixes (`6d7a746`, `084a98f`), and a new ICE-queue hardening. Treat 3-person rows as inconclusive without a manual 3-client pass.

| Check | Result | Notes |
|-------|--------|-------|
| 2-person hear/speak | Pass* | Full mesh hello + raw mic path; ICE candidates are now queued until remote SDP. *Not re-verified with two real mics this session. |
| 2-person screen share | Pass* | Announce + muted-track publish + renegotiate shipped in `084a98f`. *Needs manual confirm with two clients. |
| 3-person hear/speak | Inconclusive | Topology is correct (each peer gets N−1 PCs via `voice_states` + `hello`). Early-ICE drop would flake more at 3 — fixed. No live 3-client proof. |
| 3-person screen share | Inconclusive | Same mesh path as 2-person; glare reduced (impolite-only media re-offer). Untested live with 3 watchers. |
| Outlines | Pass | Speaking bus is separate from WebRTC (`voice-speaking:*`); works without peer audio. |
| Join/leave speed | Pass | Roster broadcast + FULL replica identity path unchanged; single-user join showed seat immediately. |

## Safe fixes this pass (`webrtcMesh.ts`)
1. **ICE candidate queue** — candidates that arrive before `setRemoteDescription` are buffered and flushed (classic multi-peer miss).
2. **Single `onReady`** — avoid double hello when subscribe + already-joined both fire.
3. **Media-driven re-offer = impolite only** — cuts glare storms at 3+; polite watchers still recover via delayed re-offer + sharer renegotiate.

## Architecture note
Full mesh **can** do 3 users (3 links). It does **not** scale cleanly past that (CPU, uplink, glare, STUN-only / no TURN). Further mesh hardening has diminishing returns.

## Still open / broken
- Reports / Funding placeholders
- Jump-to-unread pill not built
- Cmd/Ctrl+K quick switcher not built
- No TURN servers — hard NAT pairs will still fail
- 3-person hear/speak/screen not manually certified

## Recommendation
**Move voice to an SFU (LiveKit); stop investing in mesh for 3+ users.**

## Blockers
- None for 2-person continued use; SFU is the path for reliable 3+.
