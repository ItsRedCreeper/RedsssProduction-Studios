import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";

const SCOPED_PATH_RE =
  /^(?:c|d)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+$/i;
const LEGACY_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+$/i;

function parsePath(raw: string) {
  const path = raw.trim();
  if (
    !path ||
    path.includes("..") ||
    path.startsWith("/") ||
    (!SCOPED_PATH_RE.test(path) && !LEGACY_PATH_RE.test(path))
  ) {
    return null;
  }
  return path;
}

/**
 * Preview guests cannot create signed URLs on the private message-attachments
 * bucket. After the channel preview gate, mint a short-lived URL.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const path = parsePath(searchParams.get("path") ?? "");
  if (!path) {
    return NextResponse.json({ error: "Invalid attachment" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { data: pendingLink, error: pendingError } = await supabase.rpc(
    "pending_google_email_link",
  );
  if (pendingError || pendingLink === true) {
    return NextResponse.json(
      { error: "Confirm Google account link first" },
      { status: 403 },
    );
  }

  const { data: allowed, error } = await supabase.rpc(
    "can_preview_message_attachment",
    { p_path: path },
  );
  if (error || allowed !== true) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!hasAdminClient()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const admin = createAdminClient();
  const signed = await admin.storage
    .from("message-attachments")
    .createSignedUrl(path, 60 * 60);
  if (signed.error || !signed.data?.signedUrl) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json(
    { url: signed.data.signedUrl },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
