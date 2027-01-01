-- Pass 36: report Invisible activity skips, and scope typing to threads.

DROP FUNCTION IF EXISTS public.set_user_activity(text, text, text, text, boolean);

CREATE FUNCTION public.set_user_activity(
  p_activity_type text,
  p_context_id text DEFAULT NULL::text,
  p_context_name text DEFAULT NULL::text,
  p_context_extra text DEFAULT NULL::text,
  p_is_public boolean DEFAULT true
)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_channel uuid;
  v_name text := p_context_name;
  v_extra text := p_context_extra;
  v_context text := p_context_id;
  v_server_name text;
  v_public boolean := COALESCE(p_is_public, true);
  v_type text := COALESCE(NULLIF(trim(p_activity_type), ''), 'other');
  v_member boolean;
  v_is_public boolean;
  v_group boolean;
  v_peer uuid;
  v_peer_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Skip activity writes while the user is Invisible (manual_status = 'offline').
  -- Return false so clients do not treat the skip as a successful publish.
  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.manual_status, '') = 'offline'
  ) THEN
    DELETE FROM public.user_activity WHERE user_id = auth.uid();
    RETURN false;
  END IF;

  IF v_type IN ('server', 'voice') THEN
    SELECT s.name, s.is_public, true
      INTO v_server_name, v_is_public, v_member
    FROM public.servers s
    WHERE s.id::text = p_context_id
      AND EXISTS (
        SELECT 1
        FROM public.server_members sm
        WHERE sm.server_id = s.id
          AND sm.user_id = auth.uid()
      );

    IF v_server_name IS NULL THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
      v_public := false;
    ELSE
      v_public := COALESCE(v_is_public, false);
      IF v_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_channel := v_extra::uuid;
        IF NOT EXISTS (
          SELECT 1
          FROM public.channels c
          WHERE c.id = v_channel
            AND c.server_id::text = p_context_id
        ) OR private.channel_hidden_from_everyone(v_channel)
          OR NOT private.has_channel_permission_for(auth.uid(), v_channel, 'VIEW_CHANNEL') THEN
          v_name := v_server_name;
          v_extra := NULL;
        END IF;
      END IF;
    END IF;
  ELSIF v_type = 'dm' THEN
    v_public := false;
    IF v_context IS NULL
       OR v_context !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NOT public.is_dm_participant(v_context::uuid) THEN
      v_name := NULL;
      v_extra := NULL;
      v_context := NULL;
    ELSE
      SELECT COALESCE(d.is_group, false) INTO v_group
      FROM public.dm_conversations d
      WHERE d.id = v_context::uuid;
      IF COALESCE(v_group, false) THEN
        v_name := 'a group DM';
        v_extra := NULL;
      ELSE
        SELECT other.user_id INTO v_peer
        FROM public.dm_participants other
        WHERE other.conversation_id = v_context::uuid
          AND other.user_id <> auth.uid()
        LIMIT 1;
        IF v_peer IS NULL OR private.users_are_blocked(auth.uid(), v_peer) THEN
          v_name := NULL;
          v_extra := NULL;
          v_context := NULL;
        ELSE
          SELECT COALESCE(username, 'Someone') INTO v_peer_name
          FROM public.profiles WHERE id = v_peer;
          v_name := v_peer_name;
          v_extra := v_peer::text;
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.user_activity (
    user_id, activity_type, context_id, context_name, context_extra, is_public_context, updated_at
  ) VALUES (
    auth.uid(), v_type, v_context, v_name, v_extra, v_public, now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    activity_type = excluded.activity_type,
    context_id = excluded.context_id,
    context_name = excluded.context_name,
    context_extra = excluded.context_extra,
    is_public_context = excluded.is_public_context,
    updated_at = now();

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_user_activity(text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_activity(text, text, text, text, boolean) TO authenticated, service_role;

ALTER TABLE public.typing_states
  ADD COLUMN IF NOT EXISTS thread_id uuid REFERENCES public.channel_threads(id) ON DELETE CASCADE;

ALTER TABLE public.typing_states
  DROP CONSTRAINT IF EXISTS typing_states_thread_requires_channel;
ALTER TABLE public.typing_states
  ADD CONSTRAINT typing_states_thread_requires_channel
  CHECK (thread_id IS NULL OR channel_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS typing_states_thread_id_idx
  ON public.typing_states (thread_id)
  WHERE thread_id IS NOT NULL;

DROP INDEX IF EXISTS public.typing_states_channel_user;
CREATE UNIQUE INDEX typing_states_channel_user
  ON public.typing_states (channel_id, user_id)
  WHERE channel_id IS NOT NULL AND thread_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS typing_states_thread_user
  ON public.typing_states (thread_id, user_id)
  WHERE thread_id IS NOT NULL;

ALTER TABLE public.typing_states REPLICA IDENTITY FULL;

DROP POLICY IF EXISTS typing_states_select ON public.typing_states;
DROP POLICY IF EXISTS "typing_states_select" ON public.typing_states;
CREATE POLICY typing_states_select
ON public.typing_states
FOR SELECT
TO authenticated
USING (
  (NOT pending_google_email_link())
  AND (NOT private.viewer_hides_author(user_id))
  AND (
    (
      channel_id IS NOT NULL
      AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
      AND (
        thread_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.channel_threads t
          WHERE t.id = typing_states.thread_id
            AND t.channel_id = typing_states.channel_id
        )
      )
    )
    OR (
      conversation_id IS NOT NULL
      AND is_dm_participant(conversation_id)
      AND (
        EXISTS (
          SELECT 1
          FROM public.dm_conversations d
          WHERE d.id = typing_states.conversation_id
            AND COALESCE(d.is_group, false) = true
        )
        OR NOT public.dm_conversation_peer_blocked_or_ignored(conversation_id)
      )
    )
  )
);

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
      AND (
        thread_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.channel_threads t
          WHERE t.id = typing_states.thread_id
            AND t.channel_id = typing_states.channel_id
        )
      )
    )
    OR (
      conversation_id IS NOT NULL
      AND thread_id IS NULL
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
