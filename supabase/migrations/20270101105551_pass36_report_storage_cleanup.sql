-- Pass 36: stop SQL-orphaning report comment files, and let report
-- authors remove every attachment on their report while it still exists.

CREATE OR REPLACE FUNCTION public.cleanup_report_comment_attachment_objects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Storage blobs must be removed through the Storage API. A SQL delete of
  -- storage.objects only drops metadata and leaves the file in the bucket.
  RETURN OLD;
END;
$function$;

DROP POLICY IF EXISTS report_storage_select ON storage.objects;
CREATE POLICY report_storage_select
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'report-attachments'
  AND (
    is_reports_owner()
    OR owner = (SELECT auth.uid())
    OR owner_id = ((SELECT auth.uid()))::text
    OR EXISTS (
      SELECT 1
      FROM public.reports r
      WHERE (r.id)::text = (storage.foldername(objects.name))[1]
        AND (
          r.visibility = 'public'
          OR r.user_id = (SELECT auth.uid())
          OR is_reports_owner()
        )
    )
  )
);

DROP POLICY IF EXISTS report_storage_delete ON storage.objects;
CREATE POLICY report_storage_delete
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'report-attachments'
  AND (
    is_reports_owner()
    OR owner = (SELECT auth.uid())
    OR owner_id = ((SELECT auth.uid()))::text
    OR EXISTS (
      SELECT 1
      FROM public.reports r
      WHERE (r.id)::text = (storage.foldername(objects.name))[1]
        AND r.user_id = (SELECT auth.uid())
    )
  )
);
