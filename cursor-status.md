# Cursor Status

**Last updated:** 2027-01-01 (Pass 36 in progress)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login`, and `/messenger/discover` all respond 200 after redirect to login. Unauthenticated `/api/oembed`, `/api/media-search`, `POST /api/livekit/token`, and `POST /api/livekit/disconnect` return 401. `/api/server-asset` and `/api/profile-asset` without `src` return 400. Login page renders. `npx tsc --noEmit` passes.

## Pass 36

Fresh full-site hunt after Pass 35 (`daf0884`). Parallel audits use the default model only. Hunt is in progress.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P36-1** | High | Quality-restart pending flags survived leave and rejoin | Leave and teardown clear camera/screen start and quality pending flags |
| **P36-2** | Med | Call screen-quality restart dropped sharing state and `screen_on` | Calls keep share state and `screen_on` while a screen-quality restart is pending |
| **P36-3** | Med | Camera-quality restart dropped `cameraOn`, so later media writes cleared `camera_on` | Camera stays on while a camera-quality restart is pending |
| **P36-4** | Med | Voice screen-quality restart could persist `screen_on: false` from a null stream | Sharing state is restored before persist, and `screen_on` follows the live share or pending restart |
| **P36-5** | Med | Video-call join started the camera and never persisted `camera_on` | A successful video join writes `camera_on` after the call connection is current |
| **P36-6** | Med | Call media-flag writes could still land on a newer session | A stale call flag write rewrites `camera_on` / `screen_on` from the live session |
| **P36-7** | Med | Missing-seat heartbeat rewrite ignored camera-quality pending and Speak lock | The rewrite uses the same camera/screen expressions as the normal heartbeat |
| **P36-8** | Low | Unplugging a saved mic or speaker overwrote the stored device pick | A missing saved device stays stored, and a fallback is written only when nothing was saved |
| **P36-9** | Low | Call unmute while deafened left deafen on | Call unmute also clears deafen, matching voice |
| **P36-10** | High | Reconnect recover was cancelled by the server-list reload | Reconnect server reloads stay silent, so recover owns gap-fill and the timeline does not restart first-page loading |
| **P36-11** | High | Category create and rename lost to an in-flight catalog reload | Those writes bump the catalog apply generation and refresh the chrome snapshot |
| **P36-12** | High | A failed catalog reload restored a stale chrome snapshot after local channel writes | Create, save, and duplicate write the live catalog into the chrome snapshot |
| **P36-13** | Med | Live edits and pins could snap back after reply-parent stubbing | After stubbing, every already-loaded live row re-merges with `keepNewerEdit` |
| **P36-14** | Med | Report attachment delete could remove the file and still report success | The row deletes first and must return, then storage is removed |
| **P36-15** | Med | Report delete could skip storage cleanup after a failed attachment read | Delete fails when the attachment query errors, and storage cleanup failures surface |
| **P36-16** | Med | Report attachment `created_at` was still client-writable | Insert stamps `created_at`, updates freeze it, and clients can no longer write that column |
| **P36-17** | Med | Online funding notes were collected, then dropped | Checkout and PaymentIntent metadata notes persist on the contribution |
| **P36-18** | Med | A single-choice poll could keep two votes from the same user | The vote trigger locks the poll row before replacing the user's other option |
| **P36-19** | Low | Failed channel and DM sends left uploaded attachments in storage | Insert failure, abort, and upload failure remove the just-uploaded paths |
| **P36-20** | Low | Report detail still loaded when attachment signing failed | Detail load fails when signing fails or a path cannot be signed |
| **P36-21** | Low | Comment deletes could orphan report attachment files | Comment delete removes the comment's `report-attachments` objects |
| **P36-22** | High | Voice chat could not create or open threads | Voice chat uses the same Create Thread / Open Thread handler as text channels |
| **P36-23** | High | Pin jump to a voice thread reply never opened the thread | Voice jumps open the reply's thread before paging |
| **P36-24** | High | Jumping to an off-page thread starter could fail | The thread is marked loaded only after the starter fetch finishes, and jumps re-run when the starter arrives |
| **P36-25** | High | Older thread pages could stub live reply quotes as deleted | Older thread pages retry parent reads and stub deleted quotes only after a successful read |
| **P36-26** | High | Opening a thread cleared inbox rows before the thread loaded | Thread mark-read waits until that thread's messages load successfully |
| **P36-27** | Med | Role preview could not open threads from starters | View-as keeps Open Thread on existing starters and still hides Create Thread |
| **P36-28** | Med | Threads could not be archived, unarchived, or renamed in the UI | The thread creator and Manage Messages can rename, archive, and unarchive from the thread header |
| **P36-29** | High | Mini thread remount unlocked an in-flight send | Post-remount `?thread=` restore keeps the module-level send lock and does not treat that restore as a chat switch |
| **P36-30** | High | Remounted mini dropped a failed or aborted send | When an in-flight mini send settles unsuccessfully, the live composer reapplies the cached draft, files, and reply if it is still empty |
| **P36-31** | High | A successful mini send could leave a remounted composer stuck on Sending | Success deletes the in-flight send before notifying the cache |
| **P36-32** | High | Opening full messenger during a mini send could duplicate the message | The page shell honors the same in-flight send lock as mini |
| **P36-33** | Med | Late GIF/sticker picks after mini remount used a stale shell snapshot | Late picks merge into the live mini cache, and scope restore reads that cache |
| **P36-34** | Med | A failed send after leaving the chat dropped the reply target | Failed sends write `replyTo` / `replyPing` back onto the send scope, including after a chat switch |
| **P36-35** | Med | Reply on a main-channel thread hit leaked onto the main composer | Opening a thread for reply stashes the target on the thread scope and applies it after that composer is active |
| **P36-36** | Med | Mini cache notify relocked Sending on the wrong chat | Sending stays locked only while the open composer matches the in-flight scope |
| **P36-37** | Low | DM Reply did not reset the ping toggle | Starting a DM reply turns ping back on, matching channel reply |
| **P36-38** | High | Minimized mini kept overlay traps and Escape handlers alive | Focus traps drop Tab and inert while their tree is hidden, and Escape skips handlers registered from a hidden mini root |
| **P36-39** | High | Failed presence reads rewrote your profile as Invisible | Profile cards, Edit Profile, and open-card refreshes keep the last good presence when `get_profile_presence` fails |
| **P36-40** | Med | Big profile save copied auto-idle into manual status | Status saves pass `manualStatus` through, and the picker stores that instead of effective Idle |
| **P36-41** | High | Portaled status and device menus sat outside the active focus trap | Those menus take a nested trap, so Tab stays in the open popover |
| **P36-42** | Med | StatusPicker always portaled to `document.body` | The picker portals into the same mini root as its profile and uses contained coordinates |
| **P36-43** | Med | Covering dialogs still skipped site-navbar `inert` | Header skip uses the covering overlay shell, so full-viewport dialogs inert the navbar |
| **P36-44** | Med | Mini profile cards clamped in viewport coordinates | Contained cards clamp and cap height against the mini panel |
| **P36-45** | Med | Big profile, edit profile, and media lightbox focused the dismiss backdrop first | Focus traps skip inset-0 dismiss buttons when choosing the first Tab stop |
| **P36-46** | High | Server Settings stayed two-column on phones | Phones get a full-width section list, then the section with Back; Roles stack and channel fields go full width |
| **P36-47** | High | The message action bar overflowed the phone chat column | Quick reactions hide below `sm`; Add Reaction stays available |
| **P36-48** | Med | A saved max-width channel sidebar could crush tablet chat | Sidebar display width clamps to the viewport minus the rail and a minimum chat column |
| **P36-49** | Low | The signed-in Home navbar overflowed around 320px | The site title hides on the narrowest phones so Sign out stays reachable |
| **P36-50** | High | `@everyone` / `@here` after `|` or `]` in a URL survived strip and rendered as chips | Client and SQL URL holding stop at the same `|` / `]` ends as the renderer |
| **P36-51** | High | SQL mention boundaries ignored combining marks the client treats as word characters | `mention_char_is_word` now treats the full Unicode mark set as word characters |
| **P36-52** | High | Channel override reads failed open to an empty map | Channel override reads fail closed, and create/edit callers refuse to apply a channel without a successful map read |
| **P36-53** | High | Role writes applied a stale roles snapshot | Create, save, move, and delete re-read the live role catalog after the write |
| **P36-54** | Med | The 60-second timeout option lasted 1 minute | The first timeout option is labeled 1 minute, matching the minute-based duration |
| **P36-55** | Med | Failed AutoMod reloads wiped the live rule catalog | AutoMod reads keep the previous rules when the query fails |
| **P36-56** | Med | Sticker and AutoMod reloads could apply after a server switch | Settings reloads apply only for the server and request that started them |
| **P36-57** | High | Spoilered markdown links still unfurled the hidden destination | Masked-link destinations are not treated as a second visible bare URL, and labels may contain `]` |
| **P36-58** | High | Spoiler labels that contain `]` leaked the destination in copy, search, and previews | Client and SQL redaction parse masked links the same way as the renderer |
| **P36-59** | Low | Spoilered Wikipedia links left a stray `)` in notification previews | Preview SQL consumes balanced destination parentheses |
| **P36-60** | High | Dirty role saves could overwrite a concurrent edit after a live reload | Saves compare the live role to the snapshot the editor started from, and a conflict rebases the draft |
| **P36-61** | High | Channel member lists inferred View from redacted overwrite maps | The roster loads `list_channel_viewers`, which uses live View permission checks |
| **P36-62** | Med | Member-join realtime cleared an active timeout until the next poll | Join handling refreshes timeouts through `get_server_member_timeouts` |
| **P36-63** | High | A stuck `processing` password-reset row locked the account and disappeared from the owner queue | Claim and list recover stale processing rows after a 2-minute lease, and generate reopens on every post-claim failure |
| **P36-64** | Med | The owner password panel hid the request list while an error was showing | The list stays visible under the error banner, and a successful refresh clears the error |
| **P36-65** | Med | Generate preferred a client Bearer token over the cookie session | Generate uses the cookie session token after `getUser()`, and retries that token on Edge 401/403 |
| **P36-66** | Med | Username password resets could not be finished at email-only sign-in | Sign-in accepts a username and resolves the account email on the server |
| **P36-67** | Low | `generate-temp-password` crashed on a JSON `null` body | The Edge Function rejects null, arrays, and non-objects with 400 |
| **P36-68** | High | Join and restore could leave an unmuted speaker with no published mic | After Speak unlock, join and restore reapply the current mute state so an unmuted mic actually publishes |
| **P36-69** | High | Voice token mint returned 403 even when the re-read seat was fresh | A fresh re-read seat continues to mint; drop and 403 stay only for a missing or stale seat |
| **P36-70** | Med | Speak, CONNECT, and VIEW wakes died after a realtime channel error | The permission wake channel remounts on `CHANNEL_ERROR` / `TIMED_OUT` and immediately rechecks permissions |
| **P36-71** | High | Synced channel moves could rewrite overwrites without Manage Permissions | Inherit rewrite is allowed only when the new map equals the old category map |
| **P36-72** | High | Match/Reset could be done with a direct channel update using only Manage Channel | Same-category sync still needs Manage Permissions; Manage Channel-only inherit copies require a category change |
| **P36-73** | Med | Duplicate Channel shifted sibling positions before the copy existed and did not roll back | Duplicate restores sibling positions if the copy is not created |
| **P36-74** | Med | Duplicate Channel used a stale channel snapshot | Duplicate re-reads the live channel and aborts on category, sync, or overwrite drift |
| **P36-75** | Med | Settings Create Channel reported failure after a successful insert | A successful insert stays successful even if the override re-read fails |
| **P36-76** | High | Other-tab logout could be undone because session recovery cleared the shared sign-out flag | The flag stays until a real new login, and session recovery or `SIGNED_OUT` no longer clears it |
| **P36-77** | High | Google sign-in after logout could leave presence stuck Offline | OAuth landing clears the leftover logout flag, and presence restarts when that flag is removed |
| **P36-78** | High | Phone mini thread URL changes closed voice chat | Voice and members sheets close only when the channel or conversation path changes |
| **P36-79** | Med | Failed thread loads stalled `?msg=` jumps | Thread loads retry once, then jumps and deep links stop waiting and show the error |
| **P36-80** | Med | Voice unread notification clicks never opened chat | Server unread clicks open the channel with `?chat=1`, which opens voice chat |
| **P36-81** | Low | Thread search extras aborted when both queries failed | Dual query errors stay partial, and the older-thread page scan still runs |
| **P36-82** | High | Moderators could still read a blocked or ignored author's channel message, but legacy attachment signing, preview, and reuse hid the media | Legacy reads, preview signing, and channel reuse use `viewer_can_read_channel_author` |
| **P36-83** | Low | Chat still loaded stored attachment URLs that were not `message-attachments` objects | Only project `message-attachments` paths and `blob:` previews resolve, and the two leftover fake public URLs were cleared |
| **P36-84** | Med | Channel history still hid reactions from authors moderators can read | History reactions use `viewer_can_read_channel_author` |
| **P36-85** | Med | Poll vote reads, votes, and member tallies still hid polls and voters moderators can read | Vote SELECT/INSERT and member tallies use `viewer_can_read_channel_author` |
| **P36-86** | Med | Moderators could not add reactions on messages they can read | Reaction INSERT uses `viewer_can_read_channel_author` |
| **P36-87** | Med | Non-poll messages could store a hidden poll payload that search still matched | Non-poll writes clear `poll`, and search matches poll fields only on poll messages |
| **P36-88** | Med | Pin-notice system rows could carry a poll payload | Client pin notices are allowed only when `poll` is null |
| **P36-89** | Med | Forwarding a poll into a DM dropped the options | DM forwards write the poll question and numbered options into the body |
| **P36-90** | Med | A live poll could stay locked if vote hydration failed | Live poll inserts retry the vote read before leaving the poll locked |
| **P36-91** | Med | Older-page reaction failures left newly paged messages blank | Older channel, thread, preview, and DM pages retry reaction reads and skip merge on persistent failure |
| **P36-92** | Low | The 250-pin cap was client-only | Channel and DM pin writes enforce the 250 cap in the database |
| **P36-93** | High | Granting Administrator to a timed-out member could fail when the actor lacked Timeout Members | Administrator timeout clears skip the timeout-column checks and only clear `timed_out_until` |
| **P36-94** | High | A timed-out rejoin failed when `@everyone` granted Administrator | Join-time Administrator clears use the same bypass, and `@everyone` Administrator also drops leftover carryover |
| **P36-95** | High | Role preview still auto-marked channels and threads read | Channel auto-mark and thread mark-read skip while view-as is active |
| **P36-96** | High | Channel auto-mark could clear unread after a failed timeline load | Auto-mark waits until that channel's messages load successfully |
| **P36-97** | Med | Members could read `user_channel_reads` rows for channels they cannot view | Own read-cursor SELECT, update, and delete now require View Channel |
| **P36-98** | High | Mention and reply notification reads failed with permission denied | `authenticated` can execute `recipient_ignores_author`, which inbox visibility still calls |
| **P36-99** | High | Client `force_reclaim` could kick a live 1:1 peer | Session ensure only reclaims stale seats; ghost seats drop only after LiveKit shows the peer is gone |
| **P36-100** | High | DM Join never reverse-rang a ghost 1:1 seat | Join uses the same leave, LiveKit reclaim, and ring retry as Start, and a one-seat 1:1 keeps Start |
| **P36-101** | High | Declining a recovered ghost ring blocked reverse Start | Decline reclaims a 1:1 seat that is gone from LiveKit so Start can ring again |
| **P36-102** | High | Discover preview could stick on Loading if the poll or reconnect won the first chrome load | Every successful preview chrome apply marks the server loaded, and a definitive poll miss leaves Loading |
| **P36-103** | Med | Preview poll votes skipped retry on first load and the 8s poll | Those tally reads retry once and keep the previous snapshot if both attempts fail |
| **P36-104** | Low | A successful Discover stats refresh could clear a failed list or membership error | Stats refresh clears only stats errors, and list or membership errors stay until those reads succeed |
| **P36-105** | High | Group inbox kept a blocked or ignored author's preview | A null last-message preview clears the sidebar instead of reusing the hidden author's text |
| **P36-106** | Med | First DM history load marked reply quotes deleted when the parent fetch failed | The first DM page uses the same parent retry and stub-after-success path as recover |
| **P36-107** | Med | A failed DM inbox load looked empty and never became ready | Failed inbox loads keep the last good list, retry, and stay unready until a successful load |
| **P36-108** | Med | Group DM history could paint empty before block and ignore lists loaded | Group timelines stay in Checking until those lists are ready |
| **P36-109** | Med | A hidden DM URL could stay on Checking conversation if unhide failed | Unhide requires the updated row, and a still-hidden DM becomes unavailable |
| **P36-110** | Med | 1:1 inbox showed No conversations yet until hide lists loaded | The DM sidebar stays on the loading skeleton until block, ignore, and inbound lists are ready |
| **P36-111** | High | Permanent invites could be minted with expiry or a use cap | Permanent inserts clear those fields, invalid permanent rows are replaced, and a check constraint keeps them unlimited |
| **P36-112** | Med | Friend buttons treated a failed block check as They Blocked You | Block-check errors keep the last relation, hide Add/Accept, and ask the user to retry |
| **P36-113** | Low | Server create could finish with no permanent invite | The permanent invite is minted as soon as owner membership exists, including starter-channel failure paths |
| **P36-114** | Low | Authenticated profile-asset POST returned 500 on a non-multipart body | `formData()` failures return 400 Invalid upload |
| **P36-115** | High | Voice `?thread=` and `?msg=` links reopened chat after Close | The reopen guard treats the already-applied thread and message keys as handled |
| **P36-116** | Med | A later successful thread load never cleared the failed flag | Same-thread retries and successful loads clear `threadLoadFailedFor` |
| **P36-117** | High | Cached starter IDs outlived the 60s history window and failed the thread | History ticks reload the thread list, and an unreadable starter opens the thread without it |
| **P36-118** | Med | Thread open and recover reaction reads skipped retry and chunking | Those reads use the chunked helper, retry once, and keep the previous snapshot on failure |
| **P36-119** | Low | History-limited thread headers always said Thread | Headers show the RPC name, which is already redacted when the starter is unreadable |
| **P36-120** | High | Recover re-merge restored stale pins and deleted-reply quotes | After stubbing, recovered rows win unless the live row is newer, pin-mutated, or arrived during the fetch |
| **P36-121** | High | History apply dropped older pages that landed during reply-parent stubbing | Post-stub merges use the latest timeline and keep already-loaded rows older than the recovered window |
| **P36-122** | High | Recover and history apply could drop a live insert that had not rendered yet | Post-stub applies are functional updates against the pending timeline |
| **P36-123** | High | A silent reconnect server reload wiped the rail on a read error | Silent reload failures keep the last good server list |
| **P36-124** | High | Realtime remount debounce dropped `CHANNEL_ERROR` with no retry | The 5s guard still holds, and one remount is queued when the window ends |
| **P36-125** | Med | Read-cursor gap-fill ran only on realtime remount | Channel and DM read cursors also reload on `reconnectTick` |
| **P36-126** | High | Comment cleanup tripped storage `protect_delete`, so comments and reports with comments could not be deleted | Comment cleanup sets `storage.allow_delete_query` for the transaction before removing the files |
| **P36-127** | High | Attachment rows could point at missing files and brick report detail | Inserts require the stored object, and one unsigned path no longer fails the whole detail load |
| **P36-128** | High | Report-level attachment inserts could claim comment file paths | Report-body paths must stay in the report root and cannot use `/comments/` |
| **P36-129** | High | Edit Channel was right-click only, so touch users could not open topic, slowmode, or duplicate | Channel rows show a tap-visible Edit control, matching category Rename |
| **P36-130** | High | Open voice chat could crush the stage at the 1024px breakpoint | Channel sidebar width reserves the open voice-chat column, and voice-chat width clamps on mount and when chat opens |
| **P36-131** | Med | Phone Server Settings section list had no Close button | The phone section-list header now shows Close |
| **P36-132** | Med | A 320px DM header clipped Pins when In call and Join Call both showed | In call and Join Call become icons below the `sm` breakpoint |
| **P36-133** | Med | 320px Server Settings member rows clipped Nick | Member moderation actions wrap on narrow phones |
| **P36-134** | High | A failed camera-quality restart left camera on with no track | Voice and calls turn camera off and persist `camera_on: false` when the restart ends with no live camera |
| **P36-135** | High | A failed or cancelled screen-quality restart left sharing on | Voice and calls turn sharing off and persist `screen_on: false` when the restart returns no screen track |
| **P36-136** | High | Switching DM calls kept the previous mute and deafen on the new session | `leaveCall` clears mute, deafen, and mute-linked refs with the UI reset |
| **P36-137** | Med | Own Invisible showed as Offline and hid your custom status | Self captions and status labels use `manual_status` and keep your custom text |
| **P36-138** | High | Leaving Invisible left friends with Online and no activity | Invisible skips are not treated as published, and leaving Invisible republishes activity |
| **P36-139** | Med | A failed activity poll cleared live activity captions | Failed `get_user_activities` reads keep the previous activity snapshot |
| **P36-140** | Med | A failed privacy refresh blanked friend and server activity labels | Failed friend, nickname, and membership reads keep the last good privacy context and retry |
| **P36-141** | High | Thread typing appeared as parent-channel typing | Typing rows carry `thread_id`, and parent viewers only see channel-level typing |
| **P36-142** | High | Report delete could not remove attachment files after the report row was gone | Report files are removed through the Storage API while the report still exists, then the row is deleted |
| **P36-143** | High | Comment cleanup SQL-deleted Storage metadata and orphaned the blobs | Comment cleanup no longer deletes `storage.objects` in SQL; report delete removes those files through the Storage API |
| **P36-144** | High | Server delete left icons, emojis, and stickers in Storage | Server delete lists and removes those files while membership policies still apply |
| **P36-145** | Med | Failed emoji or sticker inserts left the uploaded file | A failed catalog insert removes the file that was just uploaded |
| **P36-146** | High | Preview public history painted empty until hide lists loaded | Channel and voice timelines stay loading until block, ignore, and inbound lists are ready |
| **P36-147** | Med | Preview reaction reads skipped retry on first load and the 8s poll | Those reads retry once and keep the last snapshot if both attempts fail |
| **P36-148** | High | A transient first preview chrome miss showed Preview unavailable | First-open transient misses stay on Loading; unavailable is only for a definitive preview miss |
| **P36-149** | High | Moderators could not forward a blocked or ignored author's channel message | Channel forwards use the same Manage Messages read rule as history |
| **P36-150** | High | Moderators could not sign a blocked or ignored uploader's forwarded attachment | Channel forwards can sign those files when the viewer can read the forwarded row |
| **P36-151** | High | SQL reserved usernames still accepted small-cap lookalikes | The SQL skeleton maps the same small-cap letters as the client |
| **P36-152** | High | SQL still allowed U+FFA0 in usernames | Hidden-character checks now reject halfwidth Hangul filler |
| **P36-153** | High | Google avatar URLs skipped GIF byte checks | Google avatars are proxied through the GIF-rejecting fetcher, and later writes must use uploaded profile assets |
| **P36-154** | High | A failed current-profile read cleared the signed-in profile | Profile-row errors keep the last good profile and retry |
| **P36-155** | Med | Profile cards treated a failed profiles read as a missing user | Card opens retry failed reads and keep any already-open card |
| **P36-156** | Med | Mutual friend and server load failures painted empty lists | Failed mutual reads retry and do not publish empty lists |
| **P36-157** | Med | Switching profiles from a mini big profile left the mini panel | Later profile opens keep the current mini root |
| **P36-158** | High | Full messenger never wrote the mini composer cache | Page sends clear the shared cache, and page unmount snapshots drafts, files, and replies |
| **P36-159** | High | Mini overlays were sized to the viewport and clipped inside the panel | Contained mini dialogs size to the panel, Settings stacks from panel width, and Server Settings crop stays in the mini root |
| **P36-160** | High | Mini Escape could bind to host-page focus, so minimize did not pause it | Mini overlay Escape entries bind to the overlay's mini root instead of current focus |
| **P36-161** | High | An open 1:1 stayed readable after the inbound-ignore list updated | A ready inbound-ignore hit locks the 1:1, hides peer messages, and sends the viewer Home |
| **P36-162** | High | Closing Account Settings during Generate dropped the one-time temp password | Generate keeps the revealed password until it is copied or dismissed, and close stays locked while Generate is running |
| **P36-163** | High | Owner self-reset revoked the owner session before the temp password could be kept | A self-reset keeps the current owner session and revokes the others |
| **P36-164** | High | A lost Edge response could reopen an in-flight claim and start a second Generate | Finish and reopen match `claimed_at`, and a leased processing row is not reopened after a lost Edge response |
| **P36-165** | High | Usernames that contain `@` could not sign in | Sign-in falls back to a unique username match when the `@` identifier is not an email |
| **P36-166** | Med | A failed owner-queue refresh showed an empty request list | Failed refreshes keep the last successful list and show only the error |
| **P36-167** | High | Ignore RPC errors ejected open 1:1 DMs | Failed `are_users_ignored` checks keep the last known flag and do not bounce or refuse the chat |
| **P36-168** | High | Inbound-block RPC errors were reported as “This user has blocked you” | DM open, land, and send paths retry `is_blocked_by` and only claim a block after a successful true result |
| **P36-169** | High | A failed first DM history read emptied the chat and stopped | The first DM page retries, keeps any last good timeline, and stays loading until a successful read |
| **P36-170** | Med | A failed first DM reaction read left the open chat blank of reactions | The first DM page retries the reaction read and skips the merge only after both attempts fail |
| **P36-171** | High | A failed timeout load left the server stuck on Loading | Timeout loads retry, keep the last good snapshot, fail closed for self, and still hydrate members |
| **P36-172** | High | A failed channel-viewer load emptied the member list | Viewer loads retry and keep the previous roster instead of publishing an empty set |
| **P36-173** | Med | Typing indicators ignored server and friend nicknames | Typing labels use the server nickname, then the friend nickname, then the username |
| **P36-174** | High | Updating an active ban could purge messages again | Message purge runs only on ban insert or reactivation; active updates still kick membership, voice, and invites |
| **P36-175** | High | Big profiles could lose or inherit the wrong mini root | Profile switches keep the current overlay root, and host opens stay on the host page |
| **P36-176** | High | Phone Server Settings Tab trapping included hidden panes | Focus traps skip hidden, `display: none`, and zero-size nodes, while keeping visible fixed controls |
| **P36-177** | Med | Mini emoji detail cards portaled onto the host page | Emoji hover and detail cards portal into the mini root and clamp against the panel |
| **P36-178** | High | DM auto-mark could clear unread before history loaded | DM auto-mark waits until that conversation's history load succeeds |
| **P36-179** | High | Mark all could delete pings that arrived during the write | Mark-all deletes only notifications at or before the cutoff captured before the write |
| **P36-180** | High | DM mention notify still pinged tokens inside URLs | DM mention scan holds URLs before looking for mention tokens |
| **P36-181** | Med | A failed notification inbox load looked like you were caught up | Failed inbox loads keep the last good list, retry, and stay unready until a successful load |
| **P36-182** | High | Category rename, delete, and permission saves ignored Manage Channel and Manage Permissions denies on the category map | Category writes use the category map, and Settings hides those controls with the same checks |
| **P36-183** | High | Full channel overwrite maps still loaded after a Manage Permissions deny | `list_readable_channel_overrides` returns the full map only for the owner, Administrator, or channel-level Manage Permissions |
| **P36-184** | High | Duplicate Channel left sibling order stale in the sidebar | Duplicate bumps later siblings locally, writes the chrome snapshot, and reloads the catalog |
| **P36-185** | Med | New channels and categories reused colliding positions after deletes | Creates use `max(position) + 1` in the same category or server |
| **P36-186** | High | The permanent invite could be deleted and was not reminted | Settings hides revoke on the permanent invite, SQL rejects those deletes, and a missing permanent invite is reminted |
| **P36-187** | Med | A friend-invite retry could send a second DM | After a successful DM the invite row stays, retries only mark delivery, and an existing invite DM is reused |
| **P36-188** | High | Category delete could keep pre-delete overwrite maps after a failed re-read | The fallback copies the deleted category map onto synced children |
| **P36-189** | Med | Edit Channel overview save could keep pre-move overwrites | Overview save retries the override read and does not reuse the old map after a category change |
| **P36-190** | Med | Role saves were not locked | Role save takes an in-flight lock and the Save button stays disabled while the write is running |
| **P36-191** | Med | Settings bans and invites did not live-reload | Open settings subscribe to `server_bans` and `invites`, remount on channel error, and refetch on online/visible |
| **P36-192** | High | Join Call treated a failed session or seat read as an ended call | Join retries on those read errors and treats the call as ended only after a successful read |
| **P36-193** | High | Accepting a recovered ghost 1:1 ring left the caller seat behind | The 8s Accept timeout leaves, reclaims the ghost seat, and reverse-Starts the same way Join does |
| **P36-194** | High | Ghost reclaim treated a LiveKit list failure as a missing peer | Reclaim returns empty only when the room is gone, and LiveKit errors leave the seats alone |
| **P36-195** | High | Ring timeout could write a missed call and delete a just-answered call | Seat writes lock the call session, and the missed-call RPC rechecks for a fresh callee seat before teardown |
| **P36-196** | Low | The 250-pin cap could be skipped by inserting a pinned channel message | Channel inserts lock the channel and enforce the same 250-pin cap as pin updates |
| **P36-197** | Med | Pinning a thread reply posted the notice in the parent channel | Thread pin notices keep the reply `thread_id` and use thread wording |
| **P36-198** | Med | Search extras could drop reactions on a large or failed read | Search-extra reactions load in chunks, retry once, and keep the previous snapshot if both attempts fail |
| **P36-199** | Low | Copy Text on a poll copied only the question | Poll Copy Text includes the question and the option list |
| **P36-200** | Med | Poll-option custom emoji could fail to resolve off-catalog | Emoji resolve also collects ids from poll questions and options |
| **P36-201** | High | Spoilered markdown-link labels leaked in copy, search, and previews | Client and SQL redaction replace the whole spoilered link with `Spoiler` |
| **P36-202** | High | URLs inside spoilered markdown-link labels still unfurled | Every URL inside a spoilered masked link is marked spoilered |
| **P36-203** | High | `||` inside code in a masked-link label still exposed the destination | Redaction and embeds treat the link as spoilered the same way the renderer does |
| **P36-204** | Med | Bold, italic, underline, and strikethrough closed inside inline code | Wrapper closers skip fenced and inline code spans |
| **P36-205** | High | Angle-bracket URLs that contain `|` broke embeds, strip, and mention holding | Hold, strip, notify, and suppress `<https://...>` as one span through `>` |
| **P36-206** | Med | Visible links whose labels contain the word Spoiler lost their destination | Destinations hide only for labels that originally contained `||` |
| **P36-207** | High | `@everyone` / `@here` after `>` in a rendered URL still notified and stripped | Client and SQL mention URL holding keep `>` inside the URL, matching the renderer |
| **P36-208** | High | Ordinary members never loaded AutoMod rules, so client AutoMod never ran | Members keep the keyword list hidden and pre-check through a hit-only RPC |
| **P36-209** | Med | Poll create skipped the client AutoMod check | Poll create runs the same AutoMod check on the question and options before insert |
| **P36-210** | High | Call reclaim deleted fresh seats that had not joined LiveKit yet | Reclaim leaves a seat alone during the join grace window, even if LiveKit has not listed it yet |
| **P36-211** | High | Call reclaim deleted the session when the remaining-seat read failed | A failed remaining-seat read returns 500 and leaves the session row |
| **P36-212** | Med | GIF Load more never ended after the offset 4999 clamp | `hasMore` is false once the next offset would pass Giphy's 4999 window |
| **P36-213** | High | Role reloads skipped timeout refresh after Administrator grants cleared a timeout | Role reloads and settings role writes re-read `get_server_member_timeouts` with the same stamp guards as the timeout poll |
| **P36-214** | High | Member-join timeout reads failed open to not timed out | Join handling retries the timeout read and keeps the previous timeout until a successful snapshot arrives |
| **P36-215** | High | Voice restore could reseat next to a blocked occupant | Restore runs the same fail-closed block check as join and deletes the leftover seat on error or a block |
| **P36-216** | High | Same-channel rejoin was ignored during unexpected disconnect teardown | Disconnect clears the live connection immediately, and join waits for teardown before treating the channel as already joined |
| **P36-217** | High | Call token mint still 403ed without re-reading the seat | Call mint re-reads the session and seat, and drops only when the second read is still missing or stale |
| **P36-218** | High | LiveKit disconnect dropped the identity when the seat read failed | A failed seat read returns 503 and does not drop; drop happens only after a successful missing or stale read |
| **P36-219** | High | Composer remount without a chat switch dropped custom emoji chips | Unmount writes the expanded draft back into parent state so chips rebuild |
| **P36-220** | High | Chat switch during a send wait dropped a completed GIF, sticker, or file pick | Unsent restore merges live scope files with the lock snapshot |
| **P36-221** | High | A silent Friends panel refresh during the first load could leave the panel on Loading friends | The latest refresh generation always clears loading, including silent refreshes |
| **P36-222** | High | Same-category sync writes could mark a channel synced without copying the live category overwrite map | Channel updates copy the category map whenever the channel stays synced, and readable override lists return that live map |
| **P36-223** | High | A second voice unread notification click did nothing after chat was closed on the same `?chat=1` URL | Voice chat treats `?chat=1` as a one-shot open signal and drops it after the visit is handled |

## Pass 35

