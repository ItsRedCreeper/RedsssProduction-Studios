import { NextResponse } from "next/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";

type Body = {
  identifier?: unknown;
};

/**
 * Public: submit a password reset request by email or username.
 * Does not send email — the site owner handles it in Account Settings.
 */
export async function POST(request: Request) {
  if (!hasAdminClient()) {
    return NextResponse.json(
      { error: "Password reset is not available right now." },
      { status: 503 },
    );
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const raw =
    typeof body.identifier === "string" ? body.identifier.trim() : "";
  if (!raw || raw.length > 320) {
    return NextResponse.json(
      { error: "Enter your email or username." },
      { status: 400 },
    );
  }

  const okMessage =
    "Your request was sent. The site owner will set a temporary password for you.";

  try {
    const admin = createAdminClient();
    let userId: string | null = null;

    if (raw.includes("@")) {
      const { data, error } = await admin.rpc("resolve_auth_user_id_by_email", {
        p_email: raw,
      });
      if (!error && data) userId = String(data);
    }

    if (!userId) {
      const { data: profile } = await admin
        .from("profiles")
        .select("id")
        .ilike("username", raw)
        .maybeSingle();
      if (profile?.id) userId = profile.id;
    }

    // Same response whether or not the account exists.
    if (!userId) {
      return NextResponse.json({ ok: true, message: okMessage });
    }

    const { data: existingOpen } = await admin
      .from("password_reset_requests")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "open")
      .maybeSingle();

    if (existingOpen) {
      return NextResponse.json({ ok: true, message: okMessage });
    }

    const { error: insertError } = await admin
      .from("password_reset_requests")
      .insert({
        user_id: userId,
        identifier: raw.slice(0, 320),
        status: "open",
      });

    if (insertError) {
      // Unique open-per-user race → treat as success.
      if (insertError.code === "23505") {
        return NextResponse.json({ ok: true, message: okMessage });
      }
      console.error("[password-reset/request]", insertError.message);
      return NextResponse.json(
        { error: "Could not save your request. Try again." },
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true, message: okMessage });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Request failed.";
    console.error("[password-reset/request]", message);
    return NextResponse.json(
      { error: "Could not save your request. Try again." },
      { status: 502 },
    );
  }
}
