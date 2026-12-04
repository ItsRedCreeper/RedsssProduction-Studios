# Cursor Status

**Last updated:** 2026-12-03 (real home news slides)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)
- Messenger-button slide art is a tiny crop (`contain`); replace with a fuller screenshot anytime

## This pass — Real Home news slides

| Item | Result | Notes |
| --- | --- | --- |
| Five real slides in `home-news.ts` | **Done** | Home / Messenger btn / Dev site / Funding / Engine |
| Images in `public/home-news/` | **Done** | Copied from dropped root PNGs |
| RedsssEngine solid black | **Done** | `solidBlack: true`, no image |
| Removed “News” label | **Done** | Thin accent line kept |
| External CTAs new tab | **Done** | View updates / Open spreadsheet |
| Timer resume-on-unpause | **Kept** | `97c0e56` |

## Known limitations
- Games / Reports / Funding pages remain placeholders
- Root copies of slideshow PNGs (spaced filenames) left untracked; serve from `public/home-news/`

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