Pass 35 closed at `daf0884` with 191 fixes, 40 commits, and 15 migrations. Fresh full-site hunt after Pass 34 (`b4320b2`). Parallel audits used the default model only.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P35-1** | High | Reconnect recover could apply a stale coalesced history page | Recover history loads skip in-flight coalesce and fetch a fresh page |
| **P35-2** | High | Live channel, DM, and thread recover only reloaded the latest 50 rows | Recover pages until it overlaps loaded history and refreshes `hasMore`, reactions, and poll votes |
| **P35-3** | High | Block, ignore, and inbound-block stores never remounted or gap-filled after a channel error | Those stores remount on `CHANNEL_ERROR` / `TIMED_OUT` and refetch on online / visible |
| **P35-4** | Med | Channel and DM INSERT reaction hydrates could revive a deleted reaction | INSERT hydrates stamp fetch start and merge with `mergeReactionSnapshot` |
| **P35-5** | Med | Recover could finish before remounted channels were `SUBSCRIBED` | Remounted channels run recover again on `SUBSCRIBED` |
| **P35-6** | Med | Recover skipped reactions and deleted-parent stubs on the table fallback path | Recover always stubs deleted parents and reloads reactions for recovered and still-loaded ids |
| **P35-7** | Med | Reports live channel never remounted or gap-filled | Reports remount on channel error and refetch the list and open detail on error, online, and visible |
| **P35-8** | Low | Friends, settings roles, Discover, profile cards, nicknames, and Home online never remounted or gap-filled | Those subscriptions remount on channel error and refetch on error, online, and visible |
| **P35-9** | High | Closing and reopening mini during send could duplicate the message | Mini keeps a module-level in-flight send and does not restore that snapshot as an unsent draft |
| **P35-10** | Med | Close/reopen during a GIF or sticker pick could drop the file | Late picks write the live mini cache and the remounted shell reapplies it |
| **P35-11** | Med | Closing mini dropped the open channel thread | Mini persists `?thread=` and restores the thread pane on reopen |
| **P35-12** | Med | Closing mini dropped the reply target | Mini caches `replyTo` / `replyPing` with the draft and restores them |
| **P35-13** | Med | Mini profile overlays still covered the host page | Big profile, edit, crop, Block, and Ignore portal into the mini root |
| **P35-14** | Med | Minimized mini could keep publishing messenger activity | Messenger activity pauses while mini is minimized |
| **P35-15** | Critical | PostgREST pre-request hook was not executable by `anon` or `authenticated` | Restored `EXECUTE` on `private.enforce_confirmed_google_link()` for those roles |
| **P35-16** | Med | Voice camera-quality restart could write `camera_on` onto a newer session | Camera-quality restarts use the same session/op/gen guard as screen quality, and media-flag writes stay bound to the starting session |
| **P35-17** | Med | Screen-quality restart raced the share toggle | Share toggles ignore clicks while a screen-quality restart is in flight |
| **P35-18** | Med | Overlapping quality changes could leave capture on the old preset | Quality restarts serialize and reapply the latest selected preset before clearing pending |
| **P35-19** | Med | Voice and call kept separate device and quality prefs | Device and quality prefs share one store across voice and call |
| **P35-20** | Med | Unmute still worked after mic permission loss | Unmute stays blocked until a live local mic track returns |
| **P35-21** | Med | Camera/screen flags could persist on after Speak revoke | On-flags persist only while Speak is allowed and the same session still has the live track |
| **P35-22** | High | Reserved usernames still accepted default-ignorable lookalikes | Reserved matching strips the full default-ignorable set before comparing |
| **P35-23** | High | Profile GIF blocking still trusted name and MIME instead of file bytes | Profile uploads sniff magic bytes, the bucket is private, and reads go through a GIF-rejecting proxy |
| **P35-24** | Med | Friends list could paint raw Invisible/online presence from profile realtime | Friends presence now comes from the redacted presence feed |
| **P35-25** | Med | Reserved names still allowed homoglyphs and internal spacing | Reserved matching uses a confusable skeleton and collapsed whitespace, and tabs/newlines are rejected |
| **P35-26** | Med | Member and voice-chat sheets inerted the still-visible site navbar | Focus traps skip the site header so hamburger, notifications, friends, and settings stay tappable |
| **P35-27** | Med | Mini voice chat inerted the panel Close and Minimize buttons | Mini traps stop at the mini root and skip the mini header |
| **P35-28** | Med | Close DM stayed hover-only on touch | Close DM stays visible and tappable on coarse pointers |
| **P35-29** | Med | Open-pins live hydrate could resurrect an unpin | Pin hydrates drop rows mutated or unpinned after fetch start |
| **P35-30** | Med | Preview, member fallback, and DM reaction query errors wiped reactions | Failed reaction reads keep the previous snapshot |
| **P35-31** | Med | First channel load left poll tallies empty if the vote query failed | Vote reads retry once and keep last good tallies on failure |
| **P35-32** | Med | Poll shape accepted non-boolean `allow_multiple` | `allow_multiple` must be boolean, and voting uses the same `=== true` check as the card |
| **P35-33** | Low | Poll option uniqueness ignored default-ignorables | Options compare after NFKC and default-ignorable strip on client and server |
| **P35-34** | Med | Forwarding a non-poll channel message could inject a client poll | Forwards copy source poll fields only when the source is a poll, otherwise clear `poll` |
| **P35-35** | Med | Channel reaction INSERT/DELETE ignored the history window | Reaction writes require `READ_MESSAGE_HISTORY` or the 1-minute window |
| **P35-36** | High | Channel DELETE ignored a channel-level Manage Channel deny | DELETE requires channel-level `MANAGE_CHANNELS`, and Settings refuses the same deny |
| **P35-37** | Med | Empty private category names leaked to Manage Channels | Empty-category SELECT also requires the category map view check |
| **P35-38** | High | Catalog reloads could leave the role catalog empty or abort role applies | Role catalog applies on its own generation, and local catalog writes bump the apply sequence |
| **P35-39** | High | Edit Channel overview could move a channel from a stale category | Overview save re-reads the live channel and aborts on drift |
| **P35-40** | Med | Live category re-reads failed open on create, duplicate, and permission save | A failed live category read now fails the save or create |
| **P35-41** | High | Voice Speak/CONNECT/VIEW wakes listened on missing `server_member_roles` | Voice permission wakes subscribe to `member_roles` |
| **P35-42** | High | Leave lost to a join waiting on restore, and late LiveKit disconnects could kick a rejoin | Joins take a generation before waits, disconnect is awaited, and kick paths skip a fresh seat |
| **P35-43** | High | Reverse Start after a ghost 1:1 seat did not ring, Decline blocked later Starts, and hangup during Accept skipped inbox notify | Ghost retry force-reclaims, Decline only blocks a live session, and hangup copies joining peers before clearing them |
| **P35-44** | High | Thread inbox marked read while the thread was hidden, and mark-read rewrote the inbox in a loop | Thread mark-read waits for a visible focused timeline, and unchanged inbox arrays stay put |
| **P35-45** | High | Other tabs kept a stale Idle/DND/Invisible preference and Offline heartbeats overwrote Online | Profile updates sync across tabs, status-load uses the tab aggregate, and only an explicit leave writes Offline |
| **P35-46** | High | Ownership transfer failed when the new owner was timed out, and Create Poll stayed writable after timeout | Transfer clears timeout while the actor is still owner, and timeout closes Create Poll |
| **P35-47** | High | Pending Google-link lock could be dropped by unlinking email, and Disconnect Google could skip the session-revoke retry flag | Pending lock rejects every identity delete, and Disconnect stores the revoke flag immediately after unlink |
| **P35-48** | High | Invite People could copy another server’s invite link | Opening or switching servers clears the previous invite code and friends list |
| **P35-49** | Med | Minimized mini burned `?msg=` while hidden, `?thread=` did not open voice chat, and failed thread loads stalled jumps | Highlight requires a visible node, `?thread=` opens voice chat, and thread load errors stop paging |
| **P35-50** | Med | Failed presence polls left watched users Online, and stale fully-manageable category ids could linger | Poll errors fail closed to Offline, and manageable-category loads ignore stale results |
| **P35-51** | Med | Timed-out members could still copy invite links from Server Settings | Invite reads, URLs, and Copy stay closed while timed out |
| **P35-52** | Med | Lower mods could unban after the original banner left | Bans store the banner rank, and unban still requires outranking that stored banner |
| **P35-53** | High | Stacked focus traps fought each other for Tab | Only the top trap handles Tab and inert; lower traps pause until the top overlay closes |
| **P35-54** | Med | Desktop mini voice chat ignored Escape | Mini voice chat registers sheet Escape even on a desktop viewport |
| **P35-55** | Med | Small profile card had no focus trap | The card traps focus and marks itself as a modal dialog |
| **P35-56** | Med | Phone channel sheet did not inert the page behind it | The phone sheet uses the shared focus trap and keeps the dismiss backdrop tappable |
| **P35-57** | High | DM `@` mentions were dropped if send finished after a chat switch | The abort-after-insert path now calls `notify_dm_mentions` with the saved message |
| **P35-58** | High | Inbound ignore hid channel and group-DM mention/reply pings while those messages stayed visible | Channel and group pings hide only outbound ignore and either-side block; 1:1 still uses either-side ignore |
| **P35-59** | High | An open thread cleared mention/reply inbox rows while the tab was unfocused | Thread mark-read waits for a visible focused tab and retries on the attention wake |
| **P35-60** | Med | Max-length report extras could exceed the 12000-byte cap | Extra fields keep the form character caps, and the byte cap covers worst-case UTF-8 |
| **P35-61** | Med | Report comment `created_at` was client-writable | Insert stamps `created_at`, and clients can insert only report, user, and body |
| **P35-62** | Low | Reports list treated vote, comment, and attachment query failures as empty | The list load fails when any of those count queries error |
| **P35-63** | High | Synced child channels still exposed private category overwrite maps | Channel maps load through a scoped RPC; ordinary viewers get redacted View rules, and SELECT/realtime no longer publish the column |
| **P35-64** | High | Local channel create, save, and duplicate writes could be clobbered by an in-flight catalog reload | Those writes bump the catalog apply generation before the local catalog update |
| **P35-65** | Low | Server settings could apply a stale fully-manageable category id set | Settings sequences those loads, clears the old set while a reload is in flight, and ignores stale results |
| **P35-66** | Med | Preview first loads could clobber a successful poll, and reaction reload failures could drop last-good history | Preview chrome and history share a generation with the poll, transient first-load misses keep the last good preview, and a failed reaction reload leaves the current snapshot |
| **P35-67** | Low | Discover stats could apply a stale snapshot, a first membership error still showed Join, and preview poll stopped after 20 pages | Stats applies only the latest request, Join/Open stay hidden until membership loads, and the poll pages until the oldest loaded row is covered |
| **P35-68** | High | Mid-word mentions still encoded after non-ASCII or invisible characters | Encode, chips, strip, and notify treat letters, numbers, `_`, and default-ignorables as word characters |
| **P35-69** | High | Mention and reply notification previews still decoded hidden user names | Previews expand a user token only when the recipient may see that member |
| **P35-70** | High | Polls skipped mention encode, notify, and `@everyone` strip | Poll question and options encode and strip like messages, and notify scans the stored poll text |
| **P35-71** | High | Closing mini during the pre-send GIF wait could restore the draft and double-post | Mini registers the in-flight send as soon as the lock is taken and holds Sending until that send settles |
| **P35-72** | High | History and reconnect merges could keep an optimistic temp beside the saved row | Timeline merges drop a temp once the matching saved message is present |
| **P35-73** | Med | Reply cancel stayed live during send and the stale reply was still posted | Sends snapshot reply and ping at lock time, reply controls stay disabled while sending, and reply clears only if it still matches that snapshot |
| **P35-74** | High | Spoiler redaction leaked URLs and could reveal a later spoiler | Copy, search, and quotes redact spoilers before URL handling and hide spoilered markdown-link destinations |
| **P35-75** | High | Spoilered markdown links still unfurled and leaked the destination | Bare URLs already seen are marked spoilered when they belong to a spoilered masked link, and reveal restores the preview |
| **P35-76** | Med | Multiline spoiler and fence joining ignored code and ran before block markdown | Delimiter counts skip code, and joined spoiler lines still parse as headers, quotes, and lists |
| **P35-77** | Low | Notification previews rewrote spoiler markers inside code | Previews hold fenced and inline code before spoiler replacement |
| **P35-78** | Low | JSON POST bodies of `null` crashed password reset, LiveKit, media search, and funding routes | Those routes reject non-object bodies with 400 before reading fields |
| **P35-79** | High | An open thread still re-ran mark-read on every inbox change, and thread deletes had no cutoff | Mark-read runs only while that thread still has inbox rows, and deletes only rows at or before the mark-read cutoff |
| **P35-80** | Med | A failed starter delete could put an off-page starter back onto the main timeline | Failed deletes restore the open starter pane only, and put the row back on the main page only if it was already loaded there |
| **P35-81** | Med | Voice chat closed still treated the seated voice channel as read for live unread and mark-all | Live unread notes activity while voice chat is closed, and mark-all / mark-server-read also clear locally unread channel ids |
| **P35-82** | Med | Server icon GIF bytes could be stored and served as a static image | Icon uploads sniff GIF magic, and `/api/server-asset` rejects GIF bytes on icons |
| **P35-83** | Med | Cross-server emoji lookup cached fetch failures as missing | A failed emoji read leaves the cache untouched so the next render can retry |
| **P35-84** | Low | Emoji and sticker catalogs cleared on load error | Failed catalog reads keep the last good emoji and sticker lists |
| **P35-85** | Med | Timeout poll could skip a newer timeout after chrome stamped every row | Chrome stamps timeout writes only when the applied timeout actually changed |
| **P35-86** | Med | Nickname or role realtime timeout refresh could wipe a newer timeout | That refresh ignores rows written after it started, matching the timeout poll |
| **P35-87** | Med | Kick and ban did not stamp leave tombstones | Local member removals stamp leave tombstones so an in-flight chrome snapshot cannot restore them |
| **P35-88** | Med | Server Settings live role reload could restore a stale snapshot | Live role reloads ignore results after a local roles save |
| **P35-89** | Med | Profile friend button fail-opened when the ignore check errored | An ignore-check error keeps the previous status instead of painting Add Friend |
| **P35-90** | Med | Friends Add search painted Add Friend before friend edges were known | Add/Accept stay hidden until friend edges load successfully |
| **P35-91** | Low | Friend-invite delivery treated a 0-row delivered_at update as success | Delivery requires the updated invite row to come back |
| **P35-92** | High | Guessable leftover invite codes still joined a private server | Preview and join accept only current minted codes, and leftover client-chosen codes were removed |
| **P35-93** | High | Paid Checkout could be unrecordable for long donor names | Donor names may be up to 150 characters, matching Stripe Checkout |
| **P35-94** | High | SUBSCRIBED recover remounted reconnect subscriptions in a loop | Remounts stay on `realtimeEpoch`, and SUBSCRIBED recover runs once per resubscribe wave |
| **P35-95** | High | In-flight channel and DM history loads could overwrite recover | Recover bumps the history request generation and ignores a first-page apply that lost it |
| **P35-96** | High | Chrome and live role reloads could restore a stale role catalog | Role catalog applies share one generation across chrome, live reload, and local saves |
| **P35-97** | Med | PresenceFeed privacy never remounted or gap-filled after a realtime drop | The privacy channel remounts on error/timeout and refreshes on online and visible |
| **P35-98** | High | Mini profile portal roots stayed stale after mini close | Profile opens resolve a connected mini root, and closing mini clears those overlays |
| **P35-99** | High | Mini cache notifications overwrote live drafts and replies | Live mini cache listeners apply only in-flight send state and newly arrived files |
| **P35-100** | High | Minimized mini still treated the hidden timeline as viewed | Minimized mini skips auto-mark-read and counts live inserts as unread until restore |
| **P35-101** | Med | Minimized mini still burned `?msg=` and in-progress jumps | Jump handling pauses while mini is minimized and retries on restore |
| **P35-102** | Med | Minimize could leave a late messenger activity write in place | Activity writes are sequenced, and a stale completion republishes the latest activity |
| **P35-103** | Med | Device fallback prefs were overwritten from localStorage | Fallback device ids persist before the prefs event, and same-tab listeners keep the in-memory snapshot |
| **P35-104** | High | Voice heartbeat could republish `camera_on` after Speak revoke during a quality restart | Heartbeat camera flags stay off while Speak is locked, and Speak lock clears the quality-pending flag |
| **P35-105** | Med | Camera or screen quality changes during start were ignored | A successful camera or share start reapplies the latest selected quality |
| **P35-106** | Med | Undeafen could unmute after mic loss | Linked undeafen stays muted until a live local mic track is present |
| **P35-107** | High | AutoMod did not expand mention labels in poll options | AutoMod expands mentions on the assembled poll question and options |
| **P35-108** | Med | Report and poll vote `created_at` stayed client-writable | Vote inserts stamp `created_at`, and clients can no longer write that column |
| **P35-109** | Med | Older-page, thread, search, and preview poll-vote failures still painted empty tallies | Those vote reads retry and keep the previous snapshot on failure |
| **P35-110** | Med | Report attachment counts were enforced only in the client | A DB trigger enforces the 8 report / 4 comment caps, and a failed count query fails the upload |
| **P35-111** | Med | Report status, content, and vote writes treated a 0-row update as success | Those writes require the changed row to come back |
| **P35-112** | Low | Reports list and detail ignored author profile query failures | A failed profiles read fails the list or detail load |
| **P35-113** | High | Minimized mini kept overlay traps and Escape handlers alive | Minimized mini pauses those traps and Escape handlers, and closes mini profile overlays |
| **P35-114** | Med | Mini traps inerted the visible voice and call control bar | Mini traps skip the voice/call control bar the same way they skip the mini header |
| **P35-115** | Med | Header skipping left covering dialogs with an interactive navbar | Only the site navbar is skipped, and only when the overlay sits below it |
| **P35-116** | Med | Voice and call page-share overlays had Escape but no focus trap | Whole-page share is a modal dialog with the shared focus trap |
| **P35-117** | Med | Expanded call stage did not trap focus or inert the covered messenger | The expanded call stage traps focus and inerts the covered messenger |
| **P35-118** | Med | Mini leftover `?msg=` re-fired after thread open or close | Mini thread URL writes drop leftover `?msg=` unless a deep-link jump still needs it |
| **P35-119** | Med | Voice `?thread=` links reopened chat after Close | Thread-only voice links mark themselves handled once the pane is selected or the thread is unknown |
| **P35-120** | Med | A failed thread-list load stalled `?thread=` deep links | Thread list failures stay unreadiness, retry, and only treat a thread as unknown after a successful read |
| **P35-121** | Med | Profile friend button still fail-opened on ignore-check errors | Ignore-check errors keep Add/Accept hidden and retry instead of painting Add Friend |
| **P35-122** | Med | Invite People could send the same friend invite twice | Invite sends take a synchronous in-flight lock before insert and DM delivery |
| **P35-123** | Med | Report uploads accepted AVIF the bucket rejects | Report attachment allowlists match the PNG/JPEG/WebP/GIF bucket |
| **P35-124** | Med | Chat attachments blanked on every message refresh | Media signing keys on attachment URLs and keeps the current items until replacements resolve |
| **P35-125** | Med | Markdown labels with `||` still leaked destinations in copy, search, and previews | Redaction hides destinations whenever the original label contains `||` |
| **P35-126** | Med | Poll search ignored decoded option mentions and emoji | Poll question and options search through the same decoded user-facing text as messages |
| **P35-127** | Med | Pin reload could drop off-page pins after unrelated updates | Pin mutation stamps only when `pinned` changes, and a missing live extra no longer drops a fetched pin |
| **P35-128** | Med | Failed bans catalog load looked like an empty ban list | A failed bans read sets the settings load error and keeps the last good list |
| **P35-129** | Med | A moderator could not unban a ban they just placed | Local ban rows store banner id, rank, and owner flag |
| **P35-130** | Med | New Role copied `@everyone` permission bits onto the new role | Create Role starts from an empty permission map |
| **P35-131** | Med | Role save could overwrite a concurrent name, color, or hoist change | Live role re-reads abort on name, color, or hoist drift as well as position and permissions |
| **P35-132** | Med | Settings roles realtime remounted on every messenger render | The live-roles effect keeps the callback in a ref and reloads on `SUBSCRIBED` |
| **P35-133** | High | Other tabs skipped the login return after logout | Shared logout still stops heartbeats, and every signed-out tab returns to login |
| **P35-134** | Med | Inbound-ignore store did not gap-fill on focus or reconnect | Inbound ignore refreshes on online and visible, matching inbound block |
| **P35-135** | Low | Minimized mini restore button ignored the home-indicator safe area | The restore chip sits above the bottom and right safe-area insets |
| **P35-136** | Low | Discover could keep a recovered error banner | Successful silent loads and stats refreshes clear the old error |
| **P35-137** | High | Recover or preview poll could leave the timeline on the loading skeleton | Recover and preview loads clear loading on failure, stale preview returns, and poll apply |
| **P35-138** | Med | Thread mark-read could leave inbox rows stuck | Thread mark-read deletes loaded ids and clamps the sweep like channel mark-read |
| **P35-139** | High | Hangup, voice switch, and failed join skipped the LiveKit drop while the seat was still fresh | Those paths delete or move the seat before `/api/livekit/disconnect` |
| **P35-140** | Med | Open-call refresh wiped Join banners on read failure | A failed session or participant read keeps the previous open-call snapshot |
| **P35-141** | Med | Presence polls, first self-profile errors, and activity patches could paint Online | Presence fetches are sequenced, first presence errors do not invent Online, and missing snapshots stay Offline |
| **P35-142** | Med | A failed thread load looked like an empty thread | Thread load errors surface and leave the pane unloaded |
| **P35-143** | Med | Jumping to an off-page starter closed the open thread | Starter jumps stay in the open thread |
| **P35-144** | Med | A failed reply-parent fetch marked thread quotes deleted | Parent reads retry, and quotes stub as deleted only after a successful read |
| **P35-145** | Med | Granting `READ_MESSAGE_HISTORY` did not reload older history | A history grant bumps the view-access generation and reloads the open timeline |
| **P35-146** | High | Manage Channels could not move or uncategorize synced channels | Inherit copy and materialize rewrites require Manage Channels, not Manage Roles |
| **P35-147** | High | Match category could be undone when the manager could not view the category map | Match/Reset materialize skips the keep-placed unsync rewrite |
| **P35-148** | High | Re-banning after expiry dropped stored banner rank once the original banner had left | Reactivation stamps the current banner and that actor's rank |
| **P35-149** | High | Closed group DMs reopened when a blocked member sent | Group reveal skips recipients who blocked the sender |
| **P35-150** | High | Unclosed fences skipped spoiler redaction, and HOLD tokens could rewrite preview text | Preview holding keeps only closed fences and uses delimited HOLD tokens |
| **P35-151** | Med | Poll vote deletes skipped the history window | Vote deletes use the same history predicate as insert and select |
| **P35-152** | Med | Reaction SELECT hid reactions on messages moderators can still read | Reaction SELECT uses `viewer_can_read_channel_author` |
| **P35-153** | High | A processing password-reset row no longer blocked a second request | Open and processing rows share one active unique index, and submit refuses a second active request |
| **P35-154** | High | Mention strip could persist empty poll fields | Poll shape is re-checked after unauthorized mention strip |
| **P35-155** | High | Unicode mention boundaries, URL `@everyone`, and default-ignorables disagreed between client and SQL | Notify holds URLs, keeps ignorables, and uses the same word-character rule as strip |
| **P35-156** | Med | Custom status save forced auto-idle users Online | Saving custom text while manual status is Online keeps Idle until the next heartbeat |
| **P35-157** | High | A successful mini send could restore the just-sent files from a stale cache | Success writes the cleared mini cache before clearing the in-flight send |
| **P35-158** | Med | Late GIF/sticker picks rewrote mini cache from a stale close snapshot | Late picks snapshot the live draft and file maps |
| **P35-159** | High | Closing mini during an unsent send abort dropped the draft, files, and reply | Unsent aborts restore the in-flight snapshot into the mini cache and live composer |
| **P35-160** | High | Closing mini while send waited on a GIF or sticker could omit that file | Unmounted sends snapshot files from the mini cache, and success keeps a late pick that missed the snapshot |
| **P35-161** | High | Switching chats after insert started left mini stuck on Sending | Abort-after-success clears the mini in-flight send and writes the cache like a normal success |
| **P35-162** | High | History merge could drop a new optimistic send that matched an earlier message | Temp replacement requires attachment identity, an unused closest saved row, and ignores saved rows already on the timeline before the temp |
| **P35-163** | High | Spoiler parsing closed on `||` inside code | Spoiler closers skip fenced and inline code, matching line joining and redaction |
| **P35-164** | Med | URL parsing truncated balanced `)` and masked Wikipedia links | Trailing `)` stays when it closes a `(` in the URL, and masked destinations allow balanced parentheses |
| **P35-165** | Med | A URL inside a markdown label unfurled a glued destination | Bare URL matches stop at `]`, and masked-link labels do not wrap another anchor |
| **P35-166** | Med | One spoilered copy of a URL hid the preview for a visible copy | A URL stays spoilered only when every occurrence is spoilered |
| **P35-167** | Med | Voice chat resize handle showed while the pane was still a full-width overlay | The handle appears only on desktop columns, and stays hidden in mini |
| **P35-168** | Med | Voice connection controls clipped in the default and mini sidebars | The voice control row wraps so Disconnect and share stay reachable |
| **P35-169** | High | Missing-seat heartbeat rewrite could resurrect or move a seat after leave or switch | Heartbeat rewrite stays bound to the live join generation and deletes a stale rewrite only when that channel is no longer seated |
| **P35-170** | High | Media-flag writes could land on a newer session | A stale camera/screen write rewrites flags from the live session instead of leaving the new seat wrong |
| **P35-171** | Med | Screen-quality restart cleared `screen_on` | Screen-off is ignored while a quality restart is pending, and heartbeat keeps `screen_on` during that restart |
| **P35-172** | Med | Off-server Speak/CONNECT/VIEW wakes missed category overrides | Voice permission wakes also listen to `channel_categories` for the seated server |
| **P35-173** | Med | Roster broadcast remove could be undone by an in-flight snapshot | A remove refetch that finds no seat stamps a leave tombstone before dropping the local row |
| **P35-174** | High | Failed or cancelled call joins deleted the seat without dropping the LiveKit token | Abandoned call joins remove the seat first, then `/api/livekit/disconnect` |
| **P35-175** | High | Unauthorized mention strip still rewrote `@everyone` / `@here` inside URLs | Server strip holds bare and bracket URLs, matching client strip and notify |
| **P35-176** | High | `_@name_` / `__@everyone__` chips did not encode, notify, or strip | Underscore italic and underline wrappers count as mention boundaries on client and SQL |
| **P35-177** | High | SQL treated `~`, `|`, `>`, emoji, and currency as mention word characters | Mention word checks match the client letter, number, mark, underscore, and ignorable set |
| **P35-178** | Low | An in-flight preview poll could reset `channelHasMore` after the guest paged older | The poll re-reads the current oldest loaded row and keeps paging until that row is covered |
| **P35-179** | High | Decline still blocked a new 1:1 ring after the previous session ended | Decline is bound to the declined session, and invite, recover, Join, Accept, and banners allow a later Start |
| **P35-180** | High | Reverse Start joined a ghost 1:1 seat and waited for a second click to ring | If the peer never appears in LiveKit, that same Start leaves, force-reclaims, and rings |
| **P35-181** | High | Search Reply on a thread hit posted as a main-channel reply and failed | Reply on a thread hit opens that thread and sends with the target `thread_id` |
| **P35-182** | Med | Voice chat could open a thread with no thread Close control | Voice chat reuses the thread header and Close button, and the timeline scroll key includes the thread |
| **P35-183** | Med | Switching between a channel and its thread dropped the reply target | Reply targets are saved and restored per composer scope with the draft |
| **P35-184** | High | Recover could leave the timeline loading after a late abort | Channel and DM recover clear loading on every same-chat exit, including after parent hydration |
| **P35-185** | Med | Granting `READ_MESSAGE_HISTORY` reloaded the channel but not the open thread or pins | Thread and pin loads rerun when history access is granted |
| **P35-186** | High | Role assign/remove could write a stale `roleIds` list back after reload | Assign and remove rebuild `roleIds` from the live member list |
| **P35-187** | High | Polls were votable before votes hydrated, so a re-click upserted and RLS rejected the write | Polls stay read-only until votes merge, votes insert instead of upsert, and failed writes drop the mutation stamp |
| **P35-188** | Med | Poll create did not re-check options after mention encode and strip | Encoded options drop empties and re-run the uniqueness check before insert |
| **P35-189** | Med | Live role reloads wiped unsaved Roles editor changes | Dirty role rows keep in-progress edits, and permission maps compare by value |
| **P35-190** | High | Channel permission saves failed in mixed-visibility categories | Unsynced children save from the live channel map, and managers can read inherited maps for viewable synced children |
| **P35-191** | Low | The reports picker still kept any `image/*` file, including AVIF | The picker keeps only PNG, JPEG, WebP, and GIF, matching the upload allowlist |

## Pass 34

