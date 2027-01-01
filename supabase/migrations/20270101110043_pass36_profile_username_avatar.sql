-- Pass 36: reserved small-cap lookalikes, U+FFA0 usernames, and Google
-- avatar URLs after signup.

CREATE OR REPLACE FUNCTION private.username_reserved_skeleton(p_username text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT btrim(
    regexp_replace(
      translate(
        private.automod_normalize(p_username),
        'аеорсухіјѕԁɡʀαεοπχϲᴀᴄᴅᴇᴘᴙᴛᴜ',
        'aeopcyxijsdgraeopxcacdeprtu'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION private.username_has_hidden_chars(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE(p_username, '') ~ '[\t\n\r]'
  OR COALESCE(p_username, '') ~ (
    '[' ||
    chr(160) || chr(5760) ||
    chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) ||
    chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) ||
    chr(8202) || chr(8203) || chr(8204) || chr(8205) || chr(8206) ||
    chr(8207) || chr(8232) || chr(8233) || chr(8234) || chr(8235) ||
    chr(8236) || chr(8237) || chr(8238) || chr(8239) || chr(8287) ||
    chr(8288) || chr(12288) || chr(65279) ||
    chr(173) || chr(847) || chr(1564) || chr(4447) || chr(4448) ||
    chr(6158) || chr(6159) || chr(6155) || chr(6156) || chr(6157) ||
    chr(8203) || chr(8288) || chr(12644) || chr(65440) ||
    ']'
  )
  OR COALESCE(p_username, '') ~ '[\u2060-\u206F\uFE00-\uFE0F]';
$function$;

CREATE OR REPLACE FUNCTION private.enforce_profile_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

  -- Google avatar URLs are only for the OAuth insert seed. Later writes
  -- must use the owner's uploaded profile-assets object.
  IF NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
     AND NOT private.profile_asset_url_allowed(NEW.avatar_url, false, NEW.id) THEN
    RAISE EXCEPTION 'Avatar must be an uploaded profile image';
  END IF;

  IF NEW.banner_url IS DISTINCT FROM OLD.banner_url
     AND NOT private.profile_asset_url_allowed(NEW.banner_url, false, NEW.id) THEN
    RAISE EXCEPTION 'Banner must be an uploaded profile image';
  END IF;

  RETURN NEW;
END;
$function$;
