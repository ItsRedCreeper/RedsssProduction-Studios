-- Pass 18 follow-up: remove insecure 4-arg attachment_path_allowed overload.
DROP FUNCTION IF EXISTS private.attachment_path_allowed(text, uuid, uuid, uuid);
