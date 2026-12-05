import { localFixtureUrl } from "./fixture-url.mjs";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
const status = JSON.parse(
  execFileSync("npx", ["--no-install", "supabase", "status", "-o", "json"], {
    encoding: "utf8",
  }),
);
const client = createClient(
  localFixtureUrl(status.API_URL),
  status.SERVICE_ROLE_KEY,
);
for (const name of ["admin", "regular"]) {
  const email = name + "@fixture.example.test";
  const { error } = await client.auth.admin.createUser({
    email,
    password: "Fixture-local-only-426!",
    email_confirm: true,
    user_metadata: { username: "fixture-" + name },
  });
  if (error) throw error;
  if (name === "admin") {
    const { error: promotion } = await client.from("profiles").update({is_admin: true})
      .eq("username", "fixture-admin").select("id").single();
    if (promotion) throw promotion;
  }
}
