-- Pass 35: AutoMod missed mention labels in poll options, vote timestamps
-- stayed client-writable, and report attachment caps were client-only.

CREATE OR REPLACE FUNCTION public.enforce_automod_on_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_server_id uuid;
  v_content text;
  v_keyword text;
  v_option jsonb;
  v_attach jsonb;
BEGIN
  IF NEW.channel_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.server_id INTO v_server_id
  FROM public.channels c
  WHERE c.id = NEW.channel_id;

  IF v_server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = v_server_id AND s.owner_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(v_server_id, NEW.user_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_content := COALESCE(NEW.content, '');
  IF NEW.poll IS NOT NULL THEN
    v_content := v_content || ' ' || COALESCE(NEW.poll->>'question', '');
    IF jsonb_typeof(NEW.poll->'options') = 'array' THEN
      FOR v_option IN SELECT value FROM jsonb_array_elements(NEW.poll->'options')
      LOOP
        IF jsonb_typeof(v_option) = 'string' THEN
          v_content := v_content || ' ' || trim(both '"' from v_option::text);
        ELSIF jsonb_typeof(v_option) = 'object' THEN
          v_content := v_content || ' ' || COALESCE(v_option->>'text', v_option->>'label', '');
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF jsonb_typeof(NEW.attachments) = 'array' THEN
    FOR v_attach IN SELECT value FROM jsonb_array_elements(NEW.attachments)
    LOOP
      IF jsonb_typeof(v_attach) = 'object' THEN
        v_content := v_content || ' ' || COALESCE(v_attach->>'name', '');
      END IF;
    END LOOP;
  END IF;

  IF COALESCE(NEW.attachment_url, '') <> '' THEN
    v_content := v_content || ' ' || NEW.attachment_url || ' ' ||
      regexp_replace(NEW.attachment_url, '^.*/', '');
  END IF;

  v_content := v_content || ' ' || private.automod_expand_mentions(v_server_id, v_content);
  v_keyword := private.automod_keyword_hit(v_server_id, v_content);

  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Message blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.stamp_vote_created_at()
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

DROP TRIGGER IF EXISTS report_votes_stamp_created_at ON public.report_votes;
CREATE TRIGGER report_votes_stamp_created_at
  BEFORE INSERT OR UPDATE ON public.report_votes
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_vote_created_at();

DROP TRIGGER IF EXISTS poll_votes_stamp_created_at ON public.poll_votes;
CREATE TRIGGER poll_votes_stamp_created_at
  BEFORE INSERT OR UPDATE ON public.poll_votes
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_vote_created_at();

REVOKE INSERT, UPDATE ON public.report_votes FROM authenticated, anon;
GRANT INSERT (report_id, user_id, direction) ON public.report_votes TO authenticated;
GRANT UPDATE (direction) ON public.report_votes TO authenticated;

REVOKE INSERT, UPDATE ON public.poll_votes FROM authenticated, anon;
GRANT INSERT (message_id, user_id, option_index) ON public.poll_votes TO authenticated;
GRANT UPDATE (option_index) ON public.poll_votes TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_report_attachment_caps()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF NEW.comment_id IS NULL THEN
    PERFORM 1 FROM public.reports WHERE id = NEW.report_id FOR UPDATE;
    SELECT count(*)::int INTO v_count
    FROM public.report_attachments
    WHERE report_id = NEW.report_id
      AND comment_id IS NULL;
    IF v_count >= 8 THEN
      RAISE EXCEPTION 'You can attach up to 8 images.';
    END IF;
  ELSE
    PERFORM 1 FROM public.report_comments WHERE id = NEW.comment_id FOR UPDATE;
    SELECT count(*)::int INTO v_count
    FROM public.report_attachments
    WHERE comment_id = NEW.comment_id;
    IF v_count >= 4 THEN
      RAISE EXCEPTION 'You can attach up to 4 images per comment.';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS report_attachments_enforce_caps ON public.report_attachments;
CREATE TRIGGER report_attachments_enforce_caps
  BEFORE INSERT ON public.report_attachments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_report_attachment_caps();

NOTIFY pgrst, 'reload schema';
