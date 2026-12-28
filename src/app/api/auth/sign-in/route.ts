import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type Body = {
  identifier?: unknown;
  password?: unknown;
};

const GENERIC_SIGN_IN_ERROR = "Invalid login credentials";

/**
 * Sign in with email or username. Username lookup stays on the server so the
 * account email is never returned to the browser.
 */
export async function POST(request: Request) {
  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const identifier =
    typeof body.identifier === "string" ? body.identifier.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!identifier || !password) {
    return NextResponse.json(
      { error: "Enter your email or username and password." },
      { status: 400 },
    );
  }

  let email = identifier;
  if (!identifier.includes("@")) {
    if (!hasAdminClient()) {
      return NextResponse.json(
        { error: GENERIC_SIGN_IN_ERROR },
        { status: 401 },
      );
    }
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("resolve_login_email", {
      p_identifier: identifier,
    });
    if (error || typeof data !== "string" || !data) {
      return NextResponse.json(
        { error: GENERIC_SIGN_IN_ERROR },
        { status: 401 },
      );
    }
    email = data;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.session) {
    return NextResponse.json(
      { error: error?.message ?? GENERIC_SIGN_IN_ERROR },
      { status: 401 },
    );
  }

  return NextResponse.json({ ok: true });
}