Pass 34 closed at `b4320b2` with 259 fixes, 52 commits, and 22 migrations. Fresh full-site hunt after Pass 33 (`30c1c22`). Parallel audits used the default model only.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P34-1** | High | Channel send and edit could run before member usernames loaded, so `@username` stayed plain text | Channel chrome stays pending until member profiles hydrate |
| **P34-2** | High | Mention encode treated mid-word `@` and `#` as mentions, so `contact@bob` pinged Bob | Encode requires a start or non-word boundary before `@` and `#` |
| **P34-3** | Med | `#channel` encode could bind a same-named voice channel | Channel mentions encode from visible text channels only |
| **P34-4** | High | Search and copy decoded hidden and non-viewable member names | Decode maps use the visible unhidden member set, and search no longer matches raw mention tokens |
| **P34-5** | High | Same-server member reloads dropped missed joins and kept stale nicknames | Snapshot membership is truth except leave tombstones, and snapshot nicknames apply unless a live nick write landed after fetch start |
| **P34-6** | High | A slower chrome fetch could overwrite a newer channel or role catalog | Chrome, catalog, and role reloads share one apply generation |
| **P34-7** | High | History, older pages, preview, thread, and search loaders could resurrect deleted messages | In-window rows missing from the fetch are pruned, and delete tombstones skip resurrected ids |
| **P34-8** | High | Server Settings role reloads could apply a stale snapshot after overlap or unmount | Role fetches ignore cancelled, stale, or wrong-server results |
| **P34-9** | Med | Pin reload could restore a pin that was unpinned during the fetch | Fetched pins mutated after fetch start stay dropped when the live row is unpinned or gone |
| **P34-10** | Med | Poll vote snapshots wiped votes that arrived during the fetch | Vote merges keep live votes stamped after fetch start |
| **P34-11** | Med | Reaction snapshots dropped live inserts and restored live deletes | Reaction merges reapply inserts and deletes stamped after fetch start |
| **P34-12** | High | Inbound-blocked peers stayed audible until the per-peer block scan finished | Voice waits for the inbound block list, temp-mutes new peers until the scan returns, and mutes first on inbound block events |
| **P34-13** | High | A second tab’s duplicate-identity teardown kicked the surviving LiveKit session and could delete the shared seat | Duplicate identity tears down locally only: no room kick, no seat delete, and no skip that later restore uses |
| **P34-14** | Med | A failed voice join could wipe a newer join’s LiveKit session and seat | Failed join teardown rechecks the join generation and deletes only that channel’s seat |
| **P34-15** | Med | Switching voice channels moved the roster seat before the old LiveKit room was torn down | The old session and room drop before the seat moves to the new channel |
| **P34-16** | Med | Phone server menu still offered Leave during role preview | Phone Leave uses the same `manageUiAllowed` gate as desktop, and `leaveServer` refuses view-as |
| **P34-17** | Med | Minimized call bar covered Discover search and phone category chips | The bar drops below the Discover hero and phone chips |
| **P34-18** | Low | Phone sheet stayed open when reselecting the current chat | `selectChannel` and `selectThread` close the mobile list even when the selection does not change |
| **P34-19** | Low | Mobile site menu and voice menu could open together | Opening either menu closes the other |
| **P34-20** | High | 1:1 reply notifications stayed on the bell after the peer ignored you and opened an unavailable chat | DM mention/reply visibility and ignore cleanup hide those rows, the bell skips inbound ignorers, and notification clicks refuse blocked or ignored 1:1s |
| **P34-21** | High | 1:1 DM history and last-message reads still succeeded after inbound ignore | SELECT and DELETE use either-side ignore without treating a closed DM as hidden history |
| **P34-22** | High | 1:1 DM attachment signing still used block-only checks | Scoped, legacy, and forwarded DM attachment reads use the same either-side ignore helper |
| **P34-23** | Med | A client could unhide a 1:1 after inbound ignore | Participant updates reject `hidden = false` when the 1:1 peer is blocked or ignored either way |
| **P34-24** | Med | A missing profile INSERT could forge Pioneer or Funder tags | BEFORE INSERT forces `profile_tags` to `{}` unless the tag-grant bypass is set |
| **P34-25** | High | Reconnect recover could resurrect deleted channel and DM messages | Recover skips tombstoned rows and rechecks DM availability after hydrate |
| **P34-26** | High | History loads could drop live inserts after reply-parent hydration | Channel and DM loads re-merge live rows after `stubGoneReplyParents` |
| **P34-27** | High | INSERT hydrate could restore a message deleted during the fetch | Channel and DM INSERT ignore ids already stamped deleted |
| **P34-28** | High | Recover could undo a thread reload and revive deleted replies | Recover keeps the live thread rows when a newer thread reload already applied |
| **P34-29** | High | Overlapping inbound-block rescans could unmute a blocked voice or call peer | Each rescan uses a generation and ignores stale results |
| **P34-30** | Med | Thread, starter, and older-page reaction/vote snapshots could clobber live updates | Those paths use the same snapshot merge helpers as history and recover |
| **P34-31** | Med | Pin reload could restore a pin whose message was deleted during the fetch | Deletes stamp pin mutations, and pin reload skips tombstoned ids |
| **P34-32** | Med | Older paging had no visit generation, so A→B→A could apply a stale page | Older channel and DM pages ignore results after the chat is left and reopened |
| **P34-33** | Med | Search extras were replaced wholesale and were not refilled on reconnect | Search merges live extras, drops tombstones, and reruns on reconnect |
| **P34-34** | Med | Catalog last-message reload could restore a deleted channel’s last timestamp | Catalog writes honor `lastMessageSeqRef` |
| **P34-35** | Med | Local reaction and vote toggles did not stamp the mutation maps snapshot merges use | Toggle paths stamp mutate/delete maps before the write |
| **P34-36** | Low | Thread, server, and presence channels had no `CHANNEL_ERROR` remount | Those subscriptions remount through the shared reconnect path |
| **P34-37** | High | Group call audio and video still played for inbound blockers and ignorers until a scan finished | Calls wait for inbound hide lists, fail-close remote media, and temp-mute new peers until the scan returns |
| **P34-38** | High | Speak revoke could keep publishing for up to 8s off the seated server | VoiceSessionProvider rechecks Speak on role, channel, focus, and visibility wakes |
| **P34-39** | Med | Camera start could publish after Speak lock | Camera start is pending during capture, and LiveKit disables the camera if publish is locked after the await |
| **P34-40** | Med | Speak remint could unlock publish after a concurrent revoke | Remint re-reads Speak and unlocks only when publish is still allowed |
| **P34-41** | Med | Camera quality restart left the old bitrate and framerate | Quality changes republish with the new preset encoding |
| **P34-42** | Med | A failed camera quality change could leave ghost `camera_on` | Quality restarts persist `camera_on: false` when the camera ends off |
| **P34-43** | Med | Mic permission loss left the user shown as unmuted | Local mic loss mutes the seat, sets a mic error, and keeps unmute blocked until a live track returns |
| **P34-44** | High | Channel send left the draft when it contained custom emoji chips | Channel send clears the composer snapshot, not the expanded outbound body |
| **P34-45** | High | GIF and sticker picks vanished if send started during download | Send still waits for the in-flight pick, and that pick can attach while send is locked |
| **P34-46** | High | Group DM sends were not locked until after the awaits | Group DMs take the same early send lock as 1:1s |
| **P34-47** | High | Switching chats during a channel send could unlock the next chat | Channel send takes a generation lock immediately, and early unlocks are generation-checked |
| **P34-48** | Med | Overlapping GIF and sticker picks were not serialized | Picks chain on `pendingPickRef` the same way file work already does |
| **P34-49** | Med | A channel send that resumed before the scope effect could paint into the newly opened chat | The optimistic channel row is appended only while the send channel and scope are still current |
| **P34-50** | High | Answering a call on a host page never opened the mini stage | Successful accept and join open mini on that DM when mini is allowed |
| **P34-51** | Med | Voice page-share from mini covered the host page | Mini voice page-share stays inside the floating panel |
| **P34-52** | Med | Mini profile cards blocked the host page | Cards opened from mini portal into the mini root with a contained backdrop |
| **P34-53** | Med | Minimizing mini unmounted the shell and dropped unsent drafts | Mini drafts and pending files restore after minimize remount |
| **P34-54** | Med | Minimized mini left stale messenger activity | Minimized mini yields activity back to the host page tracker |
| **P34-55** | Low | Mini Sign in returned to `/messenger` instead of the host URL | Mini Sign in uses the host page path, matching session expiry |
| **P34-56** | High | Navbar voice menu ignored the overlay Escape stack and stayed open under Notifications, Friends, and Account settings | Voice menu uses `useEscapeToClose`, and those navbar panels close it |
| **P34-57** | High | Phone channel sheet kept a hidden focus trap after the viewport grew past `sm` | The sheet closes at 640px, and Escape/Tab trapping runs only on the phone query |
| **P34-58** | Med | Member and voice-chat sheets did not resync at the 1024px breakpoint | The 1024px query closes covering sheets, restores the desktop member list, and skips sheet Escape on desktop |
| **P34-59** | Med | Minimized call bar sat on the member list and voice-chat column | Desktop bar insets by the open right column, and overlay sheets sit above the bar |
| **P34-60** | Med | Composer attach menu ignored Escape | Attach menu joins the picker Escape stack and the textarea Escape path |
| **P34-61** | Med | Server menu, message menu, and emoji details ignored the overlay stack | Those menus close through `useEscapeToClose` |
| **P34-62** | Med | Blocking dialogs did not trap focus | Shared focus trap, dialog roles, and background `inert` cover incoming call, Leave, confirms, crop, settings, and overlay sheets |
| **P34-63** | Low | Server Settings kept Escape active during icon crop | Settings Escape unregisters while the crop dialog is open |
| **P34-64** | Low | Empty Home told phone users to pick a chat on the left | Phone copy says to choose a chat from the list |
| **P34-65** | High | Canceling a pending Google link could not revoke Google-era sessions | The pending-link PostgREST allowlist includes `revoke_pending_google_link_sessions` |
| **P34-66** | High | Disconnect Google left other Auth sessions alive | Disconnect revokes every other session and fail-closes until that revoke succeeds |
| **P34-67** | High | A failed other-session revoke after password change could be skipped or lost | The pending revoke lives in localStorage and retries on unmount and app load |
| **P34-68** | Med | Cancel ignored a failed local sign-out after unlink | Cancel retries local sign-out and stays on the prompt while a session remains |
| **P34-69** | High | Inbound ignore still left 1:1 DM reactions readable and those messages forwardable | Reaction SELECT and 1:1 forwards use either-side ignore; history and attachments were already gated |
| **P34-70** | Med | Friends Add search painted Add Friend before ignore and inbound lists settled | Search waits for ignore checks, fail-closes on RPC errors, and hides contact actions until inbound lists are ready |
| **P34-71** | Med | Profile cards treated inbound ignore as your own ignore | Ignore vs Unignore follows outbound ignore; Message and Friend hide on either-side ignore |
| **P34-72** | Med | Group DM and Invite People pickers still listed inbound-ignored friends | Both pickers omit inbound ignorers, matching inbound blockers |
| **P34-73** | Med | Friends list still offered Message and Call after the peer ignored you | Those actions hide until inbound lists are ready and stay hidden for inbound ignorers |
| **P34-74** | High | Ignored or unavailable 1:1s still loaded pins and could show a pin count | Pins hide, the panel closes, and the DM pin fetch skips while the 1:1 is unavailable or still checking |
| **P34-75** | Med | Blocked 1:1 action menus still offered write actions | The DM timeline is read-only while a 1:1 is blocked, ignored, or still checking; Copy Text stays available |
| **P34-76** | Low | View-only channels still showed Reply, Edit, and Create Thread | Those actions hide without Send Messages; Copy, Forward, and Pin keep their own permission gates |
| **P34-77** | High | Archived starters could not be opened from the message menu | Locked archived starters keep Open Thread while write actions stay locked |
| **P34-78** | Med | Thread-list reloads dropped an off-page starter | The thread loader keys on the open thread and keeps the current starter until the replacement load finishes |
| **P34-79** | High | Live owner password reset left the target signed in because the deployed Edge Function skipped session revoke | Redeployed `generate-temp-password` so it revokes sessions, and generate refuses Edge success unless `sessionsRevoked` is true |
| **P34-80** | High | Online funding Checkout could charge a donor while recording still needed a missing service-role key | Checkout stays unavailable until the server admin key is present, so a paid session cannot be created without a recorder |
| **P34-81** | High | Moderator channel history could light unread from blocked or ignored authors | History last-message writes skip the same hidden-author set as the last-message map, even when moderation reveal keeps those rows on the timeline |
| **P34-82** | High | Mark all and mark server read deleted mention notifications even when cursor writes failed | Those actions wait for every cursor write, delete notifications only after success, and drop pending watermarks on failure |
| **P34-83** | Med | Non-rewind read saves treated any existing cursor as success | An older cursor retries the advance and returns an error if it did not move; update errors fail closed |
| **P34-84** | Med | Sidebar unread and the unread divider ignored join time, and a failed cursor load left every channel unread | Unread and the divider floor at `max(readAt, joined_at)`, missing cursors use `joined_at`, and failed cursor loads retry |
| **P34-85** | Med | Raw `profiles` realtime could overwrite redacted presence on members and 1:1 threads | Profile realtime still updates username, avatar, and tags; PresenceFeed owns status, custom status, and last seen |
| **P34-86** | High | Ordinary messages could forge missed-call system notices | System chrome and missed-call previews require `is_system`, and non-system inserts or edits cannot store missed-call payloads |
| **P34-87** | High | Search matched unrevealed spoiler text | Search matches redacted message and poll text, so a hit cannot reveal `\|\|...\|\|` contents |
| **P34-88** | Med | Poll cards printed spoiler markdown in the clear | Poll questions and options use the same spoiler and markdown renderer as normal messages |
| **P34-89** | Med | Pin notices failed the system-message check and never appeared | Pin notices insert with `message_kind: 'text'`, the trigger also accepts `'default'`, and insert failures are logged |
| **P34-90** | Med | Mention chips still matched mid-word `@` and `#` | Named mention chips require a start or non-word boundary, matching encode |
| **P34-91** | Low | DM send wrote an unredacted inbox preview | Successful DM sends set the preview through the same spoiler-redacting helper as inbox loads |
| **P34-92** | Med | Same-server member reloads kept a stale timeout and dropped the RPC snapshot | Timeout writes are stamped, and reloads apply the RPC timeout unless a live timeout write landed after fetch start |
| **P34-93** | Med | Role reloads could wipe a grant or restore a revoke that landed during the fetch | `member_roles` writes are stamped, and a reload keeps live `roleIds` when that member changed after fetch start |
| **P34-95** | Med | Timed-out members could still open Invite People and copy a permanent link | Invite People hides while timed out, and `openInvite()` refuses timeout |
| **P34-96** | Med | Channel Invite People could reuse an expired invite or fail on duplicate rows | Channel invite lookup keeps only still-valid rows and mints a new never-expiring invite when none remain |
| **P34-97** | High | Session expiry cleared the browser seat key after release could no longer run, locking the same browser out for up to 90 seconds | The seat key is cleared only after `release_account_session` succeeds, so the next login can reclaim the still-fresh seat |
| **P34-98** | High | Session expiry during app or messenger boot never returned to login | `AccountSessionGuard` mounts for the whole AppShell lifetime, and a missing session redirects to login with the current path |
| **P34-99** | Low | `/auth/reset-password` dropped `next` | The retired reset route keeps a safe `next` and still opens forgot-password mode |
| **P34-100** | High | Create or move could unsync a private inherited map without Manage Permissions | `keep_placed` now runs before manage-scope, requires Manage Permissions to write VIEW, and fully manageable categories must also be viewable from the category map |
| **P34-101** | High | Server Settings could unsync a synced channel from a stale category map | Permission save and Match category re-read the live channel and category, abort on effective-map drift, and refresh both catalogs |
| **P34-102** | Med | Successful channel create replaced the shell category catalog with the picker subset | Create Channel returns only the new channel, and the shell keeps the full category catalog |
| **P34-103** | Med | AutoMod keyword match still missed combining grapheme joiners, variation selectors, and Hangul fillers | Client and database normalizers strip those default-ignorable characters along with format characters |
| **P34-104** | Med | Stickers could store GIF bytes under a PNG or WebP URL | Sticker uploads must be PNG or WebP by path and MIME, and the asset proxy refuses GIF bodies on sticker paths |
| **P34-105** | Med | Server icon `.gif` URL checks were skipped when `?v=` was appended | Icon URLs must be `icon.(png\|jpg\|jpeg\|webp)` with an optional `?v=` cache buster |
| **P34-106** | Low | Timed-out invite creators could still delete their invites | Creator invite deletes now require the member not to be timed out |
| **P34-107** | High | Group DM landing treated a missing conversation lookup as a 1:1 and could bounce or unhide the wrong chat | Landing retries the conversation lookup and runs 1:1 checks only when `is_group` is false |
| **P34-108** | Med | Missed-call recover could ring a group call as a 1:1 when the conversation lookup failed | Recover skips the pass on lookup error and rings only when the conversation row exists and is not a group |
| **P34-110** | Med | Incoming 1:1 rings showed before inbound ignore was checked | Live invites and recover decline and skip the modal when either side is ignored or the ignore check fails |
| **P34-111** | Med | Block hid 1:1 reply notifications, then unblock made them visible again | Block cleanup deletes those 1:1 mention and reply rows, matching ignore |
| **P34-112** | High | Hangup teardown could wipe a newer call that started while leave was still running | Call leave keeps an inflight promise, Start/Join/Accept wait for it, and teardown skips media and seat cleanup after a newer generation |
| **P34-113** | High | Start, Join, and Accept could overlap while hide lists were still loading | Those actions take the busy lock before waiting for lists and clear it on every early return |
| **P34-114** | High | Accept could still send Decline and drop the caller | Decline is a no-op while a call op or join is in flight, and it reads only `incomingRef` |
| **P34-115** | Med | Live Join and open-call banners still used the 50s seat window | Live join and banners use the 90s answered-call window; ring, recover, and Accept keep 50s |
| **P34-116** | Med | Open-call realtime had no `CHANNEL_ERROR` recovery | `dm-call-open` remounts after channel errors with a 5s debounce, and inbox/ctrl remounts use the same backoff |
| **P34-117** | Med | A transient ignore RPC error hung up live 1:1 calls | Ignore RPC errors temp-mute and keep the call; hangup only happens when the check succeeds and returns ignored |
| **P34-118** | High | Switching servers or going Home kept the previous server’s roles, members, and view-as state | Chrome clears immediately on server change or Home, and Settings, Invite, Create, and the phone server menu stay gated while the new server is pending |
| **P34-119** | High | Timed-out channel and category permission editors stayed writable | Permissions hide while timed out, overwrite toggles disable, and rename, delete, and permission panels close |
| **P34-120** | High | Opening Server Settings could overwrite a newer roles, invites, assets, AutoMod, or bans catalog | The open load ignores a catalog slice after a local write or newer role reload, catalog writes wait for the first load, and ban profiles recheck cancel |
| **P34-121** | Med | Create Channel defaulted to No category for non-owners before manageable categories loaded | The default waits for roles and fully manageable category ids, then picks the first category the actor can fully manage |
| **P34-122** | Med | Overview could save stale server name, description, and discoverable flag after a live update | A clean form rebases from the live server row, and save re-reads that row and refuses if it moved under a dirty draft |
| **P34-123** | Med | Opening settings while timed out still tried to mint the permanent invite | Permanent invite mint skips while writes are locked and retries after the timeout ends |
| **P34-124** | High | A timed-out member could still forward a server message into DMs or another server | `enforce_forwarded_from` rejects channel-source forwards while the sender is timed out on that source server |
| **P34-125** | Med | Timed-out inviters could still mark friend invites delivered or delete them | Friend-invite UPDATE and DELETE require `NOT member_is_timed_out` |
| **P34-126** | Med | A leftover timeout still blocked Administrators from voice join, restore, heartbeat, and LiveKit tokens | Voice and token checks use `current_user_is_timed_out`, and granting ADMINISTRATOR clears the leftover timeout |
| **P34-127** | Med | Invite People could stay open after a timeout started | Timeout closes Invite People and keeps the modal from rendering while timed out |
| **P34-128** | High | Profile GIF checks missed encoded dots, Google `.gif` URLs, and `.gif.png` names | URL allow decodes dots and rejects `.gif`, uploads require png/jpeg/webp names and MIME, and profile uploads sniff GIF magic bytes |
| **P34-129** | High | NBSP lookalikes bypassed the reserved owner username | Usernames Unicode-trim, reject hidden spacing, and reserve `red creeper` after that normalization |
| **P34-130** | Med | Blocked-you profile dots could still paint live presence from a stale feed row | Restricted profile cards force the status dot Offline |
| **P34-131** | Med | A failed friend-note load looked like an empty note and could delete the real row | Failed note loads keep the last known note, show the error, and disable save until a successful reload |
| **P34-132** | Med | `everyone` and `here` were allowed usernames | Signup, Edit Profile, and profile writes reject those broadcast names after Unicode trim |
| **P34-133** | Low | Friend notes had no database length cap | Notes are capped at 500 characters in the upsert path and with a table CHECK |
| **P34-134** | High | Inbound-ignored 1:1 attachment paths could still be reused on a new message | `attachment_path_allowed` rejects 1:1 DM files after either-side ignore, matching history and storage reads |
| **P34-135** | Low | Sticker uploads could skip the 512 KB cap through the 2 MB emoji bucket | Sticker inserts and storage writes reject objects over 512 KB |
| **P34-136** | High | Server mention decode maps still filled names from DM peers who cannot view the open channel | DM thread backfill runs only in DM or preview mode, so server decode stays on the visible unhidden member set |
| **P34-137** | High | Jumping to an unloaded thread reply left the thread and failed on the main timeline | Jump fetches the target by id, keeps or opens its thread, and injects the row before paging |
| **P34-138** | Med | Free-typed mentions did not encode before `)`, `]`, or apostrophes | User, role, and channel encode and chips end at any non-word character |
| **P34-139** | Med | Search stopped paging older history after the first loaded match | Search keeps paging until history ends or the 20-page cap |
| **P34-140** | Med | Mentions added by edit after 2 minutes never notified | Mention notify also allows a recent `edited_at`, and existing per-message rows still dedupe |
| **P34-141** | Low | Mention and reply notification previews deleted `@` and `#` labels | Previews expand user, role, and channel tokens before leftover markup is stripped |
| **P34-142** | High | Speak remint could start while the first LiveKit connect was still in flight and tear the join down | Remint waits until the session is connected and the join/restore connect is finished |
| **P34-143** | Med | Voice restore treated a failed seat fetch as “no seat” and stopped | Restore retries a transport error and treats only a successful empty result as no seat |
| **P34-144** | Med | Group-call token mint could apply 1:1 block/ignore rules after a conversation lookup miss | Lookup errors fail closed with 503, and 1:1 block/ignore checks run only after a successful non-group read |
| **P34-145** | Low | Speak remint replayed voice-join sounds for people already in the room | Peer join and leave sounds stay muted while a Speak remint reconnect is in flight |
| **P34-146** | High | Match category could rewrite overwrites with only Manage Channel | Match and Reset require channel-level Manage Permissions, and the manage-scope trigger no longer treats a category copy as Manage Channel only |
| **P34-147** | Med | View-as still showed a hidden voice channel name and let the bar open it | View-as redacts that channel in the voice bar, mini title, and nav menu, and does not keep its seats in the visible roster |
| **P34-148** | Med | Category SELECT leaked private overwrite maps through a viewable sibling | Members can no longer SELECT `permission_overrides`; fully manageable categories load maps through `list_readable_category_overrides` |
| **P34-149** | Med | Discover preview marked off-page reply quotes deleted because guests cannot read `messages` | Preview loads keep the public RPC quote and skip the member parent-existence stub |
| **P34-150** | High | 1:1 unread stayed on the site-wide bell after the peer ignored you | `UnreadProvider` polls inbound ignorers on every page and refreshes when that set changes |
| **P34-151** | High | Deleting a channel turned channel invites into server-wide join links | `invites.channel_id` now cascades on channel delete, and the FK column is indexed |
| **P34-152** | High | Category rename, permission save, delete, and server delete failed after overwrite maps left realtime | `channel_categories` replica identity is `(id, server_id)`, and `permission_overrides` stays unpublished |
| **P34-153** | High | An open thread reload could restore a reply deleted during parent hydration | Thread reloads pass the delete tombstone map into the live merge |
| **P34-154** | Med | A catalog reload error restored the original chrome snapshot and dropped later channel or category edits | Successful catalog applies and settings catalog writes refresh the chrome snapshot |
| **P34-155** | High | Leaving and reopening a chat could resume an in-flight send and double-post | Channel and DM sends abort unless the original send lock is still current |
| **P34-156** | High | DM and group mention encode often used nicknames or `User` instead of real usernames | Thread profile loads keep a username map, encode uses username plus nickname, and decode never falls back to `User` when the username is known |
| **P34-157** | High | Editing a message could drop or rebind mentions after display names collided | Edit drafts keep raw tokens unless the label is unique and encode can bind it again |
| **P34-158** | Med | `@everyone` and `@here` still needed a leading space to notify or strip | Notify, server strip, and client strip use the same start or non-word boundary as the chips |
| **P34-159** | Med | The mention picker ignored caret moves and could splice at a stale `@` | Mention and emoji queries follow the live caret |
| **P34-160** | High | Voice restore could tear down a newer join and leave the UI connected with no room | Restore takes a join generation, `joinVoice` waits for in-flight restore, and a superseded restore cannot dispose the new session |
| **P34-161** | Med | A Speak-denied join tried to publish the mic and showed a LiveKit permission error | Mic publish waits until Speak is allowed, and insufficient-permission publish failures stay listen-only |
| **P34-162** | Med | Restore and Speak remint reapplied stale microphone, speaker, and volume prefs | Device prefs live in refs and are reapplied after connect and remint |
| **P34-163** | Med | Restore treated a failed seat refresh as a missing seat and stopped | Restore retries a refresh transport error and stops only after a successful empty update |
| **P34-164** | Low | Unplugging a saved mic or speaker overwrote the stored device pick | A missing saved device stays stored, and a fallback is written only when nothing was saved |
| **P34-165** | Med | A screen-quality restart could write `screen_on` onto a newer voice or call session | Quality restarts persist flags only when the same session is still current |
| **P34-166** | Med | A camera-quality restart could leave roster `camera_on` false while video was live | Heartbeats keep `camera_on` during the restart, and a successful restart writes the flag back on |
| **P34-167** | Low | Speak remint left a leftover listen-only mic error on screen | A successful Speak remint clears the mic error and re-enables the mic when the user is unmuted |
| **P34-168** | Low | Camera toggles were not locked while start, stop, or quality restart was in flight | Voice and call camera toggles ignore a second click until the current camera operation finishes |
| **P34-169** | Med | Friends Call and Remove Friend stayed hover-only on phones | Those row actions stay visible on touch devices |
| **P34-170** | Med | Mini messenger clipped off short or landscape viewports | Short viewports use the fullscreen mini panel, and panel height can shrink below 400px |
| **P34-171** | Med | Phone category Rename and Create stayed invisible but tappable | Those category buttons stay visible on touch devices |
| **P34-172** | Low | The site mobile menu could stay open after the viewport grew past the desktop breakpoint | Crossing 1024px closes the site menu |
| **P34-173** | Low | The phone voice footer ignored the home-indicator safe area | The footer uses the same safe-area padding as the composer |
| **P34-174** | High | Decline did not stop Join or Start from answering the same 1:1 ring | Join, Start, and open-call banners honor a declined ring until that session ends |
| **P34-175** | High | A 50–90s ghost 1:1 seat blocked re-ring and starter reclaim | A join that never sees the peer in LiveKit is marked ghost, so the next Start rings and can reclaim |
| **P34-176** | Med | A leftover group-join flag could make a 1:1 hangup send `left` and skip the callee inbox | Hangup uses the active 1:1 ring or join target, resets the group flag, and inbox-notifies the peer |
| **P34-177** | High | Focus traps marked click-outside backdrops inert, so phone member sheets could not be dismissed | Dismiss backdrops stay interactive while the rest of the page is inert |
| **P34-178** | Med | Escape on phone category rename closed the sheet and could save the rename | Rename sits on the overlay Escape stack, cancels without committing, and ignores the following blur |
| **P34-179** | Med | The phone channel sheet and site menu could stay open together, so Escape closed the hidden layer | Opening either layer closes the other, including member and voice-chat sheets |
| **P34-180** | Low | Escape during a busy crop closed the big profile and tore down edit | Crop stays on the Escape stack while exporting and ignores cancel until it finishes |
| **P34-181** | High | Unlinking a pending Google identity dropped the confirm lock and left the session alive | Cancel unlinks and revokes every session in one RPC, and raw Google unlinks stay blocked while the link is pending |
| **P34-182** | High | Disconnect Google skipped other-session revoke when session refresh failed | After unlink, other sessions are always revoked, including when refresh fails |
| **P34-183** | High | In-app jumps could inject a fetched message after the user already switched chats | Jumps abort unless the original channel or DM is still open |
| **P34-184** | High | Copied `?msg=` links never fetched the target by id, so older or thread replies missed | Deep links load the row by id, open its thread, and move to the owning chat when needed |
| **P34-185** | Med | Deep-link paging counted each history page twice and stopped around 10 pages | Paging waits for the in-flight page to finish and counts each page once |
| **P34-186** | Med | Bare server `?msg=` links jumped before the channel redirect and burned the handler | Those links wait for a channel, then open the message’s visible channel |
| **P34-187** | Med | Minimizing mini messenger unmounted the shell and dropped the open thread | Minimize hides the panel and keeps the shell mounted so the thread stays open |
| **P34-188** | High | Closing mini messenger could drop or duplicate an in-flight send or GIF/sticker pick | Mini caches the in-flight composer snapshot, restores it after a failed send, and keeps late picks |
| **P34-189** | Med | An aborted upload could lose the draft after switching back to the original chat | Failed drafts and files are always stashed on the send scope and restored when that composer is empty |
| **P34-190** | Med | Optimistic attachment sends rendered a blank bubble | Temp rows use local preview URLs until the signed attachments replace them |
| **P34-191** | Low | An empty edit was treated as cancel, so an attachment caption could not be cleared | Attachment messages can save an empty caption |
| **P34-192** | High | Channel mark-read refresh hid thread mention and reply inbox rows | Refresh keeps thread notifications after the parent channel is marked read |
| **P34-193** | Med | Opening a thread did not keep that thread’s inbox cleared when notifications loaded or arrived later | Open threads re-clear their inbox rows, and refresh ignores those thread ids until the thread closes |
| **P34-194** | Med | The 60s history window rewrote live off-page and thread-starter reply quotes as deleted | Quotes stay jumpable unless the parent is actually older than the live window |
| **P34-195** | Med | Invite People could not deliver into a closed 1:1 | Invite delivery unhides the sender through `ensure_dm_conversation` before inserting the DM |
| **P34-196** | Med | Friends Add search kept a one-shot inbound-ignore check | Search results also follow the live inbound-ignore list |
| **P34-197** | Med | Open profile cards did not refresh inbound ignore | Open cards hide Message, Friend, and Favorite when the live inbound-ignore list changes |
| **P34-198** | High | Jumping to an unloaded message injected a lone row and left a history gap | Jumps fetch only to learn the target, then page a contiguous window instead of splicing one row |
| **P34-199** | Low | Main-channel search dumped thread hits out of time order | Search extras are sorted and merged with main-channel hits chronologically |
| **P34-200** | High | Preview poll dropped reactions and tallies after 100 messages | Public reaction and tally RPCs are chunked in batches of 100 and merged only after every batch succeeds |
| **P34-201** | Med | Preview poll silently loaded an extra history page | The poll uses the same 50-message page size as first load and older pages |
| **P34-202** | Med | Preview reaction and tally RPC errors were treated as empty snapshots | Failed public reaction and tally loads keep the previous snapshot |
| **P34-203** | Med | A transient preview poll error kicked the guest out | Transient chrome misses keep the last good preview; only a confirmed unavailable server tears it down |
| **P34-204** | Low | Discover stats failure zeroed every card | A failed stats refresh leaves the last good member and online counts |
| **P34-205** | High | AutoMod still missed several default-ignorable filler characters | Client and database normalizers strip the full default-ignorable set |
| **P34-206** | High | Category permission save could re-sync channels from a stale catalog | After save, settings re-read live channels and leave unsynced custom maps alone |
| **P34-207** | Med | Create and Edit channel/category modals stayed writable after a timeout started | Timeout closes those modals and refuses new opens while the timeout is active |
| **P34-208** | High | A multiline spoiler leaked when the same line already had a closed spoiler | Lines join while they still have an unclosed spoiler opener |
| **P34-209** | High | Spoilered markdown link labels still navigated and unfurled | Masked spoiler links stay covered until reveal, and their embeds stay spoilered |
| **P34-210** | Med | Revealed spoiler state survived a content edit | Spoilers remount when their inner text changes |
| **P34-211** | Med | Spoiler redaction rewrote visible code | Copy, search, and quote previews leave fenced and inline code intact |
| **P34-212** | Med | A multiline fence failed when the line already had a closed fence | Lines join while they still have an unclosed fence opener |
| **P34-213** | Low | `>>>` quotes only worked at the start of the whole message | A `>>>` line quotes that remainder and every following line |
| **P34-214** | Low | Reply quotes used blocked/ignored copy while lists were still loading | Pending lists show a neutral original-message stub |
| **P34-215** | Low | Mention notification previews dropped `<https://…>` URLs | Previews keep the bare URL before leftover markup is stripped |
| **P34-216** | High | Category UPDATE/DELETE RLS ignored the category-map view check | Those writes now require the same map-view check as the manageable-id list |
| **P34-217** | High | Category permission saves could fail when a synced child denied Manage Permissions | The sync trigger materializes child maps without treating that copy as a channel manage write |
| **P34-218** | Med | Ordinary members could still load fully viewable category maps | Category maps load only for owners, admins, and Manage Channels |
| **P34-219** | Med | Match/Reset was offered in mixed-visibility categories, then failed | Match/Reset copies the live category map through a permission-checked RPC |
| **P34-220** | Med | Settings recovery applied empty category maps after a failed override RPC | A failed override read is treated as a failed category fetch |
| **P34-221** | Low | Sidebar create still targeted mixed-visibility categories | The category create button shows only for fully manageable categories |
| **P34-222** | High | Idle/DND could be overwritten by another session or a boot heartbeat | `heartbeat_presence` stores Idle/DND from `manual_status`, and the first heartbeat waits until that preference has loaded |
| **P34-223** | Med | Last-tab `pagehide` wrote Offline when the page was only backgrounded | `pagehide` no longer writes Offline; Idle still comes from visibility, and a real close goes stale after two minutes |
| **P34-224** | Low | Home DM dots never rechecked the two-minute stale window | The Home sidebar ticks every 30s and treats a live null `lastSeenAt` as authoritative |
| **P34-225** | High | Mention/reply notification previews leaked hidden channel and role names | Previews expand a channel or role only when the recipient can see it |
| **P34-226** | High | DM `@` mentions never created mention notifications | DM send and edit call `notify_dm_mentions` |
| **P34-227** | High | Closed group DMs stayed hidden when the revealing sender was ignored | Group messages unhide remaining participants even when the sender is ignored |
| **P34-228** | High | Group DM file forwards failed after inbound ignore | Group attachment forwards reject only a block or an outbound ignore of the uploader |
| **P34-229** | High | Invite codes were client-chosen and guessable | Invite insert mints the code on the server |
| **P34-230** | Med | Notification click deleted the row before the DM open check | Mention/reply clicks check `dmOpenAllowed` before mark-read |
| **P34-231** | Med | Voice-channel unread badges hid while chat was closed | Voice unread stays visible until that channel's chat is open |
| **P34-232** | Med | Pin notices never inserted because `message_kind` was `text` | Pin notices insert as `default` and surface insert failures |
| **P34-233** | Med | Poll authors could freeze voting with `poll.closed`, and empty polls were accepted | Poll writes reject `closed` and unknown keys, and require non-empty unique question/options |
| **P34-234** | Med | Forwarding a poll dropped the poll | Channel forwards copy `message_kind` and `poll` from the source |
| **P34-235** | Med | Channel forwards of files ignored Attach Files | File forwards list only channels with `ATTACH_FILES` |
| **P34-236** | Low | Copy Text on attachment-only messages copied a private URL | Attachment-only copies use a freshly signed URL |
| **P34-237** | High | Timeout poll could wipe a newer timeout | Timeout polls ignore rows written after poll start and stamp only changed values |
| **P34-238** | High | Chrome hydration could overwrite a newer role reload | Role reloads stamp `memberRoleAtRef` so chrome keeps the newer role set |
| **P34-239** | Med | Server Settings member writes used a stale array and skipped mutation stamps | Settings patches members functionally, and the shell stamps nick/timeout/role writes |
| **P34-240** | Med | Member reloads kept live `joined_at` instead of the snapshot | Snapshot `joined_at` applies unless a join landed after fetch start |
| **P34-241** | Low | View-as stayed on after the previewed role was deleted | A missing preview role exits view-as |
| **P34-242** | Med | Friendship lookup errors painted Add Friend | Friendship errors keep the previous status |
| **P34-243** | Med | Invite People treated profile or invite-history failures as empty and could resend DMs | Those loads throw, and a delivered invite is not sent again |
| **P34-244** | Med | Create Group DM could list hidden friends or open empty | Group create waits for relation lists and refuses a failed friend load |
| **P34-245** | Low | Profile Add Friend / Accept failed with no message | The card shows the friend-request error |
| **P34-246** | Low | Discover membership load failure showed Join for servers you already belong to | Membership errors keep the previous joined set |
| **P34-247** | Low | Invite landing treated preview RPC errors as Invite not found | Lookup errors show a retryable failure |
| **P34-248** | High | Report votes could be moved to another public report | Vote updates freeze `report_id`, `user_id`, and `created_at` |
| **P34-249** | High | Reserved usernames still accepted invisible and NFKC lookalikes | Username checks NFKC-normalize and strip default-ignorables before reserved matching |
| **P34-250** | Med | Report `created_at` was client-writable | Insert forces `created_at`, and updates cannot change it |
| **P34-251** | Med | Max-length bug reports could exceed the 8000-byte `extra` cap | The extra cap is 12000 bytes |
| **P34-252** | High | Checkout could start without a webhook recorder | Checkout stays unavailable unless the webhook secret is set |
| **P34-253** | Low | Last funders disappeared after a later refresh error | A later list error keeps the previous funders |
| **P34-254** | Low | Failed goal load looked like there was no goal | A first goal-load failure shows an error and later failures keep the last goal |
| **P34-255** | Med | Report delete removed files before the row delete | The report row deletes first, then storage cleanup can still remove the author's files |
| **P34-256** | Low | Report detail treated comment/vote/attachment query failures as empty | Those query errors fail the detail load |
| **P34-257** | Low | `/api/server-asset` 500s on malformed `%` encodings | Bad encodings return 400 Invalid asset |
| **P34-258** | High | Generate could set a temp password, then lose it | A lost Edge response does not fall through after the request is no longer open |
| **P34-259** | Low | Forgot password could fail with no error | Network and parse failures show a retry message |
| **P34-260** | Med | Granting Administrator by role edit or ownership transfer left the timeout in place | Those grants clear `timed_out_until` and carryover |
| **P34-261** | Med | Empty category IDs leaked to ordinary members | Fully manageable category ids require Manage Channels |

## Pass 33

