/** Read the Auth session id from a Supabase access token. */
export function sessionIdFromAccessToken(token: string | null | undefined) {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(
      typeof atob === "function"
        ? atob(padded)
        : Buffer.from(part, "base64url").toString("utf8"),
    ) as { session_id?: unknown };
    return typeof json.session_id === "string" && json.session_id
      ? json.session_id
      : null;
  } catch {
    return null;
  }
}
