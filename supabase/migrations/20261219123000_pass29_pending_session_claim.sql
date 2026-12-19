-- Pass 29: a pending Google link must not take the single active session seat.

CREATE OR REPLACE FUNCTION public.claim_account_session(p_session_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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
    return jsonb_build_object('ok', false, 'error', 'bad_session_key');
  end if;
  select * into existing from public.account_active_sessions where user_id = uid for update;
  if found then
    if existing.session_key = p_session_key then
      update public.account_active_sessions set updated_at = now() where user_id = uid;
      return jsonb_build_object('ok', true);
    end if;
    if existing.updated_at > now() - stale_interval then
      return jsonb_build_object('ok', false, 'error', 'already_in_use');
    end if;
  end if;
  insert into public.account_active_sessions (user_id, session_key, updated_at)
  values (uid, p_session_key, now())
  on conflict (user_id) do update
    set session_key = excluded.session_key, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true);
end;
$$;
