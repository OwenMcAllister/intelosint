import type { NextRequest } from "next/server";

import { updateSession } from "@/app/lib/supabase/proxy";

// Next.js 16 runs this before every request that matches `config.matcher`.
// (On Next.js 15 and earlier, this file is middleware.ts and the function is
// named `middleware`.)

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Everything except Next.js build files, the favicon and images.
    // /api is included on purpose, so API calls refresh the session too.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};