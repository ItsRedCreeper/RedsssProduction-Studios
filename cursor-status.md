# Cursor Status

**Last updated:** 2026-12-02 (Active Friends removal / emoji previews / friend notifications)

## Still-unproven / watch
- Peer speaking outline under Chromium fake-mic (carryover)
- Screen share **audio** out of scope
- DM `forwarded_from` column does not exist — content/attachment forward works; metadata omitted by design

## This pass

| Item | Result | Notes |
| --- | --- | --- |
| Active Friends / Active Now section removed | **Done** | Extra sidebar aside deleted; Online tab remains |
| Edit composer shows `:name:` for custom emoji | **Done** | `displayUserFacingText` |
| Reply preview shows `:name:` | **Done** | composer + in-message reply snippet |
| Forward / pin / copy / DM preview / thread name | **Done** | same helper |
| Notification message snippets (mention/reply) | **Done** | DB strip keeps `:name:`; client also colon-formats body |
| Friend request / accept / decline / remove notifs | **Done** | real avatar + username; layout matches DM/message rows |
| Anything requested that was not on the site | **None** | All three areas already existed |

## Localhost
**Healthy** (dev server assumed; prior `/messenger` 200)

## Fixed detail
1. **FriendsPanel** — removed `Active Now` aside + `activeNowFriends`
2. **Emoji previews** — `displayUserFacingText` / `toColonEmojiText` for edit, reply, forward, pins, copy, DM sidebar preview, thread starter name; mention/reply notify RPCs convert custom emoji before stripping tags
3. **Friend notifications** — `create_notification` accepts `p_meta`; request/accept triggers + decline/remove client paths store `actor_id` / `actor_name` / `actor_avatar_url`; panel renders `UserAvatar` instead of Mail icon; copy like “Username sent you a friend request”

## Prior pass carryover (polls / pins / …)
See git history `8beed1e` for polls/pins/slowmode/membership fixes.

## Test accounts
- `redcreeper1776@gmail.com` (Red Creeper)
- `redcreepermessages1776@gmail.com` (2.0)
- `spacecreeperguest@gmail.com` (3.0)
