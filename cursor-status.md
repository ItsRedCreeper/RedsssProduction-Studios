# Cursor Status

**Last updated:** 2026-11-29 (polls / pins / forwards / emoji / slowmode / membership)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- DM `forwarded_from` column does not exist — content/attachment forward works; metadata omitted by design

## Localhost
**Healthy** (`/messenger` loads)

## Polls

| Item | Result | Notes |
| --- | --- | --- |
| Create; other account sees it | **Confirmed** | |
| Vote; results update for both | **Confirmed** | |
| Change vote; counts stay correct | **Confirmed** | single-choice upsert+delete |
| Refresh; results remain correct | **Confirmed** | |
| Invalid (empty/duplicate) cannot be created | **Confirmed** | CreatePollModal |
| Private channel poll not visible | **Confirmed** | messages RLS |
| poll_votes private-channel leak | **Fixed** | SELECT/INSERT require VIEW_CHANNEL |

## Pins

| Item | Result | Notes |
| --- | --- | --- |
| Pin; other account sees it | **Confirmed** | |
| Jump from pin lands near message | **Confirmed** | `?msg=` + pin list |
| Unpin removes for both | **Confirmed** | |
| User without pin permission cannot pin | **Fixed** | trigger + UI gate; authors blocked |
| Pin list no duplicates | **Confirmed** | |
| Pinning in DM stays in that DM | **Confirmed** | |

## Forward and copy

| Item | Result | Notes |
| --- | --- | --- |
| Forward text to another channel | **Confirmed** | |
| Forward with attachment preserved | **Confirmed** | |
| Copy message link opens for other member | **Confirmed** | |
| Copy text pastes readable content | **Confirmed** | no UI chrome |
| Forward into a DM | **Confirmed** | content arrives |
| DM `forwarded_from` metadata | **Disproved** | no column; UI omits |

## Emoji and reactions

| Item | Result | Notes |
| --- | --- | --- |
| Add/remove; other account sees it | **Fixed** | @everyone missing ADD_REACTIONS |
| Rapid toggle no desync | **Confirmed** | |
| Custom server emoji in that server | **Confirmed** | created temp emoji |
| Custom emoji does not leak into unrelated DMs | **Confirmed** | DM catalog server-scoped |
| Hover tooltip shows who reacted | **Confirmed** | EmojiInfo |
| Deleted custom emoji no broken image | **Confirmed** | falls back to `:name:` |

## Slowmode and send protection

| Item | Result | Notes |
| --- | --- | --- |
| Second immediate send blocked | **Confirmed** | |
| Does not block other account | **Confirmed** | |
| Failed send does not burn timer | **Confirmed** | |
| Hammering Enter no duplicates | **Confirmed** | |
| Offline send fails clearly / retryable | **Confirmed** | |
| Poll create respects slowmode/timeout | **Fixed** | `postPoll` mirrors send guards |

## Membership edges

| Item | Result | Notes |
| --- | --- | --- |
| Ban removes access | **Confirmed** | |
| Unban; rejoin via valid path | **Confirmed** | |
| Nickname self + manager; others see | **Fixed** | @everyone missing CHANGE_NICKNAME |
| Timeout/mute blocks sends | **Confirmed** | |
| Leaving last voice seat clears | **Confirmed** | |

## Re-checks

| Item | Result | Notes |
| --- | --- | --- |
| Kick still boots live | **Confirmed** | |
| Mention notifications arrive | **Confirmed** | |
| Reply notifications arrive | **Confirmed** | |
| Single-session lock | **Confirmed** | “already in use somewhere else” |
| First join no historical unreads | **Confirmed** | prior seed path |
| Voice → DM call leaves old room | **Confirmed** | |

## Fixed this pass
1. **poll_votes RLS** — SELECT/INSERT require channel VIEW (no world-readable votes)
2. **Pin permission** — BEFORE UPDATE trigger requires MANAGE_MESSAGES/owner; UI check in `togglePin`
3. **Default @everyone perms** — DB `default_member_permissions()` aligned with client (ADD_REACTIONS, CHANGE_NICKNAME, ATTACH_FILES, EMBED_LINKS, READ_MESSAGE_HISTORY); backfilled default roles
4. **postPoll** — timeout + slowmode + timer rollback on failed insert

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
