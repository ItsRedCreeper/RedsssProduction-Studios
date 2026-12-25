import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const OWNER_USER_ID = "4b77ae68-aac8-42df-b392-1ef80b187100";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse(
      { error: "Function is missing Supabase credentials." },
      503,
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
    return jsonResponse({ error: "Not allowed." }, 403);
  }

  let body: { requestId?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (!requestId) {
    return jsonResponse({ error: "Missing request." }, 400);
  }

  const { data: claimData, error: claimError } = await userClient.rpc(
    "claim_password_reset_request",
    { p_request_id: requestId },
  );

  if (claimError) {
    return jsonResponse({ error: claimError.message }, 502);
  }

  const claimed = (Array.isArray(claimData) ? claimData[0] : claimData) as
    | { id?: string; user_id?: string; identifier?: string }
    | undefined;

  if (!claimed?.id || !claimed.user_id) {
    return jsonResponse(
      {
        error: "This request was already handled.",
        code: "already_handled",
      },
      409,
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
    return jsonResponse(
      { error: "Could not set the temporary password. Try again." },
      502,
    );
  }

  let revokeError = (
    await admin.rpc("revoke_user_auth_sessions", {
      p_user_id: claimed.user_id,
    })
  ).error;
  if (revokeError) {
    revokeError = (
      await admin.rpc("revoke_user_auth_sessions", {
        p_user_id: claimed.user_id,
      })
    ).error;
  }
  if (revokeError) {
    await userClient.rpc("reopen_password_reset_request", {
      p_request_id: claimed.id,
    });
    const { data: profile } = await userClient
      .from("profiles")
      .select("username")
      .eq("id", claimed.user_id)
      .maybeSingle();
    return jsonResponse(
      {
        error:
          "Password was set, but existing sessions could not be revoked. Share the temporary password and try Generate again.",
        temporaryPassword,
        username: profile?.username ?? null,
        identifier: claimed.identifier ?? null,
      },
      502,
    );
  }

  let { error: finishError } = await userClient.rpc(
    "finish_password_reset_request",
    { p_request_id: claimed.id },
  );

  if (finishError) {
    ({ error: finishError } = await userClient.rpc(
      "finish_password_reset_request",
      { p_request_id: claimed.id },
    ));
  }

  let reopened = false;
  if (finishError) {
    await userClient.rpc("reopen_password_reset_request", {
      p_request_id: claimed.id,
    });
    reopened = true;
  }

  const { data: profile } = await userClient
    .from("profiles")
    .select("username")
    .eq("id", claimed.user_id)
    .maybeSingle();

  return jsonResponse({
    ok: true,
    temporaryPassword,
    username: profile?.username ?? null,
    identifier: claimed.identifier ?? null,
    reopened,
    sessionsRevoked: true,
  });
});
