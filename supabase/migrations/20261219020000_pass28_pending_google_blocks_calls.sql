-- Pass 28: a pending Google↔email link must not keep a usable data session,
-- direct block inserts must tear down shared voice/1:1 calls, and a missed-call
-- timeout must not delete an answered call. Preview messages also return the
-- attachments payload so public preview can render media the channel allows.

CREATE OR REPLACE FUNCTION public.confirm_google_email_link()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Confirmation is only valid while this session is actually waiting on the
  -- Google↔email prompt. A signed-in client must not pre-confirm a later link.
  IF NOT public.pending_google_email_link() THEN
    RAISE EXCEPTION 'No pending Google link';
  END IF;

  INSERT INTO public.google_link_confirmations (user_id, confirmed_at)
  VALUES (uid, now())
  ON CONFLICT (user_id) DO UPDATE
    SET confirmed_at = EXCLUDED.confirmed_at;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_google_email_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_google_email_link() TO authenticated;

-- Restrictive lock: pending sessions keep only their own profile row so the
-- OAuth callback can upsert identity. Every other app table stays closed until
-- confirm_google_email_link succeeds.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'account_active_sessions',
    'blocked_users',
    'channel_categories',
    'channel_threads',
    'channels',
    'dm_call_participants',
    'dm_call_sessions',
    'dm_conversations',
    'dm_message_reactions',
    'dm_messages',
    'dm_participants',
    'friend_favorites',
    'friend_nicknames',
    'friend_notes',
    'friends',
    'funding_contributions',
    'funding_goals',
    'ignored_users',
    'invites',
    'member_roles',
    'message_reactions',
    'messages',
    'notifications',
    'poll_votes',
    'report_attachments',
    'report_comments',
    'report_votes',
    'reports',
    'roles',
    'server_audit_log',
    'server_automod_rules',
    'server_bans',
    'server_emojis',
    'server_friend_invites',
    'server_members',
    'server_stickers',
    'servers',
    'user_activity',
    'user_channel_reads',
    'user_dm_reads',
    'voice_states'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS pass28_pending_google_lock ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY pass28_pending_google_lock ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.pending_google_email_link()) WITH CHECK (NOT public.pending_google_email_link())',
      t
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS pass28_pending_google_lock ON public.profiles;
CREATE POLICY pass28_pending_google_lock
  ON public.profiles
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR NOT public.pending_google_email_link()
  )
  WITH CHECK (
    id = (SELECT auth.uid())
    OR NOT public.pending_google_email_link()
  );

DROP POLICY IF EXISTS pass28_pending_google_storage ON storage.objects;
CREATE POLICY pass28_pending_google_storage
  ON storage.objects
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (NOT public.pending_google_email_link())
  WITH CHECK (NOT public.pending_google_email_link());

DROP POLICY IF EXISTS "Authenticated users can receive authorized broadcasts" ON realtime.messages;
CREATE POLICY "Authenticated users can receive authorized broadcasts"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    extension = ANY (ARRAY['broadcast'::text, 'presence'::text])
    AND private.can_use_realtime_topic((SELECT realtime.topic()), false)
    AND NOT public.pending_google_email_link()
  );

DROP POLICY IF EXISTS "Authenticated users can send authorized broadcasts" ON realtime.messages;
CREATE POLICY "Authenticated users can send authorized broadcasts"
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    extension = ANY (ARRAY['broadcast'::text, 'presence'::text])
    AND private.can_use_realtime_topic((SELECT realtime.topic()), true)
    AND NOT public.pending_google_email_link()
  );

