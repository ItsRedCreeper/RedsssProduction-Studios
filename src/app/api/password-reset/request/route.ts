import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createClient } from "@/lib/supabase/server";

type Body = {
  identifier?: unknown;
};

/**
 * Public: submit a password reset request by email or username.
 * Does not send email — the site owner handles it in Account Settings.
 */
export async function POST(request: Request) {
  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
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
    const supabase = await createClient();
    const { error } = await supabase.rpc("submit_password_reset_request", {
      p_identifier: raw.slice(0, 320),
    });

    if (error) {
      console.error("[password-reset/request]", error.message);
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
