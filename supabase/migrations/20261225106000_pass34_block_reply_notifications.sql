-- Block hid 1:1 reply notifications while the block existed, but unblock
-- made those same unread rows visible again. Delete them on block, matching
-- ignore cleanup.

CREATE OR REPLACE FUNCTION private.enforce_block_side_effects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  DELETE FROM public.ignored_users
  WHERE ignorer_id = NEW.blocker_id
    AND ignored_id = NEW.blocked_id;

  DELETE FROM public.friends
  WHERE (user_id = NEW.blocker_id AND friend_id = NEW.blocked_id)
     OR (user_id = NEW.blocked_id AND friend_id = NEW.blocker_id);

  DELETE FROM public.notifications n
  WHERE n.type IN ('friend_request', 'friend_accepted', 'friend_declined', 'friend_removed')
    AND (
      (n.user_id = NEW.blocker_id AND n.meta->>'actor_id' = NEW.blocked_id::text)
      OR (n.user_id = NEW.blocked_id AND n.meta->>'actor_id' = NEW.blocker_id::text)
    );

  DELETE FROM public.notifications n
  WHERE n.type IN ('mention', 'reply')
    AND n.meta->>'conversation_id' IS NOT NULL
    AND (
      (n.user_id = NEW.blocker_id AND n.meta->>'actor_id' = NEW.blocked_id::text)
      OR (n.user_id = NEW.blocked_id AND n.meta->>'actor_id' = NEW.blocker_id::text)
    )
    AND EXISTS (
      SELECT 1
      FROM public.dm_conversations d
      WHERE d.id::text = n.meta->>'conversation_id'
        AND COALESCE(d.is_group, false) = false
    );

  DELETE FROM public.voice_states
  WHERE user_id IN (NEW.blocker_id, NEW.blocked_id)
    AND channel_id IN (
      SELECT vs1.channel_id
      FROM public.voice_states vs1
      JOIN public.voice_states vs2
        ON vs1.channel_id = vs2.channel_id
      WHERE vs1.user_id = NEW.blocker_id
        AND vs2.user_id = NEW.blocked_id
    );

  DELETE FROM public.dm_call_participants cp
  WHERE cp.conversation_id IN (
    SELECT d.id
    FROM public.dm_conversations d
    JOIN public.dm_participants a
      ON a.conversation_id = d.id AND a.user_id = NEW.blocker_id
    JOIN public.dm_participants b
      ON b.conversation_id = d.id AND b.user_id = NEW.blocked_id
    WHERE COALESCE(d.is_group, false) = false
  );

  DELETE FROM public.dm_call_sessions s
  WHERE s.conversation_id IN (
    SELECT d.id
    FROM public.dm_conversations d
    JOIN public.dm_participants a
      ON a.conversation_id = d.id AND a.user_id = NEW.blocker_id
    JOIN public.dm_participants b
      ON b.conversation_id = d.id AND b.user_id = NEW.blocked_id
    WHERE COALESCE(d.is_group, false) = false
  );

  RETURN NEW;
END;
$$;
