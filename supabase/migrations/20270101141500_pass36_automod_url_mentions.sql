-- Pass 36: keep > inside rendered URLs for mention holding, and let members
-- pre-check AutoMod without reading the keyword list.

CREATE OR REPLACE FUNCTION private.hold_mention_urls(p_content text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT regexp_replace(
    regexp_replace(COALESCE(p_content, ''), '<https?://[^>[:space:]]+>', ' ', 'gi'),
    'https?://[^][:space:]<|]+',
    ' ',
    'gi'
  );
$function$;

REVOKE ALL ON FUNCTION private.hold_mention_urls(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.mention_url_span_len(p_text text, p_at integer)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  v_rest text;
  v_len integer;
  i integer;
  n integer;
  v_ch text;
BEGIN
  IF p_at IS NULL OR p_at < 1 THEN
    RETURN 0;
  END IF;
  v_rest := substr(v, p_at);
  IF v_rest ~* '^<https?://[^>[:space:]]+>' THEN
    v_len := 0;
    n := char_length(v_rest);
    FOR i IN 1..n LOOP
      v_len := v_len + 1;
      IF substr(v_rest, i, 1) = '>' THEN
        RETURN v_len;
      END IF;
    END LOOP;
    RETURN 0;
  END IF;
  IF v_rest !~* '^https?://' THEN
    RETURN 0;
  END IF;
  n := char_length(v_rest);
  v_len := 0;
  FOR i IN 1..n LOOP
    v_ch := substr(v_rest, i, 1);
    IF v_ch ~ '^[[:space:]<|\\]]$' THEN
      EXIT;
    END IF;
    v_len := v_len + 1;
  END LOOP;
  RETURN v_len;
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_server_automod(
  p_server_id uuid,
  p_text text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_text text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;
  IF p_server_id IS NULL THEN
    RAISE EXCEPTION 'invalid server';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.server_members sm
    WHERE sm.server_id = p_server_id
      AND sm.user_id = v_uid
  ) AND NOT EXISTS (
    SELECT 1
    FROM public.servers s
    WHERE s.id = p_server_id
      AND s.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'not a member';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = p_server_id AND s.owner_id = v_uid
  ) OR private.has_server_permission_for(p_server_id, v_uid, 'ADMINISTRATOR') THEN
    RETURN false;
  END IF;

  v_text := COALESCE(p_text, '');
  v_text := v_text || ' ' || private.automod_expand_mentions(p_server_id, v_text);
  RETURN private.automod_keyword_hit(p_server_id, v_text) IS NOT NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.check_server_automod(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_server_automod(uuid, text) TO authenticated;
