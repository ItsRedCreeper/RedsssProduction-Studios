# Cursor Status

**Last updated:** 2026-12-03 (Home page front door)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)
- Home status strip is static copy (no online-friend count wired yet)

## This pass — Home page (`/`)

| Item | Result | Notes |
| --- | --- | --- |
| Replace placeholder home | **Done** | `HomePage` under existing `(app)` shell / nav |
| Hero: logo + brand + subtitle + CTAs | **Done** | Open Messenger / Browse Games |
| Status strip | **Done** | Static “Friends are online…” + link (no fake counts) |
| Feature cards (Messenger / Games / Friends) | **Done** | Friends opens existing `openFriends` panel |
| Activity section | **Skipped** | Would need new queries |
| Footer | **Done** | Logo, nav links, “Built for friends.” |
| Messenger visual language | **Done** | `--ms-*` tokens, red accent sparingly, Lucide only |

## Prior — Voice survives `/messenger` entry (`b7f7ec3`)

| Item | Result | Notes |
| --- | --- | --- |
| Soft `router.replace` entry hop | **Done** | |
| Outbound leave already fixed | **Done** | `fcd5fda` |

## Known limitations
- Home does not show live friend/voice counts yet
- Games / Reports / Funding pages remain placeholders

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
