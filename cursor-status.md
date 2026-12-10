# Cursor Status

**Last updated:** 2026-12-09 (Pass 5 follow-up from hunt)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 5 — closed (`6578d7d`) + hunt follow-up

Pass 5 shipped critical `get_channel_messages` View Channel gate and UI visibility fixes. [Pass 5 block/auth hunt](8246e1c3-79a1-4b21-b661-447633925236) then surfaced additional block/ignore/voice/auth leaks — fixed below.

### Follow-up fixes (hunt-driven)

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P5-F1** | Critical | Block/ignore lists empty ~400ms; in-flight refresh dropped updates; ignore was per-hook | Dirty-flag re-fetch; shared ignore store (like blocks) |
| **P5-F2** | Critical | DM painted peer messages before blocked-by check; `?dm=` skipped guards | Tri-state `dmBlockedByThem`; hide until resolved; deep-link guards |
| **P5-F3** | High | Voice leave/mute wrong when viewing another server; deleted channel kept seat | Local chrome only on seated server; missing channel → leave; VoiceSessionProvider polls VIEW/CONNECT/SPEAK |
| **P5-F4** | High | Call token ignored blocks; Join chips raced; stale incoming ring | LiveKit 1:1 block check; openCalls request id; revalidate incoming on tab focus |
| **P5-F5** | High | Unread summary counted blocked/ignored authors | Migration `get_unread_summary` filters blocks/ignores; skip `lastMessageAt` bump |
| **P5-F6** | Med | Home online strip counted blocked friends | Filter blocked/ignored edges |
| **P5-F7** | Med | Google-link RPC error cleared confirm cookie | Keep cookie + stay on prompt on error |
| **P5-F8** | Med | OAuth callback `Secure` used internal URL | Use `publicRequestOrigin` for Secure |

### Intentional / deferred

- **Quoted reply text from blocked-by-them** in channel messages — still shows your own quote of them (DM bodies gated).
- **Typing/presence from people who blocked you** — outgoing block/ignore filtered; inbound “blocked me” typing still a possible follow-up.
- **Group call start with a blocked peer in the roster** — 1:1 gated; group still joins (other members remain).
- **Server Settings** lists all channels for managers — configure overrides.
- **Games** stub; **READ_MESSAGE_HISTORY** separate deny still open.

### Remaining limitations

- Speaking watchers may briefly subscribe to non-visible voice topics (no UI).
- Temp-password Edge Function redeploy still pending.
