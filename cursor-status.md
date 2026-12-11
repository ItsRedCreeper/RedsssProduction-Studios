# Cursor Status

**Last updated:** 2026-12-10 (Pass 9 access control, visibility, voice, and DM gates)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

Unauthenticated browser visits redirect to `/login` with a safe `next` and the sign-in form renders. Signed-in messenger flows were not exercised in this session because the browser had no account session.

## Pass 9

Fresh hunt after Pass 8 (`7b1a6d6` + `4ef7c86`). Migrations `20261210110000_pass9_access_control`, `20261210120000_pass9_followup_visibility`, and `20261210123000_pass9_preview_category_overrides`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P9-1** | High | Category names and overrides were readable by every server member | SELECT limited to owners, managers, or members who can view a channel in that category |
| **P9-2** | High | MANAGE_CHANNELS could not create, rename, or delete categories | Category writes allow MANAGE_CHANNELS, ADMINISTRATOR, or owner |
| **P9-3** | High | MANAGE_SERVER overview saves failed because server UPDATE was owner-only | Managers with MANAGE_SERVER or ADMINISTRATOR can update servers; invite pause stays owner-only |
| **P9-4** | High | Friend decline/remove notifications could be forged without a relationship | `create_notification` requires a real pending or accepted friendship; client notifies before deleting the row |
| **P9-5** | Med | `@everyone` and `@here` did not create mention notifications | Notify members who can VIEW_CHANNEL; `@here` only recently seen online/idle/dnd members; skip blocks, ignores, and duplicates |
| **P9-6** | High | One block anywhere in a group DM blocked sends for everyone | Group inserts stay writable when another participant is blocked; 1:1 still blocks sends and also rejects ignores |
| **P9-7** | High | Ignored authors were still returned in DM history | DM SELECT hides authors the viewer ignored |
| **P9-8** | Med | DM pins failed for participants who were not the author | Participants can update pin state only; other fields stay author-only |
| **P9-9** | High | Group DM adds did not require friendship or reject ignored users | Adds require accepted friendship and reject ignored users |
| **P9-10** | High | Voice seats could target text channels or a mismatched server | Seats must be voice channels; `server_id` is taken from the channel |
| **P9-11** | Med | Thread replies consumed channel history pages | Channel pages load only `thread_id IS NULL`; open threads load their own replies |
| **P9-12** | Med | Unread counts ignored READ_MESSAGE_HISTORY | Without history, unread only counts messages from the last minute |
| **P9-13** | Med | Unanswered 1:1 calls never stored a missed-call message | Timeout writes through `insert_missed_call_dm`, which rebuilds names and checks 1:1 blocks |
| **P9-14** | Med | Sticker uploads targeted a missing bucket and invalid folder | Uploads go to `server-emojis` under the server sticker folder |
| **P9-15** | High | oEmbed fetch followed redirects and DNS to private addresses | Resolve hosts, reject private IPv4/IPv6, and follow redirects manually |
| **P9-16** | High | Stored attachment signed URLs could be copied into another channel and fetched until expiry | Strip signatures, reject paths the sender cannot access, re-sign on read, and do not fall back to the stored token |
| **P9-17** | Med | Friend activity published private channel names | Private channel names are replaced with the server name |
| **P9-18** | Med | Public preview history returned blocked or ignored authors and thread replies | Preview history hides those authors and thread replies |
| **P9-19** | Med | Member lists and DM sidebar showed presence of people who blocked the viewer | Presence, typing, and captions render offline for inbound blocks |
| **P9-20** | Med | Mutual servers were listed across blocks | `get_mutual_servers` returns nothing when either side has blocked the other |
| **P9-21** | Med | Reactions and poll votes from blocked or ignored users stayed visible | SELECT and channel history omit those reactors and voters |
| **P9-22** | High | Timeout mid-call removed the roster seat but left LiveKit connected | Timeout clears the seat, rejects new seats, and the client leaves voice |
| **P9-23** | Med | Direct DM URLs and last-path recall skipped block and ignore gates | Opening a 1:1 DM redirects away when blocked, ignored, or blocked by the other person |
| **P9-24** | Med | Ignored friends still appeared with presence, Message, and Call | Ignored friends are hidden from Online and All lists |
| **P9-25** | Med | A second incoming call replaced the ringing modal and left the first caller ringing | A different conversation is declined while a call is already ringing |
| **P9-26** | Med | Public preview returned category permission overrides | Preview categories redact `permission_overrides` |
| **P9-27** | Med | Ignored DM attachments stayed readable through storage | DM attachment reads hide files uploaded by ignored users |
| **P9-28** | Med | Forwarded attachments would fail after signatures were stripped | Storage SELECT allows a file when it is attached to a message the viewer can already read |
| **P9-29** | Med | Timed-out members could still start a voice join before the seat write failed | Join and session restore refuse an active timeout before LiveKit starts |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX). Blocked and ignored authors are now hidden.
- **Google link confirm** still cookie + RPC window (auth redesign)
- **LiveKit SPEAK mid-call JWT** still needs rejoin
- **Audit log client insert** — managers can still write rows; server-side audit triggers deferred
- **Reports owner username check** — deferred (fixed owner id needs a product decision)
- **Unsigned call hangup broadcasts** — names and membership are checked; a participant can still spoof another participant’s `from` until signaling is stored server-side
- **Invite pause** remains owner-only, matching the settings UI
- **Private channel activity** shows the server name instead of the channel name for every friend, including members who can view that channel

### Remaining limitations
- Year-long legacy attachment signed URLs issued before this pass remain valid until expiry
- Call control messages are still Realtime broadcasts, not authenticated events
- Audit rows remain client-written for managers
- Signed-in messenger, voice, and call flows still need a logged-in browser pass
