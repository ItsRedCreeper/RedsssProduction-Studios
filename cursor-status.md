# Cursor Status

**Last updated:** 2026-12-05 (Pass 13)

## Localhost health
**Healthy.** `/messenger` and `/reports` return 200 after Pass 13 fixes.

## Reports page — status

| Area | Status | Notes |
| --- | --- | --- |
| UI `/reports` | **Done** | Three cards (Bug / Player / Idea), messenger-matched dark tokens, Lucide icons |
| Forms | **Done** | Validation, submitting state, typed data kept on error, Back |
| Success state | **Done** | Submit another / Back to Reports |
| Submission flow | **Done** | `submitReport` → Supabase insert as signed-in user |
| Admin / review UI | **Not built** | Review via Supabase dashboard (`service_role`); no in-app admin inbox |
| `public.reports` table | **Live** | Applied; RLS insert-only for `authenticated` |
| End-to-end usable? | **Yes** | Signed-in users can submit; table returns 200 / 0 rows |

### Main files
- `src/app/(app)/reports/page.tsx`
- `src/components/reports/ReportsPage.tsx`
- `src/lib/reports.ts`
- `sql/create_reports.sql`
- `supabase/migrations/20260304230000_create_reports.sql`
- `src/lib/supabase/database.types.ts` (`reports` table types)

## Pass 13 — Final verdicts (no Partial)

Lettering continues after Pass 12 (**CZ–DI**). This pass is **DJ–DV**.

| ID | Final verdict | Evidence |
|---|---|---|
| **DJ** | **Disproved** | Auto-mark clearing badges while the “New messages” divider stays is intentional Discord-style behavior (Pass 2b **H**); divider dismiss remains scroll-driven. |
| **DK** | **Fixed and verified** | Manual mark-unread used `type:"channel"` read-sync, which wiped bell rows. Now publishes `channel-unread`; UnreadProvider ignores wipe for that type. |
| **DL** | **Fixed and verified** | `suppressAutoMarkRef` no longer cleared on channel leave; cleared on divider dismiss via `dismissUnreadDivider`. |
| **DM** | **Fixed and verified** | Channel auto-mark skips while `activeThreadId` is set. |
| **DN** | **Fixed and verified** | Unread-divider pin ignore window raised 120→500ms so layout/resize settles before dismiss. |
| **DO** | **Fixed and verified** | Global `messages` / `dm_messages` INSERT refresh coalesce raised to 600ms. |
| **DP** | **Disproved** | Speaking watch already skips VoiceSessionProvider-owned topics and refuses teardown of the joined bus on hop cleanup. |
| **DQ** | **Fixed and verified** | Joining server voice while a DM is ringing now broadcasts `decline` to caller before clearing the modal. |
| **DR** | **Disproved** | Voice restore checks `skipAutoJoin`, `connectionRef`, stale age, and re-checks skip after awaits; leave adds skip. |
| **DS** | **Fixed and verified** | DM auto-mark deps use latest message timestamp only, not the full messages array identity. |
| **DT** | **Fixed and verified** | `channel-unread` allows cross-tab cursor backdate + divider/suppress on the active channel. |
| **DU** | **Fixed and verified** | Mini messenger header drops `cursor-grab` on mobile (drag already no-ops). |
| **DV** | **Disproved** | OS call notifications only when already `granted` — product gap, not a regression; no new permission prompt (out of scope). |

Also removed leftover `[screenshare]` `console.info` QA logs from Call/Voice session providers.

## Prior — Pass 12 (CZ–DI)
Shipped earlier (`498ae32`). See git history for that pass’s table.

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger polish TBD
- Reports: no in-app admin review UI

## Known limitations
- Games / Funding pages remain placeholders

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
