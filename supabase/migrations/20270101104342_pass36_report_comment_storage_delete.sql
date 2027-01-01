-- Pass 36: unblock comment/report deletes, require stored report files,
-- and keep report-body attachments out of comment paths.

CREATE OR REPLACE FUNCTION public.cleanup_report_comment_attachment_objects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- storage.protect_delete blocks direct deletes unless this GUC is set
  -- for the current transaction, matching Storage lifecycle cleanup.
  PERFORM set_config('storage.allow_delete_query', 'true', true);
  DELETE FROM storage.objects
  WHERE bucket_id = 'report-attachments'
    AND name IN (
      SELECT storage_path
      FROM public.report_attachments
      WHERE comment_id = OLD.id
    );
  RETURN OLD;
END;
$function$;

DROP POLICY IF EXISTS report_attachments_insert ON public.report_attachments;
CREATE POLICY report_attachments_insert
  ON public.report_attachments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND position('..' in storage_path) = 0
    AND EXISTS (
      SELECT 1
      FROM storage.objects o
      WHERE o.bucket_id = 'report-attachments'
        AND o.name = storage_path
    )
    AND (
      (
        comment_id IS NULL
        AND storage_path LIKE (report_id::text || '/%')
        AND storage_path NOT LIKE (report_id::text || '/comments/%')
        AND EXISTS (
          SELECT 1
          FROM public.reports r
          WHERE r.id = report_attachments.report_id
            AND (
              r.user_id = (SELECT auth.uid())
              OR public.is_reports_owner()
            )
        )
      )
      OR (
        comment_id IS NOT NULL
        AND storage_path LIKE (
          report_id::text || '/comments/' || comment_id::text || '/%'
        )
        AND EXISTS (
          SELECT 1
          FROM public.report_comments c
          JOIN public.reports r ON r.id = c.report_id
          WHERE c.id = report_attachments.comment_id
            AND c.report_id = report_attachments.report_id
            AND c.user_id = (SELECT auth.uid())
            AND (
              r.visibility = 'public'
              OR r.user_id = (SELECT auth.uid())
              OR public.is_reports_owner()
            )
        )
      )
    )
  );
