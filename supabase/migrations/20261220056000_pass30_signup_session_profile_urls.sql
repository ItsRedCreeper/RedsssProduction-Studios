-- Pass 30 follow-up: signup username collisions, owner-bound profile images.

-- Profile image URLs must point at the owner's folder. Google avatars stay
-- allowed on avatar_url only. The previous check accepted any public object
-- in the profile-assets bucket.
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
      AND p_url ~ (
        '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/public/profile-assets/'
        || p_owner::text
        || '/[^/?#[:space:]]+$'
      )
    );
$$;

REVOKE ALL ON FUNCTION private.profile_asset_url_allowed(text, boolean, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_profile_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.username := btrim(COALESCE(NEW.username, ''));
    IF char_length(NEW.username) < 3 OR char_length(NEW.username) > 32 THEN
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
    IF NEW.username IS NULL
       OR NEW.username <> btrim(NEW.username)
       OR char_length(NEW.username) < 3
       OR char_length(NEW.username) > 32 THEN
      RAISE EXCEPTION 'Username must be 3 to 32 characters';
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

REVOKE ALL ON FUNCTION private.enforce_profile_fields() FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS private.profile_asset_url_allowed(text, boolean);

-- A taken derived username (Google name or email local-part) must not abort
-- auth.users creation. An explicit signup username still fails if it is taken.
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
  v_requested := nullif(trim(NEW.raw_user_meta_data ->> 'username'), '');
  v_username := coalesce(
    v_requested,
    nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''),
    'user_' || substr(NEW.id::text, 1, 8)
  );
  v_username := btrim(v_username);
  IF char_length(v_username) < 3 OR char_length(v_username) > 32 THEN
    v_username := 'user_' || substr(NEW.id::text, 1, 8);
  END IF;
  v_explicit :=
    v_requested IS NOT NULL
    AND char_length(btrim(v_requested)) BETWEEN 3 AND 32
    AND btrim(v_requested) = v_username;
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

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;
