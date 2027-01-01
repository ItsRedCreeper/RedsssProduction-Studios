-- Same-category UPDATE could mark a channel synced, or rewrite its stored
-- map, without copying the live category overwrites. SQL then used the
-- category rules while clients still trusted the stored channel map.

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
    IF NEW.category_id IS NOT NULL
       AND (
         COALESCE(NEW.permissions_synced, false)
         OR COALESCE(NEW.permission_overrides, '{}'::jsonb) = '{}'::jsonb
       ) THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id
        AND cat.server_id = NEW.server_id;
      NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
      NEW.permissions_synced := true;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.server_id IS DISTINCT FROM OLD.server_id THEN
      RAISE EXCEPTION 'Cannot move a channel to another server';
    END IF;

    IF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NULL
       AND NEW.category_id IS NOT NULL
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id
        AND cat.server_id = NEW.server_id;
      IF COALESCE(OLD.permission_overrides, '{}'::jsonb)
         IS DISTINCT FROM COALESCE(v_cat_overrides, '{}'::jsonb) THEN
        NEW.permissions_synced := false;
      ELSE
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := true;
      END IF;
    ELSIF COALESCE(OLD.permissions_synced, false)
       AND OLD.category_id IS NOT NULL
       AND NEW.category_id IS DISTINCT FROM OLD.category_id
       AND NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
      IF NEW.category_id IS NULL THEN
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = OLD.category_id
          AND cat.server_id = NEW.server_id;
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
        NEW.permissions_synced := false;
      ELSE
        SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
        INTO v_cat_overrides
        FROM public.channel_categories cat
        WHERE cat.id = NEW.category_id
          AND cat.server_id = NEW.server_id;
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
      WHERE cat.id = OLD.category_id
        AND cat.server_id = NEW.server_id;
      NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
      NEW.permissions_synced := false;
    END IF;

    -- Synced channels always store the live category map, including
    -- same-category Match/Reset and any write that leaves the flag true.
    IF COALESCE(NEW.permissions_synced, false)
       AND NEW.category_id IS NOT NULL THEN
      SELECT COALESCE(cat.permission_overrides, '{}'::jsonb)
      INTO v_cat_overrides
      FROM public.channel_categories cat
      WHERE cat.id = NEW.category_id
        AND cat.server_id = NEW.server_id;
      IF FOUND THEN
        NEW.permission_overrides := COALESCE(v_cat_overrides, '{}'::jsonb);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_readable_channel_overrides(p_server_id uuid)
RETURNS TABLE(id uuid, permission_overrides jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT
    c.id,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = p_server_id AND s.owner_id = (SELECT auth.uid())
      )
      OR private.has_server_permission(p_server_id, 'ADMINISTRATOR')
      OR private.has_channel_permission(c.id, 'MANAGE_ROLES')
      THEN COALESCE(
        CASE
          WHEN COALESCE(c.permissions_synced, false)
            AND c.category_id IS NOT NULL
            AND cat.id IS NOT NULL
          THEN cat.permission_overrides
          ELSE c.permission_overrides
        END,
        '{}'::jsonb
      )
      ELSE private.redact_channel_view_overrides(
        COALESCE(
          CASE
            WHEN COALESCE(c.permissions_synced, false)
              AND c.category_id IS NOT NULL
              AND cat.id IS NOT NULL
            THEN cat.permission_overrides
            ELSE c.permission_overrides
          END,
          '{}'::jsonb
        ),
        p_server_id,
        (SELECT auth.uid())
      )
    END
  FROM public.channels c
  LEFT JOIN public.channel_categories cat
    ON cat.id = c.category_id
   AND cat.server_id = c.server_id
  WHERE c.server_id = p_server_id
    AND (SELECT auth.uid()) IS NOT NULL
    AND private.is_server_member(p_server_id)
    AND private.has_channel_permission(c.id, 'VIEW_CHANNEL');
$function$;

REVOKE ALL ON FUNCTION public.list_readable_channel_overrides(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_readable_channel_overrides(uuid) TO authenticated, service_role;

UPDATE public.channels c
SET permission_overrides = COALESCE(cat.permission_overrides, '{}'::jsonb)
FROM public.channel_categories cat
WHERE c.category_id = cat.id
  AND c.server_id = cat.server_id
  AND COALESCE(c.permissions_synced, false)
  AND c.permission_overrides IS DISTINCT FROM COALESCE(cat.permission_overrides, '{}'::jsonb);
