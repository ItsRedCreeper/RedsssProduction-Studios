# Cursor Status

**Last updated:** 2026-12-09 (Pass 2 complete + follow-ups)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` return 200 (auth-gated routes redirect to `/login?next=…` when signed out).

## Pass 2 — Deeper logic + visual/usability

**Shipped:** `bb0d879` (main batch) → `84f5547` (timeout / no-view loads) → `0419de1` (Account Settings hydrate sync).

### Issues found → fixed

| ID | Severity | Where | Issue | Fix |
|---|---|---|---|---|
| **P2-A** | High | `MessengerShell` all-server-activity | Private channels on non-loaded servers could invent unread badges (VIEW_CHANNEL skipped) | Only pass meta when channel is loaded/visible; otherwise refresh-only via `get_unread_summary` |
| **P2-B** | High | `MessengerShell` voice UI | Voice channels ignored VIEW_CHANNEL lock (text had lock screen) | Same lock UI + gate `VoicePane` on `canViewActiveChannel` |
| **P2-C** | High | `MessengerShell` server load | Fast server switch could apply stale chrome after `onceInflight` | Re-check `routeServerRef` before applying state (member + preview loads) |
| **P2-D** | High | Google link confirm | User could navigate away from `/login?googleLink=1` with linked session still usable | `PENDING_GOOGLE_LINK_COOKIE` + proxy bounce until confirm/cancel |
| **P2-E** | Med | `CallSessionProvider` invites | Blocked/ignored/busy invites were dropped silently — caller rang until timeout | Auto-broadcast `decline` |
| **P2-F** | Med | `CallSessionProvider` / header | Outbound call paths incomplete for block/ignore | `startCall` aborts blocked/ignored peers; header hides Call/Join for block/blocked-by-them/ignore |
| **P2-G** | Med | Friends panel Call | Phone button called `handleMessage` (message only) | Wire `onCall` → ensure DM + `startCall` |
| **P2-H** | Med | Private-channel redirect | Waited forever when member had zero role rows | Wait only until self is in `members[]` |
| **P2-I** | Med | Send during server switch | `sendChannel`/`postPoll` could run with prior server members (timeout/perms) | Guard with `channelPending` |
| **P2-J** | Med | Funding confirm | Failed confirm after paid checkout showed nothing | Confirming + retryable error banner |
| **P2-K** | Med | Navbar | Nav empty while profile hydrating under auth gate | Treat `profileLoading` as signed-in for nav links |
| **P2-L** | Med | Account Settings | Connect Google always returned to `/`; backdrop closable mid-redirect | Return to current path; disable backdrop/Escape while `googleBusy` |
| **P2-M** | Med | Auth layout | Short viewports could clip login/forgot content | `overflow-y-auto` on auth main |
| **P2-N** | Low | Login Suspense | Empty pulse card looked “broken” during load | Skeleton that mirrors form chrome |
| **P2-O** | Low | Reports lightbox | `z-50` under mini messenger / voice chrome | Raise to `z-[100]` |
| **P2-P** | Med | `MessengerShell` timeout / private deep-link | Composer stayed usable while timed out; no-view channels still loaded history/realtime | Timeout lock banner; tear down loads + bump realtime when `!canViewActiveChannel` (`84f5547`) |
| **P2-Q** | Low | Account Settings | Modal could keep stale identity if opened before profile hydrate | Resync `accountUser` / flags when `user` arrives while open (`0419de1`) |

### Intentional / left alone

- **Games** placeholder stub.
- **Reports owner** still username-based (`Red Creeper`) vs UUID elsewhere — needs a deliberate migration to align.
- **Home carousel** mobile arrows/swipe — discoverability polish, not a hard breakage (dots remain).
- **Account Settings success toast placement** for owner password-help panel — UX polish; skipped.
- **Edge Function redeploy** for `generate-temp-password` still pending for prod parity with API route.

### Main files touched (Pass 2)
- `src/components/messenger/MessengerShell.tsx`
- `src/components/messenger/voice/CallSessionProvider.tsx`
- `src/components/layout/FriendsPanel.tsx` / `Navbar.tsx`
- `src/lib/auth-oauth.ts` / `src/lib/supabase/proxy.ts` / `src/app/auth/callback/route.ts`
- `src/components/auth/AuthForm.tsx` / `src/app/(auth)/login/page.tsx` / `layout.tsx`
- `src/components/funding/FundingPage.tsx`
- `src/components/settings/AccountSettingsModal.tsx`
- `src/components/reports/ReportsPage.tsx`

## Pass 1 — Full-site logic (summary)

Auth/session claim mislabels, call teardown, membership DELETE guessing, blocked DM unread, password-reset stuck processing, forgeable funding success — fixed earlier (`d01a730` / `0f1f099`). See git history for the P1 table.

## Known limitations
- Games / Coming Soon stubs remain
- No in-app reports admin inbox
- Edge Function redeploy pending for password-reset finish/reopen parity
- Reports owner username vs UUID mismatch
