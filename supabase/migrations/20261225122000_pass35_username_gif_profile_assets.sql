-- Pass 35: reserved usernames still accepted default-ignorable and homoglyph
-- lookalikes, and profile assets still trusted name/MIME instead of bytes.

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
       OR v_cp = 847
       OR (v_cp BETWEEN 1536 AND 1541)
       OR v_cp = 1564
       OR v_cp = 1757
       OR v_cp = 1807
       OR (v_cp BETWEEN 6155 AND 6159)
       OR v_cp IN (2192, 2193)
       OR v_cp = 2274
       OR v_cp = 4447
       OR v_cp = 4448
       OR (v_cp BETWEEN 6068 AND 6069)
       OR v_cp = 6158
       OR (v_cp BETWEEN 8203 AND 8207)
       OR (v_cp BETWEEN 8234 AND 8238)
       OR (v_cp BETWEEN 8288 AND 8303)
       OR v_cp = 12644
       OR (v_cp BETWEEN 65024 AND 65039)
       OR v_cp = 65279
       OR v_cp = 65440
       OR (v_cp BETWEEN 65520 AND 65531)
       OR v_cp IN (69821, 69837)
       OR (v_cp BETWEEN 78896 AND 78911)
       OR (v_cp BETWEEN 113824 AND 113827)
       OR (v_cp BETWEEN 119155 AND 119162)
       OR (v_cp BETWEEN 917504 AND 917631)
       OR (v_cp BETWEEN 917760 AND 917999)
       OR (v_cp BETWEEN 917632 AND 921599)
    THEN
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, i, 1);
  END LOOP;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_normalize(text) FROM PUBLIC, anon, authenticated;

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
        'аеорсухіјѕԁɡʀαεοπχϲ',
        'aeopcyxijsdgraeopxc'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

REVOKE ALL ON FUNCTION private.username_reserved_skeleton(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.normalize_username(p_username text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT private.username_reserved_skeleton(p_username);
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
    chr(8203) || chr(8288) || chr(12644) ||
    ']'
  )
  OR COALESCE(p_username, '') ~ '[\u2060-\u206F\uFE00-\uFE0F]';
$function$;

CREATE OR REPLACE FUNCTION private.username_is_reserved(p_username text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT private.username_reserved_skeleton(p_username) IN (
    'everyone',
    'here',
    '@everyone',
    '@here',
    'red creeper'
  );
$function$;

UPDATE storage.buckets
SET public = false
WHERE id = 'profile-assets';

DROP POLICY IF EXISTS "Users upload own profile assets" ON storage.objects;
DROP POLICY IF EXISTS "Users update own profile assets" ON storage.objects;

NOTIFY pgrst, 'reload schema';
