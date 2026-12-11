# Cursor Status

**Last updated:** 2026-12-10 (Pass 10 access control, visibility, invites, and voice roster)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

Unauthenticated browser visits redirect to `/login` with a safe `next` and the sign-in form renders, including a mobile viewport. Signed-in messenger flows were not exercised in this session because the browser had no account session.

## Pass 10

Fresh hunt after Pass 9 (`29400bb`, plus `51466b2`). Migrations `20261210140000_pass10_access_control`, `20261210150000_pass10_followup_visibility`, and `20261210151000_pass10_thread_realtime_columns`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P10-1** | High | Joining a public server, creating a server, and invite joins failed because default role assignment could not set frozen `role_id` | Membership updates may fill a null `role_id` once with that server’s default role |
| **P10-2** | High | Authenticated and anonymous clients could write `funding_contributions_public`, bypassing owner-only contribution RLS | Revoked INSERT, UPDATE, DELETE, and TRUNCATE on the public view |
| **P10-3** | High | Any signed-in user could attach files to another user’s report, and report storage paths were not bound to the report or comment folder | Attachment rows and uploads must belong to the report author, reports owner, or the comment author, and stay inside that folder |
| **P10-4** | Med | Message inserts could set `created_at` / `edited_at`, and server messages could be inserted already pinned without MANAGE_MESSAGES | Inserts stamp `created_at`, clear `edited_at`, and reject unauthorized pins; DM inserts cannot start pinned |
| **P10-5** | Med | `get_channel_messages` returned nothing without READ_MESSAGE_HISTORY, hiding last-minute messages that SELECT already allows | History-limited loads return the last minute and hide older reply parents |
| **P10-6** | Med | `get_mutual_friends` still listed mutual friends across a block between the viewer and the profile | Mutual friends return nothing when either side has blocked the other |
| **P10-7** | High | Re-banning a user whose expired ban row remained failed, and expired bans still appeared as active | Moderators can update bans, keys stay frozen, active re-bans reapply effects, and the ban list hides expired rows |
| **P10-8** | High | DM conversation insert could assign another user’s `owner_id`, and the first participant seat was open on an empty conversation | Owner must be the caller or null, and the first seat must belong to that owner |
| **P10-9** | Med | DM participant insert counted seats globally instead of within the conversation | Participant count is scoped to the target conversation |
| **P10-10** | High | Channel realtime INSERT painted the raw payload when the follow-up read could not see the row | Incoming channel messages are shown only after a readable reload |
| **P10-11** | Med | Thread names copied starter message text and stayed readable after the viewer blocked the author or lost history access | Thread lists come from `list_channel_threads`, which replaces hidden starter names with “Thread”; direct SELECT of thread rows is revoked |
| **P10-12** | High | Members with CREATE_INVITES could not read the existing permanent invite, so Invite People and settings tried to insert a second permanent invite and failed | CREATE_INVITES members can view that server’s invites |
| **P10-13** | Med | Channel, category, role, and member-role changes were not published, so permission changes left stale channels and roles on screen | Those tables are in the realtime publication with full replica identity |
| **P10-14** | Med | Forwards could cite a source the sender could no longer read, including blocked or ignored authors and history-limited messages | Forward sources must currently be visible to the sender |
| **P10-15** | Med | Missed-call notices could still be written into a 1:1 DM across an ignore | 1:1 missed-call inserts reject blocks and ignores |
| **P10-16** | High | 1:1 LiveKit tokens ignored either-side ignores, unlike the block check | Token minting refuses 1:1 calls when either user ignored the other |
| **P10-17** | Med | Voice roster broadcasts were applied as truth, so a member could spoof another user’s seat until the next reload | Roster upserts and removals are confirmed against `voice_states` before the UI changes |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX).
- **Google link confirm** still cookie + RPC window (auth redesign).
- **LiveKit SPEAK mid-call JWT** still needs rejoin.
- **Audit log client insert** — managers can still write rows; server-side audit triggers deferred.
- **Reports owner username check** — deferred (fixed owner id needs a product decision).
- **Unsigned call hangup broadcasts** — names and membership are checked; a participant can still spoof another participant’s `from` until signaling is stored server-side.
- **Invite pause** remains owner-only, matching the settings UI.
- **Private channel activity** shows the server name instead of the channel name for every friend, including members who can view that channel.
- **Profiles stay readable** to signed-in users, including status. The UI hides presence of people who blocked the viewer.
- **Search** still filters messages already loaded in the open channel or DM.
- **Legacy `role_id` updates** stay frozen after the default fill. Real roles live in `member_roles`.
- **Group calls** stay joinable when a participant is blocked or ignored; those peers are muted in the client.

### Remaining limitations
- Year-long legacy attachment signed URLs issued before Pass 9 remain valid until expiry.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Audit rows remain client-written for managers.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.
- Channel managers with MANAGE_CHANNELS can still read channels they cannot view, so they can manage them.
