-- Keep timeouts after leave/kick, reject GIF profile assets, make AutoMod
-- mention expansion match the UI, and limit client system messages to pin notices.

CREATE OR REPLACE FUNCTION private.unicode_trim(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
DECLARE
  v text := COALESCE(p_text, '');
  v_trim text :=
    chr(9) || chr(10) || chr(11) || chr(12) || chr(13) || chr(32) ||
    chr(160) || chr(5760) ||
    chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) ||
    chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) ||
    chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) ||
    chr(12288) || chr(65279);
BEGIN
  RETURN NULLIF(btrim(v, v_trim), '');
END;
$$;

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
  v text := COALESCE(p_text, '');
  v_token text := COALESCE(p_token, '');
  v_label text := COALESCE(p_label, '');
  v_pos int;
BEGIN
  IF v = '' OR v_token = '' THEN
    RETURN v;
  END IF;
  LOOP
    v_pos := strpos(lower(v), lower(v_token));
    EXIT WHEN v_pos = 0;
    v := substr(v, 1, v_pos - 1) || v_label || substr(v, v_pos + char_length(v_token));
  END LOOP;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION private.member_is_timed_out(p_server_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_until timestamptz;
BEGIN
  IF p_server_id IS NULL OR p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = p_user_id
  ) THEN
    RETURN false;
  END IF;

  IF private.has_server_permission_for(p_server_id, p_user_id, 'ADMINISTRATOR') THEN
    RETURN false;
  END IF;

  SELECT sm.timed_out_until INTO v_until
  FROM public.server_members sm
  WHERE sm.server_id = p_server_id AND sm.user_id = p_user_id;

  IF v_until IS NOT NULL AND v_until > now() THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.timeout_carryover c
    WHERE c.server_id = p_server_id
      AND c.user_id = p_user_id
      AND c.until > now()
  );
END;
$$;

UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id = 'profile-assets';

CREATE OR REPLACE FUNCTION private.profile_asset_url_allowed(
  p_url text,
  p_allow_google boolean,
  p_owner uuid
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT
    p_url IS NULL
    OR (
      p_allow_google
      AND p_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/[^[:space:]]+$'
    )
    OR (
      p_owner IS NOT NULL
      AND position('..' in p_url) = 0
      AND lower(p_url) !~ '\.gif$'
      AND p_url ~ (
        '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/public/profile-assets/'
        || p_owner::text
        || '/[^/?#[:space:]]+$'
      )
    );
$$;

UPDATE public.server_members
SET nickname = private.unicode_trim(nickname)
WHERE nickname IS NOT NULL
  AND nickname IS DISTINCT FROM private.unicode_trim(nickname);

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_default jsonb;
BEGIN
  NEW.nickname := private.unicode_trim(NEW.nickname);
  IF NEW.nickname IS NULL THEN
    RETURN NEW;
  END IF;
  IF char_length(NEW.nickname) > 32 THEN
    RAISE EXCEPTION 'Nickname must be 32 characters or fewer';
  END IF;
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_uid
  ) THEN
    RETURN NEW;
  END IF;
  IF (NEW.timed_out_until IS NOT NULL AND NEW.timed_out_until > now())
     OR EXISTS (
       SELECT 1
       FROM private.timeout_carryover c
       WHERE c.server_id = NEW.server_id
         AND c.user_id = NEW.user_id
         AND c.until > now()
     ) THEN
    RAISE EXCEPTION 'Cannot change nickname while timed out';
  END IF;
  SELECT r.permissions INTO v_default
  FROM public.roles r
  WHERE r.server_id = NEW.server_id
    AND r.is_default
  LIMIT 1;
  IF NEW.user_id = v_uid AND (
    private.jsonb_flag(v_default, 'CHANGE_NICKNAME')
    OR private.jsonb_flag(v_default, 'MANAGE_NICKNAMES')
    OR private.jsonb_flag(v_default, 'ADMINISTRATOR')
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Missing Change Nickname permission';
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_server_member_nickname_permission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean;
  v_actor_pos int;
  v_target_pos int;
BEGIN
  IF NEW.nickname IS NOT DISTINCT FROM OLD.nickname THEN
    RETURN NEW;
  END IF;

  NEW.nickname := private.unicode_trim(NEW.nickname);
  IF NEW.nickname IS NOT NULL AND char_length(NEW.nickname) > 32 THEN
    RAISE EXCEPTION 'Nickname must be 32 characters or fewer';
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

  IF private.member_is_timed_out(NEW.server_id, v_uid) THEN
    RAISE EXCEPTION 'Cannot change nickname while timed out';
  END IF;

  IF NEW.user_id = v_uid THEN
    IF private.has_server_permission(NEW.server_id, 'CHANGE_NICKNAME')
       OR private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
       OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Missing Change Nickname permission';
  END IF;

  IF NOT (
    private.has_server_permission(NEW.server_id, 'MANAGE_NICKNAMES')
    OR private.has_server_permission(NEW.server_id, 'ADMINISTRATOR')
  ) THEN
    RAISE EXCEPTION 'Missing Manage Nicknames permission';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Cannot change the server owner''s nickname';
  END IF;

  v_actor_pos := private.member_top_role_position(NEW.server_id, v_uid);
  v_target_pos := private.member_top_role_position(NEW.server_id, NEW.user_id);
  IF v_actor_pos <= v_target_pos THEN
    RAISE EXCEPTION 'Cannot change nickname of a member at or above your highest role';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.automod_expand_mentions(p_server_id uuid, p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v text := COALESCE(p_text, '');
  rec record;
BEGIN
  IF p_server_id IS NULL OR v = '' THEN
    RETURN v;
  END IF;

  FOR rec IN
    SELECT
      p.id,
      COALESCE(private.unicode_trim(sm.nickname), p.username) AS label
    FROM public.server_members sm
    JOIN public.profiles p ON p.id = sm.user_id
    WHERE sm.server_id = p_server_id
  LOOP
    v := private.replace_mention_token(
      v,
      '<@' || rec.id::text || '>',
      '@' || COALESCE(rec.label, '')
    );
  END LOOP;

  FOR rec IN
    SELECT r.id, r.name
    FROM public.roles r
    WHERE r.server_id = p_server_id
  LOOP
    v := private.replace_mention_token(
      v,
      '<@&' || rec.id::text || '>',
      '@' || COALESCE(rec.name, '')
    );
  END LOOP;

  FOR rec IN
    SELECT c.id, c.name
    FROM public.channels c
    WHERE c.server_id = p_server_id
  LOOP
    v := private.replace_mention_token(
      v,
      '<#' || rec.id::text || '>',
      '#' || COALESCE(rec.name, '')
    );
  END LOOP;

  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_message_no_client_system()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT COALESCE(NEW.is_system, false) THEN
    RETURN NEW;
  END IF;
  IF current_setting('app.system_message', true) = '1' THEN
    RETURN NEW;
  END IF;
  IF (
       private.has_channel_permission(NEW.channel_id, 'MANAGE_MESSAGES')
       OR private.has_channel_permission(NEW.channel_id, 'ADMINISTRATOR')
       OR EXISTS (
         SELECT 1 FROM public.servers s
         JOIN public.channels c ON c.server_id = s.id
         WHERE c.id = NEW.channel_id AND s.owner_id = NEW.user_id
       )
     )
     AND right(NEW.content, char_length(' pinned a message to this channel.'))
       = ' pinned a message to this channel.'
     AND char_length(NEW.content) > char_length(' pinned a message to this channel.')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Cannot forge system messages';
END;
$$;
