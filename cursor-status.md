# Cursor Status

**Last updated:** 2026-12-09 (Pass 1 — full-site logic)

## Localhost health
**Healthy.** Dev server restarted; `/`, `/messenger`, `/games`, `/reports`, `/funding` return 200 (auth-gated → `/login?next=…` when signed out).

## Pass 1 — Full-site logic bug hunt

Focus: auth/session, messenger realtime/permissions, funding, account settings. No redesigns / no new features.

### Issues found → fixed

| ID | Severity | Where | Issue | Fix |
|---|---|---|---|---|
| **P1-A** | High | `src/lib/account-session.ts` | Claim RPC/transport errors mislabeled as “already in use” | Distinct retry message; only seat conflicts use already-in-use copy |
| **P1-B** | High | `src/lib/account-session.ts` | Storage failure minted a new ephemeral session key each call | In-memory key cache shared across claim/heartbeat |
| **P1-C** | High | `src/app/auth/callback/route.ts` | OAuth claim failures always redirected as `already_in_use` | Branch seat conflict vs generic `auth_callback` |
| **P1-D** | High | `CallSessionProvider.tsx` | No `SIGNED_OUT` → `leaveCall` (voice had leaveVoice) | Auth listener tears down LiveKit/call state |
| **P1-E** | High | `CallSessionProvider.tsx` | `removeSelfPresence` bailed when `user` went null mid sign-out | Use `userIdRef` for participant/session cleanup |
| **P1-F** | High | `MessengerShell.tsx` membership-live | Missing DELETE `server_id` fell back to `activeServerId` (wrong eject/voice leave) | Resync via `loadServers()`; never guess active server |
| **P1-G** | High | password-reset generate API + edge fn | `finish` failure left row stuck in `processing` (vanished from open list) | Retry finish; reopen on failure; still return temp password (`reopened`) |
| **P1-H** | Med | `MessengerShell.tsx` dm-inbox | Blocked/ignored senders still bumped unread / updated previews | Skip preview + `noteDmActivity` for hidden senders |
| **P1-I** | Med | `MessengerShell.tsx` dm-inbox | Resubscribed on every `activeConversationId` change | Read `conversationRef`; stable `[user, refreshThreads, unreadFeed]` deps |
| **P1-J** | Med | `MessengerShell.tsx` membership-live | Effect depended on whole `voice` object → resubscribe churn | Voice connection / leave via refs |
| **P1-K** | Med | `CallSessionProvider.tsx` | Incoming invites / missed-invite recovery ignored block/ignore | Drop invites from blocked/ignored callers |
| **P1-L** | Med | `MessengerShell.tsx` header | Call button available while 1:1 DM messaging blocked | Gate `showCall` on `dmBlocked` / `dmBlockedByThem` |
| **P1-M** | Med | `CallSessionProvider.tsx` | `cancel` did not hang up if local `connection` already existed | Treat cancel like end when connected |
| **P1-N** | Med | `FundingPage.tsx` | `?success=true` alone showed thank-you banner | Require `session_id` + successful `/api/funding/confirm` |
| **P1-O** | Low | `AccountSettingsModal.tsx` | RPC failure treated email identity as “has password” | Fail closed; change-password only when hash exists |

### Noted / skipped (intentional or out of scope)

- **Games** page remains a placeholder stub.
- **Email `/auth/reset-password`** redirects to forgot-password owner-help flow by design.
- **Password-reset unknown identifier** returns success (anti-enumeration).
- **Reports owner** still keyed off username `Red Creeper` in DB/UI while funding/settings use UUID — intentional mismatch for now; aligning would need a migration.
- **Global channel unread** for non-loaded servers may bump without client VIEW_CHANNEL metadata (server-side RLS still applies); deferred.
- **Edge Function** `generate-temp-password` source updated locally — redeploy to Supabase when convenient so prod matches the API fallback path.
- Visual redesigns and new features out of scope for Pass 1.

### Main files touched
- `src/lib/account-session.ts`
- `src/app/auth/callback/route.ts`
- `src/app/api/password-reset/generate/route.ts`
- `supabase/functions/generate-temp-password/index.ts`
- `src/components/settings/PasswordResetOwnerPanel.tsx`
- `src/components/settings/AccountSettingsModal.tsx`
- `src/components/messenger/MessengerShell.tsx`
- `src/components/messenger/voice/CallSessionProvider.tsx`
- `src/components/funding/FundingPage.tsx`

## Reports page — status

| Area | Status | Notes |
| --- | --- | --- |
| UI `/reports` | **Done** | Three cards (Bug / Player / Idea) |
| Forms / submit | **Done** | Signed-in insert via Supabase |
| Admin / review UI | **Not built** | Dashboard / `service_role` only |
| End-to-end usable? | **Yes** | Submit works for authenticated users |

## Known limitations
- Games / Coming Soon stubs remain
- No in-app reports admin inbox
- Edge Function redeploy pending for password-reset finish/reopen parity
