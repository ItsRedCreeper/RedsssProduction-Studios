# Cursor Status

**Last updated:** 2026-12-03 (voice + screenshare persist across pages)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected (channel name lives inside the shell header)
- DM-call speaking ring uses `micLevel` (no `selfSpeaking` on CallSession yet)
- Live browser join + screenshare + navigate smoke not run in this pass (fix is removing pathname hangup; AppShell VoiceStack already stay-mounted)

## This pass — Voice / screen / camera persist off `/messenger`

| Item | Result | Notes |
| --- | --- | --- |
| Leave voice when navigating away from `/messenger` | **Fixed** | Removed pathname `leaveVoice` in `VoiceSessionProvider` |
| Leave DM/group call when navigating away | **Fixed** | Removed pathname `leaveCall` in `CallSessionProvider` |
| Screen share / camera die on navigate | **Fixed** | Was collateral of leave tearing LiveKit session |
| Mute/deafen + nav speaking ring across pages | **Fixed** | Providers stay mounted; state no longer reset by hangup |
| VoiceStack remount on route change | **Confirmed not cause** | AppShell already keeps stack once loaded |
| Explicit disconnect / sign-out / tab close still hang up | **Kept** | Unmount + SIGNED_OUT + UI leave only |

## Prior — Voice menu + nav speaking ring (`063816d`)

| Item | Result | Notes |
| --- | --- | --- |
| Messenger btn → panel when not in voice | **Done** | |
| Messenger btn → compact voice menu when in voice/call | **Done** | |
| Green speaking outline on nav avatar site-wide | **Done** | |
| No second voice subscription | **Done** | |

## Prior — Global floating messenger (`7757577`)

| Item | Result | Notes |
| --- | --- | --- |
| Nav messenger button (except `/messenger*`) | **Done** | |
| Floating drag/resize/minimize panel | **Done** | |
| Voice persists off `/messenger` | **Was broken** | Pathname leave undid this; fixed this pass |
| Mini shell + header voice controls | **Done** | |

## Known limitations
- Opening mini mounts a second messenger data stack vs full `/messenger` (never both at once)
- Member list hidden in mini
- On `/messenger` the floating button is hidden (full page owns UX); avatar speaking ring still works

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
