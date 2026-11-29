# Cursor Status

**Last updated:** 2026-11-29 (post-9121272 debug pass)

## Highest-risk unproven
- **Multi-client LiveKit** (2–3 people hear / see camera / screen) — **Inconclusive**; needs two browsers/accounts
- **Kick / invite-revoke / private-channel RLS** after refresh — client looks correct; live RLS not re-proven this pass
- **Edit/delete/react across two sessions** — realtime paths exist; not dual-browser verified

## Localhost
**Healthy** (`GET /messenger` → 200)

## Re-check (prior 9121272 fixes)

| Item | Result | Notes |
| --- | --- | --- |
| Join server → no false unreads | **Confirmed** | `joinServerWithDefaultRole` still seeds `user_channel_reads` |
| Mark server/channel read → bell/badges clear | **Confirmed** | `markServerRead` deletes notifs; UnreadProvider sync |
| Read in one tab → other tab updates | **Confirmed** | READ_SYNC / BroadcastChannel listeners present |
| View-as role without access → channel closes | **Confirmed** | `canViewActiveChannel` uses preview role |
| Failed/aborted send → draft + slowmode | **Confirmed** | rollback + `restoreComposer` |
| Logout one tab → other → login | **Confirmed** | `SIGNED_OUT` leaves voice/call + `/login` |
| LiveKit disconnect → no ghost voice UI | **Confirmed** | `onDisconnected` full leave |
| DM undeafen → mic back | **Confirmed** | undeafen unmutes |

## This pass — Voice

| Area | Result | Notes |
| --- | --- | --- |
| Connected state vs LiveKit | **Disproved broken** | connect failure rolls back seat; disconnect full-leaves |
| Mute/deafen/camera/screen vs publish | **Disproved broken** (single-client) | toggles drive session + persist flags |
| Browser Stop sharing → roster `screen_on` | **Fixed** | `onLocalStreams` persists screen off |
| Fast voice channel switch stale rollback | **Fixed** | stale `joinVoice` no longer tears down newer seat |
| Leave / switch / refresh / leave messenger | **Disproved broken** | pathname leave + skip-auto-join + unmount dispose |
| Stuck outgoing “Ringing…” (audio-only peer) | **Fixed** | clear outgoing on `onPeerJoined`; overlay uses roster peers |
| Incoming call modal while in server voice | **Fixed** | suppressed when voice busy; cleared on voice join |
| Multi-person hear/camera/share | **Inconclusive** | no second client |

## This pass — Chat / history

| Area | Result | Notes |
| --- | --- | --- |
| Rapid channel switch wrong messages | **Disproved broken** | request id + `messagesChannelRef` guards |
| Reconnect merge into wrong channel/DM | **Fixed** | recover checks channel/conversation refs after await |
| Load-older / jump-present | **Disproved broken** | existing guards; deep-link fail now toasts |
| Silent failed `?msg=` deep link | **Fixed** | toast when not found |
| Stale threads after server switch | **Fixed** | clear `channelThreads` on server change |
| Uploads / failed upload remove | **Disproved broken** | existing dismiss path |
| Threads leak into main timeline | **Disproved broken** | `threadScopedMessages` filter |
| Edit/delete/react two sessions | **Inconclusive** | needs two clients |

## This pass — Servers / roles / invites

| Area | Result | Notes |
| --- | --- | --- |
| Create server/channel/role/assign | **Inconclusive** | not click-tested this pass; no static smoking gun |
| Private channel + override after refresh | **Inconclusive** | needs live RLS |
| Invite join / revoked fail UX | **Disproved broken** (UI) | InviteLanding “not found”; RLS unproven |
| Kick / leave without refresh | **Inconclusive** | membership listeners present; not live-tested |
| Owner orphan guard | **Disproved broken** | create rolls back; leave blocks owner |

## This pass — Friends / identity

| Area | Result | Notes |
| --- | --- | --- |
| Friend request → accept → DM | **Inconclusive** | paths present; not live-tested |
| Block/unblock without refresh | **Disproved broken** | profile UI + panel refresh paths |
| Pioneer/Funder in Friends list | **Fixed** | `ProfileTagsPills` on friend rows |
| Profile edits for other viewers | **Inconclusive** | needs second client after refresh |

## This pass — Session / navigation

| Area | Result | Notes |
| --- | --- | --- |
| Deep link channel logged in | **Disproved broken** | route + shell |
| Logged-out deep link → login → return | **Inconclusive** | auth redirect pattern; not live-tested |
| Back/forward blank `/messenger` | **Fixed** | hard `location.replace`; don’t remember bare `/messenger` |
| Permanent skeletons on slow net | **Inconclusive** | timeouts exist; not stress-tested |

## Fixed this pass
1. Stale `joinVoice` rollback no longer kills a newer channel join
2. Browser stop-sharing persists `screen_on: false`
3. Outgoing ring clears when peer joins (audio-only safe)
4. Call overlay “connected” uses roster peers, not only video media
5. Incoming DM call suppressed/cleared while in server voice
6. Reconnect message merge guarded by active channel/conversation
7. `channelThreads` cleared on server switch
8. Failed `?msg=` deep link shows toast
9. `/messenger` entry hard-replaces; bare path not remembered
10. Pioneer/Funder badges in Friends panel

## Still open
- Real 2–3 person LiveKit matrix
- Dual-session chat/profile/invite RLS click-through
- Optimistic voice “joined” before LiveKit finishes (failures still roll back)
