-- Match category / Reset to category rewrites channel overwrites, so it
-- needs Manage Permissions as well as Manage Channel.
CREATE OR REPLACE FUNCTION private.enforce_channel_manage_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_overrides_changed boolean;
  v_settings_changed boolean;
  v_category_sync boolean := false;
  v_cat_overrides jsonb;
BEGIN
  IF v_uid IS NULL OR current_setting('app.category_materialize', true) = '1' THEN
    RETURN NEW;
  END IF;
  -- FK ON DELETE SET NULL after a category row is gone is not a manage write.
  IF TG_OP = 'UPDATE'
     AND NEW.category_id IS NULL
     AND OLD.category_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.channel_categories cat WHERE cat.id = OLD.category_id
     ) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.permissions_synced, false) AND NEW.category_id IS NOT NULL THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id
        AND cat.server_id = NEW.server_id;
      IF COALESCE(NEW.permission_overrides, '{}'::jsonb)
         IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        RETURN NEW;
      END IF;
    END IF;
    IF COALESCE(NEW.permission_overrides, '{}'::jsonb) IS DISTINCT FROM '{}'::jsonb
       AND NOT private.has_server_permission(NEW.server_id, 'MANAGE_ROLES') THEN
      RAISE EXCEPTION 'Missing Manage Permissions for this channel';
    END IF;
    RETURN NEW;
  END IF;

  v_overrides_changed :=
    NEW.permission_overrides IS DISTINCT FROM OLD.permission_overrides
    OR NEW.permissions_synced IS DISTINCT FROM OLD.permissions_synced;
  v_settings_changed :=
    NEW.name IS DISTINCT FROM OLD.name
    OR NEW.topic IS DISTINCT FROM OLD.topic
    OR NEW.slowmode_seconds IS DISTINCT FROM OLD.slowmode_seconds
    OR NEW.nsfw IS DISTINCT FROM OLD.nsfw
    OR NEW.category_id IS DISTINCT FROM OLD.category_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.type IS DISTINCT FROM OLD.type;

  IF v_overrides_changed
     AND COALESCE(NEW.permissions_synced, false)
     AND NEW.category_id IS NOT NULL THEN
    SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
    FROM public.channel_categories cat
    WHERE cat.id = NEW.category_id;
    v_category_sync :=
      COALESCE(NEW.permission_overrides, '{}'::jsonb)
      IS NOT DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb);
  END IF;

  IF v_overrides_changed
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF v_settings_changed
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$$;

-- Channel invites must die with the channel. SET NULL turned them into
-- unscoped server join links.
ALTER TABLE public.invites
  DROP CONSTRAINT IF EXISTS invites_channel_id_fkey;
ALTER TABLE public.invites
  ADD CONSTRAINT invites_channel_id_fkey
  FOREIGN KEY (channel_id) REFERENCES public.channels(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS invites_channel_id_idx
  ON public.invites (channel_id);

-- Category overwrite maps can describe hidden sibling channels. Members who
-- can view any child could previously SELECT the full category row.
REVOKE SELECT ON TABLE public.channel_categories FROM anon, authenticated;
GRANT SELECT (id, server_id, name, position, created_at)
  ON TABLE public.channel_categories TO anon, authenticated;

ALTER PUBLICATION supabase_realtime DROP TABLE public.channel_categories;
ALTER PUBLICATION supabase_realtime
  ADD TABLE public.channel_categories (id, server_id, name, position, created_at);

CREATE OR REPLACE FUNCTION public.list_readable_category_overrides(p_server_id uuid)
RETURNS TABLE(id uuid, permission_overrides jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT cat.id, COALESCE(cat.permission_overrides, '{}'::jsonb)
  FROM public.channel_categories cat
  WHERE cat.server_id = p_server_id
    AND cat.id = ANY (public.list_fully_manageable_category_ids(p_server_id));
$$;

REVOKE ALL ON FUNCTION public.list_readable_category_overrides(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_readable_category_overrides(uuid) TO authenticated;
