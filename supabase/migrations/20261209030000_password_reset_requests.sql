-- Owner-approved temporary password reset requests (no email).

CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  identifier text NOT NULL,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'processing', 'handled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz,
  handled_by uuid REFERENCES auth.users (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS password_reset_requests_status_created_idx
  ON public.password_reset_requests (status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS password_reset_requests_one_open_per_user_idx
  ON public.password_reset_requests (user_id)
  WHERE status = 'open';

ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;

-- No direct client access; all reads/writes go through service-role API routes.
REVOKE ALL ON TABLE public.password_reset_requests FROM PUBLIC;
REVOKE ALL ON TABLE public.password_reset_requests FROM anon, authenticated;
GRANT ALL ON TABLE public.password_reset_requests TO service_role;
