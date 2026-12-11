-- Pass 14: friend accept + private DM ensure must respect ignore (not only block).
-- ignore_user already deletes pending requests, but accept can race with ignore
-- under FOR UPDATE and still create friendship + unhide a 1:1 DM via private.ensure.

CREATE OR REPLACE FUNCTION public.accept_friend_request(request_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  row_user uuid;
  row_friend uuid;
  row_status text;
  accepter text;
  avatar text;
  convo uuid;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select user_id, friend_id, status
    into row_user, row_friend, row_status
  from public.friends
  where id = request_id
  for update;

  if not found then
    raise exception 'friend request not found';
  end if;

  if row_status <> 'pending' then
    raise exception 'friend request is not pending';
  end if;

  if row_friend <> me then
    raise exception 'not the request recipient';
  end if;

  if public.are_users_blocked(row_user, row_friend) then
    delete from public.friends where id = request_id;
    raise exception 'cannot accept: users are blocked';
  end if;

  if private.users_are_ignored(row_user, row_friend) then
    delete from public.friends where id = request_id;
    raise exception 'cannot accept: users are ignored';
  end if;

  update public.friends
    set status = 'accepted'
  where id = request_id;

  convo := private.ensure_dm_conversation(row_user, row_friend);

  update public.dm_participants
    set hidden = false
  where conversation_id = convo
    and user_id in (row_user, row_friend);

  select username, avatar_url into accepter, avatar
  from public.profiles where id = me;

  perform public.create_notification(
    row_user,
    'friend_accepted',
    coalesce(accepter, 'Someone') || ' accepted your friend request',
    null,
    '/messenger/channels/@me?friends=friends',
    jsonb_build_object(
      'actor_id', me,
      'actor_name', coalesce(accepter, 'Someone'),
      'actor_avatar_url', avatar
    )
  );

  return convo;
end;
$function$;

CREATE OR REPLACE FUNCTION private.ensure_dm_conversation(a uuid, b uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  convo_id uuid;
BEGIN
  IF a IS NULL OR b IS NULL OR a = b THEN
    RAISE EXCEPTION 'invalid dm participants';
  END IF;

  IF public.are_users_blocked(a, b) THEN
    RAISE EXCEPTION 'cannot message blocked user';
  END IF;

  IF private.users_are_ignored(a, b) THEN
    RAISE EXCEPTION 'cannot message ignored user';
  END IF;

  SELECT p1.conversation_id INTO convo_id
  FROM public.dm_participants p1
  JOIN public.dm_participants p2
    ON p1.conversation_id = p2.conversation_id
  JOIN public.dm_conversations d ON d.id = p1.conversation_id
  WHERE p1.user_id = a AND p2.user_id = b
    AND COALESCE(d.is_group, false) = false
  LIMIT 1;

  IF convo_id IS NOT NULL THEN
    RETURN convo_id;
  END IF;

  PERFORM set_config('app.dm_bypass', '1', true);

  INSERT INTO public.dm_conversations DEFAULT VALUES
  RETURNING id INTO convo_id;

  INSERT INTO public.dm_participants (conversation_id, user_id)
  VALUES (convo_id, a), (convo_id, b);

  PERFORM set_config('app.dm_bypass', '0', true);
  RETURN convo_id;
END;
$function$;
