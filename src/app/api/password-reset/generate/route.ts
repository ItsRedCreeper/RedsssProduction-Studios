import { NextResponse } from "next/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { generateTemporaryPassword } from "@/lib/password-reset";
import { isSiteOwnerUserId } from "@/lib/site-owner";

type Body = {
  requestId?: unknown;
};

/**
 * Owner-only: claim an open request, set a temporary password, mark handled.
 * Returns the temporary password once in this response only.
 */
export async function POST(request: Request) {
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

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (!requestId) {
    return NextResponse.json({ error: "Missing request." }, { status: 400 });
  }

  const admin = createAdminClient();

  // Claim the open row so double-clicks don't generate twice.
  const { data: claimed, error: claimError } = await admin
    .from("password_reset_requests")
    .update({
      status: "processing",
      handled_by: user.id,
    })
    .eq("id", requestId)
    .eq("status", "open")
    .select("id, user_id, identifier")
    .maybeSingle();

  if (claimError) {
    console.error("[password-reset/generate] claim", claimError.message);
    return NextResponse.json({ error: claimError.message }, { status: 502 });
  }

  if (!claimed) {
    return NextResponse.json(
      {
        error: "This request was already handled.",
        code: "already_handled",
      },
      { status: 409 },
    );
  }

  const temporaryPassword = generateTemporaryPassword();

  const { error: passwordError } = await admin.auth.admin.updateUserById(
    claimed.user_id,
    { password: temporaryPassword },
  );

  if (passwordError) {
    await admin
      .from("password_reset_requests")
      .update({
        status: "open",
        handled_by: null,
      })
      .eq("id", claimed.id)
      .eq("status", "processing");
    console.error("[password-reset/generate] password", passwordError.message);
    return NextResponse.json(
      { error: "Could not set the temporary password. Try again." },
      { status: 502 },
    );
  }

  const handledAt = new Date().toISOString();
  const { error: finishError } = await admin
    .from("password_reset_requests")
    .update({
      status: "handled",
      handled_at: handledAt,
      handled_by: user.id,
    })
    .eq("id", claimed.id)
    .eq("status", "processing");

  if (finishError) {
    console.error("[password-reset/generate] finish", finishError.message);
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("username")
    .eq("id", claimed.user_id)
    .maybeSingle();

  return NextResponse.json({
    ok: true,
    temporaryPassword,
    username: profile?.username ?? null,
    identifier: claimed.identifier,
  });
}
