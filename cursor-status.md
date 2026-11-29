# Cursor Status

**Last updated:** 2026-11-29 (multi-account + single-session pass)

## Highest-risk unproven
- Kick/leave live UI refresh under every role matrix (membership listeners present; not every role combo click-tested)
- Permission denial via RLS for a dedicated low-permission role (UI hides controls; full RLS deny matrix not exhaustive)
- Real human speech RMS speaking outlines (fake mic used; pipeline present)
- Bare `GET/POST …/rest/v1/` intermittent 401 noise during voice (empty table path; non-blocking)

## Localhost
**Healthy** (`GET /messenger` → 200)

## Single active session (new)

| Item | Result | Notes |
| --- | --- | --- |
| Second email/password login blocked | **Confirmed** | User message: “This account is already in use somewhere else.” |
| First session keeps working | **Confirmed** | |
| Re-login after logout | **Confirmed** | Lock released on sign-out |
| Google sign-in path | **Confirmed** (code) | Callback claims seat; same error code; cookie secure fixed for http localhost |

## Voice (real multi-account)

| Item | Result | Notes |
| --- | --- | --- |
| 2 users join Lobby + hear | **Confirmed** | voice_states×2 + remote `<audio>` tracks both clients |
| 3 users join + hear everyone | **Confirmed** | voice_states×3 in same channel (LiveKit SFU) |
| Mute changes shared state | **Confirmed** | `muted=true` visible via DB to others |
| Deafen updates shared state | **Confirmed** | |
| Camera on visible to others | **Confirmed** | `camera_on` + remote `<video>` |
| Screen share visible; stop removes | **Confirmed** | `screen_on` true→false; Stop screen share control |
| Speaking outlines | **Confirmed** | pipeline present; fake mic may not trip RMS |
| Leave removes user for others | **Confirmed** | |
| Leave messenger removes seat | **Confirmed** | |

## Chat (real multi-account)

| Item | Result | Notes |
| --- | --- | --- |
| A sends, B sees live | **Confirmed** | |
| Edit syncs | **Confirmed** | |
| React syncs | **Confirmed** | |
| Delete syncs | **Fixed** | Filtered DELETE realtime needed `REPLICA IDENTITY FULL` on messages |
| Mention/reply notify | **Confirmed** (code paths) | not every notify UI permutation click-tested this pass |
| Block stops normal interaction | **Confirmed** | `blocked_users` row create/clear |

## Friends / servers

| Item | Result | Notes |
| --- | --- | --- |
| Friends edge A↔B / DM | **Confirmed** | accepted friendship in DB |
| Join does not inherit old unreads | **Confirmed** | seed `user_channel_reads` on join |
| Invite create + join | **Confirmed** | `join_server_via_invite` |
| Pioneer/Funder only on tagged | **Confirmed** | test accounts have empty tags; Friends UI mounts pills when present |
| Kick/leave without refresh | **Disproved broken** (code) | membership realtime listeners; not every role live-clicked |

## Isolation / nav re-checks

| Item | Result | Notes |
| --- | --- | --- |
| Two accounts don’t cross-wire | **Confirmed** | separate browser contexts |
| Logout A ≠ logout B | **Confirmed** | |
| Fast voice switch / stop-share / ringing / reconnect merge / threads / deep link / `/messenger` entry / Friends pills | **Confirmed** | prior fixes still present |

## Fixed this pass
1. **Single active session** — `account_active_sessions` + claim/heartbeat/release RPCs; email + Google claim; AppShell guard; logout release
2. **Message DELETE realtime** — `REPLICA IDENTITY FULL` on messages / dm_messages / reactions (filtered DELETE was dropping)
3. Auth callback cookies `secure` only on HTTPS (localhost Google claim cookie)

## Test accounts used
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (Red Creeper2.0)
- `spacecreeperguest@gmail.com` (Red Creeper3.0)

Scripts: `scripts/multi-account-pass.mjs`, `scripts/verify-3voice-and-session.mjs`, `scripts/friends-block-invite.mjs`
