-- Pass 12 follow-up: close timeout, roster, funding, preview, and leftover
-- write paths that still exposed or changed data the viewer should not control.

-- ---------------------------------------------------------------------------
-- 1) Timeout end times are visible to the timed-out member and to moderators.
-- ---------------------------------------------------------------------------
REVOKE SELECT (timed_out_until) ON public.server_members FROM authenticated, anon;

CREATE OR REPLACE FUNCTION public.get_server_member_timeouts(p_server_id uuid)
RETURNS TABLE (user_id uuid, timed_out_until timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT sm.user_id, sm.timed_out_until
  FROM public.server_members sm
  WHERE sm.server_id = p_server_id
    AND auth.uid() IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND (
      sm.user_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = auth.uid()
      )
      OR private.has_server_permission(p_server_id, 'TIMEOUT_MEMBERS')
      OR private.has_server_permission(p_server_id, 'MANAGE_SERVER')
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
    );
$$;

REVOKE ALL ON FUNCTION public.get_server_member_timeouts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_server_member_timeouts(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2) Timed-out members cannot delete messages, reactions, or votes, or pin.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_timeout_on_message_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server uuid;
BEGIN
  IF NEW.content IS NOT DISTINCT FROM OLD.content
     AND NEW.attachments IS NOT DISTINCT FROM OLD.attachments
     AND NEW.attachment_url IS NOT DISTINCT FROM OLD.attachment_url
     AND NEW.attachment_type IS NOT DISTINCT FROM OLD.attachment_type
     AND NEW.poll IS NOT DISTINCT FROM OLD.poll
     AND NEW.forwarded_from IS NOT DISTINCT FROM OLD.forwarded_from
     AND NEW.reply_to_id IS NOT DISTINCT FROM OLD.reply_to_id
     AND NEW.pinned IS NOT DISTINCT FROM OLD.pinned
     AND NEW.thread_id IS NOT DISTINCT FROM OLD.thread_id THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_message_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN OLD;
  END IF;
  SELECT c.server_id INTO v_server
  FROM public.channels c
  WHERE c.id = OLD.channel_id;
  IF private.member_is_timed_out(v_server, auth.uid()) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_reaction_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN OLD;
  END IF;
  SELECT c.server_id INTO v_server
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = OLD.message_id;
  IF private.member_is_timed_out(v_server, auth.uid()) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_timeout_on_poll_vote_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN OLD;
  END IF;
  SELECT c.server_id INTO v_server
  FROM public.messages m
  JOIN public.channels c ON c.id = m.channel_id
  WHERE m.id = OLD.message_id;
  IF private.member_is_timed_out(v_server, auth.uid()) THEN
    RAISE EXCEPTION 'You are timed out in this server';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_timeout_on_message_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_timeout_on_reaction_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_timeout_on_poll_vote_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_message_delete ON public.messages;
CREATE TRIGGER trg_enforce_timeout_on_message_delete
BEFORE DELETE ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_message_delete();

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_reaction_delete ON public.message_reactions;
CREATE TRIGGER trg_enforce_timeout_on_reaction_delete
BEFORE DELETE ON public.message_reactions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_reaction_delete();

DROP TRIGGER IF EXISTS trg_enforce_timeout_on_poll_vote_delete ON public.poll_votes;
CREATE TRIGGER trg_enforce_timeout_on_poll_vote_delete
BEFORE DELETE ON public.poll_votes
FOR EACH ROW
EXECUTE FUNCTION public.enforce_timeout_on_poll_vote_delete();

-- ---------------------------------------------------------------------------
-- 3) Authors can update a message only while they can still view the channel.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authors or managers can update messages" ON public.messages;
CREATE POLICY "Authors or managers can update messages"
ON public.messages
FOR UPDATE
TO authenticated
USING (
  (
    (SELECT auth.uid()) = user_id
    AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  )
  OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
)
WITH CHECK (
  (
    (SELECT auth.uid()) = user_id
    AND private.has_channel_permission(channel_id, 'VIEW_CHANNEL')
  )
  OR private.has_channel_permission(channel_id, 'MANAGE_MESSAGES')
);

