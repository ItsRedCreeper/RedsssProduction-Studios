-- Manage Channels could write channel overwrites on INSERT because
-- manage-scope only ran on UPDATE. AutoMod skipped attachment names,
-- ignored later attachment edits, and matched raw text so zero-width
-- characters bypassed keywords.

CREATE OR REPLACE FUNCTION private.automod_normalize(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO ''
AS $$
DECLARE
  v text;
  v_out text := '';
  v_cp integer;
  i integer;
  n integer;
BEGIN
  v := lower(normalize(COALESCE(p_text, ''), NFKC));
  n := char_length(v);
  FOR i IN 1..n LOOP
    v_cp := ascii(substr(v, i, 1));
    IF v_cp = 173
       OR (v_cp BETWEEN 1536 AND 1541)
       OR v_cp = 1564
       OR v_cp = 1757
       OR v_cp = 1807
       OR v_cp IN (2192, 2193)
       OR v_cp = 2274
       OR v_cp = 6158
       OR (v_cp BETWEEN 8203 AND 8207)
       OR (v_cp BETWEEN 8234 AND 8238)
       OR (v_cp BETWEEN 8288 AND 8292)
       OR (v_cp BETWEEN 8294 AND 8303)
       OR v_cp = 65279
       OR (v_cp BETWEEN 65529 AND 65531)
       OR v_cp IN (69821, 69837)
       OR (v_cp BETWEEN 78896 AND 78911)
       OR (v_cp BETWEEN 113824 AND 113827)
       OR (v_cp BETWEEN 119155 AND 119162)
       OR v_cp = 917505
       OR (v_cp BETWEEN 917536 AND 917631)
    THEN
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, i, 1);
  END LOOP;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_normalize(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_automod_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_server_id uuid;
  v_content text;
  v_keyword text;
  v_option jsonb;
  v_attach jsonb;
BEGIN
  IF NEW.channel_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(v_server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_content := COALESCE(NEW.content, '');
  IF NEW.poll IS NOT NULL THEN
    v_content := v_content || ' ' || COALESCE(NEW.poll->>'question', '');
    IF jsonb_typeof(NEW.poll->'options') = 'array' THEN
      FOR v_option IN SELECT value FROM jsonb_array_elements(NEW.poll->'options')
      LOOP
        IF jsonb_typeof(v_option) = 'string' THEN
          v_content := v_content || ' ' || trim(both '"' from v_option::text);
        ELSIF jsonb_typeof(v_option) = 'object' THEN
          v_content := v_content || ' ' || COALESCE(v_option->>'text', v_option->>'label', '');
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR v_attach IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      IF jsonb_typeof(v_attach) = 'object' THEN
        v_content := v_content || ' ' || COALESCE(v_attach->>'name', '');
      END IF;
    END LOOP;
  END IF;

  v_content := private.automod_normalize(v_content);
  IF v_content = '' THEN
    RETURN NEW;
  END IF;

  SELECT kw INTO v_keyword
  FROM public.server_automod_rules r
  CROSS JOIN LATERAL unnest(COALESCE(r.keywords, ARRAY[]::text[])) AS kw
  WHERE r.server_id = v_server_id
    AND r.enabled = true
    AND r.action = 'block'
    AND length(private.automod_normalize(kw)) > 0
    AND position(private.automod_normalize(kw) IN v_content) > 0
  LIMIT 1;

  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Message blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_z_enforce_automod_on_message ON public.messages;
CREATE TRIGGER trg_z_enforce_automod_on_message
  BEFORE INSERT OR UPDATE OF content, poll, forwarded_from, attachments, attachment_url
  ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_automod_on_message();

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

  IF v_overrides_changed AND NOT v_category_sync
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_ROLES') THEN
    RAISE EXCEPTION 'Missing Manage Permissions for this channel';
  END IF;
  IF (v_settings_changed OR v_category_sync)
     AND NOT private.has_channel_permission_for(v_uid, OLD.id, 'MANAGE_CHANNELS') THEN
    RAISE EXCEPTION 'Missing Manage Channel permission for this channel';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_manage_scope ON public.channels;
CREATE TRIGGER trg_enforce_channel_manage_scope
  BEFORE INSERT OR UPDATE ON public.channels
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_channel_manage_scope();
