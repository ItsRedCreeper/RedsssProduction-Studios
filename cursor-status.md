# Cursor Status

**Last updated:** 2026-11-29 (uploads / threads / search / roles / realtime)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover; not re-run this pass)
- Screen share **audio** out of scope
- Avatar/banner *replace* via full UI crop twice in one sitting (storage replace Confirmed; first upload used EditProfileModal crop)

## Localhost
**Healthy** (`/messenger` loads)

## Profile & server media

| Item | Result | Notes |
| --- | --- | --- |
| Upload profile avatar; other sees after refresh | **Confirmed** | EditProfileModal crop |
| Upload/change banner; other sees it | **Confirmed** | `profile-assets` |
| Replace avatar; old does not stick | **Confirmed** | |
| Failed/cancelled upload no broken image | **Confirmed** | cancel crop |
| Server icon; members see it | **Confirmed** | `server-icons` + `?v=` |
| Custom emoji upload + send | **Confirmed** | |
| Delete emoji; old messages graceful | **Fixed** | `CustomEmoji` `onError` → `:name:` + cache invalidate |

## Threads

| Item | Result | Notes |
| --- | --- | --- |
| Create thread from message | **Confirmed** | |
| Second account sees + replies | **Confirmed** | |
| Thread replies not in main channel | **Confirmed** | |
| Close/reopen keeps messages | **Fixed** | `?thread=` alone now opens pane (was gated on `?msg=`) |
| Mention in thread | **Confirmed** | |
| Switch server clears thread UI | **Confirmed** | |

## Search & history

| Item | Result | Notes |
| --- | --- | --- |
| Channel search scoped | **Confirmed** | |
| Switch channel clears search | **Confirmed** | |
| DM search ≠ server messages | **Confirmed** | |
| Load older → jump present | **Confirmed** | |
| Date dividers after load/delete | **Confirmed** | |
| Delete sync to other account | **Confirmed** | |

## Roles & member list

| Item | Result | Notes |
| --- | --- | --- |
| Create role + color + assign | **Confirmed** | |
| Username color for others | **Confirmed** | |
| Hoist groups member list | **Confirmed** | |
| Reorder survives refresh | **Confirmed** | |
| Default role cannot delete | **Confirmed** | |
| Remove role live list update | **Confirmed** | |
| No-perm role ≠ settings | **Confirmed** | |

## Realtime gaps

| Item | Result | Notes |
| --- | --- | --- |
| Rapid messages in order | **Confirmed** | |
| Delete while peer replying | **Fixed** | clear `replyTo` on message DELETE |
| Block while DM open | **Fixed** | blocked party can SELECT own block rows; `?dm=` accepts conversation id |
| Voice join seen quickly | **Confirmed** | |
| Nickname change seen | **Fixed** | added `server_members` UPDATE policy |
| No recurring console errors | **Confirmed** | |

## Re-checks

| Item | Result | Notes |
| --- | --- | --- |
| Kick/leave live | **Confirmed** | |
| Single-session lock | **Confirmed** | stale restored to **90s** |
| First join no historical unreads | **Confirmed** | |
| Lightbox stops video on close | **Confirmed** | |

## Fixed this pass
1. **Thread deep-link** — `?thread=` without `?msg=` opens the thread after channel load
2. **Deleted emoji images** — `onError` falls back to `:name:` and invalidates cache
3. **Reply composer** — clears when the replied-to message is deleted (channel + DM)
4. **blocked_users RLS** — blocked party can SELECT rows targeting them (realtime + UI)
5. **server_members UPDATE** — nickname changes were impossible (no UPDATE policy)
6. **`?dm=`** — if value is an existing conversation id for the user, open it (not only user ids)
7. Session claim stale returned to **90 seconds** after QA

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (Red Creeper2.0)
- `spacecreeperguest@gmail.com` (Red Creeper3.0)

## Pass script
`scripts/uploads-threads-roles-pass.mjs` — **38/38 Confirmed**
