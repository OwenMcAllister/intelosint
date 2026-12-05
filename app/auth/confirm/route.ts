import { z } from "zod";
import { createClient } from "@/app/lib/supabase/server";
import { safeNext } from "@/app/lib/auth/next";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token_hash = params.get("token_hash");
  const type = z
    .enum([
      "email",
      "signup",
      "invite",
      "recovery",
      "email_change",
      "magiclink",
    ])
    .safeParse(params.get("type"));
  if (token_hash && type.success) {
    const { error } = await (
      await createClient()
    ).auth.verifyOtp({ token_hash, type: type.data });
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
      Location: "/login?error=invalid_confirmation",
      "Cache-Control": "no-store",
    },
  });
}
