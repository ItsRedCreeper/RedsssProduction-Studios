-- Close GIF profile URL bypasses, Unicode username lookalikes, reserved
-- broadcast names, and unbounded friend notes.

CREATE OR REPLACE FUNCTION private.decode_url_dots(p_url text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
DECLARE
  v text := COALESCE(p_url, '');
  nxt text;
  i integer := 0;
BEGIN
  LOOP
    nxt := replace(replace(v, '%2E', '.'), '%2e', '.');
    EXIT WHEN nxt = v OR i >= 8;
    v := nxt;
    i := i + 1;
  END LOOP;
  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION private.decode_url_dots(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.decode_url_dots(text) TO authenticated, postgres, service_role;

CREATE OR REPLACE FUNCTION private.profile_asset_url_allowed(
  p_url text,
  p_allow_google boolean,
  p_owner uuid
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
DECLARE
  decoded text;
BEGIN
  IF p_url IS NULL THEN
    RETURN true;
  END IF;
  decoded := lower(private.decode_url_dots(p_url));
  IF decoded ~ '\.gif' THEN
    RETURN false;
  END IF;
  IF p_allow_google
     AND p_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/[^[:space:]]+$' THEN
    RETURN true;
  END IF;
  RETURN
    p_owner IS NOT NULL
    AND position('..' in p_url) = 0
    AND p_url ~ (
      '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/public/profile-assets/'
      || p_owner::text
      || '/[^/?#[:space:]]+$'
    )
    AND decoded ~ '\.(png|jpe?g|webp)$';
END;
$$;

CREATE OR REPLACE FUNCTION private.username_has_hidden_chars(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT COALESCE(p_username, '') ~ (
    '[' ||
    chr(160) || chr(5760) ||
    chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) ||
    chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) ||
    chr(8202) || chr(8203) || chr(8204) || chr(8205) || chr(8206) ||
    chr(8207) || chr(8232) || chr(8233) || chr(8234) || chr(8235) ||
    chr(8236) || chr(8237) || chr(8238) || chr(8239) || chr(8287) ||
    chr(8288) || chr(12288) || chr(65279) ||
    ']'
  );
$$;

CREATE OR REPLACE FUNCTION private.username_is_reserved(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT lower(COALESCE(private.unicode_trim(p_username), '')) IN (
    'everyone',
    'here',
    '@everyone',
    '@here',
    'red creeper'
  );
$$;

CREATE OR REPLACE FUNCTION private.enforce_profile_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.username := COALESCE(private.unicode_trim(NEW.username), '');
    IF char_length(NEW.username) < 3
       OR char_length(NEW.username) > 32
       OR private.username_has_hidden_chars(NEW.username)
       OR private.username_is_reserved(NEW.username) THEN
      NEW.username := 'user_' || substr(NEW.id::text, 1, 8);
    END IF;
    IF NEW.bio IS NOT NULL AND char_length(NEW.bio) > 190 THEN
      NEW.bio := left(NEW.bio, 190);
    END IF;
    IF NOT private.profile_asset_url_allowed(NEW.avatar_url, true, NEW.id) THEN
      NEW.avatar_url := NULL;
    END IF;
    IF NOT private.profile_asset_url_allowed(NEW.banner_url, false, NEW.id) THEN
      NEW.banner_url := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.username IS DISTINCT FROM OLD.username THEN
    NEW.username := COALESCE(private.unicode_trim(NEW.username), '');
    IF NEW.username IS NULL
       OR char_length(NEW.username) < 3
       OR char_length(NEW.username) > 32
       OR private.username_has_hidden_chars(NEW.username) THEN
      RAISE EXCEPTION 'Username must be 3 to 32 characters';
    END IF;
    IF private.username_is_reserved(NEW.username)
       AND NEW.id IS DISTINCT FROM '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
      RAISE EXCEPTION 'That username is reserved';
    END IF;
    IF NEW.id = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid
       AND lower(NEW.username) IS DISTINCT FROM 'red creeper' THEN
      RAISE EXCEPTION 'The site owner username cannot be changed';
    END IF;
  END IF;

  IF NEW.bio IS DISTINCT FROM OLD.bio
     AND NEW.bio IS NOT NULL
     AND char_length(NEW.bio) > 190 THEN
    RAISE EXCEPTION 'Bio must be 190 characters or fewer';
  END IF;

  IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
     AND NOT private.profile_asset_url_allowed(NEW.avatar_url, true, NEW.id) THEN
    RAISE EXCEPTION 'Avatar must be an uploaded profile image';
  END IF;

  IF NEW.banner_url IS DISTINCT FROM OLD.banner_url
     AND NOT private.profile_asset_url_allowed(NEW.banner_url, false, NEW.id) THEN
    RAISE EXCEPTION 'Banner must be an uploaded profile image';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.reserve_reports_owner_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_base text;
  v_candidate text;
  v_suffix text;
  v_n integer := 2;
  v_normalized text;
BEGIN
  v_normalized := lower(COALESCE(private.unicode_trim(NEW.username), ''));
  IF NEW.id = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    IF v_normalized IS DISTINCT FROM 'red creeper' THEN
      RAISE EXCEPTION 'The site owner username cannot be changed';
    END IF;
    NEW.username := 'Red Creeper';
    RETURN NEW;
  END IF;
  IF v_normalized IS DISTINCT FROM 'red creeper'
     AND v_normalized NOT IN ('everyone', 'here', '@everyone', '@here') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    v_base := 'user_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
    v_candidate := v_base;
    WHILE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE lower(p.username) = lower(v_candidate)
        AND p.id IS DISTINCT FROM NEW.id
    ) LOOP
      v_suffix := v_n::text;
      v_candidate := left(v_base, greatest(3, 32 - char_length(v_suffix))) || v_suffix;
      v_n := v_n + 1;
      IF v_n > 10000 THEN
        v_candidate := 'u' || substr(replace(NEW.id::text, '-', ''), 1, 15);
        EXIT;
      END IF;
    END LOOP;
    NEW.username := v_candidate;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'That username is reserved';
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_requested text;
  v_username text;
  v_base text;
  v_avatar text;
  v_explicit boolean;
  v_suffix text;
  v_n integer;
  v_attempt integer;
BEGIN
  v_requested := private.unicode_trim(NEW.raw_user_meta_data ->> 'username');
  v_username := coalesce(
    v_requested,
    private.unicode_trim(NEW.raw_user_meta_data ->> 'full_name'),
    private.unicode_trim(NEW.raw_user_meta_data ->> 'name'),
    nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''),
    'user_' || substr(NEW.id::text, 1, 8)
  );
  v_username := COALESCE(private.unicode_trim(v_username), '');
  IF char_length(v_username) < 3
     OR char_length(v_username) > 32
     OR private.username_has_hidden_chars(v_username)
     OR private.username_is_reserved(v_username) THEN
    v_username := 'user_' || substr(NEW.id::text, 1, 8);
  END IF;
  v_explicit :=
    v_requested IS NOT NULL
    AND char_length(v_requested) BETWEEN 3 AND 32
    AND NOT private.username_has_hidden_chars(v_requested)
    AND NOT private.username_is_reserved(v_requested)
    AND v_requested = v_username;
  IF v_requested IS NOT NULL
     AND (
       private.username_has_hidden_chars(v_requested)
       OR private.username_is_reserved(v_requested)
     ) THEN
    RAISE EXCEPTION 'That username is reserved';
  END IF;
  v_base := v_username;

  v_avatar := coalesce(
    nullif(NEW.raw_user_meta_data ->> 'avatar_url', ''),
    nullif(NEW.raw_user_meta_data ->> 'picture', '')
  );

  FOR v_attempt IN 1..8 LOOP
    BEGIN
      v_username := v_base;
      IF v_explicit THEN
        IF EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE lower(p.username) = lower(v_username)
        ) THEN
          RAISE EXCEPTION 'That username is already taken.'
            USING ERRCODE = '23505';
        END IF;
      ELSE
        v_n := 2;
        WHILE EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE lower(p.username) = lower(v_username)
        ) LOOP
          v_suffix := v_n::text;
          v_username :=
            left(v_base, greatest(3, 32 - char_length(v_suffix))) || v_suffix;
          IF char_length(v_username) > 32 THEN
            v_username := left(v_username, 32);
          END IF;
          v_n := v_n + 1;
          IF v_n > 10000 THEN
            v_username := 'u' || substr(replace(NEW.id::text, '-', ''), 1, 15);
            EXIT;
          END IF;
        END LOOP;
      END IF;

      INSERT INTO public.profiles (id, username, avatar_url)
      VALUES (NEW.id, v_username, v_avatar)
      ON CONFLICT (id) DO NOTHING;

      RETURN NEW;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_explicit THEN
          RAISE EXCEPTION 'That username is already taken.';
        END IF;
    END;
  END LOOP;

  RAISE EXCEPTION 'Could not allocate a username';