-- ---------------------------------------------------------------------------
-- 4) Uploaders can replace attachment bytes only while they can still see
--    the channel or conversation those files belong to.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "message_attachments_update_own" ON storage.objects;
CREATE POLICY "message_attachments_update_own"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      AND (
        NOT EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE private.attachment_mentions(COALESCE(m.attachment_url, ''), objects.name)
             OR private.attachment_mentions(COALESCE(m.attachments::text, ''), objects.name)
        )
        OR EXISTS (
          SELECT 1
          FROM public.messages m
          WHERE (
              private.attachment_mentions(COALESCE(m.attachment_url, ''), objects.name)
              OR private.attachment_mentions(COALESCE(m.attachments::text, ''), objects.name)
            )
            AND private.has_channel_permission(m.channel_id, 'VIEW_CHANNEL')
        )
      )
    )
    OR (
      (storage.foldername(name))[1] = 'c'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND private.has_channel_permission(
        NULLIF((storage.foldername(name))[2], '')::uuid,
        'VIEW_CHANNEL'
      )
    )
    OR (
      (storage.foldername(name))[1] = 'd'
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
      AND public.is_dm_participant(
        NULLIF((storage.foldername(name))[2], '')::uuid
      )
    )
  )
)
WITH CHECK (
  bucket_id = 'message-attachments'
  AND (
    (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
    )
    OR (
      (storage.foldername(name))[1] = ANY (ARRAY['c'::text, 'd'::text])
      AND (storage.foldername(name))[3] = (SELECT auth.uid())::text
    )
  )
);

-- ---------------------------------------------------------------------------
-- 5) Public preview does not publish live member presence to non-members.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_server_preview(p_server_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_server public.servers%ROWTYPE;
  v_result jsonb;
  v_member boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_server
  FROM public.servers s
  WHERE s.id = p_server_id
    AND s.is_public = true;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_member := private.is_server_member(p_server_id);

  SELECT jsonb_build_object(
    'server', to_jsonb(v_server),
    'channels', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY c.position, c.name
      )
      FROM public.channels c
      WHERE c.server_id = p_server_id
        AND private.preview_guest_can_view_channel(c.id)
    ), '[]'::jsonb),
    'categories', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(cat) - 'permission_overrides') || jsonb_build_object('permission_overrides', '{}'::jsonb)
        ORDER BY cat.position, cat.name
      )
      FROM public.channel_categories cat
      WHERE cat.server_id = p_server_id
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.server_id = p_server_id
            AND c.category_id = cat.id
            AND private.preview_guest_can_view_channel(c.id)
        )
    ), '[]'::jsonb),
    'members', COALESCE((
      SELECT jsonb_agg(m ORDER BY m.joined_at)
      FROM (
        SELECT
          sm.user_id,
          sm.nickname,
          sm.joined_at,
          COALESCE(p.username, 'Unknown') AS username,
          p.avatar_url,
          CASE
            WHEN NOT v_member THEN 'offline'
            WHEN private.users_are_blocked(auth.uid(), sm.user_id) THEN 'offline'
            WHEN COALESCE(p.status, 'offline') IN ('online', 'idle', 'dnd') THEN p.status
            ELSE 'offline'
          END AS status
        FROM public.server_members sm
        LEFT JOIN public.profiles p ON p.id = sm.user_id
        WHERE sm.server_id = p_server_id
        ORDER BY sm.joined_at
        LIMIT 40
      ) m
    ), '[]'::jsonb),
    'member_count', (
      SELECT COUNT(*)::int
      FROM public.server_members sm
      WHERE sm.server_id = p_server_id
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6) The public funding view is not a client ledger.
-- ---------------------------------------------------------------------------
REVOKE SELECT ON public.funding_contributions_public FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7) Stale voice cleanup stays inside servers the caller belongs to.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_stale_voice_states(max_age interval DEFAULT '00:01:00'::interval)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  removed integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM public.voice_states vs
  WHERE vs.updated_at < timezone('utc', now()) - interval '60 seconds'
    AND (
      vs.user_id = auth.uid()
      OR private.is_server_member(vs.server_id)
    );
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8) Group DM participant rows stay hidden across a block.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view dm co-participants" ON public.dm_participants;
CREATE POLICY "Users can view dm co-participants"
ON public.dm_participants
FOR SELECT
TO authenticated
USING (
  public.is_dm_participant(conversation_id)
  AND (
    user_id = (SELECT auth.uid())
    OR NOT private.users_are_blocked((SELECT auth.uid()), user_id)
  )
);
