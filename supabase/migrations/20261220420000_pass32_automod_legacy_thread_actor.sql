-- AutoMod still skipped legacy attachment_url names, and thread-name scans
-- exempted the original creator instead of the member renaming the thread.

CREATE OR REPLACE FUNCTION private.automod_expand_mentions(p_server_id uuid, p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v text := COALESCE(p_text, '');
  rec record;
BEGIN
  IF p_server_id IS NULL OR v = '' THEN
    RETURN v;
  END IF;

  FOR rec IN
    SELECT p.id, COALESCE(NULLIF(sm.nickname, ''), p.username) AS label
    FROM public.server_members sm
    JOIN public.profiles p ON p.id = sm.user_id
    WHERE sm.server_id = p_server_id
  LOOP
    v := regexp_replace(
      v,
      '<@' || rec.id::text || '>',
      '@' || COALESCE(rec.label, ''),
      'gi'
    );
  END LOOP;

  FOR rec IN
    SELECT r.id, r.name
    FROM public.roles r
    WHERE r.server_id = p_server_id
  LOOP
    v := regexp_replace(
      v,
      '<@&' || rec.id::text || '>',
      '@' || COALESCE(rec.name, ''),
      'gi'
    );
  END LOOP;

  FOR rec IN
    SELECT c.id, c.name
    FROM public.channels c
    WHERE c.server_id = p_server_id
  LOOP
    v := regexp_replace(
      v,
      '<#' || rec.id::text || '>',
      '#' || COALESCE(rec.name, ''),
      'gi'
    );
  END LOOP;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_expand_mentions(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_automod_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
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

  v_content := v_content || ' ' || private.automod_expand_mentions(v_server_id, COALESCE(NEW.content, ''));
  v_keyword := private.automod_keyword_hit(v_server_id, v_content);

  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Message blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_automod_on_thread()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_keyword text;
  v_actor uuid := COALESCE(auth.uid(), NEW.creator_id);
BEGIN
  IF NEW.server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = v_actor
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(NEW.server_id, v_actor, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_keyword := private.automod_keyword_hit(NEW.server_id, COALESCE(NEW.name, ''));
  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Thread blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$$;
