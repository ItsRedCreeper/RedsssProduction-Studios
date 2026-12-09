import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_ERROR,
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
  requestUrl: string,
) {
  const secure = requestUrl.startsWith("https://");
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
 * Automatic Google↔email linking is handled by Supabase Auth when emails match.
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

  if (oauthError === AUTH_ERROR.cancelled) {
    // Stay on auth page with no error banner.
    return NextResponse.redirect(backToLogin);
  }

  if (oauthError) {
    backToLogin.searchParams.set("error", oauthError);
    return NextResponse.redirect(backToLogin);
  }

  if (!code) {
    backToLogin.searchParams.set("error", AUTH_ERROR.callback);
    return NextResponse.redirect(backToLogin);
  }

  const pendingCookies: CookieToSet[] = [];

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
      request.url,
    );
  }

  // First-time Google users (and any missed trigger) get a profiles row.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isPasswordRecovery =
    safeNext === "/auth/reset-password" ||
    safeNext.startsWith("/auth/reset-password?");
  if (user) {
    const seed = profileSeedFromUser(user);
    await supabase.from("profiles").upsert(seed, {
      onConflict: "id",
      ignoreDuplicates: true,
    });

    // Single active session — reject second Google sign-in while first is live.
    // Skip for password recovery so a forgotten-password flow isn't blocked.
    if (!isPasswordRecovery) {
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
      const { data: claim } = await supabase.rpc("claim_account_session", {
        p_session_key: sessionKey,
      });
      const claimOk =
        claim &&
        typeof claim === "object" &&
        "ok" in claim &&
        (claim as { ok?: boolean }).ok === true;
      if (!claimOk) {
        await supabase.auth.signOut();
        backToLogin.searchParams.set("error", AUTH_ERROR.alreadyInUse);
        return applyCookies(
          NextResponse.redirect(backToLogin),
          pendingCookies,
          request.url,
        );
      }
    }
  }

  return applyCookies(
    NextResponse.redirect(successUrl),
    pendingCookies,
    request.url,
  );
}
