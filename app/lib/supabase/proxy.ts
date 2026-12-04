import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import type { Database } from "@/app/types/database";

import { readSupabaseSettings } from "./env";

// Runs before every matched request (see proxy.ts at the project root).
//
// Its main job is keeping the session alive. Access tokens are short-lived;
// getClaims() below refreshes an expired one, and the new token has to be
// written back as a cookie. Server components can't write cookies, so this is
// the one place where that reliably happens.
//
// Its second job is sending signed-out visitors on app pages to /login. This
// is a convenience for the UI, not security: route handlers still check the
// user themselves (lib/api/auth.ts), and RLS checks again in the database.

/** Pages a signed-out visitor may open. Everything else redirects to /login. */
const PUBLIC_PAGE_PREFIXES = ["/login", "/signup", "/auth"];

/** Where a signed-in user goes if they open /login or /signup. */
const HOME_FOR_SIGNED_IN_USERS = "/actors";

function isPublicPage(pathname: string): boolean {
  if (pathname === "/") {
    return true;
  }

  return PUBLIC_PAGE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isApiRoute(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function isLoginOrSignup(pathname: string): boolean {
  return pathname === "/login" || pathname === "/signup";
}

/**
 * Builds a redirect that keeps any cookies the session refresh just set.
 * Dropping them would sign the user out on their next request.
 */
function redirectKeepingCookies(sessionResponse: NextResponse, destination: URL): NextResponse {
  const redirect = NextResponse.redirect(destination);

  for (const cookie of sessionResponse.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }

  for (const [name, value] of sessionResponse.headers) {
    const isCacheHeader = name === "cache-control" || name === "expires" || name === "pragma";

    if (isCacheHeader) {
      redirect.headers.set(name, value);
    }
  }

  return redirect;
}

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const settings = readSupabaseSettings();

  // `let`, because setAll below replaces it when the session is refreshed.
  let sessionResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(settings.url, settings.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },

      setAll(cookiesToSet, headers) {
        // 1. Put the new cookies on the incoming request, so server code
        //    later in this same request sees the refreshed session.
        for (const cookie of cookiesToSet) {
          request.cookies.set(cookie.name, cookie.value);
        }

        // 2. Rebuild the response from that updated request.
        sessionResponse = NextResponse.next({ request });

        // 3. Send the cookies to the browser.
        for (const cookie of cookiesToSet) {
          sessionResponse.cookies.set(cookie.name, cookie.value, cookie.options);
        }

        // 4. Stop CDNs caching a response that carries a session token, or
        //    one user's session could be served to another.
        for (const [name, value] of Object.entries(headers)) {
          sessionResponse.headers.set(name, value);
        }
      },
    },
  });

  // Keep this call directly after createServerClient. It verifies the token
  // and refreshes it if needed; code in between, or removing it, causes
  // random sign-outs. Use getClaims, not getSession: getSession reads the
  // cookie without checking it, so it can't be trusted on the server.
  const { data } = await supabase.auth.getClaims();
  const isSignedIn = data !== null && typeof data.claims.sub === "string";

  const pathname = request.nextUrl.pathname;

  // API routes answer 401 themselves; a redirect would hand fetch() an HTML
  // login page instead of JSON.
  if (isApiRoute(pathname)) {
    return sessionResponse;
  }

  if (!isSignedIn && !isPublicPage(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    // The login page must pass this through toSafeRedirectPath before using it.
    loginUrl.searchParams.set("next", pathname);

    return redirectKeepingCookies(sessionResponse, loginUrl);
  }

  if (isSignedIn && isLoginOrSignup(pathname)) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = HOME_FOR_SIGNED_IN_USERS;
    homeUrl.search = "";

    return redirectKeepingCookies(sessionResponse, homeUrl);
  }

  // Return this exact object. A new NextResponse would lose the refreshed
  // cookies and the session would fall out of sync with the browser.
  return sessionResponse;
}
