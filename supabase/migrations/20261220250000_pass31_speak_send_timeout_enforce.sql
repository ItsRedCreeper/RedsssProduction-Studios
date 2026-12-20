-- Channel typing and poll unvote ignored SEND_MESSAGES. Nickname INSERT
-- ran before timeout carryover restore, so a timed-out rejoin could set a
-- nickname. SPEAK was not enforced on voice_states flags.

DROP POLICY IF EXISTS typing_states_write_own ON public.typing_states;
CREATE POLICY typing_states_write_own
ON public.typing_states
FOR ALL
TO authenticated
USING (user_id = (SELECT auth.uid()) AND NOT pending_google_email_link())
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND NOT pending_google_email_link()
  AND (
    (
      channel_id IS NOT NULL
      AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
      AND private.has_channel_permission(channel_id, 'SEND_MESSAGES')
      AND NOT private.member_is_timed_out(
        (SELECT c.server_id FROM public.channels c WHERE c.id = channel_id),
        (SELECT auth.uid())
      )
    )
    OR (
      conversation_id IS NOT NULL
      AND public.is_dm_participant(conversation_id)
      AND (
        EXISTS (
          SELECT 1 FROM public.dm_conversations d
          WHERE d.id = conversation_id AND COALESCE(d.is_group, false)
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
      )
    )
  )
);

DROP POLICY IF EXISTS poll_votes_delete ON public.poll_votes;
CREATE POLICY poll_votes_delete
  ON public.poll_votes
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = poll_votes.message_id
        AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        AND private.has_channel_permission(m.channel_id, 'SEND_MESSAGES')
        AND NOT private.message_thread_write_locked(m.id)
    )
  );

-- Restore carryover before nickname checks. Trigger names fire alphabetically,
-- and trg_restore_* ran after trg_enforce_server_member_nickname_insert.
DROP TRIGGER IF EXISTS trg_restore_timeout_carryover ON public.server_members;
DROP TRIGGER IF EXISTS trg_apply_timeout_carryover ON public.server_members;
CREATE TRIGGER trg_apply_timeout_carryover
  BEFORE INSERT ON public.server_members
  FOR EACH ROW
  EXECUTE FUNCTION private.restore_timeout_carryover();

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_default jsonb;
BEGIN
  IF NEW.nickname IS NULL OR length(btrim(NEW.nickname)) = 0 THEN
    NEW.nickname := NULL;
    RETURN NEW;
  END IF;
  NEW.nickname := btrim(NEW.nickname);
  IF char_length(NEW.nickname) > 32 THEN
    RAISE EXCEPTION 'Nickname must be 32 characters or fewer';
  END IF;
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF (NEW.timed_out_until IS NOT NULL AND NEW.timed_out_until > now())
     OR EXISTS (
       SELECT 1
       FROM private.timeout_carryover c
       WHERE c.server_id = NEW.server_id
         AND c.user_id = NEW.user_id
         AND c.until > now()
     ) THEN
    RAISE EXCEPTION 'Cannot change nickname while timed out';
  END IF;
  -- Membership does not exist yet during INSERT, so read the default role.
  SELECT r.permissions INTO v_default
  FROM public.roles r
  WHERE r.server_id = NEW.server_id
    AND r.is_default
  LIMIT 1;
  IF NEW.user_id = v_uid AND (
    private.jsonb_flag(v_default, 'CHANGE_NICKNAME')
    OR private.jsonb_flag(v_default, 'MANAGE_NICKNAMES')
    OR private.jsonb_flag(v_default, 'ADMINISTRATOR')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Missing Change Nickname permission';
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_voice_state_speak()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.channel_id IS NULL OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT private.has_channel_permission_for(NEW.user_id, NEW.channel_id, 'SPEAK') THEN
    NEW.muted := true;
    NEW.speaking := false;
    NEW.camera_on := false;
    NEW.screen_on := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_voice_state_speak() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.enforce_voice_state_speak() TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_enforce_voice_state_speak ON public.voice_states;
CREATE TRIGGER trg_enforce_voice_state_speak
  BEFORE INSERT OR UPDATE ON public.voice_states
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_voice_state_speak();
