-- The reserved reports-owner name is rewritten on insert after the length
-- check. `user_` plus a 32-character uuid is 37 characters, which breaks the
-- 3–32 username rule. Keep the replacement inside that limit.

CREATE OR REPLACE FUNCTION private.reserve_reports_owner_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_base text;
  v_candidate text;
  v_suffix text;
  v_n integer := 2;
BEGIN
  IF NEW.username IS DISTINCT FROM 'Red Creeper' THEN
    RETURN NEW;
  END IF;
  IF NEW.id = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    v_base := 'user_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
    v_candidate := v_base;
    WHILE EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE lower(p.username) = lower(v_candidate)
        AND p.id IS DISTINCT FROM NEW.id
    ) LOOP
      v_suffix := v_n::text;
      v_candidate := left(v_base, greatest(3, 32 - char_length(v_suffix))) || v_suffix;
      v_n := v_n + 1;
      IF v_n > 10000 THEN
        v_candidate := 'u' || substr(replace(NEW.id::text, '-', ''), 1, 15);
        EXIT;
      END IF;
    END LOOP;
    NEW.username := v_candidate;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'That username is reserved';
END;
$function$;

REVOKE ALL ON FUNCTION private.reserve_reports_owner_username() FROM PUBLIC, anon, authenticated;
