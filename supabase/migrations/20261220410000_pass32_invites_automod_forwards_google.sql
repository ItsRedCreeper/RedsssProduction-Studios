-- Channel Create Invite allows were ignored by invite RLS. AutoMod skipped
-- visible mention labels and thread names. Re-forwarding a scoped attachment
-- required access to the original channel/DM. Pending Google-link sessions
-- could still change password or email through GoTrue.

CREATE OR REPLACE FUNCTION private.user_has_pending_google_link(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'auth', 'public'
AS $$
DECLARE
  email_created timestamptz;
  google_created timestamptz;
  confirmed_at timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT i.created_at INTO email_created
  FROM auth.identities i
  WHERE i.user_id = p_user_id AND i.provider = 'email'
  ORDER BY i.created_at ASC
  LIMIT 1;

  SELECT i.created_at INTO google_created
  FROM auth.identities i
  WHERE i.user_id = p_user_id AND i.provider = 'google'
  ORDER BY i.created_at DESC
  LIMIT 1;

  IF email_created IS NULL OR google_created IS NULL THEN
    RETURN false;
  END IF;

  IF email_created >= google_created THEN
    RETURN false;
  END IF;

  SELECT c.confirmed_at INTO confirmed_at
  FROM public.google_link_confirmations c
  WHERE c.user_id = p_user_id;

  IF confirmed_at IS NOT NULL AND confirmed_at >= google_created THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.user_has_pending_google_link(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_pending_google_auth_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role text := COALESCE(auth.jwt() ->> 'role', '');
BEGIN
  IF NEW.encrypted_password IS NOT DISTINCT FROM OLD.encrypted_password
     AND NEW.email IS NOT DISTINCT FROM OLD.email THEN
    RETURN NEW;
  END IF;
  -- Owner/service password resets run without an authenticated user JWT.
  IF v_role IS DISTINCT FROM 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF private.user_has_pending_google_link(NEW.id) THEN
    RAISE EXCEPTION 'Confirm Google account link first';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_pending_google_auth_update ON auth.users;
CREATE TRIGGER trg_enforce_pending_google_auth_update
  BEFORE UPDATE OF encrypted_password, email ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_pending_google_auth_update();

DROP POLICY IF EXISTS "Members can create invites" ON public.invites;
CREATE POLICY "Members can create invites"
  ON public.invites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = creator_id
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    AND (
      private.has_server_permission(server_id, 'CREATE_INVITES')
      OR (
        channel_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.channels c
          WHERE c.id = invites.channel_id
            AND c.server_id = invites.server_id
        )
        AND private.has_channel_permission(channel_id, 'CREATE_INVITES')
      )
    )
  );

DROP POLICY IF EXISTS "Invite creators can view server invites" ON public.invites;
CREATE POLICY "Invite creators can view server invites"
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(is_permanent, false) = true
    AND private.has_server_permission(server_id, 'CREATE_INVITES')
  );

DROP POLICY IF EXISTS "Members can view invites" ON public.invites;
CREATE POLICY "Members can view invites"
  ON public.invites
  FOR SELECT
  TO authenticated
  USING (
    (
      creator_id = (SELECT auth.uid())
      AND (
        private.has_server_permission(server_id, 'CREATE_INVITES')
        OR (
          channel_id IS NOT NULL
          AND private.has_channel_permission(channel_id, 'CREATE_INVITES')
        )
      )
    )
    OR EXISTS (
      SELECT 1 FROM public.servers s
      WHERE s.id = invites.server_id
        AND s.owner_id = (SELECT auth.uid())
    )
    OR private.has_server_permission(server_id, 'MANAGE_SERVER')
    OR private.has_server_permission(server_id, 'ADMINISTRATOR')
  );

