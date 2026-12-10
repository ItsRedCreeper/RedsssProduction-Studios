# Cursor Status

**Last updated:** 2026-12-09 (Pass 6 security / voice / friends hardening)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 6 — closed

Fresh hunt after Pass 5 (`6578d7d` + `fbcba9a`). Fixed real permission, friendship, storage, call, and voice bugs. Migration: `20261210060000_pass6_security_hardening` (+ hierarchy self-service follow-up).

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P6-1** | Critical | `server-icons` storage: any authenticated user could upload/overwrite/delete | Write policies require owner or `MANAGE_SERVER` for that server folder |
| **P6-2** | Critical | Friend row UPDATE let sender accept own request / retarget ids | Dropped client UPDATE policy; accept only via `accept_friend_request` |
| **P6-3** | Critical | Non-members could gain channel Allow via `@everyone` overrides in `has_channel_permission_for` | Early membership reject before overrides |
| **P6-4** | High | `server-emojis` uploads by any member | Write requires owner or `MANAGE_EMOJIS` |
| **P6-5** | High | `block_user` left friendship rows; blocked peer still saw friend/presence | Block deletes both-direction `friends` rows; mutuals filter blocks |
| **P6-6** | High | One hangup in a group call broadcast `end` and dropped everyone | Group leave sends `left`; peers remove participant only |
| **P6-7** | High | Mid-call inbound block / ignore stayed one-way in voice & group calls | Peer rescan + inbound `blocked_users` realtime; mute ignored; re-attach mic on unblock; LiveKit token checks all DM peers |
| **P6-8** | High | Any DM member could delete others’ call participant / live session rows | Participant delete = self only; session delete only when empty; preserve `started_by` |
| **P6-9** | High | Role hierarchy UI-only (assign/edit at/above self via API) | DB triggers on `roles` / `member_roles` (join/leave default-role exempt) |
| **P6-10** | Med | `READ_MESSAGE_HISTORY` deny ignored by `get_channel_messages` | RPC returns empty history without the permission |
| **P6-11** | Med | Speak revoked: unmute still worked off seated server; token always `canPublish` | `speakLocked` + persist mute; mint `canPublish` from SPEAK |
| **P6-12** | Med | Thread deep link could open without visible-channel check | Gate `?thread=` on active visible channel + local thread/message match |

### Intentional / left alone

- **Google link confirm is still cookie + 15-minute RPC window** — full fix needs a non-user-writable “needs confirm” flag and unlink-on-expire; larger auth redesign than this pass.
- **LiveKit SPEAK revoke mid-call** — client mute + speakLock enforced; existing JWT `canPublish` lasts until reconnect/token refresh (TTL 2h). Not re-minting mid-session this pass.
- **Attachment paths** remain readable by any authenticated user who knows the path (bucket private to anon). Channel-scoped path ACLs still deferred.
- **Games** stub; temp-password Edge Function redeploy still pending.

### Remaining limitations

- Google auto-link confirmation can be skipped if the cookie is cleared / expires while the identity stays linked.
- Speak restore after revoke does not refresh LiveKit publish rights until rejoin.
- “Only grant permissions you have” still UI-led; hierarchy position is DB-enforced, bit-subset grants are not.
