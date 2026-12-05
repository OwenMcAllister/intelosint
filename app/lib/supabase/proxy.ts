import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import type { Database } from "@/app/types/database";
import { ApiError, errorResponse } from "../api/errors";
import { supabaseConfig } from "./config";
import { safeNext } from "../auth/next";

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const client = createServerClient<Database>(...supabaseConfig(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values) {
        for (const { name, value } of values) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of values)
          response.cookies.set(name, value, options);
      },
    },
  });
  const {
    data: { user },
  } = await client.auth.getUser();
  const url = request.nextUrl.clone();
  const path = url.pathname;
  const authPage = path === "/login" || path === "/signup";
  let result: Response = response;
  if (user && authPage) {
    result = NextResponse.redirect(new URL("/", url));
  } else if (
    !user &&
    !authPage &&
    !["/auth/confirm", "/auth/callback", "/styleguide"].includes(path)
  ) {
    if (path === "/api" || path.startsWith("/api/")) {
      result = errorResponse(
        new ApiError(401, "unauthorized", "Sign in to continue."),
      );
    } else {
      const login = new URL("/login", url);
      login.searchParams.set("next", safeNext(path + url.search));
      result = NextResponse.redirect(login);
    }
  }
  if (result !== response)
    for (const cookie of response.headers.getSetCookie())
      result.headers.append("Set-Cookie", cookie);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}
