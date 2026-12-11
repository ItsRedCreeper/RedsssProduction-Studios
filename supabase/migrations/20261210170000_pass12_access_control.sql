-- Pass 12: keep private realtime topics private, publish call state,
-- deliver thread changes without names, and keep category permissions
-- on the channel's own server.

-- ---------------------------------------------------------------------------
-- 1) Call sessions and participants must reach other participants live.
-- ---------------------------------------------------------------------------
ALTER TABLE public.dm_call_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.dm_call_participants REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'dm_call_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_call_sessions;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'dm_call_participants'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.dm_call_participants;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Thread changes can refresh other members without exposing copied names.
--    Replica identity stays on id + server_id so DELETE payloads omit name.
-- ---------------------------------------------------------------------------
GRANT SELECT (
  id,
  channel_id,
  server_id,
  starter_message_id,
  creator_id,
  archived,
  created_at
) ON public.channel_threads TO authenticated;

REVOKE SELECT (name) ON public.channel_threads FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) A channel may only sit in a category from its own server.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_channel_category_server()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id
      AND cat.server_id = NEW.server_id
  ) THEN
    RAISE EXCEPTION 'Category must belong to the same server';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_channel_category_server() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_channel_category_server ON public.channels;
CREATE TRIGGER trg_enforce_channel_category_server
BEFORE INSERT OR UPDATE OF category_id, server_id
ON public.channels
FOR EACH ROW
EXECUTE FUNCTION public.enforce_channel_category_server();

CREATE OR REPLACE FUNCTION private.has_channel_permission_for(
  p_user_id uuid,
  p_channel_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_server_id uuid;
  v_overrides jsonb;
  base boolean;
  result boolean;
  view_result boolean;
  ov boolean;
  role_id uuid;
  any_role_deny boolean := false;
  any_role_allow boolean := false;
  any_view_deny boolean := false;
  any_view_allow boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
        AND cat.id IS NOT NULL
      THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server_id, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat
    ON cat.id = c.category_id
   AND cat.server_id = c.server_id
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN true;
  END IF;

  IF NOT private.is_server_member_for(v_server_id, p_user_id) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(v_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN true;
  END IF;

  view_result := private.has_server_permission_for(v_server_id, p_user_id, 'VIEW_CHANNEL');
  ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;
  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id AND mr.user_id = p_user_id
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, 'VIEW_CHANNEL');
    IF ov IS FALSE THEN any_view_deny := true; END IF;
    IF ov IS TRUE THEN any_view_allow := true; END IF;
  END LOOP;
  IF any_view_deny THEN view_result := false; END IF;
  IF any_view_allow THEN view_result := true; END IF;
  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, 'VIEW_CHANNEL');
  IF ov IS NOT NULL THEN
    view_result := ov;
  END IF;

  IF p_permission = 'VIEW_CHANNEL' THEN
    RETURN view_result;
  END IF;

  IF NOT view_result THEN
    RETURN false;
  END IF;

  base := private.has_server_permission_for(v_server_id, p_user_id, p_permission);
  result := base;

  ov := private.override_flag(v_overrides, '@everyone', p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  FOR role_id IN
    SELECT mr.role_id
    FROM public.member_roles mr
    JOIN public.roles r ON r.id = mr.role_id AND r.server_id = mr.server_id
    WHERE mr.server_id = v_server_id AND mr.user_id = p_user_id
    ORDER BY r.position ASC
  LOOP
    ov := private.override_flag(v_overrides, role_id::text, p_permission);
    IF ov IS FALSE THEN any_role_deny := true; END IF;
    IF ov IS TRUE THEN any_role_allow := true; END IF;
  END LOOP;
  IF any_role_deny THEN result := false; END IF;
  IF any_role_allow THEN result := true; END IF;

  ov := private.override_flag(v_overrides, 'user:' || p_user_id::text, p_permission);
  IF ov IS NOT NULL THEN
    result := ov;
  END IF;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION private.channel_hidden_from_everyone(p_channel_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server uuid;
  v_overrides jsonb;
  v_role uuid;
  v_perms jsonb;
  v_view boolean;
  v_ov boolean;
BEGIN
  SELECT
    c.server_id,
    CASE
      WHEN COALESCE(c.permissions_synced, false)
        AND c.category_id IS NOT NULL
        AND cat.id IS NOT NULL
        THEN COALESCE(cat.permission_overrides, '{}'::jsonb)
      ELSE COALESCE(c.permission_overrides, '{}'::jsonb)
    END
  INTO v_server, v_overrides
  FROM public.channels c
  LEFT JOIN public.channel_categories cat
    ON cat.id = c.category_id
   AND cat.server_id = c.server_id
  WHERE c.id = p_channel_id;

  IF v_server IS NULL THEN
    RETURN true;
  END IF;

  SELECT r.id, r.permissions INTO v_role, v_perms
  FROM public.roles r
  WHERE r.server_id = v_server AND r.is_default
  LIMIT 1;

  v_view := private.jsonb_flag(v_perms, 'VIEW_CHANNEL');
  IF v_role IS NULL THEN
    v_view := true;
  END IF;
  v_ov := private.override_flag(v_overrides, '@everyone', 'VIEW_CHANNEL');
  IF v_ov IS NOT NULL THEN
    v_view := v_ov;
  END IF;
  IF v_role IS NOT NULL THEN
    v_ov := private.override_flag(v_overrides, v_role::text, 'VIEW_CHANNEL');
    IF v_ov IS FALSE THEN
      v_view := false;
    END IF;
    IF v_ov IS TRUE THEN
      v_view := true;
    END IF;
  END IF;
  RETURN NOT COALESCE(v_view, false);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4) Public server emoji rows match storage visibility so recipients outside
--    the server can render emojis already shown in a message they can read.
--    Private server emoji rows stay member-only.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public server emojis are readable" ON public.server_emojis;
CREATE POLICY "Public server emojis are readable"
ON public.server_emojis
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id = server_emojis.server_id
      AND s.is_public = true
  )
);