DROP POLICY IF EXISTS "Members can create friend invites" ON public.server_friend_invites;
CREATE POLICY "Members can create friend invites"
  ON public.server_friend_invites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    inviter_id = (SELECT auth.uid())
    AND private.is_server_member(server_id)
    AND NOT private.member_is_timed_out(server_id, (SELECT auth.uid()))
    AND (
      EXISTS (
        SELECT 1 FROM public.servers s
        WHERE s.id = server_friend_invites.server_id
          AND s.owner_id = (SELECT auth.uid())
      )
      OR (
        EXISTS (
          SELECT 1 FROM public.servers s
          WHERE s.id = server_friend_invites.server_id
            AND COALESCE(s.invites_paused, false) = false
        )
        AND (
          private.has_server_permission(server_id, 'CREATE_INVITES')
          OR EXISTS (
            SELECT 1 FROM public.channels c
            WHERE c.server_id = server_friend_invites.server_id
              AND private.has_channel_permission(c.id, 'CREATE_INVITES')
          )
        )
      )
    )
    AND NOT private.users_are_blocked(inviter_id, invitee_id)
    AND NOT private.users_are_ignored(inviter_id, invitee_id)
    AND NOT private.users_are_ignored(invitee_id, inviter_id)
    AND EXISTS (
      SELECT 1 FROM public.friends f
      WHERE f.status = 'accepted'
        AND (
          (f.user_id = server_friend_invites.inviter_id AND f.friend_id = server_friend_invites.invitee_id)
          OR (f.user_id = server_friend_invites.invitee_id AND f.friend_id = server_friend_invites.inviter_id)
        )
    )
  );

CREATE OR REPLACE FUNCTION private.attachment_path_allowed(
  p_url text,
  p_user_id uuid,
  p_channel_id uuid,
  p_conversation_id uuid,
  p_is_forward boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  path text;
  parts text[];
  uploader text;
  scope_id uuid;
BEGIN
  IF p_url IS NULL OR length(p_url) = 0 THEN
    RETURN true;
  END IF;
  path := private.attachment_storage_path(p_url);
  IF path IS NULL THEN
    RETURN false;
  END IF;
  IF path LIKE '%..%' OR left(path, 1) = '/' THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'message-attachments' AND o.name = path
  ) THEN
    RETURN false;
  END IF;

  parts := string_to_array(path, '/');
  IF parts[1] IN ('c', 'd') THEN
    uploader := parts[3];
  ELSE
    uploader := parts[1];
  END IF;

  IF parts[1] = 'c'
     AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF NOT COALESCE(p_is_forward, false)
       AND (p_channel_id IS NULL OR p_channel_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    IF uploader = p_user_id::text
       AND private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND (
         COALESCE(p_is_forward, false)
         OR p_channel_id IS NOT DISTINCT FROM scope_id
       ) THEN
      RETURN true;
    END IF;
    IF private.has_channel_permission_for(p_user_id, scope_id, 'VIEW_CHANNEL')
       AND NOT private.viewer_hides_author(NULLIF(uploader, '')::uuid)
       AND EXISTS (
         SELECT 1
         FROM public.messages m
         WHERE m.channel_id = scope_id
           AND (
             private.attachment_mentions(coalesce(m.attachment_url, ''), path)
             OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
           )
           AND (
             private.has_channel_permission_for(p_user_id, scope_id, 'READ_MESSAGE_HISTORY')
             OR m.created_at >= timezone('utc', now()) - interval '1 minute'
           )
           AND NOT private.viewer_hides_author(m.user_id)
       ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(m.user_id)
    ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
    ) THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  IF parts[1] = 'd'
     AND parts[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    scope_id := parts[2]::uuid;
    IF NOT COALESCE(p_is_forward, false)
       AND (p_conversation_id IS NULL OR p_conversation_id IS DISTINCT FROM scope_id) THEN
      RETURN false;
    END IF;
    IF public.is_dm_participant(scope_id) THEN
      IF private.users_are_blocked(p_user_id, NULLIF(uploader, '')::uuid)
         OR EXISTS (
           SELECT 1 FROM public.ignored_users iu
           WHERE iu.ignorer_id = p_user_id
             AND iu.ignored_id = NULLIF(uploader, '')::uuid
         ) THEN
        RETURN false;
      END IF;
      IF uploader = p_user_id::text THEN
        RETURN true;
      END IF;
      IF EXISTS (
        SELECT 1
        FROM public.dm_messages d
        WHERE d.conversation_id = scope_id
          AND (
            private.attachment_mentions(coalesce(d.attachment_url, ''), path)
            OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
          )
          AND NOT private.viewer_hides_author(d.user_id)
      ) THEN
        RETURN true;
      END IF;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(m.user_id)
    ) THEN
      RETURN true;
    END IF;
    IF COALESCE(p_is_forward, false) AND EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
    ) THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  IF parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND array_length(parts, 1) = 2 THEN
    IF uploader = p_user_id::text THEN
      RETURN true;
    END IF;
    IF NOT COALESCE(p_is_forward, false) THEN
      RETURN false;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE (
          private.attachment_mentions(coalesce(m.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(m.attachments::text, ''), path)
        )
        AND private.has_channel_permission_for(p_user_id, m.channel_id, 'VIEW_CHANNEL')
        AND (
          private.has_channel_permission_for(p_user_id, m.channel_id, 'READ_MESSAGE_HISTORY')
          OR m.created_at >= timezone('utc', now()) - interval '1 minute'
        )
        AND NOT private.viewer_hides_author(m.user_id)
    ) OR EXISTS (
      SELECT 1
      FROM public.dm_messages d
      WHERE (
          private.attachment_mentions(coalesce(d.attachment_url, ''), path)
          OR private.attachment_mentions(coalesce(d.attachments::text, ''), path)
        )
        AND public.is_dm_participant(d.conversation_id)
        AND NOT private.viewer_hides_author(d.user_id)
    );
  END IF;

  RETURN false;
