-- One-pass mention expansion, exact pin notices, and server-side GIF rejection
-- for icons and stickers.

CREATE OR REPLACE FUNCTION private.replace_mention_token(
  p_text text,
  p_token text,
  p_label text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
DECLARE
  v_rest text := COALESCE(p_text, '');
  v_token text := COALESCE(p_token, '');
  v_label text := COALESCE(p_label, '');
  v_out text := '';
  v_pos int;
BEGIN
  IF v_rest = '' OR v_token = '' THEN
    RETURN v_rest;
  END IF;
  LOOP
    v_pos := strpos(lower(v_rest), lower(v_token));
    EXIT WHEN v_pos = 0;
    v_out := v_out || substr(v_rest, 1, v_pos - 1) || v_label;
    v_rest := substr(v_rest, v_pos + char_length(v_token));
  END LOOP;
  RETURN v_out || v_rest;
END;
$$;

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
  IF position('<@' in NEW.name) > 0 OR position('<#' in NEW.name) > 0 THEN
    RAISE EXCEPTION 'Channel name cannot contain mention tokens';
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

CREATE OR REPLACE FUNCTION private.enforce_role_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.name IS NULL OR char_length(btrim(NEW.name)) < 2 OR char_length(NEW.name) > 40 THEN
    RAISE EXCEPTION 'Role name must be 2 to 40 characters';
  END IF;
  IF position('<@' in NEW.name) > 0 OR position('<#' in NEW.name) > 0 THEN
    RAISE EXCEPTION 'Role name cannot contain mention tokens';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_role_name ON public.roles;
CREATE TRIGGER trg_enforce_role_name
BEFORE INSERT OR UPDATE OF name ON public.roles
FOR EACH ROW
EXECUTE FUNCTION private.enforce_role_name();

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_username text;
BEGIN
  IF NOT COALESCE(NEW.is_system, false) THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.system_message', true) = '1' THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(NULLIF(p.username, ''), 'Someone')
    INTO v_username
  FROM public.profiles p
  WHERE p.id = NEW.user_id;
  IF (
       private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
       OR private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR')
       OR EXISTS (
         SELECT 1 FROM public.servers s
         JOIN public.channels c ON c.server_id = s.id
         WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
       )
     )
     AND NEW.content = COALESCE(v_username, 'Someone') || ' pinned a message to this channel.'
     AND NEW.thread_id IS NULL
     AND COALESCE(NEW.message_kind, 'text') = 'text'
     AND NEW.attachment_url IS NULL
     AND COALESCE(NEW.attachments, '[]'::jsonb) = '[]'::jsonb
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
END;
$$;

UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id = 'server-icons';

CREATE OR REPLACE FUNCTION private.server_asset_url_allowed(
  p_url text,
  p_server_id uuid,
  p_bucket text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT
    p_url IS NULL
    OR (
      p_server_id IS NOT NULL
      AND p_bucket IN ('server-icons', 'server-emojis')
      AND (p_bucket <> 'server-icons' OR lower(p_url) !~ '\.gif$')
      AND p_url ~ (
        '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/(public|sign|authenticated)/'
        || p_bucket
        || '/'
        || p_server_id::text
        || '/[^[:space:]]+$'
      )
    );
$$;

CREATE OR REPLACE FUNCTION private.enforce_server_sticker_url()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT private.server_asset_url_allowed(NEW.url, NEW.server_id, 'server-emojis')
     OR lower(NEW.url) ~ '\.gif$'
     OR NEW.url !~ (
       '/storage/v1/object/(public|sign|authenticated)/server-emojis/'
       || NEW.server_id::text
       || '/stickers/[^/?#[:space:]]+\.(png|webp)$'
     )
  THEN
    RAISE EXCEPTION 'Sticker must be an uploaded PNG or WebP';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_server_sticker_url ON public.server_stickers;
CREATE TRIGGER trg_enforce_server_sticker_url
BEFORE INSERT OR UPDATE OF url, server_id ON public.server_stickers
FOR EACH ROW
EXECUTE FUNCTION private.enforce_server_sticker_url();
