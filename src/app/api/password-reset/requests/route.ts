import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSiteOwnerUserId } from "@/lib/site-owner";

type OpenRequestRow = {
  id: string;
  user_id: string;
  identifier: string;
  status: string;
  created_at: string;
  username: string | null;
};

/** Owner-only: list open password reset requests. */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSiteOwnerUserId(user.id)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  try {
    const { data, error } = await supabase.rpc(
      "list_open_password_reset_requests",
    );

    if (error) {
      console.error("[password-reset/requests]", error.message);
      return NextResponse.json({ error: error.message }, { status: 502 });
    }

    const rows = (data ?? []) as OpenRequestRow[];
    return NextResponse.json({
      requests: rows.map((row) => ({
        id: row.id,
        user_id: row.user_id,
        identifier: row.identifier,
        status: row.status,
        created_at: row.created_at,
        username: row.username ?? null,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load requests.";
    console.error("[password-reset/requests]", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
