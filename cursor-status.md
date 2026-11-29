# Cursor Status

**Last updated:** 2026-11-29 (core messenger debug pass)

## Localhost
**Healthy** (`next dev` on :3000)

## Pass / fail (honest)

| Area | Result | Notes |
| --- | --- | --- |
| Localhost boots | **Pass** | Restarted; Ready |
| Voice 2–3 client hear-each-other | **Inconclusive** | No multi-client test this pass |
| Mute / deafen plumbing | **Disproved broken** | Code paths mute pubs + audio els |
| LiveKit disconnect zombie | **Fixed** | Unexpected disconnect now full-leaves voice/call |
| Reconnect leaves stale error | **Fixed** | `onReconnected` clears disconnect banner |
| DM undeafen stuck muted | **Fixed** | Undeafen restores mic |
| 1:1 ring stuck after join fail | **Fixed** | Clears `outgoing` + ring timer on connect fail |
| `saveVoiceState` silent fail | **Fixed** | Surfaces `micError` |
| Screen share video-only | **Disproved broken** | `{ video: true }` only; audio removed on purpose |
| First join marks history unread | **Fixed** | Seed `user_channel_reads` on join |
| `markServerRead` doesn’t clear notifs | **Fixed** | Deletes matching notification rows |
| Bell vs panel after server mark-read | **Fixed** | Tied to markServerRead delete path |
| Multi-tab read sync (bell lag) | **Fixed** | `UnreadProvider` listens to read-sync BC/events |
| View-as-role keeps private channel open | **Fixed** | `canViewActiveChannel` uses preview role |
| Slowmode burns on failed send | **Fixed** | Rolls back clock + restores draft on fail/abort |
| Mid-send channel hop loses draft | **Fixed** | `restoreComposer` on scope abort |
| Multi-tab logout zombie messenger | **Fixed** | `SIGNED_OUT` leaves voice/call + `/login` |
| Mentions / blocked notifs | **Inconclusive** | Client partial; DB RPCs not in repo |
| Chat send/edit/delete sync | **Inconclusive** | Needs two-browser QA |
| Permissions kick / private channels | **Inconclusive** | Client looks OK; RLS not verified here |
| Friends / profiles / Pioneer in Friends UI | **Inconclusive** | Pioneer missing in Friends UI still (not fixed) |
| Refresh returns to channel | **Disproved broken** | `rememberMessengerPath` / `MessengerEntry` |
| Screen share audio | **N/A** | Removed on purpose |

## Fixed this pass
1. Voice/call LiveKit drop → full leave (no ghost seat)
2. LiveKit reconnect clears disconnect error
3. DM call undeafen unmutes
4. Failed DM `joinMesh` clears stuck outgoing ring
5. Voice state save errors shown
6. Join server seeds channel read cursors
7. `markServerRead` deletes notification rows
8. UnreadProvider applies cross-tab read-sync
9. View-as-role redirects off channels the preview can’t see
10. Slowmode + draft restored when send fails / aborts mid-flight
11. Other-tab logout redirects to login and drops voice/call

## Still unproven / open
- Real 2–3 person LiveKit audio/video/camera/share matrix
- Blocked-user flash on cold load (intentional 400ms defer)
- Pioneer/Funder pills in Friends panel
- In-channel search only covers loaded pages (by design today)
- Optimistic “joined” UI before LiveKit finishes (still present; failures roll back)

## Blockers
- Multi-client voice verification needs two browsers / accounts
