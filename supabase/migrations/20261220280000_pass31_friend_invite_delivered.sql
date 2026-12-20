-- Friend-invite rows were treated as delivered as soon as they existed.
-- Track delivery separately so a failed DM can be retried, and leftover
-- non-member rows do not stay Invited after someone leaves.

ALTER TABLE public.server_friend_invites
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

UPDATE public.server_friend_invites i
SET delivered_at = COALESCE(i.delivered_at, i.created_at)
WHERE i.delivered_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.server_members sm
    WHERE sm.server_id = i.server_id
      AND sm.user_id = i.invitee_id
  );

DROP POLICY IF EXISTS "Inviters can mark own friend invites delivered" ON public.server_friend_invites;
CREATE POLICY "Inviters can mark own friend invites delivered"
  ON public.server_friend_invites
  FOR UPDATE
  TO authenticated
  USING (inviter_id = (SELECT auth.uid()))
  WITH CHECK (inviter_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION private.freeze_friend_invite_keys()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NEW.server_id IS DISTINCT FROM OLD.server_id
     OR NEW.inviter_id IS DISTINCT FROM OLD.inviter_id
     OR NEW.invitee_id IS DISTINCT FROM OLD.invitee_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Friend invite keys cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_freeze_friend_invite_keys ON public.server_friend_invites;
CREATE TRIGGER trg_freeze_friend_invite_keys
  BEFORE UPDATE ON public.server_friend_invites
  FOR EACH ROW
  EXECUTE FUNCTION private.freeze_friend_invite_keys();
