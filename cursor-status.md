# Cursor Status

**Last updated:** 2026-12-10 (Pass 8 access control, bans, calls, funding)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 8 — closed

Fresh hunt after Pass 7 (`ff0375c` + `b6d58c9`). Migration `20261210100000_pass8_access_control`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P8-1** | High | Ban Members without Kick left the member in the server | AFTER INSERT ban trigger removes membership, voice, invites, and recent messages |
| **P8-2** | High | Channel overwrite Allows unchecked on INSERT | Subset trigger runs on INSERT and UPDATE |
| **P8-3** | High | Blocked/ignored authors still returned by channel history | RPC + messages SELECT hide those authors; reply previews omitted |
| **P8-4** | High | Attachment files readable across blocks / without history | Storage SELECT checks blocks, VIEW_CHANNEL, and READ_MESSAGE_HISTORY |
| **P8-5** | High | Call roster rows could retarget `conversation_id` | Freeze conversation/user keys |
| **P8-6** | High | Funding notes and Stripe ids readable by every signed-in user | Table SELECT owner-only; public view + realtime uses redacted columns |
| **P8-7** | High | Friend notifications could impersonate titles/actors | Server builds title, link, and actor from profiles |
| **P8-8** | High | `are_users_blocked` / `are_users_ignored` were pair oracles | Public RPCs only answer when the caller is one of the pair |
| **P8-9** | Med | Manage Server could see invites but not revoke them | DELETE allows MANAGE_SERVER; kick/ban drops that member’s invites |
| **P8-10** | Med | Poll options could be rewritten after votes | Options, question, and multi flag frozen after insert |
| **P8-11** | Med | Forwards trusted client author names | Trigger checks source visibility and sets `from` from the author |
| **P8-12** | Med | Sticker delete ignored Manage Emojis | Owner, MANAGE_EMOJIS, or admin |
| **P8-13** | Med | Any member could list server friend invites | SELECT limited to inviter/invitee; INSERT requires friendship |
| **P8-14** | Med | Invite pause was UI-only | BEFORE INSERT rejects paused invites and foreign channels |
| **P8-15** | High | LiveKit disconnect left a ghost voice seat | Don’t treat `stopSession` generation bump as a newer join |
| **P8-16** | Med | Leave during join wrote the voice seat back | Stale `saveVoiceState` deletes that channel row; reconcile honors tombstones |
| **P8-17** | High | One block anywhere in a group DM blocked the call token | Group tokens no longer 403 on blocks; client mutes |
| **P8-18** | High | Mid-call inbound block stayed one-way | Call session rescans inbound blocks and mutes/hangs up |
| **P8-19** | High | Call invite name came from unsigned broadcast payload | Require sender is a participant; display name from profiles |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX)
- **Google link confirm** still cookie + RPC window (auth redesign)
- **LiveKit SPEAK mid-call JWT** still needs rejoin
- **Audit log client insert** — managers can still write rows; server-side audit triggers deferred
- **Reports owner username check** — deferred (fixed owner id needs a product decision)
- **Unsigned call hangup broadcasts** — names and membership are checked; a participant can still spoof another participant’s `from` until signaling is stored server-side

### Remaining limitations
- Year-long legacy attachment signed URLs remain valid until expiry
- Call control messages are still Realtime broadcasts, not authenticated events
- Audit rows remain client-written for managers