Pass 33 closed at `30c1c22` with 121 fixes, 31 commits, and 13 migrations. Fresh full-site hunt after Pass 32 (`c93b2e9`). Parallel audits used the default model only.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P33-1** | High | Sign-out wrote Offline, then closed presence writes, so an in-flight heartbeat could restore Online | Sign-out marks the flag and closes writes first, Offline still writes while closed, and non-offline heartbeats drop while sign-out is in progress |
| **P33-2** | High | Other tabs kept heartbeating Online after another tab signed out | Every tab treats the sign-out flag as Offline, and `storage` on `redsss-signout` closes writes immediately |
| **P33-3** | High | Session kick, failed claim, and Google-link cancel signed out without writing Offline | Those exits use the same Offline-and-close sequence as Navbar sign-out |
| **P33-4** | Med | PresenceFeed kept stale Online when the profiles query failed, and activity-only patches could seed Online | Profiles errors fail closed like presence errors, missing profile rows go Offline, and activity is not applied onto the Online placeholder |
| **P33-5** | High | A server switch could keep the previous server’s channels and rewrite the URL onto them | Chrome, roles, and catalog use separate generations, the shell stays pending until channels belong to the new server, and catalog errors fall back to the chrome snapshot |
| **P33-6** | High | Discover preview dropped `preview=1` and `?msg=` / `?thread=` when the open channel disappeared | The preview poll replaces onto the fallback channel with `preview=1` and keeps those deep-link params |
| **P33-7** | Med | Previous-server stickers and AutoMod rules stayed live after a switch or Home | Server changes and Home clear stickers and AutoMod before the next fetch |
| **P33-8** | High | Channel and category permission saves wrote a stale overwrite map and could replace a newer catalog | Saves re-read the live row and abort on drift, and catalog updates merge functionally |
| **P33-9** | High | Category delete still failed when the FK unlink hit Manage Channel scope | The materialize flag stays on through the unlink, and a missing category skip covers the same write |
| **P33-10** | High | Mixed-visibility categories still offered rename, Delete, and Permissions | Those actions hide unless `list_fully_manageable_category_ids` includes the category |
| **P33-11** | Med | Channel create and move pickers listed categories the actor cannot place into | Pickers keep only fully viewable categories, and Create Channel maps the placement error |
| **P33-12** | High | Members could add or remove roles on the owner or equal/higher members | Role pills and Add role follow the same hierarchy as kick and ban |
| **P33-13** | Med | Timeout Remove ignored hierarchy | Remove shows only for members the actor can moderate |
| **P33-14** | Med | Unban was offered for bans the actor cannot lift | Bans load `banned_by`, and Unban hides unless the actor placed the ban or outranks the banner |
| **P33-15** | Med | Role permission toggles looked editable for bits the actor does not hold | Those toggles disable unless the actor is owner or admin |
| **P33-16** | Med | Invite Delete showed on invites the actor cannot revoke | Delete shows only for the creator, owner, or Manage Server |
| **P33-17** | High | Timed-out managers still got a fully enabled Server Settings UI | Settings stay open read-only with a timeout notice, and manage actions stay locked |
| **P33-18** | High | Incoming call ring ignored the Escape stack, so Escape closed a layer underneath | The ring registers Decline on the overlay Escape stack |
| **P33-19** | Med | Leave Server dialog ignored the Escape stack | Escape closes the Leave dialog before lower sheets |
| **P33-20** | High | Mobile channel sheet closed on Escape outside the overlay stack | The sheet registers on the shared Escape stack and keeps the Tab trap |
| **P33-21** | Med | Minimized call bar covered thread Close, preview banners, and phone mini chrome | The bar offsets for search, server chrome, thread, preview/view-as, and phone mini |
| **P33-22** | Med | Site mobile nav ignored the Escape stack | Open mobile nav closes on Escape through the shared stack |
| **P33-23** | High | Off-page thread starters missed live votes, reactions, edits, and deletes | Starter and search rows join the same lookup and realtime patch path as timeline messages |
| **P33-24** | High | Main-channel search hits never loaded reactions or poll votes | Search extras fetch reactions and votes, and vote/react resolve against those rows |
| **P33-25** | High | Archived thread replies in search stayed writable in the UI | Archived replies lock the same way archived starters do |
| **P33-26** | Med | Poll options stayed clickable when the timeline was read-only | Poll cards disable voting when the timeline or row is read-only |
| **P33-27** | Med | Losing Add Reactions also blocked removing your own reaction | Existing pills stay removable; new reactions still need Add Reactions |
| **P33-28** | High | Timeout still showed edit, delete, reply, and poll controls | Timed-out timelines are read-only, and delete refuses timeout before the optimistic remove |
| **P33-29** | High | Same-server member reloads could drop joins, revive leaves, and restore stale roles | Member snapshots merge with live joins, leaves, nicknames, timeouts, and roles |
| **P33-30** | High | An in-flight server-list load could put a kicked public server back on the rail | Self leave bumps the membership epoch, tombstones the server, and drops it from later GETs |
| **P33-31** | Med | Role reload could wipe a newly joined member’s roles | A live member missing from the role snapshot keeps their current roles |
| **P33-32** | Med | A voice DELETE refetch could hide a fast rejoin | An empty refetch removes the seat only when the local row is not newer than the DELETE |
| **P33-33** | Med | Overlapping last-message recomputes could resurrect channel unread | Each channel keeps a recompute sequence and ignores stale writes |
| **P33-34** | High | Administrators could reorder roles at or above their rank through `swap_server_role_positions` | The swap RPC applies the same hierarchy check to Administrators; only the owner skips it |
| **P33-35** | Med | Same-server member stub merge could still overwrite live nicknames before hydration | Same-server stub merge keeps live nickname, join time, timeout, and roles |
| **P33-36** | High | Spoiler text inside markdown link labels rendered in the clear | Link labels run through the same inline parser as the rest of the message |
| **P33-37** | High | Copy Text copied unrevealed spoilers and spoiler attachment URLs | Copy redacts spoilers and skips attachment URLs when any file is marked spoiler |
| **P33-38** | High | Forwarded messages still printed hidden authors’ names | Forwards stamp `userId`, and the timeline omits the name when that author is hidden |
| **P33-39** | Med | Unrevealed spoiler covers left inner links, videos, and downloads keyboard-reachable | Hidden spoiler content is `inert` until reveal |
| **P33-40** | High | GIF or sticker picks vanished if send started during download | Send waits for in-flight picks before snapshotting attachments |
| **P33-41** | High | 1:1 DM send could continue after a chat switch and paint into the new conversation | After every await, send aborts unless the live conversation and scope still match |
| **P33-42** | Med | 1:1 send could wipe text typed during the block check | The composer disables while sending, and draft clear keeps text that no longer matches the snapshot |
| **P33-43** | Med | Failed DM send restored the reply but not the ping toggle | DM restore puts the captured reply ping back |
| **P33-44** | High | Edits checked length before mention and emoji encoding | Channel and DM edits enforce `MESSAGE_MAX` on the encoded stored text |
| **P33-45** | High | `?msg=` jumps could burn while the timeline was still gated | Jumps wait for relation lists, inbound lists, and 1:1 DM readiness before highlighting or giving up |
| **P33-46** | High | A closed DM URL still painted hidden conversation content | Home DMs stay unavailable until the inbox row exists and unhide succeeds |
| **P33-47** | High | Session expiry could skip login while the messenger shell was not actually mounted | `MessengerShell` sets the mounted flag itself, and the guard redirects unless that real shell is up |
| **P33-48** | High | An open-thread starter stayed visible after the live history window closed | Starter injection and the history pruner drop a starter older than 60 seconds |
| **P33-49** | High | Pinning an off-page thread starter left the thread pane stale | Pin toggles patch `openThreadStarter` the same way edits and deletes already do |
| **P33-50** | High | Canceling a pending Google link left the Google-login session alive, so that browser could enter the app after unlink | Cancel revokes other sessions created at or after the Google identity, then unlinks and signs out locally |
| **P33-51** | Med | A transient heartbeat or `getUser` failure treated the seat as lost and signed the real session out | Heartbeat returns lost only for 401/403 or a missing session; transport errors leave the seat alone |
| **P33-52** | High | Declining a 1:1 ring was not sticky, so invite resend or recover could show the incoming modal again | Decline, timeout, and local dismissals remember the conversation until the ring window ends, and invite/recover/accept ignore that id |
| **P33-53** | High | Hanging up during 1:1 connect could leave the caller seat and session behind and ghost-ring the peer | Hangup tears down the seat from connection, outgoing, or in-flight join, and a cancelled join drops the seat unless a newer join still owns it |
| **P33-54** | High | Existing 1:1 DMs still opened after the peer ignored you | `openDm`, `startDm`, conversation landing, and `?dm=` check either-side ignore before unhiding or navigating |
| **P33-55** | Med | Add Friend still appeared after the other person ignored you, then failed | Friend requests check either-side ignore, and search/profile hide Add and Accept for inbound ignore |
| **P33-56** | High | A conversation missing from the inbox, including a newly created group, showed Unavailable | New groups wait for the inbox refresh, and a participant row that is not loaded yet stays on Checking |
| **P33-57** | Med | A group DM not yet in the inbox painted as a 1:1 unread | Unknown conversations skip the optimistic unread row and wait for the summary refresh |
| **P33-58** | Med | A failed favorites fetch cleared every star | Failed favorite loads keep the previous set |
| **P33-59** | High | A matching thread extra hit stopped main-channel search from paging older history | Main-channel search pages while loaded main-channel matches are empty, ignoring extra hits |
| **P33-60** | High | Thread extra hits only searched the newest content window, so older decoded or poll matches never appeared | Extra hits query poll text and page older thread rows, then match decoded text like the timeline |
| **P33-61** | High | Extra thread hits stubbed reply parents as deleted, so jump-to-reply died | Extra hits hydrate with parent fetch and the same history-window quote stub as the timeline |
| **P33-63** | High | Channel mention encode used every server member, including people who cannot view the channel | Send and edit encode against the same visible, unhidden members as the picker |
| **P33-64** | High | A unique user nick that matched a role name encoded as a role ping | Picker uniqueness counts role names, colliding labels insert ID tokens, and encode skips colliding user labels and duplicate role names |
| **P33-65** | Med | DM mention encode still bound hidden members the picker had dropped | DM send and edit encode only unhidden participants |
| **P33-66** | High | Friend invites stayed Invited after the inviter left, so a rejoin could not send again | Leave, kick, and ban also delete friend invites the departing member sent |
| **P33-67** | High | A non-owner leaving deleted the server permanent invite they had created | Permanent invites reassign to the owner on leave, kick, or ban; only temporary invites are deleted |
| **P33-68** | High | Channel-only Create Invite could mint the server permanent invite | Permanent inserts need server Create Invites and no channel, and lookups ignore channel-scoped rows |
| **P33-69** | Med | Two permanent-invite creates racing showed an error instead of the winning link | A unique conflict reloads the existing server permanent invite |
| **P33-71** | High | The 8-second preview poll never started without an open channel | The poll runs for any preview server, even when no guest-visible channel is open |
| **P33-72** | High | Preview poll kept deleted or edited older messages after the guest paged up | Each poll re-fetches public history through the oldest loaded timestamp and reloads reactions and tallies |
| **P33-73** | Med | A recovered preview could keep the first-load error banner | A successful preview poll clears the error the same way the first load does |
| **P33-74** | High | `discover_server_stats` was executable by `anon` and leaked public-server presence aggregates | Execute is revoked from `anon`, and the function returns rows only for a signed-in user |
| **P33-75** | High | Channel auto-mark never retried when mention or reply rows loaded or arrived late | Auto-mark also depends on unread notifications and channel/DM rows, so a focused chat clears late bell items |
| **P33-76** | High | Read-cursor upserts could still rewind across tabs | Non-rewind writes update only when the stored cursor is older, and insert only when no row exists |
| **P33-77** | High | DM mark-read and mark-all could snap back on reconnect because write times were not stamped | DM auto-mark and mark-all stamp the same write-time refs channel reads already use |
| **P33-78** | High | Channel deletes left stale pins in the pins panel until a reload | Channel delete drops the pin extra immediately and restores it if the delete fails |
| **P33-79** | Med | Ignored 1:1 DMs still showed Pin even though the server rejects those pins | Pin is hidden and refused while a 1:1 is blocked, ignored, or still checking |
| **P33-80** | High | Forward still listed channels in servers where you are timed out | `list_forward_channels` skips timed-out servers, and Forward stays closed while the current server timeout is active |
| **P33-81** | High | Switching big profiles could show the previous friend’s note and favorite | The modal remounts per profile, clears note and favorite immediately, and ignores stale save completions |
| **P33-82** | Med | Saving your profile dropped tags and presence fields on the open card | Save keeps tags and presence fields, and the open card merges instead of replacing |
| **P33-83** | Med | The small profile card offered Block or Unignore before those lists loaded | Block, Unblock, Ignore, and Unignore wait until the lists are ready |
| **P33-84** | High | Ignored occupants were audible and visible in server voice until block and ignore lists loaded | Voice join and restore wait for those lists, and remote media stays detached until they are ready |
| **P33-85** | High | Granting Speak mid-session unlocked the UI without reminting the LiveKit token | Speak restore remints a publish token and reconnects before mic, camera, and screen unlock |
| **P33-86** | High | Synced channel create and duplicate could keep a stale client overwrite map and unsync the new channel | Synced inserts inherit the live category map, create and duplicate re-read that category first, and the sync trigger runs before manage-scope checks |
| **P33-87** | High | Ban upsert treated a 0-row write as success and could kick without an active ban | Ban requires a returned `server_bans` row before membership delete, message purge, or UI updates |
| **P33-88** | High | A failed other-session revoke after password change retried with the old password | After a successful password update, retry only signs out other sessions |
| **P33-89** | High | Avatar and banner GIF blocking was client-only | `profile-assets` rejects GIF uploads, and profile URL checks reject `.gif` paths |
| **P33-90** | High | Timed-out members could delete channel attachments after leave or kick | `member_is_timed_out` also honors unexpired `timeout_carryover` rows |
| **P33-91** | High | Closed DM URLs still loaded history into the client | History, reconnect, realtime, and older paging wait until the conversation is actually open |
| **P33-92** | High | Unread badges could include blocked or ignored senders before relation lists loaded | DM and channel INSERT handlers skip unread bumps until those lists are ready, then refresh |
| **P33-93** | High | AutoMod mention expansion ignored Unicode-blank nicknames and rewrote `\\` in labels | Expansion uses the same trim as the UI and plain token replace |
| **P33-94** | High | Manage Messages could insert arbitrary channel system messages | Client `is_system` inserts must match the pin-notice suffix |
| **P33-95** | High | 1:1s stayed in inbox, previews, and unread after the peer ignored you | `list_inbound_ignorers` loads those peers, inbox and unread hide them, and `get_unread_summary` uses either-side ignore |
| **P33-96** | High | Ignored 1:1 URLs still loaded history and could paint inbound-ignore messages | History, realtime, pins, and the timeline wait until the 1:1 is neither ignored nor still checking ignore |
| **P33-97** | Med | An open 1:1 did not notice a mid-chat inbound ignore | Ignore is polled every 4s, Call stays hidden until the check is false, and a true result bounces Home |
| **P33-98** | Med | Channel INSERT still advanced sidebar unread dots before block and ignore lists loaded | `lastMessageAt` and last-message fetches wait for those lists |
| **P33-99** | High | Speak remint ran on every join and could drop a live LiveKit session | Remint only when the current token cannot publish, overlapping remints are blocked, and a failed remint leaves voice |
| **P33-100** | High | Live 1:1 calls hung up when a peer heartbeat was older than 50s | Answered calls use the 90s seat window, heartbeat on wake, and stay up while the LiveKit peer is present |
| **P33-101** | High | Friends → Call could no-op before block and ignore lists loaded | `startCall` waits for those lists and returns whether the call started, and Navbar retries until it does |
| **P33-102** | Med | Call inbox and control channels had no `CHANNEL_ERROR` recovery | Those channels resubscribe and recover missed invites, including after hide lists become ready |
| **P33-103** | Med | Voice restore could leave a ghost seat if hide lists timed out | Restore leaves voice when `startSession` fails |
| **P33-104** | High | AutoMod mention expansion could hang channel writes if a label contained the same token | Replacement is one-pass, and channel/role names cannot contain mention tokens |
| **P33-105** | High | Pin-notice system messages still accepted arbitrary prefixes | Client system inserts must match the actor username notice and cannot carry attachments, polls, or threads |
| **P33-106** | Med | Server icons still accepted GIFs on the server | `server-icons` rejects GIF uploads and `.gif` icon URLs, and `/api/server-asset` will not serve icon GIFs |
| **P33-107** | Med | Stickers could still be GIFs through the shared emoji bucket | Sticker URLs must be PNG or WebP under that server’s `stickers/` folder |
| **P33-108** | High | Reports owner power still keyed off the username `Red Creeper` | `is_reports_owner` uses the owner UUID, owner badges use that UUID, and the owner username cannot be renamed |
| **P33-109** | High | Image-only report comments failed the DB body check | Empty comment bodies are allowed when the client still requires text or an image |
| **P33-110** | Med | A failed comment image upload left the comment posted, so retry duplicated it | A successful insert clears the composer and shows an upload warning |
| **P33-111** | Med | Owner password-help polling could wipe the request list and clear errors | Quiet polls keep the previous list and error until a successful refresh |
| **P33-112** | Low | Funding “Total raised” stayed `$0` if the total RPC failed | A failed first total load shows an error, and later failures keep the last good total |
| **P33-113** | High | Channel and group DM mentions encoded before hide lists loaded, so `@Name` stayed plain text | Those sends and edits wait for the lists, and the composers stay disabled until then |
| **P33-114** | Med | Channel send wiped text typed while a GIF or sticker was still downloading | Send locks before that wait and keeps extra typed text |
| **P33-115** | Med | Pinning a thread reply from main-channel search left the search row stale | Pin, rollback, and server-mismatch paths also patch `searchExtraHits` |
| **P33-116** | Med | Open main-channel search missed live thread replies | Channel INSERT appends matching thread replies into the extra-hit list |
| **P33-117** | Med | Arrow-up edit ignored the active search filter | Empty-composer Arrow-up uses the visible search results |
| **P33-118** | High | Category channel inserts could skip sync and ignore private category overrides | Inserts into a category inherit the live map unless the actor writes a nonempty unsynced custom map |
| **P33-119** | High | Duplicating a synced channel unsynced the copy when the actor had Manage Permissions | Synced sources stay inherited, and Duplicate hides when the category is not fully viewable |
| **P33-120** | Med | Server Settings Create Channel could default onto a mixed-visibility category | The default is the first fully manageable category, otherwise No category |
| **P33-121** | Med | Timed-out managers still saw enabled channel and role write controls | Create, rename, delete, match category, and New Role stay locked while timed out |
| **P33-122** | High | Closing Account Settings after a password change dropped a failed other-session revoke | Pending revoke survives close and remount, and close retries `signOut({ scope: "others" })` plus `revoke_other_auth_sessions` |
| **P33-123** | Med | Timed-out Server Settings still offered kick, ban, timeout, nick, invite, icon, emoji, sticker, and AutoMod writes | Those controls and handlers stay locked while timed out |

## Pass 32

Pass 32 closed at `c93b2e9` with 99 fixes, 29 commits, and 14 migrations. Fresh full-site hunt after Pass 31 (`2b3c68b`). Parallel audits used the default model only.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P32-1** | Med | An open-thread load could rewrite the timeline after a thread switch or catalog refresh, because the write used the effect closure instead of the live thread ref | Thread loads abort unless the same channel and thread are still open, including after the parent stub await |
| **P32-2** | Med | An older thread page could still write messages, `threadHasMore`, and the loading flag after a switch | Older-page writes recheck the live channel and thread after every await, and switching chats clears the loading flag |
| **P32-3** | Med | A DM history load could apply the previous conversation’s reactions, `hasMore`, and loading state after a switch | Those writes run only while the same conversation request is still current |
| **P32-4** | Med | Reconnect recover could paint a stale timeline over newer thread replies or live rows that arrived during the parent stub | Recover rechecks the live channel or DM, then re-merges temps, thread replies, and rows newer than the fetch |
| **P32-5** | Med | Preview reconnect and the 8-second poll replaced the timeline with only the latest public page | Preview recover merges the latest page, keeps older paged rows, and refreshes `channelHasMore` |
| **P32-6** | Med | Pin reload on reconnect resurrected extras that had been unpinned while offline | Reload replaces `pinnedExtra` with the fetched pin set, keeping a previous extra only if it was pinned during the request |
| **P32-7** | Med | Channel-thread catalog reloads had no generation guard, so an older snapshot could restore a deleted thread or drop a new one | Catalog writes ignore stale requests, keep the previous list on RPC error, and create-thread writes bump the same generation |
| **P32-8** | High | Losing Speak during a camera or screen quality restart could leave the new publish up, because the restart was not treated as in-flight | Quality restarts set a pending flag, Speak lock stops that publish, and a finished restart turns camera/screen off if Speak is gone |
| **P32-9** | Med | A dead or unplugged camera left `camera_on` true, so the button and roster icon stayed on | Local mute/unmute now refreshes camera/screen streams, and a dropped camera persists `camera_on: false` |
| **P32-10** | Med | Screen quality presets never constrained capture, so 1080p and 4K shared the same picker defaults | Screen capture asks for the active preset resolution and frame rate, with a Safari 17 unconstrained fallback |
| **P32-11** | Med | DM calls had no device pickers, and output volume only applied at join | Calls expose the same device lists, setters, and live output volume as server voice |
| **P32-12** | Med | Input Volume never changed mic gain, and the voice meter applied the slider twice | A gain processor scales the published mic, and the meter uses that level once |
| **P32-13** | Low | Firefox treated a dismissed screen picker as a system denial | Ordinary `NotAllowedError` stays a silent cancel; only an explicit system denial surfaces as an error |
| **P32-14** | High | A send that finished after a chat switch cleared the sending lock, so the newly opened chat could start a second overlapping send | Each send owns a lock generation, and only that generation may clear `sending` |
| **P32-15** | Med | Switching chats while a GIF or sticker downloaded dropped the pick | The download still attaches to the original chat through `chooseFiles(..., startScope)` |
| **P32-16** | Med | Files added by paste or drop during a send were kept on failure and the original attachments were discarded | Attach, paste, drop, GIF, and sticker picks are ignored while a send is in flight, and restore merges the original snapshot back in |
| **P32-17** | Med | Message length was checked before emoji and mention expansion, so a legal draft could fail insert as too long | Slash, shortcode, and mention encoding run first, then `MESSAGE_MAX` is enforced on the stored text |
| **P32-18** | High | A 1:1 DM composer could open and send before block and ignore lists loaded | The 1:1 composer stays on Checking conversation until those lists are ready, and `sendDm` refuses the send until then |
| **P32-19** | Med | Friends → Call could fail while the voice stack was still loading, because the retry reused a stale null `call` from the click | Call start reads a live ref and waits until `startCall` exists or the load times out |
| **P32-20** | High | Minimizing mini messenger left `shellMounted` true, so session expiry did not send the host page to login | `shellMounted` is true only while the mini shell is actually rendered |
| **P32-21** | High | Any member could wipe live voice seats by calling `cleanup_stale_voice_states` with a zero or negative `max_age` | The function ignores the client window and always uses 180 seconds |
| **P32-22** | High | A missing-seat heartbeat rewrite could restore a timed-out, kicked, or blocked occupant, or leave LiveKit up after a failed rewrite | Rewrite rechecks View, Connect, timeout, and block, and leaves if the rewrite fails or the seat is still missing |
| **P32-23** | High | Speak revoke could still republish camera or screen after a quality restart | Publish stays locked until Speak returns, quality restarts refuse to start tracks while locked, and Speak deny uses the full lock path |
| **P32-24** | Med | The main voice roster load replaced the whole seat list and could drop a join or revive a leave | Roster loads merge by `updated_at`, honor leave tombstones, and keep rows that arrived after the fetch started |
| **P32-25** | High | Opening a closed DM from a notification or conversation URL showed Unavailable because the inbox hides `hidden` threads | Landing on a home DM unhides the participant row after the same block/ignore checks as `openDm`, then reloads threads |
| **P32-26** | Med | Voice device menus could cover an incoming call and ignored the overlay Escape stack | A ring closes the menus, the incoming overlay sits above them, and Escape uses the shared overlay stack |
| **P32-27** | Med | A failed ignore-list fetch could republish ignored friends in Friends | Ignore fetches fail closed through a ref, and edges stay unchanged unless both block and ignore lists load |
| **P32-28** | High | Decline or Cancel could delete a friendship that had already been accepted | Those actions abort unless the row is still pending, and the delete requires `status = pending` |
| **P32-29** | Med | Friends → Message still ran after the peer ignored you, then dumped the user on Home | Message uses the same ignore check as Call, and a failed DM open shows the error instead of routing Home |
| **P32-30** | Med | Home’s online-friends count could include ignored friends while block/ignore lists were still loading | The strip stays on Checking who’s online until both lists have loaded |
| **P32-31** | Med | Friend favorites did not reload after a direct account switch | Favorites clear and reload for the signed-in user, ignoring stale responses |
| **P32-32** | High | Thread search could show hidden or history-gated messages that the timeline still hides | Extra thread hits use the same hide, channel, and live-history rules as the timeline |
| **P32-33** | Med | Thread search missed on-screen mention names because it only matched stored tokens | Search also loads recent thread rows and matches decoded mention text, nicknames, and poll text |
| **P32-34** | Med | Jumping from a search hit in a thread closed search first and then looked on the main timeline | Jump resolves the thread from extra hits before search closes, then opens that thread |
| **P32-35** | High | Mention picker labels could still collide with another member’s nickname or username | Picker labels use the same uniqueness set as encode, and a fully colliding name inserts the `<@id>` token |
| **P32-36** | High | The default `@everyone` role was still mentionable and could ping every member of that role | Default roles are excluded from mention suggestions and role encode; `@everyone` / `@here` stay the broadcast path |
| **P32-37** | High | Blocking one group member could make the remaining visible peer look like a 1:1 and bounce the whole group Home | Group opens load `is_group` first and skip the 1:1 block/ignore bounce |
| **P32-38** | High | An ignored 1:1 DM could still be edited because the pin UPDATE policy only checked block | The pin policy and pin trigger now use the same block-or-ignore gate as author edits |
| **P32-39** | Med | An open group DM header and composer used the first member’s nickname as the title | Group headers and composer placeholders use the group name |
| **P32-40** | Med | Mention maps labeled the first group member with the group title | Group participant labels come from nicknames/usernames, never the group title |
| **P32-41** | Med | Missed-call system rows counted as DM unreads | DM unread summary and inbox activity skip `is_system` rows |
| **P32-42** | Med | Optimistic DM unread rows painted a group as a 1:1 until the next refresh | `noteDmActivity` carries `is_group` and `group_name` onto the optimistic row |
| **P32-43** | High | Logout could race a heartbeat and recreate the account seat, so the next login looked already in use | Sign-out is visible to every tab, heartbeat will not reclaim a seat while signing out, and `SIGNED_OUT` releases the seat |
| **P32-44** | High | Owner password reset left the target signed in, and the client could reclaim the deleted seat with a still-valid JWT | Guard and proxy use `getUser()`, heartbeat auth failures count as lost, and a revoked session cannot reclaim the seat |
| **P32-45** | Med | Unrevealed spoilers still showed custom emoji, color emoji, and mention chip shapes | Spoiler covers hide nested images and set inner content to opacity 0 while keeping layout width |
| **P32-46** | Med | The Forward modal printed spoiler text in the clear | Forward previews run `redactSpoilers` after mention decoding |
| **P32-47** | High | The media lightbox could page into unrevealed spoiler images and videos | Unrevealed spoilers stay out of the lightbox until that item is revealed |
| **P32-48** | High | Reply quotes from inbound blockers leaked until that list loaded | Messages and reply quotes stay hidden until the inbound block list is ready |
| **P32-49** | Med | Overlapping pin and unpin requests could finish out of order | Pin toggles ignore stale responses and apply the latest server `pinned` value |
| **P32-50** | High | Thread starter IDs were still readable through table SELECT and Realtime | Authenticated can no longer SELECT `starter_message_id`, and Realtime omits that column |
| **P32-51** | Med | `list_channel_threads` hid starters that Manage Messages viewers could still read | Starter visibility uses the same author-read rule as message SELECT |
| **P32-52** | High | Archived thread starters still accepted votes, reactions, and edits from the main channel | Archived starters are write-locked unless the actor is the owner or can manage messages |
| **P32-53** | High | Archived thread replies could still be deleted, and reactions could still be removed | Message delete and reaction delete honor the archived-thread write lock |
| **P32-54** | Med | Opening an old thread injected its starter into the main timeline and skipped a history gap | The open thread keeps its starter in separate state, and main-channel paging ignores that injected row |
| **P32-55** | High | Thread replies to the starter message were rejected as a different thread | Replies may target the same thread or that thread’s starter |
| **P32-56** | High | Manage Channels could create or move a channel into a category they cannot fully view, leaking that private category’s name and overwrite map | Channel insert and category moves now require the same full-view rule as category UPDATE; empty categories stay allowed |
| **P32-57** | Med | Server Settings still showed Permissions, Rename, and Match category from server-level roles after a channel overwrite denied them | Those controls now use channel-level Manage Permissions and Manage Channel, matching Edit Channel |
| **P32-58** | Med | Server Settings kept showing live presence after an either-side block, and a failed presence poll could leave that snapshot stuck | Members tab treats either-side blocks as Offline, and the presence feed refetches watched users when `blocked_users` changes |
| **P32-59** | Med | Friends Add search kept a one-shot inbound-block check, so a later block could leave live Online/Idle/DND on the result row | Search rows follow the live inbound block list and hide presence until that list is ready |
| **P32-60** | Med | Opening an already-blocked profile immediately closed the card, so the blocked-card Unblock UI never stayed up | Cards close only when a block is applied while that card is already open |
| **P32-61** | High | Manage Channels could write channel permission overwrites on create or duplicate | Insert now requires Manage Permissions unless the map is empty or an exact synced category copy; Private Channel is hidden without that permission |
| **P32-62** | High | AutoMod ignored attachment names, including later attachment-only edits | AutoMod scans attachment names and runs on attachment updates; the composer checks filenames before send |
| **P32-63** | Med | AutoMod keyword match was bypassed by zero-width and other format characters | Client and database NFKC-normalize and strip format characters before matching |
| **P32-64** | Med | Duplicate Channel treated failed sibling position updates as success | Every sibling shift must return a row, and the copy is inserted only after those shifts succeed |
| **P32-65** | High | A leftover 1:1 session kept the crashed caller as starter, so a reverse Start Call never rang through | `ensure_dm_call_session` reclaims a stale 1:1 session, resets `started_by` and `created_at`, and drops the stale peer seat |
| **P32-66** | High | Accept and the live ring still treated a crashed caller’s leftover session as live | Ring, poll, recover, and Accept require a caller seat heartbeating within 50s; Accept leaves after 8s if the caller never joins LiveKit |
| **P32-67** | Med | Closing a DM during an incoming ring cleared the local modal without declining the caller | Close declines the incoming ring first, then hides the conversation |
| **P32-68** | High | Sign-out never wrote Offline, so other viewers could keep seeing Online for up to two minutes | Sign-out writes Offline while still authenticated, then serializes presence writes so a later Online heartbeat cannot land |
| **P32-69** | Med | A failed presence poll could keep a blocked user’s cached Online snapshot | Block changes immediately mark that watched user Offline, and a failed poll fail-closes blocked or inbound-hidden users |
| **P32-70** | Med | A typing snapshot that finished after a DELETE could resurrect the typer for up to 10 seconds | Open-chat and inbox snapshots ignore rows deleted at or after the snapshot started |
| **P32-71** | Med | Typing could show blocked or ignored members while block/ignore lists were still loading | Typing stays hidden until outbound block/ignore lists and inbound blocks are ready |
| **P32-72** | High | A default-role UUID overwrite could re-allow a channel after an `@everyone` View deny | Permission checks skip the default role id, and overwrite writes reject that UUID in favor of `@everyone` |
| **P32-73** | High | A Manage Roles member could DELETE a higher role from themselves and skip hierarchy | Self role removal now uses the same rank check as managing anyone else |
| **P32-74** | Med | Server Settings could save a stale role permission map and restore bits another manager just removed | The roles editor reloads on live role changes and refuses a save if the loaded row is stale |
| **P32-75** | Med | View-as-role search could keep older thread hits in memory even after the timeline hid them | Extra thread hits are dropped with the same 60-second history window before they enter search state |
| **P32-76** | Med | Role reorder used two independent updates and could leave two roles on the same rank | Rank swaps run in one RPC, positions are unique per server, and the live duplicate rank was repaired |
| **P32-77** | High | Missing channel read cursors counted pre-join history as unread | Unread is floored at `joined_at`, missing cursors were backfilled, and new channels seed reads for current members |
| **P32-78** | High | A slow DM mark-read could rewind a newer cursor and resurrect unread | DM cursor writes are queued per conversation and refuse to move backwards unless mark-unread rewinds |
| **P32-79** | High | Mark all and mark-server-read could overwrite a mark-unread rewind | Those writes now go through the per-channel queue and skip if a newer unread generation started |
| **P32-80** | Med | Voice chat never marked read, so mention bells and unread stayed stuck | Voice channels use the same last-message, unread, sidebar, and auto-mark path as text when chat is open |
| **P32-81** | Med | A failed mark-unread still toasted success and then lost the unread state on refresh | A failed rewind restores the previous cursor and shows an error instead of success |
| **P32-82** | High | Public rejoin could spoof `joined_at` and restore old mention/reply notifications | Membership insert always stamps `joined_at` to now, clients can no longer insert that column, and leftover mention/reply rows are deleted on join |
| **P32-83** | High | The server owner could ban themselves and lose membership while keeping owner powers | Ban rejects self and owner targets, and ban effects no longer delete the owner membership row |
| **P32-84** | High | Timed-out members could delete scoped channel attachments after losing View Channel, because the timeout lookup failed open | Delete and upload resolve the channel server through a definer helper and fail closed when the channel cannot be resolved |
| **P32-85** | High | Closing a DM left reply inbox rows that could reopen as an unavailable chat | Hidden DM reply notifications are no longer visible, hide deletes those rows, and notification clicks unhide the conversation first |
| **P32-86** | Med | Friend accepted/declined/removed notifications stayed SELECT-readable after block or ignore | Those rows are hidden and deleted when the actor is blocked or ignored |
| **P32-87** | High | `/api/livekit/token` still minted 2-hour tokens for stale voice and call seats the roster already hid | Minting requires a fresh seat (180s voice, 90s calls), stale identities are dropped from LiveKit, and tokens last 10 minutes |
| **P32-88** | High | Ignored 1:1 DMs and reply quotes could open or leak authors before block/ignore lists loaded | Opening, bouncing, and rendering 1:1 DMs wait for those lists, and reply quotes stay hidden until the lists are ready |
| **P32-99** | Med | A pending 1:1 DM still showed the peer name in the header and empty state before block/ignore lists loaded | Those titles stay generic until the relation lists are ready |
| **P32-89** | Med | Discover preview kept stale channels, members, and older-page state after the 8-second poll | The poll reloads public preview chrome, leaves a channel that disappeared, keeps older history already loaded, and does not reset `channelHasMore` after the guest paged older |
| **P32-90** | High | A failed session revoke left owner password-reset requests stuck in `processing` | Revoke failure reopens the request so Generate can be retried |
| **P32-91** | Med | Private-channel member lists and mention pickers still showed members who could not view the channel | The channel roster keeps only the owner and members with View Channel |
| **P32-92** | Med | A denied category delete still detached viewable channels first | Category delete no longer detaches channels up front; the existing delete trigger and FK handle a successful delete |
| **P32-93** | Med | Channel Create Invite allows could not create invites, and Invite People kept stale Joined/Invited rows | Channel Create Invite can mint a channel invite, and the modal follows the live member list |
| **P32-94** | Med | Deleted DM pins stayed listed, mark-unread could snap back on reconnect, and thread replies offered a no-op Mark Unread | DM deletes drop pin extras, mark-unread keeps the local rewind while the write is in flight, and thread replies hide Mark Unread |
| **P32-95** | High | AutoMod missed visible mention labels and thread names, and re-forwarding a scoped file required the original channel or DM | AutoMod expands mention labels and scans thread names, and forwards succeed when the sender can read any copy |
| **P32-97** | Med | AutoMod still skipped legacy `attachment_url` names, and thread-name scans exempted the original creator instead of the member renaming the thread | Message AutoMod scans legacy attachment URLs and basenames, mention expansion is case-insensitive, and thread AutoMod uses the acting member |
| **P32-96** | High | A pending Google-link session could change password or email, and Account Settings changed passwords without the current password or signing out other sessions | Auth user updates reject password/email changes while the Google link is pending, and password change requires the current password and signs out other sessions |
| **P32-98** | High | The pending Google-link Auth trigger never fired because GoTrue updates `auth.users` without the user JWT, and password change did not fail closed if other sessions stayed alive | Pending password/email changes are blocked unless an owner reset is in progress, and password change revokes every other Auth session |

## Pass 31

