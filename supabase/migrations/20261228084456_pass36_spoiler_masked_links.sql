-- Pass 36: keep spoilered markdown-link destinations hidden in notification
-- previews, including labels with `]` and balanced destination parentheses.

CREATE OR REPLACE FUNCTION private.hide_masked_link_destinations(
  p_text text,
  p_hide_bars boolean
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_text, '');
  v_out text := '';
  i integer := 1;
  v_len integer;
  v_rel integer;
  v_open integer;
  v_mid integer;
  v_label text;
  v_dest text;
  v_dest_len integer;
  v_dest_i integer;
  v_depth integer;
  v_ch text;
  v_ok boolean;
  v_hide boolean;
BEGIN
  v_len := char_length(v);
  WHILE i <= v_len LOOP
    v_rel := position('[' in substr(v, i));
    IF v_rel = 0 THEN
      v_out := v_out || substr(v, i);
      EXIT;
    END IF;
    v_open := i + v_rel - 1;
    v_out := v_out || substr(v, i, v_open - i);

    v_rel := position('](' in substr(v, v_open + 1));
    IF v_rel = 0 THEN
      v_out := v_out || substr(v, v_open);
      EXIT;
    END IF;
    v_mid := v_open + v_rel;
    v_label := substr(v, v_open + 1, v_mid - v_open - 1);
    v_dest := substr(v, v_mid + 2);
    IF v_dest !~* '^https?://' THEN
      v_out := v_out || '[';
      i := v_open + 1;
      CONTINUE;
    END IF;

    v_dest_len := char_length(v_dest);
    v_dest_i := 1;
    v_depth := 0;
    v_ok := true;
    WHILE v_dest_i <= v_dest_len LOOP
      v_ch := substr(v_dest, v_dest_i, 1);
      IF v_ch ~ '[[:space:]]' THEN
        v_ok := false;
        EXIT;
      END IF;
      IF v_ch = '(' THEN
        v_depth := v_depth + 1;
      ELSIF v_ch = ')' THEN
        IF v_depth = 0 THEN
          EXIT;
        END IF;
        v_depth := v_depth - 1;
      END IF;
      v_dest_i := v_dest_i + 1;
    END LOOP;

    IF NOT v_ok
       OR v_dest_i > v_dest_len
       OR substr(v_dest, v_dest_i, 1) <> ')'
       OR v_dest_i = 1 THEN
      v_out := v_out || '[';
      i := v_open + 1;
      CONTINUE;
    END IF;

    IF p_hide_bars THEN
      v_hide := position('||' in v_label) > 0;
    ELSE
      v_hide := position('Spoiler' in v_label) > 0;
    END IF;

    IF v_hide THEN
      v_out := v_out || '[' || v_label || '](Spoiler)';
    ELSE
      v_out := v_out || substr(v, v_open, v_mid + 1 + v_dest_i - v_open + 1);
    END IF;
    i := v_mid + 2 + v_dest_i;
  END LOOP;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.hide_masked_link_destinations(text, boolean)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.notification_preview_body(
  p_content text,
  p_server_id uuid DEFAULT NULL,
  p_recipient_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v text := COALESCE(p_content, '');
  rec record;
  v_label text;
  v_channel_id uuid;
  v_role_server uuid;
  v_held text[];
  v_masked text;
  i integer;
BEGIN
  SELECT h.held, h.masked INTO v_held, v_masked
  FROM private.hold_preview_code(v) AS h;
  v := COALESCE(v_masked, v);
  v := private.hide_masked_link_destinations(v, true);
  v := regexp_replace(v, '\|\|.*?\|\|', 'Spoiler', 'g');
  v := private.hide_masked_link_destinations(v, false);
  IF v_held IS NOT NULL THEN
    FOR i IN 1..COALESCE(array_length(v_held, 1), 0) LOOP
      v := replace(v, chr(30) || 'HOLD' || i::text || chr(30), v_held[i]);
    END LOOP;
  END IF;
  v := regexp_replace(
    v,
    '<a?:([A-Za-z0-9_]+):[0-9a-fA-F-]{36}>',
    ':\1:',
    'g'
  );

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<@([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    IF private.recipient_can_see_mention_user(
      p_recipient_id,
      rec.id::uuid,
      p_server_id
    ) THEN
      SELECT p.username INTO v_label
      FROM public.profiles p
      WHERE p.id = rec.id::uuid;
    END IF;
    v := replace(v, '<@' || rec.id || '>', '@' || COALESCE(v_label, 'unknown'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    SELECT r.name, r.server_id INTO v_label, v_role_server
    FROM public.roles r
    WHERE r.id = rec.id::uuid
      AND (p_server_id IS NULL OR r.server_id = p_server_id);
    IF v_label IS NOT NULL
       AND p_recipient_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.server_members sm
         WHERE sm.server_id = v_role_server
           AND sm.user_id = p_recipient_id
       ) THEN
      v_label := NULL;
    END IF;
    v := replace(v, '<@&' || rec.id || '>', '@' || COALESCE(v_label, 'unknown-role'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<#([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    v_label := NULL;
    v_channel_id := rec.id::uuid;
    IF p_recipient_id IS NULL
       OR private.has_channel_permission_for(p_recipient_id, v_channel_id, 'VIEW_CHANNEL') THEN
      SELECT c.name INTO v_label
      FROM public.channels c
      WHERE c.id = v_channel_id
        AND (p_server_id IS NULL OR c.server_id = p_server_id);
    END IF;
    v := replace(v, '<#' || rec.id || '>', '#' || COALESCE(v_label, 'unknown-channel'));
  END LOOP;

  v := regexp_replace(v, '<(https?://[^>\s]+)>', '\1', 'gi');
  v := regexp_replace(v, '<[^>]+>', '', 'g');
  RETURN left(v, 160);
END;
$function$;

REVOKE ALL ON FUNCTION private.notification_preview_body(text, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
