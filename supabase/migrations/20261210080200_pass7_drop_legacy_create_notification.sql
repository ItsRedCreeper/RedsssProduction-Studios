-- Remove the unhardened 5-arg create_notification overload.
DROP FUNCTION IF EXISTS public.create_notification(uuid, text, text, text, text);