Pass 31 closed at `2b3c68b` with 61 fixes, 20 commits, and 15 migrations. Fresh full-site hunt after Pass 30 (`b18982a`). Parallel audits used the default model only.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P31-1** | High | Category RLS asked `channels` through the viewer's own SELECT, so hidden private channels disappeared and a Manage Channels member could read or change a category they cannot view | `private.category_has_channels` and `private.category_has_unviewable_channel` see every channel in the category. Empty-category manage access stays only when the helper reports zero rows |
| **P31-2** | High | Losing View Channel through an overwrite often never reached the victim, because Realtime does not deliver an UPDATE they can no longer SELECT | The open server refetches viewable channels every 15s, and a View Channel history error reloads the catalog immediately |
| **P31-3** | Med | Voice roster broadcasts could apply after a server switch, and a late remove could drop a seat that had already moved | Roster fetches ignore cancelled or stale-server results, and a remove drops the user only when they are no longer seated on that server |
| **P31-4** | Med | The View Channel roster reload replaced the whole seat list and could resurrect someone who had just left | The reload merges by `updated_at`, honors leave tombstones, and keeps only seats in currently visible voice channels |
| **P31-5** | Med | A failed pin or unpin could restore the previous channel’s pins after a switch | Rollback runs only if the original channel or DM is still open, and the pins list ignores extras from another scope |
| **P31-6** | Med | Typing snapshots and late deletes could paint or clear typers on the newly opened channel or DM | Typing applies only while the same generation is current, including deletes and the initial snapshot |
| **P31-7** | Med | Closing voice chat reopened it while `?msg=` stayed in the URL | The deep link opens voice chat only while that jump is still unhandled |
| **P31-8** | Med | Preview voice chat had no desktop Close control, because the header chat toggle is hidden in preview | Preview keeps a visible Close button on the voice chat sidebar |
| **P31-9** | High | Edit Channel and Server Settings could save a stale stored overwrite map and unsync a now-private synced channel | Those editors read the live category map for synced channels, and Edit Channel reloads unless the user is mid-edit |
| **P31-10** | High | Category permission sync was a second client write, so a failed or 0-row channel update left stale stored maps | A category trigger copies the new map onto synced channels, and the client fails unless every synced id is returned |
| **P31-11** | Med | Same-type channel names were not unique under concurrent inserts, and a type change skipped the name check | A unique index covers server, type, and lowercase name, and the name trigger also runs on type changes |
| **P31-12** | High | Blocking or ignoring during a ring only hid the modal, and teardown inbox writes were refused after the block | Local dismiss still sends decline, teardown inbox writes stay allowed after block or ignore, and the callee drops the ring when the session is gone |
| **P31-13** | High | A leftover 1:1 session started by the peer made Start Call a no-op, and ghost seats could revive rings or empty joins | Start Call rings through a stale leftover session. Recover, Join, and open-call banners require a fresh seat heartbeat, and 1:1 joins leave if the peer never appears |
| **P31-14** | High | A failed HTTP call signal could unsubscribe the live `call-ctrl` channel, and rings ignored block/ignore until those lists loaded | HTTP send retries without tearing down a watched channel. Invites, recover, and Accept wait until the block and ignore lists have loaded |
| **P31-15** | Med | An older thread page could finish after a thread switch and rewrite the new thread’s paging state | Older-page writes abort unless the same channel and thread are still open |
| **P31-16** | Med | Same-channel reloads merged reactions and kept removals that were no longer on the server | Reloads drop reactions for the fetched message ids, then insert the fetched rows |
| **P31-17** | High | Duplicate nicknames encoded `@Name` to whichever member sorted first | Encode binds a label only when it matches exactly one member. Colliding picker labels fall back to the username |
| **P31-18** | High | Archived threads still accepted votes, reactions, and edits | Those writes are rejected unless the actor is the owner or can manage messages, and the archived timeline stays read-only for everyone else |
| **P31-19** | Med | Timeout, clear-timeout, and nickname saves treated a 0-row update as success | Those writes require a returned row before the settings UI updates |
| **P31-20** | High | Category permission overwrites could be rewritten with Manage Channels alone | Category overwrite changes require Manage Permissions, and Settings hides those controls without it |
| **P31-21** | Med | Timing out an Administrator stored a timeout that enforcement ignored, and the 1-week option could fail on clock skew | Administrator timeouts are rejected, and a timeout longer than 7 days is clamped instead of rejected |
| **P31-22** | High | Duplicate `next` values crashed `/login`, and signed-in Google-link errors were dropped when proxy bounced the user off login | `next` is coerced to one safe path, and a signed-in `/login?error=` stay shows the error |
| **P31-23** | High | Logout could race a heartbeat and recreate the seat, and a stale seat mismatch signed the current browser out | Sign-out sets the flag first. Heartbeat no longer inserts a missing seat, stale mismatches follow the 90-second claim rule, and Guard tries claim before signing out |
| **P31-24** | High | A pending Google-link API 403 dropped refreshed session cookies | The 403 copies the refreshed session cookies onto the response |
| **P31-25** | High | History-gated replies still returned hidden parent author ids, `hidden_reply_authors` ignored the history window, and `list_channel_threads` returned unreadable starter ids | History is applied before the hidden-author stub, hidden authors stay hidden outside the window, and unreadable starters return a null id |
| **P31-26** | High | `dm_conversation_peer_blocked_or_ignored` answered for conversations the caller is not in | The helper fails closed unless the caller is a visible participant |
| **P31-27** | High | Timed-out members could still delete channel attachments because the delete policy bound `name` to the channel title | The delete policy reads the object path, so timeout is enforced on scoped channel files |
| **P31-28** | High | Group DM attachment reads treated every group as a 1:1 chat because `name` bound to the conversation title | Group detection uses the object path, so blocking one member no longer breaks signing for the rest of the group |
| **P31-29** | High | Legacy attachment reads skipped the uploader hide check that scoped forwards already enforce | Legacy reads hide blocked or ignored uploaders, and 1:1 DM reads also apply the peer block gate |
| **P31-30** | High | Channel typing writes only required View Channel, so a member denied Send Messages could still publish typing | Typing INSERT/UPDATE now requires Send Messages, and the composer skip matches that gate |
| **P31-31** | High | Poll unvote only required View Channel, so a member who lost Send Messages could still change the tally | Unvote now requires Send Messages, and archived threads stay locked unless the actor can manage messages |
| **P31-32** | High | A timed-out member could set a nickname on rejoin because carryover restore ran after the nickname check | Timeout restore now runs first, and nickname INSERT rejects an active timeout or carryover |
| **P31-33** | High | SPEAK-denied members could still write unmuted, speaking, camera, and screen flags on `voice_states` | A voice-state trigger forces mute and clears speaking, camera, and screen when Speak is missing |
| **P31-34** | High | SPEAK-denied LiveKit tokens could still publish speaking data packets | Voice tokens grant data publish only with Speak, and receivers ignore speaking packets from participants who cannot publish |
| **P31-35** | High | Signed-in message and attachment reads failed because RLS called `viewer_can_read_channel_author` after EXECUTE was revoked from `authenticated` | Authenticated can execute that helper again, so message SELECT and storage signing work |
| **P31-36** | High | Anonymous callers could list donor user ids and amounts through the funding RPCs | Those RPCs are no longer executable by `anon` |
| **P31-37** | High | Attachment URLs accepted any host as long as the path contained `/message-attachments/` | Only the project storage host, a relative storage path, or a bare object path is accepted |
| **P31-38** | High | A group owner could delete a group after blocking the other members, because RLS hid those participants and messages | Owner delete uses a definer emptiness check, so leftover members or history block the wipe |
| **P31-39** | High | Discover preview auto-marked channels read and could write `user_channel_reads` for non-members | Preview skips auto-mark, and read-cursor writes require membership plus View Channel |
| **P31-40** | Med | Guest preview stayed on the first snapshot after reconnect | Reconnect and an 8-second visible-tab poll reload the open preview channel, reactions, and poll votes |
| **P31-41** | High | Preview and member history could quote a thread-only parent on the main timeline | Reply parents must share the same thread, and public/member history joins only matching parents |
| **P31-42** | High | Invite rejoin restored old mention and reply notifications | Join deletes leftover mention/reply rows, and visibility requires the message to be newer than `joined_at` |
| **P31-43** | Med | Public join seeded read cursors only for currently visible channels | Membership insert seeds every channel on the server |
| **P31-44** | Med | Friend invites stayed Invited after a failed DM or after the friend left | Failed delivery deletes the invite row, leave clears leftover rows, and Invited is shown only after `delivered_at` is set |
| **P31-45** | High | A new friend request deleted every recent request notification for the recipient | The wipe is limited to the same actor |
| **P31-46** | High | Notification owners could rewrite `type` and keep mention bodies after access loss | The UPDATE policy is gone, and visibility keys off `message_id` when present |
| **P31-47** | Med | `@here` pinged Invisible or stale members | `@here` uses the same 2-minute presence and Invisible rules as the rest of the app |
| **P31-48** | Med | Typing trusted client timestamps and a delete-then-insert heartbeat | The server stamps `updated_at`, and publish updates one row and aborts if stop won |
| **P31-49** | High | Owner password reset left the target signed in | Reset revokes Auth sessions, refresh tokens, and the account seat |
| **P31-50** | Med | Reports had no server-side length limits | Title, description, and extra now have DB caps matching the form |
| **P31-51** | High | Ignored 1:1 DMs could still be edited | DM edits use the same block/ignore gate as sends |
| **P31-52** | Med | GIF/sticker picks, failed sends, and DM file removals could attach or restore the wrong files | Scope is rechecked after download, failed sends stash files on the original scope, and DM send uses the current file list |
| **P31-53** | Med | DM mention autocomplete was empty, and multiline fences rendered as plain lines | DMs get mention suggestions, and fences/spoilers can span lines |
| **P31-61** | Med | GIF/sticker picks could still attach after a chat switch, and DM sends stored raw @names | File picks keep the original chat scope, and DM send/edit encode mentions with the conversation participants |
| **P31-54** | Med | Home, member list, typing, and the 1:1 composer failed open while block/ignore lists loaded | Those surfaces wait or hide until the lists and inbound-ignore check resolve, and the member list shows a loading state instead of an empty roster |
| **P31-55** | Med | Sign Out could leave the browser signed in, Google-link cancel could unlink on a failed pending check, and Account Settings treated accounts as passwordless while flags loaded | Sign-out falls back to a local clear, cancel requires a confirmed pending link, and password UI waits for live flags |
| **P31-56** | Med | Timed-out members still saw reaction, pin, thread, and forward controls | Those actions refuse while timed out |
| **P31-57** | Med | Start Call, Join Call, and Accept still proceeded when the peer had ignored you | Those call actions now refuse when either side has an ignore, matching Friends Call |
| **P31-58** | Med | A failed Google pending-link check still opened the unlink dialog, and a failed Account Settings flag load could look passwordless | Unverified Google linking now offers retry or local sign-out only, and Account Settings waits for a successful live flag load |
| **P31-59** | Med | An in-flight mark-read could overwrite mark-unread, and public join could leave missing channel read cursors | Channel cursor writes are serialized, mark-read skips a cancelled generation, and join seeds any channel that still has no cursor |
| **P31-60** | High | Owner password reset still returned success if session revoke failed | Reset retries revoke and fails closed if existing sessions stay alive, while still showing the temporary password |

## Pass 30

Fresh full-site hunt after Pass 29 (`bc5f827`). Parallel audits used the default model only. Local subagent cap was 32, so remaining tracks were reviewed in the parent pass. Migrations `20261220010000_pass30_access_calls_attachments`, `20261220020000_pass30_followup_visibility`, `20261220030000_pass30_call_ghost_seats`, `20261220040000_pass30_legacy_attachment_timeout`, `20261220050000_pass30_mention_code_spans`, `20261220051000_pass30_mention_code_span_grants`, `20261220052000_pass30_block_ignore_followup`, `20261220053000_pass30_preview_reactions`, `20261220054000_pass30_channel_message_followup`, `20261220055000_pass30_uncategorized_synced_move`, `20261220056000_pass30_signup_session_profile_urls`, `20261220057000_pass30_reserved_username_length`, `20261220058000_pass30_presence_voice_privacy`, `20261220059000_pass30_channel_scope_permissions`, `20261220059100_pass30_channel_scope_followup`, `20261220060000_pass30_channel_create_sync`, `20261220061000_pass30_google_link_intent`, `20261220062000_pass30_invite_rejoin_reads`, and `20261220063000_pass30_settings_leave_reban`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P30-1** | High | Attachment mention checks matched a path planted in JSON `name` or other fields, so a readable message could unlock a leftover file | Mentions now require the stored URL or bare object path |
| **P30-2** | High | Non-storage attachment URLs skipped scope checks and loaded in the recipient's browser | Only `message-attachments` object paths are accepted |
| **P30-3** | High | DM authors could edit a forwarded message or change `forwarded_from` and attach other readable files | Forward metadata is frozen, and forwarded DMs cannot be edited |
| **P30-4** | High | A group owner could DELETE a populated group and wipe every member's history | Owner delete is limited to an empty conversation |
| **P30-5** | High | An expired ban INSERT still kicked and purged, and ban UPDATE skipped the target's current rank | Expired inserts are rejected. Reactivating a ban rechecks role hierarchy |
| **P30-6** | High | Timed-out members could delete channel attachment objects and publish channel typing | Storage delete and typing writes honor timeout |
| **P30-7** | High | Stale presence and activity RPCs still returned Online/Idle/DND to other viewers | Other viewers see offline when `last_seen_at` is missing or older than two minutes |
| **P30-8** | High | Usernames were unique only as exact text, while password reset matched `lower(username)` | `lower(username)` is unique, and reset requires exactly one case-insensitive match |
| **P30-9** | High | Anyone could list the public `profile-assets` bucket, and server icon/emoji/sticker URLs accepted arbitrary hosts | Listing is owner-only. Server asset URLs are bound to the storage buckets |
| **P30-10** | High | Call inbox SELECT is owner-only, so the caller could not subscribe and never delivered invite/cancel/end. Hangup writes also ran after the session was gone | Inbox signaling uses HTTP send. Cancel, end, left, and decline can write after teardown; invites still need a live call |
| **P30-11** | High | LiveKit treated UUID aliases as different rooms, so a seated member could join a parallel room | Token and disconnect canonicalize voice and call room names |
| **P30-12** | High | A second tab's boot cleanup deleted a live call seat | A tab lock skips cleanup while another tab holds the call |
| **P30-13** | High | Entering `/messenger` unmounted presence for 400ms and heartbeated the user offline | `PresenceController` stays mounted during messenger boot |
| **P30-14** | High | Typing broadcasts trusted client `userId`, so a viewer could spoof someone else's typing | Typing uses `typing_states` rows bound to `auth.uid()` |
| **P30-15** | High | Thread history cursors, older-page order, reactions, and starter poll votes were wrong, and opening the parent channel deleted thread mention notifications | Thread paging, reactions, votes, and mark-read now stay on the thread |
| **P30-16** | Med | Voice/search/composer and pins could stay up after View Channel loss. Channel edits and the voice composer ignored timeout | Those surfaces hide or disable as soon as view or timeout says so |
| **P30-17** | Med | Inbound ignore still showed the 1:1 composer, and ignored profiles still offered Message | Composer locks on either-side ignore. Message is hidden while ignored |
| **P30-18** | Med | Voice leave deleted any seat, and join could land after a later leave. Screen-share `ended` could stop a replacement share | Leave is scoped to the channel. Join aborts if superseded. Share stop checks the active generation |
| **P30-19** | Med | Channel reload merged stale poll votes back, including after View Channel loss | Fetched poll votes replace the previous tally, and view loss clears votes |
| **P30-20** | Med | Replies to blocked or ignored authors rendered as deleted, and Discover preview dropped reply quotes | Hidden parents keep the author id with no content. Public messages return reply quotes |
| **P30-21** | Med | A blocked profile could keep showing live presence, and a failed presence read could heartbeat the signed-in user offline | Either-side blocks hide presence. A failed self presence read does not write Offline |
| **P30-22** | Med | Mutual friends still listed ignored people. Preview member lists stopped at 40 | Mutual friends hide ignored users. Preview returns the full public roster |
| **P30-23** | Med | AutoMod scanned poll JSON keys, unauthorized `@everyone` was client-only, and `@everyone!` did not notify | AutoMod reads question and options. The server strips unauthorized everyone/here/role tokens. Trailing punctuation still pings |
| **P30-24** | Med | Live inserts could miss reactions that arrived first, reconnect skipped the open thread, pins, and read cursors, and an incoming call stayed up after block or ignore | Inserts hydrate reactions and votes. Reconnect reloads the open thread, pins, and read cursors. Block or ignore dismisses the ring |
| **P30-25** | Low | Quote spoilers were visible, local deletes left child quotes, YouTube matching accepted lookalike hosts, and mention stripping collapsed whitespace | Quotes redact spoilers. Deletes stub children. YouTube requires a real host. Mention stripping leaves spacing alone |
| **P30-26** | Med | Voice restore left `screen_on` true with no screen track, SPEAK loss waited up to 8s to stop camera/screen, and join could open the share picker before the SPEAK check | Restore clears camera and screen flags. SPEAK loss stops publish immediately. Join stays publish-locked until the first SPEAK check |
| **P30-27** | Low | Screen-share system denials were treated as picker cancels, SPEAK-locked share was silent, and voice page-share Escape bypassed the overlay stack | System denials surface an error. Locked share/camera explains the refusal. Voice page share uses the overlay Escape stack |
| **P30-28** | Med | Custom-emoji-only drafts vanished on send or failed restore, and switching channels dropped attached files and emoji chips | Drafts store expanded emoji tokens and rebuild chips. Pending files stay with their channel or DM. Failed restores keep chip-only text |
| **P30-29** | Med | DM sends could drop files added during the block check, slash commands stayed raw, and an aborted upload left a stuck optimistic bubble | Files are snapshotted around the check. DM slash commands expand. Aborted DM uploads restore the composer |
| **P30-30** | Med | `/poll` wiped the draft before a poll existed, the modal closed before insert finished, and opening an archived thread left a composer that could not post | `/poll` keeps the draft until the poll posts. The modal stays open on failure. Archived threads open with the composer locked unless the viewer can manage messages |
| **P30-31** | Low | Attachment picks could exceed the cap, Arrow-up edit followed search results, chip-only drafts did not publish typing, a successful send after a scope switch reset slowmode, and emoji suggestions could desync chips | Picks are serialized against the live cap. Edit uses the unfiltered timeline. Typing, slowmode, and suggestion slots stay aligned |
| **P30-32** | Med | Expanded calls covered navbar panels, opening mini messenger during a call hid the mini UI, and the minimized bar covered search | Navbar panels sit above the call stage. Mini messenger keeps the call inside the panel. The minimized bar sits below search |
| **P30-33** | Med | The phone channel sheet covered the site navbar, and mini messenger could be dragged over navbar controls | The sheet starts below the navbar. Mini bounds stay under the navbar |
| **P30-34** | Low | Group DM calls were labeled as direct or DM calls | Connection bar and voice menu use the call's group flag |
| **P30-35** | High | A leftover peer seat skipped 1:1 ringing, and a stale seat could make ring timeout treat the call as answered | Only a recently heartbeating peer seat counts as answered. A silent join that never sees the peer leaves |
| **P30-36** | High | Reloading during a 1:1 call deleted the seat without telling the peer, so the other side could stay in an empty call | Boot cleanup broadcasts cancel or end. The callee also leaves when the peer seat disappears |
| **P30-37** | Med | Ignore mid-call left the ignored user connected until the 25s heartbeat, and an inbound ignore did not clear an incoming ring | The live-call rescan and incoming ring poll `are_users_ignored` and hang up or dismiss |
| **P30-38** | Med | An open pins panel missed a remote pin of a message outside the loaded timeline, and a reconnect unpin could stay listed from a stale extra row | Live pin updates hydrate the missing row while the panel is open. A loaded unpin drops the stale extra entry |
| **P30-39** | Med | Reconnecting with a thread open kept deleted replies and reactions or votes removed while offline | The open thread reload prunes missing replies in the fetched window and replaces reactions and poll votes for the loaded thread rows |
| **P30-40** | Med | A dead unread feed remounted without refetching, and a mark-unread from another device stayed hidden behind the local read watermark | Feed errors refetch the summary. A backdated read cursor drops the pending watermark |
| **P30-41** | Med | Last-message reloads wiped dots on query failure, eight pin notices could hide an older message, and a slow fetch could rewind a live timestamp | Failed channels keep the previous timestamp. The scan pages past system and hidden rows, and a live insert during the fetch is kept |
| **P30-42** | Med | Own sends and history-window expiry left false channel unread dots, and unread realtime channels did not remount after a lone subscription error | Dots ignore own sends and expire with the 60s history window. Inbox, read-cursor, activity, and catalog channels remount on error |
| **P30-43** | Med | A DM inbox refresh could overwrite a newer live preview that arrived during the fetch | A preview patched during the fetch is kept when it is newer than the RPC snapshot |
| **P30-44** | Med | Copied `?msg=` links could snap back to the latest message, voice-channel links could not highlight, and a thread pin jump failed before the thread loaded | Deep links hold the jump until highlight. Voice links open chat. Thread pin jumps wait for the thread page |
| **P30-45** | Med | In-channel search missed older history, visible nicknames, mention display names, and poll options | Search matches the on-screen text and pages older history while there is no loaded match |
| **P30-46** | Med | Forward hid destinations past the first 40 channels or 20 DMs, and the fallback list ignored send permission | The destination list shows every match. The fallback only includes channels the viewer can send in |
| **P30-47** | Med | Ignored friends still appeared in the group-DM and invite pickers, ignored profiles still offered Favorite, reply composers kept a hidden author's name, and typed names still encoded blocked or ignored mentions | Those pickers hide blocked and ignored friends. Favorite stays off while ignored. Replies drop a hidden author, and mention encoding uses the same hide list |
| **P30-48** | High | Timed-out members could still delete legacy `{uploader}/{file}` attachments still mentioned by channel messages. A non-storage URL also made the mention check return NULL | Legacy deletes now honor timeout when a channel message in that server still mentions the file. Mention matching returns false instead of NULL |
| **P30-49** | Med | Search grouped unrelated hits as consecutive messages. A failed delete left child quotes stubbed, and a reconnect could revive a quote after the parent was gone | Search hits keep their own headers. A failed delete restores child quotes. A fresh channel page replaces a deleted quote and drops the stale parent |
| **P30-50** | High | Opening `/messenger` could unmount presence while the voice stack loaded and heartbeat the user offline | `PresenceController` stays mounted for the whole app shell |
| **P30-51** | Med | Server Settings member presence stayed frozen, then flipped Offline after two minutes | Settings watches the presence feed and shows live status |
| **P30-52** | Med | Mini messenger and the host page both wrote activity, so friends could see the wrong place | The site tracker yields while the mini panel is open |
| **P30-53** | High | A rejoin could start while leave was still tearing down media, and a slower join could stop the newer LiveKit session | Join waits for leave. A superseded connect does not stop the newer session |
| **P30-54** | Med | Failed voice joins were silent on the preview, reload restore could delete or abandon a seat after a transport error, and a sleeping tab could lose its seat while LiveKit stayed up | The preview shows the join error. Restore retries transport failures and drops a missing channel. Wake and reconnect heartbeat immediately |
| **P30-55** | Med | An open profile stayed unrestricted after they blocked you, a block from another tab left mutuals on screen, and a block-check error painted the blocked-you profile | Open cards follow inbound blocks. A block from another tab closes the card. A failed block check does not open a restricted profile |
| **P30-56** | Low | Member-list reward tags stayed stale, mutual friends ignored nicknames, nickname Clear ignored a failed save, and a restricted small card still offered Ignore | Live profile updates refresh tags. Mutual friends use nicknames. Clear stays open on failure. Restricted small cards hide Ignore |
| **P30-57** | Med | `@everyone` and `@here` rendered as plain text, a member or role named everyone or here stole the broadcast token, and mentions inside markdown code still notified | Broadcast mentions highlight and stay reserved. Code spans are left alone on encode, strip, and notify |
| **P30-58** | Med | Ignored or blocked 1:1 DMs could appear on boot before the block and ignore lists loaded, and a failed first load left those lists empty | Home hides 1:1 threads until both lists load. A failed first load stays loading and retries |
| **P30-59** | High | A blocked 1:1 deep link stayed on an empty composer because the peer row is hidden, and send skipped the block check when the peer id was missing | Missing 1:1 peers bounce home. Send refuses a conversation with no peer |
| **P30-60** | Med | The inbound block list failed open on the first load error, so people who blocked you were treated as not blocking | A failed first load stays unread and retries. Presence stays hidden until the list loads |
| **P30-61** | Med | Mutual friends returned raw presence, including stale Online and Invisible | `get_mutual_friends` uses the same redaction as `get_profile_presence` |
| **P30-62** | Low | A reaction could still be inserted on a message whose author the viewer hides | Reaction INSERT refuses hidden authors |
| **P30-63** | Low | A reverse friend request hit the unordered pair unique index and showed a raw database error | The client reports that a friend request already exists |
| **P30-64** | Med | A failed Discover preview stayed on Loading, so the unavailable error never replaced the shell | A preview miss marks the server loaded and shows the error |
| **P30-65** | Med | Discover preview never loaded reactions, because guests cannot read `message_reactions` | Preview loads public reaction rows for the visible messages |
| **P30-66** | Med | Preview attachment URLs expired after 60 seconds, so images and video broke while the preview stayed open | Preview signatures last one hour, matching member re-sign |
| **P30-67** | Med | A leftover voice-chat overlay could open a preview composer and write actions | Preview voice chat is read-only and shows the join notice |
| **P30-68** | Med | A manager who blocked or ignored an author could not pin or delete that author's messages, because SELECT hid the row | Managers can read those channel messages and moderate them |
| **P30-69** | Med | Channel attachment reads used storage upload time, so a file posted after a minute could be visible in chat and unreadable | Mentioned channel files follow the message history window |
| **P30-70** | Low | Poll question and option length were client-only | Poll shape rejects a question over 300 characters or an option over 100 |
| **P30-71** | Low | A failed channel-message RPC fell back to the table and painted no reactions | The fallback loads reactions for the fetched message ids |
| **P30-72** | High | Moving an uncategorized private channel into a category dropped its overrides and let ordinary members view it | The move keeps the channel overrides unless they already match the destination category |
| **P30-73** | Med | DM inbox typing was keyed only by user id, so typing in one DM lit and floated a different 1:1 with the same person | Sidebar typing is keyed by conversation. A message clears typing only in the conversation it arrived in |
| **P30-74** | High | A taken Google name or email local-part aborted signup, because the profile insert only ignored an id conflict | Derived usernames get a numeric suffix. An explicit signup username that is taken still fails, and the form maps the database error |
| **P30-75** | Med | A failed session claim dropped the browser key, so a claim that committed before the response was lost locked that browser out for 90 seconds | A transport failure keeps the key so the same browser can reclaim its seat |
| **P30-76** | Low | Avatar and banner URLs could point at another user's public `profile-assets` object | Profile image URLs must use the owner's folder. Google avatar URLs stay allowed |
| **P30-77** | High | A client `CDN-Host` of `localhost` or `*.redsssproduction.com` rewrote production auth redirects | Forwarded hosts are trusted only when they match the request host or a configured deployment URL |
| **P30-78** | Med | A reserved-name profile insert stored a 37-character username after the length check | The reserved-name rewrite stays within 3–32 characters and avoids a taken fallback |
| **P30-79** | Med | OAuth callback kept session cookies when `getUser()` failed after a successful code exchange | That path signs out before redirecting to login |
| **P30-80** | Low | `next=/login#…` skipped the auth-chrome guard and sent the user back to login after sign-in | The guard checks the pathname, so a login hash falls back to `/` |
| **P30-81** | High | `voice_channel_blocked_for_me` told any signed-in user whether a blocked person was in a voice channel, including preview channel ids | The check answers only when the caller can view that channel |
| **P30-82** | Med | Public preview members and message authors could show Invisible or stale Online because those RPCs trusted raw `profiles.status` | Preview presence uses the same Invisible, stale, block, and relationship redaction as `get_profile_presence` |
| **P30-83** | Med | Discover and invite online counts treated Invisible users as online if `status` was still online | Those counts ignore `manual_status = offline` |
| **P30-84** | Med | `heartbeat_presence` could keep an Invisible user marked online when the client sent `online` | Heartbeat stores offline while the effective manual status is Invisible |
| **P30-85** | Med | Without Read Message History, mention and reply inbox rows and unread aggregates stayed on the bell after the 60-second live window | While those channel inbox rows are present, the unread feed rechecks every 5 seconds and drops rows the history window no longer allows |
| **P30-86** | High | Making a category private denied `@everyone` View Channel and did not keep the manager's own view, so a non-admin manager could lock themselves out of later category edits | The category save allows the manager's view, and a trigger keeps that allow if the client omits it |
| **P30-87** | High | Channel Create Invite overwrites were ignored. Invites could target a channel where the creator was denied, and the channel invite button stayed available | Invite insert checks Create Invite on the chosen channel. The channel invite action and settings channel list follow that overwrite |
| **P30-88** | High | Channel updates ignored Manage Channel and Manage Permissions overwrites, so a denied manager could still rename a channel or rewrite its overwrites | Channel updates require the matching channel permission. The edit modal hides permission overwrites the viewer cannot manage |
| **P30-89** | Med | Embed Links was never checked, so authors denied that permission still unfurled link previews | Channel messages hide previews when the author currently lacks Embed Links. Direct messages still unfurl |
| **P30-90** | Med | Poll buttons stayed active when the viewer could not send or was timed out | The client refuses the vote with the same send and timeout gate the composer uses |
| **P30-91** | Med | Timeout duration was capped at one week only in the UI | Timeout writes reject an end time more than 7 days ahead |
| **P30-92** | Low | Nickname length was enforced only by the settings inputs | Nickname insert and update reject more than 32 characters |
| **P30-93** | Med | Nickname insert checked server permissions before membership existed, so a join that included a nickname always failed | Insert reads the default role's Change Nickname permission before the member row exists |
| **P30-94** | Med | Legacy `/api/gifs`, `/api/giphy`, and `/api/tenor` redirected with the request URL origin, so a CDN hop could send GIF search onto the Vercel host and drop the session cookie | Those redirects use the same public origin allowlist as auth and checkout |
| **P30-95** | High | After a synced category move, Edit Channel kept the old overwrite map. Saving permissions wrote that stale map back and unsynced the channel | Overview save reloads the returned overwrite map |
| **P30-96** | Med | Creating from Uncategorized still forced a category, and neither create form offered No category once any category existed | Uncategorized create stays uncategorized. Both create forms offer No category |
| **P30-97** | Med | With no categories, Create Channel inserted a category first and left it behind if the channel insert failed | Create no longer invents a category when none was chosen |
| **P30-98** | Med | Starter `#general` channels were created unsynced, so later category permission changes skipped them | Starter channels copy the category map and stay synced |
| **P30-99** | High | Copying a category map onto a new or synced channel failed when that map allowed a permission the manager did not hold on the server | Inherited category maps skip the overwrite grant check |
| **P30-100** | High | Creating or moving a channel into a private category could succeed and then fail the read-back, leaving the channel saved and the UI on an error | If the manager would lose View Channel, the row keeps a personal view allow and unsyncs |
| **P30-101** | Med | Duplicate-name checks only saw channels the manager could view, and names were not unique in the database | A trigger rejects a same-type name already used on the server, including hidden channels |
| **P30-102** | Low | Duplicate Channel could exceed the 40-character name limit or reuse an existing copy name | The copy name is trimmed and numbered until it is free |
| **P30-103** | High | Moving into a voice channel the old viewers cannot see updated the seat without a remove on the old roster, so they kept listing the occupant for up to about 60 seconds | After the new seat is saved, the previous channel roster gets a leave event |
| **P30-104** | Med | A roster refetch could write an older voice row over a newer mute, speaking, or occupancy update | Roster upserts ignore a row whose timestamp is older than the one on screen |
| **P30-105** | Med | A late speaking write could leave a muted seat flagged speaking, and sidebar rings still lit muted speakers | Speaking writes wait behind mute writes, and rings ignore muted seats |
| **P30-106** | High | Account Settings could not start Google linking because `begin_google_link_intent` called `gen_random_bytes` outside its `public` search path | The nonce function calls `extensions.gen_random_bytes` |
| **P30-107** | High | A Google auto-link within 5 seconds of email signup skipped confirm/cancel, so proxy, APIs, session claim, and LiveKit opened with no prompt | Any Google identity created after the email identity stays pending until confirm |
| **P30-108** | Med | Profile cards ignored server nicknames, so a member listed under a server nick opened under their username | Cards use a friend nickname, then the active server nickname, then the username |
| **P30-109** | Low | Discover preview member lists dropped Pioneer and Funder badges even though those profile tags are readable | Preview hydrates `profile_tags` for the roster |
| **P30-110** | Low | A failed profile hydration left member names blank because the stub username was an empty string | Blank names fall through to Unknown |
| **P30-111** | High | Mini messenger drag and resize stopped after the first move because each bounds update rebuilt the pointer handlers and dropped the window listeners | Drag handlers stay stable across bounds updates |
| **P30-112** | High | Mini messenger modals, delete confirms, and the media lightbox stayed viewport-fixed and covered the host page | The floating panel is a containing block, so those overlays stay inside it |
| **P30-113** | High | Leaving `/messenger` during a call or voice session closed mini messenger and unmounted the call stage | Leaving full messenger during a live call or voice session reopens mini |
| **P30-114** | Med | Notification clicks from Home, Games, and other host pages left the page for full messenger | Those clicks open mini when the panel is allowed |
| **P30-115** | Med | Opening full messenger through `/messenger` dropped saved `?msg=`, `?thread=`, and `?dm=` links | Last-path storage keeps the messenger query string |
| **P30-116** | Low | Session expiry on a host page returned to login only while the mini shell was mounted | The account session guard returns login to the current host URL when the shell is unmounted |
| **P30-117** | High | Rejoining through an invite kept the old channel read cursors, so history from the previous membership lit unread again | Invite join moves existing read cursors to the join time |
| **P30-118** | Med | A paused invite modal kept a stale friend list or said there were no friends while the link still said it was creating | Pause clears the list and link and says invites are paused |
| **P30-119** | Med | A friend invite could show Invited when the direct message never sent | Invited is set only after the invite message is delivered, and a retry resends that message |
| **P30-120** | Med | Invite People could offer Invite for current members before the member list loaded | Invite waits for membership and treats anyone on the live member list as already joined |
| **P30-121** | Med | The phone member sheet stayed open after switching server or channel and covered the next chat | Mobile member and voice-chat sheets close when the route changes |
| **P30-122** | Med | Invite, Create Channel, Create Category, Poll, Edit Channel, and Server Settings stayed open after Back and could submit against the new target | Those overlays close when the server, channel, or conversation changes |
| **P30-123** | Med | Kick, unban, and role removal treated a 0-row delete as success and updated the settings UI | Those actions require a returned row before the UI changes |
| **P30-124** | High | Leaving a server left the member's invite codes readable and usable | Leave deletes that member's invites. Invite reads require current invite permission, and join rejects a creator who is no longer a member |
| **P30-125** | High | Re-banning after an expired ban updated the leftover row and skipped the message-history purge | Ban effects purge the selected message window on insert and on update |
| **P30-126** | Med | Preview Join dropped `?msg=` and `?thread=`, so the highlight disappeared after joining | Join keeps those deep-link params, matching the member preview upgrade |
| **P30-127** | Med | Losing the account seat sent login back to Home instead of the current page and query | Seat loss returns login to the current path and query |

### Intentionally left alone

- Pause invites still only stops invite-link joins. Discover public join while paused stays available.
- Discover preview still forces guest presence offline. Members now see the same redacted presence as `get_profile_presence`.
- Ignore still does not hide voice occupancy or presence.
- Group calls stay joinable across a block and are muted on the client.
- Members who can view a channel can still read `permission_overrides`.
- LiveKit SPEAK changes mid-call still wait for a new token. An already-issued JWT can reconnect until it expires.
- Shared realtime topics remain, except typing, which now uses RLS-protected rows.
- A seated member can still mark their own `voice_states.speaking` flag. Listeners ignore that flag when the seat is muted.
- A signed attachment URL copied by a member remains usable until its TTL.
- Honest Invisible clients heartbeat `status=offline`. The heartbeat RPC now also forces offline while Invisible, so a modified client cannot stay marked online.
- Closing a DM keeps history.
- Private-server custom emoji still cannot render for a DM recipient who is not a member. Opening those files would expose private-server assets.
- Deleting a message still leaves the storage object. Unmentioned leftovers are no longer readable through a planted path.
- Whole-page screen share still covers the viewport, including the navbar, until page view is closed.
- GoTrue password and email changes while a Google link is pending cannot be gated without an Auth hook.
- The single-session seat is client session UI, not a data-plane authorization boundary.
- Editing a message older than two minutes still stores new mention text without sending a notification. The replay window blocks delayed mention inserts on old rows.
- Incoming 1:1 rings do not auto-decline when the block check errors. A false decline would drop a real call; later RLS and LiveKit checks still gate the call.
- Discover still lists a public server to a banned user. Preview and join fail closed, and the banned user cannot read ban rows.
- Typing spoof via a client `userId` is already closed by P30-14. Inbox and open-DM typing both read `typing_states` rows bound to `auth.uid()`.
- Group rows still hide typing dots. That is existing Home sidebar behavior. The conversation key still lets a group float while someone in it is typing.
- Case-insensitive username uniqueness was already enforced by P30-8. Live schema has `profiles_username_lower_key`.
- A true `already_in_use` claim still clears the browser key. That seat belongs to another device.
- Taken derived usernames were already handled by P30-74. The callback still retries a missing profile with a user-id fallback if that insert fails.
- `get_mutual_friends` already redacts Invisible, stale, blocked, and relationship-hidden presence. That leak was closed by P30-61.
- Ban UPDATE reactivation already rechecks the target's current rank. That hierarchy gap was closed by P30-5.
- Poll-vote timeout is already enforced by the poll vote triggers. The client now uses the same timeout and send gate.
- Channel UPDATE still requires the server Manage Channels permission. A channel allow cannot grant management the member does not already have on the server, which matches the overwrite grant rule.
- A server invite with no channel still uses the server Create Invite permission. Channel Create Invite only gates invites that open a specific channel.
- Embed Links is checked from the author's current channel permissions, because messages do not store that permission at send time. Discover preview still shows public message embeds.
- Channel delete still uses the server Manage Channels permission plus View Channel.
- The delayed API and proxy audit found no remaining auth, IDOR, SSRF, or owner-only leaks on current routes. Preview attachment signing stays limited to main-timeline channel messages, which matches Discover preview. Legacy GIF paths are unused by the picker and now keep the public origin.
- Category private toggle already keeps the manager's View Channel allow. That lockout was closed by P30-86. Category permission saves now copy the returned category map onto synced channels.
- A text channel and a voice channel may share a name. Starter servers already have both named `general`. Name uniqueness is enforced per channel type.
- Destination override copy on a synced category move still holds. Overview save does not send overwrites, so the sync trigger can copy the destination map.
- Voice roster topics stay readable to server members so an occupant moving into a hidden channel can tell the previous roster they left. The leave payload does not include the destination channel.
- Google-first accounts still skip the email-owner confirm prompt. Live Google signups have no email identity, and an email identity added later is newer than the Google identity.
- Discover preview still omits roles and role colors. Role rows are members-only, and preview is a guest view.
- Preview member lists already return the full public roster. The old 40-member cap was closed by P30-22.
- Open profile restriction, block-check errors, ignored Message buttons, live member tags, nickname Clear, mutual-friend nicknames, and restricted Ignore were already closed by P30-17, P30-55, and P30-56.
- Closing or minimizing mini messenger still hides the call stage. The navbar voice menu can mute and disconnect, and reopening mini restores the stage.
- Whole-page screen share still portals over the viewport until page view is closed.
- Invite People already hides ignored, blocked, and inbound-blocked friends. That picker gap was closed by P30-47.
- Expanded calls, navbar panels, the minimized call bar, and mini Close during a call were already fixed by P30-32. The call stage stays at `z-[90]`, and notifications, friends, account settings, and the open mobile nav sit above it. Mini calls stay inside the panel.
- Pause invites still only stops invite-link joins. Server settings role, invite, emoji, sticker, and AutoMod deletes already checked returned rows.
- Voice `?msg=` links already open voice chat before highlighting. Full-page session expiry already returns login to the current path and query. Last-path storage already keeps the messenger query string.