END;
$$;

DROP POLICY IF EXISTS "Users upload own profile assets" ON storage.objects;
CREATE POLICY "Users upload own profile assets"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'profile-assets'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND position('..' in name) = 0
    AND lower(private.decode_url_dots(name)) !~ '\.gif'
    AND lower(name) ~ '\.(png|jpe?g|webp)$'
    AND lower(COALESCE(metadata->>'mimetype', '')) IN (
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp'
    )
  );

DROP POLICY IF EXISTS "Users update own profile assets" ON storage.objects;
CREATE POLICY "Users update own profile assets"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'profile-assets'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'profile-assets'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND position('..' in name) = 0
    AND lower(private.decode_url_dots(name)) !~ '\.gif'
    AND lower(name) ~ '\.(png|jpe?g|webp)$'
    AND lower(COALESCE(metadata->>'mimetype', '')) IN (
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp'
    )
  );

UPDATE public.profiles
SET avatar_url = NULL
WHERE avatar_url IS NOT NULL
  AND NOT private.profile_asset_url_allowed(avatar_url, true, id);

UPDATE public.profiles
SET banner_url = NULL
WHERE banner_url IS NOT NULL
  AND NOT private.profile_asset_url_allowed(banner_url, false, id);

UPDATE public.friend_notes
SET note = left(note, 500)
WHERE char_length(note) > 500;

ALTER TABLE public.friend_notes
  DROP CONSTRAINT IF EXISTS friend_notes_note_len;
ALTER TABLE public.friend_notes
  ADD CONSTRAINT friend_notes_note_len CHECK (char_length(note) <= 500);
