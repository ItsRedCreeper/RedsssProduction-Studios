# Cursor Status

**Last updated:** 2026-12-09 (Pass 5)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 5 — Fresh full-site review

Pass 4 closed (`5d70e05`). Private-channel UI hide (`9ea67e1`) closed. Fresh hunt for permission leaks, access control, races, auth/call edges.

### Issues found → fixed

| ID | Severity | Where | Issue | Fix |
|---|---|---|---|---|
| **P5-A** | **Critical** | `get_channel_messages` RPC | SECURITY DEFINER only checked server membership — any member could fetch private-channel message history by channel id | Migration `20261210010000_…`: require `VIEW_CHANNEL`; applied to prod |
| **P5-B** | High | `loadChannelMessages` fallback | Permission errors fell through to table fallback (looked like empty chat); paging fallback ignored `before` | Surface view/member denials; apply `.lt(created_at)` on fallback |
| **P5-C** | High | `ChannelSidebar` categories | Empty categories still rendered → leaked private category names when all channels were View-denied | Hide sections with zero visible channels |
| **P5-D** | High | Voice sidebar / speaking | Occupants in View-denied voice channels still flowed into sidebar voice UI | `visibleVoiceStates` filtered to View-visible (+ connected) channels |
| **P5-E** | Med | Role grant/revoke realtime | Gaining View Channel did not refetch channel rows (RLS had hidden them) | `reloadRoles` also reloads channels + categories |
| **P5-F** | Med | Invite join landing | Navigated to invite `channel_id` even without View Channel | Check `user_has_channel_permission` before deep-link; else server root |
| **P5-G** | Med | Friend requests | Client ignored block relation (RLS blocked with cryptic errors) | Pre-check `are_users_blocked` + friendly accept/send errors |
| **P5-H** | Med | 1:1 calls | Mid-call **ignore** did not hang up (block already did) | Hang up when peer becomes ignored |

### Intentional / left alone

- **Server Settings** still lists all channels for Manage Channels / owner — needed to configure overrides; sidebar remains View-filtered.
- **Decorative lock icon** on private channels the viewer *can* see — Discord-like, not a leak.
- **Empty categories for managers** hidden too — privacy over showing empty private category headers; create via header / settings.
- **Games** placeholder stub — product decision.
- **READ_MESSAGE_HISTORY** not separately enforced beyond View — Discord-style history deny is still a possible follow-up.
- **voice_states RLS** remains server-member-wide; UI no longer surfaces seats for hidden channels.

### Remaining limitations

- Background speaking subscriptions may still briefly watch non-visible voice topics (no UI render).
- Cross-server `lastMessageAt` still keyed by channel ids from membership channel list; server dots for *other* servers trust `get_unread_summary` only.
- Edge Function redeploy for temp-password still pending for prod parity (from earlier passes).

### Main files touched (Pass 5)

- `supabase/migrations/20261210010000_get_channel_messages_view_channel.sql` (+ applied remote)
- `src/components/messenger/data.ts`
- `src/components/messenger/ChannelSidebar.tsx`
- `src/components/messenger/MessengerShell.tsx`
- `src/components/messenger/InviteLanding.tsx`
- `src/components/messenger/voice/CallSessionProvider.tsx`
- `src/lib/friends.ts`
- `cursor-status.md`
