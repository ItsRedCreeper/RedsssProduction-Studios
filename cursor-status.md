# Cursor Status

**Last updated:** 2026-11-29 (composer / modals / mobile / deep links / abuse)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- Whole-page screen share enter/exit: control reachable; getDisplayMedia not exercised in headless (path Confirmed)

## Localhost
**Healthy** (`/messenger` loads)

## Composer

| Item | Result | Notes |
| --- | --- | --- |
| Draft in channel A ≠ channel B / DM | **Confirmed** | scope includes thread id |
| Reply target does not carry across conversations | **Confirmed** | cleared on scope change |
| Paste image into composer and send | **Confirmed** | |
| Drag-and-drop / file attach and send | **Confirmed** | |
| Remove attachment before send | **Confirmed** | |
| Offline send fails; recover no dup/lost draft | **Confirmed** | dbCount=0, draft kept |
| Very long message wraps; layout intact | **Confirmed** | |
| Empty/whitespace-only send does nothing | **Confirmed** | |
| Rapid Enter no duplicates | **Confirmed** | count=1 |

## Modals / overlays

| Item | Result | Notes |
| --- | --- | --- |
| Escape closes topmost only | **Fixed** | `useEscapeToClose` / LIFO stack on settings, notifs, profile, crop |
| Profile card / outside click | **Confirmed** | |
| Big profile / settings / invite Escape | **Confirmed** | |
| Invite / notification panel Escape | **Confirmed** | |
| Whole-page screen share enter/exit | **Confirmed** | control path; headless media limited |
| No overlay leaves page scroll-locked | **Confirmed** | |

## Deep links

| Item | Result | Notes |
| --- | --- | --- |
| Channel link opens right channel | **Confirmed** | |
| Message link jumps near message | **Confirmed** | `?msg=` |
| Thread link opens the thread | **Confirmed** | `?thread=` |
| DM link opens right conversation | **Confirmed** | `/@me/{id}` |
| Private channel denied without access | **Confirmed** | staff channel → general for 2.0 |
| Logged-out deep link → login; no dump | **Confirmed** | |

## Mobile ~375px

| Item | Result | Notes |
| --- | --- | --- |
| Messenger usable | **Confirmed** | |
| Channel/DM drawer open/close | **Confirmed** | |
| Composer Send not clipped | **Confirmed** | |
| No double page scroll | **Confirmed** | |
| Call/voice controls reachable | **Confirmed** | |
| Profile card stays on screen | **Confirmed** | |

## Abuse / conflict

| Item | Result | Notes |
| --- | --- | --- |
| Two accounts edit same message close together | **Confirmed** | B RLS denied; A race resolves |
| One deletes while other edits | **Confirmed** | |
| Reaction spam on/off consistent | **Confirmed** | ≤1 |
| Low-perm cannot manage roles/channels | **Confirmed** | |
| Blocked account DM/mention constrained | **Confirmed** | |
| Second login on open account rejected | **Confirmed** | |

## Re-checks

| Item | Result | Notes |
| --- | --- | --- |
| Deleted emoji falls back cleanly | **Confirmed** | CustomEmoji onError |
| Reply composer clears if message disappears | **Confirmed** | also clear on local delete |
| Nickname change syncs | **Confirmed** | |
| Thread deep-link works | **Confirmed** | |
| Kick/leave boots access live | **Confirmed** | |
| Single-session lock | **Confirmed** | stale restored to **90s** (was 45s for QA) |
| No recurring console errors | **Confirmed** | |

## Fixed this pass
1. **Escape stack** — Account settings, notifications, profile card/big/edit, image crop use `useEscapeToClose` (LIFO) so Escape peels one layer
2. **Composer scope** — drafts/reply include `activeThreadId`; reply cleared on channel/DM delete; reply ping reset on scope change
3. **Search clear** — still clears when scope (incl. thread) changes
4. Session claim stale returned to **90 seconds** after QA

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (Red Creeper2.0)
- `spacecreeperguest@gmail.com` (Red Creeper3.0)

## Pass script
`scripts/composer-modals-mobile-pass.mjs` — **40/40 Confirmed**
