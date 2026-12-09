-- Allow images on report comments via report_attachments.comment_id

ALTER TABLE public.report_attachments
  ADD COLUMN IF NOT EXISTS comment_id uuid REFERENCES public.report_comments (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS report_attachments_comment_id_idx
  ON public.report_attachments (comment_id)
  WHERE comment_id IS NOT NULL;

-- Report-level attachments keep comment_id null; comment attachments require matching report.

DROP POLICY IF EXISTS "report_attachments_insert" ON public.report_attachments;
CREATE POLICY "report_attachments_insert"
  ON public.report_attachments FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.id = report_id
        AND (
          r.visibility = 'public'
          OR r.user_id = (SELECT auth.uid())
          OR public.is_reports_owner()
        )
    )
    AND (
      comment_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.report_comments c
        WHERE c.id = comment_id
          AND c.report_id = report_id
          AND c.user_id = (SELECT auth.uid())
      )
    )
    AND (
      -- Existing report-body attachments: author/owner only
      (
        comment_id IS NULL
        AND EXISTS (
          SELECT 1 FROM public.reports r
          WHERE r.id = report_id
            AND (
              r.user_id = (SELECT auth.uid())
              OR public.is_reports_owner()
            )
        )
      )
      -- Comment attachments: any user who can comment (same as report_comments_insert)
      OR comment_id IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "report_attachments_delete" ON public.report_attachments;
CREATE POLICY "report_attachments_delete"
  ON public.report_attachments FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.id = report_id
        AND (
          r.user_id = (SELECT auth.uid())
          OR public.is_reports_owner()
        )
    )
  );

-- Storage insert: allow commenters (anyone who can see the report) to upload under report_id/
DROP POLICY IF EXISTS "report_storage_insert" ON storage.objects;
CREATE POLICY "report_storage_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'report-attachments'
    AND EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.id::text = (storage.foldername(name))[1]
        AND (
          r.visibility = 'public'
          OR r.user_id = (SELECT auth.uid())
          OR public.is_reports_owner()
        )
    )
  );
