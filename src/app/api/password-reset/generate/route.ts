import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/read-json-object";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { generateTemporaryPassword } from "@/lib/password-reset";
import { isSiteOwnerUserId } from "@/lib/site-owner";

type Body = {
  requestId?: unknown;
};

type ClaimedRow = {
  id: string;
  user_id: string;
  identifier: string;
};

function getAnonKey() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    ""
  );
}

/**
 * Owner-only: claim an open request, set a temporary password, mark handled.
 * Returns the temporary password once in this response only.
 *
 * Prefer the Supabase Edge Function (has service role in Supabase), and fall
 * back to a local admin client when SUPABASE_SERVICE_ROLE_KEY is present.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSiteOwnerUserId(user.id)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  const body = (await readJsonObject(request)) as Body | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const requestId =
    typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (!requestId) {
    return NextResponse.json({ error: "Missing request." }, { status: 400 });
  }

  const authHeader = request.headers.get("authorization");
  const bearerFromClient =
    authHeader?.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const cookieToken = session?.access_token || "";
  const accessToken = cookieToken || bearerFromClient;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = getAnonKey();

  async function callEdge(token: string) {
    return fetch(`${supabaseUrl}/functions/v1/generate-temp-password`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requestId }),
    });
  }

  if (accessToken && supabaseUrl && anonKey) {
    try {
      let edgeRes = await callEdge(accessToken);
      if (
        (edgeRes.status === 401 || edgeRes.status === 403) &&
        cookieToken &&
        accessToken !== cookieToken
      ) {
        edgeRes = await callEdge(cookieToken);
      }

      let edgeData: {
        ok?: boolean;
        temporaryPassword?: string;
        username?: string | null;
        identifier?: string | null;
        error?: string;
        code?: string;
        reopened?: boolean;
        sessionsRevoked?: boolean;
      } = {};
      try {
        edgeData = (await edgeRes.json()) as typeof edgeData;
      } catch {
        edgeData = { error: "Edge function returned a non-JSON response." };
      }

      if (edgeRes.ok && edgeData.temporaryPassword && edgeData.sessionsRevoked) {
        return NextResponse.json({
          ok: true,
          temporaryPassword: edgeData.temporaryPassword,
          username: edgeData.username ?? null,
          identifier: edgeData.identifier ?? null,
          reopened: !!edgeData.reopened,
        });
      }

      // A stale Edge Function can set the password and return 200 without
      // revoking sessions. Do not treat that as success.
      if (edgeRes.ok && edgeData.temporaryPassword && !edgeData.sessionsRevoked) {
        console.error(
          "[password-reset/generate] edge skipped session revoke",
        );
      }

      if (edgeData.temporaryPassword) {
        return NextResponse.json(
          {
            error:
              edgeData.error ??
              "Password was set, but existing sessions could not be revoked.",
            temporaryPassword: edgeData.temporaryPassword,
            username: edgeData.username ?? null,
            identifier: edgeData.identifier ?? null,
          },
          { status: edgeRes.ok ? 502 : edgeRes.status || 502 },
        );
      }

      if (edgeRes.status === 409 || edgeData.code === "already_handled") {
        return NextResponse.json(
          {
            error: edgeData.error ?? "This request was already handled.",
            code: "already_handled",
          },
          { status: 409 },
        );
      }

      // Fall through to local admin path if the function is unavailable.
      if (edgeRes.status !== 404 && edgeRes.status !== 503) {
        console.error(
          "[password-reset/generate] edge",
          edgeRes.status,
          edgeData.error,
        );
        return NextResponse.json(
          { error: edgeData.error ?? "Could not generate a password." },
          { status: edgeRes.status >= 400 ? edgeRes.status : 502 },
        );
      }
    } catch (err) {
      console.error(
        "[password-reset/generate] edge",
        err instanceof Error ? err.message : err,
      );
      if (hasAdminClient()) {
        const admin = createAdminClient();
        const { data: existing } = await admin
          .from("password_reset_requests")
          .select("id, status")
          .eq("id", requestId)
          .maybeSingle();
        if (existing?.status === "processing") {
          const { error: reopenError } = await supabase.rpc(
            "reopen_password_reset_request",
            { p_request_id: requestId },
          );
          if (reopenError) {
            return NextResponse.json(
              {
                error:
                  "The password service did not return a result. Check whether the request is still open before generating again.",
              },
              { status: 502 },
            );
          }
        } else if (!existing || existing.status !== "open") {
          return NextResponse.json(
            {
              error:
                "The temporary password was set, but it could not be delivered. Ask the user to request a new reset.",
              code: "already_handled",
            },
            { status: 409 },
          );
        }
      } else {
        return NextResponse.json(
          {
            error:
              "The password service did not return a result. Check whether the request is still open before generating again.",
          },
          { status: 502 },
        );
      }
    }
  }

  if (!hasAdminClient()) {
    return NextResponse.json(
      {
        error:
          "Temporary passwords need the server admin key (SUPABASE_SERVICE_ROLE_KEY).",
      },
      { status: 503 },
    );
  }

  const { data: claimData, error: claimError } = await supabase.rpc(
    "claim_password_reset_request",
    { p_request_id: requestId },
  );

  if (claimError) {
    console.error("[password-reset/generate] claim", claimError.message);
    return NextResponse.json({ error: claimError.message }, { status: 502 });
  }

  const claimed = (Array.isArray(claimData) ? claimData[0] : claimData) as
    | ClaimedRow
    | undefined;

  if (!claimed?.id || !claimed.user_id) {
    return NextResponse.json(
      {
        error: "This request was already handled.",
        code: "already_handled",
      },
      { status: 409 },
    );
  }

  const temporaryPassword = generateTemporaryPassword();
  const admin = createAdminClient();

  try {
  const { error: passwordError } = await admin.auth.admin.updateUserById(
    claimed.user_id,
    { password: temporaryPassword },
  );

  if (passwordError) {
    const { error: reopenError } = await supabase.rpc(
      "reopen_password_reset_request",
      { p_request_id: claimed.id },
    );
    console.error("[password-reset/generate] password", passwordError.message);
    if (reopenError) {
      console.error("[password-reset/generate] reopen", reopenError.message);
    }
    return NextResponse.json(
      { error: "Could not set the temporary password. Try again." },
      { status: 502 },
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
    console.error("[password-reset/generate] revoke", revokeError.message);
    const { error: reopenError } = await supabase.rpc(
      "reopen_password_reset_request",
      { p_request_id: claimed.id },
    );
    if (reopenError) {
      console.error("[password-reset/generate] reopen", reopenError.message);
    }
    const { data: profile } = await supabase
      .from("profiles")
      .select("username")
      .eq("id", claimed.user_id)
      .maybeSingle();
    return NextResponse.json(
      {
        error:
          "Password was set, but existing sessions could not be revoked. Share the temporary password and try Generate again.",
        temporaryPassword,
        username: profile?.username ?? null,
        identifier: claimed.identifier,
      },
      { status: 502 },
    );
  }

  let finishError = (
    await supabase.rpc("finish_password_reset_request", {
      p_request_id: claimed.id,
    })
  ).error;

  if (finishError) {
    // One retry — a stuck `processing` row cannot be claimed again.
    finishError = (
      await supabase.rpc("finish_password_reset_request", {
        p_request_id: claimed.id,
      })
    ).error;
  }

  let reopened = false;
  if (finishError) {
    console.error("[password-reset/generate] finish", finishError.message);
    // Avoid a permanent `processing` stuck row — reopen so Generate can retry.
    // Password was already set; still return it so the owner can share it now.
    const { error: reopenError } = await supabase.rpc(
      "reopen_password_reset_request",
      { p_request_id: claimed.id },
    );
    if (reopenError) {
      console.error("[password-reset/generate] reopen", reopenError.message);
    } else {
      reopened = true;
    }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("username")
    .eq("id", claimed.user_id)
    .maybeSingle();

  return NextResponse.json({
    ok: true,
    temporaryPassword,
    username: profile?.username ?? null,
    identifier: claimed.identifier,
    reopened,
  });
  } catch (err) {
    const { error: reopenError } = await supabase.rpc(
      "reopen_password_reset_request",
      { p_request_id: claimed.id },
    );
    if (reopenError) {
      console.error("[password-reset/generate] reopen", reopenError.message);
    }
    console.error(
      "[password-reset/generate]",
      err instanceof Error ? err.message : err,
    );
    return NextResponse.json(
      { error: "Could not generate a password. Try again." },
      { status: 502 },
    );
  }
}
