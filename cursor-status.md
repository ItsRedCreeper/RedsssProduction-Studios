# Cursor Status

**Last updated:** 2026-12-03 (home news slideshow)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)

## This pass — Home news slideshow banner

| Item | Result | Notes |
| --- | --- | --- |
| Editable slides data | **Done** | `src/data/home-news.ts` (4 placeholders) |
| Auto-advance ~7s | **Done** | Interval cleaned up on unmount / pause |
| Pause on hover / focus | **Done** | |
| Cross-fade + progress + dots | **Done** | Hover arrows on `sm+` |
| Placement under hero | **Done** | Before online-status strip |
| Mobile height / overflow | **Done** | 260 → 320 → 380px |

## Prior — Home cards + footer flow (`bd31d55`)

| Item | Result | Notes |
| --- | --- | --- |
| Cards stack until `lg` | **Done** | |
| Footer document flow | **Done** | |

## Known limitations
- Slides use gradient panels until real news images exist (`imageSrc` optional)
- Games / Reports / Funding pages remain placeholders

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
