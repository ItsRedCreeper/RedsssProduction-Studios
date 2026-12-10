# Cursor Status

**Last updated:** 2026-12-09 (Pass 7 access-control + roster races)

## Localhost health
**Healthy.** `/`, `/messenger`, `/games`, `/reports`, `/funding`, `/login` → **200**.

## Pass 7 — closed

Fresh hunt after Pass 6 (`6f8c997` / `bec946a` / `b9c0377`). Migrations `20261210080000_pass7_access_control` + `20261210080100_pass7_dm_last_messages_block`.

### Issues found and fixed

| ID | Severity | Issue | Fix |
|---|---|---|---|
| **P7-1** | Critical | `server_members` UPDATE could move `server_id` onto private/banned servers | Freeze `server_id` / `user_id` / `joined_at` / `role_id` |
| **P7-2** | Critical | `dm_participants` UPDATE could retarget `conversation_id` | Freeze conversation/user keys |
| **P7-3** | Critical | `create_notification` callable by anon; forgeable | Revoke anon; require actor_id = caller |
| **P7-4** | Critical | Funding RPCs + email→uid oracle callable by clients | Revoke from anon/authenticated; service_role only |
| **P7-5** | High | Friend INSERT with `status=accepted` | Policy + trigger force `pending` |
| **P7-6** | High | `user_activity` world-readable (DM/server ids) | SELECT self or accepted friends only |
| **P7-7** | High | Kick/ban ignored role hierarchy | BEFORE DELETE/INSERT hierarchy triggers |
| **P7-8** | High | Manage Messages could rewrite others’ content | Author-only content/attachment edits |
| **P7-9** | High | Anyone could forge `is_system` channel lines | Require Manage Messages (or owner) |
| **P7-10** | High | Reply parent leaked other channels via RPC | Same-channel reply trigger + RPC join |
| **P7-11** | High | `READ_MESSAGE_HISTORY` only on RPC | Messages SELECT needs history or 60s live window |
| **P7-12** | High | `cleanup_stale_voice_states` wiped roster with `0s` | Hardcoded 60s; revoke anon |
| **P7-13** | High | Group/1:1 DM adds ignored blocks | Insert guard + DM message SELECT filters |
| **P7-14** | High | Legacy `{uid}/` attachment upload skipped ATTACH_FILES | Drop legacy insert path; require scoped path |
| **P7-15** | High | `profile_tags` client-writable + funder RPC open | Immutable tags; grant RPC service_role + bypass |
| **P7-16** | High | Channel overwrites could grant missing bits | Subset trigger on channel/category overrides |
| **P7-17** | Med | Poll votes unbounded / multi without flag | Bounds + single-choice cleanup trigger |
| **P7-18** | High | Voice roster resurrected leavers | Tombstone + `updated_at` ordering + reconcile |
| **P7-19** | Med | New member stuck with empty `roleIds` | Fetch `member_roles` on membership INSERT |
| **P7-20** | High | Legacy `server_members.role_id` inflated hierarchy UI | Drive `roleIds` from `member_roles` only |

### Intentional / left alone
- **Preview guest history** still returns scrollback via `get_public_channel_messages` (public preview UX)
- **Google link confirm** still cookie + RPC window (auth redesign)
- **LiveKit SPEAK mid-call JWT** still needs rejoin
- **Audit log client insert / sticker delete / invite pause insert / mention RPC content check** — medium; not in this batch
- **Reports owner username check** — deferred (fixed owner id migration needs product decision)
- **Inbound-block sidebar hide** for 1:1 relies on DM RLS + empty last-message RPC (timeline already gated); no separate inbound-block store yet

### Remaining limitations
- Mentions `@everyone` still primarily client-gated in composer; server notify RPC hardening deferred
- Audit rows remain client-written for managers
- Year-long legacy attachment signed URLs remain valid until expiry
