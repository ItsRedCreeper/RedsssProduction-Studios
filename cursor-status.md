# Cursor Status

**Last updated:** 2026-12-09 (Pass 5 access-control hardening)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 5 — closed + hunt follow-ups

Pass 5 UI/visibility (`6578d7d`) and block/ignore follow-up (`1e12743`) shipped. [Pass 5 permission hunt](c0bbd54e-601a-425f-8112-a47b620a8c66) found remaining **server-side** holes — hardened in this commit.

### Access-control fixes (this batch)

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P5-S1** | Critical | `get_channel_messages` membership-only | Already gated (`VIEW_CHANNEL`) in `20261210002001` — verified live |
| **P5-S2** | Critical | Anyone could join any DM / pad a 1:1 | Insert guard trigger + tightened RLS; `openDm` / invites use `ensure_dm_conversation` |
| **P5-S3** | Critical | Any member could ban/unban/read ban list | `BAN_MEMBERS` (or owner) required |
| **P5-S4** | High | `message-attachments` world-readable | Bucket private; authenticated read; signed URLs + re-sign helper |
| **P5-S5** | High | Preview ignored synced category privacy | `preview_guest_can_view_channel` uses synced overrides; categories filtered |
| **P5-S6** | High | Voice/thread/invite SELECT membership-only | View Channel / manage gates |
| **P5-S7** | Med | Automod list / audit / emoji writes too open | Manage Server / Manage Emojis gates |
| **P5-S8** | Med | Timeout client-only | `BEFORE INSERT` on messages enforces timeout |

### Already fixed earlier in Pass 5

- Empty private categories hidden in sidebar
- Voice seat leave when channel missing / permission poll
- Unread summary hides blocked/ignored authors

### Intentional / deferred

- **Role hierarchy / “only grant what you have”** still enforced in Server Settings UI — DB trigger still open.
- **READ_MESSAGE_HISTORY** deny still not applied to history RPCs.
- **Attachment URLs** readable by any authenticated user who has the path (not anonymous); channel-scoped storage paths would be the next step.
- **has_channel_permission_for** `@everyone` Allow for non-members — separate review.
- **Games** stub; temp-password Edge Function redeploy still pending.