-- ---------------------------------------------------------------------------
-- 5) Private broadcast topics: call inbox, call control, typing, speaking,
--    and voice roster. Public channels with the same name do not receive
--    private traffic.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.realtime_topic_uuid(p_topic text, p_prefix text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
BEGIN
  IF p_topic IS NULL OR p_prefix IS NULL THEN
    RETURN NULL;
  END IF;
  IF left(p_topic, length(p_prefix)) <> p_prefix THEN
    RETURN NULL;
  END IF;
  BEGIN
    RETURN substr(p_topic, length(p_prefix) + 1)::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
  END;
END;
$$;

CREATE OR REPLACE FUNCTION private.can_use_realtime_topic(p_topic text, p_write boolean)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_topic text := p_topic;
BEGIN
  IF v_uid IS NULL OR v_topic IS NULL THEN
    RETURN false;
  END IF;
  IF left(v_topic, 9) = 'realtime:' THEN
    v_topic := substr(v_topic, 10);
  END IF;

  IF v_topic LIKE 'call-inbox:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-inbox:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    IF NOT COALESCE(p_write, false) THEN
      RETURN v_id = v_uid;
    END IF;
    IF v_id = v_uid THEN
      RETURN true;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants me
      JOIN public.dm_participants them
        ON them.conversation_id = me.conversation_id
      WHERE me.user_id = v_uid
        AND them.user_id = v_id
    );
  END IF;

  IF v_topic LIKE 'call-ctrl:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'call-ctrl:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
    );
  END IF;

  IF v_topic LIKE 'typing:dm:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:dm:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.dm_participants p
      WHERE p.conversation_id = v_id
        AND p.user_id = v_uid
    );
  END IF;

  IF v_topic LIKE 'typing:channel:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'typing:channel:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-speaking:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-speaking:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.has_channel_permission_for(v_uid, v_id, 'VIEW_CHANNEL');
  END IF;

  IF v_topic LIKE 'voice-roster:%' THEN
    v_id := private.realtime_topic_uuid(v_topic, 'voice-roster:');
    IF v_id IS NULL THEN
      RETURN false;
    END IF;
    RETURN private.is_server_member_for(v_id, v_uid);
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION private.realtime_topic_uuid(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_use_realtime_topic(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_use_realtime_topic(text, boolean) TO authenticated;

DROP POLICY IF EXISTS "Authenticated users can receive authorized broadcasts" ON realtime.messages;
CREATE POLICY "Authenticated users can receive authorized broadcasts"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  realtime.messages.extension IN ('broadcast', 'presence')
  AND private.can_use_realtime_topic((SELECT realtime.topic()), false)
);

DROP POLICY IF EXISTS "Authenticated users can send authorized broadcasts" ON realtime.messages;
CREATE POLICY "Authenticated users can send authorized broadcasts"
ON realtime.messages
FOR INSERT
TO authenticated
WITH CHECK (
  realtime.messages.extension IN ('broadcast', 'presence')
  AND private.can_use_realtime_topic((SELECT realtime.topic()), true)
);
