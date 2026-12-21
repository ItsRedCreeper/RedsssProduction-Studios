-- Reports owner power follows the owner UUID, and image-only comments are valid.

CREATE OR REPLACE FUNCTION public.is_reports_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT (SELECT auth.uid()) = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid;
$$;

CREATE OR REPLACE FUNCTION private.reserve_reports_owner_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_base text;
  v_candidate text;
  v_suffix text;
  v_n integer := 2;
BEGIN
  IF NEW.id = '4b77ae68-aac8-42df-b392-1ef80b187100'::uuid THEN
    IF NEW.username IS DISTINCT FROM 'Red Creeper' THEN
      RAISE EXCEPTION 'The site owner username cannot be changed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.username IS DISTINCT FROM 'Red Creeper' THEN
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
$$;

ALTER TABLE public.report_comments
  DROP CONSTRAINT IF EXISTS report_comments_body_check;

ALTER TABLE public.report_comments
  ADD CONSTRAINT report_comments_body_check
  CHECK (char_length(body) <= 4000);
