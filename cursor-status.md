# Cursor Status

**Last updated:** 2026-12-09 (Pass 3 complete)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` redirect (auth gate) then resolve to `/login` with **200**.

## Pass 3 — Remaining edge cases + polish

Fresh full-site review after Pass 2 close. Focus: races, stale call/DM state, auth edges, visual/usability leftovers.

### Issues found → fixed

| ID | Severity | Where | Issue | Fix |
|---|---|---|---|---|
| **P3-A** | High | `MessengerShell` server load | Fast server switch could apply member stubs/profiles (and delayed automod/threads/stickers) for a prior server | Re-check `routeServerRef` before member writes and delayed chrome setters |
| **P3-B** | Med | `MessengerShell` mobile chips | Horizontal channel strip used raw `channels`, leaking private / no–VIEW_CHANNEL | Map `visibleChannels` (same as desktop sidebar) |
| **P3-C** | Med | `MessengerShell` DM list / join | Ignored 1:1 threads still listed; sidebar Join ignored block/ignore | Filter ignored 1:1 from `visibleThreads`; gate `onJoinCall` |
| **P3-D** | Med | `CallSessionProvider` `joinCall` | Join path lacked block/ignore guards that `startCall` already had | Early-return for blocked/ignored 1:1 peers |
| **P3-E** | Med | `MessengerShell` + calls | Leaving DM pane tore down `call-ctrl` watch while a call stayed active | Keep `watchConversation` on `connection.conversationId` |
| **P3-F** | Med | `CallSessionProvider` ctrl | `end`/`cancel` cleared active/incoming call but left stale `openCalls` Join chips | Delete conversation key from `openCalls` on end/cancel |
| **P3-G** | Med | `MessengerShell` DM read | Auto-read used filtered (unblocked) latest timestamp — blocked/ignored newest row stalled cursor | Advance read from full `dmMessages` timeline |
| **P3-H** | Med | Account Settings | Header **X** still closable during Google link redirect | Disable close while `googleBusy` (parity with backdrop/Escape) |
| **P3-I** | Med | Account Settings | Success/error banners sat under owner panel — easy to miss | Move feedback to top of scroll area + `scrollIntoView` |
| **P3-J** | Med | Reports lightbox | Escape did not close attachment lightbox | `useEscapeToClose` |
| **P3-K** | Med | Home online strip | Loading friends showed false “Friends are online…” fallback | Distinct “Checking who’s online…” while loading |
| **P3-L** | Med | Invite landing | Signed-out / unset session flashed “Invite not found” | Keep loading / sign-in CTA until session is known |
| **P3-M** | Med | Proxy Google link | Pending-link cookie on `/login` without `?googleLink=1` bounced via `safeNext` first | Skip auth-leave redirect when cookie is set |
| **P3-N** | Med | Outgoing call chip | `z-[85]` sat under Account Settings (`z-[90]`) — Cancel buried | Raise chip to `z-[95]` |
| **P3-O** | Low | Mini messenger title | Floating title ignored active DM call label | Prefer `call.connection.label` over voice/path title |
| **P3-P** | Low | Home news banner | Mobile carousel arrows hover-only (hard to discover) | Always visible on mobile (`opacity-90`); hover-reveal on `sm+` |
| **P3-Q** | Med | `CallSessionProvider` recover | Missed-invite recovery skipped blocked/ignored without declining | Auto-decline so caller stops ringing |
| **P3-R** | Med | Forward modal | Listed all text channels including no–VIEW_CHANNEL | Forward map from `visibleChannels` only |
| **P3-S** | Med | membership INSERT | Async `loadProfiles` after join could append member onto wrong server list | Abort if `routeServerRef !== serverId` |
| **P3-T** | Med | `acceptCall` | Could accept after mid-ring block/ignore / voice busy | Decline + return (parity with invite handler) |
| **P3-U** | Med | speaking-watch | Duplicate `voice-speaking:*` Realtime when topic already owned | Skip subscribe whenever topic exists |
| **P3-V** | Med | channel history load | No-view deep links still kicked off `loadChannelMessages` | Gate on `canViewActiveChannelRef` |
| **P3-W** | Low | Floating mini panel | Window pointer listeners leaked if closed mid-drag | Unmount cleanup clears drag listeners |
| **P3-X** | Med | Navbar | “Sign in” flashed while session hydrating; empty hamburger; Friends after sign-out | Pending skeleton; hide empty mobile menu; mount Friends only with `user` + close on logout |
| **P3-Y** | Med | Reports owner chrome | Username gate waited on profile fetch after `loading` cleared | `isSiteOwnerUserId(user.id)` for UI owner controls |
| **P3-Z** | Med | Proxy Google link | `/login` + cookie without param could chain oddly | Same-request rewrite to `?googleLink=1` using `next` |
| **P3-AA** | High | Auth cookies | Client clears omitted `Secure`, so HTTPS couldn’t clear pending-link / session-key cookies | Match `Secure` on set/clear for oauth + account-session cookies |
| **P3-AB** | High | Google link prompt | Bare `?googleLink=1` kept signed-in users on Cancel→unlink dialog | Proxy stays only with pending cookie; AuthForm verifies cookie + RPC |
| **P3-AC** | Med | OAuth callback | Cancel/error/missing-code left `oauth-intent=link` | Clear intent cookie on every callback return |
| **P3-AD** | High | Proxy cookie copy | `withSessionCookies` dropped httpOnly/secure flags on redirects | `to.cookies.set(cookie)` preserves options |
| **P3-AE** | Med | Funding goal form | Realtime refresh overwrote owner inputs while typing | Skip form fields when dirty; reseed after save/clear |
| **P3-AF** | Med | Reports create | Upload failure message lost when opening detail | Re-apply warning to `detailError` after `openDetail` |
| **P3-AG** | Low | Home slideshow | Touch hover-hidden arrows; tiny dots | Hover-capable media for fade; larger tap targets on dots |
| **P3-AH** | Low | Comment images | ImagePicker always showed report max (8) | Pass `maxCount` for comment cap (4) |
| **P3-AI** | High | No-view chrome / voice | Search/pins/members/chat + reconnect still worked without VIEW; overlays/voice stayed | Gate header actions; teardown closes overlays + leaveVoice; recover gated |
| **P3-AJ** | High | Calls | Failed join still invited; blocked-by ignored; call audio ignored blocks | `joinMesh` bool + invite only if connected; `loadIsBlockedBy` on start/accept/invite/recover; `setBlockedPeerIds` + hang up 1:1 |
| **P3-AK** | Med | Unread / DMs / roles | Stale refresh revived badges; closed threads resurrected; role reload races | Request ids; keep watermarks until newer; stamp role reloads |
| **P3-AL** | Med | History / sounds | Snapshot wiped live inserts; hidden authors dinged + badged | Merge history by id; skip sound/activity for blocked/ignored |
| **P3-AM** | Med | Voice perms | Lost VIEW/CONNECT kept seat; restore/token skipped checks | Leave on perm loss; restore + LiveKit token use `user_has_channel_permission` |
| **P3-AN** | Med | Private deep-link | Non-members waited forever for self in members[] | Only wait while member-of-server and self row missing |

### Intentional / left alone

- **Games** placeholder stub — product decision.
- **Reports authored_by_owner / comment flags** still username-based in `lib/reports.ts` — data-layer migration separate from UI owner gate.
- **Mobile nav** no outside-click backdrop — existing pattern; adding a scrim would be a small redesign, not a breakage.
- **`useCurrentProfile.loading`** clears when session is known, before profile row finishes — intentional “auth ready” signal; Reports owner chrome can briefly lag until username arrives.
- **Deferred `refreshOpenCalls` (1.2s)** and skip when no threads — avoids dm_call_* pool stampede.
- **Edge Function redeploy** for `generate-temp-password` still pending for prod parity with API route.
- **Funding** “Online payment not currently working yet” when Stripe unavailable — intentional messaging.

### Remaining limitations
- Games / Coming Soon stubs remain
- No in-app reports admin inbox
- Edge Function redeploy pending for password-reset finish/reopen parity
- Reports owner username vs UUID mismatch
- Open-call Join badges can still lag ~1.2s after thread list loads (by design)

### Main files touched (Pass 3)
- `src/components/messenger/MessengerShell.tsx`
- `src/components/messenger/voice/CallSessionProvider.tsx`
- `src/components/messenger/InviteLanding.tsx`
- `src/components/messenger/mini/MiniMessengerHost.tsx`
- `src/components/settings/AccountSettingsModal.tsx`
- `src/components/reports/ReportsPage.tsx`
- `src/components/home/HomeOnlineStatus.tsx` / `HomeNewsBanner.tsx`
- `src/lib/supabase/proxy.ts`
- `cursor-status.md`

## Pass 2 — Deeper logic + visual/usability (closed)

Shipped earlier (`bb0d879` → `84f5547` → `0419de1` / `915d4e8`). See git history; do not re-litigate in Pass 3.

## Pass 1 — Full-site logic (summary)

Auth/session claim mislabels, call teardown, membership DELETE guessing, blocked DM unread, password-reset stuck processing, forgeable funding success — fixed earlier. See git history for the P1 table.
