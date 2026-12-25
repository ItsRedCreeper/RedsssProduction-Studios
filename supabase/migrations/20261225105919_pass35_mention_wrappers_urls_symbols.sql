-- Pass 35: keep URL, underscore-wrapper, and symbol mention boundaries honest.

CREATE OR REPLACE FUNCTION private.mention_char_is_word(p_ch text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_ch, '');
  v_cp integer;
  v_nfkc text;
BEGIN
  IF v = '' THEN
    RETURN false;
  END IF;
  IF v = '_' THEN
    RETURN true;
  END IF;
  IF private.strip_default_ignorables(v) = '' THEN
    RETURN true;
  END IF;
  IF char_length(v) <> 1 THEN
    RETURN false;
  END IF;
  IF v ~ '^[[:alpha:][:digit:]]$' THEN
    RETURN true;
  END IF;
  -- Combining marks compose with a base letter, matching client \p{M}.
  IF char_length(normalize('a' || v, NFC)) = 1 THEN
    RETURN true;
  END IF;
  v_cp := ascii(v);
  IF v_cp BETWEEN 768 AND 879
     OR v_cp BETWEEN 8400 AND 8447 THEN
    RETURN true;
  END IF;
  -- Other numbers such as ² ½ ①, matching client \p{N}.
  v_nfkc := normalize(v, NFKC);
  IF v_nfkc ~ '[[:digit:]]' THEN
    RETURN true;
  END IF;
  -- Roman numerals and other letter-numbers.
  IF v_cp BETWEEN 5870 AND 5872
     OR v_cp BETWEEN 8544 AND 8584
     OR v_cp BETWEEN 12295 AND 12295
     OR v_cp BETWEEN 12321 AND 12329
     OR v_cp BETWEEN 12344 AND 12346 THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION private.hold_mention_urls(p_content text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT regexp_replace(
    regexp_replace(COALESCE(p_content, ''), 'https?://[^[:space:]<>]+', ' ', 'gi'),
    '<https?://[^>[:space:]]+>',
    ' ',
    'gi'
  );
$function$;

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
    IF v_ch ~ '^[[:space:]<>]$' THEN
      EXIT;
    END IF;
    v_len := v_len + 1;
  END LOOP;
  RETURN v_len;
END;
$function$;

CREATE OR REPLACE FUNCTION private.mention_start_ok(p_text text, p_at integer)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  n integer := char_length(v);
  i integer := 1;
  v_run integer;
  v_close integer;
  v_j integer;
BEGIN
  IF p_at IS NULL OR p_at <= 1 THEN
    RETURN true;
  END IF;
  IF NOT private.mention_char_is_word(substr(v, p_at - 1, 1)) THEN
    RETURN true;
  END IF;
  WHILE i <= n LOOP
    IF substr(v, i, 1) <> '_' THEN
      i := i + 1;
      CONTINUE;
    END IF;
    v_run := 0;
    WHILE i + v_run <= n AND substr(v, i + v_run, 1) = '_' LOOP
      v_run := v_run + 1;
    END LOOP;
    IF v_run >= 2 THEN
      v_close := 0;
      v_j := i + 2;
      WHILE v_j < n LOOP
        IF substr(v, v_j, 2) = '__' THEN
          v_close := v_j;
          EXIT;
        END IF;
        v_j := v_j + 1;
      END LOOP;
      IF v_close > i + 2 THEN
        IF p_at = i + 2 THEN
          RETURN true;
        END IF;
        i := v_close + 2;
        CONTINUE;
      END IF;
    END IF;
    IF v_run = 1 THEN
      v_close := 0;
      v_j := i + 1;
      WHILE v_j <= n LOOP
        IF substr(v, v_j, 1) <> '_' THEN
          v_j := v_j + 1;
          CONTINUE;
        END IF;
        IF substr(v, v_j, 2) = '__' THEN
          v_j := v_j + 2;
          CONTINUE;
        END IF;
        IF v_j > i + 1 THEN
          v_close := v_j;
          EXIT;
        END IF;
        v_j := v_j + 1;
      END LOOP;
      IF v_close > 0 THEN
        IF p_at = i + 1 THEN
          RETURN true;
        END IF;
        i := v_close + 1;
        CONTINUE;
      END IF;
    END IF;
    i := i + GREATEST(v_run, 1);
  END LOOP;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION private.mention_end_ok(p_text text, p_end integer)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  n integer := char_length(v);
  i integer := 1;
  v_run integer;
  v_close integer;
  v_j integer;
BEGIN
  IF p_end IS NULL OR p_end > n THEN
    RETURN true;
  END IF;
  IF NOT private.mention_char_is_word(substr(v, p_end, 1)) THEN
    RETURN true;
  END IF;
  WHILE i <= n LOOP
    IF substr(v, i, 1) <> '_' THEN
      i := i + 1;
      CONTINUE;
    END IF;
    v_run := 0;
    WHILE i + v_run <= n AND substr(v, i + v_run, 1) = '_' LOOP
      v_run := v_run + 1;
    END LOOP;
    IF v_run >= 2 THEN
      v_close := 0;
      v_j := i + 2;
      WHILE v_j < n LOOP
        IF substr(v, v_j, 2) = '__' THEN
          v_close := v_j;
          EXIT;
        END IF;
        v_j := v_j + 1;
      END LOOP;
      IF v_close > i + 2 THEN
        IF p_end = v_close THEN
          RETURN true;
        END IF;
        i := v_close + 2;
        CONTINUE;
      END IF;
    END IF;
    IF v_run = 1 THEN
      v_close := 0;
      v_j := i + 1;
      WHILE v_j <= n LOOP
        IF substr(v, v_j, 1) <> '_' THEN
          v_j := v_j + 1;
          CONTINUE;
        END IF;
        IF substr(v, v_j, 2) = '__' THEN
          v_j := v_j + 2;
          CONTINUE;
        END IF;
        IF v_j > i + 1 THEN
          v_close := v_j;
          EXIT;
        END IF;
        v_j := v_j + 1;
      END LOOP;
      IF v_close > 0 THEN
        IF p_end = v_close THEN
          RETURN true;
        END IF;
        i := v_close + 1;
        CONTINUE;
      END IF;
    END IF;
    i := i + GREATEST(v_run, 1);
  END LOOP;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION private.text_has_broadcast_mention(p_text text, p_word text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  v_word text := lower(COALESCE(p_word, ''));
  i integer := 1;
  n integer;
  v_rest text;
  v_url integer;
BEGIN
  IF v_word = '' THEN
    RETURN false;
  END IF;
  n := char_length(v);
  WHILE i <= n LOOP
    v_url := private.mention_url_span_len(v, i);
    IF v_url > 0 THEN
      i := i + v_url;
      CONTINUE;
    END IF;
    IF substr(v, i, 1) = '@' THEN
      v_rest := lower(substr(v, i + 1));
      IF v_rest LIKE v_word || '%' THEN
        IF private.mention_start_ok(v, i)
           AND private.mention_end_ok(v, i + 1 + char_length(v_word)) THEN
          RETURN true;
        END IF;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION private.strip_broadcast_mentions_chunk(p_chunk text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_chunk, '');
  v_out text := '';
  i integer := 1;
  n integer;
  v_ch text;
  v_rest text;
  v_word text;
  v_url integer;
BEGIN
  v := regexp_replace(v, '<@&[0-9a-fA-F-]{36}>', '', 'g');
  n := char_length(v);
  WHILE i <= n LOOP
    v_url := private.mention_url_span_len(v, i);
    IF v_url > 0 THEN
      v_out := v_out || substr(v, i, v_url);
      i := i + v_url;
      CONTINUE;
    END IF;
    v_ch := substr(v, i, 1);
    IF v_ch = '@' THEN
      v_rest := substr(v, i + 1);
      IF v_rest ~* '^everyone' THEN
        v_word := 'everyone';
      ELSIF v_rest ~* '^here' THEN
        v_word := 'here';
      ELSE
        v_word := NULL;
      END IF;
      IF v_word IS NOT NULL THEN
        IF private.mention_start_ok(v, i)
           AND private.mention_end_ok(v, i + 1 + char_length(v_word)) THEN
          i := i + 1 + char_length(v_word);
          CONTINUE;
        END IF;
      END IF;
    END IF;
    v_out := v_out || v_ch;
    i := i + 1;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.mention_char_is_word(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.hold_mention_urls(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.mention_url_span_len(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mention_start_ok(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mention_end_ok(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.text_has_broadcast_mention(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.strip_broadcast_mentions_chunk(text) FROM PUBLIC, anon, authenticated;
