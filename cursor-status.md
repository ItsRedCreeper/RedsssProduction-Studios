# Cursor Status

**Last updated:** 2026-12-10 (Pass 11: timeouts, activity privacy, and forward targets)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login`, and `/messenger/discover` respond. Unauthenticated visits to the main app routes redirect to `/login` with a safe `next`, and the sign-in form renders, including a 390px mobile viewport. Signed-in messenger flows were not exercised in this session because the browser had no account session.

## Pass 11

Fresh hunt after Pass 10 (`9fd055c`, plus `66f7ab0`). Migrations `20261210160000_pass11_access_control`, `20261210161000_pass11_activity_writes`, and `20261210162000_pass11_forward_channels_grant`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P11-1** | High | Members with TIMEOUT_MEMBERS could not set or clear timeouts unless they also had MANAGE_NICKNAMES, because membership updates were limited to nickname editors | Timeout moderators and administrators can update membership rows; nickname changes still require the matching nickname permission |
| **P11-2** | Med | Timed-out members could still edit message content, add reactions, vote on polls, and rename threads | Those writes are rejected while the member is timed out |
| **P11-3** | High | Friend activity could show a channel name to a server member who cannot view that channel | Activity reads replace that channel name with the server name and drop the channel id |
| **P11-4** | High | Clients could mark private-server activity as public, and could publish a channel name they cannot view | `set_user_activity` stores the server’s real visibility and drops channel names the publisher cannot view |
| **P11-5** | High | Clients could insert or update their own activity rows directly and skip the privacy rewrite | Direct INSERT and UPDATE on `user_activity` are revoked; writes go through `set_user_activity` |
| **P11-6** | Med | Forward listed only the open server’s channels, and none when forwarding from a DM, so messages could not be forwarded to other servers or from DMs to channels | Forward loads text channels the user can send in, across servers |
| **P11-7** | Med | The forward picker still listed blocked or ignored 1:1 conversations | Forward uses the same visible DM list as the sidebar |
| **P11-8** | Med | An older channel reload could finish after a newer one and put stale channel visibility back on screen | Channel reloads ignore responses that are no longer the latest |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX).
- **Google link confirm** still cookie + RPC window (auth redesign).
- **LiveKit SPEAK mid-call JWT** still needs rejoin.
- **Audit log client insert** — managers can still write rows; server-side audit triggers deferred.
- **Reports owner username check** — deferred (fixed owner id needs a product decision).
- **Unsigned call hangup broadcasts** — names and membership are checked; a participant can still spoof another participant’s `from` until signaling is stored server-side.
- **Invite pause** remains owner-only, matching the settings UI.
- **Private channel activity** still shows the server name instead of the channel name for channels hidden from @everyone, including friends who can view that channel. Those names are replaced before they are stored.
- **Search** still filters messages already loaded in the open channel or DM.
- **Legacy `role_id` updates** stay frozen after the default fill. Real roles live in `member_roles`.
- **Group calls** stay joinable when a participant is blocked or ignored; those peers are muted in the client.
- **Profile identity stays readable** to signed-in users so username and avatar still load for shared servers and DMs. Presence is served separately and hidden across a block.
- **Public funding contributions** stay visible as recent donor name and amount on the funding page.
- **Authors may delete their own messages** after losing channel access. That removes their own content and does not expose it.
- **Voice rosters still show ignored users.** Ignore hides messages and activity; channel occupancy stays visible so the voice list stays accurate.
- **Channel managers with MANAGE_CHANNELS** can still read channels they cannot view, so they can manage them.

### Remaining limitations
- Year-long legacy attachment signed URLs issued before Pass 9 remain valid until expiry.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Audit rows remain client-written for managers.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.
- Friend activity updates arrive by the presence poll after the raw row is no longer readable to friends.
- Member and friend presence still refresh from the presence poll after status columns left realtime payloads.
- A pasted attachment path can still be opened by someone who can already see the uploader, when that path is copied into a message they can read. Blocked and ignored uploaders stay hidden.
- Table TRUNCATE grants remain on messaging tables, but the client API does not expose TRUNCATE.
- Timeout audit rows still require MANAGE_SERVER, so a timeout moderator without that permission cannot write the audit entry.

## Pass 10

Fresh hunt after Pass 9 (`29400bb`, plus `51466b2`). Migrations `20261210140000_pass10_access_control`, `20261210150000_pass10_followup_visibility`, `20261210151000_pass10_thread_realtime_columns`, `20261210153000_pass10_activity_privacy`, `20261210154000_pass10_permission_followup`, and `20261210155000_pass10_presence_privacy`.

Pass 10 closed membership join failure, writable public funding view, report attachment ownership, message timestamp and pin forgery, history-limited channel loads, mutual friends across blocks, expired bans, DM owner and first-seat hijack, participant count scoping, realtime message fallback leak, thread name leaks, CREATE_INVITES invite reads, unpublished permission tables, forward source visibility, missed-call ignore gap, 1:1 LiveKit ignore gap, spoofable voice roster broadcasts, voice seat and LiveKit race, second incoming call replacement during invite lookup, friend activity field leak, failed role refresh wiping permissions, blocked or ignored attachment re-reads, preview channels hidden from @everyone, public private-server emoji and icon files, oEmbed DNS rebinding, and presence readable by blocked users.
