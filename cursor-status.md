# Cursor Status

**Last updated:** 2026-12-09 (Pass 6 follow-up — block/ignore + race hardening)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 6 — closed (`6f8c997`)

Storage ACL, friends accept hijack, non-member channel Allows, block clears friendships, group call `left`, mid-call block/speak, role hierarchy DB, READ_MESSAGE_HISTORY, thread deep-link gate.

## Pass 6 follow-up — closed

Hunt after Pass 6 found remaining fail-open / race bugs. Fixed in this batch.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P6F-1** | Critical | Block/ignore loads fail open (`[]` on 504) | Keep prior ids on error; optimistic block/unblock |
| **P6F-2** | High | `joinMesh` resurrected presence after leave | Gen checks after camera/upsert; remove presence if aborted |
| **P6F-3** | High | Voice disconnect/restore stole newer joins | Op/gen guards; channel-scoped `voice_states` delete; restore aborts if already seated |
| **P6F-4** | High | DM send during block-check painted wrong thread; group used 1:1 block | Capture scope before await; skip 1:1 gates for groups |
| **P6F-5** | High | Ignore still allowed Message / composer / openDm | Guards in openDm, startDm, sendDm, ProfileProvider, FriendsPanel; composer banner |
| **P6F-6** | High | Preview/non-member URLs stuck on Loading | Don’t remember preview paths; don’t member-load non-members; redirect home |
| **P6F-7** | Med | Stale blocked-by / friends / home refreshes | Request generations; keep prior on error; post-await set reads |
| **P6F-8** | Med | Group DM / channel unread from blocked authors | Preview merge keeps prior; `fetchLastMessageMap` skips excluded authors |
| **P6F-9** | Med | Google confirm cleared cookie if `updateUser` failed | Only clear cookie after successful confirm write |

Group hangup (`end` for everyone) was already fixed in `6f8c997`.

### Intentional / left alone

- **Google link confirm architecture** still cookie + 15‑min RPC — full non-user-writable flag deferred
- **LiveKit SPEAK mid-call JWT** still needs rejoin to restore publish
- **Attachment path ACLs** still auth-global if path known
- **“Only grant perms you have”** still UI-led (position hierarchy DB-enforced)
