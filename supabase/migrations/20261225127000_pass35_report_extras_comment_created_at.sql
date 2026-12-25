-- Pass 35: max-length report extras could exceed the 12000-byte cap, and
-- comment created_at was still client-writable.

ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_extra_len;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_extra_len
  CHECK (
    extra IS NULL
    OR (
      octet_length(extra::text) <= 36000
      AND char_length(COALESCE(extra->>'steps', '')) <= 4000
      AND char_length(COALESCE(extra->>'expected', '')) <= 2000
      AND char_length(COALESCE(extra->>'actual', '')) <= 2000
      AND char_length(COALESCE(extra->>'location', '')) <= 200
      AND char_length(COALESCE(extra->>'reported_username', '')) <= 64
      AND char_length(COALESCE(extra->>'what_happened', '')) <= 4000
      AND char_length(COALESCE(extra->>'context', '')) <= 200
    )
  );

CREATE OR REPLACE FUNCTION public.report_comments_stamp_created_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  NEW.created_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS report_comments_stamp_created_at ON public.report_comments;
CREATE TRIGGER report_comments_stamp_created_at
  BEFORE INSERT ON public.report_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.report_comments_stamp_created_at();

REVOKE INSERT, UPDATE ON public.report_comments FROM authenticated, anon;
GRANT INSERT (report_id, user_id, body) ON public.report_comments TO authenticated;
