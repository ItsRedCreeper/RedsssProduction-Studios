import { NextResponse } from "next/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isSiteOwnerUserId } from "@/lib/site-owner";

/** Owner-only: list open password reset requests. */
export async function GET() {
  if (!hasAdminClient()) {
    return NextResponse.json(
      { error: "Password reset is not available right now." },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSiteOwnerUserId(user.id)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("password_reset_requests")
      .select("id, user_id, identifier, status, created_at, handled_at, handled_by")
      .eq("status", "open")
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 502 });
    }

    const rows = data ?? [];
    const userIds = [...new Set(rows.map((row) => row.user_id))];
    const usernameById = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: profiles } = await admin
        .from("profiles")
        .select("id, username")
        .in("id", userIds);
      for (const profile of profiles ?? []) {
        usernameById.set(profile.id, profile.username);
      }
    }

    return NextResponse.json({
      requests: rows.map((row) => ({
        id: row.id,
        user_id: row.user_id,
        identifier: row.identifier,
        status: row.status,
        created_at: row.created_at,
        username: usernameById.get(row.user_id) ?? null,
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not load requests.";
    console.error("[password-reset/requests]", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
