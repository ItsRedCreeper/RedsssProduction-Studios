# Cursor Status

**Last updated:** 2026-12-03 (global floating mini-messenger + site-wide voice)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Mini-messenger on very narrow mobile uses a near-full-screen sheet — polish TBD
- Mini panel title shows generic “Channel/Server” unless voice is connected (channel name lives inside the shell header)

## This pass — Global floating messenger

| Item | Result | Notes |
| --- | --- | --- |
| Nav messenger button (all pages except `/messenger*`) | **Done** | `MessagesSquare`; green dot when in voice/call |
| Floating panel: drag / resize / minimize / close | **Done** | Persisted in `localStorage` (`redsss-mini-messenger-v1`) |
| Panel survives non-messenger navigations | **Done** | Provider in `AppShell`; closed on `/messenger` to avoid double shell |
| Compact functional messenger in panel | **Done** | `MessengerShell variant="mini"` + controlled path (no page hijack) |
| Voice stays connected off `/messenger` | **Done** | Existing `VoiceCallProviders` stays mounted once loaded; loads ASAP if mini opens |
| Voice quick controls without full page | **Done** | Mute / deafen / camera / screen / disconnect in mini header |
| Friends → Message prefers mini when allowed | **Done** | Navbar `handleMessage` |
| Game-ready mount point | **Done** | Self-contained `MiniMessengerHost` under app shell |

## Known limitations
- Opening mini mounts a second messenger data stack vs full `/messenger` (never both at once)
- Discover / deep-link `?msg=` inside mini use controlled path query string
- Member list hidden in mini (space); use full `/messenger` for wide member pane

## Prior
- Active Now friends aside removed; emoji colon previews; friend notif avatars (`e7ff0f8`)
- Polls/pins/slowmode/membership (`8beed1e`)

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
