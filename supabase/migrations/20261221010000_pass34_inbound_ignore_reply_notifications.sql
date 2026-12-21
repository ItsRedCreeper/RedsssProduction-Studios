-- 1:1 reply notifications must hide after either-side ignore, matching inbox
-- and unread. Mention/reply visibility used to return before the actor check.

CREATE OR REPLACE FUNCTION private.notification_still_visible(n notifications)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $$
DECLARE
  message_id uuid;
  actor_id uuid;
  conversation_id uuid;
BEGIN
  IF n.type IN ('mention', 'reply')
     OR coalesce(n.meta ->> 'message_id', '') <> '' THEN
    IF coalesce(n.meta ->> 'message_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    message_id := (n.meta ->> 'message_id')::uuid;
    IF coalesce(n.meta ->> 'conversation_id', '') <> '' THEN
      IF n.meta ->> 'conversation_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN false;
      END IF;
      conversation_id := (n.meta ->> 'conversation_id')::uuid;
      RETURN EXISTS (
        SELECT 1
        FROM public.dm_messages m
        JOIN public.dm_participants p
          ON p.conversation_id = m.conversation_id
         AND p.user_id = n.user_id
         AND COALESCE(p.hidden, false) = false
        WHERE m.id = message_id
          AND m.conversation_id = conversation_id
          AND NOT private.users_are_blocked(n.user_id, m.user_id)
          AND NOT private.users_are_ignored(n.user_id, m.user_id)
      );
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.channels c ON c.id = m.channel_id
      JOIN public.server_members sm
        ON sm.server_id = c.server_id
       AND sm.user_id = n.user_id
      WHERE m.id = message_id
        AND m.created_at >= sm.joined_at
    );
  END IF;

  IF n.type = 'friend_request' THEN
    IF coalesce(n.meta ->> 'actor_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    actor_id := (n.meta ->> 'actor_id')::uuid;
    RETURN EXISTS (
      SELECT 1
      FROM public.friends f
      WHERE f.status = 'pending'
        AND f.user_id = actor_id
        AND f.friend_id = n.user_id
    );
  END IF;

  IF coalesce(n.meta ->> 'actor_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    actor_id := (n.meta ->> 'actor_id')::uuid;
    IF private.users_are_blocked(n.user_id, actor_id)
       OR private.users_are_ignored(n.user_id, actor_id) THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_ignore_side_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  DELETE FROM public.blocked_users
  WHERE blocker_id = NEW.ignorer_id
    AND blocked_id = NEW.ignored_id;

  DELETE FROM public.friends
  WHERE status = 'pending'
    AND (
      (user_id = NEW.ignorer_id AND friend_id = NEW.ignored_id)
      OR (user_id = NEW.ignored_id AND friend_id = NEW.ignorer_id)
    );

  DELETE FROM public.notifications n
  WHERE n.type IN ('friend_request', 'friend_accepted', 'friend_declined', 'friend_removed')
    AND (
      (n.user_id = NEW.ignorer_id AND n.meta->>'actor_id' = NEW.ignored_id::text)
      OR (n.user_id = NEW.ignored_id AND n.meta->>'actor_id' = NEW.ignorer_id::text)
    );

  DELETE FROM public.notifications n
  WHERE n.type IN ('mention', 'reply')
    AND n.meta->>'conversation_id' IS NOT NULL
    AND (
      (n.user_id = NEW.ignorer_id AND n.meta->>'actor_id' = NEW.ignored_id::text)
      OR (n.user_id = NEW.ignored_id AND n.meta->>'actor_id' = NEW.ignorer_id::text)
    )
    AND EXISTS (
      SELECT 1
      FROM public.dm_conversations d
      WHERE d.id::text = n.meta->>'conversation_id'
        AND COALESCE(d.is_group, false) = false
    );

  RETURN NEW;
END;
$$;
