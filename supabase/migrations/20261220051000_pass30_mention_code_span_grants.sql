REVOKE ALL ON FUNCTION private.without_markdown_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.strip_unauthorized_mentions_outside_code(text) FROM PUBLIC, anon, authenticated;