### Remaining limitations

- Signed-in messenger, voice, call, Google-link, attachment, preview, and mini-messenger flows were not exercised in the browser (no account session).
- Kick, ban, timeout, and block remove database seats. The official client leaves and requests LiveKit removal, but a modified client can keep the old token until expiry.
- Shared realtime topics cannot hide one blocked publisher from one subscriber without per-recipient channels.
- Presence heartbeats stay unpublished on `profiles` realtime. Live presence comes from `get_profile_presence` polling and the presence feed.
- Call inbox HTTP send depends on the Realtime HTTP broadcast endpoint. The subscribe fallback still cannot join another user's inbox.

## Pass 29

Fresh full-site hunt after Pass 28 (`621a522`). Parallel audits used the default model only. Migrations `20261219120000` through `20261219132000`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P29-1** | High | Password sign-in or signup while a Google link was pending called `claim_account_session`, which rejected the seat and signed the email owner out instead of showing confirm/cancel | Login, signup, and autoconfirm sign-in check `pending_google_email_link` first and keep the confirm prompt |
| **P29-2** | High | Google-link cancel could succeed without unlinking, leftover intents could auto-confirm, and the pending window stayed open for two minutes. Pending sessions could still claim or heartbeat a seat, and profile UPDATE stayed open | Nonce-bound intents, fail-closed pending checks, 5-second confirm window, and claim/heartbeat reject a pending link |
| **P29-3** | High | PostgREST `db_pre_request` ran `private.enforce_confirmed_google_link` without EXECUTE for `anon`/`authenticated`, so requests failed with permission denied | Grant EXECUTE and `authenticator` USAGE on `private` |
| **P29-4** | High | Notifications stayed readable after the viewer lost the underlying access, and friend-request rows survived accept/decline | SELECT requires `notification_still_visible`; a trigger drops stale friend-request rows |
| **P29-5** | High | DM forwards of channel or other-DM files could be inserted, but the recipient could not read the object unless they already had source access | Storage SELECT allows a DM participant to read a `c/` or `d/` object mentioned by a readable DM message |
| **P29-6** | High | Legacy `{uploader}/{file}` attachments could be pasted into any channel or DM the sender could post in, and destination readers could then sign the file | Non-uploaders may attach a legacy path only as a verified forward of a message they can already read |
| **P29-7** | High | Moving a synced channel into another category copied the old category overrides and unsynced, so a public channel stayed public inside a private category | Category moves copy the destination overrides and stay synced. Leaving a category materializes the old overrides |
| **P29-8** | High | Switching DMs could send the previous conversation's draft, reply, or pending files into the newly opened DM. The pins panel could also keep showing the previous pins | Send refuses until the composer scope matches. The composer shows the destination draft, and pins/forwards clear before paint |
| **P29-9** | High | Channel and DM timelines, pins, and forwards could stay on screen after a channel switch, permission loss, or reconnect | Render-time clears, request guards, and permission-error teardown drop the stale timeline and overlays |
| **P29-10** | High | 1:1 calls could skip ringing because `connectionRef` was stale, and call/voice lookup errors could hang up or leave ghost seats | `joinMesh` sets the ref synchronously; lookup errors no longer hang up; leave asks LiveKit to remove the participant |
| **P29-11** | High | `CDN-Host` accepted any `*.vercel.app` or `*.b-cdn.net` host for auth redirects | Allowlist is the request host, localhost, the site domains, and the configured Vercel URLs |
| **P29-12** | Med | Public unfurls failed for every IPv4 host because the `::ffff:0:0/96` BlockList rule also matched IPv4 on this Node version | Mapped addresses are decoded and checked as IPv4; public IPv4 unfurls work and mapped private addresses stay blocked |
| **P29-13** | Med | Preview guests could not open forwarded or legacy attachments already shown on a previewable channel, and preview omitted poll questions and tallies | Preview signing accepts those paths when a previewable main-timeline message mentions them. Public messages return poll fields and `get_public_poll_tallies` |
| **P29-14** | Med | Thread polls never loaded existing votes, so tallies stayed empty until a new vote arrived | Opening a thread and paging older thread messages load `poll_votes` |
| **P29-15** | Med | Public preview skipped the 60-second history window after messages aged on screen, and `?thread=` preview links never resolved | Preview channels report `history_hidden`, and preview deep links fall through to the main timeline |
| **P29-16** | Med | View-as-role ignored `@everyone`, so the preview hid channels and history the real role can use | View-as merges the default role and includes its id in override checks |
| **P29-17** | Med | Timed-out managers could still overwrite server icons, emoji, and sticker files. Any signed-in user could read sticker files in a public server's emoji bucket | Storage writes honor timeout. Sticker objects require membership |
| **P29-18** | Med | A direct `ignored_users` insert skipped pending-friend and block teardown. Slowmode bypass used server manage perms even when the channel denied them. Reaction and poll-vote deletes ignored lost channel view | Ignore insert trigger, channel-level slowmode bypass, and delete policies require `VIEW_CHANNEL` |
| **P29-19** | Med | Call spoofing, invite resend, ring timeout, heartbeat, and group leave races could decline, hang up, or mis-count seats. Voice roster and speaking topics were not bound tightly enough | Call/voice client races fixed. Roster topic is the channel id and requires `VIEW_CHANNEL`. Speaking writes require a seat |
| **P29-20** | Med | Unfriend reopened group DMs, stale presence stayed Online, unread badges missed access/block/delete changes, and system messages inflated last-message and unread | Unfriend unhides only 1:1 DMs. Presence treats missing/stale `last_seen_at` as offline. Unread remounts on those changes. System rows are skipped |
| **P29-21** | Low | Bare server URLs bounced Home, search blocked jumps, mobile voice chat and the minimized call bar covered chrome, and nickname inserts could bypass permission | Bare landings reissue the channel URL. Jumps close search. Overlays and the minimized bar clear the header. Nickname insert is permission-checked |
| **P29-22** | High | A seated voice member could broadcast another seated occupant's speaking ring. Realtime does not bind broadcast payloads to the sender, so clients that trusted `payload.userId` could be spoofed. View-channel write access for unseated users was already closed in this pass | Joined clients take speaking from LiveKit participant identity. Sidebar rings read `voice_states.speaking`, which only the seated user can update on their own row. The official client no longer publishes or trusts `voice-speaking` broadcasts |
| **P29-23** | Med | Deleting the latest channel or DM message left the unread dot and inbox preview stale. Reloading last-message maps also kept timestamps for channels whose remaining messages were blocked or gone | Deletes and edits recompute last-message and DM previews. Last-message reloads replace the queried channels instead of merging stale timestamps |
| **P29-24** | Med | Blocking or ignoring someone refreshed channel last-message times, but the DM inbox kept the old preview until another message arrived | Thread refresh now reruns when block, ignore, or inbound-block lists change |
| **P29-25** | Med | An in-flight auto mark-read could overwrite mark-unread, and an older unread summary could clobber a newer optimistic badge | Mark-unread cancels the in-flight read and restores the older cursor. A summary refresh retries if activity arrived while it was in flight |
| **P29-26** | Med | Voice occupancy stayed frozen after View Channel returned, because missed `voice_states` events were not replayed | Regaining a visible voice channel reloads the server roster |
| **P29-27** | High | Without Read Message History, a newer reply could keep showing parent text after the 60-second window, including during view-as. Reloads and parent edits could restore that quote | The live window now rechecks quotes on a short tick, stubs parents that aged out, and refuses to revive a deleted quote while history is limited. View-as thread titles already collapse to Thread |
| **P29-28** | Med | Leaving a thread while a channel send was in flight left the optimistic bubble in the message list. A successful send could also miss the saved row if realtime lagged | A scope change now drops the temp row, and a completed insert replaces it with the saved message when the channel is still open |
| **P29-29** | High | A `cancel` broadcast while the call session was still live hung up the other side, including when the payload claimed the original caller. Ring timeout also left the caller on Ringing if the callee had seated but LiveKit never reported the join. An invite resend during answer could paint the incoming modal again | Cancel is ignored until the session is gone. An already-answered timeout clears the ring when the callee seat is present. A resend during join or an in-flight call op is ignored |
| **P29-30** | Med | A missing or stale `last_seen_at` was treated as offline, but a fresh activity timestamp could put the stored Online/Idle/DND status back on presence dots and captions | Presence dots and captions stay offline when the heartbeat is missing or older than two minutes. Activity text no longer overrides that |
| **P29-31** | Med | Username length, bio length, and avatar/banner URLs were checked only in the profile editor, so a signed-in client could PATCH `profiles` with an invalid name, an oversized bio, or an arbitrary image URL | A database trigger rejects those updates. Signup inserts still sanitize Google names and pictures so account creation cannot fail |
| **P29-32** | High | `profiles` and `server_members` used `REPLICA IDENTITY FULL` while realtime published only a safe column list. Every profile edit, presence heartbeat, nickname, timeout, leave, and kick then failed with a publication replica-identity error | Both tables use default replica identity. Presence and timeout columns stay unpublished. Primary-key filters still receive `id`, `server_id`, and `user_id` |
| **P29-33** | High | In the mini messenger, the phone channel sheet was viewport-fixed and covered the host page, voice chat used the desktop side panel inside the narrow overlay, and voice page-share sat under the floating panel | The mini sheet stays inside the panel. Mini voice chat stays an overlay with Close. Voice page-share uses the same stacking level as call page-share |
| **P29-34** | Med | Leaving `/messenger` dropped `?msg=`, `?thread=`, and `?dm=` from the mini path. A session expiry in mini always returned login to `/messenger`. Mutual-server jump always left the host page | Mini keeps the messenger query string. Mini sign-out returns to the host page. Mutual-server jump opens mini when the panel is allowed |
| **P29-35** | High | Every DM insert was treated as a forward, so a sender could attach a channel, other-DM, or legacy file they could read and the recipient could then open it | DM rows now store `forwarded_from`. Cross-scope and legacy re-shares require a source message the sender can view. Storage reads of those forwarded files require the same marker |
| **P29-36** | Med | After a realtime gap the DM inbox kept stale previews and unread, because remounting `dm-inbox` does not replay missed inserts. A channel created on another server, or a View Channel grant, also left last-message and unread maps without that channel until reconnect | Reconnect and resubscribe refetch the DM inbox. Channel catalog changes rebuild the last-message map. Friend search now follows live presence instead of the one-shot search snapshot |
| **P29-37** | Med | A same-channel `?msg=` jump could fail while search was filtering the timeline. After View Channel loss, the pins portal and Forward preview could still paint until the teardown effect ran | Message deep links close search before highlighting. Pins and Forward stay hidden as soon as the channel is no longer viewable |
| **P29-38** | Med | The send trigger already judged slowmode with channel overrides, but the composer still skipped the wait when server-level Manage Channels was set and the channel denied it | The composer now uses the same channel-level Manage Messages and Manage Channels check as the trigger |

### Intentionally left alone

- Pause invites still only stops invite-link joins. Discover public join while paused stays available.
- Discover preview still shows the public member list, with presence forced offline.
- Ignore still does not hide voice occupancy or presence.
- Group calls stay joinable across a block and are muted on the client.
- Members who can view a channel can still read `permission_overrides`.
- LiveKit SPEAK changes mid-call still wait for a new token. Leaving now asks the server to remove the participant, but an already-issued JWT can reconnect until it expires.
- Channel typing and voice roster broadcasts are shared topics. A blocked member who can view the channel can still receive the raw broadcast; the table policy already hides blocked voice seats, and the UI hides the events.
- A seated member can still mark their own `voice_states.speaking` flag. That only lights their own ring.
- Mention and reply inbox rows follow message SELECT. Without Read Message History, a row older than one minute is no longer readable. The live session rechecks that window so the bell drops it.
- A signed attachment URL copied by a member remains usable until its TTL.
- Honest Invisible clients heartbeat `status=offline`.
- Closing a DM keeps history.
- GoTrue password and email changes while a Google link is pending cannot be gated without an Auth hook.
- The single-session seat is client session UI, not a data-plane authorization boundary.
- A blocked `?dm=` can show empty chrome without leaking messages.
- Google-link confirm stays a click after the nonce round-trip, not a password re-check.
- `release_account_session` stays allowed while a Google link is pending so cancel and logout can free a seat.
- Usernames may contain spaces. The database enforces length, not a tighter charset.

### Remaining limitations

- Signed-in messenger, voice, call, Google-link, attachment, preview, and mini-messenger flows were not exercised in the browser (no account session).
- Kick, ban, timeout, and block remove database seats. The official client leaves and now requests LiveKit removal, but a modified client can keep the old token until expiry.
- Shared realtime topics cannot hide one blocked publisher from one subscriber without per-recipient channels.
- Sidebar speaking rings now follow the seat row, so they update with postgres changes instead of the old speaking broadcast. Joined clients still use LiveKit.
- Profile `last_seen_at` values were stuck because heartbeat updates failed the replica-identity check. Writes succeed again, but the signed-in heartbeat path was not re-run in the browser, so existing rows stay stale until the next successful heartbeat.
- Presence heartbeats stay unpublished on `profiles` realtime. Live presence comes from `get_profile_presence` polling and the presence feed, not from profile UPDATE payloads.
- GoTrue password and email changes while a Google link is pending, the hosted Auth dashboard password/reauth settings, and signed-in Account Settings were not exercised in the browser.

## Pass 28

Fresh deep hunt after Pass 27 (`dbdd97c`). Audited in parallel with default Grok models (DB/RLS, UI/Discover/notifications/deep links, and Voice/Calls/LiveKit/Auth). Migrations `20261219020000_pass28_pending_google_blocks_calls` and `20261219021000_pass28_unread_ignore_thread_replies`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P28-1** | High | A pending Google↔email link was enforced in the Next proxy and LiveKit route, but the browser JWT could still read and write app tables, storage, realtime, and SECURITY DEFINER RPCs. `confirm_google_email_link` also succeeded with no pending prompt | `confirm_google_email_link` requires `pending_google_email_link`. Restrictive RLS locks app tables and storage while the link is pending (own profile row stays writable for the OAuth callback). Realtime broadcast policies require a confirmed link. PostgREST `db_pre_request` rejects other RPCs until confirm/cancel/session bookkeeping |
| **P28-2** | High | Inserting `blocked_users` directly skipped `block_user` teardown, so friendship, shared voice seats, and 1:1 call rows could survive a block | `AFTER INSERT` trigger `trg_enforce_block_side_effects` runs the same cleanup as `block_user` |
| **P28-3** | High | A 1:1 ring timeout could call `insert_missed_call_dm` after the callee had seated, deleting the live call and writing a missed-call row. The client then hung up even when the RPC failed | RPC raises `call already answered` when another participant is seated. The ring timeout returns without `leaveCall` when the RPC errors |
| **P28-4** | High | Reloading during a call dropped the LiveKit session but left `dm_call_participants`, so the peer stayed in a ghost call and a stale invite could re-ring | On boot, with no local call, the client deletes its own leftover call seats before recovering missed invites |
| **P28-5** | High | View-as-role still used the real account for message history, pins, Forward channel names, reactions, pins, polls, edits, and voice join | History window and pin list follow the previewed role. Forward and other write actions stay off during role preview. Voice join is blocked until preview ends |
| **P28-6** | Med | Public preview messages omitted `attachments`, and preview guests cannot sign the private `message-attachments` bucket, so preview media never rendered | `get_public_channel_messages` returns `attachments`. `/api/preview-attachment` checks `can_preview_message_attachment` and mints a short-lived URL. `MessageMedia` waits for a resolved URL before rendering |
| **P28-7** | Med | Channel unread counts and badges included thread replies that the main timeline hides, then cleared when the channel opened without showing the reply | `get_unread_summary`, last-message maps, and live unread updates ignore `thread_id` rows |

### Intentionally left alone

- Pause invites still only stops invite-link joins. The settings copy says invite links; Discover public join while paused stays available.
- Discover preview still shows the public member list, with presence forced offline.
- Ignore still does not hide voice occupancy or presence.
- Group calls stay joinable across a block and are muted on the client.
- Members who can view a channel can still read `permission_overrides` (deferred in earlier passes).
- LiveKit SPEAK changes mid-call still wait for token expiry; Room Service eviction is unchanged.
- A signed attachment URL copied by a member remains usable until its TTL even if they later lose View Channel.
- Honest Invisible clients heartbeat `status=offline`, so discover/invite online counts are not a live presence leak for current clients.
- Stored attachment URLs have signed tokens stripped on insert; the bucket stays private.
- Closing a DM keeps history. A new message reveals the conversation unless the peer is blocked or ignored.
- `google_link_confirmations`, `oauth_google_link_intents`, and `password_reset_requests` have no `authenticated` grants, so they were left off the pending-link table lock.

### Remaining limitations

- Signed-in messenger, voice, call, Google-link, and preview-attachment flows were not exercised in the browser (no account session).
- Discover still shows public server cards to banned users; opening preview returns unavailable.
- Thread replies still do not have their own unread badge. Mentions and replies continue to use inbox notifications.

## Pass 27

Fresh deep hunt after Pass 26 (`fd98b27`). Audited in parallel with Grok 4.7 (DB/RLS, UI/Discover/notifications/deep links, and Voice/Calls/LiveKit/Auth). Claude Opus 5.5, Claude Opus Thinking, and Claude Fable 5.2 were unavailable (weekly usage). Migrations `20261219010000_pass27_google_link_confirm`, `20261219011000_pass27_preview_calls_and_message_delete`, and `20261219012000_pass27_presence_relationship`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P27-1** | High | Google↔email link confirmation lived in user-writable `user_metadata`, and the OAuth callback trusted a client `redsss-oauth-intent=link` cookie to skip the confirm prompt | Stored confirmation and link intent in server tables with no client grants; callback consumes `consume_google_link_intent`; confirm uses `confirm_google_email_link` |
| **P27-2** | High | A pending Google link could still call app APIs, including LiveKit tokens | Proxy returns 403 for API routes while `pending_google_email_link` is true; LiveKit token route does the same |
| **P27-3** | High | Banned users could still read public preview RPCs, and members could preview channels they cannot `VIEW_CHANNEL` | `get_public_server_preview` and `get_public_channel_messages` reject active bans; members need `VIEW_CHANNEL` |
| **P27-4** | High | 1:1 call session/participant rows stayed readable across a block or ignore, and leftover seats survived `block_user` | SELECT policies require `NOT dm_conversation_peer_blocked_or_ignored` for 1:1; `block_user` deletes leftover 1:1 call rows |
| **P27-5** | High | `get_profile_presence` returned live status, custom status, and last-seen for any user id to any signed-in caller, including Discover preview profile opens | Presence is limited to self, accepted friends, shared servers, and shared DM conversations |
| **P27-6** | Med | Message `DELETE` did not require `VIEW_CHANNEL` | Added the view gate on message deletes |
| **P27-7** | Med | Mention/reply notifications kept showing message bodies after the viewer lost access to the message | `UnreadProvider` rechecks message visibility and deletes stale mention/reply rows |
| **P27-8** | Med | Discover preview member list and profile presence overlays showed live online status | Preview member list forces offline and skips the live presence feed; presence RPC no longer serves strangers |
| **P27-9** | Med | `?thread=` deep links opened a server-wide thread even when it belonged to another channel; starter hydration could merge a foreign message; the thread header could show another channel's name | Deep links require `channel_id` match and navigate to the owning visible channel; starter merge checks `channel_id`; header name is channel-scoped |
| **P27-10** | Med | Joining voice while a DM call was live did not wait for call teardown; a failed voice seat write left the previous LiveKit session running | `joinVoice` awaits call leave; seat failure stops the session and clears voice state |
| **P27-11** | Med | A 1:1 peer crash left the survivor in LiveKit; group call invites could open the 1:1 ring modal; call heartbeat ignored update errors | 1:1 `onPeerLeft` leaves after the peer had joined; invite handler ignores groups; heartbeat rechecks the seat on error or zero rows |
| **P27-12** | Low | Bare server redirects dropped `?msg=` / `?thread=`; view-as-role header used the unfiltered channel topic; pin jumps did not open the reply's thread | Redirect preserves deep-link query params; topic uses the visible channel; pin jump opens the owning thread |

### Intentionally left alone

- Ignore still does not hide voice occupancy or presence. Ignore hides messages and activity only.
- Group calls stay joinable across a block and are muted on the client.
- DMs can exist without friendship.
- Discover preview still shows `@everyone`-visible public channels and the public member list, with presence forced offline.
- Server members can still see the member and role lists.
- Timed-out members can still read channels they can view.
- Closing a DM keeps history readable to the participant.
- Discover can still list a public server a banned user cannot preview or join. Preview and join fail closed.

### Remaining limitations

- Signed-in messenger, voice, call, and Google-link flows were not exercised in the browser (no account session).
- Discover still shows public server cards to banned users; opening preview returns unavailable.

## Pass 26

Fresh deep hunt after Pass 25 (`81a94c6`). Audited in parallel with Claude Opus 5.5 (DB/RLS/DMs/threads/voice_states), Claude Fable 5.2 (UI/Discover/Invites/Polls/Threads/z-index/mobile), and Grok 4.7 (Voice/Calls/LiveKit/Auth/hooks/permissions). Migrations `20261218260000_pass26_private_sync_ban_update_and_dm_pins` and `20261218260100_pass26_polls_invites_threads_and_role_delete`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P26-1** | High | Private channels created inside a category stayed `permissions_synced = true` (DB default), inheriting the category's open overrides and exposing the channel | Changed `channels.permissions_synced` default to `false`, added a `BEFORE INSERT` backstop in `enforce_channel_server_and_sync`, and always sent explicit `permissions_synced: Boolean(categoryForChannel && !isPrivate)` from `CreateChannelModal` and `ServerSettingsModal` |
| **P26-2** | High | Malformed poll messages (`message_kind = 'poll'` with missing/invalid `options`) crashed the channel for all viewers with no error boundary | Added `enforce_message_poll_shape` `BEFORE INSERT OR UPDATE` trigger on `messages`, defensive shape guard in `MessageItem`, and `src/app/(app)/error.tsx` |
| **P26-3** | High | `<main>` in `AppShell` had `relative z-10`, trapping every modal, drawer, and `MediaLightbox` under the `z-30` navbar (hiding Close/Download buttons and mobile drawer top) | Removed `z-10` from `<main>` in `AppShell` |
| **P26-4** | High | Stale `saveVoiceState` on a same-channel rejoin could delete the newer live seat; stale `LiveKitMediaSession` callbacks and pre-mesh `startCall`/`joinCall` awaits could leak into newer sessions | Scoped stale `saveVoiceState` delete/restore in `VoiceSessionProvider` to `!live` / changed channel; gated voice/call callbacks and `startCall`/`joinCall` awaits on `sessionGenRef` |
| **P26-5** | Med | Private channel creation/toggling granted `VIEW_CHANNEL` to all of the creator's non-default roles (exposing the channel to everyone sharing a role) and locked out `MANAGE_CHANNELS` mods with no custom role (and failed on `ServerSettingsModal`'s inline checkbox) | Granted `user:<uid>` `VIEW_CHANNEL: true` only for non-owner/non-admin actors (and removed bulk role grants) across `CreateChannelModal`, `EditChannelModal`, and `ServerSettingsModal` (create + inline toggle) |
| **P26-6** | Med | Lower mods could bypass Pass 25's unban hierarchy by `UPDATE`ing a `server_bans` row to overwrite `banned_by` or set `expires_at = now()` | Added `private.assert_can_modify_ban` for both `DELETE` and `UPDATE` and preserved `OLD.banned_by` on `UPDATE` |
| **P26-7** | Med | Pinning another participant's DM failed and pinning your own marked it `(edited)` due to inverted `IS NOT DISTINCT FROM` attachment checks | Fixed inverted checks to `IS DISTINCT FROM` (and added `attachment_type`) in `enforce_dm_message_immutable` and `enforce_message_content_author_only` |
| **P26-8** | Med | Non-owners could not delete a role held by an equal or higher-ranked member because cascading `member_roles` `DELETE` failed once the parent role row was gone | Allowed `member_roles` `DELETE` in `enforce_role_hierarchy` when the parent role row is already deleted (`v_role_pos IS NULL`), and dropped the redundant client pre-delete |
| **P26-9** | Med | `FloatingMessengerPanel` (`z-[85]`) covered `NotificationsPanel`, `FriendsPanel`, `NavVoiceMenu`, and Navbar toast | Raised `NotificationsPanel` to `z-[88]`, `FriendsPanel` to `z-[86]`/`z-[87]`, Navbar toast to `z-[95]`, and header to `z-[88]` when `voiceMenuOpen` |
| **P26-10** | Med | Joining a server via invite left all prior channel history unread; expired/paused/banned invites leaked private server metadata | Seeded `user_channel_reads` in `join_server_via_invite` on new join; returned `NULL` from `get_invite_preview` for banned users and for expired/paused non-public invites |
| **P26-11** | Med | `UnreadProvider` cutoff refs could lose to stale cutoffs, were skipped by `markServerRead`/`markAllNotificationsRead`/`apply()`, and were never cleared on user switch | Cleared all 4 maps on `user?.id` change, updated cutoff refs across all mark-read/sync paths, and compared against `max(cutoff, reads)` |
| **P26-12** | Med | `LiveKitMediaSession` created a separate `AudioContext` per speaking probe; `useBlockedUsers`, `useIgnoredUsers`, and `useFriendNicknames` could retain stale data on A→B user switches; `resolveChannelPermission` skipped the `VIEW_CHANNEL` gate | Shared a single `AudioContext` in `LiveKitMediaSession` (closed with `.catch` on disconnect); invalidated caches on every `userId` change in all three hooks; added `VIEW_CHANNEL` gate in `resolveChannelPermission` |
| **P26-13** | Low | `create_server_role` accepted non-object `permissions`, allowed callers with no role above `@everyone` to create a higher role, and kept `anon` `EXECUTE`; `dm_messages.reply_to_id` wasn't scoped to the same conversation | Added `roles_permissions_is_object` `CHECK`, validated object type and `v_actor_pos > v_default_pos`, revoked `EXECUTE` from `anon`, and added `enforce_dm_reply_same_conversation` trigger |
| **P26-14** | Low | Silent-success RLS-filtered deletes in `ServerSettingsModal` (roles, invites, emojis, stickers, AutoMod), duplicate threads on one starter message, and hover-only notification row actions on touch | Added `.select("id")` + empty-row errors on all 5 deletes; added unique partial index `channel_threads_starter_message_uidx` + `creatingThreadRef` guard + archived-thread lookup; revealed notification actions under `@media (hover: none)` |

## Pass 25

