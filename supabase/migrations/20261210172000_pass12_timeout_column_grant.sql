-- Table-level SELECT overrides the earlier column revoke. Keep timeout end
-- times off the member row and leave the other membership columns readable.

REVOKE SELECT ON public.server_members FROM authenticated, anon;

GRANT SELECT (server_id, user_id, role_id, joined_at, nickname)
  ON public.server_members TO authenticated, anon;
