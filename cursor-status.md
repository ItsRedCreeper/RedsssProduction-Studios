# Cursor Status

**Last updated:** 2026-12-09 (Pass 4 complete)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` redirect (auth gate) then resolve to `/login` with **200**.

## Pass 4 — Fresh full-site review

Pass 3 closed (`a018275` → `652e3a7`). Fresh hunt for remaining races, stale UI, auth edges, and polish.

### Issues found → fixed

| ID | Severity | Where | Issue | Fix |
|---|---|---|---|---|
| **P4-A** | High | `MessengerShell` thread paging | Thread “load older” wrote `channelHasMore`, so a short thread blocked main-channel paging after exit | Separate `threadHasMore`; timeline `hasMore` respects active thread |
| **P4-B** | Med | `MessengerShell` openCalls | Join chips only refreshed when `threads` changed | Realtime on `dm_call_sessions` / participants + visibility refresh |
| **P4-C** | Med | `MessengerShell` channel threads | New/archived threads never appeared live for peers | Postgres realtime refetch for `channel_threads` |
| **P4-D** | Med | Header Join call | Ignore gated Start Call but not Join | Mirror ignore guard on `joinCallAvailable` / `onJoinCall` |
| **P4-E** | Med | @-mentions | Autocomplete listed private/hidden channels | Build channel mentions from `visibleChannels` |
| **P4-F** | Med | `UnreadProvider` sounds | Mention/notification dinged before blocked/ignored filter | Resolve actor + skip sound when hidden |
| **P4-G** | Low | `messageIdsRef` | Unioned channel + DM ids across panes | Scope ids to active pane |
| **P4-H** | Low | Deep link `?thread=` | Applied on home/DM routes without channel context | Only apply when `pane === "server"` |
| **P4-I** | Med | Account Settings | X/backdrop closed while Google disconnect confirm open | Disable close while `disconnectConfirmOpen` |
| **P4-J** | Med | Connect Google | `linkIdentity` failure left stale oauth-intent cookie | `clearOAuthIntentCookie()` on error |
| **P4-K** | Med | OAuth callback | `exchangeCode` ok but `getUser()` null skipped seat claim | Redirect to login with error instead of success |
| **P4-L** | Med | Friends panel | No Escape to close | `useEscapeToClose` |
| **P4-M** | Low | Navbar chrome | Notifications/Friends/Settings only opened, not toggled; mobile menu stayed under panels | Toggle + mutual exclude + close mobile nav |

### Intentional / left alone

- **Games** placeholder stub — product decision.
- **Funding `/checkout`** → redirect `/funding` — retired route.
- **`/auth/reset-password`** → `/login?mode=forgot` — retired email reset path.
- **Mini messenger** no full member rail — by design.
- **Thread focus skips channel auto-mark-read** — so thread view does not clear channel unread.
- **`recoverMissedInvites` 1:1 only** — group ring recovery not attempted.
- **Reports authored_by_owner** still username-based in data layer — separate migration.
- **Edge Function redeploy** for temp-password still pending for prod parity.

### Remaining limitations
- Games / Coming Soon stubs remain
- No in-app reports admin inbox
- Edge Function redeploy pending for password-reset finish/reopen parity
- Reports authored_by_owner / comment owner flags still username-based
- Open-call refresh still deferred ~1.2s on cold thread list (boot stampede avoidance)

### Main files touched (Pass 4)
- `src/components/messenger/MessengerShell.tsx`
- `src/components/notifications/UnreadProvider.tsx`
- `src/components/settings/AccountSettingsModal.tsx`
- `src/app/auth/callback/route.ts`
- `src/components/layout/FriendsPanel.tsx` / `Navbar.tsx`
- `cursor-status.md`

## Pass 3 — closed
Shipped `a018275` + follow-ups through `652e3a7` (Secure cookies, Google-link traps, no-view/voice/call races, etc.). See git history; not re-litigated in Pass 4.

## Pass 1–2 — closed
See git history for earlier logic/visual batches.
