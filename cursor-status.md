# Cursor Status

**Last updated:** 2026-03-04 (Reports page)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger polish TBD
- **Reports table must be created in Supabase** — run `sql/create_reports.sql` in the SQL editor (no access token in this env to apply migrations remotely)

## This pass — Reports page

| Item | Result | Notes |
| --- | --- | --- |
| `/reports` three-card entry | **Done** | Bug / Player / Idea |
| Inline forms + Back | **Done** | Validation, submitting state, keep typed data on error |
| Success state | **Done** | Submit another / Back to Reports |
| `reports` table SQL + RLS | **Done** | Insert-only for authenticated; review via dashboard |
| Types + `submitReport` helper | **Done** | |
| Migration applied to hosted DB | **Blocked** | Needs `sql/create_reports.sql` run once |

## Prior — Home news real slides (`9aa4ab6` / `94a8169`)

| Item | Result | Notes |
| --- | --- | --- |
| Five real slides + images | **Done** | |
| Engine copy update | **Done** | |

## Known limitations
- Games / Funding pages remain placeholders
- Until the SQL runs, submits show a setup error pointing at `sql/create_reports.sql`

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
