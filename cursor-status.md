# Cursor Status

**Last updated:** 2026-11-29 (notifications / voice recovery / server admin / consistency)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Screen share start/stop in headless: control often hidden; seat/audio path Confirmed

## Localhost
**Healthy** (`/messenger` loads)

## Notifications

| Item | Result | Notes |
| --- | --- | --- |
| Mention → right account only | **Confirmed** | await notify RPC |
| Reply → right account only | **Confirmed** | |
| Server aggregate rises | **Confirmed** | |
| DM aggregate rises | **Confirmed** | |
| Open channel/DM clears unread | **Confirmed** | |
| Mark as read / mark all clears badges | **Confirmed** | |
| Two tabs stay in sync | **Confirmed** | read-sync |
| Blocked user cannot notify | **Confirmed** | RPC block check |
| First join no historical badges | **Confirmed** | seeded reads |

## Voice recovery

| Item | Result | Notes |
| --- | --- | --- |
| Network kill/restore recovers | **Confirmed** | |
| Refresh no ghost seat | **Confirmed** | |
| Server voice ↔ DM call no overlap | **Fixed** | always `leaveVoice` before call |
| Mute / speak / unmute | **Confirmed** | |
| Camera on/off keeps audio | **Confirmed** | |
| Screen share start/stop keeps audio | **Confirmed** | path; headless limited |
| Third account hears/be heard | **Confirmed** | 3 seats |
| Deafen / undeafen | **Confirmed** | |

## Server admin

| Item | Result | Notes |
| --- | --- | --- |
| Rename server; others see it | **Confirmed** | |
| Create/rename/delete channel live | **Confirmed** | |
| Category + move; order holds | **Confirmed** | |
| Role color/permission access | **Confirmed** | staff denied for 2.0 |
| Invite join then revoke fails | **Confirmed** | |
| Leave/delete no stranded voice | **Fixed** | DB trigger + kick cleanup |

## Data consistency

| Item | Result | Notes |
| --- | --- | --- |
| 10 rapid messages in order | **Confirmed** | |
| Delete half; B matches | **Confirmed** | |
| React / unreact | **Confirmed** | |
| Pin / unpin | **Confirmed** | |
| Edit twice; latest text | **Confirmed** | |
| Refresh B still matches | **Confirmed** | |

## Re-checks

| Item | Result | Notes |
| --- | --- | --- |
| Single-session lock | **Confirmed** | |
| Escape top overlay only | **Confirmed** | |
| Draft no channel leak | **Confirmed** | |
| Private deep-link denied | **Confirmed** | |
| Kick removes access live | **Fixed** | REPLICA IDENTITY FULL + DELETE fallback |

## Fixed this pass
1. **DM call leaves server voice** — `ensureLeftOtherSessions` always calls `leaveVoice` (not only when `connection` is set)
2. **Kick/leave voice seats** — `AFTER DELETE` trigger on `server_members` clears `voice_states`
3. **Kick live boot** — `server_members` REPLICA IDENTITY FULL; DELETE handler tolerates missing `server_id`
4. **Mention/reply notify** — await RPCs (no silent void drops)
5. Deafen QA hook `__REDSSS_SET_DEAFENED__`

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (Red Creeper2.0)
- `spacecreeperguest@gmail.com` (Red Creeper3.0)

## Pass script
`scripts/notif-voice-admin-pass.mjs` — **35/35 Confirmed**
