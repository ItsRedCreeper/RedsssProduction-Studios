# Cursor Status

**Last updated:** 2026-12-03 (voice survives entering /messenger)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected (channel name lives inside the shell header)
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)
- Live join + screenshare + navigate smoke not run in-browser this pass (fix is soft entry hop)

## This pass — Entering `/messenger` must not kill voice

| Item | Result | Notes |
| --- | --- | --- |
| Nav → `/messenger` drops voice/screenshare | **Fixed** | `MessengerEntry` used `window.location.replace` (full document nav) |
| Soft client hop into last channel / home | **Done** | `router.replace(target)` keeps AppShell + VoiceCallProviders mounted |
| Mini panel closes on `/messenger*` | **Kept** | Desired; only voice/call session must stay |
| Leave `/messenger` → Home/Games | **Confirmed** | Prior `fcd5fda` removed pathname `leaveVoice`/`leaveCall` |
| Explicit disconnect / sign-out / tab close | **Kept** | Unmount + SIGNED_OUT + UI leave only |

## Prior — Persist off `/messenger` (`fcd5fda`)

| Item | Result | Notes |
| --- | --- | --- |
| Pathname leave on non-messenger routes | **Fixed** | |
| Screen/camera collateral of leave | **Fixed** | |
| AppShell VoiceStack stay-mounted | **Confirmed** | Not the remount culprit |

## Prior — Voice menu + nav speaking ring (`063816d`)

| Item | Result | Notes |
| --- | --- | --- |
| In-voice nav quick menu | **Done** | |
| Green speaking outline on nav avatar | **Done** | |

## Known limitations
- Opening mini mounts a second messenger data stack vs full `/messenger` (never both at once)
- Member list hidden in mini
- On `/messenger` the floating button is hidden (full page owns UX); avatar speaking ring still works
- Bare `/messenger` still shows a brief “Opening messenger…” hop before soft replace

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
