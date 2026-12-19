-- Pass 29 follow-up: profile edits are enforced in the database.
-- The settings form checks username and bio length, but a signed-in client
-- can PATCH profiles directly. Avatar and banner URLs were also unrestricted.

CREATE OR REPLACE FUNCTION private.profile_asset_url_allowed(
  p_url text,
  p_allow_google boolean
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT
    p_url IS NULL
    OR p_url ~ '^https://nxgpwlcxakcoknbvujym\.supabase\.co/storage/v1/object/public/profile-assets/[^[:space:]]+$'
    OR (
      p_allow_google
      AND p_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/[^[:space:]]+$'
    );
$$;

REVOKE ALL ON FUNCTION private.profile_asset_url_allowed(text, boolean) FROM PUBLIC, anon, authenticated;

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
    IF NOT private.profile_asset_url_allowed(NEW.avatar_url, true) THEN
      NEW.avatar_url := NULL;
    END IF;
    IF NOT private.profile_asset_url_allowed(NEW.banner_url, false) THEN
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
     AND NOT private.profile_asset_url_allowed(NEW.avatar_url, true) THEN
    RAISE EXCEPTION 'Avatar must be an uploaded profile image';
  END IF;

  IF NEW.banner_url IS DISTINCT FROM OLD.banner_url
     AND NOT private.profile_asset_url_allowed(NEW.banner_url, false) THEN
    RAISE EXCEPTION 'Banner must be an uploaded profile image';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_profile_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_profile_fields ON public.profiles;
CREATE TRIGGER trg_enforce_profile_fields
  BEFORE INSERT OR UPDATE OF username, bio, avatar_url, banner_url
  ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_profile_fields();
