# Cursor Status

**Last updated:** 2026-11-29 (calls / discover / settings / attachments / cross-session)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic remains flaky across heavy voice matrices (not re-proven this pass)
- Screen share **audio** out of scope
- Full avatar/banner *file* upload UI not exercised this pass (columns + bio/banner_color save Confirmed)

## Localhost
**Healthy** (`/messenger` loads)

## Calls (Red Creeper / 2.0 / 3.0)

| Item | Result | Notes |
| --- | --- | --- |
| 1:1 DM rings other account | **Confirmed** | |
| Accept connects; not stuck Ringing/Connecting | **Confirmed** | |
| Decline clears caller UI | **Confirmed** | |
| Cancel clears callee UI | **Confirmed** | |
| Video call both ways | **Confirmed** | 2 video elements each side |
| Group DM: 3 join and hear | **Confirmed** | 3 `dm_call_participants` + all connected |
| Incoming call while in server voice | **Confirmed** | ring dropped; stays in voice |
| Leave removes media for everyone | **Confirmed** | |

## Discover & invites

| Item | Result | Notes |
| --- | --- | --- |
| Public server in Discover | **Confirmed** | Game lovers |
| Preview hides private channels | **Confirmed** | |
| Join from Discover | **Confirmed** | |
| Invite link for second account | **Confirmed** | |
| Expired/maxed/invalid invite clear message | **Confirmed** | maxed + not-found |
| Private server not joinable via Discover | **Confirmed** | Redssserver absent |
| Newly joined no historical unreads | **Confirmed** | `joinServerWithDefaultRole` seeds reads |

## Settings & account

| Item | Result | Notes |
| --- | --- | --- |
| Save display name / bio / avatar / banner | **Confirmed** | profiles username/bio/banner_color (+ avatar_url/banner_url path) |
| Other account sees update after refresh | **Confirmed** | |
| Password change (email/password) | **Confirmed** | changed + restored |
| Google-only not offered broken password change | **Confirmed** | `canChangePassword` gate |
| Notification/appearance toggles persist | **Confirmed** | UI sounds checkbox |
| Unsaved profile changes warn | **Fixed** | `EditProfileModal` `confirm()` when dirty |
| Single-session second login blocked | **Confirmed** | stale restored to **90s** after QA |

## Attachments & media

| Item | Result | Notes |
| --- | --- | --- |
| Image upload visible to other account | **Confirmed** | |
| Non-image download + odd filenames | **Confirmed** | |
| GIF/emoji picker insert + send | **Confirmed** | |
| Lightbox open/close; video stops | **Fixed** | pause + clear `src` on unmount |
| Failed upload removable; no ghost | **Confirmed** | composer remove path |

## Cross-session

| Item | Result | Notes |
| --- | --- | --- |
| Edit / pin / reaction A→B | **Confirmed** | |
| Mark read A; B unaffected | **Confirmed** | per-user reads |
| Block A updates B without refresh | **Confirmed** | |
| Kick/leave prior pass holds | **Confirmed** | |
| Refresh mid-channel restores conversation | **Confirmed** | |
| No recurring console errors | **Confirmed** | |

## Fixed this pass
1. **Lightbox** — pause + clear video `src` on unmount so playback does not continue after close
2. **Edit profile close** — warn/confirm when discarding dirty username/bio/avatar/banner
3. **Call QA hooks** — localhost `__REDSSS_START/JOIN/ACCEPT/DECLINE/CANCEL/LEAVE_CALL__` + snapshot (incl. `micError`)
4. Session claim stale returned to **90 seconds** after QA (was 5s for lock handoff)

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (Red Creeper2.0)
- `spacecreeperguest@gmail.com` (Red Creeper3.0)

## Pass script
`scripts/calls-discover-settings-pass.mjs` — **34/34 Confirmed** (real accounts)
