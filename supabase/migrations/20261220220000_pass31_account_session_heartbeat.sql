-- Heartbeat used to insert a missing seat and treat any key mismatch as
-- already_in_use, including a seat older than 90 seconds. Claim already
-- allows takeover of a stale seat. Heartbeat should not recreate a seat
-- after logout, and a stale mismatch should follow the same 90-second rule.

CREATE OR REPLACE FUNCTION public.heartbeat_account_session(p_session_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  existing public.account_active_sessions%rowtype;
  stale_interval interval := interval '90 seconds';
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  if public.pending_google_email_link() then
    return jsonb_build_object('ok', false, 'error', 'pending_google_link');
  end if;

  if p_session_key is null or length(trim(p_session_key)) < 8 then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_key');
  end if;

  select * into existing
  from public.account_active_sessions
  where user_id = uid
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_seat');
  end if;

  if existing.session_key is distinct from p_session_key then
    if existing.updated_at > now() - stale_interval then
      return jsonb_build_object('ok', false, 'error', 'already_in_use');
    end if;
    update public.account_active_sessions
    set session_key = p_session_key, updated_at = now()
    where user_id = uid;
    return jsonb_build_object('ok', true);
  end if;

  update public.account_active_sessions
  set updated_at = now()
  where user_id = uid;

  return jsonb_build_object('ok', true);
end;
$function$;
