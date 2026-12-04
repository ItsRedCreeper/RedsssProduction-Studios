# Cursor Status

**Last updated:** 2026-12-03 (home cards + footer flow)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)

## This pass — Home cards + footer document flow

| Item | Result | Notes |
| --- | --- | --- |
| Feature cards overlap on narrow | **Fixed** | Single column until `lg`; `min-w-0`, no hover lift |
| Horizontal overflow / title wrap | **Fixed** | `break-words` / `min-w-0` on hero + status |
| Footer pinned to viewport | **Fixed** | Removed `mt-auto`; normal flow after page content |
| Footer still hidden on `/messenger*` | **Kept** | AppShell `!lockViewport` gate |
| Online status strip narrow layout | **Done** | Stacks + wrapping text |

## Prior — Live Home status + site footer (`41753a8`)

| Item | Result | Notes |
| --- | --- | --- |
| Live online-friends count | **Done** | |
| SiteFooter in AppShell | **Done** | Flow fixed this pass |

## Known limitations
- Games / Reports / Funding pages remain placeholders

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