END;
$$;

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
    v := replace(v, '<@' || rec.id::text || '>', '@' || COALESCE(rec.label, ''));
  END LOOP;

  FOR rec IN
    SELECT r.id, r.name
    FROM public.roles r
    WHERE r.server_id = p_server_id
  LOOP
    v := replace(v, '<@&' || rec.id::text || '>', '@' || COALESCE(rec.name, ''));
  END LOOP;

  FOR rec IN
    SELECT c.id, c.name
    FROM public.channels c
    WHERE c.server_id = p_server_id
  LOOP
    v := replace(v, '<#' || rec.id::text || '>', '#' || COALESCE(rec.name, ''));
  END LOOP;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_expand_mentions(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.automod_keyword_hit(p_server_id uuid, p_text text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_content text;
  v_keyword text;
BEGIN
  v_content := private.automod_normalize(p_text);
  IF v_content = '' THEN
    RETURN NULL;
  END IF;

  SELECT kw INTO v_keyword
  FROM public.server_automod_rules r
  CROSS JOIN LATERAL unnest(COALESCE(r.keywords, ARRAY[]::text[])) AS kw
  WHERE r.server_id = p_server_id
    AND r.enabled = true
    AND r.action = 'block'
    AND length(private.automod_normalize(kw)) > 0
    AND position(private.automod_normalize(kw) IN v_content) > 0
  LIMIT 1;

  RETURN v_keyword;
END;
$$;

REVOKE ALL ON FUNCTION private.automod_keyword_hit(uuid, text) FROM PUBLIC, anon, authenticated;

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
BEGIN
  IF NEW.server_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.servers s
    WHERE s.id = NEW.server_id AND s.owner_id = NEW.creator_id
  ) THEN
    RETURN NEW;
  END IF;

  IF private.has_server_permission_for(NEW.server_id, NEW.creator_id, 'ADMINISTRATOR') THEN
    RETURN NEW;
  END IF;

  v_keyword := private.automod_keyword_hit(NEW.server_id, COALESCE(NEW.name, ''));
  IF v_keyword IS NOT NULL THEN
    RAISE EXCEPTION 'Thread blocked by AutoMod (matched "%")', trim(v_keyword);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_z_enforce_automod_on_thread ON public.channel_threads;
CREATE TRIGGER trg_z_enforce_automod_on_thread
  BEFORE INSERT OR UPDATE OF name ON public.channel_threads
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_automod_on_thread();
