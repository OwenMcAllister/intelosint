import { createClient } from "@/app/lib/supabase/server";
import { safeNext } from "@/app/lib/auth/next";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (code) {
    const { error } = await (
      await createClient()
    ).auth.exchangeCodeForSession(code);
    if (!error)
      return new Response(null, {
        status: 303,
        headers: {
          Location: safeNext(params.get("next")),
          "Cache-Control": "no-store",
        },
      });
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/login?error=invalid_callback",
      "Cache-Control": "no-store",
    },
  });
}
