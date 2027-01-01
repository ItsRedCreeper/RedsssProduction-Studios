-- Repair hold_mention_urls so bare URLs, including those with >, are held.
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
