-- Category permission saves used to update the category, then copy the map
-- onto synced channels in a second client request. A failed or RLS-filtered
-- second write left stored channel maps stale. SQL visibility already follows
-- the category for synced channels, but Settings and Edit Channel still read
-- the stored map and could unsync a public copy of a now-private channel.
-- Copy the category map in the same transaction as the category update.

CREATE OR REPLACE FUNCTION private.sync_synced_channel_overrides()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.permission_overrides IS NOT DISTINCT FROM OLD.permission_overrides THEN
    RETURN NEW;
  END IF;
  UPDATE public.channels
  SET
    permission_overrides = COALESCE(NEW.permission_overrides, '{}'::jsonb),
    permissions_synced = true
  WHERE category_id = NEW.id
    AND COALESCE(permissions_synced, false) = true;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_synced_channel_overrides() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_synced_channel_overrides ON public.channel_categories;
CREATE TRIGGER trg_sync_synced_channel_overrides
  AFTER UPDATE OF permission_overrides ON public.channel_categories
  FOR EACH ROW
  EXECUTE FUNCTION private.sync_synced_channel_overrides();

-- Same-type names were only checked with a non-serialized EXISTS, and the
-- trigger ignored type changes. Keep the friendly error and add a unique index.

CREATE OR REPLACE FUNCTION private.enforce_channel_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.name := lower(btrim(NEW.name));
  IF NEW.name IS NULL OR char_length(NEW.name) < 2 OR char_length(NEW.name) > 40 THEN
    RAISE EXCEPTION 'Channel name must be 2 to 40 characters';
  END IF;
  IF TG_OP = 'INSERT'
     OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.type IS DISTINCT FROM OLD.type THEN
    IF EXISTS (
      SELECT 1
      FROM public.channels c
      WHERE c.server_id = NEW.server_id
        AND c.type = NEW.type
        AND lower(c.name) = NEW.name
        AND c.id IS DISTINCT FROM NEW.id
    ) THEN
      RAISE EXCEPTION 'A channel with that name already exists';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_channel_name() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_channel_name ON public.channels;
CREATE TRIGGER trg_enforce_channel_name
  BEFORE INSERT OR UPDATE OF name, type ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_channel_name();

CREATE UNIQUE INDEX IF NOT EXISTS channels_server_type_lower_name_uidx
  ON public.channels (server_id, type, lower(name));
