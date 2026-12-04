# Cursor Status

**Last updated:** 2026-12-03 (live home status + site footer)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)

## This pass — Live Home status + site-wide footer

| Item | Result | Notes |
| --- | --- | --- |
| Home online-friends count | **Done** | Same rules as friends panel (`resolveDisplayStatus` + `isPresenceOnline`) |
| 0 / 1 / N copy | **Done** | Fallback: “Friends are online in the messenger” on query failure |
| PresenceFeed watch + friends realtime | **Done** | |
| Site footer on non-messenger pages | **Done** | `SiteFooter` in AppShell when `!lockViewport` |
| Hidden on `/messenger*` | **Done** | Full-height messenger unchanged |
| Footer links | **Done** | Home · Games · RedsssMessenger · Reports · Funding |

## Prior — Home page front door (`ead8ccc`)

| Item | Result | Notes |
| --- | --- | --- |
| Hero / features / CTAs | **Done** | Footer moved to AppShell this pass |

## Known limitations
- Games / Reports / Funding pages remain placeholders
- Home count can briefly show fallback until friends edges load

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
