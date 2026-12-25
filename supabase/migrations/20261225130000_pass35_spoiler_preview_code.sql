-- Pass 35: notification previews rewrote spoiler markers inside code and
-- leaked spoilered markdown-link destinations.

CREATE OR REPLACE FUNCTION private.hold_preview_code(p_content text, OUT held text[], OUT masked text)
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v text := COALESCE(p_content, '');
  v_out text := '';
  v_fence integer;
  v_tick integer;
  v_close integer;
BEGIN
  held := '{}';
  WHILE v <> '' LOOP
    v_fence := position('```' in v);
    v_tick := position('`' in v);
    IF v_fence = 0 AND v_tick = 0 THEN
      v_out := v_out || v;
      EXIT;
    END IF;
    IF v_fence > 0 AND (v_tick = 0 OR v_fence <= v_tick) THEN
      v_out := v_out || substr(v, 1, v_fence - 1);
      v := substr(v, v_fence);
      v_close := position('```' in substr(v, 4));
      IF v_close = 0 THEN
        held := held || v;
        v_out := v_out || ('HOLD' || array_length(held, 1)::text || 'HOLD');
        EXIT;
      END IF;
      held := held || substr(v, 1, v_close + 5);
      v_out := v_out || ('HOLD' || array_length(held, 1)::text || 'HOLD');
      v := substr(v, v_close + 6);
      CONTINUE;
    END IF;
    v_out := v_out || substr(v, 1, v_tick - 1);
    v := substr(v, v_tick);
    v_close := position('`' in substr(v, 2));
    IF v_close = 0 THEN
      v_out := v_out || v;
      EXIT;
    END IF;
    held := held || substr(v, 1, v_close + 1);
    v_out := v_out || ('HOLD' || array_length(held, 1)::text || 'HOLD');
    v := substr(v, v_close + 2);
  END LOOP;
  masked := v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.hold_preview_code(text) FROM PUBLIC, anon, authenticated;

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
  v := regexp_replace(v, '\|\|.*?\|\|', 'Spoiler', 'g');
  v := regexp_replace(
    v,
    '\[([^\]]*Spoiler[^\]]*)\]\((https?://[^\s)]+)\)',
    '[\1](Spoiler)',
    'gi'
  );
  IF v_held IS NOT NULL THEN
    FOR i IN 1..COALESCE(array_length(v_held, 1), 0) LOOP
      v := replace(v, 'HOLD' || i::text || 'HOLD', v_held[i]);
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
