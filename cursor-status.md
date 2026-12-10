# Cursor Status

**Last updated:** 2026-12-09 (Pass 6 permission follow-up)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 6 — closed
- Core: `6f8c997` (storage ACL, friends, membership, calls, hierarchy position, READ_MESSAGE_HISTORY)
- Race/fail-open: `b9c0377` (block lists, join/restore, ignore composer, preview Loading)

## Pass 6 permission follow-up — closed

Hunt after Pass 5/6 found remaining DB holes. Migration `20261210070000_pass6_permission_followup`.

### Already fixed earlier in Pass 6 (not re-opened)
- `server-icons` / `server-emojis` write ACL
- Non-member `@everyone` Allow in `has_channel_permission_for`
- Role **position** hierarchy triggers
- `get_channel_messages` READ_MESSAGE_HISTORY
- Thread deep-link visible-channel gate

### Newly fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P6P-1** | Critical | Self-clear `timed_out_until` via nickname UPDATE | BEFORE UPDATE trigger; only TIMEOUT_MEMBERS/owner above target |
| **P6P-2** | Critical | MANAGE_ROLES could grant ADMINISTRATOR / any bit | Hierarchy trigger rejects permission bits actor lacks |
| **P6P-3** | Critical | Assign roles to higher members | member_roles requires target below actor |
| **P6P-4** | Critical | Any auth could list/sign whole `message-attachments` | Scoped SELECT; new uploads `c/{channel}/…` / `d/{convo}/…`; 1h signed URLs |
| **P6P-5** | High | Timeout skipped reactions/polls/voice | Triggers + LiveKit token rejects live timeout |
| **P6P-6** | High | AutoMod client-only | BEFORE INSERT/UPDATE trigger; MANAGE_SERVER can write rules |
| **P6P-7** | High | Authors could move messages / foreign thread_id | Immutable channel/author/kind; thread must match channel |
| **P6P-8** | High | Threads insert without VIEW/SEND | RLS + immutable channel/server on update |

### Intentional / deferred
- **Preview history** (`get_public_channel_messages`) still returns scrollback for guests who pass preview VIEW — intentional for public preview UX
- **Legacy attachment paths** (`{userId}/…`) only re-signable by owner; year-long signed URLs already in messages keep working until expiry
- **Kick/ban hierarchy** still mostly UI + existing bans RLS; role assign hierarchy is DB-enforced
- **Poll option_index / invite pause / audit log server-write / stickers_delete** — medium; not in this batch
- **Google link confirm architecture** still cookie-based
- **LiveKit SPEAK mid-call JWT** still needs rejoin
