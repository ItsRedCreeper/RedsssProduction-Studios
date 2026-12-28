-- Pass 36: stamp report attachment timestamps, serialize single-choice poll votes,
-- persist online funding notes, and clean comment attachment storage.

CREATE OR REPLACE FUNCTION public.report_attachments_stamp_created_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
  ELSIF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS report_attachments_stamp_created_at ON public.report_attachments;
CREATE TRIGGER report_attachments_stamp_created_at
  BEFORE INSERT OR UPDATE ON public.report_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.report_attachments_stamp_created_at();

REVOKE INSERT, UPDATE ON public.report_attachments FROM authenticated, anon;
GRANT INSERT (
  report_id,
  comment_id,
  user_id,
  storage_path,
  mime_type,
  byte_size,
  sort_order
) ON public.report_attachments TO authenticated;
GRANT UPDATE (
  comment_id,
  storage_path,
  mime_type,
  byte_size,
  sort_order
) ON public.report_attachments TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_poll_vote_bounds()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_poll jsonb;
  v_len integer;
  v_multi boolean;
BEGIN
  SELECT m.poll INTO v_poll
  FROM public.messages m
  WHERE m.id = NEW.message_id AND m.message_kind = 'poll'
  FOR UPDATE;

  IF v_poll IS NULL THEN
    RAISE EXCEPTION 'Not a poll';
  END IF;

  v_len := jsonb_array_length(COALESCE(v_poll -> 'options', '[]'::jsonb));
  IF NEW.option_index < 0 OR NEW.option_index >= v_len THEN
    RAISE EXCEPTION 'Invalid poll option';
  END IF;

  IF COALESCE((v_poll ->> 'closed')::boolean, false) THEN
    RAISE EXCEPTION 'Poll is closed';
  END IF;

  v_multi := COALESCE((v_poll ->> 'allowMultiple')::boolean, false)
          OR COALESCE((v_poll ->> 'allow_multiple')::boolean, false);
  IF NOT v_multi THEN
    DELETE FROM public.poll_votes
    WHERE message_id = NEW.message_id
      AND user_id = NEW.user_id
      AND option_index IS DISTINCT FROM NEW.option_index;
  END IF;

  RETURN NEW;
END;
$function$;

DROP FUNCTION IF EXISTS public.record_online_funding_contribution(uuid, numeric, text, text, text);

CREATE OR REPLACE FUNCTION public.record_online_funding_contribution(
  p_user_id uuid,
  p_amount numeric,
  p_name text DEFAULT NULL::text,
  p_stripe_checkout_session_id text DEFAULT NULL::text,
  p_stripe_payment_intent_id text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text
)
 RETURNS funding_contributions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  existing public.funding_contributions;
  inserted public.funding_contributions;
  profile_name text;
  donor_name text;
  donor_note text;
  session_id text := nullif(btrim(coalesce(p_stripe_checkout_session_id, '')), '');
  intent_id text := nullif(btrim(coalesce(p_stripe_payment_intent_id, '')), '');
begin
  if p_user_id is null then
    raise exception 'user_id required';
  end if;

  if p_amount is null or p_amount < 0.01 or p_amount > 10000 then
    raise exception 'invalid amount';
  end if;

  if session_id is null and intent_id is null then
    raise exception 'stripe id required';
  end if;

  donor_note := nullif(btrim(coalesce(p_note, '')), '');
  if donor_note is not null and char_length(donor_note) > 500 then
    raise exception 'note too long';
  end if;

  if intent_id is not null then
    select * into existing
    from public.funding_contributions
    where stripe_payment_intent_id = intent_id
    limit 1;
    if found then
      if existing.note is null and donor_note is not null then
        update public.funding_contributions
        set note = donor_note
        where id = existing.id
        returning * into existing;
      end if;
      return existing;
    end if;
  end if;

  if session_id is not null then
    select * into existing
    from public.funding_contributions
    where stripe_checkout_session_id = session_id
    limit 1;
    if found then
      if existing.note is null and donor_note is not null then
        update public.funding_contributions
        set note = donor_note
        where id = existing.id
        returning * into existing;
      end if;
      return existing;
    end if;
  end if;

  select username into profile_name
  from public.profiles
  where id = p_user_id;

  if profile_name is null then
    raise exception 'profile not found';
  end if;

  donor_name := left(coalesce(nullif(btrim(p_name), ''), profile_name), 150);

  begin
    insert into public.funding_contributions (
      user_id,
      name,
      amount,
      method,
      note,
      created_by,
      stripe_checkout_session_id,
      stripe_payment_intent_id
    )
    values (
      p_user_id,
      donor_name,
      round(p_amount::numeric, 2),
      'online',
      donor_note,
      p_user_id,
      session_id,
      intent_id
    )
    returning * into inserted;

    return inserted;
  exception
    when unique_violation then
      if intent_id is not null then
        select * into existing
        from public.funding_contributions
        where stripe_payment_intent_id = intent_id
        limit 1;
        if found then return existing; end if;
      end if;
      if session_id is not null then
        select * into existing
        from public.funding_contributions
        where stripe_checkout_session_id = session_id
        limit 1;
        if found then return existing; end if;
      end if;
      raise;
  end;
end;
$function$;

REVOKE ALL ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_funding_contribution(uuid, numeric, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.cleanup_report_comment_attachment_objects()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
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

DROP TRIGGER IF EXISTS report_comments_cleanup_attachment_objects ON public.report_comments;
CREATE TRIGGER report_comments_cleanup_attachment_objects
  BEFORE DELETE ON public.report_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_report_comment_attachment_objects();