Fresh deep hunt after Pass 24 (`fdce43c`). Audited in parallel with Claude Opus 5.5 (DB/RLS/automod/reports/funding/games), Claude Fable 5.2 (`ServerSettingsModal`/threads/search/games/funding/reports/UI), and Grok 4.7 (Auth/Account Settings/voice/calls/API routes). Migrations `20261218250000_pass25_channel_create_timeout_carryover_and_threads` and `20261218250100_pass25_sync_and_role_fixes`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P25-1** | High | **Pass 24 regression:** `MANAGE_CHANNELS` moderators could not create or duplicate channels because `has_channel_permission_for` is `STABLE` and cannot see the newly inserted row during `INSERT ... RETURNING` | Added `private.view_allowed_from_channel_row(...)` evaluating the row's own columns directly in `"Members can view channels"` so `INSERT ... RETURNING` succeeds without exposing hidden channels |
| **P25-2** | High | **Pass 24 regression:** `EditProfileModal` stayed at `z-[95]` behind `BigProfileModal` (`z-[100]`), making Edit Profile unreachable | Raised `EditProfileModal` to `z-[105]` (below `ConfirmModal` at `z-[110]`) |
| **P25-3** | High | "Private" channels were visible to every member because the creator's role auto-allow included the default `@everyone` role (from `member_roles`), beating `@everyone` deny | Excluded `is_default` roles from the private-channel auto-allow in `MessengerShell` (`creatorRoleIds`), `ServerSettingsModal`, and `EditChannelModal` |
| **P25-4** | High | First permission save on a category-synced channel was silently discarded by `enforce_channel_server_and_sync` overwriting explicit overrides with category overrides | Updated `enforce_channel_server_and_sync` to copy category overrides only when `NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides`; resynced `EditChannelModal` state from the returned row |
| **P25-5** | High | **Pass 24 regression:** switching DM calls (Conv A → Conv B) mid-join skipped `removeSelfPresence(convA)` because `sessionRef.current` held Conv B's session | Replaced `!sessionRef.current` with `joiningConversationIdRef` across all `joinMesh` exit/catch paths and cancelled in-flight joins in `ensureLeftOtherSessions` |
| **P25-6** | High | `startCall`, `joinCall`, and `acceptCall` had no in-flight lock, allowing overlapping joins / double-Accept races | Added a shared `callOpBusyRef` mutex around all three (released in `finally`) and read `incomingRef.current` first in `acceptCall` |
| **P25-7** | High | Overlapping `joinVoice` could let a stale `saveVoiceState` wipe the live channel's `voice_states` seat | Scoped stale cleanup to `.eq("user_id", userId).eq("channel_id", args.channelId)` and re-upserted the live channel's seat when a newer join won |
| **P25-8** | Med-High | Leaving and rejoining a server cleared an active timeout | Added `private.timeout_carryover` with `BEFORE DELETE` and `BEFORE INSERT` triggers on `server_members` to preserve active timeouts across leave/rejoin |
| **P25-9** | Med | Unbanning (`server_bans` `DELETE`) had no timeout or role hierarchy check | Added `enforce_unban_hierarchy` `BEFORE DELETE` trigger enforcing `NOT member_is_timed_out`, `BAN_MEMBERS`, and actor rank above `banned_by` (and blocking unbanning the owner's bans) |
| **P25-10** | Med | Pass 24 timed-out-moderator lockout missed 4 policies (`servers` update, `server_automod_rules` write, `server_audit_log` insert, `invites` delete) | Added `AND NOT private.member_is_timed_out(...)` to the non-owner branches of all 4 policies |
| **P25-11** | Med | Archived threads still accepted replies and threads could be started from messages inside another thread | Updated `enforce_message_thread_channel` to reject replies to archived threads (unless owner or channel `MANAGE_MESSAGES`), added `AND m.thread_id IS NULL` to `threads_insert`, and switched `threads_update` to channel-scoped `MANAGE_MESSAGES` |
| **P25-12** | Med | Non-owners with `MANAGE_ROLES` could never create a role because bumping higher roles failed `enforce_role_hierarchy`; renaming/recoloring a role stripped permissions the editor lacked | Added atomic `public.create_server_role` RPC (wired into `ServerSettingsModal`); preserved existing permission values for permissions the editor lacks and updated `enforce_role_hierarchy` to only reject *newly* granted permissions on `UPDATE` |
| **P25-13** | Med | Stale LiveKit `onPeerJoined`/`onPeerLeft`/`onRemoteMedia`/`onSpeaking` callbacks could mutate the next call/voice session | Gated all 4 callbacks on `gen === sessionGenRef.current` (and `sessionRef.current === session` in `CallSessionProvider`) |
| **P25-14** | Low-Med | Clients could still insert into `dm_conversations` directly via REST (creating ownerless group DMs or duplicate 1:1s) | Dropped `"Authenticated can create conversations"` policy and revoked `INSERT` on `public.dm_conversations` from `authenticated` and `anon` |
| **P25-15** | Low | Pass 24 regressions & UI polish | Raised incoming-call dialog to `z-[115]` (`CallSessionProvider`); set `is_permanent: false` for custom invites (`ServerSettingsModal`); kept `when` in `pendingChannelReadsRef`/`pendingDmReadsRef` and moved client-clock `sweepCutoff` to separate notification-cutoff refs (`UnreadProvider`); kept open report mounted on transient refresh errors (`ReportsPage`); raised `Navbar` header to `z-[88]` while mobile `navOpen` is true |

### Intentional / deferred items (remaining limitations)
- **LiveKit server-side revocation (`RoomServiceClient.removeParticipant`)**: Open connections still outlive token expiry; kicking/banning/timing-out/blocking/deleting a seat does not forcibly evict a modified client without server-side hooks (deferred).
- **Cross-scope forwarded attachments**: Forwarding attachments from a DM or private channel reuses the source storage path, which recipients without access to the source cannot sign (deferred; requires copying objects into target scope or blocking cross-scope attachment forwards).
- `database.types.ts` regeneration (`create_group_dm` and `create_server_role` use `as never` casts until regenerated).
- Prior deferred items: `dm_participants` leave/remove/rename RPCs, `AppShell` `secondaryReady` / `UnreadProvider` swap, `PresenceController` cleanup offline write, `MessageMedia` signed URL caching, `CreatePollModal` async `onCreate`, `account-session.ts` heartbeat threshold, `LiveKitMediaSession` disable-return-boolean refactor, `HomeNewsBanner` touch hover, `InviteLanding` transient error text, `Navbar` `ensureDmConversation` toast, `report_attachments` orphan storage cleanup, Realtime `DELETE` PK payloads, `pending_google_email_link` in `user_metadata`, `headerTitle`/`typingPeople`/`reactorNamesById` group-thread 1:1 helpers.

## Pass 24

Fresh deep hunt after Pass 23 (`c17d26e`). Audited in parallel with Claude Opus 5.5 (DB/RLS/triggers/RPCs), Claude Fable 5.2 (UI, Realtime, Permissions, Threads, Navigation), and Grok 4.7 (Voice, calls, auth, API routes, presence). Migration `20261218240000_pass24_server_delete_group_dm_and_privacy`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P24-1** | High | Server owners could not delete their own server — `enforce_role_hierarchy` failed on cascaded `roles`/`member_roles` deletes once the parent `servers` row was gone | Added early `RETURN OLD` when `TG_OP = 'DELETE'` and parent `servers` row no longer exists in both branches of `enforce_role_hierarchy` |
| **P24-2** | High | Creating a group DM always failed — `dm_conversations` `INSERT ... RETURNING` failed `SELECT` RLS (`is_dm_participant`) before creator was added, and multi-row `dm_participants` insert couldn't see the creator via `STABLE` `is_dm_participant` | Added atomic `SECURITY DEFINER` RPC `public.create_group_dm(p_name, p_member_ids)` (with 2–9 friend, block/ignore, and pairwise checks) and wired `src/components/messenger/CreateGroupDmModal.tsx` to call it |
| **P24-3** | High | Role-gated private channels opened blank (with no realtime) or bounced to a public channel (dropping `?msg=`) for non-owners because member `roleIds` arrived after `get_server_member_timeouts` and history/realtime effects never re-ran | Applied early member stubs with `roleIds` in the same batch as `setChannels` (clearing on `!sameServer`), and added `viewAccessTick` bumped when `canViewActiveChannel` flips `false -> true` |
| **P24-4** | High | Mini messenger popups (emoji/GIF/sticker pickers, message "More" menu, pins, profile cards, tooltips) rendered behind the `z-[85]` floating panel | Raised `MessageItem`/`MessageComposer`/`SmallProfileCard` to `z-[95]` (backdrop `z-[94]`), pins to `z-[90]`, `BigProfileModal` to `z-[100]`, and `HoverTip` to `z-[120]` |
| **P24-5** | High | Unnamed group DM titles were overwritten every 8s by the first member's username on presence heartbeat; unguarded `prev.map` also returned a new `threads` array on every profile event, churning `dm-call-open` and `refreshOpenCalls` | Skipped `thread.isGroup` in `applyPresenceRow` and returned `prev` when nothing changed |
| **P24-6** | High | `CallSessionProvider.startCall` still passed default `createSession: true` when joining an existing DM call, letting it resurrect a cancelled session | Passed `createSession: false` when `existing` is set in `startCall` |
| **P24-7** | High | Overlapping `joinMesh` calls deleted the newer call seat on `sessionGenRef` mismatch or catch | Guarded `removeSelfPresence` on gen mismatch so it only deletes the seat when no newer join/session owns the conversation; guarded catch-block `removeSelfPresence` with `gen === sessionGenRef.current` |
| **P24-8** | Med | Anyone with `MANAGE_CHANNELS` could read/edit/delete hidden private channels and categories (including granting themselves access) | Split `channels` and `channel_categories` `MANAGE_CHANNELS` policies into `INSERT`/`UPDATE`/`DELETE` requiring `VIEW_CHANNEL` (or no hidden channels for categories) for non-admins |
| **P24-9** | Med | Invisible users leaked `status_text`, `last_seen_at`, `manual_status`, and activity rows via `get_profile_presence` and `get_user_activities` | Masked all presence fields to offline/`NULL` for non-self when `status`/`manual_status` is `offline`; filtered `get_user_activities` similarly and made `set_user_activity` delete/skip while Invisible |
| **P24-10** | Med | `CallSessionProvider` 1:1 `loadIsBlockedBy` error path and post-connect `joinMesh` still called `setBlockedPeerIds` directly, dropping `tempMutedPeerIdsRef` | Routed both through `tempMutedPeerIdsRef` + `applyEffectiveCallMutes()` with `sessionGenRef` staleness check |
| **P24-11** | Med | `LiveKitMediaSession.connect()` reset `this.closed = false` after `disconnect()`, letting it reopen after `dispose()`; `setCameraEnabled` and `onLocalStreams` lacked post-await/session-gen guards | Removed `this.closed = false` and checked `this.closed`/`this.room` after every `await` in `connect()` and `setCameraEnabled()`; guarded `onLocalStreams` with `gen !== sessionGenRef.current` in both call and voice providers |
| **P24-12** | Med | `get_public_channel_messages` skipped `READ_MESSAGE_HISTORY` for preview guests and members | Added `private.channel_history_hidden_from_everyone` and enforced `READ_MESSAGE_HISTORY` (or 1-minute window) in `get_public_channel_messages` |
| **P24-13** | Med | Pass 23 composer & unread gaps: `sendDm` typed-text slice had dead `!contentOverride &&` guard; `sendDm` dropped reply pings on scope switch; mid-upload scope switch lost messages & left temp ghosts; mention/reply bell rows could stick when auto-mark passed `at` or in-flight `refresh` ran; jumping from a thread to an unloaded main-channel message was dropped | Removed `!contentOverride &&` in `sendDm`; mirrored `notify_message_reply` before scope-mismatch return in `sendDm`; stashed drafts into `draftsByScopeRef` and removed temp rows on mid-upload abort; bounded notification sweep by `max(when, now)` and filtered `refresh` notifications against pending read watermarks; preserved `jumpTarget` on thread-to-main scope transitions in the same channel |
| **P24-14** | Low | `dm_participants_insert_guard` race (10-member cap / 1:1 3-person), `message_reactions` SELECT read-history limit, timed-out moderators, and UI polish | Added `FOR UPDATE` on `dm_conversations` in `dm_participants_insert_guard`; enforced `READ_MESSAGE_HISTORY` on `message_reactions` SELECT; blocked timed-out moderators on kick, ban, timeout, roles, `member_roles`, channels, categories, emojis, and stickers; clamped `/api/media-search` `offset` to `4999`; bumped `openReqRef` on profile card close; wrapped `NotificationsPanel` server icon in `serverAssetSrc`; clamped `markAllNotificationsRead` to max `latest_at`; skipped redundant `saveChannelRead` / already-current auto-mark writes on focus using `readAtRef`; recomputed `stickToBottomRef` in `ChatTimeline` when `jumpPending` clears |

### Intentional / deferred items (remaining limitations)
- **LiveKit server-side revocation (`RoomServiceClient.removeParticipant`)**: Tokens remain valid until expiry and open connections outlive tokens; kicking/banning/timing-out/blocking/deleting a seat does not forcibly evict a modified client without server-side LiveKit eviction hooks (deferred; requires server-side hooks across all mod/block/seat-removal paths).
- Direct 1:1 `dm_conversations` INSERT via REST (bypassing `ensure_dm_conversation`) can still create a duplicate 1:1 conversation row (though the `FOR UPDATE` lock now blocks putting 3 people in it).
- `MessengerShell` `headerTitle`, `typingPeople`, and `reactorNamesById` group-thread 1:1 assumptions (low-impact polish; not changed in this pass).
- `ServerSettingsModal`, Games, Funding, and Reports were not audited in depth in Pass 24.
- Prior deferred items: `dm_participants` leave/remove/rename RPCs, `AppShell` `secondaryReady` / `UnreadProvider` swap, `PresenceController` cleanup offline write, `MessageMedia` signed URL caching, `CreatePollModal` async `onCreate`, `account-session.ts` heartbeat threshold, `LiveKitMediaSession` disable-return-boolean refactor, `HomeNewsBanner` touch hover, `InviteLanding` transient error text, `Navbar` `ensureDmConversation` toast, `report_attachments` orphan storage cleanup, Realtime `DELETE` PK payloads, DM attachment forward copy, `pending_google_email_link` in `user_metadata`, `database.types.ts` regeneration (note: `CreateGroupDmModal` uses `as never` until `database.types.ts` is regenerated).

## Pass 23

Fresh deep hunt after Pass 22 (`39409e0`). Audited in parallel with Claude Opus 5.5 (DB/RLS/triggers/RPCs), Claude Fable 5.2 (UI, Account/Profile, Notifications, Composer, Auto-mark, Mobile), and Grok 4.7 (Voice, calls, auth, API routes, presence). Migration `20261218230000_pass23_cascades_notifications_and_calls`.

*(False positive rejected: DB audit claimed `enforce_dm_message_immutable` and `enforce_message_content_author_only` had inverted `IS NOT DISTINCT FROM`; live `pg_get_functiondef` already confirmed `IS DISTINCT FROM`.)*

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P23-1** | High | Service-role user-delete and server-delete FK cascades failed in several triggers/FKs (`enforce_thread_channel_immutable`, `enforce_kick_hierarchy`, `enforce_ban_hierarchy`, `server_stickers_created_by_fkey`, `private.prevent_default_role_delete`, `enforce_server_member_immutable_keys`) | Allowed `NULL` auth/FK `SET NULL` transitions and server-gone deletes in `20261218230000_pass23_cascades_notifications_and_calls.sql`; recreated `server_stickers_created_by_fkey` with `ON DELETE SET NULL` |
| **P23-2** | High | `dm_call_participants_insert` RLS policy and `/api/livekit/token` allowed seating or minting a DM call token without an active `dm_call_sessions` row | Required an existing `public.dm_call_sessions` row in `dm_call_participants_insert` and checked both `dm_call_sessions` and `dm_call_participants` in `src/app/api/livekit/token/route.ts` |
| **P23-3** | High | **Pass 22 regression:** `UnreadProvider` `.lte("created_at", when)` missed mention/reply notification rows inserted 114–682 ms *after* the message's `created_at` (confirmed live on all 5 rows); client clocks behind server also left badges stuck | Added `notificationsRef` in `src/components/notifications/UnreadProvider.tsx`; `markChannelRead`, `markDmRead`, and `markServerRead` collect matching IDs before clearing state, delete them via `.in("id", ids)`, keep `.lte("created_at", when)` as a sweep for unloaded rows, and clamp `when` to `max(now, latest_at)` when `at` is omitted |
| **P23-4** | High | **Pass 22 regression:** Auto-mark timers in `MessengerShell` skipped while unfocused/hidden and never re-armed when returning to the tab | Added `attentionTick` state bumped on `window` `focus` and `visibilitychange` (when visible & focused) and included it in both auto-mark `useEffect` dependency arrays |
| **P23-5** | High | `CallSessionProvider` `duplicateIdentity` left the outgoing ring timer armed (could insert a missed call and call `leaveCall()`, deleting the live tab's seat) | Called `clearRingTimerRef.current()` and `stopIncomingAlerts()`, cleared `outgoingRef`/`connectionRef`/`tempMutedPeerIdsRef` before resetting state on `duplicateIdentity` |
| **P23-6** | High | `CallSessionProvider` `acceptCall`/`joinCall` called `joinMesh` → `upsertPresence` → `ensure_dm_call_session`, resurrecting cancelled calls if the session vanished between checks | Added `createSession?: boolean` (default `true`; `false` from `acceptCall`/`joinCall`), checked/threw on `dm_call_participants` upsert error, re-checked `incomingRef` + idle state after `stillLive` await in `acceptCall`, and evicted ended calls from `openCalls` in `joinCall` |
| **P23-7** | High | `CallSessionProvider` group mute used separate local `tempMuted` arrays, letting one effect overwrite another's fail-closed mute | Added shared `tempMutedPeerIdsRef` + `applyEffectiveCallMutes()` unioning `blockedIds`, `ignoredIds`, `inboundBlocked`, and `tempMutedPeerIdsRef`; cleared on leave, `duplicateIdentity`, and user switch |
| **P23-8** | High/Med | `PresenceFeed` only cleared 3 of 6 refs on logout and none on direct A→B account switch; in-flight `fetchUsers` could populate the next user's cache | Cleared all 6 refs and called `bump()` on every `user?.id` change; stamped `fetchUsers` with `viewerIdRef` and ignored stale completions |
| **P23-9** | Med | `notify_message_mentions` and `notify_message_reply` had no replay window on old messages | Added a 2-minute replay window (`m.created_at < now() - interval '2 minutes'`) in both RPCs |
| **P23-10** | Med | Group DMs lacked a server-side member cap; 1:1 `ensure_dm_conversation` could race and create duplicate DMs; `report_attachments_delete` allowed report author to delete comment attachments; `server_bans` allowed unbounded `delete_message_seconds` and purged on `UPDATE`; timed-out members could still create invites or change nicknames | Added 10-member cap in `private.dm_participants_insert_guard`, sorted-pair `pg_advisory_xact_lock` in `private.ensure_dm_conversation`, `AND comment_id IS NULL` on `report_attachments_delete`, 7-day cap (`604800`) + `TG_OP = 'INSERT'` purge on `server_bans`, and `NOT private.member_is_timed_out(...)` on `invites`, `server_friend_invites`, and `enforce_server_member_nickname_permission` |
| **P23-11** | Med | `VoiceSessionProvider` left `tempMutedPeerIdsRef` stale on channel switch and didn't guard `checkPeerBlock` against late RPC completion | Cleared `tempMutedPeerIdsRef` in `stopSession`, called `applyEffectiveVoiceMutes()` on session start, and checked `sessionGenRef` after `await loadAreUsersBlocked` |
| **P23-12** | Med | `LiveKitMediaSession.setScreenShareEnabled(true)` didn't re-check `screenShareGen` / `closed` / `room` after `publishTrack` | Unpublished and stopped tracks when stale/closed after `publishTrack`; also closed `AudioContext` in `createProbe` `catch` |
| **P23-13** | Med | Composer draft loss during/after send, dropped mention/reply pings when switching channel right after Enter, and `chooseFiles` attaching into wrong scope | Preserved text typed during `loadIsBlockedBy` in `sendDm`, guarded both `restoreComposer` helpers against overwriting new draft/files, fired notify RPCs before scope-mismatch return on `sendMessage` (and stashed unsent draft in `draftsByScopeRef`), and bailed/revoked preview URLs in `chooseFiles` on scope change |
| **P23-14** | Med | Profile card → Message always navigated away with `router.push`; `openSmallProfile`/`openBigProfile` had no stale-request guard | Used `useOptionalMiniMessenger()` (`setPath` + `openPanel`) when `allowed`; added `openReqRef` counter bumped on open and route-section change |
| **P23-15** | Med | Escape bypassed the capture-phase overlay stack in `ConfirmModal` and `StatusPicker`, closing layers underneath | Switched both to `useEscapeToClose` |
| **P23-16** | Low | Miscellaneous polish & API hygiene | Cancelled redirect `upstream.body` in `/api/m/[id]`; capped `q` to 100 chars in `/api/media-search`; added `pointer-events-none` to hidden hover buttons in `HomeSidebar` & `NotificationsPanel`; gated `HoverTip` `onFocus` on `:focus-visible`; hid Edit/ArrowUp on forwarded/poll messages and added IME guard in `MessageItem`; reset `searching` in `FriendsPanel`; reset `query` on open in `ForwardMessageModal`; passed `jumpPending` to `ChatTimeline`; enabled `:emoji:` autocomplete even after an unmatched `@` in `MessageComposer`; disabled `CreateGroupDmModal` submit until 2 friends are selected |

### Intentional / deferred items (remaining limitations)
- `dm_participants` leave / remove / rename RPCs (new feature UI+RPC; deferred).
- `AppShell` `secondaryReady` / `UnreadProvider` wrapper swap & `PresenceController` cleanup offline write (larger lifecycle change).
- `MessageMedia` signed URL caching, `CreatePollModal` async `onCreate`, `account-session.ts` repeated heartbeat error threshold, `LiveKitMediaSession` disable-return-boolean refactor, `HomeNewsBanner` touch hover, `InviteLanding` transient error text, `Navbar` `ensureDmConversation` toast, `report_attachments` orphan storage cleanup on report delete.
- Prior deferred items: Realtime `DELETE` PK payloads, LiveKit `canPublish` mid-call revoke, DM attachment forward copy, `pending_google_email_link` in `user_metadata`, `database.types.ts` regeneration.

## Pass 22

Fresh deep hunt after Pass 21 (`ae08a2e`). Audited in parallel with Claude Opus 5.5 (DB/RLS/triggers/RPCs), Claude Fable 5.2 (UI, Friends, Account/Profile, Reports, Composer), and Grok 4.7 (Voice, calls, auth, API routes, presence). Migration `20261218220000_pass22_db_hardening`.

*(Note: Pass 21 `enforce_dm_message_immutable` and `enforce_message_content_author_only` were verified live to already use `IS DISTINCT FROM` on `edited_at`; the `auth.uid() IS NULL` service-role delete failure was confirmed and fixed below.)*

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P22-1** | High | `VoiceSessionProvider.checkPeerBlock` recovery restored only `[blocked, ignored, inbound]`, accidentally unmuting another concurrent peer temp-muted by a transient RPC error; `rescanPeers` also didn't fail-close on RPC error | Added `tempMutedPeerIdsRef` + `applyEffectiveVoiceMutes()` helper; every `setBlockedPeerIds` call unions the real mute list with `tempMutedPeerIdsRef`, `rescanPeers` adds errored peers to it, and it clears on disconnect |
| **P22-2** | High | `CallSessionProvider.onDisconnected` ignored `duplicateIdentity`, so a 2nd call tab deleted the shared `dm_call_participants` seat and caused the live tab's heartbeat to hang up too | On `duplicateIdentity`, disposed local media/UI and set `"Call connected in another tab."` without deleting the seat/session or broadcasting `end`/`left` |
| **P22-3** | High | `MessageComposer` textarea set `disabled={disabled \|\| sending}`, causing it to lose keyboard focus after every send; `mentionQuery` kept matching after trailing space (blocking Enter send) and `emojiQuery` matched 0 chars after any `:` (inserting an emoji on `"Here's the list:" + Enter`) | Kept textarea enabled during `sending` (`canSend` already blocks double sends); closed `mentionQuery` on trailing whitespace; required start/whitespace before `:` and 2+ chars for `emojiQuery`; added `isComposing`/`keyCode !== 229` IME guard |
| **P22-4** | High | Tailwind v4 wraps `hover:`/`group-hover:` in `@media (hover: hover)`, making message action toolbars unreachable on touch devices | Added `@custom-variant hover (&:hover);` in `src/app/globals.css` |
| **P22-5** | Med | `enforce_dm_message_immutable` checked `is_dm_participant()` even when `auth.uid() IS NULL`, breaking service-role/dashboard user deletion when someone replied to their DMs | Added FK `ON DELETE SET NULL` early return and `IF auth.uid() IS NOT NULL` guard before `is_dm_participant()` |
| **P22-6** | Med | `CallSessionProvider`: `acceptCall` could recreate a cancelled session; `joinCall` ignored cleanup errors and created a session when `existing` was null; post-connect `startCall` fail-opened on `blockErr`; `toggleCamera`/`toggleScreenShare` lacked post-await hangup guard; group inbound effect dropped temp-mutes; `refreshOpenCalls` didn't await cleanup | Re-read `dm_call_sessions` before `joinMesh` in `acceptCall`; aborted `joinCall` on cleanup error or missing session; left call on post-connect `blockErr`; added post-await session/connection guard to camera & screen-share toggles; tracked `tempMuted` in group inbound effect; awaited `cleanup_stale_dm_calls` in `refreshOpenCalls` |
| **P22-7** | Med | `/api/funding/confirm` and `recordPaidCheckoutSession` did not require `session.metadata.purpose === "project_funding"` (unlike the webhook and PaymentIntent paths) | Enforced `session.metadata?.purpose === "project_funding"` in both `/api/funding/confirm/route.ts` and `src/lib/funding-online.ts` |
| **P22-8** | Med | `/api/m/[id]` buffered the entire upstream GIF body with `arrayBuffer()` before checking `maxBytes` | Checked `Content-Length` upfront and streamed chunks with a running `maxBytes` cap before returning |
| **P22-9** | Med | `PresenceFeedProvider` kept `snapsRef`/`watchedRef`/`friendIdsRef` populated across logout/account switch | Cleared `snapsRef`, `watchedRef`, and `friendIdsRef` when `!user` |
| **P22-10** | Med | Auto-mark-read timers ran in hidden/unfocused tabs (hard-deleting mention notifications via Pass 21 before the user saw them); notification DELETE had no `created_at` upper bound | Gated channel & DM auto-mark timers on `document.visibilityState === "visible" && document.hasFocus()`; added `.lte("created_at", when)` on notification deletes in `UnreadProvider.tsx` |
| **P22-11** | Med | `jumpTarget` survived channel/DM switches (paging the wrong channel); deleted-reply stubs were clickable buttons triggering a 20-page crawl; `ChatTimeline` RAF callbacks didn't re-check `stickToBottomRef.current` | Cleared `jumpTarget` in the scope-reset effect; rendered deleted-reply stubs as non-clickable `<div>`; re-checked `stickToBottomRef.current` inside both `requestAnimationFrame` callbacks |
| **P22-12** | Med | Dropping a file outside the composer navigated the tab away (killing voice); Friends → Message called both `onMessage` and `profileUi.messageUser` (always leaving the page); `mergeIncoming` appended without sorting (out-of-order async DM replies) | Added window-level `dragover`/`drop` `preventDefault()` for file drags in `MessengerShell.tsx`; returned early after `onMessage` in `FriendsPanel.tsx`; sorted `mergeIncoming` by `created_at` when an incoming row is older than the tail |
| **P22-13** | Med | Reports: removing an attachment, posting a comment, or hitting an upload error while editing called `openDetail`, wiping unsaved edits and hiding upload errors; report image cap counted comment images; report/comment uploads allowed `image/svg+xml`; staged `commentFiles` carried over between reports | Switched those 3 calls in `ReportsPage.tsx` to `syncDetail(detail.id, { quiet: true, resetEditor: false })` (keeping `setEditError(uploadError)`); cleared `commentFiles` in `openDetail`; added `.is("comment_id", null)` to the count in `src/lib/reports.ts`; restricted uploads to safe raster MIME types |
| **P22-14** | Low | Message/DM `id` mutable on `UPDATE`; `channel_threads` allowed updating `id`/`starter_message_id`/`creator_id`/`created_at`; `heartbeat_account_session(NULL)` returned `ok: true` | Froze `id` in `enforce_message_immutable_fields` and `enforce_dm_message_immutable`; froze `id`/`starter_message_id` (preserving `ON DELETE SET NULL`)/`creator_id`/`created_at` in `enforce_thread_channel_immutable`; rejected NULL/short keys and compared with `IS DISTINCT FROM` in `heartbeat_account_session` |
| **P22-15** | Low | `LiveKitMediaSession` accepted `{t:"spk"}` from blocked peers; `VoiceSessionProvider` accepted spoofed speaking broadcasts for non-peers; `CallOverlay` treated `speakingPeerIds` as connected; `AuthForm` left `?googleLink=1` when signed out; `sendFriendRequest` fail-opened on `are_users_blocked` error; `sendDm` never reset `replyPing`; `ChannelSidebar` hid empty categories from `MANAGE_CHANNELS` users | Ignored blocked peers' `spk` data packets; ignored voice speaking broadcasts for users not in `session.peerIds()`; dropped `speakingPeerIds` from `CallOverlay` `connectedPeers`; stripped `?googleLink=1` when signed out; fail-closed `sendFriendRequest` on RPC error; reset `replyPing(true)` in `sendDm`; showed empty categories when `canManageChannels` is true |

### Intentional / left alone
- **`pending_google_email_link` in `user_metadata`**, **explicit Sign Out (`Navbar.tsx`)**, **`AppShell` lazy `VoiceStack` wrapper**, **DM attachment forward copy**, and **API error passthrough** — unchanged from Pass 21.
- **`AppShell` `secondaryReady` / `UnreadProvider` wrapper swap** — requires adding an `enabled` prop and verifying unread bootstrap timing across all routes; deferred to a dedicated pass.
- **`MessageMedia` signed URL caching on tab refocus** — deferred to avoid changing attachment URL expiry/caching semantics mid-pass.

### Remaining limitations
- **`ChatTimeline` `jumpPending` prop** — `stickToBottomRef` is now re-checked inside both RAFs, but if the user was already pinned to bottom when clicking a pin/reply, passing an explicit `jumpPending` flag to clear `stickToBottomRef` is still recommended for the paged-jump case.
- **Edit/ArrowUp on forwarded/poll messages**, **Report comment retry dedupe & orphaned comment attachment cleanup on report delete**, **`FriendsPanel` stale `ignoredUsers` on error & `Searching…` cancel**, **`NotificationsPanel` inner `Row`/`NotifIcon` remounts**, **`Navbar` 700ms call retry stale closure**, **`ProfileProvider` request sequencing**, and **items deferred from Passes 20–21** (older thread pages parent hydration, `?thread=` starter cursor, editing mentions, `CreatePollModal` close timing, `ForwardMessageModal` `query` reset, `?friends=` deep link, ring-timeout post-insert race, Realtime `DELETE` PKs, LiveKit `canPublish` mid-call revoke, `database.types.ts` regeneration) remain deferred.

## Pass 21

Fresh deep hunt after Pass 20 (`a312a02`). Audited in parallel with Claude Opus 5.5 (DB/RLS/storage/RPC), Claude Fable 5.2 (Messenger UI/realtime/unreads/nav), and Grok 4.7 (Voice/calls/auth/API routes). Migration `20261218210000_pass21_security_and_regressions`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P21-1** | High | **Pass 20 regression:** Deleting any message with a reply from another user failed (including moderator deletes and ban-with-purge) because `ON DELETE SET NULL` fired `enforce_message_content_author_only` on the reply row. Same latent bug in `enforce_dm_pin_only_for_others` | Allowed `reply_to_id -> NULL` cleanup in `enforce_message_content_author_only`, `enforce_dm_pin_only_for_others`, and `enforce_dm_message_immutable` when the referenced parent no longer exists and all other columns are unchanged |
| **P21-2** | High | Live DM replies always rendered `"Original message was deleted."` for both sides because DM realtime INSERT, DM gap-fill, and `loadOlderDmMessages` hydrated without fetching parents from `dm_messages` | Added and exported `hydrateDmMessageRows` in `data.ts` (fetching missing parents from `dm_messages`) and used it across realtime INSERT, DM gap-fill, and `loadOlderDmMessages`; updated `keepNewerEdit` to never overwrite a hydrated `reply_to` with the fallback deleted stub |
| **P21-3** | High | Reading a channel or DM never deleted its mention/reply notifications in DB (`publishReadSync` cleared React state synchronously before the filter collected IDs, so `toDelete` was always empty and the bell refilled on refresh) | In `UnreadProvider.tsx`, cleared local notification state before `publishReadSync` and deleted matching rows directly from DB by `user_id` + `meta->>channel_id` / `meta->>conversation_id` / `meta->>server_id` |
| **P21-4** | High | Google-link confirm entered an infinite redirect loop after the 10-minute JS cookie expired (`proxy.ts` checked non-expiring DB RPC, while `AuthForm` bounced `googleLink=1` off without checking the RPC) | Updated `AuthForm.tsx` to check `pending_google_email_link` RPC directly as the single gate instead of bouncing on a missing cookie |
| **P21-5** | High | `cancelGoogleLink` in `AuthForm.tsx` still called global `signOut()`, revoking active sessions on other devices | Switched `cancelGoogleLink` to `signOut({ scope: "local" })` |
| **P21-6** | High | Transient `is_blocked_by` RPC errors auto-declined real incoming calls (and silently aborted `startCall`/`joinCall`) | Checked `!blockErr && blockedByThem` across invite handling, missed-invite recovery, recover-decline, `startCall`, and `joinCall` in `CallSessionProvider.tsx`; on error, skipped declining (or surfaced an error message on start/join) |
| **P21-7** | Med | `cleanup_stale_dm_calls` swept all conversations globally and accepted client-supplied `max_age` down to 30s; `dm_call_participants`/`dm_call_sessions`/`voice_states` timestamps were client-controlled (clock skew eviction or `'2099-01-01'` spoof) | Scoped `cleanup_stale_dm_calls` to caller's visible DM conversations with a fixed 90s cutoff (global only when `auth.uid() IS NULL`); added `BEFORE INSERT OR UPDATE` server-timestamp triggers on all three tables |
| **P21-8** | Med | Voice `checkPeerBlock` temp-mute on transient error was never cleared on subsequent `!blocked` recovery | Restored `[...blockedIds, ...ignoredIds, ...inboundBlocked]` in `VoiceSessionProvider.tsx` when `checkPeerBlock` resolves with `!blocked` |
| **P21-9** | Med | DM call heartbeat was fire-and-forget (leaving ghosted LiveKit calls if seat evicted); `joinCall`/`refreshOpenCalls` never swept stale sessions; failed `joinMesh` left `outgoing` stuck busy; invite awaits could resurrect a cancelled ring | Heartbeat now `.select("user_id").maybeSingle()` and calls `leaveCall()` if evicted; swept stale calls in `joinCall`/`refreshOpenCalls` and aborted `startCall` on cleanup error; cleared `outgoing` when `joinMesh` fails/aborts; re-checked `dm_call_sessions` right before `setIncoming` |
| **P21-10** | Med | `/api/m/[id]` fetched arbitrary Giphy-returned URLs with `redirect: "follow"` and relabeled unknown `Content-Type` as `image/gif` | Restricted `/api/m/[id]` to `https://*.giphy.com` with manual hop-by-hop redirect validation (max 4 hops) and rejected non-raster MIME types |
| **P21-11** | Med | `jumpToMessage` paging looped 20× on stale closures (Pass 20 regression); deep-link `?msg=` reset `pages = 0` on every effect re-run (unbounded paging) | Converted `jumpToMessage` to state-driven `jumpTarget` + effect reading fresh `hasMore`/`loadingOlderMessages`; tracked deep-link page count in `deepLinkPagesRef` keyed by `handleKey` |
| **P21-12** | Med | Reconnect gap-fill could prune messages that arrived mid-fetch, skipped pruning empty/short pages and DMs, and wiped reactions when the RPC fell back to the table query | Guarded channel & DM pruning against `fetchStartedAt - 1000`, pruned empty/short pages (`!hasMore`), and flagged `reactionsLoaded: false` on the table fallback in `data.ts` so reactions aren't wiped |
| **P21-13** | Med | `threadScopedMessages`/`visibleMessages`/`visibleDmMessages` created fresh arrays every render, causing 12 Hz `micLevel` updates to snap chat scrollback to bottom | Memoized all three lists with `useMemo` in `MessengerShell.tsx` |
| **P21-14** | Med | Pass 20 timeout/nickname UI remained unreachable because `canAccessServerSettings` omitted `TIMEOUT_MEMBERS`, `MANAGE_NICKNAMES`, and `CHANGE_NICKNAME` | Added `TIMEOUT_MEMBERS`, `MANAGE_NICKNAMES`, and `CHANGE_NICKNAME` to `canAccessServerSettings` in `src/lib/permissions.ts` |
| **P21-15** | Med | Transient `summary.error`/`notifs.error` in `UnreadProvider` wiped all unread badges to `[]`; thread-reply newest activity could be lowered when opening a channel | Preserved previous unread counts/notifications on error in `UnreadProvider.tsx`; made `setLastMessageAt` monotonic (never lower an existing timestamp) on channel load |
| **P21-16** | Low | `edited_at` client-forgeable/clearable; `@everyone` role `position` movable; `notify_message_reply` didn't verify stored `reply_to_id`; `report_storage_delete` let report author delete others' comment attachments; category delete failed for non-admin `MANAGE_CHANNELS` when overrides granted higher perms | Froze `edited_at := OLD.edited_at` when content/attachments unchanged; pinned `@everyone` `position := 0` in `protect_default_role_flag`; verified `m.reply_to_id = p_reply_to_id` in `notify_message_reply`; scoped `report_storage_delete` to exclude `comments` for report authors; added transaction-local `app.category_materialize` bypass in `enforce_category_delete_materialize` / `enforce_channel_override_subset` |
| **P21-17** | Low | `inboundBlockedRef` not cleared on leave/user change; `joinMesh` overwrote `startedBy` with `user.id`; `EditChannelModal` stayed dirty after save (Pass 20 regression); `ForwardMessageModal` lacked in-flight guard and hid channel-forward errors; `ServerSettingsModal` tried creating permanent invite without `CREATE_INVITES`; voice chat sidebar could open a thread with no Close button | Cleared `inboundBlockedRef` on leave and user switch; preserved existing `startedBy`; resynced `EditChannelModal` fields from saved row; added `forwardingRef` and closed modal + toasted on channel-forward error; gated permanent invite creation on `(isOwner \|\| canCreateInvites) && !invitesResult.error`; removed `onCreateThread` from the voice chat sidebar |

### Intentional / left alone
- **`pending_google_email_link` storing confirmation in `user_metadata`** — Left as-is for now: the prompt is a click-to-confirm pause (no password re-entry), so moving it to a server-only table/endpoint without adding re-authentication does not add a stronger trust boundary.
- **Explicit Sign Out (`Navbar.tsx`)**, **`AppShell` lazy `VoiceStack` wrapper**, and **DM attachment forward copy** — unchanged from Pass 20.
- **Server-side API error messages** in `/api/password-reset/*` and `/api/funding/*` — kept unchanged in this pass to avoid hiding actionable admin/Stripe diagnostics; low risk since routes are authenticated/signature-checked.

### Remaining limitations
- **Older thread pages (`MessengerShell.tsx:5187-5197`)** still call `hydrateMessages` without fetching parents from outside the page; `keepNewerEdit` protects already-hydrated rows, and full parent hydration on thread pages is deferred.
- **Opening an old thread via `?thread=`** still inserts the starter into `messages`; separating the main-history cursor is deferred.
- **Editing a message with mentions** (`MessageItem.tsx` / `mentions.ts`), **`CreatePollModal` closing before `postPoll` resolves**, **`ForwardMessageModal` `query` reset**, **`?friends=` direct deep link**, and **ring timeout post-insert missed-call race** remain deferred.
- **Realtime `DELETE` primary keys** on composite-PK tables, **`dm-inbox`/`dm-call-open` channel churn**, **LiveKit `canPublish` mid-call revoke**, and **`database.types.ts` regeneration** remain deferred from Pass 20.

## Pass 20

Fresh deep hunt after Pass 19 (`efee562`). Audited with Claude Opus 5.5 and Claude Fable 5.2 (GPT models unavailable in subagent list). Migration `20261218200000_pass20_security_and_dm_calls`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P20-1** | High | **Pass 19 regression:** Unqualified `name` inside `message_attachments_upload_scoped` and `message_attachments_update_own` subqueries resolved to `channels.name` / `dm_conversations.name`, breaking timeout checks, group-DM uploads, and causing `22P02` on slash-named channels/DMs | Qualified `objects.name` inside every subquery of `message_attachments_upload_scoped`; dropped `message_attachments_update_own` (client uploads with `upsert: false`, also preventing swapping bytes of sent attachments) |
| **P20-2** | High | `enforce_role_hierarchy()` only checked `NEW` on `UPDATE`, allowed moving `roles.id`/`server_id`, and `member_roles` had `UPDATE` granted to `authenticated` (letting `MANAGE_ROLES` strip/demote higher roles or reassign admin rows) | Checked both `OLD.position` and `NEW.position`, froze `roles.id`/`server_id`, blocked granting permissions actor lacks unless `ADMINISTRATOR`, rejected `UPDATE` on `member_roles` in trigger, and revoked `UPDATE` on `member_roles` from `PUBLIC, anon, authenticated` |
| **P20-3** | High | `enforce_channel_override_subset` checked `IN ('true','allow','1')` while `private.jsonb_flag` also accepted `'yes'`, allowing non-admin `MANAGE_CHANNELS` to grant `ADMINISTRATOR`/`MANAGE_MESSAGES` via `"yes"` | Tightened `private.jsonb_flag` to accept only JSON booleans and updated `enforce_channel_override_subset` to require `jsonb_typeof(...) = 'boolean'` |
| **P20-4** | High | `signOut()` defaulted to `{ scope: 'global' }`, revoking the legitimate active session when a rejected second login or lost-seat guard signed out | Switched rejection/lost-seat/error paths to `signOut({ scope: "local" })` in `auth/callback/route.ts`, `account-session.ts`, `AccountSessionGuard.tsx`, and `AuthForm.tsx` |
| **P20-5** | High | **Pass 18 regression:** Hanging up a 1:1 call left the other person stuck in the call (receiver waited for `dm_call_sessions` to vanish while still holding a seat; sender broadcast `end` before `removeSelfPresence`) | Sender awaits `removeSelfPresence` before broadcasting `end`/`left`/`cancel`; receiver retries seat check once and ends a 1:1 call as soon as the peer's `dm_call_participants` row is gone |
| **P20-6** | High | Abandoned DM call sessions never expired (8-day-old orphan in live DB), causing Call to silently join stale sessions without ringing | Added `dm_call_participants.updated_at` + 25s heartbeat, added `cleanup_stale_dm_calls(interval)` RPC called before `startCall`, and swept the 8-day-old orphan row |
| **P20-7** | High | Restoring voice never set `seatReadyRef.current = true` (heartbeat never ran, so `cleanup_stale_voice_states` deleted the seat after 60s), and `DUPLICATE_IDENTITY` disconnects in a 2nd tab deleted the active tab's seat | Refreshed `voice_states.updated_at` and set `seatReadyRef.current = true` before `startSession` on restore; passed `duplicateIdentity` from `LiveKitMediaSession` and skipped seat delete/roster remove on duplicate-tab kick |
| **P20-8** | High | Muting while `setMicrophoneEnabled(true)` was pending was silently dropped (`getTrackPublication(Microphone)` was undefined) | Disabled mic when muting with no publication and re-checked `this.muted` after `setMicrophoneEnabled(true)` resolves in both `connect()` and `setMuted()` |
| **P20-9** | High | `jumpToMessage` from inside a thread scheduled `setTimeout(() => jumpToMessage(id), 50)` capturing a stale closure with `activeThreadId` still set (endless 50ms loop) | Replaced with `pendingJumpRef` + effect triggered once `activeThreadId === null` |
| **P20-10** | High | `useCurrentProfile.applyUser` replaced the `user` object reference on every tab refocus/token refresh even when unchanged, re-running `[user]` effects across the app | Preserved `snapshot.user` reference when `id`, `email`, `updated_at`, and identity count are unchanged; skipped `setSnapshot` when nothing changed |
| **P20-11** | Med | `/api/oembed` SSRF bypass via IPv4-mapped IPv6 (`[::ffff:127.0.0.1]` normalized to `[::ffff:7f00:1]`) | Replaced ad-hoc string checks in `isPrivateIp` with Node `net.BlockList` covering loopback, RFC1918, CGNAT, link-local, `::/96`, `::ffff:0:0/96`, `64:ff9b::/96`, `2002::/16`, `fc00::/7`, `fe80::/10` |
| **P20-12** | Med | Live policy `"Join public or owner add members"` on `server_members` let server owners force-add any user without `user_id = auth.uid()` | Replaced with `"Join public server or owner self-join"` requiring `user_id = (SELECT auth.uid())` |
| **P20-13** | Med | Forwarded/system channel messages and system DM messages could be edited (and `reply_to_id` altered by non-authors; `edited_at` not enforced server-side) | Froze forwarded/system channel messages, `reply_to_id`, and system DM messages (unless `app.system_message = '1'`), and stamped `NEW.edited_at := now()` server-side on content/attachment edits |
| **P20-14** | Med | Transient block-check RPC errors kicked users out of voice and 1:1 calls; group calls muted blocked/ignored peers too late or dropped inbound blockers; callee kept ringing if `cancel` was lost | On transient RPC error, fail closed on audio (mute peer) without leaving/hanging up; applied full block/ignore/inbound-blocker ref list and `deafenedRef` before `session.connect()`; broadcast `cancel` after teardown and added 45s callee ring timeout |
| **P20-15** | Med | `?thread=` deep link re-opened thread after closing (and `?msg=` while inside a thread didn't leave it); `EditChannelModal` and `CreateChannelModal` reset unsaved edits on every refetch; reconnect gap-fill didn't prune deleted messages/reactions/poll votes | Guarded deep-link thread switch with `deepLinkThreadHandledRef` (and exited thread once for main-channel `?msg=`); keyed modal reset effects on `[open, channel?.id]` and `[open, initialType, initialCategoryId]`; pruned missing main-channel rows in fetched window and replaced reactions/poll votes for fetched IDs on reconnect |
| **P20-16** | Med | Timeout and nickname controls in `ServerSettingsModal` were gated on `canKickMembers`/`canBanMembers`/`canManageRoles` instead of `TIMEOUT_MEMBERS`/`MANAGE_NICKNAMES`/`CHANGE_NICKNAME` (and self-nick was unreachable); DM forward errors were hidden behind the modal | Passed and wired `canTimeoutMembers`, `canManageNicknames`, `canChangeNickname` (including Members tab visibility and self-nick button); closed `ForwardMessageModal` and surfaced error toast when DM forward fails |
| **P20-17** | Low | Report storage author overwrite into `comments/`; direct `profiles` presence `UPDATE`; nickname edits ignoring role hierarchy; realtime DM typing/call topics missing 1:1 block/ignore; friend notification replay/ignore; `ignored_users` missing `REPLICA IDENTITY FULL` | Dropped `report_storage_update` and excluded `comments` from author branch; restricted `profiles` `UPDATE` grant to `(username, bio, avatar_url, banner_url, banner_color)`; enforced role hierarchy in `enforce_server_member_nickname_permission`; added 1:1 block/ignore checks in `can_use_realtime_topic`; added ignore check + 5-min dedupe in `create_notification`; set `REPLICA IDENTITY FULL` on `ignored_users` |
| **P20-18** | Low | Timeout poll churn resetting `InvitePeopleModal`; 1:1 DM double-send before `loadIsBlockedBy`; `DiscoverPane` `DELETE` payload bug; `pinnedExtra` stale on remote update/delete; unguarded poll/pin append on channel switch; `ReportsPage.refreshList` race; `MiniMessengerContext` saving `preview=1` paths; own reaction removal blocked without `ADD_REACTIONS`; GIF/stickers shown without `ATTACH_FILES` | Returned `prev` in timeout poll when unchanged and dropped `memberUserIds` from modal load deps; set `sendingRef` before `loadIsBlockedBy`; checked `eventType === "DELETE"` in `DiscoverPane`; synced/pruned `pinnedExtra`; guarded & deduped poll/pin appends with `activeChannelRef`; added sequence counter in `ReportsPage.refreshList`; skipped `rememberMessengerPath` for `preview=1`; allowed removing own reaction without `ADD_REACTIONS`; gated GIF/stickers on `allowAttach` |

### Intentional / left alone
- **`AppShell` lazy `VoiceStack` mount** still wraps `withProfile` when ready; splitting the context tree to keep wrapper shape identical is a larger refactor left out of this bug-fix pass.
- **Explicit user sign-out in `Navbar.tsx`** stays global (`signOut()`) so clicking Sign Out terminates the session cleanly.
- **Forwarding attachments into DMs** still enforces `dm_messages` `attachment_path_allowed(..., p_is_forward := false)` on the server; errors are now surfaced cleanly instead of hidden behind the modal. Copying storage objects into `d/<conversationId>/<uid>/...` is deferred to avoid adding a new upload/copy path mid-pass.

### Remaining limitations
- **Realtime `DELETE` primary keys** on published tables with composite PKs (`dm_call_participants`, `dm_call_sessions`, `server_members`, `member_roles`, `poll_votes`, `voice_states`) broadcast PK columns without RLS; switching to surrogate PKs or removing tables from `supabase_realtime` requires matching client listener changes and logged-in verification.
- **`MessengerShell` `dm-inbox` / `dm-call-open` channel churn** and **`MessageComposer` custom-emoji chip draft restoration** were deferred to keep this diff focused.
- LiveKit `canPublish` after `SPEAK` revoke still requires remint/rejoin, and ban/timeout/block does not call LiveKit Room Service to kick identities holding an existing JWT.
- Regenerating `src/lib/supabase/database.types.ts` (for `dm_call_participants.updated_at` and `cleanup_stale_dm_calls`) will remove the `as never` casts in `CallSessionProvider.tsx`.

## Pass 19

Fresh hunt after Pass 18 (`bf3f61e`). Migration `20261218190000_pass19_dm_block_automod_storage`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P19-1** | High | `dm_messages` INSERT/SELECT (and update/delete/pin) bypassed 1:1 blocks because `dm_participants` RLS hides the blocked peer's row, making `NOT EXISTS` evaluate `TRUE` | Added `private.dm_conversation_peer_blocked` (`SECURITY DEFINER`); updated `dm_messages` INSERT/SELECT/UPDATE/DELETE/pin and `dm_message_reactions` INSERT policies to use definer block/ignore checks (plus `is_dm_participant` and hidden-author/hidden-DM checks) |
| **P19-2** | High | `trg_enforce_automod_on_message` fired alphabetically before `trg_enforce_forwarded_from_messages`, so forwarding a message with clean client text bypassed AutoMod; `forwarded_from` was also mutable on `UPDATE` | Renamed to `trg_z_enforce_automod_on_message` (including `forwarded_from` updates) and froze `forwarded_from` in `enforce_message_immutable_fields` |
| **P19-3** | High | `message_attachments_upload_scoped` omitted `SEND_MESSAGES`/timeout/hidden-DM/1:1-block checks; `message_attachments_update_own` `WITH CHECK` allowed moving objects into other channels/DMs; `message_attachments_read_scoped` let uploaders read old channel uploads without `READ_MESSAGE_HISTORY` and omitted `'d'` on forwarded reads; unguarded `::uuid` casts | Tightened upload/update/read policies on `storage.objects`, added UUID regex guards, scoped own channel upload reads to `READ_MESSAGE_HISTORY` or 1-minute window, and allowed `'d'` paths in the forwarded-channel read branch |
| **P19-4** | High | `poll_votes` SELECT and INSERT ignored `READ_MESSAGE_HISTORY` (1-min window) and hidden poll authors | Added history/1-min window and `NOT private.viewer_hides_author(m.user_id)` checks to both policies |
| **P19-5** | High | `publicRequestOrigin` trusted arbitrary `CDN-Host` / `X-Forwarded-Host` / `X-Forwarded-Proto` headers, enabling open redirects in OAuth callback, proxy login redirect, and Stripe checkout URLs | Validated `proto` (`http`/`https`) and restricted forwarded hosts to valid host syntax matching `request.url.host`, `localhost`/`127.0.0.1`, `NEXT_PUBLIC_SITE_URL`, `*.b-cdn.net`, `*.vercel.app`, or `redsssproduction.com` |
| **P19-6** | High | `/api/server-asset` served arbitrary `blob.type` (including `image/svg+xml`) inline without `nosniff`; `/api/m/[id]` accepted `image/svg+xml` via `startsWith("image/")` without `nosniff` | Allowlisted safe raster image MIME types, added `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox` (and `Content-Disposition: attachment` for non-raster server assets) |
| **P19-7** | Med | `/api/oembed` YouTube and `noembed` branches skipped `resolvesToPrivate` on `thumbnail_url` and returned unused `html` | Added shared `safePublicThumbUrl` helper across YouTube and `noembed`; dropped unused `html` field |
| **P19-8** | Med | Call broadcast `joined` cleared any outgoing ring without checking `conversationId`/`from` or seat; `cancel`/`end` dismissed `incoming` before verifying `from` and DB session absence | Verified `dm_call_participants` seat + matching `conversationId`/`peerUserId` on `joined`, and verified `from` + missing `dm_call_sessions` before dismissing `incoming` |
| **P19-9** | Med | `LiveKitMediaSession.setScreenShareEnabled(false)` / `disconnect` / `dispose` did not abort an in-flight `getDisplayMedia` picker; `toggleCamera`/`toggleScreenShare` didn't re-check `speakLockedRef` after `await`; `leaveVoice` didn't reset `speakLocked` | Added `screenShareGen` cancellation guard (stopping tracks if cancelled mid-picker and scoping `screenShareStarting` reset), re-checked `speakLockedRef` after `await` in toggles, and cleared `speakLocked` in `leaveVoice` |
| **P19-10** | Med | `server_friend_invites` INSERT lacked `CREATE_INVITES`, `invites_paused`, and ignore checks; `get_user_activities` trusted stale cached `is_public_context`; `get_invite_preview` counted stale online members without `last_seen_at`; `anon` still had `EXECUTE` on authenticated-only `SECURITY DEFINER` RPCs | Added permission/pause/ignore checks on `server_friend_invites`; joined live `servers.is_public` in `get_user_activities`; added 2-min `last_seen_at` filter to `get_invite_preview`; revoked `PUBLIC`/`anon` and granted `authenticated` on 23 auth-only RPCs |

### Intentional / left alone
- **`pending_google_email_link` RPC error in `proxy.ts`** stays fail-open (`pendingLink === true`) so a transient DB hiccup does not trap every signed-in user on the confirm dialog where Cancel unlinks Google.
- **Public server preview history** (`get_public_channel_messages`), **Google link confirm**, **MANAGE_CHANNELS private reads**, and **ignored users on presence/roster** unchanged.
- **LiveKit SPEAK mid-call JWT** still needs remint/rejoin for hard `canPublish` revoke; **group calls** stay joinable across block/ignore (muted client-side); **unsigned speaking rings** remain client-side.
- **Full `permission_overrides` SELECT** for View Channel members remains deferred.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin, and ban/timeout/block does not call LiveKit Room Service to kick identities holding an existing JWT.
- Orphan `dm_call_sessions` after hard crash still need a stale sweep.
- `CallSessionProvider` `decline` broadcast still cannot be distinguished from a spoof by a different peer who knows both `conversationId` and `peerUserId` while the callee's seat is absent (call control remains Realtime broadcast rather than server-signed events).
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.

## Pass 18

Fresh hunt after Pass 17 (`56055f5`). Migrations `20261211210000_pass18_attachments_threads_dm` and `20261211211000_pass18_drop_old_attachment_overload`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P18-1** | High | Private attachment URLs could be pasted into a wider channel; uploader short-circuit ignored destination scope / history | `attachment_path_allowed` requires folder scope = destination (forwards exempt); drop old 4-arg overload; storage SELECT scoped to same-channel mentions + own uploads with VIEW |
| **P18-2** | High | Thread names with null starter skipped the history gate; insert allowed null starter | `threads_insert` requires starter; `list_channel_threads` returns `'Thread'` without a readable starter |
| **P18-3** | High | Authors/managers could null `thread_id` and dump thread replies onto the main timeline | Freeze `thread_id` after insert |
| **P18-4** | Med | Group DM invites ignored other members' blocks; reveal unhid blocked peers | Insert guard checks all participants; reveal skips blocked/ignored with sender |
| **P18-5** | Med | Mention/reply notifications could be replayed; DM replies notified hidden peers | Dedupe on `meta.message_id`; skip hidden DM targets |
| **P18-6** | Med | Author edits did not require SEND_MESSAGES | `enforce_message_content_author_only` requires send + not timed out |
| **P18-7** | Med | `og:image` thumbnails could point at private hosts | oembed scrapes only public http(s) thumbnail hosts |
| **P18-8** | Med | Google link confirm was a skippable 10‑min JS cookie; DB pending expired at 15‑min | Proxy gates on `pending_google_email_link` RPC; remove 15‑min expiry |
| **P18-9** | Med | Voice heartbeat treated timeout update errors as success; timeout poll fail-open | Re-read seat on error; leave on timeout RPC error |
| **P18-10** | Med | Timeout while seated left LiveKit up; member list stale (`timed_out_until` not published) | Leave on `isTimedOut`; 15s timeout poll |
| **P18-11** | Med | Spoofed call `cancel`/`end`/`decline`/`left`/`invite` trusted broadcast `from` | Verify callee, session `started_by`, and participant seats before hangup/UI |

### Intentional / left alone
- **LiveKit SPEAK mid-call JWT** still needs remint/rejoin for hard `canPublish` revoke.
- **Group calls** stay joinable across block/ignore; peers muted client-side.
- **Unsigned speaking rings** still paint client-side until server signaling.
- **Forwarded attachments** still reuse source storage paths (readers of the forward can download); paste-without-forward is blocked.
- **Full `permission_overrides` SELECT** for View Channel members left alone this pass (larger API reshape).
- **Ignored users** still show presence and voice roster occupancy.
- **Google link confirm**, preview history, MANAGE_CHANNELS private reads otherwise unchanged.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin.
- Ban/timeout/block does not call LiveKit Room Service to kick identities holding an old JWT.
- Orphan `dm_call_sessions` after hard crash still need a stale sweep.
- Call control messages are still Realtime broadcasts (now verified against seats/sessions).
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.

## Pass 17

Fresh hunt after Pass 16 (`90a1235`). Migrations `20261211200000_pass17_call_block_activity` and `20261211201000_pass17_invites_call_roster`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P17-1** | High | 1:1 LiveKit tokens skipped block/ignore when peer `dm_participants` rows were hidden by RLS | `dm_conversation_peer_blocked_or_ignored` SECURITY DEFINER RPC; token route fail-closed |
| **P17-2** | High | Clients could INSERT `dm_call_sessions` and forge rings/missed calls without server block checks | `ensure_dm_call_session`; revoke client insert policy; `insert_missed_call_dm` one-shot consume |
| **P17-3** | High | CREATE_INVITES members could SELECT every invite code (one-time / channel-targeted) | Invite creators policy limited to `is_permanent` |
| **P17-4** | High | LiveKit tokens minted without a roster seat (ghost listen) | Require `voice_states` / `dm_call_participants`; seat upsert before token fetch |
| **P17-5** | High | Blocked/ignored peers could still upsert call roster seats and bump `dm_call_sessions` | Participant insert/update + session update policies gate on peer block/ignore |
| **P17-6** | Med | Voice join heartbeat left before the seat row existed (join race) | `seatReadyRef` gates zero-row leave |
| **P17-7** | Med | Mid-call `voice_channel_blocked_for_me` transport errors forced leave | Leave only when RPC returns `true` |
| **P17-8** | Med | LiveKit timeout check and voice join timeout RPC failed open | Fail closed on timeout RPC error |
| **P17-9** | Med | Group DM activity published titles/member names to mutual friends | Client + `set_user_activity` sanitize to `"a group DM"` |
| **P17-10** | Med | 1:1 threads with no visible peer still appeared (blocked peer substituted) | Drop threads without a visible participant |
| **P17-11** | Med | Any remote LiveKit identity cleared the outgoing 1:1 ring | Clear ring only when `peerId === outgoing.peerUserId` |
| **P17-12** | Med | Ring timeout treated caller's own connection as answered — missed calls never fired | Answered = callee in `callJoinedPeersRef` only |
| **P17-13** | Med | `leaveCall` / group join gen races could orphan LiveKit mic or skip seat cleanup | Dispose session before gen returns; cleanup presence on stale gen |
| **P17-14** | Med | Accept during cancelled ring / block-check error could start a solo call | Fail closed on block RPC error; bail if invite/connection stale |
| **P17-15** | Med | Cleared timeout kept prior `timed_out_until` for self (`??` treated null as missing) | Use map value when key present, including null |
| **P17-16** | Med | DM `?msg=` deep links burned before first page loaded | Wait on `loadingDmMessages`; older-history wait without burning |
| **P17-17** | Low | Invite "Open server" used join RPC (blocked when paused/expired) | `openJoined` navigates with VIEW_CHANNEL check |
| **P17-18** | Low | Voice chat side panel used `sm` and crushed mobile layouts | Overlay through `lg` |

### Intentional / left alone
- **LiveKit SPEAK mid-call JWT** still needs remint/rejoin for hard `canPublish` revoke.
- **Group calls** stay joinable across block/ignore; peers muted client-side.
- **Unsigned call-control / speaking broadcasts** — membership checked; `from` spoofing until server signaling.
- **Ignored users** still show presence and voice roster occupancy.
- **Existing 2h LiveKit tokens** are not force-revoked server-side on ban/timeout/block (seat + mid-call polls eject; mint is gated).
- **Google link confirm**, preview history, MANAGE_CHANNELS private reads unchanged.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin.
- Ban/timeout/block does not call LiveKit Room Service to kick identities holding an old JWT.
- Orphan `dm_call_sessions` after hard crash still need a stale sweep.
- Hard tab kill can leave brief voice roster ghosts until heartbeat/stale cleanup.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.

## Pass 16

Fresh hunt after Pass 15 (`1ea7951`). Migrations `20261211190000_pass16_storage_forward_missed` and `20261211191000_pass16_storage_objects_name_qualify`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P16-1** | High | Server emoji/icon storage policies compared `servers.id` to `foldername(servers.name)` because unqualified `name` inside `FROM servers s` bound to the display name — private buckets were unreadable to members | Policies qualify `objects.name`; owner/manage branches fixed the same way |
| **P16-2** | High | Forwarded channel messages stamped another user's name while keeping client-chosen text/attachments | `enforce_forwarded_from` copies content and attachment fields from the verified source |
| **P16-3** | Med | `insert_missed_call_dm` let any participant forge a missed-call line (and reopen hidden DMs via reveal) without a real ring | Requires a recent self-started call session, visible participation, 1:1 only, clamped duration |
| **P16-4** | Med | LiveKit token and voice join treated block/ignore RPC errors as allow | Fail closed on RPC error |
| **P16-5** | Med | Timeout/block seat delete left the person publishing in LiveKit until a later poll | Heartbeat leave when own `voice_states` update matches zero rows |
| **P16-6** | Med | 1:1 LiveKit reconnect dropped the peer from `peerUserIds` (tiles + mid-call hangup) | `onPeerJoined` re-attaches for 1:1 as well as group |
| **P16-7** | Low | Invite resends restarted ringtone/desktop notification every 2.5s | Ignore duplicate invites for the active ring |
| **P16-8** | Med | `?thread=&msg=` could burn the deep-link handler before the thread list loaded | Wait for `threadsReadyFor`; unknown thread does not consume the highlight |
| **P16-9** | Med | Fast voice rejoin could vanish from the roster when DELETE raced INSERT | Refetch seat before tombstone on DELETE |
| **P16-10** | Med | Closing a DM did not hang up an active call/ring | `closeThread` calls `leaveCall` when that conversation is live |

### Intentional / left alone
- **LiveKit SPEAK mid-call JWT** still needs remint/rejoin for hard `canPublish` revoke.
- **Group calls** stay joinable across block/ignore; peers muted client-side.
- **Unsigned call-control / speaking broadcasts** — membership checked; `from`/`userId` spoofing remains until server signaling.
- **Ignored users** still show presence and voice roster occupancy.
- **Channel permission polls** still treat VIEW/CONNECT transport errors as not a denial (block polls fail closed separately).
- **Google link confirm**, preview history, MANAGE_CHANNELS private reads unchanged.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin.
- Orphan `dm_call_sessions` after hard crash still need a stale sweep.
- Hard tab kill can leave brief voice roster ghosts until heartbeat/stale cleanup.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.

## Pass 15

Fresh hunt after Pass 14 (`fb6bd45` + `a6a053e` + `1a992f8`). Migration `20261211180000_pass15_hidden_dm_voice_block`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P15-1** | High | Closed (hidden) DMs still recovered rings, minted LiveKit call tokens, and authorized call/typing realtime topics | Recovery skips hidden rows; LiveKit requires `hidden !== true`; `can_use_realtime_topic` requires a visible participant for DM call/typing topics; `joinMesh` refuses closed DMs |
| **P15-2** | Med | Call/voice block checks failed open when `is_blocked_by` / `are_users_blocked` RPC errored | Those helpers treat transport errors as blocked |
| **P15-3** | Med | Blocking someone already in the same server voice channel did not eject seats; the blocked user could keep hearing the blocker | `block_user` deletes shared-channel seats; client leaves when a seated peer is blocked either way; permission poll uses `voice_channel_blocked_for_me` |
| **P15-4** | Med | Voice roster postgres/broadcast channels had no `CHANNEL_ERROR` recovery (unlike message realtime) | Status handlers reconcile + remount; tab focus / online refetches seats |
| **P15-5** | Low | DM call undeafen always unmuted, even when mute was intentional before deafen | Linked-mute restore matches server voice |

### Intentional / left alone
- **LiveKit SPEAK mid-call JWT** still needs remint/rejoin for hard `canPublish` revoke.
- **Group calls** stay joinable when a participant is blocked or ignored; those peers are muted in the client.
- **Unsigned call control** `from` spoofing until signaling is server-side.
- **Ignored users** still show presence and voice roster occupancy.
- **Google link confirm**, preview guest history, MANAGE_CHANNELS private reads unchanged.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin.
- Hard tab kill can leave brief voice roster ghosts until heartbeat/stale cleanup.
- Orphan `dm_call_sessions` after a hard crash still need a stale sweep.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.

## Pass 14

Fresh hunt after Pass 13 (`51aaa21`). Migrations `20261211160000_pass14_friend_ignore_dm` and `20261211161000_pass14_group_dm_owner_delete`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P14-1** | High | Accepting a friend request could race with ignore and still create friendship + unhide a 1:1 DM (`accept_friend_request` / `private.ensure_dm_conversation` only checked block) | Both paths refuse when either side is ignored; pending request is dropped on accept |
| **P14-2** | Med | Without `READ_MESSAGE_HISTORY`, realtime kept every live message in client state past the DB 60s window | Shell prunes and filters to the live window once channel permissions are loaded |
| **P14-3** | Med | Undeafen (and QA mute hooks) could unmute after SPEAK was revoked because only `toggleMute` honored `speakLocked` | `persistFlags` and undeafen paths stay muted while Speak is locked |
| **P14-4** | Med | Leaving a server deleted membership/voice rows but did not tear down LiveKit until realtime caught up | `leaveServer` calls `leaveVoice` before membership delete |
| **P14-5** | Med | Group call join muted blocked peers immediately but ignored peers only after the next effect tick | Initial LiveKit mute set includes blocked and ignored ids |
| **P14-6** | Med | Failed group DM participant insert left an orphan conversation with no members | Modal deletes the conversation; owners can DELETE their own group DMs |
| **P14-7** | Med | `/api/oembed`, `/api/media-search`, and `/api/m/[id]` were usable without a session (open proxy / quota burn) | Those routes require an authenticated user |
| **P14-8** | High | `?thread=` deep links never opened: the effect required `threadMessagesLoadedFor === threadId` before `setActiveThreadId`, but that flag is only set after the thread is open | Open the thread first; gate only `?msg=` highlight on the loaded flag |
| **P14-9** | Med | SPEAK revoke force-muted mic but left camera/screen publishing and `voice_states` media flags on | Enforce path stops camera/screen and persists them off; toggles refuse new publish while locked |
| **P14-10** | Low | Channel/DM realtime UPDATE handlers applied edits without `keepNewerEdit` (P13-6 gap) | Live UPDATEs keep the newer edit; pin/reply still follow the live row |
| **P14-11** | Med | Server voice still issued LiveKit tokens and allowed `voice_states` writes across a block (SELECT hid seats; others could still hear the joiner) | Token + join path call `voice_channel_blocked_for_me`; INSERT/UPDATE trigger refuses seats next to a blocked occupant |
| **P14-12** | Low | `anon` still had `EXECUTE` on owner-only password-reset and ownership RPCs (auth.uid checks mitigated exploit) | Revoked from `anon` / `PUBLIC`; authenticated (+ service_role where needed) only |

### Intentional / left alone
- **LiveKit SPEAK mid-call JWT** still needs rejoin or remint for hard `canPublish` revoke; client now mutes mic and stops camera/screen, but a non-browser client could keep audio publish until the token expires.
- **Group calls** stay joinable when a participant is blocked or ignored; those peers are muted in the client.
- **Unsigned call control broadcasts** — membership is checked; spoofed `from` remains until signaling is server-side.
- **Google link confirm** still cookie + RPC window.
- **Ignored users still show presence and voice roster occupancy.** Ignore hides messages and activity only.
- **Users without READ_MESSAGE_HISTORY** can still see the last-minute live window (including new messages as they arrive); they can no longer accumulate older realtime rows in the open channel.
- **Preview guest history**, **MANAGE_CHANNELS** private channel reads, and **reports owner username** model unchanged from Pass 13.

### Remaining limitations
- LiveKit `canPublish` after SPEAK revoke still requires remint/rejoin for hard enforcement.
- Hard tab kill can leave brief voice roster ghosts until heartbeat/stale cleanup.
- Orphan `dm_call_sessions` after a hard crash still need a stale sweep (unlike `cleanup_stale_voice_states`).
- Year-long legacy attachment signed URLs issued before Pass 9 remain valid until expiry.
- Call control messages are still Realtime broadcasts, not authenticated events.
- Audit rows remain client-written for managers.
- Signed-in messenger, voice, and call flows still need a logged-in browser pass.
- Members without READ_MESSAGE_HISTORY can still observe the rolling last-minute window while the channel is open.

## Pass 13

Fresh hunt after Pass 12 (`1ca89e5` + `92cadbe`). Migrations `20261210180000_pass13_access_control` and `20261210183000_pass13_voice_block_visibility`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P13-1** | Med | Membership realtime updates still published `timed_out_until`, even though column SELECT was revoked | `server_members` realtime now publishes membership columns except the timeout time |
| **P13-2** | Med | Public channel preview returned live author presence to people who were not members | Preview message authors are offline for non-members and across a block |
| **P13-3** | High | Reports owner access follows the username `Red Creeper`, so another account could claim that name and read private reports if the owner renamed | That exact username is reserved for the current owner account |
| **P13-4** | Med | Unread DM summaries could name a blocked group member, including username and avatar | Those summaries skip participants blocked with the viewer |
| **P13-5** | Med | Reactions and poll votes from blocked or ignored people stayed on screen until reload | The timeline hides those reactions and votes immediately |
| **P13-6** | Med | A history, thread, DM, or reconnect load could overwrite a newer edit that arrived while the request was in flight | Loads keep the local message when its edit is newer than the snapshot |
| **P13-7** | Low | DM history loads replaced reactions and dropped updates that arrived during the load | DM loads merge reactions that arrived while the request was in flight |
| **P13-8** | Low | Overlapping timeout refreshes could apply out of order and show a stale timeout | Older timeout refresh responses are ignored |
| **P13-9** | Med | Members who could view a voice channel could still read seats of people blocked in either direction | Voice state reads hide those seats, matching presence hiding |
| **P13-10** | Med | Messages, previews, unread dots, sounds, typing, and notifications from someone who blocked the viewer stayed visible until reload | Those surfaces hide inbound blockers the same way they hide blocked authors |
| **P13-11** | Med | Reply previews still showed quoted text from someone who had blocked the viewer | Those reply previews use the blocked-message placeholder |
| **P13-12** | Low | A recovered incoming call stayed on screen after the caller blocked the viewer | Recovery dismisses the ring when the caller has blocked the viewer |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX).
- **Google link confirm** still cookie + RPC window (auth redesign).
- **LiveKit SPEAK mid-call JWT** still needs rejoin.
- **Audit log client insert** — managers can still write rows; server-side audit triggers deferred.
- **Reports owner username check** stays the product model. The reserved name keeps another account from taking that ownership.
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
- **AutoMod keywords stay hidden from ordinary members.** The send path still enforces block rules on the server.
- **Private server emojis stay member-only**, matching private emoji file access.
- **Users without READ_MESSAGE_HISTORY can still see messages from the last minute**, including voting on a poll they can already see.
- **Authors can still react on a message they cannot read** when they know the id. Reactions from blocked or ignored authors stay hidden from the other person.
- **Invite `channel_id` may point at a private channel.** Join navigation opens that channel only when the joiner has VIEW_CHANNEL.
- **Ignored users still show presence.** Ignore hides messages and activity; the member list still shows the person.
- **Profile realtime** publishes identity columns only. Presence stays on `get_profile_presence`.
- **Public server rows** already expose owner id, invite pause, and verification level to signed-in users.
- **Authors who can no longer select a message** also cannot update its text, because updates require the row to be readable.
- **Invite preview online counts** stay aggregate counts for anyone who has the invite code.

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
- Public realtime channels remain available to clients that do not opt into private topics. Legitimate call, typing, speaking, and roster traffic uses the private channel of the same name.
- Members without READ_MESSAGE_HISTORY can rebuild recent history by reading the last-minute window repeatedly. Closing that window would also hide messages as they arrive.

## Pass 12

Fresh hunt after Pass 11 (`34bcefc`). Migration `20261210170000_pass12_access_control`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P12-1** | High | Call inbox, call control, typing, speaking, and voice roster used public realtime broadcasts, so any signed-in user who knew the topic could listen | Those topics now use private channels, and only the inbox owner, conversation participants, channel viewers, or server members can receive or send them |
| **P12-2** | Med | Open-call badges stayed stale for other participants because `dm_call_sessions` and `dm_call_participants` were not in the realtime publication | Both tables are published with full replica identity so session and participant changes refresh the badge |
| **P12-3** | Med | Other members did not receive thread creates, archives, or renames live because `channel_threads` SELECT was fully revoked | Authenticated users can select thread columns except `name`, so realtime can refresh the list while copied names stay hidden |
| **P12-4** | High | A channel manager could point a channel at another server’s category, and synced permission checks used that category’s overrides | Category assignment must belong to the same server, and synced checks only inherit a category from that server |
| **P12-5** | Med | Group DM participant lists stayed stale when someone else joined or left, because the inbox only listened for the current user’s participant row | The inbox refreshes on participant changes the viewer is allowed to see |
| **P12-6** | Med | Custom emojis from a public server did not render for recipients who were not members, including people reading them in DMs | Public server emoji rows are readable, matching storage visibility. Private server emoji rows stay member-only |
| **P12-7** | Med | A server chrome reload, including one caused by token refresh, could empty channels after a failed fetch, close the open thread, and drop joins, leaves, nicknames, or timeouts that arrived while members were loading | Failed chrome fetches keep the current lists, same-server reloads keep the open thread, token refresh no longer reloads chrome, and member hydration keeps live membership changes |
| **P12-8** | Med | A failed voice permission check treated the failure as a denial and left the call or force-muted the user | Permission and timeout checks ignore transport errors and only act on a real denial |
| **P12-9** | Med | A late voice join could write an older channel over a newer seat | A stale join restores the channel the user is actually in, and corrects the seat again if it changes during that write |
| **P12-10** | Med | Group calls showed a tile for every group member, including people who had not joined | Group call tiles follow people who are actually in the call |
| **P12-11** | Med | An in-flight open-call refresh could put a hung-up call badge back, or hide a call that had just started | Local join and leave updates invalidate an older open-call refresh |
| **P12-12** | Low | An older Discover load could replace a newer public server list | Discover ignores list responses that are no longer the latest |
| **P12-13** | Med | The mobile channel sheet moved focus back to the first control on every messenger render | The sheet focuses the first control only when it opens |
| **P12-14** | Low | Channel history loads replaced reactions and poll votes, dropping updates that arrived during the load | History loads merge reactions and poll votes that arrived while the request was in flight |
| **P12-15** | Low | Overlapping mute or deafen writes could land out of order and show the previous state | Mute and deafen writes run in order and persist the latest flags |
| **P12-16** | Low | A block or ignore change that arrived as a refresh finished could be dropped until the next change | A change that arrives while a refresh is finishing starts another refresh |
| **P12-17** | Med | Every server member could read timeout end times | Timeout end times are served only to the timed-out member and to moderators |
| **P12-18** | Med | A timed-out member could still delete messages, reactions, and poll votes, and could pin or move a message into a thread | Those writes are rejected while the member is timed out |
| **P12-19** | Med | An author who could no longer view a channel could still replace attachment bytes other members can see | Attachment replacement requires current channel or conversation access |
| **P12-20** | Med | Voice roster broadcasts included private channel ids, mute, camera, and screen state for every server member | Roster broadcasts send only the user and server id; clients refetch seats they are allowed to see |
| **P12-21** | Med | Public server preview returned live member presence to people who were not members | Preview presence is offline for non-members |
| **P12-22** | High | `funding_contributions_public` exposed every donor user id, amount, and method to anonymous callers | SELECT on that view is revoked from anon and authenticated |
| **P12-23** | Med | Any signed-in user could delete stale voice seats on servers they do not belong to | Stale cleanup only removes the caller’s own seat and seats in servers they belong to |
| **P12-24** | Med | Group DM participant rows stayed visible across a block | Co-participant rows are hidden when either user has blocked the other |
| **P12-25** | Low | People who blocked the viewer still appeared in voice channels the viewer can see | Those seats are hidden, matching presence hiding |
| **P12-26** | Low | A missing username put the account email into the LiveKit display name | The token uses the username, or “Member” when none is set |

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
- **AutoMod keywords stay hidden from ordinary members.** The send path still enforces block rules on the server. Showing the keyword list to every member would make the filter easier to evade.
- **Private server emojis stay member-only**, matching private emoji file access. Recipients outside that server see the emoji name instead of the image.
- **Users without READ_MESSAGE_HISTORY can still see messages from the last minute**, including voting on a poll they can already see.
- **Authors can still react on a message they cannot read** when they know the id. Reactions from blocked or ignored authors stay hidden from the other person.
- **Invite `channel_id` may point at a private channel.** Join navigation opens that channel only when the joiner has VIEW_CHANNEL.
- **Members without READ_MESSAGE_HISTORY** can still read messages from the last minute, including messages that arrive while they can view the channel. That window is what lets those messages show up live.
- **Profile realtime** publishes identity columns only. Presence stays on `get_profile_presence`.
- **Ignored users still show presence.** Ignore hides messages and activity; the member list still shows the person.
- **Public server rows** already expose owner id, invite pause, and verification level to signed-in users, so the preview payload matches that visibility.
- **Authors who can no longer select a message** also cannot update its text, because updates require the row to be readable. Attachment replacement was the remaining write path.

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
- Public realtime channels remain available to clients that do not opt into private topics. Legitimate call, typing, speaking, and roster traffic now uses the private channel of the same name, which public subscribers do not receive.
- Members without READ_MESSAGE_HISTORY can rebuild recent history by reading the last-minute window repeatedly. Closing that window would also hide messages as they arrive.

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
