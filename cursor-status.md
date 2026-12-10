# Cursor Status

**Last updated:** 2026-12-09 (Private channel invisibility fix)

## Localhost health
**Healthy.** `/messenger` returns **200**.

## Hotfix — Private channels invisible without View Channel

Discord-like: no `VIEW_CHANNEL` ⇒ channel must not appear anywhere (no lock placeholder, no name leak).

### Fixed
| Area | Change |
|---|---|
| Data filter | `filterViewableChannels()` in `permissions.ts` (effective overrides + View Channel) |
| Sidebar / mobile chips / mentions / forward | Consume `visibleChannels` only |
| Deep links / lost access | Redirect to first visible channel; no lock “permission denied” screen |
| Header / composer / voice / activity | Names from `visibleActiveChannel` only |
| Unread server dots | Other servers from permission-gated `get_unread_summary`; active server from visible channels |
| Realtime | Live reload of `channels` + `channel_categories` so override changes hide/show immediately |
| Big profile jump | `user_has_channel_permission(VIEW_CHANNEL)` before navigating to a channel |

### Confirm
- Users **without** View Channel: private channel absent from sidebar, search mentions, header, unread, deep-link UI.
- Users **with** View Channel (or owner/admin): channel still listed; decorative lock icon OK on accessible private channels.

## Pass 4 — closed
Shipped earlier (`5d70e05`). See git history.
