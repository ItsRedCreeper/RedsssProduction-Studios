-- Pass 36: mention and reply inbox reads call recipient_ignores_author from
-- the invoker visibility helper, so authenticated needs EXECUTE.

GRANT EXECUTE ON FUNCTION private.recipient_ignores_author(uuid, uuid) TO authenticated;
