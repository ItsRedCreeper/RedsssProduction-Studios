-- Pass 11: timeout moderators can update membership timeouts, nicknames stay
-- permission-checked, timed-out members cannot keep editing or reacting,
-- friend activity hides channel names the viewer cannot see, and forward
-- targets are limited to channels the caller can send in.

DROP POLICY IF EXISTS "Update nicknames" ON public.server_members;
CREATE POLICY "Update nicknames"
ON public.server_members
FOR UPDATE
TO authenticated
USING (
  (
    (SELECT auth.uid()) = user_id
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_members.server_id
          AND s.owner_id = auth.uid()
      )
      OR private.has_server_permission(server_id, 'CHANGE_NICKNAME')
    )
  )
  OR EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_members.server_id
      AND s.owner_id = auth.uid()
  )
  OR private.has_server_permission(server_id, 'MANAGE_NICKNAMES')
  OR private.has_server_permission(server_id, 'TIMEOUT_MEMBERS')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
)
WITH CHECK (
  (SELECT auth.uid()) = user_id
  OR EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = server_members.server_id
      AND s.owner_id = auth.uid()
  )
  OR private.has_server_permission(server_id, 'MANAGE_NICKNAMES')
  OR private.has_server_permission(server_id, 'TIMEOUT_MEMBERS')
  OR private.has_server_permission(server_id, 'ADMINISTRATOR')
);

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
BEGIN
  IF NEW.nickname IS NOT DISTINCT FROM OLD.nickname THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id = v_uid THEN
    IF private.has_server_permission(NEW.server_id, 'CHANGE_NICKNAME')
       OR private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
       OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Missing Change Nickname permission';
  END IF;

  IF private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
     OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Missing Manage Nicknames permission';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_member_nickname_permission ON public.server_members;
CREATE TRIGGER trg_enforce_server_member_nickname_permission
BEFORE UPDATE ON public.server_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_server_member_nickname_permission();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_message_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.server_id INTO v_server
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF private.member_is_timed_out(v_server, auth.uid()) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_message_edit ON public.messages;
CREATE TRIGGER trg_enforce_timeout_on_message_edit
BEFORE UPDATE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_message_edit();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  SELECT c.server_id INTO v_server
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = NEW.message_id;

  IF private.member_is_timed_out(v_server, NEW.user_id) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_reaction ON public.message_reactions;
CREATE TRIGGER trg_enforce_timeout_on_reaction
BEFORE INSERT ON public.message_reactions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_reaction();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_poll_vote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  SELECT c.server_id INTO v_server
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = NEW.message_id;

  IF private.member_is_timed_out(v_server, NEW.user_id) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_poll_vote ON public.poll_votes;
CREATE TRIGGER trg_enforce_timeout_on_poll_vote
BEFORE INSERT ON public.poll_votes
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_poll_vote();

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_thread_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF private.member_is_timed_out(NEW.server_id, auth.uid()) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_thread_update ON public.channel_threads;
CREATE TRIGGER trg_enforce_timeout_on_thread_update
BEFORE UPDATE ON public.channel_threads
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_thread_update();

CREATE OR REPLACE FUNCTION public.set_user_activity(
  p_activity_type text,
  p_context_id text DEFAULT NULL::text,
  p_context_name text DEFAULT NULL::text,
  p_context_extra text DEFAULT NULL::text,
  p_is_public boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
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
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_activities(p_user_ids uuid[])
RETURNS TABLE (
  user_id uuid,
  activity_type text,
  context_id text,
  context_name text,
  context_extra text,
  is_public_context boolean,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    a.user_id,
    a.activity_type,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_id
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN a.context_id
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_id
    END AS context_id,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_name
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_name
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(a.is_public_context, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id::text = a.context_id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN COALESCE(
              (SELECT s.name FROM public.servers s WHERE s.id::text = a.context_id),
              a.context_name
            )
            ELSE a.context_name
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_name
    END AS context_name,
    CASE
      WHEN a.user_id = auth.uid() THEN a.context_extra
      WHEN a.activity_type = 'dm' AND (
        a.context_extra = auth.uid()::text
        OR EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND a.context_extra IS NOT NULL
            AND (
              (f.user_id = auth.uid() AND f.friend_id::text = a.context_extra)
              OR (f.friend_id = auth.uid() AND f.user_id::text = a.context_extra)
            )
        )
      ) THEN a.context_extra
      WHEN a.activity_type IN ('server', 'voice')
        AND (
          COALESCE(a.is_public_context, false)
          OR EXISTS (
            SELECT 1
            FROM public.server_members sm
            WHERE sm.user_id = auth.uid()
              AND sm.server_id::text = a.context_id
          )
        ) THEN
          CASE
            WHEN a.context_extra ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND NOT private.has_channel_permission_for(
                auth.uid(),
                a.context_extra::uuid,
                'VIEW_CHANNEL'
              )
              AND NOT (
                COALESCE(a.is_public_context, false)
                AND NOT EXISTS (
                  SELECT 1
                  FROM public.server_members sm
                  WHERE sm.user_id = auth.uid()
                    AND sm.server_id::text = a.context_id
                )
                AND NOT private.channel_hidden_from_everyone(a.context_extra::uuid)
              )
            THEN NULL
            ELSE a.context_extra
          END
      WHEN a.activity_type IN ('server', 'voice', 'dm') THEN NULL
      ELSE a.context_extra
    END AS context_extra,
    a.is_public_context,
    a.updated_at
  FROM public.user_activity a
  WHERE auth.uid() IS NOT NULL
    AND a.user_id = ANY (COALESCE(p_user_ids, ARRAY[]::uuid[]))
    AND (
      a.user_id = auth.uid()
      OR (
        EXISTS (
          SELECT 1
          FROM public.friends f
          WHERE f.status = 'accepted'
            AND (
              (f.user_id = auth.uid() AND f.friend_id = a.user_id)
              OR (f.friend_id = auth.uid() AND f.user_id = a.user_id)
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.ignored_users iu
          WHERE (iu.ignorer_id = auth.uid() AND iu.ignored_id = a.user_id)
             OR (iu.ignorer_id = a.user_id AND iu.ignored_id = auth.uid())
        )
        AND NOT private.users_are_blocked(auth.uid(), a.user_id)
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.list_forward_channels()
RETURNS TABLE (
  id uuid,
  server_id uuid,
  name text,
  type text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.id, c.server_id, c.name, c.type
  FROM public.channels c
  WHERE auth.uid() IS NOT NULL
    AND c.type = 'text'
    AND private.has_channel_permission_for(auth.uid(), c.id, 'SEND_MESSAGES')
  ORDER BY c.name;
$$;

REVOKE ALL ON FUNCTION public.list_forward_channels() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_forward_channels() TO authenticated;
