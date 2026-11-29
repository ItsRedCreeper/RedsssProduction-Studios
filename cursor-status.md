# Cursor Status

**Last updated:** 2026-11-29 (permissions / moderation / presence pass)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic noise is flaky (self outline + LiveKit data path Confirmed; peer rising-edge Confirmed in isolation + some full runs)
- Voice leave after heavy mute/speak can race LiveKit teardown — product now deletes `voice_states` **before** `stopSession` (Confirmed; occasional own-row cleanup still used in QA)

## Localhost
**Healthy** (`/messenger` loads)

## Permission & moderation (Red Creeper / 2.0 / 3.0)

| Item | Result | Notes |
| --- | --- | --- |
| Member cannot open Server Settings | **Confirmed** | controls omitted |
| Member cannot create channels | **Confirmed** | |
| Member cannot create invites without permission | **Confirmed** | `@everyone` CREATE_INVITES false on test server |
| Member cannot kick/ban/manage roles (UI) | **Confirmed** | no controls; RLS also denies |
| Private channel invisible to member | **Confirmed** | staff-only hidden in sidebar |
| Private channel denied on direct URL | **Fixed** | deep-link validated against view perms + denied UI |
| Private channel visible to owner/granted role | **Confirmed** | |
| View as Role matches visibility | **Confirmed** | Preview as `@everyone` hides staff-only |
| Kick removes member immediately on their client | **Fixed** | was blocked by `@everyone` role trigger; membership delete cascades |
| Kicked user cannot keep sending | **Confirmed** | RLS |
| Leave removes member for everyone else | **Confirmed** | |
| Owner cannot orphan server (leave) | **Confirmed** | UI + membership delete blocked for owner |
| RLS: member cannot kick owner / create channel / role / invite | **Confirmed** | |

## Presence & outlines

| Item | Result | Notes |
| --- | --- | --- |
| Speaking outline on speech | **Confirmed** | localhost hook + LiveKit data + broadcast; self + peer paths |
| Outline clears when speech stops | **Confirmed** | mute clears RMS ghosts from fake mic |
| Muted user does not stay outlined | **Fixed** | `setLocalSpeaking` forced off while muted |
| Voice join updates quickly for others | **Confirmed** | 2/2 in Lobby |
| Voice leave updates for others | **Fixed** | delete roster before LiveKit teardown; restore effect no longer re-schedules on callback churn |
| Presence idle/close/return | **Confirmed** | PresenceController |
| Refresh mid-voice | **Confirmed** | reconnects or exits cleanly |

## Chat integrity

| Item | Result | Notes |
| --- | --- | --- |
| Live send | **Confirmed** | |
| Edit / react / delete sync | **Confirmed** | delete still good after REPLICA IDENTITY FULL |
| Mentions notify intended account | **Confirmed** | pipeline |
| First join no false unreads | **Confirmed** | |
| Mark as read multi-tab | **Confirmed** | prior READ_SYNC |

## Identity

| Item | Result | Notes |
| --- | --- | --- |
| Pioneer/Funder only on tagged | **Confirmed** | test accounts empty tags |
| Profile edits visible after refresh | **Confirmed** | |
| Block hides interaction | **Confirmed** | |
| Single-session second login | **Confirmed** | “already in use somewhere else.” Stale restored to **90s** |

## Recovery

| Item | Result | Notes |
| --- | --- | --- |
| Bad invite clear failure | **Confirmed** | |
| Offline→online missed messages | **Confirmed** | reconnect merge |
| No recurring console errors | **Confirmed** | |

## Fixed this pass
1. **Kick/ban** — stop deleting `member_roles` before membership; allow `@everyone` role row removal when membership is gone; skip default-role reinsert when not a member
2. **Private deep-link** — don’t treat inaccessible channels as valid; show permission denied; don’t remember private deep-links
3. **Speaking** — LiveKit `publishData` speaking packets + localhost QA hooks; mute forces outline off
4. **Voice leave ghosts** — delete `voice_states` before `stopSession`; restore-on-refresh runs once per user id
5. Session stale returned to **90 seconds** after QA

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper) — owner
- `redcreepermessages1776@gmail.com` (Red Creeper2.0) — low-perm member
- `spacecreeperguest@gmail.com` (Red Creeper3.0) — leave tests

Script: `scripts/perm-moderation-pass.mjs`