-- PostgREST pre-request covers SECURITY DEFINER RPCs, which bypass RLS.
CREATE OR REPLACE FUNCTION private.enforce_confirmed_google_link()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  path text := coalesce(current_setting('request.path', true), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  IF NOT public.pending_google_email_link() THEN
    RETURN;
  END IF;

  -- Confirm / cancel / session bookkeeping and the callback profile upsert.
  IF path LIKE '%/rpc/pending_google_email_link'
     OR path LIKE '%/rpc/confirm_google_email_link'
     OR path LIKE '%/rpc/consume_google_link_intent'
     OR path LIKE '%/rpc/claim_account_session'
     OR path LIKE '%/rpc/release_account_session'
     OR path LIKE '%/rpc/heartbeat_account_session'
     OR path LIKE '%/profiles'
     OR path LIKE '%/profiles?%'
  THEN
    RETURN;
  END IF;

  RAISE EXCEPTION 'Confirm Google account link first'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_confirmed_google_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.enforce_confirmed_google_link() TO authenticator, postgres, service_role;

DO $$
BEGIN
  EXECUTE 'ALTER ROLE authenticator SET pgrst.db_pre_request = ''private.enforce_confirmed_google_link''';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not set pgrst.db_pre_request; RLS lock still applies to tables';
END $$;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';

-- Direct blocked_users inserts skipped block_user teardown.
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

DROP TRIGGER IF EXISTS trg_enforce_block_side_effects ON public.blocked_users;
CREATE TRIGGER trg_enforce_block_side_effects
  AFTER INSERT ON public.blocked_users
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_block_side_effects();

CREATE OR REPLACE FUNCTION public.insert_missed_call_dm(
  p_conversation_id uuid,
  p_content text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_group boolean;
  v_kind text;
  v_duration text;
  v_duration_int integer;
  v_caller text;
  v_peer text;
  v_peer_id uuid;
  v_content text;
  v_session_created timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_content IS NULL
     OR (
       p_content NOT LIKE '[[missed_call]]|%'
       AND p_content NOT LIKE '__missed_call__|%'
     ) THEN
    RAISE EXCEPTION 'invalid missed call payload';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.dm_participants dp
    WHERE dp.conversation_id = p_conversation_id
      AND dp.user_id = v_uid
      AND COALESCE(dp.hidden, false) = false
  ) THEN
    RAISE EXCEPTION 'not a participant';
  END IF;

  SELECT COALESCE(d.is_group, false) INTO v_group
  FROM public.dm_conversations d
  WHERE d.id = p_conversation_id;

  IF COALESCE(v_group, false) THEN
    RAISE EXCEPTION 'missed call is 1:1 only';
  END IF;

  IF public.dm_conversation_peer_blocked_or_ignored(p_conversation_id) THEN
    RAISE EXCEPTION 'blocked';
  END IF;

  SELECT s.created_at INTO v_session_created
  FROM public.dm_call_sessions s
  WHERE s.conversation_id = p_conversation_id
    AND s.started_by = v_uid
    AND s.created_at > timezone('utc', now()) - interval '2 minutes'
  FOR UPDATE;

  IF v_session_created IS NULL THEN
    RAISE EXCEPTION 'no recent call session';
  END IF;

  -- The callee answered. Do not write a missed-call row or wipe the live seats.
  IF EXISTS (
    SELECT 1
    FROM public.dm_call_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id <> v_uid
  ) THEN
    RAISE EXCEPTION 'call already answered';
  END IF;

  v_kind := split_part(p_content, '|', 2);
  IF v_kind IS DISTINCT FROM 'video' THEN
    v_kind := 'voice';
  END IF;
  v_duration := split_part(p_content, '|', 5);
  IF v_duration !~ '^[0-9]+$' THEN
    v_duration := '30';
  END IF;
  v_duration_int := LEAST(GREATEST(v_duration::integer, 1), 300);
  v_duration := v_duration_int::text;

  SELECT COALESCE(username, 'Someone') INTO v_caller
  FROM public.profiles WHERE id = v_uid;

  SELECT other.user_id INTO v_peer_id
  FROM public.dm_participants other
  WHERE other.conversation_id = p_conversation_id
    AND other.user_id <> v_uid
  ORDER BY other.user_id
  LIMIT 1;

  SELECT COALESCE(username, 'Someone') INTO v_peer
  FROM public.profiles WHERE id = v_peer_id;

  v_content := '[[missed_call]]|' || v_kind || '|'
    || replace(COALESCE(v_caller, 'Someone'), '|', '') || '|'
    || replace(COALESCE(v_peer, 'Someone'), '|', '') || '|'
    || v_duration;

  PERFORM set_config('app.system_message', '1', true);
  INSERT INTO public.dm_messages (
    conversation_id, user_id, content, is_system, pinned
  ) VALUES (
    p_conversation_id, v_uid, v_content, true, false
  )
  RETURNING id INTO v_id;

  DELETE FROM public.dm_call_participants
  WHERE conversation_id = p_conversation_id;
  DELETE FROM public.dm_call_sessions
  WHERE conversation_id = p_conversation_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.insert_missed_call_dm(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.insert_missed_call_dm(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_channel_messages(
  p_channel_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamp with time zone DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_limit integer;
  v_rows jsonb;
  v_member boolean;
  v_can_history boolean;
  v_server_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = p_channel_id;

  IF v_server_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server_id
      AND b.user_id = auth.uid()
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN '[]'::jsonb;
  END IF;

  v_member := private.is_server_member(v_server_id);

  IF COALESCE(v_member, false) THEN
    IF NOT private.has_channel_permission(p_channel_id, 'VIEW_CHANNEL') THEN
      RETURN '[]'::jsonb;
    END IF;
    v_can_history := private.has_channel_permission(p_channel_id, 'READ_MESSAGE_HISTORY');
  ELSE
    IF NOT private.preview_guest_can_view_channel(p_channel_id) THEN
      RETURN '[]'::jsonb;
    END IF;
    v_can_history := NOT private.channel_history_hidden_from_everyone(p_channel_id);
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);

  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      m.id,
      m.channel_id,
      m.user_id,
      m.content,
      m.created_at,
      m.reply_to_id,
      m.pinned,
      m.edited_at,
      m.attachment_url,
      m.attachment_type,
      m.attachments,
      jsonb_build_object(
        'id', p.id,
        'username', COALESCE(p.username, 'Unknown'),
        'avatar_url', p.avatar_url,
        'status', CASE
          WHEN NOT COALESCE(v_member, false) THEN 'offline'
          WHEN private.users_are_blocked(auth.uid(), m.user_id) THEN 'offline'
          WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd')
            AND COALESCE(p.manual_status, '') <> 'offline' THEN p.status
          ELSE 'offline'
        END
      ) AS profiles
    FROM public.messages m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE m.channel_id = p_channel_id
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (v_can_history OR m.created_at >= now() - interval '1 minute')
      AND (p_before IS NULL OR m.created_at < p_before)
    ORDER BY m.created_at DESC
    LIMIT v_limit
  ) r;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_public_channel_messages(uuid, integer, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_preview_message_attachment(p_path text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_parts text[];
  v_channel uuid;
  v_author uuid;
  v_server uuid;
  v_member boolean;
BEGIN
  IF auth.uid() IS NULL OR p_path IS NULL OR position('..' IN p_path) > 0 THEN
    RETURN false;
  END IF;

  v_parts := storage.foldername(p_path);
  IF v_parts IS NULL OR array_length(v_parts, 1) < 3 THEN
    RETURN false;
  END IF;
  IF v_parts[1] IS DISTINCT FROM 'c' THEN
    RETURN false;
  END IF;
  IF v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_parts[3] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  v_channel := v_parts[2]::uuid;
  v_author := v_parts[3]::uuid;

  SELECT c.server_id INTO v_server
  FROM public.channels c
  WHERE c.id = v_channel;
  IF v_server IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = v_server
      AND b.user_id = auth.uid()
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN false;
  END IF;

  IF private.viewer_hides_author(v_author) THEN
    RETURN false;
  END IF;

  v_member := private.is_server_member(v_server);
  IF COALESCE(v_member, false) THEN
    IF NOT private.has_channel_permission(v_channel, 'VIEW_CHANNEL') THEN
      RETURN false;
    END IF;
  ELSIF NOT private.preview_guest_can_view_channel(v_channel) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.channel_id = v_channel
      AND m.thread_id IS NULL
      AND NOT private.viewer_hides_author(m.user_id)
      AND (
        private.attachment_mentions(COALESCE(m.attachment_url, ''), p_path)
        OR private.attachment_mentions(COALESCE(m.attachments::text, ''), p_path)
      )
      AND (
        CASE
          WHEN COALESCE(v_member, false) THEN
            private.has_channel_permission(v_channel, 'READ_MESSAGE_HISTORY')
            OR m.created_at >= now() - interval '1 minute'
          ELSE
            (NOT private.channel_history_hidden_from_everyone(v_channel))
            OR m.created_at >= now() - interval '1 minute'
        END
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_preview_message_attachment(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_preview_message_attachment(text) TO authenticated;
