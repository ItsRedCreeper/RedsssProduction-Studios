import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_GATE_ENABLED,
  isAuthGatePublicPath,
} from "@/lib/auth-gate";
import { PENDING_GOOGLE_LINK_COOKIE } from "@/lib/auth-oauth";
import { loginUrl, safeNextPath } from "@/lib/login-url";
import { publicRequestOrigin } from "@/lib/request-origin";

function getSupabaseKey() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  );
}

function withSessionCookies(
  from: NextResponse,
  to: NextResponse,
): NextResponse {
  // Preserve httpOnly/secure/sameSite/maxAge from the refreshed session cookies.
  from.cookies.getAll().forEach((cookie) => {
    to.cookies.set(cookie);
  });
  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
  return to;
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    getSupabaseKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          Object.entries(headers).forEach(([key, value]) => {
            supabaseResponse.headers.set(key, value);
          });
        },
      },
    },
  );

  // getUser() checks the Auth session still exists. getClaims() only verifies
  // the JWT, so a password-reset revoke would keep serving signed-in pages.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const origin = publicRequestOrigin(request);
  const isApiRoute = path.startsWith("/api/");
  const isAuthRoute =
    path === "/login" ||
    path.startsWith("/login/") ||
    path.startsWith("/auth/");
  // UI sounds + other public static files must not HTML-redirect to /login —
  // Audio()/fetch follow that as a 200 login page and playback silently fails.
  const isPublicStatic =
    path.startsWith("/sounds/") ||
    path === "/icon.png" ||
    path === "/apple-icon.png" ||
    path === "/favicon.ico";

  // API routes must never HTML-redirect to login. Fetch follows those as 200
  // and the GIF picker treats the login page as an empty result set.
  // A pending Google↔email link must not use app APIs (LiveKit, media, etc.).
  if (isApiRoute || isPublicStatic) {
    if (isApiRoute && user) {
      const { data: pendingLink, error: pendingError } = await supabase.rpc(
        "pending_google_email_link",
      );
      if (pendingError || pendingLink === true) {
        return withSessionCookies(
          supabaseResponse,
          NextResponse.json(
            { error: "Confirm Google account link first" },
            { status: 403 },
          ),
        );
      }
    }
    return supabaseResponse;
  }

  // Always keep a safe `next` on /login so post-auth redirects are stable.
  if (!user && path === "/login") {
    const nextParam = request.nextUrl.searchParams.get("next");
    const normalized = safeNextPath(nextParam, "/");
    if (!nextParam || nextParam !== normalized) {
      const dest = loginUrl(origin, normalized);
      request.nextUrl.searchParams.forEach((value, key) => {
        if (key !== "next") dest.searchParams.set(key, value);
      });
      const redirect = NextResponse.redirect(dest);
      redirect.headers.set("Cache-Control", "private, no-store");
      return withSessionCookies(supabaseResponse, redirect);
    }
  }

  // Forced sign-in: unauthenticated users only reach /login (and auth routes).
  if (
    AUTH_GATE_ENABLED &&
    !user &&
    !isAuthRoute &&
    !isAuthGatePublicPath(path)
  ) {
    const next =
      path === "/"
        ? "/"
        : `${path}${request.nextUrl.search ? request.nextUrl.search : ""}`;
    const redirect = NextResponse.redirect(loginUrl(origin, next));
    redirect.headers.set("Cache-Control", "private, no-store");
    return withSessionCookies(supabaseResponse, redirect);
  }

  // Authenticated users leave auth screens (Home by default).
  // Exception: stay on /login while confirming a pending Google↔email link.
  const pendingGoogleLinkParam =
    path === "/login" &&
    request.nextUrl.searchParams.get("googleLink") === "1";
  const pendingGoogleLinkCookie =
    request.cookies.get(PENDING_GOOGLE_LINK_COOKIE)?.value === "1";
  // DB is the source of truth — JS cookie alone must not be skippable.
  let pendingGoogleLinkDb = false;
  if (user && !path.startsWith("/auth/callback")) {
    const { data: pendingLink, error: pendingError } = await supabase.rpc(
      "pending_google_email_link",
    );
    // Fail closed: an unverified link check must not open the app.
    pendingGoogleLinkDb = pendingError ? true : pendingLink === true;
  }
  const pendingGoogleLink = pendingGoogleLinkDb || pendingGoogleLinkCookie;
  // Only a real pending link keeps a signed-in user on auth screens. A bare
  // ?googleLink=1 (shared URL / stale bookmark) must not trap them in the
  // confirm dialog — Cancel unlinks Google.
  if (
    user &&
    isAuthRoute &&
    !path.startsWith("/auth/callback") &&
    !pendingGoogleLink &&
    !request.nextUrl.searchParams.get("error")
  ) {
    const safeNext = safeNextPath(
      request.nextUrl.searchParams.get("next"),
      "/",
    );
    const redirect = NextResponse.redirect(new URL(safeNext, `${origin}/`));
    redirect.headers.set("Cache-Control", "private, no-store");
    return withSessionCookies(supabaseResponse, redirect);
  }

  // Linked Google↔email still awaiting confirm/cancel — keep them on the prompt.
  // Includes /login without ?googleLink=1 (same request rewrite, no home hop).
  if (
    user &&
    pendingGoogleLink &&
    !pendingGoogleLinkParam &&
    !path.startsWith("/auth/")
  ) {
    const next =
      path === "/login"
        ? safeNextPath(request.nextUrl.searchParams.get("next"), "/")
        : path === "/"
          ? "/"
          : `${path}${request.nextUrl.search ? request.nextUrl.search : ""}`;
    const confirmUrl = loginUrl(origin, next);
    confirmUrl.searchParams.set("googleLink", "1");
    const redirect = NextResponse.redirect(confirmUrl);
    redirect.headers.set("Cache-Control", "private, no-store");
    return withSessionCookies(supabaseResponse, redirect);
  }

  return supabaseResponse;
}
