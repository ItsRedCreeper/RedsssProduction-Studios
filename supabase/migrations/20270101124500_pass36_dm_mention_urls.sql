-- Pass 36: DM mention notify holds URLs before scanning mention tokens.

CREATE OR REPLACE FUNCTION public.notify_dm_mentions(
  p_message_id uuid,
  p_conversation_id uuid,
  p_author_id uuid,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_stored text;
  v_msg_convo uuid;
  v_msg_author uuid;
  v_msg_created timestamptz;
  v_msg_edited timestamptz;
  v_scan text;
  mention_user uuid;
  v_author text;
  v_link text;
  v_body text;
  v_title text;
  v_is_group boolean;
BEGIN
  IF (SELECT auth.uid()) IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF NOT public.is_dm_participant(p_conversation_id) THEN
    RAISE EXCEPTION 'not a DM participant';
  END IF;

  SELECT m.content, m.conversation_id, m.user_id, m.created_at, m.edited_at
    INTO v_stored, v_msg_convo, v_msg_author, v_msg_created, v_msg_edited
  FROM public.dm_messages m
  WHERE m.id = p_message_id;

  IF v_stored IS NULL OR v_msg_author IS DISTINCT FROM p_author_id THEN
    RAISE EXCEPTION 'message not found';
  END IF;
  IF v_msg_convo IS DISTINCT FROM p_conversation_id THEN
    RAISE EXCEPTION 'conversation mismatch';
  END IF;
  IF v_msg_created IS NULL THEN
    RETURN;
  END IF;
  IF v_msg_created < now() - interval '2 minutes'
     AND (v_msg_edited IS NULL OR v_msg_edited < now() - interval '2 minutes') THEN
    RETURN;
  END IF;

  p_content := v_stored;
  v_scan := private.hold_mention_urls(private.without_markdown_code(p_content));
  SELECT COALESCE(c.is_group, false) INTO v_is_group
  FROM public.dm_conversations c
  WHERE c.id = p_conversation_id;

  SELECT username INTO v_author FROM public.profiles WHERE id = p_author_id;
  v_link := '/messenger/channels/@me/' || p_conversation_id::text
    || '?msg=' || p_message_id::text;
  v_title := COALESCE(v_author, 'Someone') || ' mentioned you';

  FOR mention_user IN
    SELECT DISTINCT (m)[1]::uuid
    FROM regexp_matches(v_scan, '<@(?!&)([0-9a-fA-F-]{36})>', 'g') AS m
  LOOP
    IF mention_user = p_author_id THEN CONTINUE; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = mention_user
    ) THEN
      CONTINUE;
    END IF;
    IF public.are_users_blocked(p_author_id, mention_user) THEN CONTINUE; END IF;
    IF COALESCE(v_is_group, false) THEN
      IF private.recipient_ignores_author(mention_user, p_author_id) THEN CONTINUE; END IF;
    ELSE
      IF public.are_users_ignored(p_author_id, mention_user) THEN CONTINUE; END IF;
      IF private.dm_1to1_peer_blocked_or_ignored_for(p_conversation_id, mention_user) THEN
        CONTINUE;
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.dm_participants p
      WHERE p.conversation_id = p_conversation_id
        AND p.user_id = mention_user
        AND COALESCE(p.hidden, false) = true
    ) THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = mention_user
        AND n.type = 'mention'
        AND n.meta->>'message_id' = p_message_id::text
    ) THEN
      CONTINUE;
    END IF;
    v_body := private.notification_preview_body(p_content, NULL, mention_user);
    INSERT INTO public.notifications (user_id, type, title, body, link, meta)
    VALUES (
      mention_user,
      'mention',
      v_title,
      v_body,
      v_link,
      jsonb_build_object(
        'message_id', p_message_id,
        'conversation_id', p_conversation_id,
        'actor_id', p_author_id,
        'actor_name', v_author
      )
    );
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_dm_mentions(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notify_dm_mentions(uuid, uuid, uuid, text) TO authenticated;
