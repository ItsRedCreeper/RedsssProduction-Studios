import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const OWNER_USER_ID = "4b77ae68-aac8-42df-b392-1ef80b187100";

function generateTemporaryPassword(length = 16) {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i]! % alphabet.length]!;
  }
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return new Response(
      JSON.stringify({ error: "Function is missing Supabase credentials." }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();

  if (userError || !user || user.id !== OWNER_USER_ID) {
    return new Response(JSON.stringify({ error: "Not allowed." }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: { requestId?: unknown };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (!requestId) {
    return new Response(JSON.stringify({ error: "Missing request." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: claimData, error: claimError } = await userClient.rpc(
    "claim_password_reset_request",
    { p_request_id: requestId },
  );

  if (claimError) {
    return new Response(JSON.stringify({ error: claimError.message }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  const claimed = (Array.isArray(claimData) ? claimData[0] : claimData) as
    | { id?: string; user_id?: string; identifier?: string }
    | undefined;

  if (!claimed?.id || !claimed.user_id) {
    return new Response(
      JSON.stringify({
        error: "This request was already handled.",
        code: "already_handled",
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    );
  }

  const temporaryPassword = generateTemporaryPassword();
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: passwordError } = await admin.auth.admin.updateUserById(
    claimed.user_id,
    { password: temporaryPassword },
  );

  if (passwordError) {
    await userClient.rpc("reopen_password_reset_request", {
      p_request_id: claimed.id,
    });
    return new Response(
      JSON.stringify({
        error: "Could not set the temporary password. Try again.",
      }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }

  await userClient.rpc("finish_password_reset_request", {
    p_request_id: claimed.id,
  });

  const { data: profile } = await userClient
    .from("profiles")
    .select("username")
    .eq("id", claimed.user_id)
    .maybeSingle();

  return new Response(
    JSON.stringify({
      ok: true,
      temporaryPassword,
      username: profile?.username ?? null,
      identifier: claimed.identifier ?? null,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});
