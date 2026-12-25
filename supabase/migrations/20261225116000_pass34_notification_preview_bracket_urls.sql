-- Mention notification previews stripped Discord no-embed URLs with leftover tags.

CREATE OR REPLACE FUNCTION private.notification_preview_body(
  p_content text,
  p_server_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v text := COALESCE(p_content, '');
  rec record;
  v_label text;
BEGIN
  v := regexp_replace(v, '\|\|.*?\|\|', 'Spoiler', 'g');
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
    SELECT p.username INTO v_label
    FROM public.profiles p
    WHERE p.id = rec.id::uuid;
    v := replace(v, '<@' || rec.id || '>', '@' || COALESCE(v_label, 'unknown'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<@&([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    SELECT r.name INTO v_label
    FROM public.roles r
    WHERE r.id = rec.id::uuid
      AND (p_server_id IS NULL OR r.server_id = p_server_id);
    v := replace(v, '<@&' || rec.id || '>', '@' || COALESCE(v_label, 'role'));
  END LOOP;

  FOR rec IN
    SELECT DISTINCT (m)[1] AS id
    FROM regexp_matches(v, '<#([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    SELECT c.name INTO v_label
    FROM public.channels c
    WHERE c.id = rec.id::uuid;
    v := replace(v, '<#' || rec.id || '>', '#' || COALESCE(v_label, 'channel'));
  END LOOP;

  v := regexp_replace(v, '<(https?://[^>\s]+)>', '\1', 'gi');
  v := regexp_replace(v, '<[^>]+>', '', 'g');
  RETURN left(v, 160);
END;
$$;

REVOKE ALL ON FUNCTION private.notification_preview_body(text, uuid)
  FROM PUBLIC, anon, authenticated;
