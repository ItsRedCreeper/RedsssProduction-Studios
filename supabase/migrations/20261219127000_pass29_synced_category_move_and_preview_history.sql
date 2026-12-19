-- Pass 29: moving a synced channel adopts the destination category's access,
-- and public preview reports whether history is limited to the live window.

CREATE OR REPLACE FUNCTION public.enforce_channel_server_and_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cat_overrides jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permissions_synced, false)
       AND NEW.category_id IS NOT NULL
       AND NEW.permission_overrides IS NOT NULL
       AND NEW.permission_overrides <> '{}'::jsonb THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id;
      IF NEW.permission_overrides IS DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        NEW.permissions_synced := false;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND NEW.category_id IS DISTINCT FROM OLD.category_id
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      IF NEW.category_id IS NULL THEN
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = OLD.category_id;
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := false;
      ELSE
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = NEW.category_id;
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := true;
      END IF;
    ELSIF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND COALESCE(NEW.permissions_synced, false) IS DISTINCT FROM true
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = OLD.category_id;
      NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
      NEW.permissions_synced := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_server_preview(p_server_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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

  IF EXISTS (
    SELECT 1 FROM public.server_bans b
    WHERE b.server_id = p_server_id
      AND b.user_id = auth.uid()
      AND (b.expires_at IS NULL OR b.expires_at > now())
  ) THEN
    RETURN NULL;
  END IF;

  v_member := private.is_server_member(p_server_id);

  SELECT jsonb_build_object(
    'server', to_jsonb(v_server),
    'channels', COALESCE((
      SELECT jsonb_agg(
        (to_jsonb(c) - 'permission_overrides') || jsonb_build_object(
          'permission_overrides', '{}'::jsonb,
          'history_hidden', CASE
            WHEN COALESCE(v_member, false) THEN
              NOT private.has_channel_permission(c.id, 'READ_MESSAGE_HISTORY')
            ELSE
              private.channel_history_hidden_from_everyone(c.id)
          END
        )
        ORDER BY c.position, c.name
      )
      FROM public.channels c
      WHERE c.server_id = p_server_id
        AND (
          CASE
            WHEN COALESCE(v_member, false) THEN private.has_channel_permission(c.id, 'VIEW_CHANNEL')
            ELSE private.preview_guest_can_view_channel(c.id)
          END
        )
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
            AND (
              CASE
                WHEN COALESCE(v_member, false) THEN private.has_channel_permission(c.id, 'VIEW_CHANNEL')
                ELSE private.preview_guest_can_view_channel(c.id)
              END
            )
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
$$;
