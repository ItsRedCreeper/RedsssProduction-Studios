import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_ERROR,
  OAUTH_INTENT_COOKIE,
  PENDING_GOOGLE_LINK_COOKIE,
  mapOAuthRedirectError,
  profileSeedFromUser,
} from "@/lib/auth-oauth";
import { loginUrl, safeNextPath } from "@/lib/login-url";
import { publicRequestOrigin } from "@/lib/request-origin";

const ACCOUNT_SESSION_COOKIE = "redsss-account-session-key";

function getSupabaseKey() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  );
}

type CookieToSet = {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
};

function applyCookies(
  response: NextResponse,
  pendingCookies: CookieToSet[],
  /** Public origin (https behind CDN), not the internal request URL. */
  publicOrigin: string,
) {
  const secure = publicOrigin.startsWith("https:");
  for (const { name, value, options } of pendingCookies) {
    const { domain: _domain, ...rest } = options ?? {};
    response.cookies.set(name, value, {
      ...rest,
      secure,
      sameSite: "lax",
      path: rest.path ?? "/",
    });
  }
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}

/**
 * OAuth/PKCE cookies must be written onto the redirect response.
 * When Google is auto-linked onto an existing email account during login,
 * redirect to login with googleLink=1 so the user can confirm or cancel.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const origin = publicRequestOrigin(request);
  const code = searchParams.get("code");
  const safeNext = safeNextPath(searchParams.get("next"), "/");

  const successUrl = new URL(safeNext, `${origin}/`);
  const backToLogin = loginUrl(origin, safeNext);

  const oauthError = mapOAuthRedirectError(
    searchParams.get("error"),
    searchParams.get("error_description"),
  );

  const clearIntentCookie: CookieToSet = {
    name: OAUTH_INTENT_COOKIE,
    value: "",
    options: { path: "/", maxAge: 0 },
  };

  if (oauthError === AUTH_ERROR.cancelled) {
    // Stay on auth page with no error banner — still clear stale link intent.
    const cancelClient = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      getSupabaseKey(),
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll() {},
        },
      },
    );
    await cancelClient.rpc("clear_google_link_intent");
    return applyCookies(
      NextResponse.redirect(backToLogin),
      [clearIntentCookie],
      origin,
    );
  }

  if (oauthError) {
    const errorClient = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      getSupabaseKey(),
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll() {},
        },
      },
    );
    await errorClient.rpc("clear_google_link_intent");
    backToLogin.searchParams.set("error", oauthError);
    return applyCookies(
      NextResponse.redirect(backToLogin),
      [clearIntentCookie],
      origin,
    );
  }

  if (!code) {
    backToLogin.searchParams.set("error", AUTH_ERROR.callback);
    return applyCookies(
      NextResponse.redirect(backToLogin),
      [clearIntentCookie],
      origin,
    );
  }

  const pendingCookies: CookieToSet[] = [];
  // Always clear the legacy intent cookie after this attempt.
  pendingCookies.push(clearIntentCookie);

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    getSupabaseKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            pendingCookies.push({ name, value, options });
          });
        },
      },
    },
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  await new Promise((resolve) => setTimeout(resolve, 0));

  if (error) {
    const mapped = mapOAuthRedirectError(error.name, error.message);
    backToLogin.searchParams.set(
      "error",
      mapped === AUTH_ERROR.cancelled
        ? AUTH_ERROR.callback
        : (mapped ?? AUTH_ERROR.callback),
    );
    return applyCookies(
      NextResponse.redirect(backToLogin),
      pendingCookies,
      origin,
    );
  }

  // First-time Google users (and any missed trigger) get a profiles row.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Exchange can write session cookies even when the user cannot be read.
    // Sign out so the login redirect does not leave the browser signed in.
    await supabase.auth.signOut({ scope: "local" });
    backToLogin.searchParams.set("error", AUTH_ERROR.callback);
    return applyCookies(
      NextResponse.redirect(backToLogin),
      pendingCookies,
      origin,
    );
  }

  const seed = profileSeedFromUser(user);
  const { error: profileError } = await supabase.from("profiles").upsert(seed, {
    onConflict: "id",
    ignoreDuplicates: true,
  });
  if (profileError) {
    // A taken display name must not leave a signed-in user without a profile.
    await supabase.from("profiles").upsert(
      {
        id: user.id,
        username: `user_${user.id.slice(0, 8)}`,
        avatar_url: seed.avatar_url,
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
  }

  // Account Settings "Connect Google" — confirm only when this callback carries
  // the nonce minted for that linkIdentity round-trip. A leftover intent from a
  // cancelled attempt must not confirm a later Continue with Google login.
  const linkNonce = searchParams.get("google_link_nonce") ?? "";
  const { data: intentionalLink } = linkNonce
    ? await supabase.rpc("consume_google_link_intent", { p_nonce: linkNonce })
    : { data: false };
  if (!linkNonce) {
    await supabase.rpc("clear_google_link_intent");
  }
  if (intentionalLink === true) {
    const { error: confirmError } = await supabase.rpc(
      "confirm_google_email_link",
    );
    if (confirmError) {
      const confirmUrl = loginUrl(origin, safeNext);
      confirmUrl.searchParams.set("googleLink", "1");
      pendingCookies.push({
        name: PENDING_GOOGLE_LINK_COOKIE,
        value: "1",
        options: {
          path: "/",
          sameSite: "lax",
          maxAge: 600,
        },
      });
      return applyCookies(
        NextResponse.redirect(confirmUrl),
        pendingCookies,
        origin,
      );
    }
  } else {
    // Login via Google just linked onto an existing email account → ask first.
    // DB RPC: Google-only signups and already-confirmed links never prompt.
    const { data: needsConfirm, error: pendingError } = await supabase.rpc(
      "pending_google_email_link",
    );
    if (pendingError || needsConfirm === true) {
      const confirmUrl = loginUrl(origin, safeNext);
      confirmUrl.searchParams.set("googleLink", "1");
      pendingCookies.push({
        name: PENDING_GOOGLE_LINK_COOKIE,
        value: "1",
        options: {
          path: "/",
          sameSite: "lax",
          maxAge: 600,
        },
      });
      return applyCookies(
        NextResponse.redirect(confirmUrl),
        pendingCookies,
        origin,
      );
    }
  }

  // Single active session — claim only after the Google link is confirmed so an
  // unconfirmed login cannot take the seat from the email owner.
  let sessionKey = request.cookies.get(ACCOUNT_SESSION_COOKIE)?.value ?? "";
  if (!sessionKey || sessionKey.length < 8) {
    sessionKey = crypto.randomUUID();
    pendingCookies.push({
      name: ACCOUNT_SESSION_COOKIE,
      value: sessionKey,
      options: {
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 400,
      },
    });
  }
  const { data: claim, error: claimError } = await supabase.rpc(
    "claim_account_session",
    { p_session_key: sessionKey },
  );
  const claimRow =
    claim && typeof claim === "object"
      ? (claim as { ok?: boolean; error?: string | null })
      : null;
  const claimOk = claimRow?.ok === true;
  if (!claimOk) {
    // Local-only sign-out so a rejected 2nd login never revokes the active session.
    await supabase.auth.signOut({ scope: "local" });
    // Only seat conflicts map to already_in_use; RPC/transport failures
    // should not look like another browser stole the account.
    const seatTaken =
      !claimError && claimRow?.error === "already_in_use";
    backToLogin.searchParams.set(
      "error",
      seatTaken ? AUTH_ERROR.alreadyInUse : AUTH_ERROR.callback,
    );
    return applyCookies(
      NextResponse.redirect(backToLogin),
      pendingCookies,
      origin,
    );
  }

  pendingCookies.push({
    name: "redsss-oauth-fresh-login",
    value: "1",
    options: {
      path: "/",
      sameSite: "lax",
      maxAge: 120,
    },
  });

  return applyCookies(
    NextResponse.redirect(successUrl),
    pendingCookies,
    origin,
  );
}
