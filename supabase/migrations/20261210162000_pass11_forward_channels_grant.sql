REVOKE ALL ON FUNCTION public.list_forward_channels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_forward_channels() TO authenticated;
