# Cursor Status

**Last updated:** 2026-12-09 (Pass 8 access-control + call/auth hardening)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 8 — closed

Fresh hunt after Pass 7 (`ff0375c` / `b6d58c9`). Migrations `20261210090000`–`20261210090200`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P8-1** | Critical | Channel actions without `VIEW_CHANNEL` | Gate SEND/ATTACH/etc. on VIEW in permission helpers |
| **P8-2** | Critical | Category sync left stale overwrites | Materialize category→channel overrides on sync |
| **P8-3** | Critical | Channel/category `server_id` movable | Freeze server_id (+ category move rules) |
| **P8-4** | Critical | Banned users rejoined public servers via Discover INSERT | `BEFORE INSERT` ban check on `server_members` |
| **P8-5** | Critical | Expired bans still blocked invite join | `join_server_via_invite` honors `expires_at` |
| **P8-6** | High | DM messages mutable / forgeable system lines | Immutable DM fields; system only via `insert_missed_call_dm` |
| **P8-7** | High | Mention/reply RPC trusted client body/ids | Validate stored message + channel/author match |
| **P8-8** | High | Ownership transfer to non-members via direct UPDATE | `transfer_server_ownership` + freeze `owner_id` |
| **P8-9** | High | Custom emoji world-readable | SELECT requires server membership |
| **P8-10** | High | `report_attachments` path/ACL bugs | Scoped path + ownership checks |
| **P8-11** | High | Ignore still allowed friend requests | Friends INSERT rejects ignore either direction |
| **P8-12** | High | Timeout left LiveKit seat up | Trigger clears `voice_states`; client leave on timeout |
| **P8-13** | High | Login `next` open redirect via `\` | `safeNextPath` rejects backslash / control chars + URL parse |
| **P8-14** | High | Group call recovered as 1:1 ring modal | `recoverMissedInvites` skips `is_group` |
| **P8-15** | High | Call ctrl broadcast trusted forged `from` | Require DM participant; invite needs live `dm_call_sessions` |
| **P8-16** | High | `create_notification` spam any type/user | Allowlist `friend_declined` / `friend_removed` + block check |
| **P8-17** | Med | `ensure_dm_conversation` ignored ignore list | Reject either-direction ignore |
| **P8-18** | Med | `created_at` rewrite on messages | Freeze created_at on UPDATE |
| **P8-19** | Med | Role overwrite deny/allow order gaps | Deny-then-allow evaluation aligned in SQL helpers |

### Intentional / left alone
- **Realtime sender binding** for call-ctrl / voice-speaking broadcasts — needs Realtime Authorization; participant + session checks are the interim control
- **Preview guest history** via `get_public_channel_messages` (public preview UX)
- **Google link confirm** cookie + RPC window (auth redesign)
- **LiveKit SPEAK mid-call JWT** still needs rejoin for permission refresh
- **Audit log client insert / sticker delete / invite pause insert** — medium; deferred
- **Reports owner-by-username** — product decision
- **NSFW / age-restricted channel gates** — product UX, not ACL bugs

### Remaining limitations
- Call/voice broadcast `from`/`userId` can still be spoofed by another true participant until Realtime Auth binds sender
- Friend decline/remove notifications remain client-RPC (type-allowlisted only)
- Year-long legacy attachment signed URLs remain valid until expiry
