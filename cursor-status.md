# Cursor Status

**Last updated:** 2026-12-03 (nav voice menu + speaking ring)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected (channel name lives inside the shell header)
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)

## This pass — Voice menu + nav speaking ring

| Item | Result | Notes |
| --- | --- | --- |
| Messenger btn → panel when not in voice | **Done** | unchanged |
| Messenger btn → compact voice menu when in voice/call | **Done** | mute/deafen/camera/screen/disconnect + Open Messenger |
| Menu closes on outside click / Escape / action | **Done** | |
| Menu independent of mini panel | **Done** | Open Messenger opens panel one click deeper |
| Green speaking outline on nav avatar site-wide | **Done** | `UserPresenceBar` ← `selfSpeaking` / mic level; muted/deafened off |
| No second voice subscription | **Done** | reuses VoiceSession / CallSession |

## Prior — Global floating messenger (`7757577`)

| Item | Result | Notes |
| --- | --- | --- |
| Nav messenger button (except `/messenger*`) | **Done** | |
| Floating drag/resize/minimize panel | **Done** | `localStorage` |
| Voice persists off `/messenger` | **Done** | |
| Mini shell + header voice controls | **Done** | |

## Known limitations
- Opening mini mounts a second messenger data stack vs full `/messenger` (never both at once)
- Member list hidden in mini
- On `/messenger` the floating button is hidden (full page owns UX); avatar speaking ring still works

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
